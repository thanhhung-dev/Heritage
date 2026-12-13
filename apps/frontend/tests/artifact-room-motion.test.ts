import assert from "node:assert/strict";
import test from "node:test";
import * as THREE from "three";
import { createArtifactRoomMotion } from "../features/tour/three/artifact-room-motion";
import type { HeritageInteractiveHighlight } from "../types/heritage";

const point: HeritageInteractiveHighlight = {
  id: 1, popup_title: "Exhibit", popup_text: null, media_url: null,
  cam_pos: null, cam_target: null, lens_pos: null, lens_rot: null, lens_scale: null,
  mesh_name: "exhibit", sort_order: 0,
};

function fixture() {
  const root = new THREE.Group();
  root.rotation.z = 0.4;
  root.scale.set(2, 3, 1);
  const exhibit = new THREE.Group();
  exhibit.userData.name = "exhibit";
  const geometry = new THREE.BoxGeometry(1, 2, 1);
  const material = new THREE.MeshBasicMaterial();
  const mesh = new THREE.Mesh(geometry, material);
  const plinth = new THREE.Mesh(geometry, material);
  plinth.position.x = 5;
  exhibit.add(mesh);
  root.add(exhibit, plinth);
  root.updateWorldMatrix(true, true);
  return { root, exhibit, mesh, plinth, geometry, material };
}

test("only mapped exhibit groups float vertically in world space; reduced motion and cleanup restore transforms", () => {
  const { root, exhibit, mesh, plinth, geometry, material } = fixture();
  const motion = createArtifactRoomMotion();
  const before = mesh.getWorldPosition(new THREE.Vector3());
  const plinthMatrix = plinth.matrixWorld.clone();
  const originalMatrix = exhibit.matrix.clone();
  try {
    motion.set(root, [point]);
    assert.equal(motion.update(1.2), true);
    const moved = mesh.getWorldPosition(new THREE.Vector3()).sub(before);
    assert.ok(moved.y > 0 && moved.y < 0.5);
    assert.ok(Math.abs(moved.x) < 1e-8 && Math.abs(moved.z) < 1e-8);
    assert.deepEqual(plinth.matrixWorld, plinthMatrix);
    assert.equal(exhibit.parent, root, "do not reparent objects used by the raycast cache");
    assert.equal(motion.update(0, true), true);
    assert.deepEqual(exhibit.matrix, originalMatrix);
    assert.equal(motion.update(1, true), false, "reduced motion must not request idle renders");
    motion.update(0.2);
    motion.dispose();
    assert.deepEqual(exhibit.matrix, originalMatrix);
    assert.equal(exhibit.matrixAutoUpdate, true);
  } finally { motion.dispose(); geometry.dispose(); material.dispose(); }
});

test("paused scenes hold their phase; replacing the world restores its objects and offsets exhibits independently", () => {
  const { root, exhibit, geometry, material } = fixture();
  const other = new THREE.Group();
  other.name = "second";
  other.position.x = 6;
  other.add(new THREE.Mesh(geometry, material));
  root.add(other);
  const motion = createArtifactRoomMotion();
  try {
    motion.set(root, [point, { ...point, id: 2, mesh_name: "second" }]);
    motion.update(1);
    assert.notEqual(exhibit.matrix.elements[13], other.matrix.elements[13]);
    const held = exhibit.matrix.clone();
    assert.equal(motion.update(10, false, true), false);
    assert.deepEqual(exhibit.matrix, held);
    motion.update(0);
    assert.deepEqual(exhibit.matrix, held, "zero-delta resume must not jump");
    motion.set(null, []);
    assert.equal(exhibit.matrixAutoUpdate, true);
    assert.equal(other.matrixAutoUpdate, true);
    assert.equal(exhibit.matrix.elements[13], 0);
    assert.equal(motion.update(1), false);
  } finally { motion.dispose(); geometry.dispose(); material.dispose(); }
});

test("click raycasts follow the floating geometry before a highlight is selected", () => {
  const { root, mesh, geometry, material } = fixture();
  const motion = createArtifactRoomMotion();
  try {
    motion.set(root, [point]);
    motion.update(1.2);
    const center = mesh.getWorldPosition(new THREE.Vector3());
    const ray = new THREE.Raycaster(center.clone().add(new THREE.Vector3(0, 0, 10)), new THREE.Vector3(0, 0, -1));
    assert.equal(ray.intersectObject(root, true)[0]?.object, mesh);
  } finally { motion.dispose(); geometry.dispose(); material.dispose(); }
});
