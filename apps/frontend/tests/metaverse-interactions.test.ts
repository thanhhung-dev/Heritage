import assert from "node:assert/strict";
import test from "node:test";
import { matchHighlightByMeshName, metaverseInteractions } from "../lib/metaverse-interactions";
import { TEST_TOUR } from "../features/tour/tour-data";
import type { HeritageInteractiveHighlight } from "../types/heritage";
import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { createInteractiveHighlights } from "../features/tour/three/interactive-highlights";

const point: HeritageInteractiveHighlight = {
  id: 10, popup_title: "Hiện vật", popup_text: "Nội dung từ dữ liệu",
  media_url: null, cam_pos: null, cam_target: null,
  lens_pos: [1, 2, 3], lens_rot: null, lens_scale: null, sort_order: 1,
};

test("Metaverse has independent exhibits without Story scenes", () => {
  const highlights = [{ ...point, id: 20, sort_order: 2 }, point];
  const payload = { ...TEST_TOUR.payload, overview: null, scenes: [], heritage: {
    ...TEST_TOUR.payload.heritage, metaverse_config: { spawn: null, highlights },
  } };
  assert.deepEqual(metaverseInteractions(payload).map((p) => p.id), [10, 20]);
  assert.deepEqual(metaverseInteractions(payload)[0].lens_pos, [1, 2, 3]);
  assert.deepEqual(highlights.map((p) => p.id), [20, 10]);
  const other = { ...payload, heritage: { ...payload.heritage, metaverse_config: { spawn: null, highlights: [{ ...point, id: 30 }] } } };
  assert.deepEqual(metaverseInteractions(other).map((p) => p.id), [30]);
});

test("legacy data never borrows exhibits from Story scenes", () => {
  const payload = { ...TEST_TOUR.payload, heritage: { ...TEST_TOUR.payload.heritage } };
  delete payload.heritage.metaverse_config;
  assert.deepEqual(metaverseInteractions(payload), []);
});

test("food exhibits receive sourced descriptions only when their API text is a placeholder", () => {
  const exhibit = { ...point, mesh_name: "HIEN_VAT_05_Cù lao bạc", popup_text: "Hiện vật trưng bày trong không gian Ẩm Thực Cung Đình Huế. Thông tin chi tiết đang được cập nhật." };
  const payload = { ...TEST_TOUR.payload, heritage: { ...TEST_TOUR.payload.heritage,
    slug: "am-thuc-hue", metaverse_config: { spawn: null, highlights: [exhibit] },
  } };
  const [resolved] = metaverseInteractions(payload);
  assert.match(resolved.popup_text ?? "", /giữ nóng nước/);
  assert.equal(resolved.source_url, "https://galerio.io/vi/space/684078d3d9df9431422ce388");
  assert.equal(exhibit.popup_text.includes("đang được cập nhật"), true, "API data stays immutable");
  const authored = { ...exhibit, popup_text: "Nội dung đã được bảo tàng biên tập." };
  assert.equal(metaverseInteractions({ ...payload, heritage: { ...payload.heritage,
    metaverse_config: { spawn: null, highlights: [authored] },
  } })[0].popup_text, authored.popup_text);
  assert.equal(metaverseInteractions({ ...payload, heritage: { ...payload.heritage, slug: "another-museum" } })[0].popup_text, exhibit.popup_text);
  assert.equal(metaverseInteractions({ ...payload, heritage: { ...payload.heritage,
    metaverse_config: { spawn: null, highlights: [{ ...exhibit, mesh_name: "HIEN_VAT_07_Bộ khay dĩa hình cánh hoa" }] },
  } })[0].popup_text, exhibit.popup_text, "unverified exhibits never receive invented history");
});

test("matchHighlightByMeshName resolves clicked 3D mesh or ancestor group", () => {
  const highlights: HeritageInteractiveHighlight[] = [
    { ...point, id: 101, lens_pos: null, mesh_name: "Am_Tra_Cung_Dinh", popup_title: "Ấm trà cung đình" },
    { ...point, id: 102, lens_pos: [2, 1, 0], mesh_name: null, popup_title: "Hotspot tọa độ" },
  ];
  const root = { name: "Scene", parent: null };
  const artifactGroup = { name: "Am_Tra_Cung_Dinh", parent: root };
  const childPrimitive = { name: "Am_Tra_Cung_Dinh_primitive0", parent: artifactGroup };
  const unrelatedMesh = { name: "Floor_Mesh", parent: root };

  assert.equal(matchHighlightByMeshName(artifactGroup, highlights)?.id, 101);
  assert.equal(matchHighlightByMeshName(childPrimitive, highlights)?.id, 101);
  assert.equal(matchHighlightByMeshName({ name: "am_tra_cung_dinh", parent: root }, highlights)?.id, 101);
  assert.equal(matchHighlightByMeshName(unrelatedMesh, highlights), null);
  assert.equal(matchHighlightByMeshName(artifactGroup, [highlights[1]]), null);
});

