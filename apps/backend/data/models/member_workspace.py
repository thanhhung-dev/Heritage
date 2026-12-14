"""Optional Members extension; the existing account table remains the identity source."""
from datetime import datetime
from sqlalchemy import Boolean, DateTime, ForeignKey, Integer, String, Text
from sqlalchemy.orm import Mapped, mapped_column
from apps.backend.data.db.base import Base


class MemberWorkspace(Base):
    __tablename__ = 'member_workspace'
    account_id: Mapped[int] = mapped_column(Integer, ForeignKey('account.id', ondelete='CASCADE'), primary_key=True)
    full_name: Mapped[str | None] = mapped_column(String(255))
    last_active_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    setup_required: Mapped[bool] = mapped_column(Boolean, default=False, server_default='false')


class MemberLibraryGrant(Base):
    __tablename__ = 'member_library_grant'
    account_id: Mapped[int] = mapped_column(Integer, ForeignKey('account.id', ondelete='CASCADE'), primary_key=True)
    scope_key: Mapped[str] = mapped_column(String(64), primary_key=True)
    bucket: Mapped[str] = mapped_column(String(255))
    prefix: Mapped[str] = mapped_column(Text)
    label: Mapped[str] = mapped_column(Text)


class MemberSetupToken(Base):
    __tablename__ = 'member_setup_token'
    token_hash: Mapped[str] = mapped_column(String(64), primary_key=True)
    account_id: Mapped[int] = mapped_column(Integer, ForeignKey('account.id', ondelete='CASCADE'), index=True)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    used_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
