import assert from 'node:assert/strict';
import test from 'node:test';
import {
  computeHeritageKpis,
  INITIAL_MOCK_HERITAGES,
  parseVttToCues,
  reorderScenesList,
} from '../features/admin/content-adapter';
import { documentHref, libraryHref, uploadHref } from '../features/knowledge/folder-state';

test('parseVttToCues parses standard WebVTT cues and timestamps accurately', () => {
  const sampleVtt = `WEBVTT

1
00:00:01.500 --> 00:00:06.200
Chào mừng bạn đến với Khiêm Lăng.

2
00:06.500 --> 00:12.000
Đây là kiến trúc cung đình tiêu biểu thời Nguyễn.
`;
  const cues = parseVttToCues(sampleVtt);
  assert.equal(cues.length, 2);
  assert.equal(cues[0].start_sec, 1.5);
  assert.equal(cues[0].end_sec, 6.2);
  assert.equal(cues[0].text_vi, 'Chào mừng bạn đến với Khiêm Lăng.');
  assert.equal(cues[1].start_sec, 6.5);
  assert.equal(cues[1].end_sec, 12);
});

test('knowledge folder-state routes point to canonical /admin/documents paths', () => {
  assert.equal(libraryHref(), '/admin/documents');
  assert.equal(libraryHref('vietnam/central/'), '/admin/documents?prefix=vietnam%2Fcentral%2F');
  assert.equal(uploadHref('vietnam/central/'), '/admin/documents/upload?prefix=vietnam%2Fcentral%2F');
  assert.equal(
    documentHref('details', 'vietnam/central/doc.md'),
    '/admin/documents/details?key=vietnam%2Fcentral%2Fdoc.md',
  );
  assert.equal(
    documentHref('metadata', 'vietnam/central/doc.md'),
    '/admin/documents/metadata?key=vietnam%2Fcentral%2Fdoc.md',
  );
});

test('heritage KPIs and scene sequence helpers stay deterministic', () => {
  const kpis = computeHeritageKpis(INITIAL_MOCK_HERITAGES);
  assert.equal(kpis.total, 6);
  const reordered = reorderScenesList(
    [
      { id: 10, sequence: 0 },
      { id: 20, sequence: 1 },
      { id: 30, sequence: 2 },
    ],
    2,
    0,
  );
  assert.deepEqual(
    reordered.map(item => ({ id: item.id, sequence: item.sequence })),
    [
      { id: 30, sequence: 0 },
      { id: 10, sequence: 1 },
      { id: 20, sequence: 2 },
    ],
  );
});