test("clicking a GLTFLoader child resolves the original Vietnamese exhibit name", async () => {
  const meshName = "HIEN_VAT_03_Tô sứ ký kiểu thời Minh Mạng";
  const gltf = await new GLTFLoader().parseAsync(JSON.stringify({
    asset: { version: "2.0" }, scene: 0, scenes: [{ nodes: [0] }],
    nodes: [{ name: meshName, children: [1] }, { name: "Polygonal_Model_1 76" }],
  }), "");
  const exhibit = gltf.scene.children[0];
  assert.notEqual(exhibit.name, meshName, "loader must reproduce the real name transformation");
  const highlight = { ...point, mesh_name: meshName, lens_pos: null };
  assert.equal(matchHighlightByMeshName(exhibit.children[0], [highlight]), highlight);
});

test("mesh picking opens the nearest visible exhibit and never selects through a wall", () => {
  const scene = new THREE.Scene();
  const root = new THREE.Group();
  scene.add(root);
  const group = new THREE.Group();
  group.name = "sanitized_name";
  group.userData.name = "HIEN_VAT_05_Cù lao bạc";
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial());
  group.add(mesh);
  root.add(group);
  const wall = new THREE.Mesh(new THREE.BoxGeometry(3, 3, 0.1), new THREE.MeshBasicMaterial());
  wall.position.z = 2;
  root.add(wall);
  root.updateMatrixWorld(true);
  const highlights = createInteractiveHighlights(scene, undefined, undefined, () => root);
  const highlight = { ...point, mesh_name: group.userData.name as string, lens_pos: null };
  highlights.set([highlight]);
  highlights.show(true);
  let selected: HeritageInteractiveHighlight | null = null;
  highlights.subscribe((value) => { selected = value; });
  const ray = new THREE.Raycaster(new THREE.Vector3(0, 0, 5), new THREE.Vector3(0, 0, -1));
  highlights.pick(ray);
  assert.equal(selected, null);
  wall.visible = false;
  highlights.pick(ray);
  assert.equal(selected, highlight);
  highlights.select(null);
  group.visible = false;
  highlights.pick(ray);
  assert.equal(selected, null, "hidden parent hides its exhibit too");
  highlights.dispose();
  mesh.geometry.dispose(); mesh.material.dispose();
  wall.geometry.dispose(); wall.material.dispose();
});

test("hover and click skip triangles when the pointer misses every exhibit bound", () => {
  const scene = new THREE.Scene();
  const root = new THREE.Group();
  scene.add(root);
  const geometry = new THREE.BoxGeometry();
  const material = new THREE.MeshBasicMaterial();
  const exhibit = new THREE.Mesh(geometry, material);
  exhibit.name = "exhibit";
  exhibit.position.x = 10;
  const wall = new THREE.Mesh(geometry, material);
  root.add(exhibit, wall);
  root.updateMatrixWorld(true);
  let triangleQueries = 0;
  for (const mesh of [exhibit, wall]) {
    const raycast = mesh.raycast.bind(mesh);
    mesh.raycast = (ray, hits) => { triangleQueries++; raycast(ray, hits); };
  }
  const highlights = createInteractiveHighlights(scene, undefined, undefined, () => root);
  highlights.set([{ ...point, mesh_name: "exhibit", lens_pos: null }]);
  highlights.show(true);
  const ray = new THREE.Raycaster(new THREE.Vector3(0, 0, 5), new THREE.Vector3(0, 0, -1));
  try {
    highlights.hover(ray);
    highlights.pick(ray);
    assert.equal(highlights.selectedId(), null);
    assert.equal(triangleQueries, 0, "background hover must not query model triangles");
  } finally {
    highlights.dispose(); geometry.dispose(); material.dispose();
  }
});

