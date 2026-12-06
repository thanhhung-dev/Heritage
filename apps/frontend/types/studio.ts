export interface Vector3Tuple {
  x: number;
  y: number;
  z: number;
}

export interface StudioNarrative {
  title: string;
  description: string;
  use_interior_model: boolean;
  use_ambient_audio_alt: boolean;
}

export interface StudioStoryScene extends Omit<StudioNarrative, 'description'> {
  description: string | null;
  id: number;
  heritage_id: number;
  sequence: number;
  instant_move: boolean;
  camera_path_url: string | null;
  duration_sec: number;
  camera_mode: StudioCameraConfig['mode'];
  keyframe_count: number;
  model_url: string | null;
}

export interface StudioStoryboard { heritage_id: number; title: string; scenes: StudioStoryScene[] }
export interface StudioAssetPage {
  bucket: string;
  prefix: string;
  folders: { name: string; prefix: string }[];
  files: { key: string; name: string; size_bytes: number }[];
  next_cursor: string | null;
}

export type StudioModelPurpose = 'world' | 'camera_path';
export interface StudioAssetInspection {
  key: string;
  size_bytes: number;
  mesh_count: number;
  camera_count: number;
  animations: { name: string; duration_sec: number | null; animated_camera: boolean }[];
  camera_path_eligible: boolean;
  duration_sec: number | null;
  clip_name: string | null;
}
export interface StudioPreflight {
  scene_id: number;
  signature: string;
  ready: boolean;
  model_source: 'scene' | 'exterior' | 'interior' | 'missing';
  model_url: string | null;
  issues: { field: 'model' | 'camera' | 'story' | 'environment' | 'explore'; code: string; message: string }[];
}

export interface CameraKeyframe {
  id: string;
  label: string;
  time_sec: number;
  position: Vector3Tuple;
  target: Vector3Tuple;
  fov: number;
  easing: 'linear' | 'easeInOut' | 'smoothstep';
}

export interface StudioCameraConfig {
  mode: 'ab' | 'path' | 'keyframes';
  start_up?: Vector3Tuple;
  end_up?: Vector3Tuple;
  start_fov?: number | null;
  end_fov?: number | null;
  duration_sec: number;
  easing: 'linear' | 'easeInOut' | 'smoothstep';
  fov: number;
  start_pos: Vector3Tuple;
  start_target: Vector3Tuple;
  end_pos: Vector3Tuple;
  end_target: Vector3Tuple;
  loop: boolean;
  keyframes: CameraKeyframe[];
}

export interface StudioEnvironmentConfig {
  sky_preset: 'morning_hue' | 'golden_hour' | 'overcast_mist' | 'night_lantern' | 'custom_hdri';
  hdri_url: string;
  sun_elevation: number;
  sun_azimuth: number;
  exposure: number;
  ambient_intensity: number;
  fog_enabled: boolean;
  fog_color: string;
  fog_near: number;
  fog_far: number;
  turbidity?: number | null;
  rayleigh?: number | null;
  cloud_coverage?: number | null;
  cloud_density?: number | null;
}

export interface StudioExploreAreaConfig {
  enabled: boolean;
  mode: 'orbit' | 'walk' | 'guided_bounds';
  min_bounds: Vector3Tuple;
  max_bounds: Vector3Tuple;
  spawn_pos: Vector3Tuple;
  spawn_target: Vector3Tuple;
  min_distance: number;
  max_distance: number;
  max_polar_deg: number;
  collision_enabled: boolean;
  rotation_y_deg?: number | null;
  title?: string | null;
  description?: string | null;
}

