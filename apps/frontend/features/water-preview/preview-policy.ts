import type { WaterPreset } from "./vendor/threejs-water-free/src/index.js";

export const WATER_QUALITY = {
  economy: { fps: 30, simulationFPS: 15, maxDpr: 1, maxPixels: 900_000,
    features: { simSize: 32, segments: 80, detail: 0, sparkle: 0, refraction: false, foamDetail: false, clouds: false } },
  balanced: { fps: 45, simulationFPS: 24, maxDpr: 1.25, maxPixels: 1_400_000,
    features: { simSize: 64, segments: 128, detail: 0.35, sparkle: 1.6, refraction: true, foamDetail: false, clouds: false } },
  high: { fps: 60, simulationFPS: 30, maxDpr: 1.5, maxPixels: 2_000_000,
    features: { simSize: 128, segments: 192, detail: 0.6, sparkle: 2.6, refraction: true, foamDetail: true, clouds: true } },
} as const;

export type WaterQuality = keyof typeof WATER_QUALITY;
export type WaterQualityMode = WaterQuality | "auto";
export interface WaterPreviewSettings {
  quality: WaterQualityMode;
  lighting: "day" | "sunset" | "night";
  seaState: "river" | "storm";
  waves: number;
  foam: number;
  paused: boolean;
}

export function pixelRatioForWater(width: number, height: number, deviceRatio: number, quality: WaterQuality) {
  const budget = WATER_QUALITY[quality];
  return Math.min(Math.max(deviceRatio || 1, 0.1), budget.maxDpr,
    Math.sqrt(budget.maxPixels / Math.max(1, width * height)));
}

export function makeRiverPreset<T extends {
  ocean: { cascades: { waveHeight: number }[]; gerstner: { amplitude: number }[] };
  water: { crestFoam: number; shoreFoamStrength: number };
}>(source: T, waves = 0.65, foam = 0.35): T {
  const preset = structuredClone(source);
  const energy = Math.max(0, Math.min(3, waves));
  const bubbles = Math.max(0, Math.min(1, foam));
  for (const cascade of preset.ocean.cascades) cascade.waveHeight *= energy;
  for (const swell of preset.ocean.gerstner) swell.amplitude *= energy;
  preset.water.crestFoam *= bubbles;
  preset.water.shoreFoamStrength *= bubbles;
  return preset;
}

/** Lighting is independent of the spectral sea state and quality budget. */
export function makeWaterPreviewPreset(presets: Record<string, WaterPreset>, settings: WaterPreviewSettings): WaterPreset {
  const source = presets[settings.seaState === "storm" ? "storm" : "calm"];
  const preset = makeRiverPreset(source, settings.waves, settings.foam);
  const daylight = presets[settings.lighting === "sunset" ? "sunset" : "calm"];
  preset.sun = structuredClone(daylight.sun);
  preset.sky = structuredClone(daylight.sky);
  if (settings.lighting === "night") {
    // Reuse the shared sky/water light as a cool moon: no additional render pass.
    preset.sun = { elevation: 28, azimuth: 145, color: 0xbbd4ff, intensity: 0.18 };
    preset.sky = { ...preset.sky, zenithColor: 0x010611, horizonColor: 0x101e35,
      groundColor: 0x050d16, rayleigh: 0.04, cloudColor: 0x1a253a,
      cloudCoverage: 0.35, exposure: 0.75 };
    preset.water = { ...preset.water, waterColor: 0x081d2a, foamColor: 0xa0b7cf,
      sssColor: 0x16384a, sssStrength: 0.1, sunShininess: 1100 };
  }
  return preset;
}

/** Simulation has its own clock; hidden/paused periods never become catch-up work. */
export function createWaterFrameClock(fps: number, simulationFPS: number, initialTime = 0) {
  let previous: number | null = null;
  let drawElapsed = 0, simulationElapsed = 0, time = initialTime;
  return {
    reset(now: number) { previous = now; drawElapsed = simulationElapsed = 0; },
    step(now: number, visible: boolean, motion: boolean, dirty: boolean) {
      const first = previous === null;
      const delta = previous === null ? 0 : Math.max(0, Math.min((now - previous) / 1000, 0.1));
      previous = now;
      if (!visible) return { render: false, simulate: false, time };
      if (!motion) {
        drawElapsed = simulationElapsed = 0;
        return { render: dirty, simulate: false, time };
      }
      time += delta;
      drawElapsed += delta;
      simulationElapsed += delta;
      const render = (first && dirty) || drawElapsed + 1e-8 >= 1 / fps;
      const simulate = render && simulationElapsed + 1e-8 >= 1 / simulationFPS;
      if (render) drawElapsed = Math.max(0, drawElapsed - Math.floor((drawElapsed + 1e-8) * fps) / fps);
      if (simulate) simulationElapsed = Math.max(0, simulationElapsed - Math.floor((simulationElapsed + 1e-8) * simulationFPS) / simulationFPS);
      return { render, simulate, time };
    },
  };
}
