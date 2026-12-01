'use client';

import { useMemo, useState } from 'react';
import { slugifyVietnamese, type StudioHotspotItem } from './content-adapter';
import styles from './studio/studio.module.css';

interface HotspotPanelProps {
  sceneId: number;
  hotspots: StudioHotspotItem[];
  onChange: (next: StudioHotspotItem[]) => void;
}

const ARTIFACT_KEY_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export default function HotspotPanel({ sceneId, hotspots, onChange }: HotspotPanelProps) {
  const [selectedId, setSelectedId] = useState<number>(hotspots[0]?.id ?? 0);

  const active = useMemo(
    () => hotspots.find(h => h.id === selectedId) ?? hotspots[0] ?? null,
    [hotspots, selectedId]
  );

  function updateActive(patch: Partial<StudioHotspotItem>) {
    if (!active) return;
    onChange(hotspots.map(h => (h.id === active.id ? { ...h, ...patch } : h)));
  }

  function addHotspot() {
    const nextId = hotspots.reduce((m, h) => Math.max(m, h.id), 0) + 1;
    const created: StudioHotspotItem = {
      id: nextId,
      scene_id: sceneId,
      interactive_id: 1,
      title: `Điểm nhấn ${hotspots.length + 1}`,
      category: 'architecture',
      popup_text: 'Mô tả chi tiết kiến trúc hoặc câu chuyện lịch sử tại điểm này.',
      artifact_key: `hotspot-${nextId}`,
      pin_pos: { x: 0, y: 2.0, z: 0 },
      cam_pos: { x: 1.5, y: 2.8, z: -3.5 },
      cam_target: { x: 0, y: 2.0, z: 0 },
      media_url: '',
      audio_url: '',
      sort_order: hotspots.length + 1,
      visible: true,
      signature: `hs-${nextId}`,
    };
    onChange([...hotspots, created]);
    setSelectedId(created.id);
  }

  function moveHotspot(index: number, delta: number) {
    const target = index + delta;
    if (target < 0 || target >= hotspots.length) return;
    const next = [...hotspots];
    [next[index], next[target]] = [next[target], next[index]];
    onChange(next.map((h, i) => ({ ...h, sort_order: i + 1 })));
  }

  function deleteActive() {
    if (!active) return;
    const next = hotspots.filter(h => h.id !== active.id);
    onChange(next);
    setSelectedId(next[0]?.id ?? 0);
  }

  const keyInvalid = active ? !ARTIFACT_KEY_RE.test(active.artifact_key.trim()) : false;
  const yOutOfBounds = active ? active.pin_pos.y < 0 || active.pin_pos.y > 24 : false;

  return (
    <div className={styles['panel-workspace']}>
      <div className={styles['split-2']}>
        {/* Left: Hotspot list */}
        <section className={styles['card']}>
          <div className={styles['inspector-head']}>
            <div>
              <h2 className={styles['inspector-title']}>Danh sách Hotspots ({hotspots.length})</h2>
              <small style={{ color: '#928f86' }}>
                Thứ tự này hiển thị trong Guide Stories của phân cảnh.
              </small>
            </div>
            <button
              type="button"
              className={`${styles['btn']} ${styles['btn-primary']} ${styles['btn-xs']}`}
              onClick={addHotspot}
            >
              + Thêm hotspot
            </button>
          </div>

          <div className={styles['section-box']}>
            <div className={styles['section-label']}>Đặt trên bề mặt</div>
            <small style={{ color: '#615f57' }}>
              Chọn + Thêm hotspot, sau đó tinh chỉnh tọa độ LensPos hoặc đồng bộ góc nhìn Focus Camera.
            </small>
          </div>

          {hotspots.map((hs, idx) => (
            <div
              key={hs.id}
              onClick={() => setSelectedId(hs.id)}
              className={styles['keyframe-item']}
              style={{
                cursor: 'pointer',
                borderColor: active?.id === hs.id ? '#201f1c' : undefined,
                background: active?.id === hs.id ? '#fbfbf8' : '#ffffff',
              }}
            >
              <div className={styles['keyframe-top']}>
                <span>
                  {idx + 1}. {hs.title}
                </span>
                <span style={{ fontSize: 11, color: hs.visible ? '#1f7a4c' : '#928f86' }}>
                  {hs.visible ? 'Hiện' : 'Ẩn'}
                </span>
              </div>
              <div style={{ fontSize: 12, color: '#928f86' }}>{hs.artifact_key || 'chưa có key'}</div>
              <div className={styles['asset-card-actions']} onClick={e => e.stopPropagation()}>
                <button
                  type="button"
                  className={`${styles['btn']} ${styles['btn-xs']}`}
                  onClick={() =>
                    onChange(hotspots.map(h => (h.id === hs.id ? { ...h, visible: !h.visible } : h)))
                  }
                >
                  {hs.visible ? 'Ẩn' : 'Hiện'}
                </button>
                <button
                  type="button"
                  className={`${styles['btn']} ${styles['btn-xs']}`}
                  disabled={idx === 0}
                  onClick={() => moveHotspot(idx, -1)}
                >
                  ↑ Lên
                </button>
                <button
                  type="button"
                  className={`${styles['btn']} ${styles['btn-xs']}`}
                  disabled={idx === hotspots.length - 1}
                  onClick={() => moveHotspot(idx, 1)}
                >
                  ↓ Xuống
                </button>
              </div>
            </div>
          ))}
        </section>

        {/* Right: Hotspot Inspector */}
        {active ? (
          <section className={styles['card']}>
            <div className={styles['inspector-head']}>
              <div>
                <h2 className={styles['inspector-title']}>
                  Hotspot {String(active.sort_order).padStart(2, '0')} · {active.title}
                </h2>
                <small style={{ color: keyInvalid || yOutOfBounds ? '#c9372c' : '#1f7a4c' }}>
                  {keyInvalid || yOutOfBounds ? 'Đang chọn · Cần sửa lỗi hợp lệ' : 'Đang chọn · Hợp lệ'}
                </small>
              </div>
              <button
                type="button"
                className={`${styles['btn']} ${styles['btn-xs']}`}
                style={{ color: '#c9372c', borderColor: '#ffd5d2' }}
                onClick={deleteActive}
              >
                Delete Hotspot
              </button>
            </div>

            <div className={styles['vec3-grid']} style={{ gridTemplateColumns: 'repeat(2, minmax(0, 1fr))' }}>
              <div className={styles['field']}>
                <label>PopupTitle *</label>
                <input
                  className={styles['input']}
                  value={active.title}
                  onChange={e => updateActive({ title: e.target.value })}
                />
              </div>
              <div className={styles['field']}>
                <label>ArtifactKey (slug) *</label>
                <input
                  className={styles['input']}
                  value={active.artifact_key}
                  onChange={e => updateActive({ artifact_key: slugifyVietnamese(e.target.value) })}
                />
                {keyInvalid && (
                  <span className={styles['error-text']}>
                    ! Nhập ArtifactKey, chỉ dùng a–z, 0–9 và dấu gạch ngang.
                  </span>
                )}
              </div>
            </div>

            <div className={styles['field']}>
              <label>PopupText</label>
              <textarea
                className={styles['textarea']}
                value={active.popup_text}
                onChange={e => updateActive({ popup_text: e.target.value })}
              />
            </div>

            <div className={styles['section-box']}>
              <div className={styles['section-label']}>Transform · LensPos (m)</div>
              <div className={styles['vec3-grid']}>
                {(['x', 'y', 'z'] as const).map(axis => (
                  <div key={axis} className={styles['field']}>
                    <label>{axis.toUpperCase()} (m)</label>
                    <input
                      type="number"
                      step="0.1"
                      className={styles['input']}
                      value={active.pin_pos[axis]}
                      onChange={e =>
                        updateActive({
                          pin_pos: { ...active.pin_pos, [axis]: Number(e.target.value) || 0 },
                        })
                      }
                    />
                  </div>
                ))}
              </div>
              {yOutOfBounds && (
                <div className={styles['warn-banner']}>
                  ! Y = {active.pin_pos.y.toFixed(2)} m vượt biên mô hình (0–24 m).
                </div>
              )}
            </div>

            <div className={styles['section-box']}>
              <div className={styles['inspector-head']}>
                <span className={styles['section-label']}>Focus Camera (Position &amp; Target)</span>
                <button
                  type="button"
                  className={`${styles['btn']} ${styles['btn-xs']}`}
                  onClick={() =>
                    updateActive({
                      cam_pos: { x: active.pin_pos.x + 1.2, y: active.pin_pos.y + 0.8, z: active.pin_pos.z - 4.0 },
                      cam_target: { ...active.pin_pos },
                    })
                  }
                >
                  Set from Current View
                </button>
              </div>
              <div className={styles['vec3-grid']}>
                {(['x', 'y', 'z'] as const).map(axis => (
                  <div key={`pos-${axis}`} className={styles['field']}>
                    <label>Cam {axis.toUpperCase()}</label>
                    <input
                      type="number"
                      step="0.1"
                      className={styles['input']}
                      value={active.cam_pos[axis]}
                      onChange={e =>
                        updateActive({
                          cam_pos: { ...active.cam_pos, [axis]: Number(e.target.value) || 0 },
                        })
                      }
                    />
                  </div>
                ))}
              </div>
            </div>

            <div className={styles['vec3-grid']} style={{ gridTemplateColumns: 'repeat(2, minmax(0, 1fr))' }}>
              <div className={styles['field']}>
                <label>Rich media · Image / Video URL</label>
                <input
                  className={styles['input']}
                  placeholder="hotspots/lau-ngu-phung.webp"
                  value={active.media_url}
                  onChange={e => updateActive({ media_url: e.target.value })}
                />
              </div>
              <div className={styles['field']}>
                <label>Rich media · Audio URL</label>
                <input
                  className={styles['input']}
                  placeholder="hotspots/lau-ngu-phung-vi.mp3"
                  value={active.audio_url}
                  onChange={e => updateActive({ audio_url: e.target.value })}
                />
              </div>
            </div>
          </section>
        ) : (
          <section className={styles['card']}>
            <p>Chưa có hotspot nào. Nhấn “+ Thêm hotspot” để bắt đầu.</p>
          </section>
        )}
      </div>
    </div>
  );
}
