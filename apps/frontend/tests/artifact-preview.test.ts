import assert from "node:assert/strict";
import test from "node:test";
import * as THREE from "three";
import { cloneArtifactPreview } from "../features/tour/three/artifact-preview";
import type { HeritageInteractiveHighlight } from "../types/heritage";

const highlight: HeritageInteractiveHighlight = {
  id: 1, popup_title: "Cổ vật", popup_text: null, media_url: null,
  cam_pos: null, cam_target: null, lens_pos: null, lens_rot: null, lens_scale: null,
  mesh_name: "HIEN_VAT_01 Bộ bát", sort_order: 0,
};

test("preview extracts only the named exhibit, preserves its parts and shares loaded assets", () => {
  const root = new THREE.Group();
  root.position.set(100, 2, -30);
  root.rotation.y = 0.7;
  root.scale.setScalar(3);
  const exhibit = new THREE.Group();
  exhibit.name = "HIEN_VAT_01_Bộ_bát";
  exhibit.userData.name = highlight.mesh_name;
  exhibit.position.set(4, 0, 5);
  const geometry = new THREE.BoxGeometry(2, 1, 1);
  const texture = new THREE.Texture();
  const material = new THREE.MeshStandardMaterial({ map: texture });
  const bowl = new THREE.Mesh(geometry, material);
  bowl.name = "bowl";
  const lid = new THREE.Mesh(geometry, material);
  lid.name = "lid";
  lid.position.y = 2;
  exhibit.add(bowl, lid);
  root.add(exhibit, new THREE.Mesh(geometry, material));
  root.updateWorldMatrix(true, true);
  const sourceMatrix = bowl.matrixWorld.clone();
  try {
    const preview = cloneArtifactPreview(root, highlight);
    assert.ok(preview);
    const meshes: THREE.Mesh[] = [];
    preview.traverse((object) => { if (object instanceof THREE.Mesh) meshes.push(object); });
    assert.deepEqual(meshes.map((mesh) => mesh.name), ["bowl", "lid"]);
    assert.equal(meshes[0].geometry, geometry);
    assert.equal(meshes[0].material, material);
    assert.notEqual(meshes[0], bowl);
    const bounds = new THREE.Box3().setFromObject(preview);
    assert.ok(bounds.getCenter(new THREE.Vector3()).length() < 1e-6);
    assert.ok(Math.abs(bounds.getSize(new THREE.Vector3()).length() / 2 - 1) < 1e-6);
    const relative = lid.getWorldPosition(new THREE.Vector3()).sub(bowl.getWorldPosition(new THREE.Vector3())).normalize();
    const clonedRelative = meshes[1].getWorldPosition(new THREE.Vector3()).sub(meshes[0].getWorldPosition(new THREE.Vector3())).normalize();
    assert.ok(relative.distanceTo(clonedRelative) < 1e-6, "preserve orientation and relative transforms");
    preview.rotation.y = 1;
    preview.position.x = 10;
    preview.updateWorldMatrix(true, true);
    assert.deepEqual(bowl.matrixWorld, sourceMatrix);
    assert.equal(exhibit.parent, root, "opening the preview must never detach the original");
  } finally { geometry.dispose(); material.dispose(); texture.dispose(); }
});

test("preview rejects missing, hidden or empty exhibits and omits hidden sibling geometry", () => {
  const root = new THREE.Group();
  const exhibit = new THREE.Group();
  exhibit.name = highlight.mesh_name!;
  root.add(exhibit);
  assert.equal(cloneArtifactPreview(null, highlight), null);
  assert.equal(cloneArtifactPreview(root, { ...highlight, mesh_name: null }), null);
  assert.equal(cloneArtifactPreview(root, { ...highlight, mesh_name: "missing" }), null);
  assert.equal(cloneArtifactPreview(root, highlight), null);
  const geometry = new THREE.BoxGeometry();
  const material = new THREE.MeshBasicMaterial();
  const visible = new THREE.Mesh(geometry, material);
  const hidden = new THREE.Mesh(geometry, material);
  hidden.position.x = 1000;
  hidden.visible = false;
  exhibit.add(visible, hidden);
  try {
    const preview = cloneArtifactPreview(root, highlight);
    assert.ok(preview);
    let count = 0;
    preview.traverse((object) => { if (object instanceof THREE.Mesh) count++; });
    assert.equal(count, 1, "hidden geometry must not affect the preview framing");
    root.visible = false;
    assert.equal(cloneArtifactPreview(root, highlight), null);
  } finally { geometry.dispose(); material.dispose(); }
});
