import assert from 'node:assert/strict';
import test from 'node:test';
import { createDefaultStudioBundle } from '../features/admin/content-adapter';
import { appendStudioKeyframe, captureStudioKeyframe, toKeyframeMotion, updateStudioKeyframe } from '../features/admin/studio/studio-keyframes';
import { sampleStudioCamera, studioCameraIssues } from '../features/admin/studio/studio-editor';
import { StudioHistory } from '../features/admin/studio/studio-history';
import { studioDraftIssues } from '../features/admin/studio/studio-validation';
import { moveStudioStoryScene } from '../features/admin/studio/studio-story';
import { createAuthoredCameraPath } from '../features/tour/three/authored-camera-path';
import type { StudioStoryboard } from '../types/studio';

test('captured keyframes preserve identity and timing while sampling matches the published runtime', () => {
  const bundle = createDefaultStudioBundle(1), original = toKeyframeMotion(bundle.camera);
  const pose = { position:[20, 5, 10] as [number, number, number], target:[0, 1, 0] as [number, number, number], up:[0, 1, 0] as [number, number, number], fov:68 };
  const added = appendStudioKeyframe(original, pose), id = added.keyframes.at(-1)!.id;
  assert.equal(added.keyframes.length, original.keyframes.length + 1);
  assert.equal(added.keyframes.at(-1)?.fov, 68);
  const updated = captureStudioKeyframe(added, id, { ...pose, fov:72 });
  assert.equal(updated.keyframes.at(-1)?.time_sec, added.keyframes.at(-1)?.time_sec);
  assert.equal(added.keyframes.at(-1)?.fov, 68, 'History snapshots must not be mutated');
  assert.deepEqual(studioCameraIssues(updated), []);
  const runtime = createAuthoredCameraPath(updated)!;
  for (const time of [0, 1, 3, 8, updated.duration_sec]) {
    assert.deepEqual(sampleStudioCamera(updated, time)?.position, runtime.sample(time)!.position.toArray());
    assert.equal(sampleStudioCamera(updated, time)?.fov, runtime.sample(time)!.fov);
  }
  const bad = updateStudioKeyframe(updated, id, { time_sec:updated.keyframes[0].time_sec });
  assert.ok(studioCameraIssues(bad).some(message => message.includes('Thời điểm')));
});

test('story reordering cannot move overview and retains the complete expected server order', () => {
  const board = { scenes:[{ id:10, sequence:-1 }, { id:30, sequence:1 }, { id:50, sequence:9 }] } as StudioStoryboard;
  assert.deepEqual(moveStudioStoryScene(board, 50, -1), { expected_scene_ids:[30, 50], scene_ids:[50, 30] });
  assert.equal(moveStudioStoryScene(board, 10, 1), null);
  assert.equal(moveStudioStoryScene(board, 30, -1), null);
  assert.deepEqual(board.scenes.map(scene => scene.id), [10, 30, 50]);
});

test('bounded draft history preserves saved objects and discards redo after a new edit', () => {
  const history = new StudioHistory<{ title:string }>(2);
  history.record({ title:'a' }); history.record({ title:'b' }); history.record({ title:'c' });
  assert.deepEqual(history.undo({ title:'d' }), { title:'c' });
  assert.deepEqual(history.redo({ title:'c' }), { title:'d' });
  history.undo({ title:'d' }); history.record({ title:'new branch' }); assert.equal(history.canRedo, false);
  history.reset(); assert.equal(history.canUndo, false);
});

test('invalid narratives, environment and explore bounds prevent a misleading successful save', () => {
  const bundle = createDefaultStudioBundle(1);
  bundle.narrative = { title:' ', description:'', use_interior_model:false, use_ambient_audio_alt:false };
  bundle.environment.sky_preset = 'custom_hdri'; bundle.environment.hdri_url = '';
  bundle.exploreArea.enabled = true; bundle.exploreArea.min_distance = 20; bundle.exploreArea.max_distance = 2;
  const errors = studioDraftIssues(bundle);
  assert.ok(errors.some(message => message.includes('Tên') || message.includes('tên')));
  assert.ok(errors.some(message => message.includes('HDRI')));
  assert.ok(errors.some(message => message.includes('khám phá')));
});
