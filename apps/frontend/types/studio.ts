export interface Vector3Tuple {
  x: number;
  y: number;
  z: number;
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
}

