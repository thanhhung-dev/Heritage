import * as THREE from "three";
import { matchHighlightByMeshName } from "@/lib/metaverse-interactions";
import type { HeritageInteractiveHighlight } from "@/types/heritage";

/** Opt-in world animation: keep named exhibit hierarchies and shared assets intact. */
export function createArtifactRoomMotion() {
  type Target = {
    object: THREE.Object3D;
    base: THREE.Matrix4;
    autoUpdate: boolean;
    amplitude: number;
    phase: number;
    offset: number;
  };
  let targets: Target[] = [];
  let elapsed = 0;
  const inverse = new THREE.Matrix4();
  const translation = new THREE.Matrix4();
  const origin = new THREE.Vector3();
  const localOffset = new THREE.Vector3();

  function restore() {
    for (const { object, base, autoUpdate } of targets) {
      object.matrix.copy(base);
      object.matrixWorldNeedsUpdate = true;
      object.matrixAutoUpdate = autoUpdate;
      object.updateWorldMatrix(true, true);
    }
    targets = [];
    elapsed = 0;
  }

  return {
    set(root: THREE.Object3D | null, highlights: readonly HeritageInteractiveHighlight[]) {
      restore();
      if (!root || highlights.length === 0) return;
      root.updateWorldMatrix(true, true);
      function visit(object: THREE.Object3D) {
        if (object !== root && matchHighlightByMeshName(object, highlights)) {
          const height = new THREE.Box3().setFromObject(object).getSize(new THREE.Vector3()).y;
          if (Number.isFinite(height) && height > 0) {
            targets.push({ object, base: object.matrix.clone(), autoUpdate: object.matrixAutoUpdate,
              amplitude: height * 0.035, phase: targets.length * 1.1, offset: 0 });
            object.matrixAutoUpdate = false;
          }
          return; // Children move with their exhibit, never animate them twice.
        }
        object.children.forEach(visit);
      }
      visit(root);
    },
    update(delta: number, reducedMotion = false, paused = false) {
      if (paused || targets.length === 0) return false;
      if (!reducedMotion) elapsed = (elapsed + Math.max(0, delta)) % 4.8;
      let changed = false;
      for (const target of targets) {
        // Rise above the authored resting position so artifacts never dip into plinths.
        const offset = reducedMotion ? 0
          : (1 - Math.cos(elapsed / 4.8 * Math.PI * 2 + target.phase)) * target.amplitude;
        if (offset === target.offset) continue;
        target.offset = offset;
        const { object } = target;
        object.parent?.updateWorldMatrix(true, false);
        if (object.parent) inverse.copy(object.parent.matrixWorld).invert();
        else inverse.identity();
        origin.set(0, 0, 0).applyMatrix4(inverse);
        localOffset.set(0, offset, 0).applyMatrix4(inverse).sub(origin);
        translation.makeTranslation(localOffset.x, localOffset.y, localOffset.z);
        object.matrix.multiplyMatrices(translation, target.base);
        object.matrixWorldNeedsUpdate = true;
        object.updateWorldMatrix(false, true);
        changed = true;
      }
      return changed;
    },
    dispose: restore,
  };
}
