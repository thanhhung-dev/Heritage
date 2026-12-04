import * as THREE from 'three';
import type { StudioCameraConfig, StudioExploreAreaConfig } from '@/types/studio';
import { createStudioCameraSampler } from './studio-editor';
import { studioBoundsGeometry } from './studio-bounds';

export function createStudioGuides(bounds: THREE.Box3 | null, camera: StudioCameraConfig, explore: StudioExploreAreaConfig,
  options: { grid: boolean; camera: boolean; bounds: boolean }) {
  const root = new THREE.Group(); root.name = 'studio-editor-guides';
  const span = bounds && !bounds.isEmpty() ? Math.max(...bounds.getSize(new THREE.Vector3()).toArray(), 1) : 20;
  if (options.grid) {
    const grid = new THREE.GridHelper(Math.min(span * 2, 1_000_000), 20, 0xaaa69c, 0xd7d3ca);
    if (bounds && !bounds.isEmpty()) { grid.position.copy(bounds.getCenter(new THREE.Vector3())); grid.position.y = bounds.min.y; }
    root.add(grid);
  }
  if (options.camera && camera.mode !== 'path') {
    const sample = createStudioCameraSampler({ ...camera, loop:false });
    const poses = Array.from({ length:65 }, (_, index) => sample(index / 64 * camera.duration_sec)).filter(pose => pose !== null);
    if (poses.length) {
      const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints(poses.map(pose => new THREE.Vector3(...pose.position))), new THREE.LineBasicMaterial({ color:0xe87524 }));
      root.add(line);
      for (const pose of [poses[0], poses[poses.length - 1]]) {
        const marker = new THREE.PerspectiveCamera(pose.fov, 1.5, span * .01, span * .15);
        marker.position.set(...pose.position); marker.up.set(...pose.up); marker.lookAt(new THREE.Vector3(...pose.target)); marker.updateMatrixWorld();
        const helper = new THREE.CameraHelper(marker); root.add(helper);
      }
    }
  }
  if (options.bounds && explore.enabled) {
    const { center, size } = studioBoundsGeometry(explore);
    if ([size.x,size.y,size.z].every(value => Number.isFinite(value) && value > 0)) {
      const source = new THREE.BoxGeometry(size.x,size.y,size.z), edges = new THREE.EdgesGeometry(source); source.dispose();
      const wire = new THREE.LineSegments(edges, new THREE.LineBasicMaterial({ color:0xf58b32 }));
      wire.position.set(center.x,center.y,center.z); wire.rotation.y = (explore.rotation_y_deg ?? 0) * Math.PI / 180; root.add(wire);
    }
  }
  return { root, dispose() {
    const geometries = new Set<THREE.BufferGeometry>(), materials = new Set<THREE.Material>();
    root.traverse(object => {
      if (object instanceof THREE.Line || object instanceof THREE.Mesh) {
        geometries.add(object.geometry);
        for (const material of Array.isArray(object.material) ? object.material : [object.material]) materials.add(material);
      }
    });
    geometries.forEach(geometry => geometry.dispose()); materials.forEach(material => material.dispose()); root.clear();
  } };
}
