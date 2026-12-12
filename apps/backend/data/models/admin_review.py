from datetime import datetime, timezone
from uuid import uuid4
from sqlalchemy import CheckConstraint, DateTime, ForeignKey, Integer, JSON, String, Text, UniqueConstraint
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column
from apps.backend.data.db.base import Base


class DocumentReview(Base):
    __tablename__ = 'admin_document_review'
    __table_args__ = (
        UniqueConstraint('document_id', 'document_revision', name='uq_admin_review_document_revision'),
        CheckConstraint("status IN ('pending','approved','changes_requested')", name='ck_admin_review_status'),
    )
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    document_id: Mapped[str] = mapped_column(ForeignKey('knowledge_document.id', ondelete='RESTRICT'), index=True)
    document_revision: Mapped[int] = mapped_column(Integer)
    status: Mapped[str] = mapped_column(String(24), default='pending', index=True)
    note: Mapped[str] = mapped_column(Text, default='')
    submitted_by: Mapped[int] = mapped_column(Integer)
    decided_by: Mapped[int | None] = mapped_column(Integer)
    document_snapshot: Mapped[dict] = mapped_column(JSON().with_variant(JSONB(), 'postgresql'), default=dict)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc))
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc))
