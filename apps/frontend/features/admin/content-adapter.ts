import { adminApi, jsonBody, queryString } from './api';
import type { HeritageRecord, Page, SceneRecord } from './types';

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

function mapApiScene(row: SceneRecord): TourSceneItem {
  return {
    id: row.id,
    heritage_id: row.heritage_id,
    sequence: row.sequence,
    code: `S${row.sequence + 1}`,
    title: row.title,
    description: row.description ?? '',
    duration_seconds: 30,
    camera_mode: row.camera_path_url ? 'path' : 'ab',
    camera_path_url: row.camera_path_url,
    instant_move: row.instant_move,
    has_model: true,
    hotspot_count: 0,
    audio_ready: false,
    transcript_cue_count: 0,
    status: row.camera_path_url ? 'ready' : 'needs_camera',
    signature: row.signature,
  };
}

// ---------------- Unified Adapter API (swap/connect BE here) ----------------

export async function listHeritages(q = ''): Promise<{ items: HeritageAdminItem[]; source: DataSourceMode }> {
  try {
    const page = await adminApi<Page<HeritageRecord>>('/heritages' + queryString({ q }));
    return { items: page.items.map(mapApiHeritage), source: 'api' };
  } catch {
    const local = readLocal<HeritageAdminItem[]>(STORAGE_KEY_HERITAGES, INITIAL_MOCK_HERITAGES);
    return { items: local, source: 'mock' };
  }
}

export async function saveHeritageItem(
  payload: Omit<HeritageAdminItem, 'id' | 'updated_at' | 'scene_count'> & { id?: number; updated_at?: string }
): Promise<{ item: HeritageAdminItem; source: DataSourceMode }> {
  const isNew = !payload.id;
  try {
    const apiBody = {
      title: payload.title,
      slug: payload.slug,
      tagline: payload.tagline || null,
      description: payload.description || null,
      region: payload.region || null,
      lat: payload.lat,
      lng: payload.lng,
      card_image_url: payload.card_image_url,
      splash_image_url: payload.splash_image_url,
      exterior_model_url: payload.exterior_model_url,
      interior_model_url: payload.interior_model_url,
      ambient_audio_url: payload.ambient_audio_url,
      ...(isNew ? {} : { expected_updated_at: payload.updated_at }),
    };
    const saved = await adminApi<HeritageRecord>(isNew ? '/heritages' : `/heritages/${payload.id}`, {
      method: isNew ? 'POST' : 'PATCH',
      ...jsonBody(apiBody),
    });
    return { item: mapApiHeritage(saved), source: 'api' };
  } catch {
    const list = readLocal<HeritageAdminItem[]>(STORAGE_KEY_HERITAGES, INITIAL_MOCK_HERITAGES);
    const now = new Date().toISOString();
    if (isNew) {
      const nextId = list.reduce((max, h) => Math.max(max, h.id), 0) + 1;
      const created: HeritageAdminItem = {
        ...payload,
        id: nextId,
        scene_count: 0,
        updated_at: now,
        exterior_status: payload.exterior_model_url ? 'ready' : 'missing',
        interior_status: payload.interior_model_url ? 'ready' : 'missing',
      };
      writeLocal(STORAGE_KEY_HERITAGES, [created, ...list]);
      return { item: created, source: 'mock' };
    }
    const updatedList = list.map(item =>
      item.id === payload.id
        ? {
            ...item,
            ...payload,
            id: item.id,
            updated_at: now,
            exterior_status: payload.exterior_model_url ? ('ready' as const) : ('missing' as const),
            interior_status: payload.interior_model_url ? ('ready' as const) : ('missing' as const),
          }
        : item
    );
    writeLocal(STORAGE_KEY_HERITAGES, updatedList);
    const found = updatedList.find(h => h.id === payload.id) ?? list[0];
    return { item: found, source: 'mock' };
  }
}

export async function deleteHeritageItem(item: HeritageAdminItem): Promise<{ source: DataSourceMode }> {
  try {
    await adminApi(`/heritages/${item.id}`, {
      method: 'DELETE',
      ...jsonBody({ expected_updated_at: item.updated_at }),
    });
    return { source: 'api' };
  } catch {
    const list = readLocal<HeritageAdminItem[]>(STORAGE_KEY_HERITAGES, INITIAL_MOCK_HERITAGES);
    writeLocal(
      STORAGE_KEY_HERITAGES,
      list.filter(h => h.id !== item.id)
    );
    return { source: 'mock' };
  }
}

export async function publishHeritageItem(
  item: HeritageAdminItem,
  nextState: PublishState
): Promise<{ item: HeritageAdminItem; source: DataSourceMode }> {
  try {
    await adminApi(`/heritages/${item.id}/publish`, {
      method: 'POST',
      ...jsonBody({ expected_updated_at: item.updated_at, publish_state: nextState }),
    });
    return { item: { ...item, publish_state: nextState, updated_at: new Date().toISOString() }, source: 'api' };
  } catch {
    const list = readLocal<HeritageAdminItem[]>(STORAGE_KEY_HERITAGES, INITIAL_MOCK_HERITAGES);
    const now = new Date().toISOString();
    const updatedList = list.map(h => (h.id === item.id ? { ...h, publish_state: nextState, updated_at: now } : h));
    writeLocal(STORAGE_KEY_HERITAGES, updatedList);
    return { item: { ...item, publish_state: nextState, updated_at: now }, source: 'mock' };
  }
}

