from typing import Annotated
from fastapi import APIRouter, Depends, Path, Response
from apps.backend.shared.security import get_auth_db, require_admin
from apps.backend.schemas.admin_audio import AudioBatchWrite, SceneAudioOut, VoiceClipOut, VoiceClipUpdate, VoiceClipWrite, NarratorCreate, VoiceChoice
from apps.backend.services.admin_audio import AudioService

router = APIRouter(prefix='/api/admin/scenes', tags=['Admin audio and captions'])
Identifier = Annotated[int, Path(gt=0, lt=2**63)]


def service(response: Response, db=Depends(get_auth_db), actor=Depends(require_admin)):
    response.headers['Cache-Control'] = 'private, no-store'
    handle = AudioService(db, int(actor['sub']))
    try:
        yield handle
    finally:
        handle.close()


@router.get('/{scene_id}/audio', response_model=SceneAudioOut)
async def state(scene_id: Identifier, svc=Depends(service)):
    return await svc.state(scene_id)


@router.post('/{scene_id}/narrators', response_model=VoiceChoice, status_code=201)
async def narrator(scene_id: Identifier, data: NarratorCreate, svc=Depends(service)):
    return await svc.create_narrator(scene_id, data)


@router.put('/{scene_id}/audio', response_model=SceneAudioOut)
async def replace(scene_id: Identifier, data: AudioBatchWrite, svc=Depends(service)):
    return await svc.replace(scene_id, data)


@router.post('/{scene_id}/voice-clips', response_model=VoiceClipOut, status_code=201)
async def create(scene_id: Identifier, data: VoiceClipWrite, svc=Depends(service)):
    return await svc.save_clip(scene_id, data)


@router.put('/{scene_id}/voice-clips/{clip_id}', response_model=VoiceClipOut)
async def update(scene_id: Identifier, clip_id: Identifier, data: VoiceClipUpdate, svc=Depends(service)):
    return await svc.save_clip(scene_id, data, clip_id)
