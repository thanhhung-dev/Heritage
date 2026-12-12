import type { HeritageInteractiveHighlight, HeritagePayload } from "@/types/heritage";

export interface NamedSceneNode {
  name?: string | null;
  parent?: NamedSceneNode | null;
}

/** Exhibits belong to the heritage's Metaverse, independently of Story scenes. */
export function metaverseInteractions(payload: HeritagePayload) {
  return [...(payload.heritage.metaverse_config?.highlights ?? [])]
    .sort((a, b) => a.sort_order - b.sort_order);
}

/** Match a clicked 3D mesh or any ancestor group against highlights with `mesh_name`. */
export function matchHighlightByMeshName(
  node: NamedSceneNode | null | undefined,
  highlights: readonly HeritageInteractiveHighlight[],
): HeritageInteractiveHighlight | null {
  const byExact = new Map<string, HeritageInteractiveHighlight>();
  const byLower = new Map<string, HeritageInteractiveHighlight>();
  for (const item of highlights) {
    const meshName = item.mesh_name?.trim();
    if (!meshName) continue;
    if (!byExact.has(meshName)) byExact.set(meshName, item);
    const lower = meshName.toLowerCase();
    if (!byLower.has(lower)) byLower.set(lower, item);
  }
  if (byExact.size === 0) return null;

  let current: NamedSceneNode | null | undefined = node;
  while (current) {
    const name = current.name?.trim();
    if (name) {
      const match = byExact.get(name) ?? byLower.get(name.toLowerCase());
      if (match) return match;
    }
    current = current.parent;
  }
  return null;
}
