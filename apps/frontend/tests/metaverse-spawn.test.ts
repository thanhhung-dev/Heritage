import assert from "node:assert/strict";
import test from "node:test";
import { resolveMetaverseSpawn } from "../lib/metaverse-spawn";
import type { MetaverseConfig } from "../types/heritage";

test("each heritage uses its own camera coordinates", () => {
  const first: MetaverseConfig = { spawn: { position: [1, 2, 3], target: [1, 2, 2] }, highlights: [] };
  const second: MetaverseConfig = { spawn: { position: [20, 4, 10], target: [21, 4, 10] }, highlights: [] };
  assert.deepEqual(resolveMetaverseSpawn(first), first.spawn);
  assert.deepEqual(resolveMetaverseSpawn(second), second.spawn);
});

test("missing or invalid spawn never invents filename-based coordinates", () => {
  assert.equal(resolveMetaverseSpawn(undefined), null);
  assert.equal(resolveMetaverseSpawn(null), null);
  assert.equal(resolveMetaverseSpawn({ spawn: null, highlights: [] }), null);
  for (const value of [NaN, Infinity]) {
    assert.equal(resolveMetaverseSpawn({ spawn: { position: [value, 1, 2], target: [0, 0, 0] }, highlights: [] }), null);
  }
  assert.equal(resolveMetaverseSpawn({ spawn: { position: [1, 2, 3], target: [1, 2, 3] }, highlights: [] }), null);
});