export async function listTourScenes(heritageId: number): Promise<{ items: TourSceneItem[]; source: DataSourceMode }> {
  try {
    const rows = await adminApi<SceneRecord[]>(`/heritages/${heritageId}/scenes`);
    return { items: rows.map(mapApiScene), source: 'api' };
  } catch {
    const map = readLocal<Record<number, TourSceneItem[]>>(STORAGE_KEY_SCENES, INITIAL_MOCK_SCENES);
    if (map[heritageId]) return { items: map[heritageId], source: 'mock' };
    const defaultScenes: TourSceneItem[] = [
      {
        id: heritageId * 100 + 1,
        heritage_id: heritageId,
        sequence: 0,
        code: 'S1',
        title: 'Phân cảnh mở đầu — Toàn cảnh di sản',
        description: 'Góc nhìn tổng quan giới thiệu kiến trúc và bối cảnh lịch sử.',
        duration_seconds: 30,
        camera_mode: 'ab',
        camera_path_url: null,
        instant_move: false,
        has_model: true,
        hotspot_count: 1,
        audio_ready: false,
        transcript_cue_count: 0,
        status: 'needs_camera',
        signature: `sig-${heritageId}-1`,
      },
    ];
    return { items: defaultScenes, source: 'mock' };
  }
}

export async function saveTourScene(
  heritageId: number,
  scene: Partial<TourSceneItem> & { title: string }
): Promise<{ items: TourSceneItem[]; source: DataSourceMode }> {
  const isNew = !scene.id;
  try {
    await adminApi(isNew ? `/heritages/${heritageId}/scenes` : `/scenes/${scene.id}`, {
      method: isNew ? 'POST' : 'PATCH',
      ...jsonBody(
        isNew
          ? { title: scene.title, description: scene.description ?? '', instant_move: Boolean(scene.instant_move) }
          : {
              title: scene.title,
              description: scene.description ?? '',
              instant_move: Boolean(scene.instant_move),
              expected_signature: scene.signature ?? '',
            }
      ),
    });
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
  orderedScenes: TourSceneItem[]
): Promise<{ items: TourSceneItem[]; source: DataSourceMode }> {
  const normalized = orderedScenes.map((s, idx) => ({ ...s, sequence: idx, code: `S${idx + 1}` }));
  try {
    await adminApi(`/heritages/${heritageId}/scenes/order`, {
      method: 'PUT',
      ...jsonBody({ scene_ids: normalized.map(s => s.id), expected_order: orderedScenes.map(s => s.id) }),
    });
    return { items: normalized, source: 'api' };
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
    await adminApi(`/scenes/${scene.id}`, {
      method: 'DELETE',
      ...jsonBody({ expected_signature: scene.signature }),
    });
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
  const bundle = savedBundles[sceneId] ?? createDefaultStudioBundle(sceneId);
  try {
    const sceneRow = await adminApi<SceneRecord>(`/scenes/${sceneId}`);
    const heritageRow = await adminApi<HeritageRecord>(`/heritages/${sceneRow.heritage_id}`);
    return {
      scene: mapApiScene(sceneRow),
      heritage: mapApiHeritage(heritageRow),
      bundle,
      source: 'api',
    };
  } catch {
    const heritages = readLocal<HeritageAdminItem[]>(STORAGE_KEY_HERITAGES, INITIAL_MOCK_HERITAGES);
    const scenesMap = readLocal<Record<number, TourSceneItem[]>>(STORAGE_KEY_SCENES, INITIAL_MOCK_SCENES);
    for (const [hid, list] of Object.entries(scenesMap)) {
      const found = list.find(s => s.id === sceneId);
      if (found) {
        const heritage = heritages.find(h => h.id === Number(hid)) ?? heritages[0];
        return { scene: found, heritage, bundle, source: 'mock' };
      }
    }
    const fallbackHeritage = heritages[0] ?? INITIAL_MOCK_HERITAGES[0];
    const fallbackScene: TourSceneItem = {
      ...(INITIAL_MOCK_SCENES[1][0]),
      id: sceneId,
      heritage_id: fallbackHeritage.id,
    };
    return { scene: fallbackScene, heritage: fallbackHeritage, bundle, source: 'mock' };
  }
}

export function saveStudioSceneBundle(sceneId: number, bundle: StudioSceneBundle): void {
  const savedBundles = readLocal<Record<number, StudioSceneBundle>>(STORAGE_KEY_STUDIO, {});
  writeLocal(STORAGE_KEY_STUDIO, { ...savedBundles, [sceneId]: bundle });
}
