"""Historical relation retrieval must keep complete, current source chains."""
import hashlib
import json
import os
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock, Mock, patch

from apps.backend.ai.retrieval.passages import (
    PassageEvidence,
    PassageRepository,
    PassageSearch,
    RetrievalQuery,
)
from apps.backend.api.public.chat.schemas import ChatRequest
from apps.backend.integrations import llm
from apps.backend.ai.answering.prompt_budget import PromptBudgetError, fit_evidence_messages
from apps.backend.services.companion_chat import answer_as_companion
from apps.backend.services.evidence_context import CompactedEvidence, compact_evidence
from apps.backend.services.graph_index import find_relation_paths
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
                self.assertEqual(result.graph_context, [])
        snapshot(self.root, [self.a, self.b], area='chua-thien-mu')
        result = await self.search()
        self.assertEqual({item.id for item in result.evidence}, {'a', 'decoy'})
        self.assertEqual(result.graph_context, [])

    async def test_area_hint_does_not_add_a_third_query_anchor(self):
        self._update_items(lambda items: items.append({'kind': 'entity', 'id': 'area',
            'title': 'Lăng Tự Đức', 'source_passage_ids': ['a']}))
        result = await self.search(QUESTION + '\nKhu: Lăng Tự Đức')
        self.assertEqual({item.id for item in result.evidence}, {'a', 'b'})

    async def test_ambiguous_intermediate_entity_cannot_join_unrelated_edges(self):
        self._update_items(lambda items: items.append({'kind': 'entity', 'id': 'another-event',
            'title': 'SỰ KIỆN C', 'source_passage_ids': ['b']}))
        result = await self.search()
        self.assertEqual({item.id for item in result.evidence}, {'a', 'decoy'})
        self.store.get_passages.assert_not_awaited()

    def _update_items(self, mutate):
        payload = json.loads((self.root / 'graph-index.json').read_text())
        mutate(payload['items'])
        (self.root / 'graph-index.json').write_text(json.dumps(payload))
        ready = json.loads((self.root / 'index-ready.json').read_text())
        ready['graph-index.json'] = hashlib.sha256((self.root / 'graph-index.json').read_bytes()).hexdigest()
        (self.root / 'index-ready.json').write_text(json.dumps(ready))

    async def test_chain_too_large_for_top_k_is_not_partially_selected(self):
        result = await self.repo.search_evidence(QUESTION, active_area_id=AREA, limit=1)
        self.assertEqual([item.id for item in result.evidence], ['a'])
        self.store.get_passages.assert_not_awaited()

    async def test_more_than_two_hops_and_disconnected_entities_do_not_expand(self):
        def mutate(items):
            items[:] = [item for item in items if item['id'] != 'r2']
            items.extend([
                {'kind': 'relationship', 'id': 'r2a', 'source': 'Sự kiện C', 'target': 'Nhân vật D',
                 'source_passage_ids': ['b']},
                {'kind': 'relationship', 'id': 'r2b', 'source': 'Nhân vật D', 'target': 'Điện Bình',
                 'source_passage_ids': ['b']},
            ])
        self._update_items(mutate)
        result = await self.search()
        self.assertEqual({item.id for item in result.evidence}, {'a', 'decoy'})
        self.store.get_passages.assert_not_awaited()

    async def test_relation_traversal_uses_selected_artifact_for_deictic_question(self):
        paths = find_relation_paths('Cổ vật này liên quan đến ai?\nKhu: Lăng Tự Đức\nĐiểm đang xem: Vua An',
            active_area_id=AREA, max_sources=2)
        self.assertTrue(paths)
        self.assertLessEqual(max(len(path.edges) for path in paths), 2)

    async def test_candidate_budget_is_preserved_with_graph_expansion(self):
        with patch.dict(os.environ, {'PASSAGE_RERANK_CANDIDATES': '2'}):
            result = await self.search()
        self.assertEqual(len(self.scorer.call_args.args[1]), 2)
        self.assertEqual({item.id for item in result.evidence}, {'a', 'b'})

    async def test_artifact_key_filter_is_enforced_after_source_fetch(self):
        result = await self.search(artifact_key='selected-artifact')
        self.assertEqual(result.evidence, [])

    async def test_graph_disabled_suppresses_both_expansion_and_graph_attachment(self):
        with patch.dict(os.environ, {'GRAPHRAG_ENABLED': 'false'}):
            result = await self.search()
        self.store.get_passages.assert_not_awaited()
        self.assertEqual(result.graph_context, [])

    async def test_schema_downgrade_cannot_bypass_published_index_hash(self):
        payload = json.loads((self.root / 'graph-index.json').read_text())
        del payload['schema_version']
        (self.root / 'graph-index.json').write_text(json.dumps(payload))
        result = await self.search()
        self.assertEqual({item.id for item in result.evidence}, {'a', 'decoy'})
        self.assertEqual(result.graph_context, [])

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
    def test_ordinary_relation_wording_does_not_protect_unrelated_sources(self):
        context = '[Passage a]\nVua An xây Điện Bình.\n\n[Passage noise]\n' + 'Cảnh quan xanh. ' * 80
        messages = [{'role': 'user', 'content': context + '\nĐiện Bình do ai xây?'}]
        _, fitted, _ = fit_evidence_messages(messages, context, 'Điện Bình do ai xây?',
            max_prompt_tokens=120, count_tokens=lambda values: len(values[0]['content']))
        self.assertIn('Vua An xây Điện Bình.', fitted)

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
                count_tokens=lambda values: len(values[0]['content']), relation_groups=(('a', 'b'),))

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


