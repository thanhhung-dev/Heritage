from typing import Annotated
from fastapi import APIRouter, Depends, Path, Query, Response, HTTPException
from apps.backend.shared.security import get_auth_db, require_admin
from apps.backend.schemas.admin_studio import StudioState, StudioWrite, ModelRegister
from apps.backend.schemas.heritage import ModelAssetOut, TourContentOut, HeritageContentOut, MediaItemOut
from apps.backend.services.admin_studio import StudioService
from apps.backend.schemas.scene_authoring import DraftImport
from apps.backend.schemas.admin_tour import TourWorkspace
from apps.backend.schemas.admin_studio import StudioAssetPage, StudioModelReference, StudioModelReset, StudioStoryboard, StudioShotCreate
from apps.backend.services.studio_assets import StudioAssetStore
from apps.backend.schemas.admin_studio import StudioAssetInspection, StudioUploadAttach, StudioPreflight

router = APIRouter(prefix='/api/admin/scenes',tags=['Admin 3D Studio'])
Identifier = Annotated[int,Path(gt=0,lt=2**63)]


def service(response: Response, db=Depends(get_auth_db),actor=Depends(require_admin)):
    response.headers['Cache-Control'] = 'private, no-store'
    return StudioService(db,int(actor['sub']))


def studio_storage():
    import os
    from apps.backend.integrations.r2 import R2Storage
    bucket = os.environ.get('R2_HERITAGE_BUCKET')
    if not bucket:
        raise HTTPException(503, 'Configure R2_HERITAGE_BUCKET for Studio model selection.')
    handle = R2Storage(bucket=bucket)
    try:
        yield StudioAssetStore(handle)
    finally:
        handle.client.close()


@router.get('/{scene_id}/studio/storyboard', response_model=StudioStoryboard)
async def storyboard(scene_id: Identifier, svc=Depends(service)):
    return await svc.storyboard(scene_id)


@router.get('/{scene_id}/studio/preflight', response_model=StudioPreflight)
async def preflight(scene_id: Identifier, svc=Depends(service)):
    return await svc.preflight(scene_id)


@router.post('/{scene_id}/studio/shots', response_model=StudioState, status_code=201)
async def create_shot(scene_id: Identifier, data: StudioShotCreate, svc=Depends(service)):
    return await svc.create_shot(scene_id, data)


@router.get('/{scene_id}/studio/assets', response_model=StudioAssetPage)
async def assets(scene_id: Identifier, prefix: str = Query(default='', max_length=1024),
    cursor: str | None = Query(default=None, max_length=4096), svc=Depends(service), store=Depends(studio_storage)):
    from fastapi.concurrency import run_in_threadpool
    await svc.locate(scene_id)
    return await run_in_threadpool(store.list, prefix, cursor)


@router.post('/{scene_id}/studio/model-reference', response_model=StudioState)
async def model_reference(scene_id: Identifier, data: StudioModelReference, svc=Depends(service), store=Depends(studio_storage)):
    return await svc.attach_r2_model(scene_id, data, store)


@router.get('/{scene_id}/studio/assets/inspect', response_model=StudioAssetInspection)
async def inspect_asset(scene_id: Identifier, key: str = Query(min_length=1, max_length=1024),
    svc=Depends(service), store=Depends(studio_storage)):
    from fastapi.concurrency import run_in_threadpool
    await svc.locate(scene_id)
    return await run_in_threadpool(store.inspect, key)


@router.post('/{scene_id}/studio/inherit-model', response_model=StudioState)
async def inherit_model(scene_id: Identifier, data: StudioModelReset, svc=Depends(service)):
    return await svc.inherit_model(scene_id, data)


@router.post('/{scene_id}/studio/model-upload', response_model=StudioState)
async def attach_upload(scene_id: Identifier, data: StudioUploadAttach, svc=Depends(service), store=Depends(studio_storage)):
    return await svc.attach_upload(scene_id, data, store)


@router.get('/{scene_id}/studio',response_model=StudioState)
async def get(scene_id: Identifier,svc=Depends(service)):
    return await svc.state(scene_id)


@router.put('/{scene_id}/studio',response_model=StudioState)
async def save(scene_id: Identifier,data: StudioWrite,svc=Depends(service)):
    return await svc.save(scene_id,data)


@router.post('/{scene_id}/studio/import', response_model=StudioState,
    responses={409: {'description': 'Studio changed since the draft was opened'},
               422: {'description': 'Invalid draft or scene identity mismatch'}})
async def import_draft(scene_id: Identifier, data: DraftImport, svc=Depends(service)):
    """Import a Dev Studio v1 export using a fresh Studio signature; preserve unrelated settings."""
    return await svc.import_draft(scene_id, data)


@router.post('/{scene_id}/model-assets',response_model=ModelAssetOut,status_code=201)
async def model(scene_id: Identifier,data: ModelRegister,svc=Depends(service)):
    return await svc.register_model(scene_id,data)


@router.post('/{scene_id}/media',response_model=MediaItemOut,status_code=201)
async def media(scene_id: Identifier,data: ModelRegister,svc=Depends(service)):
    return await svc.register_media(scene_id,data)


@router.delete('/{scene_id}/media/{media_id}',status_code=204)
async def remove_media(scene_id: Identifier,media_id: Identifier,svc=Depends(service)):
    await svc.remove_media(scene_id,media_id)
    return Response(status_code=204)


@router.get('/{scene_id}/preview',response_model=TourContentOut)
async def preview(scene_id: Identifier,svc=Depends(service)):
    from apps.backend.api.heritage import _content_out, _model_url, _playback_map
    from apps.backend.services.heritageServices import HeritageService
    from apps.backend.data.models.heritage import Heritage
    scene = await svc.locate(scene_id)
    heritage = await svc.db.get(Heritage,scene.heritage_id)
    data = await HeritageService(svc.db).get_content_by_slug(heritage.slug,include_drafts=True)
    content = _content_out(data)
    return {'modelUrl':_model_url(content),'payload':content,'playback':_playback_map(content)}


content_router = APIRouter(prefix='/api/admin/heritages',tags=['Admin tour content'])


@content_router.get('/{heritage_id}/workspace', response_model=TourWorkspace)
async def workspace(heritage_id: Identifier, svc=Depends(service)):
    """Storyboard, model sources and actionable readiness issues. Saved edits take effect immediately."""
    return await svc.tour_workspace(heritage_id)

@content_router.get('/{heritage_id}/content',response_model=HeritageContentOut)
async def admin_content(heritage_id: Identifier,svc=Depends(service)):
    from fastapi import HTTPException
    from apps.backend.api.heritage import _content_out
    from apps.backend.services.heritageServices import HeritageService
    from apps.backend.data.models.heritage import Heritage
    heritage = await svc.db.get(Heritage,heritage_id)
    if heritage is None: raise HTTPException(404,'Heritage not found.')
    return _content_out(await HeritageService(svc.db).get_content_by_slug(heritage.slug,include_drafts=True))
