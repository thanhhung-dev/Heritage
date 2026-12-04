'use client';
import type { StudioCameraConfig } from '../content-adapter';
import type { CameraEndpoint } from './studio-editor';
import StudioNumberField from './StudioNumberField';
import styles from './studio.module.css';

export default function StudioCameraPanel({ camera, onChange, onCapture, onSelect, activeEndpoint, ready, instantMove, onInstantMove }: {
  camera: StudioCameraConfig; onChange: (value: StudioCameraConfig) => void;
  onCapture: (endpoint: CameraEndpoint) => void; onSelect: (endpoint: CameraEndpoint) => void;
  activeEndpoint: CameraEndpoint; ready: boolean;
  instantMove?: boolean; onInstantMove?: (value: boolean) => void;
}) {
  return <aside className={styles['inspector']} aria-label="Thuộc tính camera">
    <div className={styles['inspector-head']}><h2 className={styles['inspector-title']}>Camera A → B</h2><span className={styles['live-pill']}>Xem trực tiếp</span></div>
    {camera.mode !== 'ab' && <div className={styles['section-box']}><p>Phân cảnh đang dùng {camera.mode === 'path' ? 'GLB camera path' : 'keyframes nhiều góc quay'}.</p>
      <button type="button" className={styles['btn']} onClick={() => onChange({ ...camera, mode: 'ab' })}>Chuyển sang camera A → B</button></div>}
    <fieldset className={styles['editor-fields']} disabled={camera.mode !== 'ab'}>
      {(['start', 'end'] as const).map(endpoint => {
        const label = endpoint === 'start' ? 'A' : 'B';
        const change = (value: StudioCameraConfig) => { onSelect(endpoint); onChange(value); };
        return <section key={endpoint} className={styles['section-box']}>
          <div className={styles['pose-heading']}><h3>{label} · Góc {endpoint === 'start' ? 'đầu' : 'cuối'}</h3>
            <button type="button" className={styles['btn']} disabled={!ready} aria-pressed={activeEndpoint === endpoint} onClick={() => onSelect(endpoint)}>Xem góc {label}</button></div>
          <button type="button" className={styles['capture-btn']} disabled={!ready} onClick={() => onCapture(endpoint)}>◎ Lấy góc {label} từ camera hiện tại</button>
          {(['pos', 'target'] as const).map(field => <div key={field}>
            <p className={styles['section-label']}>{field === 'pos' ? 'Vị trí · Position' : 'Điểm nhìn · Target'}</p>
            <div className={styles['vec3-grid']}>{(['x', 'y', 'z'] as const).map(axis => <StudioNumberField key={axis}
              label={`${label} ${field === 'pos' ? 'Position' : 'Target'} ${axis.toUpperCase()}`} value={camera[`${endpoint}_${field}`][axis]}
              onChange={value => change({ ...camera, [`${endpoint}_${field}`]: { ...camera[`${endpoint}_${field}`], [axis]: value } })} />)}</div>
          </div>)}
          <StudioNumberField label={`FOV góc ${label} (độ)`} min={1} max={179} value={camera[`${endpoint}_fov`] ?? camera.fov}
            onChange={value => change({ ...camera, [`${endpoint}_fov`]: value })} />
        </section>;
      })}
    </fieldset>
    <section className={styles['section-box']}><h3 className={styles['section-label']}>Chuyển động</h3>
      <StudioNumberField label="Thời lượng camera (giây)" min={0.1} max={86400} value={camera.duration_sec}
        onChange={duration_sec => onChange({ ...camera, duration_sec })} />
      <label className={styles['field']}>Nội suy<select className={styles['select']} value={camera.easing}
        onChange={event => onChange({ ...camera, easing: event.target.value as StudioCameraConfig['easing'] })}>
        <option value="linear">Đều · Linear</option><option value="easeInOut">Chậm đầu/cuối · Ease in-out</option><option value="smoothstep">Mượt · Smoothstep</option>
      </select></label>
      <label className={styles['check-field']}><input type="checkbox" checked={camera.loop} onChange={event => onChange({ ...camera, loop: event.target.checked })} />Lặp preview</label>
      {onInstantMove && <label className={styles['check-field']}><input type="checkbox" checked={instantMove ?? false} onChange={event => onInstantMove(event.target.checked)} />Chuyển vào phân cảnh tức thì</label>}
    </section>
    <p className={styles['editor-note']}>Kéo để xoay · Chuột phải để dịch chuyển · Cuộn để zoom. Chọn vị trí rồi lấy góc A hoặc B.</p>
  </aside>;
}
