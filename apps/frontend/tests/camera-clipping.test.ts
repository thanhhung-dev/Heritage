import assert from "node:assert/strict";
import test from "node:test";
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { createCameraController, resolveClipPlanes } from "../features/tour/three/camera-controller";

test("large scan keeps nearby details inside the camera frustum", () => {
  const clip = resolveClipPlanes(24618, 100000);
  assert.equal(clip.near, 24618 / 20000);
  const camera = new THREE.PerspectiveCamera(50, 1, clip.near, clip.far);
  const frustum = new THREE.Frustum().setFromProjectionMatrix(camera.projectionMatrix);
  assert.equal(frustum.containsPoint(new THREE.Vector3(0, 0, -2)), true);
});

test("bridge depth precision requires explicit opt-in", () => {
  const clip = resolveClipPlanes(2800, 15000, true);
  assert.equal(clip.far, 15000);
  assert.ok(clip.far / clip.near <= 8000);
  assert.equal(resolveClipPlanes(2800, 15000).near, 2800 / 20000);
});

test("switching from bridge to scan restores close clipping without moving camera", () => {
  const document = new EventTarget();
  const element = Object.assign(new EventTarget(), {
    style: {}, ownerDocument: document, getRootNode: () => document,
  }) as unknown as HTMLElement;
  const camera = new THREE.PerspectiveCamera();
  const controls = new OrbitControls(camera, element);
  const controller = createCameraController(camera, controls);
  const geometry = new THREE.BoxGeometry(20000, 20000, 20000);
  const material = new THREE.MeshBasicMaterial();
  const model = new THREE.Mesh(geometry, material);
  const radius = new THREE.Box3().setFromObject(model).getBoundingSphere(new THREE.Sphere()).radius;
  try {
    controller.fit(model, true);
    assert.ok(camera.far / camera.near <= 8000 + 1e-6);
    camera.position.set(0, 0, 2);
    const position = camera.position.clone();
    const target = controls.target.clone();
    controller.adoptBounds(model);
    assert.equal(camera.near, radius / 20000);
    assert.deepEqual(camera.position, position);
    assert.deepEqual(controls.target, target);
  } finally {
    controls.dispose();
    geometry.dispose();
    material.dispose();
  }
});
