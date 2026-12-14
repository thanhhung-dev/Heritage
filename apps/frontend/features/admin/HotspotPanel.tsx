'use client';

import { useEffect, useMemo, useState } from 'react';
import { slugifyVietnamese, type StudioHotspotItem } from './content-adapter';
import { heritageAdminClient } from './heritages/client';
import type { AdminPassageLinkOut } from './heritages/contracts';
import styles from './studio/studio.module.css';

interface HotspotPanelProps {
  sceneId: number;
  hotspots: StudioHotspotItem[];
  onChange: (next: StudioHotspotItem[]) => void;
  inspectorMode?: boolean;
  selectedId?: number;
  onSelect?: (id: number) => void;
  ready?: boolean;
  onCaptureCamera?: () => { position: [number, number, number]; target: [number, number, number] } | null;
  onFocusCamera?: (pos: { x: number; y: number; z: number }, target: { x: number; y: number; z: number }) => void;
}

const ARTIFACT_KEY_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export default function HotspotPanel({
  sceneId,
  hotspots,
  onChange,
  inspectorMode = false,
  selectedId: controlledSelectedId,
  onSelect,
  ready = false,
  onCaptureCamera,
  onFocusCamera,
}: HotspotPanelProps) {
  const [internalSelectedId, setInternalSelectedId] = useState<number>(hotspots[0]?.id ?? 0);
  const selectedId = controlledSelectedId ?? internalSelectedId;
  const selectHotspot = (id: number) => {
    setInternalSelectedId(id);
    onSelect?.(id);
  };
  const [passages, setPassages] = useState<AdminPassageLinkOut[]>([]);
  const [passageInput, setPassageInput] = useState('');
  const [apiBusy, setApiBusy] = useState(false);
  const [apiStatus, setApiStatus] = useState('');

  const active = useMemo(
    () => hotspots.find(h => h.id === selectedId) ?? hotspots[0] ?? null,
    [hotspots, selectedId]
  );

  useEffect(() => {
    if (!active || active.id <= 0) {
      setPassages([]);
      return;
    }
    let mounted = true;
    setApiStatus('');
    void heritageAdminClient
      .listHighlightPassages(active.id)
      .then(rows => {
        if (mounted) setPassages(rows);
      })
      .catch(() => {
        if (mounted) setPassages([]);
      });
    return () => {
      mounted = false;
    };
  }, [active?.id]);

  async function handleLinkPassage() {
    const pid = passageInput.trim();
    if (!active || active.id <= 0 || !pid || apiBusy) return;
    setApiBusy(true);
    setApiStatus('');
    try {
      const linked = await heritageAdminClient.linkHighlightPassage(active.id, pid);
      setPassages(prev => [...prev.filter(p => p.passage_id !== linked.passage_id), linked]);
      setPassageInput('');
      setApiStatus(`Linked passage ${linked.passage_id}.`);
    } catch (error) {
      setApiStatus(error instanceof Error ? error.message : 'Unable to link passage.');
    } finally {
      setApiBusy(false);
    }
  }

  async function handleUnlinkPassage(passageId: string) {
    if (!active || active.id <= 0 || apiBusy) return;
    setApiBusy(true);
    setApiStatus('');
    try {
      await heritageAdminClient.unlinkHighlightPassage(active.id, passageId);
      setPassages(prev => prev.filter(p => p.passage_id !== passageId));
      setApiStatus(`Unlinked passage ${passageId}.`);
    } catch (error) {
      setApiStatus(error instanceof Error ? error.message : 'Unable to unlink passage.');
    } finally {
      setApiBusy(false);
    }
  }

  function updateActive(patch: Partial<StudioHotspotItem>) {
    if (!active) return;
    onChange(hotspots.map(h => (h.id === active.id ? { ...h, ...patch } : h)));
  }

  function addHotspot() {
    const nextId = Math.min(0, ...hotspots.map(h => h.id)) - 1;
    const created: StudioHotspotItem = {
      id: nextId,
      scene_id: sceneId,
      interactive_id: 0,
      title: `Hotspot ${hotspots.length + 1}`,
      category: 'architecture',
      popup_text: 'Describe the architecture or historical story at this point.',
      artifact_key: `hotspot-${Math.abs(nextId)}`,
      pin_pos: { x: 0, y: 2.0, z: 0 },
      lens_scale: { x: 1, y: 1, z: 1 },
      cam_pos: { x: 1.5, y: 2.8, z: -3.5 },
      cam_target: { x: 0, y: 2.0, z: 0 },
      media_url: '',
      audio_url: '',
      sort_order: hotspots.length + 1,
      visible: true,
      signature: `hs-${nextId}`,
    };
    onChange([...hotspots, created]);
    selectHotspot(created.id);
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
    selectHotspot(next[0]?.id ?? 0);
  }

  const keyInvalid = active ? !ARTIFACT_KEY_RE.test(active.artifact_key.trim()) : false;
  const yOutOfBounds = active ? active.pin_pos.y < 0 || active.pin_pos.y > 24 : false;

  const listSection = (
    <section className={inspectorMode ? styles['section-box'] : styles['card']}>
      <div className={styles['inspector-head']}>
        <div>
          <h2 className={styles['inspector-title']}>Hotspots ({hotspots.length})</h2>
          <small style={{ color: '#71717a' }}>
            Drag the XYZ gizmo in the 3D viewport or edit coordinates below.
          </small>
        </div>
        <button
          type="button"
          className={`${styles['btn']} ${styles['btn-primary']} ${styles['btn-xs']}`}
          onClick={addHotspot}
        >
          + Add hotspot
        </button>
      </div>

      {hotspots.map((hs, idx) => (
        <div
          key={hs.id}
          onClick={() => selectHotspot(hs.id)}
          className={styles['keyframe-item']}
          style={{
            cursor: 'pointer',
            borderColor: active?.id === hs.id ? '#18181b' : undefined,
            background: active?.id === hs.id ? '#f4f4f5' : '#ffffff',
          }}
        >
          <div className={styles['keyframe-top']}>
            <span>
              {idx + 1}. {hs.title}
            </span>
            <span style={{ fontSize: 11, color: hs.visible ? '#1f7a4c' : '#71717a' }}>
              {hs.visible ? 'Visible' : 'Hidden'}
            </span>
          </div>
          <div style={{ fontSize: 12, color: '#71717a' }}>{hs.artifact_key || 'no artifact key'}</div>
          <div className={styles['asset-card-actions']} onClick={e => e.stopPropagation()}>
            <button
              type="button"
              className={`${styles['btn']} ${styles['btn-xs']}`}
              onClick={() =>
                onChange(hotspots.map(h => (h.id === hs.id ? { ...h, visible: !h.visible } : h)))
              }
            >
              {hs.visible ? 'Hide' : 'Show'}
            </button>
            <button
              type="button"
              className={`${styles['btn']} ${styles['btn-xs']}`}
              disabled={idx === 0}
              onClick={() => moveHotspot(idx, -1)}
            >
              ↑ Up
            </button>
            <button
              type="button"
              className={`${styles['btn']} ${styles['btn-xs']}`}
              disabled={idx === hotspots.length - 1}
              onClick={() => moveHotspot(idx, 1)}
            >
              ↓ Down
            </button>
          </div>
        </div>
      ))}
    </section>
  );

  const editorSection = active ? (
    <section className={inspectorMode ? styles['section-box'] : styles['card']}>
      <div className={styles['inspector-head']}>
        <div>
          <h2 className={styles['inspector-title']}>
            Hotspot {String(active.sort_order).padStart(2, '0')} · {active.title}
          </h2>
          <small style={{ color: keyInvalid || yOutOfBounds ? '#c9372c' : '#1f7a4c' }}>
            {keyInvalid || yOutOfBounds ? 'Selected · Needs validation fix' : 'Selected · Valid'}
          </small>
        </div>
        <button
          type="button"
          className={`${styles['btn']} ${styles['btn-xs']}`}
          style={{ color: '#c9372c', borderColor: '#fecaca' }}
          onClick={deleteActive}
        >
          Delete
        </button>
      </div>

      <div className={styles['vec3-grid']} style={{ gridTemplateColumns: 'repeat(2, minmax(0, 1fr))' }}>
        <div className={styles['field']}>
          <label>Title *</label>
          <input
            className={styles['input']}
            value={active.title}
            onChange={e => updateActive({ title: e.target.value })}
          />
        </div>
        <div className={styles['field']}>
          <label>Artifact Key (slug) *</label>
          <input
            className={styles['input']}
            value={active.artifact_key}
            onChange={e => updateActive({ artifact_key: slugifyVietnamese(e.target.value) })}
          />
          {keyInvalid && (
            <span className={styles['error-text']}>
              ! Use lowercase letters a–z, 0–9, and hyphens only.
            </span>
          )}
        </div>
      </div>

      <div className={styles['field']}>
        <label>Popup Description</label>
        <textarea
          className={styles['textarea']}
          value={active.popup_text}
          onChange={e => updateActive({ popup_text: e.target.value })}
        />
      </div>

      <div className={styles['section-box']}>
        <div className={styles['section-label']}>Pin Position · XYZ (m)</div>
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
        <div className={styles['field']}>
          <label htmlFor={`hotspot-size-${active.id}`}>Size</label>
          <input
            id={`hotspot-size-${active.id}`}
            type="number"
            min="0.05"
            step="0.05"
            className={styles['input']}
            aria-label="Hotspot size"
            value={active.lens_scale?.x ?? 1}
            onChange={e => {
              const size = Number(e.target.value);
              if (!(size > 0)) return;
              updateActive({ lens_scale: { x: size, y: size, z: size } });
            }}
          />
        </div>
        {yOutOfBounds && (
          <div className={styles['warn-banner']}>
            ! Y = {active.pin_pos.y.toFixed(2)} m is outside model bounds (0–24 m).
          </div>
        )}
      </div>

      <div className={styles['section-box']}>
        <div className={styles['inspector-head']}>
          <span className={styles['section-label']}>Focus Camera</span>
          <div className={styles['asset-card-actions']} style={{ marginTop: 0 }}>
            {onFocusCamera && (
              <button
                type="button"
                className={`${styles['btn']} ${styles['btn-xs']}`}
                disabled={!ready}
                onClick={() => onFocusCamera(active.cam_pos, active.cam_target)}
              >
                Preview
              </button>
            )}
            <button
              type="button"
              className={`${styles['btn']} ${styles['btn-xs']}`}
              disabled={onCaptureCamera ? !ready : false}
              onClick={() => {
                const pose = onCaptureCamera?.();
                if (pose) {
                  updateActive({
                    cam_pos: { x: Number(pose.position[0].toFixed(3)), y: Number(pose.position[1].toFixed(3)), z: Number(pose.position[2].toFixed(3)) },
                    cam_target: { x: Number(pose.target[0].toFixed(3)), y: Number(pose.target[1].toFixed(3)), z: Number(pose.target[2].toFixed(3)) },
                  });
                } else {
                  updateActive({
                    cam_pos: { x: active.pin_pos.x + 1.2, y: active.pin_pos.y + 0.8, z: active.pin_pos.z - 4.0 },
                    cam_target: { ...active.pin_pos },
                  });
                }
              }}
            >
              Capture view
            </button>
          </div>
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
          <label>Media URL</label>
          <input
            className={styles['input']}
            placeholder="hotspots/lau-ngu-phung.webp"
            value={active.media_url}
            onChange={e => updateActive({ media_url: e.target.value })}
          />
        </div>
        <div className={styles['field']}>
          <label>Audio URL</label>
          <input
            className={styles['input']}
            placeholder="hotspots/lau-ngu-phung-vi.mp3"
            value={active.audio_url}
            onChange={e => updateActive({ audio_url: e.target.value })}
          />
        </div>
      </div>

      <div className={styles['section-box']}>
        <div className={styles['inspector-head']}>
          <div>
            <span className={styles['section-label']}>
              Knowledge Passages ({passages.length})
            </span>
            <div style={{ fontSize: 12, color: '#71717a' }}>
              {passages.length === 0
                ? 'Link approved passages for accurate AI Guide citations.'
                : 'GraphRAG passages linked to this hotspot.'}
            </div>
          </div>
        </div>
        <small style={{ color: '#71717a' }}>Save scene first to persist the artifact key before linking passages.</small>

        {passages.map(item => (
          <div key={item.passage_id} className={styles['keyframe-item']}>
            <div className={styles['keyframe-top']}>
              <span>{item.passage_id}</span>
              <button
                type="button"
                className={`${styles['btn']} ${styles['btn-xs']}`}
                disabled={apiBusy}
                onClick={() => void handleUnlinkPassage(item.passage_id)}
              >
                Unlink
              </button>
            </div>
            <div style={{ fontSize: 11, color: '#71717a' }}>
              {item.bucket} · {item.object_key}
            </div>
          </div>
        ))}

        <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
          <input
            className={styles['input']}
            placeholder="Approved passage_id (e.g. KP-HUE-014)..."
            value={passageInput}
            onChange={e => setPassageInput(e.target.value)}
          />
          <button
            type="button"
            className={`${styles['btn']} ${styles['btn-primary']} ${styles['btn-xs']}`}
            disabled={apiBusy || !passageInput.trim()}
            onClick={() => void handleLinkPassage()}
          >
            + Link
          </button>
        </div>

        {apiStatus && (
          <div style={{ fontSize: 12, color: '#3f3f46', marginTop: 6 }}>{apiStatus}</div>
        )}
      </div>
    </section>
  ) : (
    <section className={inspectorMode ? styles['section-box'] : styles['card']}>
      <p style={{ margin: 0, color: '#71717a', fontSize: 13 }}>No hotspots in this scene yet. Click &ldquo;+ Add hotspot&rdquo; to create one.</p>
    </section>
  );

  if (inspectorMode) {
    return (
      <aside className={styles['inspector']} aria-label="Hotspots inspector">
        <div className={styles['inspector-head']}>
          <h2 className={styles['inspector-title']}>Scene Hotspots</h2>
          <span className={styles['live-pill']}>XYZ Gizmo</span>
        </div>
        {listSection}
        {editorSection}
      </aside>
    );
  }

  return (
    <div className={styles['panel-workspace']}>
      <div className={styles['split-2']}>
        {listSection}
        {editorSection}
      </div>
    </div>
  );
}
