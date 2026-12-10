"""Publication checks inspect persisted viewer data without changing it."""
from sqlalchemy import select

from apps.backend.integrations.assets import asset_policy
from apps.backend.data.models.model_asset import ModelAsset, SceneModelAsset
from apps.backend.data.models.scene import Scene
from apps.backend.schemas.scene_config import CameraConfig, safe_asset_reference
from apps.backend.schemas.scene_authoring import SceneWater
from apps.backend.services.scene_authoring import load_authoring


def usable_asset(value):
    if not value:
        return False
    try:
        safe_asset_reference(value)
        return asset_policy().resolve(value) is not None
    except ValueError:
        return False


def scene_model_source(heritage, scene, models):
    if scene.use_interior_model:
        return 'interior' if usable_asset(heritage.interior_model_url) else 'missing'
    if usable_asset(heritage.exterior_model_url):
        return 'exterior'
    return 'scene' if any(usable_asset(model.file_url) and model.format in {'glb', 'splat', 'sog'}
                          for model in models) else 'missing'


async def publication_readiness(db, heritage):
    details = []

    def issue(field, code, message, scene=None):
        details.append({'scene_id': scene.id if scene else None, 'field': field, 'code': code, 'message': message})

    if not heritage.title or not heritage.title.strip():
        issue('title', 'title_required', 'A title is required.')
    if heritage.experience_type == 'metaverse':
        if not usable_asset(heritage.metaverse_model_url):
            issue('metaverse_model_url', 'model_required', 'Configure the independent Metaverse model.')
    else:
        scenes = (await db.scalars(select(Scene).where(Scene.heritage_id == heritage.id).order_by(Scene.sequence))).all()
        if not any(scene.sequence >= 0 for scene in scenes):
            issue('scenes', 'scene_required', 'Add at least one tour scene.')
        model_rows = (await db.execute(
            select(SceneModelAsset.scene_id, ModelAsset)
            .join(ModelAsset, ModelAsset.id == SceneModelAsset.model_asset_id)
            .join(Scene, Scene.id == SceneModelAsset.scene_id)
            .where(Scene.heritage_id == heritage.id)
        )).all()
        models_by_scene: dict[int, list[ModelAsset]] = {}
        for linked_scene_id, model in model_rows:
            models_by_scene.setdefault(linked_scene_id, []).append(model)
        settings = await load_authoring(db, [scene.id for scene in scenes])
        for scene in scenes:
            label = 'Overview' if scene.sequence == -1 else f'Scene {scene.sequence + 1}'
            if scene_model_source(heritage, scene, models_by_scene.get(scene.id, ())) == 'missing':
                issue('model', 'model_required', f'{label} needs a usable model.', scene)
            try:
                authored_camera = settings.get(scene.id, {}).get('camera')
                if authored_camera and authored_camera.get('mode') == 'keyframes':
                    from apps.backend.schemas.studio_playback import StudioCamera
                    StudioCamera.model_validate(authored_camera)
                else:
                    camera = CameraConfig(start_position=scene.cam_start_pos, start_target=scene.cam_start_target,
                        zoom_position=scene.cam_zoom_pos, zoom_target=scene.cam_zoom_target, path_url=scene.camera_path_url)
                    if not (usable_asset(camera.path_url) or camera.start_position is not None):
                        raise ValueError('Missing camera')
                    if camera.path_url and not usable_asset(camera.path_url):
                        raise ValueError('Invalid camera path')
            except ValueError:
                issue('camera', 'camera_invalid', f'{label} needs a valid camera pose or path.', scene)
            try:
                water = settings.get(scene.id, {}).get('water')
                if water is not None:
                    SceneWater.model_validate(water)
            except ValueError:
                issue('water', 'water_invalid', f'{label} has invalid water settings.', scene)
    return {'ready': not details, 'issues': [item['message'] for item in details], 'details': details}
