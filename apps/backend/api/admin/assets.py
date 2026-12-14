import os
from uuid import UUID
from fastapi import APIRouter, Depends, HTTPException, Response
from apps.backend.integrations.r2 import R2Storage
from apps.backend.shared.security import get_auth_db, require_admin
from apps.backend.schemas.admin_asset import AssetUploadCreate, AssetUploadTicket, StoredAsset
from apps.backend.services.admin_assets import AssetService

router = APIRouter(prefix='/api/admin/assets/uploads', tags=['Admin media uploads'])


def storage():
    bucket = os.environ.get('R2_HERITAGE_BUCKET') or os.environ.get('R2_BUCKET')
    if not bucket:
        raise HTTPException(503, 'Configure R2_HERITAGE_BUCKET for Heritage media uploads.')
    handle = R2Storage(bucket=bucket)
    try:
        yield handle
    finally:
        handle.client.close()


def service(response: Response, db=Depends(get_auth_db), actor=Depends(require_admin), handle=Depends(storage)):
    response.headers['Cache-Control'] = 'private, no-store'
    return AssetService(db, handle, int(actor['sub']))


@router.post('', response_model=AssetUploadTicket, status_code=201)
async def create(data: AssetUploadCreate, svc=Depends(service)):
    return await svc.create(data)


@router.post('/{upload_id}/complete', response_model=StoredAsset)
async def complete(upload_id: UUID, svc=Depends(service)):
    return await svc.complete(upload_id)
