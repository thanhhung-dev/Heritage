'use client';
import { useEffect, useState } from 'react';
import styles from './studio.module.css';

export default function StudioNumberField({ label, value, min = -1_000_000, max = 1_000_000, onChange }: {
  label: string; value: number; min?: number; max?: number; onChange: (value: number) => void;
}) {
  const [text, setText] = useState(String(value));
  useEffect(() => setText(String(value)), [value]);
  return <label className={styles['field']}><span>{label}</span><input className={styles['input']}
    type="number" step="any" min={min} max={max} required value={text} aria-label={label}
    onChange={event => setText(event.target.value)}
    onBlur={event => {
      const next = Number(text);
      if (text.trim() && Number.isFinite(next) && event.currentTarget.checkValidity()) onChange(next);
      else setText(String(value));
    }}
    onKeyDown={event => { if (event.key === 'Enter') event.currentTarget.blur(); }} />
  </label>;
}
