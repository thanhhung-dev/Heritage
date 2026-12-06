"""Shared, versioned contracts for Dev Studio files and viewer authoring data."""
from typing import Annotated, Literal

from pydantic import Field, StrictBool, model_serializer, model_validator

from apps.backend.schemas.admin_common import AdminWrite, ResourceId

Coordinate = Annotated[float, Field(ge=-1_000_000, le=1_000_000)]
Vec3 = tuple[Coordinate, Coordinate, Coordinate]
PositiveSize = Annotated[float, Field(gt=0, le=1_000_000)]


class SceneWater(AdminWrite):
    position: Vec3
    size: tuple[PositiveSize, PositiveSize]
    color: str | None = Field(default=None, pattern=r'^#[0-9a-fA-F]{6}$')
    effect: Literal['fft'] | None = None
    waves: float | None = Field(default=None, ge=0, le=3)
    foam: float | None = Field(default=None, ge=0, le=1)
    unitScale: float | None = Field(default=None, gt=0, le=1000)
    seaState: Literal['river', 'storm'] | None = None
    quality: Literal['economy', 'balanced'] | None = None

    @model_serializer(mode='wrap')
    def omit_unset_options(self, handler):
        # Viewer options are optional numbers/strings, never explicit nulls.
        return {key: value for key, value in handler(self).items() if value is not None}


class EditorPose(AdminWrite):
    position: Vec3
    target: Vec3
    up: Vec3
    fov: float = Field(ge=10, le=120)

    @model_validator(mode='after')
    def valid_pose(self):
        if self.position == self.target or not any(self.up):
            raise ValueError('Camera position must differ from target and up must be nonzero.')
        return self


class SceneDraft(AdminWrite):
    version: Literal[1]
    heritageSlug: str = Field(min_length=1, max_length=160)
    sceneId: ResourceId
    sceneKey: str = Field(pattern=r'^s[0-9]+$', max_length=20)
    title: str = Field(min_length=1, max_length=250)
    description: str = Field(max_length=20000)
    start: EditorPose | None
    end: EditorPose | None
    durationSeconds: float = Field(gt=0, le=86400)
    useAB: StrictBool
    water: SceneWater | None = None

    @model_validator(mode='after')
    def complete_ab(self):
        if self.useAB and (self.start is None or self.end is None):
            raise ValueError('Capture both A and B before importing an A/B camera draft.')
        return self


class DraftImport(AdminWrite):
    expected_signature: str = Field(pattern=r'^[a-f0-9]{64}$')
    draft: SceneDraft


class Vector(AdminWrite):
    x: float = Field(ge=-1000000, le=1000000)
    y: float = Field(ge=-1000000, le=1000000)
    z: float = Field(ge=-1000000, le=1000000)


class Keyframe(AdminWrite):
    id: str = Field(max_length=100)
    label: str = Field(max_length=300)
    time_sec: float = Field(ge=0, le=86400)
    position: Vector
    target: Vector
    fov: float = Field(ge=1, le=179)
    easing: Literal['linear', 'easeInOut', 'smoothstep']


class CameraAnimation(AdminWrite):
    duration_sec: float = Field(default=12, gt=0, le=86400)
    easing: Literal['linear', 'easeInOut', 'smoothstep'] = 'easeInOut'
    fov: float = Field(default=45, ge=1, le=179)
    loop: bool = False
    keyframes: list[Keyframe] = Field(default_factory=list, max_length=1000)
    start_up: Vector = Field(default_factory=lambda: Vector(x=0, y=1, z=0))
    end_up: Vector = Field(default_factory=lambda: Vector(x=0, y=1, z=0))
    start_fov: float | None = Field(default=None, ge=1, le=179)
    end_fov: float | None = Field(default=None, ge=1, le=179)