class RelationAnswerTests(unittest.IsolatedAsyncioTestCase):
    async def test_general_chat_checks_only_sources_remaining_after_compaction(self):
        from apps.backend.api.public.chat import router as chat

        evidence = [PassageEvidence(id='a', text='Vua An tham gia Sự kiện C.', relation_group=('a', 'b')),
                    PassageEvidence(id='b', text='Sự kiện C diễn ra tại Điện Bình.', relation_group=('a', 'b')),
                    PassageEvidence(id='ordinary', text='Một tư liệu khác.')]
        repository = SimpleNamespace(search_evidence=AsyncMock(return_value=PassageSearch(
            RetrievalQuery(QUESTION), evidence)))
        for compacted, cited, expected in ((evidence, ['a'], 'insufficient_evidence'),
            (evidence, ['a', 'b'], 'answered'), ([evidence[-1]], ['a'], 'insufficient_evidence')):
            packed = CompactedEvidence(compacted, '\n\n'.join(f'[Passage {item.id}]\n{item.text}'
                                                               for item in compacted))
            with self.subTest(cited=cited, retained=len(compacted)), \
                    patch.object(chat, 'chat_requires_sources', return_value=True), \
                    patch.object(chat, 'compact_evidence', return_value=packed), \
                    patch.object(chat, 'related_follow_ups', return_value=[]), \
                    patch.object(chat, 'observe_grounded_qa'), \
                    patch.object(chat, 'generate_response', return_value=json.dumps({
                        'answer_type': 'answered', 'answer': 'Liên hệ qua Sự kiện C.', 'source_ids': cited})), \
                    patch.object(chat, 'get_generation_details', return_value=SimpleNamespace(
                        truncated=False, model='qwen', token_usage=50)):
                response = await chat._chat(ChatRequest(message=QUESTION), repository)
            self.assertEqual(response.answer_type, expected)
            if expected == 'answered':
                self.assertEqual({item['passage_id'] for item in response.sources}, {'a', 'b'})

    async def test_provider_restores_long_ids_and_tells_model_the_exact_group_aliases(self):
        ids = ('PSG-long-source-a', 'PSG-long-source-b')
        context = f'[Passage {ids[0]}]\nVua An tham gia Sự kiện C.\n\n[Passage {ids[1]}]\nSự kiện C diễn ra tại Điện Bình.'
        with patch.dict(os.environ, {'CHAT_REQUIRE_SOURCES': 'true'}), \
                patch.object(llm, 'get_model', return_value=(None, None, 'llama_server')), \
                patch.object(llm, '_count_prompt_tokens', return_value=500), \
                patch.object(llm, '_llama_server_generate', return_value=json.dumps({
                    'answer_type': 'answered', 'answer': 'Liên hệ qua Sự kiện C.',
                    'source_ids': ['1', '2']})) as generate:
            result = json.loads(llm.generate_response(QUESTION, context, conversation=True,
                                                      relation_groups=(ids,)))
        self.assertEqual(result['source_ids'], list(ids))
        self.assertIn('[["1", "2"]]', generate.call_args.args[0][0]['content'])

    async def test_companion_rejects_partial_chain_citations_and_accepts_complete_sources(self):
        evidence = [PassageEvidence(id='a', text='Vua An tham gia Sự kiện C.', active_area_id=AREA,
                                   relation_group=('a', 'b')),
                    PassageEvidence(id='b', text='Sự kiện C diễn ra tại Điện Bình.', active_area_id=AREA,
                                   relation_group=('a', 'b'))]
        repo = SimpleNamespace(search_evidence=AsyncMock(return_value=PassageSearch(
            RetrievalQuery(QUESTION), evidence)))
        for cited, expected in ((['a'], 'insufficient_evidence'), (['a', 'b'], 'answered')):
            with self.subTest(cited=cited), patch(
                'apps.backend.services.companion_chat.grounded_follow_ups', return_value=[]):
                generate = Mock(return_value=json.dumps({'answer_type': 'answered',
                    'answer': 'Vua An có liên hệ với Điện Bình qua Sự kiện C.', 'source_ids': cited}))
                answer = await answer_as_companion(ChatRequest(message=QUESTION, active_area_id=AREA),
                    generate, lambda: SimpleNamespace(truncated=False), repository=repo)
                self.assertEqual(answer['answer_type'], expected)
                if expected == 'answered':
                    self.assertEqual({source['passage_id'] for source in answer['sources']}, {'a', 'b'})
                self.assertIn('[Passage a]', generate.call_args.kwargs['context'])
                self.assertIn('[Passage b]', generate.call_args.kwargs['context'])

