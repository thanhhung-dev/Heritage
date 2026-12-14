"""Real auth and relational transactions, using an isolated disposable database."""
import asyncio
import unittest
from uuid import uuid4
from apps.backend.api.admin import audit, reviews
from apps.backend.data.models.admin_audit import AdminAuditEvent
from apps.backend.data.models.admin_review import DocumentReview
from apps.backend.data.models.knowledge import KnowledgeDocument
from apps.backend.tests import test_admin_auth as fixtures


class ReviewTests(unittest.TestCase):
    setUpClass = classmethod(fixtures.AdminAuthTests.setUpClass.__func__)
    create_database = fixtures.AdminAuthTests.create_database
    sql = fixtures.AdminAuthTests.sql
    login = fixtures.AdminAuthTests.login
    headers = staticmethod(fixtures.AdminAuthTests.headers)

    def setUp(self):
        fixtures.AdminAuthTests.setUp(self)
        async def tables():
            async with self.engine.begin() as connection:
                for model in (KnowledgeDocument, AdminAuditEvent, DocumentReview):
                    await connection.run_sync(model.__table__.create)
            async with self.factory() as db:
                row = KnowledgeDocument(id=str(uuid4()), title='Actual fixture document', filename='history.pdf',
                    region='Central', bucket='knowledge-heritage', object_key='hue/history.pdf',
                    content_type='application/pdf', size_bytes=128, etag='fixture-etag', revision=1, status='uploaded')
                db.add(row)
                await db.commit()
                return row.id
        self.document_id = asyncio.run(tables())
        self.app.include_router(reviews.router)
        self.app.include_router(reviews.workflow_router)
        self.app.include_router(audit.router)
        self.admin = self.headers(self.login().json()['access_token'])

    def submit(self, **extra):
        return self.client.post('/api/admin/reviews', headers=self.admin,
            json={'document_id': self.document_id, 'expected_revision': 1, **extra})

    def test_submit_decision_and_transactional_audit(self):
        submitted = self.submit(note='Verify the source')
        self.assertEqual(submitted.status_code, 201, submitted.text)
        review = submitted.json()
        self.assertEqual(review['status'], 'pending')
        self.assertEqual(self.submit().status_code, 409)
        queue = self.client.get('/api/admin/reviews?status=pending', headers=self.admin).json()['items']
        self.assertEqual(queue[0]['id'], review['id'])
        decided = self.client.post(f"/api/admin/reviews/{review['id']}/decision", headers=self.admin,
            json={'status': 'approved', 'expected_revision': 1, 'note': 'Sources checked'})
        self.assertEqual(decided.status_code, 200, decided.text)
        self.assertEqual(decided.json()['decided_by'], 1)
        events = self.client.get('/api/admin/audit-log', headers=self.admin)
        self.assertEqual(events.status_code, 200, events.text)
        self.assertEqual([row['action'] for row in events.json()['items']], ['review.approved', 'review.submit'])
        self.assertEqual(events.headers['cache-control'], 'private, no-store')

    def test_revision_conflicts_and_change_reason_are_enforced(self):
        review = self.submit().json()
        url = f"/api/admin/reviews/{review['id']}/decision"
        self.assertEqual(self.client.post(url, headers=self.admin, json={
            'status': 'changes_requested', 'expected_revision': 1, 'note': '  '}).status_code, 422)
        self.sql('UPDATE knowledge_document SET revision=2 WHERE id=:id', {'id': self.document_id})
        self.sql("UPDATE knowledge_document SET title='New revision title' WHERE id=:id", {'id': self.document_id})
        original = self.client.get('/api/admin/reviews', headers=self.admin).json()['items'][0]
        self.assertEqual(original['title'], 'Actual fixture document')
        response = self.client.post(url, headers=self.admin, json={'status': 'approved', 'expected_revision': 1})
        self.assertEqual(response.status_code, 409)
        self.assertEqual(len(self.sql('SELECT id FROM admin_audit_event')), 1)

    def test_review_and_audit_require_current_admin_identity(self):
        self.assertEqual(self.client.get('/api/admin/reviews').status_code, 401)
        token = self.client.post('/api/auth/login', json={'email': 'user@example.com', 'password': self.password}).json()['access_token']
        for url in ('/api/admin/reviews', '/api/admin/audit-log'):
            self.assertEqual(self.client.get(url, headers=self.headers(token)).status_code, 403)

    def test_document_workflow_tracks_current_review_revision(self):
        path=f'/api/admin/documents/{self.document_id}/workflow'
        self.assertEqual(self.client.get(path,headers=self.admin).json()['review_status'],'not_submitted')
        self.assertEqual(self.submit().status_code,201)
        self.assertEqual(self.client.get(path,headers=self.admin).json()['review_status'],'pending')
