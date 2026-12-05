import assert from "node:assert/strict";
import test from "node:test";
import { WATER_QUALITY, pixelRatioForWater, createWaterFrameClock, makeRiverPreset, makeWaterPreviewPreset } from "../features/water-preview/preview-policy";
import { PRESETS } from "../features/water-preview/vendor/threejs-water-free/src/index.js";

test("night adds a dark sky and cool moonlight without mutating upstream presets", () => {
  const original = structuredClone(PRESETS.calm);
  const base = { quality: "balanced" as const, lighting: "night" as const, seaState: "river" as const, waves: 1, foam: 0.35, paused: false };
  const night = makeWaterPreviewPreset(PRESETS, base);
  assert.equal(night.sky.zenithColor, 0x010611);
  assert.equal(night.sun.color, 0xbbd4ff);
  assert.ok(night.sun.intensity < PRESETS.calm.sun.intensity);
  assert.deepEqual(PRESETS.calm, original);
  const day = makeWaterPreviewPreset(PRESETS, { ...base, lighting: "day" });
  assert.deepEqual(day.sun, PRESETS.calm.sun);
  const sunset = makeWaterPreviewPreset(PRESETS, { ...base, lighting: "sunset" });
  assert.deepEqual(sunset.sky, PRESETS.sunset.sky);
});

test("storm waves use the storm spectrum independently of lighting and quality", () => {
  const settings = { quality: "economy" as const, lighting: "night" as const, seaState: "storm" as const, waves: 2, foam: 0.85, paused: false };
  const storm = makeWaterPreviewPreset(PRESETS, settings);
  assert.equal(storm.ocean.cascades[0].waveHeight, PRESETS.storm.ocean.cascades[0].waveHeight * 2);
  assert.equal(storm.ocean.gerstner[0].amplitude, PRESETS.storm.ocean.gerstner[0].amplitude * 2);
  assert.ok(storm.ocean.cascades[0].waveHeight > PRESETS.calm.ocean.cascades[0].waveHeight * 5);
  const high = makeWaterPreviewPreset(PRESETS, { ...settings, quality: "high" });
  assert.deepEqual(high.ocean, storm.ocean, "quality changes cost, not the requested sea state");
  const day = makeWaterPreviewPreset(PRESETS, { ...settings, lighting: "day" });
  assert.deepEqual(day.ocean, storm.ocean);
});

test("wave strength supports storm multipliers up to 3 and bounds excess input", () => {
  const base = { ocean: { cascades: [{ waveHeight: 2 }], gerstner: [{ amplitude: 0.5 }] }, water: { crestFoam: 0.5, shoreFoamStrength: 1 } };
  assert.equal(makeRiverPreset(base, 3, 1).ocean.cascades[0].waveHeight, 6);
  assert.equal(makeRiverPreset(base, 100, 1).ocean.cascades[0].waveHeight, 6);
  assert.equal(makeRiverPreset(base, -1, 1).ocean.cascades[0].waveHeight, 0);
});

test("balanced water bounds FFT, mesh and screen pixel work", () => {
  assert.equal(WATER_QUALITY.balanced.features.simSize, 64);
  assert.ok(WATER_QUALITY.balanced.features.segments <= 160);
  assert.ok(WATER_QUALITY.balanced.simulationFPS < WATER_QUALITY.balanced.fps);
  const ratio = pixelRatioForWater(3840, 2160, 3, "balanced");
  assert.ok(3840 * 2160 * ratio * ratio <= WATER_QUALITY.balanced.maxPixels + 1);
  assert.ok(pixelRatioForWater(800, 600, 3, "economy") <= 1);
});

test("frame clock throttles FFT separately from rendering and has no resume jump", () => {
  const clock = createWaterFrameClock(60, 24);
  let renders = 0, simulations = 0;
  for (let i = 0; i <= 120; i++) {
    const tick = clock.step(i * 1000 / 120, true, true, i === 0);
    if (tick.render) renders++;
    if (tick.simulate) simulations++;
  }
  assert.ok(renders >= 58 && renders <= 62, `renders: ${renders}`);
  assert.ok(simulations >= 23 && simulations <= 25, `FFT updates: ${simulations}`);
  const before = clock.step(1000, true, true, false).time;
  assert.equal(clock.step(100000, false, true, true).render, false);
  clock.reset(100000);
  const resumed = clock.step(100016, true, true, false);
  assert.ok(resumed.time - before < 0.1);
});

test("quality rebuilds preserve simulation time and balanced rendering stays bounded", () => {
  const clock = createWaterFrameClock(45, 24, 42);
  let renders = 0;
  for (let i = 0; i <= 120; i++) {
    const tick = clock.step(i * 1000 / 120, true, true, i === 0);
    if (tick.render) renders++;
  }
  assert.ok(renders >= 44 && renders <= 47, `balanced draws: ${renders}`);
  assert.ok(Math.abs(clock.step(1000, true, true, false).time - 43) < 1e-6);
});

test("paused or reduced motion only redraws on demand and never advances FFT", () => {
  const clock = createWaterFrameClock(45, 24);
  assert.deepEqual(clock.step(0, true, false, true), { render: true, simulate: false, time: 0 });
  for (let i = 1; i <= 60; i++) {
    const tick = clock.step(i * 16, true, false, false);
    assert.equal(tick.render, false);
    assert.equal(tick.simulate, false);
    assert.equal(tick.time, 0);
  }
  assert.equal(clock.step(1000, true, false, true).render, true);
});

test("river tuning preserves upstream presets and limits foam and wave energy", () => {
  const base = { ocean: { cascades: [{ waveHeight: 1 }], gerstner: [{ amplitude: 0.4 }] }, water: { crestFoam: 0.5, shoreFoamStrength: 1 } };
  const original = structuredClone(base);
  const river = makeRiverPreset(base, 0.5, 0.2);
  assert.deepEqual(base, original);
  assert.equal(river.ocean.cascades[0].waveHeight, 0.5);
  assert.equal(river.ocean.gerstner[0].amplitude, 0.2);
  assert.equal(river.water.crestFoam, 0.1);
});
