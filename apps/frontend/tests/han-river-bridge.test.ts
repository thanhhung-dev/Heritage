import assert from "node:assert/strict";
import test from "node:test";
import * as THREE from "three";
import {
  HAN_RIVER_BRIDGE_PIVOT_NAME,
  createHanRiverBridgeMotion,
  hanRiverBridgeMode,
} from "../features/tour/three/han-river-bridge-motion";

function cableShader(material: THREE.Material) {
  const shader = {
    uniforms: {}, vertexShader: THREE.ShaderLib.basic.vertexShader, fragmentShader: THREE.ShaderLib.basic.fragmentShader,
  } as Parameters<THREE.Material["onBeforeCompile"]>[0];
  material.onBeforeCompile(shader, {} as THREE.WebGLRenderer);
  return shader;
}

function createBridgeRoot() {
  const root = new THREE.Group();
  const pivot = new THREE.Group();
  pivot.name = HAN_RIVER_BRIDGE_PIVOT_NAME;
  root.add(pivot);

  const led = new THREE.Mesh(
    new THREE.BoxGeometry(1, 1, 1),
    new THREE.MeshStandardMaterial({ name: "WEB_SH_LED_RGB_SH_Cap_Dong_Bac_01" }),
  );
  const strip = new THREE.Mesh(
    new THREE.BoxGeometry(1, 1, 1),
    new THREE.MeshStandardMaterial({ name: "WEB_SH_LED_Lan_can_4000K" }),
  );
  pivot.add(led, strip);
  return { root, pivot, led, strip };
}

test("only s3 rotates while lighting follows the architecture title", () => {
  const scenes = [
    { slug: "s3", title: "Lịch sử hình thành: Khát vọng của người dân" },
    { slug: "s4", title: "Kiến trúc độc đáo: Cây cầu quay" },
    { slug: "s5", title: "Cầu Sông Hàn: Niềm tự hào còn mãi" },
  ];
  for (const slug of ["cau-song-han", "han-river-bridge"]) {
    assert.equal(hanRiverBridgeMode(slug, "s3", scenes), "rotation");
    assert.equal(hanRiverBridgeMode(slug, "s4", scenes), "lighting");
    assert.equal(hanRiverBridgeMode(slug, "s5", scenes), "fireworks");
  }
  assert.equal(hanRiverBridgeMode("cau-rong", "s4", scenes), "off");
  assert.equal(hanRiverBridgeMode("cau-rong", "s3", scenes), "off");
  assert.equal(hanRiverBridgeMode("cau-rong", "s5", scenes), "off");
  assert.equal(hanRiverBridgeMode("cau-song-han", "s3", scenes.slice(1)), "off");
});

