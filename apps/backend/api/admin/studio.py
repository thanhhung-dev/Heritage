from typing import Annotated
from fastapi import APIRouter, Depends, Path, Response
from apps.backend.core.security import get_auth_db, require_admin
from apps.backend.schemas.admin_studio import StudioState, StudioWrite, ModelRegister
from apps.backend.schemas.heritage import ModelAssetOut
from apps.backend.services.admin_studio import StudioService

router = APIRouter(prefix='/api/admin/scenes',tags=['Admin 3D Studio'])
Identifier = Annotated[int,Path(gt=0,lt=2**63)]


def service(response: Response, db=Depends(get_auth_db),actor=Depends(require_admin)):
    response.headers['Cache-Control'] = 'private, no-store'
    return StudioService(db,int(actor['sub']))


@router.get('/{scene_id}/studio',response_model=StudioState)
async def get(scene_id: Identifier,svc=Depends(service)):
    return await svc.state(scene_id)


@router.put('/{scene_id}/studio',response_model=StudioState)
async def save(scene_id: Identifier,data: StudioWrite,svc=Depends(service)):
    return await svc.save(scene_id,data)


@router.post('/{scene_id}/model-assets',response_model=ModelAssetOut,status_code=201)
async def model(scene_id: Identifier,data: ModelRegister,svc=Depends(service)):
    return await svc.register_model(scene_id,data)
