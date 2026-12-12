import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import * as THREE from "three";
import { resolveClipPlanes } from "../features/tour/three/camera-controller";
import {
  DESKTOP_LIGHT_BUDGET,
  GROUP_GAIN,
  MOBILE_LIGHT_BUDGET,
  applyLedNight,
  bridgeLightBudget,
  buildBridgeLight,
  captureLedMaterials,
  coverageLightRecords,
  createDragonLighting,
  isDragonLedMaterial,
  nightAmountFromSky,
  scaledIntensity,
  selectBridgeLights,
  type BridgeLightRecord,
} from "../features/tour/three/dragon-lights";
import { isDragonModelUrl } from "../features/tour/three/dragon-model";
import { createDragonLedGlow } from "../features/tour/three/dragon-led-glow";
import { createDragonLightReceivers } from "../features/tour/three/dragon-light-receivers";
import { resolveWorldFiles, resolveWorldUrl } from "../features/tour/three/world-model";
import { resolveSceneWater } from "../lib/scene-water";

const oldUrl = "https://cdn.example/storage/da-nang/cau-rong/models/CauRong_duoi_gach.glb";
const publishedV2 = "https://cdn.example/storage/da-nang/cau-rong/models/CauRong_FullTextures_v2_Draco.glb";

test("receiver linking separates RGB dragon lighting from white road lighting", () => {
  const receivers = createDragonLightReceivers();
  const root = new THREE.Group();
  const geometry = new THREE.BoxGeometry();
  const materials = [
    "Road_Asphalt_Matte_NoTexture_WebPBR", "CR_ThucTe_bo_via.002_WebPBR",
    "CR_ThucTe_multi_tay_vin.dwg1_001.002_WebPBR", "CR_ThucTe_be_tong_chan_cau.002_WebPBR",
    "CR_LED_ThepSon_NhanAnhSang_WebPBR", "CR_ThucTe_CR_VongLED_XanhNhat_WebPBR",
  ].map((name) => new THREE.MeshStandardMaterial({ name }));
  materials.forEach((material) => root.add(new THREE.Mesh(geometry, material)));
  const originalHooks = materials.map((material) => material.onBeforeCompile);
  const originalKeys = materials.map((material) => material.customProgramCacheKey);
  receivers.capture(root);
  const key = materials[0].customProgramCacheKey();
  receivers.capture(root);
  assert.equal(materials[0].customProgramCacheKey(), key);
  receivers.setRgbAreaCount(4);
  for (let i = 0; i < materials.length; i++) {
    type Shader = Parameters<THREE.Material["onBeforeCompile"]>[0];
    const shader = { uniforms: {}, vertexShader: "#include <project_vertex>", fragmentShader: "#include <lights_fragment_begin>" } as Shader;
    materials[i].onBeforeCompile(shader, {} as THREE.WebGLRenderer);
    assert.equal(shader.uniforms.tourDragonRgbAreaCount.value, 4);
    if (i >= 4) {
      assert.ok(shader.fragmentShader.includes("#if ( NUM_SPOT_LIGHTS > 0 ) && defined( RE_Direct )"));
      assert.match(shader.fragmentShader, /float\( UNROLLED_LOOP_INDEX \) < tourDragonRgbAreaCount/);
    } else {
      assert.ok(!shader.fragmentShader.includes("#if ( NUM_SPOT_LIGHTS > 0 ) && defined( RE_Direct )"));
      assert.match(shader.fragmentShader, /float\( UNROLLED_LOOP_INDEX \) >= tourDragonRgbAreaCount/);
    }
    // The remaining street rectangles still run the original physical lighting equation.
    assert.match(shader.fragmentShader, /RE_Direct_RectArea\( rectAreaLight/);
    receivers.setRgbAreaCount(0);
    assert.equal(shader.uniforms.tourDragonRgbAreaCount.value, 0);
    receivers.setRgbAreaCount(4);
  }
  receivers.dispose();
  materials.forEach((material, index) => {
    assert.equal(material.onBeforeCompile, originalHooks[index]);
    assert.equal(material.customProgramCacheKey, originalKeys[index]);
    material.dispose();
  });
  geometry.dispose();
});

test("LED glow welds split triangle vertices and lifts buried lenses to the body surface", () => {
  const root = new THREE.Group();
  root.position.set(20, 4, 7);
  const body = new THREE.Mesh(new THREE.BoxGeometry(10, 6, 2), new THREE.MeshStandardMaterial({
    name: "CR_LED_ThepSon_NhanAnhSang_WebPBR", side: THREE.DoubleSide,
  }));
  const lensGeometry = new THREE.PlaneGeometry(0.4, 0.4).toNonIndexed();
  lensGeometry.translate(2, 0, 0.5);
  const lens = new THREE.Mesh(lensGeometry, new THREE.MeshStandardMaterial({ name: "LED_Burst_Lentille_RGB_WebPBR" }));
  root.add(body, lens);
  const glow = createDragonLedGlow(root);
  assert.ok(glow);
  const position = glow.geometry.getAttribute("position");
  assert.equal(position.count, 1);
  assert.ok(Math.abs(position.getX(0) - 2) < 0.001);
  assert.ok(Math.abs(position.getZ(0) - 1.15) < 0.001);
  assert.equal((glow.material as THREE.ShaderMaterial).depthTest, true);
  assert.equal(glow.visible, false);
  glow.geometry.dispose();
  (glow.material as THREE.Material).dispose();
  body.geometry.dispose(); body.material.dispose(); lensGeometry.dispose(); lens.material.dispose();
});

test("captured glow is reused, follows day/night and releases its GPU resources", () => {
  const root = new THREE.Group();
  const model = new THREE.Group();
  root.add(model);
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(), new THREE.MeshStandardMaterial({
    name: "LED_Flex_RGB_Phase_03_WebPBR", emissive: 0x5522ff, emissiveIntensity: 3,
  }));
  model.add(mesh);
  const lighting = createDragonLighting(root, () => {});
  lighting.capture(model);
  lighting.capture(model);
  const glows = model.children.filter((object) => object instanceof THREE.Points);
  assert.equal(glows.length, 1);
  const glow = glows[0] as THREE.Points<THREE.BufferGeometry, THREE.ShaderMaterial>;
  let releasedGeometry = false, releasedMaterial = false;
  glow.geometry.addEventListener("dispose", () => { releasedGeometry = true; });
  glow.material.addEventListener("dispose", () => { releasedMaterial = true; });
  lighting.setNightAmount(1);
  assert.equal(glow.visible, true);
  lighting.update(0.1);
  assert.ok(glow.material.uniforms.seconds.value > 0);
  lighting.setNightAmount(0);
  assert.equal(glow.visible, false);
  lighting.dispose();
  assert.equal(glow.parent, null);
  assert.ok(releasedGeometry && releasedMaterial);
  assert.equal(mesh.material.toneMapped, true);
  mesh.geometry.dispose(); mesh.material.dispose();
});

