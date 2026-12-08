"""Local admin API contract; no calls to the real R2 bucket or PostgreSQL."""
import asyncio
import io
import os
import secrets
import unittest
from datetime import datetime, timedelta, timezone
from unittest.mock import patch

import httpx
from anyio import CancelScope
from botocore.exceptions import ClientError
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy.ext.asyncio import async_sessionmaker, close_all_sessions, create_async_engine
from sqlalchemy import text
from sqlalchemy.pool import StaticPool


class MemoryS3:
    def __init__(self):
        self.objects = {}

    def put_object(self, Bucket, Key, Body=b'', ContentType='application/octet-stream', **kwargs):
        self.objects[Key] = {'body': Body, 'type': ContentType, 'etag': f'"{len(Body)}"'}

    def head_object(self, Bucket, Key):
        if Key not in self.objects:
            raise ClientError({'Error': {'Code': '404'}}, 'HeadObject')
        obj = self.objects[Key]
        return {'ContentLength': len(obj['body']), 'ContentType': obj['type'],
                'ETag': obj['etag'], 'LastModified': datetime.now(timezone.utc)}

    def get_object(self, Bucket, Key, **kwargs):
        obj = self.objects[Key]
        if kwargs.get('IfMatch') and kwargs['IfMatch'] != obj['etag']:
            raise ClientError({'Error': {'Code': 'PreconditionFailed'}}, 'GetObject')
        return {'Body': io.BytesIO(obj['body'][:4096] if kwargs.get('Range') else obj['body'])}

    def copy_object(self, Bucket, Key, CopySource, CopySourceIfMatch):
        source = self.objects[CopySource['Key']]
        assert source['etag'] == CopySourceIfMatch
        self.objects[Key] = dict(source)
        return {'CopyObjectResult': {'ETag': source['etag']}}

    def delete_object(self, Bucket, Key):
        self.objects.pop(Key, None)

    def list_objects_v2(self, Bucket, Prefix, Delimiter=None, MaxKeys=1000, ContinuationToken=None):
        keys = sorted(k for k in self.objects if k.startswith(Prefix))
        folders, files = set(), []
        for key in keys:
            suffix = key[len(Prefix):]
            if Delimiter and '/' in suffix:
                folders.add(Prefix + suffix.split('/')[0] + '/')
            else:
                files.append({'Key': key, 'Size': len(self.objects[key]['body']),
                              'LastModified': datetime.now(timezone.utc)})
        entries = [('folder', x) for x in sorted(folders)] + [('file', x) for x in files]
        start = int(ContinuationToken or 0)
        page = entries[start:start + MaxKeys]
        result = {'CommonPrefixes': [{'Prefix': x} for kind, x in page if kind == 'folder'],
                  'Contents': [x for kind, x in page if kind == 'file'],
                  'IsTruncated': start + MaxKeys < len(entries)}
        if result['IsTruncated']:
            result['NextContinuationToken'] = str(start + MaxKeys)
        return result

    def generate_presigned_url(self, ClientMethod, Params, ExpiresIn):
        return f'https://test.invalid/{Params["Key"]}?signature=test'


class MemoryPassages:
    def __init__(self):
        self.keys = set()

    async def __aenter__(self):
        return self

    async def __aexit__(self, *args):
        pass

    async def source_in_use(self, object_key, bucket):
        return object_key in self.keys


