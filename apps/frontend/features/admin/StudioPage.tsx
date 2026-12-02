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
type ViewportStateMode = 'interactive' | 'streaming' | 'no_model' | 'live_iframe';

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
  const [viewportMode, setViewportMode] = useState<ViewportStateMode>('interactive');
  const [showHotspots, setShowHotspots] = useState(true);
  const [showGrid, setShowGrid] = useState(true);
  const [playhead, setPlayhead] = useState(8);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const uploadController = useRef<AbortController | null>(null);
  useEffect(() => () => uploadController.current?.abort(), []);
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
      setViewportMode(result.scene.has_model ? 'interactive' : 'no_model');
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
            disabled={saving || assetBusy}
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
              <div className={styles['asset-card-meta']}>86,4 MB · LOD 0–2 · Draco · KTX2</div>
              <div className={styles['asset-card-actions']}>
                <button
                  type="button"
                  className={`${styles['btn']} ${styles['btn-xs']}`}
                  onClick={() => setViewportMode('interactive')}
                >
                  Xem
                </button>
                <button
                  type="button"
                  className={`${styles['btn']} ${styles['btn-xs']}`}
                  onClick={() => setViewportMode('no_model')}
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
              <div className={styles['asset-card-meta']}>34,8 MB · LOD 0–1 · Draco · KTX2</div>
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
              <div className={styles['asset-card-meta']}>4,2 MB · LOD 0 · Draco</div>
            </div>
          </aside>

          {/* Center: 3D Viewport + Timeline */}
          <section className={styles['viewport-col']}>
            <div className={styles['viewport-toolbar']}>
              <div className={styles['vp-group']}>
                <button
                  type="button"
                  className={`${styles['vp-btn']} ${viewportMode === 'interactive' ? styles['vp-btn-active'] : ''}`}
                  onClick={() => setViewportMode('interactive')}
                >
                  Orbit tự do
                </button>
                <button
                  type="button"
                  className={`${styles['vp-btn']} ${viewportMode === 'streaming' ? styles['vp-btn-active'] : ''}`}
                  onClick={() => setViewportMode('streaming')}
                >
                  Progressive streaming
                </button>
                <button
                  type="button"
                  className={`${styles['vp-btn']} ${viewportMode === 'no_model' ? styles['vp-btn-active'] : ''}`}
                  onClick={() => setViewportMode('no_model')}
                >
                  Chưa có mô hình
                </button>
                <button
                  type="button"
                  className={`${styles['vp-btn']} ${viewportMode === 'live_iframe' ? styles['vp-btn-active'] : ''}`}
                  onClick={() => setViewportMode('live_iframe')}
                >
                  Live 3D Engine ↗
                </button>
              </div>
              <div className={styles['vp-group']}>
                <button
                  type="button"
                  className={styles['vp-btn']}
                  onClick={() => setShowHotspots(v => !v)}
                >
                  Hotspots: {showHotspots ? 'Bật' : 'Tắt'}
                </button>
                <button
                  type="button"
                  className={styles['vp-btn']}
                  onClick={() => setShowGrid(v => !v)}
                >
                  Lưới: {showGrid ? 'Bật' : 'Tắt'}
                </button>
              </div>
            </div>

            <div className={styles['viewport-stage']}>
              {viewportMode === 'live_iframe' ? (
                <iframe
                  className={styles['viewport-iframe']}
                  title={`Cinematic Editor · ${scene.title}`}
                  src={iframeUrl}
                />
              ) : (
                <>
                  <div className={styles['vp-hud-top']}>
                    <div className={styles['vp-pill']}>
                      {scene.title.toUpperCase()} / EXTERIOR WORLD · Perspective · LOD 0 · Draco
                    </div>
                    <div className={styles['vp-pill']}>
                      {activeModule === 'environment'
                        ? `${bundle.environment.sky_preset} · ${bundle.environment.sun_elevation}° · Exposure ${bundle.environment.exposure}`
                        : `FOV ${bundle.camera.fov}° · ${bundle.camera.easing}`}
                    </div>
                  </div>

                  <div className={styles['vp-center-sim']}>
                    {viewportMode === 'no_model' ? (
                      <div className={styles['empty-viewport-box']}>
                        <strong style={{ fontSize: 16 }}>Chưa có mô hình 3D cho phân cảnh này</strong>
                        <p style={{ margin: 0, fontSize: 13, color: '#9ca3af' }}>
                          Tải lên tệp ExteriorGLB hoặc InteriorGLB trong mục Di sản → Media &amp; 3D để bắt đầu dựng góc quay.
                        </p>
                        <div style={{ display: 'flex', gap: 8, marginTop: 6 }}>
                          <Link href="/admin/heritages" className={`${styles['btn']} ${styles['btn-primary']}`}>
                            Mở Media &amp; 3D
                          </Link>
                          <button
                            type="button"
                            className={styles['btn']}
                            onClick={() => setViewportMode('interactive')}
                          >
                            Dùng mô phỏng tạm
                          </button>
                        </div>
                      </div>
                    ) : viewportMode === 'streaming' ? (
                      <div className={styles['streaming-card']}>
                        <div className={styles['stream-row']}>
                          <span>Model download</span>
                          <span>68%</span>
                        </div>
                        <div className={styles['stream-track']}>
                          <div className={styles['stream-fill']} style={{ width: '68%' }} />
                        </div>
                        <div className={styles['stream-sub']}>
                          58,8 / 86,4 MB · Dữ liệu hình học từ R2 về thiết bị · LOD 2 đã sẵn sàng điều hướng
                        </div>

                        <div className={styles['stream-row']} style={{ marginTop: 6 }}>
                          <span>Texture decompression</span>
                          <span>42%</span>
                        </div>
                        <div className={styles['stream-track']}>
                          <div
                            className={`${styles['stream-fill']} ${styles['stream-fill-blue']}`}
                            style={{ width: '42%' }}
                          />
                        </div>
                        <div className={styles['stream-sub']}>
                          KTX2 → GPU · Tiến trình giải nén độc lập
                        </div>
                      </div>
                    ) : (
                      <div className={styles['stage-wireframe']}>
                        {showGrid && <div className={styles['stage-grid']} />}
                        <span className={styles['pose-badge']} style={{ top: 18, left: 20 }}>
                          A · Điểm đầu ({bundle.camera.start_pos.x}, {bundle.camera.start_pos.y}, {bundle.camera.start_pos.z})
                        </span>
                        <span className={styles['pose-badge']} style={{ bottom: 18, right: 20 }}>
                          B · Điểm cuối ({bundle.camera.end_pos.x}, {bundle.camera.end_pos.y}, {bundle.camera.end_pos.z})
                        </span>
                        {showHotspots &&
                          bundle.hotspots.map((hs, idx) => (
                            <span
                              key={hs.id}
                              className={styles['hotspot-pin']}
                              style={{ left: `${28 + idx * 24}%`, top: `${44 + (idx % 2) * 16}%` }}
                              title={hs.title}
                            >
                              {idx + 1}
                            </span>
                          ))}
                      </div>
                    )}
                  </div>
                </>
              )}
            </div>

            <div className={styles['vp-timeline']}>
              <div className={styles['timeline-top']}>
                <span>
                  {activeModule === 'camera_path'
                    ? `Camera path · ${bundle.camera.keyframes.length} keyframes`
                    : `Camera A → B · ${bundle.camera.easing}`}
                </span>
                <span>
                  {formatVttTime(playhead)} / {formatVttTime(bundle.camera.duration_sec)}
                </span>
              </div>
              <input
                type="range"
                min={0}
                max={bundle.camera.duration_sec}
                step={0.5}
                value={playhead}
                onChange={e => setPlayhead(Number(e.target.value))}
                className={styles['timeline-slider']}
              />
            </div>

            <div className={styles['vp-statusbar']}>
              <span>
                {viewportMode === 'streaming'
                  ? '42 FPS | Partial load | LOD 2 ready | 3,2 MB/s'
                  : 'Kéo chuột để xoay · Shift + kéo để di chuyển · 1 đơn vị = 1 m'}
              </span>
              <span>
                {viewportMode === 'streaming'
                  ? '68% model / 42% texture'
                  : `60 FPS · ${bundle.hotspots.length} hotspots`}
              </span>
            </div>
          </section>

          {/* Right: Dedicated Inspector for Wave 3 */}
          <StudioInspector
            activeTab={activeModule}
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
