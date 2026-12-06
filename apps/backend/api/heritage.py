"""Heritage public API — Story 4.

Endpoints:
- GET /api/heritages                    → homepage list
- GET /api/heritages/{heritage_slug}    → FULL single-load content (heritage + full scenes)

Mirrors CyArk Tapestry /content/{slug}: one request returns the whole tour,
so the client does not need per-scene requests.

# HER-267: Preview Experience

## Entry point

`/admin/preview?heritage={slug}&scene={sceneKey}&device=desktop|mobile&returnTo={encodedAdminPath}`

The page uses the existing admin session and Ant Design. `heritage`, `scene`, and `device` are optional. Without a heritage, the first unpublished record is selected from the admin catalogue. Scene keys are the actual API keys, including gaps such as `s1`, `s3`. A missing scene is reported explicitly.

Desktop uses a 1440 × 900 viewport when space permits. Mobile uses the Figma 390 × 844 viewport inside a 414 × 884 frame. Switching device or scene keeps the loaded draft and 3D renderer. Reload fetches a new saved snapshot. Back to editor accepts only a same-origin `/admin` destination; Exit returns to `/admin`.

## Read-only API

Both routes require `Authorization: Bearer <admin access token>` and use the existing database-backed `require_admin` guard.

### `GET /api/admin/preview/heritages`

Query parameters: `q` (up to 100 characters), `after_id` (nonnegative cursor), `limit` (1–100, default 50).

Returns `{items, total, next_after_id}`. Items contain `id`, `slug`, `title`, `region`, `publish_state`, `card_image_url`, and `splash_image_url`. All publication states are available to admins. Search matches literal title, slug, or region text; SQL wildcard characters are escaped. The next cursor is the last returned ID when more rows exist.

### `GET /api/admin/preview/heritages/{slug}/tour`

Returns the existing tour contract `{modelUrl, payload, playback}` plus:

```json
{"preview":{"mode":"draft","source":"database","generated_at":"<UTC timestamp>","publication_state":"draft"}}
```

The shared tour serializer supplies saved scenes, camera, models, media, interactive highlights, narration, captions and playback timing. The admin read includes unpublished records. Public catalogue/content/tour routes continue to require `publish_state == "published"`.

Preview means the latest **saved database data**, not unsaved form edits or a separate revision system. These routes do not change publication status, create records, or publish anything. No schema migration is required.

## Authorization and privacy

Missing, invalid, expired, revoked, or reset tokens return 401. The existing account guard checks the current account, activity, lock, token version and admin role in the database; a role claim alone does not grant access. Database/authentication unavailability returns 503. Unknown heritage returns 404. Invalid bounds return 422. Writes to these routes are not supported.

Preview responses, including auth and validation failures, receive `Cache-Control: private, no-store, max-age=0`, `Pragma: no-cache`, `Vary: Authorization`, `X-Robots-Tag: noindex, nofollow, noarchive`, and `Referrer-Policy: no-referrer`. The frontend uses no-store requests and holds the draft in memory. A 401/403 clears the displayed draft; it never falls back to the public API.

Asset URL resolution follows the existing asset policy. This feature does not add signed private media URLs or change storage permissions: deployments that require private media must configure the existing asset/storage layer accordingly.

## Preview behavior

The existing story renderer, camera transitions, highlight panel, audio and VTT caption hooks are reused. Playback controls include play/pause, seeking, mute, CC, scene navigation and fullscreen. Missing models still allow available narration and captions. Metaverse records use the existing metaverse renderer without invented scenes. Loading, missing scenes/media, WebGL/model failure and API errors have explicit states.

The guide panel shows the saved scene description. Draft AI chat is unavailable because the current chat API accepts published scopes only; preview does not send draft content to that endpoint or fabricate conversations.

## Verification

Targeted backend suite:

```powershell
python -m unittest apps.backend.tests.test_admin_preview apps.backend.tests.test_heritage_api -q
```

Coverage includes real JWT/account authorization, revocation, inactive/locked/demoted/deleted accounts, no-store errors, bounded pagination, public draft isolation, full media/camera/playback serialization, and a real ORM draft that is edited and re-read without publishing. Temporary SQLite records and a test signing key are isolated from production.

The SQLite tests require `aiosqlite` in the test environment, as do the existing admin authentication tests.

Verified locally on 2026-12-02: 45 targeted backend tests passed; preview ESLint and application TypeScript checks passed. Browser integration exercised real SQL draft records, the existing WebGL renderer, audio, keyboard seeking, VTT cues, mute/CC/fullscreen, hotspot selection, sparse scene keys, device switching without rebuilding the canvas/refetching the draft, reload, safe editor return, Exit, empty/no-model/metaverse records, invalid scenes, failed audio, and access revocation. Browser measurements confirmed 1440 × 900 desktop and 390 × 844 mobile, with a 414 × 884 bezel.

The full project TypeScript check also encounters two existing fixtures in `tests/tour-player.test.ts` that omit the required `chatOpen` and `setChatOpen` context fields; unrelated fixtures were left unchanged. A full production build and production deployment were not run.

Deploy both frontend and backend together. Set the existing `NEXT_PUBLIC_API_URL` to the backend API root (ending in `/api`); the API process needs its existing database and JWT configuration. An older backend without these routes will show an explicit preview API error.
"""
from __future__ import annotations

