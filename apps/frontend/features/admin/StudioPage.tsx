'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import { listTourScenes, loadStudioSceneBundle, saveSceneAudioOnly, saveStudioSceneBundle,
  type AudioTrackItem, type HeritageAdminItem, type StudioSceneBundle, type TourSceneItem } from './content-adapter';
import AudioPanel from './AudioPanel';
import HotspotPanel from './HotspotPanel';
import { uploadHeritageAsset } from './heritages/asset-client';
import { AdminApiError } from './api';
import DraftPreviewPanel from './studio/DraftPreviewPanel';
import StudioInspector, { type StudioInspectorTab } from './studio/StudioInspector';
import StudioCameraPanel from './studio/StudioCameraPanel';
import { bridgeWaterPreset } from '@/lib/scene-water';
import StudioWaterPanel from './studio/StudioWaterPanel';
import StudioViewport, { type StudioViewportHandle } from './studio/StudioViewport';
import { captureStudioPose, resolveStudioWorld, type CameraEndpoint } from './studio/studio-editor';
import { studioDraftIssues } from './studio/studio-validation';
import styles from './studio/studio.module.css';
import StudioNarrativePanel from './studio/StudioNarrativePanel';
import StudioKeyframePanel from './studio/StudioKeyframePanel';
import { appendStudioKeyframe, captureStudioKeyframe } from './studio/studio-keyframes';
import StudioModelPicker, { type StudioPickerTarget } from './studio/StudioModelPicker';
import { studioClient } from './heritages/studio-client';
import StudioStoryboardPanel from './studio/StudioStoryboardPanel';
import StudioShotDialog from './studio/StudioShotDialog';
import { moveStudioStoryScene } from './studio/studio-story';
import { heritageAdminClient } from './heritages/client';
import type { StudioStoryboard, StudioStoryScene, StudioModelPurpose } from '@/types/studio';
import StudioAssetsPanel from './studio/StudioAssetsPanel';
import StudioPreflightPanel from './studio/StudioPreflightPanel';
import { StudioHistory } from './studio/studio-history';

interface StudioDraftState { bundle: StudioSceneBundle; scene: TourSceneItem }

type StudioModule = StudioInspectorTab | 'story' | 'water' | 'hotspots' | 'audio' | 'preview';
const modules: { id: StudioModule; label: string }[] = [
  { id: 'story', label: 'Story' },
  { id: 'camera_ab', label: 'Camera A → B' }, { id: 'camera_path', label: 'Camera Path' },
  { id: 'environment', label: 'Environment' }, { id: 'water', label: 'Water' },
  { id: 'explore', label: 'Explore Area' }, { id: 'hotspots', label: 'Hotspots' },
  { id: 'audio', label: 'Audio & Transcript' }, { id: 'preview', label: 'Saved Preview' },
];

export default function StudioPage() {
  const params = useParams<{ sceneId: string }>();
  const sceneId = Number(params.sceneId);
  if (!Number.isSafeInteger(sceneId) || sceneId <= 0) return <section className={styles['panel-workspace']}>
    <h1>Scene not found</h1><p>Invalid scene ID.</p><Link href="/admin/heritages">Back to Heritages</Link></section>;
  return <StudioWorkspace key={sceneId} sceneId={sceneId} />;
}

