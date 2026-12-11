'use client';
import Link from 'next/link';
import type { ReactNode } from 'react';
import type { AuditRecord, JobRecord, ReviewRecord } from './types';
import { AdminIcon, type AdminIconName } from './AdminIcon';
import styles from './dashboard.module.css';

export interface Dashboard {
  total_documents: number; storage_bytes: number; document_states: Record<string, number>;
  documents_by_region: { region: string; count: number }[]; pending_review: number | null;
  ingestion_states: Record<string, number>; recent_activity: AuditRecord[];
  evaluation_available: boolean; ingestion_available?: boolean; audit_available?: boolean;
  total_heritages?: number; published_heritages?: number; rag_pipelines_count?: number;
}
interface Rows<T> { data: T[] | null; loading?: boolean; error?: Error | null; reload?: () => void }
function Action({ href, enabled, primary, children }: { href: string; enabled: boolean; primary?: boolean; children: ReactNode }) {
  const className = `${styles['button']} ${primary ? styles['primary'] : ''}`;
  return enabled ? <Link className={className} href={href}>{children}</Link>
    : <button className={className} type="button" disabled title="This action is not available for your current account and server.">{children}</button>;
}
function Panel({ title, description, href, enabled, action = 'View all', firstColumn = 'Status', children, empty, state }:
  { title: string; description: string; href: string; enabled: boolean; action?: string; firstColumn?: string;
    children?: ReactNode; empty: string; state?: { loading?: boolean; error?: Error | null; reload?: () => void } }) {
  return <section className={styles['panel']} aria-label={title}>
    <header className={styles['panel-header']}><div><h2>{title}</h2><p>{description}</p></div><Action href={href} enabled={enabled}>{action}<AdminIcon name="arrow" size={14} /></Action></header>
    <div className={styles['table-wrap']}><table className={styles['table']} aria-label={title}>
      <thead><tr><th scope="col">{firstColumn}</th><th scope="col">Details</th></tr></thead>
      <tbody>{state?.loading ? <tr><td colSpan={2} className={styles['empty']} role="status">Loading…</td></tr>
        : state?.error ? <tr><td colSpan={2} className={styles['empty']}><span className={styles['error-text']} role="alert">Unable to load {title.toLowerCase()}.</span><br /><button className={styles['retry']} onClick={state.reload}>Retry</button></td></tr>
        : children || <tr><td colSpan={2} className={styles['empty']}>{empty}</td></tr>}</tbody>
    </table></div>
  </section>;
}

