import test from 'node:test';
import assert from 'node:assert/strict';
import { options, stopReason } from '../scripts/fe-browser-load.mjs';
import { escapeHtml, outcome, metricSummary, renderDashboard, timelineSvg } from '../scripts/fe-dashboard.mjs';

test('requires explicit origin and fresh output; defaults to one browser session', () => {
  const config = options(['--origin', 'https://fe.example', '--output', '/tmp/fe-load']);
  assert.equal(config.max, 1);
  assert.deepEqual(config.stages, [1]);
  assert.deepEqual(options(['--origin', 'https://fe.example', '--output', '/tmp/test', '--max', '1000']).stages, [1, 10, 50, 100, 250, 500, 750, 1000]);
  for (const url of ['https://user:secret@fe.example', 'https://fe.example/path', 'https://fe.example?token=secret', 'http://fe.example', 'file:///tmp']) {
    assert.throws(() => options(['--origin', url, '--output', '/tmp/test']));
  }
  for (const n of ['0', '1001', 'NaN', '1.5']) assert.throws(() => options(['--origin', 'https://fe.example', '--output', '/tmp/test', '--max', n]));
  assert.throws(() => options(['--origin', 'https://fe.example']));
  assert.throws(() => options(['--origin', 'https://fe.example', '--output', '/tmp/t', '--unknown', 'x']));
});

test('detects saturation and rolling failure rate without treating a small sample as capacity evidence', () => {
  const point = { elapsedSec: 10, cpuPercent: 10, freeMemoryPercent: 50, lagMs: 5, completed: 1, failed: 1 };
  assert.equal(stopReason([point], 10), null);
  assert.equal(stopReason([{ ...point, cpuPercent: 99 }], 10), 'generator_saturated');
  assert.equal(stopReason([{ ...point, freeMemoryPercent: 5 }], 10), 'generator_saturated');
  assert.equal(stopReason([{ ...point, lagMs: 2001 }], 10), 'generator_saturated');
  const start = { ...point, elapsedSec: 1, completed: 0, failed: 0 };
  assert.equal(stopReason([start, { ...point, completed: 19, failed: 1 }], 10), 'journey_failure_threshold');
  assert.equal(stopReason([start, { ...point, completed: 9, failed: 1 }], 10), null);
});

test('dashboard never infers 1000 sessions from a configured target or partial run', () => {
  assert.equal(outcome(), 'Chưa chạy');
  const report = { status: 'incomplete', reason: 'generator_saturated', stages: [{ target: 1000, minLive: 10 }] };
  assert.match(outcome(report), /Chưa hoàn tất/);
  report.status = 'complete';
  assert.match(outcome(report), /thiếu bằng chứng/);
  report.stages[0].complete = true;
  assert.match(outcome(report), /chưa đạt 1.000/);
  report.stages[0].minLive = 1000;
  assert.match(outcome(report), /Đã giữ 1.000/);
  report.httpErrors = 1;
  assert.match(outcome(report), /có lỗi/);
});

test('unrun report, escaping, missing samples and chart scale preserve evidence', () => {
  assert.match(renderDashboard(), /Chưa chạy/);
  assert.equal(escapeHtml('<script>"&'), '&lt;script&gt;&quot;&amp;');
  assert.deepEqual(metricSummary([]), { count: 0, p50: null, p95: null, p99: null });
  assert.deepEqual(metricSummary([300, 100, 200]), { count: 3, p50: 200, p95: 300, p99: 300 });
  const svg = timelineSvg([{ elapsedSec: 0, target: 1000, live: 0 }, { elapsedSec: 10, target: 1000, live: 10 }]);
  assert.match(svg, /55.0,205.0 755.0,203.3/);
});
