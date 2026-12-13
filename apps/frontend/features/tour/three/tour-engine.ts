import { createAuthoredCameraPath } from './authored-camera-path';
import type { StudioEnvironmentConfig, StudioExploreAreaConfig, StudioCameraConfig } from '@/types/studio';
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { TransformControls } from "three/addons/controls/TransformControls.js";
import type {
  ExploreArea,
  HeritageCamera,
  HeritageInteractiveHighlight,
  HeritageSkyPreset,
  HeritageWater,
} from "@/types/heritage";
import { createEnvironment } from "./environment";
import { createDragonLighting, type DragonLighting } from "./dragon-lights";
import { isDragonModelUrl } from "./dragon-model";
import { createDragonBreath } from "./dragon-breath";
import { createWater } from "./water";
import { createModelLoader, type ModelProgress } from "./model-loader";
import { createTourBenchmark, markBenchmark, recordBenchmarkFrame } from "./benchmark";
import { tickTextureSharpen, textureSharpenActive } from "./progressive-ktx2";
import { createCameraController } from "./camera-controller";
import { createCameraPath, type CameraPath } from "./camera-path";
import { createExploreBoundary } from "./explore-area";
import {
  createExploreController,
  type ExploreMode,
} from "./explore-controller";
import { createInteractiveHighlights } from "./interactive-highlights";
import { cloneArtifactPreview } from "./artifact-preview";
import { createArtifactRoomMotion } from "./artifact-room-motion";
import { createHanRiverBridgeMotion, type HanRiverBridgeMode } from "./han-river-bridge-motion";
import { attachPointerSelection } from "./pointer-selection";
import { camLog, camWarn, cameraDebugEnabled, fmtVec } from "./camera-debug";
import {
  createSceneHighlights,
  type TimedSceneHighlight,
} from "./scene-highlights";

export const HOVER_POINTER_EPSILON = 0.02;

/**
 * Trần tỉ lệ điểm ảnh. Model là lưới photogrammetry phủ kín màn hình nên chi phí
 * gần như tuyến tính theo SỐ PIXEL: màn 2x mà render 1.5x đã là 2.25 lần số pixel
 * so với CSS. 1.5 là mức còn phân biệt được với 1.0 trên ảnh tĩnh.
 */
const MAX_PIXEL_RATIO_CAP = 1.5;

/** Sàn tỉ lệ điểm ảnh — dưới mức này ảnh đã nhoè rõ, thà chấp nhận ít frame hơn. */
const MIN_PIXEL_RATIO = 0.8;

/** Bước hạ/nâng tỉ lệ điểm ảnh mỗi lần thích ứng. */
const PIXEL_RATIO_STEP = 0.2;

/** Số frame gom lại mới đánh giá một lần (đủ dài để bỏ qua dao động từng frame). */
const ADAPT_WINDOW = 40;

/** Ngưỡng hạ: trung bình > 26 ms/frame (dưới ~38 fps). */
const ADAPT_DOWN_SECONDS = 0.026;

/** Ngưỡng nâng: trung bình < 14 ms/frame (trên ~71 fps) mới dám thử lại. */
const ADAPT_UP_SECONDS = 0.014;

/** Số frame chờ sau mỗi lần đổi tỉ lệ trước khi đánh giá tiếp (chống dao động). */
const ADAPT_COOLDOWN = 180;

/** Độ lệch nhỏ giữa `audio.currentTime` (trễ qua React render) và đồng hồ 60fps: bỏ qua để không kéo lùi camera. */
export const PLAYBACK_JITTER_DEADZONE_SECONDS = 0.08;

/** Độ lệch vượt ngưỡng này được coi là người dùng tua (seek) ⇒ nhảy ngay tới mốc mới. */
export const PLAYBACK_SEEK_SNAP_SECONDS = 0.35;

export interface PlaybackClockState {
  clock: number;
  drift: number;
  playing: boolean;
}

/**
 * Đồng bộ mốc `seconds` từ `<audio>` vào đồng hồ nội bộ mà không làm giật ngược
 * camera mỗi lần sự kiện `timeupdate` (~4Hz) đến trễ sau chu kỳ render của React.
 */
export function syncPlaybackClockState(
  state: PlaybackClockState,
  seconds: number,
  playing: boolean,
  exact = false,
): { snapped: boolean } {
  const safeSeconds = Number.isFinite(seconds) ? Math.max(0, seconds) : 0;
  const wasPlaying = state.playing;
  state.playing = playing;

  const replayedToStart = safeSeconds === 0 && state.clock > 0.05;
  const diff = safeSeconds - state.clock;
  if (exact || !playing || !wasPlaying || replayedToStart || Math.abs(diff) >= PLAYBACK_SEEK_SNAP_SECONDS) {
    state.clock = safeSeconds;
    state.drift = 0;
    return { snapped: true };
  }

  state.drift = Math.abs(diff) <= PLAYBACK_JITTER_DEADZONE_SECONDS ? 0 : diff;
  return { snapped: false };
}

/**
 * Tiến đồng hồ phát mỗi frame render. Luôn đơn điệu tiến (rate >= 0.75) để camera
 * không bao giờ giật lùi, đồng thời triệt tiêu dần độ trôi vừa phải với audio.
 */
export function stepPlaybackClockState(state: PlaybackClockState, delta: number): number {
  if (!state.playing || delta <= 0) return state.clock;
  if (state.drift === 0) {
    state.clock += delta;
    return state.clock;
  }
  const speed = Math.sign(state.drift) * Math.min(0.25, Math.max(Math.abs(state.drift) * 2, 0.08));
  const correction = speed * delta;
  if (Math.abs(correction) >= Math.abs(state.drift)) {
    state.clock += delta + state.drift;
    state.drift = 0;
  } else {
    state.clock += delta * (1 + speed);
    state.drift -= correction;
  }
  return state.clock;
}


export function shouldEvaluateHover(
  pointer: { x: number; y: number },
  lastPointer: { x: number; y: number },
  approaching: boolean,
  epsilon = HOVER_POINTER_EPSILON,
) {
  if (approaching) return false;
  if (Number.isNaN(lastPointer.x)) return true;
  return Math.hypot(pointer.x - lastPointer.x, pointer.y - lastPointer.y) >= epsilon;
}

/**
 * Chuẩn hoá tên camera để so khớp: bỏ hết dấu phân cách và hạ chữ.
 * `Cam_S0`, `cam s0`, `CAM-S0`, `Camera_S0` → cùng một khoá.
 */
export function normalizeCameraName(name: string) {
  return name.trim().toLowerCase().replace(/[^a-z0-9]/g, "");
}

/**
 * Đầu vào cho `useGLBCameraForScene`: cảnh nào, trong tổng số bao nhiêu cảnh.
 *
 * `sequence` theo đúng quy ước DB (`-1` = overview, `0..N-1` = scene), `sceneCount`
 * là số cảnh nội dung (không tính overview) — dùng cho nhánh "GLB có đúng bằng số
 * cảnh thì lấy theo thứ tự node".
 */
export interface GLBCameraSceneSpec {
  sequence: number;
  sceneCount: number;
}