test("world selection preserves API/R2 URLs including signatures and distinct LODs", () => {
  const signed = `${oldUrl}?X-Amz-Signature=example&X-Amz-Expires=900`;
  assert.equal(isDragonModelUrl(oldUrl), true);
  assert.equal(isDragonModelUrl(publishedV2), true);
  assert.equal(isDragonModelUrl("/other.glb"), false);
  const model = { id: 1, file_url: signed, format: "glb", lod_level: 0, compression: null, file_size_bytes: null };
  const scene = { models: [model] };
  assert.equal(resolveWorldUrl(scene, oldUrl), signed);
  assert.deepEqual(resolveWorldFiles(scene, oldUrl), { preview: signed, full: signed });
  assert.equal(resolveWorldUrl({ models: [] }, oldUrl), oldUrl);
  assert.equal(resolveWorldUrl({ models: [] }, publishedV2), publishedV2);
  assert.equal(resolveWorldUrl({ models: [], use_interior_model: true }, "/other.glb", signed), signed);
  assert.equal(resolveWorldUrl({ models: [] }, "/other.glb"), "/other.glb");
  assert.deepEqual(resolveWorldFiles({ models: [model, { ...model, id: 2, file_url: publishedV2, lod_level: 1 }] }, oldUrl), {
    preview: publishedV2, full: signed,
  });
});

