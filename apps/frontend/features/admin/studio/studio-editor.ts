import type { StudioCameraConfig, Vector3Tuple } from '../content-adapter';
import type { TourContent } from '@/lib/heritage';
import type { EditorPose } from '@/features/tour/dev/scene-draft';
import { createAuthoredCameraPath } from '@/features/tour/three/authored-camera-path';
import { resolveWorldUrl, isWorldModel } from '@/features/tour/three/world-model';

/** Resolve the editor world from its already authenticated Studio response. */
export function resolveStudioWorld(source: {
  models?: { file_url: string; format?: string; lod_level?: number }[];
  exterior?: string | null; interior?: string | null; useInterior?: boolean; pathUrl?: string | null;
}): string | null {
  const usable = (url?: string | null) => url?.trim() && url.trim() !== source.pathUrl?.trim() ? url.trim() : null;
  const override = source.models?.filter(model => isWorldModel(model) && usable(model.file_url))
    .slice().sort((a,b) => (a.lod_level ?? 0) - (b.lod_level ?? 0))[0];
  return usable(override?.file_url) || (source.useInterior ? usable(source.interior) : null) || usable(source.exterior);
}

export type CameraEndpoint = 'start' | 'end';
const xyz = (v: Vector3Tuple): [number, number, number] => [v.x, v.y, v.z];
const object = (v: [number, number, number]): Vector3Tuple => ({ x: v[0], y: v[1], z: v[2] });

export function getStudioPose(camera: StudioCameraConfig, endpoint: CameraEndpoint): EditorPose {
  return {
    position: xyz(camera[`${endpoint}_pos`]), target: xyz(camera[`${endpoint}_target`]),
    up: xyz(camera[`${endpoint}_up`] ?? { x: 0, y: 1, z: 0 }),
    fov: camera[`${endpoint}_fov`] ?? camera.fov,
  };
}

export function captureStudioPose(camera: StudioCameraConfig, endpoint: CameraEndpoint, pose: EditorPose): StudioCameraConfig {
  return { ...camera, [`${endpoint}_pos`]: object(pose.position), [`${endpoint}_target`]: object(pose.target),
    [`${endpoint}_up`]: object(pose.up), [`${endpoint}_fov`]: pose.fov };
}

export function studioCameraIssues(camera: StudioCameraConfig, pathUrl?: string | null): string[] {
  const issues: string[] = [];
  if (!Number.isFinite(camera.duration_sec) || camera.duration_sec <= 0 || camera.duration_sec > 86400) {
    issues.push('Duration must be greater than 0 and at most 86,400 seconds.');
  }
  if (camera.mode === 'path') {
    if (!pathUrl) issues.push('Select a registered GLB camera path for this scene.');
    return issues;
  }
  if (camera.mode === 'keyframes') {
    if (camera.keyframes.length < 2 || camera.keyframes.length > 1000) issues.push('Between 2 and 1,000 keyframes are required.');
    const ids = new Set<string>();
    camera.keyframes.forEach((frame, index) => {
      if (!frame.id.trim() || ids.has(frame.id)) issues.push('Keyframe IDs must be unique.');
      ids.add(frame.id);
      if (!Number.isFinite(frame.time_sec) || frame.time_sec < 0 || frame.time_sec > camera.duration_sec
          || (index > 0 && frame.time_sec <= camera.keyframes[index - 1].time_sec)) issues.push('Keyframe timestamps must be strictly increasing within duration.');
      if (![...xyz(frame.position), ...xyz(frame.target)].every(n => Number.isFinite(n) && Math.abs(n) <= 1_000_000)
          || xyz(frame.position).every((n, axis) => n === xyz(frame.target)[axis])) issues.push(`Keyframe ${index + 1}: position and target must be valid and distinct.`);
      if (!Number.isFinite(frame.fov) || frame.fov < 1 || frame.fov > 179) issues.push(`Keyframe ${index + 1}: FOV must be between 1 and 179 degrees.`);
    });
    return [...new Set(issues)];
  }
  for (const endpoint of ['start', 'end'] as const) {
    const pose = getStudioPose(camera, endpoint);
    const label = endpoint === 'start' ? 'A' : 'B';
    if (![...pose.position, ...pose.target, ...pose.up].every(n => Number.isFinite(n) && Math.abs(n) <= 1_000_000) ||
        pose.position.every((n, i) => n === pose.target[i]) || !pose.up.some(n => n !== 0)) {
      issues.push(`Pose ${label}: recapture camera or enter valid position, target, and up vectors.`);
    }
    if (!Number.isFinite(pose.fov) || pose.fov < 1 || pose.fov > 179) issues.push(`Pose ${label} FOV must be between 1 and 179 degrees.`);
  }
  return issues;
}

export function sampleStudioCamera(camera: StudioCameraConfig, seconds: number): EditorPose | null {
  return createStudioCameraSampler(camera)(seconds);
}

/** Build once per editor revision; use the same easing and timeline as the tour player. */
export function createStudioCameraSampler(camera: StudioCameraConfig): (seconds: number) => EditorPose | null {
  const path = studioCameraIssues(camera).length ? null : createAuthoredCameraPath(camera);
  return seconds => {
    if (!path || !Number.isFinite(seconds)) return null;
    const pose = path.sample(seconds);
    return pose ? { position: pose.position.toArray(), target: pose.target.toArray(), up: pose.up?.toArray() ?? [0, 1, 0], fov: pose.fov ?? camera.fov } : null;
  };
}

export function resolveStudioModel(content: TourContent, sceneId: number, selectedPathUrl?: string | null, useInterior?: boolean): string | null {
  const scene = [content.payload.overview, ...content.payload.scenes].find(s => s?.id === sceneId);
  if (!scene) return null;
  const heritage = content.payload.heritage;
  const cameraPaths = new Set([scene.camera.path_url, selectedPathUrl].filter((url): url is string => Boolean(url)));
  const models = scene.models.filter(model => !cameraPaths.has(model.file_url));
  const fallback = [heritage.exterior_model_url, content.modelUrl].find(url => Boolean(url) && !cameraPaths.has(url!)) || '';
  return resolveWorldUrl({ ...scene, models, use_interior_model: useInterior ?? scene.use_interior_model }, fallback, heritage.interior_model_url) || null;
}
