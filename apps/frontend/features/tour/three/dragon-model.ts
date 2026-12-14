export const DRAGON_LIGHTS_URL = "/models/cau-rong/CauRong_Blender_Lights.json";

const V1_FILE = "CauRong_duoi_gach.glb";
const V2_FILE = "CauRong_FullTextures_v2_Draco.glb";

function pathname(url: string): string | null {
  try {
    return decodeURIComponent(new URL(url, "https://local.invalid").pathname);
  } catch {
    return null;
  }
}

export function isDragonModelUrl(url: string): boolean {
  const path = pathname(url);
  return path?.endsWith(`/cau-rong/models/${V1_FILE}`) === true
    || path?.endsWith(`/${V2_FILE}`) === true;
}
