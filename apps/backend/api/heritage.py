"""Heritage public API — Story 4.

Endpoints:
- GET /api/heritages                    → homepage list
- GET /api/heritages/{heritage_slug}    → FULL single-load content (heritage + full scenes)

Mirrors CyArk Tapestry /content/{slug}: one request returns the whole tour,
so the client does not need per-scene requests.
"""
from __future__ import annotations

from collections.abc import AsyncGenerator

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import JSONResponse
from pydantic import BaseModel
from sqlalchemy.ext.asyncio import AsyncSession

from apps.backend.integrations.assets import AssetUrlPolicy, asset_policy
from apps.backend.data.db.base import AsyncSessionLocal
from apps.backend.schemas.heritage import (
    CameraOut,
    ErrorDetail,
    ErrorResponse,
    HeritageContentOut,
    HeritageOut,
    InteractiveHighlightOut,
    InteractiveOut,
    MediaItemOut,
    ModelAssetOut,
    SceneDetailOut,
    SceneHighlightOut,
    ScenePlaybackOut,
    SkyPresetOut,
    TimedHighlightOut,
    TourContentOut,
    VoiceClipOut,
    VoiceOut,
)
from apps.backend.services.heritageServices import HeritageService, scene_slug
from apps.backend.services.tour_guide import guide_stories
from apps.backend.services.tour_scope import resolve_area

router = APIRouter(prefix="/heritages", tags=["heritage"])



async def get_db() -> AsyncGenerator[AsyncSession, None]:
    if AsyncSessionLocal.kw.get('bind') is None:
        raise HTTPException(status_code=503, detail='PostgreSQL chưa được cấu hình cho dữ liệu di sản.')
    async with AsyncSessionLocal() as session:
        yield session


def get_service(db: AsyncSession = Depends(get_db)) -> HeritageService:
    return HeritageService(db)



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
            captions_url=getattr(clip, 'captions_url', None),
            captions_vtt=getattr(clip, 'captions_vtt', None),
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
    - ``captionsVtt``: nội dung WebVTT đã lưu trong ``voice_clip.captions_vtt``.
      Tour đọc trường này, không cần fetch R2.
    - ``timedHighlights``: dùng ``start_seconds`` / ``end_seconds`` đã biên tập;
      highlight cũ mặc định từ 0s đến khi rời scene (``endSeconds = None``).
    - ``explore*``: lấy từ interactive đầu tiên có ``explore_area``.
    """
    narration_clip = next(
        (clip for clip in scene.voice_clips if clip.audio_url), None
    )
    narration_url = narration_clip.audio_url if narration_clip is not None else None
    def caption_text(clip):
        text = getattr(clip, 'captions_vtt', None)
        return text if text and '-->' in text else None
    captions_url = (
        narration_clip.captions_url
        if narration_clip is not None and narration_clip.captions_url
        else next(
            (clip.captions_url for clip in scene.voice_clips if clip.captions_url),
            None,
        )
    )
    captions_vtt = (
        caption_text(narration_clip)
        if narration_clip is not None and caption_text(narration_clip)
        else next((caption_text(clip) for clip in scene.voice_clips if caption_text(clip)), None)
    )
    explore = next(
        (item for item in scene.interactive if item.explore_area is not None), None
    )
    return ScenePlaybackOut(
        narrationUrl=narration_url,
        captionsUrl=captions_url,
        captionsVtt=captions_vtt,
        timedHighlights=[
            TimedHighlightOut(
                id=highlight.id,
                model_url=highlight.model_url,
                position=highlight.position,
                rotation=highlight.rotation,
                scale=highlight.scale,
                animation_type=highlight.animation_type,
                startSeconds=highlight.start_seconds,
                endSeconds=highlight.end_seconds,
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

    content = _content_out(data)
    return TourContentOut(
        modelUrl=_model_url(content),
        payload=content,
        playback=_playback_map(content),
    )
