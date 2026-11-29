import type { HeritagePayload } from "@/types/heritage";

/** Exhibits belong to the heritage's Metaverse, independently of Story scenes. */
export function metaverseInteractions(payload: HeritagePayload) {
  return [...(payload.heritage.metaverse_config?.highlights ?? [])]
    .sort((a, b) => a.sort_order - b.sort_order);
}
