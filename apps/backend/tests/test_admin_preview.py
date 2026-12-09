"""Private preview contract, actual session authorization and published-read isolation."""
import asyncio
import gc
import os
import secrets
import tempfile
import unittest
from datetime import timedelta
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock

from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import text
from sqlalchemy.ext.asyncio import create_async_engine, async_sessionmaker
from sqlalchemy.pool import NullPool
from sqlalchemy.dialects import postgresql
from sqlalchemy.exc import OperationalError

from apps.backend.api import heritage
from apps.backend.core import security
from apps.backend.core.assets import configure_asset_policy
from apps.backend.services.heritageServices import HeritageService
from apps.backend.models.revoked_token import RevokedToken
from apps.backend.services.token_revocation import token_digest
from apps.backend.tests.test_heritage_api import (
    make_heritage, make_interactive, make_interactive_highlight, make_row,
    make_scene, make_voice_clip,
)


class PreviewApiTests(unittest.TestCase):
    @staticmethod
    def headers(token):
        return {"Authorization": "Bearer " + token}

    def token(self):
        return security.create_access_token({"sub": "1"})

    def sql(self, statement, params=None):
        async def run():
            async with self.engine.begin() as conn:
                result = await conn.execute(text(statement), params or {})
                return result.fetchall() if result.returns_rows else None
        return asyncio.run(run())

    def setUp(self):
        from unittest.mock import patch
        self.enterContext(patch.dict(os.environ, {"JWT_SECRET_KEY": secrets.token_urlsafe(48), "JWT_ISSUER": "", "JWT_AUDIENCE": ""}))
        folder = self.enterContext(tempfile.TemporaryDirectory())
        self.addCleanup(gc.collect)
        self.engine = create_async_engine("sqlite+aiosqlite:///" + str(Path(folder) / "preview.db"), poolclass=NullPool)
        self.factory = async_sessionmaker(self.engine, expire_on_commit=False)
        self.addCleanup(lambda: asyncio.run(self.engine.dispose()))
        async def create():
            async with self.engine.begin() as conn:
                await conn.execute(text("CREATE TABLE roles(id INTEGER PRIMARY KEY,name TEXT)"))
                await conn.execute(text("CREATE TABLE account(id INTEGER PRIMARY KEY,email TEXT,username TEXT,password_hash TEXT,is_active BOOLEAN,locked_until TIMESTAMP,token_version INTEGER DEFAULT 0,role_id INTEGER)"))
                await conn.execute(text("INSERT INTO roles VALUES(1,'USER'),(2,'ADMIN')"))
                await conn.execute(text("INSERT INTO account(id,email,username,is_active,role_id) VALUES(1,'admin@test.local','admin',1,2),(2,'user@test.local','user',1,1)"))
                await conn.run_sync(RevokedToken.__table__.create)
        asyncio.run(create())
        async def database():
            async with self.factory() as session:
                yield session
        self.app = FastAPI()
        self.app.add_middleware(heritage.PreviewPrivacyMiddleware)
        self.app.dependency_overrides[security.get_auth_db] = database
        self.app.include_router(heritage.preview_router)
        self.app.include_router(heritage.router, prefix="/api")
        self.client = self.enterContext(TestClient(self.app))
        self.calls = 0
        point = make_interactive_highlight(
            lens_pos=[1, 2, 3], lens_rot=[0, 0, 0], lens_scale=[1, 1, 1],
            popup_title="DRAFT ONLY", media_url="images/artifact.jpg")
        scene = make_scene(sequence=2, title="Scene nháp", interactives=[make_interactive(highlights=[point])],
                           voice_clips=[make_voice_clip(audio_url="audio/scene.mp3", captions_url="audio/scene.vtt")])
        self.row = make_row(make_heritage(slug="draft-only", publish_state="draft",
                                        exterior_model_url="models/world.glb"), [scene])

        async def detail(slug):
            self.calls += 1
            return self.row if slug == "draft-only" else None

        async def listing(**kwargs):
            self.calls += 1
            return {"items": [self.row["heritage"]], "total": 1, "next_after_id": None}

        async def public_detail(slug):
            return None if self.row["heritage"].publish_state != "published" else self.row

        self.service = SimpleNamespace(get_preview_content=detail, list_for_preview=listing,
                                       get_content_by_slug=public_detail)
        self.app.dependency_overrides[heritage.preview_service] = lambda: self.service
        self.app.dependency_overrides[heritage.get_service] = lambda: self.service
        self.addCleanup(configure_asset_policy)

    def url(self, detail=False):
        return "/api/admin/preview/heritages" + ("/draft-only/tour" if detail else "")

    def authorize(self):
        self.client.headers.update(self.headers(self.token()))

    def assert_private(self, response):
        self.assertIn("no-store", response.headers["cache-control"])
        self.assertIn("private", response.headers["cache-control"])
        self.assertIn("Authorization", response.headers["vary"])
        self.assertIn("noindex", response.headers["x-robots-tag"])

    def test_saved_draft_renders_full_tour_without_publishing(self):
        self.authorize()
        configure_asset_policy("https://assets.example.test")
        response = self.client.get(self.url(True))
        self.assertEqual(response.status_code, 200, response.text)
        self.assert_private(response)
        body = response.json()
        self.assertEqual(body["preview"]["mode"], "draft")
        self.assertEqual(body["preview"]["publication_state"], "draft")
        self.assertEqual(body["payload"]["heritage"]["publish_state"], "draft")
        self.assertEqual(body["modelUrl"], "https://assets.example.test/models/world.glb")
        self.assertEqual(body["payload"]["scenes"][0]["slug"], "s3")
        self.assertEqual(body["payload"]["scenes"][0]["interactive"][0]["highlights"][0]["popup_title"], "DRAFT ONLY")
        self.assertEqual(body["playback"]["s3"]["narrationUrl"], "https://assets.example.test/audio/scene.mp3")
        self.assertEqual(body["playback"]["s3"]["captionsUrl"], "https://assets.example.test/audio/scene.vtt")
        self.assertEqual(self.row["heritage"].publish_state, "draft")
        self.assertEqual(self.client.get("/api/heritages/draft-only/tour").status_code, 404)
        self.assertEqual(self.client.get("/api/heritages/draft-only").status_code, 404)

    def test_catalogue_is_private_and_supports_empty_and_missing_content(self):
        self.authorize()
        response = self.client.get(self.url())
        self.assertEqual(response.status_code, 200)
        self.assert_private(response)
        self.assertEqual(response.json()["items"][0]["publish_state"], "draft")
        self.assertEqual(set(response.json()["items"][0]),
                         {"id", "slug", "title", "region", "publish_state", "card_image_url", "splash_image_url"})
        missing = self.client.get("/api/admin/preview/heritages/missing/tour")
        self.assertEqual(missing.status_code, 404)
        self.assert_private(missing)
        self.row["scenes"] = []
        empty = self.client.get(self.url(True))
        self.assertEqual(empty.status_code, 200)
        self.assertEqual(empty.json()["payload"]["scenes"], [])
        self.assertEqual(empty.json()["playback"], {})

    def test_public_response_contract_remains_equal_for_published_content(self):
        self.row["heritage"].publish_state = "published"
        self.authorize()
        draft = self.client.get(self.url(True)).json()
        live = self.client.get("/api/heritages/draft-only/tour").json()
        self.assertEqual({key: draft[key] for key in ("modelUrl", "payload", "playback")}, live)

    def test_real_database_draft_visibility_and_fresh_saved_edits(self):
        from datetime import datetime
        from sqlalchemy.dialects.postgresql import JSONB
        from sqlalchemy.ext.compiler import compiles, deregister
        from apps.backend.models import Base, Heritage, Scene
        @compiles(JSONB, "sqlite")
        def sqlite_json(element, compiler, **kwargs):
            return "JSON"
        self.addCleanup(lambda: deregister(JSONB))
        tables = {"heritage", "language", "voice", "heritage_voice", "scene", "sky_preset",
                  "model_asset", "voice_clip", "media_item", "interactive", "interactive_highlight", "scene_highlight"}
        async def seed():
            async with self.engine.begin() as conn:
                await conn.run_sync(lambda sync: Base.metadata.create_all(sync, tables=[
                    table for name, table in Base.metadata.tables.items() if name in tables]))
            async with self.factory() as db:
                now = datetime.now()
                db.add(Heritage(id=801, slug="database-draft", title="Saved draft", publish_state="draft",
                                experience_type="story", created_at=now, updated_at=now,
                                community_made=False, display_map=False))
                db.add(Scene(id=801, heritage_id=801, sequence=2, title="Saved scene", description="Initial",
                             cam_start_pos=[0, 2, 6], cam_start_target=[0, 0, 0], instant_move=True))
                await db.commit()
        asyncio.run(seed())
        self.app.dependency_overrides.pop(heritage.preview_service)
        self.app.dependency_overrides.pop(heritage.get_service)
        self.app.dependency_overrides[heritage.get_db] = self.app.dependency_overrides[security.get_auth_db]
        self.authorize()
        response = self.client.get("/api/admin/preview/heritages/database-draft/tour")
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(response.json()["payload"]["scenes"][0]["slug"], "s3")
        self.assertEqual(response.json()["payload"]["heritage"]["publish_state"], "draft")
        self.assert_private(response)
        self.assertEqual(self.client.get("/api/heritages/database-draft/tour").status_code, 404)
        self.assertEqual(self.client.get("/api/heritages").json(), [])
        self.assertEqual(self.client.get(self.url()).json()["items"][0]["slug"], "database-draft")
        self.sql("UPDATE scene SET description='Saved later' WHERE id=801")
        fresh = self.client.get("/api/admin/preview/heritages/database-draft/tour")
        self.assertEqual(fresh.json()["payload"]["scenes"][0]["description"], "Saved later")
        self.assertEqual(self.sql("SELECT publish_state FROM heritage WHERE id=801")[0][0], "draft")
        self.client.headers.clear()
        self.assertEqual(self.client.get("/api/admin/preview/heritages/database-draft/tour").status_code, 401)

    def test_no_token_bad_token_expired_reset_and_user_cannot_read_draft(self):
        tokens = [
            None, "invalid",
            security.create_access_token({"sub": "1"}, expires_delta=timedelta(seconds=-1)),
            security.create_password_reset_token("admin@example.com"),
            security.create_access_token({"sub": "2", "role": "admin"}),
        ]
        for token in tokens:
            for detail in (False, True):
                with self.subTest(token_type="missing" if token is None else "provided", detail=detail):
                    response = self.client.get(self.url(detail), headers={} if token is None else self.headers(token))
                    self.assertIn(response.status_code, (401, 403))
                    self.assertNotIn("DRAFT ONLY", response.text)
                    self.assert_private(response)
        self.assertEqual(self.calls, 0)

    def test_revoked_disabled_locked_deleted_and_demoted_admins_are_rejected(self):
        for update in (
            "UPDATE account SET is_active=0 WHERE id=1",
            "UPDATE account SET locked_until='2099-01-01T00:00:00' WHERE id=1",
            "UPDATE account SET role_id=1 WHERE id=1",
        ):
            token = self.token()
            self.sql(update)
            response = self.client.get(self.url(True), headers=self.headers(token))
            self.assertIn(response.status_code, (401, 403))
            self.assert_private(response)
            self.sql("UPDATE account SET is_active=1,locked_until=NULL,role_id=2 WHERE id=1")
        token = self.token()
        self.sql("INSERT INTO revoked_access_token VALUES(:digest,'2099-01-01')", {"digest": token_digest(token)})
        self.assertEqual(self.client.get(self.url(True), headers=self.headers(token)).status_code, 401)
        token = self.token()
        self.sql("DELETE FROM account WHERE id=1")
        self.assertEqual(self.client.get(self.url(True), headers=self.headers(token)).status_code, 401)
        self.assertEqual(self.calls, 0)

    def test_invalid_pagination_rejected_and_get_is_the_only_supported_operation(self):
        self.authorize()
        for query in ("limit=0", "limit=101", "after_id=-1", "q=" + "x" * 101):
            response = self.client.get(self.url() + "?" + query)
            self.assertEqual(response.status_code, 422)
            self.assert_private(response)
        for method in ("post", "put", "patch", "delete"):
            self.assertEqual(getattr(self.client, method)(self.url(True)).status_code, 405)
        self.assertEqual(self.calls, 0)

    def test_database_failure_is_closed(self):
        # get_auth_db catches actual SQLAlchemy failures; preserve that boundary.
        from unittest.mock import patch
        class BrokenSession:
            async def __aenter__(self):
                return self
            async def __aexit__(self, *args):
                return False
            async def execute(self, *args, **kwargs):
                raise OperationalError("SELECT", {}, Exception("unavailable"))
            async def rollback(self):
                pass
        factory = SimpleNamespace(kw={"bind": object()})
        class BrokenFactory:
            kw = factory.kw
            def __call__(self):
                return BrokenSession()
        self.app.dependency_overrides.pop(security.get_auth_db)
        token = security.create_access_token({"sub": "1"})
        with patch.object(security, "AsyncSessionLocal", BrokenFactory()):
            response = self.client.get(self.url(True), headers=self.headers(token))
        self.assertEqual(response.status_code, 503)
        self.assertNotIn("DRAFT ONLY", response.text)
        self.assert_private(response)


