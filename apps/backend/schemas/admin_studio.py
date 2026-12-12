from typing import Literal
from pydantic import BaseModel, Field, field_validator, model_validator
from apps.backend.schemas.admin_common import AdminWrite
from apps.backend.schemas.admin_audio import AudioBatchWrite
from apps.backend.schemas.scene_config import safe_asset_reference
from apps.backend.schemas.studio_playback import Vector, Keyframe, StudioCamera, Environment, Explore
from apps.backend.schemas.scene_authoring import SceneWater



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
    lens_scale: Vector | None = None

    @field_validator('lens_scale')
    @classmethod
    def positive_scale(cls, value):
        if value is not None and min(value.x, value.y, value.z) <= 0:
            raise ValueError('Hotspot size must be greater than 0.')
        return value


    @field_validator('media_url','audio_url')
    @classmethod
    def asset(cls, value):
        return safe_asset_reference(value) if value else value


class StudioNarrative(AdminWrite):
    title: str = Field(min_length=1, max_length=250, pattern=r'^\S(?:.*\S)?$')
    description: str = Field(default='', max_length=20000)
    use_interior_model: bool = False
    use_ambient_audio_alt: bool = False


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
    narrative: StudioNarrative | None = None

    @field_validator('camera_path_url')
    @classmethod
    def path(cls, value):
        return safe_asset_reference(value) if value else None


from apps.backend.schemas.admin_audio import SceneAudioOut
from apps.backend.schemas.admin_heritage import AdminHeritageOut
from apps.backend.schemas.heritage import ModelAssetOut, SkyPresetOut


class StudioSceneOut(BaseModel):
    id: int
    heritage_id: int
    sequence: int
    title: str
    description: str | None
    instant_move: bool
    camera_path_url: str | None
    use_interior_model: bool = False
    use_ambient_audio_alt: bool = False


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
    sky: SkyPresetOut | None = None
    water: SceneWater | None = None


class ModelRegister(AdminWrite):
    upload_id: str = Field(pattern=r'^[a-f0-9-]{36}$')
    lod_level: int = Field(default=0,ge=0,le=10,strict=True)


class StudioModelReference(AdminWrite):
    expected_signature: str = Field(pattern=r'^[a-f0-9]{64}$')
    object_key: str = Field(min_length=1, max_length=1024)
    purpose: Literal['world', 'camera_path'] = 'world'


class StudioModelReset(AdminWrite):
    expected_signature: str = Field(pattern=r'^[a-f0-9]{64}$')


class StudioUploadAttach(StudioModelReset):
    upload_id: str = Field(pattern=r'^[a-f0-9-]{36}$')
    purpose: Literal['world', 'camera_path'] = 'world'


class StudioCheckIssue(BaseModel):
    field: Literal['model', 'camera', 'story', 'environment', 'explore']
    code: str
    message: str


class StudioPreflight(BaseModel):
    scene_id: int
    signature: str
    ready: bool
    model_source: Literal['scene', 'interior', 'exterior', 'missing']
    model_url: str | None
    issues: list[StudioCheckIssue]


class StudioAssetFolder(BaseModel):
    name: str
    prefix: str


class StudioAssetFile(BaseModel):
    key: str
    name: str
    size_bytes: int


class StudioAssetPage(BaseModel):
    bucket: str
    prefix: str
    folders: list[StudioAssetFolder]
    files: list[StudioAssetFile]
    next_cursor: str | None


class StudioAnimationInfo(BaseModel):
    name: str
    duration_sec: float | None
    animated_camera: bool


class StudioAssetInspection(BaseModel):
    key: str
    size_bytes: int
    mesh_count: int
    camera_count: int
    animations: list[StudioAnimationInfo]
    camera_path_eligible: bool
    duration_sec: float | None
    clip_name: str | None


class StudioStoryScene(StudioSceneOut):
    duration_sec: float
    camera_mode: Literal['ab', 'path', 'keyframes']
    keyframe_count: int
    model_url: str | None


class StudioStoryboard(BaseModel):
    heritage_id: int
    title: str
    scenes: list[StudioStoryScene]


class StudioShotCreate(StudioNarrative):
    expected_signature: str = Field(pattern=r'^[a-f0-9]{64}$')
