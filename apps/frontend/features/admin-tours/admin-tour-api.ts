import { API_BASE_URL, ApiError } from '@/config/api';
import { adminToken } from '@/features/admin-auth/admin-session';
import type { Heritage } from './heritage-data';
import type { Material, Scene } from './mock-scenes';

type ApiRequestOptions = Omit<RequestInit, 'headers'> & { headers?: HeadersInit };

async function adminRequest<T>(path: string, options: ApiRequestOptions = {}): Promise<T> {
  const token = adminToken();
  if (!token) throw new ApiError('Admin session is missing. Sign in again.', 401);

  const headers = new Headers(options.headers);
  headers.set('Authorization', `Bearer ${token}`);
  if (options.body && !(options.body instanceof FormData)) headers.set('Content-Type', 'application/json');

  let response: Response;
  try {
    response = await fetch(`${API_BASE_URL}${path}`, { ...options, headers, cache: 'no-store' });
  } catch {
    throw new Error('Could not connect to the Heritage API. Check your connection and retry.');
  }

  if (!response.ok) {
    let message = `Request failed (${response.status}).`;
    try {
      const payload: unknown = await response.json();
      if (payload && typeof payload === 'object' && 'detail' in payload) {
        const detail = (payload as { detail?: unknown }).detail;
        if (typeof detail === 'string') message = detail;
      }
    } catch { /* Use the status message when the API response has no JSON body. */ }
    throw new ApiError(message, response.status);
  }

  if (response.status === 204) return undefined as T;
  const responseText = await response.text();
  return responseText ? JSON.parse(responseText) as T : undefined as T;
}

export type AdminHeritageDto = {
  id: number;
  slug: string;
  title: string;
  description: string | null;
  headline: string | null;
  tagline: string | null;
  region: string | null;
  lat: number | null;
  lng: number | null;
  map_zoom: number | null;
  duration_seconds: number | null;
  launch_date: string | null;
  publish_state: 'draft' | 'pending_review' | 'published' | null;
  card_image_url: string | null;
  splash_image_url: string | null;
  hover_video_url: string | null;
  ambient_audio_url: string | null;
  ambient_audio_alt_url: string | null;
  transition_sfx_url: string | null;
  exterior_model_url: string | null;
  interior_model_url: string | null;
  updated_at: string | null;
  scene_count: number;
};

type HeritagePage = { items: AdminHeritageDto[]; next_cursor: string | null };
type ApiScene = {
  id: number;
  heritage_id: number;
  sequence: number;
  title: string;
  description: string | null;
  use_interior_model?: boolean;
  use_ambient_audio_alt?: boolean;
  model_source?: 'exterior' | 'interior' | 'scene' | 'missing';
  models?: Array<{ id: number; asset_url?: string | null; url?: string | null; type?: string }>;
  configured?: boolean;
  issues?: Array<{ code?: string; message?: string; detail?: string }>;
};
type ScenePage = { items: ApiScene[]; next_after_sequence: number | null };
type SceneDetail = Pick<ApiScene, 'id' | 'sequence' | 'title' | 'description' | 'use_interior_model' | 'use_ambient_audio_alt'> & {
  slug: string;
  guide_stories?: Array<{ id: string; label: string; question: string; source_ids: string[] }>;
  camera?: { duration_sec?: number };
  media?: Array<{ id: number; type: string; title: string | null; asset_url: string; thumb_url: string | null }>;
};
type HeritageContent = {
  overview: SceneDetail | null;
  scenes: SceneDetail[];
};
export type TourWorkspaceDto = {
  heritage: AdminHeritageDto;
  scenes: ApiScene[];
  readiness: { ready: boolean; issues: string[]; details: unknown[] };
  edit_visibility: 'immediate';
};
type UploadTicket = { upload_id: string; upload_url: string; headers: Record<string, string> };
type MediaDto = { id: number; type: string; title: string | null; asset_url: string; thumb_url: string | null };

function asset(url: string | null, name: string, size = 0) {
  return url ? { url, name: name || url.split('/').pop() || 'asset', size, status: 'ready' as const } : undefined;
}

export function mapAdminHeritage(item: AdminHeritageDto): Heritage {
  return {
    id: String(item.id), title: item.title, slug: item.slug, tagline: item.tagline || '',
    headline: item.headline || '', description: item.description || '', region: item.region || '',
    lat: item.lat, lng: item.lng, zoom: item.map_zoom ?? 16, languages: [],
    status: item.publish_state === 'published' ? 'Published' : item.publish_state === 'pending_review' ? 'Pending Review' : 'Draft',
    launchDate: item.launch_date || '', updated: item.updated_at?.slice(0, 10) || '', sceneCount: item.scene_count || 0,
    assets: {
      card: asset(item.card_image_url, 'Card image'), splash: asset(item.splash_image_url, 'Splash image'),
      hover: asset(item.hover_video_url, 'Hover video'), ambient: asset(item.ambient_audio_url, 'Ambient audio'),
      alternate: asset(item.ambient_audio_alt_url, 'Alternate ambient audio'), transition: asset(item.transition_sfx_url, 'Transition sound'),
      exterior: asset(item.exterior_model_url, 'Exterior model'), interior: asset(item.interior_model_url, 'Interior model'),
    }, scenes: [],
  };
}

export async function listAdminHeritages(signal?: AbortSignal): Promise<AdminHeritageDto[]> {
  const items: AdminHeritageDto[] = [];
  let cursor: string | null = null;
  const seen = new Set<string>();
  do {
    const params = new URLSearchParams({ limit: '200' });
    if (cursor) params.set('cursor', cursor);
    const page = await adminRequest<HeritagePage>(`/admin/heritages?${params}`, { signal });
    items.push(...page.items);
    cursor = page.next_cursor;
    if (cursor && seen.has(cursor)) throw new Error('The heritage list returned a repeated pagination cursor.');
    if (cursor) seen.add(cursor);
  } while (cursor);
  return items;
}

