'use client';
import type { CameraKeyframe, StudioCameraConfig } from '@/types/studio';
import { toKeyframeMotion, updateStudioKeyframe } from './studio-keyframes';
import StudioNumberField from './StudioNumberField';
import styles from './studio.module.css';

export default function StudioKeyframePanel({ camera, onChange, onCapture, onSelect, activeId, ready, hasPath }: {
  camera: StudioCameraConfig; onChange: (camera: StudioCameraConfig) => void;
  onCapture: (id?: string) => void; onSelect: (frame: CameraKeyframe) => void; activeId?: string;
  ready: boolean; hasPath: boolean;
}) {
  return <aside className={styles['inspector']} aria-label="Biên tập góc quay">
    <div className={styles['inspector-head']}><h2 className={styles['inspector-title']}>Camera Path · Keyframes</h2></div>
    <section className={styles['section-box']}>
      <label className={styles['field']}>Kiểu chuyển động<select aria-label="Kiểu chuyển động camera" className={styles['select']} value={camera.mode}
        onChange={event => onChange(event.target.value === 'keyframes' ? toKeyframeMotion(camera) : { ...camera, mode: event.target.value as StudioCameraConfig['mode'] })}>
        <option value="ab">Camera A → B</option><option value="keyframes">Nhiều góc quay · Keyframes</option><option value="path" disabled={!hasPath}>GLB camera path{!hasPath ? ' · Chưa gán' : ''}</option>
      </select></label>
      {camera.mode !== 'path' ? <StudioNumberField label="Thời lượng keyframes (giây)" min={0.1} max={86400} value={camera.duration_sec} onChange={duration_sec => onChange({ ...camera, duration_sec })} />
        : <p className={styles['editor-note']}>GLB giữ thời lượng animation gốc. Timeline hiển thị thời lượng thực sau khi đọc file; thuyết minh dài hơn sẽ giữ camera tại góc cuối.</p>}
      <label className={styles['check-field']}><input type="checkbox" checked={camera.loop} disabled={camera.mode === 'path'} onChange={event => onChange({ ...camera, loop: event.target.checked })} />Lặp preview</label>
      {camera.mode === 'keyframes' && <button type="button" className={styles['capture-btn']} disabled={!ready || camera.keyframes.length >= 1000} onClick={() => onCapture()}>+ Thêm góc quay từ camera hiện tại</button>}
      <p className={styles['editor-note']}>Di chuyển trên model rồi lấy góc quay. Thời điểm tính bằng giây; easing áp dụng từ góc này tới góc kế tiếp.</p>
    </section>
    {camera.mode === 'keyframes' && camera.keyframes.map((frame, index) => <section key={frame.id} className={styles['keyframe-item']} data-active={frame.id === activeId}>
      <div className={styles['keyframe-top']}><strong>#{String(index + 1).padStart(2, '0')} · {frame.time_sec}s</strong>
        <button type="button" className={styles['btn']} disabled={!ready} aria-label={`Xem góc quay ${index + 1}`} onClick={() => onSelect(frame)}>Xem góc</button></div>
      <label className={styles['field']}>Tên góc quay<input className={styles['input']} aria-label={`Tên góc quay ${index + 1}`} maxLength={300} value={frame.label}
        onChange={event => onChange(updateStudioKeyframe(camera, frame.id, { label: event.target.value }))} /></label>
      <StudioNumberField label={`Thời điểm góc ${index + 1}`} min={0} max={camera.duration_sec} value={frame.time_sec} onChange={time_sec => onChange(updateStudioKeyframe(camera, frame.id, { time_sec }))} />
      <StudioNumberField label={`FOV góc quay ${index + 1}`} min={1} max={179} value={frame.fov} onChange={fov => onChange(updateStudioKeyframe(camera, frame.id, { fov }))} />
      {(['position', 'target'] as const).map(field => <div key={field}><p className={styles['section-label']}>{field === 'position' ? 'Vị trí' : 'Điểm nhìn'}</p>
        <div className={styles['vec3-grid']}>{(['x', 'y', 'z'] as const).map(axis => <StudioNumberField key={axis} label={`Góc ${index + 1} ${field} ${axis.toUpperCase()}`}
          value={frame[field][axis]} onChange={value => onChange(updateStudioKeyframe(camera, frame.id, { [field]: { ...frame[field], [axis]: value } }))} />)}</div></div>)}
      <label className={styles['field']}>Easing<select className={styles['select']} aria-label={`Easing góc quay ${index + 1}`} value={frame.easing}
        onChange={event => onChange(updateStudioKeyframe(camera, frame.id, { easing: event.target.value as CameraKeyframe['easing'] }))}>
        <option value="linear">Đều · Linear</option><option value="easeInOut">Chậm đầu/cuối</option><option value="smoothstep">Mượt · Smoothstep</option>
      </select></label>
      <div className={styles['asset-card-actions']}><button type="button" className={styles['btn']} disabled={!ready} onClick={() => onCapture(frame.id)}>Lấy lại góc quay</button>
        <button type="button" className={styles['btn']} disabled={camera.keyframes.length <= 2} aria-label={`Xóa góc quay ${index + 1}`}
          onClick={() => onChange({ ...camera, keyframes: camera.keyframes.filter(item => item.id !== frame.id) })}>Xóa</button></div>
    </section>)}
  </aside>;
}
