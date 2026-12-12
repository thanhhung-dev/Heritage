import asyncio
import unittest
from sqlalchemy import Integer, JSON, MetaData, text
from sqlalchemy.dialects.postgresql import JSONB
from apps.backend.api.admin import heritages
from apps.backend.integrations.assets import configure_asset_policy
from apps.backend.data.models.admin_audit import AdminAuditEvent
from apps.backend.data.models.heritage import Heritage
from apps.backend.data.models.language import Language
from apps.backend.data.models.model_asset import ModelAsset
from apps.backend.data.models.scene import Scene
from apps.backend.data.models.sky_preset import SkyPreset
from apps.backend.tests import test_admin_auth as fixtures


class HeritageTests(unittest.TestCase):
    setUpClass = classmethod(fixtures.AdminAuthTests.setUpClass.__func__)
    create_database = fixtures.AdminAuthTests.create_database
    sql = fixtures.AdminAuthTests.sql
    login = fixtures.AdminAuthTests.login
    headers = staticmethod(fixtures.AdminAuthTests.headers)

    def setUp(self):
        fixtures.AdminAuthTests.setUp(self)
        configure_asset_policy(); self.addCleanup(configure_asset_policy)
        async def tables():
            metadata = MetaData()
            models = (Language, Heritage, SkyPreset, Scene, ModelAsset, AdminAuditEvent)
            for model in models:
                table = model.__table__.to_metadata(metadata)
                if 'id' in table.c:
                    table.c.id.type = Integer()
                for column in table.c:
                    if isinstance(column.type, JSONB):
                        column.type = JSON()
            async with self.engine.begin() as connection:
                await connection.run_sync(metadata.create_all)
        asyncio.run(tables())
        self.app.include_router(heritages.router)
        self.admin = self.headers(self.login().json()['access_token'])

    def create(self, **changes):
        return self.client.post('/api/admin/heritages', headers=self.admin,
            json={'slug': 'test-heritage', 'title': 'Test Heritage', **changes})

    def test_crud_is_persistent_versioned_and_audited(self):
        created = self.create()
        self.assertEqual(created.status_code, 201, created.text)
        row = created.json(); url = f"/api/admin/heritages/{row['id']}"
        self.assertEqual(self.client.get('/api/admin/heritages', headers=self.admin).json()['items'][0]['id'], row['id'])
        changed = self.client.patch(url, headers=self.admin, json={'expected_updated_at': row['updated_at'], 'title': 'Updated'})
        self.assertEqual(changed.status_code, 200, changed.text)
        self.assertEqual(changed.json()['title'], 'Updated')
        self.assertEqual(self.client.patch(url, headers=self.admin, json={
            'expected_updated_at': row['updated_at'], 'title': 'Stale'}).status_code, 409)
        self.assertEqual(self.create().status_code, 409)
        removed = self.client.request('DELETE', url, headers=self.admin, json={'expected_updated_at': changed.json()['updated_at']})
        self.assertEqual(removed.status_code, 204, removed.text)
        self.assertEqual(self.client.get(url, headers=self.admin).status_code, 404)
        self.assertEqual(len(self.sql('SELECT id FROM admin_audit_event')), 3)

    def test_invalid_assets_coordinates_and_publish_readiness(self):
        self.assertEqual(self.create(lat=91).status_code, 422)
        self.assertEqual(self.create(exterior_model_url='../../secret.glb').status_code, 422)
        self.assertEqual(self.create(exterior_model_url='https://user:pass@example.com/model.glb').status_code, 422)
        self.assertEqual(self.create(lat=12).status_code, 422)
        row = self.create().json(); url = f"/api/admin/heritages/{row['id']}"
        report = self.client.get(url+'/readiness', headers=self.admin).json()
        self.assertFalse(report['ready'])
        result = self.client.post(url+'/publish', headers=self.admin,
            json={'expected_updated_at': row['updated_at'], 'publish_state': 'published'})
        self.assertEqual(result.status_code, 409)
        self.assertEqual(self.client.get(url, headers=self.admin).json()['publish_state'], 'draft')

    def test_metaverse_publication_requires_its_independent_model(self):
        row = self.create(experience_type='metaverse', metaverse_model_url='heritage/model.glb').json()
        result = self.client.post(f"/api/admin/heritages/{row['id']}/publish", headers=self.admin,
            json={'expected_updated_at': row['updated_at'], 'publish_state': 'published'})
        self.assertEqual(result.status_code, 200, result.text)
        self.assertIsNotNone(result.json()['publish_date'])
        self.assertEqual(self.client.request('DELETE', f"/api/admin/heritages/{row['id']}", headers=self.admin,
            json={'expected_updated_at': result.json()['updated_at']}).status_code, 409)