test("river preset follows the API exterior and still rejects another model", () => {
  const scene = { models: [{ id: 1, file_url: oldUrl, format: "glb", lod_level: 0, compression: null, file_size_bytes: null }], use_interior_model: false, water: null };
  assert.equal(resolveSceneWater("cau-rong", scene as never, oldUrl)?.effect, "fft");
  assert.equal(resolveSceneWater("cau-rong", { ...scene, models: [{ ...scene.models[0], file_url: publishedV2 }] } as never, publishedV2)?.effect, "fft");
  assert.equal(resolveSceneWater("cau-rong", { ...scene, models: [{ ...scene.models[0], file_url: "other.glb" }] } as never, oldUrl), null);
});

test("bridge lights follow the sky preset, not a guessed elevation", () => {
  assert.equal(nightAmountFromSky("night"), 1);
  assert.equal(nightAmountFromSky("Nighttime"), 1);
  assert.equal(nightAmountFromSky("admin-scene-4", "night_lantern"), 1);
  assert.equal(nightAmountFromSky("sunset"), 0.5);
  assert.equal(nightAmountFromSky("sunrise"), 0.5);
  assert.equal(nightAmountFromSky("generated", "golden_hour"), 0.5);
  assert.equal(nightAmountFromSky("sunny-morning"), 0);
  assert.equal(nightAmountFromSky("rainy-afternoon"), 0);
  assert.equal(nightAmountFromSky(null, "morning_hue"), 0);
  assert.equal(nightAmountFromSky(null, "overcast_mist"), 0);
  assert.equal(nightAmountFromSky("night", "custom_hdri"), 1);
  assert.equal(nightAmountFromSky(null), 0);
  assert.equal(nightAmountFromSky("admin-scene-9-uuid"), 0);
});

test("LED night scale leaves matte dragon body and ring PBR untouched", () => {
  const body = new THREE.MeshPhysicalMaterial({
    name: "CR_LED_ThepSon_NhanAnhSang_WebPBR",
    color: new THREE.Color().setRGB(0.5, 0.36, 0.12, THREE.LinearSRGBColorSpace),
    metalness: 0.05,
    roughness: 0.64,
    clearcoat: 0,
    emissiveIntensity: 0,
  });
  const ring = new THREE.MeshStandardMaterial({
    name: "CR_ThucTe_CR_VongLED_XanhNhat_WebPBR",
    metalness: 0.08,
    roughness: 0.65,
    emissiveIntensity: 0,
  });
  const led = new THREE.MeshStandardMaterial({
    name: "LED_Flex_RGB_Phase_01",
    emissiveIntensity: 4,
  });
  const root = new THREE.Group();
  root.add(new THREE.Mesh(new THREE.BufferGeometry(), body));
  root.add(new THREE.Mesh(new THREE.BufferGeometry(), ring));
  root.add(new THREE.Mesh(new THREE.BufferGeometry(), led));
  assert.equal(isDragonLedMaterial(body.name), false);
  assert.equal(isDragonLedMaterial(ring.name), false);
  const saved = captureLedMaterials(root);
  assert.equal(saved.length, 1);
  applyLedNight(saved, 0);
  assert.equal(led.emissiveIntensity, 0);
  assert.equal(body.metalness, 0.05);
  assert.equal(body.roughness, 0.64);
  assert.equal(body.clearcoat, 0);
  assert.equal(body.color.getRGB(new THREE.Color(), THREE.LinearSRGBColorSpace).r, 0.5);
  assert.equal(ring.roughness, 0.65);
  applyLedNight(saved, 1);
  assert.equal(led.emissiveIntensity, 4);
  body.dispose();
  ring.dispose();
  led.dispose();
});

