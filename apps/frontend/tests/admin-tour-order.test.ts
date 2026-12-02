import assert from 'node:assert/strict';
import test from 'node:test';
import { INITIAL_SCENES, reorderScenes, createMockScenes, validateScene } from '../features/admin-tours/mock-scenes';

test('overview cannot move or become a drop target', () => {
  assert.equal(reorderScenes(INITIAL_SCENES, 'scene-0', 'scene-2'), INITIAL_SCENES);
  assert.equal(reorderScenes(INITIAL_SCENES, 'scene-2', 'scene-0'), INITIAL_SCENES);
});

test('moving a scene preserves every scene and the original input', () => {
  const result = reorderScenes(INITIAL_SCENES, 'scene-4', 'scene-1');
  assert.deepEqual(result.map(scene => scene.id), ['scene-0', 'scene-4', 'scene-1', 'scene-2', 'scene-3']);
  assert.equal(INITIAL_SCENES[1].id, 'scene-1');
  assert.equal(reorderScenes(INITIAL_SCENES, 'missing', 'scene-1'), INITIAL_SCENES);
});

test('tour fixtures are isolated and a new tour starts empty', () => {
  const a = createMockScenes('hue');
  const b = createMockScenes('hue');
  a[1].questions.push('New question');
  assert.notDeepEqual(a[1].questions, b[1].questions);
  assert.deepEqual(createMockScenes('new-tour'), []);
  assert.notEqual(createMockScenes('hoi-an')[1].title, b[1].title);
});

test('validation accepts unchanged slug and rejects duplicates and invalid values', () => {
  const scene = INITIAL_SCENES[1];
  assert.equal(validateScene(scene, INITIAL_SCENES, scene.id), null);
  assert.match(validateScene(scene, INITIAL_SCENES)!, /already used/);
  assert.match(validateScene({ ...scene, slug: 'Invalid Slug' }, INITIAL_SCENES)!, /lowercase/);
  assert.match(validateScene({ ...scene, title: '  ' }, INITIAL_SCENES)!, /scene name/);
  assert.match(validateScene({ ...scene, duration: 0 }, INITIAL_SCENES, scene.id)!, /duration/);
});
