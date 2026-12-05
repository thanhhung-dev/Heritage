import assert from "node:assert/strict";
import test from "node:test";
import { resolveContentExperience } from "../lib/content-experience";
import { TEST_TOUR } from "../features/tour/tour-data";

const emptyTour = () => ({
  ...TEST_TOUR,
  modelUrl: "/story.glb",
  payload: { ...TEST_TOUR.payload, overview: null, scenes: [] },
});

test("Metaverse opens without Story scenes and uses only its own model", () => {
  const tour = emptyTour();
  tour.payload.heritage = { ...tour.payload.heritage,
    experience_type: "metaverse", metaverse_model_url: " https://assets.example.com/space.glb ",
  };
  assert.deepEqual(resolveContentExperience(tour), {
    kind: "metaverse", modelUrl: "https://assets.example.com/space.glb",
  });
});

test("missing Metaverse model stays unconfigured instead of using a Story asset", () => {
  const tour = emptyTour();
  tour.payload.heritage = {
    ...tour.payload.heritage, experience_type: "metaverse", metaverse_model_url: null,
  };
  assert.deepEqual(resolveContentExperience(tour), { kind: "metaverse", modelUrl: null });
});

test("old API omitting the experience type does not claim an empty record is missing", () => {
  const tour = emptyTour();
  tour.payload.heritage = { ...tour.payload.heritage };
  delete tour.payload.heritage.experience_type;
  assert.throws(() => resolveContentExperience(tour), /chưa được cập nhật/);
});

test("existing Story playback and its model stay unchanged", () => {
  assert.deepEqual(resolveContentExperience(TEST_TOUR), {
    kind: "story", modelUrl: TEST_TOUR.modelUrl,
  });
  const tour = emptyTour();
  tour.payload.heritage = { ...tour.payload.heritage, experience_type: "story" };
  assert.deepEqual(resolveContentExperience(tour), { kind: "empty", modelUrl: null });
});
