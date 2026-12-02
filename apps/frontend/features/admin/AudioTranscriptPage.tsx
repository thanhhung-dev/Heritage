'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import AudioPanel, { detectCueConflicts, serializeCuesToVtt } from './AudioPanel';
import {
  listHeritages,
  listTourScenes,
  loadStudioSceneBundle,
  saveStudioSceneBundle,
  type AudioTrackItem,
  type DataSourceMode,
  type HeritageAdminItem,
  type StudioSceneBundle,
  type TourSceneItem,
} from './content-adapter';
import { heritageAdminClient } from './heritages/client';
import styles from './studio/studio.module.css';

export default function AudioTranscriptPage() {
  const [heritages, setHeritages] = useState<HeritageAdminItem[]>([]);
  const [selectedHeritageId, setSelectedHeritageId] = useState<number>(1);
  const [scenes, setScenes] = useState<TourSceneItem[]>([]);
  const [selectedSceneId, setSelectedSceneId] = useState<number | null>(null);
  const [bundle, setBundle] = useState<StudioSceneBundle | null>(null);
  const [source, setSource] = useState<DataSourceMode>('api');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState('');

  const loadHeritageList = useCallback(async () => {
    setLoading(true);
    const res = await listHeritages();
    setHeritages(res.items);
    setSource(res.source);
    const firstId = res.items[0]?.id ?? 1;
    setSelectedHeritageId(prev => (res.items.some(h => h.id === prev) ? prev : firstId));
    setLoading(false);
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
    });
    return () => {
      active = false;
    };
  }, [heritages, selectedHeritageId]);

  useEffect(() => {
    if (!selectedSceneId) {
      setBundle(null);
      return;
    }
    let active = true;
    setNotice('');
    void loadStudioSceneBundle(selectedSceneId).then(res => {
      if (!active) return;
      setBundle(res.bundle);
      setSource(res.source);
    });
    return () => {
      active = false;
    };
  }, [selectedSceneId]);

  function handleTracksChange(nextTracks: AudioTrackItem[]) {
    setBundle(prev => (prev ? { ...prev, audio_tracks: nextTracks } : prev));
    setNotice('');
  }

  async function handleSave() {
    if (!selectedSceneId || !bundle || saving) return;
    const activeTrack = bundle.audio_tracks[0];
    if (activeTrack && detectCueConflicts(activeTrack.cues).length > 0) {
      setNotice('Cần xử lý các xung đột thời gian giữa các Cue trước khi lưu.');
      return;
    }
    setSaving(true);
    setNotice('');
    try {
      await saveStudioSceneBundle(selectedSceneId, bundle);
      if (activeTrack) {
        try {
          await heritageAdminClient.saveSceneVoiceClip(selectedSceneId, activeTrack.id || null, {
            voice_id: activeTrack.voice_id,
            audio_url: activeTrack.audio_url || null,
            captions_url: activeTrack.captions_url || null,
            bubble_text: activeTrack.bubble_text || null,
            sort_order: activeTrack.sort_order,
            vtt_content: serializeCuesToVtt(activeTrack.cues),
          });
          setNotice('Đã đồng bộ Audio & WebVTT cues lên Backend API.');
        } catch {
          setNotice('Đã lưu bản nháp Audio & Transcript (sẵn sàng đồng bộ khi BE bật endpoint voice-clips).');
        }
      }
    } finally {
      setSaving(false);
    }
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
            disabled={saving || loading || !bundle}
            onClick={() => void handleSave()}
          >
            {saving ? 'Đang lưu…' : 'Lưu Audio & Cues'}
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

      {loading || !bundle || !selectedSceneId ? (
        <div className={styles['panel-workspace']}>
          <div className={styles['card']}>
            {loading ? 'Đang tải danh sách di sản và thuyết minh từ API…' : 'Chọn một phân cảnh để biên tập Audio & Phụ đề VTT.'}
          </div>
        </div>
      ) : (
        <AudioPanel
          sceneId={selectedSceneId}
          heritageId={selectedHeritageId}
          tracks={bundle.audio_tracks}
          onChange={handleTracksChange}
        />
      )}
    </div>
  );
}