test("s5 starts automatically at the GLB platforms, loops and releases particles on exit", () => {
  const { root, pivot } = createBridgeRoot();
  root.position.set(55, 11, 8);
  root.rotation.y = 0.9;
  const group = new THREE.Group();
  group.position.set(3, 4, 5);
  root.add(group);
  const platform = new THREE.Mesh(new THREE.BoxGeometry(8, 2, 8), new THREE.MeshBasicMaterial());
  platform.name = "Fireworks_River_Platform_02";
  platform.position.set(1, 2, 3);
  group.add(platform);
  const motion = createHanRiverBridgeMotion();
  motion.setMode("fireworks");
  motion.setRoot(root);
  const show = root.getObjectByName("HanRiverFireworks");
  assert.ok(show instanceof THREE.Points);
  const trails = show.getObjectByName("HanFireworkTrails");
  assert.ok(trails instanceof THREE.LineSegments);
  assert.equal(trails.material.uniforms.time, show.material.uniforms.time);
  const indices = trails.geometry.getIndex();
  assert.ok(indices && indices.count > 0);
  const ray = show.geometry.getAttribute("ray");
  for (let i = 0; i < indices.count; i += 2) {
    assert.ok(ray.getW(indices.getX(i)) < ray.getW(indices.getX(i + 1)));
  }
  assert.equal(motion.update(0.5), true);
  assert.equal(show.visible, true);
  const positions = show.geometry.getAttribute("position");
  const origins = new Set<string>();
  for (let i = 0; i < positions.count; i++) {
    origins.add([positions.getX(i), positions.getY(i), positions.getZ(i)].map(v => v.toFixed(3)).join(","));
  }
  assert.deepEqual(origins, new Set(["4.000,7.000,8.000", "-194.500,4.171,-169.910", "-194.345,4.098,-233.937"]));
  assert.equal(show.material.uniforms.time.value, 0.5);
  motion.update(16);
  assert.equal(show.material.uniforms.time.value, 0.5);
  assert.equal(pivot.rotation.y, 0);
  motion.update(0.25, false);
  assert.equal(show.visible, false);
  assert.equal(show.material.uniforms.time.value, 0.5);
  motion.update(0.25);
  assert.equal(show.visible, true);
  let disposed = 0;
  show.geometry.addEventListener("dispose", () => disposed++);
  show.material.addEventListener("dispose", () => disposed++);
  trails.geometry.addEventListener("dispose", () => disposed++);
  trails.material.addEventListener("dispose", () => disposed++);
  motion.setMode("lighting");
  assert.equal(disposed, 4);
  assert.equal(show.parent, null);
  motion.setMode("fireworks");
  const next = new THREE.Group();
  motion.setRoot(next);
  assert.equal(root.getObjectByName("HanRiverFireworks"), undefined);
  assert.ok(next.getObjectByName("HanRiverFireworks"));
  motion.dispose();
  assert.equal(next.children.length, 0);
  platform.geometry.dispose();
  platform.material.dispose();
});

test("s5 sound follows the show clock, respects mute and releases Web Audio on exit", () => {
  const previousWindow = globalThis.window;
  const previousDocument = globalThis.document;
  const sounds: number[] = [], gains: number[] = [];
  let stopped = 0, closed = 0;
  class TestContext {
    state = "running";
    createGain() {
      return { gain: { setTargetAtTime: (value: number) => gains.push(value) }, connect() {}, disconnect() {} };
    }
    createBuffer(_channels: number, length: number) {
      return { length, copyToChannel(data: Float32Array) {
        assert.ok(data.every(v => Number.isFinite(v) && Math.abs(v) <= 1));
        assert.ok(data.some(v => Math.abs(v) > 0.02));
      } };
    }
    createBufferSource() {
      return { playbackRate: {}, buffer: { length: 0 }, connect() {}, disconnect() {},
        start() { sounds.push(this.buffer.length); }, stop() { stopped++; } };
    }
    close() { closed++; }
  }
  globalThis.window = Object.assign(new EventTarget(), { AudioContext: TestContext }) as unknown as typeof window;
  const page = Object.assign(new EventTarget(), { hidden: false });
  globalThis.document = page as unknown as Document;
  const motion = createHanRiverBridgeMotion();
  try {
    motion.setFireworksVolume(0.09);
    motion.setMode("fireworks");
    motion.setRoot(new THREE.Group());
    for (let i = 0; i < 16 * 60; i++) motion.update(1 / 60);
    assert.equal(sounds.filter(length => length === 28800).length, 10);
    assert.equal(sounds.filter(length => length === 50400).length, 11);
    motion.setFireworksVolume(0);
    assert.equal(stopped, 21);
    motion.update(2);
    assert.equal(sounds.length, 21);
    motion.setFireworksVolume(0.18);
    assert.deepEqual(gains, [0.09, 0, 0.18]);
    motion.update(1);
    assert.equal(sounds.length, 22);
    page.hidden = true;
    page.dispatchEvent(new Event("visibilitychange"));
    assert.equal(stopped, 22);
    motion.update(1);
    assert.equal(sounds.length, 22);
    page.hidden = false;
    motion.update(1.4);
    assert.ok(sounds.length > 22);
    motion.setMode("off");
    assert.equal(stopped, sounds.length);
    assert.equal(closed, 1);
  } finally {
    motion.dispose();
    globalThis.window = previousWindow;
    globalThis.document = previousDocument;
  }
});

