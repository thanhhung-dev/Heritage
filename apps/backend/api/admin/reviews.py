from typing import Literal
from uuid import UUID
from fastapi import APIRouter, Depends, Query, Request, Response
from apps.backend.shared.security import get_auth_db, require_admin
from apps.backend.schemas.admin_review import ReviewDecision, ReviewOut, ReviewPage, ReviewSubmit, DocumentWorkflowOut
from apps.backend.services.admin_review import ReviewService

router = APIRouter(prefix='/api/admin/reviews', tags=['Admin reviews'])
workflow_router = APIRouter(prefix='/api/admin/documents', tags=['Admin document workflow'])


def service(request: Request, response: Response, db=Depends(get_auth_db), actor=Depends(require_admin)):
    response.headers['Cache-Control'] = 'private, no-store'
    return ReviewService(db, int(actor['sub']), request.headers.get('X-Correlation-ID'))


@router.get('', response_model=ReviewPage)
async def reviews(status: Literal['', 'pending', 'pending_review', 'approved', 'changes_requested'] = '',
                  cursor: UUID | None = None, limit: int = Query(50, ge=1, le=200), svc=Depends(service)):
    return await svc.list(status, cursor, limit)


@router.post('', response_model=ReviewOut, status_code=201)
async def submit(data: ReviewSubmit, svc=Depends(service)):
    return await svc.submit(data)


@router.post('/{review_id}/decision', response_model=ReviewOut)
async def decide(review_id: UUID, data: ReviewDecision, svc=Depends(service)):
    return await svc.decide(review_id, data)


@workflow_router.get('/{document_id}/workflow',response_model=DocumentWorkflowOut)
async def workflow(document_id: UUID,svc=Depends(service)):
    return await svc.workflow(document_id)
