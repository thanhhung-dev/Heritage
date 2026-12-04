import * as THREE from 'three';
import type { EditorPose } from '@/features/tour/dev/scene-draft';

/** Fit the actual model corners rather than a conservative sphere around a long, flat model. */
export function frameStudioBounds(box: THREE.Box3, aspect: number, fov = 45): EditorPose | null {
  if (box.isEmpty() || !Number.isFinite(aspect) || aspect <= 0) return null;
  const size = box.getSize(new THREE.Vector3()), center = box.getCenter(new THREE.Vector3());
  if (![...size.toArray(), ...center.toArray()].every(Number.isFinite)) return null;
  const back = new THREE.Vector3(size.x >= size.z ? .35 : 1, .65, size.x >= size.z ? 1 : .35).normalize();
  const right = new THREE.Vector3().crossVectors(new THREE.Vector3(0,1,0), back).normalize();
  const up = new THREE.Vector3().crossVectors(back, right).normalize();
  const vertical = Math.tan(THREE.MathUtils.degToRad(fov) / 2), horizontal = vertical * aspect;
  let distance = .1;
  for (const x of [box.min.x, box.max.x]) for (const y of [box.min.y, box.max.y]) for (const z of [box.min.z, box.max.z]) {
    const offset = new THREE.Vector3(x,y,z).sub(center);
    distance = Math.max(distance, offset.dot(back) + Math.max(Math.abs(offset.dot(right)) / horizontal, Math.abs(offset.dot(up)) / vertical) * 1.15);
  }
  return { position:center.clone().addScaledVector(back, distance).toArray(), target:center.toArray(), up:[0,1,0], fov };
}
