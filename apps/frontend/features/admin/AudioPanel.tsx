'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import {
  formatVttTime,
  parseVttToCues,
  type AudioTrackItem,
  type TranscriptCueItem,
} from './content-adapter';
import styles from './studio/studio.module.css';
import { uploadHeritageAsset } from './heritages/asset-client';
import { adminApi, jsonBody } from './api';
import type { VoiceChoice } from './heritages/audio-client';
import type { HeritageAdminItem } from './content-adapter';
import { heritageAudioFolder } from './heritages/audio-library';
import HeritageAudioLibrary from './HeritageAudioLibrary';

interface AudioPanelProps {
  sceneId: number;
  heritageId: number;
  heritage: HeritageAdminItem;
  tracks: AudioTrackItem[];
  voices?: VoiceChoice[];
  onBusyChange?: (busy: boolean) => void;
  onChange: (next: AudioTrackItem[]) => void;
}

export function detectCueConflicts(cues: TranscriptCueItem[]): string[] {
  const conflicts: string[] = [];
  for (let i = 1; i < cues.length; i += 1) {
    const prev = cues[i - 1];
    const curr = cues[i];
    if (curr.start_sec < prev.end_sec) {
      const diff = (prev.end_sec - curr.start_sec).toFixed(1);
      conflicts.push(
        `Cue ${String(i + 1).padStart(2, '0')} bắt đầu trước khi Cue ${String(i).padStart(2, '0')} kết thúc (${diff}s)`
      );
    }
  }
  return conflicts;
}

export function serializeCuesToVtt(cues: TranscriptCueItem[]): string {
  const lines = ['WEBVTT', ''];
  cues.forEach((cue, idx) => {
    lines.push(String(idx + 1));
    const stamp = (seconds: number) => {
      const ms = Math.round(seconds * 1000);
      return `${String(Math.floor(ms / 3600000)).padStart(2, '0')}:${String(Math.floor(ms / 60000) % 60).padStart(2, '0')}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}.${String(ms % 1000).padStart(3, '0')}`;
    };
    lines.push(`${stamp(cue.start_sec)} --> ${stamp(cue.end_sec)}`);
    lines.push(cue.text_vi);
    lines.push('');
  });
  return lines.join('\n');
}