/** Các cách đặt tên được chấp nhận cho cảnh `sequence`. */
function cameraNameCandidates(sequence: number) {
  const names =
    sequence < 0
      ? ["Cam_Overview", "Camera_Overview", "Overview_Cam", "Overview_Camera"]
      : [
          `Cam_S${sequence}`,
          `Camera_S${sequence}`,
          `S${sequence}_Cam`,
          `S${sequence}_Camera`,
          `Camera_${sequence}`,
          `Camera${sequence}`,
          `Cam_${sequence}`,
          `Cam${sequence}`,
        ];
  return new Set(names.map(normalizeCameraName));
}

/**
 * Chọn camera trong GLB cho một cảnh — hàm thuần để test được không cần WebGL.
 *
 * Thứ tự:
 *  1. tên theo quy ước của cảnh (`Cam_S2`, `Camera_2`, `S2_Cam`…), không phân biệt
 *     hoa thường và dấu phân cách;
 *  2. nếu GLB có ĐÚNG bằng số cảnh thì lấy theo đúng thứ tự node — cách này để
 *     người dựng model không phải đổi tên gì, nhưng chỉ dùng khi số lượng khớp
 *     tuyệt đối, tránh chọn nhầm camera của cảnh khác;
 *  3. `-1` = không tìm được.
 */
export function pickGLBCamera(names: string[], sequence: number, sceneCount: number) {
  const candidates = cameraNameCandidates(sequence);
  const byName = names.findIndex((name) => candidates.has(normalizeCameraName(name)));
  if (byName >= 0) return byName;
  if (sceneCount === names.length && sequence >= 0 && sequence < names.length) return sequence;
  return -1;
}

/**
 * Kiểm tra trình duyệt có hỗ trợ WebGL hay không trước khi khởi tạo WebGLRenderer.
 * Ở môi trường SSR/Node test (không có `window`/`document` hoặc canvas thật), trả `true`.
 */
export function isWebGLAvailable(): boolean {
  if (typeof window === "undefined" || typeof document === "undefined") return true;
  if (!("WebGLRenderingContext" in window)) return false;
  try {
    const canvas = document.createElement("canvas");
    if (typeof canvas.getContext !== "function") return true;
    return Boolean(canvas.getContext("webgl2") || canvas.getContext("webgl"));
  } catch {
    return false;
  }
}

