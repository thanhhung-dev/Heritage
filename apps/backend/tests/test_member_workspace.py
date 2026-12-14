"""Isolated backend tests for member workspace profile fields, R2 grants, and setup tokens."""
from __future__ import annotations

import asyncio
import os
import unittest
from concurrent.futures import ThreadPoolExecutor
from unittest.mock import patch
from urllib.parse import parse_qs, urlparse
from uuid import uuid4

from apps.backend.api import member_library
from apps.backend.api.admin import members
from apps.backend.integrations import email as email_core
from apps.backend.integrations.r2 import R2Storage
from apps.backend.data.models.knowledge import KnowledgeDocument
from apps.backend.data.models.member_workspace import MemberLibraryGrant, MemberSetupToken, MemberWorkspace
from apps.backend.services.member_setup import hash_setup_token, issue_setup_token
from apps.backend.tests import test_admin_auth as fixtures


class FakeR2:
    """In-memory R2 stand-in keyed by prefix for deterministic catalog and presign tests."""

    def __init__(self, *, client=None, bucket=None):
        self.bucket = bucket or os.environ.get('R2_KNOWLEDGE_BUCKET', 'heritage-knowledge')

    def call(self, operation, **kwargs):
        if operation != 'list_objects_v2':
            raise AssertionError(f'Unexpected R2 operation: {operation}')
        prefix = kwargs.get('Prefix', '')
        delimiter = kwargs.get('Delimiter')
        if delimiter == '/' and prefix == '':
            return {
                'CommonPrefixes': [{'Prefix': 'hoi-an/'}, {'Prefix': 'da-nang/'}, {'Prefix': 'hue/'}],
            }
        known = {
            'hue/': [{'Key': 'hue/imperial-city.pdf'}],
            'da-nang/': [{'Key': 'da-nang/marble-mountains.pdf'}],
            'hoi-an/': [{'Key': 'hoi-an/japanese-bridge.pdf'}],
        }
        return {'Contents': known.get(prefix, [])}

    def presign(self, operation, key, *, filename=None, expires_in=600):
        return f'https://r2.example.test/{self.bucket}/{key}?download={filename or "file"}'


