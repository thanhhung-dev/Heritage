"""Small shared transaction guards for Admin write services."""
from datetime import datetime, timezone
from fastapi import HTTPException
from sqlalchemy import inspect


def utc(value: datetime | None):
    if value is None:
        return None
    return value.replace(tzinfo=timezone.utc) if value.tzinfo is None else value.astimezone(timezone.utc)


def require_version(actual: datetime | None, expected: datetime | None):
    if utc(actual) != utc(expected):
        raise HTTPException(409, 'This record changed. Reload before saving.')


async def require_tables(db, *names):
    tables = await db.run_sync(lambda session: set(inspect(session.connection()).get_table_names()))
    if not set(names) <= tables:
        raise HTTPException(503, 'The Admin workspace migration is required on this API database.')
