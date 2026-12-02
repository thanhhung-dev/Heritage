"""Publication checks inspect persisted viewer data without changing it."""
from sqlalchemy import select
from apps.backend.models.model_asset import ModelAsset
from apps.backend.models.scene import Scene


async def publication_readiness(db, heritage):
    issues = []
    if not heritage.title or not heritage.title.strip():
        issues.append('A title is required.')
    if heritage.experience_type == 'metaverse':
        if not heritage.metaverse_model_url:
            issues.append('Configure the independent Metaverse model.')
    else:
        scenes = (await db.scalars(select(Scene).where(Scene.heritage_id == heritage.id, Scene.sequence >= 0).order_by(Scene.sequence))).all()
        if not scenes:
            issues.append('Add at least one tour scene.')
        model_scenes = set((await db.scalars(select(ModelAsset.scene_id).join(Scene).where(Scene.heritage_id == heritage.id))).all())
        for scene in scenes:
            if not heritage.exterior_model_url and scene.id not in model_scenes:
                issues.append(f'Scene {scene.sequence + 1} needs a model.')
            if not scene.camera_path_url and (scene.cam_start_pos is None or scene.cam_start_target is None):
                issues.append(f'Scene {scene.sequence + 1} needs a camera pose or path.')
    return {'ready': not issues, 'issues': issues}