test("s3 can run lights and narration rotation together even with gaps in scene keys", () => {
  const scenes = [
    { slug: "s3", title: "KIẾN TRÚC ĐỘC ĐÁO".normalize("NFD") },
    { slug: "s7", title: "Cảnh kế tiếp" },
  ];
  assert.equal(hanRiverBridgeMode("cau-song-han", "s3", scenes), "lighting-and-rotation");
  assert.equal(hanRiverBridgeMode("cau-song-han", "s4", scenes), "off");
  assert.equal(hanRiverBridgeMode("cau-song-han", "s7", scenes), "off");
  assert.equal(hanRiverBridgeMode("cau-song-han", "s0", scenes.slice(0, 1)), "off");
  const { root, pivot, led } = createBridgeRoot();
  const motion = createHanRiverBridgeMotion();
  const audio = { currentTime: 5.5, duration: 11, paused: false, ended: false };
  motion.setRoot(root);
  motion.setMode(hanRiverBridgeMode("cau-song-han", "s3", scenes), () => audio);
  const shader = cableShader(led.material);
  motion.update(1);
  assert.equal(shader.uniforms.hanPhase.value, 1 / 12);
  assert.equal(pivot.rotation.y, Math.PI / 2);
  audio.paused = true;
  audio.currentTime = 11;
  motion.update(1);
  assert.equal(pivot.rotation.y, 0);
  assert.equal(shader.uniforms.hanPhase.value, 2 / 12);
  motion.dispose();
});

test("s3 waits for narration, pauses with audio and completes just one opening and closing per playback", () => {
  const { root, pivot } = createBridgeRoot();
  const motion = createHanRiverBridgeMotion();
  motion.setRoot(root);
  motion.setMode("rotation");
  assert.equal(motion.update(10), false);
  const audio = { currentTime: 0, duration: 60, paused: true, ended: false };
  motion.setMode("rotation", () => audio);
  assert.equal(motion.update(10), false);
  audio.paused = false;
  audio.currentTime = 5;
  motion.update(0.016);
  assert.equal(pivot.rotation.y, Math.PI / 4);
  audio.paused = true;
  assert.equal(motion.update(15), false);
  assert.equal(pivot.rotation.y, Math.PI / 4);
  audio.paused = false;
  for (const [second, degrees] of [[10, 90], [12, 90], [17, 45], [22, 0], [34, 0], [58, 0]]) {
    audio.currentTime = second;
    motion.update(0.016);
    assert.ok(Math.abs(pivot.rotation.y - THREE.MathUtils.degToRad(degrees)) < 1e-9);
  }
  audio.currentTime = 0;
  motion.update(0.016);
  audio.currentTime = 10;
  motion.update(0.016);
  assert.equal(pivot.rotation.y, Math.PI / 2);
  audio.ended = true;
  motion.update(0.016);
  assert.equal(pivot.rotation.y, 0);

  motion.dispose();
});

