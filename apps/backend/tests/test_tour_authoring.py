"""Admin authoring journeys use isolated SQLite, never the configured database."""
from apps.backend.tests.test_admin_studio import StudioTests


class TourAuthoringTests(StudioTests):
    def setUp(self):
        super().setUp()
        from apps.backend.api.admin.studio import content_router
        self.app.include_router(content_router)

    def draft(self):
        state = self.client.get(self.url + '/studio', headers=self.admin).json()
        return {'expected_signature': state['signature'], 'draft': {
            'version': 1, 'heritageSlug': 'test-heritage', 'sceneId': 1, 'sceneKey': 's1',
            'title': 'Authored scene', 'description': 'Saved without SQL',
            'start': {'position': [1, 2, 3], 'target': [0, 0, 0], 'up': [0, 1, 0], 'fov': 55},
            'end': {'position': [4, 5, 6], 'target': [0, 0, 0], 'up': [0, 0, 1], 'fov': 65},
            'durationSeconds': 18, 'useAB': True,
            'water': {'position': [0, 0, 0], 'size': [100, 200], 'effect': 'fft', 'seaState': 'river', 'waves': 0.6},
        }}

    def test_import_roundtrip_preview_and_stale_guard(self):
        data = self.draft()
        saved = self.client.post(self.url + '/studio/import', headers=self.admin, json=data)
        self.assertEqual(saved.status_code, 200, saved.text)
        state = saved.json()
        self.assertEqual(state['scene']['title'], 'Authored scene')
        self.assertEqual(state['camera']['duration_sec'], 18)
        self.assertEqual(state['water']['size'], [100, 200])
        preview = self.client.get(self.url + '/preview', headers=self.admin)
        self.assertEqual(preview.status_code, 200, preview.text)
        scene = preview.json()['payload']['scenes'][0]
        self.assertEqual(scene['water'], state['water'])
        self.assertEqual(scene['camera']['duration_sec'], 18)
        self.assertEqual(scene['camera']['start_fov'], 55)
        self.assertEqual(scene['camera']['end_fov'], 65)
        self.assertEqual(scene['camera']['end_up'], {'x': 0, 'y': 0, 'z': 1})
        self.assertEqual(self.client.post(self.url + '/studio/import', headers=self.admin, json=data).status_code, 409)
        self.assertEqual(self.client.get(self.url + '/studio', headers=self.admin).json()['signature'], state['signature'])

    def test_import_checks_identity_and_preserves_other_settings(self):
        payload = self.payload()
        payload['exploreArea']['enabled'] = True
        self.assertEqual(self.client.put(self.url + '/studio', headers=self.admin, json=payload).status_code, 200)
        for field, value in [('heritageSlug', 'other'), ('sceneId', 999), ('sceneKey', 's9')]:
            data = self.draft()
            data['draft'][field] = value
            response = self.client.post(self.url + '/studio/import', headers=self.admin, json=data)
            self.assertEqual(response.status_code, 422, response.text)
        data = self.draft()
        self.assertEqual(self.client.post(self.url + '/studio/import', headers=self.admin, json=data).status_code, 200)
        self.assertTrue(self.client.get(self.url + '/studio', headers=self.admin).json()['exploreArea']['enabled'])
        self.assertEqual(len(self.sql('SELECT id FROM sky_preset')), 1)

    def test_water_omission_preserves_and_null_clears(self):
        data = self.draft()
        self.assertEqual(self.client.post(self.url + '/studio/import', headers=self.admin, json=data).status_code, 200)
        payload = self.payload()
        saved = self.client.put(self.url + '/studio', headers=self.admin, json=payload)
        self.assertEqual(saved.status_code, 200, saved.text)
        self.assertIsNotNone(saved.json()['water'])
        payload = self.payload()
        payload['water'] = None
        saved = self.client.put(self.url + '/studio', headers=self.admin, json=payload)
        self.assertEqual(saved.status_code, 200, saved.text)
        self.assertIsNone(saved.json()['water'])
        self.assertIsNone(self.client.get(self.url + '/preview', headers=self.admin).json()['payload']['scenes'][0]['water'])

    def test_invalid_drafts_do_not_write(self):
        for field, value in [('start', None), ('durationSeconds', 0), ('water', {'position': [0, 0, 0], 'size': [-1, 20]}),
                             ('start', {'position': [1, 2, 3], 'target': [1, 2, 3], 'up': [0, 1, 0], 'fov': 55})]:
            data = self.draft()
            data['draft'][field] = value
            response = self.client.post(self.url + '/studio/import', headers=self.admin, json=data)
            self.assertEqual(response.status_code, 422, response.text)
        self.assertEqual(self.sql('SELECT scene_id FROM admin_scene_workspace'), [])
        self.assertIn(self.client.post(self.url + '/studio/import', json=self.draft()).status_code, (401, 403))
        self.assertEqual(self.client.post('/api/admin/scenes/999/studio/import', headers=self.admin, json=self.draft()).status_code, 404)

    def test_workspace_summary_and_structured_readiness(self):
        response = self.client.get('/api/admin/heritages/1/workspace', headers=self.admin)
        self.assertEqual(response.status_code, 200, response.text)
        report = response.json()
        self.assertFalse(report['readiness']['ready'])
        issues = report['readiness']['details']
        self.assertTrue(any(i['scene_id'] == 1 and i['field'] == 'camera' for i in issues))
        self.assertEqual(report['scenes'][0]['id'], 1)
        self.assertEqual(report['scenes'][0]['model_source'], 'missing')
        self.assertEqual(report['edit_visibility'], 'immediate')
        self.assertIn('no-store', response.headers['cache-control'])
        self.assertIn(self.client.get('/api/admin/heritages/1/workspace').status_code, (401, 403))
        self.assertEqual(self.client.get('/api/admin/heritages/999/workspace', headers=self.admin).status_code, 404)