export function DashboardView({ data = null, loading = false, error, onRetry, can, reviews, jobs, preview = false }:
  { data?: Dashboard | null; loading?: boolean; error?: Error | null; onRetry?: () => void;
    can: (...required: string[]) => boolean; reviews?: Rows<ReviewRecord>; jobs?: Rows<JobRecord>; preview?: boolean }) {
  const reviewCount = data?.pending_review;
  const jobCount = data && data.ingestion_available !== false ? Object.values(data.ingestion_states).reduce((sum, count) => sum + count, 0) : null;
  const failedCount = data && data.ingestion_available !== false ? data.ingestion_states.failed ?? 0 : null;
  const activity = can('audit.read') && data?.audit_available !== false ? data?.recent_activity ?? [] : [];
  const reviewUnavailable = !!data && (reviewCount == null || !can('review.read'));
  const jobsUnavailable = !!data && (data.ingestion_available === false || !can('ingestion.read'));
  const metrics = [
    {
      title: 'Total documents',
      icon: 'document',
      tone: 'blue',
      value: data?.total_documents,
      note: data
        ? `${data.document_states.indexed ?? 0} indexed${data.total_heritages != null ? ` · ${data.total_heritages} heritage tours` : ''}`
        : 'No document data connected',
    },
    {
      title: 'R2 storage',
      icon: 'storage',
      tone: 'purple',
      value: data && data.storage_bytes > 0 ? `${(data.storage_bytes / 1024 ** 2).toLocaleString('en-US', { maximumFractionDigits: 1 })} MiB` : data ? '0 MiB' : null,
      note: data
        ? data.published_heritages != null
          ? `${data.published_heritages} published tours on R2`
          : 'Managed document storage'
        : 'No storage data available',
    },
    {
      title: 'Pending review',
      icon: 'review',
      tone: 'orange',
      value: can('review.read') ? reviewCount : null,
      note: reviewUnavailable
        ? 'No drafts or documents awaiting review.'
        : reviewCount
          ? 'Documents awaiting a decision'
          : 'No drafts or documents awaiting review.',
    },
    {
      title: 'Ingestion jobs',
      icon: 'ingestion',
      tone: 'green',
      value: can('ingestion.read') ? jobCount : null,
      note: data?.ingestion_available === false
        ? 'No running or failed jobs.'
        : jobCount
          ? `${data?.ingestion_states.running ?? 0} running · ${failedCount} failed`
          : data?.rag_pipelines_count
            ? `${data.rag_pipelines_count} active RAG pipelines`
            : 'No running or failed jobs.',
    },
  ];
  return <section className={styles['dashboard']} aria-label="Admin Dashboard" aria-busy={loading}>
    <header className={styles['header']}><div><span className={styles['eyebrow']}>WORKSPACE OVERVIEW</span><h1>Dashboard</h1><p>Monitor documents, review status, and ingestion jobs that need attention.</p></div>
      <div className={styles['actions']}><Action href="/admin/heritages" enabled={can('heritage.read')}><AdminIcon name="heritage" size={16} />Tours di sản</Action><Action href="/admin/documents/upload" enabled={can('knowledge.read', 'storage.read', 'knowledge.upload', 'storage.upload')} primary><AdminIcon name="upload" size={16} />Upload documents</Action><Action href="/admin/documents" enabled={can('knowledge.read', 'storage.read')}>View all</Action></div>
    </header>
    {preview && <div className={styles['preview']} role="status"><AdminIcon name="alert" size={16} /><span><strong>Preview workspace</strong> · Illustrative data while the dashboard service is unavailable.</span><button type="button" onClick={onRetry}>Reconnect<AdminIcon name="refresh" size={13} /></button></div>}
    {error && <div className={styles['error']} role="alert"><span>Unable to load dashboard data. {error.message}</span><button className={styles['button']} onClick={onRetry}>Retry</button></div>}
    {loading && <span className={styles['sr-only']} role="status">Loading dashboard data…</span>}
    <div className={styles['body']}>
      <div className={styles['summary']}>{metrics.map(metric => <section key={metric.title} className={styles['metric']} data-tone={metric.tone} aria-label={metric.title}>
        <div className={styles['metric-header']}><h2>{metric.title}</h2><span className={styles['metric-icon']}><AdminIcon name={metric.icon as AdminIconName} size={20} /></span></div>
        <strong className={styles['value']}>{metric.value ?? '—'}</strong><p>{metric.note}</p>
      </section>)}</div>
      {data && <div className={styles['insights']}>
        <section className={styles['panel']} aria-label="Library by region">
          <header className={styles['panel-header']}><div><h2>Library by region</h2><p>Coverage across your document collection</p></div><span className={styles['section-icon']}><AdminIcon name="globe" size={18} /></span></header>
          <div className={styles['region-list']}>{data.documents_by_region.length ? data.documents_by_region.map(region => <div className={styles['region']} key={region.region}>
            <div><span>{region.region || 'Unassigned'}</span><strong>{region.count}<small> documents</small></strong></div>
            <meter min={0} max={Math.max(data.total_documents, region.count, 1)} value={region.count} aria-label={`${region.region || 'Unassigned'} documents`} />
          </div>) : <p className={styles['muted']}>No regional coverage recorded yet.</p>}</div>
        </section>
        <section className={styles['panel']} aria-label="Processing overview">
          <header className={styles['panel-header']}><div><h2>Processing overview</h2><p>From upload to searchable knowledge</p></div><span className={styles['section-icon']}><AdminIcon name="ingestion" size={18} /></span></header>
          <div className={styles['pipeline']}>{[
            { state: 'uploaded', label: 'Uploaded', icon: 'upload' },
            { state: 'processing', label: 'Processing', icon: 'ingestion' },
            { state: 'indexed', label: 'Indexed', icon: 'check' },
          ].map(stage => <div className={styles['pipeline-stage']} key={stage.state}>
            <span className={styles['stage-icon']} data-state={stage.state}><AdminIcon name={stage.icon as AdminIconName} size={18} /></span>
            <strong>{data.document_states[stage.state] ?? 0}</strong><span>{stage.label}</span>
          </div>)}</div>
          <p className={styles['pipeline-note']}>Counts reflect the current document state.</p>
        </section>
      </div>}
      <div className={styles['attention']}>
        <Panel title="Pending review" description={reviewUnavailable ? 'Review data is unavailable.' : reviewCount ? `${reviewCount} documents awaiting review.` : 'No documents awaiting review.'}
          href="/admin/review-queue" enabled={can('review.read')} empty={reviewUnavailable ? 'Review data is unavailable.' : 'No documents awaiting review.'} state={reviews}>
          {reviews?.data?.length ? reviews.data.slice(0, 5).map(row => <tr key={row.id}><td><span className={styles['status']} data-tone="warning">{row.status.replaceAll('_', ' ')}</span></td><td><div className={styles['details']}><Link href="/admin/review-queue">{row.title}</Link><small>Revision {row.document_revision}</small></div></td></tr>)
            : reviewCount && !reviews?.data ? <tr><td>Pending</td><td>{reviewCount} documents awaiting review.</td></tr> : null}
        </Panel>
        <Panel title="Failed jobs" description={jobsUnavailable ? 'Ingestion data is unavailable.' : failedCount ? `${failedCount} jobs require attention.` : 'No jobs require attention.'}
          href="/admin/ingestion" enabled={can('ingestion.read')} empty={jobsUnavailable ? 'Ingestion data is unavailable.' : 'No jobs require attention.'} state={jobs}>
          {jobs?.data?.length ? jobs.data.slice(0, 5).map(row => <tr key={row.id}><td><span className={styles['status']} data-tone="danger">{row.state}</span></td><td><div className={styles['details']}><Link href="/admin/ingestion">{row.document_id}</Link><small>{row.error || row.stage}</small></div></td></tr>)
            : failedCount && !jobs?.data ? <tr><td>Failed</td><td>{failedCount} jobs require attention.</td></tr> : null}
        </Panel>
      </div>
      <Panel title="Recent activity" firstColumn="Activity" description={data && (data.audit_available === false || !can('audit.read')) ? 'Activity data is unavailable.' : activity.length ? 'Latest changes in your workspace.' : 'No activity recorded.'}
        href="/admin/audit-log" enabled={can('audit.read')} action="View activity log" empty={data && (data.audit_available === false || !can('audit.read')) ? 'Activity data is unavailable.' : 'No activity recorded.'}>
        {activity.length ? activity.slice(0, 5).map(row => <tr key={row.id}><td>{row.action}</td><td><div className={styles['details']}><span>{row.resource_type}{row.resource_id ? ` · ${row.resource_id}` : ''} · {row.result}</span><small>{new Date(row.created_at).toLocaleString()}</small></div></td></tr>) : null}
      </Panel>
    </div>
  </section>;
}
