'use client';
import { useEffect, useState } from 'react';
import { studioClient } from '../heritages/studio-client';
import type { StudioPreflight } from '@/types/studio';
import styles from './studio.module.css';

export default function StudioPreflightPanel({ sceneId, revision, dirty, onOpen }: {
  sceneId: number; revision?: string; dirty: boolean; onOpen: (field: StudioPreflight['issues'][number]['field']) => void;
}) {
  const [state, setState] = useState<StudioPreflight | null>(null), [error, setError] = useState(''), [retry, setRetry] = useState(0);
  useEffect(() => {
    const controller = new AbortController(); setState(null); setError('');
    void studioClient.preflight(sceneId, controller.signal).then(result => { if (!controller.signal.aborted) setState(result); })
      .catch(error => { if (!controller.signal.aborted) setError(error instanceof Error ? error.message : 'Không kiểm tra được phân cảnh.'); });
    return () => controller.abort();
  }, [sceneId, revision, retry]);
  return <section className={styles['asset-card']} aria-label="Kiểm tra phân cảnh đã lưu">
    <strong className={styles['asset-card-title']}>Kiểm tra bản đã lưu</strong>
    {error ? <><p className={styles['editor-note']} role="alert">{error}</p><button type="button" className={styles['btn']} onClick={() => setRetry(value => value + 1)}>Kiểm tra lại</button></>
      : !state ? <span role="status">Đang kiểm tra…</span> : <>
        <span className={styles['asset-card-meta']}>{state.ready ? '✓ Đủ cấu hình để preview' : `${state.issues.length} mục cần hoàn thiện`}</span>
        <span className={styles['asset-card-meta']}>Model: {{ scene:'riêng phân cảnh', exterior:'ngoại thất tour', interior:'nội thất tour', missing:'chưa có' }[state.model_source]}</span>
        {state.issues.map(issue => <button key={issue.code} type="button" className={styles['check-issue']} onClick={() => onOpen(issue.field)}>{issue.message}</button>)}
        {(dirty || state.signature !== revision) && <small>Lưu và kiểm tra lại để xác nhận bản đang chỉnh.</small>}
      </>}
  </section>;
}