export function createTourEngine(
  host: HTMLDivElement,
  modelUrl: string,
  onStatus: (message: string | null) => void,
  onError: (error: unknown) => void,
  onProgress?: (progress: ModelProgress) => void,
) {
  const benchmark = createTourBenchmark();
  markBenchmark(benchmark, "engine-start");
  let benchmarkModelShown = false;
  const renderer = new THREE.WebGLRenderer({
    antialias: true,
    // Máy có hai GPU (laptop) sẽ dùng GPU rời thay vì GPU tích hợp — chênh nhau
    // vài lần khung hình với model photogrammetry cỡ này.
    powerPreference: "high-performance",
  });
  /** Trần tỉ lệ điểm ảnh của máy đang chạy (đọc lúc khởi tạo, không đọc ở SSR). */
  const maxPixelRatio = Math.min(window.devicePixelRatio || 1, MAX_PIXEL_RATIO_CAP);
  renderer.setPixelRatio(maxPixelRatio);
  renderer.domElement.setAttribute(
    "aria-label",
    "Model 3D — kéo ngang để xoay",
  );
  host.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(50, 1, 0.1, 1000);
  const environment = createEnvironment(scene, renderer, () => invalidate());
  const water = createWater(scene, {
    renderer,
    linearFloat: renderer.extensions.has("OES_texture_float_linear"),
    onChange: () => invalidate(), onError,
  });

  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  // Tapestry: damping 0.08, giữ miền xoay dọc mặc định 0 → π của OrbitControls.
  controls.dampingFactor = 0.08;
  // Scene view chỉ "kéo để nhìn quanh": không zoom, không pan. Chế độ 3D
  // (`enterExplore`) tự bật lại zoom — xem `explore-controller`.
  controls.enableZoom = false;
  controls.enablePan = false;

  const cameraController = createCameraController(camera, controls);
  const boundary = createExploreBoundary(scene);
  const explore = createExploreController(cameraController, controls, {
    camera,
    canvas: renderer.domElement,
    boundary,
  });
  const loader = createModelLoader(renderer);
  const highlights = createInteractiveHighlights(
    scene,
    renderer.domElement,
    // Walking keeps the eye position under the visitor's control.
    (target) => cameraController.setDollyTarget(explore.isWalking() ? null : target),
    () => glbRoot,
  );
  const detachPointerState = cameraController.attachPointerListeners(renderer.domElement);

  let needsRender = true;
  const invalidate = () => {
    needsRender = true;
  };

  const timedHighlights = createSceneHighlights(scene, loader, invalidate);

  const playbackState: PlaybackClockState = {
    clock: 0,
    drift: 0,
    playing: false,
  };
  let sceneLookAround = false;
  let sceneLookAroundAllowed = false;

  let glbCameras: THREE.Camera[] = [];
  /** Gốc model đã nạp — cần để tìm node đích và bắn tia khi đọc camera từ GLB. */
  let glbRoot: THREE.Object3D | null = null;
  const artifactRoomMotion = createArtifactRoomMotion();
  const hanRiverBridgeMotion = createHanRiverBridgeMotion(invalidate);
  let floatingArtifacts: HeritageInteractiveHighlight[] = [];
  /** Mỗi URL một gốc. Đổi cảnh cùng file thì không tải lại — giống đổi set Tapestry. */
  const worlds = new Map<string, { root: THREE.Object3D; cameras: THREE.Camera[] }>();
  let activeWorldUrl: string | null = null;
  let worldToken = 0;
  let bridgeRoot: THREE.Group | null = null;
  let dragonLighting: DragonLighting | null = null;
  let dragonBreath: ReturnType<typeof createDragonBreath> | null = null;
  let dragonBreathRequested = false;

  const syncDragonBreath = () => {
    dragonBreath?.setActive(dragonBreathRequested && isDragonModelUrl(activeWorldUrl ?? ""));
  };

  const syncDragonCycle = () => {
    const active = isDragonModelUrl(activeWorldUrl ?? "");
    const amount = environment.nightAmount();
    environment.setDragonCycle(active, amount);
    dragonLighting?.setNightAmount(active ? amount : 0);
  };

  const ensureDragonLighting = () => {
    if (!bridgeRoot) {
      bridgeRoot = new THREE.Group();
      bridgeRoot.name = "bridgeRoot";
      scene.add(bridgeRoot);
    }
    if (!dragonLighting) dragonLighting = createDragonLighting(bridgeRoot, invalidate);
    return dragonLighting;
  };

  const preloadDragonLighting = (url: string) => {
    if (!isDragonModelUrl(url)) return Promise.resolve();
    return ensureDragonLighting().load().catch((error: unknown) => {
      console.warn(error);
    });
  };

  const attachDragon = (model: THREE.Object3D) => {
    const lighting = ensureDragonLighting();
    dragonBreath ??= createDragonBreath(bridgeRoot!);
    if (model.parent !== bridgeRoot) bridgeRoot!.add(model);
    bridgeRoot!.visible = false;
    lighting.setNightAmount(environment.nightAmount());
    lighting.capture(model);
    bridgeRoot!.visible = true;
    void lighting.load().catch((error: unknown) => {
      console.warn(error);
    });
  };

  let disposed = false;

  /**
   * Quỹ đạo camera của cảnh hiện tại (`scene.camera_path_url`).
   *
   * Đây là "nguồn ghi" thứ tư của camera, cùng nhóm với `timeline`: nó tiến theo
   * `playbackClock` nên pause/tua audio là camera theo đúng, và nó nhường quyền
   * ngay khi có chuyến bay hoặc người dùng chủ động đổi góc.
   */
  let cameraPath: CameraPath | null = null;
  let cameraPathUrl: string | null = null;
  /** Tăng mỗi lần đổi path: lần nạp về MUỘN của cảnh cũ không được chiếm quyền. */
  let cameraPathToken = 0;
  /** Thời điểm đã sample — cùng một `seconds` thì không tính lại. */
  let cameraPathTime = Number.NaN;
  let cameraPathNeedsSync = false;

  /** Chỉ đồng bộ drawing buffer theo tỉ lệ điểm ảnh hiện tại (không đụng camera). */
  const syncDrawingBuffer = () => {
    const { width, height } = host.getBoundingClientRect();
    if (!width || !height) return;
    renderer.setSize(width, height);
  };

  const resize = () => {
    const { width, height } = host.getBoundingClientRect();
    if (!width || !height) return;
    explore.resize(cameraController.resize(width, height));
    renderer.setSize(width, height);
    invalidate();
  };

  /**
   * Thích ứng độ phân giải render theo sức máy.
   *
   * Vòng lặp chỉ vẽ khi có gì đó đổi, nên chỉ số frame interval của những frame
   * THỰC SỰ vẽ mới phản ánh tải GPU (frame nhàn rỗi thì `delta` vống lên vài trăm
   * ms, đem so sẽ hạ độ phân giải vô cớ). Vì vậy chỉ gọi `trackFrame` trong nhánh
   * có `renderer.render`, và bỏ qua các frame khựng bất thường (tải model, compile
   * shader) để chúng không kéo trung bình xuống.
   */
  let pixelRatio = maxPixelRatio;
  let pendingPixelRatio: number | null = null;
  const adapt = { frames: 0, seconds: 0, cooldown: 0 };
  const trackFrame = (delta: number) => {
    if (delta <= 0 || delta > 0.25) return;
    if (adapt.cooldown > 0) {
      adapt.cooldown -= 1;
      return;
    }
    adapt.frames += 1;
    adapt.seconds += delta;
    if (adapt.frames < ADAPT_WINDOW) return;
    const average = adapt.seconds / adapt.frames;
    adapt.frames = 0;
    adapt.seconds = 0;

    let next = pixelRatio;
    if (average > ADAPT_DOWN_SECONDS && pixelRatio > MIN_PIXEL_RATIO) {
      next = Math.max(MIN_PIXEL_RATIO, pixelRatio - PIXEL_RATIO_STEP);
    } else if (average < ADAPT_UP_SECONDS && pixelRatio < maxPixelRatio) {
      next = Math.min(maxPixelRatio, pixelRatio + PIXEL_RATIO_STEP);
    }
    if (Math.abs(next - pixelRatio) < 1e-3) return;
    pixelRatio = next;
    // KHÔNG gọi `setSize` ngay sau `renderer.render`: đổi kích thước canvas sẽ xoá
    // trắng buffer vừa vẽ và làm màn hình nháy đen. Trì hoãn sang ngay trước lần
    // `renderer.render` kế tiếp để vẽ đè trong cùng một frame.
    pendingPixelRatio = pixelRatio;
    adapt.cooldown = ADAPT_COOLDOWN;
    invalidate();
  };

  resize();
  const observer = new ResizeObserver(resize);
  observer.observe(host);

  function rememberWorld(url: string, gltf: { scene: THREE.Object3D; cameras: THREE.Camera[] }) {
    let entry = worlds.get(url);
    if (!entry) {
      gltf.scene.visible = false;
      entry = { root: gltf.scene, cameras: gltf.cameras };
      worlds.set(url, entry);
    }
    return entry;
  }

  function showWorld(
    url: string,
    entry: { root: THREE.Object3D; cameras: THREE.Camera[] },
    placeCamera: boolean,
  ) {
    const dragon = isDragonModelUrl(url);
    if (glbRoot && glbRoot !== entry.root) glbRoot.visible = false;
    if (!dragon && bridgeRoot) bridgeRoot.visible = false;
    if (dragon) attachDragon(entry.root);
    else if (entry.root.parent === bridgeRoot) scene.attach(entry.root);
    else if (!entry.root.parent) scene.add(entry.root);
    entry.root.visible = true;
    glbRoot = entry.root;
    artifactRoomMotion.set(glbRoot, floatingArtifacts);
    hanRiverBridgeMotion.setRoot(glbRoot);
    explore.setCollisionRoot(entry.root);
    glbCameras = entry.cameras;
    activeWorldUrl = url;
    syncDragonBreath();
    syncDragonCycle();
    if (placeCamera) {
      cameraController.fit(entry.root, dragon);
      cameraPathTime = Number.NaN;
      cameraPathNeedsSync = false;
    } else {
      cameraController.adoptBounds(entry.root, dragon);
    }
    invalidate();
  }

  async function compileWorldShaders(url: string) {
    if (isDragonModelUrl(url) && dragonLighting) {
      await dragonLighting.prepareNight(() => renderer.compileAsync(scene, camera));
      if (disposed) return;
    }
    await renderer.compileAsync(scene, camera);
  }

  async function load() {
    // Splash chỉ chờ khung mesh. Texture tiếp tục sau, thanh trên cùng báo.
    notifyRefining(true);
    try {
      const lightsReady = preloadDragonLighting(modelUrl);
      const gltf = await loader.load(
        modelUrl,
        () => onStatus("Đang giải mã khung model…"),
        onProgress,
        () => notifyRefining(false),
        true,
      );
      await lightsReady;
      if (disposed) return;
      showWorld(modelUrl, rememberWorld(modelUrl, gltf), true);
      benchmarkModelShown = true;
      markBenchmark(benchmark, "model-attached");
      await compileWorldShaders(modelUrl).catch(() => undefined);
      if (disposed) return;
      markBenchmark(benchmark, "model-ready");
      onStatus(null);
    } catch (error) {
      markBenchmark(benchmark, "model-error");
      notifyRefining(false);
      if (!disposed) onError(error);
    }
  }



  const clock = new THREE.Clock();
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  let lastDebugAt = 0;
  let lastWriter = "";

  if (typeof window !== "undefined" && cameraDebugEnabled()) {
    (window as unknown as { __tourCameraDump?: () => unknown }).__tourCameraDump = () => {
      const state = { ...cameraController.debugState(), hoveredBadge: highlights.hoveredId() };
      console.log("%c[cam:dump]%c trạng thái camera hiện tại", "color:#185FA5;font-weight:600", "", state);
      return state;
    };
    camLog(
      "ready",
      'log chẩn đoán BẬT · tắt: window.__tourCameraDebug = false · dump: window.__tourCameraDump()',
    );
  }

  renderer.setAnimationLoop(() => {
    const delta = Math.min(clock.getDelta(), 0.1);
    // Update world matrices before walking collision and pointer raycasts.
    const artifactsMoved = artifactRoomMotion.update(delta, reducedMotion.matches,
      document.hidden || highlights.selectedId() !== null);

    const playbackClock = stepPlaybackClockState(playbackState, delta);

    const cameraFlying = cameraController.update(delta);
    const dollyMoved = cameraController.updateDolly(delta);
    const timelineMoved = cameraController.updateTimeline(playbackClock);
    const pathMoved = updateCameraPath(playbackClock);
    const cameraDriven = cameraFlying || dollyMoved || timelineMoved || pathMoved;

    const walking = explore.isWalking();
    const walkMoved = walking ? explore.updateWalk(delta) : false;
    const looking = sceneLookAround && sceneLookAroundAllowed && !playbackState.playing && !cameraDriven && !walking;
    cameraController.setLookAround(looking);
    // Chỉ mở xoay khi scene cho hiện gợi ý nhìn quanh, không phải mỗi khi Pause.
    if (sceneLookAround) controls.enableRotate = looking;
    const cameraChanged = cameraDriven || walking ? false : controls.update();
    const orbitClamped = !cameraDriven && !walking && explore.constrainOrbit();
    // Ăn pose mà OrbitControls vừa tính (damping, quay tay) để frame sau không giật
    // về pose cũ khi camera đang/đã dí gần badge.
    cameraController.syncPose();
    const highlightsChanged = timedHighlights.update(playbackClock, camera);

    if (cameraDebugEnabled() && (cameraDriven || cameraChanged || orbitClamped)) {
      // Hai nguồn cùng ghi pose trong một frame ⇒ chắc chắn giật.
      if (dollyMoved && timelineMoved) {
        camWarn("conflict", "dolly VÀ timeline cùng ghi pose trong một frame");
      }
      if (cameraFlying && dollyMoved) {
        camWarn("conflict", "flight VÀ dolly cùng ghi pose trong một frame (chuyến bay chuyển cảnh chưa nhường hover)");
      }
     
      const writer = walking ? "walk" : pathMoved ? "path" : timelineMoved ? "timeline" : dollyMoved ? "dolly" : cameraFlying ? "flight" : "controls";
      const now = performance.now();
      // Log mỗi 250ms, hoặc ngay khi đổi nguồn ghi để thấy rõ lúc bàn giao.
      if (writer !== lastWriter || now - lastDebugAt > 250) {
        lastWriter = writer;
        lastDebugAt = now;
        const state = cameraController.debugState();
        camLog(
          "frame",
          `writer=${writer} · pos=${fmtVec(camera.position)} · tgt=${fmtVec(controls.target)} · up=${fmtVec(camera.up)} · dist=${camera.position.distanceTo(controls.target).toFixed(2)} · hovered=${highlights.hoveredId()} · approaching=${state.approaching} · dolly=${state.hasDolly} · timeline=${state.hasTimeline} · mouse=${state.mouseActive}`,
        );
      }
    }

    // Lerp tỉ lệ badge chạy mỗi frame (rẻ) để biết còn animation hay không:
    // badge đang thu nhỏ/phình ra phải kéo theo việc vẽ tiếp, nếu không nó đứng
    // hình sau frame đầu vì vòng lặp này chỉ vẽ khi có gì đó thay đổi.
    const badgesAnimating = highlights.update(camera, delta);
    flushPointerHover();
    const cloudsMoved = environment.update(delta);
    const waterMoved = water.update(delta);
    const ledsChanged = dragonLighting?.update(delta, !document.hidden && !reducedMotion.matches) ?? false;
    const breathChanged = dragonBreath?.update(delta, !document.hidden && !reducedMotion.matches, renderer.domElement.height, renderer.domElement.clientWidth) ?? false;
    const hanBridgeMoved = hanRiverBridgeMotion.update(delta, !document.hidden && !reducedMotion.matches);

    // `walkMoved` phải có mặt ở đây: khi đi bộ ta đã BỎ `controls.update()` nên
    // `cameraChanged` luôn false, và bước đi không tự sinh frame nào khác — thiếu
    // nó thì người dùng bấm W mà hình đứng im.
    const sharpening = textureSharpenActive();
    if (cameraDriven || cameraChanged || orbitClamped || walkMoved || artifactsMoved || highlightsChanged || needsRender || badgesAnimating || cloudsMoved || waterMoved || ledsChanged || breathChanged || hanBridgeMoved || sharpening) {
      if (pendingPixelRatio !== null) {
        renderer.setPixelRatio(pendingPixelRatio);
        pendingPixelRatio = null;
        syncDrawingBuffer();
      }
      const renderStart = benchmark?.capture ? performance.now() : 0;
      renderer.render(scene, camera);
      if (benchmark) {
        const at = performance.now();
        if (benchmarkModelShown) markBenchmark(benchmark, "first-model-render");
        recordBenchmarkFrame(benchmark, {
          at, cpuMs: at - renderStart, calls: renderer.info.render.calls,
          triangles: renderer.info.render.triangles, pixelRatio: renderer.getPixelRatio(),
        });
        if (benchmarkModelShown && !refining && !textureSharpenActive()) {
          markBenchmark(benchmark, "first-post-refinement-render");
        }
      }
      tickTextureSharpen(renderer);
      if (benchmarkModelShown && !refining && !textureSharpenActive()) {
        markBenchmark(benchmark, "refinement-drained");
      }
      needsRender = textureSharpenActive();
      trackFrame(delta);
    }
  });

  const raycaster = new THREE.Raycaster();
  const pointer = new THREE.Vector2();
  /**
   * Vị trí con trỏ (NDC) tại lần raycast hover gần nhất. Rung chuột vài pixel
   * không tính là "di chuyển": nếu tính, camera vừa bay vào badge (badge trượt
   * khỏi con trỏ) sẽ bị raycast trượt và đảo chiều bay vào/ra liên tục.
   */
  const lastHoverPointer = new THREE.Vector2(Number.NaN, Number.NaN);
  let pendingHover: { clientX: number; clientY: number } | null = null;

  const updateRaycaster = (event: { clientX: number; clientY: number }) => {
    const rect = renderer.domElement.getBoundingClientRect();

    pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
    pointer.y = -(((event.clientY - rect.top) / rect.height) * 2 - 1);

    // Hover is flushed after camera updates, before renderer.render syncs matrices.
    camera.updateWorldMatrix(true, false);
    raycaster.setFromCamera(pointer, camera);
  };

  function flushPointerHover() {
    const event = pendingHover;
    // Giữ lần di chuột cuối để kiểm tra khi badge đã ngừng trượt trên màn hình.
    if (!event || cameraController.isApproaching()) return;
    pendingHover = null;
    updateRaycaster(event);
    if (shouldEvaluateHover(pointer, lastHoverPointer, false)) {
      lastHoverPointer.copy(pointer);
      highlights.hover(raycaster);
      invalidate();
    }
  }
  const onPointerLeave = () => {
    pendingHover = null;
    lastHoverPointer.set(Number.NaN, Number.NaN);
    highlights.clearHover();
    invalidate();
  };
  const onPointerMove = (event: PointerEvent) => {
    // Keep only the newest position; raycast once in the engine's next frame.
    pendingHover = { clientX: event.clientX, clientY: event.clientY };
  };
  let authoringMove: ((id: number, position: [number, number, number]) => void) | null = null;
  let authoringDrag: { id: number; object: THREE.Object3D; plane: THREE.Plane; offset: THREE.Vector3 } | null = null;
  const dragPoint = new THREE.Vector3();
  const dragNormal = new THREE.Vector3();
  const isGizmo = (object: THREE.Object3D) => {
    let current: THREE.Object3D | null = object;
    while (current) {
      if ((current as THREE.Object3D & { isTransformControlsRoot?: boolean }).isTransformControlsRoot) return true;
      current = current.parent;
    }
    return false;
  };
  const onAuthoringPointerDown = (event: PointerEvent) => {
    if (!authoringMove || event.button !== 0 || event.isPrimary === false) return;
    updateRaycaster(event);
    const nearest = raycaster.intersectObjects(scene.children, true).find((hit) => hit.object.visible);
    if (nearest && isGizmo(nearest.object)) return;
    const marker = highlights.authoringHit(raycaster);
    if (!marker) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    controls.enabled = false;
    camera.getWorldDirection(dragNormal);
    const origin = marker.object.getWorldPosition(new THREE.Vector3());
    const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(dragNormal, origin);
    const point = raycaster.ray.intersectPlane(plane, dragPoint) ?? origin;
    authoringDrag = { id: marker.id, object: marker.object, plane, offset: origin.clone().sub(point) };
    renderer.domElement.setPointerCapture(event.pointerId);
  };
  const finishAuthoringDrag = (event: PointerEvent) => {
    const drag = authoringDrag;
    if (!drag) return;
    authoringDrag = null;
    controls.enabled = true;
    if (renderer.domElement.hasPointerCapture(event.pointerId)) renderer.domElement.releasePointerCapture(event.pointerId);
    const position = drag.object.getWorldPosition(new THREE.Vector3());
    if ([position.x, position.y, position.z].every(Number.isFinite)) authoringMove?.(drag.id, [position.x, position.y, position.z]);
    invalidate();
  };
  const onAuthoringPointerMove = (event: PointerEvent) => {
    if (!authoringDrag || !authoringMove) return;
    updateRaycaster(event);
    const point = raycaster.ray.intersectPlane(authoringDrag.plane, dragPoint);
    if (!point) return;
    point.add(authoringDrag.offset);
    if (![point.x, point.y, point.z].every(Number.isFinite)) return;
    authoringDrag.object.position.copy(point);
    authoringMove(authoringDrag.id, [point.x, point.y, point.z]);
    event.preventDefault();
    event.stopImmediatePropagation();
    invalidate();
  };
  const detachPointerSelection = attachPointerSelection(renderer.domElement, (event) => {
    pendingHover = null;
    updateRaycaster(event);
    highlights.pick(raycaster);
    invalidate();
  });

  renderer.domElement.addEventListener("pointermove", onPointerMove);
  renderer.domElement.addEventListener("pointerleave", onPointerLeave);
  renderer.domElement.addEventListener("pointerdown", onAuthoringPointerDown, true);
  renderer.domElement.addEventListener("pointermove", onAuthoringPointerMove, true);
  renderer.domElement.addEventListener("pointerup", finishAuthoringDrag, true);
  renderer.domElement.addEventListener("pointercancel", finishAuthoringDrag, true);

  let contextLost = false;
  const contextListeners = new Set<(lost: boolean) => void>();
  const notifyContextLost = (lost: boolean) => {
    contextLost = lost;
    for (const listener of contextListeners) listener(lost);
  };
  const onContextLost = (event: Event) => {
    if (disposed) return;
    event.preventDefault();
    renderer.setAnimationLoop(null);
    notifyContextLost(true);
  };
  const onContextRestored = () => {
    if (disposed) return;
    notifyContextLost(false);
    invalidate();
  };
  renderer.domElement.addEventListener("webglcontextlost", onContextLost);
  renderer.domElement.addEventListener("webglcontextrestored", onContextRestored);

  let pendingSubLoads = 0;
  const loadingListeners = new Set<(loading: boolean) => void>();
  let worldLoading = false;
  let refining = false;
  const refiningListeners = new Set<(loading: boolean) => void>();
  const notifyRefining = (loading: boolean) => {
    if (refining === loading) return;
    refining = loading;
    if (!loading) markBenchmark(benchmark, "textures-settled");
    for (const listener of refiningListeners) listener(loading);
  };
  void load();
  const worldLoadingListeners = new Set<(loading: boolean) => void>();
  const worldProgressListeners = new Set<(ratio: number) => void>();
  const notifyWorldLoading = (loading: boolean) => {
    if (worldLoading === loading) return;
    worldLoading = loading;
    for (const listener of worldLoadingListeners) listener(loading);
  };
  const notifyWorldProgress = (ratio: number) => {
    for (const listener of worldProgressListeners) listener(ratio);
  };
  const trackSubLoad = async <T>(promise: Promise<T>): Promise<T> => {
    pendingSubLoads += 1;
    if (pendingSubLoads === 1 && !disposed) {
      for (const listener of loadingListeners) listener(true);
    }
    try {
      return await promise;
    } finally {
      pendingSubLoads = Math.max(0, pendingSubLoads - 1);
      if (pendingSubLoads === 0 && !disposed) {
        for (const listener of loadingListeners) listener(false);
      }
    }
  };

  /** Tên node rỗng được coi là "điểm ngắm" của mọi camera trong GLB. */
  const CAMERA_TARGET_NAMES = ["cam_target", "camera_target", "cameratarget", "target"];

  /** Camera nhúng trong GLB theo tên (không phân biệt hoa thường). */
  const findGLBCamera = (name: string) => {
    const wanted = name.trim().toLowerCase();
    const hit =
      glbCameras.find((item) => item.name === name) ??
      glbCameras.find((item) => item.name.trim().toLowerCase() === wanted);
    // Chỉ camera phối cảnh mới có `fov`; camera trực giao trong GLB bị bỏ qua.
    return hit instanceof THREE.PerspectiveCamera ? hit : null;
  };

  /**
   * Điểm ngắm cho camera đọc từ GLB — thứ OrbitControls quay quanh.
   *
   * Camera trong glTF chỉ có vị trí và hướng; nếu lấy `position + hướng` làm target
   * thì camera quay quanh một điểm cách nó đúng 1 m, với model cỡ vài trăm mét thì
   * mỗi lần kéo chuột là model văng khỏi màn hình. Ưu tiên:
   *   1. node rỗng tên `<tên camera>_target` / `CAM_Target` — tác giả đặt đúng tâm
   *      muốn quay quanh, chính xác nhất;
   *   2. tia bắn từ camera vào model, lấy điểm trúng ĐẦU TIÊN — với model scan thì
   *      đó đúng là thứ camera đang nhìn;
   *   3. `null` ⇒ controller lùi về điểm cách 1 m theo hướng nhìn.
   */
  const resolveCameraTarget = (source: THREE.PerspectiveCamera, name: string) => {
    const wanted = new Set(
      [`${name}_target`, `${name}.target`, ...CAMERA_TARGET_NAMES].map((item) =>
        item.trim().toLowerCase(),
      ),
    );
    const hits: THREE.Object3D[] = [];
    glbRoot?.traverse((object) => {
      if (hits.length > 0 || object === glbRoot) return;
      if (wanted.has(object.name.trim().toLowerCase())) hits.push(object);
    });
    const first = hits[0];
    if (first) {
      const point = first.getWorldPosition(new THREE.Vector3());
      camLog("glb-cam", `target theo node ${first.name} → ${fmtVec(point)}`);
      return point;
    }

    if (!glbRoot) return null;
    const origin = source.getWorldPosition(new THREE.Vector3());
    const direction = source.getWorldDirection(new THREE.Vector3());
    // Raycaster riêng: dùng chung `raycaster` của hover sẽ ghi đè trạng thái con trỏ.
    const probe = new THREE.Raycaster(origin, direction);
    const hit = probe.intersectObject(glbRoot, true)[0];
    if (hit) {
      camLog("glb-cam", `target theo tia chiếu → ${fmtVec(hit.point)} (${hit.distance.toFixed(1)} m)`);
      return hit.point.clone();
    }
    camWarn("glb-cam", "không có node đích và tia chiếu trượt model ⇒ quay quanh điểm cách 1 m");
    return null;
  };

  /** Buông quỹ đạo camera hiện tại. Trả `true` khi thật sự có thứ để buông. */
  const releaseCameraPath = () => {
    cameraPathTime = Number.NaN;
    cameraPathNeedsSync = false;
    cameraPathUrl = null;
    if (!cameraPath) return false;
    cameraPath.dispose();
    cameraPath = null;
    return true;
  };

  /**
   * Áp quỹ đạo camera tại `seconds` — gọi mỗi frame từ vòng lặp render.
   *
   * Nhường ngay khi đang có chuyến bay: chuyến bay chuyển cảnh do
   * `cameraController.update()` ghi, áp thêm pose của path trong cùng frame là
   * hai nguồn cùng viết ⇒ giật. Chuyến bay luôn kết thúc đúng tại `path(0)` nên
   * buông ra là khớp, không nhảy.
   */
  const updateCameraPath = (seconds: number) => {
    if (!cameraPath) return false;
    if (cameraController.isFlying()) return false;
    if (seconds === cameraPathTime) {
      if (cameraPathNeedsSync) {
        cameraPathNeedsSync = false;
        cameraController.finishPathPose();
      }
      return false;
    }
    const pose = cameraPath.sample(seconds);
    if (!pose) return false;
    cameraPathTime = seconds;
    cameraController.applyPathPose(pose.position, pose.target, pose.fov, pose.up);
    cameraPathNeedsSync = true;
    return true;
  };

  /** Bay tới pose của quỹ đạo tại `seconds` (dùng chung cho vào cảnh / thoát Explore). */
  const flyToPathTime = (seconds: number, duration = 0) => {
    if (!cameraPath) return false;
    const pose = cameraPath.sample(seconds);
    if (!pose) return false;
    cameraController.restore(
      {
        position: pose.position,
        target: pose.target,
        up: pose.up ?? new THREE.Vector3(0, 1, 0),
        fov: pose.fov,
      },
      duration,
    );
    invalidate();
    return true;
  };

  /** Đặt camera theo `source` và báo cho vòng lặp render. */
  const applyGLBCamera = (source: THREE.PerspectiveCamera, duration: number) => {
    releaseCameraPath();
    const target = resolveCameraTarget(source, source.name);
    cameraController.useGLBCamera(source, target, duration);
    camLog(
      "glb-cam",
      `dùng camera ${source.name} · pos=${fmtVec(source.getWorldPosition(new THREE.Vector3()))} · fov=${source.fov.toFixed(1)} · target=${fmtVec(target)}`,
    );
    invalidate();
    return true;
  };

  return {
    /** Temporary authoring controls; cleanup restores the normal tour's locks. */
    enableCameraEditing: cameraController.enableEditing,
    /** Opt-in editor helpers. Normal tour playback never mounts these objects. */
    attachEditorObject(object: THREE.Object3D) {
      scene.add(object); invalidate();
      return () => { scene.remove(object); invalidate(); };
    },
    attachTransformGizmo(target: THREE.Object3D, onChange: (position: THREE.Vector3) => void) {
      const transform = new TransformControls(camera, renderer.domElement);
      transform.setMode("translate");
      transform.setSize(0.9);
      transform.attach(target);
      const helper = transform.getHelper();
      scene.add(helper);
      invalidate();

      const onDraggingChanged = (event: { value: unknown }) => {
        controls.enabled = !event.value && !authoringDrag;
        if (!event.value) onChange(target.getWorldPosition(new THREE.Vector3()));
      };
      const onObjectChange = () => {
        onChange(target.getWorldPosition(new THREE.Vector3()));
        invalidate();
      };
      const onChangeRender = () => invalidate();

      transform.addEventListener("dragging-changed", onDraggingChanged);
      transform.addEventListener("objectChange", onObjectChange);
      transform.addEventListener("change", onChangeRender);

      return () => {
        transform.removeEventListener("dragging-changed", onDraggingChanged);
        transform.removeEventListener("objectChange", onObjectChange);
        transform.removeEventListener("change", onChangeRender);
        transform.detach();
        scene.remove(helper);
        transform.dispose();
        controls.enabled = true;
        invalidate();
      };
    },
    getWorldBounds() {
      return glbRoot ? new THREE.Box3().setFromObject(glbRoot) : null;
    },
    getArtifactPreview(highlight: HeritageInteractiveHighlight) {
      return cloneArtifactPreview(glbRoot, highlight);
    },

    setSceneLookAround(active: boolean, allowed = false) {
      sceneLookAround = active;
      sceneLookAroundAllowed = allowed;
      if (!active || !allowed) cameraController.setLookAround(false);
      if (!explore.isActive()) {
        controls.enableRotate = !active || (allowed && !playbackState.playing);
      }
      invalidate();
    },

    enterExplore(mode: ExploreMode, eyeHeight?: number) {
      // Pose trước khi vào Explore là "góc về" khi người dùng bấm Reset.
      cameraController.adoptCurrentPose();
      explore.enter(mode, eyeHeight);
      highlights.show(true);
      invalidate();
    },

    setExploreSettings(settings: StudioExploreAreaConfig | null) { explore.setSettings(settings); },
    setExploreArea(area: ExploreArea | null) {
      explore.setArea(area);
      invalidate();
    },
    /** Bầu trời + đèn + sương mù của cảnh hiện tại (preset `threeJS_skySet`). */
    setSky(preset: HeritageSkyPreset | null, advanced:StudioEnvironmentConfig|null = null) {
      const loading=environment.apply(preset,advanced);
      syncDragonCycle();
      invalidate();
      return loading;
    },
    setWater(config: HeritageWater | null) {
      water.apply(config);
      invalidate();
    },
    setDragonBreath(active: boolean) {
      dragonBreathRequested = active;
      syncDragonBreath();
      invalidate();
    },
    setHanRiverBridgeScene(mode: HanRiverBridgeMode, getAudio?: () => HTMLAudioElement | null) {
      hanRiverBridgeMotion.setMode(mode, getAudio);
    },
    setFireworksVolume(volume: number) {
      hanRiverBridgeMotion.setFireworksVolume(volume);
    },
    /**
     * File thế giới mặc định của tour (set gốc, thường là bên ngoài).
     * Cảnh không có `models` riêng thì ở lại file này.
     */
    defaultWorldUrl() {
      return modelUrl;
    },
    worldUrl() {
      return activeWorldUrl ?? modelUrl;
    },
    /** Tải trước file kia sau khi set gốc đã hiện, để lần vào trong không chờ. */
    preloadWorld(url: string) {
      const next = url;
      if (!next || worlds.has(next)) return Promise.resolve();
      return loader.load(next).then((gltf) => {
        if (!disposed) rememberWorld(next, gltf);
      }).catch(() => undefined);
    },
    /**
     * Hiện file thế giới của cảnh. Cùng URL thì không làm gì.
     * `coarseFirst` chỉ dùng khi vào nội thất: hiện mesh và texture mờ trước,
     * mip lớn tải nền, thanh trên cùng báo đến khi nét.
     */
    setWorldModel(url: string | null, options?: { coarseFirst?: boolean }) {
      const next = url?.trim() ? url : modelUrl;
      if (next === activeWorldUrl && worlds.has(next)) return Promise.resolve(true);
      const token = ++worldToken;
      const previousUrl = activeWorldUrl;
      const coarseFirst = options?.coarseFirst === true;
      if (coarseFirst) {
        notifyWorldLoading(true);
        notifyRefining(true);
      }
      const run = async () => {
        try {
          const lightsReady = preloadDragonLighting(next);
          const gltf = await loader.load(
            next,
            undefined,
            undefined,
            coarseFirst ? () => {
              if (!disposed && token === worldToken) notifyRefining(false);
            } : undefined,
            coarseFirst,
          );
          await lightsReady;
          if (disposed || token !== worldToken) return false;
          showWorld(next, rememberWorld(next, gltf), false);
          if (coarseFirst) notifyWorldLoading(false);
          void compileWorldShaders(next).catch(() => undefined);
          return true;
        } catch {
          if (!disposed && token === worldToken) {
            if (coarseFirst) {
              notifyWorldLoading(false);
              notifyRefining(false);
            }
            const previous = previousUrl ? worlds.get(previousUrl) : undefined;
            if (previous && previousUrl) showWorld(previousUrl, previous, false);
          }
          return false;
        }
      };
      return run();
    },
    /**
     * Cần gạt ảo trên mobile. Không gọi `invalidate()`: `updateWalk()` trả về
     * `true` khi camera dịch chuyển và vòng lặp render đã tự vẽ frame đó.
     */
    setWalkStick(x: number, y: number) {
      explore.setWalkStick(x, y);
    },
    releaseWalkStick() {
      explore.releaseWalkStick();
    },
    setWalkInputEnabled(enabled: boolean) {
      explore.setWalkInputEnabled(enabled);
    },
    resetExplore(duration = 0) {
      cameraController.clearDollyTarget();
      explore.reset(duration);
      invalidate();
    },
    exitExplore(duration = 0) {
      cameraController.clearDollyTarget();
      explore.exit(duration);
      highlights.show(false);
      highlights.select(null);
      invalidate();
    },
    showHighlights(visible: boolean) {
      highlights.show(visible);
      if (!visible) cameraController.clearDollyTarget();
      invalidate();
    },
    releaseHighlightDolly() {
      cameraController.releaseDolly();
      invalidate();
    },
    getCameraPose: cameraController.snapshot,
    restoreCameraPose(
      pose: ReturnType<typeof cameraController.snapshot>,
      duration = 0,
    ) {
      cameraController.restore(pose, duration);
      invalidate();
    },
    applyCameraPreset(preset: HeritageCamera, zoom = false) {
      // Pose đặt tay thắng quỹ đạo tự động — nếu không, frame sau path kéo camera về.
      releaseCameraPath();
      const applied = cameraController.applyPreset(preset, zoom);
      invalidate();
      return applied;
    },
    flyCameraPreset(preset: HeritageCamera, zoom = false, duration = 1.6) {
      releaseCameraPath();
      const applied = cameraController.flyToPreset(preset, zoom, duration);
      invalidate();
      return applied;
    },
    startCameraTimeline(preset: HeritageCamera, duration: number) {
      const started = cameraController.startTimeline(preset, duration);
      invalidate();
      return started;
    },
    stopCameraTimeline() {
      cameraController.stopTimeline();
      invalidate();
    },
    /**
     * Nạp quỹ đạo camera của cảnh (`scene.camera_path_url`) — GLB chỉ chứa
     * camera + animation clip, không mesh.
     *
     * Trả `true` khi có clip dùng được. `false` (URL rỗng, tải lỗi, file không có
     * camera/clip) nghĩa là nơi gọi phải lùi về preset A/B như trước.
     *
     * Nạp lại cùng một URL là no-op: đổi cảnh rồi quay lại không tải lại file.
     */
    setAuthoredCamera(config: StudioCameraConfig | null) {
      cameraPathToken++;
      releaseCameraPath();
      cameraController.stopTimeline();
      cameraPath = createAuthoredCameraPath(config);
      invalidate();
      return cameraPath !== null;
    },
    async setCameraPath(url: string | null): Promise<boolean> {
      if (!url) {
        cameraPathToken += 1;
        if (releaseCameraPath()) invalidate();
        return false;
      }
      if (cameraPath && cameraPathUrl === url) return true;

      const token = ++cameraPathToken;
      try {
        // Dùng chung loader (và cache) với model: file path chỉ vài chục KB nên
        // nằm lại cache cũng không đáng kể, đổi lại là đổi cảnh không tải lại.
        const gltf = await trackSubLoad(loader.load(url));
        // Cảnh đã đổi (hoặc engine đã đóng) trong lúc chờ ⇒ lần nạp này vô nghĩa.
        if (disposed || token !== cameraPathToken) return false;
        releaseCameraPath();
        const path = createCameraPath(gltf, url, glbRoot);
        if (!path) return false;
        cameraPath = path;
        cameraPathUrl = url;
        cameraPathTime = Number.NaN;
    cameraPathNeedsSync = false;
        camLog(
          "path",
          `nạp ${url} · clip=${path.clipName} · ${path.duration.toFixed(2)}s · camera=${path.cameraName} · target=${path.targetSource()}`,
        );
        invalidate();
        return true;
      } catch (error) {
        if (!disposed && token === cameraPathToken) {
          camWarn("path", `không nạp được quỹ đạo camera ${url}`, error);
        }
        return false;
      }
    },
    /**
     * Bay từ góc đang thấy tới pose của quỹ đạo tại `seconds`.
     *
     * Cùng vai trò với chuyến bay vào preset lúc đổi cảnh: khung đầu của clip
     * chính là góc mở đầu cảnh, nên path và chuyến bay kết thúc ở cùng một pose —
     * buông chuyến bay ra là path tiếp quản, không nhảy.
     */
    applyCameraPathStart(duration = 0) {
      return flyToPathTime(duration <= 0 ? playbackState.clock : 0, duration);
    },
    /**
     * Quay lại quỹ đạo tại ĐÚNG thời điểm audio đang phát.
     *
     * Dùng khi thoát Explore: tua về khung đầu sẽ lệch với lời thuyết minh đang
     * chạy dở, nên phải bám đồng hồ playback hiện tại.
     */
    resumeCameraPath(duration = 1.2) {
      return flyToPathTime(playbackState.clock, duration);
    },
    /** Trả quyền camera lại cho preset/người dùng (khi rời cảnh hoặc vào Explore). */
    stopCameraPath() {
      cameraPathToken += 1;
      if (releaseCameraPath()) invalidate();
    },
    hasCameraPath: () => cameraPath !== null,
    /** Thời lượng clip quỹ đạo (giây) — 0 khi cảnh không có path. */
    getCameraPathDuration: () => cameraPath?.duration ?? 0,
    getPlaybackTime: () => playbackState.clock,
    isCameraFlying: cameraController.isFlying,
    /**
     * Đặt camera theo camera nướng sẵn trong GLB, chọn theo TÊN (`camera_node_name`).
     *
     * Dùng khi cảnh KHÔNG có toạ độ tác giả (`cam_start_pos/cam_start_target`) —
     * toạ độ trong DB luôn thắng, vì nó không phụ thuộc vào việc model được xuất
     * lại với tên node khác.
     *
     * Trả `false` khi GLB không có camera tên đó để nơi gọi còn lùi về preset/fit.
     */
    useGLBCamera(name: string, duration = 0) {
      const source = findGLBCamera(name);
      if (!source) {
        camWarn(
          "glb-cam",
          `GLB không có camera phối cảnh tên ${JSON.stringify(name)} (đang có: ${glbCameras.map((c) => c.name).join(", ") || "không có"})`,
        );
        return false;
      }
      return applyGLBCamera(source, duration);
    },
    /**
     * Mỗi cảnh tự lấy camera của mình trong GLB.
     *
     * Khác `useGLBCamera` ở chỗ không cần biết tên: tên được suy theo `sequence`
     * (`Cam_S2`, `Camera_2`, `S2_Cam`…) hoặc, khi GLB có đúng bằng số cảnh, theo
     * đúng thứ tự node. Nhờ vậy chỉ cần export GLB có camera đặt tên đúng là mỗi
     * cảnh có góc riêng, không phải sửa DB.
     */
    useGLBCameraForScene(spec: GLBCameraSceneSpec, duration = 0) {
      const names = glbCameras.map((camera) => camera.name);
      const index = pickGLBCamera(names, spec.sequence, spec.sceneCount);
      const source = index >= 0 ? glbCameras[index] : null;
      if (!(source instanceof THREE.PerspectiveCamera)) {
        camWarn(
          "glb-cam",
          `không chọn được camera cho cảnh ${spec.sequence} (GLB có: ${names.join(", ") || "không camera nào"})`,
        );
        return false;
      }
      return applyGLBCamera(source, duration);
    },
    setFloatingArtifacts(items: HeritageInteractiveHighlight[]) {
      floatingArtifacts = [...items];
      artifactRoomMotion.set(glbRoot, floatingArtifacts);
      invalidate();
    },
    setInteractiveHighlights(items: HeritageInteractiveHighlight[]) {
      if (authoringDrag) return;
      cameraController.clearDollyTarget();
      highlights.set(items);
      invalidate();
    },
    selectHighlight(id: number | null) {
      highlights.select(id);
      invalidate();
    },
    setHighlightAuthoring(onMove: ((id: number, position: [number, number, number]) => void) | null) {
      authoringMove = onMove;
      highlights.setConcealOnSelect(onMove != null);
      if (onMove) highlights.show(true);
      invalidate();
    },
    onHighlightSelect: highlights.subscribe,
    setSceneHighlights: (items: TimedSceneHighlight[]) =>
      items.length > 0 ? trackSubLoad(timedHighlights.set(items)) : timedHighlights.set(items),
    onContextLostChange(listener: (lost: boolean) => void) {
      contextListeners.add(listener);
      if (contextLost) listener(true);
      return () => {
        contextListeners.delete(listener);
      };
    },
    onLoadingChange(listener: (loading: boolean) => void) {
      loadingListeners.add(listener);
      listener(pendingSubLoads > 0);
      return () => {
        loadingListeners.delete(listener);
      };
    },
    onWorldLoadingChange(listener: (loading: boolean) => void) {
      worldLoadingListeners.add(listener);
      if (worldLoading) listener(true);
      return () => {
        worldLoadingListeners.delete(listener);
      };
    },
    onRefiningChange(listener: (loading: boolean) => void) {
      refiningListeners.add(listener);
      if (refining) listener(true);
      return () => {
        refiningListeners.delete(listener);
      };
    },
    onWorldProgress(listener: (ratio: number) => void) {
      worldProgressListeners.add(listener);
      return () => {
        worldProgressListeners.delete(listener);
      };
    },
    setPlaybackTime: (seconds: number, playing = false, exact = false) => {
      const { snapped } = syncPlaybackClockState(playbackState, seconds, playing, exact);
      if (snapped) invalidate();
    },
    dispose() {
      disposed = true;
      contextListeners.clear();
      loadingListeners.clear();
      worldLoadingListeners.clear();
      refiningListeners.clear();
      worldProgressListeners.clear();
      releaseCameraPath();
      observer.disconnect();
      renderer.setAnimationLoop(null);
      hanRiverBridgeMotion.dispose();
      artifactRoomMotion.dispose();
      pendingHover = null;
      renderer.domElement.removeEventListener("pointermove", onPointerMove);
      renderer.domElement.removeEventListener("pointerleave", onPointerLeave);
      detachPointerSelection();
      renderer.domElement.removeEventListener("pointerdown", onAuthoringPointerDown, true);
      renderer.domElement.removeEventListener("pointermove", onAuthoringPointerMove, true);
      renderer.domElement.removeEventListener("pointerup", finishAuthoringDrag, true);
      renderer.domElement.removeEventListener("pointercancel", finishAuthoringDrag, true);
      renderer.domElement.removeEventListener("webglcontextlost", onContextLost);
      renderer.domElement.removeEventListener("webglcontextrestored", onContextRestored);
      detachPointerState();
      highlights.dispose();
      timedHighlights.dispose();
      boundary.dispose();
      dragonLighting?.dispose();
      dragonBreath?.dispose();
      bridgeRoot?.removeFromParent();
      environment.dispose();
      water.dispose();
      controls.dispose();
      loader.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
      renderer.domElement.remove();
    },
  };
}

export type TourEngine = ReturnType<typeof createTourEngine>;
