import type { Camera, Group, Mesh, BufferGeometry, Material, Vector2 } from "three";

export interface WaterPreset {
  name: string;
  sun: { elevation: number; azimuth: number; color: number; intensity: number };
  sky: { zenithColor: number; horizonColor: number; groundColor: number; rayleigh: number;
    cloudCoverage: number; cloudColor: number; cloudSpeed: number; exposure: number };
  ocean: { cascades: { waveHeight: number }[]; gerstner: { amplitude: number }[] };
  water: { crestFoam: number; shoreFoamStrength: number; waterColor?: number; foamColor?: number;
    sssColor?: number; sssStrength?: number; sunShininess?: number };
  floor: Record<string, number>;
}
export interface WaterFeatures {
  simSize: number; segments: number; detail: number; sparkle: number;
  refraction: boolean; foamDetail: boolean; clouds: boolean;
}
export class Water {
  constructor(options: { preset: WaterPreset; quality: WaterFeatures; extent: number });
  object: Group;
  mesh: Mesh;
  sky: Mesh;
  waterUniforms: { origin: { value: Vector2 } };
  timeNode: unknown;
  update(elapsed: number, camera?: Camera): this;
  dispose(): void;
}
export const PRESETS: Record<string, WaterPreset>;
export function createOceanFloor(options: {
  size: number; segments: number; deepDepth: number; beachHeight: number;
  timeNode: unknown; preset: Record<string, number>;
}): { mesh: Mesh; geometry: BufferGeometry; material: Material };
