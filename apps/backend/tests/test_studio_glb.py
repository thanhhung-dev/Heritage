import unittest
from apps.backend.services.studio_glb import inspect_document


class StudioGlbTests(unittest.TestCase):
    def document(self):
        return dict(asset={'version':'2.0'}, nodes=[{'children':[1]}, {'camera':0}], cameras=[{'type':'perspective'}],
            accessors=[{'max':[24]}], animations=[{'name':'CameraFly', 'channels':[{'target':{'node':0,'path':'rotation'}}], 'samplers':[{'input':0}]}])

    def test_parent_animation_and_duration_are_detected(self):
        result = inspect_document(self.document())
        self.assertTrue(result['camera_path_eligible'])
        self.assertEqual(result['duration_sec'], 24)

    def test_static_camera_or_unrelated_mesh_motion_is_not_a_path(self):
        document = self.document()
        document['animations'][0]['channels'][0]['target']['node'] = 9
        self.assertFalse(inspect_document(document)['camera_path_eligible'])
        document['animations'] = []
        self.assertIsNone(inspect_document(document)['duration_sec'])

    def test_named_clip_selection_and_cycles_terminate(self):
        document = self.document()
        document['nodes'][1]['children'] = [0]
        document['animations'].append({'name':'LongMesh', 'channels':[], 'samplers':[]})
        self.assertEqual(inspect_document(document)['clip_name'], 'CameraFly')

    def test_invalid_arrays_and_version_rejected(self):
        for document in [[], {'asset':{'version':'1.0'}}, {'asset':{'version':'2.0'}, 'nodes':{}}]:
            with self.assertRaises(ValueError): inspect_document(document)
