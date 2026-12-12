import { API_BASE_URL } from '@/config/api';
import { adminApi, jsonBody, queryString } from '../api';
import type {
  AdminHeritageWritePayload,
  AdminHeritageOut,
  AdminInteractiveHighlightOut,
  AdminPassageLinkOut,
  AdminSceneConfigOut,
  AdminSceneConfigUpdate,
  AdminSceneCreate,
  AdminSceneList,
  AdminSceneOrder,
  AdminSceneOut,
  AdminSceneUpdate,
  AdminVoiceClipWritePayload,
  PublicHeritageContentOut,
  PublicHeritageOut,
} from './contracts';

async function publicGet<T>(path: string, signal?: AbortSignal): Promise<T> {
  const response = await fetch(`${API_BASE_URL.replace(/\/+$/, '')}${path}`, {
    headers: { Accept: 'application/json' },
    cache: 'no-store',
    signal,
  });
  if (!response.ok) {
    throw new Error(`Public API ${path} failed (${response.status}).`);
  }
  return (await response.json()) as T;
}

export const heritageAdminClient = {
  listLanguages: () => adminApi<{ id: number; code: string; name: string }[]>('/languages'),
  // Live Public Read Endpoints (https://dev-api.worldheritagea.tech/api)
  listPublicHeritages: (signal?: AbortSignal) =>
    publicGet<PublicHeritageOut[]>('/heritages', signal),

  getHeritageContent: (slug: string, signal?: AbortSignal) =>
    publicGet<PublicHeritageContentOut>(`/heritages/${encodeURIComponent(slug)}`, signal),

  async fetchVttText(captionsUrl: string, signal?: AbortSignal): Promise<string | null> {
    if (!captionsUrl || !captionsUrl.startsWith('http')) return null;
    try {
      const response = await fetch(captionsUrl, { cache: 'no-store', signal });
      if (response.status === 404) return '';
      if (!response.ok) return null;
      return await response.text();
    } catch {
      return null;
    }
  },

  // Live Admin Scene Endpoints (/api/admin/heritages/{heritage_id}/scenes)
  listScenes: (heritageId: number, signal?: AbortSignal) =>
    adminApi<AdminSceneList>(`/heritages/${heritageId}/scenes${queryString({ limit: 200 })}`, { signal }),

  getScene: (heritageId: number, sceneId: number, signal?: AbortSignal) =>
    adminApi<AdminSceneOut>(`/heritages/${heritageId}/scenes/${sceneId}`, { signal }),

  createScene: (heritageId: number, data: AdminSceneCreate) =>
    adminApi<AdminSceneOut>(`/heritages/${heritageId}/scenes`, {
      method: 'POST',
      ...jsonBody(data),
    }),

  updateScene: (heritageId: number, sceneId: number, data: AdminSceneUpdate) =>
    adminApi<AdminSceneOut>(`/heritages/${heritageId}/scenes/${sceneId}`, {
      method: 'PATCH',
      ...jsonBody(data),
    }),

  deleteScene: (heritageId: number, sceneId: number) =>
    adminApi<void>(`/heritages/${heritageId}/scenes/${sceneId}`, {
      method: 'DELETE',
    }),

  reorderScenes: (heritageId: number, data: AdminSceneOrder) =>
    adminApi<AdminSceneList>(`/heritages/${heritageId}/scenes/order`, {
      method: 'PATCH',
      ...jsonBody(data),
    }),

  // Live Admin 3D Configuration Endpoints (/api/admin/scenes/{scene_id}/3d-config)
  getScene3dConfig: (sceneId: number, signal?: AbortSignal) =>
    adminApi<AdminSceneConfigOut>(`/scenes/${sceneId}/3d-config`, { signal }),

  saveScene3dConfig: (sceneId: number, data: AdminSceneConfigUpdate) =>
    adminApi<AdminSceneConfigOut>(`/scenes/${sceneId}/3d-config`, {
      method: 'PUT',
      ...jsonBody(data),
    }),

  // Live Admin Interactive Highlights (/api/admin/interactive-highlights)
  listHighlights: (sceneId?: number, signal?: AbortSignal) =>
    adminApi<AdminInteractiveHighlightOut[]>(
      `/interactive-highlights${queryString({ scene_id: sceneId })}`,
      { signal },
    ),

  patchHighlightKey: (highlightId: number, artifactKey: string | null) =>
    adminApi<AdminInteractiveHighlightOut>(`/interactive-highlights/${highlightId}`, {
      method: 'PATCH',
      ...jsonBody({ artifact_key: artifactKey }),
    }),

  listHighlightPassages: (highlightId: number, signal?: AbortSignal) =>
    adminApi<AdminPassageLinkOut[]>(`/interactive-highlights/${highlightId}/passages`, { signal }),

  linkHighlightPassage: (highlightId: number, passageId: string) =>
    adminApi<AdminPassageLinkOut>(`/interactive-highlights/${highlightId}/passages`, {
      method: 'POST',
      ...jsonBody({ passage_id: passageId }),
    }),

  unlinkHighlightPassage: (highlightId: number, passageId: string) =>
    adminApi<void>(
      `/interactive-highlights/${highlightId}/passages${queryString({ passage_id: passageId })}`,
      { method: 'DELETE' },
    ),

  // Future Admin Heritage & Voice Clip Write Endpoints (ready for BE implementation)
  createHeritage: (data: AdminHeritageWritePayload) =>
    adminApi<AdminHeritageOut>('/heritages', { method: 'POST', ...jsonBody(data) }),

  updateHeritage: (heritageId: number, data: Partial<AdminHeritageWritePayload>) =>
    adminApi<AdminHeritageOut>(`/heritages/${heritageId}`, { method: 'PATCH', ...jsonBody(data) }),

  deleteHeritage: (heritageId: number, expectedUpdatedAt?: string | null) =>
    adminApi<void>(`/heritages/${heritageId}`, {
      method: 'DELETE',
      ...jsonBody({ expected_updated_at: expectedUpdatedAt || null }),
    }),

  publishHeritage: (heritageId: number, publishState: string, expectedUpdatedAt?: string | null) =>
    adminApi<AdminHeritageOut>(`/heritages/${heritageId}/publish`, {
      method: 'POST',
      ...jsonBody({ publish_state: publishState, expected_updated_at: expectedUpdatedAt ?? null }),
    }),

  saveSceneVoiceClip: (sceneId: number, clipId: number | null, data: AdminVoiceClipWritePayload) =>
    adminApi<unknown>(
      clipId ? `/scenes/${sceneId}/voice-clips/${clipId}` : `/scenes/${sceneId}/voice-clips`,
      { method: clipId ? 'PUT' : 'POST', ...jsonBody(data) },
    ),
};