from collections.abc import AsyncGenerator
from datetime import datetime, timezone
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException, Path, Query
from fastapi.responses import JSONResponse
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy.ext.asyncio import AsyncSession
from starlette.datastructures import MutableHeaders

from apps.backend.core.assets import AssetUrlPolicy, asset_policy
from apps.backend.core.security import get_auth_db, require_admin
from apps.backend.db.base import AsyncSessionLocal
from apps.backend.schemas.heritage import (
    CameraOut, ErrorDetail, ErrorResponse, HeritageContentOut, HeritageOut,
    InteractiveHighlightOut, InteractiveOut, MediaItemOut, ModelAssetOut,
    SceneDetailOut, SceneHighlightOut, ScenePlaybackOut, SkyPresetOut,
    TimedHighlightOut, TourContentOut, VoiceClipOut, VoiceOut,
)
from apps.backend.services.heritageServices import HeritageService, scene_slug
from apps.backend.services.tour_guide import guide_stories
from apps.backend.services.tour_scope import resolve_area


def _heritage_out(heritage, voices, voice_length) -> HeritageOut:
    """Build HeritageOut with computed voices field."""
    policy = asset_policy()
    out = HeritageOut.model_validate(heritage)
    out.voices = [VoiceOut.model_validate(v) for v in voices]
    out.voice_length = voice_length
    _resolve_urls(
        out,
        policy,
        "card_image_url",
        "splash_image_url",
        "hover_video_url",
        "presented_by_logo_url",
        "ambient_audio_url",
        "ambient_audio_alt_url",
        "transition_sfx_url",
        "exterior_model_url",
        "interior_model_url",
        "metaverse_model_url",
    )
    for voice in out.voices:
        _resolve_urls(voice, policy, "headshot_url", "intro_video_url")
    if out.metaverse_config:
        for point in out.metaverse_config.highlights:
            _resolve_urls(point, policy, "media_url", "audio_url")
    return out


def _resolve_urls(model: BaseModel, policy: AssetUrlPolicy, *fields: str) -> None:
    """Apply the R2 asset URL policy to URL fields of a response model in place."""
    for name in fields:
        setattr(model, name, policy.resolve(getattr(model, name)))


def _error(status: int, code: str, message: str) -> JSONResponse:
    return JSONResponse(
        status_code=status,
        content=ErrorResponse(
            error=ErrorDetail(code=code, message=message)
        ).model_dump(),
    )


