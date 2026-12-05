from datetime import date, datetime
from typing import Literal
from pydantic import Field, field_validator, model_validator
from apps.backend.schemas.admin_common import AdminWrite, ResourceId
from apps.backend.schemas.scene_config import safe_asset_reference

ASSET_FIELDS = ('card_image_url', 'splash_image_url', 'hover_video_url', 'presented_by_logo_url',
    'ambient_audio_url', 'ambient_audio_alt_url', 'transition_sfx_url', 'exterior_model_url',
    'interior_model_url', 'metaverse_model_url')


class HeritageFields(AdminWrite):
    slug: str | None = Field(default=None, min_length=1, max_length=160, pattern=r'^[a-z0-9]+(?:-[a-z0-9]+)*$')
    title: str | None = Field(default=None, min_length=1, max_length=255)
    experience_type: Literal['story', 'metaverse'] | None = None
    tagline: str | None = Field(default=None, max_length=1000)
    headline: str | None = Field(default=None, max_length=1000)
    description: str | None = Field(default=None, max_length=100000)
    region: str | None = Field(default=None, max_length=255)
    lat: float | None = Field(default=None, ge=-90, le=90)
    lng: float | None = Field(default=None, ge=-180, le=180)
    map_zoom: float | None = Field(default=None, ge=0, le=22)
    duration_seconds: int | None = Field(default=None, ge=0, le=604800, strict=True)
    launch_date: date | None = None
    publish_date: date | None = None
    publish_state: Literal['draft', 'pending_review', 'published'] | None = None
    community_made: bool | None = Field(default=None, strict=True)
    display_map: bool | None = Field(default=None, strict=True)
    language1_id: ResourceId | None = None
    language2_id: ResourceId | None = None
    card_image_url: str | None = None
    splash_image_url: str | None = None
    hover_video_url: str | None = None
    presented_by_logo_url: str | None = None
    ambient_audio_url: str | None = None
    ambient_audio_alt_url: str | None = None
    transition_sfx_url: str | None = None
    exterior_model_url: str | None = None
    interior_model_url: str | None = None
    metaverse_model_url: str | None = None

    @field_validator(*ASSET_FIELDS)
    @classmethod
    def validate_asset(cls, value):
        return safe_asset_reference(value) if value is not None else None

    @model_validator(mode='after')
    def non_null_identity(self):
        for field in ('slug', 'title', 'experience_type', 'publish_state', 'display_map', 'community_made'):
            if field in self.model_fields_set and getattr(self, field) is None:
                raise ValueError(f'{field} cannot be null.')
        return self


class HeritageCreate(HeritageFields):
    slug: str = Field(min_length=1, max_length=160, pattern=r'^[a-z0-9]+(?:-[a-z0-9]+)*$')
    title: str = Field(min_length=1, max_length=255)


class HeritageUpdate(HeritageFields):
    expected_updated_at: datetime | None = Field(...)

    @model_validator(mode='after')
    def changes_required(self):
        if not self.model_fields_set - {'expected_updated_at'}:
            raise ValueError('Submit at least one heritage change.')
        return self


class HeritagePublish(AdminWrite):
    expected_updated_at: datetime | None = Field(...)
    publish_state: Literal['draft', 'pending_review', 'published']


class HeritageDelete(AdminWrite):
    expected_updated_at: datetime | None = Field(...)


class AdminHeritageOut(HeritageFields):
    id: int
    slug: str
    title: str
    created_at: datetime | None
    updated_at: datetime | None
    scene_count: int = 0
    language1: dict | None = None
    language2: dict | None = None
