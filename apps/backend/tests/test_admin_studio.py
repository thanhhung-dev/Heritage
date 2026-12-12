import asyncio
import unittest
from sqlalchemy import MetaData, JSON
from sqlalchemy.dialects.postgresql import JSONB
from apps.backend.api.admin import studio
from apps.backend.data.models.admin_scene_workspace import AdminSceneWorkspace
from apps.backend.data.models.media_item import MediaItem
from apps.backend.data.models.scene_highlight import SceneHighlight
from apps.backend.data.models.admin_asset import AdminAssetUpload
from apps.backend.data.models.interactive import Interactive
from apps.backend.data.models.interactive_highlight import InteractiveHighlight
from apps.backend.tests import test_admin_audio as fixtures

class StudioTests(unittest.TestCase):
    setUpClass = classmethod(fixtures.AudioTests.setUpClass.__func__)
    create_database = fixtures.AudioTests.create_database
    sql = fixtures.AudioTests.sql
    login = fixtures.AudioTests.login
    headers = staticmethod(fixtures.AudioTests.headers)
    create = fixtures.AudioTests.create
    def setUp(self):
        fixtures.AudioTests.setUp(self)
        async def tables():
            from apps.backend.data.db.base import Base
            metadata = MetaData()
            for name in ('scene','heritage','sky_preset'):
                Base.metadata.tables[name].to_metadata(metadata)
            selected=[]
            for model in (AdminSceneWorkspace,Interactive,InteractiveHighlight,MediaItem,SceneHighlight,AdminAssetUpload):
                table=model.__table__.to_metadata(metadata)
                for column in table.c:
                    if isinstance(column.type,JSONB): column.type=JSON()
                selected.append(table)
            async with self.engine.begin() as connection:
                await connection.run_sync(lambda conn: metadata.create_all(conn,tables=selected))
        asyncio.run(tables())
        self.app.include_router(studio.router)

    def payload(self):
        state=self.client.get(self.url+'/studio',headers=self.admin)
        self.assertEqual(state.status_code,200,state.text)
        state=state.json()
        camera=state['camera']
        camera['start_pos']={'x':1,'y':2,'z':3}
        camera['end_pos']={'x':2,'y':3,'z':4}
        return dict(expected_signature=state['signature'],camera=camera,environment=state['environment'],exploreArea=state['exploreArea'],hotspots=[])

    def test_studio_save_is_persistent_and_versioned(self):
        data=self.payload()
        data['exploreArea']['enabled']=True
        saved=self.client.put(self.url+'/studio',headers=self.admin,json=data)
        self.assertEqual(saved.status_code,200,saved.text)
        self.assertEqual(saved.json()['camera']['start_pos']['x'],1)
        self.assertNotEqual(saved.json()['signature'],data['expected_signature'])
        self.assertEqual(self.client.put(self.url+'/studio',headers=self.admin,json=data).status_code,409)
        self.assertEqual(len(self.sql('SELECT id FROM sky_preset')),1)
        self.assertEqual(self.sql('SELECT mode FROM interactive')[0][0],'free_explore')

    def test_studio_rejects_invalid_ranges_and_unowned_path(self):
        data=self.payload();data['environment']['fog_far']=0
        self.assertEqual(self.client.put(self.url+'/studio',headers=self.admin,json=data).status_code,422)
        data=self.payload();data['camera']['mode']='path';data['camera_path_url']='other/path.glb'
        self.assertEqual(self.client.put(self.url+'/studio',headers=self.admin,json=data).status_code,422)
        self.assertEqual(self.sql('SELECT scene_id FROM admin_scene_workspace'),[])

    def test_narrative_and_camera_save_atomically_and_survive_reload(self):
        data = self.payload()
        data['narrative'] = dict(title='A real narrative', description='Story content', use_interior_model=True, use_ambient_audio_alt=True)
        saved = self.client.put(self.url+'/studio', headers=self.admin, json=data)
        self.assertEqual(saved.status_code, 200, saved.text)
        state = self.client.get(self.url+'/studio', headers=self.admin).json()
        self.assertEqual(state['scene']['description'], 'Story content')
        self.assertTrue(state['scene']['use_interior_model'])
        self.assertEqual(state['camera']['start_pos']['x'], 1)
        data['narrative']['title'] = 'Stale text'
        self.assertEqual(self.client.put(self.url+'/studio', headers=self.admin, json=data).status_code, 409)
        self.assertEqual(self.sql('SELECT title FROM scene WHERE id=1')[0][0], 'A real narrative')

    def test_narrative_changes_roll_back_if_other_scene_settings_are_invalid(self):
        data = self.payload()
        data['narrative'] = dict(title='Must not persist', description='Unsaved')
        data['camera']['mode'] = 'path'
        data['camera_path_url'] = 'unowned.glb'
        self.assertEqual(self.client.put(self.url+'/studio', headers=self.admin, json=data).status_code, 422)
        self.assertEqual(self.sql('SELECT title FROM scene WHERE id=1')[0][0], 'Scene')

    def test_hotspot_create_hide_delete_and_cross_scene_guard(self):
        data=self.payload()
        pin=dict(id=-1,scene_id=1,interactive_id=0,title='Actual pin',category='history',popup_text='Text',artifact_key='actual-pin',
            pin_pos={'x':1,'y':2,'z':3},cam_pos={'x':2,'y':3,'z':4},cam_target={'x':0,'y':0,'z':0},
            media_url='',audio_url='',sort_order=1,visible=False,signature='new')
        data['hotspots']=[pin]
        saved=self.client.put(self.url+'/studio',headers=self.admin,json=data)
        self.assertEqual(saved.status_code,200,saved.text)
        self.assertGreater(saved.json()['hotspots'][0]['id'],0)
        self.assertFalse(saved.json()['hotspots'][0]['visible'])
        self.assertIn('admin_hidden_highlight',[row[0] for row in self.sql('SELECT mode FROM interactive')])
        data=self.payload();data['hotspots']=[{**pin,'id':999}]
        self.assertEqual(self.client.put(self.url+'/studio',headers=self.admin,json=data).status_code,422)
        data=self.payload()
        removed=self.client.put(self.url+'/studio',headers=self.admin,json=data)
        self.assertEqual(removed.status_code,200,removed.text)
        self.assertEqual(self.sql('SELECT id FROM interactive_highlight'),[])

    def test_hotspot_corner_move_and_size_survive_reload(self):
        data = self.payload()
        pin = dict(id=-1, scene_id=1, interactive_id=0, title='Moved pin', category='history', popup_text='Text',
            artifact_key='moved-pin', pin_pos={'x':1,'y':2,'z':3}, cam_pos={'x':2,'y':3,'z':4},
            cam_target={'x':0,'y':1,'z':0}, media_url='', audio_url='', sort_order=1, visible=True, signature='new')
        data['hotspots'] = [pin]
        created = self.client.put(self.url+'/studio', headers=self.admin, json=data)
        self.assertEqual(created.status_code, 200, created.text)
        saved = created.json()['hotspots'][0]
        data = self.payload()
        data['hotspots'] = [{**saved, 'pin_pos': {'x': 4.5, 'y': 1.25, 'z': -2}, 'lens_scale': {'x': 2.5, 'y': 2.5, 'z': 2.5}}]
        moved = self.client.put(self.url+'/studio', headers=self.admin, json=data)
        self.assertEqual(moved.status_code, 200, moved.text)
        self.assertEqual(moved.json()['hotspots'][0]['pin_pos'], {'x': 4.5, 'y': 1.25, 'z': -2})
        self.assertEqual(moved.json()['hotspots'][0]['lens_scale'], {'x': 2.5, 'y': 2.5, 'z': 2.5})
        reloaded = self.client.get(self.url+'/studio', headers=self.admin)
        self.assertEqual(reloaded.json()['hotspots'][0]['pin_pos'], {'x': 4.5, 'y': 1.25, 'z': -2})
        self.assertEqual(reloaded.json()['hotspots'][0]['lens_scale'], {'x': 2.5, 'y': 2.5, 'z': 2.5})
        data = self.payload()
        data['hotspots'] = [{**reloaded.json()['hotspots'][0], 'lens_scale': {'x': 0, 'y': 1, 'z': 1}}]
        self.assertEqual(self.client.put(self.url+'/studio', headers=self.admin, json=data).status_code, 422)

    def test_admin_preview_loads_real_unpublished_content(self):
        response=self.client.get(self.url+'/preview',headers=self.admin)
        self.assertEqual(response.status_code,200,response.text)
        self.assertEqual(response.json()['payload']['heritage']['publish_state'],'draft')
        self.assertEqual(response.json()['payload']['scenes'][0]['id'],1)
        self.assertIn(self.client.get(self.url+'/preview').status_code,(401,403))

    def test_registered_media_requires_completed_owned_upload(self):
        from datetime import datetime,timezone,timedelta
        async def seed():
            async with self.factory() as db:
                db.add(AdminAssetUpload(id='00000000-0000-0000-0000-000000000001',actor_account_id=1,purpose='image',bucket='heritage',
                    staging_key='stage/a.png',object_key='storage/a.png',filename='a.png',content_type='image/png',size_bytes=10,
                    public_url='heritage/a.png',expires_at=datetime.now(timezone.utc)+timedelta(minutes=5),completed_at=datetime.now(timezone.utc)))
                await db.commit()
        asyncio.run(seed())
        payload={'upload_id':'00000000-0000-0000-0000-000000000001'}
        media=self.client.post(self.url+'/media',headers=self.admin,json=payload)
        self.assertEqual(media.status_code,201,media.text)
        again=self.client.post(self.url+'/media',headers=self.admin,json=payload)
        self.assertEqual(again.json()['id'],media.json()['id'])
        self.assertEqual(self.client.post(self.url+'/model-assets',headers=self.admin,json=payload).status_code,409)
        self.assertEqual(self.client.delete(self.url+'/media/'+str(media.json()['id']),headers=self.admin).status_code,204)
        self.assertEqual(self.sql('SELECT id FROM media_item'),[])

    def test_saved_advanced_settings_reach_authenticated_tour_payload(self):
        data=self.payload()
        data['camera']['mode']='keyframes'
        data['camera']['easing']='smoothstep'
        data['camera']['keyframes']=[dict(id='a',label='A',time_sec=0,position={'x':1,'y':2,'z':3},target={'x':0,'y':0,'z':0},fov=40,easing='linear'),
            dict(id='b',label='B',time_sec=12,position={'x':4,'y':5,'z':6},target={'x':0,'y':1,'z':0},fov=65,easing='smoothstep')]
        data['exploreArea'].update(enabled=True,mode='orbit',min_distance=2,max_distance=9,max_polar_deg=75)
        saved=self.client.put(self.url+'/studio',headers=self.admin,json=data)
        self.assertEqual(saved.status_code,200,saved.text)
        self.assertEqual(saved.json()['camera']['mode'],'keyframes')
        preview=self.client.get(self.url+'/preview',headers=self.admin)
        self.assertEqual(preview.status_code,200,preview.text)
        runtime=preview.json()['payload']['scenes'][0]['studio']
        self.assertEqual(runtime['camera']['keyframes'][1]['fov'],65)
        self.assertEqual(runtime['exploreArea']['max_distance'],9)
        self.assertNotIn('hotspot_extras',runtime)

    def test_keyframe_scene_is_publishable_without_legacy_ab_columns(self):
        data=self.payload()
        data['camera']['mode']='keyframes'
        data['camera']['keyframes']=[dict(id='a',label='A',time_sec=0,position={'x':0,'y':1,'z':5},target={'x':0,'y':0,'z':0},fov=40,easing='linear'),
            dict(id='b',label='B',time_sec=12,position={'x':3,'y':2,'z':4},target={'x':0,'y':0,'z':0},fov=60,easing='linear')]
        self.sql("UPDATE heritage SET exterior_model_url='heritage/model.glb'")
        data['expected_signature'] = self.client.get(self.url+'/studio', headers=self.admin).json()['signature']
        saved=self.client.put(self.url+'/studio',headers=self.admin,json=data)
        self.assertEqual(saved.status_code,200,saved.text)
        self.assertIsNone(self.sql('SELECT cam_start_pos FROM scene WHERE id=1')[0][0])
        readiness=self.client.get('/api/admin/heritages/1/readiness',headers=self.admin)
        self.assertEqual(readiness.status_code,200,readiness.text)
        self.assertTrue(readiness.json()['ready'],readiness.text)

    def test_duplicate_keyframe_identifiers_are_rejected_without_writes(self):
        data = self.payload()
        data['camera']['mode'] = 'keyframes'
        data['camera']['keyframes'] = [dict(id='same', label='Shot', time_sec=time,
            position={'x':1,'y':2,'z':3}, target={'x':0,'y':0,'z':0}, fov=45, easing='linear') for time in (0, 12)]
        response = self.client.put(self.url+'/studio', headers=self.admin, json=data)
        self.assertEqual(response.status_code, 422, response.text)
        self.assertEqual(self.sql('SELECT scene_id FROM admin_scene_workspace'), [])

    def test_storyboard_and_new_shot_reuse_model_references_and_consume_signature(self):
        self.sql("INSERT INTO model_asset (id,heritage_id,file_url,format,lod_level) VALUES (1,1,'heritage/shared.glb','glb',0)")
        self.sql("INSERT INTO scene_model_asset (scene_id,model_asset_id) VALUES (1,1)")
        saved = self.client.put(self.url+'/studio', headers=self.admin, json=self.payload())
        self.assertEqual(saved.status_code, 200, saved.text)
        data = dict(expected_signature=saved.json()['signature'], title='Second story shot', description='An authored scene')
        created = self.client.post(self.url+'/studio/shots', headers=self.admin, json=data)
        self.assertEqual(created.status_code, 201, created.text)
        self.assertEqual(created.json()['scene']['sequence'], 1)
        self.assertEqual(created.json()['models'][0]['file_url'], 'heritage/shared.glb')
        self.assertEqual(created.json()['models'][0]['id'], saved.json()['models'][0]['id'])
        self.assertEqual(created.json()['audio']['tracks'], [])
        self.assertEqual(self.client.post(self.url+'/studio/shots', headers=self.admin, json=data).status_code, 409)
        board = self.client.get(self.url+'/studio/storyboard', headers=self.admin)
        self.assertEqual(board.status_code, 200, board.text)
        self.assertEqual([item['title'] for item in board.json()['scenes']], ['Scene', 'Second story shot'])
        self.assertEqual(board.json()['scenes'][1]['duration_sec'], 12)

    def test_verified_r2_selection_changes_reference_without_deleting_objects(self):
        class Store:
            def verify_model(self, key):
                return dict(file_url='https://assets.example.com/'+key, size_bytes=120, etag='version')
            def inspect(self, key): return dict(camera_path_eligible=False, mesh_count=1, etag='version')
        self.app.dependency_overrides[studio.studio_storage] = lambda: Store()
        state = self.client.get(self.url+'/studio', headers=self.admin).json()
        payload = dict(expected_signature=state['signature'], object_key='storage/real.glb', purpose='world')
        saved = self.client.post(self.url+'/studio/model-reference', headers=self.admin, json=payload)
        self.assertEqual(saved.status_code, 200, saved.text)
        self.assertEqual(saved.json()['models'][0]['file_size_bytes'], 120)
        self.assertNotEqual(saved.json()['signature'], state['signature'])
        self.assertEqual(self.client.post(self.url+'/studio/model-reference', headers=self.admin, json=payload).status_code, 409)
        self.assertEqual(len(self.sql('SELECT id FROM model_asset')), 1)

    def test_model_inheritance_preserves_camera_paths_and_rejects_missing_shared_model(self):
        self.sql("INSERT INTO model_asset (id,heritage_id,file_url,format,lod_level) VALUES (1,1,'heritage/override.glb','glb',0)")
        self.sql("INSERT INTO model_asset (id,heritage_id,file_url,format,lod_level) VALUES (2,1,'heritage/path.glb','glb',10)")
        self.sql("INSERT INTO scene_model_asset (scene_id,model_asset_id) VALUES (1,1),(1,2)")
        self.sql("UPDATE scene SET camera_path_url='heritage/path.glb' WHERE id=1")
        state = self.client.get(self.url+'/studio', headers=self.admin).json()
        data = dict(expected_signature=state['signature'])
        self.assertEqual(self.client.post(self.url+'/studio/inherit-model', headers=self.admin, json=data).status_code, 422)
        self.assertEqual(len(self.sql('SELECT id FROM model_asset')), 2)
        self.sql("UPDATE heritage SET exterior_model_url='heritage/shared.glb'")
        self.assertEqual(self.client.post(self.url+'/studio/inherit-model', headers=self.admin, json=data).status_code, 409)
        data['expected_signature'] = self.client.get(self.url+'/studio', headers=self.admin).json()['signature']
        saved = self.client.post(self.url+'/studio/inherit-model', headers=self.admin, json=data)
        self.assertEqual(saved.status_code, 200, saved.text)
        self.assertEqual([item['file_url'] for item in saved.json()['models']], ['heritage/path.glb'])
        self.assertEqual(saved.json()['scene']['camera_path_url'], 'heritage/path.glb')

    def test_narrative_and_lighting_rollback_after_hotspot_ownership_failure(self):
        data = self.payload()
        data['narrative'] = dict(title='Must roll back', description='Unsaved content')
        data['hotspots'] = [dict(id=99999, scene_id=1, interactive_id=0, title='Foreign pin', category='history', popup_text='', artifact_key='',
            pin_pos={'x':0,'y':0,'z':0}, cam_pos={'x':1,'y':2,'z':3}, cam_target={'x':0,'y':0,'z':0},
            media_url='', audio_url='', sort_order=0, visible=True, signature='foreign')]
        response = self.client.put(self.url+'/studio', headers=self.admin, json=data)
        self.assertEqual(response.status_code, 422, response.text)
        self.assertEqual(self.sql('SELECT title FROM scene WHERE id=1')[0][0], 'Scene')
        self.assertEqual(self.sql('SELECT id FROM sky_preset'), [])
        self.assertEqual(self.sql('SELECT scene_id FROM admin_scene_workspace'), [])

    def test_new_studio_routes_require_authenticated_admin(self):
        for method, suffix, payload in [('get','/studio/storyboard',None), ('post','/studio/shots',dict(expected_signature='a'*64,title='No access')),
                ('post','/studio/inherit-model',dict(expected_signature='a'*64))]:
            response = self.client.request(method, self.url+suffix, **({'json':payload} if payload else {}))
            self.assertIn(response.status_code, (401,403), response.text)

    def test_selecting_an_existing_higher_lod_replaces_world_associations(self):
        self.sql("INSERT INTO model_asset (id,heritage_id,file_url,format,lod_level) VALUES (10,1,'https://assets.example.com/old.glb','glb',0)")
        self.sql("INSERT INTO model_asset (id,heritage_id,file_url,format,lod_level) VALUES (11,1,'https://assets.example.com/new.glb','glb',2)")
        self.sql("INSERT INTO scene_model_asset (scene_id,model_asset_id) VALUES (1,10),(1,11)")
        class Store:
            def verify_model(self, key): return dict(file_url='https://assets.example.com/new.glb', size_bytes=120, etag='version')
            def inspect(self, key): return dict(camera_path_eligible=False, mesh_count=1, etag='version')
        self.app.dependency_overrides[studio.studio_storage] = lambda: Store()
        state = self.client.get(self.url+'/studio', headers=self.admin).json()
        response = self.client.post(self.url+'/studio/model-reference', headers=self.admin,
            json=dict(expected_signature=state['signature'], object_key='new.glb', purpose='world'))
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual([(model['id'],model['lod_level']) for model in response.json()['models']], [(11,0)])

    def test_camera_path_selection_with_legacy_workspace_keeps_camera_defaults(self):
        self.sql("INSERT INTO admin_scene_workspace (scene_id,version,settings) VALUES (1,1,'{}')")
        class Store:
            def verify_model(self, key): return dict(file_url='https://assets.example.com/path.glb', size_bytes=120, etag='version')
            def inspect(self, key): return dict(camera_path_eligible=True, mesh_count=0, etag='version')
        self.app.dependency_overrides[studio.studio_storage] = lambda: Store()
        state = self.client.get(self.url+'/studio', headers=self.admin).json()
        response = self.client.post(self.url+'/studio/model-reference', headers=self.admin,
            json=dict(expected_signature=state['signature'], object_key='path.glb', purpose='camera_path'))
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(response.json()['camera']['mode'], 'path')
        self.assertEqual(response.json()['camera']['duration_sec'], 12)
        self.assertEqual(response.json()['camera']['fov'], 45)

    def test_preflight_reports_real_model_and_camera_then_becomes_ready(self):
        response = self.client.get(self.url+'/studio/preflight', headers=self.admin)
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(response.json()['model_source'], 'missing')
        self.assertIn('camera_invalid', [item['code'] for item in response.json()['issues']])
        self.sql("UPDATE heritage SET exterior_model_url='heritage/shared.glb'")
        saved = self.client.put(self.url+'/studio', headers=self.admin, json=self.payload())
        self.assertEqual(saved.status_code, 200, saved.text)
        checked = self.client.get(self.url+'/studio/preflight', headers=self.admin).json()
        self.assertTrue(checked['ready'], checked)
        self.assertEqual(checked['model_source'], 'exterior')

    def test_atmosphere_and_explore_intro_rotation_survive_reload_and_preview(self):
        data = self.payload()
        data['environment'].update(turbidity=3.5, rayleigh=1.2, cloud_coverage=.25, cloud_density=.4)
        data['exploreArea'].update(enabled=True, rotation_y_deg=90, title='Khám phá', description='Câu chuyện thực tế')
        response = self.client.put(self.url+'/studio', headers=self.admin, json=data)
        self.assertEqual(response.status_code, 200, response.text)
        state = self.client.get(self.url+'/studio', headers=self.admin).json()
        self.assertEqual(state['environment']['turbidity'], 3.5)
        self.assertEqual(state['exploreArea']['title'], 'Khám phá')
        self.assertEqual(self.sql('SELECT explore_title FROM interactive')[0][0], 'Khám phá')
        preview = self.client.get(self.url+'/preview', headers=self.admin).json()['payload']['scenes'][0]
        self.assertEqual(preview['sky']['cloudCoverage'], .25)
        self.assertAlmostEqual(preview['interactive'][0]['explore_area']['rotation'][1], 2**-.5)

    def test_non_camera_glb_cannot_replace_path_or_mutate_scene(self):
        class Store:
            def verify_model(self, key): return dict(file_url='https://assets.example.com/mesh.glb', size_bytes=120, etag='version')
            def inspect(self, key): return dict(camera_path_eligible=False, mesh_count=1, etag='version')
        self.app.dependency_overrides[studio.studio_storage] = lambda: Store()
        state = self.client.get(self.url+'/studio', headers=self.admin).json()
        response = self.client.post(self.url+'/studio/model-reference', headers=self.admin,
            json=dict(expected_signature=state['signature'], object_key='mesh.glb', purpose='camera_path'))
        self.assertEqual(response.status_code, 422, response.text)
        self.assertEqual(self.sql('SELECT id FROM model_asset'), [])

    def test_owned_completed_upload_attaches_once_and_stale_retry_conflicts(self):
        from datetime import datetime, timezone, timedelta
        from types import SimpleNamespace
        identifier = '00000000-0000-0000-0000-000000000011'
        async def seed():
            async with self.factory() as db:
                db.add(AdminAssetUpload(id=identifier, actor_account_id=1, purpose='model', bucket='heritage',
                    staging_key='stage/world.glb', object_key='storage/world.glb', filename='world.glb',
                    content_type='model/gltf-binary', size_bytes=120, public_url='https://assets.example.com/storage/world.glb',
                    expires_at=datetime.now(timezone.utc)+timedelta(minutes=5), completed_at=datetime.now(timezone.utc)))
                await db.commit()
        asyncio.run(seed())
        class Store:
            storage = SimpleNamespace(bucket='heritage')
            def verify_model(self, key): return dict(file_url='https://assets.example.com/'+key, size_bytes=120, etag='version')
            def inspect(self, key): return dict(camera_path_eligible=False, mesh_count=1, etag='version')
        self.app.dependency_overrides[studio.studio_storage] = lambda: Store()
        payload = dict(expected_signature=self.payload()['expected_signature'], upload_id=identifier, purpose='world')
        saved = self.client.post(self.url+'/studio/model-upload', headers=self.admin, json=payload)
        self.assertEqual(saved.status_code, 200, saved.text)
        self.assertEqual(saved.json()['models'][0]['file_url'], 'https://assets.example.com/storage/world.glb')
        self.assertEqual(self.client.post(self.url+'/studio/model-upload', headers=self.admin, json=payload).status_code, 409)
        payload.update(expected_signature=saved.json()['signature'], upload_id='00000000-0000-0000-0000-000000000099')
        self.assertEqual(self.client.post(self.url+'/studio/model-upload', headers=self.admin, json=payload).status_code, 404)

    def test_removing_path_does_not_turn_camera_geometry_into_world_model(self):
        self.sql("INSERT INTO model_asset (id,heritage_id,file_url,format,lod_level) VALUES (1,1,'heritage/path.glb','glb',10)")
        self.sql("INSERT INTO scene_model_asset (scene_id,model_asset_id) VALUES (1,1)")
        self.sql("UPDATE scene SET camera_path_url='heritage/path.glb' WHERE id=1")
        data = self.payload()
        data['camera']['mode'] = 'ab'
        saved = self.client.put(self.url+'/studio', headers=self.admin, json=data)
        self.assertEqual(saved.status_code, 200, saved.text)
        self.assertIsNone(saved.json()['scene']['camera_path_url'])
        self.assertEqual(saved.json()['models'], [])

    def test_registered_world_cannot_bypass_camera_inspection_via_save(self):
        self.sql("INSERT INTO model_asset (id,heritage_id,file_url,format,lod_level) VALUES (1,1,'heritage/world.glb','glb',0)")
        self.sql("INSERT INTO scene_model_asset (scene_id,model_asset_id) VALUES (1,1)")
        data = self.payload()
        data['camera']['mode'] = 'path'
        data['camera_path_url'] = 'heritage/world.glb'
        response = self.client.put(self.url+'/studio', headers=self.admin, json=data)
        self.assertEqual(response.status_code, 422, response.text)
        self.assertIsNone(self.sql('SELECT camera_path_url FROM scene WHERE id=1')[0][0])