test("bridge capture disables embedded Blender lights while preserving materials and tour lights", () => {
  const bridgeRoot = new THREE.Group();
  const model = new THREE.Group();
  const nested = new THREE.Group();
  const sun = new THREE.DirectionalLight(0xffffff, 1639.2000651359558);
  const point = new THREE.PointLight(0xffffff, 54351.41306588226);
  const tourSun = new THREE.DirectionalLight(0xffffff, 1);
  const material = new THREE.MeshStandardMaterial({ color: 0xbba053, roughness: 0.64, metalness: 0.05 });
  const geometry = new THREE.BoxGeometry();
  const color = material.color.clone();
  nested.add(point, new THREE.Mesh(geometry, material));
  model.add(sun, nested);
  bridgeRoot.add(model, tourSun);
  const lighting = createDragonLighting(bridgeRoot, () => {});
  try {
    lighting.capture(model);
    assert.equal(sun.visible, false);
    assert.equal(point.visible, false);
    assert.equal(tourSun.visible, true);
    assert.deepEqual(material.color, color);
    assert.equal(material.roughness, 0.64);
    assert.equal(material.metalness, 0.05);
    lighting.setNightAmount(1);
    lighting.capture(model);
    assert.equal(sun.visible, false);
    assert.equal(point.visible, false);
    assert.equal(tourSun.visible, true);
  } finally {
    lighting.dispose();
    sun.dispose();
    point.dispose();
    tourSun.dispose();
    material.dispose();
    geometry.dispose();
  }
});

test("authored RGB faces animate without changing housings, body or warm street lamps", () => {
  const root = new THREE.Group();
  const model = new THREE.Group();
  root.add(model);
  const geometry = new THREE.BoxGeometry();
  const materials = [
    new THREE.MeshStandardMaterial({ name: "LED_Flex_RGB_Phase_00_WebPBR", emissive: 0x6622ff, emissiveIntensity: 6.9 }),
    new THREE.MeshStandardMaterial({ name: "LED_Flex_RGB_Phase_08_WebPBR", emissive: 0x6622ff, emissiveIntensity: 1.6 }),
    new THREE.MeshStandardMaterial({ name: "LED_Burst_Lentille_RGB_WebPBR", emissive: 0x6622ff, emissiveIntensity: 3 }),
    new THREE.MeshStandardMaterial({ name: "LED_Boitier_Aluminium_Anthracite_WebPBR", color: 0x24282d }),
    new THREE.MeshStandardMaterial({ name: "CR_LED_ThepSon_NhanAnhSang_WebPBR", color: 0xbba053 }),
    new THREE.MeshStandardMaterial({ name: "LED_DenDuong_3000K_WebPBR", emissive: 0xffb456, emissiveIntensity: 5 }),
  ];
  // One joined mesh with multiple material slots, as exported by Blender.
  model.add(new THREE.Mesh(geometry, materials));
  const originals = materials.map((m) => ({ color: m.color.clone(), emissive: m.emissive.clone(), intensity: m.emissiveIntensity }));
  const lighting = createDragonLighting(root, () => {});
  try {
    lighting.capture(model);
    assert.equal(lighting.update(1), false);
    lighting.setNightAmount(1);
    const initial = materials[0].emissive.clone();
    assert.equal(materials[0].toneMapped, false);
    assert.equal(materials[2].toneMapped, false);
    assert.equal(materials[4].toneMapped, true);
    assert.equal(lighting.update(0.01), false);
    assert.equal(lighting.update(0.04), true);
    for (let i = 0; i < 320; i++) {
      lighting.update(0.1);
    }
    assert.ok(!materials[0].emissive.equals(initial));
    assert.ok(materials[0].emissiveIntensity <= 2);
    assert.equal(lighting.lightCount(), 0);
    for (const index of [3, 4, 5]) {
      assert.deepEqual(materials[index].color, originals[index].color);
      assert.deepEqual(materials[index].emissive, originals[index].emissive);
    }
    const paused = materials[0].emissive.clone();
    assert.equal(lighting.update(10, false), false);
    assert.deepEqual(materials[0].emissive, paused);
    root.visible = false;
    assert.equal(lighting.update(10), false);
    root.visible = true;
    lighting.setNightAmount(0);
    assert.equal(materials[0].toneMapped, true);
    assert.equal(materials[0].emissiveIntensity, 0);
    assert.deepEqual(materials[0].emissive, originals[0].emissive);
    assert.equal(lighting.update(1), false);
  } finally {
    lighting.dispose();
    materials.forEach((material) => material.dispose());
    geometry.dispose();
  }
  materials.forEach((material, index) => {
    assert.deepEqual(material.emissive, originals[index].emissive);
    assert.equal(material.emissiveIntensity, originals[index].intensity);
  });
});