export default function AudioPanel({ sceneId, heritage, tracks, voices = [], onBusyChange, onChange }: AudioPanelProps) {
  const [narratorName, setNarratorName] = useState('');
  const [narratorBusy, setNarratorBusy] = useState(false);
  const [createdVoices, setCreatedVoices] = useState<VoiceChoice[]>([]);
  const tracksRef = useRef(tracks);
  tracksRef.current = tracks;
  const [uploadBusy, setUploadBusy] = useState(false);
  useEffect(() => { onBusyChange?.(uploadBusy || narratorBusy); return () => onBusyChange?.(false); }, [uploadBusy, narratorBusy, onBusyChange]);
  const [uploadError, setUploadError] = useState('');
  const uploadAbort = useRef<AbortController | null>(null);
  useEffect(() => () => uploadAbort.current?.abort(), []);
  const [selectedId, setSelectedId] = useState<number>(tracks[0]?.id ?? 0);
  useEffect(() => { uploadAbort.current?.abort(); setUploadBusy(false); setCreatedVoices([]); setNarratorName(''); setUploadError(''); }, [sceneId]);
  const [playhead, setPlayhead] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState<1 | 1.5>(1);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const vttFileRef = useRef<HTMLInputElement | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  const active = useMemo(
    () => tracks.find(t => t.id === selectedId) ?? tracks[0] ?? null,
    [tracks, selectedId]
  );

  const playableUrl = Boolean(
    active?.audio_url && (active.audio_url.startsWith('http') || active.audio_url.startsWith('blob:')),
  );

  useEffect(() => {
    setPlaying(false);
    setPlayhead(0);
  }, [sceneId, active?.id, active?.audio_url]);

  useEffect(() => {
    const el = audioRef.current;
    if (!el || !playableUrl) return;
    el.playbackRate = speed;
    el.volume = Math.max(0, Math.min(1, (active?.volume ?? 80) / 100));
    if (playing) {
      void el.play().catch(() => setPlaying(false));
    } else {
      el.pause();
    }
  }, [playing, speed, active?.volume, active?.audio_url, playableUrl]);

  useEffect(() => {
    return () => {
      if (active?.audio_url.startsWith('blob:')) {
        URL.revokeObjectURL(active.audio_url);
      }
    };
  }, [active?.audio_url]);

  const conflicts = useMemo(
    () => (active ? detectCueConflicts(active.cues) : []),
    [active]
  );

  function updateTrack(patch: Partial<AudioTrackItem>) {
    if (!active) return;
    onChange(tracks.map(t => (t.id === active.id ? { ...t, ...patch } : t)));
  }

  function updateCue(cueId: string, patch: Partial<TranscriptCueItem>) {
    if (!active) return;
    updateTrack({
      cues: active.cues.map(c => (c.id === cueId ? { ...c, ...patch } : c)),
    });
  }

  function addCueAtPlayhead() {
    if (!active) return;
    const newCue: TranscriptCueItem = {
      id: `cue-${Date.now()}`,
      start_sec: playhead,
      end_sec: Math.min(active.duration_sec, playhead + 5),
      speaker: 'Thuyết minh',
      text_vi: 'Nội dung phụ đề mới tại vị trí playhead.',
      text_en: 'New caption cue at playhead.',
    };
    const sorted = [...active.cues, newCue].sort((a, b) => a.start_sec - b.start_sec);
    updateTrack({ cues: sorted });
  }

  function exportVtt() {
    if (!active) return;
    const content = serializeCuesToVtt(active.cues);
    const blob = new Blob([content], { type: 'text/vtt;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `scene-${sceneId}-${active.language}.vtt`;
    link.click();
    URL.revokeObjectURL(url);
  }

  async function addNarratorTrack() {
    let choice = narratorName.trim() ? undefined
      : [...voices, ...createdVoices].find(voice => !tracks.some(track => track.voice_id === voice.id));
    if (!choice) {
      if (!narratorName.trim()) { setUploadError('Nhập tên người thuyết minh trước khi thêm bản thuyết minh.'); return; }
      setNarratorBusy(true);
      try {
        choice = await adminApi<VoiceChoice>(`/scenes/${sceneId}/narrators`, { method: 'POST', ...jsonBody({ name: narratorName.trim() }) });
        setCreatedVoices(previous => [...previous, choice!]);
        setNarratorName('');
      } catch (error) { setUploadError(error instanceof Error ? error.message : 'Narrator creation failed.'); return; }
      finally { setNarratorBusy(false); }
    }
    setUploadError('');
    const nextId = Math.min(0, ...tracks.map(track => track.id)) - 1;
    const created: AudioTrackItem = {
      id: nextId,
      scene_id: sceneId,
      voice_id: choice.id,
      narrator_name: choice.name,
      language: 'vi',
      audio_url: '',
      captions_url: '',
      duration_sec: 30,
      volume: 80,
      bubble_text: '',
      sort_order: tracks.length,
      cues: [],
      signature: `aud-${nextId}`,
    };
    onChange([...tracks, created]);
    setSelectedId(created.id);
  }

  const audioLibrary = <HeritageAudioLibrary key={heritage.id} folder={heritageAudioFolder(heritage)}
    title={heritage.title} value={active?.audio_url} disabled={!active || uploadBusy || narratorBusy}
    onSelect={url => updateTrack({ audio_url: url })} />;

  if (!active) {
    return (
      <div className={styles['panel-workspace']}>
      {audioLibrary}
      {uploadError && <p role="alert">{uploadError}</p>}
      <label>Tên người thuyết minh <input aria-label="Tên người thuyết minh" value={narratorName} onChange={event => { setNarratorName(event.target.value); setUploadError(''); }} disabled={narratorBusy} /></label>
        <section className={styles['card']}>
          <p>Chưa có bản thuyết minh nào cho phân cảnh này.</p>
          <button type="button" className={`${styles['btn']} ${styles['btn-primary']}`} disabled={narratorBusy} onClick={() => void addNarratorTrack()}>
            + Thêm bản thuyết minh
          </button>
        </section>
      </div>
    );
  }

  return (
    <div className={styles['panel-workspace']}>
      {audioLibrary}
      {uploadError && <p role="alert">{uploadError}</p>}
      <label>Tên người thuyết minh mới <input aria-label="Tên người thuyết minh mới" value={narratorName} onChange={event => { setNarratorName(event.target.value); setUploadError(''); }} disabled={narratorBusy} /></label>
      <div className={styles['split-2']}>
        {/* Left: Narration audio + BubbleText */}
        <section className={styles['card']}>
          <div className={styles['inspector-head']}>
            <div>
              <h2 className={styles['inspector-title']}>Tệp thuyết minh</h2>
              <small style={{ color: '#928f86' }}>Chọn giọng đọc hoặc thay thế tệp âm thanh phân cảnh.</small>
            </div>
            <button type="button" className={`${styles['btn']} ${styles['btn-xs']}`} disabled={narratorBusy} onClick={() => void addNarratorTrack()}>
              + Thêm bản thuyết minh
            </button>
          </div>

          <div className={styles['field']}>
            <label>Người thuyết minh</label>
            <select
              className={styles['select']}
              value={active.id}
              onChange={e => setSelectedId(Number(e.target.value))}
            >
              {tracks.map(t => (
                <option key={t.id} value={t.id}>
                  {t.narrator_name} ({t.language.toUpperCase()})
                </option>
              ))}
            </select>
          </div>

          <div className={styles['section-box']}>
            <div className={styles['inspector-head']}>
              <div>
                <div className={styles['section-label']}>{active.audio_url || 'Chưa có tệp âm thanh'}</div>
                <small style={{ color: '#928f86' }}>
                  {playableUrl ? `${formatVttTime(active.duration_sec)} · ` : ''}MP3, WAV, OGG hoặc M4A · Tối đa 256 MiB
                </small>
              </div>
              <input
                ref={fileRef}
                type="file"
                accept="audio/*"
                style={{ display: 'none' }}
                onChange={async e => {
                  const file = e.target.files?.[0];
                  e.target.value = '';
                  if (!file || !active) return;
                  const trackId = active.id;
                  uploadAbort.current?.abort();
                  const controller = new AbortController();
                  uploadAbort.current = controller;
                  setUploadError('');
                  setUploadBusy(true);
                  try {
                    const stored = await uploadHeritageAsset(file, 'audio', controller.signal, () => {});
                    if (!controller.signal.aborted) onChange(tracksRef.current.map(track => track.id === trackId ? { ...track, audio_url: stored.public_url } : track));
                  } catch (error) {
                    if (!controller.signal.aborted) setUploadError(error instanceof Error ? error.message : 'Audio upload failed.');
                  } finally { if (uploadAbort.current === controller) setUploadBusy(false); }
                }}
              />
              <button
                type="button"
                className={`${styles['btn']} ${styles['btn-xs']}`}
                disabled={uploadBusy || narratorBusy}
                onClick={() => fileRef.current?.click()}
              >
                {uploadBusy ? 'Đang tải lên…' : active.audio_url ? 'Thay tệp audio' : 'Tải audio mới lên'}
              </button>
            </div>

            {playableUrl && (
              <audio
                ref={audioRef}
                src={active.audio_url}
                preload="metadata"
                onLoadedMetadata={e => {
                  const dur = Math.ceil(e.currentTarget.duration);
                  if (Number.isFinite(dur) && dur > 0 && dur !== active.duration_sec) {
                    updateTrack({ duration_sec: dur });
                  }
                }}
                onTimeUpdate={e => setPlayhead(Number(e.currentTarget.currentTime.toFixed(1)))}
                onEnded={() => setPlaying(false)}
                style={{ display: 'none' }}
              />
            )}

            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <button
                type="button"
                className={`${styles['btn']} ${styles['btn-primary']} ${styles['btn-xs']}`}
                disabled={!playableUrl || uploadBusy}
                onClick={() => setPlaying(p => !p)}
              >
                {playing ? 'Tạm dừng' : 'Nghe thử'}
              </button>
              <span style={{ fontSize: 12, fontWeight: 600 }}>
                {playableUrl ? `${formatVttTime(playhead)} / ${formatVttTime(active.duration_sec)}` : 'Chọn hoặc tải audio để nghe thử'}
              </span>
              <button
                type="button"
                className={`${styles['btn']} ${styles['btn-xs']}`}
                disabled={!playableUrl}
                onClick={() => setSpeed(s => (s === 1 ? 1.5 : 1))}
              >
                {speed}x
              </button>
              <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, color: '#615f57' }}>
                <span>Âm lượng {active.volume}%</span>
                <input
                  type="range"
                  disabled={!playableUrl}
                  min={0}
                  max={100}
                  value={active.volume}
                  onChange={e => updateTrack({ volume: Number(e.target.value) })}
                  style={{ width: 72 }}
                />
              </label>
            </div>

            <input
              type="range"
              disabled={!playableUrl}
              min={0}
              max={active.duration_sec}
              step={0.5}
              value={playhead}
              onChange={e => {
                const nextTime = Number(e.target.value);
                setPlayhead(nextTime);
                if (audioRef.current && playableUrl) audioRef.current.currentTime = nextTime;
              }}
              className={styles['timeline-slider']}
            />
          </div>

          <div className={styles['field']}>
            <label>Lời giới thiệu hiển thị trước khi phát</label>
            <textarea
              className={styles['textarea']}
              maxLength={240}
              value={active.bubble_text}
              onChange={e => updateTrack({ bubble_text: e.target.value })}
            />
            <small style={{ color: '#928f86' }}>
              {active.bubble_text.length} / 240 ký tự · {active.language === 'vi' ? 'Tiếng Việt' : 'Tiếng Anh'}
            </small>
          </div>
        </section>

        {/* Right: Caption Cues Editor */}
        <section className={styles['card']}>
          <div className={styles['inspector-head']}>
            <div>
              <h2 className={styles['inspector-title']}>
                Phụ đề · tùy chọn ({active.cues.length})
              </h2>
              <small style={{ color: '#928f86' }}>
                Nhập tệp VTT hoặc thêm từng đoạn phụ đề và đặt thời gian hiển thị.
              </small>
            </div>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              <input
                ref={vttFileRef}
                type="file"
                accept=".vtt,text/vtt"
                style={{ display: 'none' }}
                onChange={e => {
                  const file = e.target.files?.[0];
                  if (!file) return;
                  void file.text().then(text => {
                    const parsed = parseVttToCues(text);
                    if (parsed.length > 0) updateTrack({ cues: parsed });
                  });
                }}
              />
              <button
                type="button"
                className={`${styles['btn']} ${styles['btn-xs']}`}
                onClick={() => vttFileRef.current?.click()}
              >
                Nhập phụ đề VTT
              </button>
              <button type="button" className={`${styles['btn']} ${styles['btn-xs']}`} onClick={exportVtt}>
                Tải phụ đề VTT
              </button>
              <button
                type="button"
                className={`${styles['btn']} ${styles['btn-primary']} ${styles['btn-xs']}`}
                onClick={addCueAtPlayhead}
              >
                + Thêm phụ đề tại thời điểm đang chọn
              </button>
            </div>
          </div>

          {conflicts.length > 0 && (
            <div className={styles['warn-banner']}>
              ! {conflicts.length} xung đột thời gian · {conflicts[0]}
            </div>
          )}

          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {active.cues.map((cue, idx) => {
              const isPlayingNow = playhead >= cue.start_sec && playhead <= cue.end_sec;
              const isOverlapping = idx > 0 && cue.start_sec < active.cues[idx - 1].end_sec;
              return (
                <div
                  key={cue.id}
                  className={styles['keyframe-item']}
                  style={{
                    borderColor: isOverlapping
                      ? '#c9372c'
                      : isPlayingNow
                        ? '#fa500f'
                        : undefined,
                    background: isPlayingNow ? '#fff8f5' : '#ffffff',
                  }}
                >
                  <div className={styles['keyframe-top']}>
                    <span>
                      #{String(idx + 1).padStart(2, '0')}
                      {isPlayingNow ? ' · Đang chọn' : ''}
                    </span>
                    <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                      {isOverlapping && (
                        <span className={styles['error-text']}>Trùng thời gian với cue trước</span>
                      )}
                      <button
                        type="button"
                        className={`${styles['btn']} ${styles['btn-xs']}`}
                        onClick={() => setPlayhead(cue.start_sec)}
                      >
                        Nhảy tới
                      </button>
                      <button
                        type="button"
                        className={`${styles['btn']} ${styles['btn-xs']}`}
                        onClick={() =>
                          updateTrack({ cues: active.cues.filter(c => c.id !== cue.id) })
                        }
                      >
                        Xóa
                      </button>
                    </div>
                  </div>

                  <div className={styles['vec3-grid']} style={{ gridTemplateColumns: '110px 110px minmax(0,1fr)' }}>
                    <div className={styles['field']}>
                      <label>Bắt đầu (giây)</label>
                      <input
                        type="number"
                        step="0.1"
                        className={styles['input']}
                        value={cue.start_sec}
                        onChange={e => updateCue(cue.id, { start_sec: Number(e.target.value) || 0 })}
                      />
                    </div>
                    <div className={styles['field']}>
                      <label>Kết thúc (giây)</label>
                      <input
                        type="number"
                        step="0.1"
                        className={styles['input']}
                        value={cue.end_sec}
                        onChange={e => updateCue(cue.id, { end_sec: Number(e.target.value) || 0 })}
                      />
                    </div>
                    <div className={styles['field']}>
                      <label>Nội dung phụ đề (tiếng Việt)</label>
                      <input
                        className={styles['input']}
                        value={cue.text_vi}
                        onChange={e => updateCue(cue.id, { text_vi: e.target.value })}
                      />
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      </div>
    </div>
  );
}
