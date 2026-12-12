import assert from "node:assert/strict";
import test from "node:test";
import { matchHighlightByMeshName, metaverseInteractions } from "../lib/metaverse-interactions";
import { TEST_TOUR } from "../features/tour/tour-data";
import type { HeritageInteractiveHighlight } from "../types/heritage";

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
