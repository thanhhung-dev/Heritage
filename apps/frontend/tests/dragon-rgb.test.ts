import assert from "node:assert/strict";
import test from "node:test";
import * as THREE from "three";
import { DRAGON_RGB_TRAVEL_SECONDS, sampleDragonRgb } from "../features/tour/three/dragon-rgb";

test("the same color reaches the head, middle and tail in that order", () => {
  const headX = 2700, tailX = -2200;
  const head = sampleDragonRgb(new THREE.Color(), 5, headX, headX, tailX);
  const middle = sampleDragonRgb(new THREE.Color(), 5 + DRAGON_RGB_TRAVEL_SECONDS / 2, 250, headX, tailX);
  const tail = sampleDragonRgb(new THREE.Color(), 5 + DRAGON_RGB_TRAVEL_SECONDS, tailX, headX, tailX);
  assert.deepEqual(head, middle);
  assert.deepEqual(head, tail);
  assert.ok(!head.equals(sampleDragonRgb(new THREE.Color(), 5, tailX, headX, tailX)));
  // Material phase IDs never decide the longitudinal direction.
  assert.deepEqual(head, sampleDragonRgb(new THREE.Color(), 5, headX + 100, headX, tailX));
});

test("spatial color remains finite for coincident endpoints and repeats smoothly", () => {
  const color = sampleDragonRgb(new THREE.Color(), 0, 2, 2, 2);
  assert.ok([color.r, color.g, color.b].every(Number.isFinite));
  const later = sampleDragonRgb(new THREE.Color(), 48, 2, 2, 2);
  assert.ok(color.equals(later));
});