function StudioWorkspace({ sceneId }: { sceneId: number }) {
  const router = useRouter();
  const search = useSearchParams();
  const [activeModule, setActiveModule] = useState<StudioModule>(() => modules.find(item => item.id === search.get('tab'))?.id ?? 'story');
  const [scene, setScene] = useState<TourSceneItem | null>(null);
  const [heritage, setHeritage] = useState<HeritageAdminItem | null>(null);
  const [bundle, setBundle] = useState<StudioSceneBundle | null>(null);
  const [siblings, setSiblings] = useState<TourSceneItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [sceneListError, setSceneListError] = useState('');
  const [loadVersion, setLoadVersion] = useState(0);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [assetBusy, setAssetBusy] = useState(false);
  const [audioBusy, setAudioBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [saveError, setSaveError] = useState(false);
  const [conflict, setConflict] = useState(false);
  const [endpoint, setEndpoint] = useState<CameraEndpoint>('start');
  const [activeKeyframe, setActiveKeyframe] = useState<string>();
  const [selectedHotspotId, setSelectedHotspotId] = useState<number>();
  const [modelOpen, setModelOpen] = useState(false);
  const [modelPurpose, setModelPurpose] = useState<StudioPickerTarget>('exterior');
  const [pendingUpload, setPendingUpload] = useState<{ id: string; name: string; purpose: StudioModelPurpose }>();
  const [shotOpen, setShotOpen] = useState(false);
  const [modelReady, setModelReady] = useState(false);
  const [audioDuration, setAudioDuration] = useState(0);
  const savedBundle = useRef<StudioSceneBundle | null>(null);
  const bundleRef = useRef<StudioSceneBundle | null>(null);
  bundleRef.current = bundle;
  const savedDraft = useRef<StudioDraftState | null>(null);
  const history = useRef(new StudioHistory<StudioDraftState>());
  const [, refreshHistory] = useState(0);
  const viewport = useRef<StudioViewportHandle>(null);
  const uploader = useRef<AbortController | null>(null);
  const mounted = useRef(true);
  const busy = saving || assetBusy || audioBusy;
  const switchScene = (nextId: number) => {
    if (nextId === sceneId) return;
    if (!dirty || window.confirm('Switch scene and discard unsaved changes?')) {
      router.push(`/admin/studio/${nextId}?tab=${activeModule}`);
    }
  };
  const shortcutActions = useRef({ save: () => {}, undo: () => {}, redo: () => {}, capture: () => {} });
  shortcutActions.current = {
    save: () => { if (dirty && !busy && !conflict && !modelOpen && !shotOpen) void save(); },
    undo: () => restoreHistory('undo'), redo: () => restoreHistory('redo'),
    capture: () => {
      if (!modelReady || busy || modelOpen || shotOpen) return;
      if (bundle?.camera.mode === 'keyframes') captureKeyframe(activeKeyframe);
      else viewport.current?.capture(endpoint);
    },
  };
  useEffect(() => {
    const keydown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing) return;
      const key = event.key.toLowerCase(), modifier = event.ctrlKey || event.metaKey;
      const editing = event.target instanceof Element && Boolean(event.target.closest('input,textarea,select,[contenteditable="true"]'));
      if (modifier && key === 's') {
        event.preventDefault();
        if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
        queueMicrotask(() => shortcutActions.current.save());
      }
      else if (!editing && modifier && (key === 'z' || key === 'y')) {
        event.preventDefault(); if (key === 'y' || event.shiftKey) shortcutActions.current.redo(); else shortcutActions.current.undo();
      } else if (!editing && !modifier && !event.altKey && key === 'k') { event.preventDefault(); shortcutActions.current.capture(); }
    };
    window.addEventListener('keydown', keydown); return () => window.removeEventListener('keydown', keydown);
  }, []);

  useEffect(() => { mounted.current = true; return () => { mounted.current = false; uploader.current?.abort(); }; }, []);
  useEffect(() => {
    let active = true;
    setLoading(true); setLoadError('');
    void (async () => {
      const loaded = await loadStudioSceneBundle(sceneId);
      if (!active) return;
      setScene(loaded.scene); setHeritage(loaded.heritage); setBundle(loaded.bundle);
      setSiblings([loaded.scene]); setSceneListError('');
      setSelectedHotspotId(loaded.bundle.hotspots[0]?.id);
      savedBundle.current = structuredClone(loaded.bundle);
      savedDraft.current = structuredClone({ bundle: loaded.bundle, scene: loaded.scene }); history.current.reset(); refreshHistory(value => value + 1);
      setDirty(false); setConflict(false); setMessage(''); setSaveError(false); setAudioDuration(0); setLoading(false);
      // Navigation metadata must never block the model/editor already loaded above.
      void listTourScenes(loaded.heritage.id, undefined, { includeOverview: true }).then(scenes => {
        if (active) setSiblings(scenes.items.some(item => item.id === sceneId) ? scenes.items : [loaded.scene, ...scenes.items]);
      }).catch(() => { if (active) setSceneListError('Could not load other scenes. You can still edit the current scene.'); });
    })().catch(error => {
      if (active) { setLoadError(error instanceof Error ? error.message : 'Unable to load 3D Studio.'); setLoading(false); }
    });
    return () => { active = false; };
  }, [sceneId, loadVersion]);

  useEffect(() => {
    function unload(event: BeforeUnloadEvent) { if (dirty || busy) { event.preventDefault(); event.returnValue = ''; } }
    function navigate(event: MouseEvent) {
      const link = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>('a[href]') : null;
      if (!link || link.target === '_blank' || link.origin !== location.origin || link.href === location.href || event.defaultPrevented) return;
      if (busy || (dirty && !window.confirm('This scene has unsaved changes. Leave Studio and discard changes?'))) {
        event.preventDefault(); event.stopPropagation();
      }
    }
    window.addEventListener('beforeunload', unload);
    document.addEventListener('click', navigate, true);
    return () => { window.removeEventListener('beforeunload', unload); document.removeEventListener('click', navigate, true); };
  }, [dirty, busy]);

  function update(patch: Partial<StudioSceneBundle>) {
    if (!bundle || !scene) return;
    viewport.current?.stop();
    history.current.record({ bundle, scene }); refreshHistory(value => value + 1);
    const next = { ...bundle, ...patch };
    bundleRef.current = next;
    setBundle(next);
    setDirty(true); setMessage(''); setSaveError(false);
  }
  const pinHistoryAt = useRef(0);
  function moveHotspot(id: number, pin_pos: { x: number; y: number; z: number }) {
    const current = bundleRef.current;
    if (!current || !scene) return;
    const previous = current.hotspots.find(item => item.id === id);
    if (!previous || (previous.pin_pos.x === pin_pos.x && previous.pin_pos.y === pin_pos.y && previous.pin_pos.z === pin_pos.z)) return;
    const now = performance.now();
    if (now - pinHistoryAt.current > 400) { history.current.record({ bundle: current, scene }); refreshHistory(value => value + 1); }
    pinHistoryAt.current = now;
    const next = { ...current, hotspots: current.hotspots.map(item => item.id === id ? { ...item, pin_pos } : item) };
    bundleRef.current = next;
    setBundle(next);
    setDirty(true); setMessage(''); setSaveError(false);
  }
  function restoreHistory(direction: 'undo' | 'redo') {
    if (!bundle || !scene || busy) return;
    const next = history.current[direction]({ bundle, scene });
    if (!next) return;
    viewport.current?.stop(); setBundle(next.bundle); setScene(next.scene);
    setDirty(JSON.stringify(next) !== JSON.stringify(savedDraft.current)); refreshHistory(value => value + 1);
  }
  function reload() {
    if (busy || (dirty && !window.confirm('Reloading will discard unsaved changes. Continue?'))) return;
    viewport.current?.stop(); setLoadVersion(value => value + 1);
  }
  function captureKeyframe(id?: string) {
    if (!bundle || busy) return;
    const pose = viewport.current?.readPose();
    if (!pose) return;
    try {
      const camera = id ? captureStudioKeyframe(bundle.camera, id, pose) : appendStudioKeyframe(bundle.camera, pose);
      setActiveKeyframe(id ?? camera.keyframes.at(-1)?.id); update({ camera });
    } catch (error) { setSaveError(true); setMessage(error instanceof Error ? error.message : 'Unable to capture camera pose.'); }
  }
  async function saveAudioOnly(tracks?: AudioTrackItem[]) {
    const source = bundleRef.current ?? bundle;
    if (!source || saving || assetBusy || audioBusy) return;
    const savingBundle = tracks ? { ...source, audioTracks: tracks } : source;
    if (tracks) { bundleRef.current = savingBundle; setBundle(savingBundle); }
    setSaving(true); setSaveError(false); setMessage('Saving audio…');
    try {
      await saveSceneAudioOnly(sceneId, savingBundle);
      if (mounted.current) {
        setDirty(false);
        setMessage('Audio saved.');
        setLoadVersion(value => value + 1);
      }
    } catch (error) {
      if (mounted.current) {
        if (error instanceof AdminApiError && error.status === 409) setConflict(true);
        setSaveError(true);
        setMessage(error instanceof Error ? error.message : 'Unable to save audio.');
      }
    } finally {
      if (mounted.current) setSaving(false);
    }
  }

  async function save() {
    const live = viewport.current?.readHotspotPin();
    const source = bundleRef.current ?? bundle;
    if (!source || !scene || busy || conflict) return;
    const hotspots = live ? source.hotspots.map(item => item.id === live.id ? { ...item, pin_pos: live.pin } : item) : source.hotspots;
    const savingBundle = hotspots === source.hotspots ? source : { ...source, hotspots };
    bundleRef.current = savingBundle;
    if (savingBundle !== source) setBundle(savingBundle);
    const issues = studioDraftIssues(savingBundle, scene.camera_path_url);
    if (issues.length) { setSaveError(true); setMessage(issues.join(' ')); return; }
    viewport.current?.stop(); setSaving(true); setSaveError(false); setMessage('');
    let persisted = false;
    try {
      await saveStudioSceneBundle(sceneId, savingBundle, { instantMove: scene.instant_move, cameraPathUrl: scene.camera_path_url,
        includeAudio: JSON.stringify(savingBundle.audioTracks) !== JSON.stringify(savedBundle.current?.audioTracks) });
      persisted = true;
      const loaded = await loadStudioSceneBundle(sceneId);
      if (!mounted.current) return;
      setBundle(loaded.bundle); setScene(loaded.scene); savedBundle.current = structuredClone(loaded.bundle);
      savedDraft.current = structuredClone({ bundle: loaded.bundle, scene: loaded.scene }); history.current.reset(); refreshHistory(value => value + 1);
      setDirty(false); setMessage('Scene saved to database.');
    } catch (error) {
      if (!mounted.current) return;
      setSaveError(true);
      const stale = error instanceof AdminApiError && error.status === 409;
      setConflict(stale || persisted);
      setMessage(persisted ? 'Save succeeded, but reloading the latest data failed. Your draft is preserved; reload to confirm before saving again.'
        : stale ? 'This scene was modified elsewhere. Your draft is preserved; reload after comparing to avoid overwriting.'
        : error instanceof Error ? error.message : 'Unable to save. Your changes are still preserved in the editor.');
    } finally { if (mounted.current) setSaving(false); }
  }
  async function attachUploaded(receipt: { id: string; name: string; purpose: StudioModelPurpose }, signal?: AbortSignal) {
    if (!bundle?.studio_signature) throw Error('Reload the scene to get the latest revision.');
    await studioClient.attachUpload(sceneId, bundle.studio_signature, receipt.id, receipt.purpose, signal);
    if (mounted.current && !signal?.aborted) { setPendingUpload(undefined); setLoadVersion(value => value + 1); }
  }
  async function retryUpload() {
    if (!pendingUpload || busy || dirty) return;
    setAssetBusy(true); setSaveError(false);
    try { await attachUploaded(pendingUpload); }
    catch (error) { if (mounted.current) { setSaveError(true); setMessage(error instanceof Error ? error.message : 'Unable to attach model.'); } }
    finally { if (mounted.current) setAssetBusy(false); }
  }
  async function uploadModel(file: File, purpose: StudioModelPurpose = 'world') {
    if (!file.name.toLowerCase().endsWith('.glb') || !file.size || file.size > 512 * 1024**2) {
      setSaveError(true); setMessage('Select a valid GLB file larger than 0 B and up to 512 MiB.'); return;
    }
    if (dirty || busy || pendingUpload) { setSaveError(true); setMessage('Save changes or finish attaching the pending file before uploading a new model.'); return; }
    uploader.current?.abort();
    const controller = new AbortController(); uploader.current = controller;
    setAssetBusy(true); setSaveError(false);
    try {
      const uploaded = await uploadHeritageAsset(file, 'model', controller.signal, percent => { if (mounted.current) setMessage(`Uploading ${file.name}: ${percent}%`); });
      const receipt = { id: uploaded.upload_id, name: file.name, purpose };
      if (mounted.current) { setPendingUpload(receipt); setMessage('Uploaded to R2. Verifying and attaching to scene…'); }
      await attachUploaded(receipt, controller.signal);
    } catch (error) {
      if (!controller.signal.aborted && mounted.current) { setSaveError(true); setMessage(error instanceof Error ? error.message : 'Model upload failed.'); }
    } finally { if (mounted.current) setAssetBusy(false); }
  }
  async function uploadEnvironment(file: File) {
    if (!bundle || busy) return;
    const controller = new AbortController(); uploader.current = controller;
    setAssetBusy(true); setSaveError(false);
    try {
      const asset = await uploadHeritageAsset(file, 'environment', controller.signal, percent => {
        if (mounted.current) setMessage(`Uploading HDRI: ${percent}%`);
      });
      if (mounted.current && !controller.signal.aborted) {
        update({ environment: { ...bundle.environment, hdri_url: asset.public_url, sky_preset: 'custom_hdri' } });
        setMessage('HDRI uploaded. Save the scene to apply it to the tour.');
      }
    } catch (error) {
      if (mounted.current && !controller.signal.aborted) { setSaveError(true); setMessage(error instanceof Error ? error.message : 'Unable to upload HDRI.'); }
    } finally { if (mounted.current) setAssetBusy(false); }
  }
  async function inheritModel() {
    if (!bundle?.studio_signature || busy || dirty) return;
    setAssetBusy(true); setSaveError(false);
    try { await studioClient.inheritModel(sceneId, bundle.studio_signature); if (mounted.current) setLoadVersion(value => value + 1); }
    catch (error) { if (mounted.current) { setSaveError(true); setMessage(error instanceof Error ? error.message : 'Unable to switch model source.'); } }
    finally { if (mounted.current) setAssetBusy(false); }
  }
  async function detachModel(modelId: number) {
    if (busy || dirty) return;
    setAssetBusy(true); setSaveError(false);
    try { await studioClient.detachLibraryModel(modelId, sceneId); if (mounted.current) setLoadVersion(value => value + 1); }
    catch (error) { if (mounted.current) { setSaveError(true); setMessage(error instanceof Error ? error.message : 'Unable to detach model from scene.'); } }
    finally { if (mounted.current) setAssetBusy(false); }
  }
  async function reorderStory(item: StudioStoryScene, direction: -1 | 1, board: StudioStoryboard) {
    if (busy || dirty) throw Error('Save the scene before reordering story scenes.');
    const order = moveStudioStoryScene(board, item.id, direction);
    if (!order) return;
    setAssetBusy(true);
    try { await heritageAdminClient.reorderScenes(board.heritage_id, order); if (mounted.current) setLoadVersion(value => value + 1); }
    finally { if (mounted.current) setAssetBusy(false); }
  }

  if (loading) return <section className={styles['workspace-state']} role="status"><span className={styles['loading-mark']} /><h1>Opening 3D Studio</h1><p>Loading scene and saved configuration…</p></section>;
  if (loadError || !bundle || !scene || !heritage) return <section className={styles['workspace-state']} role="alert">
    <span className={styles['state-eyebrow']}>3D STUDIO</span><h1>Unable to open scene</h1><p>{loadError || 'Scene data is unavailable.'}</p>
    <div className={styles['asset-card-actions']}><button type="button" className={styles['btn']} onClick={() => setLoadVersion(value => value + 1)}>Retry</button><Link className={styles['btn']} href="/admin/heritages">Back to Heritages</Link></div></section>;

  const settingsTab = activeModule === 'camera_path' || activeModule === 'environment' || activeModule === 'explore';
  const editing3D = settingsTab || activeModule === 'camera_ab' || activeModule === 'water' || activeModule === 'story' || activeModule === 'hotspots';
  const cameraIssues = studioDraftIssues(bundle, scene.camera_path_url);
  const narration = bundle.audioTracks.find(track => track.audio_url)?.audio_url ?? null;
  const modelUrl = resolveStudioWorld({ models:bundle.models, exterior:heritage.exterior_model_url, interior:heritage.interior_model_url,
    useInterior:bundle.narrative?.use_interior_model, pathUrl:scene.camera_path_url });

  const waterPreset = bundle.narrative?.use_interior_model ? null : bridgeWaterPreset(heritage.slug, modelUrl ?? '');
  return <div className={styles['studio']}>
    <header className={styles['topbar']}>
      <div className={styles['topbar-left']}><Link href={`/admin/tours?heritage=${heritage.id}`} className={styles['btn']}>← Tour Details</Link>
        <div><div className={styles['breadcrumb']}>{heritage.title} / {scene.code} / 3D Studio</div><h1 className={styles['title']}>{bundle.narrative?.title || scene.title}</h1></div></div>
      <div className={styles['topbar-right']}><span className={dirty ? styles['dirty-badge'] : styles['saved-badge']}>{dirty ? '● Unsaved changes' : '✓ Synced'}</span>
        <button type="button" className={styles['btn']} disabled={busy || !history.current.canUndo} onClick={() => restoreHistory('undo')}>↶ Undo</button>
        <button type="button" className={styles['btn']} disabled={busy || !history.current.canRedo} onClick={() => restoreHistory('redo')}>↷ Redo</button>
        <button type="button" className={styles['btn']} disabled={busy} onClick={reload}>Reload</button>
        <button type="button" className={`${styles['btn']} ${styles['btn-primary']}`} disabled={busy || !dirty || conflict || cameraIssues.length > 0} onClick={() => void save()}>{saving ? 'Saving…' : 'Save scene'}</button></div>
    </header>
    <div className={styles['publication-note']}>Editing tour configuration · For published heritages, changes take effect immediately on save.</div>
    {message && <div role={saveError ? 'alert' : 'status'} className={`${styles['studio-message']} ${saveError ? styles['studio-message-error'] : ''}`}>{message}
      {conflict && <button type="button" className={styles['btn']} onClick={reload}>Reload data</button>}</div>}
    {cameraIssues.length > 0 && <div className={styles['publication-note']} role="status">Cannot save yet: {cameraIssues[0]}</div>}
    <nav className={styles['module-tabs']} aria-label="3D Studio tools" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
      <div className={styles['tab-strip']}>{modules.map(item => <button key={item.id} type="button"
        className={`${styles['tab-btn']} ${activeModule === item.id ? styles['tab-btn-active'] : ''}`} aria-pressed={activeModule === item.id} disabled={busy}
        onClick={() => { viewport.current?.stop(); setActiveModule(item.id); }}>{item.label}</button>)}</div>
      {siblings.length > 0 && (
        <select aria-label="Switch scene in studio" className={styles['scene-switcher']} value={sceneId} disabled={busy}
          style={{ width: 'auto', minWidth: 200 }}
          onChange={event => switchScene(Number(event.target.value))}>
          {siblings.map(item => <option key={item.id} value={item.id}>{item.sequence < 0 ? 'OV' : String(item.sequence + 1).padStart(2, '0')} · {item.title}</option>)}
        </select>
      )}
    </nav>
    {editing3D ? <div className={styles['studio-body']}>
      <aside className={styles['asset-tree']} aria-label="Scenes and assets">
        <div className={styles['tree-heading']}><span>SCENES</span><span>{siblings.length}</span></div>
        <select aria-label="Switch scene" className={styles['scene-switcher']} value={sceneId} disabled={busy}
          onChange={event => switchScene(Number(event.target.value))}>
          {siblings.map(item => <option key={item.id} value={item.id}>{item.sequence < 0 ? 'OV' : String(item.sequence + 1).padStart(2, '0')} · {item.title}</option>)}</select>
        {sceneListError && <p className={styles['editor-note']} role="status">{sceneListError}</p>}
        <StudioStoryboardPanel sceneId={sceneId} revision={bundle.studio_signature} busy={busy} dirty={dirty}
          onAdd={() => setShotOpen(true)}
          onOrder={reorderStory}
          onOpen={switchScene} />
        <StudioAssetsPanel models={bundle.models} exterior={heritage.exterior_model_url} interior={heritage.interior_model_url} pathUrl={scene.camera_path_url}
          busy={busy} dirty={dirty} pendingUpload={pendingUpload?.name} onBrowse={purpose => { setModelPurpose(purpose); setModelOpen(true); }}
          onUpload={(file, purpose) => void uploadModel(file, purpose)} onInherit={() => void inheritModel()} onDetachModel={modelId => void detachModel(modelId)} onRetry={() => void retryUpload()}
          onDismissUpload={() => { setPendingUpload(undefined); setMessage('Uploaded file is kept on R2. You can select it later from the asset browser.'); setSaveError(false); }}
          onRemovePath={() => { setScene({ ...scene, camera_path_url:null }); update({ camera:{ ...bundle.camera, mode:'ab' } }); }} />
        <StudioPreflightPanel sceneId={sceneId} revision={bundle.studio_signature} dirty={dirty} onOpen={field => {
          if (field === 'model') { if (!busy && !dirty) { setModelPurpose(heritage.exterior_model_url ? 'world' : 'exterior'); setModelOpen(true); } }
          else setActiveModule(field === 'camera' ? (bundle.camera.mode === 'ab' ? 'camera_ab' : 'camera_path') : field);
        }} />
        <p className={styles['editor-note']}>Orbit camera → capture pose → preview → save.<br />Ctrl/⌘ S: save · Ctrl/⌘ Z: undo · K: capture selected pose.</p>
      </aside>
      <StudioViewport ref={viewport} sceneId={sceneId} modelUrl={modelUrl} sky={bundle.sky ?? null} camera={bundle.camera} pathUrl={scene.camera_path_url}
        selectedKeyframeId={activeKeyframe}
        hotspotMode={activeModule === 'hotspots'}
        hotspots={bundle.hotspots}
        selectedHotspotId={selectedHotspotId ?? bundle.hotspots[0]?.id}
        onSelectHotspot={setSelectedHotspotId}
        onMoveHotspot={moveHotspot}
        environment={bundle.environment} water={bundle.water ?? waterPreset} exploreArea={bundle.exploreArea} endpoint={endpoint} narrationUrl={narration} busy={busy}
        onEndpoint={setEndpoint} onReadyChange={setModelReady}
        onAudioDuration={seconds => {
          setAudioDuration(seconds);
          const rounded = Math.round(seconds * 10) / 10;
          if (bundle && rounded > 0 && bundle.camera.duration_sec === 12 && Math.abs(rounded - 12) > 0.1) {
            update({ camera: { ...bundle.camera, duration_sec: rounded } });
          }
        }}
        onSetupModel={() => { if (!dirty && !busy) { setModelPurpose(heritage.exterior_model_url ? 'world' : 'exterior'); setModelOpen(true); } else { setSaveError(true); setMessage('Save changes before assigning a model.'); } }}
        onCapture={(target, pose) => { setEndpoint(target); update({ camera: captureStudioPose(bundle.camera, target, pose) }); }} />
      <fieldset className={styles['inspector-wrapper']} disabled={busy}>
        {activeModule === 'story' && bundle.narrative ? <StudioNarrativePanel value={bundle.narrative} onChange={narrative => update({ narrative })}
          cameraMode={bundle.camera.mode} ready={modelReady} onCapture={target => viewport.current?.capture(target)} onCaptureKeyframe={() => captureKeyframe()}
          onOpenCamera={() => setActiveModule(bundle.camera.mode === 'ab' ? 'camera_ab' : 'camera_path')}
          hasInterior={Boolean(heritage.interior_model_url)} hasSceneModel={Boolean(bundle.models?.some(model => model.format === 'glb' && model.file_url !== scene.camera_path_url))} />
          : activeModule === 'camera_ab' ? <StudioCameraPanel camera={bundle.camera} activeEndpoint={endpoint} ready={modelReady}
          instantMove={scene.instant_move} onInstantMove={instant_move => { setScene({ ...scene, instant_move }); update({}); }}
          hasAudio={Boolean(narration)} audioDuration={audioDuration} onOpenAudio={() => setActiveModule('audio')}
          onSelect={target => { setEndpoint(target); viewport.current?.show(target); }} onCapture={target => viewport.current?.capture(target)} onChange={camera => update({ camera })} />
          : activeModule === 'camera_path' ? <StudioKeyframePanel camera={bundle.camera} onChange={camera => update({ camera })} ready={modelReady}
            hasPath={Boolean(scene.camera_path_url)} hasAudio={Boolean(narration)} audioDuration={audioDuration} onOpenAudio={() => setActiveModule('audio')}
            activeId={activeKeyframe} onCapture={captureKeyframe}
            onSelect={frame => { setActiveKeyframe(frame.id); viewport.current?.seek(frame.time_sec); }} />
          : activeModule === 'water' ? <StudioWaterPanel preset={waterPreset} water={bundle.water ?? null} onChange={water => update({ water })} />
          : activeModule === 'hotspots' ? <HotspotPanel inspectorMode sceneId={sceneId} hotspots={bundle.hotspots}
            selectedId={selectedHotspotId ?? bundle.hotspots[0]?.id} onSelect={setSelectedHotspotId} ready={modelReady}
            onCaptureCamera={() => { const pose = viewport.current?.readPose(); return pose ? { position: pose.position, target: pose.target } : null; }}
            onFocusCamera={(pos, target) => viewport.current?.focusPose(pos, target)}
            onChange={hotspots => update({ hotspots })} />
          : settingsTab ? <StudioInspector activeTab={activeModule} camera={bundle.camera} environment={bundle.environment} exploreArea={bundle.exploreArea}
            onFitExplore={modelReady ? () => {
              const bounds = viewport.current?.worldBounds(); if (!bounds) return;
              const padding = (axis: 'x' | 'y' | 'z') => Math.max(.25, (bounds.max[axis] - bounds.min[axis]) * .05);
              update({ exploreArea:{ ...bundle.exploreArea, rotation_y_deg:0,
                min_bounds:{ x:bounds.min.x-padding('x'), y:bounds.min.y-padding('y'), z:bounds.min.z-padding('z') },
                max_bounds:{ x:bounds.max.x+padding('x'), y:bounds.max.y+padding('y'), z:bounds.max.z+padding('z') } } });
            } : undefined}
            onCaptureExplore={modelReady ? () => {
              const pose = viewport.current?.readPose(); if (!pose) return;
              update({ exploreArea:{ ...bundle.exploreArea, spawn_pos:{ x:pose.position[0], y:pose.position[1], z:pose.position[2] }, spawn_target:{ x:pose.target[0], y:pose.target[1], z:pose.target[2] } } });
            } : undefined}
            assetBusy={assetBusy} onUploadEnvironment={file => void uploadEnvironment(file)}
            onChangeCamera={camera => update({ camera })} onChangeEnvironment={environment => update({ environment })} onChangeExploreArea={exploreArea => update({ exploreArea })} /> : null}
      </fieldset>
    </div> : activeModule === 'audio' ? bundle.audio_read_error ? <section role="alert" className={styles['panel-workspace']}><p>{bundle.audio_read_error}</p><button type="button" className={styles['btn']} onClick={reload}>Reload transcripts</button></section>
        : <AudioPanel sceneId={sceneId} heritage={heritage} tracks={bundle.audioTracks} voices={bundle.voices} onBusyChange={setAudioBusy} onChange={audioTracks => update({ audioTracks })} onSaveAudio={() => void saveAudioOnly()} onPersistCaptions={tracks => saveAudioOnly(tracks)} savingAudio={saving} />
        : <DraftPreviewPanel heritage={heritage} scene={scene} hotspots={bundle.hotspots} audioTracks={bundle.audioTracks} onBackToEditor={() => setActiveModule('camera_ab')} />}
    <StudioModelPicker initialPurpose={modelPurpose} sceneId={sceneId} heritageId={heritage.id} heritageUpdatedAt={heritage.updated_at} signature={bundle.studio_signature ?? ''} open={modelOpen} close={() => setModelOpen(false)} onBusyChange={setAssetBusy}
      selected={() => { setModelOpen(false); setLoadVersion(value => value + 1); }} />
    {bundle.narrative && <StudioShotDialog sceneId={sceneId} signature={bundle.studio_signature ?? ''} source={bundle.narrative} open={shotOpen} close={() => setShotOpen(false)}
      onBusyChange={setAssetBusy} created={id => router.push(`/admin/studio/${id}`)} />}
  </div>;
}
