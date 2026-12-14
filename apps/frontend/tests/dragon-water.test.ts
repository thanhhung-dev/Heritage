import assert from "node:assert/strict";
import test from "node:test";
import * as THREE from "three";
import { resolveSceneWater, riverWaterDraft } from "../lib/scene-water";
import { TEST_TOUR } from "../features/tour/tour-data";
import { createFftWater } from "../features/tour/three/fft-water";
import { createWater } from "../features/tour/three/water";
import { createSceneDraft, parseSceneDraft } from "../features/tour/dev/scene-draft";
import { OceanCascade } from "../features/water-preview/vendor/threejs-water-free/src/core/cascade.js";

const model = "https://cdn.example/storage/da-nang/cau-rong/models/CauRong_duoi_gach.glb";
const scene = { ...TEST_TOUR.payload.scenes[0], models: [{ id: 34, file_url: model, format: "glb", lod_level: 0, compression: "ktx2", file_size_bytes: null }] };

test("Cầu Rồng enables FFT water for its verified exterior model only", () => {
  const config = resolveSceneWater("cau-rong", scene, model);
  assert.equal(config?.effect, "fft");
  assert.equal(config?.position[1], 0);
  assert.equal(resolveSceneWater("lang-tu-duc", scene, model), null);
  assert.equal(resolveSceneWater("cau-rong", { ...scene, use_interior_model: true }, model), null);
  assert.equal(resolveSceneWater("cau-rong", { ...scene, models: [{ ...scene.models[0], file_url: "other.glb" }] }, model), null);
  assert.equal(resolveSceneWater("cau-rong", null, model), null);
  assert.equal(resolveSceneWater("cau-rong", { ...scene, water: null }, model)?.effect, "fft");
  const explicit = { position: [1, -5, 3] as [number, number, number], size: [100, 200] as [number, number] };
  assert.deepEqual(resolveSceneWater("cau-rong", { ...scene, water: explicit }, model), explicit);
});

test("FFT surface uses upstream simulation, follows scene placement, and disposes its own resources", () => {
  const config = resolveSceneWater("cau-rong", scene, model)!;
  const fft = createFftWater(config, false);
  assert.deepEqual(fft.mesh.position.toArray(), config.position);
  assert.equal(fft.mesh.rotation.x, -Math.PI / 2);
  assert.ok(fft.mesh.geometry.attributes.position.count <= 26_000);
  assert.equal(fft.textures.length, 4);
  assert.ok(fft.textures.every((texture) => texture.minFilter === THREE.NearestFilter));
  fft.update(1);
  assert.ok(fft.textures.every((texture) => (texture.image.data as Float32Array).every(Number.isFinite)));
  let releases = 0;
  fft.mesh.geometry.addEventListener("dispose", () => releases++);
  fft.mesh.material.addEventListener("dispose", () => releases++);
  fft.textures.forEach((texture) => texture.addEventListener("dispose", () => releases++));
  fft.dispose();
  fft.dispose();
  assert.equal(releases, 6);
});