test("light budget keeps head, body and street lights and drops effect lights", () => {
  const payload = JSON.parse(readFileSync(new URL("../public/models/cau-rong/CauRong_Blender_Lights.json", import.meta.url), "utf8")) as { lights: BridgeLightRecord[] };
  const desktop = selectBridgeLights(payload.lights, bridgeLightBudget(false));
  const mobile = selectBridgeLights(payload.lights, bridgeLightBudget(true));
  assert.equal(bridgeLightBudget(false), DESKTOP_LIGHT_BUDGET);
  assert.ok(DESKTOP_LIGHT_BUDGET <= 10);
  assert.ok(MOBILE_LIGHT_BUDGET <= 6);
  assert.equal(desktop.length, DESKTOP_LIGHT_BUDGET);
  assert.equal(mobile.length, MOBILE_LIGHT_BUDGET);
  assert.ok(desktop.filter((light) => light.blenderType === "AREA").length <= 2);
  assert.equal(mobile.filter((light) => light.blenderType === "AREA").length, 2);
  for (const light of [...desktop, ...mobile]) {
    assert.equal(light.enabledInBlender, true);
    assert.equal(light.optionalEffect, false);
    assert.equal(light.group.startsWith("FX_"), false);
    assert.ok(light.blenderType === "SPOT" || light.blenderType === "AREA");
  }
  assert.equal(desktop.filter((light) => light.group === "LED_Reach_DauRong").length, 2);
  assert.ok(desktop.some((light) => light.group === "LED_RoiThan"));
  assert.ok(desktop.some((light) => light.group === "LED_DenDuong_ThucTe"));
  assert.ok(mobile.some((light) => light.group === "LED_Reach_DauRong"));
  assert.ok(mobile.some((light) => light.group === "LED_RoiThan"));
  assert.ok(mobile.some((light) => light.group === "LED_RoiDuoi"));
  assert.ok(mobile.some((light) => light.group === "LED_DenDuong_ThucTe"));
  assert.equal(new Set(desktop.map((light) => light.name)).size, desktop.length);
  const spot = desktop.find((light) => light.blenderType === "SPOT");
  assert.ok(spot && (spot.outerConeAngle ?? 0) < Math.PI);
  assert.equal(scaledIntensity(spot, 1), (spot.threeIntensityCandela ?? 0) * GROUP_GAIN[spot.group]);
  assert.equal(scaledIntensity(spot, 0), 0);
  // At 100 model units, the head flood must not deliver thousands of lux.
  assert.ok(scaledIntensity(spot, 1) / 100 ** 2 <= 30);
  const built = buildBridgeLight(spot, 1);
  assert.ok(built?.light instanceof THREE.SpotLight);
  assert.equal((built?.light as THREE.SpotLight).decay, 2);
  assert.equal((built?.light as THREE.SpotLight).distance, 0);
  assert.equal((built?.light as THREE.SpotLight).castShadow, false);
  assert.ok(built?.target);
  built?.light.dispose();
});

