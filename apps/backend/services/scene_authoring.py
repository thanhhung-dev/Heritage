"""Batch-load optional workspace settings without requiring a new migration."""
from sqlalchemy import inspect, select

from apps.backend.data.models.admin_scene_workspace import AdminSceneWorkspace


async def load_authoring(db, scene_ids):
    if not scene_ids:
        return {}
    installed = await db.run_sync(lambda session: inspect(session.connection()).has_table('admin_scene_workspace'))
    if not installed:
        return {}
    rows = (await db.scalars(select(AdminSceneWorkspace).where(
        AdminSceneWorkspace.scene_id.in_(scene_ids)))).all()
    return {row.scene_id: row.settings for row in rows}
