import type { HeritageScene, HeritageWater } from "@/types/heritage";
import { resolveWorldUrl } from "@/features/tour/three/world-model";

/** Temporary frontend preset for the verified CauRong_duoi_gach.glb asset.
 * GLB world-space metadata: pier bottoms Y≈0, road Y≥161.64, bridge X≈-2519..3062.
 * This is a model waterline, not a surveyed river elevation.
 */
const DRAGON_WATER: HeritageWater = {
  position: [270, 0, 0], size: [6500, 12000], color: "#0d5f72",
  effect: "fft", waves: 0.65, foam: 0.35, unitScale: 10,
  seaState: "river", quality: "balanced",
};

export function resolveSceneWater(slug: string, scene: HeritageScene | null, fallbackModel = ""): HeritageWater | null {
  if (!scene) return null;
  if (scene.water) return structuredClone(scene.water);
  if (slug !== "cau-rong" || scene.use_interior_model) return null;
  const model = resolveWorldUrl(scene, fallbackModel);
  try {
    const path = decodeURIComponent(new URL(model, "https://local.invalid").pathname);
    if (!path.endsWith("/cau-rong/models/CauRong_duoi_gach.glb")) return null;
  } catch { return null; }
  // The existing API's null means unconfigured until the DB rollout.
  // An editor draft can still explicitly turn water off with null.
  return structuredClone(DRAGON_WATER);
}
