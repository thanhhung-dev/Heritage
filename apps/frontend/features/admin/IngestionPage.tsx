'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { adminApi, jsonBody, queryString } from './api';
import { useAdminAccess } from './AdminShell';
import type { JobRecord, Page } from './types';
import styles from './figma-ops.module.css';

interface EnrichedJobItem {
  id: string;
  document_title: string;
  region_label: string;
  revision: number;
  started_at: string;
  initiated_by: string;
  stage: string;
  progress: number;
  state: 'processing' | 'failed' | 'indexed' | 'queued';
  error: string | null;
}

const APPROVED_REVISIONS = [
  { id: 'doc-hoian-1', label: 'Hoi An conservation guide.pdf · Revision 1 · Approved', region: 'Vietnam / Central' },
  { id: 'doc-vanmieu-1', label: 'Temple of Literature stelae register.pdf · Revision 2 · Approved', region: 'Vietnam / Northern' },
  { id: 'doc-redriver-1', label: 'Red River oral histories.pdf · Revision 1 · Approved', region: 'Vietnam / Northern' },
];

const INITIAL_DEMO_JOBS: EnrichedJobItem[] = [
  {
    id: 'JOB-104',
    document_title: 'Red River oral histories.pdf',
    region_label: 'Vietnam / Northern',
    revision: 1,
    started_at: '20 Oct, 09:12',
    initiated_by: 'Hung · Admin',
    stage: 'BGE-M3 embeddings',
    progress: 65,
    state: 'processing',
    error: null,
  },
  {
    id: 'JOB-103',
    document_title: 'Mekong craft survey.pdf',
    region_label: 'Vietnam / Southern',
    revision: 1,
    started_at: '20 Oct, 09:05',
    initiated_by: 'Hung · Admin',
    stage: 'OpenSearch / pgvector',
    progress: 92,
    state: 'failed',
    error: 'Vector index write timed out after 30s. Safe to retry with the same approved revision.',
  },
  {
    id: 'JOB-102',
    document_title: 'Hoi An conservation guide.pdf',
    region_label: 'Vietnam / Central',
    revision: 1,
    started_at: '19 Oct, 10:20',
    initiated_by: 'Hung · Admin',
    stage: 'Complete',
    progress: 100,
    state: 'indexed',
    error: null,
  },
];

function mapApiJob(row: JobRecord): EnrichedJobItem {
  const normState: EnrichedJobItem['state'] =
    row.state === 'completed'
      ? 'indexed'
      : row.state === 'failed'
        ? 'failed'
        : row.state === 'queued'
          ? 'queued'
          : 'processing';
  return {
    id: row.id.slice(0, 8).toUpperCase(),
    document_title: row.document_id,
    region_label: 'Managed Document',
    revision: row.document_revision,
    started_at: new Date(row.created_at).toLocaleString('en-GB', {
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    }),
    initiated_by: 'Admin',
    stage: row.stage || (normState === 'indexed' ? 'Complete' : 'Processing'),
    progress: row.progress,
    state: normState,
    error: row.error,
  };
}

