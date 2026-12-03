import type { CameraKeyframe, StudioCameraConfig } from '@/types/studio';
import type { EditorPose } from '@/features/tour/dev/scene-draft';
import { getStudioPose } from './studio-editor';

const vector = ([x, y, z]: [number, number, number]) => ({ x, y, z });
export function keyframeFromPose(id: string, label: string, time_sec: number, pose: EditorPose, easing: CameraKeyframe['easing']): CameraKeyframe {
  return { id, label, time_sec, position: vector(pose.position), target: vector(pose.target), fov: pose.fov, easing };
}

export function useKeyframeMotion(camera: StudioCameraConfig): StudioCameraConfig {
  if (camera.keyframes.length >= 2) return { ...camera, mode: 'keyframes' };
  return { ...camera, mode: 'keyframes', keyframes: [
    keyframeFromPose(crypto.randomUUID(), 'Góc đầu', 0, getStudioPose(camera, 'start'), camera.easing),
    keyframeFromPose(crypto.randomUUID(), 'Góc cuối', camera.duration_sec, getStudioPose(camera, 'end'), camera.easing),
  ] };
}

export function appendStudioKeyframe(camera: StudioCameraConfig, pose: EditorPose): StudioCameraConfig {
  const time = camera.keyframes.length ? Math.max(...camera.keyframes.map(frame => frame.time_sec)) + 4 : 0;
  if (time > 86400 || camera.keyframes.length >= 1000) throw Error('Đã đạt giới hạn keyframe hoặc thời lượng.');
  return { ...camera, mode: 'keyframes', duration_sec: Math.max(time, camera.duration_sec), keyframes: [...camera.keyframes,
    keyframeFromPose(crypto.randomUUID(), `Góc quay ${camera.keyframes.length + 1}`, time, pose, camera.easing)] };
}

export function captureStudioKeyframe(camera: StudioCameraConfig, id: string, pose: EditorPose): StudioCameraConfig {
  return { ...camera, keyframes: camera.keyframes.map(frame => frame.id === id
    ? keyframeFromPose(frame.id, frame.label, frame.time_sec, pose, frame.easing) : frame) };
}

export function updateStudioKeyframe(camera: StudioCameraConfig, id: string, patch: Partial<Omit<CameraKeyframe, 'id'>>): StudioCameraConfig {
  return { ...camera, keyframes: camera.keyframes.map(frame => frame.id === id ? { ...frame, ...patch } : frame).sort((a, b) => a.time_sec - b.time_sec) };
}
