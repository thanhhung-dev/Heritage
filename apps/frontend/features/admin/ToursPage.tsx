'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import {
  deleteTourScene,
  listHeritages,
  listTourScenes,
  reorderScenesList,
  reorderTourScenes,
  saveTourScene,
  slugifyVietnamese,
  type HeritageAdminItem,
  type TourSceneItem,
} from './content-adapter';
import styles from './tours/tours.module.css';
import { uploadHeritageAsset } from './heritages/asset-client';
import { adminApi, jsonBody } from './api';

function formatDurationMmSs(totalSeconds: number): string {
  const mins = Math.floor(totalSeconds / 60);
  const secs = totalSeconds % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export default function ToursPage() {
  const params = useSearchParams();
  const queryHeritageId = Number(params.get('heritage'));

  const [heritages, setHeritages] = useState<HeritageAdminItem[]>([]);
  const [selectedHeritageId, setSelectedHeritageId] = useState<number>(
    Number.isSafeInteger(queryHeritageId) && queryHeritageId > 0 ? queryHeritageId : 1
  );
  const [scenes, setScenes] = useState<TourSceneItem[]>([]);
  const [serverSceneIds, setServerSceneIds] = useState<number[]>([]);
  const [selectedSceneId, setSelectedSceneId] = useState<number | null>(null);
  const [orderDirty, setOrderDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [dropIndex, setDropIndex] = useState<number | null>(null);
  const [savedToast, setSavedToast] = useState('');

  // Local editor fields for currently selected scene
  const [editTitle, setEditTitle] = useState('');
  const [editSlug, setEditSlug] = useState('');
  const [editDesc, setEditDesc] = useState('');
  const [modelSource, setModelSource] = useState<'exterior' | 'interior'>('exterior');
  const [ambientSource, setAmbientSource] = useState<'primary' | 'alt'>('primary');


  const loadWorkspace = useCallback(async (heritageId: number) => {
    const hRes = await listHeritages();
    setHeritages(hRes.items);
    const activeItem = hRes.items.find(h => h.id === heritageId) ?? hRes.items[0];
    const activeId = activeItem?.id ?? 1;
    setSelectedHeritageId(activeId);
    const sRes = await listTourScenes(activeId, activeItem?.slug);
    setScenes(sRes.items);
    setServerSceneIds(sRes.items.map(s => s.id));
    setOrderDirty(false);
    if (sRes.items.length > 0) {
      setSelectedSceneId(prev => (sRes.items.some(s => s.id === prev) ? prev : sRes.items[0].id));
    } else {
      setSelectedSceneId(null);
    }
  }, []);

  useEffect(() => {
    void loadWorkspace(selectedHeritageId).catch(error => { setScenes([]); setSavedToast(error instanceof Error ? error.message : 'Cannot load tours.'); });
  }, [loadWorkspace, selectedHeritageId]);

  const activeHeritage = useMemo(
    () => heritages.find(h => h.id === selectedHeritageId) ?? heritages[0] ?? null,
    [heritages, selectedHeritageId]
  );

  const activeScene = useMemo(
    () => scenes.find(s => s.id === selectedSceneId) ?? scenes[0] ?? null,
    [scenes, selectedSceneId]
  );

  useEffect(() => {
    if (!activeScene) return;
    setEditTitle(activeScene.title);
    setEditSlug(`s${activeScene.sequence + 1}`);
    setEditDesc(activeScene.description);
    setModelSource(activeScene.use_interior_model ? 'interior' : 'exterior');
    setAmbientSource(activeScene.use_ambient_audio_alt ? 'alt' : 'primary');
    setSavedToast('');
  }, [activeScene]);

  const totalDuration = useMemo(
    () => scenes.reduce((sum, s) => sum + s.duration_seconds, 0),
    [scenes]
  );

  function moveScene(from: number, to: number) {
    if (from === to || to < 0 || to >= scenes.length) return;
    setScenes(prev => reorderScenesList(prev, from, to));
    setOrderDirty(true);
  }

  async function handleSaveOrder() {
    if (!activeHeritage || busy) return;
    setBusy(true);
    try {
      const res = await reorderTourScenes(activeHeritage.id, scenes, serverSceneIds);
      setScenes(res.items);
      setServerSceneIds(res.items.map(s => s.id));
      setOrderDirty(false);
      setSavedToast(
        res.source === 'api'
          ? 'Đã đồng bộ thứ tự phân cảnh lên Backend API.'
          : 'Đã lưu thứ tự phân cảnh (local draft).',
      );
    } catch (error) { setSavedToast(error instanceof Error ? error.message : 'The operation failed.'); } finally {
      setBusy(false);
    }
  }

  async function handleAddScene() {
    if (!activeHeritage || busy) return;
    setBusy(true);
    try {
      const res = await saveTourScene(activeHeritage.id, {
        title: `Phân cảnh ${scenes.length + 1} — Mới`,
        description: 'Mô tả nội dung dẫn chuyện cho phân cảnh này.',
        duration_seconds: 30,
      });
      setScenes(res.items);
      const created = res.items[res.items.length - 1];
      if (created) setSelectedSceneId(created.id);
    } catch (error) { setSavedToast(error instanceof Error ? error.message : 'The operation failed.'); } finally {
      setBusy(false);
    }
  }

  async function handleSaveScene() {
    if (!activeHeritage || !activeScene || !editTitle.trim() || busy) return;
    setBusy(true);
    try {
      const res = await saveTourScene(activeHeritage.id, {
        ...activeScene,
        title: editTitle.trim(),
        description: editDesc.trim(),
        use_interior_model: modelSource === 'interior', use_ambient_audio_alt: ambientSource === 'alt',
      });
      setScenes(res.items);
      setSavedToast('Đã lưu thay đổi phân cảnh.');
    } catch (error) { setSavedToast(error instanceof Error ? error.message : 'The operation failed.'); } finally {
      setBusy(false);
    }
  }

  async function handleDeleteScene(scene: TourSceneItem) {
    if (!activeHeritage || busy || scenes.length <= 1) return;
    if (!window.confirm(`Xóa phân cảnh “${scene.title}”?`)) return;
    setBusy(true);
    try {
      const res = await deleteTourScene(activeHeritage.id, scene);
      setScenes(res.items);
      setSelectedSceneId(res.items[0]?.id ?? null);
    } catch (error) { setSavedToast(error instanceof Error ? error.message : 'The operation failed.'); } finally {
      setBusy(false);
    }
  }

  async function handleAddMedia(file: File) {
    if (!activeScene || !activeHeritage || busy) return;
    setBusy(true);
    try {
      const receipt = await uploadHeritageAsset(file, /\.(mp4|webm)$/i.test(file.name) ? 'video' : 'image', new AbortController().signal, () => {});
      await adminApi(`/scenes/${activeScene.id}/media`,{ method:'POST',...jsonBody({upload_id:receipt.upload_id}) });
      await loadWorkspace(activeHeritage.id);
    } catch (error) { setSavedToast(error instanceof Error ? error.message : 'Media upload failed.'); }
    finally { setBusy(false); }
  }
  async function removeMedia(id: number) {
    if (!activeScene || !activeHeritage || busy) return;
    setBusy(true);
    try { await adminApi(`/scenes/${activeScene.id}/media/${id}`,{method:'DELETE'}); await loadWorkspace(activeHeritage.id); }
    catch(error) { setSavedToast(String(error)); } finally { setBusy(false); }
  }

  const firstSceneId = scenes[0]?.id ?? null;

  return (
    <div className={styles['page']}>
      <header className={styles['action-bar']}>
        <div>
          <div className={styles['breadcrumb']}>
            <Link href="/admin/heritages">Di sản</Link>
            <span>/</span>
            <select
              aria-label="Chọn di sản"
              className={styles['heritage-select']}
              value={selectedHeritageId}
              onChange={event => setSelectedHeritageId(Number(event.target.value))}
            >
              {heritages.map(h => (
                <option key={h.id} value={h.id}>
                  {h.title}
                </option>
              ))}
            </select>
            <span>/</span>
            <span>Tour workspace</span>
          </div>
          <h1 className={styles['title']}>
            Kịch bản tham quan · {activeHeritage?.title ?? 'Đang tải…'}
          </h1>
        </div>

        <div className={styles['bar-right']}>
          <div className={styles['meta-stack']}>
            <span>
              {scenes.length} phân cảnh · {formatDurationMmSs(totalDuration)} dự kiến
            </span>
            {orderDirty && <span className={styles['dirty-dot']}>● Thứ tự đã thay đổi</span>}
          </div>
          <Link href={`/admin/studio/${firstSceneId}?tab=preview`} className={styles['btn']}>
            Preview Draft
          </Link>
          <button
            type="button"
            className={`${styles['btn']} ${styles['btn-primary']}`}
            disabled={!orderDirty || busy}
            onClick={() => void handleSaveOrder()}
          >
            {busy ? 'Đang lưu…' : 'Lưu thứ tự'}
          </button>
        </div>
      </header>

      <div className={styles['workspace']}>
        {/* Left: Scene Storyboard */}
        <aside className={styles['storyboard-panel']}>
          <div className={styles['panel-head']}>
            <div>
              <h2 className={styles['panel-title']}>Kịch bản phân cảnh</h2>
              <p className={styles['panel-sub']}>
                Overview ghim cố định · {scenes.length} scenes
              </p>
            </div>
            <button
              type="button"
              className={`${styles['btn']} ${styles['btn-sm']}`}
              disabled={busy}
              onClick={() => void handleAddScene()}
            >
              + Thêm cảnh
            </button>
          </div>

          <div className={styles['drag-hint']}>⋮⋮ Kéo để sắp xếp · Overview đã ghim</div>

          <div className={styles['scene-list']}>
            <div className={`${styles['scene-card']} ${styles['scene-card-pinned']}`}>
              <div className={styles['scene-card-top']}>
                <span className={styles['scene-code']}>📌 OVERVIEW · GHIM</span>
                <span className={`${styles['mini-pill']} ${styles['mini-pill-ok']}`}>Mở đầu</span>
              </div>
              <div className={styles['scene-name']}>Toàn cảnh di sản</div>
              <div className={styles['scene-meta-row']}>
                <span>{activeHeritage?.title}</span>
                <span>· Camera tổng quan</span>
              </div>
            </div>

            {scenes.map((scene, index) => {
              const isSelected = activeScene?.id === scene.id;
              return (
                <div
                  key={scene.id}
                  draggable
                  onDragStart={() => setDragIndex(index)}
                  onDragOver={event => {
                    event.preventDefault();
                    setDropIndex(index);
                  }}
                  onDragLeave={() => setDropIndex(null)}
                  onDrop={() => {
                    if (dragIndex !== null) moveScene(dragIndex, index);
                    setDragIndex(null);
                    setDropIndex(null);
                  }}
                  onClick={() => setSelectedSceneId(scene.id)}
                  className={`${styles['scene-card']} ${
                    isSelected ? styles['scene-card-active'] : ''
                  } ${dropIndex === index && dragIndex !== index ? styles['scene-card-drop'] : ''}`}
                >
                  <div className={styles['scene-card-top']}>
                    <span className={styles['scene-code']}>
                      ⋮⋮ SCENE {String(index + 1).padStart(2, '0')}
                    </span>
                    <div
                      className={styles['scene-reorder-actions']}
                      onClick={event => event.stopPropagation()}
                    >
                      <button
                        type="button"
                        className={styles['icon-btn']}
                        disabled={index === 0 || busy}
                        aria-label={`Di chuyển ${scene.title} lên`}
                        onClick={() => moveScene(index, index - 1)}
                      >
                        ↑
                      </button>
                      <button
                        type="button"
                        className={styles['icon-btn']}
                        disabled={index === scenes.length - 1 || busy}
                        aria-label={`Di chuyển ${scene.title} xuống`}
                        onClick={() => moveScene(index, index + 1)}
                      >
                        ↓
                      </button>
                      <button
                        type="button"
                        className={styles['icon-btn']}
                        disabled={scenes.length <= 1 || busy}
                        aria-label={`Xóa ${scene.title}`}
                        onClick={() => void handleDeleteScene(scene)}
                      >
                        ×
                      </button>
                    </div>
                  </div>
                  <div className={styles['scene-name']}>{scene.title}</div>
                  <div className={styles['scene-meta-row']}>
                    <span className={styles['mini-pill']}>
                      {formatDurationMmSs(scene.duration_seconds)}
                    </span>
                    <span
                      className={`${styles['mini-pill']} ${
                        scene.camera_path_url ? styles['mini-pill-ok'] : styles['mini-pill-warn']
                      }`}
                    >
                      {scene.camera_path_url ? 'Camera ✓' : 'Chưa có camera'}
                    </span>
                    <span className={styles['mini-pill']}>{scene.hotspot_count} hotspots</span>
                  </div>
                </div>
              );
            })}
          </div>
        </aside>

        {/* Right: Scene Editor */}
        {activeScene && (
          <section className={styles['editor-panel']}>
            <div className={styles['panel-head']}>
              <div>
                <div className={styles['eyebrow']}>
                  SCENE {String(activeScene.sequence + 1).padStart(2, '0')} / THÔNG TIN PHÂN CẢNH
                </div>
                <h2 className={styles['title']} style={{ marginTop: 4 }}>
                  {editTitle || activeScene.title}
                </h2>
                <p className={styles['panel-sub']}>
                  Cấu hình nội dung, nguồn mô hình và câu chuyện AI Guide của phân cảnh.
                </p>
              </div>
              <Link
                href={`/admin/studio/${activeScene.id}`}
                className={`${styles['btn']} ${styles['btn-primary']}`}
              >
                Mở trong 3D Studio →
              </Link>
            </div>

            <div className={styles['form-grid']}>
              <div className={styles['field-group']}>
                <label className={styles['field-label']} htmlFor="scene-title">
                  Tên phân cảnh *
                </label>
                <input
                  id="scene-title"
                  className={styles['input']}
                  value={editTitle}
                  onChange={event => {
                    setEditTitle(event.target.value);
                    setEditSlug(slugifyVietnamese(event.target.value));
                  }}
                />
              </div>

              <div className={styles['field-group']}>
                <label className={styles['field-label']} htmlFor="scene-slug">
                  Slug *
                </label>
                <input
                  id="scene-slug"
                  className={styles['input']}
                  value={`s${activeScene.sequence + 1}`}
                  readOnly
                />
                <span className={styles['hint-ok']}>
                  ✓ Slug hợp lệ · /{activeHeritage?.slug ?? 'di-san'}/{editSlug || 'scene'}
                </span>
              </div>
            </div>

            <div className={styles['field-group']}>
              <label className={styles['field-label']} htmlFor="scene-desc">
                Mô tả phân cảnh
              </label>
              <textarea
                id="scene-desc"
                className={styles['textarea']}
                value={editDesc}
                onChange={event => setEditDesc(event.target.value)}
              />
            </div>

            <div className={styles['form-grid']}>
              <div className={styles['option-box']}>
                <div className={styles['option-title']}>Nguồn mô hình · Model source</div>
                <div className={styles['toggle-pair']}>
                  <button
                    type="button"
                    className={`${styles['toggle-btn']} ${
                      modelSource === 'exterior' ? styles['toggle-btn-active'] : ''
                    }`}
                    onClick={() => setModelSource('exterior')}
                  >
                    {modelSource === 'exterior' ? '✓ ' : ''}Exterior World
                  </button>
                  <button
                    type="button"
                    className={`${styles['toggle-btn']} ${
                      modelSource === 'interior' ? styles['toggle-btn-active'] : ''
                    }`}
                    onClick={() => setModelSource('interior')}
                  >
                    {modelSource === 'interior' ? '✓ ' : ''}Use Interior Model
                  </button>
                </div>
              </div>

              <div className={styles['option-box']}>
                <div className={styles['option-title']}>Âm thanh nền · Ambient Audio</div>
                <div className={styles['toggle-pair']}>
                  <button
                    type="button"
                    className={`${styles['toggle-btn']} ${
                      ambientSource === 'primary' ? styles['toggle-btn-active'] : ''
                    }`}
                    onClick={() => setAmbientSource('primary')}
                  >
                    {ambientSource === 'primary' ? '✓ ' : ''}Ambient chính
                  </button>
                  <button
                    type="button"
                    className={`${styles['toggle-btn']} ${
                      ambientSource === 'alt' ? styles['toggle-btn-active'] : ''
                    }`}
                    onClick={() => setAmbientSource('alt')}
                  >
                    {ambientSource === 'alt' ? '✓ ' : ''}Alt Ambient
                  </button>
                </div>
              </div>
            </div>

            <div className={styles['sub-header']}>
              <h3 className={styles['sub-title']}>Câu chuyện AI Guide</h3>
              <button
                type="button"
                className={`${styles['btn']} ${styles['btn-sm']}`}
                onClick={() => { if (activeScene) window.location.assign(`/admin/studio/${activeScene.id}?tab=hotspots`); }}
              >
                + Thêm câu hỏi
              </button>
            </div>

            <div className={styles['story-grid']}>
              {(activeScene.guide_stories ?? []).map(story => (
                <div key={story.id} className={styles['story-card']}>
                  <div className={styles['story-question']}>{story.question}</div>
                  <div className={styles['story-ref']}>
                    <span>Nguồn liên kết · {story.source_ids.join(', ')} ↗</span>

                  </div>
                </div>
              ))}
            </div>

            <div className={styles['sub-header']}>
              <h3 className={styles['sub-title']}>Tư liệu của phân cảnh</h3>
              <button
                type="button"
                className={`${styles['btn']} ${styles['btn-sm']}`}
                onClick={() => document.getElementById('scene-media-upload')?.click()}
              >
                + Thêm tư liệu
              </button>
            </div>

            <input id="scene-media-upload" aria-label="Upload scene media" type="file" accept=".png,.jpg,.jpeg,.webp,.mp4,.webm" hidden disabled={busy}
              onChange={event => { const file=event.target.files?.[0];event.target.value='';if(file)void handleAddMedia(file); }} />
            <div className={styles['media-grid']}>
              {(activeScene.media ?? []).map(media => (
                <div key={media.id} className={styles['media-card']}>
                  <div className={styles['media-thumb']}>
                    {media.type === 'video' ? <video src={media.asset_url} controls preload="metadata" style={{maxWidth:'100%'}} /> : <img src={media.asset_url} alt={media.title ?? ''} style={{maxWidth:'100%',maxHeight:160,objectFit:'cover'}} />}
                  </div>
                  <div className={styles['media-caption']}>{media.title}<button type="button" disabled={busy} onClick={() => void removeMedia(media.id)}>Remove</button></div>
                </div>
              ))}
            </div>

            <div className={styles['save-footer']}>
              <span className={styles['save-status']}>
                {savedToast ||
                  `✓ 3D đã cấu hình · ${activeScene.hotspot_count} highlights · ${
                    activeScene.audio_ready ? 'Audio + Transcript sẵn sàng' : 'Chưa có Audio'
                  }`}
              </span>
              <button
                type="button"
                className={`${styles['btn']} ${styles['btn-primary']}`}
                disabled={busy || !editTitle.trim()}
                onClick={() => void handleSaveScene()}
              >
                {busy ? 'Đang lưu…' : 'Lưu phân cảnh'}
              </button>
            </div>
          </section>
        )}
      </div>
    </div>
  );
}
