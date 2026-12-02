import asyncio
import unittest
from sqlalchemy import MetaData, JSON
from sqlalchemy.dialects.postgresql import JSONB
from apps.backend.api.admin import studio
from apps.backend.models.admin_scene_workspace import AdminSceneWorkspace
from apps.backend.models.interactive import Interactive
from apps.backend.models.interactive_highlight import InteractiveHighlight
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
            from apps.backend.db.base import Base
            metadata = MetaData()
            for name in ('scene','heritage','sky_preset'):
                Base.metadata.tables[name].to_metadata(metadata)
            selected=[]
            for model in (AdminSceneWorkspace,Interactive,InteractiveHighlight):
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
