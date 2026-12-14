"""Record member workspace sign-in activity safely when workspace tables exist."""
from __future__ import annotations

from datetime import datetime, timezone

from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import text

from apps.backend.data.models.member_workspace import MemberWorkspace
from apps.backend.services.member_schema import workspace_ready


async def touch_last_active(db: AsyncSession, account_id: int) -> None:
    """Update last_active_at for an account if the workspace extension is installed."""
    if not await workspace_ready(db):
        return
    now = datetime.now(timezone.utc)
    # Two simultaneous first sign-ins must not race to insert the same profile.
    # Keep the existing name and setup state on conflict.
    await db.execute(text('''INSERT INTO member_workspace (account_id, last_active_at, setup_required)
        VALUES (:account_id, :now, false) ON CONFLICT (account_id)
        DO UPDATE SET last_active_at=excluded.last_active_at'''), {'account_id': account_id, 'now': now})


async def is_setup_required(db: AsyncSession, account_id: int) -> bool:
    """Return True when the account must complete first-time password setup before login."""
    if not await workspace_ready(db):
        return False
    workspace = await db.get(MemberWorkspace, account_id)
    return bool(workspace and workspace.setup_required)