test("FFT shader patches the installed physical material and preserves standard lighting", () => {
  const fft = createFftWater(resolveSceneWater("cau-rong", scene, model)!);
  try {
    const shader = { vertexShader: THREE.ShaderLib.physical.vertexShader,
      fragmentShader: THREE.ShaderLib.physical.fragmentShader, uniforms: {} } as Parameters<typeof fft.mesh.material.onBeforeCompile>[0];
    fft.mesh.material.onBeforeCompile(shader, {} as THREE.WebGLRenderer);
    assert.match(shader.vertexShader, /transformed \+= vec3\(hgDisplacement/);
    assert.match(shader.fragmentShader, /hgDetailSlope/);
    assert.match(shader.fragmentShader, /#include <lights_physical_fragment>/);
    assert.match(shader.fragmentShader, /roughnessFactor = mix/);
    assert.equal(shader.uniforms.hgGrid.value, 64);
    assert.ok(shader.uniforms.hgFocus.value instanceof THREE.Vector2);
  } finally { fft.dispose(); }
});

test("async FFT loading cannot leak into a dry scene or resurrect a disposed tour", async () => {
  const root = new THREE.Scene();
  const water = createWater(root);
  const config = resolveSceneWater("cau-rong", scene, model)!;
  const pending = water.apply(config);
  water.apply(null);
  await pending;
  assert.equal(root.children.length, 0);
  await water.apply(config);
  const mesh = root.children[0];
  assert.ok(mesh);
  await water.apply({ ...config, position: [100, -1, 0] });
  assert.equal(root.children[0], mesh, "moving water must reuse FFT resources");
  assert.deepEqual(mesh.position.toArray(), [100, -1, 0]);
  const later = water.apply({ ...config, waves: 2 });
  water.dispose();
  await later;
  assert.equal(root.children.length, 0);
});

test("bridge editor drafts retain FFT settings and reject invalid wave inputs", () => {
  const draft = createSceneDraft("cau-rong", "s0", scene);
  assert.equal(draft.water?.effect, "fft");
  assert.ok(parseSceneDraft(JSON.stringify(draft), "cau-rong", "s0", scene.id));
  for (const values of [{ waves: 4 }, { foam: 2 }, { unitScale: 0 }, { quality: "ultra" }]) {
    assert.equal(parseSceneDraft(JSON.stringify({ ...draft, water: { ...draft.water, ...values } }), "cau-rong", "s0", scene.id), null);
  }
});

test("wave fields interpolate between FFT steps without increasing the FFT rate", () => {
  const fft = createFftWater({ ...resolveSceneWater("cau-rong", scene, model)!, seaState: "storm" });
  const original = OceanCascade.prototype.update;
  let simulations = 0;
  OceanCascade.prototype.update = function (time: number) { simulations++; return original.call(this, time); };
  try {
    fft.update(0);
    const start = new Float32Array(fft.textures[0].image.data as Float32Array);
    fft.update(1 / 48);
    const midpoint = new Float32Array(fft.textures[0].image.data as Float32Array);
    fft.update(1 / 24);
    const end = fft.textures[0].image.data as Float32Array;
    assert.ok(start.some((value, i) => Math.abs(value - midpoint[i]) > 1e-6));
    for (let i = 0; i < start.length; i += 17) {
      assert.ok(Math.abs(midpoint[i] - (start[i] + end[i]) * 0.5) < 1e-5);
    }
    simulations = 0;
    for (let frame = 3; frame <= 120; frame++) fft.update(frame / 120);
    assert.ok(simulations <= 50, `two cascades performed ${simulations} FFT updates`);
  } finally { OceanCascade.prototype.update = original; fft.dispose(); }
});

test("FFT shader adds filtered sampling, camera-focused tessellation and patterned foam", () => {
  const fft = createFftWater(resolveSceneWater("cau-rong", scene, model)!, false);
  try {
    const shader = { vertexShader: THREE.ShaderLib.physical.vertexShader,
      fragmentShader: THREE.ShaderLib.physical.fragmentShader, uniforms: {} } as Parameters<typeof fft.mesh.material.onBeforeCompile>[0];
    fft.mesh.material.onBeforeCompile(shader, {} as THREE.WebGLRenderer);
    assert.match(shader.vertexShader, /hgFocus/);
    assert.match(shader.vertexShader, /hgSampleField/);
    assert.match(shader.fragmentShader, /hgFoamPattern/);
    assert.match(shader.fragmentShader, /fwidth/);
    assert.equal(fft.mesh.material.defines?.HG_MANUAL_FILTER, 1);
    assert.ok(fft.mesh.geometry.attributes.position.count <= 26_000);
  } finally { fft.dispose(); }
});

test("FFT water interpolates at the balanced 45 Hz render ceiling", async () => {
  const root = new THREE.Scene();
  const controller = createWater(root);
  try {
    await controller.apply(resolveSceneWater("cau-rong", scene, model));
    let frames = 0;
    for (let i = 0; i < 120; i++) if (controller.update(1 / 120)) frames++;
    assert.ok(frames >= 43 && frames <= 46, `smooth water requested ${frames} frames`);
  } finally { controller.dispose(); }
});

test("a large time jump resynchronizes FFT fields with bounded work", () => {
  const fft = createFftWater(resolveSceneWater("cau-rong", scene, model)!);
  const original = OceanCascade.prototype.update;
  let simulations = 0;
  OceanCascade.prototype.update = function (time: number) { simulations++; return original.call(this, time); };
  try {
    fft.update(1000);
    assert.ok(simulations <= 4, "a seek must not simulate every skipped step");
    assert.ok(fft.textures.every((texture) => (texture.image.data as Float32Array).every(Number.isFinite)));
  } finally { OceanCascade.prototype.update = original; fft.dispose(); }
});


test('Han River city uses metre-scale water only outdoors and respects Studio settings', () => {
  const world = '/models/Cau_Song_Han_City_Web_textured.glb?v=2';
  const exterior = { ...scene, models: [], water: null, use_interior_model: false };
  const water = resolveSceneWater('cau-song-han', exterior, world);
  assert.ok(water);
  assert.equal(water.effect, 'fft');
  assert.equal(water.unitScale, 1);
  assert.deepEqual(water.size, [600, 2000]);
  assert.equal(resolveSceneWater('cau-song-han', { ...exterior, use_interior_model: true }, world), null);
  assert.equal(resolveSceneWater('cau-song-han', scene, world), null);
  const draft = riverWaterDraft(water);
  draft.position[1] = -1;
  assert.equal(water.position[1], 0);
  assert.deepEqual(resolveSceneWater('cau-song-han', { ...exterior, water: draft }, world), draft);
});

test('Studio river effect keeps the scene layout and provides a starter plane', () => {
  assert.deepEqual(riverWaterDraft(null).size, [100, 100]);
  const draft = riverWaterDraft({ position: [1, 2, 3], size: [30, 80], unitScale: 2 });
  assert.deepEqual(draft.position, [1, 2, 3]);
  assert.deepEqual(draft.size, [30, 80]);
  assert.equal(draft.unitScale, 2);
  assert.equal(draft.effect, 'fft');
});