class MemberWorkspaceTests(unittest.TestCase):
    setUpClass = classmethod(fixtures.AdminAuthTests.setUpClass.__func__)
    sql = fixtures.AdminAuthTests.sql
    login = fixtures.AdminAuthTests.login
    headers = staticmethod(fixtures.AdminAuthTests.headers)

    async def create_database(self):
        await fixtures.AdminAuthTests.create_database(self)
        async with self.engine.begin() as conn:
            await conn.run_sync(lambda sync: MemberWorkspace.__table__.create(sync))
            await conn.run_sync(lambda sync: MemberLibraryGrant.__table__.create(sync))
            await conn.run_sync(lambda sync: MemberSetupToken.__table__.create(sync))
            await conn.run_sync(lambda sync: KnowledgeDocument.__table__.create(sync))

    def setUp(self):
        fixtures.AdminAuthTests.setUp(self)
        self.app.include_router(members.router)
        self.app.include_router(member_library.router)
        email_core._email_service = None
        self.enterContext(patch.dict(os.environ, {'R2_KNOWLEDGE_BUCKET': 'heritage-knowledge'}, clear=False))
        self.admin = self.headers(self.login().json()['access_token'])

    def tearDown(self):
        email_core._email_service = None

    def test_concurrent_setup_requests_can_claim_a_token_only_once(self):
        self.sql('INSERT INTO member_workspace (account_id, setup_required) VALUES (2, 1)')

        async def issue():
            async with self.factory() as db:
                token = await issue_setup_token(db, 2)
                await db.commit()
                return token

        token = asyncio.run(issue())
        def complete(_):
            return self.client.post('/api/auth/setup-password', json={
                'token': token, 'new_password': self.password,
            }).status_code

        with ThreadPoolExecutor(max_workers=2) as executor:
            statuses = sorted(executor.map(complete, range(2)))
        self.assertEqual(statuses, [200, 400])

    def test_capabilities_and_r2_library_catalog(self):
        caps = self.client.get('/api/admin/members/capabilities', headers=self.admin)
        self.assertEqual(caps.status_code, 200, caps.text)
        self.assertEqual(caps.json(), {
            'workspace_ready': True,
            'setup_email': False,
            'library_permissions': True,
            'last_active': True,
        })

        with patch('apps.backend.services.member_libraries.R2Storage', FakeR2):
            libs = self.client.get('/api/admin/members/libraries', headers=self.admin)
        self.assertEqual(libs.status_code, 200, libs.text)
        self.assertEqual([item['prefix'] for item in libs.json()], ['', 'da-nang/', 'hoi-an/', 'hue/'])

        with patch.dict(os.environ, {'R2_KNOWLEDGE_BUCKET': ''}):
            missing_bucket = self.client.get('/api/admin/members/libraries', headers=self.admin)
        self.assertEqual(missing_bucket.status_code, 503)

    def test_create_search_edit_profile_and_library_scopes(self):
        payload = {
            'full_name': 'Nguyen Van An',
            'email': 'an.nguyen@example.com',
            'password': self.password,
            'role_id': 1,
            'library_scopes': [{'bucket': 'heritage-knowledge', 'prefix': 'hue/', 'label': 'hue'}],
            'send_setup_email': False,
        }
        with patch('apps.backend.services.member_libraries.R2Storage', FakeR2):
            created = self.client.post('/api/admin/members', json=payload, headers=self.admin)
        self.assertEqual(created.status_code, 201, created.text)
        body = created.json()
        self.assertEqual(body['full_name'], 'Nguyen Van An')
        self.assertEqual(body['setup_email_status'], 'not_requested')
        self.assertEqual([s['prefix'] for s in body['library_scopes']], ['hue/'])

        search = self.client.get('/api/admin/members', params={'q': 'Van An'}, headers=self.admin)
        self.assertEqual(search.status_code, 200)
        self.assertEqual(search.json()['total'], 1)
        self.assertEqual(search.json()['items'][0]['id'], body['id'])

        with patch('apps.backend.services.member_libraries.R2Storage', FakeR2):
            updated = self.client.patch(
                f"/api/admin/members/{body['id']}",
                json={
                    'expected_updated_at': body['updated_at'],
                    'full_name': 'Nguyen Van Binh',
                    'email': 'binh.nguyen@example.com',
                    'library_scopes': [
                        {'bucket': 'heritage-knowledge', 'prefix': 'da-nang/', 'label': 'da-nang'},
                        {'bucket': 'heritage-knowledge', 'prefix': 'hue/', 'label': 'hue'},
                    ],
                },
                headers=self.admin,
            )
        self.assertEqual(updated.status_code, 200, updated.text)
        edited = updated.json()
        self.assertEqual(edited['full_name'], 'Nguyen Van Binh')
        self.assertEqual(edited['email'], 'binh.nguyen@example.com')
        self.assertEqual([s['prefix'] for s in edited['library_scopes']], ['da-nang/', 'hue/'])

        stale = self.client.patch(
            f"/api/admin/members/{body['id']}",
            json={'expected_updated_at': body['updated_at'], 'full_name': 'Stale'},
            headers=self.admin,
        )
        self.assertEqual(stale.status_code, 409)

    def test_member_library_endpoint_enforces_prefix_grants(self):
        hue_doc = str(uuid4())
        danang_doc = str(uuid4())
        self.sql(
            """INSERT INTO knowledge_document
            (id, title, bucket, object_key, filename, content_type, size_bytes, etag, revision, status, created_at, updated_at)
            VALUES (:id, :title, 'heritage-knowledge', :key, :filename, 'application/pdf', 1024, 'e1', 1, 'indexed', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)""",
            [
                {'id': hue_doc, 'title': 'Hue Citadels', 'key': 'hue/citadels.pdf', 'filename': 'citadels.pdf'},
                {'id': danang_doc, 'title': 'Da Nang Bay', 'key': 'da-nang/bay.pdf', 'filename': 'bay.pdf'},
            ],
        )
        with patch('apps.backend.services.member_libraries.R2Storage', FakeR2):
            created = self.client.post(
                '/api/admin/members',
                json={
                    'full_name': 'Scoped Researcher',
                    'email': 'scoped@example.com',
                    'password': self.password,
                    'role_id': 1,
                    'library_scopes': [{'bucket': 'heritage-knowledge', 'prefix': 'hue/', 'label': 'hue'}],
                },
                headers=self.admin,
            )
        self.assertEqual(created.status_code, 201, created.text)
        member_login = self.client.post(
            '/api/auth/login',
            json={'email': 'scoped@example.com', 'password': self.password},
        )
        self.assertEqual(member_login.status_code, 200, member_login.text)
        member_headers = self.headers(member_login.json()['access_token'])

        docs = self.client.get('/api/member-library/documents', headers=member_headers)
        self.assertEqual(docs.status_code, 200, docs.text)
        self.assertEqual([item['id'] for item in docs.json()['items']], [hue_doc])

        with patch('apps.backend.api.member_library.R2Storage', FakeR2):
            allowed_url = self.client.get(f'/api/member-library/documents/{hue_doc}/download-url', headers=member_headers)
            denied_url = self.client.get(f'/api/member-library/documents/{danang_doc}/download-url', headers=member_headers)
        self.assertEqual(allowed_url.status_code, 200, allowed_url.text)
        self.assertIn('hue/citadels.pdf', allowed_url.json()['url'])
        self.assertEqual(denied_url.status_code, 404)

        admin_docs = self.client.get('/api/member-library/documents', headers=self.admin)
        self.assertEqual(admin_docs.status_code, 200)
        self.assertEqual({item['id'] for item in admin_docs.json()['items']}, {hue_doc, danang_doc})

    def test_setup_email_token_lifecycle_resend_and_last_active_tracking(self):
        unconfigured = self.client.post(
            '/api/admin/members',
            json={
                'full_name': 'Pending Invite',
                'email': 'invite@example.com',
                'role_id': 1,
                'send_setup_email': True,
            },
            headers=self.admin,
        )
        self.assertEqual(unconfigured.status_code, 503)

        sent_links = []

        def fake_send(to_email, setup_link, full_name=None):
            sent_links.append((to_email, setup_link, full_name))
            return True

        email_core.init_email_service(
            email_core.EmailConfig('smtp.example.test', 587, 'user', 'pass', 'noreply@example.com')
        )
        with patch.dict(os.environ, {'FRONTEND_URL': 'https://heritage.example.com'}):
            caps = self.client.get('/api/admin/members/capabilities', headers=self.admin)
            self.assertTrue(caps.json()['setup_email'])
            with patch('apps.backend.services.member_setup.send_account_setup_email', side_effect=fake_send):
                created = self.client.post(
                    '/api/admin/members',
                    json={
                        'full_name': 'Tran Thi Hoa',
                        'email': 'hoa.tran@example.com',
                        'role_id': 1,
                        'send_setup_email': True,
                    },
                    headers=self.admin,
                )
        self.assertEqual(created.status_code, 201, created.text)
        body = created.json()
        self.assertTrue(body['setup_required'])
        self.assertEqual(body['setup_email_status'], 'sent')
        self.assertEqual(len(sent_links), 1)
        first_token = parse_qs(urlparse(sent_links[0][1]).query)['token'][0]
        self.assertNotIn(first_token, created.text)
        stored_hashes = [row[0] for row in self.sql('SELECT token_hash FROM member_setup_token WHERE account_id=:id', {'id': body['id']})]
        self.assertEqual(stored_hashes, [hash_setup_token(first_token)])

        blocked_login = self.client.post(
            '/api/auth/login',
            json={'email': 'hoa.tran@example.com', 'password': self.password},
        )
        self.assertEqual(blocked_login.status_code, 401)

        # Even if a password exists, setup_required=True blocks login with 403.
        self.sql("INSERT INTO member_workspace (account_id, full_name, setup_required) VALUES (2, 'Existing User', 1)")
        pending_user_login = self.client.post(
            '/api/auth/login',
            json={'email': 'user@example.com', 'password': self.password},
        )
        self.assertEqual(pending_user_login.status_code, 403)

        with patch.dict(os.environ, {'FRONTEND_URL': 'https://heritage.example.com'}):
            with patch('apps.backend.services.member_setup.send_account_setup_email', side_effect=fake_send):
                resent = self.client.post(
                    f"/api/admin/members/{body['id']}/setup-email",
                    json={'expected_updated_at': body['updated_at']},
                    headers=self.admin,
                )
        self.assertEqual(resent.status_code, 200, resent.text)
        self.assertEqual(resent.json(), {'status': 'sent'})
        second_token = parse_qs(urlparse(sent_links[1][1]).query)['token'][0]
        self.assertNotEqual(first_token, second_token)

        old_token_resp = self.client.post(
            '/api/auth/setup-password',
            json={'token': first_token, 'new_password': self.password},
        )
        self.assertEqual(old_token_resp.status_code, 400)

        short_password_resp = self.client.post(
            '/api/auth/setup-password',
            json={'token': second_token, 'new_password': 'short'},
        )
        self.assertEqual(short_password_resp.status_code, 422)

        completed = self.client.post(
            '/api/auth/setup-password',
            json={'token': second_token, 'new_password': self.password},
        )
        self.assertEqual(completed.status_code, 200, completed.text)

        # Password setup itself is not a successful sign-in.
        activity = self.sql('SELECT last_active_at FROM member_workspace WHERE account_id=:id', {'id': body['id']})
        self.assertIsNone(activity[0][0])

        replay = self.client.post(
            '/api/auth/setup-password',
            json={'token': second_token, 'new_password': self.password},
        )
        self.assertEqual(replay.status_code, 400)

        after_setup = self.client.get('/api/admin/members', params={'q': 'hoa.tran@example.com'}, headers=self.admin).json()['items'][0]
        with patch.dict(os.environ, {'FRONTEND_URL': 'https://heritage.example.com'}):
            resend_completed = self.client.post(
                f"/api/admin/members/{body['id']}/setup-email",
                json={'expected_updated_at': after_setup['updated_at']},
                headers=self.admin,
            )
        self.assertEqual(resend_completed.status_code, 409)
        self.assertIn('already completed', resend_completed.text)

        signed_in = self.client.post(
            '/api/auth/login',
            json={'email': 'hoa.tran@example.com', 'password': self.password},
        )
        self.assertEqual(signed_in.status_code, 200, signed_in.text)

        refreshed = self.client.get('/api/admin/members', params={'q': 'hoa.tran@example.com'}, headers=self.admin)
        self.assertEqual(refreshed.status_code, 200)
        member_row = refreshed.json()['items'][0]
        self.assertFalse(member_row['setup_required'])
        self.assertIsNotNone(member_row['last_active_at'])
