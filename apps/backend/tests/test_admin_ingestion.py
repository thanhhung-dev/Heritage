import asyncio
import unittest
from types import SimpleNamespace
from unittest.mock import Mock
from uuid import uuid4
from apps.backend.data.models.admin_review import DocumentReview
from apps.backend.tests import test_rag_pipeline_api as base
from apps.backend.services.reindex_worker import run_next


class IngestionTests(unittest.TestCase):
    setUpClass = classmethod(base.PipelineApiTests.setUpClass.__func__)
    create_database = base.PipelineApiTests.create_database
    sql = base.PipelineApiTests.sql
    login = base.PipelineApiTests.login
    headers = staticmethod(base.PipelineApiTests.headers)
    pipeline = base.PipelineApiTests.pipeline

    def setUp(self):
        base.PipelineApiTests.setUp(self)
        async def create():
            async with self.engine.begin() as connection:
                await connection.run_sync(DocumentReview.__table__.create)
        asyncio.run(create())

    def approve(self):
        self.sql('''INSERT INTO admin_document_review
            (id,document_id,document_revision,status,note,submitted_by,document_snapshot,created_at,updated_at)
            VALUES (:id,:document,1,'approved','Checked',1,'{}',CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)''',
            {'id': str(uuid4()), 'document': self.document_id})

    def trigger(self, pipeline):
        return self.client.post(f"/api/admin/rag/pipelines/{pipeline['id']}/reindex", json={'document_ids': [self.document_id]})

    def test_only_current_approved_revisions_can_be_queued(self):
        pipeline = self.pipeline()
        self.assertEqual(self.trigger(pipeline).status_code, 409)
        self.assertEqual(self.sql('SELECT COUNT(*) FROM rag_reindex_job')[0][0], 0)
        self.approve()
        self.assertEqual(self.trigger(pipeline).status_code, 202)
        self.sql("UPDATE rag_reindex_job SET status='FAILED',active_slot=NULL")
        self.sql('UPDATE knowledge_document SET revision=2')
        self.assertEqual(self.trigger(pipeline).status_code, 409)

    def test_retry_creates_a_new_attempt_and_preserves_failed_history(self):
        pipeline = self.pipeline(); self.approve()
        original = self.trigger(pipeline).json()
        self.sql("UPDATE rag_reindex_job SET status='FAILED',active_slot=NULL")
        retried = self.client.post(f"/api/admin/rag/jobs/{original['id']}/retry")
        self.assertEqual(retried.status_code, 202, retried.text)
        self.assertNotEqual(retried.json()['id'], original['id'])
        failed = self.client.get('/api/admin/rag/jobs?status=FAILED').json()['items']
        self.assertEqual([row['id'] for row in failed], [original['id']])
        self.assertEqual(self.client.post(f"/api/admin/rag/jobs/{retried.json()['id']}/retry").status_code, 409)
        self.assertEqual(self.client.post(f"/api/admin/rag/jobs/{original['id']}/retry").status_code, 409)

    def test_retry_rejects_changed_configuration_and_sources(self):
        pipeline = self.pipeline(); self.approve()
        original = self.trigger(pipeline).json()
        self.sql("UPDATE rag_reindex_job SET status='FAILED',active_slot=NULL")
        self.sql('UPDATE rag_pipeline SET revision=2')
        url = f"/api/admin/rag/jobs/{original['id']}/retry"
        self.assertEqual(self.client.post(url).status_code, 409)
        self.sql('UPDATE rag_pipeline SET revision=1')
        self.sql("UPDATE knowledge_document SET etag='changed'")
        self.assertEqual(self.client.post(url).status_code, 409)

    def test_worker_rechecks_approval_before_touching_external_sources(self):
        pipeline = self.pipeline(); self.approve()
        job = self.trigger(pipeline).json()
        self.sql("UPDATE admin_document_review SET status='changes_requested'")
        storage = SimpleNamespace(bucket='test-bucket', call=Mock(side_effect=AssertionError('R2 must not be read')))
        asyncio.run(run_next(self.factory, storage=storage, store=SimpleNamespace(), embedder=Mock()))
        result = self.client.get(f"/api/admin/rag/jobs/{job['id']}").json()
        self.assertEqual(result['status'], 'FAILED')
        storage.call.assert_not_called()
