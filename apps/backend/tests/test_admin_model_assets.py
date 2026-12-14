import unittest
from apps.backend.api.admin import model_assets
from apps.backend.tests import test_admin_scenes as fixtures


class AdminModelAssetsTests(unittest.TestCase):
    setUpClass = classmethod(fixtures.SceneApiTests.setUpClass.__func__)
    create_database = fixtures.SceneApiTests.create_database
    sql = fixtures.SceneApiTests.sql
    login = fixtures.SceneApiTests.login
    headers = staticmethod(fixtures.SceneApiTests.headers)

    def setUp(self):
        fixtures.SceneApiTests.setUp(self)
        self.app.include_router(model_assets.router)
        self.admin = self.headers(self.login().json()["access_token"])

    def test_create_list_attach_detach_and_delete_independent_model_asset(self):
        created = self.client.post(
            "/api/admin/model-assets",
            headers=self.admin,
            json={"heritage_id": 1, "file_url": "models/standalone.glb", "format": "glb", "lod_level": 0},
        )
        self.assertEqual(created.status_code, 201, created.text)
        asset = created.json()
        self.assertEqual(asset["heritage_id"], 1)
        self.assertEqual(asset["file_url"], "models/standalone.glb")

        listed = self.client.get("/api/admin/model-assets?heritage_id=1", headers=self.admin)
        self.assertEqual(listed.status_code, 200, listed.text)
        self.assertEqual([item["id"] for item in listed.json()], [asset["id"]])

        scene = self.client.post("/api/admin/heritages/1/scenes", headers=self.admin, json={"title": "Scene 1"})
        self.assertEqual(scene.status_code, 201, scene.text)
        scene_id = scene.json()["id"]

        attached = self.client.post(f"/api/admin/model-assets/{asset['id']}/scenes/{scene_id}", headers=self.admin)
        self.assertEqual(attached.status_code, 204, attached.text)
        self.assertEqual(
            self.sql("SELECT scene_id, model_asset_id FROM scene_model_asset"),
            [(scene_id, asset["id"])],
        )

        detached = self.client.delete(f"/api/admin/model-assets/{asset['id']}/scenes/{scene_id}", headers=self.admin)
        self.assertEqual(detached.status_code, 204, detached.text)
        self.assertEqual(self.sql("SELECT scene_id FROM scene_model_asset"), [])
        self.assertEqual(self.sql("SELECT id FROM model_asset"), [(asset["id"],)])

        deleted = self.client.delete(f"/api/admin/model-assets/{asset['id']}", headers=self.admin)
        self.assertEqual(deleted.status_code, 204, deleted.text)
        self.assertEqual(self.sql("SELECT id FROM model_asset"), [])
