import * as THREE from "three";
import type { HeritageScene } from "@/types/heritage";
import { createHanRiverFireworks } from "./han-river-fireworks";
import { BRIDGE_ASPHALT, createStreetLights, isStreetLamp, lightRoadSurface, STREET_LAMP_COLOR } from "./han-river-street-lights";

export const HAN_RIVER_BRIDGE_PIVOT_NAME = "WEB_SH_NHIP_QUAY_NUIT_1";

const OPEN_SECONDS = 10;
const OPEN_HOLD_SECONDS = 2;
const CLOSE_SECONDS = 10;
const ROTATION_SECONDS = OPEN_SECONDS + OPEN_HOLD_SECONDS + CLOSE_SECONDS;
const OPEN_ANGLE = Math.PI / 2;
const LIGHT_POSITIONS = [-42, -14, 14, 42] as const;
const LED_COLOR_UPDATE_SECONDS = 1 / 24;
const LED_HUE_CYCLE_SECONDS = 12;
const LED_MATERIAL_PATTERN = /^WEB_SH_LED_RGB_SH_Cap_/i;
const WHITE_LED_MATERIAL = "WEB_SH_LED_Lan_can_4000K";
const WHITE_LED_COLOR = 0xffd89a;
const DECK_LIGHT_COLOR = 0xffd69a;
const DECK_LIGHT_INTENSITY = 625;
const DECK_LIGHT_DISTANCE = 38;
const DECK_LIGHT_CONE = Math.PI / 3;
const DECK_LIGHT_PENUMBRA = 0.7;
const DECK_LIGHT_DECAY = 2;
const DECK_LIGHT_HEIGHT = 22;
const DECK_LIGHT_TARGET_HEIGHT = 7.5;

type SavedMaterial = {
  mesh: THREE.Mesh;
  original: THREE.Material;
  glowing: THREE.Material;
};

function smoothstep(value: number): number {
  const clamped = THREE.MathUtils.clamp(value, 0, 1);
  return clamped * clamped * (3 - 2 * clamped);
}

export type HanRiverBridgeMode = "off" | "lighting" | "rotation" | "lighting-and-rotation" | "fireworks";
type NarrationSource = () => Pick<HTMLAudioElement, "currentTime" | "duration" | "paused" | "ended"> | null;

// Ống LED trong GLB chỉ rộng vài cm. Nới theo pháp tuyến khi nhìn xa,
// giới hạn ở 12 cm để không che dây bên cạnh hoặc thay đổi hình học gốc.
const widenLed: THREE.Material["onBeforeCompile"] = (shader) => {
  shader.vertexShader = shader.vertexShader.replace("#include <project_vertex>", `#include <project_vertex>
    float ledRadius = clamp(-mvPosition.z * 0.0018 / projectionMatrix[1][1], 0.0, 0.12);
    mvPosition.xyz += normalize(normalMatrix * normal) * ledRadius;
    gl_Position = projectionMatrix * mvPosition;`);
};

function animateCable(material: THREE.MeshBasicMaterial, geometry: THREE.BufferGeometry, phase: THREE.Uniform<number>) {
  if (!geometry.boundingBox) geometry.computeBoundingBox();
  const bounds = geometry.boundingBox!;
  const segment = Number(/_(\d{2})$/.exec(material.name)?.[1] ?? 1);
  const cable = new THREE.Vector3(bounds.min.y, 1 / Math.max(0.01, bounds.max.y - bounds.min.y), (segment - 1) / 18);
  material.onBeforeCompile = (shader, renderer) => {
    widenLed(shader, renderer);
    shader.uniforms.hanPhase = phase;
    shader.uniforms.hanCable = { value: cable };
    shader.vertexShader = `uniform vec3 hanCable;
      varying float hanDistance;
      ` + shader.vertexShader.replace("#include <begin_vertex>", `#include <begin_vertex>
      hanDistance = (position.y - hanCable.x) * hanCable.y + hanCable.z;`);
    shader.fragmentShader = `uniform float hanPhase;
      varying float hanDistance;
      ` + shader.fragmentShader.replace("#include <color_fragment>", `
      float hue = hanDistance * 0.72 - hanPhase;
      vec3 wave = 0.5 + 0.5 * cos(6.2831853 * (hue + vec3(0.0, -0.33333, 0.33333)));
      float crest = 0.5 + 0.5 * cos(6.2831853 * (hanDistance - 3.0 * hanPhase));
      diffuseColor.rgb = mix(0.008 + wave * wave * wave, vec3(1.0), 0.58 * pow(crest, 12.0));`);
  };
}

