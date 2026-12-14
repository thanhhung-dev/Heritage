"""Revision-level approval guards for scheduling and background processing."""
from fastapi import HTTPException
from sqlalchemy import inspect, select
from apps.backend.data.models.admin_review import DocumentReview


async def require_approved_revisions(db, documents):
    installed = await db.run_sync(lambda session: inspect(session.connection()).has_table('admin_document_review'))
    if not installed:
        # Preserve the old RAG contract until the explicitly approved review
        # migration is installed. The new UI requires the review API to load.
        return
    identifiers = [doc.id for doc in documents]
    rows = (await db.execute(select(DocumentReview.document_id, DocumentReview.document_revision).where(
        DocumentReview.document_id.in_(identifiers), DocumentReview.status == 'approved'))).all()
    approved = set(rows)
    if any((doc.id, doc.revision) not in approved for doc in documents):
        raise HTTPException(409, 'Only the currently approved document revisions can be ingested.')
