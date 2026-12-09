"""Small local Preview backend: SQLite, local admin login, real tour JSON only.

Run from the repository root:
  apps/backend/.venv/Scripts/python.exe scripts/run-preview-local.py

Local credentials: scripts/.env.preview-local (generated once; ignored by Git).
Local database: scripts/tmp/preview-local.sqlite3 (ignored by Git).
Frontend development settings (apps/frontend/.env.local):
  NEXT_PUBLIC_API_URL=http://127.0.0.1:8001/api
  NEXT_PUBLIC_PREVIEW_LOCAL=1
Restart npm run dev after changing these values. Restore the lead API URL and
remove NEXT_PUBLIC_PREVIEW_LOCAL to return to the normal shared backend.
This small server covers local admin login, public heritage copies and Preview;
it does not replace the full admin editing, AI or ingestion backend.

No PostgreSQL, JWT signing key, AI models, Docker or upstream writes are used.
The admin session is an opaque local-only bearer token, never sent upstream.

POST /api/admin/preview/sync imports the public catalogue and complete tour JSON
from the configured upstream. Model/image/audio binaries keep their real URLs.
POST /api/admin/preview/import accepts an actual TourContentOut JSON export.
Imported unpublished exports stay private and are not overwritten by sync.
Public upstream copies are labelled explicitly; unpublished lead data requires
an export. Missing upstream data never produces sample records or fake scenes.

--import-tour FILE imports an export before starting. --port defaults to 8001.
--show-login prints the generated LOCAL credentials for the machine owner.
"""
from __future__ import annotations

import argparse
import asyncio
import hashlib
import json
import secrets
import sqlite3
import sys
import time
from contextlib import asynccontextmanager, contextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Annotated, Any
from urllib.parse import quote, urlsplit

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

import httpx
from dotenv import dotenv_values
from fastapi import Depends, FastAPI, HTTPException, Path as ApiPath, Query, Request, Response
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.trustedhost import TrustedHostMiddleware
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field, ValidationError
from apps.backend.schemas.heritage import TourContentOut

UPSTREAM = "https://dev-api.worldheritagea.tech/api"
PRIVATE = {"Cache-Control": "private, no-store, max-age=0", "Pragma": "no-cache",
           "X-Robots-Tag": "noindex, nofollow, noarchive", "Referrer-Policy": "no-referrer"}
MAX_JSON_BYTES = 20 * 1024 * 1024


def now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def password_hash(password: str, salt: str) -> str:
    return hashlib.pbkdf2_hmac("sha256", password.encode(), bytes.fromhex(salt), 600_000).hex()


