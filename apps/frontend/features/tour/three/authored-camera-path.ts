import * as THREE from 'three';
import type { StudioCameraConfig, CameraKeyframe } from '@/types/studio';
import type { CameraPath } from './camera-path';

export function cameraEasing(t: number, easing: CameraKeyframe['easing']): number {
  if (easing === 'smoothstep') return t * t * (3 - 2 * t);
  if (easing === 'easeInOut') return t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2;
  return t;
}

/** Absolute-time sampling keeps pause, backwards seek and scene re-entry deterministic. */
export function createAuthoredCameraPath(config: StudioCameraConfig | null | undefined): CameraPath | null {
  if (!config || !['ab','keyframes'].includes(config.mode) || !Number.isFinite(config.duration_sec) || config.duration_sec <= 0) return null;
  const source: CameraKeyframe[] = config.mode === 'keyframes' && config.keyframes.length >= 2 ? config.keyframes : [
    { id:'start', label:'Start', time_sec:0, position:config.start_pos, target:config.start_target, fov:config.start_fov ?? config.fov, easing:config.easing },
    { id:'end', label:'End', time_sec:config.duration_sec, position:config.end_pos, target:config.end_target, fov:config.end_fov ?? config.fov, easing:config.easing },
  ];
  if (source.some((frame, index) => ![frame.time_sec,frame.position.x,frame.position.y,frame.position.z,
    frame.target.x,frame.target.y,frame.target.z,frame.fov].every(Number.isFinite) || frame.time_sec < 0 ||
    frame.time_sec > config.duration_sec || frame.fov <= 0 || frame.fov >= 180 ||
    (index > 0 && source[index-1].time_sec >= frame.time_sec))) return null;
  const frames = source.map(frame => ({ ...frame, position:new THREE.Vector3(frame.position.x,frame.position.y,frame.position.z),
    target:new THREE.Vector3(frame.target.x,frame.target.y,frame.target.z) }));
  const toUp = (value:StudioCameraConfig['start_up']) => value ? new THREE.Vector3(value.x,value.y,value.z).normalize() : new THREE.Vector3(0,1,0);
  const startUp=toUp(config.start_up),endUp=toUp(config.end_up);
  const pose = { up:new THREE.Vector3(), position:new THREE.Vector3(), target:new THREE.Vector3(), fov:config.fov };
  return {
    url:'authored-studio-camera', duration:config.duration_sec, clipName:'Studio keyframes', cameraName:'Studio camera',
    targetSource:() => 'node', dispose:() => {},
    sample(seconds) {
      const clock = Number.isFinite(seconds) ? Math.max(0,seconds) : 0;
      const time = config.loop ? clock % config.duration_sec : Math.min(clock,config.duration_sec);
      let index = 0;
      while (index + 1 < frames.length && frames[index+1].time_sec <= time) index++;
      const left = frames[index], right = frames[Math.min(index+1,frames.length-1)];
      const raw = right.time_sec === left.time_sec ? 0 : THREE.MathUtils.clamp((time-left.time_sec)/(right.time_sec-left.time_sec),0,1);
      const k = cameraEasing(raw,left.easing);
      pose.position.lerpVectors(left.position,right.position,k);
      pose.target.lerpVectors(left.target,right.target,k);
      pose.fov = THREE.MathUtils.lerp(left.fov,right.fov,k);
      pose.up.lerpVectors(startUp,endUp,config.mode==='ab'?cameraEasing(time/config.duration_sec,config.easing):0);
      if(pose.up.lengthSq()<1e-12)pose.up.copy(startUp);else pose.up.normalize();
      return pose;
    },
  };
}
