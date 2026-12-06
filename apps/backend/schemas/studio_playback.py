from typing import Literal
from pydantic import BaseModel, Field, field_validator, model_validator
from apps.backend.schemas.admin_common import AdminWrite
from apps.backend.schemas.asset_reference import safe_asset_reference

from apps.backend.schemas.scene_authoring import Vector, Keyframe


class StudioCamera(AdminWrite):
    mode: Literal['ab', 'path', 'keyframes']
    duration_sec: float = Field(gt=0, le=86400)
    easing: Literal['linear', 'easeInOut', 'smoothstep']
    fov: float = Field(ge=1, le=179)
    start_pos: Vector
    start_target: Vector
    end_pos: Vector
    end_target: Vector
    loop: bool
    keyframes: list[Keyframe] = Field(max_length=1000)
    start_up: Vector = Field(default_factory=lambda: Vector(x=0,y=1,z=0))
    end_up: Vector = Field(default_factory=lambda: Vector(x=0,y=1,z=0))
    start_fov: float | None = Field(default=None,ge=1,le=179)
    end_fov: float | None = Field(default=None,ge=1,le=179)

    @model_validator(mode='after')
    def times(self):
        if any(not any((up.x,up.y,up.z)) for up in (self.start_up,self.end_up)):
            raise ValueError('Camera up vectors must be nonzero.')
        if self.mode == 'keyframes' and len(self.keyframes) < 2:
            raise ValueError('Keyframe motion requires at least two keyframes.')
        times = [frame.time_sec for frame in self.keyframes]
        if times != sorted(set(times)) or any(time > self.duration_sec for time in times):
            raise ValueError('Keyframe times must be unique, ordered and within camera duration.')
        if any(frame.position == frame.target for frame in self.keyframes):
            raise ValueError('Keyframe position and target must differ.')
        identifiers = [frame.id for frame in self.keyframes]
        if any(not identifier.strip() for identifier in identifiers) or len(identifiers) != len(set(identifiers)):
            raise ValueError('Keyframe identifiers must be nonempty and unique.')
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
    turbidity: float | None = Field(default=None, ge=0, le=20)
    rayleigh: float | None = Field(default=None, ge=0, le=4)
    cloud_coverage: float | None = Field(default=None, ge=0, le=1)
    cloud_density: float | None = Field(default=None, ge=0, le=1)

    @field_validator('hdri_url')
    @classmethod
    def asset(cls, value):
        return safe_asset_reference(value) if value else value

    @model_validator(mode='after')
    def fog(self):
        if self.sky_preset == 'custom_hdri' and not self.hdri_url:
            raise ValueError('Custom HDRI requires an asset URL.')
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
    rotation_y_deg: float | None = Field(default=None, ge=-360, le=360)
    title: str | None = Field(default=None, max_length=250)
    description: str | None = Field(default=None, max_length=20000)

    @model_validator(mode='after')
    def bounds(self):
        if self.max_distance < self.min_distance: raise ValueError('Invalid orbit distance range.')
        if any(getattr(self.min_bounds, axis) >= getattr(self.max_bounds, axis) for axis in ('x','y','z')):
            raise ValueError('Explore minimum bounds must be below maximum bounds.')
        return self


class StudioPlayback(BaseModel):
    camera: StudioCamera | None = None
    environment: Environment | None = None
    exploreArea: Explore | None = None
