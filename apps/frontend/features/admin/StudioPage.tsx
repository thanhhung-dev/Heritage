'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import { listTourScenes, loadStudioSceneBundle, saveStudioSceneBundle,
  type HeritageAdminItem, type StudioSceneBundle, type TourSceneItem } from './content-adapter';
import AudioPanel from './AudioPanel';
import HotspotPanel from './HotspotPanel';
import { uploadHeritageAsset } from './heritages/asset-client';
import { AdminApiError } from './api';
import DraftPreviewPanel from './studio/DraftPreviewPanel';
import StudioInspector, { type StudioInspectorTab } from './studio/StudioInspector';
import StudioCameraPanel from './studio/StudioCameraPanel';
import StudioWaterPanel from './studio/StudioWaterPanel';
import StudioViewport, { type StudioViewportHandle } from './studio/StudioViewport';
import { captureStudioPose, resolveStudioWorld, type CameraEndpoint } from './studio/studio-editor';
import { studioDraftIssues } from './studio/studio-validation';
import styles from './studio/studio.module.css';
import StudioNarrativePanel from './studio/StudioNarrativePanel';
import StudioKeyframePanel from './studio/StudioKeyframePanel';
import { appendStudioKeyframe, captureStudioKeyframe } from './studio/studio-keyframes';
import StudioModelPicker from './studio/StudioModelPicker';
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
  { id: 'story', label: 'Câu chuyện' },
  { id: 'camera_ab', label: 'Camera A → B' }, { id: 'camera_path', label: 'Camera Path' },
  { id: 'environment', label: 'Môi trường' }, { id: 'water', label: 'Mặt nước' },
  { id: 'explore', label: 'Vùng khám phá' }, { id: 'hotspots', label: 'Hotspot' },
  { id: 'audio', label: 'Audio & Transcript' }, { id: 'preview', label: 'Bản đã lưu' },
];

