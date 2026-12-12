"""Append-only application audit events; identity and credentials are never copied."""
from datetime import datetime, timezone
from sqlalchemy import BigInteger, DateTime, Index, Integer, JSON, String
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column
from apps.backend.data.db.base import Base


class AdminAuditEvent(Base):
    __tablename__ = 'admin_audit_event'
    __table_args__ = (Index('ix_admin_audit_created_id', 'created_at', 'id'),)
    id: Mapped[int] = mapped_column(BigInteger().with_variant(Integer, 'sqlite'), primary_key=True, autoincrement=True)
    actor_account_id: Mapped[int | None] = mapped_column(BigInteger)
    action: Mapped[str] = mapped_column(String(128), index=True)
    resource_type: Mapped[str] = mapped_column(String(64))
    resource_id: Mapped[str | None] = mapped_column(String(128))
    result: Mapped[str] = mapped_column(String(16), default='success')
    request_id: Mapped[str | None] = mapped_column(String(128))
    details: Mapped[dict] = mapped_column('metadata', JSON().with_variant(JSONB(), 'postgresql'), default=dict)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc))
