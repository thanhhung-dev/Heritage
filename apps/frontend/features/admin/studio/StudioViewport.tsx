'use client';
import { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import HeritageCanvas from '@/features/tour/three/HeritageCanvas';
import type { TourEngine } from '@/features/tour/three/tour-engine';
import type { EditorPose } from '@/features/tour/dev/scene-draft';
import type { TourContent } from '@/lib/heritage';
import type { HeritageSkyPreset, HeritageWater } from '@/types/heritage';
import { studioClient } from '../heritages/studio-client';
import type { StudioCameraConfig, StudioEnvironmentConfig, StudioExploreAreaConfig } from '../content-adapter';
import { createStudioCameraSampler, getStudioPose, resolveStudioModel, studioCameraIssues, type CameraEndpoint } from './studio-editor';
import styles from './studio.module.css';
import { createStudioGuides } from './studio-guides';

export interface StudioViewportHandle {
  capture: (endpoint: CameraEndpoint) => void; show: (endpoint: CameraEndpoint) => void; stop: () => void;
  readPose: () => EditorPose | null; seek: (seconds: number) => void;
  worldBounds: () => { min: { x:number; y:number; z:number }; max: { x:number; y:number; z:number } } | null;
}
interface Props {
  sceneId: number; revision?: string; camera: StudioCameraConfig; pathUrl: string | null;
  environment: StudioEnvironmentConfig; water: HeritageWater | null;
  exploreArea: StudioExploreAreaConfig;
  useInterior?: boolean;
  selectedKeyframeId?: string;
  endpoint: CameraEndpoint; narrationUrl: string | null; busy: boolean;
  onEndpoint: (endpoint: CameraEndpoint) => void;
  onCapture: (endpoint: CameraEndpoint, pose: EditorPose) => void;
  onReadyChange: (ready: boolean) => void;
  onSetupModel: () => void;
}
const time = (seconds: number) => `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;

const StudioViewport = forwardRef<StudioViewportHandle, Props>(function StudioViewport({ sceneId, revision, camera, pathUrl,
  environment, water, exploreArea, useInterior, selectedKeyframeId, endpoint, narrationUrl, busy, onEndpoint, onCapture, onReadyChange, onSetupModel }, ref) {
  const [content, setContent] = useState<TourContent | null>(null);
  const [loadError, setLoadError] = useState('');
  const [modelError, setModelError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [progress, setProgress] = useState(0);
  const [engine, setEngine] = useState<TourEngine | null>(null);
  const [pathReady, setPathReady] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const [audioDuration, setAudioDuration] = useState(0);
  const [pathDuration, setPathDuration] = useState(0), [refining, setRefining] = useState(false);
  const [transfer, setTransfer] = useState({ loaded:0, total:0 });
  const [audioError, setAudioError] = useState(false);
  const [environmentError, setEnvironmentError] = useState('');
  const [explorePreview, setExplorePreview] = useState(false);
  const [showGrid, setShowGrid] = useState(false), [showGuides, setShowGuides] = useState(false), [showBounds, setShowBounds] = useState(true);
  const viewportElement = useRef<HTMLElement>(null);
  const [message, setMessage] = useState('');
  const audio = useRef<HTMLAudioElement>(null);
  const frame = useRef(0);
  const playbackToken = useRef(0);
  const elapsed = useRef(0);
  const playingRef = useRef(false);
  const fittedPose = useRef<EditorPose | null>(null);
  const duration = camera.mode === 'path' && pathDuration > 0 ? Math.max(pathDuration, audioDuration) : camera.duration_sec;
  const sampleCamera = useMemo(() => createStudioCameraSampler({ ...camera, loop:false }), [camera]);
  const modelUrl = content ? resolveStudioModel(content, sceneId, pathUrl, useInterior) : null;
  const sourceScene = content && [content.payload.overview, ...content.payload.scenes].find(scene => scene?.id === sceneId);
  const issues = studioCameraIssues(camera, pathUrl);
  const canPreview = !!engine && !busy && !modelError && !loadError && issues.length === 0 && (camera.mode !== 'path' || pathReady);

  const stop = useCallback(() => {
    playbackToken.current += 1;
    cancelAnimationFrame(frame.current);
    audio.current?.pause();
    playingRef.current = false;
    setPlaying(false);
    setExplorePreview(false);
  }, []);
  useEffect(() => { stop(); setModelError(''); setProgress(0); }, [modelUrl, stop]);

  useEffect(() => {
    const controller = new AbortController();
    setLoadError('');
    void studioClient.preview(sceneId, controller.signal).then(data => {
      if (!controller.signal.aborted) setContent(data);
    }).catch(error => { if (!controller.signal.aborted) setLoadError(error instanceof Error ? error.message : 'Không tải được dữ liệu 3D.'); });
    return () => controller.abort();
  }, [sceneId, revision, attempt]);

  const ready = useCallback((value: TourEngine | null) => {
    const pose = value?.getCameraPose();
    fittedPose.current = pose ? { position:pose.position.toArray(), target:pose.target.toArray(), up:pose.up.toArray(), fov:pose.fov } : null;
    setEngine(value);
  }, []);
  const failed = useCallback((error: string) => { setModelError(error === 'WEBGL_UNSUPPORTED' ? 'Trình duyệt không hỗ trợ WebGL.' : error); }, []);
  const applyPose = useCallback((pose: EditorPose) => engine?.restoreCameraPose({
    position: new THREE.Vector3(...pose.position), target: new THREE.Vector3(...pose.target),
    up: new THREE.Vector3(...pose.up), fov: pose.fov,
  }), [engine]);

  useEffect(() => {
    onReadyChange(!!engine && !busy && !modelError && !loadError && !playing);
    return () => onReadyChange(false);
  }, [engine, busy, modelError, loadError, playing, onReadyChange]);

  useEffect(() => {
    if (!engine) return;
    engine.stopCameraTimeline();
    engine.releaseHighlightDolly();
    engine.exitExplore();
    engine.setInteractiveHighlights([]);
    const restore = engine.enableCameraEditing();
    return () => { stop(); restore(); };
  }, [engine, stop]);

  useEffect(() => {
    stop();
    if (!engine) return;
    let cancelled = false;
    setPathReady(false);
    setPathDuration(0);
    if (camera.mode === 'path' && pathUrl) {
      void engine.setCameraPath(pathUrl).then(loaded => {
        if (cancelled) return;
        setPathReady(loaded);
        if (loaded) setPathDuration(engine.getCameraPathDuration());
        setMessage(loaded ? '' : 'Không đọc được camera/animation trong GLB path. Chọn lại file hoặc chuyển sang A → B.');
        if (loaded) { engine.setPlaybackTime(0, false); engine.applyCameraPathStart(0); }
      }).catch(error => { if (!cancelled) setMessage(error instanceof Error ? error.message : 'Không tải được GLB camera path.'); });
    } else { engine.stopCameraPath(); setMessage(''); }
    return () => { cancelled = true; engine.stopCameraPath(); };
  }, [engine, camera.mode, pathUrl, stop]);

  useEffect(() => {
    stop();
    elapsed.current = 0;
    setSeconds(0);
    if (camera.mode === 'ab' && issues.length === 0) applyPose(getStudioPose(camera, endpoint));
    if (camera.mode === 'keyframes') {
      const time = camera.keyframes.find(shot => shot.id === selectedKeyframeId)?.time_sec ?? 0;
      const pose = sampleCamera(time); if (pose) { elapsed.current = time; setSeconds(time); applyPose(pose); }
    }
  // Editing camera values should reposition only the active authored endpoint.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [camera, endpoint, selectedKeyframeId, applyPose, stop]);

  useEffect(() => {
    if (!engine) return;
    let active = true; setEnvironmentError('');
    const sky: HeritageSkyPreset = { id: sourceScene?.sky?.id ?? 0, name: environment.sky_preset,
      ...sourceScene?.sky, elevation: environment.sun_elevation, azimuth: environment.sun_azimuth, exposure: environment.exposure,
      turbidity: environment.turbidity ?? sourceScene?.sky?.turbidity ?? null,
      rayleigh: environment.rayleigh ?? sourceScene?.sky?.rayleigh ?? null,
      cloudCoverage: environment.cloud_coverage ?? sourceScene?.sky?.cloudCoverage ?? null,
      cloudDensity: environment.cloud_density ?? sourceScene?.sky?.cloudDensity ?? null,
      light_settings: { ...sourceScene?.sky?.light_settings, hemi: { intensity: environment.ambient_intensity },
        fog: { color: environment.fog_color, density: environment.fog_enabled ? 2 / environment.fog_far : 0 } } };
    void engine.setSky(sky, environment).catch(error => {
      if (active) setEnvironmentError(error instanceof Error ? error.message : 'Không tải được môi trường HDRI.');
    });
    return () => { active = false; };
  }, [engine, environment, sourceScene]);
  useEffect(() => { engine?.setWater(water); }, [engine, water]);
  useEffect(() => {
    setRefining(false);
    return engine?.onRefiningChange(setRefining);
  }, [engine]);
  useEffect(() => {
    if (!engine) return;
    const guides = createStudioGuides(engine.getWorldBounds(), camera, exploreArea, { grid:showGrid, camera:showGuides, bounds:showBounds && !playing });
    const detach = engine.attachEditorObject(guides.root);
    return () => { detach(); guides.dispose(); };
  }, [engine, camera, exploreArea, showGrid, showGuides, showBounds, playing]);
  useEffect(() => {
    if (!engine || !explorePreview || !exploreArea.enabled) return;
    engine.setExploreSettings(exploreArea);
    engine.setExploreArea({ center: (['x', 'y', 'z'] as const).map(axis => (exploreArea.min_bounds[axis] + exploreArea.max_bounds[axis]) / 2) as [number, number, number],
      extents: (['x', 'y', 'z'] as const).map(axis => (exploreArea.max_bounds[axis] - exploreArea.min_bounds[axis]) / 2) as [number, number, number],
      rotation: [0, Math.sin((exploreArea.rotation_y_deg ?? 0) * Math.PI / 360), 0, Math.cos((exploreArea.rotation_y_deg ?? 0) * Math.PI / 360)] });
    applyPose({ position: [exploreArea.spawn_pos.x, exploreArea.spawn_pos.y, exploreArea.spawn_pos.z],
      target: [exploreArea.spawn_target.x, exploreArea.spawn_target.y, exploreArea.spawn_target.z], up: [0, 1, 0], fov: camera.fov });
    engine.enterExplore(exploreArea.mode === 'walk' ? 'walk' : 'orbit');
    return () => { engine.exitExplore(); engine.setExploreArea(null); engine.setExploreSettings(null); };
  }, [engine, explorePreview, exploreArea, applyPose, camera.fov]);
  useEffect(() => { if (busy) stop(); }, [busy, stop]);
  useEffect(() => { stop(); setAudioDuration(0); setAudioError(false); }, [narrationUrl, stop]);
  useEffect(() => {
    const element = audio.current;
    return () => { playbackToken.current += 1; cancelAnimationFrame(frame.current); element?.pause(); };
  }, []);

  function sample(next: number) {
    if (!engine) return;
    if (camera.mode === 'path') { engine.setPlaybackTime(next, false); engine.applyCameraPathStart(0); }
    else {
      const pose = sampleCamera(next);
      if (pose) applyPose(pose);
    }
  }

  function seek(next: number) {
    stop();
    const clamped = Math.max(0, Math.min(duration, next));
    elapsed.current = clamped; setSeconds(clamped);
    if (audio.current && audioDuration > 0) audio.current.currentTime = Math.min(clamped, audioDuration);
    sample(clamped);
  }

  async function play() {
    if (playingRef.current) { stop(); return; }
    if (!canPreview) return;
    const token = ++playbackToken.current;
    const start = elapsed.current >= duration ? 0 : elapsed.current;
    const player = audio.current;
    const useAudio = !!player && audioDuration > start && !audioError;
    playingRef.current = true;
    setPlaying(true);
    if (useAudio) {
      player.currentTime = start;
      try { await player.play(); } catch {
        if (token === playbackToken.current) { setMessage('Không phát được audio. Bấm phát lại sau khi kiểm tra quyền âm thanh.'); stop(); }
        return;
      }
    }
    if (token !== playbackToken.current) return;
    const started = performance.now();
    const tick = (now: number) => {
      if (token !== playbackToken.current) return;
      const next = Math.min(duration, useAudio && audioDuration >= duration ? player.currentTime : start + (now - started) / 1000);
      elapsed.current = next; setSeconds(next); sample(next);
      if (next >= duration) {
        if (camera.loop) { elapsed.current = 0; if (useAudio) player.currentTime = 0; stop(); void play(); }
        else stop();
        return;
      }
      frame.current = requestAnimationFrame(tick);
    };
    frame.current = requestAnimationFrame(tick);
  }

  useImperativeHandle(ref, () => ({ stop, seek, worldBounds() {
    const box = engine?.getWorldBounds();
    return box && !box.isEmpty() ? { min:{ x:box.min.x, y:box.min.y, z:box.min.z }, max:{ x:box.max.x, y:box.max.y, z:box.max.z } } : null;
  }, readPose() {
    if (!engine || busy || modelError || loadError || playingRef.current) return null;
    const pose = engine.getCameraPose();
    return { position: pose.position.toArray(), target: pose.target.toArray(), up: pose.up.toArray(), fov: pose.fov };
  }, show(target) {
    stop();
    if (!engine || camera.mode !== 'ab' || issues.length) return;
    onEndpoint(target); applyPose(getStudioPose(camera, target));
  }, capture(target) {
    if (!engine || busy || camera.mode !== 'ab' || playingRef.current) return;
    const pose = engine.getCameraPose();
    onCapture(target, { position: pose.position.toArray(), target: pose.target.toArray(), up: pose.up.toArray(), fov: pose.fov });
    setMessage(`Đã lấy góc ${target === 'start' ? 'A' : 'B'}. Bấm Lưu phân cảnh để ghi dữ liệu.`);
  } }));

  return <section ref={viewportElement} className={styles['viewport-col']} aria-label="Trình chỉnh sửa 3D trực tiếp">
    <div className={styles['viewport-toolbar']}><div className={styles['vp-group']}><span className={styles['live-dot']} />EDITOR 3D · TRỰC TIẾP</div>
      <div className={styles['vp-group']}><button type="button" className={styles['vp-btn']} disabled={!engine || !fittedPose.current || busy || playing || camera.mode === 'path'}
        onClick={() => { engine?.exitExplore(); stop(); if (fittedPose.current) applyPose(fittedPose.current); setMessage('Đã đưa model về khung nhìn. Lấy góc camera để lưu vị trí này.'); }}>Vừa khung model</button>
        <button type="button" className={styles['vp-btn']} disabled={!engine || !exploreArea.enabled || busy || playing} aria-pressed={explorePreview}
        onClick={() => { const next = !explorePreview; stop(); setExplorePreview(next); }}>{explorePreview ? 'Thoát khám phá' : 'Thử khám phá'}</button>{(['start', 'end'] as const).map(target => <button type="button" key={target} className={`${styles['vp-btn']} ${endpoint === target ? styles['vp-btn-active'] : ''}`}
        disabled={!engine || camera.mode !== 'ab' || busy} aria-pressed={endpoint === target} onClick={() => { stop(); onEndpoint(target); applyPose(getStudioPose(camera, target)); }}>
        Góc {target === 'start' ? 'A' : 'B'}</button>)}</div></div>
    <div className={styles['viewport-toolbar']} aria-label="Hướng dẫn trên model">
      <button type="button" className={styles['vp-btn']} aria-pressed={showGrid} onClick={() => setShowGrid(value => !value)}>Lưới: {showGrid ? 'Bật' : 'Tắt'}</button>
      <button type="button" className={styles['vp-btn']} aria-pressed={showGuides} onClick={() => setShowGuides(value => !value)}>Đường camera</button>
      <button type="button" className={styles['vp-btn']} aria-pressed={showBounds} onClick={() => setShowBounds(value => !value)}>Vùng khám phá</button>
      <button type="button" className={styles['vp-btn']} onClick={() => {
        const action = document.fullscreenElement ? document.exitFullscreen() : viewportElement.current?.requestFullscreen();
        void action?.catch(() => setMessage('Trình duyệt không cho phép chế độ toàn màn hình.'));
      }}>Toàn màn hình</button>
    </div>
    <div className={styles['editor-stage']}>
      {content && !loadError && modelUrl && <HeritageCanvas key={attempt} modelUrl={modelUrl} onReady={ready} onError={failed}
        onProgress={value => { setProgress(value.ratio); setTransfer({ loaded:value.loaded, total:value.total }); }} viewportClassName={styles['editor-canvas']} />}
      {(!content || loadError || !modelUrl || modelError || !engine) && <div className={styles['stage-overlay']} role={loadError || modelError ? 'alert' : 'status'}>
        <strong>{loadError || modelError || (!content ? 'Đang tải dữ liệu phân cảnh…' : !modelUrl ? 'Chưa có model cho phân cảnh' : `Đang tải model… ${Math.round(progress * 100)}%`)}</strong>
        {content && modelUrl && !loadError && !modelError && <><progress aria-label="Tiến độ tải model" max={1} value={transfer.total > 0 ? progress : undefined} />
          <p>{(transfer.loaded / 1024**2).toFixed(1)} MiB{transfer.total > 0 ? ` / ${(transfer.total / 1024**2).toFixed(1)} MiB` : ' · Đang nhận dữ liệu'}{progress >= 1 ? ' · Đang giải mã model' : ''}</p></>}
        {content && !modelUrl && !loadError && <><p>Thêm model đầu tiên để bắt đầu xây dựng câu chuyện và góc quay.</p>
          <button type="button" className={`${styles['btn']} ${styles['btn-primary']}`} disabled={busy} onClick={onSetupModel}>Chọn GLB từ R2</button>
          <p>Hoặc tải file .glb ở cột tài nguyên · Tối đa 512 MiB.</p></>}
        {(loadError || modelError) && <button type="button" className={styles['btn']} onClick={() => { setModelError(''); setProgress(0); setAttempt(value => value + 1); }}>Thử lại</button>}
      </div>}
      {engine && <div className={styles['editor-hud']}><span>{camera.mode === 'path' ? 'GLB camera path' : camera.mode === 'keyframes' ? `${camera.keyframes.length} góc quay` : `Đang chỉnh góc ${endpoint === 'start' ? 'A' : 'B'}`}</span><span>{water ? 'Mặt nước bật' : 'Mặt nước tắt'}</span></div>}
      {(playing || busy) && <div className={styles['canvas-lock']} aria-hidden="true" />}
    </div>
    <div className={styles['vp-timeline']} aria-label="Timeline preview camera">
      <div className={styles['timeline-top']}><strong>{camera.mode === 'path' ? 'CAMERA PATH' : camera.mode === 'keyframes' ? 'KEYFRAMES' : 'CAMERA A → B'}</strong><span>{time(seconds)} / {time(duration)} · {audioDuration > 0 ? 'Camera + thuyết minh' : 'Thời lượng camera'}</span></div>
      <div className={styles['transport-row']}><button type="button" className={styles['vp-btn']} disabled={!canPreview} aria-label={playing ? 'Tạm dừng preview' : 'Phát preview'} onClick={() => void play()}>{playing ? 'Ⅱ Dừng' : '▶ Phát'}</button>
        <input className={styles['timeline-slider']} type="range" aria-label="Thời điểm preview" min={0} max={Number.isFinite(duration) && duration > 0 ? duration : 12} step="any"
          value={Math.min(seconds, duration || 12)} disabled={!canPreview} onChange={event => seek(Number(event.target.value))} />
        <button type="button" className={styles['vp-btn']} disabled={!canPreview} onClick={() => seek(0)}>Về đầu</button></div>
      {camera.mode === 'keyframes' && <div className={styles['shot-markers']} aria-label="Các góc quay trên timeline">{camera.keyframes.map((shot, index) =>
        <button type="button" key={shot.id} className={styles['vp-btn']} disabled={!canPreview} aria-label={`Tua tới góc quay ${index + 1}`}
          aria-pressed={Math.abs(seconds - shot.time_sec) < 0.05} onClick={() => seek(shot.time_sec)}>◆ {shot.label || `Góc ${index + 1}`} · {shot.time_sec}s</button>)}</div>}
      <p className={styles['timeline-feedback']} role="status" aria-live="polite">{issues[0] || environmentError || message || (audioError ? 'Không tải được audio; vẫn có thể preview camera.' : 'Preview bản đang chỉnh · Chưa lưu sẽ chưa cập nhật database')}</p>
    </div>
    <div className={styles['vp-statusbar']}><span>Kéo: xoay · Chuột phải: di chuyển · Cuộn: zoom</span><span role="status">{engine ? refining ? 'Model đã hiện · Texture đang hoàn thiện' : 'Model sẵn sàng' : 'Đang chờ model'}{camera.mode === 'path' && pathDuration > 0 ? ` · GLB path ${pathDuration.toFixed(2)}s` : ''}</span></div>
    {narrationUrl && <audio ref={audio} src={narrationUrl} preload="metadata" onLoadedMetadata={event => {
      const value = event.currentTarget.duration; if (Number.isFinite(value) && value > 0) setAudioDuration(value);
    }} onError={() => { stop(); setAudioError(true); }} />}
  </section>;
});
export default StudioViewport;
