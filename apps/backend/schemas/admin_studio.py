from typing import Literal
from pydantic import BaseModel, Field, field_validator, model_validator
from apps.backend.schemas.admin_common import AdminWrite
from apps.backend.schemas.admin_audio import AudioBatchWrite
from apps.backend.schemas.scene_config import safe_asset_reference
from apps.backend.schemas.scene_authoring import SceneWater, Vector, Keyframe


class StudioCamera(AdminWrite):
    mode: Literal['ab', 'path']
    duration_sec: float = Field(gt=0, le=86400)
    easing: Literal['linear', 'easeInOut', 'smoothstep']
    fov: float = Field(ge=1, le=179)
    start_pos: Vector
    start_target: Vector
    end_pos: Vector
    end_target: Vector
    loop: bool
    keyframes: list[Keyframe] = Field(max_length=1000)
    start_up: Vector = Field(default_factory=lambda: Vector(x=0, y=1, z=0))
    end_up: Vector = Field(default_factory=lambda: Vector(x=0, y=1, z=0))
    start_fov: float | None = Field(default=None, ge=1, le=179)
    end_fov: float | None = Field(default=None, ge=1, le=179)

    @model_validator(mode='after')
    def times(self):
        times = [frame.time_sec for frame in self.keyframes]
        if times != sorted(set(times)) or any(time > self.duration_sec for time in times):
            raise ValueError('Keyframe times must be unique, ordered and within camera duration.')
        if any(not any((up.x, up.y, up.z)) for up in (self.start_up, self.end_up)):
            raise ValueError('Camera up vectors must be nonzero.')
        if any(frame.position == frame.target for frame in self.keyframes):
            raise ValueError('Keyframe position must differ from target.')
        return self


class Environment(AdminWrite):
    sky_preset: Literal['morning_hue','golden_hour','overcast_mist','night_lantern','custom_hdri']
    hdri_url: str = Field(max_length=2000)
    sun_elevation: float = Field(ge=-90,le=90)
    sun_azimuth: float = Field(ge=-360,le=360)
    exposure: float = Field(ge=0,le=100)
    ambient_intensity: float = Field(ge=0,le=100)
    fog_enabled: bool
    fog_color: str = Field(pattern=r'^#[0-9a-fA-F]{6}$')
    fog_near: float = Field(ge=0,le=1000000)
    fog_far: float = Field(gt=0,le=1000000)

    @field_validator('hdri_url')
    @classmethod
    def asset(cls, value):
        return safe_asset_reference(value) if value else value

    @model_validator(mode='after')
    def fog(self):
        if self.fog_far <= self.fog_near: raise ValueError('Fog far must exceed fog near.')
        return self


class Explore(AdminWrite):
    enabled: bool
    mode: Literal['orbit','walk','guided_bounds']
    min_bounds: Vector
    max_bounds: Vector
    spawn_pos: Vector
    spawn_target: Vector
    min_distance: float = Field(ge=0,le=1000000)
    max_distance: float = Field(gt=0,le=1000000)
    max_polar_deg: float = Field(ge=0,le=180)
    collision_enabled: bool

    @model_validator(mode='after')
    def bounds(self):
        if self.max_distance < self.min_distance: raise ValueError('Invalid orbit distance range.')
        if any(getattr(self.min_bounds, axis) >= getattr(self.max_bounds, axis) for axis in ('x','y','z')):
            raise ValueError('Explore minimum bounds must be below maximum bounds.')
        return self


class Hotspot(AdminWrite):
    id: int
    scene_id: int
    interactive_id: int
    title: str = Field(min_length=1,max_length=300)
    category: Literal['architecture','artifact','history','story']
    popup_text: str = Field(max_length=20000)
    artifact_key: str = Field(max_length=120)
    pin_pos: Vector
    cam_pos: Vector
    cam_target: Vector
    media_url: str = Field(max_length=2000)
    audio_url: str = Field(max_length=2000)
    sort_order: int = Field(ge=0,le=10000)
    visible: bool
    signature: str = Field(max_length=100)

    @field_validator('media_url','audio_url')
    @classmethod
    def asset(cls, value):
        return safe_asset_reference(value) if value else value


class StudioWrite(AdminWrite):
    expected_signature: str = Field(pattern=r'^[a-f0-9]{64}$')
    camera: StudioCamera
    environment: Environment
    exploreArea: Explore
    hotspots: list[Hotspot] = Field(max_length=500)
    camera_path_url: str | None = None
    instant_move: bool = False
    audio: AudioBatchWrite | None = None
    water: SceneWater | None = None

    @field_validator('camera_path_url')
    @classmethod
    def path(cls, value):
        return safe_asset_reference(value) if value else None


from apps.backend.schemas.admin_audio import SceneAudioOut
from apps.backend.schemas.admin_heritage import AdminHeritageOut
from apps.backend.schemas.heritage import ModelAssetOut


class StudioSceneOut(BaseModel):
    id: int
    heritage_id: int
    sequence: int
    title: str
    description: str | None
    instant_move: bool
    camera_path_url: str | None


class StudioState(BaseModel):
    scene: StudioSceneOut
    heritage: AdminHeritageOut
    signature: str
    camera: StudioCamera
    environment: Environment
    exploreArea: Explore
    hotspots: list[Hotspot]
    audio: SceneAudioOut
    models: list[ModelAssetOut]
    water: SceneWater | None = None


class ModelRegister(AdminWrite):
    upload_id: str = Field(pattern=r'^[a-f0-9-]{36}$')
    lod_level: int = Field(default=0,ge=0,le=10,strict=True)
