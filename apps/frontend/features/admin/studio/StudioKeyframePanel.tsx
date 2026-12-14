'use client';
import type { CameraKeyframe, StudioCameraConfig } from '@/types/studio';
import { toKeyframeMotion, updateStudioKeyframe } from './studio-keyframes';
import StudioNumberField from './StudioNumberField';
import styles from './studio.module.css';

export default function StudioKeyframePanel({ camera, onChange, onCapture, onSelect, activeId, ready, hasPath, hasAudio = true, audioDuration = 0, onOpenAudio }: {
  camera: StudioCameraConfig; onChange: (camera: StudioCameraConfig) => void;
  onCapture: (id?: string) => void; onSelect: (frame: CameraKeyframe) => void; activeId?: string;
  ready: boolean; hasPath: boolean; hasAudio?: boolean; audioDuration?: number; onOpenAudio?: () => void;
}) {
  const locked = !hasAudio;
  return <aside className={styles['inspector']} aria-label="Keyframe editor">
    <div className={styles['inspector-head']}><h2 className={styles['inspector-title']}>Camera Path · Keyframes</h2></div>
    {locked && <div className={styles['warn-banner']} role="status">
      Cần có Audio thuyết minh cho phân cảnh trước khi cấu hình Camera.
      {onOpenAudio && <button type="button" className={`${styles['btn']} ${styles['btn-primary']}`} onClick={onOpenAudio}>Mở Audio &amp; Transcript</button>}
    </div>}
    <section className={styles['section-box']}>
      <label className={styles['field']}>Motion mode<select aria-label="Camera motion mode" className={styles['select']} value={camera.mode} disabled={locked}
        onChange={event => onChange(event.target.value === 'keyframes' ? toKeyframeMotion(camera) : { ...camera, mode: event.target.value as StudioCameraConfig['mode'] })}>
        <option value="ab">Camera A → B</option><option value="keyframes">Multi-keyframe Path</option><option value="path" disabled={!hasPath}>GLB camera path{!hasPath ? ' · Not assigned' : ''}</option>
      </select></label>
      {camera.mode !== 'path' ? <>
        <StudioNumberField label="Keyframe duration (sec)" min={0.1} max={86400} value={camera.duration_sec} onChange={duration_sec => onChange({ ...camera, duration_sec })} />
        {audioDuration > 0 && <button type="button" className={styles['btn']} disabled={locked}
          onClick={() => onChange({ ...camera, duration_sec: Math.round(audioDuration * 10) / 10 })}>Sync to audio ({audioDuration.toFixed(1)}s)</button>}
      </>
        : <p className={styles['editor-note']}>GLB keeps its native animation duration. The timeline displays the actual duration after loading; longer narration holds at the final pose.</p>}
      <label className={styles['check-field']}><input type="checkbox" checked={camera.loop} disabled={locked || camera.mode === 'path'} onChange={event => onChange({ ...camera, loop: event.target.checked })} />Loop preview</label>
      {camera.mode === 'keyframes' && <button type="button" className={styles['capture-btn']} disabled={locked || !ready || camera.keyframes.length >= 1000} onClick={() => onCapture()}>+ Add keyframe from viewport</button>}
      <p className={styles['editor-note']}>Navigate around the model and capture keyframes. Timestamps are in seconds; easing applies between this keyframe and the next.</p>
    </section>
    {camera.mode === 'keyframes' && camera.keyframes.map((frame, index) => <section key={frame.id} className={styles['keyframe-item']} data-active={frame.id === activeId}>
      <div className={styles['keyframe-top']}><strong>#{String(index + 1).padStart(2, '0')} · {frame.time_sec}s</strong>
        <button type="button" className={styles['btn']} disabled={!ready} aria-label={`View keyframe ${index + 1}`} onClick={() => onSelect(frame)}>View pose</button></div>
      <label className={styles['field']}>Label<input className={styles['input']} aria-label={`Keyframe ${index + 1} label`} maxLength={300} value={frame.label}
        onChange={event => onChange(updateStudioKeyframe(camera, frame.id, { label: event.target.value }))} /></label>
      <StudioNumberField label={`Keyframe ${index + 1} time (s)`} min={0} max={camera.duration_sec} value={frame.time_sec} onChange={time_sec => onChange(updateStudioKeyframe(camera, frame.id, { time_sec }))} />
      <StudioNumberField label={`Keyframe ${index + 1} FOV`} min={1} max={179} value={frame.fov} onChange={fov => onChange(updateStudioKeyframe(camera, frame.id, { fov }))} />
      {(['position', 'target'] as const).map(field => <div key={field}><p className={styles['section-label']}>{field === 'position' ? 'Position' : 'Target'}</p>
        <div className={styles['vec3-grid']}>{(['x', 'y', 'z'] as const).map(axis => <StudioNumberField key={axis} label={`Keyframe ${index + 1} ${field} ${axis.toUpperCase()}`}
          value={frame[field][axis]} onChange={value => onChange(updateStudioKeyframe(camera, frame.id, { [field]: { ...frame[field], [axis]: value } }))} />)}</div></div>)}
      <label className={styles['field']}>Easing<select className={styles['select']} aria-label={`Keyframe ${index + 1} easing`} value={frame.easing}
        onChange={event => onChange(updateStudioKeyframe(camera, frame.id, { easing: event.target.value as CameraKeyframe['easing'] }))}>
        <option value="linear">Linear</option><option value="easeInOut">Ease in-out</option><option value="smoothstep">Smoothstep</option>
      </select></label>
      <div className={styles['asset-card-actions']}><button type="button" className={styles['btn']} disabled={!ready} onClick={() => onCapture(frame.id)}>Recapture pose</button>
        <button type="button" className={styles['btn']} disabled={camera.keyframes.length <= 2} aria-label={`Delete keyframe ${index + 1}`}
          onClick={() => onChange({ ...camera, keyframes: camera.keyframes.filter(item => item.id !== frame.id) })}>Delete</button></div>
    </section>)}
  </aside>;
}