test("broad body luminaires cover both sides without increasing the light budget", () => {
  const payload = JSON.parse(readFileSync(new URL("../public/models/cau-rong/CauRong_Blender_Lights.json", import.meta.url), "utf8")) as { lights: BridgeLightRecord[] };
  const original = JSON.stringify(payload);
  for (const mobile of [false, true]) {
    const selected = selectBridgeLights(payload.lights, bridgeLightBudget(mobile));
    const coverage = coverageLightRecords(selected, payload.lights);
    assert.equal(coverage.length, selected.length);
    const body = coverage.filter((record) => record.group === "LED_RoiThan");
    const areas = coverage.filter((record) => record.blenderType === "AREA");
    assert.deepEqual(areas.slice(0, body.length).map((record) => record.group), body.map((record) => record.group));
    assert.ok(areas.slice(body.length).every((record) => record.group === "LED_DenDuong_ThucTe"));
    assert.ok(coverage.filter((record) => record.blenderType === "SPOT")
      .every((record) => record.group === "LED_Reach_DauRong" || record.group === "LED_RoiDuoi"));
    assert.ok(body.some((record) => record.position[2] < 0));
    assert.ok(body.some((record) => record.position[2] > 0));
    for (const record of body) {
      const built = buildBridgeLight(record, 1);
      assert.ok(built?.light instanceof THREE.RectAreaLight);
      assert.ok(built.light.width > 1000);
      assert.ok(record.position[2] * record.direction[2] < 0);
      built.light.dispose();
    }
    for (const record of coverage.filter((item) => item.group === "LED_DenDuong_ThucTe")) {
      // The road rises toward the eastern bank; luminaires must stay above the deck.
      assert.ok(record.position[1] > 230);
      assert.ok(record.direction[1] < 0);
      assert.ok(scaledIntensity(record, 1) >= 2);
      assert.ok(record.colorLinearRGB[0] >= record.colorLinearRGB[1]);
    }
  }
  assert.equal(JSON.stringify(payload), original);
});

test("bridge clip keeps far/near within 8000 and leaves Petra-scale worlds alone", () => {
  const dragon = resolveClipPlanes(2800, 15000, true);
  assert.ok(dragon.near >= 0.5);
  assert.ok(dragon.far / dragon.near <= 8000 + 1e-6);
  assert.equal(dragon.far, 15000);
  const petra = resolveClipPlanes(24.618, 4000);
  assert.equal(petra.near, Math.max(24.618 / 20000, 0.01));
  assert.equal(petra.far, 4000);
});

test("createDragonLighting hides bridge lights during daytime (nightAmount = 0) to skip GPU light evaluation", async () => {
  const payload = JSON.parse(readFileSync(new URL("../public/models/cau-rong/CauRong_Blender_Lights.json", import.meta.url), "utf8")) as { lights: BridgeLightRecord[] };
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async () => ({
    ok: true,
    status: 200,
    json: async () => ({ lights: payload.lights }),
  })) as unknown as typeof fetch;

  const bridgeRoot = new THREE.Group();
  const lighting = createDragonLighting(bridgeRoot, () => {});
  try {
    lighting.setNightAmount(0);
    await lighting.load();
    const lights = bridgeRoot.children.filter((obj): obj is THREE.Light => (obj as THREE.Light).isLight === true);
    assert.ok(lights.length > 0);
    assert.ok(lights.every((light) => light.visible === false && light.intensity === 0));

    lighting.setNightAmount(0.5);
    assert.ok(lights.every((light) => light.visible === true && light.intensity > 0));

    lighting.setNightAmount(0);
    assert.ok(lights.every((light) => light.visible === false && light.intensity === 0));
  } finally {
    lighting.dispose();
    globalThis.fetch = originalFetch;
  }
});

