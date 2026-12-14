import * as THREE from "three";
import { RectAreaLightUniformsLib } from "three/addons/lights/RectAreaLightUniformsLib.js";
import { DRAGON_LIGHTS_URL } from "./dragon-model";
import { createDragonLedGlow } from "./dragon-led-glow";
import { createDragonLightReceivers } from "./dragon-light-receivers";
import { createDragonRgbUniforms, sampleDragonRgb } from "./dragon-rgb";

const SPOT_TARGET_DISTANCE = 100;

/** Seeded tour presets plus studio ids. Unknown names stay day so a missing sky does not turn the bridge on. */
const PRESET_NIGHT: Record<string, number> = {
  night: 1,
  nighttime: 1,
  "night-lantern": 1,
  sunset: 0.5,
  sunrise: 0.5,
  "golden-hour": 0.5,
  "sunny-morning": 0,
  "morning-hue": 0,
  "rainy-afternoon": 0,
  "overcast-mist": 0,
};

function lookupPresetNight(name: string | null | undefined): number {
  if (!name?.trim()) return 0;
  const key = name.trim().toLowerCase().replace(/[\s_]+/g, "-");
  if (key in PRESET_NIGHT) return PRESET_NIGHT[key];
  if (key.includes("night")) return 1;
  if (key.includes("sunset") || key.includes("sunrise") || key.includes("golden")) return 0.5;
  return 0;
}

/** Studio preset wins, except custom HDRI, which keeps the scene sky name. */
export function nightAmountFromSky(presetName: string | null | undefined, studioPreset?: string | null): number {
  if (studioPreset && studioPreset !== "custom_hdri") return lookupPresetNight(studioPreset);
  return lookupPresetNight(presetName);
}

/** Keep real lights for the dragon silhouette; LED nodes use their GLB emissive materials. */
export const DESKTOP_LIGHT_BUDGET = 10;
export const MOBILE_LIGHT_BUDGET = 6;

const DESKTOP_QUOTA: Record<string, number> = {
  LED_Reach_DauRong: 2,
  LED_RoiDuoi: 2,
  LED_RoiThan: 4,
  LED_DenDuong_ThucTe: 2,
};

const MOBILE_QUOTA: Record<string, number> = {
  LED_Reach_DauRong: 1,
  LED_RoiDuoi: 1,
  LED_RoiThan: 2,
  LED_DenDuong_ThucTe: 2,
};

/** Blender's flood powers overwhelm the small emissive faces in the web renderer. */
export const GROUP_GAIN: Record<string, number> = {
  LED_Reach_DauRong: 0.0055,
  LED_RoiDuoi: 0.012,
  LED_RoiThan: 0.02,
  LED_ColorReach_Compact: 1,
  LED_Pier_Warm: 1,
  LED_GamCau_Xanh: 1,
  LED_DenDuong_ThucTe: 1,
};

const LED_PREFIXES = [
  "LED_Flex_RGB_Phase_",
  "LED_Burst_Lentille_RGB",
  "LED_DenDuong_3000K",
  "LED_MatRong_Amber",
];

export type BridgeLightRecord = {
  name: string;
  group: string;
  blenderType: string;
  enabledInBlender: boolean;
  optionalEffect: boolean;
  position: [number, number, number];
  direction: [number, number, number];
  quaternionXYZW: [number, number, number, number];
  colorLinearRGB: [number, number, number];
  useCustomCutoff?: boolean;
  blenderCutoffDistance?: number;
  outerConeAngle?: number;
  penumbra?: number;
  width?: number;
  height?: number;
  threeIntensityCandela?: number;
  threeRectAreaLuminanceApprox?: number;
};

export type SavedLed = {
  material: THREE.MeshStandardMaterial;
  intensity: number;
  emissive: THREE.Color;
  toneMapped: boolean;
  rgbPhase: number | null;
};

const RGB_UPDATE_SECONDS = 1 / 24;

function saveLed(material: THREE.MeshStandardMaterial): SavedLed {
  const phase = /^LED_Flex_RGB_Phase_(\d+)/.exec(material.name);
  return {
    material,
    intensity: material.emissiveIntensity,
    emissive: material.emissive.clone(),
    toneMapped: material.toneMapped,
    rgbPhase: phase ? Number(phase[1]) : material.name.startsWith("LED_Burst_Lentille_RGB") ? 0 : null,
  };
}