def _scene_detail_out(sc, policy: AssetUrlPolicy, authoring=None) -> SceneDetailOut:
    """Serialize a full Scene ORM row into SceneDetailOut (no per-scene needs)."""
    from apps.backend.schemas.scene_authoring import CameraAnimation
    authoring = authoring or {}
    settings = authoring.get('camera') or {}
    animation = {name: settings[name] for name in CameraAnimation.model_fields if name in settings}
    camera_out = CameraOut(
        **animation,
        node_name=sc.camera_node_name,
        start_position=sc.cam_start_pos,
        start_target=sc.cam_start_target,
        zoom_position=sc.cam_zoom_pos,
        zoom_target=sc.cam_zoom_target,
        path_url=sc.camera_path_url,
        instant_move=sc.instant_move,
    )
    _resolve_urls(camera_out, policy, "path_url")

    sky_out = (
        SkyPresetOut.model_validate(sc.sky_preset)
        if sc.sky_preset is not None
        else None
    )

    models_out = [ModelAssetOut.model_validate(m) for m in sc.model_assets]

    voices_out = [
        VoiceClipOut(
            id=clip.id,
            video_url=clip.video_url,
            audio_url=clip.audio_url,
            captions_url=getattr(clip, "captions_url", None),
            bubble_text=clip.bubble_text,
            sort_order=clip.sort_order,
            voice=VoiceOut.model_validate(clip.voice),
        )
        for clip in sorted(sc.voice_clips, key=lambda c: c.sort_order)
    ]

    media_out = [
        MediaItemOut.model_validate(m)
        for m in sorted(sc.media_items, key=lambda m: m.sort_order)
    ]

    interactive_out = [
        InteractiveOut(
            id=inter.id,
            mode=inter.mode,
            cam_pos=inter.cam_pos,
            cam_target=inter.cam_target,
            explore_area=inter.explore_area,
            explore_title=inter.explore_title,
            explore_description=inter.explore_description,
            highlights=[
                InteractiveHighlightOut.model_validate(h)
                for h in sorted(inter.highlights, key=lambda h: h.sort_order)
            ],
        )
        for inter in sc.interactives if not inter.mode.startswith('admin_')
    ]

    highlights_out = [SceneHighlightOut.model_validate(h) for h in sc.scene_highlights]

    for model in models_out:
        _resolve_urls(model, policy, "file_url")
    for clip in voices_out:
        _resolve_urls(clip, policy, "video_url", "audio_url", "captions_url")
        _resolve_urls(clip.voice, policy, "headshot_url", "intro_video_url")
    for item in media_out:
        _resolve_urls(item, policy, "asset_url", "thumb_url")
    for inter in interactive_out:
        for highlight in inter.highlights:
            _resolve_urls(highlight, policy, "media_url", "audio_url")
    for scene_highlight in highlights_out:
        _resolve_urls(scene_highlight, policy, "model_url")

    return SceneDetailOut(
        id=sc.id,
        slug=scene_slug(sc.sequence),
        title=sc.title,
        description=sc.description,
        sequence=sc.sequence,
        use_ambient_audio_alt=getattr(sc, "use_ambient_audio_alt", False),
        use_interior_model=getattr(sc, "use_interior_model", False),
        sky=sky_out,
        water=authoring.get('water'),
        camera=camera_out,
        voice_clips=voices_out,
        models=models_out,
        media=media_out,
        interactive=interactive_out,
        highlights=highlights_out,
    )



def _content_out(data) -> HeritageContentOut:
    """Serialize the service payload into the single-load content response."""
    heritage_out = _heritage_out(data["heritage"], data["voices"], data["voice_length"])
    policy = asset_policy()
    authoring = data.get('authoring', {})
    overview_out = (
        _scene_detail_out(data["overview"], policy, authoring.get(data['overview'].id))
        if data["overview"] is not None
        else None
    )
    scenes_out = [_scene_detail_out(sc, policy, authoring.get(sc.id)) for sc in data["scenes"]]
    from apps.backend.schemas.studio_playback import StudioPlayback
    for scene in ([overview_out] if overview_out else []) + scenes_out:
        settings = authoring.get(scene.id)
        if settings:
            scene.studio = StudioPlayback.model_validate(settings)
            if scene.studio.environment and scene.studio.environment.hdri_url:
                scene.studio.environment.hdri_url = policy.resolve(scene.studio.environment.hdri_url) or ''
    try:
        area_id = resolve_area(heritage_out.slug).id
    except ValueError:
        area_id = None
    if area_id:
        for scene in ([overview_out] if overview_out else []) + scenes_out:
            scene.guide_stories = guide_stories(area_id, scene.title)
            for interactive in scene.interactive:
                for point in interactive.highlights:
                    point.guide_stories = guide_stories(area_id, scene.title, point.popup_title)
    return HeritageContentOut(
        heritage=heritage_out,
        overview=overview_out,
        scenes=scenes_out,
    )


