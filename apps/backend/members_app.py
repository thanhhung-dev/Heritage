"""Lightweight local Admin/Members API using the production routers and auth.

Run with ``python -m apps.backend.members_app --port 8001``. This entry point
does not initialize embeddings, search, or inference for a Members-only task.
The normal application also mounts the same Members router.
"""
from contextlib import asynccontextmanager
from pathlib import Path
import os
from dotenv import load_dotenv
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from apps.backend.api import auth
from apps.backend.api.admin import auth as admin_auth
from apps.backend.api.admin import members
from apps.backend.api import member_library
from apps.backend.shared.config import cors_origins
from apps.backend.data.db.base import configure_database, dispose_database

load_dotenv(Path(__file__).resolve().parents[2] / '.env')


@asynccontextmanager
async def lifespan(app: FastAPI):
    url = os.environ.get('DATABASE_URL', '')
    if not url:
        raise RuntimeError('DATABASE_URL is required for the Members API.')
    configure_database(url)
    try:
        yield
    finally:
        await dispose_database()


app = FastAPI(title='Heritage local Admin Members API', lifespan=lifespan)
app.add_middleware(CORSMiddleware,
    allow_origins=list(dict.fromkeys([*cors_origins(), 'http://localhost:3000', 'http://127.0.0.1:3000'])),
    allow_methods=['GET', 'POST', 'PATCH', 'OPTIONS'], allow_headers=['Authorization', 'Content-Type'])
app.include_router(auth.router)
app.include_router(admin_auth.router)
app.include_router(members.router)
app.include_router(member_library.router)


@app.get('/healthz')
def health():
    return {'status': 'ok', 'service': 'admin-members'}


if __name__ == '__main__':
    import argparse
    import uvicorn
    from apps.backend.__main__ import database_event_loop
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--port', type=int, default=8001)
    args = parser.parse_args()
    uvicorn.run('apps.backend.members_app:app', host='127.0.0.1', port=args.port,
        loop='apps.backend.__main__:database_event_loop' if os.name == 'nt' else 'auto')