export function bridgeLightBudget(mobile: boolean): number {
  return mobile ? MOBILE_LIGHT_BUDGET : DESKTOP_LIGHT_BUDGET;
}

export function isDragonLedMaterial(name: string): boolean {
  return LED_PREFIXES.some((prefix) => name.startsWith(prefix));
}

export function captureLedMaterials(root: THREE.Object3D): SavedLed[] {
  const saved: SavedLed[] = [];
  const seen = new Set<THREE.Material>();
  root.traverse((object) => {
    if (!(object instanceof THREE.Mesh)) return;
    const materials = Array.isArray(object.material) ? object.material : [object.material];
    for (const material of materials) {
      if (!(material instanceof THREE.MeshStandardMaterial) || seen.has(material)) continue;
      if (!isDragonLedMaterial(material.name)) continue;
      seen.add(material);
      saved.push(saveLed(material));
    }
  });
  return saved;
}

/** Scales saved LED emissive only. Body PBR is never in `saved`. */
export function applyLedNight(saved: readonly SavedLed[], nightAmount: number): void {
  for (const entry of saved) {
    entry.material.emissiveIntensity = entry.intensity * nightAmount;
  }
}

function pickStride(lights: BridgeLightRecord[], count: number): BridgeLightRecord[] {
  if (count <= 0) return [];
  const sorted = [...lights].sort(
    (a, b) => a.position[0] - b.position[0] || a.name.localeCompare(b.name),
  );
  if (sorted.length <= count) return sorted;
  const chosen: BridgeLightRecord[] = [];
  const used = new Set<number>();
  for (let i = 0; i < count; i++) {
    let index = Math.min(sorted.length - 1, Math.round(((i + 0.5) * sorted.length) / count - 0.5));
    while (used.has(index) && index + 1 < sorted.length) index += 1;
    while (used.has(index) && index > 0) index -= 1;
    used.add(index);
    chosen.push(sorted[index]);
  }
  return chosen;
}

function pickEven(lights: BridgeLightRecord[], count: number): BridgeLightRecord[] {
  if (count <= 0) return [];
  const negative = lights.filter((light) => light.position[2] < 0);
  const positive = lights.filter((light) => light.position[2] >= 0);
  if (negative.length > 0 && positive.length > 0 && count >= 2) {
    const negativeCount = Math.ceil(count / 2);
    return [...pickStride(negative, negativeCount), ...pickStride(positive, count - negativeCount)];
  }
  return pickStride(lights, count);
}

export function selectBridgeLights(lights: readonly BridgeLightRecord[], budget: number): BridgeLightRecord[] {
  const quota = budget <= MOBILE_LIGHT_BUDGET ? MOBILE_QUOTA : DESKTOP_QUOTA;
  const usable = lights.filter(
    (light) => light.enabledInBlender && !light.optionalEffect && quota[light.group] !== undefined,
  );
  const selected: BridgeLightRecord[] = [];
  for (const group of Object.keys(quota)) {
    const groupLights = usable.filter((light) => light.group === group);
    selected.push(...pickEven(groupLights, quota[group]));
    if (selected.length >= budget) break;
  }
  return selected.slice(0, budget);
}

export function lightBaseIntensity(light: BridgeLightRecord): number | null {
  if (light.blenderType === "SPOT" && typeof light.threeIntensityCandela === "number") {
    return light.threeIntensityCandela;
  }
  if (light.blenderType === "AREA" && typeof light.threeRectAreaLuminanceApprox === "number") {
    return light.threeRectAreaLuminanceApprox;
  }
  return null;
}

export function scaledIntensity(light: BridgeLightRecord, nightAmount: number): number {
  const base = lightBaseIntensity(light);
  if (base === null) return 0;
  return base * (GROUP_GAIN[light.group] ?? 1) * nightAmount;
}

