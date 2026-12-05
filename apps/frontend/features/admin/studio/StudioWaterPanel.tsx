'use client';
import type { HeritageWater } from '@/types/heritage';
import StudioNumberField from './StudioNumberField';
import styles from './studio.module.css';

export default function StudioWaterPanel({ water, onChange }: { water: HeritageWater | null; onChange: (water: HeritageWater | null) => void }) {
  return <aside className={styles['inspector']} aria-label="Thuộc tính mặt nước">
    <div className={styles['inspector-head']}><h2 className={styles['inspector-title']}>Mặt nước</h2><span className={styles['live-pill']}>Xem trực tiếp</span></div>
    <section className={styles['section-box']}><label className={styles['check-field']}><input type="checkbox" checked={!!water}
      onChange={event => onChange(event.target.checked ? { position: [0, 0, 0], size: [100, 100], color: '#397f89' } : null)} />Bật mặt nước</label>
      <p className={styles['editor-note']}>Vị trí theo tọa độ model. Chỉnh cao độ Y để đặt nước đúng lòng sông.</p></section>
    {water && <>
      <section className={styles['section-box']}><h3 className={styles['section-label']}>Vị trí và kích thước</h3>
        <div className={styles['vec3-grid']}>{(['X', 'Y', 'Z'] as const).map((axis, index) => <StudioNumberField key={axis} label={`Nước ${axis}`} value={water.position[index]}
          onChange={value => { const position: HeritageWater['position'] = [...water.position]; position[index] = value; onChange({ ...water, position }); }} />)}</div>
        {['Rộng X', 'Dài Z'].map((label, index) => <StudioNumberField key={label} label={label} value={water.size[index]} min={0.001}
          onChange={value => { const size: HeritageWater['size'] = [...water.size]; size[index] = value; onChange({ ...water, size }); }} />)}
        <label className={styles['field']}>Màu nước<input aria-label="Màu nước" type="color" value={water.color ?? '#397f89'} onChange={event => onChange({ ...water, color: event.target.value })} /></label>
      </section>
      <section className={styles['section-box']}><h3 className={styles['section-label']}>Sóng và chất lượng</h3>
        <label className={styles['field']}>Hiệu ứng<select className={styles['select']} value={water.effect ?? 'simple'} onChange={event => {
          if (event.target.value === 'fft') onChange({ ...water, effect: 'fft' });
          else { const { effect: _effect, ...simple } = water; onChange(simple); }
        }}><option value="simple">Mặt nước nhẹ</option><option value="fft">Water Free · FFT</option></select></label>
        {water.effect === 'fft' && <>
          <label className={styles['field']}>Trạng thái<select className={styles['select']} value={water.seaState ?? 'river'} onChange={event => {
            const seaState = event.target.value as 'river' | 'storm';
            onChange({ ...water, seaState, waves: seaState === 'storm' ? 1 : 0.65, foam: seaState === 'storm' ? 0.85 : 0.35 });
          }}><option value="river">Sông êm</option><option value="storm">Bão</option></select></label>
          <StudioNumberField label="Độ mạnh sóng" min={0} max={3} value={water.waves ?? 0.65} onChange={waves => onChange({ ...water, waves })} />
          <StudioNumberField label="Lượng bọt" min={0} max={1} value={water.foam ?? 0.35} onChange={foam => onChange({ ...water, foam })} />
          <StudioNumberField label="Tỉ lệ đơn vị model" min={0.001} max={1000} value={water.unitScale ?? 1} onChange={unitScale => onChange({ ...water, unitScale })} />
          <label className={styles['field']}>Chất lượng<select className={styles['select']} value={water.quality ?? 'balanced'} onChange={event => onChange({ ...water, quality: event.target.value as 'balanced' | 'economy' })}>
            <option value="balanced">Cân bằng</option><option value="economy">Tiết kiệm</option></select></label>
        </>}
      </section>
    </>}
  </aside>;
}
