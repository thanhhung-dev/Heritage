"""Isolated backend tests for member workspace profile fields, R2 grants, and setup tokens."""
from __future__ import annotations

import asyncio
import os
import unittest
from unittest.mock import patch
from uuid import uuid4

from apps.backend.api import member_library
from apps.backend.api.admin import members
from apps.backend.core import email as email_core
from apps.backend.core.r2 import R2Storage
from apps.backend.models.knowledge import KnowledgeDocument
from apps.backend.models.member_workspace import MemberLibraryGrant, MemberSetupToken, MemberWorkspace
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