def _scene_playback(scene: SceneDetailOut) -> ScenePlaybackOut:
    """Derive the audio/timing entry for one scene from its serialized payload.

    - ``narrationUrl``: audio của voice_clip đầu tiên (theo ``sort_order``) có URL.
    - ``captionsUrl``: phụ đề ``.vtt`` của voice_clip narration (fallback sang clip
      đầu tiên có ``captions_url``).
    - ``timedHighlights``: bảng ``scene_highlight`` chưa lưu mốc thời gian nên
      highlight bắt đầu ở 0s và kéo dài hết narration (``endSeconds = None``).
    - ``explore*``: lấy từ interactive đầu tiên có ``explore_area``.
    """
    narration_clip = next(
        (clip for clip in scene.voice_clips if clip.audio_url), None
    )
    narration_url = narration_clip.audio_url if narration_clip is not None else None
    captions_url = (
        narration_clip.captions_url
        if narration_clip is not None and narration_clip.captions_url
        else next(
            (clip.captions_url for clip in scene.voice_clips if clip.captions_url),
            None,
        )
    )
    explore = next(
        (item for item in scene.interactive if item.explore_area is not None), None
    )
    return ScenePlaybackOut(
        narrationUrl=narration_url,
        captionsUrl=captions_url,
        timedHighlights=[
            TimedHighlightOut(
                id=highlight.id,
                model_url=highlight.model_url,
                position=highlight.position,
                rotation=highlight.rotation,
                scale=highlight.scale,
                animation_type=highlight.animation_type,
                startSeconds=0.0,
                endSeconds=None,
            )
            for highlight in scene.highlights
        ],
        exploreArea=explore.explore_area if explore is not None else None,
        exploreTitle=explore.explore_title if explore is not None else None,
        exploreDescription=(
            explore.explore_description if explore is not None else None
        ),
    )


def _playback_map(content: HeritageContentOut) -> dict[str, ScenePlaybackOut]:
    """Key playback by scene slug, preserving gaps in scene sequences."""
    playback: dict[str, ScenePlaybackOut] = {}
    if content.overview is not None:
        playback[content.overview.slug] = _scene_playback(content.overview)
    for scene in content.scenes:
        playback[scene.slug] = _scene_playback(scene)
    return playback


def _model_url(content: HeritageContentOut) -> str | None:
    """Metaverse uses its own GLB; Story uses exterior or overview/scene assets.

    Scenes with `use_interior_model` use `heritage.interior_model_url` instead.
    A scene `models` entry still overrides that choice in the viewer.
    """
    if content.heritage.experience_type == "metaverse":
        return (content.heritage.metaverse_model_url or "").strip() or None
    exterior = (content.heritage.exterior_model_url or "").strip()
    if exterior:
        return exterior
    candidates = ([content.overview] if content.overview is not None else []) + list(
        content.scenes
    )
    for scene in candidates:
        if scene.models:
            return scene.models[0].file_url
    return None



def _build_tour(data) -> TourContentOut:
    content = _content_out(data)
    return TourContentOut(modelUrl=_model_url(content), payload=content, playback=_playback_map(content))


router = APIRouter(prefix="/heritages", tags=["heritage"])



async def get_db() -> AsyncGenerator[AsyncSession, None]:
    if AsyncSessionLocal.kw.get('bind') is None:
        raise HTTPException(status_code=503, detail='PostgreSQL chưa được cấu hình cho dữ liệu di sản.')
    async with AsyncSessionLocal() as session:
        yield session


def get_service(db: AsyncSession = Depends(get_db)) -> HeritageService:
    return HeritageService(db)



@router.get("", response_model=list[HeritageOut])
async def list_heritages(service: HeritageService = Depends(get_service)):
    """Homepage — list published heritages."""
    items = await service.list_published()
    results = []
    for item in items:
        out = _heritage_out(item["heritage"], item["voices"], item["voice_length"])
        results.append(out)
    return results



@router.get(
    "/{heritage_slug}",
    response_model=HeritageContentOut,
    responses={404: {"model": ErrorResponse}},
)
async def get_heritage_content(
    heritage_slug: str,
    service: HeritageService = Depends(get_service),
):
    """FULL single-load content — heritage info + overview intro + every scene
    (with camera, models, media, voice clips, interactives, highlights).
    No per-scene request."""
    data = await service.get_content_by_slug(heritage_slug)
    if data is None:
        return _error(404, "HERITAGE_NOT_FOUND", f"Heritage '{heritage_slug}' not found")

    return _content_out(data)


@router.get(
    "/{heritage_slug}/tour",
    response_model=TourContentOut,
    responses={404: {"model": ErrorResponse}},
)
async def get_heritage_tour(
    heritage_slug: str,
    service: HeritageService = Depends(get_service),
):
    """Tour payload + per-scene audio, shaped like the `tour.json` fixture.

    One request returns everything the tour player needs: the tour-wide GLB,
    the full content payload and playback keyed by each scene's slug (narration
    URL, captions, timed highlights, explore area). Keys need not be contiguous:
    a scene with slug "s3" keeps playback["s3"] even when "s1" is absent.
    """
    data = await service.get_content_by_slug(heritage_slug)
    if data is None:
        return _error(404, "HERITAGE_NOT_FOUND", f"Heritage '{heritage_slug}' not found")

    return _build_tour(data)


