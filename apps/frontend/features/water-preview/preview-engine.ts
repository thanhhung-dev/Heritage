import {
  WebGPURenderer, Scene, PerspectiveCamera, HemisphereLight, DirectionalLight,
  ACESFilmicToneMapping, SRGBColorSpace,
  MeshStandardNodeMaterial,
} from "three/webgpu";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { Water, PRESETS, createOceanFloor } from "./vendor/threejs-water-free/src/index.js";
import {
  WATER_QUALITY, pixelRatioForWater, makeWaterPreviewPreset, createWaterFrameClock,
  type WaterPreviewSettings, type WaterQuality,
} from "./preview-policy";

export interface WaterPreviewStats {
  fps: number;
  simulationMs: number;
  quality: WaterQuality;
  backend: string;
  pixelRatio: number;
  reducedMotion: boolean;
  ready: boolean;
}

/** Own renderer, scene and lifecycle: never imports or changes the tour engine. */
export function mountWaterPreview(
  host: HTMLElement,
  initialSettings: WaterPreviewSettings,
  report: (stats: WaterPreviewStats) => void,
  fail: (error: unknown) => void,
) {
  const renderer = new WebGPURenderer({ antialias: false, alpha: false });
  renderer.toneMapping = ACESFilmicToneMapping;
  renderer.outputColorSpace = SRGBColorSpace;
  renderer.domElement.setAttribute("aria-label", "Mặt nước tương tác: kéo để xoay, cuộn để zoom");
  host.appendChild(renderer.domElement);
  const scene = new Scene();
  const camera = new PerspectiveCamera(50, 1, 0.2, 8000);
  camera.position.set(145, 9, 90);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.target.set(75, 0, -30);
  controls.enableDamping = true;
  controls.dampingFactor = 0.07;
  controls.minDistance = 3;
  controls.maxDistance = 600;
  controls.maxPolarAngle = Math.PI * 0.495;
  controls.update();
  const skyLight = new HemisphereLight(0xcde6ff, 0x657067, 1.3);
  const sun = new DirectionalLight(0xffecd0, 2);
  sun.position.set(30, 60, 50);
  scene.add(skyLight, sun);
  const preference = window.matchMedia("(prefers-reduced-motion: reduce)");
  let settings = { ...initialSettings };
  let effectiveQuality: WaterQuality = initialSettings.quality === "auto" ? "balanced" : initialSettings.quality;
  let water: Water | null = null;
  let floor: ReturnType<typeof createOceanFloor> | null = null;
  let clock = createWaterFrameClock(45, 24);
  let disposed = false, initialized = false, dirty = true;
  let frame = 0, revision = "", seconds = 0;
  let windowStart = 0, draws = 0, simulationCount = 0, simulationMs = 0, slowWindows = 0;
  let adaptiveScale = 1;
  let backend = "Đang khởi tạo";

  function resize() {
    if (!initialized || disposed) return;
    const width = Math.max(1, host.clientWidth), height = Math.max(1, host.clientHeight);
    const ratio = pixelRatioForWater(width, height, window.devicePixelRatio, effectiveQuality) * adaptiveScale;
    renderer.setPixelRatio(ratio);
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    dirty = true;
  }

  function releaseWater() {
    if (water) { scene.remove(water.object); water.dispose(); water = null; }
    if (floor) {
      scene.remove(floor.mesh);
      floor.geometry.dispose();
      floor.material.dispose();
      floor = null;
    }
  }

  function build() {
    const profile = WATER_QUALITY[effectiveQuality];
    const nextRevision = JSON.stringify([effectiveQuality, settings.lighting, settings.seaState, settings.waves, settings.foam]);
    if (revision === nextRevision) return;
    releaseWater();
    const preset = makeWaterPreviewPreset(PRESETS, settings);
    const night = settings.lighting === "night";
    skyLight.color.set(night ? 0x436382 : 0xcde6ff);
    skyLight.groundColor.set(night ? 0x0a101b : 0x657067);
    skyLight.intensity = night ? 0.18 : 1.3;
    sun.color.set(preset.sun.color);
    sun.intensity = preset.sun.intensity * 2;
    const elevation = preset.sun.elevation * Math.PI / 180;
    const azimuth = preset.sun.azimuth * Math.PI / 180;
    sun.position.set(100 * Math.cos(elevation) * Math.cos(azimuth),
      100 * Math.sin(elevation), 100 * Math.cos(elevation) * Math.sin(azimuth));
    renderer.toneMappingExposure = night ? 0.9 : 1;
    water = new Water({ preset, quality: profile.features, extent: 2600 });
    scene.add(water.object);
    floor = createOceanFloor({ size: 600, segments: 48, deepDepth: 14, beachHeight: 5,
      timeNode: water.timeNode, preset: { ...preset.floor, causticIntensity: effectiveQuality === "economy" ? 0 : 0.55 } });
    if (effectiveQuality !== "high") {
      // Remove the caustic shader path entirely on the performance profiles.
      floor.material.dispose();
      floor.material = new MeshStandardNodeMaterial({ color: 0x92927a, roughness: 0.95 });
      floor.mesh.material = floor.material;
    }
    scene.add(floor.mesh);
    water.update(seconds, camera);
    clock = createWaterFrameClock(profile.fps, profile.simulationFPS, seconds);
    clock.reset(performance.now());
    revision = nextRevision;
    windowStart = performance.now();
    draws = simulationCount = simulationMs = slowWindows = 0;
    resize();
    dirty = true;
  }

  function publish(now: number) {
    if (now - windowStart < 1000) return;
    const fps = draws * 1000 / (now - windowStart);
    const averageSimulation = simulationCount ? simulationMs / simulationCount : 0;
    const moving = !settings.paused && !preference.matches;
    // Three sustained slow windows, not a transient shader compilation spike.
    slowWindows = moving && fps < WATER_QUALITY[effectiveQuality].fps * 0.65 ? slowWindows + 1 : 0;
    report({ fps: Math.round(fps), simulationMs: averageSimulation, quality: effectiveQuality,
      backend, pixelRatio: renderer.getPixelRatio(), reducedMotion: preference.matches, ready: true });
    windowStart = now;
    draws = simulationCount = simulationMs = 0;
    if (settings.quality === "auto" && slowWindows >= 3) {
      if (adaptiveScale > 0.75) {
        adaptiveScale = Math.max(0.75, adaptiveScale - 0.15);
        slowWindows = 0;
        resize();
      } else if (effectiveQuality !== "economy") {
        effectiveQuality = "economy";
        adaptiveScale = 1;
        build();
      }
    }
  }

  function tick(now: number) {
    if (disposed || document.hidden) { frame = 0; return; }
    try {
      const cameraMoved = controls.update();
      dirty ||= cameraMoved;
      const motion = !settings.paused && !preference.matches;
      const work = clock.step(now, true, motion, dirty);
      if (work.simulate && water) {
        const start = performance.now();
        seconds = work.time;
        water.update(seconds, camera);
        simulationMs += performance.now() - start;
        simulationCount++;
      } else if (cameraMoved && water) {
        // Keep the sky and camera-relative grid centered without an extra FFT.
        water.mesh.position.set(camera.position.x, 0, camera.position.z);
        water.waterUniforms.origin.value.set(camera.position.x, camera.position.z);
        water.sky.position.copy(camera.position);
      }
      if (work.render) {
        renderer.render(scene, camera);
        dirty = false;
        draws++;
      }
      publish(now);
      frame = requestAnimationFrame(tick);
    } catch (error) { fail(error); }
  }

  function visibility() {
    cancelAnimationFrame(frame);
    frame = 0;
    clock.reset(performance.now());
    windowStart = performance.now();
    draws = simulationCount = simulationMs = slowWindows = 0;
    if (!document.hidden && initialized && !disposed) {
      dirty = true;
      frame = requestAnimationFrame(tick);
    }
  }
  const motionChanged = () => { dirty = true; clock.reset(performance.now()); };
  const observer = new ResizeObserver(resize);
  observer.observe(host);
  document.addEventListener("visibilitychange", visibility);
  preference.addEventListener("change", motionChanged);

  void renderer.init().then(() => {
    initialized = true;
    if (disposed) { void renderer.dispose(); return; }
    backend = "isWebGPUBackend" in renderer.backend ? "WebGPU" : "WebGL2";
    build();
    report({ fps: 0, simulationMs: 0, quality: effectiveQuality, backend,
      pixelRatio: renderer.getPixelRatio(), reducedMotion: preference.matches, ready: true });
    if (!document.hidden) frame = requestAnimationFrame(tick);
  }).catch((error: unknown) => { if (!disposed) fail(error); });

  return {
    configure(next: WaterPreviewSettings) {
      const modeChanged = settings.quality !== next.quality;
      settings = { ...next };
      if (modeChanged) {
        effectiveQuality = next.quality === "auto" ? "balanced" : next.quality;
        adaptiveScale = 1;
      }
      if (initialized && !disposed) { build(); if (modeChanged) resize(); dirty = true; }
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      cancelAnimationFrame(frame);
      observer.disconnect();
      document.removeEventListener("visibilitychange", visibility);
      preference.removeEventListener("change", motionChanged);
      controls.dispose();
      releaseWater();
      if (initialized) void renderer.dispose();
      renderer.domElement.remove();
    },
  };
}

export type WaterPreviewController = ReturnType<typeof mountWaterPreview>;
