"""Chat retrieval must not call Microsoft global search."""
import json
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import AsyncMock, patch

from apps.backend.services.passages import PassageRepository
from apps.backend.tests.test_opensearch import vectors


class ChatGraphRagTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.row = {'id': '42', 'text': 'Chùa Thiên Mụ được dựng năm 1601.',
                    'object_key': 'raw/temple.pdf', 'content_hash': 'h42', 'bucket': 'knowledge'}
        self.store = AsyncMock()
        self.store.search.return_value = [self.row]
        self.repo = PassageRepository(self.store, embedder=vectors)
        self.query = self.enterContext(patch('apps.backend.services.graphrag.run_global_query',
                                             new_callable=AsyncMock))

    async def test_enabled_graph_stays_off_the_chat_retrieval_path(self):
        with patch.dict(os.environ, {'GRAPHRAG_ENABLED': 'true', 'GRAPHRAG_ROOT': '', 'GRAPHRAG_AREA_ROOTS': '{}'}):
            result = await self.repo.search_evidence('Chùa Thiên Mụ xây năm nào?')
        self.query.assert_not_awaited()
        self.store.get_passages.assert_not_awaited()
        self.assertEqual([item.id for item in result.evidence], ['42'])
        self.assertEqual(result.graph_context, [])
        self.assertEqual(result.evidence[0].retrieval_methods, ('opensearch_hybrid',))

    async def test_prebuilt_index_joins_only_retrieved_passages(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / 'graph-index.json').write_text(json.dumps({'items': [
                {'kind': 'relationship', 'id': 'link', 'source': 'Thiên Mụ', 'target': 'Huế',
                 'source_passage_ids': ['42']},
                {'kind': 'entity', 'id': 'other', 'title': 'Khác', 'source_passage_ids': ['91']},
            ]}), encoding='utf-8')
            with patch.dict(os.environ, {'GRAPHRAG_ENABLED': 'true', 'GRAPHRAG_ROOT': str(root),
                                         'GRAPHRAG_AREA_ROOTS': '{}'}):
                result = await self.repo.search_evidence('Chùa Thiên Mụ xây năm nào?')
        self.query.assert_not_awaited()
        self.assertEqual([item['id'] for item in result.graph_context], ['link'])
        self.assertNotIn('description', result.graph_context[0])

