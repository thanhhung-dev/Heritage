import { adminApi, jsonBody } from '../api';
import type { AudioTrackItem } from '../content-adapter';

export interface VoiceChoice { id: number; name: string; title: string | null }
export interface SceneAudio {
  scene_id: number;
  signature: string;
  voices: VoiceChoice[];
  tracks: { id: number; voice_id: number; voice: VoiceChoice; audio_url: string | null;
    captions_url: string | null; captions_vtt?: string | null; bubble_text: string | null; sort_order: number; signature: string }[];
}
export const audioClient = {
  get: (id: number) => adminApi<SceneAudio>(`/scenes/${id}/audio`),
  save: (id: number, signature: string, tracks: AudioTrackItem[], vtt: (cues: AudioTrackItem['cues']) => string) =>
    adminApi<SceneAudio>(`/scenes/${id}/audio`, { method: 'PUT', ...jsonBody({ expected_signature: signature,
      tracks: tracks.map(track => ({ id: track.id > 0 ? track.id : null, voice_id: track.voice_id,
        audio_url: track.audio_url || null, captions_url: track.captions_url || null,
        bubble_text: track.bubble_text || null, sort_order: track.sort_order, vtt_content: vtt(track.cues) })) }) }),
};
