import assert from "node:assert/strict";
import test from "node:test";
import * as THREE from "three";
import { createWater } from "../features/tour/three/water";

const config = { position: [0, -2, 0] as [number, number, number], size: [300, 80] as [number, number], color: "#397f89" };

test("water is opt-in, follows scene coordinates, and reuses its mesh", () => {
  const scene = new THREE.Scene();
  const water = createWater(scene);
  assert.equal(scene.children.length, 0);
  assert.equal(water.update(0.1), false);
  water.apply(config);
  const mesh = scene.children[0] as THREE.Mesh<THREE.PlaneGeometry, THREE.MeshPhysicalMaterial>;
  assert.deepEqual(mesh.position.toArray(), config.position);
  assert.equal(mesh.rotation.x, -Math.PI / 2);
  assert.equal(mesh.scale.x, 300);
  assert.equal(mesh.scale.y, 80);
  assert.equal(mesh.material.color.getHexString(), "397f89");
  assert.equal(water.update(0.1), true);
  water.apply({ ...config, position: [1, -5, 2] });
  assert.equal(scene.children[0], mesh);
  assert.deepEqual(mesh.position.toArray(), [1, -5, 2]);
  water.dispose();
});

test("switching to a dry scene releases water only and permits re-enabling", () => {
  const scene = new THREE.Scene();
  const model = new THREE.Group();
  scene.add(model);
  const water = createWater(scene);
  water.apply(config);
  const mesh = scene.children[1] as THREE.Mesh<THREE.PlaneGeometry, THREE.MeshPhysicalMaterial>;
  let releases = 0;
  mesh.geometry.addEventListener("dispose", () => releases++);
  mesh.material.addEventListener("dispose", () => releases++);
  mesh.material.normalMap!.addEventListener("dispose", () => releases++);
  water.apply(null);
  assert.equal(releases, 3);
  assert.deepEqual(scene.children, [model]);
  assert.equal(water.update(0.1), false);
  water.apply(config);
  assert.equal(scene.children.length, 2);
  water.dispose();
  water.dispose();
  assert.deepEqual(scene.children, [model]);
});

test("water animation honors reduced motion, hidden tabs and throttles frames", () => {
  const previousWindow = globalThis.window;
  const previousDocument = globalThis.document;
  const preference = { matches: false };
  const document = { hidden: false };
  globalThis.window = { matchMedia: () => preference } as unknown as Window & typeof globalThis;
  globalThis.document = document as Document;
  const water = createWater(new THREE.Scene());
  try {
    water.apply(config);
    let frames = 0;
    for (let i = 0; i < 120; i++) if (water.update(1 / 120)) frames++;
    assert.ok(frames >= 15 && frames <= 35, `rendered ${frames} times`);
    preference.matches = true;
    assert.equal(water.update(0.1), false);
    preference.matches = false;
    document.hidden = true;
    assert.equal(water.update(0.1), false);
  } finally {
    water.dispose();
    globalThis.window = previousWindow;
    globalThis.document = previousDocument;
  }
});
