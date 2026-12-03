import { adminApi, jsonBody } from '../api';
import type { StudioSceneBundle, TourSceneItem } from '../content-adapter';
import type { AdminHeritageOut } from './contracts';
import type { SceneAudio } from './audio-client';
import type { HeritageWater } from '@/types/heritage';
import type { TourContent } from '@/lib/heritage';

export interface StudioState extends Pick<StudioSceneBundle, 'camera' | 'environment' | 'exploreArea' | 'hotspots'> {
  water?: HeritageWater | null;
  signature: string;
  scene: Pick<TourSceneItem, 'id' | 'heritage_id' | 'sequence' | 'title' | 'description' | 'instant_move' | 'camera_path_url'>;
  heritage: AdminHeritageOut;
  audio: SceneAudio;
  models: { id: number; file_url: string; format: string; lod_level: number; file_size_bytes: number | null }[];
}
export const studioClient = {
  preview: (id: number, signal?: AbortSignal) => adminApi<TourContent>(`/scenes/${id}/preview`, { signal }),
  get: (id: number) => adminApi<StudioState>(`/scenes/${id}/studio`),
  save: (id: number, data: unknown) => adminApi<StudioState>(`/scenes/${id}/studio`, { method: 'PUT', ...jsonBody(data) }),
};
