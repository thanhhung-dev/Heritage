import assert from "node:assert/strict";
import test from "node:test";
import { metaverseInteractions } from "../lib/metaverse-interactions";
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
