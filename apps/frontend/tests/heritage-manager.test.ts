import assert from 'node:assert/strict';
import test from 'node:test';
import { blankHeritage, createHeritageFixtures, modelsReady, publishIssues, slugify, validateAsset } from '../features/admin-tours/heritage-data';

test('six isolated fixtures expose the publication and model states', () => {
  const records = createHeritageFixtures();
  assert.equal(records.length, 6);
  assert.equal(records.reduce((sum, item) => sum + item.scenes.length, 0), 25);
  assert.equal(records.filter(item => item.status === 'Published').length, 2);
  records[0].scenes[0].title = 'Changed';
  assert.notEqual(createHeritageFixtures()[0].scenes[0].title, 'Changed');
});
test('publish checklist requires metadata and ready assets', () => {
  assert.ok(publishIssues(blankHeritage()).length > 5);
  const ready = createHeritageFixtures()[1];
  assert.deepEqual(publishIssues(ready), []);
  ready.assets.card = { name: 'broken.png', size: 2, status: 'error' };
  assert.ok(publishIssues(ready).some(issue => issue.includes('Card image')));
  ready.lat = Number.NaN;
  ready.launchDate = '2026-02-31';
  assert.ok(publishIssues(ready).some(issue => issue.includes('coordinates')));
  assert.ok(publishIssues(ready).some(issue => issue.includes('launch date')));
});
test('model readiness requires both exterior and interior', () => {
  const records = createHeritageFixtures();
  assert.equal(modelsReady(records[0]), false);
  assert.equal(modelsReady(records[1]), true);
  assert.equal(records.filter(item => !modelsReady(item)).length, 3);
  records[1].assets.interior!.status = 'error';
  assert.equal(modelsReady(records[1]), false);
});
test('file checks reject unsupported types, empty files and oversized uploads', () => {
  assert.equal(validateAsset({ name: 'image.PNG', type: 'image/png', size: 100 }, 'card'), null);
  assert.match(validateAsset({ name: 'ambient.exe', type: 'application/octet-stream', size: 100 }, 'ambient')!, /Unsupported/);
  assert.match(validateAsset({ name: 'image.png', type: 'image/png', size: 11 * 1024 * 1024 }, 'card')!, /limit/);
  assert.match(validateAsset({ name: 'image.png', type: 'image/png', size: 0 }, 'card')!, /empty/);
  assert.match(validateAsset({ name: 'image.png', type: 'text/plain', size: 10 }, 'card')!, /content type/);
});
test('slug normalization supports accented heritage titles', () => {
  assert.equal(slugify('  Hoàng thành Huế  '), 'hoang-thanh-hue');
  assert.equal(slugify('Đà Nẵng / Heritage'), 'da-nang-heritage');
});
