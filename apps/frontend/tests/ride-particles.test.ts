import assert from "node:assert/strict";
import test from "node:test";
import {
  cloudTransmittance,
  createParticleSeeds,
  particleCountForViewport,
  particleVisibility,
  positiveModulo,
  corridorPosition,
} from "../features/tour/three/ride-particles";

test("corridor wrap fades both depth ends across the boundary", () => {
  const position = (travel: number) => corridorPosition(0, travel, 0, 34);
  assert.equal(particleVisibility(-position(33.999)), 0);
  assert.equal(particleVisibility(-position(34.001)), 0);
  assert.equal(particleVisibility(-position(16)), 1);
  assert.equal(positiveModulo(-1, 34), 33);
});

test("cloud transmittance converges with more march steps and thickens with density", () => {
  const coarse = cloudTransmittance(0.2, 10, 8);
  const fine = cloudTransmittance(0.2, 10, 64);
  assert.ok(Math.abs(coarse - fine) < 1e-12);
  assert.ok(cloudTransmittance(0.4, 10, 8) < coarse);
});

test("particle pool is deterministic, bounded, and mostly fine grains", () => {
  const seeds = createParticleSeeds(920, 7);
  assert.equal(seeds.length, 920);
  assert.deepEqual(createParticleSeeds(12, 7), createParticleSeeds(12, 7));
  assert.ok(seeds.every((seed) => seed.fieldStation >= 0 && seed.fieldStation < 34));
  assert.ok(seeds.filter((seed) => seed.size <= 0.055).length > seeds.length * 0.85);
  assert.ok(seeds.some((seed) => seed.size >= 0.12), "include a few recognizable seeds");
});

test("desktop and compact devices get the requested fixed pool sizes", () => {
  assert.equal(particleCountForViewport(1280), 920);
  assert.equal(particleCountForViewport(768), 425);
});
