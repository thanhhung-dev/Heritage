"""Record member workspace sign-in activity safely when workspace tables exist."""
from __future__ import annotations

from datetime import datetime, timezone

from sqlalchemy.ext.asyncio import AsyncSession

from apps.backend.models.member_workspace import MemberWorkspace
from apps.backend.services.member_schema import workspace_ready


async def touch_last_active(db: AsyncSession, account_id: int) -> None:
    """Update last_active_at for an account if the workspace extension is installed."""
    if not await workspace_ready(db):
        return
    now = datetime.now(timezone.utc)
    workspace = await db.get(MemberWorkspace, account_id)
    if workspace is None:
        workspace = MemberWorkspace(account_id=account_id, last_active_at=now, setup_required=False)
        db.add(workspace)
    else:
        workspace.last_active_at = now
    await db.flush()


async def is_setup_required(db: AsyncSession, account_id: int) -> bool:
    """Return True when the account must complete first-time password setup before login."""
    if not await workspace_ready(db):
        return False
    workspace = await db.get(MemberWorkspace, account_id)
    return bool(workspace and workspace.setup_required)
