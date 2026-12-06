"""Transactional audit writes and bounded event queries without credential capture."""
from urllib.parse import urlsplit, urlunsplit
from sqlalchemy import or_, select
from apps.backend.data.models.admin_audit import AdminAuditEvent
from apps.backend.schemas.admin_audit import AuditEventOut, AuditPage
from apps.backend.services.admin_common import require_tables

SENSITIVE = ('password', 'token', 'secret', 'authorization', 'cookie', 'credential', 'private_key', 'access_key')


def safe_metadata(value, depth=0):
    if depth > 5:
        return '[truncated]'
    if isinstance(value, dict):
        return {str(key)[:128]: safe_metadata(item, depth+1) for key, item in list(value.items())[:100]
            if not any(part in str(key).lower() for part in SENSITIVE)}
    if isinstance(value, (list, tuple)):
        return [safe_metadata(item, depth+1) for item in value[:100]]
    if isinstance(value, str):
        if value.lower().startswith(('https://', 'http://')):
            try:
                url = urlsplit(value)
                return urlunsplit((url.scheme, url.netloc.rsplit('@', 1)[-1], url.path, '', ''))[:2000]
            except ValueError:
                return '[invalid URL]'
        return value[:2000]
    return value if isinstance(value, (int, float, bool, type(None))) else str(value)[:2000]


async def record_event(db, actor_id, action, resource_type, resource_id=None, *, metadata=None, request_id=None):
    await require_tables(db, 'admin_audit_event')
    event = AdminAuditEvent(actor_account_id=actor_id, action=action, resource_type=resource_type,
        resource_id=str(resource_id) if resource_id is not None else None,
        details=safe_metadata(metadata or {}), request_id=request_id[:128] if request_id else None, result='success')
    db.add(event)
    # Caller commits together with the domain write, never in a separate transaction.
    return event


def audit_out(row):
    return AuditEventOut(id=row.id, action=row.action, resource_type=row.resource_type,
        resource_id=row.resource_id, actor_account_id=row.actor_account_id, result=row.result,
        request_id=row.request_id, created_at=row.created_at, metadata=safe_metadata(row.details))


async def list_events(db, limit=50, before_id=None, actor=None, action='', result='', q=''):
    await require_tables(db, 'admin_audit_event')
    query = select(AdminAuditEvent)
    if before_id is not None:
        query = query.where(AdminAuditEvent.id < before_id)
    if actor is not None:
        query = query.where(AdminAuditEvent.actor_account_id == actor)
    if action:
        query = query.where(AdminAuditEvent.action == action)
    if result:
        query = query.where(AdminAuditEvent.result == result)
    if q:
        query = query.where(or_(AdminAuditEvent.action.icontains(q, autoescape=True),
            AdminAuditEvent.resource_type.icontains(q, autoescape=True),
            AdminAuditEvent.resource_id.icontains(q, autoescape=True)))
    rows = (await db.scalars(query.order_by(AdminAuditEvent.id.desc()).limit(limit+1))).all()
    return AuditPage(items=[audit_out(row) for row in rows[:limit]],
        next_before_id=str(rows[limit-1].id) if len(rows) > limit else None)


async def record_if_installed(db, actor_id, action, resource_type, resource_id, metadata=None):
    # Existing deployments can install the additive audit migration independently.
    from sqlalchemy import inspect
    connection = await db.connection()
    installed = await connection.run_sync(lambda conn: inspect(conn).has_table('admin_audit_event'))
    if installed:
        await record_event(db,actor_id,action,resource_type,resource_id,metadata=metadata)
