'use client';
import type { StudioNarrative } from '@/types/studio';
import styles from './studio.module.css';

export default function StudioNarrativePanel({ value, onChange, hasInterior, hasSceneModel, cameraMode, ready, onCapture, onCaptureKeyframe, onOpenCamera }: {
  value: StudioNarrative; onChange: (value: StudioNarrative) => void; hasInterior: boolean; hasSceneModel: boolean;
  cameraMode: 'ab' | 'path' | 'keyframes'; ready: boolean;
  onCapture: (endpoint: 'start' | 'end') => void; onCaptureKeyframe: () => void; onOpenCamera: () => void;
}) {
  return <aside className={styles['inspector']} aria-label="Nội dung câu chuyện">
    <div className={styles['inspector-head']}><h2 className={styles['inspector-title']}>Câu chuyện phân cảnh</h2></div>
    <section className={styles['section-box']} aria-label="Góc quay cho câu chuyện">
      <h3 className={styles['section-label']}>Góc quay trên model đang hiển thị</h3>
      <p className={styles['editor-note']}>Xoay, di chuyển và zoom trực tiếp trên mô hình, sau đó lấy góc để dẫn câu chuyện.</p>
      <div className={styles['asset-card-actions']}>
        {cameraMode === 'ab' ? <>{(['start','end'] as const).map(target => <button key={target} type="button" className={styles['btn']} disabled={!ready} onClick={() => onCapture(target)}>Lấy góc {target === 'start' ? 'A' : 'B'}</button>)}</>
          : cameraMode === 'keyframes' ? <button type="button" className={styles['btn']} disabled={!ready} onClick={onCaptureKeyframe}>+ Thêm góc quay</button> : null}
        <button type="button" className={styles['btn']} onClick={onOpenCamera}>Chỉnh camera chi tiết</button>
      </div>
    </section>
    <section className={styles['section-box']}>
      <label className={styles['field']}>Tên phân cảnh<input className={styles['input']} aria-label="Tên phân cảnh" maxLength={250} value={value.title}
        onChange={event => onChange({ ...value, title: event.target.value })} /></label>
      <label className={styles['field']}>Nội dung câu chuyện<textarea className={`${styles['textarea']} ${styles['story-textarea']}`} aria-label="Nội dung câu chuyện" rows={10} maxLength={20000} value={value.description}
        onChange={event => onChange({ ...value, description: event.target.value })} /></label>
      <p className={styles['editor-note']}>{value.description.length.toLocaleString()} / 20.000 ký tự · Nội dung do bạn biên tập, lưu cùng cấu hình camera.</p>
    </section>
    <section className={styles['section-box']}><h3 className={styles['section-label']}>Model dùng chung của tour</h3>
      <label className={styles['field']}>Không gian<select className={styles['select']} aria-label="Không gian phân cảnh" value={value.use_interior_model ? 'interior' : 'exterior'}
        onChange={event => onChange({ ...value, use_interior_model: event.target.value === 'interior' })}>
        <option value="exterior">Ngoại thất</option><option value="interior" disabled={!hasInterior}>Nội thất{!hasInterior ? ' · Chưa có model' : ''}</option>
      </select></label>
      {hasSceneModel && <p className={styles['editor-note']}>Model riêng của phân cảnh đang được ưu tiên. Dùng công cụ Model R2 để thay model riêng hoặc quay về model dùng chung.</p>}
      <label className={styles['check-field']}><input type="checkbox" checked={value.use_ambient_audio_alt}
        onChange={event => onChange({ ...value, use_ambient_audio_alt: event.target.checked })} />Dùng âm thanh môi trường thay thế</label>
    </section>
    <p className={styles['editor-note']}>Mỗi phân cảnh là một đoạn trong câu chuyện. Dùng cùng model, thay góc quay và thuyết minh để dẫn người xem qua từng điểm.</p>
  </aside>;
}
