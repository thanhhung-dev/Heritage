"""Single-use hashed setup-token lifecycle for newly provisioned workspace accounts."""
from __future__ import annotations

from datetime import datetime, timedelta, timezone
import hashlib
import secrets
from typing import Literal

from fastapi import HTTPException
from fastapi.concurrency import run_in_threadpool
from sqlalchemy import update
from sqlalchemy.ext.asyncio import AsyncSession

from apps.backend.core.email import send_account_setup_email
from apps.backend.core.security import hash_password
from apps.backend.models.admin import AdminAccount
from apps.backend.models.member_workspace import MemberSetupToken, MemberWorkspace
from apps.backend.services.member_capabilities import frontend_origin, setup_email_ready

SETUP_TOKEN_TTL_HOURS = 24


def utc(value: datetime) -> datetime:
    return value.replace(tzinfo=timezone.utc) if value.tzinfo is None else value.astimezone(timezone.utc)


def hash_setup_token(raw_token: str) -> str:
    return hashlib.sha256(raw_token.encode("utf-8")).hexdigest()


async def issue_setup_token(db: AsyncSession, account_id: int) -> str:
    """Invalidate any unused setup tokens for the account and create a fresh 24h token."""
    now = datetime.now(timezone.utc)
    await db.execute(
        update(MemberSetupToken)
        .where(MemberSetupToken.account_id == account_id, MemberSetupToken.used_at.is_(None))
        .values(used_at=now)
    )
    raw_token = secrets.token_urlsafe(32)
    token_row = MemberSetupToken(
        token_hash=hash_setup_token(raw_token),
        account_id=account_id,
        expires_at=now + timedelta(hours=SETUP_TOKEN_TTL_HOURS),
        used_at=None,
    )
    db.add(token_row)
    await db.flush()
    return raw_token


async def deliver_setup_email(
    db: AsyncSession,
    account: AdminAccount,
    full_name: str | None = None,
) -> Literal["sent", "failed"]:
    """Persist a single-use setup token and send the password-setup email."""
    origin = frontend_origin()
    if not origin or not setup_email_ready():
        raise HTTPException(503, "Setup email is not configured on this server.")
    raw_token = await issue_setup_token(db, account.id)
    await db.commit()
    setup_link = f"{origin}/setup-password?token={raw_token}"
    try:
        delivered = await run_in_threadpool(
            send_account_setup_email,
            account.email,
            setup_link,
            full_name or account.username,
        )
    except Exception:
        delivered = False
    return "sent" if delivered else "failed"


async def consume_setup_token(db: AsyncSession, raw_token: str, new_password: str) -> None:
    """Verify a single-use setup token, store the new Argon2 password, and clear setup_required."""
    cleaned = raw_token.strip()
    if not cleaned:
        raise HTTPException(400, "This setup link is invalid or has expired.")
    if len(new_password) < 12:
        raise HTTPException(422, "Password must be at least 12 characters long.")

    now = datetime.now(timezone.utc)
    token_row = await db.get(MemberSetupToken, hash_setup_token(cleaned))
    if token_row is None or token_row.used_at is not None or utc(token_row.expires_at) <= now:
        raise HTTPException(400, "This setup link is invalid or has expired.")

    account = await db.get(AdminAccount, token_row.account_id)
    if account is None or not account.is_active or (account.locked_until and utc(account.locked_until) > now):
        raise HTTPException(403, "This account is locked or unavailable.")

    account.password_hash = await run_in_threadpool(hash_password, new_password)
    account.token_version += 1
    account.updated_at = now
    token_row.used_at = now

    workspace = await db.get(MemberWorkspace, account.id)
    if workspace is None:
        workspace = MemberWorkspace(account_id=account.id, setup_required=False, last_active_at=now)
        db.add(workspace)
    else:
        workspace.setup_required = False
        workspace.last_active_at = now

    await db.commit()
