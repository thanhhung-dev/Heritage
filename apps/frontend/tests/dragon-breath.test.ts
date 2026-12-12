import assert from "node:assert/strict";
import test from "node:test";
import * as THREE from "three";
import { createDragonBreath, dragonBreathEnabled, sampleDragonBreath } from "../features/tour/three/dragon-breath";

test("breath is restricted to Cầu Rồng exterior scene s6", () => {
  assert.equal(dragonBreathEnabled("cau-rong", "s6", false), true);
  assert.equal(dragonBreathEnabled("cau-rong", "s5", false), false);
  assert.equal(dragonBreathEnabled("other", "s6", false), false);
  assert.equal(dragonBreathEnabled("cau-rong", "s6", true), false);
});

test("show repeats fire bursts followed by water with time for particles to drain", () => {
  for (const t of [0.5, 4.5, 8.5]) assert.equal(sampleDragonBreath(t).fire, true);
  for (const t of [3, 7, 12, 25]) assert.deepEqual(sampleDragonBreath(t), { fire: false, water: false });
  assert.deepEqual(sampleDragonBreath(16), { fire: false, water: true });
  assert.deepEqual(sampleDragonBreath(26.5), sampleDragonBreath(0.5));
});

test("breath stays hidden until activated, pauses offscreen, resets and disposes GPU resources", () => {
  const root = new THREE.Group();
  const breath = createDragonBreath(root);
  const group = root.getObjectByName("Dragon_Breath")!;
  const fire = group.getObjectByName("Dragon_Fire") as THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  assert.equal(group.visible, false);
  assert.equal(breath.update(1), false);
  breath.setActive(true);
  assert.equal(breath.update(0.1), true);
  const time = fire.material.uniforms.seconds.value;
  assert.ok(time > 0);
  assert.equal(breath.update(1, false), false);
  assert.equal(fire.material.uniforms.seconds.value, time);
  root.visible = false;
  assert.equal(breath.update(1), false);
  root.visible = true;
  breath.setActive(false);
  assert.equal(group.visible, false);
  assert.equal(breath.update(1), false);
  breath.setActive(true);
  assert.equal(fire.material.uniforms.seconds.value, 0);
  let geometries = 0, materials = 0;
  group.traverse((object) => {
    if (!(object instanceof THREE.Points) && !(object instanceof THREE.Mesh)) return;
    object.geometry.addEventListener("dispose", () => geometries++);
    object.material.addEventListener("dispose", () => materials++);
  });
  breath.dispose();
  breath.dispose();
  assert.equal(geometries, 2);
  assert.equal(materials, 2);
  assert.equal(root.children.length, 0);
  assert.equal(breath.update(1), false);
});

test("fire uses a bounded volume and drops its rendering work while water runs", () => {
  const root = new THREE.Group();
  const breath = createDragonBreath(root);
  const fire = root.getObjectByName("Dragon_Fire") as THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  const water = root.getObjectByName("Dragon_Water") as THREE.Points;
  try {
    assert.ok(fire instanceof THREE.Mesh);
    breath.setActive(true);
    breath.update(0.1, true, 900, 1200);
    assert.equal(fire.visible, true);
    assert.equal(water.visible, false);
    assert.equal(fire.material.uniforms.raySteps.value, 40);
    breath.update(0.1, true, 900, 390);
    assert.equal(fire.material.uniforms.raySteps.value, 24);
    // Keep buffers and material stable through the whole show.
    const geometry = fire.geometry, material = fire.material;
    for (let i = 0; i < 160; i++) breath.update(0.1);
    assert.equal(fire.visible, false);
    assert.equal(water.visible, true);
    assert.equal(fire.geometry, geometry);
    assert.equal(fire.material, material);
    breath.setActive(false);
    breath.setActive(true);
    assert.equal(fire.material.uniforms.seconds.value, 0);
  } finally {
    breath.dispose();
  }
});
