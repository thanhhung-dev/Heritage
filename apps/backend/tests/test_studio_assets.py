import io
import struct
import unittest
from unittest.mock import patch
from fastapi import HTTPException
from apps.backend.services.studio_assets import StudioAssetStore, studio_key


class StudioAssetTests(unittest.TestCase):
    def test_inspection_reads_only_bounded_metadata_with_one_etag(self):
        import json
        document = json.dumps(dict(asset={'version':'2.0'}, meshes=[{}])).encode()
        data = b'glTF'+struct.pack('<II',2,20+len(document))+struct.pack('<II',len(document),0x4E4F534A)+document
        calls = []
        class Storage:
            bucket = 'heritage'
            def call(self, method, **options):
                calls.append(method)
                if method == 'head_object': return dict(ContentLength=len(data), ETag='"one"')
                self_range = options['Range'].removeprefix('bytes=').split('-')
                assert options['IfMatch'] == '"one"'
                return {'Body':io.BytesIO(data[int(self_range[0]):int(self_range[1])+1])}
        with patch.dict('os.environ', {'R2_HERITAGE_PUBLIC_BASE_URL':'https://models.example.com'}):
            inspection = StudioAssetStore(Storage()).inspect('storage/world.glb')
        self.assertEqual(inspection['mesh_count'], 1)
        self.assertFalse(inspection['camera_path_eligible'])
        self.assertEqual(calls, ['head_object','get_object','get_object','get_object'])

    def test_listing_and_verification_are_read_only_and_keep_exact_keys(self):
        calls = []
        class Storage:
            bucket = 'heritage'
            def call(self, method, **options):
                calls.append(method)
                if method == 'list_objects_v2':
                    return dict(CommonPrefixes=[{'Prefix':'storage/hue/'}], Contents=[{'Key':'storage/model.glb','Size':120}, {'Key':'storage/notes.txt','Size':5}])
                if method == 'head_object':
                    return dict(ContentLength=120, ETag='"version"')
                if method == 'get_object':
                    assert options['IfMatch'] == '"version"'
                    return {'Body':io.BytesIO(b'glTF'+struct.pack('<II', 2, 120))}
                raise AssertionError('Studio model selection must not write to R2')
        store = StudioAssetStore(Storage())
        self.assertEqual(store.list('storage/')['files'][0]['key'], 'storage/model.glb')
        with patch.dict('os.environ', {'R2_HERITAGE_PUBLIC_BASE_URL':'https://models.example.com'}):
            model = store.verify_model('storage/model.glb')
        self.assertEqual(model['file_url'], 'https://models.example.com/storage/model.glb')
        self.assertEqual(calls, ['list_objects_v2','head_object','get_object'])

    def test_invalid_keys_fail_before_any_storage_request(self):
        for key in ['../model.glb','/model.glb','a/../model.glb','a//model.glb','a\\model.glb','a\x00.glb']:
            with self.assertRaises(HTTPException):
                studio_key(key)
        self.assertEqual(studio_key('', folder=True), '')
        with self.assertRaises(HTTPException):
            studio_key('folder', folder=True)

    def test_corrupt_or_changed_glb_bytes_are_rejected_and_streams_close(self):
        streams = []
        class Storage:
            bucket = 'heritage'
            def call(self, method, **options):
                if method == 'head_object': return dict(ContentLength=120, ETag='"version"')
                stream = io.BytesIO(b'not-a-model!'); streams.append(stream); return {'Body':stream}
        with self.assertRaises(HTTPException) as error:
            StudioAssetStore(Storage()).verify_model('storage/model.glb')
        self.assertEqual(error.exception.status_code, 422)
        self.assertTrue(streams[0].closed)
