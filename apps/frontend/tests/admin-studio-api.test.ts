import assert from 'node:assert/strict';
import test from 'node:test';
import { createDefaultStudioBundle, loadStudioSceneBundle, saveStudioSceneBundle } from '../features/admin/content-adapter';
import { studioClient, type StudioState } from '../features/admin/heritages/studio-client';

test('Studio saves water and endpoint orientation while leaving unchanged audio untouched', async () => {
  const original = studioClient.save;
  let request: unknown;
  studioClient.save = async (_id, data) => { request = data; return { signature: 'new' } as StudioState; };
  try {
    const bundle = createDefaultStudioBundle(1);
    bundle.studio_signature = 'old';
    bundle.water = { position: [0, -2, 0], size: [100, 200], waves: 0, foam: 0 };
    bundle.camera.end_fov = 63;
    bundle.camera.end_up = { x: 0, y: 0, z: 1 };
    const result = await saveStudioSceneBundle(1, bundle, { includeAudio: false });
    assert.equal(result.signature, 'new');
    assert.ok(request && typeof request === 'object');
    assert.ok(!('audio' in request));
    assert.deepEqual('water' in request && request.water, bundle.water);
    assert.deepEqual('camera' in request && request.camera, bundle.camera);
    bundle.water = null;
    await saveStudioSceneBundle(1, bundle, { includeAudio: false });
    assert.equal((request as { water: unknown }).water, null);
    delete bundle.water;
    await saveStudioSceneBundle(1, bundle, { includeAudio: false });
    assert.ok(!('water' in (request as object)));
  } finally { studioClient.save = original; }
});

test('Studio retains the atomic audio payload when audio is edited', async () => {
  const original = studioClient.save;
  let request: unknown;
  studioClient.save = async (_id, data) => { request = data; return { signature: 'new' } as StudioState; };
  try {
    const bundle = createDefaultStudioBundle(1);
    bundle.studio_signature = 'old';
    bundle.audio_signature = 'audio-version';
    await saveStudioSceneBundle(1, bundle, { includeAudio: true });
    assert.ok(request && typeof request === 'object' && 'audio' in request);
    assert.equal((request.audio as { expected_signature: string }).expected_signature, 'audio-version');
    delete bundle.studio_signature;
    await assert.rejects(saveStudioSceneBundle(1, bundle, { includeAudio: false }), /Reload/);
  } finally { studioClient.save = original; }
});

test('Studio loading preserves explicit water off and loaded water without fixture substitution', async () => {
  const original = studioClient.get;
  const state = {
    scene: { id: 1, heritage_id: 1, sequence: 0, title: 'Scene', description: '', instant_move: false, camera_path_url: null },
    heritage: { id: 1, slug: 'test', title: 'Test', publish_state: 'draft', updated_at: '',
      exterior_model_url: 'world.glb', interior_model_url: null },
    ...createDefaultStudioBundle(1), signature: 'version',
    audio: { tracks: [], voices: [], signature: 'audio-version' }, models: [],
    water: { position: [0, 0, 0], size: [100, 100] },
  } as unknown as StudioState;
  studioClient.get = async () => state;
  try {
    assert.deepEqual((await loadStudioSceneBundle(1)).bundle.water, state.water);
    state.water = null;
    assert.equal((await loadStudioSceneBundle(1)).bundle.water, null);
    studioClient.get = async () => { throw new Error('API offline'); };
    await assert.rejects(loadStudioSceneBundle(1), /API offline/);
  } finally { studioClient.get = original; }
});
