import type { MetaverseConfig } from "@/types/heritage";

/** Coordinates belong to this heritage's Metaverse model, never its filename. */
export function resolveMetaverseSpawn(config: MetaverseConfig | null | undefined) {
  const spawn = config?.spawn;
  if (!spawn) return null;
  const valid = (value: number[]) => value.length === 3 && value.every(Number.isFinite);
  if (!valid(spawn.position) || !valid(spawn.target)) return null;
  const distanceSq = spawn.position.reduce((sum, value, index) => sum + (value - spawn.target[index]) ** 2, 0);
  return distanceSq >= 1e-12 ? spawn : null;
}
