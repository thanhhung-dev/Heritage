"""FastAPI app chính cho chatbot văn hóa Đà Nẵng - Huế."""

import asyncio
import logging
import time
from contextlib import asynccontextmanager
from pathlib import Path

from dotenv import load_dotenv
from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from apps.backend.api import admin_highlights, admin_knowledge, auth, chat, graphrag, health, heritage, profile
from apps.backend.api.admin.auth import router as admin_auth_router
from apps.backend.api.admin.accounts import router as admin_accounts_router
from apps.backend.api.admin.members import router as admin_members_router
from apps.backend.api.admin.audit import router as admin_audit_router
from apps.backend.api.admin.reviews import router as admin_reviews_router, workflow_router as admin_workflow_router
from apps.backend.api.admin.heritages import router as admin_heritages_router
from apps.backend.api.admin.heritages import catalog_router as admin_catalog_router
from apps.backend.api.admin.assets import router as admin_assets_router
from apps.backend.api.admin.model_assets import router as admin_model_assets_router
from apps.backend.api.admin.audio import router as admin_audio_router
from apps.backend.api.admin.dashboard import router as admin_dashboard_router
from apps.backend.api.admin.studio import router as admin_studio_router, content_router as admin_content_router
from apps.backend.api.member_library import router as member_library_router
from apps.backend.api.admin.rag import router as admin_rag_router
from apps.backend.api.admin.scenes import router as admin_scenes_router
from apps.backend.api.admin.scene_config import router as admin_scene_config_router
from apps.backend.integrations import embedding
from apps.backend.integrations.providers.reranker import warm_reranker
from apps.backend.integrations.llm import warm_llama_prefix
from apps.backend.integrations.assets import configure_asset_policy
from apps.backend.shared.config import cors_origins, validate_startup_config
from apps.backend.integrations.email import EmailConfig, init_email_service
from apps.backend.shared.observability import (
    configure_logging,
    correlation_middleware,
    metrics_response,
    setup_tracing,
    shutdown_tracing,
)
from apps.backend.data.db.base import configure_database, dispose_database

load_dotenv(Path(__file__).resolve().parents[2] / ".env")
log = logging.getLogger(__name__)


@asynccontextmanager
async def lifespan(app: FastAPI):
    settings = validate_startup_config()
    configure_logging(settings.otel_service_name, settings.app_environment)
    engine = configure_database(settings.database_url) if settings.database_url else None
    configure_asset_policy(settings.r2_public_base_url, settings.r2_allowed_asset_hosts)
    
    # Initialize email service
    if settings.smtp_host and settings.smtp_port and settings.smtp_user and settings.smtp_password and settings.smtp_sender_email:
        email_config = EmailConfig(
            smtp_host=settings.smtp_host,
            smtp_port=settings.smtp_port,
            smtp_user=settings.smtp_user,
            smtp_password=settings.smtp_password,
            sender_email=settings.smtp_sender_email,
            sender_name=settings.smtp_sender_name,
            use_tls=settings.smtp_use_tls,
        )
        init_email_service(email_config)
        log.info(f"Email service initialized: {settings.smtp_host}:{settings.smtp_port}")
    else:
        init_email_service(None)
        log.warning("Email service disabled - SMTP not configured in .env")
    
    tracing = setup_tracing(app, settings, engine)
    app.state.settings = settings
    try:
        started = time.perf_counter()
        reranker_ready = await asyncio.to_thread(warm_reranker)
        log.info("passage_reranker enabled=%s ready=%s seconds=%.2f",
                 reranker_ready, reranker_ready, time.perf_counter() - started)
        started = time.perf_counter()
        log.info("Warming up query embedding model before accepting requests")
        await asyncio.to_thread(embedding.embed_texts, ["Di sản văn hóa"])
        log.info("Query embedding model ready in %.2f seconds", time.perf_counter() - started)
        started = time.perf_counter()
        log.info("Warming up llama.cpp chat prefix before accepting requests")
        try:
            await asyncio.to_thread(warm_llama_prefix)
        except Exception:
            log.warning("Llama prefix warmup skipped", exc_info=True)
        else:
            log.info("Llama chat prefix ready in %.2f seconds", time.perf_counter() - started)
        yield
    finally:
        shutdown_tracing(tracing)
        await dispose_database()


app = FastAPI(
    title="Heritage",
    description="Heritage desc",
    version="0.1.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=cors_origins(),
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
    expose_headers=["X-Correlation-ID"],
)
app.middleware("http")(correlation_middleware)

app.include_router(auth.router)  # prefix="/api/auth" already in router
app.include_router(admin_auth_router)
app.include_router(admin_accounts_router)
app.include_router(admin_members_router)
app.include_router(admin_audit_router)
app.include_router(admin_reviews_router)
app.include_router(admin_workflow_router)
app.include_router(admin_heritages_router)
app.include_router(admin_catalog_router)
app.include_router(admin_assets_router)
app.include_router(admin_model_assets_router)
app.include_router(admin_audio_router)
app.include_router(admin_dashboard_router)
app.include_router(admin_studio_router)
app.include_router(admin_content_router)
app.include_router(member_library_router)
app.include_router(admin_rag_router)
app.include_router(admin_scenes_router)
app.include_router(admin_scene_config_router)
app.include_router(admin_knowledge.router, prefix="/api")
app.include_router(health.router, prefix="/api")
app.include_router(chat.router, prefix="/api")
app.include_router(graphrag.router, prefix="/api")
app.include_router(heritage.router, prefix="/api")
app.include_router(admin_highlights.router, prefix="/api")
app.include_router(profile.router)


@app.get("/internal/metrics", include_in_schema=False)
async def metrics(request: Request):
    return metrics_response(request)


@app.get("/")
async def root():
    return {
        "name": "Chatbot Văn hóa Đà Nẵng - Huế",
        "docs": "/docs",
        "health": "/api/health",
        "graph": "/api/graph/stats",
    }
