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

interface CachedCollisionMesh {
  mesh: THREE.Mesh;
  worldBox: THREE.Box3;
  matrixElements: Float64Array;
  materials: THREE.Material[];
}

function matrixChanged(current: ArrayLike<number>, cached: Float64Array): boolean {
  for (let i = 0; i < 16; i += 1) {
    if (current[i] !== cached[i]) return true;
  }
  return false;
}

function copyMatrixElements(source: ArrayLike<number>, target: Float64Array) {
  for (let i = 0; i < 16; i += 1) {
    target[i] = source[i];
  }
}

function isVisibleUnderRoot(object: THREE.Object3D, root: THREE.Object3D): boolean {
  let current: THREE.Object3D | null = object;
  while (current) {
    if (!current.visible) return false;
    if (current === root) return true;
    current = current.parent;
  }
  return true;
}

/**
 * Va chạm đi bộ với mesh thế giới. Galerio dùng capsule Rapier + trimesh;
 * ở đây không thêm physics engine: hai tia ngang (mắt + gối), dừng trước mặt
 * và trượt dọc tường. Hai mặt đều xét vì GLB nội thất thường úp normal ra ngoài.
 *
 * Lọc thô bằng AABB không gian thế giới trước khi bắn tia để không vét cạn hàng
 * trăm nghìn tam giác của toàn bộ model ở mỗi frame đi bộ.
 */
export function createWalkCollider(): WalkCollider {
  const raycaster = new THREE.Raycaster();
  const origin = new THREE.Vector3();
  const endPoint = new THREE.Vector3();
  const dir = new THREE.Vector3();
  const normal = new THREE.Vector3();
  const slide = new THREE.Vector3();
  const queryBox = new THREE.Box3();
  let root: THREE.Object3D | null = null;
  let meshes: CachedCollisionMesh[] = [];
  const candidates: CachedCollisionMesh[] = [];
  const touchedMaterials: THREE.Material[] = [];
  const savedSides: THREE.Side[] = [];

  const updateMeshWorldBox = (entry: CachedCollisionMesh) => {
    const geometry = entry.mesh.geometry;
    if (!geometry.boundingBox) geometry.computeBoundingBox();
    if (!geometry.boundingBox || geometry.boundingBox.isEmpty()) {
      entry.worldBox.makeEmpty();
    } else {
      entry.worldBox.copy(geometry.boundingBox).applyMatrix4(entry.mesh.matrixWorld);
    }
    copyMatrixElements(entry.mesh.matrixWorld.elements, entry.matrixElements);
  };

  const collect = (next: THREE.Object3D | null) => {
    meshes = [];
    if (!next) return;
    next.updateWorldMatrix(true, true);
    next.traverse((object) => {
      const mesh = object as THREE.Mesh;
      if (!mesh.isMesh || !mesh.geometry) return;
      const list = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      const meshMaterials: THREE.Material[] = [];
      for (const material of list) {
        if (material && !meshMaterials.includes(material)) meshMaterials.push(material);
      }
      const entry: CachedCollisionMesh = {
        mesh,
        worldBox: new THREE.Box3(),
        matrixElements: new Float64Array(16),
        materials: meshMaterials,
      };
      updateMeshWorldBox(entry);
      meshes.push(entry);
    });
  };

  const nearest = (position: THREE.Vector3, direction: THREE.Vector3, far: number) => {
    if (!root || meshes.length === 0) return null;

    // Hộp truy vấn bao trùm cả hai đoạn tia (tầm mắt và đầu gối) trong bán kính bước đi.
    queryBox.makeEmpty();
    origin.copy(position);
    queryBox.expandByPoint(origin);
    endPoint.copy(origin).addScaledVector(direction, far);
    queryBox.expandByPoint(endPoint);
    origin.y -= KNEE_DROP;
    queryBox.expandByPoint(origin);
    endPoint.y -= KNEE_DROP;
    queryBox.expandByPoint(endPoint);
    queryBox.expandByScalar(1e-4);

    candidates.length = 0;
    for (let i = 0; i < meshes.length; i += 1) {
      const entry = meshes[i];
      if (!isVisibleUnderRoot(entry.mesh, root)) continue;
      if (matrixChanged(entry.mesh.matrixWorld.elements, entry.matrixElements)) {
        updateMeshWorldBox(entry);
      }
      if (!entry.worldBox.isEmpty() && entry.worldBox.intersectsBox(queryBox)) {
        candidates.push(entry);
      }
    }
    if (candidates.length === 0) return null;

    touchedMaterials.length = 0;
    savedSides.length = 0;
    for (let i = 0; i < candidates.length; i += 1) {
      const mats = candidates[i].materials;
      for (let j = 0; j < mats.length; j += 1) {
        const mat = mats[j];
        if (!touchedMaterials.includes(mat)) {
          touchedMaterials.push(mat);
          savedSides.push(mat.side);
          mat.side = THREE.DoubleSide;
        }
      }
    }

    let best: THREE.Intersection | null = null;
    try {
      for (const drop of [0, KNEE_DROP]) {
        origin.copy(position);
        origin.y -= drop;
        raycaster.set(origin, direction);
        raycaster.far = best ? Math.min(far, best.distance) : far;
        for (let i = 0; i < candidates.length; i += 1) {
          const hit = raycaster.intersectObject(candidates[i].mesh, false)[0];
          if (hit && (best === null || hit.distance < best.distance)) {
            best = hit;
            raycaster.far = hit.distance;
          }
        }
      }
    } finally {
      for (let i = 0; i < touchedMaterials.length; i += 1) {
        touchedMaterials[i].side = savedSides[i];
      }
      candidates.length = 0;
      touchedMaterials.length = 0;
      savedSides.length = 0;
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