class AdminKnowledgeTests(unittest.TestCase):
    def setUp(self):
        # Import inside the test so RED runs and reports the missing feature.
        from apps.backend.api import admin_knowledge as api
        from apps.backend.data.models.knowledge import KnowledgeDocument, KnowledgeUpload
        from apps.backend.integrations.r2 import R2Storage
        from apps.backend.shared.security import create_access_token, get_auth_db
        from apps.backend.data.models.revoked_token import RevokedToken
        self.api = api
        self.env = self.enterContext(patch.dict(os.environ, {
            'APP_ENVIRONMENT': 'local', 'R2_KNOWLEDGE_PREFIX': 'knowledge/',
            'R2_UPLOAD_MAX_BYTES': '100', 'CORS_ORIGINS': '',
            'JWT_SECRET_KEY': secrets.token_urlsafe(48), 'JWT_ISSUER': '', 'JWT_AUDIENCE': '',
        }))
        # One isolated in-memory database per test, shared with TestClient's loop.
        self.engine = create_async_engine('sqlite+aiosqlite://', poolclass=StaticPool)
        self.addCleanup(lambda: asyncio.run(self.engine.dispose()))
        async def create():
            async with self.engine.begin() as conn:
                await conn.run_sync(lambda c: KnowledgeDocument.metadata.create_all(
                    c, tables=[KnowledgeDocument.__table__, KnowledgeUpload.__table__]))
                await conn.run_sync(lambda c: RevokedToken.__table__.create(c))
                await conn.execute(text('CREATE TABLE roles (id INTEGER PRIMARY KEY, name TEXT)'))
                await conn.execute(text('CREATE TABLE account (id INTEGER PRIMARY KEY, email TEXT, '
                    'username TEXT, password_hash TEXT, is_active BOOLEAN, locked_until TIMESTAMP, role_id INTEGER, '
                    'token_version INTEGER NOT NULL DEFAULT 0)'))
                await conn.execute(text("INSERT INTO roles VALUES (2, 'ADMIN')"))
                await conn.execute(text("INSERT INTO account VALUES (1, 'admin@example.com', 'admin', '', 1, NULL, 2, 0)"))
        asyncio.run(create())
        factory = async_sessionmaker(self.engine, expire_on_commit=False)
        self.factory = factory
        async def database():
            session = factory()
            try:
                yield session
            finally:
                # HTTP error handling can cancel dependency teardown. Wait for
                # SQLite to close before the TestClient stops its event loop.
                with CancelScope(shield=True):
                    await session.close()
        self.s3 = MemoryS3()
        self.storage = R2Storage(client=self.s3, bucket='test-bucket')
        self.passages = MemoryPassages()
        self.enterContext(patch('apps.backend.services.knowledge.PassageStore', return_value=self.passages, create=True))
        app = FastAPI()
        app.include_router(api.router, prefix='/api')
        app.dependency_overrides[api.get_storage] = lambda: self.storage
        app.dependency_overrides[api.get_db] = database
        app.dependency_overrides[get_auth_db] = database
        self.client = self.enterContext(TestClient(app, base_url='http://127.0.0.1:8000',
                                                  client=('127.0.0.1', 50000)))
        # Release any request session before TestClient shuts down its event loop.
        # Windows cannot remove a SQLite file while aiosqlite still owns its handle.
        self.addCleanup(lambda: self.client.portal.call(close_all_sessions))
        self.client.headers['Authorization'] = 'Bearer ' + create_access_token({'sub': '1', 'role': 'admin'})

    def upload(self, *, document_id=None, text=b'Thien Mu nam 1601.', parent='knowledge/hue/'):
        payload = {'parent_prefix': parent, 'filename': 'lich-su.txt',
                   'content_type': 'text/plain', 'size_bytes': len(text)}
        if document_id:
            payload['document_id'] = document_id
        response = self.client.post('/api/admin/uploads', json=payload)
        self.assertEqual(response.status_code, 201, response.text)
        data = response.json()
        from urllib.parse import unquote, urlsplit
        key = unquote(urlsplit(data['upload_url']).path.lstrip('/'))
        self.s3.put_object(Bucket='test-bucket', Key=key, Body=text, ContentType='text/plain')
        return data['upload_id']

    def test_folder_crud_and_pagination_do_not_escape_root(self):
        url = '/api/admin/storage/folders'
        r = self.client.post(url, json={'parent_prefix': 'knowledge/hue/', 'name': 'thien-mu'})
        self.assertEqual(r.status_code, 201, r.text)
        self.s3.put_object(Bucket='test-bucket', Key='knowledge/hue/a.txt', Body=b'a')
        self.s3.put_object(Bucket='test-bucket', Key='private/secret.txt', Body=b'secret')
        first = self.client.get('/api/admin/storage/entries', params={'prefix': 'knowledge/hue/', 'limit': 1}).json()
        self.assertEqual(first['entries'][0]['kind'], 'folder')
        self.assertTrue(first['next_cursor'])
        second = self.client.get('/api/admin/storage/entries', params={
            'prefix': 'knowledge/hue/', 'limit': 1, 'cursor': first['next_cursor']}).json()
        self.assertEqual(second['entries'][0]['key'], 'knowledge/hue/a.txt')
        self.assertEqual(self.client.patch(url, json={
            'prefix': 'knowledge/hue/thien-mu/', 'name': 'linh-mu'}).status_code, 200)
        self.assertEqual(self.client.delete(url, params={'prefix': 'knowledge/hue/linh-mu/'}).status_code, 204)
        for prefix in ['private/', 'knowledge-evil/', 'knowledge/../private/', 'knowledge/%2e%2e/', '/knowledge/']:
            self.assertEqual(self.client.get('/api/admin/storage/entries', params={'prefix': prefix}).status_code, 422)
        self.assertEqual(self.client.delete(url, params={'prefix': 'knowledge/hue/'}).status_code, 409)
        self.assertEqual(self.client.delete(url, params={'prefix': 'knowledge/'}).status_code, 422)

    def test_upload_complete_metadata_replace_and_delete(self):
        upload_id = self.upload()
        complete = f'/api/admin/uploads/{upload_id}/complete'
        response = self.client.post(complete)
        self.assertEqual(response.status_code, 200, response.text)
        doc = response.json()
        doc_id, old_key = doc['id'], doc['object_key']
        self.assertEqual(self.client.post(complete).json()['id'], doc_id)
        # Reusing the signed staging URL cannot alter the completed document.
        staging = next(k for k in self.s3.objects if k.startswith('_admin_uploads/'))
        self.s3.objects[staging]['body'] = b'changed'
        self.assertEqual(self.s3.objects[old_key]['body'], b'Thien Mu nam 1601.')
        path = f'/api/admin/documents/{doc_id}'
        changed = self.client.patch(path, json={'title': 'Thiên Mụ', 'region': 'hue',
                                               'source_url': 'https://example.org/thien-mu'})
        self.assertEqual(changed.status_code, 200, changed.text)
        self.assertEqual(changed.json()['title'], 'Thiên Mụ')
        self.assertEqual(self.client.get('/api/admin/documents', params={'status': 'uploaded'}).json()['items'][0]['id'], doc_id)
        self.assertIn('url', self.client.get(path + '/download-url').json())
        self.assertEqual(self.client.get(path + '/chunks').json()['items'], [])
        replacement = self.upload(document_id=doc_id, text=b'Ban moi 1710.')
        new_doc = self.client.post(f'/api/admin/uploads/{replacement}/complete').json()
        self.assertNotEqual(new_doc['object_key'], old_key)
        self.assertIn(old_key, self.s3.objects)
        self.assertEqual(new_doc['title'], 'Thiên Mụ')
        self.assertEqual(self.client.delete(path).status_code, 204)
        self.assertEqual(self.client.get(path).status_code, 404)
        self.assertEqual(self.client.post(complete).status_code, 409)

    def test_bad_uploads_and_metadata_are_rejected(self):
        for filename, size in [('bad.exe', 5), ('../a.txt', 5), ('a.txt', 101), ('a.txt', 0)]:
            r = self.client.post('/api/admin/uploads', json={'parent_prefix': 'knowledge/',
                'filename': filename, 'content_type': 'text/plain', 'size_bytes': size})
            self.assertEqual(r.status_code, 422, r.text)
        uid = self.upload(text=b'\x00not-text')
        self.assertEqual(self.client.post(f'/api/admin/uploads/{uid}/complete').status_code, 422)
        uid = self.upload()
        doc = self.client.post(f'/api/admin/uploads/{uid}/complete').json()
        self.assertEqual(self.client.patch(f'/api/admin/documents/{doc["id"]}', json={
            'source_url': 'https://example.org/?token=secret'}).status_code, 422)

    def test_deployed_admin_access_preserves_browser_origin_guard(self):
        with patch.dict(os.environ, {'APP_ENVIRONMENT': 'production'}):
            self.assertEqual(self.client.get('/api/admin/storage/entries').status_code, 200)
        self.assertEqual(self.client.post('/api/admin/storage/folders',
            headers={'Origin': 'https://evil.example'}, json={
                'parent_prefix': 'knowledge/', 'name': 'bad'}).status_code, 403)
        self.assertEqual(self.client.get('/api/admin/storage/entries',
            headers={'Host': 'dev-api.worldheritagea.tech'}).status_code, 200)
        self.assertEqual(self.client.get('/api/admin/storage/entries',
            headers={'Origin': 'http://127.0.0.1:8000'}).status_code, 200)

    def test_stale_replacements_do_not_overwrite_newer_document(self):
        uid = self.upload()
        doc = self.client.post(f'/api/admin/uploads/{uid}/complete').json()
        a = self.upload(document_id=doc['id'], text=b'Version A')
        b = self.upload(document_id=doc['id'], text=b'Version B')
        self.assertEqual(self.client.post(f'/api/admin/uploads/{b}/complete').status_code, 200)
        self.assertEqual(self.client.post(f'/api/admin/uploads/{a}/complete').status_code, 409)

    def test_missing_expired_and_mismatched_uploads_do_not_create_documents(self):
        uid = self.upload()
        from apps.backend.data.models.knowledge import KnowledgeUpload
        async def expire():
            async with self.factory() as session:
                row = await session.get(KnowledgeUpload, uid)
                row.expires_at = datetime.now(timezone.utc) - timedelta(seconds=1)
                await session.commit()
        asyncio.run(expire())
        self.assertEqual(self.client.post(f'/api/admin/uploads/{uid}/complete').status_code, 409)
        self.assertEqual(self.client.post('/api/admin/uploads/00000000-0000-0000-0000-000000000000/complete').status_code, 404)
        uid = self.upload()
        staging = next(k for k in self.s3.objects if uid in k)
        self.s3.objects[staging]['body'] = b'wrong size'
        self.assertEqual(self.client.post(f'/api/admin/uploads/{uid}/complete').status_code, 422)
        self.assertEqual(self.client.get('/api/admin/documents').json()['items'], [])

    def test_indexed_documents_are_protected_and_chunks_are_bounded(self):
        from apps.backend.integrations.search import PassageStore
        from apps.backend.integrations.embedding import EMBEDDING_ID
        from apps.backend.data.models.knowledge import KnowledgeDocument
        uid = self.upload()
        doc = self.client.post(f'/api/admin/uploads/{uid}/complete').json()
        async def indexed():
            async with self.factory() as session:
                row = await session.get(KnowledgeDocument, doc['id'])
                row.status = 'indexed'
                await session.commit()
        asyncio.run(indexed())
        path = f'/api/admin/documents/{doc["id"]}'
        self.assertEqual(self.client.delete(path).status_code, 409)
        self.assertEqual(self.client.patch(path, json={'title': 'changed'}).status_code, 409)
        def search(request):
            import json
            body = json.loads(request.content)
            filters = body['query']['bool']['filter']
            self.assertIn({'term': {'object_key': doc['object_key']}}, filters)
            self.assertIn({'term': {'bucket': 'test-bucket'}}, filters)
            self.assertIn({'term': {'embedding_model': EMBEDDING_ID}}, filters)
            hits = [{'sort': [str(i)], '_id': str(i), '_source': {'text': f'chunk {i}'}}
                    for i in ([2] if body.get('search_after') == ['1'] else [1, 2])]
            return httpx.Response(200, json={'hits': {'hits': hits}})
        def store():
            return PassageStore(client=httpx.AsyncClient(transport=httpx.MockTransport(search)))
        with patch.object(self.api, 'PassageStore', side_effect=store):
            first = self.client.get(path + '/chunks', params={'limit': 1}).json()
            self.assertEqual(first['items'], [{'id': '1', 'text': 'chunk 1'}])
            self.assertEqual(first['next_cursor'], '1')
            second = self.client.get(path + '/chunks', params={'limit': 1, 'cursor': first['next_cursor']}).json()
            self.assertEqual(second['items'], [{'id': '2', 'text': 'chunk 2'}])
            self.assertIsNone(second['next_cursor'])

    def test_actual_app_registers_admin_router(self):
        from apps.backend.app import app
        paths = app.openapi()['paths']
        self.assertIn('/api/admin/storage/entries', paths)
        self.assertIn('/api/admin/uploads/{upload_id}/complete', paths)

    def test_missing_configuration_returns_actionable_503_without_network(self):
        self.client.app.dependency_overrides.pop(self.api.get_db)
        with patch.dict(self.api.AsyncSessionLocal.kw, {'bind': None}):
            r = self.client.get('/api/admin/documents')
        self.assertEqual(r.status_code, 503)
        self.assertIn('DATABASE_URL', r.json()['detail'])
        self.client.app.dependency_overrides.pop(self.api.get_storage)
        with patch.dict(os.environ, {'R2_BUCKET': ''}):
            r = self.client.get('/api/admin/storage/entries')
        self.assertEqual(r.status_code, 503)
        self.assertIn('R2_BUCKET', r.json()['detail'])

    def test_existing_file_registration_and_real_index_guard(self):
        key = 'knowledge/hue/old.txt'
        self.s3.put_object(Bucket='test-bucket', Key=key, Body=b'Historical text.', ContentType='text/plain')
        r = self.client.post('/api/admin/documents', json={'object_key': key, 'title': 'Tài liệu cũ'})
        self.assertEqual(r.status_code, 201, r.text)
        self.assertEqual(r.json()['title'], 'Tài liệu cũ')
        self.assertEqual(self.client.post('/api/admin/documents', json={'object_key': key}).status_code, 409)
        self.passages.keys.add(key)
        self.assertEqual(self.client.delete(f'/api/admin/documents/{r.json()["id"]}').status_code, 409)
        self.assertIn(key, self.s3.objects)

    def test_r2_errors_do_not_leak_credentials_and_folders_are_not_recursive(self):
        with patch.object(self.s3, 'list_objects_v2', side_effect=ClientError(
                {'Error': {'Code': 'AccessDenied', 'Message': 'secret-value'}}, 'ListObjectsV2')):
            r = self.client.get('/api/admin/storage/entries')
        self.assertEqual(r.status_code, 503)
        self.assertNotIn('secret-value', r.text)
        for action, data in [('post', {'parent_prefix': 'knowledge/', 'name': 'empty'}),
                             ('post', {'parent_prefix': 'knowledge/', 'name': 'empty'})]:
            r = getattr(self.client, action)('/api/admin/storage/folders', json=data)
        self.assertEqual(r.status_code, 409)
        self.s3.put_object(Bucket='test-bucket', Key='knowledge/empty/deep/file.txt', Body=b'x')
        r = self.client.patch('/api/admin/storage/folders', json={'prefix': 'knowledge/empty/', 'name': 'new'})
        self.assertEqual(r.status_code, 409)
        self.assertIn('knowledge/empty/deep/file.txt', self.s3.objects)

    def test_registered_content_editor_creates_revision_and_preserves_original(self):
        uid = self.upload()
        doc = self.client.post(f'/api/admin/uploads/{uid}/complete').json()
        path = f'/api/admin/documents/{doc["id"]}/content'
        original = self.client.get(path)
        self.assertEqual(original.status_code, 200, original.text)
        self.assertEqual(original.json()['content'], 'Thien Mu nam 1601.')
        content = '  Di sản Việt Nam\n\n'
        update = {'content': content, 'expected_revision': doc['revision'], 'expected_etag': doc['etag']}
        saved = self.client.put(path, json=update)
        self.assertEqual(saved.status_code, 200, saved.text)
        result = saved.json()
        self.assertEqual(result['revision'], doc['revision'] + 1)
        self.assertNotEqual(result['object_key'], doc['object_key'])
        self.assertEqual(result['status'], 'uploaded')
        self.assertEqual(self.s3.objects[doc['object_key']]['body'], b'Thien Mu nam 1601.')
        self.assertEqual(self.client.get(path).json()['content'], content)
        self.assertEqual(self.client.put(path, json=update).status_code, 409)
        self.assertEqual(self.s3.objects[result['object_key']]['body'], content.encode())

    def test_registered_content_checks_r2_drift_processing_and_utf8_byte_limit(self):
        uid = self.upload()
        doc = self.client.post(f'/api/admin/uploads/{uid}/complete').json()
        path = f'/api/admin/documents/{doc["id"]}/content'
        update = {'content': 'Updated', 'expected_revision': doc['revision'], 'expected_etag': doc['etag']}
        self.s3.objects[doc['object_key']]['etag'] = '"external-change"'
        self.assertEqual(self.client.get(path).status_code, 409)
        self.assertEqual(self.client.put(path, json=update).status_code, 409)
        self.s3.objects[doc['object_key']]['etag'] = doc['etag']
        self.assertEqual(self.client.put(path, json={**update, 'content': 'ế' * 50000}).status_code, 422)
        self.assertEqual(self.client.put(path, json={**update, 'content': 'bad\x00text'}).status_code, 422)
        from apps.backend.data.models.knowledge import KnowledgeDocument
        async def processing():
            async with self.factory() as session:
                row = await session.get(KnowledgeDocument, doc['id'])
                row.status = 'processing'
                await session.commit()
        asyncio.run(processing())
        self.assertEqual(self.client.put(path, json=update).status_code, 409)

    def test_authenticated_upload_proxy_checks_size_type_expiry_and_completed_session(self):
        ticket = self.client.post('/api/admin/uploads', json={'parent_prefix': 'knowledge/hue/',
            'filename': 'replacement.json', 'content_type': 'application/json', 'size_bytes': 7}).json()
        self.assertTrue(ticket['object_key'].endswith('-replacement.json'))
        path = f'/api/admin/uploads/{ticket["upload_id"]}/content'
        self.assertEqual(self.client.put(path, content=b'{"a":1}', headers={'Content-Type': 'text/plain'}).status_code, 422)
        self.assertEqual(self.client.put(path, content=b'{"a":123}', headers={'Content-Type': 'application/json'}).status_code, 413)
        self.assertEqual(self.client.put(path, content=b'{"a":1}', headers={'Content-Type': 'application/json'}).status_code, 204)
        complete = self.client.post(f'/api/admin/uploads/{ticket["upload_id"]}/complete')
        self.assertEqual(complete.status_code, 200, complete.text)
        self.assertEqual(complete.json()['object_key'], ticket['object_key'])
        self.assertEqual(self.client.put(path, content=b'{"b":2}', headers={'Content-Type': 'application/json'}).status_code, 409)
        self.assertEqual(self.client.get(f'/api/admin/documents/{complete.json()["id"]}/content').json()['content'], '{"a":1}')

    def test_pdf_content_and_missing_objects_are_checked_before_complete(self):
        r = self.client.post('/api/admin/uploads', json={'parent_prefix': 'knowledge/',
            'filename': 'paper.pdf', 'content_type': 'application/pdf', 'size_bytes': 5}).json()
        self.assertEqual(self.client.post(f'/api/admin/uploads/{r["upload_id"]}/complete').status_code, 404)
        from urllib.parse import urlsplit
        key = urlsplit(r['upload_url']).path.lstrip('/')
        self.s3.put_object(Bucket='test-bucket', Key=key, Body=b'wrong', ContentType='application/pdf')
        self.assertEqual(self.client.post(f'/api/admin/uploads/{r["upload_id"]}/complete').status_code, 422)
        self.s3.put_object(Bucket='test-bucket', Key=key, Body=b'%PDF-', ContentType='application/pdf')
        self.assertEqual(self.client.post(f'/api/admin/uploads/{r["upload_id"]}/complete').status_code, 200)


if __name__ == '__main__':
    unittest.main()
