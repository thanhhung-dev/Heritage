from datetime import datetime
from pathlib import PurePosixPath
from typing import Literal
from pydantic import BaseModel, Field, model_validator
from apps.backend.integrations.r2 import safe_name
from apps.backend.schemas.admin_common import AdminWrite

FORMATS = {
    'image': {'png': 'image/png', 'jpg': 'image/jpeg', 'jpeg': 'image/jpeg', 'webp': 'image/webp'},
    'logo': {'png': 'image/png', 'webp': 'image/webp', 'svg': 'image/svg+xml'},
    'audio': {'mp3': 'audio/mpeg', 'wav': 'audio/wav', 'ogg': 'audio/ogg', 'm4a': 'audio/mp4'},
    'video': {'mp4': 'video/mp4', 'webm': 'video/webm'},
    'model': {'glb': 'model/gltf-binary', 'splat': 'application/octet-stream', 'sog': 'application/octet-stream'},
    'caption': {'vtt': 'text/vtt'},
    'environment': {'hdr': 'image/vnd.radiance'},
}
MAX_BYTES = {'image': 20*1024**2, 'logo': 2*1024**2, 'audio': 256*1024**2,
    'video': 512*1024**2, 'model': 512*1024**2, 'caption': 2*1024**2, 'environment': 32*1024**2}


class AssetUploadCreate(AdminWrite):
    purpose: Literal['image', 'logo', 'audio', 'video', 'model', 'caption', 'environment']
    filename: str = Field(min_length=1, max_length=255)
    content_type: str = Field(min_length=1, max_length=128)
    size_bytes: int = Field(gt=0, le=512*1024**2, strict=True)

    @model_validator(mode='after')
    def valid_file(self):
        safe_name(self.filename)
        extension = PurePosixPath(self.filename).suffix.lower().lstrip('.')
        if FORMATS[self.purpose].get(extension) != self.content_type:
            raise ValueError('File type does not match this asset purpose.')
        if self.size_bytes > MAX_BYTES[self.purpose]:
            raise ValueError('File exceeds the upload limit for this purpose.')
        return self


class AssetUploadTicket(BaseModel):
    upload_id: str
    object_key: str
    upload_url: str
    headers: dict[str, str]
    expires_at: datetime


class StoredAsset(BaseModel):
    object_key: str
    public_url: str
    content_type: str
    size_bytes: int
