import asyncio
import unittest
from apps.backend.api.admin import dashboard
from apps.backend.data.models.knowledge import KnowledgeDocument
from apps.backend.data.models.admin_review import DocumentReview
from apps.backend.data.models.rag_pipeline import RagPipeline,ReindexJob
from apps.backend.tests import test_admin_studio as fixtures

class DashboardTests(unittest.TestCase):
    setUpClass=classmethod(fixtures.StudioTests.setUpClass.__func__)
    create_database=fixtures.StudioTests.create_database
    sql=fixtures.StudioTests.sql
    login=fixtures.StudioTests.login
    headers=staticmethod(fixtures.StudioTests.headers)
    create=fixtures.StudioTests.create
    def setUp(self):
        fixtures.StudioTests.setUp(self)
        async def tables():
            async with self.engine.begin() as connection:
                for model in (KnowledgeDocument,DocumentReview,RagPipeline,ReindexJob):
                    await connection.run_sync(model.__table__.create)
        asyncio.run(tables())
        self.app.include_router(dashboard.router)

    def test_database_totals_and_admin_boundary(self):
        result=self.client.get('/api/admin/dashboard',headers=self.admin)
        self.assertEqual(result.status_code,200,result.text)
        data=result.json()
        self.assertEqual(data['total_heritages'],1)
        self.assertEqual(data['published_heritages'],0)
        self.assertEqual(data['total_documents'],0)
        self.assertEqual(data['storage_bytes'],0)
        self.assertEqual(data['pending_review'],0)
        self.assertEqual(data['recent_activity'][0]['action'],'heritage.create')
        self.assertEqual(result.headers['cache-control'],'private, no-store')
        self.assertIn(self.client.get('/api/admin/dashboard').status_code,(401,403))
