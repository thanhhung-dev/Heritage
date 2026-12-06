import asyncio
import unittest
from unittest.mock import patch
from apps.backend.api.admin import assets
from apps.backend.integrations.assets import configure_asset_policy
from apps.backend.integrations.r2 import R2Storage
from apps.backend.data.models.admin_asset import AdminAssetUpload
from apps.backend.data.models.admin_audit import AdminAuditEvent
from apps.backend.tests import test_admin_auth as fixtures
from apps.backend.tests.test_admin_knowledge import MemoryS3
from apps.backend.services.asset_validation import validate_svg


class AssetTests(unittest.TestCase):
    setUpClass = classmethod(fixtures.AdminAuthTests.setUpClass.__func__)
    create_database = fixtures.AdminAuthTests.create_database
    sql = fixtures.AdminAuthTests.sql
    login = fixtures.AdminAuthTests.login
    headers = staticmethod(fixtures.AdminAuthTests.headers)

    def setUp(self):
        fixtures.AdminAuthTests.setUp(self)
        configure_asset_policy(); self.addCleanup(configure_asset_policy)
        self.enterContext(patch.dict('os.environ', {'R2_HERITAGE_PUBLIC_BASE_URL': 'https://media.example.com'}))
        async def tables():
            async with self.engine.begin() as connection:
                for model in (AdminAssetUpload, AdminAuditEvent):
                    await connection.run_sync(model.__table__.create)
        asyncio.run(tables())
        self.app.include_router(assets.router)
        self.s3 = MemoryS3()
        self.storage = R2Storage(client=self.s3, bucket='heritage')
        self.app.dependency_overrides[assets.storage] = lambda: self.storage
        self.admin = self.headers(self.login().json()['access_token'])

    def ticket(self, body=b'\x89PNG\r\n\x1a\nfixture', filename='photo.png', purpose='image', content_type='image/png'):
        response = self.client.post('/api/admin/assets/uploads', headers=self.admin,
            json={'purpose': purpose, 'filename': filename, 'content_type': content_type, 'size_bytes': len(body)})
        self.assertEqual(response.status_code, 201, response.text)
        ticket = response.json()
        self.s3.put_object(Bucket='heritage', Key=ticket['object_key'], Body=body, ContentType=content_type)
        return ticket

    def complete(self, ticket, headers=None):
        return self.client.post(f"/api/admin/assets/uploads/{ticket['upload_id']}/complete", headers=headers or self.admin)

    def test_verified_copy_is_immutable_idempotent_and_audited(self):
        ticket = self.ticket()
        response = self.complete(ticket)
        self.assertEqual(response.status_code, 200, response.text)
        row = response.json()
        self.assertNotEqual(row['object_key'], ticket['object_key'])
        original = self.s3.objects[row['object_key']]['body']
        self.s3.put_object(Bucket='heritage', Key=ticket['object_key'], Body=b'replaced', ContentType='image/png')
        self.assertEqual(self.complete(ticket).json(), row)
        self.assertEqual(self.s3.objects[row['object_key']]['body'], original)
        self.assertEqual(len(self.sql('SELECT id FROM admin_audit_event')), 1)

    def test_invalid_bytes_and_expired_tickets_do_not_finalize(self):
        invalid = self.ticket(body=b'not an actual PNG')
        self.assertEqual(self.complete(invalid).status_code, 422)
        expired = self.ticket()
        self.sql("UPDATE admin_asset_upload SET expires_at='2000-01-01 00:00:00' WHERE id=:id", {'id': expired['upload_id']})
        self.assertEqual(self.complete(expired).status_code, 409)
        self.assertEqual(self.sql('SELECT id FROM admin_audit_event'), [])

    def test_ticket_ownership_and_active_svg_are_rejected(self):
        ticket = self.ticket()
        self.sql('UPDATE account SET role_id=2 WHERE id=2')
        other = self.headers(self.login('user@example.com').json()['access_token'])
        self.assertEqual(self.complete(ticket, other).status_code, 404)
        script = self.ticket(body=b'<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
            filename='logo.svg', purpose='logo', content_type='image/svg+xml')
        self.assertEqual(self.complete(script).status_code, 422)

    def test_static_svg_gradients_work_without_external_stylesheets_or_urls(self):
        validate_svg(b'<svg xmlns="http://www.w3.org/2000/svg"><path fill="url(#gradient)" d="M0 0"/></svg>')
        for data in (
            b'<?xml-stylesheet href="https://evil.example/style.css"?><svg/>',
            b'<svg><path fill="url(#gradient) url(https://evil.example)"/></svg>',
            b'<svg><use href="https://evil.example/image.svg"/></svg>',
        ):
            with self.assertRaises(ValueError):
                validate_svg(data)

    def test_environment_upload_validates_radiance_header_and_resolution(self):
        body=b'#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n-Y 1 +X 2\n'+bytes([128,128,128,129])*2
        ticket=self.ticket(purpose='environment',filename='studio.hdr',content_type='image/vnd.radiance',body=body)
        complete=self.complete(ticket)
        self.assertEqual(complete.status_code,200,complete.text)
        invalid=self.ticket(purpose='environment',filename='bad.hdr',content_type='image/vnd.radiance',body=b'PNG not HDR')
        self.assertEqual(self.complete(invalid).status_code,422)
        huge=self.ticket(purpose='environment',filename='huge.hdr',content_type='image/vnd.radiance',body=body.replace(b'+X 2',b'+X 9000'))
        self.assertEqual(self.complete(huge).status_code,422)