export function hanRiverBridgeMode(
  heritageSlug: string,
  sceneKey: string,
  scenes: readonly Pick<HeritageScene, "slug" | "title">[],
): HanRiverBridgeMode {
  if (heritageSlug !== "cau-song-han" && heritageSlug !== "han-river-bridge") return "off";
  const scene = scenes.find(({ slug }) => slug === sceneKey);
  if (!scene) return "off";
  if (sceneKey === "s5") return "fireworks";
  const lighting = /kiến\s+trúc\s+độc\s+đáo/iu.test(scene.title.normalize("NFC"));
  if (sceneKey === "s3") return lighting ? "lighting-and-rotation" : "rotation";
  return lighting ? "lighting" : "off";
}

/** Adds runtime-only lighting and a deterministic 90-degree bridge rotation to the authored GLB pivot. */
export function createHanRiverBridgeMotion(invalidate: () => void = () => {}) {
  let root: THREE.Object3D | null = null;
  let pivot: THREE.Object3D | null = null;
  let mode: HanRiverBridgeMode = "off";
  let narration: NarrationSource | undefined;
  let fireworks: ReturnType<typeof createHanRiverFireworks> | null = null;
  let fireworksVolume = 0;
  let ledElapsed = 0;
  let baseRotationY = 0;
  const savedMaterials: SavedMaterial[] = [];
  let hasRgb = false;
  const phase = new THREE.Uniform(0);
  let disposeStreetLights: (() => void) | null = null;
  let fill: THREE.HemisphereLight | null = null;
  let lights: THREE.SpotLight[] = [];
  let lightTargets: THREE.Object3D[] = [];
  let ledUpdateAccumulator = 0;

  function restoreRig() {
    fireworks?.dispose();
    fireworks = null;
    if (pivot) pivot.rotation.y = baseRotationY;
    disposeStreetLights?.();
    disposeStreetLights = null;
    phase.value = 0;
    for (const { mesh, original, glowing } of savedMaterials) {
      if (Array.isArray(mesh.material)) {
        mesh.material = mesh.material.map((material) => material === glowing ? original : material);
      } else if (mesh.material === glowing) {
        mesh.material = original;
      }
      glowing.dispose();
    }
    savedMaterials.length = 0;
    hasRgb = false;
    fill?.removeFromParent();
    fill?.dispose();
    fill = null;
    for (const light of lights) {
      light.removeFromParent();
      light.dispose();
    }
    for (const target of lightTargets) target.removeFromParent();
    lights = [];
    lightTargets = [];
    pivot = null;
    ledElapsed = 0;
    ledUpdateAccumulator = 0;
  }

  function installRig() {
    if (mode === "off" || !root) return;
    if (mode === "fireworks") {
      fireworks = createHanRiverFireworks(root);
      fireworks.setVolume(fireworksVolume);
      return;
    }
    pivot = root.getObjectByName(HAN_RIVER_BRIDGE_PIVOT_NAME) ?? null;
    if (pivot) baseRotationY = pivot.rotation.y;
    if (mode === "rotation") return;

    const lenses: THREE.Mesh[] = [];
    const roads: THREE.Mesh[] = [];
    // Lan can và đèn đường của nhịp cố định nằm ngoài nhóm nhịp quay trong GLB.
    root.traverse((object) => {
      if (!(object instanceof THREE.Mesh)) return;
      const replaceMaterial = (original: THREE.Material) => {
        if (original.name === BRIDGE_ASPHALT) roads.push(object);
        const surface = lightRoadSurface(original);
        if (surface) {
          savedMaterials.push({ mesh: object, original, glowing: surface });
          return surface;
        }
        const lamp = isStreetLamp(original.name);
        const rgb = LED_MATERIAL_PATTERN.test(original.name);
        if (!lamp && !rgb && original.name !== WHITE_LED_MATERIAL) return original;
        if (lamp) lenses.push(object);
        // Giữ màu dải LED khi cảnh đêm có phơi sáng rất thấp hoặc sương mù đen.
        const glowing = new THREE.MeshBasicMaterial({
          name: original.name, color: lamp ? STREET_LAMP_COLOR : WHITE_LED_COLOR, side: THREE.DoubleSide,
          toneMapped: false, fog: false,
        });
        if (rgb) {
          hasRgb = true;
          animateCable(glowing, object.geometry, phase);
        } else if (object.geometry.hasAttribute("normal")) glowing.onBeforeCompile = widenLed;
        savedMaterials.push({ mesh: object, original, glowing });
        return glowing;
      };
      object.material = Array.isArray(object.material)
        ? object.material.map(replaceMaterial)
        : replaceMaterial(object.material);
    });

    disposeStreetLights = createStreetLights(root, lenses, roads);
    if (!savedMaterials.length && !pivot) return;
    fill = new THREE.HemisphereLight(0xbad9ff, 0x617e9c, 0.7);
    root.add(fill);
    if (!pivot) return;
    for (const [index, x] of LIGHT_POSITIONS.entries()) {
      const target = new THREE.Object3D();
      target.name = "HanBridgeDeckLightTarget_" + (index + 1);
      target.position.set(x, DECK_LIGHT_TARGET_HEIGHT, 0);

      const light = new THREE.SpotLight(
        DECK_LIGHT_COLOR, DECK_LIGHT_INTENSITY, DECK_LIGHT_DISTANCE,
        DECK_LIGHT_CONE, DECK_LIGHT_PENUMBRA, DECK_LIGHT_DECAY,
      );
      light.name = "HanBridgeDeckSpot_" + (index + 1);
      light.position.set(x, DECK_LIGHT_HEIGHT, 0);
      light.target = target;
      light.castShadow = false;
      light.visible = true;
      pivot.add(light, target);
      lights.push(light);
      lightTargets.push(target);
    }
  }

  function applyRotation() {
    if (!pivot || !narration) return false;
    const audio = narration();
    const seconds = audio?.currentTime ?? 0;
    const duration = audio?.duration ?? 0;
    if (audio?.paused && !audio.ended && seconds > 0 && seconds < duration) return false;
    // Bám theo thuyết minh, rút ngắn cả lượt mở và đóng nếu clip ngắn hơn 22 giây.
    const length = Math.min(duration, ROTATION_SECONDS);
    const phase = !audio?.ended && seconds > 0 && seconds < length ? seconds / length * ROTATION_SECONDS : 0;
    let angle = 0;
    if (phase < OPEN_SECONDS) {
      angle = OPEN_ANGLE * smoothstep(phase / OPEN_SECONDS);
    } else if (phase < OPEN_SECONDS + OPEN_HOLD_SECONDS) {
      angle = OPEN_ANGLE;
    } else {
      const closingProgress = (phase - OPEN_SECONDS - OPEN_HOLD_SECONDS) / CLOSE_SECONDS;
      angle = OPEN_ANGLE * (1 - smoothstep(closingProgress));
    }
    if (pivot.rotation.y === baseRotationY + angle) return false;
    pivot.rotation.y = baseRotationY + angle;
    return true;
  }

  return {
    setRoot(nextRoot: THREE.Object3D | null) {
      if (root === nextRoot) return;
      restoreRig();
      root = nextRoot;
      installRig();
      invalidate();
    },
    setMode(nextMode: HanRiverBridgeMode, getAudio?: NarrationSource) {
      narration = nextMode === "rotation" || nextMode === "lighting-and-rotation" ? getAudio : undefined;
      if (mode === nextMode) return;
      restoreRig();
      mode = nextMode;
      installRig();
      invalidate();
    },
    setFireworksVolume(volume: number) {
      fireworksVolume = volume;
      fireworks?.setVolume(volume);
    },
    update(delta: number, motionAllowed = true) {
      if (fireworks) return fireworks.update(delta, motionAllowed);
      if (!motionAllowed || !Number.isFinite(delta) || delta <= 0) return false;
      const moved = applyRotation();
      if (hasRgb) {
        ledElapsed = (ledElapsed + delta) % LED_HUE_CYCLE_SECONDS;
        ledUpdateAccumulator += delta;
        if (ledUpdateAccumulator < LED_COLOR_UPDATE_SECONDS) return moved;
        ledUpdateAccumulator %= LED_COLOR_UPDATE_SECONDS;
        phase.value = ledElapsed / LED_HUE_CYCLE_SECONDS;
        return true;
      }
      return moved;
    },
    dispose() {
      restoreRig();
      narration = undefined;
      mode = "off";
      root = null;
    },
  };
}
