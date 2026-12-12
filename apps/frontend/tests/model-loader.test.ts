import assert from "node:assert/strict";
import test from "node:test";
import { isCompleteGlb } from "../features/tour/three/model-loader";

function glbWithBin(): ArrayBuffer {
  const total = 32;
  const buffer = new ArrayBuffer(total);
  const view = new DataView(buffer);
  view.setUint8(0, 0x67);
  view.setUint8(1, 0x6c);
  view.setUint8(2, 0x54);
  view.setUint8(3, 0x46);
  view.setUint32(8, total, true);
  view.setUint32(12, 0, true);
  view.setUint32(16, 0x4e4f534a, true);
  view.setUint32(20, total - 28, true);
  view.setUint32(24, 0x004e4942, true);
  return buffer;
}

test("a GLB without a BIN chunk is rejected before buffer.slice", () => {
  const complete = glbWithBin();
  assert.equal(isCompleteGlb(complete), true);
  assert.equal(isCompleteGlb(complete.slice(0, complete.byteLength - 1)), false);
  const poisoned = complete.slice(0);
  new Uint8Array(poisoned, 24, 4).set([0x1f, 0x8b, 0x08, 0x00]);
  assert.equal(isCompleteGlb(poisoned), false);
  assert.equal(isCompleteGlb(new ArrayBuffer(4)), false);
  const json = new TextEncoder().encode('{"asset":{"version":"2.0"}}');
  assert.equal(isCompleteGlb(json.buffer.slice(json.byteOffset, json.byteOffset + json.byteLength)), true);
});