/** Cover the whole bridge with a few broad luminaires, rather than isolated narrow cones. */
export function coverageLightRecords(selected: readonly BridgeLightRecord[], source: readonly BridgeLightRecord[]): BridgeLightRecord[] {
  const body = source.filter((record) => record.group === "LED_RoiThan");
  const street = source.filter((record) => record.group === "LED_DenDuong_ThucTe");
  const counts = new Map<string, number>();
  return selected.map((record) => {
    if (record.group !== "LED_RoiThan" && record.group !== "LED_DenDuong_ThucTe") return record;
    const records = record.group === "LED_RoiThan" ? body : street;
    if (!records.length) return record;
    const index = counts.get(record.group) ?? 0;
    counts.set(record.group, index + 1);
    const count = selected.filter((item) => item.group === record.group).length;
    const minimum = Math.min(...records.map((item) => item.position[0]));
    const maximum = Math.max(...records.map((item) => item.position[0]));
    const isBody = record.group === "LED_RoiThan";
    const segments = isBody ? Math.max(1, count / 2) : count;
    const segment = isBody ? Math.floor(index / 2) : index;
    const span = (maximum - minimum) / segments;
    const localStreet = street.filter((item) => item.position[0] >= minimum + span * segment
      && item.position[0] <= minimum + span * (segment + 1));
    // Keep the broad street panel above even the highest authored lamp in this road segment.
    const streetHeight = Math.max(...(localStreet.length ? localStreet : street).map((item) => item.position[1])) + 20;
    const position: [number, number, number] = [minimum + span * (segment + 0.5), isBody ? 330 : streetHeight, isBody ? (index % 2 === 0 ? -220 : 220) : 0];
    const direction = new THREE.Vector3(0, isBody ? 30 : -1, -position[2]).normalize();
    const quaternion = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, -1), direction);
    return {
      ...record, blenderType: "AREA", position,
      direction: direction.toArray() as [number, number, number],
      quaternionXYZW: quaternion.toArray() as [number, number, number, number],
      width: span * 1.15, height: isBody ? 300 : 260,
      // Cancel the punctual-light gain: these values are rectangle luminance.
      threeRectAreaLuminanceApprox: (isBody ? 2.4 : 3) / (GROUP_GAIN[record.group] ?? 1),
      colorLinearRGB: isBody ? record.colorLinearRGB : [1, 0.88, 0.7],
    };
  });
}

function setLinearColor(color: THREE.Color, rgb: [number, number, number]) {
  color.setRGB(rgb[0], rgb[1], rgb[2], THREE.LinearSRGBColorSpace);
}

export type BuiltBridgeLight = {
  light: THREE.SpotLight | THREE.RectAreaLight;
  target: THREE.Object3D | null;
};

export function buildBridgeLight(record: BridgeLightRecord, nightAmount: number): BuiltBridgeLight | null {
  const intensity = scaledIntensity(record, nightAmount);
  const gain = GROUP_GAIN[record.group] ?? 1;
  const base = lightBaseIntensity(record);
  if (base === null) return null;
  if (record.blenderType === "SPOT") {
    if (typeof record.outerConeAngle !== "number" || typeof record.penumbra !== "number") return null;
    const light = new THREE.SpotLight(0xffffff, intensity, 0, record.outerConeAngle, record.penumbra, 2);
    light.name = record.name;
    light.position.set(record.position[0], record.position[1], record.position[2]);
    setLinearColor(light.color, record.colorLinearRGB);
    light.castShadow = false;
    light.distance = record.useCustomCutoff === true ? (record.blenderCutoffDistance ?? 0) : 0;
    const target = new THREE.Object3D();
    target.name = `${record.name}_target`;
    target.position
      .copy(light.position)
      .addScaledVector(new THREE.Vector3(...record.direction).normalize(), SPOT_TARGET_DISTANCE);
    light.target = target;
    light.userData.baseIntensity = base;
    light.userData.gain = gain;
    return { light, target };
  }
  if (record.blenderType === "AREA") {
    if (typeof record.width !== "number" || typeof record.height !== "number") return null;
    const light = new THREE.RectAreaLight(0xffffff, intensity, record.width, record.height);
    light.name = record.name;
    light.position.set(record.position[0], record.position[1], record.position[2]);
    light.quaternion.set(
      record.quaternionXYZW[0],
      record.quaternionXYZW[1],
      record.quaternionXYZW[2],
      record.quaternionXYZW[3],
    );
    setLinearColor(light.color, record.colorLinearRGB);
    light.userData.baseIntensity = base;
    light.userData.gain = gain;
    return { light, target: null };
  }
  return null;
}

