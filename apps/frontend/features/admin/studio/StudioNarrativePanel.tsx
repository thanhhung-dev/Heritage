'use client';
import type { StudioNarrative } from '@/types/studio';
import styles from './studio.module.css';

export default function StudioNarrativePanel({ value, onChange, hasInterior, hasSceneModel, cameraMode, ready, onCapture, onCaptureKeyframe, onOpenCamera }: {
  value: StudioNarrative; onChange: (value: StudioNarrative) => void; hasInterior: boolean; hasSceneModel: boolean;
  cameraMode: 'ab' | 'path' | 'keyframes'; ready: boolean;
  onCapture: (endpoint: 'start' | 'end') => void; onCaptureKeyframe: () => void; onOpenCamera: () => void;
}) {
  return <aside className={styles['inspector']} aria-label="Scene story">
    <div className={styles['inspector-head']}><h2 className={styles['inspector-title']}>Scene Story</h2></div>
    <section className={styles['section-box']} aria-label="Story camera poses">
      <h3 className={styles['section-label']}>Camera poses on current model</h3>
      <p className={styles['editor-note']}>Orbit, pan, and zoom directly on the 3D model, then capture poses to guide the story.</p>
      <div className={styles['asset-card-actions']}>
        {cameraMode === 'ab' ? <>{(['start','end'] as const).map(target => <button key={target} type="button" className={styles['btn']} disabled={!ready} onClick={() => onCapture(target)}>Capture {target === 'start' ? 'A' : 'B'}</button>)}</>
          : cameraMode === 'keyframes' ? <button type="button" className={styles['btn']} disabled={!ready} onClick={onCaptureKeyframe}>+ Add keyframe</button> : null}
        <button type="button" className={styles['btn']} onClick={onOpenCamera}>Detailed camera settings</button>
      </div>
    </section>
    <section className={styles['section-box']}>
      <label className={styles['field']}>Scene title<input className={styles['input']} aria-label="Scene title" maxLength={250} value={value.title}
        onChange={event => onChange({ ...value, title: event.target.value })} /></label>
      <label className={styles['field']}>Story text<textarea className={`${styles['textarea']} ${styles['story-textarea']}`} aria-label="Story text" rows={10} maxLength={20000} value={value.description}
        onChange={event => onChange({ ...value, description: event.target.value })} /></label>
      <p className={styles['editor-note']}>{value.description.length.toLocaleString()} / 20,000 chars · Saved together with camera settings.</p>
    </section>
    <section className={styles['section-box']}><h3 className={styles['section-label']}>Shared tour model</h3>
      <label className={styles['field']}>Space<select className={styles['select']} aria-label="Scene space" value={value.use_interior_model ? 'interior' : 'exterior'}
        onChange={event => onChange({ ...value, use_interior_model: event.target.value === 'interior' })}>
        <option value="exterior">Exterior</option><option value="interior" disabled={!hasInterior}>Interior{!hasInterior ? ' · No model' : ''}</option>
      </select></label>
      {hasSceneModel && <p className={styles['editor-note']}>This scene&apos;s custom model takes priority. Use R2 Model tools to replace it or revert to the shared tour model.</p>}
      <label className={styles['check-field']}><input type="checkbox" checked={value.use_ambient_audio_alt}
        onChange={event => onChange({ ...value, use_ambient_audio_alt: event.target.checked })} />Use alternate ambient audio</label>
    </section>
    <p className={styles['editor-note']}>Each scene is a chapter in the story. Reuse the same model with different camera poses and narration to guide visitors.</p>
  </aside>;
}
