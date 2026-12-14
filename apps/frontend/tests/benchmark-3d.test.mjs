import test from 'node:test';
import assert from 'node:assert/strict';
import { hasAssetFailures, summarizeFrames, publicUrl, toCsv } from '../scripts/benchmark-3d-utils.mjs';

test('render intervals retain stalls and only count renders in the capture window', () => {
  const frame = at => ({ at, cpuMs: 2, calls: 4, triangles: 10, pixelRatio: at < 50 ? 1.5 : 0.8 });
  const result = summarizeFrames([0, 10, 26, 226, 999].map(frame), 10, 230);
  assert.equal(result.renderedFrames, 3);
  assert.equal(result.frameIntervalP95Ms, 200);
  assert.equal(result.gapsOver100Ms, 1);
  assert.equal(result.renderedFps, 3000 / 220);
  assert.equal(result.pixelRatioMin, 0.8);
  assert.equal(result.pixelRatioMax, 1.5);
});

test('no renders produce missing percentiles', () => {
  const result = summarizeFrames([], 0, 1000);
  assert.equal(result.renderedFps, 0);
  assert.equal(result.frameIntervalP99Ms, null);
  assert.equal(result.pixelRatioMin, null);
});

test('exported resource names omit signed credentials', () => {
  assert.equal(publicUrl('https://cdn.example/model.glb?token=secret#key'), 'https://cdn.example/model.glb');
  assert.ok(toCsv([{ scene: 'hello,world' }]).includes('"hello,world"'));
});

test('aborted assets need a completed successful retry; real errors still fail', () => {
  const aborted = { url: 'model.glb', status: null, error: 'net::ERR_ABORTED', durationMs: null };
  const complete = { url: 'model.glb', status: 200, error: null, durationMs: 100 };
  assert.equal(hasAssetFailures([aborted]), true);
  assert.equal(hasAssetFailures([aborted, complete]), false);
  assert.equal(hasAssetFailures([aborted, { ...complete, durationMs: null }]), true);
  assert.equal(hasAssetFailures([{ ...aborted, error: 'net::ERR_FAILED' }, complete]), true);
  assert.equal(hasAssetFailures([{ ...complete, status: 404 }]), true);
});
