import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildMediaAssetSlots,
  computeHeritageKpis,
  filterHeritages,
  formatVttTime,
  INITIAL_MOCK_HERITAGES,
  INITIAL_MOCK_SCENES,
  reorderScenesList,
  slugifyVietnamese,
  validateHeritageForPublish,
} from './content-adapter';

test('slugifyVietnamese strips Vietnamese diacritics and normalizes hyphens', () => {
  assert.equal(slugifyVietnamese('Hoàng thành Huế'), 'hoang-thanh-hue');
  assert.equal(slugifyVietnamese('Văn Miếu – Quốc Tử Giám'), 'van-mieu-quoc-tu-giam');
  assert.equal(slugifyVietnamese('Đình Độc Lập'), 'dinh-doc-lap');
});

test('computeHeritageKpis matches Figma sample KPI summary', () => {
  const kpis = computeHeritageKpis(INITIAL_MOCK_HERITAGES);
  assert.equal(kpis.total, 6);
  assert.equal(kpis.published, 2);
  assert.equal(kpis.totalScenes, 25);
  assert.equal(kpis.modelsNeedingAttention, 2);
});

test('filterHeritages filters by status, region, model3d, and search query', () => {
  const onlyDraft = filterHeritages(INITIAL_MOCK_HERITAGES, {
    status: 'draft',
    search: '',
    region: 'all',
    model3d: 'all',
  });
  assert.equal(onlyDraft.length, 3);

  const missingModel = filterHeritages(INITIAL_MOCK_HERITAGES, {
    status: 'all',
    search: '',
    region: 'all',
    model3d: 'attention',
  });
  assert.equal(missingModel.length, 2);

  const noResults = filterHeritages(INITIAL_MOCK_HERITAGES, {
    status: 'all',
    search: 'khong-ton-tai-xyz',
    region: 'all',
    model3d: 'all',
  });
  assert.equal(noResults.length, 0);
});

test('validateHeritageForPublish blocks publish when required fields or models are missing', () => {
  const ready = validateHeritageForPublish(INITIAL_MOCK_HERITAGES[0]);
  assert.equal(ready.canPublish, true);
  assert.equal(ready.missingItems.length, 0);

  const incomplete = validateHeritageForPublish(INITIAL_MOCK_HERITAGES[4]);
  assert.equal(incomplete.canPublish, false);
  assert.ok(incomplete.missingItems.some(msg => msg.includes('Exterior GLB')));
  assert.ok(incomplete.missingItems.some(msg => msg.includes('ngày ra mắt')));
});

test('buildMediaAssetSlots returns all 9 Figma asset slots', () => {
  const slots = buildMediaAssetSlots(INITIAL_MOCK_HERITAGES[0]);
  assert.equal(slots.length, 9);
  assert.equal(slots[0].code, 'CardImage');
  assert.equal(slots[8].code, 'InteriorGLB');
});

test('reorderScenesList updates sequence numbers cleanly', () => {
  const scenes = INITIAL_MOCK_SCENES[1];
  const reordered = reorderScenesList(scenes, 0, 2);
  assert.equal(reordered[2].id, scenes[0].id);
  assert.deepEqual(
    reordered.map(s => s.sequence),
    [0, 1, 2, 3, 4]
  );
});

test('formatVttTime formats seconds to MM:SS.d', () => {
  assert.equal(formatVttTime(0), '00:00.0');
  assert.equal(formatVttTime(65.4), '01:05.4');
});
