from datetime import datetime, timezone
from fastapi import HTTPException
from sqlalchemy import delete, func, or_, select
from sqlalchemy.exc import IntegrityError
from apps.backend.integrations.assets import asset_policy
from apps.backend.data.models.heritage import Heritage
from apps.backend.data.models.language import Language
from apps.backend.data.models.scene import Scene
from apps.backend.schemas.admin_heritage import AdminHeritageOut, ASSET_FIELDS, HeritageFields
from apps.backend.services.admin_audit import record_event
from apps.backend.services.admin_common import require_tables, require_version
from apps.backend.services.heritage_readiness import publication_readiness


class HeritageAdminService:
    def __init__(self, db, actor_id):
        self.db, self.actor_id = db, actor_id

    async def get(self, identifier, lock=False):
        row = await self.db.get(Heritage, identifier, with_for_update=lock)
        if row is None:
            raise HTTPException(404, 'Heritage not found.')
        return row

    async def output(self, row):
        values = {field: getattr(row, field) for field in HeritageFields.model_fields}
        for name in ASSET_FIELDS:
            values[name] = asset_policy().resolve(values[name])
        languages = {}
        for field in ('language1', 'language2'):
            identifier = getattr(row, field+'_id')
            language = await self.db.get(Language, identifier) if identifier else None
            languages[field] = {'code': language.code, 'name': language.name} if language else None
        count = await self.db.scalar(select(func.count(Scene.id)).where(Scene.heritage_id == row.id))
        return AdminHeritageOut(**values, **languages, id=row.id, created_at=row.created_at,
            updated_at=row.updated_at, scene_count=count or 0)

    async def list(self, q='', cursor=0, limit=50):
        query = select(Heritage).where(Heritage.id > cursor)
        if q:
            query = query.where(or_(Heritage.title.icontains(q, autoescape=True), Heritage.slug.icontains(q, autoescape=True)))
        rows = (await self.db.scalars(query.order_by(Heritage.id).limit(limit+1))).all()
        return {'items': [await self.output(row) for row in rows[:limit]],
            'next_cursor': str(rows[limit-1].id) if len(rows) > limit else None}

    async def validate(self, row):
        if (row.lat is None) != (row.lng is None):
            raise HTTPException(422, 'Latitude and longitude must be provided together.')
        for field in ('language1_id', 'language2_id'):
            identifier = getattr(row, field)
            if identifier is not None and await self.db.get(Language, identifier) is None:
                raise HTTPException(422, 'Selected language does not exist.')
        if row.language1_id is not None and row.language1_id == row.language2_id:
            raise HTTPException(422, 'Choose different primary and secondary languages.')
        for field in ASSET_FIELDS:
            value = getattr(row, field)
            if value and asset_policy().resolve(value) is None:
                raise HTTPException(422, 'An asset host is outside the configured allowlist.')

    async def finish(self, row, action):
        with self.db.no_autoflush:
            await self.validate(row)
        try:
            await self.db.flush()
            # Validate the response before commit so a bad legacy field cannot
            # turn a successful write into an error returned to the editor.
            result = await self.output(row)
            await record_event(self.db, self.actor_id, action, 'heritage', row.id,
                metadata={'slug': row.slug, 'publish_state': row.publish_state})
            await self.db.commit()
            return result
        except IntegrityError:
            await self.db.rollback()
            raise HTTPException(409, 'Heritage slug or related records conflict with current data.') from None

    async def create(self, data):
        await require_tables(self.db, 'admin_audit_event')
        values = data.model_dump(exclude_unset=True)
        row = Heritage(**values)
        row.experience_type = row.experience_type or 'story'
        row.publish_state = row.publish_state or 'draft'
        row.community_made = False if row.community_made is None else row.community_made
        row.display_map = True if row.display_map is None else row.display_map
        row.created_at = row.updated_at = datetime.now(timezone.utc)
        if row.publish_state == 'published':
            raise HTTPException(422, 'Create a draft, configure its experience, then publish it.')
        self.db.add(row)
        return await self.finish(row, 'heritage.create')

    async def update(self, identifier, data):
        await require_tables(self.db, 'admin_audit_event')
        row = await self.get(identifier, lock=True)
        require_version(row.updated_at, data.expected_updated_at)
        for field, value in data.model_dump(exclude_unset=True, exclude={'expected_updated_at'}).items():
            setattr(row, field, value)
        if data.publish_state == 'published':
            await self.require_publishable(row)
            if row.publish_date is None:
                row.publish_date = datetime.now(timezone.utc).date()
        row.updated_at = datetime.now(timezone.utc)
        return await self.finish(row, 'heritage.update')

    async def require_publishable(self, row):
        with self.db.no_autoflush:
            report = await publication_readiness(self.db, row)
        if not report['ready']:
            raise HTTPException(409, 'Cannot publish: ' + ' '.join(report['issues']))

    async def publish(self, identifier, data):
        await require_tables(self.db, 'admin_audit_event')
        row = await self.get(identifier, lock=True)
        require_version(row.updated_at, data.expected_updated_at)
        if data.publish_state == 'published':
            await self.require_publishable(row)
            if row.publish_date is None:
                row.publish_date = datetime.now(timezone.utc).date()
        row.publish_state = data.publish_state
        row.updated_at = datetime.now(timezone.utc)
        return await self.finish(row, 'heritage.publish')

    async def delete(self, identifier, expected):
        await require_tables(self.db, 'admin_audit_event')
        row = await self.get(identifier, lock=True)
        require_version(row.updated_at, expected)
        if row.publish_state == 'published':
            raise HTTPException(409, 'Unpublish this heritage before deleting it.')
        if await self.db.scalar(select(Scene.id).where(Scene.heritage_id == identifier).limit(1)):
            raise HTTPException(409, 'Remove the heritage scenes before deleting their parent.')
        await record_event(self.db, self.actor_id, 'heritage.delete', 'heritage', identifier, metadata={'slug': row.slug})
        try:
            await self.db.execute(delete(Heritage).where(Heritage.id == identifier))
            await self.db.commit()
        except IntegrityError:
            await self.db.rollback()
            raise HTTPException(409, 'Related records still reference this heritage.') from None
