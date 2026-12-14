import type { StudioCameraConfig, StudioEnvironmentConfig, StudioExploreAreaConfig } from './studio';
export interface HeritageLanguage {
  code: string;
  name: string;
}

export interface HeritageVoice {
  id: number;
  name: string;
  title: string | null;
  bio: string | null;
  headshot_url: string | null;
  intro_video_url: string | null;
}

export interface HeritageModelAsset {
  id: number;
  file_url: string;
  format: string;
  lod_level: number;
  compression: string | null;
  file_size_bytes: number | null;
}

export interface HeritageSkyPreset {
  id: number;
  name: string;
  turbidity: number | null;
  rayleigh: number | null;
  elevation: number | null;
  azimuth: number | null;
  exposure: number | null;
  /**
   * Các tham số tán xạ bổ sung của shader Sky, lưu trong bảng `sky_preset`
   * (API trả về dạng camelCase; thiếu thì dùng mặc định của three.js).
   * `mieDirectionalG` bị đánh vần sai (`mieDirctionalG`) trong dữ liệu nguồn
   * nên bộ nạp dữ liệu phải chấp nhận cả hai khoá.
   */
  mieCoefficient?: number | null;
  mieDirectionalG?: number | null;
  /** Mây — `Sky` của three r186 dựng được trực tiếp từ hai tham số này. */
  cloudCoverage?: number | null;
  cloudDensity?: number | null;
  /** Sao đêm: shader riêng của bản gốc, chưa dựng lại — giữ để dành. */
  stars?: number | null;
  /**
   * Mật độ sương mù (`FogExp2`). Bản gốc để ở `threeJS_sets.fog_density` chứ
   * không nằm trong preset; thiếu thì không dựng sương mù.
   */
  fogDensity?: number | null;
  light_settings: Record<string, unknown> | null;
}

export interface HeritageCamera {
  node_name: string | null;
  start_position: number[] | Record<string, number> | null;
  start_target: number[] | Record<string, number> | null;
  zoom_position: number[] | Record<string, number> | null;
  zoom_target: number[] | Record<string, number> | null;
  /**
   * GLB **chỉ chứa camera + animation clip** (không mesh), thường vài chục KB.
   *
   * Có URL này thì quỹ đạo camera của cảnh do clip quyết định và được seek theo
   * thời gian audio — thay cho cặp preset A/B. Optional để fixture cũ vẫn hợp lệ.
   */
  path_url?: string | null;
  instant_move: boolean;
}

export interface HeritageVoiceClip {
  id: number;
  video_url: string | null;
  audio_url: string | null;
  captions_url?: string | null;
  captions_vtt?: string | null;
  bubble_text: string | null;
  sort_order: number;
  voice: HeritageVoice;
}

export interface HeritageMediaItem {
  id: number;
  type: string;
  title: string | null;
  caption: string | null;
  asset_url: string;
  thumb_url: string | null;
  credit: string | null;
  sort_order: number;
}

export interface GuideStory {
  id: string;
  label: string;
  question: string;
  source_ids: string[];
}

export interface HeritageInteractiveHighlight {
  id: number;
  popup_title: string | null;
  popup_text: string | null;
  guide_stories?: GuideStory[];
  /** Thumbnail từ tour nguồn; API backend hiện chưa trả trường này. */
  thumb_url?: string | null;
  media_url: string | null;
  /** Metadata popup từ tour nguồn; optional để tương thích API backend cũ. */
  media_type?: string | null;
  media_alt?: string | null;
  media_credit?: string | null;
  captions_url?: string | null;
  audio_url?: string | null;
  cam_pos: number[] | Record<string, number> | null;
  cam_target: number[] | Record<string, number> | null;
  lens_pos: number[] | Record<string, number> | null;
  lens_rot: number[] | Record<string, number> | null;
  lens_scale: number[] | Record<string, number> | null;
  /** Tên node/mesh 3D trong GLB (dùng cho Metaverse click trực tiếp lên cổ vật). */
  mesh_name?: string | null;
  sort_order: number;
}


export interface ExploreArea {
  center: number[];
  extents: number[];
  rotation: number[];
}

export interface HeritageInteractive {
  id: number;
  mode: string;
  cam_pos: number[] | Record<string, number> | null;
  cam_target: number[] | Record<string, number> | null;
  explore_area: ExploreArea | string | null;
  explore_title?: string | null;
  explore_description?: string | null;
  highlights: HeritageInteractiveHighlight[];
}

export interface HeritageSceneHighlight {
  id: number;
  model_url: string;
  position: number[] | Record<string, number>;
  rotation: number[] | Record<string, number>;
  scale: number[] | Record<string, number>;
  animation_type: string | null;
  /** Authored narration interval; older payloads omit these fields. */
  start_seconds?: number;
  end_seconds?: number | null;
}


export interface HeritageWater {
  position: [number, number, number];
  size: [number, number];
  color?: string;
  effect?: "fft";
  waves?: number;
  foam?: number;
  unitScale?: number;
  seaState?: "river" | "storm";
  quality?: "economy" | "balanced";
}

export interface HeritageScene {
  studio?: { camera: StudioCameraConfig | null; environment: StudioEnvironmentConfig | null; exploreArea: StudioExploreAreaConfig | null } | null;
  id: number;
  slug: string;
  title: string;
  description: string | null;
  guide_stories?: GuideStory[];
  sequence: number;
  /** Track phụ (ví dụ nội thất/ban đêm); thiếu URL thì im lặng. */
  use_ambient_audio_alt?: boolean;
  /** Chọn `heritage.interior_model_url` thay cho file thế giới mặc định. */
  use_interior_model?: boolean;
  sky: HeritageSkyPreset | null;
  /** Missing/null disables water; coordinates are in the scene model's world. */
  water?: HeritageWater | null;
  camera: HeritageCamera;
  voice_clips: HeritageVoiceClip[];
  models: HeritageModelAsset[];
  media: HeritageMediaItem[];
  interactive: HeritageInteractive[];
  highlights: HeritageSceneHighlight[];
}


export type ExperienceType = "story" | "metaverse";

export interface MetaverseConfig {
  spawn: {
    position: [number, number, number];
    target: [number, number, number];
  } | null;
  highlights: HeritageInteractiveHighlight[];
}

export interface HeritageSummary {
  id: number;
  slug: string;
  title: string;
  experience_type?: ExperienceType;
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
  ambient_audio_url?: string | null;
  ambient_audio_alt_url?: string | null;
  transition_sfx_url?: string | null;
  exterior_model_url?: string | null;
  interior_model_url?: string | null;
  metaverse_model_url?: string | null;
  metaverse_config?: MetaverseConfig | null;
  community_made: boolean;
  presented_by_logo_url: string | null;
  display_map: boolean;
  splash_image_url: string | null;
  card_image_url: string | null;
  language1: HeritageLanguage | null;
  language2: HeritageLanguage | null;
  voices: HeritageVoice[];
  voice_length: number;
}


export interface HeritagePayload {
  heritage: HeritageSummary;
  overview: HeritageScene | null;
  scenes: HeritageScene[];
}
