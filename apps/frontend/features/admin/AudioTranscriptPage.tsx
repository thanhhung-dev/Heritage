'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import AudioPanel, { detectCueConflicts, serializeCuesToVtt } from './AudioPanel';
import {
  listHeritages,
  listTourScenes,
  type AudioTrackItem,
  type DataSourceMode,
  type HeritageAdminItem,
  type StudioSceneBundle,
  type TourSceneItem,
  createDefaultStudioBundle,
  loadStoredCaptionText,
  parseVttToCues,
} from './content-adapter';
import { audioClient, type SceneAudio } from './heritages/audio-client';
import styles from './studio/studio.module.css';

export default function AudioTranscriptPage() {
  const [heritages, setHeritages] = useState<HeritageAdminItem[]>([]);
  const [selectedHeritageId, setSelectedHeritageId] = useState<number>(1);
  const [scenes, setScenes] = useState<TourSceneItem[]>([]);
  const [selectedSceneId, setSelectedSceneId] = useState<number | null>(null);
  const [bundle, setBundle] = useState<StudioSceneBundle | null>(null);
  const [source, setSource] = useState<DataSourceMode>('api');
  const [loading, setLoading] = useState(true);
  const [audioBusy, setAudioBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState('');
  const [audioState, setAudioState] = useState<SceneAudio | null>(null);

  async function applyAudio(state: SceneAudio): Promise<StudioSceneBundle> {
    const tracks = await Promise.all(state.tracks.map(async track => {
      const text = await loadStoredCaptionText(track);
      if (!track.captions_vtt && track.captions_url && text === null) throw new Error('Cannot load existing captions. Retry before editing.');
      const cues = text ? parseVttToCues(text) : [];
      return { ...track, scene_id: state.scene_id, narrator_name: track.voice.name, language: 'vi' as const,
        audio_url: track.audio_url ?? '', captions_url: track.captions_url ?? '', bubble_text: track.bubble_text ?? '',
        volume: 85, duration_sec: Math.max(30, ...cues.map(cue => cue.end_sec)), cues };
    }));
    return { ...createDefaultStudioBundle(state.scene_id), audioTracks: tracks };
  }

  const loadHeritageList = useCallback(async () => {
    setLoading(true);
    try {
    const res = await listHeritages();
    setHeritages(res.items);
    setSource(res.source);
    const firstId = res.items[0]?.id ?? 1;
    setSelectedHeritageId(prev => (res.items.some(h => h.id === prev) ? prev : firstId));
    } catch (error) { setNotice(error instanceof Error ? error.message : 'Unable to load heritages.'); }
    finally { setLoading(false); }
  }, []);

  useEffect(() => {
    void loadHeritageList();
  }, [loadHeritageList]);

  useEffect(() => {
    const activeHeritage = heritages.find(h => h.id === selectedHeritageId);
    if (!activeHeritage) return;
    let active = true;
    void listTourScenes(activeHeritage.id, activeHeritage.slug).then(res => {
      if (!active) return;
      setScenes(res.items);
      const firstScene = res.items[0]?.id ?? null;
      setSelectedSceneId(prev => (res.items.some(s => s.id === prev) ? prev : firstScene));
    }).catch(error => { if (active) { setScenes([]); setSelectedSceneId(null); setNotice(String(error)); } });
    return () => { active = false; };
  }, [heritages, selectedHeritageId]);

  useEffect(() => {
    if (!selectedSceneId) {
      setBundle(null);
      return;
    }
    let active = true;
    setNotice('');
    setBundle(null);
    setAudioState(null);
    void audioClient.get(selectedSceneId).then(async state => {
      const next = await applyAudio(state);
      if (active) { setBundle(next); setAudioState(state); setSource('api'); }
    }).catch(error => { if (active) setNotice(error instanceof Error ? error.message : 'Cannot load scene audio.'); });
    return () => {
      active = false;
    };
  }, [selectedSceneId]);

  function handleTracksChange(nextTracks: AudioTrackItem[]) {
    setBundle(prev => (prev ? { ...prev, audioTracks: nextTracks } : prev));
    setNotice('');
  }

  async function handleSave(tracks?: AudioTrackItem[]) {
    if (!selectedSceneId || !bundle || saving) return;
    if (!audioState) return;
    const audioTracks = tracks ?? bundle.audioTracks;
    if (audioTracks.some(track => detectCueConflicts(track.cues).length > 0)) {
      setNotice('Resolve caption timing conflicts before saving.'); return;
    }
    if (tracks) setBundle({ ...bundle, audioTracks: tracks });
    setSaving(true); setNotice('');
    try {
      const state = await audioClient.save(selectedSceneId, audioState.signature, audioTracks, serializeCuesToVtt);
      setAudioState(state);
      setBundle({ ...bundle, audioTracks: state.tracks.map(clip => ({
        ...audioTracks.find(track => track.id === clip.id || (track.id < 0 && track.voice_id === clip.voice_id))!,
        ...clip, narrator_name: clip.voice.name, audio_url: clip.audio_url ?? '', captions_url: clip.captions_url ?? '', bubble_text: clip.bubble_text ?? '',
      })) });
      setNotice('Đã lưu phụ đề vào database.');
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Audio save failed. Your edits remain open.');
    } finally { setSaving(false); }
  }

  const activeHeritage = heritages.find(h => h.id === selectedHeritageId) ?? null;
  const activeScene = scenes.find(s => s.id === selectedSceneId) ?? null;

  return (
    <div className={styles['studio']}>
      <header className={styles['topbar']}>
        <div className={styles['topbar-left']}>
          <div>
            <div className={styles['breadcrumb']}>
              05 · AUDIO &amp; TRANSCRIPT — CUE EDITOR
              {source === 'api' ? ' · Live R2 / API' : ' · Local Draft'}
            </div>
            <h1 className={styles['title']}>
              {activeHeritage ? activeHeritage.title : 'Audio & Transcript'}
              {activeScene ? ` · ${activeScene.code} ${activeScene.title}` : ''}
            </h1>
          </div>
        </div>

        <div className={styles['topbar-right']}>
          <select
            aria-label="Chọn di sản"
            className={styles['select']}
            value={selectedHeritageId}
            onChange={e => setSelectedHeritageId(Number(e.target.value))}
          >
            {heritages.map(h => (
              <option key={h.id} value={h.id}>
                {h.title}
              </option>
            ))}
          </select>

          <select
            aria-label="Chọn phân cảnh"
            className={styles['select']}
            value={selectedSceneId ?? ''}
            disabled={!scenes.length}
            onChange={e => setSelectedSceneId(Number(e.target.value))}
          >
            {scenes.map(s => (
              <option key={s.id} value={s.id}>
                {s.code} · {s.title}
              </option>
            ))}
          </select>

          {selectedSceneId && (
            <Link href={`/admin/studio/${selectedSceneId}?tab=audio`} className={styles['btn']}>
              Mở trong 3D Studio
            </Link>
          )}

          <button
            type="button"
            className={`${styles['btn']} ${styles['btn-primary']}`}
            disabled={saving || audioBusy || loading || !bundle}
            onClick={() => void handleSave()}
          >
            {saving ? 'Đang lưu…' : 'Lưu thuyết minh & phụ đề'}
          </button>
        </div>
      </header>

      {notice && (
        <div className={styles['panel-workspace']} style={{ paddingBottom: 0 }}>
          <div className={styles['card']} style={{ padding: '10px 16px', fontSize: 13 }}>
            {notice}
          </div>
        </div>
      )}

      {loading || !bundle || !selectedSceneId || !activeHeritage ? (
        <div className={styles['panel-workspace']}>
          <div className={styles['card']}>
            {loading ? 'Đang tải danh sách di sản và thuyết minh từ API…' : 'Chọn một phân cảnh để biên tập Audio & Phụ đề VTT.'}
          </div>
        </div>
      ) : (
        <AudioPanel
          sceneId={selectedSceneId}
          heritageId={selectedHeritageId}
          heritage={activeHeritage}
          tracks={bundle.audioTracks}
          voices={audioState?.voices}
          onBusyChange={setAudioBusy}
          onChange={handleTracksChange}
          onPersistCaptions={tracks => handleSave(tracks)}
        />
      )}
    </div>
  );
}
