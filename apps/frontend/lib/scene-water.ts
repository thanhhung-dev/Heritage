import type { HeritageScene, HeritageWater } from "@/types/heritage";
import { isDragonModelUrl } from "@/features/tour/three/dragon-model";
import { resolveWorldUrl } from "@/features/tour/three/world-model";

/** Temporary frontend preset for the Cầu Rồng exterior.
 * Recognizes the API model URL without changing its source.
 * GLB world-space metadata: pier bottoms Y≈0, road Y≥161.64, bridge X≈-2519..3062.
 */
const DRAGON_WATER: HeritageWater = {
  position: [270, 0, 0], size: [6500, 12000], color: "#0d5f72",
  effect: "fft", waves: 0.65, foam: 0.35, unitScale: 10,
  seaState: "river", quality: "balanced",
};

// Model coordinates in metres. Banks run from Z=-950 to 850, above Y=2.
const HAN_WATER: HeritageWater = {
  ...DRAGON_WATER, position: [0, 0, -50], size: [600, 2000], unitScale: 1,
};

export function bridgeWaterPreset(slug: string, model: string): HeritageWater | null {
  if (slug === 'cau-rong' && isDragonModelUrl(model)) return DRAGON_WATER;
  const file = model.split(/[?#]/)[0].split('/').pop();
  if ((slug === 'cau-song-han' || slug === 'han-river-bridge') &&
      (file === 'Cau_Song_Han_City_Web_textured.glb' || file === 'Cau_Song_Han_City_Web.glb')) return HAN_WATER;
  return null;
}

export function riverWaterDraft(layout: HeritageWater | null): HeritageWater {
  return structuredClone<HeritageWater>({
    ...DRAGON_WATER, position: layout?.position ?? [0, 0, 0],
    size: layout?.size ?? [100, 100], unitScale: layout?.unitScale ?? 1,
  });
}

export function resolveSceneWater(slug: string, scene: HeritageScene | null, fallbackModel = ""): HeritageWater | null {
  if (!scene) return null;
  if (scene.water) return structuredClone(scene.water);
  if (scene.use_interior_model) return null;
  return structuredClone(bridgeWaterPreset(slug, resolveWorldUrl(scene, fallbackModel)));
}
