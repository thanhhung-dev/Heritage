import * as THREE from "three";

/**
 * Bán kính người đi bộ, cùng cỡ capsule của Galerio (0.3). Mắt metaverse ở 1.8 m
 * nên đây là mét, không phải đơn vị model Petra.
 */
export const WALK_BODY_RADIUS = 0.35;
/** Khe hở để không dính vào mặt tường và giật mỗi frame. */
export const WALK_SKIN = 0.02;
/** Tia thứ hai thấp hơn mắt để vướng bệ/bậc mà tia ngang tầm mắt bỏ lỡ. */
const KNEE_DROP = 0.9;

export interface WalkCollider {
  setRoot(next: THREE.Object3D | null): void;
  /** Cộng `delta` nằm ngang vào `position`. `true` khi tường đã đổi quãng đường. */
  apply(position: THREE.Vector3, delta: THREE.Vector3): boolean;
}

/**
 * Va chạm đi bộ với mesh thế giới. Galerio dùng capsule Rapier + trimesh;
 * ở đây không thêm physics engine: hai tia ngang (mắt + gối), dừng trước mặt
 * và trượt dọc tường. Hai mặt đều xét vì GLB nội thất thường úp normal ra ngoài.
 */
export function createWalkCollider(): WalkCollider {
  const raycaster = new THREE.Raycaster();
  const origin = new THREE.Vector3();
  const dir = new THREE.Vector3();
  const normal = new THREE.Vector3();
  const slide = new THREE.Vector3();
  let root: THREE.Object3D | null = null;
  let materials: THREE.Material[] = [];

  const collect = (next: THREE.Object3D | null) => {
    materials = [];
    next?.traverse((object) => {
      const mesh = object as THREE.Mesh;
      if (!mesh.isMesh) return;
      const list = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      for (const material of list) {
        if (material && !materials.includes(material)) materials.push(material);
      }
    });
  };

  const nearest = (position: THREE.Vector3, direction: THREE.Vector3, far: number) => {
    if (!root) return null;
    let best: THREE.Intersection | null = null;
    const saved = materials.map((material) => material.side);
    for (const material of materials) material.side = THREE.DoubleSide;
    try {
      for (const drop of [0, KNEE_DROP]) {
        origin.copy(position);
        origin.y -= drop;
        raycaster.set(origin, direction);
        raycaster.far = far;
        const hit = raycaster.intersectObject(root, true)[0];
        if (hit && (best === null || hit.distance < best.distance)) best = hit;
      }
    } finally {
      materials.forEach((material, index) => {
        material.side = saved[index];
      });
    }
    return best;
  };

  const wallNormal = (hit: THREE.Intersection) => {
    if (!hit.face) return normal.set(0, 0, 0);
    normal.copy(hit.face.normal).transformDirection(hit.object.matrixWorld);
    normal.y = 0;
    return normal.lengthSq() < 1e-8 ? normal.set(0, 0, 0) : normal.normalize();
  };

  return {
    setRoot(next: THREE.Object3D | null) {
      root = next;
      collect(next);
    },

    apply(position: THREE.Vector3, delta: THREE.Vector3) {
      if (!root || delta.lengthSq() < 1e-12) {
        position.add(delta);
        return false;
      }

      let blocked = false;
      slide.copy(delta);
      for (let pass = 0; pass < 2; pass += 1) {
        const length = slide.length();
        if (length < 1e-8) break;
        dir.copy(slide).multiplyScalar(1 / length);
        const hit = nearest(position, dir, length + WALK_BODY_RADIUS);
        if (!hit) {
          position.add(slide);
          break;
        }

        const gap = hit.distance - WALK_BODY_RADIUS;
        if (gap >= length) {
          position.add(slide);
          break;
        }

        blocked = true;
        wallNormal(hit);
        if (gap < WALK_SKIN) {
          position.addScaledVector(dir, -(WALK_SKIN - gap));
        } else {
          position.addScaledVector(dir, gap - WALK_SKIN);
        }

        const remain = length - Math.max(0, gap - WALK_SKIN);
        if (normal.lengthSq() === 0 || remain < 1e-6) {
          slide.set(0, 0, 0);
          break;
        }
        slide.copy(dir).multiplyScalar(remain);
        const into = slide.dot(normal);
        if (into < 0) slide.addScaledVector(normal, -into);
      }
      return blocked;
    },
  };
}
