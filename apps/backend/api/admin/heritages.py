from typing import Annotated
from fastapi import APIRouter, Depends, Path, Query, Response
from pydantic import BaseModel
from sqlalchemy import select
from apps.backend.data.models.language import Language
from apps.backend.shared.security import get_auth_db, require_admin
from apps.backend.schemas.admin_heritage import AdminHeritageOut, HeritageCreate, HeritageDelete, HeritagePublish, HeritageUpdate
from apps.backend.services.admin_heritage import HeritageAdminService
from apps.backend.services.heritage_readiness import publication_readiness
from apps.backend.schemas.admin_scene import TourReadiness

router = APIRouter(prefix='/api/admin/heritages', tags=['Admin heritage information'])
catalog_router = APIRouter(prefix='/api/admin', tags=['Admin catalogs'], dependencies=[Depends(require_admin)])
Identifier = Annotated[int, Path(gt=0, lt=2**63)]


class LanguageChoice(BaseModel):
    id: int
    code: str
    name: str


@catalog_router.get('/languages', response_model=list[LanguageChoice])
async def languages(response: Response, db=Depends(get_auth_db)):
    response.headers['Cache-Control'] = 'private, no-store'
    rows = (await db.scalars(select(Language).order_by(Language.id))).all()
    return [LanguageChoice(id=row.id, code=row.code, name=row.name) for row in rows]


class HeritagePage(BaseModel):
    items: list[AdminHeritageOut]
    next_cursor: str | None


def service(response: Response, actor=Depends(require_admin), db=Depends(get_auth_db)):
    response.headers['Cache-Control'] = 'private, no-store'
    return HeritageAdminService(db, int(actor['sub']))


@router.get('', response_model=HeritagePage)
async def list_heritages(q: str = Query('', max_length=255), cursor: int = Query(0, ge=0, lt=2**63),
                         limit: int = Query(50, ge=1, le=200), svc=Depends(service)):
    return await svc.list(q.strip(), cursor, limit)


@router.post('', response_model=AdminHeritageOut, status_code=201)
async def create(data: HeritageCreate, svc=Depends(service)):
    return await svc.create(data)


@router.get('/{heritage_id}', response_model=AdminHeritageOut)
async def detail(heritage_id: Identifier, svc=Depends(service)):
    return await svc.output(await svc.get(heritage_id))


@router.patch('/{heritage_id}', response_model=AdminHeritageOut)
async def update(heritage_id: Identifier, data: HeritageUpdate, svc=Depends(service)):
    return await svc.update(heritage_id, data)


@router.post('/{heritage_id}/publish', response_model=AdminHeritageOut)
async def publish(heritage_id: Identifier, data: HeritagePublish, svc=Depends(service)):
    return await svc.publish(heritage_id, data)


@router.get('/{heritage_id}/readiness', response_model=TourReadiness)
async def readiness(heritage_id: Identifier, svc=Depends(service)):
    return await publication_readiness(svc.db, await svc.get(heritage_id))


@router.delete('/{heritage_id}', status_code=204)
async def remove(heritage_id: Identifier, data: HeritageDelete, svc=Depends(service)):
    await svc.delete(heritage_id, data.expected_updated_at)
    return Response(status_code=204)
