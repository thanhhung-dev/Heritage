"""Database-backed Members endpoints; use the existing verified Admin boundary."""
from typing import Annotated
from fastapi import APIRouter, Depends, Path, Query, Response
from sqlalchemy.ext.asyncio import AsyncSession
from apps.backend.core.security import get_auth_db, require_admin
from apps.backend.schemas.admin_members import MemberCreate, MemberOut, MemberPage, MemberPatch, MemberRoleOut
from apps.backend.services.admin_members import Members

router = APIRouter(prefix='/api/admin/members', tags=['Admin members'])


def service(response: Response, db: AsyncSession = Depends(get_auth_db), actor: dict = Depends(require_admin)):
    response.headers['Cache-Control'] = 'private, no-store'
    return Members(db, int(actor['sub']))


@router.get('', response_model=MemberPage)
async def list_members(q: str = Query('', max_length=255), cursor: int = Query(0, ge=0, lt=2**63),
                       limit: int = Query(100, ge=1, le=200), members: Members = Depends(service)):
    return await members.list(q.strip(), cursor, limit)


@router.get('/roles', response_model=list[MemberRoleOut])
async def list_roles(members: Members = Depends(service)):
    return await members.roles()


@router.post('', response_model=MemberOut, status_code=201)
async def create_member(data: MemberCreate, members: Members = Depends(service)):
    return await members.create(data)


@router.patch('/{account_id}', response_model=MemberOut)
async def update_member(account_id: Annotated[int, Path(gt=0, lt=2**63)], data: MemberPatch,
                        members: Members = Depends(service)):
    return await members.patch(account_id, data)