class Store:
    def __init__(self, path: Path, email: str, password: str):
        self.path = path
        self.email = email.strip().casefold()
        path.parent.mkdir(parents=True, exist_ok=True)
        with self.connect() as db:
            db.executescript("""
                CREATE TABLE IF NOT EXISTS admin(email TEXT PRIMARY KEY, salt TEXT, digest TEXT);
                CREATE TABLE IF NOT EXISTS sessions(digest TEXT PRIMARY KEY, expires REAL NOT NULL);
                CREATE TABLE IF NOT EXISTS tours(slug TEXT PRIMARY KEY, metadata TEXT NOT NULL,
                    snapshot TEXT, origin TEXT NOT NULL, saved_at TEXT NOT NULL);
            """)
            row = db.execute("SELECT * FROM admin WHERE email=?", (self.email,)).fetchone()
            if not row or not secrets.compare_digest(password_hash(password, row["salt"]), row["digest"]):
                salt = secrets.token_hex(16)
                db.execute("DELETE FROM admin")
                db.execute("INSERT INTO admin VALUES(?,?,?)", (self.email, salt, password_hash(password, salt)))
                db.execute("DELETE FROM sessions")

    @contextmanager
    def connect(self):
        db = sqlite3.connect(self.path, timeout=5)
        db.row_factory = sqlite3.Row
        try:
            with db:
                yield db
        finally:
            db.close()

    def login(self, email: str, password: str) -> str | None:
        with self.connect() as db:
            row = db.execute("SELECT * FROM admin WHERE email=?", (self.email,)).fetchone()
            valid = secrets.compare_digest(password_hash(password, row["salt"]), row["digest"])
            if not valid or email.strip().casefold() != self.email:
                return None
            token = "local_preview_" + secrets.token_urlsafe(48)
            db.execute("DELETE FROM sessions WHERE expires<=?", (time.time(),))
            db.execute("INSERT INTO sessions VALUES(?,?)", (hashlib.sha256(token.encode()).hexdigest(), time.time() + 8 * 3600))
            return token

    def authenticated(self, token: str) -> bool:
        if not token.startswith("local_preview_") or len(token) > 256:
            return False
        with self.connect() as db:
            row = db.execute("SELECT expires FROM sessions WHERE digest=?", (hashlib.sha256(token.encode()).hexdigest(),)).fetchone()
            return bool(row and row["expires"] > time.time())

    def logout(self, token: str):
        with self.connect() as db:
            db.execute("DELETE FROM sessions WHERE digest=?", (hashlib.sha256(token.encode()).hexdigest(),))

    def get(self, slug: str):
        with self.connect() as db:
            row = db.execute("SELECT * FROM tours WHERE slug=?", (slug,)).fetchone()
            return dict(row) if row else None

    def catalogue(self, query: str, after_id: int, limit: int):
        with self.connect() as db:
            rows = db.execute("SELECT rowid AS local_id,metadata,snapshot FROM tours").fetchall()
        items = []
        for row in rows:
            snapshot = json.loads(row["snapshot"]) if row["snapshot"] else None
            scene_count = len(snapshot["payload"]["scenes"]) if snapshot else 0
            ready = bool(snapshot and snapshot["modelUrl"] and (scene_count or snapshot["payload"].get("overview")
                         or snapshot["payload"]["heritage"].get("experience_type") == "metaverse"))
            items.append({**json.loads(row["metadata"]), "id": row["local_id"], "preview_ready": ready, "scene_count": scene_count})
        query = query.casefold()
        matches = [item for item in items if query in " ".join(str(item.get(k) or "") for k in ("slug", "title", "region")).casefold()]
        matches.sort(key=lambda item: (item["id"], item["slug"]))
        selected = [item for item in matches if item["id"] > after_id]
        page = selected[:limit]
        return {"items": page, "total": len(matches), "next_after_id": page[-1]["id"] if len(selected) > limit and page else None}

    @staticmethod
    def metadata(item: dict) -> dict:
        return {"id": item["id"], "slug": item["slug"], "title": item["title"], "region": item.get("region"),
                "card_image_url": item.get("card_image_url"), "splash_image_url": item.get("splash_image_url"), "publish_state": "draft"}

    def sync(self, items: list[dict]):
        with self.connect() as db:
            for item in items:
                metadata = self.metadata(item)
                db.execute("""INSERT INTO tours VALUES(?,?,NULL,'published-copy',?)
                    ON CONFLICT(slug) DO UPDATE SET metadata=excluded.metadata
                    WHERE tours.origin='published-copy' AND tours.snapshot IS NULL""", (metadata["slug"], json.dumps(metadata, ensure_ascii=False), now_iso()))
        return len(items)

    def save(self, tour: TourContentOut, origin: str):
        value = tour.model_dump(mode="json")
        metadata = self.metadata(value["payload"]["heritage"])
        with self.connect() as db:
            if origin == "published-copy":
                existing = db.execute("SELECT origin FROM tours WHERE slug=?", (metadata["slug"],)).fetchone()
                if existing and existing["origin"] == "imported-draft":
                    return metadata["slug"]
            db.execute("INSERT OR REPLACE INTO tours VALUES(?,?,?,?,?)", (metadata["slug"], json.dumps(metadata, ensure_ascii=False),
                       json.dumps(value, ensure_ascii=False), origin, now_iso()))
        return metadata["slug"]

    def preview(self, slug: str):
        row = self.get(slug)
        if not row or not row["snapshot"]:
            return None
        value = json.loads(row["snapshot"])
        original_state = value["payload"]["heritage"].get("publish_state")
        value["payload"]["heritage"]["publish_state"] = "draft"
        value["preview"] = {"mode": "draft", "source": "database", "generated_at": now_iso(), "publication_state": "draft",
                            "local": True, "origin": row["origin"], "upstream_publication_state": original_state, "saved_at": row["saved_at"]}
        return value

    def public_snapshots(self):
        """Only unchanged copies fetched from the PUBLIC API may be public locally."""
        with self.connect() as db:
            rows = db.execute("SELECT snapshot FROM tours WHERE origin='published-copy' AND snapshot IS NOT NULL").fetchall()
        snapshots = [json.loads(row[0]) for row in rows]
        return [value for value in snapshots if value["payload"]["heritage"].get("publish_state") == "published"]


class Credentials(BaseModel):
    email: str = Field(min_length=3, max_length=254)
    password: str = Field(min_length=1, max_length=512)


