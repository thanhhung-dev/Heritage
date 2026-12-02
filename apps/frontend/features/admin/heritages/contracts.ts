export interface Vector3Object {
  x: number;
  y: number;
  z: number;
}

export type ApiVector3 = [number, number, number] | Vector3Object;

export interface PublicLanguageOut {
  code: string;
  name: string;
}

export interface PublicVoiceOut {
  id: number;
  name: string;
  title: string | null;
  bio: string | null;
  headshot_url: string | null;
  intro_video_url: string | null;
}

export interface PublicVoiceClipOut {
  id: number;
  video_url: string | null;
  audio_url: string | null;
  captions_url: string | null;
  bubble_text: string | null;
  sort_order: number;
  voice: PublicVoiceOut | null;
}

export interface PublicCameraOut {
  node_name: string | null;
  start_position: ApiVector3 | null;
  start_target: ApiVector3 | null;
  zoom_position: ApiVector3 | null;
  zoom_target: ApiVector3 | null;
  path_url: string | null;
  instant_move: boolean;
}

export interface PublicSkyPresetOut {
  id: number;
  name: string;
  turbidity: number | null;
  rayleigh: number | null;
  mieCoefficient?: number | null;
  mieDirectionalG?: number | null;
  elevation: number | null;
  azimuth: number | null;
  exposure: number | null;
  cloudCoverage?: number | null;
  cloudDensity?: number | null;
  stars: number | null;
  light_settings: Record<string, unknown> | null;
}

export interface PublicModelAssetOut {
  id: number;
  file_url: string;
  format: string;
  lod_level: number;
  compression: string | null;
  file_size_bytes: number | null;
}

export interface PublicMediaItemOut {
  id: number;
  type: string;
  title: string | null;
  caption: string | null;
  asset_url: string;
  thumb_url: string | null;
  credit: string | null;
  sort_order: number;
}

export interface PublicGuideStoryOut {
  id: string;
  label: string;
  question: string;
  source_ids: string[];
}

export interface PublicInteractiveHighlightOut {
  id: number;
  popup_title: string | null;
  popup_text: string | null;
  guide_stories?: PublicGuideStoryOut[];
  media_url: string | null;
  audio_url: string | null;
  cam_pos: ApiVector3 | null;
  cam_target: ApiVector3 | null;
  lens_pos: ApiVector3 | null;
  lens_rot: ApiVector3 | null;
  lens_scale: ApiVector3 | null;
  sort_order: number;
}

export interface PublicInteractiveOut {
  id: number;
  mode: string;
  cam_pos: ApiVector3 | null;
  cam_target: ApiVector3 | null;
  explore_area: Record<string, unknown> | unknown[] | null;
  explore_title: string | null;
  explore_description: string | null;
  highlights: PublicInteractiveHighlightOut[];
}

export interface PublicSceneDetailOut {
  id: number;
  slug?: string | null;
  title: string;
  description: string | null;
  sequence: number;
  guide_stories?: PublicGuideStoryOut[];
  use_ambient_audio_alt: boolean;
  use_interior_model: boolean;
  sky: PublicSkyPresetOut | null;
  camera: PublicCameraOut | null;
  voice_clips: PublicVoiceClipOut[];
  models: PublicModelAssetOut[];
  media: PublicMediaItemOut[];
  interactive: PublicInteractiveOut[] | PublicInteractiveOut | null;
  highlights?: unknown[];
}

export interface PublicHeritageOut {
  id: number;
  slug: string;
  title: string;
  experience_type: 'story' | 'metaverse';
  tagline: string | null;
  description: string | null;
  region: string | null;
  lat: number | null;
  lng: number | null;
  duration_seconds: number | null;
  launch_date: string | null;
  publish_state: string;
  publish_date: string | null;
  headline: string | null;
  map_zoom: number | null;
  hover_video_url: string | null;
  community_made: boolean;
  presented_by_logo_url: string | null;
  display_map: boolean;
  splash_image_url: string | null;
  card_image_url: string | null;
  ambient_audio_url: string | null;
  ambient_audio_alt_url: string | null;
  transition_sfx_url: string | null;
  exterior_model_url: string | null;
  interior_model_url: string | null;
  metaverse_model_url: string | null;
  metaverse_config: Record<string, unknown> | null;
  language1: PublicLanguageOut | null;
  language2: PublicLanguageOut | null;
  voices: PublicVoiceOut[];
  voice_length?: number | null;
  updated_at?: string | null;
}

