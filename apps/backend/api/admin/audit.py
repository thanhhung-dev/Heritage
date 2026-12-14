from typing import Literal
from fastapi import APIRouter, Depends, Query, Response
from apps.backend.shared.security import get_auth_db, require_admin
from apps.backend.schemas.admin_audit import AuditPage
from apps.backend.services.admin_audit import list_events

router = APIRouter(prefix='/api/admin/audit-log', tags=['Admin activity log'], dependencies=[Depends(require_admin)])


@router.get('', response_model=AuditPage)
async def events(response: Response, limit: int = Query(50, ge=1, le=100),
                 before_id: int | None = Query(None, gt=0, lt=2**63),
                 actor: int | None = Query(None, gt=0, lt=2**63), action: str = Query('', max_length=128),
                 result: Literal['', 'success', 'failure', 'denied'] = '', q: str = Query('', max_length=255),
                 db=Depends(get_auth_db)):
    response.headers['Cache-Control'] = 'private, no-store'
    return await list_events(db, limit, before_id, actor, action, result, q.strip())
