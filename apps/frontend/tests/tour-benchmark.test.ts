import test from 'node:test';
import assert from 'node:assert/strict';
import { createTourBenchmark, markBenchmark, recordBenchmarkFrame } from '../features/tour/three/benchmark';

test('benchmark is opt-in, stable and bounded', () => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const fakeWindow = { location: { search: '' } };
  Object.defineProperty(globalThis, 'window', { value: fakeWindow, configurable: true });
  try {
    assert.equal(createTourBenchmark(), null);
    fakeWindow.location.search = '?benchmark=1';
    const state = createTourBenchmark();
    assert.ok(state);
    markBenchmark(state, 'model-ready');
    const original = state.marks['model-ready'];
    markBenchmark(state, 'model-ready');
    assert.equal(state.marks['model-ready'], original);
    const frame = { at: 100, cpuMs: 2, calls: 3, triangles: 4, pixelRatio: 1 };
    recordBenchmarkFrame(state, frame);
    assert.equal(state.frames.length, 0);
    state.capture = true;
    for (let index = 0; index < 20001; index++) recordBenchmarkFrame(state, frame);
    assert.equal(state.frames.length, 20000);
    assert.equal(state.droppedSamples, 1);
    assert.notEqual(createTourBenchmark(), state);
  } finally {
    if (previous) Object.defineProperty(globalThis, 'window', previous);
    else Reflect.deleteProperty(globalThis, 'window');
  }
});
