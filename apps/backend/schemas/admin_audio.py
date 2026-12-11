from pydantic import BaseModel, Field, field_validator
from apps.backend.schemas.admin_common import AdminWrite, ResourceId
from apps.backend.schemas.scene_config import safe_asset_reference
from apps.backend.services.webvtt import validate_vtt


class VoiceClipWrite(AdminWrite):
    voice_id: ResourceId
    audio_url: str | None = None
    captions_url: str | None = None
    bubble_text: str | None = Field(default=None, max_length=20000)
    sort_order: int = Field(default=0, ge=0, le=10000, strict=True)
    vtt_content: str | None = None

    @field_validator('audio_url', 'captions_url')
    @classmethod
    def asset(cls, value):
        return safe_asset_reference(value) if value is not None else None

    @field_validator('vtt_content')
    @classmethod
    def captions(cls, value):
        return validate_vtt(value) if value is not None else None


class VoiceClipUpdate(VoiceClipWrite):
    expected_signature: str = Field(pattern=r'^[a-f0-9]{64}$')


class VoiceClipBatchItem(VoiceClipWrite):
    id: ResourceId | None = None


class AudioBatchWrite(AdminWrite):
    expected_signature: str = Field(pattern=r'^[a-f0-9]{64}$')
    tracks: list[VoiceClipBatchItem] = Field(max_length=100)


class VoiceChoice(BaseModel):
    id: int
    name: str
    title: str | None


class NarratorCreate(AdminWrite):
    name: str = Field(min_length=1, max_length=200)
    title: str | None = Field(default=None, max_length=200)


class VoiceClipOut(BaseModel):
    id: int
    scene_id: int
    voice_id: int
    voice: VoiceChoice
    audio_url: str | None
    captions_url: str | None
    captions_vtt: str | None = None
    bubble_text: str | None
    sort_order: int
    signature: str


class SceneAudioOut(BaseModel):
    scene_id: int
    signature: str
    tracks: list[VoiceClipOut]
    voices: list[VoiceChoice]
