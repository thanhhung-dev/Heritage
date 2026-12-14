import * as THREE from "three";
import { clone } from "three/addons/utils/SkeletonUtils.js";
import { matchHighlightByMeshName } from "@/lib/metaverse-interactions";
import type { HeritageInteractiveHighlight } from "@/types/heritage";

/** Owns transforms only. Geometry, materials and textures remain owned by the tour loader. */
export function cloneArtifactPreview(
  root: THREE.Object3D | null,
  highlight: HeritageInteractiveHighlight,
): THREE.Group | null {
  if (!root || !highlight.mesh_name?.trim()) return null;
  const content = new THREE.Group();
  root.updateWorldMatrix(true, true);

  function prune(object: THREE.Object3D) {
    for (const child of [...object.children]) {
      if (!child.visible || child instanceof THREE.Camera || child instanceof THREE.Light) {
        object.remove(child);
      } else prune(child);
    }
  }

  function visit(object: THREE.Object3D) {
    if (!object.visible) return;
    if (matchHighlightByMeshName(object, [highlight])) {
      const copy = clone(object);
      // Preserve the complete world transform, including nonuniform parent scales.
      copy.matrix.copy(object.matrixWorld);
      copy.matrixAutoUpdate = false;
      prune(copy);
      content.add(copy);
      return; // Descendants belong to this exhibit; never clone them twice.
    }
    object.children.forEach(visit);
  }
  visit(root);

  const bounds = new THREE.Box3().setFromObject(content);
  if (bounds.isEmpty()) return null;
  const sphere = bounds.getBoundingSphere(new THREE.Sphere());
  if (!Number.isFinite(sphere.radius) || sphere.radius <= 0) return null;
  content.position.sub(sphere.center);
  const preview = new THREE.Group();
  preview.name = "artifact_preview";
  preview.add(content);
  preview.scale.setScalar(1 / sphere.radius);
  preview.updateWorldMatrix(true, true);
  return preview;
}
