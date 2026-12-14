"""Offline migration checks: complete vectors, graph lineage and immutable publication."""
import copy
import hashlib
import json
from pathlib import Path
import tempfile
import unittest

from apps.backend.ai.ingestion.export_search_bundle import (
    TABLES, digest, export_bundle, read_passages, safe_file, snapshot_files,
    validate_passages, verify_bundle,
)

MODEL = 'test-embedding@revision'
DIMENSION = 4


def passage(identity='p1'):
    text = f'Tư liệu đã xác minh {identity}.'
    return {
        'id': identity, 'text': text, 'content_hash': hashlib.sha256(text.encode()).hexdigest(),
        'document_key': 'doc', 'object_key': 'curated/tu-duc.md', 'bucket': 'knowledge',
        'source_url': 'https://example.org/tu-duc', 'location_note': 'Khiêm Lăng',
        'passage_index': 0, 'active_area_id': 'lang-tu-duc',
        'content_type': 'historical_source', 'heritage_slug': 'lang-tu-duc',
        'scene_id': 1, 'scene_key': 's0', 'language': 'vi', 'artifact_keys': ['nha-bia'],
        'embedding_model': MODEL, 'embedding': [0.1, -0.2, 0.3, 0.4],
    }


class Reader:
    index = 'heritage-passages-v1'

    def __init__(self, rows, *, total=None, second_page=None):
        self.rows = rows
        self.total = len(rows) if total is None else total
        self.second_page = second_page
        self.calls = []

    def request(self, method, path, body=None, **params):
        self.calls.append((method, path, body, params))
        if method == 'DELETE':
            return {'succeeded': True}
        selected = self.rows[:1] if len(self.calls) == 1 else (
            self.rows[1:] if self.second_page is None else self.second_page)
        return {'_scroll_id': f'scroll-{len(self.calls)}',
                'hits': {'total': {'value': self.total, 'relation': 'eq'}, 'hits': [
                    {'_id': row['id'], '_source': copy.deepcopy(row)} for row in selected]}}


def graph_snapshot(root, row):
    root.mkdir()
    (root / 'input').mkdir()
    (root / 'input/passage-p1.txt').write_text(row['text'], encoding='utf-8')
    source = {key: row[key] for key in ('content_hash', 'object_key', 'bucket', 'active_area_id')}
    source.update(passage_id=row['id'], text_sha256=hashlib.sha256(row['text'].encode()).hexdigest())
    (root / 'source-manifest.json').write_text(json.dumps({
        'snapshot_id': 'snapshot-1', 'active_area_id': 'lang-tu-duc',
        'documents': {'passage-p1.txt': source},
    }), encoding='utf-8')
    (root / 'graph-index.json').write_text(json.dumps({
        'schema_version': 2, 'snapshot_id': 'snapshot-1', 'items': [
            {'id': 'entity-1', 'kind': 'entity', 'title': 'Tự Đức', 'source_passage_ids': [row['id']]},
        ],
    }), encoding='utf-8')
    (root / 'settings.yaml').write_text('api_key: ${GRAPHRAG_LLM_API_KEY}\n', encoding='utf-8')
    (root / 'output').mkdir()
    for table in TABLES:
        (root / 'output' / f'{table}.parquet').write_bytes(b'unchanged-parquet-content')
    names = ['source-manifest.json', 'graph-index.json', 'settings.yaml'] + [
        f'output/{table}.parquet' for table in TABLES]
    (root / 'index-ready.json').write_text(json.dumps({name: digest(root / name) for name in names}),
                                         encoding='utf-8')
    # Never include environment files, query caches or arbitrary source directory content.
    (root / '.env').write_text('SECRET=do-not-copy', encoding='utf-8')
    (root / 'cache').mkdir()
    (root / 'cache/private.txt').write_text('do-not-copy', encoding='utf-8')


