"""Capability inspection without creating or silently changing database tables."""
from sqlalchemy import inspect
from sqlalchemy.ext.asyncio import AsyncSession

TABLES = {'member_workspace', 'member_library_grant', 'member_setup_token'}


async def workspace_ready(db: AsyncSession) -> bool:
    tables = await db.run_sync(lambda session: set(inspect(session.connection()).get_table_names()))
    return TABLES <= tables
