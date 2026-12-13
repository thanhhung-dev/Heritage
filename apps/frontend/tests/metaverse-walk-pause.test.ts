import assert from "node:assert/strict";
import test from "node:test";
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { createCameraController } from "../features/tour/three/camera-controller";
import { createExploreController } from "../features/tour/three/explore-controller";

test("reading an exhibit pauses keyboard and joystick, closing resumes without stuck keys", (t) => {
  class Element extends EventTarget {}
  const win = Object.assign(new EventTarget(), { __tourCameraDebug: false });
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
  const originalElement = Object.getOwnPropertyDescriptor(globalThis, "HTMLElement");
  Object.defineProperty(globalThis, "window", { value: win, configurable: true });
  Object.defineProperty(globalThis, "HTMLElement", { value: Element, configurable: true });
  const document = new EventTarget();
  const element = Object.assign(new Element(), {
    style: {}, ownerDocument: document, getRootNode: () => document,
  }) as unknown as HTMLElement;
  const camera = new THREE.PerspectiveCamera();
  camera.position.set(0, 1.8, 7);
  const controls = new OrbitControls(camera, element);
  const explore = createExploreController(createCameraController(camera, controls), controls, {
    camera, canvas: element, boundary: { update: () => false, show: () => {}, dispose: () => {} },
  });
  t.after(() => {
    explore.exit(); controls.dispose();
    if (originalWindow) Object.defineProperty(globalThis, "window", originalWindow);
    else Reflect.deleteProperty(globalThis, "window");
    if (originalElement) Object.defineProperty(globalThis, "HTMLElement", originalElement);
    else Reflect.deleteProperty(globalThis, "HTMLElement");
  });
  const keyDown = () => win.dispatchEvent(Object.assign(new Event("keydown"), { key: "w" }));
  explore.enter("walk");
  keyDown();
  explore.updateWalk(0.1);
  assert.ok(camera.position.z < 7);
  explore.setWalkStick(0, -1);
  explore.setWalkInputEnabled(false);
  const paused = camera.position.clone();
  keyDown();
  explore.updateWalk(0.1);
  assert.deepEqual(camera.position, paused, "all held input is cleared while the dialog is open");
  explore.setWalkInputEnabled(true);
  explore.updateWalk(0.1);
  assert.deepEqual(camera.position, paused, "reopening input cannot replay a stale held key");
  keyDown();
  explore.updateWalk(0.1);
  assert.ok(camera.position.z < paused.z, "new key press resumes walking at the same camera pose");
});
