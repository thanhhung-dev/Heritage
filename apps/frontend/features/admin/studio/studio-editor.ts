import type { StudioCameraConfig, Vector3Tuple } from '../content-adapter';
import type { TourContent } from '@/lib/heritage';
import { interpolateEditorPose, type EditorPose } from '@/features/tour/dev/scene-draft';
import { resolveWorldUrl } from '@/features/tour/three/world-model';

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
    issues.push('Thời lượng phải lớn hơn 0 và không vượt quá 86400 giây.');
  }
  if (camera.mode === 'path') {
    if (!pathUrl) issues.push('Chọn GLB camera path đã đăng ký cho phân cảnh.');
    return issues;
  }
  for (const endpoint of ['start', 'end'] as const) {
    const pose = getStudioPose(camera, endpoint);
    const label = endpoint === 'start' ? 'A' : 'B';
    if (![...pose.position, ...pose.target, ...pose.up].every(n => Number.isFinite(n) && Math.abs(n) <= 1_000_000) ||
        pose.position.every((n, i) => n === pose.target[i]) || !pose.up.some(n => n !== 0)) {
      issues.push(`Góc ${label}: lấy lại camera hoặc sửa vị trí, điểm nhìn và hướng lên hợp lệ.`);
    }
    if (!Number.isFinite(pose.fov) || pose.fov < 1 || pose.fov > 179) issues.push(`FOV góc ${label} phải từ 1 đến 179 độ.`);
  }
  return issues;
}

export function sampleStudioCamera(camera: StudioCameraConfig, seconds: number): EditorPose | null {
  if (camera.mode !== 'ab' || studioCameraIssues(camera).length || !Number.isFinite(seconds)) return null;
  const t = Math.max(0, Math.min(1, seconds / camera.duration_sec));
  const eased = camera.easing === 'smoothstep' ? t * t * (3 - 2 * t)
    : camera.easing === 'easeInOut' ? (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2) : t;
  return interpolateEditorPose(getStudioPose(camera, 'start'), getStudioPose(camera, 'end'), eased);
}

export function resolveStudioModel(content: TourContent, sceneId: number, selectedPathUrl?: string | null): string | null {
  const scene = [content.payload.overview, ...content.payload.scenes].find(s => s?.id === sceneId);
  if (!scene) return null;
  const heritage = content.payload.heritage;
  const cameraPaths = new Set([scene.camera.path_url, selectedPathUrl].filter((url): url is string => Boolean(url)));
  const models = scene.models.filter(model => !cameraPaths.has(model.file_url));
  const fallback = [heritage.exterior_model_url, content.modelUrl].find(url => Boolean(url) && !cameraPaths.has(url!)) || '';
  return resolveWorldUrl({ ...scene, models }, fallback, heritage.interior_model_url) || null;
}
