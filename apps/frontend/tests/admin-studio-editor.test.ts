import assert from 'node:assert/strict';
import test from 'node:test';
import type { StudioCameraConfig } from '../features/admin/content-adapter';
import { captureStudioPose, getStudioPose, sampleStudioCamera, studioCameraIssues, resolveStudioModel, resolveStudioWorld } from '../features/admin/studio/studio-editor';
import { TEST_TOUR } from '../features/tour/tour-data';

function camera(): StudioCameraConfig {
  return { mode: 'ab', duration_sec: 8, easing: 'linear', fov: 50,
    start_pos: { x: 0, y: 2, z: 10 }, start_target: { x: 0, y: 0, z: 0 },
    end_pos: { x: 8, y: 6, z: 2 }, end_target: { x: 0, y: 2, z: 0 }, loop: false, keyframes: [] };
}

test('capturing B preserves A, records up/FOV and does not mutate saved camera', () => {
  const saved = camera();
  const before = structuredClone(saved);
  const pose = { position: [4, 3, 2] as [number, number, number], target: [0, 1, 0] as [number, number, number],
    up: [0, 0, 1] as [number, number, number], fov: 65 };
  const updated = captureStudioPose(saved, 'end', pose);
  assert.deepEqual(getStudioPose(updated, 'end'), pose);
  assert.deepEqual(updated.start_pos, saved.start_pos);
  assert.deepEqual(saved, before);
});

test('absolute timeline seeks, clamps and uses per-endpoint FOV', () => {
  const config = { ...camera(), start_fov: 50, end_fov: 70 };
  assert.deepEqual(sampleStudioCamera(config, 2), {
    position: [2, 3, 8], target: [0, 0.5, 0], up: [0, 1, 0], fov: 55,
  });
  assert.deepEqual(sampleStudioCamera(config, -1), getStudioPose(config, 'start'));
  assert.deepEqual(sampleStudioCamera(config, 99), getStudioPose(config, 'end'));
  sampleStudioCamera(config, 6);
  assert.equal(sampleStudioCamera(config, 2)?.position[0], 2);
  assert.equal(sampleStudioCamera({ ...config, mode: 'path' }, 2), null);
});

test('easing matches the selected transition without changing captured endpoints', () => {
  assert.equal(sampleStudioCamera({ ...camera(), easing: 'easeInOut' }, 2)?.position[0], 0.5);
  assert.equal(sampleStudioCamera({ ...camera(), easing: 'smoothstep' }, 2)?.position[0], 1.25);
  assert.equal(sampleStudioCamera({ ...camera(), duration_sec: 0 }, 1), null);
});

test('invalid camera data disables preview and save with actionable errors', () => {
  assert.deepEqual(studioCameraIssues(camera()), []);
  assert.ok(studioCameraIssues({ ...camera(), end_pos: { x: 0, y: 2, z: 0 } }).some(s => s.includes('B')));
  assert.ok(studioCameraIssues({ ...camera(), duration_sec: Number.NaN }).length);
  assert.ok(studioCameraIssues({ ...camera(), start_up: { x: 0, y: 0, z: 0 } }).length);
  assert.ok(studioCameraIssues({ ...camera(), end_fov: 200 }).length);
  assert.ok(studioCameraIssues({ ...camera(), mode: 'path' }, null).length);
  assert.deepEqual(studioCameraIssues({ ...camera(), mode: 'path', start_pos: camera().start_target }, 'camera.glb'), []);
});

test('editor resolves the actual world and never treats a camera-only GLB as the world', () => {
  const content = structuredClone(TEST_TOUR);
  const scene = content.payload.scenes[0];
  scene.camera.path_url = 'models/path.glb';
  scene.models = [{ id: 1, file_url: 'models/path.glb', format: 'glb', lod_level: 0, compression: null, file_size_bytes: null }];
  content.payload.heritage.exterior_model_url = 'models/world.glb';
  assert.equal(resolveStudioModel(content, scene.id), 'models/world.glb');
  scene.use_interior_model = true;
  content.payload.heritage.interior_model_url = 'models/interior.glb';
  assert.equal(resolveStudioModel(content, scene.id), 'models/interior.glb');
  assert.equal(resolveStudioModel(content, 999999), null);
});

test('editor excludes an unsaved camera-path selection from world models', () => {
  const content = structuredClone(TEST_TOUR);
  const scene = content.payload.scenes[0];
  scene.camera.path_url = null;
  scene.models = [
    { id: 1, file_url: 'models/camera-path.glb', format: 'glb', lod_level: 0, compression: null, file_size_bytes: null },
    { id: 2, file_url: 'models/scene-world.glb', format: 'glb', lod_level: 1, compression: null, file_size_bytes: null },
  ];
  assert.equal(resolveStudioModel(content, scene.id, 'models/camera-path.glb'), 'models/scene-world.glb');
});

test('Studio response alone resolves the actual model without a preview or scene-list request', () => {
  const source = { exterior:'https://models.example.com/tour.glb', interior:'https://models.example.com/interior.glb',
    pathUrl:'https://models.example.com/path.glb', models:[
      { file_url:'https://models.example.com/path.glb', format:'glb', lod_level:0 },
      { file_url:'https://models.example.com/coarse.glb', format:'glb', lod_level:3 },
      { file_url:'https://models.example.com/world.glb', format:'glb', lod_level:0 },
    ] };
  assert.equal(resolveStudioWorld(source), 'https://models.example.com/world.glb');
  assert.equal(resolveStudioWorld({ ...source, models:[], useInterior:true }), source.interior);
  assert.equal(resolveStudioWorld({ ...source, models:[], useInterior:true, interior:null }), source.exterior);
  assert.equal(resolveStudioWorld({ models:[source.models[0]], pathUrl:source.pathUrl }), null);
});
