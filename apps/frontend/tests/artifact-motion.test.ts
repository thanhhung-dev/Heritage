import assert from "node:assert/strict";
import test from "node:test";
import { createArtifactFloat } from "../features/metaverse/artifact-motion";

test("floating stays centered, bounded and independent of frame rate", () => {
  const at30 = createArtifactFloat();
  const at60 = createArtifactFloat();
  for (let i = 0; i < 36; i++) at30.step(1 / 30);
  for (let i = 0; i < 72; i++) at60.step(1 / 60);
  assert.ok(Math.abs(at30.step(0) - at60.step(0)) < 1e-8);
  assert.ok(Math.abs(at30.step(0) - 0.055) < 1e-8, "quarter period reaches a gentle peak");
  let min = Infinity;
  let max = -Infinity;
  for (let i = 0; i < 600; i++) {
    const y = at60.step(1 / 60);
    min = Math.min(min, y); max = Math.max(max, y);
  }
  assert.ok(min >= -0.055 && max <= 0.055);
  assert.ok(min < -0.05 && max > 0.05, "motion must rise and fall without drifting");
});

test("reduced motion rests at center and resuming does not jump", () => {
  const motion = createArtifactFloat();
  motion.step(0.4);
  const before = motion.step(0);
  assert.equal(motion.step(10, true), 0);
  assert.equal(motion.step(0), before, "time is paused for reduced motion");
  assert.equal(motion.step(0), before, "a hidden-tab resume with zero delta preserves the phase");
});