class ExportSearchBundleTests(unittest.TestCase):
    def test_scroll_preserves_all_documents_vectors_and_cleans_up_latest_cursor(self):
        rows = [passage('p1'), passage('p2')]
        reader = Reader(rows)
        self.assertEqual(read_passages(reader, page_size=1), rows)
        self.assertEqual(reader.calls[0][2]['size'], 1)
        self.assertEqual(reader.calls[-1][:3],
                         ('DELETE', '/_search/scroll', {'scroll_id': ['scroll-2']}))
        self.assertFalse(any('embedding' in call[2].get('_source', {})
                             for call in reader.calls if isinstance(call[2], dict)))

    def test_truncated_scroll_and_duplicate_ids_never_publish(self):
        for reader in (Reader([passage()], total=2, second_page=[]),
                       Reader([passage()], total=2, second_page=[passage()])):
            with self.subTest(reader=reader), self.assertRaises(ValueError):
                read_passages(reader)
            self.assertEqual(reader.calls[-1][0], 'DELETE')

    def test_empty_index_is_not_a_successful_export(self):
        with self.assertRaisesRegex(ValueError, 'nonempty'):
            read_passages(Reader([]))

    def test_explicit_selection_is_recorded_and_missing_ids_cannot_be_silently_dropped(self):
        with tempfile.TemporaryDirectory() as temporary:
            reader = Reader([passage()])
            output = Path(temporary) / 'export'
            result = export_bundle(reader, output, [], MODEL, DIMENSION, passage_ids=['p1'])
            self.assertEqual(reader.calls[0][2]['query'], {'ids': {'values': ['p1']}})
            self.assertEqual(result['selected_passage_ids'], ['p1'])
            self.assertEqual(verify_bundle(output, MODEL, DIMENSION), result)
        with self.assertRaisesRegex(ValueError, 'Not every selected passage'):
            read_passages(Reader([passage()]), passage_ids=['p1', 'missing'])
        for selection in ([], ['p1', 'p1'], ['']):
            with self.subTest(selection=selection), self.assertRaises(ValueError):
                read_passages(Reader([passage()]), passage_ids=selection)

    def test_rejects_changed_model_bad_vectors_hashes_and_lossy_metadata(self):
        bad_fields = [
            {'embedding_model': 'different-model'}, {'embedding': [0.0] * DIMENSION},
            {'embedding': [1.0]}, {'embedding': [float('nan')] * DIMENSION},
            {'embedding': [True] * DIMENSION}, {'content_hash': 'stale'},
            {'custom_metadata_that_importer_would_drop': 'important'},
        ]
        for fields in bad_fields:
            with self.subTest(fields=fields), self.assertRaises(ValueError):
                validate_passages([{**passage(), **fields}], MODEL, DIMENSION)

    def test_bundle_roundtrip_keeps_published_graph_bytes_and_lineage(self):
        with tempfile.TemporaryDirectory() as temporary:
            parent = Path(temporary)
            source, output = parent / 'source', parent / 'export'
            row = passage()
            graph_snapshot(source, row)
            result = export_bundle(Reader([row]), output, [('lang-tu-duc', source)], MODEL, DIMENSION)
            self.assertEqual(result['passage_count'], 1)
            self.assertEqual(json.loads((output / 'passages.json').read_text(encoding='utf-8')),
                             {'passages': [row]})
            self.assertEqual(verify_bundle(output, MODEL, DIMENSION), result)
            target = output / 'graphrag/lang-tu-duc'
            for name in snapshot_files(source, 'lang-tu-duc', [row]):
                self.assertEqual((source / name).read_bytes(), (target / name).read_bytes())
            self.assertFalse((target / '.env').exists())
            self.assertFalse((target / 'cache').exists())
            with self.assertRaises(FileExistsError):
                export_bundle(Reader([row]), output, [], MODEL, DIMENSION)
            (output / '.env').write_text('SECRET=unlisted', encoding='utf-8')
            with self.assertRaisesRegex(ValueError, 'unlisted'):
                verify_bundle(output, MODEL, DIMENSION)

    def test_missing_or_stale_graph_source_prevents_partial_publication(self):
        for replacement in (passage('other-id'), {**passage(), 'object_key': 'different-source'}):
            with self.subTest(replacement=replacement), tempfile.TemporaryDirectory() as temporary:
                parent = Path(temporary)
                source, output = parent / 'source', parent / 'export'
                graph_snapshot(source, passage())
                with self.assertRaisesRegex(ValueError, 'absent, stale'):
                    export_bundle(Reader([replacement]), output, [('lang-tu-duc', source)], MODEL, DIMENSION)
                self.assertFalse(output.exists())
                self.assertEqual(sorted(path.name for path in parent.iterdir()), ['source'])

    def test_tampered_published_graph_and_bundle_are_rejected(self):
        with tempfile.TemporaryDirectory() as temporary:
            parent = Path(temporary)
            source, output = parent / 'source', parent / 'export'
            graph_snapshot(source, passage())
            export_bundle(Reader([passage()]), output, [('lang-tu-duc', source)], MODEL, DIMENSION)
            (output / 'graphrag/lang-tu-duc/output/entities.parquet').write_bytes(b'tampered')
            with self.assertRaisesRegex(ValueError, 'checksum'):
                verify_bundle(output, MODEL, DIMENSION)
            (source / 'graph-index.json').write_text('{}', encoding='utf-8')
            with self.assertRaisesRegex(ValueError, 'checksum'):
                snapshot_files(source, 'lang-tu-duc', [passage()])

    def test_inline_graph_credentials_are_not_exported(self):
        for settings in ('api_key: private-literal', "'api_key' : private-literal",
                         'headers: {Authorization: Bearer private-literal}'):
            with self.subTest(settings=settings), tempfile.TemporaryDirectory() as temporary:
                source = Path(temporary) / 'source'
                graph_snapshot(source, passage())
                (source / 'settings.yaml').write_text(settings, encoding='utf-8')
                ready = json.loads((source / 'index-ready.json').read_text())
                ready['settings.yaml'] = digest(source / 'settings.yaml')
                (source / 'index-ready.json').write_text(json.dumps(ready))
                with self.assertRaisesRegex(ValueError, 'inline credentials'):
                    snapshot_files(source, 'lang-tu-duc', [passage()])

    def test_unsafe_archive_paths_cannot_escape_bundle(self):
        with tempfile.TemporaryDirectory() as temporary:
            for name in ('../outside', '/absolute', 'C:/outside', 'input/../../outside', 'input\\outside'):
                with self.subTest(name=name), self.assertRaises(ValueError):
                    safe_file(Path(temporary), name)


if __name__ == '__main__':
    unittest.main()