def create_app(database: Path, email: str, password: str, upstream: str = UPSTREAM,
               transport: httpx.AsyncBaseTransport | None = None) -> FastAPI:
    if len(password) < 12:
        raise ValueError("Local admin password must contain at least 12 characters.")
    parsed = urlsplit(upstream)
    if parsed.username or parsed.password or parsed.query or parsed.fragment or not (
        parsed.scheme == "https" or parsed.scheme == "http" and parsed.hostname in ("localhost", "127.0.0.1")
    ):
        raise ValueError("Upstream must be an HTTPS API URL (HTTP is allowed only for loopback).")
    store = Store(database, email, password)

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        async with httpx.AsyncClient(timeout=httpx.Timeout(15, connect=5), follow_redirects=False,
                                     transport=transport, headers={"User-Agent": "Heritage-preview-local"}) as client:
            app.state.client = client
            yield

    app = FastAPI(title="Heritage Local Preview", description=__doc__, lifespan=lifespan)
    app.state.store = store
    app.state.login_attempts = []
    app.add_middleware(TrustedHostMiddleware, allowed_hosts=["127.0.0.1", "localhost", "testserver"])
    app.add_middleware(CORSMiddleware, allow_origins=["http://localhost:3000", "http://127.0.0.1:3000",
                                                    "http://localhost:3100", "http://127.0.0.1:3100"],
                       allow_methods=["GET", "POST"], allow_headers=["Authorization", "Content-Type"])

    @app.middleware("http")
    async def privacy(request: Request, call_next):
        length = request.headers.get("content-length", "0")
        if length.isdigit() and int(length) > MAX_JSON_BYTES:
            response = JSONResponse({"detail": "File JSON vượt giới hạn 20 MB."}, status_code=413)
        else:
            response = await call_next(request)
        response.headers.update(PRIVATE)
        vary = response.headers.get("Vary", "")
        response.headers["Vary"] = vary + (", " if vary else "") + "Authorization"
        return response

    bearer = HTTPBearer(auto_error=False)

    async def admin(credentials: HTTPAuthorizationCredentials | None = Depends(bearer)):
        if not credentials or credentials.scheme.casefold() != "bearer" or not await asyncio.to_thread(store.authenticated, credentials.credentials):
            raise HTTPException(401, "Đăng nhập bằng tài khoản admin local.", headers={"WWW-Authenticate": "Bearer"})
        return credentials.credentials

    async def upstream_json(path: str):
        try:
            async with app.state.client.stream("GET", upstream.rstrip("/") + path) as result:
                if result.status_code == 404:
                    raise HTTPException(404, "Không tìm thấy tour thật trên API lead.")
                if result.status_code != 200:
                    raise HTTPException(503, f"API lead đang không sẵn sàng (HTTP {result.status_code}). Có thể nhập file export hoặc dùng bản đã lưu local.")
                data = bytearray()
                async for chunk in result.aiter_bytes():
                    data.extend(chunk)
                    if len(data) > MAX_JSON_BYTES:
                        raise HTTPException(502, "JSON từ API lead vượt giới hạn 20 MB.")
            return json.loads(data)
        except HTTPException:
            raise
        except (httpx.HTTPError, ValueError):
            raise HTTPException(503, "Không kết nối được API lead. Có thể nhập file export hoặc dùng bản đã lưu local.") from None

    @app.get("/api/health")
    async def health():
        return {"status": "ok", "mode": "local-preview"}

    @app.get("/api/heritages")
    async def published_catalogue():
        return [item["payload"]["heritage"] for item in await asyncio.to_thread(store.public_snapshots)]

    @app.get("/api/heritages/{slug}/tour")
    async def published_tour(slug: str):
        values = await asyncio.to_thread(store.public_snapshots)
        item = next((value for value in values if value["payload"]["heritage"]["slug"] == slug), None)
        if not item:
            raise HTTPException(404, "Không có bản công khai được lưu local cho di sản này.")
        return item

    @app.get("/api/heritages/{slug}")
    async def published_content(slug: str):
        return (await published_tour(slug))["payload"]

    @app.post("/api/admin/login")
    async def login(body: Credentials):
        stamp = time.monotonic()
        app.state.login_attempts = [t for t in app.state.login_attempts if stamp - t < 60]
        if len(app.state.login_attempts) >= 10:
            raise HTTPException(429, "Thử đăng nhập quá nhiều lần. Chờ một phút.")
        app.state.login_attempts.append(stamp)
        token = await asyncio.to_thread(store.login, body.email, body.password)
        if not token:
            raise HTTPException(401, "Email hoặc mật khẩu local không đúng.")
        return {"access_token": token, "token_type": "bearer", "user": {
            "account_id": "local-preview-admin", "email": store.email, "username": "Preview Local", "role": "admin"}}

    @app.get("/api/auth/me")
    async def me(token: str = Depends(admin)):
        return {"account_id": "local-preview-admin", "email": store.email, "username": "Preview Local", "role": "admin"}

    @app.post("/api/admin/logout", status_code=204)
    async def logout(token: str = Depends(admin)):
        await asyncio.to_thread(store.logout, token)
        return Response(status_code=204)

    protected = [Depends(admin)]

    @app.get("/api/admin/preview/heritages", dependencies=protected)
    async def catalogue(q: Annotated[str, Query(max_length=100)] = "",
                        after_id: Annotated[int, Query(ge=0, lt=2**63)] = 0,
                        limit: Annotated[int, Query(ge=1, le=100)] = 50):
        return await asyncio.to_thread(store.catalogue, q.strip(), after_id, limit)

    @app.post("/api/admin/preview/sync", dependencies=protected)
    async def sync():
        """Copy the REAL public catalogue; never fetch or invent unpublished lead data."""
        items = await upstream_json("/heritages")
        if not isinstance(items, list) or any(not isinstance(item, dict) or not isinstance(item.get("id"), int)
                                              or not item.get("slug") or not item.get("title") for item in items):
            raise HTTPException(502, "Danh sách di sản từ API lead không hợp lệ.")
        count = await asyncio.to_thread(store.sync, items)
        semaphore = asyncio.Semaphore(3)

        async def copy_tour(item):
            async with semaphore:
                row = await asyncio.to_thread(store.get, item["slug"])
                if row and row["origin"] == "imported-draft":
                    return "preserved", item["slug"]
                try:
                    snapshot = TourContentOut.model_validate(await upstream_json("/heritages/" + quote(item["slug"], safe="") + "/tour"))
                    if snapshot.payload.heritage.slug != item["slug"]:
                        raise ValueError("Mismatched slug")
                    await asyncio.to_thread(store.save, snapshot, "published-copy")
                    return "saved", item["slug"]
                except (HTTPException, ValidationError, ValueError):
                    return "failed", item["slug"]

        results = await asyncio.gather(*(copy_tour(item) for item in items))
        return {"count": count, "saved": sum(state == "saved" for state, _ in results),
                "preserved": sum(state == "preserved" for state, _ in results),
                "failed": [slug for state, slug in results if state == "failed"], "origin": "published-copy"}

    @app.post("/api/admin/preview/import", dependencies=protected)
    async def import_tour(body: TourContentOut):
        """Import an actual tour JSON export into this machine's private SQLite only."""
        slug = await asyncio.to_thread(store.save, body, "imported-draft")
        return {"slug": slug, "origin": "imported-draft"}

    @app.get("/api/admin/preview/heritages/{slug}/tour", dependencies=protected)
    async def tour(slug: Annotated[str, ApiPath(min_length=1, max_length=200)]):
        row = await asyncio.to_thread(store.get, slug)
        if not row:
            raise HTTPException(404, "Di sản chưa có trong database local. Hãy đồng bộ hoặc nhập export.")
        if not row["snapshot"]:
            try:
                snapshot = TourContentOut.model_validate(await upstream_json("/heritages/" + quote(slug, safe="") + "/tour"))
                if snapshot.payload.heritage.slug != slug:
                    raise ValueError("Mismatched slug")
            except (ValidationError, ValueError):
                raise HTTPException(502, "Tour từ API lead không đúng định dạng.") from None
            await asyncio.to_thread(store.save, snapshot, "published-copy")
        return await asyncio.to_thread(store.preview, slug)

    return app


