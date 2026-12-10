'use client';
import type { StudioCameraConfig } from '../content-adapter';
import type { CameraEndpoint } from './studio-editor';
import StudioNumberField from './StudioNumberField';
import styles from './studio.module.css';

export default function StudioCameraPanel({ camera, onChange, onCapture, onSelect, activeEndpoint, ready, instantMove, onInstantMove, hasAudio = true, audioDuration = 0, onOpenAudio }: {
  camera: StudioCameraConfig; onChange: (value: StudioCameraConfig) => void;
  onCapture: (endpoint: CameraEndpoint) => void; onSelect: (endpoint: CameraEndpoint) => void;
  activeEndpoint: CameraEndpoint; ready: boolean;
  instantMove?: boolean; onInstantMove?: (value: boolean) => void;
  hasAudio?: boolean; audioDuration?: number; onOpenAudio?: () => void;
}) {
  const locked = !hasAudio;
  return <aside className={styles['inspector']} aria-label="Camera properties">
    <div className={styles['inspector-head']}><h2 className={styles['inspector-title']}>Camera A → B</h2><span className={styles['live-pill']}>Live</span></div>
    {locked && <div className={styles['warn-banner']} role="status">
      Cần có Audio thuyết minh cho phân cảnh trước khi cấu hình Camera.
      {onOpenAudio && <button type="button" className={`${styles['btn']} ${styles['btn-primary']}`} onClick={onOpenAudio}>Mở Audio &amp; Transcript</button>}
    </div>}
    {camera.mode !== 'ab' && <div className={styles['section-box']}><p>This scene is currently using {camera.mode === 'path' ? 'GLB camera path' : 'multi-keyframe motion'}.</p>
      <button type="button" className={styles['btn']} disabled={locked} onClick={() => onChange({ ...camera, mode: 'ab' })}>Switch to Camera A → B</button></div>}
    <fieldset className={styles['editor-fields']} disabled={locked || camera.mode !== 'ab'}>
      {(['start', 'end'] as const).map(endpoint => {
        const label = endpoint === 'start' ? 'A' : 'B';
        const change = (value: StudioCameraConfig) => { onSelect(endpoint); onChange(value); };
        return <section key={endpoint} className={styles['section-box']}>
          <div className={styles['pose-heading']}><h3>{label} · {endpoint === 'start' ? 'Start Pose' : 'End Pose'}</h3>
            <button type="button" className={styles['btn']} disabled={!ready} aria-pressed={activeEndpoint === endpoint} onClick={() => onSelect(endpoint)}>View {label}</button></div>
          <button type="button" className={styles['capture-btn']} disabled={!ready} onClick={() => onCapture(endpoint)}>◎ Capture Pose {label} from viewport</button>
          {(['pos', 'target'] as const).map(field => <div key={field}>
            <p className={styles['section-label']}>{field === 'pos' ? 'Position' : 'Target'}</p>
            <div className={styles['vec3-grid']}>{(['x', 'y', 'z'] as const).map(axis => <StudioNumberField key={axis}
              label={`${label} ${field === 'pos' ? 'Position' : 'Target'} ${axis.toUpperCase()}`} value={camera[`${endpoint}_${field}`][axis]}
              onChange={value => change({ ...camera, [`${endpoint}_${field}`]: { ...camera[`${endpoint}_${field}`], [axis]: value } })} />)}</div>
          </div>)}
          <StudioNumberField label={`Pose ${label} FOV (deg)`} min={1} max={179} value={camera[`${endpoint}_fov`] ?? camera.fov}
            onChange={value => change({ ...camera, [`${endpoint}_fov`]: value })} />
        </section>;
      })}
    </fieldset>
    <section className={styles['section-box']}><h3 className={styles['section-label']}>Motion</h3>
      <StudioNumberField label="Camera duration (sec)" min={0.1} max={86400} value={camera.duration_sec}
        onChange={duration_sec => onChange({ ...camera, duration_sec })} />
      {audioDuration > 0 && <button type="button" className={styles['btn']} disabled={locked}
        onClick={() => onChange({ ...camera, duration_sec: Math.round(audioDuration * 10) / 10 })}>Sync to audio ({audioDuration.toFixed(1)}s)</button>}
      <label className={styles['field']}>Easing<select className={styles['select']} value={camera.easing}
        onChange={event => onChange({ ...camera, easing: event.target.value as StudioCameraConfig['easing'] })}>
        <option value="linear">Linear</option><option value="easeInOut">Ease in-out</option><option value="smoothstep">Smoothstep</option>
      </select></label>
      <label className={styles['check-field']}><input type="checkbox" checked={camera.loop} onChange={event => onChange({ ...camera, loop: event.target.checked })} />Loop preview</label>
      {onInstantMove && <label className={styles['check-field']}><input type="checkbox" checked={instantMove ?? false} onChange={event => onInstantMove(event.target.checked)} />Cut directly into scene</label>}
    </section>
    <p className={styles['editor-note']}>Drag to orbit · Right-drag to pan · Scroll to zoom. Frame your shot, then capture Pose A or B.</p>
  </aside>;
}
