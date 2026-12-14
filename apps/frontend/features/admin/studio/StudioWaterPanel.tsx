'use client';
import type { HeritageWater } from '@/types/heritage';
import { riverWaterDraft } from '@/lib/scene-water';
import StudioNumberField from './StudioNumberField';
import styles from './studio.module.css';

export default function StudioWaterPanel({ water, preset, onChange }: { preset: HeritageWater | null; water: HeritageWater | null; onChange: (water: HeritageWater | null) => void }) {
  return <aside className={styles['inspector']} aria-label="Water properties">
    <div className={styles['inspector-head']}><h2 className={styles['inspector-title']}>Water</h2><span className={styles['live-pill']}>Live</span></div>
    <section className={styles['section-box']}><label className={styles['check-field']}><input type="checkbox" checked={!!water}
      onChange={event => onChange(event.target.checked ? (preset ? structuredClone(preset) : { position: [0, 0, 0], size: [100, 100], color: '#397f89' }) : null)} />
      {preset ? 'Customize bridge water' : 'Enable water'}</label>
      {preset && !water && <p className={styles['editor-note']}>Using the bridge default. Enable customization to edit it.</p>}
      <button className={styles['btn']} type="button" onClick={() => onChange(riverWaterDraft(water ?? preset))}>
        {water ? 'Apply river effect' : 'Add river water'}
      </button>
      <p className={styles['editor-note']}>Position in model coordinates. Adjust Y elevation to align water with the riverbed.</p></section>
    {water && <>
      <section className={styles['section-box']}><h3 className={styles['section-label']}>Position & Size</h3>
        <div className={styles['vec3-grid']}>{(['X', 'Y', 'Z'] as const).map((axis, index) => <StudioNumberField key={axis} label={`Water ${axis}`} value={water.position[index]}
          onChange={value => { const position: HeritageWater['position'] = [...water.position]; position[index] = value; onChange({ ...water, position }); }} />)}</div>
        {['Width X', 'Length Z'].map((label, index) => <StudioNumberField key={label} label={label} value={water.size[index]} min={0.001}
          onChange={value => { const size: HeritageWater['size'] = [...water.size]; size[index] = value; onChange({ ...water, size }); }} />)}
        <label className={styles['field']}>Water color<input aria-label="Water color" type="color" value={water.color ?? '#397f89'} onChange={event => onChange({ ...water, color: event.target.value })} /></label>
      </section>
      <section className={styles['section-box']}><h3 className={styles['section-label']}>Waves & Quality</h3>
        <label className={styles['field']}>Effect<select className={styles['select']} value={water.effect ?? 'simple'} onChange={event => {
          if (event.target.value === 'fft') onChange({ ...water, effect: 'fft' });
          else { const { effect: _effect, ...simple } = water; onChange(simple); }
        }}><option value="simple">Simple water</option><option value="fft">Water Free · FFT</option></select></label>
        {water.effect === 'fft' && <>
          <label className={styles['field']}>Sea state<select className={styles['select']} value={water.seaState ?? 'river'} onChange={event => {
            const seaState = event.target.value as 'river' | 'storm';
            onChange({ ...water, seaState, waves: seaState === 'storm' ? 1 : 0.65, foam: seaState === 'storm' ? 0.85 : 0.35 });
          }}><option value="river">Calm river</option><option value="storm">Storm</option></select></label>
          <StudioNumberField label="Wave intensity" min={0} max={3} value={water.waves ?? 0.65} onChange={waves => onChange({ ...water, waves })} />
          <StudioNumberField label="Foam amount" min={0} max={1} value={water.foam ?? 0.35} onChange={foam => onChange({ ...water, foam })} />
          <StudioNumberField label="Model unit scale" min={0.001} max={1000} value={water.unitScale ?? 1} onChange={unitScale => onChange({ ...water, unitScale })} />
          <label className={styles['field']}>Quality<select className={styles['select']} value={water.quality ?? 'balanced'} onChange={event => onChange({ ...water, quality: event.target.value as 'balanced' | 'economy' })}>
            <option value="balanced">Balanced</option><option value="economy">Economy</option></select></label>
        </>}
      </section>
    </>}
  </aside>;
}