test("switching between lighting and s3 restores the original pose and materials", () => {
  const { root, pivot, led, strip } = createBridgeRoot();
  const fixedStrip = strip.clone();
  root.add(fixedStrip);
  const ledMaterial = led.material as THREE.MeshStandardMaterial;
  const stripMaterial = strip.material as THREE.MeshStandardMaterial;
  const motion = createHanRiverBridgeMotion();

  const getAudio = () => ({ currentTime: 5, duration: 30, paused: false, ended: false });
  motion.setMode("lighting", getAudio);
  motion.setRoot(root);
  assert.equal(pivot.children.filter((object) => object instanceof THREE.SpotLight).length, 4);
  assert.notEqual(led.material, ledMaterial);
  assert.notEqual(strip.material, stripMaterial);
  assert.notEqual(fixedStrip.material, stripMaterial);
  assert.ok(led.material instanceof THREE.MeshBasicMaterial);
  assert.equal(led.material.toneMapped, false);
  assert.equal(led.material.fog, false);
  const shader = cableShader(led.material);
  assert.match(shader.vertexShader, /#include <project_vertex>\s+float ledRadius/);
  assert.match(shader.fragmentShader, /hanDistance .* - hanPhase/);
  assert.equal(shader.uniforms.hanPhase.value, 0);
  assert.equal(strip.material.color.getHex(), 0xffd89a);
  assert.ok(root.getObjectByProperty("isHemisphereLight", true));

  motion.update(5);
  assert.equal(shader.uniforms.hanPhase.value, 5 / 12);
  motion.update(7);
  assert.equal(shader.uniforms.hanPhase.value, 0);
  assert.equal(pivot.rotation.y, 0);
  motion.setMode("rotation", getAudio);
  assert.equal(root.getObjectByProperty("isLight", true), undefined);
  assert.equal(led.material, ledMaterial);
  assert.equal(strip.material, stripMaterial);
  assert.equal(fixedStrip.material, stripMaterial);
  assert.equal(pivot.children.filter((object) => object instanceof THREE.SpotLight).length, 0);
  motion.update(5);
  assert.ok(pivot.rotation.y > 0);
  motion.setMode("lighting");
  assert.equal(pivot.rotation.y, 0);
  assert.equal(pivot.children.filter((object) => object instanceof THREE.SpotLight).length, 4);
  motion.setMode("off");
  assert.equal(led.material, ledMaterial);
  assert.equal(fixedStrip.material, stripMaterial);

  motion.dispose();
  led.geometry.dispose();
  strip.geometry.dispose();
  ledMaterial.dispose();
  stripMaterial.dispose();
});

test("changing the active world restores the old bridge before binding the new one", () => {
  const first = createBridgeRoot();
  const second = createBridgeRoot();
  const firstMaterial = first.led.material;
  const motion = createHanRiverBridgeMotion();
  motion.setRoot(first.root);
  motion.setMode("lighting");
  motion.update(5);
  motion.setRoot(second.root);

  assert.equal(first.pivot.rotation.y, 0);
  assert.equal(first.led.material, firstMaterial);
  assert.equal(first.pivot.children.filter((object) => object instanceof THREE.SpotLight).length, 0);
  assert.equal(second.pivot.children.filter((object) => object instanceof THREE.SpotLight).length, 4);

  motion.dispose();
  for (const bridge of [first, second]) {
    bridge.led.geometry.dispose();
    bridge.strip.geometry.dispose();
    (bridge.led.material as THREE.Material).dispose();
    (bridge.strip.material as THREE.Material).dispose();
  }
});

test("reduced motion keeps lights static and pauses s3 rotation", () => {
  const { root, pivot, led } = createBridgeRoot();
  const motion = createHanRiverBridgeMotion();
  motion.setRoot(root);
  motion.setMode("lighting");
  const shader = cableShader(led.material);
  assert.equal(motion.update(5, false), false);
  assert.equal(shader.uniforms.hanPhase.value, 0);
  assert.equal(pivot.rotation.y, 0);
  assert.equal(pivot.children.filter((object) => object instanceof THREE.SpotLight).length, 4);
  motion.setMode("rotation", () => ({ currentTime: 5, duration: 30, paused: false, ended: false }));
  assert.equal(motion.update(5, false), false);
  assert.equal(pivot.rotation.y, 0);
  assert.equal(pivot.children.filter((object) => object instanceof THREE.SpotLight).length, 0);
  motion.dispose();
});

test("the deck stays lit between lamps at zero exposure and restores its materials before rotation", () => {
  const root = new THREE.Group();
  const geometry = new THREE.PlaneGeometry(12, 20).rotateX(-Math.PI / 2);
  const map = new THREE.Texture();
  const asphalt = new THREE.MeshStandardMaterial({ name: "WEB_SH_Mat_duong_Nhua_hat_min", map });
  const stripe = new THREE.MeshStandardMaterial({ name: "WEB_SH_Vach_tim_Vang_cu_nhe" });
  const city = new THREE.MeshStandardMaterial({ name: "CITY_Asphalt" });
  const deck = new THREE.Mesh(geometry, [asphalt, stripe, city]);
  root.add(deck);
  const motion = createHanRiverBridgeMotion();
  motion.setRoot(root);
  motion.setMode("lighting");
  assert.equal(motion.update(1), false);
  assert.equal(deck.material[2], city);
  assert.equal(deck.material[0].map, map);
  assert.equal(asphalt.fog, true);
  for (const [i, color] of [0x948d80, 0xffd04c].entries()) {
    const lit = deck.material[i];
    assert.equal(lit.fog, false);
    const shader = { ...THREE.ShaderLib.standard, uniforms: {} } as Parameters<THREE.Material["onBeforeCompile"]>[0];
    lit.onBeforeCompile(shader, {} as THREE.WebGLRenderer);
    assert.equal(shader.uniforms.hanRoadLight.value.getHex(), color);
    assert.match(shader.vertexShader, /hanRoadTop = smoothstep.*normal.y/);
    assert.match(shader.fragmentShader, /<tonemapping_fragment>.*roadLight [*] hanRoadTop.*<colorspace_fragment>/s);
  }
  motion.setMode("rotation");
  assert.equal(deck.material[0], asphalt);
  assert.equal(deck.material[1], stripe);
  motion.dispose();
  for (const resource of [geometry, asphalt, stripe, city, map]) resource.dispose();
});

test("street lamps match both GLB variants, deduplicate coincident lenses and light the road only in the architecture stop", () => {
  const root = new THREE.Group();
  root.position.set(10, 2, 30);
  const road = new THREE.Mesh(new THREE.PlaneGeometry(60, 12), new THREE.MeshStandardMaterial({ name: "WEB_SH_Mat_duong_Nhua_hat_min" }));
  road.rotation.x = -Math.PI / 2;
  const lens = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.1, 0.5), new THREE.MeshStandardMaterial({ name: "WEB_SH_Den_Kinh_tan_quang" }));
  lens.position.set(5, 9, 3);
  const night = new THREE.Mesh(lens.geometry, new THREE.MeshStandardMaterial({ name: "WEB_SH_LED_Den_duong_3000K" }));
  night.position.copy(lens.position);
  const opposite = lens.clone();
  opposite.position.z = -3;
  root.add(road, lens, night, opposite);
  const original = lens.material;
  const motion = createHanRiverBridgeMotion();
  motion.setRoot(root);
  motion.setMode("lighting");
  const halos = root.getObjectByName("HanStreetLampHalos");
  const pools = root.getObjectByName("HanStreetLampPools");
  assert.ok(halos instanceof THREE.Points && pools instanceof THREE.InstancedMesh);
  assert.equal(halos.geometry.getAttribute("position").count, 2);
  assert.equal(pools.count, 2);
  const matrix = new THREE.Matrix4();
  pools.getMatrixAt(0, matrix);
  assert.ok(new THREE.Vector3().setFromMatrixPosition(matrix).distanceTo(new THREE.Vector3(5, 0.035, 3)) < 1e-5);
  motion.update(3);
  assert.equal(lens.material.color.getHex(), 0xffcb88);
  assert.equal(night.material.color.getHex(), 0xffcb88);
  motion.setMode("rotation");
  assert.equal(lens.material, original);
  assert.equal(halos.parent, null);
  assert.equal(pools.parent, null);
  motion.dispose();
  road.geometry.dispose();
  road.material.dispose();
  lens.geometry.dispose();
  original.dispose();
  night.material.dispose();
});
