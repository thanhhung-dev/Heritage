import asyncio
import unittest
from apps.backend.data.models.admin_audit import AdminAuditEvent
from apps.backend.services.admin_audit import record_event, safe_metadata
from apps.backend.tests.test_admin_reviews import ReviewTests


class AuditTests(ReviewTests):
    def test_redaction_removes_nested_credentials_and_signed_url_queries(self):
        value = safe_metadata({'password': 'secret', 'nested': {'access_token': 'secret', 'revision': 3},
            'url': 'https://user:secret@example.com/doc.pdf?X-Amz-Signature=secret#token'})
        self.assertNotIn('secret', str(value))
        self.assertEqual(value['nested'], {'revision': 3})
        self.assertEqual(value['url'], 'https://example.com/doc.pdf')

    def test_pagination_filters_and_rolled_back_events(self):
        async def seed():
            async with self.factory() as db:
                for index in range(4):
                    await record_event(db, 1, 'heritage.update', 'heritage', index, metadata={'revision': index})
                await db.commit()
            async with self.factory() as db:
                await record_event(db, 1, 'never.committed', 'heritage', 99)
                await db.rollback()
        asyncio.run(seed())
        first = self.client.get('/api/admin/audit-log?limit=2', headers=self.admin).json()
        second = self.client.get('/api/admin/audit-log', headers=self.admin,
            params={'limit': 2, 'before_id': first['next_before_id']}).json()
        self.assertEqual(len({row['id'] for row in first['items'] + second['items']}), 4)
        self.assertIsNone(second['next_before_id'])
        self.assertEqual(self.client.get('/api/admin/audit-log?action=never.committed', headers=self.admin).json()['items'], [])
        self.assertEqual(self.client.get('/api/admin/audit-log?q=%25', headers=self.admin).json()['items'], [])
        self.assertEqual(self.client.get('/api/admin/audit-log?limit=1000', headers=self.admin).status_code, 422)
