import hashlib
import json
from sqlalchemy import select
from apps.backend.data.models.admin_scene_workspace import AdminSceneWorkspace
from apps.backend.data.models.interactive import Interactive
from apps.backend.data.models.interactive_highlight import InteractiveHighlight
from apps.backend.data.models.heritage import Heritage
from apps.backend.services.scene_config import SceneConfigService, CAMERA_COLUMNS
from apps.backend.services.admin_audio import AudioService
from apps.backend.services.admin_common import require_tables
from apps.backend.services.admin_heritage import HeritageAdminService


def vector(value, fallback=None):
    fallback = fallback or {'x': 0, 'y': 0, 'z': 0}
    if isinstance(value, dict): return {axis: value.get(axis, fallback[axis]) for axis in ('x','y','z')}
    if isinstance(value, list) and len(value) == 3: return dict(zip(('x','y','z'),value))
    return fallback


def _vec3_list(value) -> list[float]:
    return [value.x, value.y, value.z]


class StudioService(SceneConfigService):
    def __init__(self, db, actor_id):
        super().__init__(db)
        self.actor_id = actor_id

    async def storyboard(self, scene_id):
        from apps.backend.data.models.scene import Scene
        from apps.backend.data.models.model_asset import ModelAsset, SceneModelAsset
        from apps.backend.integrations.assets import asset_policy
        await require_tables(self.db, 'admin_scene_workspace')
        source = await self.locate(scene_id)
        heritage = await self.db.get(Heritage, source.heritage_id)
        rows = (await self.db.execute(select(Scene, AdminSceneWorkspace.settings).outerjoin(
            AdminSceneWorkspace, AdminSceneWorkspace.scene_id == Scene.id).where(
            Scene.heritage_id == source.heritage_id).order_by(Scene.sequence))).all()
        model_rows = (await self.db.execute(
            select(SceneModelAsset.scene_id, ModelAsset)
            .join(ModelAsset, ModelAsset.id == SceneModelAsset.model_asset_id)
            .join(Scene, Scene.id == SceneModelAsset.scene_id)
            .where(Scene.heritage_id == source.heritage_id)
            .order_by(ModelAsset.lod_level, ModelAsset.id)
        )).all()
        models_by_scene = {}
        for linked_scene_id, item in model_rows:
            models_by_scene.setdefault(linked_scene_id, []).append(item)
        policy = asset_policy()
        scenes = []
        for scene, settings in rows:
            camera = (settings or {}).get('camera') or {}
            model = next((item.file_url for item in models_by_scene.get(scene.id, ())
                if item.format == 'glb' and item.file_url not in {scene.camera_path_url, policy.resolve(scene.camera_path_url)}), None)
            model = model or (heritage.interior_model_url if scene.use_interior_model else heritage.exterior_model_url)
            scenes.append(dict(id=scene.id, heritage_id=scene.heritage_id, sequence=scene.sequence,
                title=scene.title, description=scene.description, instant_move=scene.instant_move,
                camera_path_url=policy.resolve(scene.camera_path_url), use_interior_model=scene.use_interior_model,
                use_ambient_audio_alt=scene.use_ambient_audio_alt, duration_sec=camera.get('duration_sec', 12),
                camera_mode='path' if scene.camera_path_url else camera.get('mode', 'ab'),
                keyframe_count=len(camera.get('keyframes', [])), model_url=policy.resolve(model)))
        return dict(heritage_id=heritage.id, title=heritage.title, scenes=scenes)

    async def create_shot(self, scene_id, data):
        from copy import deepcopy
        from sqlalchemy import func
        from fastapi import HTTPException
        from apps.backend.data.models.scene import Scene
        from apps.backend.data.models.model_asset import SceneModelAsset
        from apps.backend.services.admin_audit import record_event
        from apps.backend.schemas.admin_studio import StudioState
        await require_tables(self.db, 'admin_scene_workspace', 'admin_audit_event')
        source = await self.locate(scene_id, lock=True)
        workspace = await self.db.get(AdminSceneWorkspace, scene_id)
        interactives, highlights = await self.components(scene_id)
        if data.expected_signature != await self.signature(source, workspace, interactives, highlights):
            raise HTTPException(409, 'The source scene changed. Reload before adding a shot.')
        maximum = await self.db.scalar(select(func.max(Scene.sequence)).where(Scene.heritage_id == source.heritage_id))
        sequence = max(0, (maximum if maximum is not None else -1) + 1)
        if sequence >= 2**31:
            raise HTTPException(409, 'Reorder scenes before adding a shot.')
        row = Scene(heritage_id=source.heritage_id, sequence=sequence, title=data.title,
            description=data.description, use_interior_model=data.use_interior_model,
            use_ambient_audio_alt=data.use_ambient_audio_alt, sky_preset_id=source.sky_preset_id,
            **{column:deepcopy(getattr(source, column)) for column in CAMERA_COLUMNS.values()})
        self.db.add(row)
        await self.db.flush()
        if workspace:
            settings = deepcopy(workspace.settings)
            settings.pop('hotspot_extras', None)
            self.db.add(AdminSceneWorkspace(scene_id=row.id, version=1, settings=settings))
        # Reuse links only: a new story shot never downloads or duplicates model rows.
        for asset in await self.assets(source.id):
            self.db.add(SceneModelAsset(scene_id=row.id, model_asset_id=asset.id))
        # Consume the source signature so a repeated create request cannot append a second shot.
        if workspace:
            workspace.version += 1
        else:
            self.db.add(AdminSceneWorkspace(scene_id=source.id, version=1, settings={}))
        await self.db.flush()
        await record_event(self.db, self.actor_id, 'studio.shot_create', 'scene', row.id,
            metadata={'source_scene_id':source.id, 'heritage_id':source.heritage_id})
        result = StudioState.model_validate(await self.state(row.id))
        await self.commit()
        return result

    async def register_model(self,scene_id,data):
        from fastapi import HTTPException
        from apps.backend.data.models.admin_asset import AdminAssetUpload
        from apps.backend.data.models.model_asset import ModelAsset, SceneModelAsset
        from apps.backend.services.admin_audit import record_event
        from apps.backend.schemas.heritage import ModelAssetOut
        await require_tables(self.db,'admin_asset_upload','admin_audit_event')
        scene = await self.locate(scene_id,lock=True)
        ticket = await self.db.get(AdminAssetUpload,data.upload_id)
        if ticket is None or ticket.actor_account_id != self.actor_id:
            raise HTTPException(404,'Model upload not found.')
        if ticket.purpose != 'model' or ticket.completed_at is None:
            raise HTTPException(409,'Complete a verified model upload before registering it.')
        existing_link = await self.db.scalar(
            select(ModelAsset)
            .join(SceneModelAsset, SceneModelAsset.model_asset_id == ModelAsset.id)
            .where(SceneModelAsset.scene_id == scene_id, ModelAsset.file_url == ticket.public_url)
        )
        if existing_link:
            return ModelAssetOut.model_validate(existing_link)
        row = await self.db.scalar(
            select(ModelAsset).where(ModelAsset.file_url == ticket.public_url).order_by(ModelAsset.id)
        )
        if row is None:
            row = ModelAsset(
                heritage_id=scene.heritage_id,
                file_url=ticket.public_url,
                format=ticket.filename.rsplit('.',1)[-1].lower(),
                lod_level=data.lod_level,
                file_size_bytes=ticket.size_bytes,
            )
            self.db.add(row)
            await self.db.flush()
        self.db.add(SceneModelAsset(scene_id=scene_id, model_asset_id=row.id))
        await self.db.flush()
        await record_event(self.db,self.actor_id,'model.register','model_asset',row.id,metadata={'scene_id':scene_id})
        result=ModelAssetOut.model_validate(row)
        await self.commit()
        return result

    async def attach_upload(self, scene_id, data, store):
        from fastapi import HTTPException
        from apps.backend.data.models.admin_asset import AdminAssetUpload
        from apps.backend.schemas.admin_studio import StudioModelReference
        await require_tables(self.db, 'admin_asset_upload')
        await self.locate(scene_id)
        ticket = await self.db.get(AdminAssetUpload, data.upload_id)
        if ticket is None or ticket.actor_account_id != self.actor_id:
            raise HTTPException(404, 'Model upload not found.')
        if ticket.completed_at is None or ticket.purpose != 'model' or ticket.bucket != store.storage.bucket:
            raise HTTPException(409, 'Complete a verified model upload in the Heritage bucket first.')
        return await self.attach_r2_model(scene_id, StudioModelReference(
            expected_signature=data.expected_signature, object_key=ticket.object_key, purpose=data.purpose), store)

    async def register_media(self,scene_id,data):
        from fastapi import HTTPException
        from apps.backend.data.models.admin_asset import AdminAssetUpload
        from apps.backend.data.models.media_item import MediaItem
        from apps.backend.schemas.heritage import MediaItemOut
        from apps.backend.services.admin_audit import record_event
        await require_tables(self.db,'admin_asset_upload','admin_audit_event')
        await self.locate(scene_id,lock=True)
        ticket=await self.db.get(AdminAssetUpload,data.upload_id)
        if ticket is None or ticket.actor_account_id != self.actor_id: raise HTTPException(404,'Media upload not found.')
        if ticket.completed_at is None or ticket.purpose not in {'image','video'}: raise HTTPException(409,'Complete a verified image or video upload first.')
        row=await self.db.scalar(select(MediaItem).where(MediaItem.scene_id==scene_id,MediaItem.asset_url==ticket.public_url))
        if row is None:
            row=MediaItem(scene_id=scene_id,type=ticket.purpose,title=ticket.filename,asset_url=ticket.public_url,sort_order=0)
            self.db.add(row)
            await self.db.flush()
            await record_event(self.db,self.actor_id,'scene.media_add','media_item',row.id,metadata={'scene_id':scene_id})
        result=MediaItemOut.model_validate(row)
        await self.commit()
        return result

    async def remove_media(self,scene_id,media_id):
        from fastapi import HTTPException
        from apps.backend.data.models.media_item import MediaItem
        from apps.backend.services.admin_audit import record_event
        await require_tables(self.db,'admin_audit_event')
        await self.locate(scene_id,lock=True)
        row=await self.db.get(MediaItem,media_id)
        if row is None or row.scene_id != scene_id: raise HTTPException(404,'Media not found in this scene.')
        await self.db.delete(row)
        await record_event(self.db,self.actor_id,'scene.media_remove','media_item',media_id,metadata={'scene_id':scene_id})
        await self.commit()

    async def components(self, scene_id):
        interactives = list((await self.db.scalars(select(Interactive).where(Interactive.scene_id == scene_id).order_by(Interactive.id))).all())
        highlights = list((await self.db.scalars(select(InteractiveHighlight).join(Interactive).where(
            Interactive.scene_id == scene_id).order_by(InteractiveHighlight.sort_order, InteractiveHighlight.id))).all())
        return interactives, highlights

    async def signature(self, scene, workspace, interactives, highlights):
        value = {'scene': {key: getattr(scene,key) for key in ('title','description','sequence','sky_preset_id','use_interior_model','use_ambient_audio_alt', *CAMERA_COLUMNS.values())},
            'version': workspace.version if workspace else 0,
            'settings': workspace.settings if workspace else None,
            'interactive': [{col.name:getattr(row,col.name) for col in Interactive.__table__.columns if col.name != 'created_at'} for row in interactives],
            'highlights': [{col.name:getattr(row,col.name) for col in InteractiveHighlight.__table__.columns if col.name != 'created_at'} for row in highlights]}
        value['models'] = [{'id':item.id, 'url':item.file_url, 'lod':item.lod_level,
            'format':item.format, 'size':item.file_size_bytes} for item in await self.assets(scene.id)]
        heritage = await self.db.get(Heritage, scene.heritage_id)
        value['shared_models'] = [heritage.exterior_model_url, heritage.interior_model_url]
        return hashlib.sha256(json.dumps(value, sort_keys=True, default=str).encode()).hexdigest()

    async def preflight(self, scene_id):
        from apps.backend.integrations.assets import asset_policy
        from apps.backend.schemas.studio_playback import StudioCamera, Environment, Explore
        from pydantic import ValidationError
        state = await self.state(scene_id)
        scene = await self.locate(scene_id)
        heritage = await self.db.get(Heritage, scene.heritage_id)
        policy = asset_policy()
        path_urls = {scene.camera_path_url, policy.resolve(scene.camera_path_url)}
        model = next((policy.resolve(row.file_url) for row in await self.assets(scene_id)
            if row.format == 'glb' and row.file_url not in path_urls and policy.resolve(row.file_url)), None)
        source = 'scene' if model else 'missing'
        if not model and scene.use_interior_model:
            model = policy.resolve(heritage.interior_model_url)
            if model: source = 'interior'
        if not model:
            model = policy.resolve(heritage.exterior_model_url)
            if model: source = 'exterior'
        issues = []
        def issue(field, code, message):
            issues.append(dict(field=field, code=code, message=message))
        if not model:
            issue('model', 'model_missing', 'Chọn model từ R2 hoặc tải GLB đầu tiên để mở trình xem.')
        if not scene.title or not scene.title.strip():
            issue('story', 'title_missing', 'Nhập tên phân cảnh trong Câu chuyện.')
        for field, schema, value, label in [('camera', StudioCamera, state['camera'], 'camera'),
            ('environment', Environment, state['environment'], 'môi trường'), ('explore', Explore, state['exploreArea'], 'vùng khám phá')]:
            try:
                parsed = schema.model_validate(value)
                if field == 'camera' and parsed.mode == 'ab' and (
                    parsed.start_pos == parsed.start_target or parsed.end_pos == parsed.end_target):
                    raise ValueError('Capture camera poses.')
            except (ValidationError, ValueError):
                issue(field, field + '_invalid', f'Kiểm tra cấu hình {label} trước khi preview.')
        return dict(scene_id=scene_id, signature=state['signature'], ready=not issues,
            model_source=source, model_url=model, issues=issues)

    async def attach_r2_model(self, scene_id, data, store):
        from fastapi import HTTPException
        from fastapi.concurrency import run_in_threadpool
        from apps.backend.data.models.model_asset import ModelAsset, SceneModelAsset
        from apps.backend.integrations.assets import asset_policy
        from apps.backend.services.admin_audit import record_event
        await require_tables(self.db, 'admin_scene_workspace', 'admin_audit_event')
        await self.locate(scene_id)
        verified = await run_in_threadpool(store.verify_model, data.object_key)
        inspection = await run_in_threadpool(store.inspect, data.object_key)
        if inspection['etag'] != verified['etag']:
            raise HTTPException(409, 'The R2 asset changed during selection. Inspect it again.')
        if data.purpose == 'camera_path' and not inspection['camera_path_eligible']:
            raise HTTPException(422, 'Choose a GLB whose selected animation moves a camera or its parent.')
        if data.purpose == 'world' and inspection['mesh_count'] == 0:
            raise HTTPException(422, 'Choose a GLB containing renderable mesh geometry.')
        if asset_policy().resolve(verified['file_url']) is None:
            raise HTTPException(422, 'The Heritage model host is outside the allowed asset hosts.')
        scene = await self.locate(scene_id, lock=True)
        workspace = await self.db.get(AdminSceneWorkspace, scene_id)
        interactives, highlights = await self.components(scene_id)
        if data.expected_signature != await self.signature(scene, workspace, interactives, highlights):
            raise HTTPException(409, 'Studio changed. Reload before selecting a model.')
        assets = await self.assets(scene_id)
        if data.purpose == 'camera_path' and any(item.file_url == verified['file_url'] and item.file_url not in {
            scene.camera_path_url, asset_policy().resolve(scene.camera_path_url)} for item in assets):
            raise HTTPException(422, 'The current world model cannot also become its camera path. Choose a separate GLB.')
        if data.purpose == 'world' and verified['file_url'] in {scene.camera_path_url, asset_policy().resolve(scene.camera_path_url)}:
            raise HTTPException(422, 'This asset is the current camera path. Choose a separate world model.')
        row = next((item for item in assets if item.file_url == verified['file_url']), None)
        if row is None:
            row = await self.db.scalar(
                select(ModelAsset).where(ModelAsset.file_url == verified['file_url']).order_by(ModelAsset.id)
            )
        if row is None:
            row = ModelAsset(
                heritage_id=scene.heritage_id,
                file_url=verified['file_url'],
                format='glb',
                lod_level=0 if data.purpose == 'world' else 10,
                file_size_bytes=verified['size_bytes'],
            )
            self.db.add(row)
            await self.db.flush()
        else:
            row.file_url, row.file_size_bytes, row.compression = verified['file_url'], verified['size_bytes'], None
            if row.heritage_id is None:
                row.heritage_id = scene.heritage_id
        if all(item.id != row.id for item in assets):
            self.db.add(SceneModelAsset(scene_id=scene_id, model_asset_id=row.id))
        if data.purpose == 'world':
            row.lod_level = 0
            for other in assets:
                if other.id != row.id and other.format == 'glb' and other.file_url not in {scene.camera_path_url, asset_policy().resolve(scene.camera_path_url)}:
                    link = await self.db.get(SceneModelAsset, (scene_id, other.id))
                    if link is not None:
                        await self.db.delete(link)
        if data.purpose == 'camera_path':
            for old in assets:
                if old.id != row.id and old.file_url in {scene.camera_path_url, asset_policy().resolve(scene.camera_path_url)}:
                    link = await self.db.get(SceneModelAsset, (scene_id, old.id))
                    if link is not None:
                        await self.db.delete(link)
            scene.camera_path_url = row.file_url
            if workspace:
                settings = dict(workspace.settings)
                settings['camera'] = {**settings.get('camera', {}), 'mode': 'path'}
                workspace.settings = settings
                workspace.version += 1
        await self.db.flush()
        await record_event(self.db, self.actor_id, 'studio.model_select', 'scene', scene_id,
            metadata={'model_id':row.id, 'purpose':data.purpose})
        from apps.backend.schemas.admin_studio import StudioState
        result = StudioState.model_validate(await self.state(scene_id))
        await self.commit()
        return result

    async def inherit_model(self, scene_id, data):
        from fastapi import HTTPException
        from apps.backend.data.models.model_asset import SceneModelAsset
        from apps.backend.integrations.assets import asset_policy
        from apps.backend.services.admin_audit import record_event
        from apps.backend.schemas.admin_studio import StudioState
        await require_tables(self.db, 'admin_scene_workspace', 'admin_audit_event')
        scene = await self.locate(scene_id, lock=True)
        workspace = await self.db.get(AdminSceneWorkspace, scene_id)
        interactives, highlights = await self.components(scene_id)
        if data.expected_signature != await self.signature(scene, workspace, interactives, highlights):
            raise HTTPException(409, 'Studio changed. Reload before changing the model source.')
        heritage = await self.db.get(Heritage, scene.heritage_id)
        source = heritage.interior_model_url if scene.use_interior_model else heritage.exterior_model_url
        if not asset_policy().resolve(source):
            raise HTTPException(422, 'Assign a shared tour model before removing the scene override.')
        for row in await self.assets(scene_id):
            if row.format == 'glb' and row.file_url not in {scene.camera_path_url, asset_policy().resolve(scene.camera_path_url)}:
                link = await self.db.get(SceneModelAsset, (scene_id, row.id))
                if link is not None:
                    await self.db.delete(link)
        await self.db.flush()
        await record_event(self.db, self.actor_id, 'studio.model_inherit', 'scene', scene_id)
        result = StudioState.model_validate(await self.state(scene_id))
        await self.commit()
        return result

    async def state(self, scene_id):
        await require_tables(self.db, 'admin_scene_workspace')
        scene = await self.locate(scene_id)
        workspace = await self.db.get(AdminSceneWorkspace, scene_id)
        settings = workspace.settings if workspace else {}
        interactives, highlights = await self.components(scene_id)
        config = await self.output(scene)
        camera = {'duration_sec':12,'easing':'linear','fov':45,'loop':False,'keyframes':[], **(settings.get('camera') or {})}
        camera.update(mode='path' if scene.camera_path_url else settings.get('camera',{}).get('mode','ab'), start_pos=vector(scene.cam_start_pos,camera.get('start_pos')),
            start_target=vector(scene.cam_start_target,camera.get('start_target')),end_pos=vector(scene.cam_zoom_pos,camera.get('end_pos')),end_target=vector(scene.cam_zoom_target,camera.get('end_target')))
        environment = settings.get('environment') or {'sky_preset':'morning_hue','hdri_url':'',
            'sun_elevation':config.sky.elevation if config.sky and config.sky.elevation is not None else 45,
            'sun_azimuth':config.sky.azimuth if config.sky and config.sky.azimuth is not None else 0,
            'exposure':config.sky.exposure if config.sky and config.sky.exposure is not None else 1,
            'ambient_intensity':1,'fog_enabled':False,'fog_color':'#ffffff','fog_near':1,'fog_far':1000}
        explore = settings.get('exploreArea') or {'enabled':False,'mode':'orbit','min_bounds':{'x':-10,'y':-10,'z':-10},
            'max_bounds':{'x':10,'y':10,'z':10},'spawn_pos':vector(None),'spawn_target':vector(None),
            'min_distance':0,'max_distance':100,'max_polar_deg':90,'collision_enabled':False}
        if 'exploreArea' not in settings:
            legacy = next((row for row in interactives if row.mode == 'free_explore'),None)
            if legacy is not None:
                explore.update(enabled=True,mode='walk',spawn_pos=vector(legacy.cam_pos),spawn_target=vector(legacy.cam_target))
                area = legacy.explore_area if isinstance(legacy.explore_area,dict) else {}
                center,extents = area.get('center'),area.get('extents')
                if isinstance(center,list) and isinstance(extents,list) and len(center)==len(extents)==3:
                    explore['min_bounds']=dict(zip(('x','y','z'),[c-e for c,e in zip(center,extents)]))
                    explore['max_bounds']=dict(zip(('x','y','z'),[c+e for c,e in zip(center,extents)]))
        extras = settings.get('hotspot_extras', {})
        legacy_explore = next((row for row in interactives if row.mode in {'free_explore', 'admin_disabled_explore'}), None)
        if legacy_explore:
            import math
            area = legacy_explore.explore_area if isinstance(legacy_explore.explore_area, dict) else {}
            rotation = area.get('rotation', [0, 0, 0, 1])
            explore = dict(explore)
            if explore.get('title') is None: explore['title'] = legacy_explore.explore_title or ''
            if explore.get('description') is None: explore['description'] = legacy_explore.explore_description or ''
            if isinstance(rotation, list) and len(rotation) == 4 and explore.get('rotation_y_deg') is None:
                x, y, z, w = rotation
                explore['rotation_y_deg'] = math.degrees(math.atan2(2 * (w*y+x*z), 1-2*(x*x+y*y)))
        from apps.backend.integrations.assets import asset_policy
        policy = asset_policy()
        hotspots = []
        for row in highlights:
            extra = extras.get(str(row.id), {})
            hotspots.append({'id':row.id,'scene_id':scene_id,'interactive_id':row.interactive_id,
                'title':row.popup_title or f'Hotspot {row.id}','category':extra.get('category','artifact'),
                'popup_text':row.popup_text or '', 'artifact_key':row.artifact_key or '',
                'pin_pos':vector(row.lens_pos),'cam_pos':vector(row.cam_pos),'cam_target':vector(row.cam_target),
                'lens_scale':vector(row.lens_scale, {'x':1,'y':1,'z':1}),
                'media_url':policy.resolve(row.media_url) or '', 'audio_url':policy.resolve(row.audio_url) or '',
                'sort_order':row.sort_order,'visible':extra.get('visible',True),'signature':f'hs-{row.id}'})
        heritage = await self.db.get(Heritage, scene.heritage_id)
        return {'scene': {'id':scene.id,'heritage_id':scene.heritage_id,'sequence':scene.sequence,'title':scene.title,
                'description':scene.description,'instant_move':scene.instant_move,'camera_path_url':config.camera.path_url,
                'use_interior_model':scene.use_interior_model,'use_ambient_audio_alt':scene.use_ambient_audio_alt},
            'heritage': (await HeritageAdminService(self.db, self.actor_id).output(heritage)).model_dump(mode='json'),
            'signature': await self.signature(scene,workspace,interactives,highlights),
            'camera':camera,'environment':environment,'exploreArea':explore,'hotspots':hotspots,
            'water':settings.get('water'),
            'sky':config.sky,
            'audio':(await AudioService(self.db,self.actor_id).state(scene_id)).model_dump(mode='json'),
            'models':[model.model_dump(mode='json') for model in config.models]}

    async def save_hotspots(self, scene, data, settings):
        from fastapi import HTTPException
        from apps.backend.integrations.assets import asset_policy
        interactives, current = await self.components(scene.id)
        rows = {row.id: row for row in current}
        existing = [item.id for item in data if item.id > 0]
        if len(existing) != len(set(existing)) or not set(existing) <= set(rows):
            raise HTTPException(422, 'Hotspot identifiers must belong to this scene and appear once.')
        if any(item.scene_id != scene.id for item in data):
            raise HTTPException(422, 'Every hotspot must belong to this scene.')
        policy = asset_policy()
        for item in data:
            for url in (item.media_url,item.audio_url):
                if url and policy.resolve(url) is None: raise HTTPException(422, 'Hotspot asset host is not allowed.')
        parent = next((row for row in interactives if row.mode in {'standard','highlight'}),None)
        if data and parent is None:
            parent = Interactive(scene_id=scene.id, mode='standard')
            self.db.add(parent)
            await self.db.flush()
        hidden_parent = next((row for row in interactives if row.mode == 'admin_hidden_highlight'),None)
        extras = {}
        for item in data:
            row = rows.get(item.id) if item.id > 0 else InteractiveHighlight(interactive_id=parent.id)
            if not item.visible:
                if hidden_parent is None:
                    hidden_parent = Interactive(scene_id=scene.id,mode='admin_hidden_highlight')
                    self.db.add(hidden_parent)
                    await self.db.flush()
                row.interactive_id = hidden_parent.id
            elif item.id <= 0 or row.interactive_id == (hidden_parent.id if hidden_parent else None):
                row.interactive_id = parent.id
            row.popup_title, row.popup_text, row.artifact_key = item.title,item.popup_text,item.artifact_key or None
            row.media_url,row.audio_url = item.media_url or None,item.audio_url or None
            row.lens_pos,row.cam_pos,row.cam_target = item.pin_pos.model_dump(),item.cam_pos.model_dump(),item.cam_target.model_dump()
            if item.lens_scale is not None: row.lens_scale = item.lens_scale.model_dump()
            row.sort_order = item.sort_order
            if item.id <= 0: self.db.add(row)
            await self.db.flush()
            extras[str(row.id)] = {'category':item.category,'visible':item.visible}
        for identifier,row in rows.items():
            if identifier not in existing: await self.db.delete(row)
        settings['hotspot_extras'] = extras

    async def save_environment(self, scene, data, settings):
        from uuid import uuid4
        from apps.backend.data.models.sky_preset import SkyPreset
        from apps.backend.integrations.assets import asset_policy
        from fastapi import HTTPException
        if data.hdri_url and asset_policy().resolve(data.hdri_url) is None:
            raise HTTPException(422, 'Environment asset host is not allowed.')
        # A preset can be shared by many scenes. Never change another scene's lighting.
        previous = settings.get('environment')
        if previous != data.model_dump():
            original=await self.db.get(SkyPreset,scene.sky_preset_id) if scene.sky_preset_id else None
            inherited={column.name:getattr(original,column.name) for column in SkyPreset.__table__.columns
                if column.name not in {'id','name','created_at','elevation','azimuth','exposure','light_settings'}} if original else {}
            for field in ('turbidity', 'rayleigh', 'cloud_coverage', 'cloud_density'):
                value = getattr(data, field)
                if value is not None:
                    inherited[field] = value
            lights=dict(original.light_settings or {}) if original else {}
            lights['hemi']={**lights.get('hemi',{}),'intensity':data.ambient_intensity}
            lights['fog']={**lights.get('fog',{}),'color':data.fog_color,'density':2/data.fog_far if data.fog_enabled else 0}
            sky = SkyPreset(name=f'admin-scene-{scene.id}-{uuid4()}', elevation=data.sun_elevation,
                azimuth=data.sun_azimuth,exposure=data.exposure,
                light_settings=lights,**inherited)
            self.db.add(sky)
            await self.db.flush()
            scene.sky_preset_id = sky.id
        settings['environment'] = data.model_dump()

    async def save_explore(self, scene, data, settings):
        interactives, _ = await self.components(scene.id)
        row = next((item for item in interactives if item.mode in {'free_explore','admin_disabled_explore'}),None)
        if data.enabled:
            if row is None:
                row = Interactive(scene_id=scene.id,mode='free_explore')
                self.db.add(row)
            row.mode = 'free_explore'
            if data.title is not None: row.explore_title = data.title
            if data.description is not None: row.explore_description = data.description
            row.cam_pos,row.cam_target = data.spawn_pos.model_dump(),data.spawn_target.model_dump()
            minimum, maximum = data.min_bounds, data.max_bounds
            previous_area=row.explore_area if isinstance(row.explore_area,dict) else {}
            row.explore_area = {'center':[(getattr(minimum,axis)+getattr(maximum,axis))/2 for axis in ('x','y','z')],
                'extents':[(getattr(maximum,axis)-getattr(minimum,axis))/2 for axis in ('x','y','z')], 'rotation':previous_area.get('rotation',[0,0,0,1])}
            if data.rotation_y_deg is not None:
                import math
                half = math.radians(data.rotation_y_deg) / 2
                row.explore_area = {**row.explore_area, 'rotation':[0, math.sin(half), 0, math.cos(half)]}
        elif row is not None:
            # Disable editor-created walking without deleting legacy interactions or highlights.
            row.mode = 'admin_disabled_explore'
        settings['exploreArea'] = data.model_dump()

    async def save(self, scene_id, data, *, metadata=None):
        from fastapi import HTTPException
        from apps.backend.services.admin_audit import record_event
        await require_tables(self.db,'admin_scene_workspace','admin_audit_event')
        scene = await self.locate(scene_id,lock=True)
        workspace = await self.db.get(AdminSceneWorkspace,scene_id)
        interactives,highlights = await self.components(scene_id)
        if data.expected_signature != await self.signature(scene,workspace,interactives,highlights):
            raise HTTPException(409,'Studio configuration changed. Reload before saving.')
        if data.camera.mode == 'path':
            assets = await self.assets(scene_id)
            from apps.backend.integrations.assets import asset_policy
            if not data.camera_path_url or not any(asset.format == 'glb' and data.camera_path_url in {
                asset.file_url,asset_policy().resolve(asset.file_url)} for asset in assets):
                raise HTTPException(422,'Select a registered GLB camera path belonging to this scene.')
            if data.camera_path_url not in {scene.camera_path_url, asset_policy().resolve(scene.camera_path_url)}:
                raise HTTPException(422, 'Inspect and assign a camera path through the Studio model selector before saving.')
        if data.camera.mode == 'ab':
            for position,target in ((data.camera.start_pos,data.camera.start_target),(data.camera.end_pos,data.camera.end_target)):
                if position == target: raise HTTPException(422,'Camera position must differ from target.')
            scene.cam_start_pos,scene.cam_start_target = _vec3_list(data.camera.start_pos),_vec3_list(data.camera.start_target)
            scene.cam_zoom_pos,scene.cam_zoom_target = _vec3_list(data.camera.end_pos),_vec3_list(data.camera.end_target)
        narrative = metadata if metadata is not None else (data.narrative.model_dump() if data.narrative else None)
        if narrative is not None:
            for field, value in narrative.items():
                setattr(scene, field, value)
        if data.camera.mode != 'path' and scene.camera_path_url:
            from apps.backend.integrations.assets import asset_policy
            previous_path = {scene.camera_path_url, asset_policy().resolve(scene.camera_path_url)}
            for asset in await self.assets(scene_id):
                if asset.file_url in previous_path:
                    await self.db.delete(asset)
        scene.camera_path_url = data.camera_path_url if data.camera.mode == 'path' else None
        scene.instant_move = data.instant_move
        settings = dict(workspace.settings) if workspace else {}
        settings['camera'] = data.camera.model_dump()
        if 'water' in data.model_fields_set:
            settings['water'] = data.water.model_dump(mode='json', exclude_none=True) if data.water else None
        await self.save_environment(scene,data.environment,settings)
        await self.save_explore(scene,data.exploreArea,settings)
        await self.save_hotspots(scene,data.hotspots,settings)
        if workspace is None:
            workspace = AdminSceneWorkspace(scene_id=scene_id,version=1,settings=settings)
            self.db.add(workspace)
        else:
            workspace.version += 1
            workspace.settings = settings
        if data.audio is not None:
            audio = AudioService(self.db,self.actor_id)
            try: await audio.replace(scene_id,data.audio,commit=False)
            finally: audio.close()
        await self.db.flush()
        from apps.backend.schemas.admin_studio import StudioState
        result = StudioState.model_validate(await self.state(scene_id)).model_dump(mode='json')
        await record_event(self.db,self.actor_id,'studio.update','scene',scene_id,
            metadata={'version':workspace.version,'hotspot_count':len(data.hotspots)})
        await self.commit()
        return result

    async def import_draft(self, scene_id, data):
        """Merge Dev Studio's local file, preserving unrelated scene settings."""
        from fastapi import HTTPException
        from apps.backend.schemas.admin_studio import StudioState, StudioWrite
        from apps.backend.services.heritageServices import scene_slug

        scene = await self.locate(scene_id, lock=True)
        state = StudioState.model_validate(await self.state(scene_id))
        draft = data.draft
        if (draft.sceneId != scene.id or draft.heritageSlug != state.heritage.slug
                or draft.sceneKey != scene_slug(scene.sequence)):
            raise HTTPException(422, 'Draft identity must match the heritage, scene ID and current scene key.')
        if data.expected_signature != state.signature:
            raise HTTPException(409, 'Studio configuration changed. Reload before importing.')
        camera = state.camera.model_dump()
        if draft.useAB:
            camera.update(mode='ab', duration_sec=draft.durationSeconds, easing='linear', loop=False, keyframes=[],
                fov=draft.start.fov, start_fov=draft.start.fov, end_fov=draft.end.fov)
            for name, pose in (('start', draft.start), ('end', draft.end)):
                for suffix, value in (('pos', pose.position), ('target', pose.target), ('up', pose.up)):
                    camera[f'{name}_{suffix}'] = dict(zip(('x', 'y', 'z'), value))
        elif not state.scene.camera_path_url:
            raise HTTPException(422, 'Path-mode drafts require an existing registered camera path.')
        values = dict(expected_signature=state.signature, camera=camera,
            environment=state.environment.model_dump(), exploreArea=state.exploreArea.model_dump(),
            hotspots=[item.model_dump() for item in state.hotspots],
            camera_path_url=state.scene.camera_path_url, instant_move=state.scene.instant_move)
        if 'water' in draft.model_fields_set:
            values['water'] = draft.water.model_dump(exclude_none=True) if draft.water else None
        write = StudioWrite.model_validate(values)
        return await self.save(scene_id, write,
            metadata={'title': draft.title, 'description': draft.description})

    async def tour_workspace(self, heritage_id):
        from apps.backend.data.models.scene import Scene
        from apps.backend.data.models.model_asset import ModelAsset, SceneModelAsset
        from apps.backend.integrations.assets import asset_policy
        from apps.backend.schemas.admin_scene import SceneOut
        from apps.backend.schemas.heritage import ModelAssetOut
        from apps.backend.services.heritage_readiness import publication_readiness, scene_model_source

        admin = HeritageAdminService(self.db, self.actor_id)
        heritage = await admin.get(heritage_id)
        scenes = (await self.db.scalars(select(Scene).where(
            Scene.heritage_id == heritage_id).order_by(Scene.sequence))).all()
        model_rows = (await self.db.execute(
            select(SceneModelAsset.scene_id, ModelAsset)
            .join(ModelAsset, ModelAsset.id == SceneModelAsset.model_asset_id)
            .join(Scene, Scene.id == SceneModelAsset.scene_id)
            .where(Scene.heritage_id == heritage_id)
            .order_by(ModelAsset.lod_level, ModelAsset.id)
        )).all()
        models_by_scene = {}
        for linked_scene_id, model in model_rows:
            models_by_scene.setdefault(linked_scene_id, []).append(model)
        readiness = await publication_readiness(self.db, heritage)
        items = []
        for scene in scenes:
            scene_models = models_by_scene.get(scene.id, ())
            issues = [issue for issue in readiness['details'] if issue['scene_id'] == scene.id]
            assets = []
            for model in scene_models:
                if (url := asset_policy().resolve(model.file_url)):
                    asset = ModelAssetOut.model_validate(model)
                    asset.file_url = url
                    assets.append(asset)
            items.append({**SceneOut.model_validate(scene).model_dump(),
                'model_source': scene_model_source(heritage, scene, scene_models),
                'models': assets, 'configured': not issues, 'issues': issues})
        return {'heritage': await admin.output(heritage), 'scenes': items,
            'readiness': readiness, 'edit_visibility': 'immediate'}
