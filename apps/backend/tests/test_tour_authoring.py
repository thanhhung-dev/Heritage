"""Admin authoring journeys use isolated SQLite, never the configured database."""
from apps.backend.tests import test_admin_studio as fixtures


class TourAuthoringTests(fixtures.StudioTests):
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

    def test_public_content_roundtrip_and_unpublished_guard(self):
        from apps.backend.api import heritage
        from apps.backend.shared import security
        self.app.include_router(heritage.router, prefix='/api')
        self.app.dependency_overrides[heritage.get_db] = self.app.dependency_overrides[security.get_auth_db]
        saved = self.client.post(self.url + '/studio/import', headers=self.admin, json=self.draft())
        self.assertEqual(saved.status_code, 200, saved.text)
        self.assertEqual(self.client.get('/api/heritages/test-heritage/tour').status_code, 404)
        self.sql("UPDATE heritage SET publish_state='published', exterior_model_url='models/exterior.glb' WHERE id=1")
        for suffix in ('', '/tour'):
            response = self.client.get('/api/heritages/test-heritage' + suffix)
            self.assertEqual(response.status_code, 200, response.text)
            content = response.json()['payload'] if suffix else response.json()
            self.assertEqual(content['scenes'][0]['camera']['duration_sec'], 18)
            self.assertEqual(content['scenes'][0]['water']['waves'], 0.6)
            self.assertNotIn('color', content['scenes'][0]['water'])

    def test_failed_path_import_rolls_back_without_metadata_change(self):
        data = self.draft()
        data['draft']['useAB'] = False
        response = self.client.post(self.url + '/studio/import', headers=self.admin, json=data)
        self.assertEqual(response.status_code, 422, response.text)
        state = self.client.get(self.url + '/studio', headers=self.admin).json()
        self.assertEqual(state['scene']['title'], 'Scene')
        self.assertEqual(state['signature'], data['expected_signature'])
        self.assertEqual(self.sql('SELECT scene_id FROM admin_scene_workspace'), [])

    def test_legacy_draft_omits_water_and_preserves_hotspots(self):
        data = self.payload()
        data['hotspots'] = [dict(id=-1, scene_id=1, interactive_id=0, title='Keep me', category='history',
            popup_text='Existing content', artifact_key='', pin_pos={'x': 1, 'y': 2, 'z': 3},
            cam_pos={'x': 1, 'y': 2, 'z': 3}, cam_target={'x': 0, 'y': 0, 'z': 0},
            media_url='', audio_url='', sort_order=0, visible=True, signature='new')]
        self.assertEqual(self.client.put(self.url + '/studio', headers=self.admin, json=data).status_code, 200)
        draft = self.draft()
        self.assertEqual(self.client.post(self.url + '/studio/import', headers=self.admin, json=draft).status_code, 200)
        draft = self.draft()
        del draft['draft']['water']
        saved = self.client.post(self.url + '/studio/import', headers=self.admin, json=draft)
        self.assertEqual(saved.status_code, 200, saved.text)
        self.assertEqual(saved.json()['hotspots'][0]['title'], 'Keep me')
        self.assertIsNotNone(saved.json()['water'])

    def test_readiness_honors_model_source_and_rejects_degenerate_pose(self):
        self.sql("UPDATE heritage SET exterior_model_url='models/exterior.glb' WHERE id=1")
        self.assertEqual(self.client.post(self.url + '/studio/import', headers=self.admin, json=self.draft()).status_code, 200)
        workspace = self.client.get('/api/admin/heritages/1/workspace', headers=self.admin).json()
        self.assertTrue(workspace['readiness']['ready'])
        self.assertEqual(workspace['scenes'][0]['model_source'], 'exterior')
        self.sql('UPDATE scene SET use_interior_model=true WHERE id=1')
        report = self.client.get('/api/admin/heritages/1/readiness', headers=self.admin).json()
        self.assertTrue(any(issue['field'] == 'model' for issue in report['details']))
        self.sql("UPDATE scene SET cam_start_pos='[0,0,0]', cam_start_target='[0,0,0]' WHERE id=1")
        report = self.client.get('/api/admin/heritages/1/readiness', headers=self.admin).json()
        self.assertTrue(any(issue['field'] == 'camera' for issue in report['details']))

    def test_existing_public_tour_without_workspace_table(self):
        from apps.backend.api import heritage
        from apps.backend.shared import security
        self.app.include_router(heritage.router, prefix='/api')
        self.app.dependency_overrides[heritage.get_db] = self.app.dependency_overrides[security.get_auth_db]
        self.sql('DROP TABLE admin_scene_workspace')
        self.sql("UPDATE heritage SET publish_state='published' WHERE id=1")
        response = self.client.get('/api/heritages/test-heritage/tour')
        self.assertEqual(response.status_code, 200, response.text)
        self.assertIsNone(response.json()['payload']['scenes'][0]['water'])

    def test_openapi_includes_typed_workflow_contracts(self):
        spec = self.client.get('/openapi.json').json()
        self.assertIn('/api/admin/scenes/{scene_id}/studio/import', spec['paths'])
        self.assertIn('DraftImport', spec['components']['schemas'])
        self.assertIn('TourWorkspace', spec['components']['schemas'])

    def test_path_only_scene_import_preserves_path_and_null_poses(self):
        self.sql("INSERT INTO model_asset(id,heritage_id,file_url,format,lod_level) VALUES (1,1,'models/path.glb','glb',0)")
        self.sql("INSERT INTO scene_model_asset(scene_id,model_asset_id) VALUES (1,1)")
        self.sql("UPDATE scene SET camera_path_url='models/path.glb' WHERE id=1")
        data = self.draft()
        data['draft'].update(useAB=False, start=None, end=None)
        saved = self.client.post(self.url + '/studio/import', headers=self.admin, json=data)
        self.assertEqual(saved.status_code, 200, saved.text)
        self.assertEqual(saved.json()['scene']['camera_path_url'], 'models/path.glb')
        self.assertEqual(self.sql('SELECT cam_start_pos, cam_zoom_pos FROM scene WHERE id=1'), [(None, None)])

    def test_import_rolls_back_metadata_on_late_asset_error(self):
        from apps.backend.integrations.assets import configure_asset_policy
        import json
        self.assertEqual(self.client.put(self.url + '/studio', headers=self.admin, json=self.payload()).status_code, 200)
        settings = json.loads(self.sql('SELECT settings FROM admin_scene_workspace')[0][0])
        settings['environment']['hdri_url'] = 'https://outside.example/env.hdr'
        self.sql('UPDATE admin_scene_workspace SET settings=:settings', {'settings': json.dumps(settings)})
        configure_asset_policy('https://cdn.example', ('cdn.example',))
        data = self.draft()
        response = self.client.post(self.url + '/studio/import', headers=self.admin, json=data)
        self.assertEqual(response.status_code, 422, response.text)
        state = self.client.get(self.url + '/studio', headers=self.admin).json()
        self.assertEqual(state['scene']['title'], 'Scene')
        self.assertEqual(state['signature'], data['expected_signature'])

    def test_import_and_workspace_reject_regular_user(self):
        from apps.backend.shared import security
        headers = self.headers(security.create_access_token({'sub': '2', 'role': 'admin'}))
        self.assertEqual(self.client.post(self.url + '/studio/import', headers=headers, json=self.draft()).status_code, 403)
        self.assertEqual(self.client.get('/api/admin/heritages/1/workspace', headers=headers).status_code, 403)
