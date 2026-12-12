import { adminApi, jsonBody } from '../api';
import type { StudioSceneBundle, TourSceneItem } from '../content-adapter';
import type { AdminHeritageOut } from './contracts';
import type { SceneAudio } from './audio-client';
import type { HeritageWater, HeritageSkyPreset } from '@/types/heritage';
import type { TourContent } from '@/lib/heritage';
import type { StudioAssetPage, StudioNarrative, StudioStoryboard, StudioAssetInspection, StudioPreflight, StudioModelPurpose } from '@/types/studio';

export interface LibraryModelAsset {
  id: number;
  heritage_id: number | null;
  file_url: string;
  format: 'glb' | 'splat' | 'sog';
  lod_level: number;
  compression: string | null;
  file_size_bytes: number | null;
  created_at: string | null;
}

export interface LibraryModelCreateInput {
  heritage_id?: number | null;
  upload_id?: string;
  file_url?: string;
  format?: 'glb' | 'splat' | 'sog';
  lod_level?: number;
  compression?: string | null;
  file_size_bytes?: number | null;
}

export interface StudioState extends Pick<StudioSceneBundle, 'camera' | 'environment' | 'exploreArea' | 'hotspots'> {
  sky?: HeritageSkyPreset | null;
  water?: HeritageWater | null;
  signature: string;
  scene: Pick<TourSceneItem, 'id' | 'heritage_id' | 'sequence' | 'title' | 'description' | 'instant_move' | 'camera_path_url'> & Partial<StudioNarrative>;
  heritage: AdminHeritageOut;
  audio: SceneAudio;
  models: { id: number; file_url: string; format: string; lod_level: number; file_size_bytes: number | null }[];
}
export const studioClient = {
  preview: (id: number, signal?: AbortSignal) => adminApi<TourContent>(`/scenes/${id}/preview`, { signal }),
  get: (id: number, signal?: AbortSignal) => adminApi<StudioState>(`/scenes/${id}/studio`, { signal }),
  storyboard: (id: number, signal?: AbortSignal) => adminApi<StudioStoryboard>(`/scenes/${id}/studio/storyboard`, { signal }),
  preflight: (id: number, signal?: AbortSignal) => adminApi<StudioPreflight>(`/scenes/${id}/studio/preflight`, { signal }),
  inspectAsset: (id: number, key: string, signal?: AbortSignal) => adminApi<StudioAssetInspection>(`/scenes/${id}/studio/assets/inspect?` + new URLSearchParams({ key }), { signal }),
  attachUpload: (id: number, expected_signature: string, upload_id: string, purpose: StudioModelPurpose, signal?: AbortSignal) =>
    adminApi<StudioState>(`/scenes/${id}/studio/model-upload`, { method: 'POST', ...jsonBody({ expected_signature, upload_id, purpose }), signal }),
  createShot: (id: number, expected_signature: string, narrative: StudioNarrative) => adminApi<StudioState>(`/scenes/${id}/studio/shots`, { method: 'POST', ...jsonBody({ expected_signature, ...narrative }) }),
  assets: (id: number, prefix: string, cursor?: string, signal?: AbortSignal) => adminApi<StudioAssetPage>(`/scenes/${id}/studio/assets?` + new URLSearchParams({ prefix, ...(cursor ? { cursor } : {}) }), { signal }),
  selectModel: (id: number, expected_signature: string, object_key: string, purpose: 'world' | 'camera_path') => adminApi<StudioState>(`/scenes/${id}/studio/model-reference`, { method: 'POST', ...jsonBody({ expected_signature, object_key, purpose }) }),
  inheritModel: (id: number, expected_signature: string) => adminApi<StudioState>(`/scenes/${id}/studio/inherit-model`, { method: 'POST', ...jsonBody({ expected_signature }) }),
  save: (id: number, data: unknown) => adminApi<StudioState>(`/scenes/${id}/studio`, { method: 'PUT', ...jsonBody(data) }),
  listLibraryModels: (heritageId?: number, signal?: AbortSignal) =>
    adminApi<LibraryModelAsset[]>('/model-assets' + (heritageId ? `?${new URLSearchParams({ heritage_id: String(heritageId) })}` : ''), { signal }),
  createLibraryModel: (data: LibraryModelCreateInput, signal?: AbortSignal) =>
    adminApi<LibraryModelAsset>('/model-assets', { method: 'POST', ...jsonBody(data), signal }),
  attachLibraryModel: (modelId: number, sceneId: number, signal?: AbortSignal) =>
    adminApi<void>(`/model-assets/${modelId}/scenes/${sceneId}`, { method: 'POST', signal }),
  detachLibraryModel: (modelId: number, sceneId: number, signal?: AbortSignal) =>
    adminApi<void>(`/model-assets/${modelId}/scenes/${sceneId}`, { method: 'DELETE', signal }),
};