test("night shader preparation includes the rig and restores daytime before the async compile settles", async () => {
  const payload = JSON.parse(readFileSync(new URL("../public/models/cau-rong/CauRong_Blender_Lights.json", import.meta.url), "utf8")) as { lights: BridgeLightRecord[] };
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async () => ({ ok: true, json: async () => payload })) as typeof fetch;
  const root = new THREE.Group();
  const lighting = createDragonLighting(root, () => {});
  try {
    await lighting.load();
    const lights = root.children.filter((object): object is THREE.Light => object instanceof THREE.Light);
    let finish!: () => void;
    const pending = lighting.prepareNight(() => {
      assert.equal(lights.length, DESKTOP_LIGHT_BUDGET);
      assert.ok(lights.every((light) => light.visible));
      return new Promise<void>((resolve) => { finish = resolve; });
    });
    assert.ok(lights.every((light) => !light.visible && light.intensity === 0));
    lighting.setNightAmount(1);
    finish();
    await pending;
    assert.ok(lights.every((light) => light.visible && light.intensity > 0));
    lighting.setNightAmount(0);
    assert.throws(() => lighting.prepareNight(() => { throw new Error("compile failed"); }), /compile failed/);
    assert.ok(lights.every((light) => !light.visible));
  } finally {
    lighting.dispose();
    globalThis.fetch = originalFetch;
  }
});

test("a failed rig load keeps night visible and can retry the original street lighting", async () => {
  const payload = JSON.parse(readFileSync(new URL("../public/models/cau-rong/CauRong_Blender_Lights.json", import.meta.url), "utf8"));
  const originalFetch = globalThis.fetch;
  let requests = 0;
  globalThis.fetch = (async () => {
    requests++;
    return requests === 1
      ? { ok: false, status: 404 }
      : { ok: true, json: async () => payload };
  }) as typeof fetch;
  const root = new THREE.Group();
  const lighting = createDragonLighting(root, () => {});
  try {
    lighting.setNightAmount(1);
    await assert.rejects(lighting.load(), /404/);
    const fallback = root.children.find((object) => object instanceof THREE.HemisphereLight);
    assert.ok(fallback instanceof THREE.HemisphereLight);
    assert.ok(fallback.visible && fallback.intensity > 0);
    lighting.setNightAmount(0);
    assert.equal(fallback.visible, false);
    assert.equal(fallback.intensity, 0);
    lighting.setNightAmount(1);
    await lighting.load();
    assert.equal(requests, 2);
    assert.equal(fallback.parent, null);
    assert.equal(lighting.lightCount(), DESKTOP_LIGHT_BUDGET);
    assert.ok(root.children.some((object) => object.name.startsWith("LED_DenDuong")));
  } finally {
    lighting.dispose();
    globalThis.fetch = originalFetch;
    assert.equal(root.children.length, 0);
  }
});

test("an empty rig is a loading failure and a disposed rig cannot add fallback lights", async () => {
  const originalFetch = globalThis.fetch;
  let respond!: (response: Response) => void;
  globalThis.fetch = () => new Promise<Response>((resolve) => { respond = resolve; });
  const root = new THREE.Group();
  const lighting = createDragonLighting(root, () => {});
  try {
    lighting.setNightAmount(1);
    const pending = lighting.load();
    respond({ ok: true, json: async () => ({ lights: [] }) } as Response);
    await assert.rejects(pending, /đèn/);
    assert.ok(root.children.some((object) => object instanceof THREE.HemisphereLight));
    const retry = lighting.load();
    lighting.dispose();
    respond({ ok: false, status: 503 } as Response);
    await assert.rejects(retry, /503/);
    assert.equal(root.children.length, 0);
  } finally {
    lighting.dispose();
    globalThis.fetch = originalFetch;
  }
});