def local_credentials(path: Path):
    if not path.exists():
        path.write_text("# LOCAL preview only. Do not commit this file.\nLOCAL_PREVIEW_EMAIL=preview@heritage.local\n"
                        + "LOCAL_PREVIEW_PASSWORD=" + secrets.token_urlsafe(24) + "\n", encoding="utf-8")
    values = dotenv_values(path)
    return values.get("LOCAL_PREVIEW_EMAIL", "preview@heritage.local"), values.get("LOCAL_PREVIEW_PASSWORD", "")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=8001)
    parser.add_argument("--database", type=Path, default=ROOT / "scripts/tmp/preview-local.sqlite3")
    parser.add_argument("--upstream", default=UPSTREAM)
    parser.add_argument("--import-tour", type=Path)
    parser.add_argument("--show-login", action="store_true")
    args = parser.parse_args()
    if not 1 <= args.port <= 65535:
        parser.error("Port must be between 1 and 65535.")
    config = ROOT / "scripts/.env.preview-local"
    email, password = local_credentials(config)
    if args.show_login:
        print("Email:", email, "\nPassword:", password)
        return
    app = create_app(args.database, email, password, args.upstream)
    if args.import_tour:
        if args.import_tour.stat().st_size > MAX_JSON_BYTES:
            parser.error("Tour export exceeds 20 MB.")
        imported = TourContentOut.model_validate_json(args.import_tour.read_text(encoding="utf-8-sig"))
        app.state.store.save(imported, "imported-draft")
    print(f"Local Preview API: http://127.0.0.1:{args.port}/docs\nLocal login details: {config}\nNo data is written to the lead's server.")
    import uvicorn
    uvicorn.run(app, host="127.0.0.1", port=args.port, log_level="warning", access_log=False)


if __name__ == "__main__":
    main()
