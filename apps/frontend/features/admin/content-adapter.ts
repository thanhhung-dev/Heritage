import { adminApi, jsonBody, queryString } from './api';
import { heritageAdminClient } from './heritages/client';
import type {
  ApiVector3,
  PublicHeritageContentOut,
  PublicHeritageOut,
  PublicInteractiveOut,
  PublicSceneDetailOut,
} from './heritages/contracts';
import type { HeritageRecord, Page } from './types';

export type PublishState = 'draft' | 'pending_review' | 'published';
export type Model3DStatus = 'ready' | 'review' | 'missing';
export type DataSourceMode = 'api' | 'mock';
export type AssetSlotStatus = 'uploaded' | 'uploading' | 'error' | 'missing' | 'optimized';

export interface MediaAssetSlot {
  key:
    | 'card_image_url'
    | 'splash_image_url'
    | 'hover_video_url'
    | 'presented_by_logo_url'
    | 'ambient_audio_url'
    | 'alt_ambient_audio_url'
    | 'transition_sfx_url'
    | 'exterior_model_url'
    | 'interior_model_url';
  label: string;
  code: string;
  required: boolean;
  kind: 'image' | 'video' | 'logo' | 'audio' | 'model';
  accept: string;
  maxSizeLabel: string;
  hint: string;
  url: string | null;
  filename: string | null;
  meta: string | null;
  status: AssetSlotStatus;
  progress?: number;
  errorMessage?: string | null;
  badges?: string[];
  worldSize?: string | null;
}

export interface HeritageAdminItem {
  id: number;
  slug: string;
  title: string;
  tagline: string;
  headline: string;
  description: string;
  region: string;
  lat: number | null;
  lng: number | null;
  map_zoom: number;
  languages: ('vi' | 'en')[];
  publish_state: PublishState;
  launch_date: string;
  updated_at: string;
  scene_count: number;
  exterior_status: Model3DStatus;
  interior_status: Model3DStatus;
  card_image_url: string | null;
  splash_image_url: string | null;
  hover_video_url: string | null;
  presented_by_logo_url: string | null;
  ambient_audio_url: string | null;
  alt_ambient_audio_url: string | null;
  transition_sfx_url: string | null;
  exterior_model_url: string | null;
  interior_model_url: string | null;
}

export interface TourSceneItem {
  id: number;
  heritage_id: number;
  sequence: number;
  code: string;
  title: string;
  description: string;
  duration_seconds: number;
  camera_mode: 'ab' | 'path';
  camera_path_url: string | null;
  instant_move: boolean;
  has_model: boolean;
  hotspot_count: number;
  audio_ready: boolean;
  transcript_cue_count: number;
  status: 'ready' | 'draft' | 'needs_camera';
  signature: string;
}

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
  mode: 'ab' | 'path';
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

export interface StudioHotspotItem {
  id: number;
  scene_id: number;
  interactive_id: number;
  title: string;
  category: 'architecture' | 'artifact' | 'history' | 'story';
  popup_text: string;
  artifact_key: string;
  pin_pos: Vector3Tuple;
  cam_pos: Vector3Tuple;
  cam_target: Vector3Tuple;
  media_url: string;
  audio_url: string;
  sort_order: number;
  visible: boolean;
  signature: string;
}

export interface TranscriptCueItem {
  id: string;
  start_sec: number;
  end_sec: number;
  speaker: string;
  text_vi: string;
  text_en: string;
}

export interface AudioTrackItem {
  id: number;
  scene_id: number;
  voice_id: number;
  narrator_name: string;
  language: 'vi' | 'en';
  audio_url: string;
  captions_url: string;
  duration_sec: number;
  volume: number;
  bubble_text: string;
  sort_order: number;
  cues: TranscriptCueItem[];
  signature: string;
}

export interface HeritageKpiSummary {
  total: number;
  published: number;
  totalScenes: number;
  modelsNeedingAttention: number;
}

export interface PublishValidationResult {
  canPublish: boolean;
  missingItems: string[];
  checklist: { id: string; label: string; done: boolean }[];
}

const STORAGE_KEY_HERITAGES = 'hg_admin_fe_heritages_v1';
const STORAGE_KEY_SCENES = 'hg_admin_fe_scenes_v1';
const STORAGE_KEY_STUDIO = 'hg_admin_fe_studio_v1';

export const REGIONS = ['Miền Bắc', 'Miền Trung', 'Miền Nam'] as const;

