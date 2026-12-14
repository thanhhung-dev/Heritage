'use client';
import { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import HeritageCanvas from '@/features/tour/three/HeritageCanvas';
import type { TourEngine } from '@/features/tour/three/tour-engine';
import type { EditorPose } from '@/features/tour/dev/scene-draft';
import type { HeritageInteractiveHighlight, HeritageSkyPreset, HeritageWater } from '@/types/heritage';
import type { StudioCameraConfig, StudioEnvironmentConfig, StudioExploreAreaConfig, StudioHotspotItem } from '../content-adapter';
import { createStudioCameraSampler, getStudioPose, studioCameraIssues, type CameraEndpoint } from './studio-editor';
import styles from './studio.module.css';
import { createStudioGuides } from './studio-guides';
import { frameStudioBounds } from './studio-framing';

export interface StudioViewportHandle {
  capture: (endpoint: CameraEndpoint) => void; show: (endpoint: CameraEndpoint) => void; stop: () => void;
  readPose: () => EditorPose | null; seek: (seconds: number) => void;
  focusPose: (position: { x: number; y: number; z: number }, target: { x: number; y: number; z: number }) => void;
  worldBounds: () => { min: { x:number; y:number; z:number }; max: { x:number; y:number; z:number } } | null;
  readHotspotPin: () => { id: number; pin: { x: number; y: number; z: number } } | null;
}
interface Props {
  sceneId: number; modelUrl: string | null; sky: HeritageSkyPreset | null; camera: StudioCameraConfig; pathUrl: string | null;
  environment: StudioEnvironmentConfig; water: HeritageWater | null;
  exploreArea: StudioExploreAreaConfig;
  selectedKeyframeId?: string;
  hotspotMode?: boolean;
  hotspots?: StudioHotspotItem[];
  selectedHotspotId?: number;
  onSelectHotspot?: (id: number) => void;
  onMoveHotspot?: (id: number, pos: { x: number; y: number; z: number }) => void;
  endpoint: CameraEndpoint; narrationUrl: string | null; busy: boolean;
  onEndpoint: (endpoint: CameraEndpoint) => void;
  onCapture: (endpoint: CameraEndpoint, pose: EditorPose) => void;
  onReadyChange: (ready: boolean) => void;
  onSetupModel: () => void;
  onAudioDuration?: (seconds: number) => void;
}
const time = (seconds: number) => `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;

const StudioViewport = forwardRef<StudioViewportHandle, Props>(function StudioViewport({ sceneId, modelUrl, sky:sourceSky, camera, pathUrl,
  environment, water, exploreArea, selectedKeyframeId, hotspotMode, hotspots, selectedHotspotId, onSelectHotspot, onMoveHotspot,
  endpoint, narrationUrl, busy, onEndpoint, onCapture, onReadyChange, onSetupModel, onAudioDuration }, ref) {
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
  const [viewMode, setViewMode] = useState<'orbit' | 'camera'>('orbit');
  const viewModeRef = useRef(viewMode); viewModeRef.current = viewMode;
  const duration = audioDuration > 0
    ? Math.max(camera.mode === 'path' && pathDuration > 0 ? pathDuration : camera.duration_sec, audioDuration)
    : camera.duration_sec;
  const sampleCamera = useMemo(() => createStudioCameraSampler({ ...camera, duration_sec: duration, loop: false }), [camera, duration]);
  const issues = studioCameraIssues(camera, pathUrl);
  const canPreview = !!engine && !busy && !modelError && issues.length === 0 && (camera.mode !== 'path' || pathReady);

  const stop = useCallback(() => {
    playbackToken.current += 1;
    cancelAnimationFrame(frame.current);
    audio.current?.pause();
    playingRef.current = false;
    setPlaying(false);
    setExplorePreview(false);
  }, []);
  useEffect(() => { stop(); setModelError(''); setProgress(0); setTransfer({ loaded:0,total:0 }); setViewMode('orbit'); }, [modelUrl, stop]);

  const fitModel = useCallback((value: TourEngine) => {
    const box = value.getWorldBounds(), canvas = viewportElement.current?.querySelector('canvas'), rect = canvas?.getBoundingClientRect();
    const pose = box && rect?.height ? frameStudioBounds(box, rect.width / rect.height) : null;
    if (pose) {
      value.restoreCameraPose({ position:new THREE.Vector3(...pose.position), target:new THREE.Vector3(...pose.target), up:new THREE.Vector3(...pose.up), fov:pose.fov });
      fittedPose.current = pose;
    }
  }, []);
  const ready = useCallback((value: TourEngine | null) => {
    const pose = value?.getCameraPose();
    fittedPose.current = pose ? { position:pose.position.toArray(), target:pose.target.toArray(), up:pose.up.toArray(), fov:pose.fov } : null;
    setViewMode('orbit');
    if (value) fitModel(value);
    setEngine(value);
  }, [fitModel]);
  const failed = useCallback((error: string) => { setModelError(error === 'WEBGL_UNSUPPORTED' ? 'Your browser does not support WebGL.' : error); }, []);
  const applyPose = useCallback((pose: EditorPose) => engine?.restoreCameraPose({
    position: new THREE.Vector3(...pose.position), target: new THREE.Vector3(...pose.target),
    up: new THREE.Vector3(...pose.up), fov: pose.fov,
  }), [engine]);

  useEffect(() => {
    onReadyChange(!!engine && !busy && !modelError && !playing);
    return () => onReadyChange(false);
  }, [engine, busy, modelError, playing, onReadyChange]);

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
        setMessage(loaded ? '' : 'Could not find a camera/animation in this GLB path. Choose another file or switch to A → B.');
        if (loaded && viewModeRef.current === 'camera') { engine.setPlaybackTime(0, false); engine.applyCameraPathStart(0); }
      }).catch(error => { if (!cancelled) setMessage(error instanceof Error ? error.message : 'Unable to load GLB camera path.'); });
    } else { engine.stopCameraPath(); setMessage(''); }
    return () => { cancelled = true; engine.stopCameraPath(); };
  }, [engine, camera.mode, pathUrl, stop]);

  useEffect(() => {
    stop();
    elapsed.current = 0;
    setSeconds(0);
    if (viewModeRef.current !== 'camera') return;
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
    const sky: HeritageSkyPreset = { id: sourceSky?.id ?? 0, name: environment.sky_preset,
      ...sourceSky, elevation: environment.sun_elevation, azimuth: environment.sun_azimuth, exposure: environment.exposure,
      turbidity: environment.turbidity ?? sourceSky?.turbidity ?? null,
      rayleigh: environment.rayleigh ?? sourceSky?.rayleigh ?? null,
      cloudCoverage: environment.cloud_coverage ?? sourceSky?.cloudCoverage ?? null,
      cloudDensity: environment.cloud_density ?? sourceSky?.cloudDensity ?? null,
      light_settings: { ...sourceSky?.light_settings, hemi: { intensity: environment.ambient_intensity },
        fog: { color: environment.fog_color, density: environment.fog_enabled ? 2 / environment.fog_far : 0 } } };
    void engine.setSky(sky, environment).catch(error => {
      if (active) setEnvironmentError(error instanceof Error ? error.message : 'Unable to load HDRI environment.');
    });
    return () => { active = false; };
  }, [engine, environment, sourceSky]);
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
  const onSelectHotspotRef = useRef(onSelectHotspot);
  onSelectHotspotRef.current = onSelectHotspot;
  const onMoveHotspotRef = useRef(onMoveHotspot);
  onMoveHotspotRef.current = onMoveHotspot;
  const hotspotAnchorRef = useRef<THREE.Object3D | null>(null);
  const pinMovedAt = useRef(0);
  const gizmoDirty = useRef(false);
  const publishPin = (id: number, pos: THREE.Vector3, fromGizmo = false) => {
    pinMovedAt.current = performance.now();
    gizmoDirty.current = fromGizmo;
    onMoveHotspotRef.current?.(id, {
      x: Number(pos.x.toFixed(3)), y: Number(pos.y.toFixed(3)), z: Number(pos.z.toFixed(3)),
    });
  };

  useEffect(() => {
    if (!engine) return;
    if (!hotspotMode) {
      engine.setHighlightAuthoring(null);
      engine.showHighlights(false);
      engine.setInteractiveHighlights([]);
      engine.selectHighlight(null);
      return;
    }
    engine.setHighlightAuthoring((id, position) => publishPin(id, new THREE.Vector3(...position), false));
    const items: HeritageInteractiveHighlight[] = (hotspots ?? [])
      .filter(h => h.visible)
      .map(h => ({
        id: h.id,
        popup_title: h.title,
        popup_text: h.popup_text,
        lens_pos: [h.pin_pos.x, h.pin_pos.y, h.pin_pos.z],
        lens_rot: null,
        lens_scale: [h.lens_scale?.x ?? 1, h.lens_scale?.y ?? 1, h.lens_scale?.z ?? 1],
        cam_pos: [h.cam_pos.x, h.cam_pos.y, h.cam_pos.z],
        cam_target: [h.cam_target.x, h.cam_target.y, h.cam_target.z],
        media_url: h.media_url || null,
        audio_url: h.audio_url || null,
        sort_order: h.sort_order,
      }));
    engine.setInteractiveHighlights(items);
    engine.selectHighlight(selectedHotspotId ?? null);
    return () => { engine.setHighlightAuthoring(null); engine.showHighlights(false); };
  }, [engine, hotspotMode, hotspots, selectedHotspotId]);

  useEffect(() => {
    if (!engine || !hotspotMode) return;
    return engine.onHighlightSelect(item => {
      if (item != null) onSelectHotspotRef.current?.(item.id);
    });
  }, [engine, hotspotMode]);

  useEffect(() => {
    if (!engine || !hotspotMode || selectedHotspotId == null) {
      hotspotAnchorRef.current = null;
      return;
    }
    const anchor = new THREE.Object3D();
    const activeHotspot = hotspots?.find(h => h.id === selectedHotspotId);
    if (activeHotspot) {
      anchor.position.set(activeHotspot.pin_pos.x, activeHotspot.pin_pos.y, activeHotspot.pin_pos.z);
    }
    hotspotAnchorRef.current = anchor;
    const detachObj = engine.attachEditorObject(anchor);
    const detachGizmo = engine.attachTransformGizmo(anchor, pos => publishPin(selectedHotspotId, pos, true));
    return () => {
      hotspotAnchorRef.current = null;
      detachGizmo();
      detachObj();
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps -- Re-mount gizmo only when selected hotspot ID or mode changes; coordinate edits sync below.
  }, [engine, hotspotMode, selectedHotspotId]);

  const activeHotspotPin = hotspotMode && selectedHotspotId != null
    ? hotspots?.find(h => h.id === selectedHotspotId)?.pin_pos
    : undefined;
  useEffect(() => {
    const anchor = hotspotAnchorRef.current;
    if (!anchor || !activeHotspotPin || performance.now() - pinMovedAt.current < 250) return;
    if (
      Math.abs(anchor.position.x - activeHotspotPin.x) > 1e-4 ||
      Math.abs(anchor.position.y - activeHotspotPin.y) > 1e-4 ||
      Math.abs(anchor.position.z - activeHotspotPin.z) > 1e-4
    ) {
      anchor.position.set(activeHotspotPin.x, activeHotspotPin.y, activeHotspotPin.z);
    }
  }, [activeHotspotPin]);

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
    setViewMode('camera');
    const clamped = Math.max(0, Math.min(duration, next));
    elapsed.current = clamped; setSeconds(clamped);
    if (audio.current && audioDuration > 0) audio.current.currentTime = Math.min(clamped, audioDuration);
    sample(clamped);
  }

  async function play() {
    if (playingRef.current) { stop(); return; }
    if (!canPreview) return;
    setViewMode('camera');
    const token = ++playbackToken.current;
    const start = elapsed.current >= duration ? 0 : elapsed.current;
    const player = audio.current;
    const useAudio = !!player && audioDuration > start && !audioError;
    playingRef.current = true;
    setPlaying(true);
    if (useAudio) {
      player.currentTime = start;
      try { await player.play(); } catch {
        if (token === playbackToken.current) { setMessage('Unable to play audio. Check audio permissions and press Play again.'); stop(); }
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

  useImperativeHandle(ref, () => ({ stop, seek, focusPose(position, target) {
    stop();
    if (!engine) return;
    setViewMode('orbit');
    applyPose({ position: [position.x, position.y, position.z], target: [target.x, target.y, target.z], up: [0, 1, 0], fov: camera.fov });
  }, worldBounds() {
    const box = engine?.getWorldBounds();
    return box && !box.isEmpty() ? { min:{ x:box.min.x, y:box.min.y, z:box.min.z }, max:{ x:box.max.x, y:box.max.y, z:box.max.z } } : null;
  }, readHotspotPin() {
    const anchor = hotspotAnchorRef.current;
    if (!gizmoDirty.current || !anchor || selectedHotspotId == null) return null;
    gizmoDirty.current = false;
    return { id: selectedHotspotId, pin: {
      x: Number(anchor.position.x.toFixed(3)), y: Number(anchor.position.y.toFixed(3)), z: Number(anchor.position.z.toFixed(3)),
    } };
  }, readPose() {
    if (!engine || busy || modelError || playingRef.current) return null;
    const pose = engine.getCameraPose();
    return { position: pose.position.toArray(), target: pose.target.toArray(), up: pose.up.toArray(), fov: pose.fov };
  }, show(target) {
    stop();
    if (!engine || camera.mode !== 'ab' || issues.length) return;
    setViewMode('camera');
    onEndpoint(target); applyPose(getStudioPose(camera, target));
  }, capture(target) {
    if (!engine || busy || camera.mode !== 'ab' || playingRef.current) return;
    const pose = engine.getCameraPose();
    onCapture(target, { position: pose.position.toArray(), target: pose.target.toArray(), up: pose.up.toArray(), fov: pose.fov });
    setMessage(`Captured Pose ${target === 'start' ? 'A' : 'B'}. Click Save scene to persist.`);
  } }));

  return <section ref={viewportElement} data-scene-id={sceneId} className={styles['viewport-col']} aria-label="Live 3D editor">
    <div className={styles['viewport-toolbar']}><div className={styles['vp-group']}><span className={styles['live-dot']} />3D EDITOR · LIVE</div>
      <div className={styles['vp-group']}><button type="button" className={styles['vp-btn']} disabled={!engine || !fittedPose.current || busy || playing}
        onClick={() => { engine?.exitExplore(); stop(); setViewMode('orbit'); if (engine) fitModel(engine); setMessage('Framed model in viewport. Capture a camera pose to save this view.'); }}>Fit model</button>
        <button type="button" className={styles['vp-btn']} disabled={!engine || !exploreArea.enabled || busy || playing} aria-pressed={explorePreview}
        onClick={() => { const next = !explorePreview; stop(); setExplorePreview(next); }}>{explorePreview ? 'Exit explore' : 'Test explore'}</button>{(['start', 'end'] as const).map(target => <button type="button" key={target} className={`${styles['vp-btn']} ${endpoint === target ? styles['vp-btn-active'] : ''}`}
        disabled={!engine || camera.mode !== 'ab' || busy} aria-pressed={viewMode === 'camera' && endpoint === target} onClick={() => { stop(); setViewMode('camera'); onEndpoint(target); applyPose(getStudioPose(camera, target)); }}>
        Pose {target === 'start' ? 'A' : 'B'}</button>)}</div></div>
    <div className={styles['viewport-toolbar']} aria-label="Viewport overlays">
      <button type="button" className={styles['vp-btn']} aria-pressed={showGrid} onClick={() => setShowGrid(value => !value)}>Grid: {showGrid ? 'On' : 'Off'}</button>
      <button type="button" className={styles['vp-btn']} aria-pressed={showGuides} onClick={() => setShowGuides(value => !value)}>Camera path</button>
      <button type="button" className={styles['vp-btn']} aria-pressed={showBounds} onClick={() => setShowBounds(value => !value)}>Explore bounds</button>
      <button type="button" className={styles['vp-btn']} onClick={() => {
        const action = document.fullscreenElement ? document.exitFullscreen() : viewportElement.current?.requestFullscreen();
        void action?.catch(() => setMessage('Browser blocked fullscreen mode.'));
      }}>Fullscreen</button>
    </div>
    <div className={styles['editor-stage']}>
      {modelUrl && <HeritageCanvas key={attempt} modelUrl={modelUrl} onReady={ready} onError={failed}
        onProgress={value => { setProgress(value.ratio); setTransfer({ loaded:value.loaded, total:value.total }); }} viewportClassName={styles['editor-canvas']} />}
      {(!modelUrl || modelError || !engine) && <div className={styles['stage-overlay']} role={modelError ? 'alert' : 'status'}>
        <strong>{modelError || (!modelUrl ? 'No model assigned to this scene' : `Loading model… ${Math.round(progress * 100)}%`)}</strong>
        {modelUrl && !modelError && <><progress aria-label="Model loading progress" max={1} value={transfer.total > 0 ? progress : undefined} />
          <p>{(transfer.loaded / 1024**2).toFixed(1)} MiB{transfer.total > 0 ? ` / ${(transfer.total / 1024**2).toFixed(1)} MiB` : ' · Receiving data'}{progress >= 1 ? ' · Decoding model' : ''}</p></>}
        {!modelUrl && <><p>Add your first 3D model to start authoring the story and camera poses.</p>
          <button type="button" className={`${styles['btn']} ${styles['btn-primary']}`} disabled={busy} onClick={onSetupModel}>Browse GLB from R2</button>
          <p>Or upload a .glb file from the Assets panel · Max 512 MiB.</p></>}
        {modelError && <button type="button" className={styles['btn']} onClick={() => { setModelError(''); setProgress(0); setAttempt(value => value + 1); }}>Retry</button>}
      </div>}
      {engine && <div className={styles['editor-hud']}><span>{camera.mode === 'path' ? 'GLB camera path' : camera.mode === 'keyframes' ? `${camera.keyframes.length} keyframes` : `Editing Pose ${endpoint === 'start' ? 'A' : 'B'}`}</span><span>{water ? 'Water On' : 'Water Off'}</span></div>}
      {(playing || busy) && <div className={styles['canvas-lock']} aria-hidden="true" />}
    </div>
    <div className={styles['vp-timeline']} aria-label="Camera preview timeline">
      <div className={styles['timeline-top']}><strong>{camera.mode === 'path' ? 'CAMERA PATH' : camera.mode === 'keyframes' ? 'KEYFRAMES' : 'CAMERA A → B'}</strong><span>{time(seconds)} / {time(duration)} · {audioDuration > 0 ? 'Camera + narration' : 'Camera duration'}</span></div>
      <div className={styles['transport-row']}><button type="button" className={styles['vp-btn']} disabled={!canPreview} aria-label={playing ? 'Pause preview' : 'Play preview'} onClick={() => void play()}>{playing ? 'Ⅱ Pause' : '▶ Play'}</button>
        <input className={styles['timeline-slider']} type="range" aria-label="Preview timestamp" min={0} max={Number.isFinite(duration) && duration > 0 ? duration : 12} step="any"
          value={Math.min(seconds, duration || 12)} disabled={!canPreview} onChange={event => seek(Number(event.target.value))} />
        <button type="button" className={styles['vp-btn']} disabled={!canPreview} onClick={() => seek(0)}>Reset</button></div>
      {camera.mode === 'keyframes' && <div className={styles['shot-markers']} aria-label="Timeline keyframes">{camera.keyframes.map((shot, index) =>
        <button type="button" key={shot.id} className={styles['vp-btn']} disabled={!canPreview} aria-label={`Seek to keyframe ${index + 1}`}
          aria-pressed={Math.abs(seconds - shot.time_sec) < 0.05} onClick={() => seek(shot.time_sec)}>◆ {shot.label || `Pose ${index + 1}`} · {shot.time_sec}s</button>)}</div>}
      <p className={styles['timeline-feedback']} role="status" aria-live="polite">{issues[0] || environmentError || message || (audioError ? 'Audio failed to load; camera preview is still available.' : 'Live draft preview · Unsaved changes will not update the database')}</p>
    </div>
    <div className={styles['vp-statusbar']}><span>Drag: orbit · Right-drag: pan · Scroll: zoom</span><span role="status">{engine ? refining ? 'Model visible · Refining textures' : 'Model ready' : 'Waiting for model'}{camera.mode === 'path' && pathDuration > 0 ? ` · GLB path ${pathDuration.toFixed(2)}s` : ''}</span></div>
    {narrationUrl && <audio ref={audio} src={narrationUrl} preload="auto" onLoadedMetadata={event => {
      const value = event.currentTarget.duration; if (Number.isFinite(value) && value > 0) { setAudioDuration(value); onAudioDuration?.(value); }
    }} onError={() => { stop(); setAudioError(true); }} />}
  </section>;
});
export default StudioViewport;