test("exhibit picking culls off-ray meshes and occluders behind the selected surface", () => {
  const scene = new THREE.Scene();
  const root = new THREE.Group();
  scene.add(root);
  const geometry = new THREE.BoxGeometry();
  const material = new THREE.MeshBasicMaterial();
  const exhibit = new THREE.Mesh(geometry, material);
  exhibit.name = "exhibit";
  const offRay = new THREE.Mesh(geometry, material);
  offRay.position.x = 10;
  const behind = new THREE.Mesh(geometry, material);
  behind.position.z = -10;
  root.add(offRay, behind, exhibit);
  root.updateMatrixWorld(true);
  let unrelatedQueries = 0;
  for (const mesh of [offRay, behind]) {
    const raycast = mesh.raycast.bind(mesh);
    mesh.raycast = (ray, hits) => { unrelatedQueries++; raycast(ray, hits); };
  }
  const highlights = createInteractiveHighlights(scene, undefined, undefined, () => root);
  highlights.set([{ ...point, mesh_name: "exhibit", lens_pos: null }]);
  highlights.show(true);
  const ray = new THREE.Raycaster(new THREE.Vector3(0, 0, 5), new THREE.Vector3(0, 0, -1));
  try {
    highlights.hover(ray);
    assert.equal(highlights.hoveredId(), point.id);
    highlights.pick(ray);
    assert.equal(highlights.selectedId(), point.id);
    assert.equal(unrelatedQueries, 0, "off-ray and distant geometry must not run triangle raycasts");
    assert.equal(ray.far, Infinity, "picking must preserve the caller's raycaster");
  } finally {
    highlights.dispose(); geometry.dispose(); material.dispose();
  }
});

test("cached exhibit picking follows moved transforms, layers, changed mappings and replaced roots", () => {
  const scene = new THREE.Scene();
  const first = new THREE.Group();
  const second = new THREE.Group();
  scene.add(first, second);
  const geometry = new THREE.BoxGeometry();
  const material = new THREE.MeshBasicMaterial();
  const exhibit = new THREE.Mesh(geometry, material);
  exhibit.name = "exhibit";
  first.add(exhibit);
  const replacement = new THREE.Mesh(geometry, material);
  replacement.name = "replacement";
  second.add(replacement);
  let activeRoot = first;
  const highlights = createInteractiveHighlights(scene, undefined, undefined, () => activeRoot);
  highlights.set([{ ...point, mesh_name: "exhibit", lens_pos: null }]);
  highlights.show(true);
  const ray = new THREE.Raycaster(new THREE.Vector3(0, 0, 5), new THREE.Vector3(0, 0, -1));
  try {
    highlights.pick(ray);
    assert.equal(highlights.selectedId(), point.id);
    highlights.select(null);
    first.position.x = 10;
    highlights.pick(ray);
    assert.equal(highlights.selectedId(), null, "parent movement must refresh the cached bounds");
    first.position.x = 0;
    exhibit.layers.set(1);
    highlights.pick(ray);
    assert.equal(highlights.selectedId(), null, "picking must respect raycaster layers");
    exhibit.layers.set(0);
    highlights.set([{ ...point, id: 99, mesh_name: "exhibit", lens_pos: null }]);
    highlights.pick(ray);
    assert.equal(highlights.selectedId(), 99, "changed mappings must invalidate the index");
    highlights.set([{ ...point, id: 100, mesh_name: "replacement", lens_pos: null }]);
    highlights.pick(ray);
    assert.equal(highlights.selectedId(), null);
    activeRoot = second;
    highlights.pick(ray);
    assert.equal(highlights.selectedId(), 100, "changing worlds must rebuild the mesh index");
  } finally {
    highlights.dispose(); geometry.dispose(); material.dispose();
  }
});

test("bounds only shortlist surfaces: a hole does not occlude the nearest exhibit", () => {
  const scene = new THREE.Scene();
  const root = new THREE.Group();
  scene.add(root);
  const geometry = new THREE.BoxGeometry();
  const ringGeometry = new THREE.RingGeometry(1, 2, 32);
  const material = new THREE.MeshBasicMaterial();
  const near = new THREE.Mesh(geometry, material);
  near.name = "near";
  const far = new THREE.Mesh(geometry, material);
  far.name = "far";
  far.position.z = -4;
  const ring = new THREE.Mesh(ringGeometry, material);
  ring.position.z = 2;
  root.add(far, ring, near);
  const highlights = createInteractiveHighlights(scene, undefined, undefined, () => root);
  highlights.set([
    { ...point, id: 20, mesh_name: "far", lens_pos: null },
    { ...point, id: 10, mesh_name: "near", lens_pos: null },
  ]);
  highlights.show(true);
  const ray = new THREE.Raycaster(new THREE.Vector3(0, 0, 5), new THREE.Vector3(0, 0, -1));
  try {
    highlights.pick(ray);
    assert.equal(highlights.selectedId(), 10, "a bounding box cannot stand in for the exact surface");
    highlights.select(null);
    ring.position.x = 1.5;
    highlights.pick(ray);
    assert.equal(highlights.selectedId(), null, "the ring's solid surface must block both exhibits");
  } finally {
    highlights.dispose(); geometry.dispose(); ringGeometry.dispose(); material.dispose();
  }
});