class PreviewQueryTests(unittest.IsolatedAsyncioTestCase):
    async def test_preview_retains_studio_authoring_and_sorted_scene_order(self):
        scenes = [SimpleNamespace(id=30, sequence=2), SimpleNamespace(id=10, sequence=-1),
                  SimpleNamespace(id=20, sequence=0)]
        record = SimpleNamespace(voices=[], scenes=scenes)
        authoring = {30: {"camera": {"duration": 4}}}
        service = HeritageService(SimpleNamespace())
        service.get_by_slug = AsyncMock(return_value=record)
        service.authoring = AsyncMock(return_value=authoring)

        preview = await service.get_preview_content("draft-only")
        service.get_by_slug.assert_awaited_once_with("draft-only", include_drafts=True)
        service.authoring.assert_awaited_once_with(scenes)
        self.assertEqual([scene.sequence for scene in preview["scenes"]], [0, 2])
        self.assertIs(preview["overview"], scenes[1])
        self.assertIs(preview["authoring"], authoring)

        await service.get_content_by_slug("draft-only")
        service.get_by_slug.assert_awaited_with("draft-only", include_drafts=False)

    async def test_public_filter_is_retained_and_private_loader_is_separate(self):
        result = SimpleNamespace(scalars=lambda: SimpleNamespace(unique=lambda: SimpleNamespace(first=lambda: None)))
        db = SimpleNamespace(execute=AsyncMock(return_value=result))
        service = HeritageService(db)
        await service.get_content_by_slug("draft-only")
        public = db.execute.call_args.args[0].compile(dialect=postgresql.dialect(), compile_kwargs={"literal_binds": True})
        self.assertIn("heritage.publish_state = 'published'", str(public))
        await service.get_preview_content("draft-only")
        private = db.execute.call_args.args[0].compile(dialect=postgresql.dialect(), compile_kwargs={"literal_binds": True})
        self.assertNotIn("heritage.publish_state = 'published'", str(private))
        self.assertIn("heritage.slug = 'draft-only'", str(private))

    async def test_catalogue_pagination_and_literal_search_are_bounded(self):
        rows = [SimpleNamespace(id=8), SimpleNamespace(id=9), SimpleNamespace(id=10)]
        db = SimpleNamespace(scalar=AsyncMock(return_value=15), scalars=AsyncMock(return_value=SimpleNamespace(all=lambda: rows)))
        result = await HeritageService(db).list_for_preview(query="100%_", after_id=7, limit=2)
        self.assertEqual([row.id for row in result["items"]], [8, 9])
        self.assertEqual(result["next_after_id"], 9)
        self.assertEqual(result["total"], 15)
        query = db.scalars.call_args.args[0].compile(dialect=postgresql.dialect())
        self.assertEqual(query.params["id_1"], 7)
        self.assertEqual(query.params["param_1"], 3)
        self.assertIn("100/%/_", query.params.values())


