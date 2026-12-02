import hashlib
import json
from sqlalchemy import select
from apps.backend.models.admin_scene_workspace import AdminSceneWorkspace
from apps.backend.models.interactive import Interactive
from apps.backend.models.interactive_highlight import InteractiveHighlight
from apps.backend.models.heritage import Heritage
from apps.backend.services.scene_config import SceneConfigService, CAMERA_COLUMNS
from apps.backend.services.admin_audio import AudioService
from apps.backend.services.admin_common import require_tables
from apps.backend.services.admin_heritage import HeritageService


def vector(value, fallback=None):
    fallback = fallback or {'x': 0, 'y': 0, 'z': 0}
    if isinstance(value, dict): return {axis: value.get(axis, fallback[axis]) for axis in ('x','y','z')}
    if isinstance(value, list) and len(value) == 3: return dict(zip(('x','y','z'),value))
    return fallback


class StudioService(SceneConfigService):
    def __init__(self, db, actor_id):
        super().__init__(db)
        self.actor_id = actor_id

    async def components(self, scene_id):
        interactives = list((await self.db.scalars(select(Interactive).where(Interactive.scene_id == scene_id).order_by(Interactive.id))).all())
        highlights = list((await self.db.scalars(select(InteractiveHighlight).join(Interactive).where(
            Interactive.scene_id == scene_id).order_by(InteractiveHighlight.sort_order, InteractiveHighlight.id))).all())
        return interactives, highlights

    async def signature(self, scene, workspace, interactives, highlights):
        value = {'scene': {key: getattr(scene,key) for key in ('title','description','sequence','sky_preset_id', *CAMERA_COLUMNS.values())},
            'version': workspace.version if workspace else 0,
            'interactive': [{col.name:getattr(row,col.name) for col in Interactive.__table__.columns if col.name != 'created_at'} for row in interactives],
            'highlights': [{col.name:getattr(row,col.name) for col in InteractiveHighlight.__table__.columns if col.name != 'created_at'} for row in highlights]}
        return hashlib.sha256(json.dumps(value, sort_keys=True, default=str).encode()).hexdigest()

    async def state(self, scene_id):
        await require_tables(self.db, 'admin_scene_workspace')
        scene = await self.locate(scene_id)
        workspace = await self.db.get(AdminSceneWorkspace, scene_id)
        settings = workspace.settings if workspace else {}
        interactives, highlights = await self.components(scene_id)
        config = await self.output(scene)
        camera = dict(settings.get('camera') or {'duration_sec':12,'easing':'easeInOut','fov':45,'loop':False,'keyframes':[]})
        camera.update(mode='path' if scene.camera_path_url else 'ab', start_pos=vector(scene.cam_start_pos),
            start_target=vector(scene.cam_start_target),end_pos=vector(scene.cam_zoom_pos),end_target=vector(scene.cam_zoom_target))
        environment = settings.get('environment') or {'sky_preset':'morning_hue','hdri_url':'',
            'sun_elevation':config.sky.elevation if config.sky and config.sky.elevation is not None else 45,
            'sun_azimuth':config.sky.azimuth if config.sky and config.sky.azimuth is not None else 0,
            'exposure':config.sky.exposure if config.sky and config.sky.exposure is not None else 1,
            'ambient_intensity':1,'fog_enabled':False,'fog_color':'#ffffff','fog_near':1,'fog_far':1000}
        explore = settings.get('exploreArea') or {'enabled':False,'mode':'orbit','min_bounds':{'x':-10,'y':-10,'z':-10},
            'max_bounds':{'x':10,'y':10,'z':10},'spawn_pos':vector(None),'spawn_target':vector(None),
            'min_distance':0,'max_distance':100,'max_polar_deg':90,'collision_enabled':False}
        extras = settings.get('hotspot_extras', {})
        from apps.backend.core.assets import asset_policy
        policy = asset_policy()
        hotspots = []
        for row in highlights:
            extra = extras.get(str(row.id), {})
            hotspots.append({'id':row.id,'scene_id':scene_id,'interactive_id':row.interactive_id,
                'title':row.popup_title or f'Hotspot {row.id}','category':extra.get('category','artifact'),
                'popup_text':row.popup_text or '', 'artifact_key':row.artifact_key or '',
                'pin_pos':vector(row.lens_pos),'cam_pos':vector(row.cam_pos),'cam_target':vector(row.cam_target),
                'media_url':policy.resolve(row.media_url) or '', 'audio_url':policy.resolve(row.audio_url) or '',
                'sort_order':row.sort_order,'visible':extra.get('visible',True),'signature':f'hs-{row.id}'})
        heritage = await self.db.get(Heritage, scene.heritage_id)
        return {'scene': {'id':scene.id,'heritage_id':scene.heritage_id,'sequence':scene.sequence,'title':scene.title,
                'description':scene.description,'instant_move':scene.instant_move,'camera_path_url':config.camera.path_url},
            'heritage': (await HeritageService(self.db, self.actor_id).out(heritage)).model_dump(mode='json'),
            'signature': await self.signature(scene,workspace,interactives,highlights),
            'camera':camera,'environment':environment,'exploreArea':explore,'hotspots':hotspots,
            'audio':(await AudioService(self.db,self.actor_id).state(scene_id)).model_dump(mode='json'),
            'models':[model.model_dump(mode='json') for model in config.models]}