export default function StudioPage() {
  const params = useParams<{ sceneId: string }>();
  const sceneId = Number(params.sceneId);
  if (!Number.isSafeInteger(sceneId) || sceneId <= 0) return <section className={styles['panel-workspace']}>
    <h1>Không tìm thấy phân cảnh</h1><p>ID phân cảnh không hợp lệ.</p><Link href="/admin/heritages">Về danh sách di sản</Link></section>;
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
  const [modelOpen, setModelOpen] = useState(false);
  const [modelPurpose, setModelPurpose] = useState<StudioModelPurpose>('world');
  const [pendingUpload, setPendingUpload] = useState<{ id: string; name: string; purpose: StudioModelPurpose }>();
  const [shotOpen, setShotOpen] = useState(false);
  const [modelReady, setModelReady] = useState(false);
  const savedBundle = useRef<StudioSceneBundle | null>(null);
  const savedDraft = useRef<StudioDraftState | null>(null);
  const history = useRef(new StudioHistory<StudioDraftState>());
  const [, refreshHistory] = useState(0);
  const viewport = useRef<StudioViewportHandle>(null);
  const uploader = useRef<AbortController | null>(null);
  const mounted = useRef(true);
  const busy = saving || assetBusy || audioBusy;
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
      savedBundle.current = structuredClone(loaded.bundle);
      savedDraft.current = structuredClone({ bundle: loaded.bundle, scene: loaded.scene }); history.current.reset(); refreshHistory(value => value + 1);
      setDirty(false); setConflict(false); setMessage(''); setSaveError(false); setLoading(false);
      // Navigation metadata must never block the model/editor already loaded above.
      void listTourScenes(loaded.heritage.id).then(scenes => {
        if (active) setSiblings(scenes.items.some(item => item.id === sceneId) ? scenes.items : [loaded.scene, ...scenes.items]);
      }).catch(() => { if (active) setSceneListError('Chưa tải được các phân cảnh khác. Bạn vẫn có thể chỉnh phân cảnh hiện tại.'); });
    })().catch(error => {
      if (active) { setLoadError(error instanceof Error ? error.message : 'Không tải được Studio.'); setLoading(false); }
    });
    return () => { active = false; };
  }, [sceneId, loadVersion]);

  useEffect(() => {
    function unload(event: BeforeUnloadEvent) { if (dirty || busy) { event.preventDefault(); event.returnValue = ''; } }
    function navigate(event: MouseEvent) {
      const link = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>('a[href]') : null;
      if (!link || link.target === '_blank' || link.origin !== location.origin || link.href === location.href || event.defaultPrevented) return;
      if (busy || (dirty && !window.confirm('Phân cảnh còn thay đổi chưa lưu. Bạn muốn rời Studio và bỏ thay đổi?'))) {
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
    setBundle({ ...bundle, ...patch });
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
    if (busy || (dirty && !window.confirm('Tải lại sẽ bỏ các thay đổi chưa lưu. Tiếp tục?'))) return;
    viewport.current?.stop(); setLoadVersion(value => value + 1);
  }
  function captureKeyframe(id?: string) {
    if (!bundle || busy) return;
    const pose = viewport.current?.readPose();
    if (!pose) return;
    try {
      const camera = id ? captureStudioKeyframe(bundle.camera, id, pose) : appendStudioKeyframe(bundle.camera, pose);
      setActiveKeyframe(id ?? camera.keyframes.at(-1)?.id); update({ camera });
    } catch (error) { setSaveError(true); setMessage(error instanceof Error ? error.message : 'Không lấy được góc quay.'); }
  }
  async function save() {
    if (!bundle || !scene || busy || conflict) return;
    const issues = studioDraftIssues(bundle, scene.camera_path_url);
    if (issues.length) { setSaveError(true); setMessage(issues.join(' ')); return; }
    viewport.current?.stop(); setSaving(true); setSaveError(false); setMessage('');
    let persisted = false;
    try {
      await saveStudioSceneBundle(sceneId, bundle, { instantMove: scene.instant_move, cameraPathUrl: scene.camera_path_url,
        includeAudio: JSON.stringify(bundle.audioTracks) !== JSON.stringify(savedBundle.current?.audioTracks) });
      persisted = true;
      const loaded = await loadStudioSceneBundle(sceneId);
      if (!mounted.current) return;
      setBundle(loaded.bundle); setScene(loaded.scene); savedBundle.current = structuredClone(loaded.bundle);
      savedDraft.current = structuredClone({ bundle: loaded.bundle, scene: loaded.scene }); history.current.reset(); refreshHistory(value => value + 1);
      setDirty(false); setMessage('Đã lưu phân cảnh vào database.');
    } catch (error) {
      if (!mounted.current) return;
      setSaveError(true);
      const stale = error instanceof AdminApiError && error.status === 409;
      setConflict(stale || persisted);
      setMessage(persisted ? 'Lệnh lưu đã thành công nhưng chưa tải lại được dữ liệu. Bản đang chỉnh vẫn được giữ; tải lại để xác nhận trước khi lưu tiếp.'
        : stale ? 'Dữ liệu đã được thay đổi ở nơi khác. Bản đang chỉnh được giữ lại; tải lại sau khi đối chiếu để tránh ghi đè.'
        : error instanceof Error ? error.message : 'Không lưu được. Các thay đổi vẫn được giữ trong editor.');
    } finally { if (mounted.current) setSaving(false); }
  }
  async function attachUploaded(receipt: { id: string; name: string; purpose: StudioModelPurpose }, signal?: AbortSignal) {
    if (!bundle?.studio_signature) throw Error('Tải lại phân cảnh để có phiên bản mới nhất.');
    await studioClient.attachUpload(sceneId, bundle.studio_signature, receipt.id, receipt.purpose, signal);
    if (mounted.current && !signal?.aborted) { setPendingUpload(undefined); setLoadVersion(value => value + 1); }
  }
  async function retryUpload() {
    if (!pendingUpload || busy || dirty) return;
    setAssetBusy(true); setSaveError(false);
    try { await attachUploaded(pendingUpload); }
    catch (error) { if (mounted.current) { setSaveError(true); setMessage(error instanceof Error ? error.message : 'Không gán được model.'); } }
    finally { if (mounted.current) setAssetBusy(false); }
  }
  async function uploadModel(file: File, purpose: StudioModelPurpose = 'world') {
    if (!file.name.toLowerCase().endsWith('.glb') || !file.size || file.size > 512 * 1024**2) {
      setSaveError(true); setMessage('Chọn GLB hoàn chỉnh, lớn hơn 0 B và không quá 512 MiB.'); return;
    }
    if (dirty || busy || pendingUpload) { setSaveError(true); setMessage('Lưu thay đổi hoặc hoàn tất gán file trước khi tải model mới.'); return; }
    uploader.current?.abort();
    const controller = new AbortController(); uploader.current = controller;
    setAssetBusy(true); setSaveError(false);
    try {
      const uploaded = await uploadHeritageAsset(file, 'model', controller.signal, percent => { if (mounted.current) setMessage(`Đang tải ${file.name}: ${percent}%`); });
      const receipt = { id: uploaded.upload_id, name: file.name, purpose };
      if (mounted.current) { setPendingUpload(receipt); setMessage('Đã tải lên R2. Đang kiểm tra và gán vào phân cảnh…'); }
      await attachUploaded(receipt, controller.signal);
    } catch (error) {
      if (!controller.signal.aborted && mounted.current) { setSaveError(true); setMessage(error instanceof Error ? error.message : 'Tải model thất bại.'); }
    } finally { if (mounted.current) setAssetBusy(false); }
  }
  async function uploadEnvironment(file: File) {
    if (!bundle || busy) return;
    const controller = new AbortController(); uploader.current = controller;
    setAssetBusy(true); setSaveError(false);
    try {
      const asset = await uploadHeritageAsset(file, 'environment', controller.signal, percent => {
        if (mounted.current) setMessage(`Đang tải HDRI: ${percent}%`);
      });
      if (mounted.current && !controller.signal.aborted) {
        update({ environment: { ...bundle.environment, hdri_url: asset.public_url, sky_preset: 'custom_hdri' } });
        setMessage('Đã tải HDRI. Lưu phân cảnh để áp dụng cho tour.');
      }
    } catch (error) {
      if (mounted.current && !controller.signal.aborted) { setSaveError(true); setMessage(error instanceof Error ? error.message : 'Không tải được HDRI.'); }
    } finally { if (mounted.current) setAssetBusy(false); }
  }
  async function inheritModel() {
    if (!bundle?.studio_signature || busy || dirty) return;
    setAssetBusy(true); setSaveError(false);
    try { await studioClient.inheritModel(sceneId, bundle.studio_signature); if (mounted.current) setLoadVersion(value => value + 1); }
    catch (error) { if (mounted.current) { setSaveError(true); setMessage(error instanceof Error ? error.message : 'Không đổi được nguồn model.'); } }
    finally { if (mounted.current) setAssetBusy(false); }
  }
  async function reorderStory(item: StudioStoryScene, direction: -1 | 1, board: StudioStoryboard) {
    if (busy || dirty) throw Error('Lưu phân cảnh trước khi sắp xếp câu chuyện.');
    const order = moveStudioStoryScene(board, item.id, direction);
    if (!order) return;
    setAssetBusy(true);
    try { await heritageAdminClient.reorderScenes(board.heritage_id, order); if (mounted.current) setLoadVersion(value => value + 1); }
    finally { if (mounted.current) setAssetBusy(false); }
  }

  if (loading) return <section className={styles['workspace-state']} role="status"><span className={styles['loading-mark']} /><h1>Đang mở 3D Studio</h1><p>Đang tải phân cảnh và cấu hình đã lưu…</p></section>;
  if (loadError || !bundle || !scene || !heritage) return <section className={styles['workspace-state']} role="alert">
    <span className={styles['state-eyebrow']}>3D STUDIO</span><h1>Chưa mở được phân cảnh</h1><p>{loadError || 'Không có dữ liệu phân cảnh.'}</p>
    <div className={styles['asset-card-actions']}><button type="button" className={styles['btn']} onClick={() => setLoadVersion(value => value + 1)}>Thử lại</button><Link className={styles['btn']} href="/admin/heritages">Về danh sách di sản</Link></div></section>;

  const settingsTab = activeModule === 'camera_path' || activeModule === 'environment' || activeModule === 'explore';
  const editing3D = settingsTab || activeModule === 'camera_ab' || activeModule === 'water' || activeModule === 'story';
  const cameraIssues = studioDraftIssues(bundle, scene.camera_path_url);
  const narration = bundle.audioTracks.find(track => track.audio_url)?.audio_url ?? null;
  const modelUrl = resolveStudioWorld({ models:bundle.models, exterior:heritage.exterior_model_url, interior:heritage.interior_model_url,
    useInterior:bundle.narrative?.use_interior_model, pathUrl:scene.camera_path_url });

  return <div className={styles['studio']}>
    <header className={styles['topbar']}>
      <div className={styles['topbar-left']}><Link href={`/admin/tours?heritage=${heritage.id}`} className={styles['btn']}>← Chi tiết Tour</Link>
        <div><div className={styles['breadcrumb']}>{heritage.title} / {scene.code} / 3D Studio</div><h1 className={styles['title']}>{bundle.narrative?.title || scene.title}</h1></div></div>
      <div className={styles['topbar-right']}><span className={dirty ? styles['dirty-badge'] : styles['saved-badge']}>{dirty ? '● Chưa lưu thay đổi' : '✓ Đã đồng bộ'}</span>
        <button type="button" className={styles['btn']} disabled={busy || !history.current.canUndo} onClick={() => restoreHistory('undo')}>↶ Hoàn tác</button>
        <button type="button" className={styles['btn']} disabled={busy || !history.current.canRedo} onClick={() => restoreHistory('redo')}>↷ Làm lại</button>
        <button type="button" className={styles['btn']} disabled={busy} onClick={reload}>Tải lại</button>
        <button type="button" className={`${styles['btn']} ${styles['btn-primary']}`} disabled={busy || !dirty || conflict || cameraIssues.length > 0} onClick={() => void save()}>{saving ? 'Đang lưu…' : 'Lưu phân cảnh'}</button></div>
    </header>
    <div className={styles['publication-note']}>Đang chỉnh cấu hình tour · Với di sản đã xuất bản, thay đổi có hiệu lực khi lưu.</div>
    {message && <div role={saveError ? 'alert' : 'status'} className={`${styles['studio-message']} ${saveError ? styles['studio-message-error'] : ''}`}>{message}
      {conflict && <button type="button" className={styles['btn']} onClick={reload}>Tải lại dữ liệu</button>}</div>}
    {cameraIssues.length > 0 && <div className={styles['publication-note']} role="status">Chưa thể lưu: {cameraIssues[0]}</div>}
    <nav className={styles['module-tabs']} aria-label="Công cụ 3D Studio"><div className={styles['tab-strip']}>{modules.map(item => <button key={item.id} type="button"
      className={`${styles['tab-btn']} ${activeModule === item.id ? styles['tab-btn-active'] : ''}`} aria-pressed={activeModule === item.id} disabled={busy}
      onClick={() => { viewport.current?.stop(); setActiveModule(item.id); }}>{item.label}</button>)}</div></nav>
    {editing3D ? <div className={styles['studio-body']}>
      <aside className={styles['asset-tree']} aria-label="Phân cảnh và tài nguyên">
        <div className={styles['tree-heading']}><span>PHÂN CẢNH</span><span>{siblings.length}</span></div>
        <select aria-label="Chuyển phân cảnh" className={styles['scene-switcher']} value={sceneId} disabled={busy}
          onChange={event => { if (!dirty || window.confirm('Đổi phân cảnh và bỏ các thay đổi chưa lưu?')) router.push(`/admin/studio/${event.target.value}`); }}>
          {siblings.map(item => <option key={item.id} value={item.id}>{item.sequence < 0 ? 'OV' : String(item.sequence + 1).padStart(2, '0')} · {item.title}</option>)}</select>
        {sceneListError && <p className={styles['editor-note']} role="status">{sceneListError}</p>}
        <StudioStoryboardPanel sceneId={sceneId} revision={bundle.studio_signature} busy={busy} dirty={dirty}
          onAdd={() => setShotOpen(true)}
          onOrder={reorderStory}
          onOpen={id => { if (id !== sceneId && (!dirty || window.confirm('Đổi phân cảnh và bỏ thay đổi chưa lưu?'))) router.push(`/admin/studio/${id}`); }} />
        <StudioAssetsPanel models={bundle.models} exterior={heritage.exterior_model_url} interior={heritage.interior_model_url} pathUrl={scene.camera_path_url}
          busy={busy} dirty={dirty} pendingUpload={pendingUpload?.name} onBrowse={purpose => { setModelPurpose(purpose); setModelOpen(true); }}
          onUpload={(file, purpose) => void uploadModel(file, purpose)} onInherit={() => void inheritModel()} onRetry={() => void retryUpload()}
          onDismissUpload={() => { setPendingUpload(undefined); setMessage('File đã tải được giữ trên R2. Bạn có thể chọn lại trong trình duyệt tài nguyên.'); setSaveError(false); }}
          onRemovePath={() => { setScene({ ...scene, camera_path_url:null }); update({ camera:{ ...bundle.camera, mode:'ab' } }); }} />
        <StudioPreflightPanel sceneId={sceneId} revision={bundle.studio_signature} dirty={dirty} onOpen={field => {
          if (field === 'model') { if (!busy && !dirty) { setModelPurpose('world'); setModelOpen(true); } }
          else setActiveModule(field === 'camera' ? (bundle.camera.mode === 'ab' ? 'camera_ab' : 'camera_path') : field);
        }} />
        <p className={styles['editor-note']}>Di chuyển camera → lấy góc → phát preview → lưu.<br />Ctrl/⌘ S: lưu · Ctrl/⌘ Z: hoàn tác · K: lấy góc đang chọn.</p>
      </aside>
      <StudioViewport ref={viewport} sceneId={sceneId} modelUrl={modelUrl} sky={bundle.sky ?? null} camera={bundle.camera} pathUrl={scene.camera_path_url}
        selectedKeyframeId={activeKeyframe}
        environment={bundle.environment} water={bundle.water ?? null} exploreArea={bundle.exploreArea} endpoint={endpoint} narrationUrl={narration} busy={busy}
        onEndpoint={setEndpoint} onReadyChange={setModelReady}
        onSetupModel={() => { if (!dirty && !busy) { setModelPurpose('world'); setModelOpen(true); } else { setSaveError(true); setMessage('Lưu thay đổi trước khi gán model.'); } }}
        onCapture={(target, pose) => { setEndpoint(target); update({ camera: captureStudioPose(bundle.camera, target, pose) }); }} />
      <fieldset className={styles['inspector-wrapper']} disabled={busy}>
        {activeModule === 'story' && bundle.narrative ? <StudioNarrativePanel value={bundle.narrative} onChange={narrative => update({ narrative })}
          cameraMode={bundle.camera.mode} ready={modelReady} onCapture={target => viewport.current?.capture(target)} onCaptureKeyframe={() => captureKeyframe()}
          onOpenCamera={() => setActiveModule(bundle.camera.mode === 'ab' ? 'camera_ab' : 'camera_path')}
          hasInterior={Boolean(heritage.interior_model_url)} hasSceneModel={Boolean(bundle.models?.some(model => model.format === 'glb' && model.file_url !== scene.camera_path_url))} />
          : activeModule === 'camera_ab' ? <StudioCameraPanel camera={bundle.camera} activeEndpoint={endpoint} ready={modelReady}
          instantMove={scene.instant_move} onInstantMove={instant_move => { setScene({ ...scene, instant_move }); update({}); }}
          onSelect={target => { setEndpoint(target); viewport.current?.show(target); }} onCapture={target => viewport.current?.capture(target)} onChange={camera => update({ camera })} />
          : activeModule === 'camera_path' ? <StudioKeyframePanel camera={bundle.camera} onChange={camera => update({ camera })} ready={modelReady}
            hasPath={Boolean(scene.camera_path_url)} activeId={activeKeyframe} onCapture={captureKeyframe}
            onSelect={frame => { setActiveKeyframe(frame.id); viewport.current?.seek(frame.time_sec); }} />
          : activeModule === 'water' ? <StudioWaterPanel water={bundle.water ?? null} onChange={water => update({ water })} />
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
    </div> : activeModule === 'hotspots' ? <HotspotPanel sceneId={sceneId} hotspots={bundle.hotspots} onChange={hotspots => update({ hotspots })} />
      : activeModule === 'audio' ? bundle.audio_read_error ? <section role="alert" className={styles['panel-workspace']}><p>{bundle.audio_read_error}</p><button type="button" className={styles['btn']} onClick={reload}>Tải lại phụ đề</button></section>
        : <AudioPanel sceneId={sceneId} heritageId={heritage.id} tracks={bundle.audioTracks} voices={bundle.voices} onBusyChange={setAudioBusy} onChange={audioTracks => update({ audioTracks })} />
        : <DraftPreviewPanel heritage={heritage} scene={scene} hotspots={bundle.hotspots} audioTracks={bundle.audioTracks} onBackToEditor={() => setActiveModule('camera_ab')} />}
    <StudioModelPicker initialPurpose={modelPurpose} sceneId={sceneId} signature={bundle.studio_signature ?? ''} open={modelOpen} close={() => setModelOpen(false)} onBusyChange={setAssetBusy}
      selected={() => { setModelOpen(false); setLoadVersion(value => value + 1); }} />
    {bundle.narrative && <StudioShotDialog sceneId={sceneId} signature={bundle.studio_signature ?? ''} source={bundle.narrative} open={shotOpen} close={() => setShotOpen(false)}
      onBusyChange={setAssetBusy} created={id => router.push(`/admin/studio/${id}`)} />}
  </div>;
}
