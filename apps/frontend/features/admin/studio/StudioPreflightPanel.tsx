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
      .catch(error => { if (!controller.signal.aborted) setError(error instanceof Error ? error.message : 'Unable to run scene preflight check.'); });
    return () => controller.abort();
  }, [sceneId, revision, retry]);
  return <section className={styles['asset-card']} aria-label="Saved scene preflight check">
    <strong className={styles['asset-card-title']}>Preflight Check</strong>
    {error ? <><p className={styles['editor-note']} role="alert">{error}</p><button type="button" className={styles['btn']} onClick={() => setRetry(value => value + 1)}>Check again</button></>
      : !state ? <span role="status">Checking…</span> : <>
        <span className={styles['asset-card-meta']}>{state.ready ? '✓ Ready for preview' : `${state.issues.length} issue(s) to resolve`}</span>
        <span className={styles['asset-card-meta']}>Model: {{ scene:'scene-specific', exterior:'tour exterior', interior:'tour interior', missing:'missing' }[state.model_source]}</span>
        {state.issues.map(issue => <button key={issue.code} type="button" className={styles['check-issue']} onClick={() => onOpen(issue.field)}>{issue.message}</button>)}
        {(dirty || state.signature !== revision) && <small>Save and re-check to validate your current draft.</small>}
      </>}
  </section>;
}