export interface PublicHeritageContentOut {
  heritage: PublicHeritageOut;
  overview: PublicSceneDetailOut | null;
  scenes: PublicSceneDetailOut[];
}

export type AdminHeritageOut = Omit<PublicHeritageOut, 'voices'> & {
  voices?: PublicVoiceOut[];
  scene_count: number;
  updated_at: string | null;
};

/** Live Admin Scene contracts (/api/admin/heritages/{heritage_id}/scenes) */
export interface AdminSceneOut {
  id: number;
  heritage_id: number;
  sequence: number;
  title: string;
  description: string | null;
}

export interface AdminSceneList {
  items: AdminSceneOut[];
  next_after_sequence: number | null;
}

export interface AdminSceneCreate {
  title: string;
  description?: string | null;
  sequence?: number | null;
}

export interface AdminSceneUpdate {
  use_interior_model?: boolean;
  use_ambient_audio_alt?: boolean;
  title?: string;
  description?: string | null;
}

export interface AdminSceneOrder {
  scene_ids: number[];
  expected_scene_ids: number[];
}

/** Live Admin 3D Configuration (/api/admin/scenes/{scene_id}/3d-config) */
export interface AdminCameraConfig {
  node_name?: string | null;
  start_position?: ApiVector3 | null;
  start_target?: ApiVector3 | null;
  zoom_position?: ApiVector3 | null;
  zoom_target?: ApiVector3 | null;
  path_url?: string | null;
  instant_move?: boolean;
}

export interface AdminSceneConfigUpdate {
  camera: AdminCameraConfig;
  sky_preset_id?: number | null;
  model_asset_ids?: number[] | null;
}

export interface AdminSceneConfigOut {
  scene_id: number;
  heritage_id: number;
  camera: PublicCameraOut;
  sky_preset_id: number | null;
  sky: PublicSkyPresetOut | null;
  models: PublicModelAssetOut[];
}

/** Live Admin Interactive Highlights (/api/admin/interactive-highlights) */
export interface AdminInteractiveHighlightOut {
  id: number;
  interactive_id: number;
  popup_title: string | null;
  artifact_key: string | null;
}

export interface AdminPassageLinkOut {
  highlight_id: number;
  passage_id: string;
  content_hash: string;
  object_key: string;
  bucket: string;
}

/** Future Backend Write Contracts (ready for FastAPI CRUD endpoints) */
export interface AdminHeritageWritePayload {
  slug: string;
  title: string;
  experience_type?: 'story' | 'metaverse';
  tagline?: string | null;
  headline?: string | null;
  description?: string | null;
  region?: string | null;
  lat?: number | null;
  lng?: number | null;
  map_zoom?: number | null;
  launch_date?: string | null;
  publish_state?: 'draft' | 'pending_review' | 'published';
  card_image_url?: string | null;
  splash_image_url?: string | null;
  hover_video_url?: string | null;
  presented_by_logo_url?: string | null;
  ambient_audio_url?: string | null;
  ambient_audio_alt_url?: string | null;
  transition_sfx_url?: string | null;
  exterior_model_url?: string | null;
  interior_model_url?: string | null;
  expected_updated_at?: string | null;
  language1_id?: number | null;
  language2_id?: number | null;
}

export interface AdminVoiceClipWritePayload {
  voice_id: number;
  audio_url: string | null;
  captions_url: string | null;
  bubble_text: string | null;
  sort_order: number;
  vtt_content?: string;
}
