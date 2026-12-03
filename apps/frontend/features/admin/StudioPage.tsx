'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import {
  formatVttTime,
  listTourScenes,
  loadStudioSceneBundle,
  saveStudioSceneBundle,
  type DataSourceMode,
  type HeritageAdminItem,
  type StudioSceneBundle,
  type TourSceneItem,
} from './content-adapter';
import AudioPanel from './AudioPanel';
import { uploadHeritageAsset } from './heritages/asset-client';
import { adminApi, jsonBody } from './api';
import { useRef } from 'react';
import HotspotPanel from './HotspotPanel';
import DraftPreviewPanel from './studio/DraftPreviewPanel';
import StudioInspector, { type StudioInspectorTab } from './studio/StudioInspector';
import styles from './studio/studio.module.css';

type TopStudioModule = StudioInspectorTab | 'hotspots' | 'audio' | 'preview';

export default function StudioPage() {
  const params = useParams<{ sceneId: string }>();
  const searchParams = useSearchParams();
  const router = useRouter();
  const sceneId = Number(params.sceneId);
  const valid = Number.isSafeInteger(sceneId) && sceneId > 0 && sceneId <= 2147483647;

  const initialTab = searchParams.get('tab');
  const [activeModule, setActiveModule] = useState<TopStudioModule>(
    initialTab === 'preview'
      ? 'preview'
      : initialTab === 'hotspots'
        ? 'hotspots'
        : initialTab === 'audio'
          ? 'audio'
          : 'camera_ab'
  );
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const uploadController = useRef<AbortController | null>(null);
  useEffect(() => () => uploadController.current?.abort(), []);
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const captureAbort = useRef<AbortController | null>(null);
  useEffect(() => () => captureAbort.current?.abort(), [sceneId]);
  const [previewSeconds,setPreviewSeconds]=useState(0);
  const [previewPlaying,setPreviewPlaying]=useState(false);
  const previewAbort=useRef<AbortController|null>(null);
  useEffect(()=>()=>previewAbort.current?.abort(),[sceneId]);
  const [audioBusy, setAudioBusy] = useState(false);
  const [assetBusy, setAssetBusy] = useState(false);
  const [savedMsg, setSavedMsg] = useState('');

  const [scene, setScene] = useState<TourSceneItem | null>(null);
  const [heritage, setHeritage] = useState<HeritageAdminItem | null>(null);
  const [siblingScenes, setSiblingScenes] = useState<TourSceneItem[]>([]);
  const [bundle, setBundle] = useState<StudioSceneBundle | null>(null);
  const [source, setSource] = useState<DataSourceMode>('api');

  useEffect(() => {
    if (!valid) return;
    let active = true;
    async function load() {
      const result = await loadStudioSceneBundle(sceneId);
      if (!active) return;
      setScene(result.scene);
      setHeritage(result.heritage);
      setBundle(result.bundle);
      setSource(result.source);
      setDirty(false);
      setSavedMsg('');
      const siblings = await listTourScenes(result.heritage.id);
      if (active) setSiblingScenes(siblings.items);
    }
    void load().catch(error => { if (active) setSavedMsg(error instanceof Error ? error.message : 'Studio could not be loaded.'); });
    return () => {
      active = false;
    };
  }, [sceneId, valid]);

  function updateBundle(patch: Partial<StudioSceneBundle>) {
    setBundle(prev => (prev ? { ...prev, ...patch } : prev));
    setDirty(true);
    setSavedMsg('');
  }

  async function uploadModel(file: File) {
    if (dirty) { setSavedMsg('Save your scene edits before registering an asset.'); return; }
    uploadController.current?.abort();
    const controller = new AbortController(); uploadController.current = controller;
    setAssetBusy(true);
    try {
      const uploaded = await uploadHeritageAsset(file, 'model', controller.signal, percent => setSavedMsg(`Uploading model: ${percent}%`));
      await adminApi(`/scenes/${sceneId}/model-assets`, { method: 'POST', ...jsonBody({ upload_id: uploaded.upload_id }), signal: controller.signal });
      const loaded = await loadStudioSceneBundle(sceneId);
      if (!controller.signal.aborted) { setBundle(loaded.bundle); setSavedMsg('Model registered. Select its GLB as the camera path when appropriate.'); }
    } catch (error) { if (!controller.signal.aborted) setSavedMsg(error instanceof Error ? error.message : 'Model upload failed.'); }
    finally { setAssetBusy(false); }
  }

  async function uploadEnvironment(file:File) {
    if(assetBusy || saving)return;
    uploadController.current?.abort();const controller=new AbortController();uploadController.current=controller;
    setAssetBusy(true);
    try {
      const receipt=await uploadHeritageAsset(file,'environment',controller.signal,percent=>setSavedMsg(`Uploading HDRI: ${percent}%`));
      if(!controller.signal.aborted){
        setBundle(previous=>previous?{...previous,environment:{...previous.environment,sky_preset:'custom_hdri',hdri_url:receipt.public_url}}:previous);
        setDirty(true);setSavedMsg('HDRI uploaded. Save the scene to apply it.');
      }
    } catch(error){if(!controller.signal.aborted)setSavedMsg(error instanceof Error?error.message:'HDRI upload failed.');}
    finally {if(uploadController.current===controller)setAssetBusy(false);}
  }

  function controlPreview(seconds:number|null,playing:boolean) {
    const frame=iframeRef.current?.contentWindow;if(!frame)return;
    previewAbort.current?.abort();const controller=new AbortController();previewAbort.current=controller;
    const requestId=crypto.randomUUID();
    const timer=setTimeout(()=>{controller.abort();setSavedMsg('Wait for the saved 3D scene to finish loading.');setPreviewPlaying(false);},4000);
    controller.signal.addEventListener('abort',()=>clearTimeout(timer),{once:true});
    window.addEventListener('message',(event:MessageEvent)=>{
      if(event.origin!==window.location.origin || event.source!==frame || event.data?.type!=='heritage-admin:preview-clock-result' || event.data.requestId!==requestId)return;
      controller.abort();
      setPreviewPlaying(event.data.ready && playing);
      if(Number.isFinite(event.data.seconds))setPreviewSeconds(Math.min(bundle?.camera.duration_sec ?? 86400,Math.max(0,event.data.seconds)));
      if(!event.data.ready)setSavedMsg('Load a saved authored camera before starting preview.');
    },{signal:controller.signal});
    if(seconds!==null)setPreviewSeconds(seconds);
    frame.postMessage({type:'heritage-admin:preview-clock',requestId,sceneId:String(sceneId),seconds,playing},window.location.origin);
  }

  function captureStartCamera() {
    if (!bundle || !iframeRef.current?.contentWindow) return;
    captureAbort.current?.abort();
    const controller = new AbortController(); captureAbort.current=controller;
    const requestId=crypto.randomUUID();
    const timer=setTimeout(() => { if (!controller.signal.aborted) setSavedMsg('The 3D scene is not ready to capture a camera pose.'); controller.abort(); },4000);
    controller.signal.addEventListener('abort',()=>clearTimeout(timer),{once:true});
    window.addEventListener('message',(event:MessageEvent) => {
      if (event.origin!==window.location.origin || event.source!==iframeRef.current?.contentWindow ||
          event.data?.type!=='heritage-admin:camera-response' || event.data.requestId!==requestId || event.data.sceneId!==String(sceneId)) return;
      controller.abort();
      const pose=event.data.pose;
      if (!pose || ![pose.position?.x,pose.position?.y,pose.position?.z,pose.target?.x,pose.target?.y,pose.target?.z,pose.fov].every(Number.isFinite)) {
        setSavedMsg('Load a 3D model before capturing the camera.'); return;
      }
      updateBundle({camera:{...bundle.camera,start_pos:pose.position,start_target:pose.target,fov:pose.fov}});
    },{signal:controller.signal});
    iframeRef.current.contentWindow.postMessage({type:'heritage-admin:camera-request',requestId,sceneId:String(sceneId)},window.location.origin);
  }

  async function handleSaveStudio() {
    if (!bundle || saving) return;
    setSaving(true);
    try {
      await saveStudioSceneBundle(sceneId, bundle, {
        instantMove: scene?.instant_move ?? false,
        cameraPathUrl: scene?.camera_path_url ?? null,
      });
      const loaded = await loadStudioSceneBundle(sceneId);
      setBundle(loaded.bundle);
      setPreviewPlaying(false);setPreviewSeconds(0);
      setScene(loaded.scene);
      setDirty(false);
      setSavedMsg('Studio configuration saved to the database.');
    } catch (error) {
      setSavedMsg(error instanceof Error ? error.message : 'Save failed. Your edits remain open.');
    } finally {
      setSaving(false);
    }
  }

  if (!valid) {
    return (
      <div className={styles['panel-workspace']}>
        <div className={styles['warn-banner']}>Invalid scene identity.</div>
      </div>
    );
  }

  if (!scene || !heritage || !bundle) {
    return (
      <div className={styles['panel-workspace']}>
        <div className={styles['card']}>Đang tải 3D Studio workspace…</div>
      </div>
    );
  }

  const isInspectorModule =
    activeModule === 'camera_ab' ||
    activeModule === 'camera_path' ||
    activeModule === 'environment' ||
    activeModule === 'explore';

  const iframeUrl = `/content/${encodeURIComponent(heritage.slug)}/s${scene.sequence + 1}?adminPreviewScene=${scene.id}`;

  const moduleTitleMap: Record<TopStudioModule, string> = {
    camera_ab: 'Camera A → B',
    camera_path: 'Camera Path',
    environment: 'Môi trường & Bầu trời',
    explore: 'Explore Area',
    hotspots: 'Hotspot Editor',
    audio: 'Audio & Transcript · Cue Editor',
    preview: 'Draft Preview',
  };

  return (
    <div className={styles['studio']}>
      {/* Top Action Bar (1705:9152) */}
      <header className={styles['topbar']}>
        <div className={styles['topbar-left']}>
          <Link href={`/admin/tours?heritage=${heritage.id}`} className={styles['btn']}>
            ← Chi tiết Tour
          </Link>
          <div>
            <div className={styles['breadcrumb']}>
              {heritage.title} / {scene.code} / 3D Studio
              {source === 'mock' ? ' · Dữ liệu mẫu' : ''}
            </div>
            <h1 className={styles['title']}>
              {scene.title} · {moduleTitleMap[activeModule]}
            </h1>
          </div>
        </div>

        <div className={styles['topbar-right']}>
          {dirty ? (
            <span className={styles['dirty-badge']}>Chưa lưu thay đổi</span>
          ) : savedMsg ? (
            <span className={styles['saved-badge']}>{savedMsg}</span>
          ) : null}
          <button
            type="button"
            className={styles['btn']}
            onClick={() => setActiveModule(activeModule === 'preview' ? 'camera_ab' : 'preview')}
          >
            {activeModule === 'preview' ? 'Quay lại Studio' : 'Preview'}
          </button>
          <button
            type="button"
            className={`${styles['btn']} ${styles['btn-primary']}`}
            disabled={saving || assetBusy || audioBusy}
            onClick={() => void handleSaveStudio()}
          >
            Lưu phân cảnh
          </button>
        </div>
      </header>

      {/* Studio Module Switcher Tabs */}
      <nav className={styles['module-tabs']} aria-label="Studio modules">
        <div className={styles['tab-strip']}>
          {(
            [
              ['camera_ab', '03 · Camera A → B'],
              ['camera_path', '03 · Camera Path'],
              ['environment', '03 · Môi trường & Bầu trời'],
              ['explore', '03 · Explore Area'],
              ['hotspots', `04 · Hotspot Editor (${bundle.hotspots.length})`],
              ['audio', `05 · Audio & Transcript (${bundle.audioTracks[0]?.cues.length ?? 0})`],
              ['preview', '06 · Draft Preview'],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              className={`${styles['tab-btn']} ${activeModule === key ? styles['tab-btn-active'] : ''}`}
              onClick={() => setActiveModule(key)}
            >
              {label}
            </button>
          ))}
        </div>
      </nav>

      {/* Module Body */}
      {isInspectorModule ? (
        <div className={styles['studio-body']}>
          {/* Left: Asset Tree (1705:9160) */}
          <aside className={styles['asset-tree']}>
            <div className={styles['tree-heading']}>
              <span>PHÂN CẢNH</span>
            </div>
            <select
              aria-label="Chuyển phân cảnh"
              className={styles['scene-switcher']}
              value={scene.id}
              onChange={e => router.push(`/admin/studio/${e.target.value}`)}
            >
              {siblingScenes.map((s, idx) => (
                <option key={s.id} value={s.id}>
                  {String(idx + 1).padStart(2, '0')} · {s.title}
                </option>
              ))}
            </select>

            <div className={styles['tree-heading']}>
              <span>3D ASSETS</span>
              <span>4 nhóm</span>
            </div>

            <div className={styles['asset-card']}>
              <div className={styles['asset-card-title']}>Exterior World Model</div>
              <div className={styles['asset-card-file']}>
                {heritage.exterior_model_url || 'Chưa gán mô hình'}
              </div>
              <div className={styles['asset-card-meta']}>Configured asset</div>
              <div className={styles['asset-card-actions']}>
                <button
                  type="button"
                  className={`${styles['btn']} ${styles['btn-xs']}`}
                  onClick={() => setActiveModule('preview')}
                >
                  Xem
                </button>
                <button
                  type="button"
                  className={`${styles['btn']} ${styles['btn-xs']}`}
                  onClick={() => setActiveModule('preview')}
                >
                  Ẩn
                </button>
              </div>
            </div>

            <div className={styles['asset-card']}>
              <div className={styles['asset-card-title']}>Interior Model</div>
              <div className={styles['asset-card-file']}>
                {heritage.interior_model_url || 'Chưa gán mô hình'}
              </div>
              <div className={styles['asset-card-meta']}>Configured asset</div>
            </div>

            <div className={styles['asset-card']}>
              <div className={styles['asset-card-title']}>Camera Path .glb</div>
              <label>Upload scene model <input type="file" accept=".glb,.splat,.sog" disabled={assetBusy || saving || dirty}
                onChange={event => { const file = event.target.files?.[0]; event.target.value = ''; if (file) void uploadModel(file); }} /></label>
              <select aria-label="Registered GLB camera path" className={styles['select']} value={scene.camera_path_url ?? ''}
                onChange={event => { setScene({ ...scene, camera_path_url: event.target.value || null }); updateBundle({ camera: { ...bundle.camera, mode: event.target.value ? 'path' : 'ab' } }); }}>
                <option value="">No camera path</option>
                {bundle.models?.filter(model => model.format === 'glb').map(model => <option key={model.id} value={model.file_url}>{model.file_url.split('/').pop()}</option>)}
              </select>
              <div className={styles['asset-card-file']}>
                {scene.camera_path_url || 'No camera path selected'}
              </div>
              <div className={styles['asset-card-meta']}>
                {bundle.camera.keyframes.length} keyframes · 00:{String(bundle.camera.duration_sec).padStart(2, '0')}
              </div>
            </div>

            <div className={styles['asset-card']}>
              <div className={styles['asset-card-title']}>Scene Highlight Models</div>
              <div className={styles['asset-card-file']}>{bundle.models?.map(model => model.file_url).join(', ') || 'No scene model registered'}</div>
              <div className={styles['asset-card-meta']}>Configured asset</div>
            </div>
          </aside>

          <section className={styles['viewport-col']}>
            <div className={styles['viewport-toolbar']}><label>Camera motion <select aria-label="Camera motion" value={bundle.camera.mode}
              onChange={event => updateBundle({camera:{...bundle.camera,mode:event.target.value as StudioSceneBundle['camera']['mode']}})}>
              <option value="ab">A/B with easing</option><option value="keyframes">Keyframes</option><option value="path">Registered GLB</option>
            </select></label><span>Saved 3D scene preview</span><span>{dirty ? 'Save to apply pending changes' : 'Database version'}</span></div>
            <div className={styles['viewport-toolbar']}>
              <button type="button" className={styles['btn']} disabled={dirty || saving || assetBusy} onClick={()=>controlPreview(null,!previewPlaying)}>{previewPlaying?'Pause camera preview':'Play camera preview'}</button>
              <label>Seek camera (seconds)<input aria-label="Seek camera preview" type="range" min="0" max={bundle.camera.duration_sec} step="0.05" value={previewSeconds} disabled={dirty || saving || assetBusy}
                onChange={event=>controlPreview(Number(event.target.value),false)} /></label>
              <span>Camera preview; narration paused</span>
            </div>
            <iframe ref={iframeRef} key={bundle.studio_signature} className={styles['viewport-iframe']} title={`3D scene: ${scene.title}`} src={iframeUrl} allow="autoplay; fullscreen" style={{ minHeight: 620 }} />
          </section>

          <StudioInspector
            activeTab={activeModule}
            onCaptureStart={captureStartCamera}
            onUploadEnvironment={file=>void uploadEnvironment(file)}
            assetBusy={assetBusy || saving}
            camera={bundle.camera}
            environment={bundle.environment}
            exploreArea={bundle.exploreArea}
            onChangeCamera={camera => updateBundle({ camera })}
            onChangeEnvironment={environment => updateBundle({ environment })}
            onChangeExploreArea={exploreArea => updateBundle({ exploreArea })}
          />
        </div>
      ) : activeModule === 'hotspots' ? (
        <HotspotPanel
          sceneId={scene.id}
          hotspots={bundle.hotspots}
          onChange={hotspots => updateBundle({ hotspots })}
        />
      ) : activeModule === 'audio' ? (
        <AudioPanel
          sceneId={scene.id}
          heritageId={heritage.id}
          tracks={bundle.audioTracks}
          voices={bundle.voices}
          onBusyChange={setAudioBusy}
          onChange={audioTracks => updateBundle({ audioTracks })}
        />
      ) : (
        <DraftPreviewPanel
          heritage={heritage}
          scene={scene}
          hotspots={bundle.hotspots}
          audioTracks={bundle.audioTracks}
          onBackToEditor={() => setActiveModule('camera_ab')}
        />
      )}
    </div>
  );
}
