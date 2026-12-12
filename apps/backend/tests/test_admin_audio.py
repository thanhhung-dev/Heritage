import asyncio
import unittest
from sqlalchemy import Integer, MetaData
from apps.backend.api.admin import audio
from apps.backend.data.models.voice import Voice
from apps.backend.data.models.heritage_voice import HeritageVoice
from apps.backend.data.models.voice_clip import VoiceClip
from apps.backend.tests import test_admin_heritages as fixtures

class AudioTests(unittest.TestCase):
    setUpClass = classmethod(fixtures.HeritageTests.setUpClass.__func__)
    create_database = fixtures.HeritageTests.create_database
    sql = fixtures.HeritageTests.sql
    login = fixtures.HeritageTests.login
    headers = staticmethod(fixtures.HeritageTests.headers)
    create = fixtures.HeritageTests.create
    def setUp(self):
        fixtures.HeritageTests.setUp(self)
        async def tables():
            metadata = MetaData()
            for name in ('heritage', 'scene'):
                from apps.backend.data.db.base import Base
                Base.metadata.tables[name].to_metadata(metadata)
            for model in (Voice, HeritageVoice, VoiceClip):
                table = model.__table__.to_metadata(metadata)
                if 'id' in table.c: table.c.id.type = Integer()
            async with self.engine.begin() as connection:
                await connection.run_sync(lambda conn: metadata.create_all(conn, tables=[metadata.tables[n] for n in ('voice', 'heritage_voice', 'voice_clip')]))
        asyncio.run(tables())
        self.app.include_router(audio.router)
        heritage = self.create().json()
        self.sql("INSERT INTO scene (id,heritage_id,sequence,title,instant_move) VALUES (1,:id,0,'Scene',false)", {'id': heritage['id']})
        self.url = '/api/admin/scenes/1'

    def test_atomic_tracks_stale_signature_and_narrator_ownership(self):
        narrator = self.client.post(self.url+'/narrators', headers=self.admin, json={'name':'Narrator'})
        self.assertEqual(narrator.status_code, 201, narrator.text)
        state = self.client.get(self.url+'/audio', headers=self.admin).json()
        payload = {'expected_signature': state['signature'], 'tracks':[{'voice_id':narrator.json()['id'], 'bubble_text':'Real text'}]}
        saved = self.client.put(self.url+'/audio', headers=self.admin, json=payload)
        self.assertEqual(saved.status_code, 200, saved.text)
        self.assertEqual(saved.json()['tracks'][0]['bubble_text'], 'Real text')
        self.assertEqual(self.client.put(self.url+'/audio', headers=self.admin, json=payload).status_code,409)
        invalid = {'expected_signature':saved.json()['signature'], 'tracks':[{'voice_id':999}]}
        self.assertEqual(self.client.put(self.url+'/audio', headers=self.admin,json=invalid).status_code,422)
        self.assertEqual(len(self.client.get(self.url+'/audio',headers=self.admin).json()['tracks']),1)
        deleted = self.client.put(self.url+'/audio',headers=self.admin,json={'expected_signature':saved.json()['signature'],'tracks':[]})
        self.assertEqual(deleted.status_code,200,deleted.text)
        self.assertEqual(deleted.json()['tracks'],[])

    def test_vtt_is_stored_without_object_storage(self):
        narrator = self.client.post(self.url+'/narrators', headers=self.admin, json={'name':'Narrator'})
        state = self.client.get(self.url+'/audio', headers=self.admin).json()
        vtt = 'WEBVTT\n\n1\n00:00:01.000 --> 00:00:02.000\nDi sản\n'
        saved = self.client.put(self.url+'/audio', headers=self.admin, json={
            'expected_signature': state['signature'],
            'tracks': [{'voice_id': narrator.json()['id'], 'vtt_content': vtt}],
        })
        self.assertEqual(saved.status_code, 200, saved.text)
        self.assertIn('Di sản', saved.json()['tracks'][0]['captions_vtt'])
        reloaded = self.client.get(self.url+'/audio', headers=self.admin).json()
        self.assertIn('Di sản', reloaded['tracks'][0]['captions_vtt'])

    def test_audio_requires_admin_and_valid_scene(self):
        self.assertIn(self.client.get(self.url+'/audio').status_code,(401,403))
        self.assertEqual(self.client.get('/api/admin/scenes/999/audio',headers=self.admin).status_code,404)
