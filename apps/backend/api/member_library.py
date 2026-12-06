"""Authenticated library reads; administration remains behind require_admin."""
import os
from uuid import UUID
from datetime import datetime
from fastapi import APIRouter, Depends, HTTPException, Query, Response
from fastapi.concurrency import run_in_threadpool
from pydantic import BaseModel
from sqlalchemy import select
from apps.backend.shared.security import get_auth_db, get_current_user
from apps.backend.integrations.r2 import R2Storage
from apps.backend.data.models.knowledge import KnowledgeDocument
from apps.backend.services.member_schema import workspace_ready
from apps.backend.services.member_library_access import permitted_documents

router = APIRouter(prefix='/api/member-library', tags=['Member library'])


class LibraryDocument(BaseModel):
    id: str
    title: str
    filename: str
    status: str
    updated_at: datetime


class LibraryDocuments(BaseModel):
    items: list[LibraryDocument]
    next_cursor: str | None


async def allowed_query(db, user):
    bucket = os.environ.get('R2_KNOWLEDGE_BUCKET', '')
    if not bucket:
        raise HTTPException(503, 'Knowledge library is not configured.')
    query = select(KnowledgeDocument).where(KnowledgeDocument.bucket == bucket, KnowledgeDocument.status != 'deleted')
    if user['role'].lower() != 'admin':
        if not await workspace_ready(db):
            raise HTTPException(403, 'Library access has not been configured.')
        query = query.where(permitted_documents(int(user['sub'])))
    return query


@router.get('/documents', response_model=LibraryDocuments)
async def documents(response: Response, cursor: str = Query('', max_length=36), limit: int = Query(50, ge=1, le=100),
                    user=Depends(get_current_user), db=Depends(get_auth_db)):
    response.headers['Cache-Control'] = 'private, no-store'
    query = await allowed_query(db, user)
    rows = (await db.scalars(query.where(KnowledgeDocument.id > cursor).order_by(KnowledgeDocument.id).limit(limit+1))).all()
    return {'items': [LibraryDocument.model_validate(row, from_attributes=True) for row in rows[:limit]],
        'next_cursor': rows[limit-1].id if len(rows) > limit else None}


@router.get('/documents/{document_id}/download-url')
async def download(document_id: UUID, response: Response, user=Depends(get_current_user), db=Depends(get_auth_db)):
    query = await allowed_query(db, user)
    doc = await db.scalar(query.where(KnowledgeDocument.id == str(document_id)))
    if doc is None:
        raise HTTPException(404, 'Document not found in your permitted library.')
    storage = R2Storage(bucket=doc.bucket)
    url = await run_in_threadpool(storage.presign, 'get_object', doc.object_key, filename=doc.filename)
    response.headers['Cache-Control'] = 'private, no-store'
    return {'url': url, 'expires_in': 600}