export const INITIAL_MOCK_HERITAGES: HeritageAdminItem[] = [
  {
    id: 1,
    slug: 'hoang-thanh-hue',
    title: 'Hoàng thành Huế',
    tagline: 'Dấu ấn kinh kỳ triều Nguyễn bên dòng sông Hương',
    headline: 'Hoàng thành Huế · Dấu ấn kinh kỳ',
    description:
      'Quần thể Di tích Cố đô Huế là trung tâm chính trị, văn hóa và kiến trúc cung đình tiêu biểu của triều Nguyễn từ thế kỷ XIX.',
    region: 'Miền Trung',
    lat: 16.4698,
    lng: 107.5793,
    map_zoom: 16,
    languages: ['vi', 'en'],
    publish_state: 'published',
    launch_date: '2026-12-01',
    updated_at: '2026-11-26T10:42:00Z',
    scene_count: 5,
    exterior_status: 'ready',
    interior_status: 'ready',
    card_image_url: 'hue-card.webp',
    splash_image_url: 'hue-splash.webp',
    hover_video_url: 'hue-hover.mp4',
    presented_by_logo_url: null,
    ambient_audio_url: 'hue-ambient.mp3',
    alt_ambient_audio_url: null,
    transition_sfx_url: 'transition-soft.wav',
    exterior_model_url: 'hue-exterior.glb',
    interior_model_url: 'hue-interior.glb',
  },
  {
    id: 2,
    slug: 'pho-co-hoi-an',
    title: 'Phố cổ Hội An',
    tagline: 'Thương cảng quốc tế cổ kính ven sông Hoài',
    headline: 'Phố cổ Hội An · Giao thương trăm năm',
    description:
      'Đô thị cổ Hội An bảo tồn gần như nguyên vẹn kiến trúc nhà gỗ truyền thống, hội quán và Chùa Cầu qua nhiều thế kỷ.',
    region: 'Miền Trung',
    lat: 15.8801,
    lng: 108.338,
    map_zoom: 16,
    languages: ['vi', 'en'],
    publish_state: 'published',
    launch_date: '2026-11-25',
    updated_at: '2026-11-25T09:15:00Z',
    scene_count: 6,
    exterior_status: 'ready',
    interior_status: 'ready',
    card_image_url: 'hoian-card.webp',
    splash_image_url: 'hoian-splash.webp',
    hover_video_url: null,
    presented_by_logo_url: null,
    ambient_audio_url: 'hoian-ambient.mp3',
    alt_ambient_audio_url: null,
    transition_sfx_url: 'transition-soft.wav',
    exterior_model_url: 'hoian-exterior.glb',
    interior_model_url: 'hoian-interior.glb',
  },
  {
    id: 3,
    slug: 'thanh-dia-my-son',
    title: 'Thánh địa Mỹ Sơn',
    tagline: 'Quần thể đền tháp Chăm Pa giữa thung lũng linh thiêng',
    headline: 'Thánh địa Mỹ Sơn · Kiến trúc gạch nung Chăm Pa',
    description:
      'Khu đền tháp Mỹ Sơn là trung tâm tôn giáo quan trọng nhất của vương quốc Chăm Pa cổ đại, được UNESCO công nhận là Di sản Văn hóa Thế giới.',
    region: 'Miền Trung',
    lat: 15.7649,
    lng: 108.1243,
    map_zoom: 15,
    languages: ['vi', 'en'],
    publish_state: 'pending_review',
    launch_date: '2026-12-10',
    updated_at: '2026-11-24T14:20:00Z',
    scene_count: 4,
    exterior_status: 'review',
    interior_status: 'ready',
    card_image_url: 'myson-card.webp',
    splash_image_url: 'myson-splash.webp',
    hover_video_url: null,
    presented_by_logo_url: null,
    ambient_audio_url: 'myson-ambient.mp3',
    alt_ambient_audio_url: null,
    transition_sfx_url: null,
    exterior_model_url: 'myson-exterior.glb',
    interior_model_url: 'myson-interior.glb',
  },
  {
    id: 4,
    slug: 'van-mieu-quoc-tu-giam',
    title: 'Văn Miếu – Quốc Tử Giám',
    tagline: 'Trường đại học đầu tiên của Việt Nam',
    headline: 'Văn Miếu – Quốc Tử Giám · Truyền thống hiếu học',
    description:
      'Quần thể di tích kiến trúc – văn hóa tiêu biểu tại Hà Nội, nơi lưu giữ 82 bia Tiến sĩ được UNESCO công nhận là Di sản Tư liệu Thế giới.',
    region: 'Miền Bắc',
    lat: 21.0276,
    lng: 105.8355,
    map_zoom: 17,
    languages: ['vi'],
    publish_state: 'draft',
    launch_date: '',
    updated_at: '2026-11-23T11:05:00Z',
    scene_count: 4,
    exterior_status: 'ready',
    interior_status: 'ready',
    card_image_url: 'vanmieu-card.webp',
    splash_image_url: 'vanmieu-splash.webp',
    hover_video_url: null,
    presented_by_logo_url: null,
    ambient_audio_url: null,
    alt_ambient_audio_url: null,
    transition_sfx_url: null,
    exterior_model_url: 'vanmieu-exterior.glb',
    interior_model_url: 'vanmieu-interior.glb',
  },
  {
    id: 5,
    slug: 'thanh-nha-ho',
    title: 'Thành nhà Hồ',
    tagline: 'Kỳ quan kiến trúc thành đá độc đáo tại Thanh Hóa',
    headline: 'Thành nhà Hồ · Dấu ấn kinh thành đá Tây Đô',
    description:
      'Kinh đô nước Đại Ngu cuối thế kỷ XIV, nổi bật với kỹ thuật ghép đá tảng nguyên khối không dùng chất kết dính.',
    region: 'Miền Bắc',
    lat: 20.0778,
    lng: 105.6047,
    map_zoom: 16,
    languages: ['vi'],
    publish_state: 'draft',
    launch_date: '',
    updated_at: '2026-11-22T08:30:00Z',
    scene_count: 3,
    exterior_status: 'missing',
    interior_status: 'ready',
    card_image_url: 'thanhnhaho-card.webp',
    splash_image_url: null,
    hover_video_url: null,
    presented_by_logo_url: null,
    ambient_audio_url: null,
    alt_ambient_audio_url: null,
    transition_sfx_url: null,
    exterior_model_url: null,
    interior_model_url: 'thanhnhaho-interior.glb',
  },
  {
    id: 6,
    slug: 'dinh-doc-lap',
    title: 'Dinh Độc Lập',
    tagline: 'Công trình kiến trúc hiện đại gắn liền lịch sử Sài Gòn',
    headline: 'Dinh Độc Lập · Di tích lịch sử quốc gia đặc biệt',
    description:
      'Hội trường Thống Nhất được kiến trúc sư Ngô Viết Thụ thiết kế theo triết lý phương Đông kết hợp phong cách hiện đại giữa lòng TP. Hồ Chí Minh.',
    region: 'Miền Nam',
    lat: 10.7769,
    lng: 106.6953,
    map_zoom: 17,
    languages: ['vi', 'en'],
    publish_state: 'draft',
    launch_date: '',
    updated_at: '2026-11-21T16:40:00Z',
    scene_count: 3,
    exterior_status: 'ready',
    interior_status: 'ready',
    card_image_url: 'dinhdoclap-card.webp',
    splash_image_url: 'dinhdoclap-splash.webp',
    hover_video_url: null,
    presented_by_logo_url: null,
    ambient_audio_url: 'dinhdoclap-ambient.mp3',
    alt_ambient_audio_url: null,
    transition_sfx_url: null,
    exterior_model_url: 'dinhdoclap-exterior.glb',
    interior_model_url: 'dinhdoclap-interior.glb',
  },
];

export const INITIAL_MOCK_SCENES: Record<number, TourSceneItem[]> = {
  1: [
    {
      id: 101,
      heritage_id: 1,
      sequence: 0,
      code: 'S1',
      title: 'Ngọ Môn — Cổng chính Hoàng thành',
      description: 'Toàn cảnh Ngọ Môn năm cửa với Lầu Ngũ Phụng lợp ngói hoàng lưu ly và hồ Thái Dịch phía trước.',
      duration_seconds: 32,
      camera_mode: 'ab',
      camera_path_url: 'scenes/hue-s1-camera.json',
      instant_move: false,
      has_model: true,
      hotspot_count: 3,
      audio_ready: true,
      transcript_cue_count: 5,
      status: 'ready',
      signature: 'sig-101',
    },
    {
      id: 102,
      heritage_id: 1,
      sequence: 1,
      code: 'S2',
      title: 'Cầu Trung Đạo & Sân Đại Triều Nghi',
      description: 'Dẫn người xem băng qua cầu Trung Đạo tiến vào không gian tổ chức các nghi lễ lớn của triều đình.',
      duration_seconds: 28,
      camera_mode: 'path',
      camera_path_url: 'scenes/hue-s2-camera.json',
      instant_move: false,
      has_model: true,
      hotspot_count: 2,
      audio_ready: true,
      transcript_cue_count: 4,
      status: 'ready',
      signature: 'sig-102',
    },
    {
      id: 103,
      heritage_id: 1,
      sequence: 2,
      code: 'S3',
      title: 'Điện Thái Hòa — Ngai vàng triều Nguyễn',
      description: 'Khám phá kiến trúc trùng thiềm điệp ốc, hệ thống cột gỗ lim sơn son thếp vàng và ngai vàng hoàng đế.',
      duration_seconds: 40,
      camera_mode: 'path',
      camera_path_url: 'scenes/hue-s3-camera.json',
      instant_move: false,
      has_model: true,
      hotspot_count: 4,
      audio_ready: true,
      transcript_cue_count: 6,
      status: 'ready',
      signature: 'sig-103',
    },
    {
      id: 104,
      heritage_id: 1,
      sequence: 3,
      code: 'S4',
      title: 'Thế Tổ Miếu & Cửu Đỉnh',
      description: 'Giới thiệu chín chiếc đỉnh đồng biểu tượng quyền lực và sự trường tồn của triều Nguyễn.',
      duration_seconds: 35,
      camera_mode: 'ab',
      camera_path_url: null,
      instant_move: false,
      has_model: true,
      hotspot_count: 2,
      audio_ready: false,
      transcript_cue_count: 0,
      status: 'needs_camera',
      signature: 'sig-104',
    },
    {
      id: 105,
      heritage_id: 1,
      sequence: 4,
      code: 'S5',
      title: 'Tự do khám phá toàn cảnh Kinh thành',
      description: 'Chế độ Explore Area cho phép người xem tự di chuyển và quan sát tổng thể kiến trúc.',
      duration_seconds: 45,
      camera_mode: 'ab',
      camera_path_url: null,
      instant_move: true,
      has_model: false,
      hotspot_count: 0,
      audio_ready: false,
      transcript_cue_count: 0,
      status: 'draft',
      signature: 'sig-105',
    },
  ],
};

