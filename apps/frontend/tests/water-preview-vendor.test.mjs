import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import { Water, PRESETS, createOceanFloor } from "../features/water-preview/vendor/threejs-water-free/src/index.js";

const root = new URL("../features/water-preview/vendor/threejs-water-free/", import.meta.url);

test("vendored Water Free source matches upstream snapshot and preserves its license", () => {
  const hashes = JSON.parse(readFileSync(new URL("SOURCE-SHA256.json", root), "utf8"));
  for (const [path, hash] of Object.entries(hashes)) {
    assert.equal(createHash("sha256").update(readFileSync(new URL(path, root))).digest("hex"), hash, path);
  }
  assert.match(readFileSync(new URL("LICENSE", root), "utf8"), /MIT License/);
});

test("original Water Free builds with installed Three.js and releases its GPU resources", () => {
  const preset = structuredClone(PRESETS.calm);
  const water = new Water({ preset, quality: { simSize: 32, segments: 16, detail: 0, sparkle: 0, refraction: false, foamDetail: false, clouds: false }, extent: 300 });
  const floor = createOceanFloor({ size: 100, segments: 8, timeNode: water.timeNode, preset: preset.floor });
  try {
    water.update(0.5);
    assert.equal(water.ocean.cascades.length, 2);
    assert.ok(water.ocean.cascades.every((cascade) => cascade.size === 32));
    assert.ok(Number.isFinite(water.getHeight(10, 10)));
    assert.equal(water.object.children.length, 2);
    assert.equal(floor.geometry.attributes.position.count, 81);
    let releases = 0;
    water.geometry.addEventListener("dispose", () => releases++);
    water.material.addEventListener("dispose", () => releases++);
    water.ocean.displacementTextures.forEach((texture) => texture.addEventListener("dispose", () => releases++));
    water.dispose();
    assert.equal(releases, 4);
    assert.equal(water.object.children.length, 0);
  } finally {
    if (water.object.children.length) water.dispose();
    floor.geometry.dispose();
    floor.material.dispose();
  }
});

test("three-times storm waves stay finite and have more energy than the calm preset", () => {
  const quality = { simSize: 32, segments: 16, detail: 0, sparkle: 0, refraction: false, foamDetail: false, clouds: false };
  const stormPreset = structuredClone(PRESETS.storm);
  stormPreset.ocean.cascades.forEach((cascade) => { cascade.waveHeight *= 3; });
  stormPreset.ocean.gerstner.forEach((wave) => { wave.amplitude *= 3; });
  const calm = new Water({ preset: PRESETS.calm, quality, extent: 300 });
  const storm = new Water({ preset: stormPreset, quality, extent: 300 });
  try {
    calm.update(0);
    storm.update(0);
    const rms = (water) => {
      const field = water.ocean.cascades[0].displacement;
      let sum = 0;
      for (let i = 1; i < field.length; i += 4) sum += field[i] * field[i];
      return Math.sqrt(sum / (field.length / 4));
    };
    assert.ok(rms(storm) > rms(calm) * 10);
    storm.update(3.5);
    assert.ok(storm.ocean.cascades.every((cascade) => cascade.displacement.every(Number.isFinite)));
    assert.ok(Number.isFinite(storm.getHeight(10, 20)));
  } finally { calm.dispose(); storm.dispose(); }
});