class LocalPreviewBackendTests(unittest.TestCase):
    """Exercise the standalone local backend without touching upstream or user data."""

    def setUp(self):
        import importlib.util
        import sys
        import httpx
        source = Path(__file__).resolve().parents[3] / "scripts/run-preview-local.py"
        spec = importlib.util.spec_from_file_location("heritage_preview_local_tests", source)
        module = importlib.util.module_from_spec(spec)
        sys.modules[spec.name] = module
        spec.loader.exec_module(module)
        self.local = module
        self.folder = self.enterContext(tempfile.TemporaryDirectory())
        self.database = Path(self.folder) / "local.sqlite3"
        self.password = secrets.token_urlsafe(24)
        self.requests = []
        self.offline = False
        self.snapshot = heritage._build_tour(make_row(make_heritage(slug="qa-local", publish_state="published"), [make_scene()])).model_dump(mode="json")

        def upstream(request):
            self.requests.append(request)
            self.assertEqual(request.method, "GET")
            self.assertNotIn("authorization", request.headers)
            if self.offline:
                raise httpx.ConnectError("Upstream offline", request=request)
            if request.url.path == "/api/heritages":
                return httpx.Response(200, json=[self.snapshot["payload"]["heritage"]])
            return httpx.Response(200, json=self.snapshot)

        self.app = module.create_app(self.database, "local@test.invalid", self.password,
                                     transport=httpx.MockTransport(upstream))
        self.client = self.enterContext(TestClient(self.app))

    def login(self):
        result = self.client.post("/api/admin/login", json={"email": "local@test.invalid", "password": self.password})
        self.assertEqual(result.status_code, 200, result.text)
        token = result.json()["access_token"]
        self.assertTrue(token.startswith("local_preview_"))
        self.client.headers["Authorization"] = "Bearer " + token
        return token

    def test_local_login_protects_import_sync_and_saved_data(self):
        for method, path, body in (
            ("GET", "/api/auth/me", None), ("GET", "/api/admin/preview/heritages", None),
            ("POST", "/api/admin/preview/sync", None),
            ("POST", "/api/admin/preview/import", self.snapshot),
        ):
            result = self.client.request(method, path, json=body)
            self.assertEqual(result.status_code, 401)
            self.assertIn("no-store", result.headers["cache-control"])
        self.assertEqual(self.requests, [])
        self.assertEqual(self.client.post("/api/admin/login", json={"email": "local@test.invalid", "password": "incorrect"}).status_code, 401)
        self.login()
        self.assertEqual(self.client.get("/api/auth/me").json()["role"], "admin")

    def test_real_contract_is_copied_and_explicitly_identified_as_local(self):
        self.login()
        self.assertEqual(self.client.post("/api/admin/preview/sync").json()["count"], 1)
        catalogue = self.client.get("/api/admin/preview/heritages").json()
        self.assertEqual(catalogue["total"], 1)
        result = self.client.get("/api/admin/preview/heritages/qa-local/tour")
        self.assertEqual(result.status_code, 200, result.text)
        body = result.json()
        self.assertEqual(body["preview"]["origin"], "published-copy")
        self.assertTrue(body["preview"]["local"])
        self.assertEqual(body["preview"]["upstream_publication_state"], "published")
        self.assertEqual(body["payload"]["heritage"]["publish_state"], "draft")
        self.assertEqual(body["payload"]["scenes"], self.snapshot["payload"]["scenes"])
        self.assertEqual(body["playback"], self.snapshot["playback"])
        self.assertEqual(self.snapshot["payload"]["heritage"]["publish_state"], "published")

    def test_cached_tour_is_durable_and_available_with_upstream_offline(self):
        self.login()
        self.client.post("/api/admin/preview/sync")
        self.client.get("/api/admin/preview/heritages/qa-local/tour")
        self.offline = True
        calls = len(self.requests)
        self.assertEqual(self.client.get("/api/admin/preview/heritages/qa-local/tour").status_code, 200)
        self.assertEqual(len(self.requests), calls)
        self.assertEqual(self.app.state.store.catalogue("", 0, 100)["total"], 1)
        reopened = self.local.Store(self.database, "local@test.invalid", self.password)
        self.assertIsNotNone(reopened.preview("qa-local"))

    def test_imported_draft_is_never_overwritten_by_public_sync_or_exposed_publicly(self):
        self.login()
        self.snapshot["payload"]["heritage"]["title"] = "Local saved title"
        self.assertEqual(self.client.post("/api/admin/preview/import", json=self.snapshot).status_code, 200)
        self.snapshot["payload"]["heritage"]["title"] = "Upstream title"
        self.client.post("/api/admin/preview/sync")
        body = self.client.get("/api/admin/preview/heritages/qa-local/tour").json()
        self.assertEqual(body["payload"]["heritage"]["title"], "Local saved title")
        self.assertEqual(body["preview"]["origin"], "imported-draft")
        self.assertEqual(self.client.get("/api/heritages/qa-local/tour").status_code, 404)

    def test_logout_expiry_and_credential_rotation_revoke_local_sessions(self):
        token = self.login()
        self.assertEqual(self.client.post("/api/admin/logout").status_code, 204)
        self.assertEqual(self.client.get("/api/auth/me").status_code, 401)
        token = self.login()
        with self.app.state.store.connect() as db:
            db.execute("UPDATE sessions SET expires=0")
        self.assertEqual(self.client.get("/api/auth/me").status_code, 401)
        token = self.login()
        self.local.Store(self.database, "local@test.invalid", secrets.token_urlsafe(24))
        self.assertEqual(self.client.get("/api/auth/me").status_code, 401)

    def test_upstream_failure_and_invalid_export_never_create_fake_records(self):
        self.login()
        self.offline = True
        result = self.client.post("/api/admin/preview/sync")
        self.assertEqual(result.status_code, 503)
        self.assertEqual(self.client.get("/api/admin/preview/heritages").json()["items"], [])
        self.assertEqual(self.client.post("/api/admin/preview/import", json={"example": True}).status_code, 422)
        self.assertEqual(self.client.get("/api/admin/preview/heritages?limit=101").status_code, 422)