# Administrative preview DTOs and read-only router. Public guards stay separate.
class PreviewHeritageOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: int
    slug: str
    title: str
    region: str | None = None
    publish_state: str
    card_image_url: str | None = None
    splash_image_url: str | None = None


class PreviewHeritageList(BaseModel):
    items: list[PreviewHeritageOut] = Field(default_factory=list)
    total: int = 0
    next_after_id: int | None = None


class PreviewMetadata(BaseModel):
    mode: Literal["draft"] = "draft"
    source: Literal["database"] = "database"
    generated_at: datetime
    publication_state: str


class DraftTourPreviewOut(TourContentOut):
    preview: PreviewMetadata


PRIVATE_HEADERS = {
    "Cache-Control": "private, no-store, max-age=0",
    "Pragma": "no-cache",
    "Vary": "Authorization",
    "X-Robots-Tag": "noindex, nofollow, noarchive",
    "Referrer-Policy": "no-referrer",
}


class PreviewPrivacyMiddleware:
    """Apply privacy headers after routing, validation and auth teardown errors."""
    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http" or not scope.get("path", "").startswith("/api/admin/preview/"):
            return await self.app(scope, receive, send)

        async def private_send(message):
            if message["type"] == "http.response.start":
                headers = MutableHeaders(scope=message)
                vary = [part.strip() for part in headers.get("Vary", "").split(",") if part.strip()]
                if "authorization" not in [part.lower() for part in vary]:
                    vary.append("Authorization")
                headers.update({key: value for key, value in PRIVATE_HEADERS.items() if key != "Vary"})
                headers["Vary"] = ", ".join(vary)
            await send(message)
        await self.app(scope, receive, private_send)


preview_router = APIRouter(prefix="/api/admin/preview/heritages", tags=["Admin draft preview"],
                   dependencies=[Depends(require_admin)],
                   responses={401: {"description": "Invalid or expired admin session"},
                              403: {"description": "Active administrator required"},
                              404: {"description": "Heritage not found"},
                              503: {"description": "Database unavailable"}})


def preview_service(db: AsyncSession = Depends(get_auth_db)) -> HeritageService:
    return HeritageService(db)


@preview_router.get("", response_model=PreviewHeritageList)
async def list_preview_heritages(
    q: Annotated[str, Query(max_length=100)] = "",
    after_id: Annotated[int, Query(ge=0, lt=2**63)] = 0,
    limit: Annotated[int, Query(ge=1, le=100)] = 50,
    svc: HeritageService = Depends(preview_service),
):
    """List saved heritages of every publication state for active admins.

    Search title, slug or region using literal text (SQL wildcards are escaped).
    Pagination uses the last returned ID as next_after_id; limit is bounded to
    1–100. Returns only catalogue fields. This endpoint never writes data.
    Responses, including auth/validation errors, are private and no-store.
    """
    result = await svc.list_for_preview(query=q.strip(), after_id=after_id, limit=limit)
    policy = asset_policy()
    items = []
    for row in result["items"]:
        item = PreviewHeritageOut.model_validate(row)
        item.card_image_url = policy.resolve(item.card_image_url)
        item.splash_image_url = policy.resolve(item.splash_image_url)
        items.append(item)
    return PreviewHeritageList(items=items, total=result["total"], next_after_id=result["next_after_id"])


@preview_router.get("/{slug}/tour", response_model=DraftTourPreviewOut)
async def preview_tour(slug: Annotated[str, Path(min_length=1, max_length=200)],
                       svc: HeritageService = Depends(preview_service)):
    """Preview the latest saved database tour, including unpublished records.

    Returns modelUrl, payload and playback with the public tour contract, plus
    preview metadata (mode=draft, source=database, generated_at in UTC, and the
    original publication_state). Preserves actual scene keys, media, camera,
    hotspots, audio and captions. Unsaved editor values are not included.

    Uses the existing database-backed admin guard; no public fallback. Invalid,
    expired or revoked sessions return 401, non-admins 403, missing heritage
    404, invalid input 422 and unavailable database 503. Never publishes or
    modifies a record. Asset URLs retain the existing storage access policy.
    """
    data = await svc.get_preview_content(slug)
    if data is None:
        raise HTTPException(404, "Không tìm thấy di sản để xem trước.")
    tour = _build_tour(data)
    return DraftTourPreviewOut(**tour.model_dump(), preview=PreviewMetadata(
        generated_at=datetime.now(timezone.utc), publication_state=tour.payload.heritage.publish_state,
    ))
