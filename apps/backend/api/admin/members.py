"""Database-backed Members endpoints; use the existing verified Admin boundary."""
from typing import Annotated, Literal
from fastapi import APIRouter, Depends, Path, Query, Response
from fastapi.concurrency import run_in_threadpool
from sqlalchemy.ext.asyncio import AsyncSession
from apps.backend.shared.security import get_auth_db, require_admin
from apps.backend.schemas.admin_members import (
    MemberCreate,
    MemberCreateOut,
    MemberOut,
    MemberPage,
    MemberPatch,
    MemberRoleOut,
    SetupEmailOut,
    SetupEmailRequest,
)
from apps.backend.services.admin_members import Members
from apps.backend.services.member_schema import workspace_ready
from apps.backend.services.member_capabilities import setup_email_ready
from apps.backend.services.member_libraries import library_catalog

router = APIRouter(prefix='/api/admin/members', tags=['Admin members'])


def service(response: Response, db: AsyncSession = Depends(get_auth_db), actor: dict = Depends(require_admin)):
    response.headers['Cache-Control'] = 'private, no-store'
    return Members(db, int(actor['sub']))


@router.get('', response_model=MemberPage)
async def list_members(q: str = Query('', max_length=255), cursor: int = Query(0, ge=0, lt=2**63),
                       limit: int = Query(100, ge=1, le=200), offset: int = Query(0, ge=0, le=1000000),
                       role_id: int | None = Query(None, gt=0, lt=2**63),
                       status: Literal['', 'active', 'locked'] = '', members: Members = Depends(service)):
    return await members.list(q.strip(), cursor, limit, offset, role_id, status)


@router.get('/roles', response_model=list[MemberRoleOut])
async def list_roles(members: Members = Depends(service)):
    return await members.roles()


@router.get('/capabilities')
async def capabilities(members: Members = Depends(service)):
    ready = await workspace_ready(members.db)
    return {'workspace_ready': ready, 'setup_email': ready and setup_email_ready(),
        'library_permissions': ready, 'last_active': ready}


@router.get('/libraries')
async def libraries(prefix: str = Query('', max_length=1024), members: Members = Depends(service)):
    return await run_in_threadpool(library_catalog, prefix)


@router.post('', response_model=MemberCreateOut, status_code=201)
async def create_member(data: MemberCreate, members: Members = Depends(service)):
    return await members.create(data)


@router.post('/{account_id}/setup-email', response_model=SetupEmailOut)
async def resend_member_setup_email(
    account_id: Annotated[int, Path(gt=0, lt=2**63)],
    data: SetupEmailRequest,
    members: Members = Depends(service),
):
    return await members.resend_setup_email(account_id, data.expected_updated_at)


@router.patch('/{account_id}', response_model=MemberOut)
async def update_member(account_id: Annotated[int, Path(gt=0, lt=2**63)], data: MemberPatch,
                        members: Members = Depends(service)):
    return await members.patch(account_id, data)
