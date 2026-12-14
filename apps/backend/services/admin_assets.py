from datetime import datetime, timedelta, timezone
import os
from urllib.parse import quote, urlsplit
from uuid import uuid4
from fastapi import HTTPException
from fastapi.concurrency import run_in_threadpool
from apps.backend.integrations.assets import asset_policy
from apps.backend.data.models.admin_asset import AdminAssetUpload
from apps.backend.schemas.admin_asset import AssetUploadTicket, StoredAsset
from apps.backend.services.admin_audit import record_event
from apps.backend.services.admin_common import require_tables, utc
from apps.backend.services.asset_validation import verify_asset


def heritage_public_base():
    base = os.environ.get('R2_HERITAGE_PUBLIC_BASE_URL', '').rstrip('/')
    parsed = urlsplit(base)
    if parsed.scheme != 'https' or not parsed.hostname or parsed.username or parsed.password or parsed.query or parsed.fragment:
        raise HTTPException(503, 'Configure R2_HERITAGE_PUBLIC_BASE_URL for Heritage media uploads.')
    return base


class AssetService:
    def __init__(self, db, storage, actor_id):
        self.db, self.storage, self.actor_id = db, storage, actor_id

    public_base = staticmethod(heritage_public_base)

    async def create(self, data):
        await require_tables(self.db, 'admin_asset_upload', 'admin_audit_event')
        identifier = str(uuid4())
        key = f'storage/admin-assets/{identifier}/{data.filename}'
        public_url = self.public_base() + '/' + quote(key, safe='/')
        if asset_policy().resolve(public_url) is None:
            raise HTTPException(503, 'The Heritage asset host is outside the configured allowlist.')
        ticket = AdminAssetUpload(id=identifier, actor_account_id=self.actor_id, purpose=data.purpose,
            bucket=self.storage.bucket, staging_key=f'_admin_uploads/{identifier}/{data.filename}',
            object_key=key, filename=data.filename, content_type=data.content_type, size_bytes=data.size_bytes,
            public_url=public_url, expires_at=datetime.now(timezone.utc)+timedelta(minutes=10))
        url = await run_in_threadpool(self.storage.presign, 'put_object', ticket.staging_key, content_type=data.content_type)
        self.db.add(ticket)
        await self.db.commit()
        return AssetUploadTicket(upload_id=ticket.id, object_key=ticket.staging_key, upload_url=url,
            headers={'Content-Type': ticket.content_type}, expires_at=ticket.expires_at)

    async def complete(self, identifier):
        await require_tables(self.db, 'admin_asset_upload', 'admin_audit_event')
        ticket = await self.db.get(AdminAssetUpload, str(identifier), with_for_update=True)
        if ticket is None or ticket.actor_account_id != self.actor_id:
            raise HTTPException(404, 'Upload ticket not found.')
        if ticket.bucket != self.storage.bucket:
            raise HTTPException(409, 'The upload bucket changed. Create a new ticket.')
        result = StoredAsset(object_key=ticket.object_key, public_url=ticket.public_url,
            content_type=ticket.content_type, size_bytes=ticket.size_bytes)
        if ticket.completed_at:
            return result
        if utc(ticket.expires_at) <= datetime.now(timezone.utc):
            raise HTTPException(409, 'Upload ticket expired. Upload the file again.')
        etag = await run_in_threadpool(verify_asset, self.storage, ticket)
        await run_in_threadpool(self.storage.finalize, ticket.staging_key, ticket.object_key, etag)
        ticket.completed_at = datetime.now(timezone.utc)
        await record_event(self.db, self.actor_id, 'asset.upload', 'asset', ticket.id,
            metadata={'purpose': ticket.purpose, 'bucket': ticket.bucket, 'object_key': ticket.object_key,
                'size_bytes': ticket.size_bytes})
        await self.db.commit()
        return result