export interface StudioSceneBundle {
  camera: StudioCameraConfig;
  environment: StudioEnvironmentConfig;
  exploreArea: StudioExploreAreaConfig;
  hotspots: StudioHotspotItem[];
  audioTracks: AudioTrackItem[];
}

export function createDefaultStudioBundle(sceneId: number): StudioSceneBundle {
  return {
    camera: {
      mode: 'ab',
      duration_sec: 12,
      easing: 'easeInOut',
      fov: 45,
      start_pos: { x: 0.01, y: 2.42, z: -6.67 },
      start_target: { x: 0.02, y: 0.14, z: 0.32 },
      end_pos: { x: 3.15, y: 3.8, z: -3.2 },
      end_target: { x: 0.0, y: 1.2, z: 0.5 },
      loop: false,
      keyframes: [
        {
          id: 'kf-1',
          label: 'Điểm mở đầu (A)',
          time_sec: 0,
          position: { x: 0.01, y: 2.42, z: -6.67 },
          target: { x: 0.02, y: 0.14, z: 0.32 },
          fov: 45,
          easing: 'easeInOut',
        },
        {
          id: 'kf-2',
          label: 'Cận cảnh mái ngói',
          time_sec: 5.5,
          position: { x: 1.8, y: 4.1, z: -4.4 },
          target: { x: 0.1, y: 2.2, z: 0.4 },
          fov: 40,
          easing: 'smoothstep',
        },
        {
          id: 'kf-3',
          label: 'Điểm kết thúc (B)',
          time_sec: 12,
          position: { x: 3.15, y: 3.8, z: -3.2 },
          target: { x: 0.0, y: 1.2, z: 0.5 },
          fov: 48,
          easing: 'easeInOut',
        },
      ],
    },
    environment: {
      sky_preset: 'morning_hue',
      hdri_url: 'env/hue-morning-2k.hdr',
      sun_elevation: 38,
      sun_azimuth: 142,
      exposure: 1.05,
      ambient_intensity: 0.65,
      fog_enabled: true,
      fog_color: '#f2ece1',
      fog_near: 28,
      fog_far: 160,
    },
    exploreArea: {
      enabled: true,
      mode: 'orbit',
      min_bounds: { x: -18, y: 0.8, z: -22 },
      max_bounds: { x: 18, y: 14, z: 22 },
      spawn_pos: { x: 0, y: 2.4, z: -8.5 },
      spawn_target: { x: 0, y: 1.6, z: 0 },
      min_distance: 2.5,
      max_distance: 32,
      max_polar_deg: 82,
      collision_enabled: true,
    },
    hotspots: [
      {
        id: 1,
        scene_id: sceneId,
        interactive_id: 1,
        title: 'Lầu Ngũ Phụng',
        category: 'architecture',
        popup_text:
          'Phần lầu phía trên đài Ngọ Môn gồm hai tầng mái lợp ngói lưu ly vàng ở giữa và xanh ở hai bên cánh.',
        artifact_key: 'lau-ngu-phung',
        pin_pos: { x: 0.2, y: 4.5, z: 0.8 },
        cam_pos: { x: 1.2, y: 5.2, z: -4.1 },
        cam_target: { x: 0.2, y: 4.4, z: 0.8 },
        media_url: 'hotspots/lau-ngu-phung.webp',
        audio_url: 'hotspots/lau-ngu-phung-vi.mp3',
        sort_order: 1,
        visible: true,
        signature: 'hs-1',
      },
      {
        id: 2,
        scene_id: sceneId,
        interactive_id: 1,
        title: 'Cửa Chính Giữa (Ngọ Môn)',
        category: 'history',
        popup_text:
          'Lối đi chính giữa chỉ dành riêng cho nhà vua ngự giá trong các dịp đại lễ triều đình.',
        artifact_key: 'cua-chinh-ngo-mon',
        pin_pos: { x: 0.0, y: 1.8, z: 1.1 },
        cam_pos: { x: 0.0, y: 2.1, z: -3.2 },
        cam_target: { x: 0.0, y: 1.7, z: 1.1 },
        media_url: 'hotspots/cua-chinh.webp',
        audio_url: '',
        sort_order: 2,
        visible: true,
        signature: 'hs-2',
      },
    ],
    audioTracks: [
      {
        id: 1,
        scene_id: sceneId,
        voice_id: 1,
        narrator_name: 'Giọng đọc Miền Trung (Nữ)',
        language: 'vi',
        audio_url: 'audio/hue-s1-vi.mp3',
        captions_url: 'captions/hue-s1-vi.vtt',
        duration_sec: 32,
        volume: 85,
        bubble_text: 'Chào mừng bạn đến với Ngọ Môn — cổng chính uy nghi của Hoàng thành Huế.',
        sort_order: 0,
        signature: 'aud-1',
        cues: [
          {
            id: 'cue-1',
            start_sec: 0,
            end_sec: 7.5,
            speaker: 'Thuyết minh',
            text_vi: 'Chào mừng bạn đến với Ngọ Môn — cổng chính phía Nam của Hoàng thành Huế.',
            text_en: 'Welcome to Ngo Mon, the grand southern main gate of the Hue Imperial City.',
          },
          {
            id: 'cue-2',
            start_sec: 7.5,
            end_sec: 16.2,
            speaker: 'Thuyết minh',
            text_vi: 'Công trình được xây dựng năm 1833 dưới triều vua Minh Mạng với đài đá hình chữ U.',
            text_en: 'Built in 1833 under Emperor Minh Mang with a distinctive U-shaped stone platform.',
          },
          {
            id: 'cue-3',
            start_sec: 16.2,
            end_sec: 25.0,
            speaker: 'Thuyết minh',
            text_vi: 'Phía trên là Lầu Ngũ Phụng rực rỡ sắc ngói lưu ly vàng và xanh lục.',
            text_en: 'Above rises the Five-Phoenix Pavilion adorned with golden and emerald glazed tiles.',
          },
          {
            id: 'cue-4',
            start_sec: 25.0,
            end_sec: 32.0,
            speaker: 'Thuyết minh',
            text_vi: 'Hãy chọn các điểm nhấn trên mô hình 3D để khám phá thêm câu chuyện lịch sử.',
            text_en: 'Select the interactive hotspots on the 3D model to explore deeper historical stories.',
          },
        ],
      },
    ],
  };
}

// ---------------- Pure testable helpers ----------------

export function slugifyVietnamese(input: string): string {
  return input
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'd')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 120);
}

export function formatShortDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso || '—';
  const dd = String(date.getDate()).padStart(2, '0');
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const yyyy = date.getFullYear();
  return `${dd}/${mm}/${yyyy}`;
}