export default function IngestionPage() {
  const { can } = useAdminAccess();
  const [jobs, setJobs] = useState<EnrichedJobItem[]>(INITIAL_DEMO_JOBS);
  const [isDemo, setIsDemo] = useState(true);
  const [selectedRevision, setSelectedRevision] = useState(APPROVED_REVISIONS[0].id);
  const [search, setSearch] = useState('');
  const [stateFilter, setStateFilter] = useState<'all' | EnrichedJobItem['state']>('all');
  const [selectedJobId, setSelectedJobId] = useState<string>('JOB-103');
  const [busy, setBusy] = useState(false);

  const loadJobs = useCallback(async () => {
    try {
      const res = await adminApi<Page<JobRecord>>('/ingestion/jobs' + queryString({}));
      const mapped = res.items.map(mapApiJob);
      setJobs(mapped);
      setIsDemo(false);
      if (mapped[0]) setSelectedJobId(prev => (mapped.some(j => j.id === prev) ? prev : mapped[0].id));
    } catch {
      setIsDemo(true);
    }
  }, []);

  useEffect(() => {
    void loadJobs();
  }, [loadJobs]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return jobs.filter(job => {
      if (stateFilter !== 'all' && job.state !== stateFilter) return false;
      if (q && !`${job.document_title} ${job.id} ${job.stage}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [jobs, search, stateFilter]);

  const selectedJob = useMemo(
    () => jobs.find(j => j.id === selectedJobId) ?? filtered[0] ?? null,
    [jobs, filtered, selectedJobId]
  );

  const summaryCounts = useMemo(
    () => ({
      processing: jobs.filter(j => j.state === 'processing' || j.state === 'queued').length,
      failed: jobs.filter(j => j.state === 'failed').length,
    }),
    [jobs]
  );

  async function handleRunIngestion() {
    if (busy) return;
    setBusy(true);
    try {
      const target = APPROVED_REVISIONS.find(r => r.id === selectedRevision) ?? APPROVED_REVISIONS[0];
      if (!isDemo) {
        await adminApi('/ingestion/jobs', {
          method: 'POST',
          ...jsonBody({ document_id: target.id, expected_revision: 1 }),
        });
        await loadJobs();
      } else {
        const docTitle = target.label.split(' · ')[0];
        const nextJob: EnrichedJobItem = {
          id: `JOB-${105 + jobs.length}`,
          document_title: docTitle,
          region_label: target.region,
          revision: 1,
          started_at: 'Just now',
          initiated_by: 'Admin',
          stage: 'Text extraction',
          progress: 25,
          state: 'processing',
          error: null,
        };
        setJobs(prev => [nextJob, ...prev]);
        setSelectedJobId(nextJob.id);
      }
    } finally {
      setBusy(false);
    }
  }

  async function handleRetry(job: EnrichedJobItem) {
    if (busy) return;
    setBusy(true);
    try {
      if (!isDemo) {
        await adminApi(`/ingestion/jobs/${job.id}/retry`, { method: 'POST' });
        await loadJobs();
      } else {
        setJobs(prev =>
          prev.map(item =>
            item.id === job.id
              ? { ...item, state: 'indexed', progress: 100, stage: 'Complete', error: null }
              : item
          )
        );
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className={styles['page']} aria-label="Ingestion">
      <header className={styles['header']}>
        <div className={styles['header-copy']}>
          <h1>Ingestion</h1>
          <p>
            Run approved revisions and monitor their progress from text extraction to chatbot
            availability.
          </p>
        </div>
        <div className={styles['header-actions']}>
          <button type="button" className={styles['btn']} onClick={() => void loadJobs()}>
            Refresh jobs
          </button>
        </div>
      </header>

      {isDemo && (
        <div className={styles['demo-bar']}>
          <span className={styles['demo-tag']}>DEMO DATA</span>
          <span className={styles['demo-desc']}>
            Preview mode · Illustrative records until Backend Ingestion API is connected · All times UTC
          </span>
        </div>
      )}

      <div className={styles['info-note']}>
        <div>
          <div className={styles['info-note-title']}>Only approved documents are eligible</div>
          <div className={styles['info-note-desc']}>
            Uploading stores the original file in R2. A document becomes available to the chatbot
            only after all stages complete and its ingestion status is Indexed.
          </div>
        </div>
      </div>

      {/* Run Ingestion Card */}
      <div className={styles['card']}>
        <div className={styles['card-heading']}>
          <h2>Run ingestion</h2>
          <p>
            Choose an approved revision. Pending review, changes requested, and draft revisions are
            excluded.
          </p>
        </div>

        <div className={styles['filter-row']}>
          <select
            aria-label="Approved document revision"
            className={styles['filter-select']}
            style={{ width: 520, maxWidth: '100%' }}
            value={selectedRevision}
            onChange={e => setSelectedRevision(e.target.value)}
          >
            {APPROVED_REVISIONS.map(rev => (
              <option key={rev.id} value={rev.id}>
                {rev.label}
              </option>
            ))}
          </select>
          <button
            type="button"
            className={`${styles['btn']} ${styles['btn-primary']}`}
            disabled={busy || !can('ingestion.run')}
            onClick={() => void handleRunIngestion()}
          >
            Run ingestion
          </button>
          <div className={styles['spacer']} />
          <span className={styles['count-label']}>
            {APPROVED_REVISIONS.length} approved · {summaryCounts.processing} processing ·{' '}
            {summaryCounts.failed} needs retry
          </span>
        </div>

        <p className={styles['meta-label']}>
          Already indexed revisions can be re-run. A running revision cannot start another job. A
          retry uses the same approved revision, not a replacement file.
        </p>
      </div>

      {/* Background Jobs Table */}
      <div className={styles['stack']}>
        <div className={styles['filter-row']}>
          <input
            type="search"
            className={styles['search-input']}
            placeholder="Search jobs or documents…"
            aria-label="Search jobs or documents"
            value={search}
            onChange={e => setSearch(e.target.value)}
          />
          <select
            className={styles['filter-select']}
            aria-label="Job state"
            value={stateFilter}
            onChange={e => setStateFilter(e.target.value as typeof stateFilter)}
          >
            <option value="all">State: All</option>
            <option value="processing">State: Processing</option>
            <option value="failed">State: Failed</option>
            <option value="indexed">State: Indexed</option>
          </select>
          <div className={styles['spacer']} />
          <span className={styles['count-label']}>
            Background jobs · {filtered.length} results
          </span>
        </div>

        <div className={styles['table-box']}>
          <table className={styles['table']}>
            <thead>
              <tr>
                <th>Document / job</th>
                <th style={{ width: 155 }}>Revision / review</th>
                <th style={{ width: 180 }}>Started / initiated by</th>
                <th style={{ width: 200 }}>Current stage</th>
                <th style={{ width: 185 }}>Progress / state</th>
                <th style={{ width: 145 }}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map(job => {
                const isSelected = selectedJob?.id === job.id;
                const stateLabel =
                  job.state === 'indexed'
                    ? 'Indexed'
                    : job.state === 'failed'
                      ? 'Failed'
                      : 'Processing';
                return (
                  <tr
                    key={job.id}
                    className={isSelected ? styles['row-selected'] : undefined}
                    onClick={() => setSelectedJobId(job.id)}
                  >
                    <td>
                      <div className={styles['cell-primary']}>{job.document_title}</div>
                      <div className={styles['cell-secondary']}>
                        {job.id} · {job.region_label}
                      </div>
                    </td>
                    <td>
                      <div className={styles['cell-primary']} style={{ fontSize: 12, marginBottom: 4 }}>
                        Revision {job.revision}
                      </div>
                      <span className={styles['status-pill']}>Approved</span>
                    </td>
                    <td>
                      <div className={styles['cell-primary']} style={{ fontWeight: 400 }}>
                        {job.started_at}
                      </div>
                      <div className={styles['cell-secondary']}>{job.initiated_by}</div>
                    </td>
                    <td>{job.stage}</td>
                    <td>
                      <div className={styles['progress-wrap']}>
                        <span className={styles['cell-primary']} style={{ fontSize: 12 }}>
                          {job.progress}% · {stateLabel}
                        </span>
                        <div className={styles['progress-track']}>
                          <div
                            className={`${styles['progress-fill']} ${
                              job.state === 'failed' ? styles['progress-fill-danger'] : ''
                            }`}
                            style={{ width: `${job.progress}%` }}
                          />
                        </div>
                      </div>
                    </td>
                    <td onClick={e => e.stopPropagation()}>
                      <div className={styles['header-actions']}>
                        <button
                          type="button"
                          className={styles['row-action-btn']}
                          onClick={() => setSelectedJobId(job.id)}
                        >
                          View details
                        </button>
                        {job.state === 'failed' && (
                          <button
                            type="button"
                            className={styles['row-action-btn']}
                            disabled={busy}
                            onClick={() => void handleRetry(job)}
                          >
                            Retry
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        <div className={styles['table-footer']}>
          <span>
            Showing {filtered.length} of {jobs.length} jobs · All times UTC · Indexed revisions are
            available to the chatbot.
          </span>
        </div>
      </div>

      {/* Selected / Failed Job Details Pipeline (Figma 999:19443 & 1001:11315) */}
      {selectedJob && (
        <article className={styles['card']}>
          <div className={styles['header']}>
            <div className={styles['card-heading']}>
              <h2>
                {selectedJob.state === 'failed' ? 'Failed job details' : 'Ingestion job details'}
              </h2>
              <p>
                {selectedJob.id} · {selectedJob.document_title} · Revision {selectedJob.revision} ·{' '}
                Started {selectedJob.started_at}
              </p>
            </div>
            {selectedJob.state === 'failed' && (
              <button
                type="button"
                className={`${styles['btn']} ${styles['btn-primary']}`}
                disabled={busy}
                onClick={() => void handleRetry(selectedJob)}
              >
                Retry job
              </button>
            )}
          </div>

          <div className={styles['stage-pipeline']}>
            {[
              { name: '1. Text extraction', threshold: 25 },
              { name: '2. Passage chunking', threshold: 50 },
              { name: '3. BGE-M3 embeddings', threshold: 80 },
              { name: '4. pgvector / OpenSearch', threshold: 100 },
            ].map(step => {
              const failedHere =
                selectedJob.state === 'failed' &&
                selectedJob.progress < step.threshold &&
                selectedJob.progress >= step.threshold - 25;
              const isDone = selectedJob.progress >= step.threshold && !failedHere;
              return (
                <div key={step.name} className={styles['stage-step']}>
                  <span
                    className={`${styles['stage-icon']} ${
                      failedHere
                        ? styles['stage-failed']
                        : isDone
                          ? styles['stage-done']
                          : styles['stage-pending']
                    }`}
                  >
                    {failedHere ? '!' : isDone ? '✓' : '·'}
                  </span>
                  <div>
                    <div className={styles['cell-primary']} style={{ fontSize: 13 }}>
                      {step.name}
                    </div>
                    <div className={styles['cell-secondary']}>
                      {failedHere ? 'Failed' : isDone ? 'Completed' : 'In progress / Queued'}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          {selectedJob.error && (
            <div className={styles['info-note']} style={{ borderColor: 'rgba(196,48,43,0.28)', background: '#fff9f8' }}>
              <div>
                <div className={styles['info-note-title']} style={{ color: '#b42318' }}>
                  Diagnostic message
                </div>
                <div className={styles['info-note-desc']} style={{ color: '#7a271a' }}>
                  {selectedJob.error}
                </div>
              </div>
            </div>
          )}
        </article>
      )}
    </section>
  );
}
