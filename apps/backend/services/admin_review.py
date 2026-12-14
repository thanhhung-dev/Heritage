from datetime import datetime, timezone
from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from apps.backend.data.models.admin import AdminAccount
from apps.backend.data.models.admin_review import DocumentReview
from apps.backend.data.models.knowledge import KnowledgeDocument
from apps.backend.schemas.admin_review import ReviewOut, ReviewPage
from apps.backend.services.admin_audit import record_event
from apps.backend.services.admin_common import require_tables


def review_out(review, document, username=None):
    snapshot = review.document_snapshot or {}
    return ReviewOut(**{field: getattr(review, field) for field in ('id', 'document_id', 'document_revision',
        'status', 'note', 'submitted_by', 'decided_by', 'created_at', 'updated_at')},
        **{field: snapshot.get(field, getattr(document, field)) for field in ('title', 'filename', 'region', 'source_type',
        'source_url', 'object_key', 'size_bytes')}, submitted_by_name=username)


class ReviewService:
    def __init__(self, db, actor_id, request_id=None):
        self.db, self.actor_id, self.request_id = db, actor_id, request_id

    async def ready(self):
        await require_tables(self.db, 'admin_document_review', 'admin_audit_event', 'knowledge_document')

    async def workflow(self, identifier):
        await self.ready()
        document=await self.db.get(KnowledgeDocument,str(identifier))
        if document is None or document.status=='deleted': raise HTTPException(404,'Document not found.')
        review=await self.db.scalar(select(DocumentReview).where(DocumentReview.document_id==document.id,
            DocumentReview.document_revision==document.revision))
        return {'revision':document.revision,'document_status':document.status,
            'review_status':review.status if review else 'not_submitted','job':None}

    async def document(self, identifier):
        document = await self.db.get(KnowledgeDocument, str(identifier), with_for_update=True)
        if document is None or document.status == 'deleted':
            raise HTTPException(404, 'Document not found.')
        if document.status == 'processing':
            raise HTTPException(409, 'This document is currently being processed.')
        return document

    async def list(self, status='', cursor=None, limit=50):
        await self.ready()
        query = select(DocumentReview, KnowledgeDocument, AdminAccount.username).join(
            KnowledgeDocument, KnowledgeDocument.id == DocumentReview.document_id).outerjoin(
            AdminAccount, AdminAccount.id == DocumentReview.submitted_by)
        if status:
            query = query.where(DocumentReview.status == ('pending' if status == 'pending_review' else status))
        if cursor:
            query = query.where(DocumentReview.id > str(cursor))
        rows = (await self.db.execute(query.order_by(DocumentReview.id).limit(limit+1))).all()
        return ReviewPage(items=[review_out(*row) for row in rows[:limit]],
            next_cursor=rows[limit-1][0].id if len(rows) > limit else None)

    async def submit(self, data):
        await self.ready()
        document = await self.document(data.document_id)
        if document.revision != data.expected_revision:
            raise HTTPException(409, 'Document revision changed. Reload before submitting.')
        if await self.db.scalar(select(DocumentReview.id).where(DocumentReview.document_id == document.id,
                DocumentReview.document_revision == document.revision)):
            raise HTTPException(409, 'This document revision has already been submitted.')
        review = DocumentReview(document_id=document.id, document_revision=document.revision,
            submitted_by=self.actor_id, note=data.note, status='pending',
            document_snapshot={field: getattr(document, field) for field in ('title', 'filename', 'region',
                'source_type', 'source_url', 'object_key', 'size_bytes')})
        self.db.add(review)
        try:
            await self.db.flush()
            await record_event(self.db, self.actor_id, 'review.submit', 'document', document.id,
                metadata={'revision': document.revision, 'review_id': review.id}, request_id=self.request_id)
            await self.db.commit()
        except IntegrityError:
            await self.db.rollback()
            raise HTTPException(409, 'This document revision has already been submitted.') from None
        await self.db.refresh(review)
        return review_out(review, document)

    async def decide(self, identifier, data):
        await self.ready()
        review = await self.db.get(DocumentReview, str(identifier))
        if review is None:
            raise HTTPException(404, 'Review not found.')
        document = await self.document(review.document_id)
        await self.db.refresh(review, with_for_update=True)
        if review.status != 'pending':
            raise HTTPException(409, 'This review has already been decided.')
        if review.document_revision != data.expected_revision or document.revision != data.expected_revision:
            raise HTTPException(409, 'Document revision changed. Review the latest revision first.')
        review.status, review.note, review.decided_by = data.status, data.note, self.actor_id
        review.updated_at = datetime.now(timezone.utc)
        await record_event(self.db, self.actor_id, f'review.{data.status}', 'document', document.id,
            metadata={'revision': review.document_revision, 'review_id': review.id, 'note': data.note}, request_id=self.request_id)
        await self.db.commit()
        await self.db.refresh(review)
        return review_out(review, document)