export function formatVttTime(seconds: number): string {
  const clamped = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
  const mins = Math.floor(clamped / 60);
  const secs = Math.floor(clamped % 60);
  const tenths = Math.floor((clamped - Math.floor(clamped)) * 10);
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${tenths}`;
}

export function computeHeritageKpis(items: HeritageAdminItem[]): HeritageKpiSummary {
  return {
    total: items.length,
    published: items.filter(item => item.publish_state === 'published').length,
    totalScenes: items.reduce((sum, item) => sum + item.scene_count, 0),
    modelsNeedingAttention: items.filter(
      item => item.exterior_status !== 'ready' || item.interior_status !== 'ready'
    ).length,
  };
}

export function filterHeritages(
  items: HeritageAdminItem[],
  filters: {
    status: 'all' | PublishState;
    search: string;
    region: string;
    model3d: 'all' | 'ready' | 'attention';
  }
): HeritageAdminItem[] {
  const query = filters.search.trim().toLowerCase();
  return items.filter(item => {
    if (filters.status !== 'all' && item.publish_state !== filters.status) return false;
    if (filters.region && filters.region !== 'all' && item.region !== filters.region) return false;
    if (filters.model3d === 'ready' && (item.exterior_status !== 'ready' || item.interior_status !== 'ready')) {
      return false;
    }
    if (filters.model3d === 'attention' && item.exterior_status === 'ready' && item.interior_status === 'ready') {
      return false;
    }
    if (query) {
      const hay = `${item.title} ${item.slug} ${item.region} ${item.tagline}`.toLowerCase();
      if (!hay.includes(query)) return false;
    }
    return true;
  });
}

export function validateHeritageForPublish(item: HeritageAdminItem): PublishValidationResult {
  const hasBasicInfo = Boolean(
    item.title.trim() && item.slug.trim() && item.headline.trim() && item.description.trim()
  );
  const hasLocation = Boolean(item.region.trim() && item.lat !== null && item.lng !== null);
  const hasLanguages = item.languages.length > 0;
  const hasRequiredMedia = Boolean(
    item.card_image_url && item.splash_image_url && item.exterior_model_url && item.interior_model_url
  );
  const hasLaunchDate = Boolean(item.launch_date.trim());

  const missingItems: string[] = [];
  if (!hasBasicInfo) missingItems.push('Thiếu tiêu đề, headline hoặc mô tả');
  if (!hasLocation) missingItems.push('Thiếu vùng miền hoặc tọa độ');
  if (!hasLanguages) missingItems.push('Chưa chọn ngôn ngữ');
  if (!item.card_image_url) missingItems.push('Thiếu ảnh bìa (CardImage)');
  if (!item.splash_image_url) missingItems.push('Thiếu ảnh mở đầu (SplashImage)');
  if (!item.exterior_model_url) missingItems.push('Thiếu Exterior GLB');
  if (!item.interior_model_url) missingItems.push('Thiếu Interior GLB');
  if (!hasLaunchDate) missingItems.push('Thiếu ngày ra mắt');

  return {
    canPublish: missingItems.length === 0,
    missingItems,
    checklist: [
      { id: 'basic', label: 'Tiêu đề, headline, mô tả và vị trí hợp lệ', done: hasBasicInfo && hasLocation },
      { id: 'lang', label: 'Ngôn ngữ đã chọn', done: hasLanguages },
      { id: 'media', label: 'Ảnh bìa, splash và 2 mô hình GLB', done: hasRequiredMedia },
      { id: 'launch', label: 'Ngày ra mắt đã đặt', done: hasLaunchDate },
    ],
  };
}

export function buildMediaAssetSlots(item: HeritageAdminItem): MediaAssetSlot[] {
  const fileFromUrl = (url: string | null) => {
    if (!url) return null;
    const parts = url.split('/');
    return parts[parts.length - 1] || url;
  };
  return [
    {
      key: 'card_image_url',
      label: 'Ảnh thẻ · CardImage',
      code: 'CardImage',
      required: true,
      kind: 'image',
      accept: 'image/jpeg,image/png,image/webp',
      maxSizeLabel: 'JPG / PNG / WebP · Tối đa 10 MB',
      hint: 'Kéo thả để thay thế · JPG / PNG / WebP · Tối đa 10 MB',
      url: item.card_image_url,
      filename: fileFromUrl(item.card_image_url),
      meta: item.card_image_url ? 'WebP · 1.8 MB · 1200 × 800 px' : null,
      status: item.card_image_url ? 'uploaded' : 'missing',
    },
    {
      key: 'splash_image_url',
      label: 'Ảnh mở đầu · SplashImage',
      code: 'SplashImage',
      required: true,
      kind: 'image',
      accept: 'image/jpeg,image/png,image/webp',
      maxSizeLabel: 'JPG / PNG / WebP · Tối đa 10 MB',
      hint: 'Kéo thả để thay thế · JPG / PNG / WebP · Tối đa 10 MB',
      url: item.splash_image_url,
      filename: fileFromUrl(item.splash_image_url),
      meta: item.splash_image_url ? 'WebP · 3.2 MB · 1920 × 1080 px' : null,
      status: item.splash_image_url ? 'uploaded' : 'missing',
    },
    {
      key: 'hover_video_url',
      label: 'Video khi di chuột · HoverVideo',
      code: 'HoverVideo',
      required: false,
      kind: 'video',
      accept: 'video/mp4,video/webm',
      maxSizeLabel: 'MP4 / WebM · Tối đa 50 MB · 8 giây, không tiếng',
      hint: 'Kéo thả video để thay thế sau khi tải xong.',
      url: item.hover_video_url,
      filename: fileFromUrl(item.hover_video_url),
      meta: item.hover_video_url ? 'MP4 · 8 giây · Không tiếng' : null,
      status: item.hover_video_url ? 'uploaded' : 'missing',
    },
    {
      key: 'presented_by_logo_url',
      label: 'Logo đơn vị đồng hành · PresentedbyLogo',
      code: 'PresentedbyLogo',
      required: false,
      kind: 'logo',
      accept: 'image/svg+xml,image/png',
      maxSizeLabel: 'SVG / PNG nền trong suốt · Tối đa 2 MB',
      hint: 'Kéo thả SVG / PNG nền trong suốt · Tối đa 2 MB',
      url: item.presented_by_logo_url,
      filename: fileFromUrl(item.presented_by_logo_url),
      meta: item.presented_by_logo_url ? 'SVG / PNG · Nền trong suốt' : null,
      status: item.presented_by_logo_url ? 'uploaded' : 'missing',
    },
    {
      key: 'ambient_audio_url',
      label: 'Âm thanh nền · AmbientAudio',
      code: 'AmbientAudio',
      required: false,
      kind: 'audio',
      accept: 'audio/mpeg,audio/wav,audio/ogg',
      maxSizeLabel: 'MP3 / WAV / OGG · Tối đa 20 MB',
      hint: 'Kéo thả để thay · MP3 / WAV / OGG · Tối đa 20 MB',
      url: item.ambient_audio_url,
      filename: fileFromUrl(item.ambient_audio_url),
      meta: item.ambient_audio_url ? 'MP3 · 4.2 MB · 02:40 · 192 kbps' : null,
      status: item.ambient_audio_url ? 'uploaded' : 'missing',
    },
    {
      key: 'alt_ambient_audio_url',
      label: 'Âm thanh nền thay thế · AltAmbientAudio',
      code: 'AltAmbientAudio',
      required: false,
      kind: 'audio',
      accept: 'audio/mpeg,audio/wav,audio/ogg',
      maxSizeLabel: 'MP3 / WAV / OGG · Tối đa 20 MB',
      hint: 'Kéo thả để thay · MP3 / WAV / OGG · Tối đa 20 MB',
      url: item.alt_ambient_audio_url,
      filename: fileFromUrl(item.alt_ambient_audio_url),
      meta: item.alt_ambient_audio_url ? 'MP3 · Âm thanh dự phòng' : null,
      status: item.alt_ambient_audio_url ? 'uploaded' : 'missing',
    },
    {
      key: 'transition_sfx_url',
      label: 'Hiệu ứng chuyển cảnh · TransitionSFX',
      code: 'TransitionSFX',
      required: false,
      kind: 'audio',
      accept: 'audio/mpeg,audio/wav,audio/ogg',
      maxSizeLabel: 'MP3 / WAV / OGG · Tối đa 5 MB',
      hint: 'Kéo thả để thay · MP3 / WAV / OGG · Tối đa 5 MB',
      url: item.transition_sfx_url,
      filename: fileFromUrl(item.transition_sfx_url),
      meta: item.transition_sfx_url ? 'WAV · 420 KB · 00:03 · 48 kHz' : null,
      status: item.transition_sfx_url ? 'uploaded' : 'missing',
    },
    {
      key: 'exterior_model_url',
      label: 'Mô hình ngoại thất · ExteriorGLB',
      code: 'ExteriorGLB',
      required: true,
      kind: 'model',
      accept: '.glb,.gltf',
      maxSizeLabel: 'GLB · Tối đa 100 MB · Tỷ lệ 1 đơn vị = 1 mét',
      hint: 'Kéo thả GLB · Tối đa 100 MB · Tỷ lệ 1 đơn vị = 1 mét',
      url: item.exterior_model_url,
      filename: fileFromUrl(item.exterior_model_url),
      meta: item.exterior_model_url ? 'GLB · 18.6 MB · 246k tam giác' : null,
      status: item.exterior_model_url ? 'optimized' : 'missing',
      badges: item.exterior_model_url ? ['Draco', 'KTX2'] : [],
      worldSize: item.exterior_model_url ? '120 × 80 × 35 m' : null,
    },
    {
      key: 'interior_model_url',
      label: 'Mô hình nội thất · InteriorGLB',
      code: 'InteriorGLB',
      required: true,
      kind: 'model',
      accept: '.glb,.gltf',
      maxSizeLabel: 'GLB · Tối đa 100 MB · Draco / KTX2 được khuyến nghị',
      hint: 'Kích thước thế giới sẽ được đọc từ mô hình sau khi tải lên.',
      url: item.interior_model_url,
      filename: fileFromUrl(item.interior_model_url),
      meta: item.interior_model_url ? 'GLB · 14.2 MB · 180k tam giác' : null,
      status: item.interior_model_url ? 'optimized' : 'missing',
      badges: item.interior_model_url ? ['Draco', 'KTX2'] : [],
      worldSize: item.interior_model_url ? '64 × 42 × 18 m' : null,
    },
  ];
}

export function reorderScenesList<T extends { sequence: number }>(
  scenes: T[],
  fromIndex: number,
  toIndex: number
): T[] {
  if (fromIndex < 0 || toIndex < 0 || fromIndex >= scenes.length || toIndex >= scenes.length || fromIndex === toIndex) {
    return scenes;
  }
  const next = [...scenes];
  const [moved] = next.splice(fromIndex, 1);
  next.splice(toIndex, 0, moved);
  return next.map((item, idx) => ({ ...item, sequence: idx }));
}

// ---------------- LocalStorage fallback helpers ----------------

function readLocal<T>(key: string, fallback: T): T {
  if (typeof window === 'undefined') return fallback;
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function writeLocal<T>(key: string, value: T): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // ignore quota errors in fallback mode
  }
}

function toVec3(val: ApiVector3 | null | undefined, fallback: Vector3Tuple): Vector3Tuple {
  if (!val) return fallback;
  if (Array.isArray(val) && val.length >= 3) {
    return {
      x: Number(val[0]) || 0,
      y: Number(val[1]) || 0,
      z: Number(val[2]) || 0,
    };
  }
  if (typeof val === 'object' && 'x' in val) {
    return {
      x: Number(val.x) || 0,
      y: Number(val.y) || 0,
      z: Number(val.z) || 0,
    };
  }
  return fallback;
}

export function parseVttToCues(vttText: string): TranscriptCueItem[] {
  const blocks = vttText
    .replace(/\r\n/g, '\n')
    .split(/\n\s*\n/)
    .map(b => b.trim())
    .filter(b => b && !b.startsWith('WEBVTT') && !b.startsWith('NOTE'));

  const parseTimestamp = (raw: string): number => {
    const clean = raw.trim().split(/\s+/)[0] ?? '00:00.000';
    const parts = clean.split(':');
    if (parts.length === 3) {
      return Number(parts[0]) * 3600 + Number(parts[1]) * 60 + Number(parts[2]);
    }
    if (parts.length === 2) {
      return Number(parts[0]) * 60 + Number(parts[1]);
    }
    return Number(clean) || 0;
  };

  const cues: TranscriptCueItem[] = [];
  blocks.forEach((block, index) => {
    const lines = block.split('\n').map(l => l.trim()).filter(Boolean);
    const arrowIdx = lines.findIndex(l => l.includes('-->'));
    if (arrowIdx === -1) return;
    const [startStr, endStr] = lines[arrowIdx].split('-->');
    const textLines = lines.slice(arrowIdx + 1);
    const startSec = Number(parseTimestamp(startStr ?? '0').toFixed(1));
    const endSec = Number(parseTimestamp(endStr ?? '0').toFixed(1));
    cues.push({
      id: `cue-${index + 1}`,
      start_sec: startSec,
      end_sec: Math.max(startSec + 0.5, endSec),
      speaker: 'Thuyết minh',
      text_vi: textLines.join(' ') || `Cue ${index + 1}`,
      text_en: '',
    });
  });
  return cues;
}

function mapApiHeritage(row: HeritageRecord): HeritageAdminItem {
  const publishState: PublishState =
    row.publish_state === 'published'
      ? 'published'
      : row.publish_state === 'pending_review'
        ? 'pending_review'
        : 'draft';
  return {
    id: row.id,
    slug: row.slug,
    title: row.title,
    tagline: row.tagline ?? '',
    headline: row.title,
    description: row.description ?? '',
    region: row.region ?? 'Miền Trung',
    lat: row.lat,
    lng: row.lng,
    map_zoom: 16,
    languages: ['vi', 'en'],
    publish_state: publishState,
    launch_date: publishState === 'published' ? row.updated_at.slice(0, 10) : '',
    updated_at: row.updated_at,
    scene_count: 0,
    exterior_status: row.exterior_model_url ? 'ready' : 'missing',
    interior_status: row.interior_model_url ? 'ready' : 'missing',
    card_image_url: row.card_image_url,
    splash_image_url: row.splash_image_url,
    hover_video_url: null,
    presented_by_logo_url: null,
    ambient_audio_url: row.ambient_audio_url,
    alt_ambient_audio_url: null,
    transition_sfx_url: null,
    exterior_model_url: row.exterior_model_url,
    interior_model_url: row.interior_model_url,
  };
}

function mapPublicHeritage(row: PublicHeritageOut): HeritageAdminItem {
  const publishState: PublishState =
    row.publish_state === 'published'
      ? 'published'
      : row.publish_state === 'pending_review'
        ? 'pending_review'
        : 'draft';
  const exteriorUrl = row.exterior_model_url ?? row.metaverse_model_url;
  const langs: ('vi' | 'en')[] = [];
  if (row.language1?.code?.toLowerCase().startsWith('en') || row.language2?.code?.toLowerCase().startsWith('en')) {
    langs.push('vi', 'en');
  } else {
    langs.push('vi');
  }
  return {
    id: row.id,
    slug: row.slug,
    title: row.title,
    tagline: row.tagline ?? '',
    headline: row.headline ?? row.title,
    description: row.description ?? '',
    region: row.region ?? 'Miền Trung',
    lat: row.lat,
    lng: row.lng,
    map_zoom: row.map_zoom ?? 16,
    languages: langs,
    publish_state: publishState,
    launch_date: row.launch_date ?? row.publish_date ?? '',
    updated_at: row.updated_at ?? row.publish_date ?? '2026-12-01T00:00:00Z',
    scene_count: 0,
    exterior_status: exteriorUrl ? 'ready' : 'missing',
    interior_status: row.interior_model_url ? 'ready' : 'missing',
    card_image_url: row.card_image_url,
    splash_image_url: row.splash_image_url,
    hover_video_url: row.hover_video_url,
    presented_by_logo_url: row.presented_by_logo_url,
    ambient_audio_url: row.ambient_audio_url,
    alt_ambient_audio_url: row.ambient_audio_alt_url,
    transition_sfx_url: row.transition_sfx_url,
    exterior_model_url: exteriorUrl,
    interior_model_url: row.interior_model_url,
  };
}

function extractInteractives(detail?: PublicSceneDetailOut | null): PublicInteractiveOut[] {
  if (!detail?.interactive) return [];
  return Array.isArray(detail.interactive) ? detail.interactive : [detail.interactive];
}

function mapDetailToTourScene(
  heritageId: number,
  row: { id: number; sequence: number; title: string; description: string | null },
  detail?: PublicSceneDetailOut,
  heritageHasModel = false,
): TourSceneItem {
  const interactives = extractInteractives(detail);
  const hotspotCount = interactives.reduce((sum, item) => sum + (item.highlights?.length ?? 0), 0);
  const clips = detail?.voice_clips ?? [];
  const audioReady = clips.some(c => Boolean(c.audio_url));
  const camera = detail?.camera;
  const hasCameraPose = Boolean(camera?.path_url || camera?.start_position);
  const hasModel = heritageHasModel || (detail?.models?.length ?? 0) > 0;
  return {
    id: row.id,
    heritage_id: heritageId,
    sequence: row.sequence,
    code: row.sequence < 0 ? 'Overview' : `S${row.sequence + 1}`,
    title: row.title,
    description: row.description ?? detail?.description ?? '',
    duration_seconds: 30,
    camera_mode: camera?.path_url ? 'path' : 'ab',
    camera_path_url: camera?.path_url ?? null,
    instant_move: camera?.instant_move ?? false,
    has_model: hasModel || hasCameraPose,
    hotspot_count: hotspotCount,
    audio_ready: audioReady,
    transcript_cue_count: clips.filter(c => Boolean(c.captions_url)).length,
    status: hasCameraPose ? 'ready' : 'needs_camera',
    signature: `scene-${row.id}-seq-${row.sequence}`,
  };
}

// ---------------- Unified Adapter API (connected to live dev-api + BE write slots) ----------------

export async function listHeritages(q = ''): Promise<{ items: HeritageAdminItem[]; source: DataSourceMode }> {
  try {
    const page = await adminApi<Page<HeritageRecord>>('/heritages' + queryString({ q }));
    return { items: page.items.map(mapApiHeritage), source: 'api' };
  } catch {
    try {
      const publicRows = await heritageAdminClient.listPublicHeritages();
      const localDrafts = readLocal<HeritageAdminItem[]>(`${STORAGE_KEY_HERITAGES}_drafts`, []);
      const mapped = publicRows.map(row => {
        const override = localDrafts.find(d => d.id === row.id);
        return override ?? mapPublicHeritage(row);
      });
      const localCreated = localDrafts.filter(d => !publicRows.some(r => r.id === d.id));
      const combined = [...localCreated, ...mapped];
      const normalizedQuery = q.trim().toLowerCase();
      const filtered = normalizedQuery
        ? combined.filter(item => `${item.title} ${item.slug} ${item.region}`.toLowerCase().includes(normalizedQuery))
        : combined;
      return { items: filtered, source: 'api' };
    } catch {
      const local = readLocal<HeritageAdminItem[]>(STORAGE_KEY_HERITAGES, INITIAL_MOCK_HERITAGES);
      return { items: local, source: 'mock' };
    }
  }
}

export async function saveHeritageItem(
  payload: Omit<HeritageAdminItem, 'id' | 'updated_at' | 'scene_count'> & { id?: number; updated_at?: string }
): Promise<{ item: HeritageAdminItem; source: DataSourceMode }> {
  const isNew = !payload.id;
  try {
    const writeBody = {
      title: payload.title,
      slug: payload.slug,
      tagline: payload.tagline || null,
      headline: payload.headline || null,
      description: payload.description || null,
      region: payload.region || null,
      lat: payload.lat,
      lng: payload.lng,
      map_zoom: payload.map_zoom,
      launch_date: payload.launch_date || null,
      publish_state: payload.publish_state,
      card_image_url: payload.card_image_url,
      splash_image_url: payload.splash_image_url,
      hover_video_url: payload.hover_video_url,
      presented_by_logo_url: payload.presented_by_logo_url,
      ambient_audio_url: payload.ambient_audio_url,
      ambient_audio_alt_url: payload.alt_ambient_audio_url,
      transition_sfx_url: payload.transition_sfx_url,
      exterior_model_url: payload.exterior_model_url,
      interior_model_url: payload.interior_model_url,
      ...(isNew ? {} : { expected_updated_at: payload.updated_at }),
    };
    const saved = isNew
      ? await heritageAdminClient.createHeritage(writeBody)
      : await heritageAdminClient.updateHeritage(payload.id!, writeBody);
    return { item: mapPublicHeritage(saved), source: 'api' };
  } catch {
    const drafts = readLocal<HeritageAdminItem[]>(`${STORAGE_KEY_HERITAGES}_drafts`, []);
    const now = new Date().toISOString();
    const nextId = isNew
      ? Math.max(1000, ...drafts.map(d => d.id)) + 1
      : payload.id!;
    const savedLocal: HeritageAdminItem = {
      ...payload,
      id: nextId,
      scene_count: 0,
      updated_at: now,
      exterior_status: payload.exterior_model_url ? 'ready' : 'missing',
      interior_status: payload.interior_model_url ? 'ready' : 'missing',
    };
    const updatedDrafts = isNew
      ? [savedLocal, ...drafts]
      : [savedLocal, ...drafts.filter(d => d.id !== nextId)];
    writeLocal(`${STORAGE_KEY_HERITAGES}_drafts`, updatedDrafts);
    return { item: savedLocal, source: 'mock' };
  }
}

export async function deleteHeritageItem(item: HeritageAdminItem): Promise<{ source: DataSourceMode }> {
  try {
    await heritageAdminClient.deleteHeritage(item.id, item.updated_at);
    return { source: 'api' };
  } catch {
    const drafts = readLocal<HeritageAdminItem[]>(`${STORAGE_KEY_HERITAGES}_drafts`, []);
    writeLocal(
      `${STORAGE_KEY_HERITAGES}_drafts`,
      drafts.filter(h => h.id !== item.id),
    );
    const list = readLocal<HeritageAdminItem[]>(STORAGE_KEY_HERITAGES, INITIAL_MOCK_HERITAGES);
    writeLocal(
      STORAGE_KEY_HERITAGES,
      list.filter(h => h.id !== item.id),
    );
    return { source: 'mock' };
  }
}

export async function publishHeritageItem(
  item: HeritageAdminItem,
  nextState: PublishState
): Promise<{ item: HeritageAdminItem; source: DataSourceMode }> {
  try {
    const saved = await heritageAdminClient.publishHeritage(item.id, nextState, item.updated_at);
    return { item: mapPublicHeritage(saved), source: 'api' };
  } catch {
    const drafts = readLocal<HeritageAdminItem[]>(`${STORAGE_KEY_HERITAGES}_drafts`, []);
    const now = new Date().toISOString();
    const nextItem: HeritageAdminItem = { ...item, publish_state: nextState, updated_at: now };
    writeLocal(`${STORAGE_KEY_HERITAGES}_drafts`, [nextItem, ...drafts.filter(d => d.id !== item.id)]);
    return { item: nextItem, source: 'mock' };
  }
}

export async function listTourScenes(
  heritageId: number,
  heritageSlug?: string,
): Promise<{ items: TourSceneItem[]; source: DataSourceMode }> {
  let content: PublicHeritageContentOut | null = null;
  try {
    let slug = heritageSlug;
    if (!slug) {
      const publicList = await heritageAdminClient.listPublicHeritages();
      slug = publicList.find(h => h.id === heritageId)?.slug;
    }
    if (slug) {
      content = await heritageAdminClient.getHeritageContent(slug);
    }
  } catch {
    content = null;
  }

  const detailById = new Map<number, PublicSceneDetailOut>();
  if (content) {
    if (content.overview) detailById.set(content.overview.id, content.overview);
    for (const s of content.scenes) detailById.set(s.id, s);
  }
  const heritageHasModel = Boolean(
    content?.heritage.exterior_model_url ||
    content?.heritage.interior_model_url ||
    content?.heritage.metaverse_model_url,
  );

  try {
    const sceneList = await heritageAdminClient.listScenes(heritageId);
    const items = sceneList.items
      .filter(row => row.sequence >= 0)
      .map(row => mapDetailToTourScene(heritageId, row, detailById.get(row.id), heritageHasModel));
    return { items, source: 'api' };
  } catch {
    if (content) {
      const items = content.scenes
        .filter(s => s.sequence >= 0)
        .map(s =>
          mapDetailToTourScene(
            heritageId,
            { id: s.id, sequence: s.sequence, title: s.title, description: s.description },
            s,
            heritageHasModel,
          ),
        );
      return { items, source: 'api' };
    }
    const map = readLocal<Record<number, TourSceneItem[]>>(STORAGE_KEY_SCENES, INITIAL_MOCK_SCENES);
    if (map[heritageId]) return { items: map[heritageId], source: 'mock' };
    return { items: INITIAL_MOCK_SCENES[1], source: 'mock' };
  }
}

export async function saveTourScene(
  heritageId: number,
  scene: Partial<TourSceneItem> & { title: string }
): Promise<{ items: TourSceneItem[]; source: DataSourceMode }> {
  const isNew = !scene.id;
  try {
    if (isNew) {
      await heritageAdminClient.createScene(heritageId, {
        title: scene.title.trim(),
        description: scene.description ?? null,
      });
    } else {
      await heritageAdminClient.updateScene(heritageId, scene.id!, {
        title: scene.title.trim(),
        description: scene.description ?? null,
      });
    }
    return listTourScenes(heritageId);
  } catch {
    const map = readLocal<Record<number, TourSceneItem[]>>(STORAGE_KEY_SCENES, INITIAL_MOCK_SCENES);
    const current = map[heritageId] ?? (await listTourScenes(heritageId)).items;
    let next: TourSceneItem[];
    if (isNew) {
      const nextId = current.reduce((m, s) => Math.max(m, s.id), heritageId * 100) + 1;
      next = [
        ...current,
        {
          id: nextId,
          heritage_id: heritageId,
          sequence: current.length,
          code: `S${current.length + 1}`,
          title: scene.title,
          description: scene.description ?? '',
          duration_seconds: scene.duration_seconds ?? 30,
          camera_mode: scene.camera_mode ?? 'ab',
          camera_path_url: scene.camera_path_url ?? null,
          instant_move: Boolean(scene.instant_move),
          has_model: scene.has_model ?? true,
          hotspot_count: 0,
          audio_ready: false,
          transcript_cue_count: 0,
          status: 'draft',
          signature: `sig-${nextId}`,
        },
      ];
    } else {
      next = current.map(item => (item.id === scene.id ? { ...item, ...scene } : item));
    }
    writeLocal(STORAGE_KEY_SCENES, { ...map, [heritageId]: next });
    return { items: next, source: 'mock' };
  }
}

export async function reorderTourScenes(
  heritageId: number,
  orderedScenes: TourSceneItem[],
  expectedSceneIds?: number[],
): Promise<{ items: TourSceneItem[]; source: DataSourceMode }> {
  const normalized = orderedScenes.map((s, idx) => ({ ...s, sequence: idx, code: `S${idx + 1}` }));
  try {
    const currentServerIds =
      expectedSceneIds ??
      (await heritageAdminClient.listScenes(heritageId)).items
        .filter(s => s.sequence >= 0)
        .map(s => s.id);
    await heritageAdminClient.reorderScenes(heritageId, {
      scene_ids: normalized.map(s => s.id),
      expected_scene_ids: currentServerIds,
    });
    return listTourScenes(heritageId);
  } catch {
    const map = readLocal<Record<number, TourSceneItem[]>>(STORAGE_KEY_SCENES, INITIAL_MOCK_SCENES);
    writeLocal(STORAGE_KEY_SCENES, { ...map, [heritageId]: normalized });
    return { items: normalized, source: 'mock' };
  }
}

export async function deleteTourScene(
  heritageId: number,
  scene: TourSceneItem
): Promise<{ items: TourSceneItem[]; source: DataSourceMode }> {
  try {
    await heritageAdminClient.deleteScene(heritageId, scene.id);
    return listTourScenes(heritageId);
  } catch {
    const map = readLocal<Record<number, TourSceneItem[]>>(STORAGE_KEY_SCENES, INITIAL_MOCK_SCENES);
    const current = map[heritageId] ?? [];
    const next = current
      .filter(s => s.id !== scene.id)
      .map((s, idx) => ({ ...s, sequence: idx, code: `S${idx + 1}` }));
    writeLocal(STORAGE_KEY_SCENES, { ...map, [heritageId]: next });
    return { items: next, source: 'mock' };
  }
}

export async function loadStudioSceneBundle(
  sceneId: number
): Promise<{
  scene: TourSceneItem;
  heritage: HeritageAdminItem;
  bundle: StudioSceneBundle;
  source: DataSourceMode;
}> {
  const savedBundles = readLocal<Record<number, StudioSceneBundle>>(STORAGE_KEY_STUDIO, {});
  const baseBundle = savedBundles[sceneId] ?? createDefaultStudioBundle(sceneId);

  try {
    const [config3d, publicHeritages, adminHighlights] = await Promise.all([
      heritageAdminClient.getScene3dConfig(sceneId).catch(() => null),
      heritageAdminClient.listPublicHeritages(),
      heritageAdminClient.listHighlights(sceneId).catch(() => []),
    ]);

    let matchedHeritage: PublicHeritageOut | undefined;
    let matchedContent: PublicHeritageContentOut | null = null;
    let matchedSceneDetail: PublicSceneDetailOut | undefined;

    if (config3d) {
      matchedHeritage = publicHeritages.find(h => h.id === config3d.heritage_id);
      if (matchedHeritage) {
        matchedContent = await heritageAdminClient.getHeritageContent(matchedHeritage.slug).catch(() => null);
        matchedSceneDetail = matchedContent?.scenes.find(s => s.id === sceneId) ??
          (matchedContent?.overview?.id === sceneId ? matchedContent.overview : undefined);
      }
    } else {
      for (const h of publicHeritages) {
        const content = await heritageAdminClient.getHeritageContent(h.slug).catch(() => null);
        const found = content?.scenes.find(s => s.id === sceneId) ??
          (content?.overview?.id === sceneId ? content.overview : undefined);
        if (found) {
          matchedHeritage = h;
          matchedContent = content;
          matchedSceneDetail = found;
          break;
        }
      }
    }

    if (matchedHeritage) {
      const heritageItem = mapPublicHeritage(matchedHeritage);
      const camSource = config3d?.camera ?? matchedSceneDetail?.camera ?? null;
      const cameraConfig: StudioCameraConfig = {
        ...baseBundle.camera,
        mode: camSource?.path_url ? 'path' : 'ab',
        start_pos: toVec3(camSource?.start_position, baseBundle.camera.start_pos),
        start_target: toVec3(camSource?.start_target, baseBundle.camera.start_target),
        end_pos: toVec3(camSource?.zoom_position, baseBundle.camera.end_pos),
        end_target: toVec3(camSource?.zoom_target, baseBundle.camera.end_target),
      };

      const skySource = config3d?.sky ?? matchedSceneDetail?.sky ?? null;
      const environmentConfig: StudioEnvironmentConfig = skySource
        ? {
            ...baseBundle.environment,
            sun_elevation: skySource.elevation ?? baseBundle.environment.sun_elevation,
            sun_azimuth: skySource.azimuth ?? baseBundle.environment.sun_azimuth,
            exposure: skySource.exposure ?? baseBundle.environment.exposure,
          }
        : baseBundle.environment;

      const interactives = extractInteractives(matchedSceneDetail);
      const highlightKeyById = new Map(adminHighlights.map(item => [item.id, item.artifact_key]));
      const mappedHotspots: StudioHotspotItem[] = [];
      for (const inter of interactives) {
        for (const hs of inter.highlights ?? []) {
          mappedHotspots.push({
            id: hs.id,
            scene_id: sceneId,
            interactive_id: inter.id,
            title: hs.popup_title || `Hotspot ${hs.id}`,
            category: 'architecture',
            popup_text: hs.popup_text || '',
            artifact_key: highlightKeyById.get(hs.id) ?? `hotspot-${hs.id}`,
            pin_pos: toVec3(hs.lens_pos, { x: 0, y: 1.5, z: 0 }),
            cam_pos: toVec3(hs.cam_pos, { x: 1.5, y: 2.5, z: -3.5 }),
            cam_target: toVec3(hs.cam_target, { x: 0, y: 1.5, z: 0 }),
            media_url: hs.media_url ?? '',
            audio_url: hs.audio_url ?? '',
            sort_order: hs.sort_order ?? mappedHotspots.length + 1,
            visible: true,
            signature: `hs-${hs.id}`,
          });
        }
      }

      const mappedAudioTracks: AudioTrackItem[] = [];
      for (const clip of matchedSceneDetail?.voice_clips ?? []) {
        const vttText = clip.captions_url ? await heritageAdminClient.fetchVttText(clip.captions_url) : null;
        const parsedCues = vttText ? parseVttToCues(vttText) : [];
        const maxEnd = parsedCues.reduce((m, c) => Math.max(m, c.end_sec), 30);
        mappedAudioTracks.push({
          id: clip.id,
          scene_id: sceneId,
          voice_id: clip.voice?.id ?? 1,
          narrator_name: clip.voice?.name ? `${clip.voice.name} · ${clip.voice.title ?? 'VI'}` : `Track ${clip.id}`,
          language: 'vi',
          audio_url: clip.audio_url ?? '',
          captions_url: clip.captions_url ?? '',
          duration_sec: Math.ceil(maxEnd),
          volume: 85,
          bubble_text: clip.bubble_text ?? '',
          sort_order: clip.sort_order,
          cues: parsedCues.length ? parsedCues : baseBundle.audio_tracks[0]?.cues ?? [],
          signature: `vc-${clip.id}`,
        });
      }

      const sceneRow = matchedSceneDetail
        ? mapDetailToTourScene(
            matchedHeritage.id,
            {
              id: matchedSceneDetail.id,
              sequence: matchedSceneDetail.sequence,
              title: matchedSceneDetail.title,
              description: matchedSceneDetail.description,
            },
            matchedSceneDetail,
            Boolean(matchedHeritage.exterior_model_url || matchedHeritage.metaverse_model_url || (config3d?.models.length ?? 0) > 0),
          )
        : {
            ...INITIAL_MOCK_SCENES[1][0],
            id: sceneId,
            heritage_id: matchedHeritage.id,
          };

      return {
        scene: sceneRow,
        heritage: heritageItem,
        bundle: {
          ...baseBundle,
          camera: cameraConfig,
          environment: environmentConfig,
          hotspots: mappedHotspots.length ? mappedHotspots : baseBundle.hotspots,
          audio_tracks: mappedAudioTracks.length ? mappedAudioTracks : baseBundle.audio_tracks,
        },
        source: 'api',
      };
    }
  } catch {
    // Fall back to local draft workspace below when API is unreachable
  }

  const heritages = readLocal<HeritageAdminItem[]>(STORAGE_KEY_HERITAGES, INITIAL_MOCK_HERITAGES);
  const scenesMap = readLocal<Record<number, TourSceneItem[]>>(STORAGE_KEY_SCENES, INITIAL_MOCK_SCENES);
  for (const [hid, list] of Object.entries(scenesMap)) {
    const found = list.find(s => s.id === sceneId);
    if (found) {
      const heritage = heritages.find(h => h.id === Number(hid)) ?? heritages[0];
      return { scene: found, heritage, bundle: baseBundle, source: 'mock' };
    }
  }
  const fallbackHeritage = heritages[0] ?? INITIAL_MOCK_HERITAGES[0];
  const fallbackScene: TourSceneItem = {
    ...INITIAL_MOCK_SCENES[1][0],
    id: sceneId,
    heritage_id: fallbackHeritage.id,
  };
  return { scene: fallbackScene, heritage: fallbackHeritage, bundle: baseBundle, source: 'mock' };
}

export async function saveStudioSceneBundle(
  sceneId: number,
  bundle: StudioSceneBundle,
  options?: { instantMove?: boolean; cameraPathUrl?: string | null; skyPresetId?: number | null },
): Promise<{ source: DataSourceMode; warning?: string }> {
  const savedBundles = readLocal<Record<number, StudioSceneBundle>>(STORAGE_KEY_STUDIO, {});
  writeLocal(STORAGE_KEY_STUDIO, { ...savedBundles, [sceneId]: bundle });

  try {
    const startPos: [number, number, number] = [
      bundle.camera.start_pos.x,
      bundle.camera.start_pos.y,
      bundle.camera.start_pos.z,
    ];
    const startTarget: [number, number, number] = [
      bundle.camera.start_target.x,
      bundle.camera.start_target.y,
      bundle.camera.start_target.z,
    ];
    const endPos: [number, number, number] = [
      bundle.camera.end_pos.x,
      bundle.camera.end_pos.y,
      bundle.camera.end_pos.z,
    ];
    const endTarget: [number, number, number] = [
      bundle.camera.end_target.x,
      bundle.camera.end_target.y,
      bundle.camera.end_target.z,
    ];

    await heritageAdminClient.saveScene3dConfig(sceneId, {
      camera: {
        start_position: startPos,
        start_target: startTarget,
        zoom_position: endPos,
        zoom_target: endTarget,
        path_url: options?.cameraPathUrl ?? null,
        instant_move: options?.instantMove ?? false,
      },
      sky_preset_id: options?.skyPresetId ?? null,
    });
    return { source: 'api' };
  } catch (error) {
    return {
      source: 'mock',
      warning: error instanceof Error ? error.message : 'Saved locally; 3d-config API update did not complete.',
    };
  }
}