export async function getTourWorkspace(heritageId: number, signal?: AbortSignal) {
  return adminRequest<TourWorkspaceDto>(`/admin/heritages/${heritageId}/workspace`, { signal });
}

export async function getHeritageContent(heritageId: number, signal?: AbortSignal) {
  return adminRequest<HeritageContent>(`/admin/heritages/${heritageId}/content`, { signal });
}

export function mapWorkspaceScenes(workspace: TourWorkspaceDto, content: HeritageContent): Scene[] {
  const details = new Map<number, SceneDetail>();
  content.scenes.forEach(item => details.set(item.id, item));
  if (content.overview) details.set(content.overview.id, content.overview);
  const apiScenes = [...workspace.scenes];
  if (content.overview && !apiScenes.some(item => item.id === content.overview?.id)) {
    apiScenes.push({ ...content.overview, heritage_id: workspace.heritage.id, model_source: 'missing' });
  }
  return apiScenes.sort((a, b) => a.sequence - b.sequence).map(item => {
    const detail = details.get(item.id);
    const materials: Material[] = (detail?.media || []).filter(media => media.type === 'image' || media.type === 'video').map(media => ({
      id: String(media.id), serverMediaId: media.id, name: media.title || media.asset_url.split('/').pop() || 'Scene media',
      url: media.asset_url, type: media.type as Material['type'],
    }));
    return {
      id: String(item.id), title: item.title, slug: detail?.slug || '', description: item.description || '',
      duration: detail?.camera?.duration_sec ?? 60,
      model: item.use_interior_model ? 'interior' : 'exterior',
      ambient: item.use_ambient_audio_alt ? 'alternate' : 'main', pinned: item.sequence < 0,
      questions: (detail?.guide_stories || []).map(story => story.question), materials,
    };
  });
}

export async function loadTourWorkspace(heritageId: number, signal?: AbortSignal) {
  const [workspace, content] = await Promise.all([
    getTourWorkspace(heritageId, signal), getHeritageContent(heritageId, signal),
  ]);
  return { workspace, content, scenes: mapWorkspaceScenes(workspace, content) };
}

export async function createApiScene(heritageId: number, body: { title: string; description: string | null }) {
  return adminRequest<ApiScene>(`/admin/heritages/${heritageId}/scenes`, { method: 'POST', body: JSON.stringify(body) });
}

export async function updateApiScene(heritageId: number, sceneId: number, body: {
  title: string; description: string | null; use_interior_model: boolean; use_ambient_audio_alt: boolean;
}) {
  return adminRequest<ApiScene>(`/admin/heritages/${heritageId}/scenes/${sceneId}`, { method: 'PATCH', body: JSON.stringify(body) });
}

export async function deleteApiScene(heritageId: number, sceneId: number) {
  return adminRequest<void>(`/admin/heritages/${heritageId}/scenes/${sceneId}`, { method: 'DELETE' });
}

type StudioState = {
  signature: string;
  scene: { camera_path_url: string | null; instant_move: boolean };
  camera: { duration_sec: number; [key: string]: unknown };
  environment: Record<string, unknown>;
  exploreArea: Record<string, unknown>;
  hotspots: unknown[];
  water?: Record<string, unknown> | null;
};

export async function updateApiSceneDuration(sceneId: number, durationSeconds: number) {
  const state = await adminRequest<StudioState>(`/admin/scenes/${sceneId}/studio`);
  const body = {
    expected_signature: state.signature,
    camera: { ...state.camera, duration_sec: durationSeconds },
    environment: state.environment,
    exploreArea: state.exploreArea,
    hotspots: state.hotspots,
    camera_path_url: state.scene.camera_path_url,
    instant_move: state.scene.instant_move,
    ...(state.water ? { water: state.water } : {}),
  };
  return adminRequest<unknown>(`/admin/scenes/${sceneId}/studio`, { method: 'PUT', body: JSON.stringify(body) });
}

export async function reorderApiScenes(heritageId: number, sceneIds: number[], expectedSceneIds: number[]) {
  return adminRequest<ScenePage>(`/admin/heritages/${heritageId}/scenes/order`, {
    method: 'PATCH', body: JSON.stringify({ scene_ids: sceneIds, expected_scene_ids: expectedSceneIds }),
  });
}

export async function uploadSceneMedia(sceneId: number, file: File): Promise<MediaDto> {
  const purpose = file.type.startsWith('video/') ? 'video' : 'image';
  const ticket = await adminRequest<UploadTicket>('/admin/assets/uploads', {
    method: 'POST', body: JSON.stringify({ purpose, filename: file.name, content_type: file.type, size_bytes: file.size }),
  });
  let uploaded: Response;
  try {
    uploaded = await fetch(ticket.upload_url, { method: 'PUT', headers: ticket.headers, body: file });
  } catch {
    throw new Error(`Could not upload ${file.name}. Retry the upload.`);
  }
  if (!uploaded.ok) throw new Error(`Upload failed for ${file.name} (${uploaded.status}).`);
  await adminRequest<unknown>(`/admin/assets/uploads/${encodeURIComponent(ticket.upload_id)}/complete`, { method: 'POST' });
  return adminRequest<MediaDto>(`/admin/scenes/${sceneId}/media`, {
    method: 'POST', body: JSON.stringify({ upload_id: ticket.upload_id }),
  });
}

export async function deleteSceneMedia(sceneId: number, mediaId: number) {
  return adminRequest<void>(`/admin/scenes/${sceneId}/media/${mediaId}`, { method: 'DELETE' });
}
