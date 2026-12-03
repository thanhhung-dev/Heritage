"""Historical relation retrieval must keep complete, current source chains."""
import hashlib
import json
import os
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock, Mock, patch

from apps.backend.ai.retrieval.passages import PassageRepository
from apps.backend.core.prompt_budget import PromptBudgetError, fit_evidence_messages
from apps.backend.services.evidence_context import compact_evidence
from pipelines.graph.microsoft_graphrag import write_graph_index

AREA = 'lang-tu-duc'
QUESTION = 'Vua An liên quan gì đến Điện Bình?'


def passage(identity, text, **extra):
    return {'id': identity, 'text': text, 'content_hash': hashlib.sha256(text.encode()).hexdigest(),
            'object_key': f'raw/{identity}.txt', 'bucket': 'knowledge',
            'active_area_id': AREA, 'score': 0.8, **extra}


def snapshot(root, rows, *, area=AREA, edges=None):
    documents = {f'{r["id"]}.txt': {'passage_id': r['id'],
        **{key: r[key] for key in ('object_key', 'bucket', 'content_hash')},
        'text_sha256': hashlib.sha256(r['text'].encode()).hexdigest(),
        'active_area_id': r['active_area_id']} for r in rows}
    manifest = {'snapshot_id': 'fixture', 'documents': documents, 'active_area_id': area}
    items = [
        {'kind': 'entity', 'id': 'an', 'title': 'Vua An', 'source_passage_ids': ['a']},
        {'kind': 'entity', 'id': 'event', 'title': 'Sự kiện C', 'source_passage_ids': ['a', 'b']},
        {'kind': 'entity', 'id': 'binh', 'title': 'Điện Bình', 'source_passage_ids': ['b']},
    ] + (edges if edges is not None else [
        {'kind': 'relationship', 'id': 'r1', 'source': 'Vua An', 'target': 'Sự kiện C',
         'description': 'tham gia', 'source_passage_ids': ['a']},
        {'kind': 'relationship', 'id': 'r2', 'source': 'Sự kiện C', 'target': 'Điện Bình',
         'description': 'diễn ra tại', 'source_passage_ids': ['b']},
    ])
    (root / 'source-manifest.json').write_text(json.dumps(manifest), encoding='utf-8')
    (root / 'graph-index.json').write_text(json.dumps({
        'schema_version': 2, 'snapshot_id': 'fixture', 'items': items,
    }), encoding='utf-8')
    (root / 'index-ready.json').write_text(json.dumps({name: hashlib.sha256(
        (root / name).read_bytes()).hexdigest() for name in ('source-manifest.json', 'graph-index.json')}))


class RelationRetrievalTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.directory = self.enterContext(tempfile.TemporaryDirectory())
        self.root = Path(self.directory)
        self.a = passage('a', 'Vua An tham gia Sự kiện C.')
        self.b = passage('b', 'Sự kiện C diễn ra tại Điện Bình.')
        self.decoy = passage('decoy', 'Tư liệu miêu tả phong cảnh.')
        snapshot(self.root, [self.a, self.b])
        self.enterContext(patch.dict(os.environ, {
            'GRAPHRAG_ENABLED': 'true', 'GRAPHRAG_RELATION_ENABLED': 'true',
            'GRAPHRAG_AREA_ROOTS': json.dumps({AREA: str(self.root)}), 'GRAPHRAG_ROOT': '',
            'PASSAGE_RERANK_ENABLED': 'true', 'PASSAGE_RERANK_CANDIDATES': '20',
        }))
        self.store = SimpleNamespace(search=AsyncMock(return_value=[self.a, self.decoy]),
            get_passages=AsyncMock(return_value=[self.a, self.b]))
        self.scorer = Mock(side_effect=lambda q, texts: [0.9 if 'Vua An' in t else 0.05 for t in texts])
        self.repo = PassageRepository(self.store, embedder=lambda _: [[1.0]], reranker=self.scorer)

    async def search(self, question=QUESTION, **kwargs):
        return await self.repo.search_evidence(question, active_area_id=AREA, limit=2, **kwargs)

    async def test_two_hop_chain_adds_bridge_before_rerank_and_keeps_whole_group(self):
        result = await self.search()
        self.assertEqual({item.id for item in result.evidence}, {'a', 'b'})
        self.assertIn(self.b['text'], self.scorer.call_args.args[1])
        self.assertEqual(set(self.store.get_passages.call_args.args[0]), {'a', 'b'})
        self.assertTrue(all(set(item.relation_group) == {'a', 'b'} for item in result.evidence))
        self.assertTrue(all('microsoft_graphrag' in item.retrieval_methods for item in result.evidence))

    async def test_graph_can_recover_when_hybrid_has_no_hits(self):
        self.store.search.return_value = []
        result = await self.search()
        self.assertEqual({item.id for item in result.evidence}, {'a', 'b'})

    async def test_plain_fact_and_disabled_graph_do_not_fetch_additional_sources(self):
        for question, enabled in (('Điện Bình xây năm nào?', 'true'), (QUESTION, 'false')):
            with self.subTest(question=question), patch.dict(os.environ, {'GRAPHRAG_RELATION_ENABLED': enabled}):
                await self.search(question)
        self.store.get_passages.assert_not_awaited()

    async def test_mismatched_or_missing_bridge_cannot_support_a_complete_path(self):
        for bad in ({**self.b, 'text': 'Changed body'},
                    {**self.b, 'bucket': 'another'},
                    {**self.b, 'active_area_id': 'chua-thien-mu'}, None):
            with self.subTest(bad=bad):
                self.store.get_passages.return_value = [self.a] + ([bad] if bad else [])
                result = await self.search()
                self.assertEqual({item.id for item in result.evidence}, {'a', 'decoy'})
                self.assertTrue(all(not getattr(item, 'relation_group', ()) for item in result.evidence))

    async def test_reviewed_artifact_scope_cannot_be_expanded(self):
        link = {key: self.a[key] for key in ('content_hash', 'object_key', 'bucket')}
        result = await self.search(passage_links={'a': link})
        self.assertEqual([item.id for item in result.evidence], ['a'])

    async def test_changed_index_or_wrong_area_snapshot_falls_back(self):
        for filename in ('graph-index.json', 'source-manifest.json'):
            with self.subTest(filename=filename):
                snapshot(self.root, [self.a, self.b])
                with (self.root / filename).open('a') as stream:
                    stream.write(' ')
                result = await self.search()
                self.assertEqual({item.id for item in result.evidence}, {'a', 'decoy'})
        snapshot(self.root, [self.a, self.b], area='chua-thien-mu')
        result = await self.search()
        self.assertEqual({item.id for item in result.evidence}, {'a', 'decoy'})

    async def test_graph_source_failure_keeps_hybrid_and_logs_reason(self):
        self.store.get_passages.side_effect = RuntimeError('private endpoint')
        with self.assertLogs('apps.backend.ai.retrieval.passages', level='WARNING') as logs:
            result = await self.search()
        self.assertEqual({item.id for item in result.evidence}, {'a', 'decoy'})
        self.assertNotIn('private endpoint', '\n'.join(logs.output))

    async def test_ambiguous_entity_name_and_no_connecting_path_do_not_expand(self):
        payload = json.loads((self.root / 'graph-index.json').read_text())
        payload['items'].append({'kind': 'entity', 'id': 'another-an', 'title': 'VUA AN',
                                 'source_passage_ids': ['b']})
        (self.root / 'graph-index.json').write_text(json.dumps(payload))
        ready = json.loads((self.root / 'index-ready.json').read_text())
        ready['graph-index.json'] = hashlib.sha256((self.root / 'graph-index.json').read_bytes()).hexdigest()
        (self.root / 'index-ready.json').write_text(json.dumps(ready))
        result = await self.search()
        self.assertEqual({item.id for item in result.evidence}, {'a', 'decoy'})


class RelationContextTests(unittest.TestCase):
    def test_tight_context_drops_whole_relation_group_instead_of_one_bridge(self):
        a = SimpleNamespace(id='a', text='Vua An tham gia Sự kiện C. ' * 20,
                            relation_group=('a', 'b'), relation_hint='Vua An Sự kiện C Điện Bình')
        b = SimpleNamespace(id='b', text='Sự kiện C diễn ra tại Điện Bình. ' * 20,
                            relation_group=('a', 'b'), relation_hint='Vua An Sự kiện C Điện Bình')
        pack = compact_evidence([a, b], QUESTION, budget=100, residual_budget=100, expanded_budget=100)
        self.assertFalse(('[Passage a]' in pack.context) ^ ('[Passage b]' in pack.context))
        self.assertEqual(pack.evidence, [])

    def test_roomy_context_keeps_both_edges(self):
        rows = [SimpleNamespace(id='a', text='Vua An tham gia Sự kiện C.', relation_group=('a', 'b')),
                SimpleNamespace(id='b', text='Sự kiện C diễn ra tại Điện Bình.', relation_group=('a', 'b'))]
        pack = compact_evidence(rows, QUESTION, budget=300)
        self.assertIn('[Passage a]', pack.context)
        self.assertIn('[Passage b]', pack.context)

    def test_final_token_fitting_never_silently_removes_a_relation_source(self):
        context = '[Passage a]\nVua An tham gia Sự kiện C.\n\n[Passage b]\nSự kiện C diễn ra tại Điện Bình.'
        messages = [{'role': 'user', 'content': context + '\n' + QUESTION}]
        with self.assertRaises(PromptBudgetError):
            fit_evidence_messages(messages, context, QUESTION, max_prompt_tokens=105,
                count_tokens=lambda values: len(values[0]['content']))

    def test_export_keeps_relation_description_and_binds_index_to_snapshot(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            manifest = {'snapshot_id': 's', 'documents': {'a.txt': {'passage_id': 'a'}}}
            write_graph_index(root, [{'id': 'an', 'title': 'Vua An', 'text_unit_ids': ['u']}],
                [{'id': 'r', 'source': 'Vua An', 'target': 'Sự kiện C', 'description': 'tham gia',
                  'text_unit_ids': ['u']}], [{'id': 'u', 'document_id': 'doc'}],
                [{'id': 'doc', 'title': 'a.txt'}], manifest)
            payload = json.loads((root / 'graph-index.json').read_text())
            self.assertEqual(payload['schema_version'], 2)
            self.assertEqual(payload['items'][1]['description'], 'tham gia')