export function isCoarseViewport(): boolean {
  return typeof window !== "undefined" && window.matchMedia("(max-width: 767px)").matches;
}
export type DragonLighting = {
  capture(model: THREE.Object3D): void;
  load(): Promise<void>;
  prepareNight<T>(compile: () => Promise<T>): Promise<T>;
  setNightAmount(amount: number): void;
  update(delta: number, motionAllowed?: boolean): boolean;
  lightCount(): number;
  dispose(): void;
};

export function createDragonLighting(bridgeRoot: THREE.Group, invalidate: () => void): DragonLighting {
  let nightAmount = 0;
  let disposed = false;
  let loading: Promise<void> | null = null;
  let fallback: THREE.HemisphereLight | null = null;
  const saved: SavedLed[] = [];
  const built: BuiltBridgeLight[] = [];
  const seen = new Set<THREE.Material>();
  const glows = new Map<THREE.Object3D, THREE.Points>();
  const rgbUniforms = createDragonRgbUniforms();
  const receivers = createDragonLightReceivers(rgbUniforms);
  let rgbSeconds = 0;
  let rgbAccumulator = 0;

  const applyRgb = () => {
    rgbUniforms.dragonRgbSeconds.value = rgbSeconds;
    for (const glow of glows.values()) {
      const material = glow.material as THREE.ShaderMaterial;
      material.uniforms.night.value = nightAmount;
      material.uniforms.seconds.value = rgbSeconds;
      glow.visible = nightAmount > 0;
    }
    for (const entry of saved) {
      if (entry.rgbPhase === null) continue;
      const toneMapped = nightAmount === 0 ? entry.toneMapped : false;
      if (entry.material.toneMapped !== toneMapped) {
        entry.material.toneMapped = toneMapped;
        entry.material.needsUpdate = true;
      }
      if (nightAmount === 0) entry.material.emissive.copy(entry.emissive);
      else sampleDragonRgb(entry.material.emissive, rgbSeconds,
        rgbUniforms.dragonRgbHeadX.value, rgbUniforms.dragonRgbHeadX.value, rgbUniforms.dragonRgbTailX.value);
      // Keep the authored LED faces colorful under tone mapping, instead of clipping to white.
      entry.material.emissiveIntensity = Math.min(entry.intensity, 1.5) * nightAmount;
    }
    for (const { light } of built) {
      // RGB is evaluated per surface point in the receiver shader, not per broad light.
      if (light.userData.rgb === true) light.color.setRGB(1, 1, 1);
    }
  };

  const apply = () => {
    applyLedNight(saved, nightAmount);
    const active = nightAmount > 0;
    if (fallback) {
      fallback.intensity = 0.35 * nightAmount;
      fallback.visible = active;
    }
    for (const item of built) {
      const base = item.light.userData.baseIntensity;
      const gain = item.light.userData.gain;
      if (typeof base === "number" && typeof gain === "number") {
        item.light.intensity = base * gain * nightAmount;
      }
      item.light.visible = active;
    }
    applyRgb();
    receivers.setRgbAreaCount(nightAmount > 0
      ? built.filter(({ light }) => light instanceof THREE.RectAreaLight && light.userData.rgb === true).length : 0);
  };

  return {
    capture(model: THREE.Object3D) {
      receivers.capture(model);
      model.traverse((object) => {
        // The tour environment and bridge rig own lighting; Blender lights would add a second sun.
        if (object instanceof THREE.Light) {
          object.visible = false;
          return;
        }
        if (!(object instanceof THREE.Mesh)) return;
        const materials = Array.isArray(object.material) ? object.material : [object.material];
        for (const material of materials) {
          if (!(material instanceof THREE.MeshStandardMaterial) || seen.has(material)) continue;
          if (!isDragonLedMaterial(material.name)) continue;
          seen.add(material);
          saved.push(saveLed(material));
        }
      });
      if (!glows.has(model)) {
        const glow = createDragonLedGlow(model, rgbUniforms);
        if (glow) {
          glows.set(model, glow);
        }
      }
      apply();
    },
    load() {
      if (loading) return loading;
      loading = (async () => {
        const response = await fetch(DRAGON_LIGHTS_URL);
        if (!response.ok) throw new Error(`Không tải được đèn cầu (${response.status}).`);
        const payload = (await response.json()) as { lights?: BridgeLightRecord[] };
        if (disposed) return;
        const head = payload.lights?.find((light) => light.group === "LED_Reach_DauRong");
        const tail = payload.lights?.find((light) => light.group === "LED_RoiDuoi");
        if (head && tail) {
          rgbUniforms.dragonRgbHeadX.value = head.position[0];
          rgbUniforms.dragonRgbTailX.value = tail.position[0];
        }
        const selected = coverageLightRecords(
          selectBridgeLights(payload.lights ?? [], bridgeLightBudget(isCoarseViewport())), payload.lights ?? [],
        );
        if (!selected.some((record) => record.group === "LED_DenDuong_ThucTe")) {
          throw new Error("Cấu hình đèn cầu thiếu đèn đường.");
        }
        if (selected.some((light) => light.blenderType === "AREA")) RectAreaLightUniformsLib.init();
        for (const record of selected) {
          if (disposed) return;
          const item = buildBridgeLight(record, nightAmount);
          if (!item) continue;
          item.light.userData.rgb = record.group === "LED_Reach_DauRong"
            || record.group === "LED_RoiDuoi" || record.group === "LED_RoiThan";
          bridgeRoot.add(item.light);
          if (item.target) bridgeRoot.add(item.target);
          built.push(item);
        }
        if (fallback) {
          fallback.removeFromParent();
          fallback.dispose();
          fallback = null;
        }
        apply();
        invalidate();
      })().catch((error: unknown) => {
        loading = null;
        if (!disposed) {
          // Keep the deck readable if the separately exported light rig is unavailable.
          fallback ??= new THREE.HemisphereLight(0xc9d8ff, 0x343039, 0);
          fallback.name = "bridge-night-fallback";
          bridgeRoot.add(fallback);
          apply();
          invalidate();
        }
        throw error;
      });
      return loading;
    },
    setNightAmount(amount: number) {
      nightAmount = Number.isFinite(amount) ? THREE.MathUtils.clamp(amount, 0, 1) : 0;
      rgbAccumulator = 0;
      apply();
      invalidate();
    },
    update(delta, motionAllowed = true) {
      if (disposed || nightAmount <= 0 || !bridgeRoot.visible || !motionAllowed
        || !Number.isFinite(delta) || delta <= 0) return false;
      rgbAccumulator += Math.min(delta, 0.1);
      if (rgbAccumulator < RGB_UPDATE_SECONDS) return false;
      rgbSeconds += rgbAccumulator;
      rgbAccumulator = 0;
      applyRgb();
      return true;
    },
    prepareNight(compile) {
      const visibility = built.map(({ light }) => light.visible);
      try {
        // compileAsync gathers lights synchronously; restore before the next rendered frame.
        for (const { light } of built) light.visible = true;
        return compile();
      } finally {
        built.forEach(({ light }, index) => { light.visible = visibility[index]; });
      }
    },
    lightCount() {
      return built.length;
    },
    dispose() {
      disposed = true;
      receivers.dispose();
      fallback?.removeFromParent();
      fallback?.dispose();
      fallback = null;
      for (const item of built) {
        bridgeRoot.remove(item.light);
        if (item.target) bridgeRoot.remove(item.target);
        item.light.dispose();
      }
      built.length = 0;
      for (const glow of glows.values()) {
        glow.removeFromParent();
        glow.geometry.dispose();
        (glow.material as THREE.ShaderMaterial).dispose();
      }
      glows.clear();
      for (const entry of saved) {
        entry.material.emissive.copy(entry.emissive);
        entry.material.emissiveIntensity = entry.intensity;
        if (entry.material.toneMapped !== entry.toneMapped) {
          entry.material.toneMapped = entry.toneMapped;
          entry.material.needsUpdate = true;
        }
      }
      saved.length = 0;
      seen.clear();
    },
  };
}


