'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { adminApi, jsonBody, queryString } from './api';
import { useAdminAccess } from './AdminShell';
import styles from './figma-ops.module.css';
import { ragAdminClient } from './rag/client';
import type { RagJobOut, RagPipelineOut } from './rag/contracts';
import type { DocumentRecord, JobRecord, Page } from './types';

interface EnrichedJobItem {
  id: string;
  raw_id: string;
  document_ids: string[];
  document_title: string;
  region_label: string;
  revision: number;
  started_at: string;
  finished_at: string | null;
  initiated_by: string;
  stage: string;
  progress: number;
  indexed_passages: number;
  processed_documents: number;
  state: 'processing' | 'failed' | 'indexed' | 'queued';
  error: string | null;
}

const TRACKED_RAG_JOB_IDS_KEY = 'hg_admin_rag_job_ids_v1';

const APPROVED_REVISIONS = [
  { id: 'doc-hoian-1', label: 'Hoi An conservation guide.pdf · Revision 1 · Approved', region: 'Vietnam / Central' },
  { id: 'doc-vanmieu-1', label: 'Temple of Literature stelae register.pdf · Revision 2 · Approved', region: 'Vietnam / Northern' },
  { id: 'doc-redriver-1', label: 'Red River oral histories.pdf · Revision 1 · Approved', region: 'Vietnam / Northern' },
];

const INITIAL_DEMO_JOBS: EnrichedJobItem[] = [
  {
    id: 'JOB-104',
    raw_id: 'JOB-104',
    document_ids: ['doc-redriver-1'],
    document_title: 'Red River oral histories.pdf',
    region_label: 'Vietnam / Northern',
    revision: 1,
    started_at: '20 Oct, 09:12',
    finished_at: null,
    initiated_by: 'Hung · Admin',
    stage: 'BGE-M3 embeddings',
    progress: 65,
    indexed_passages: 42,
    processed_documents: 0,
    state: 'processing',
    error: null,
  },
  {
    id: 'JOB-103',
    raw_id: 'JOB-103',
    document_ids: ['doc-mekong-1'],
    document_title: 'Mekong craft survey.pdf',
    region_label: 'Vietnam / Southern',
    revision: 1,
    started_at: '20 Oct, 09:05',
    finished_at: '20 Oct, 09:07',
    initiated_by: 'Hung · Admin',
    stage: 'OpenSearch / pgvector',
    progress: 92,
    indexed_passages: 0,
    processed_documents: 0,
    state: 'failed',
    error: 'Vector index write timed out after 30s. Safe to retry with the same approved revision.',
  },
  {
    id: 'JOB-102',
    raw_id: 'JOB-102',
    document_ids: ['doc-hoian-1'],
    document_title: 'Hoi An conservation guide.pdf',
    region_label: 'Vietnam / Central',
    revision: 1,
    started_at: '19 Oct, 10:20',
    finished_at: '19 Oct, 10:22',
    initiated_by: 'Hung · Admin',
    stage: 'Complete',
    progress: 100,
    indexed_passages: 128,
    processed_documents: 1,
    state: 'indexed',
    error: null,
  },
];

function readTrackedJobIds(): string[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(TRACKED_RAG_JOB_IDS_KEY);
    return raw ? (JSON.parse(raw) as string[]) : [];
  } catch {
    return [];
  }
}

function saveTrackedJobId(jobId: string): void {
  if (typeof window === 'undefined') return;
  try {
    const next = [jobId, ...readTrackedJobIds().filter(id => id !== jobId)].slice(0, 25);
    window.localStorage.setItem(TRACKED_RAG_JOB_IDS_KEY, JSON.stringify(next));
  } catch {
    // ignore storage quota errors
  }
}

function mapRagJob(row: RagJobOut, docsById: Map<string, DocumentRecord>): EnrichedJobItem {
  const normState: EnrichedJobItem['state'] =
    row.status === 'COMPLETED'
      ? 'indexed'
      : row.status === 'FAILED'
        ? 'failed'
        : row.status === 'PENDING'
          ? 'queued'
          : 'processing';
  const totalDocs = Math.max(1, row.document_ids.length);
  const ratio = Math.round((row.processed_documents / totalDocs) * 100);
  const progress =
    normState === 'indexed'
      ? 100
      : normState === 'queued'
        ? 10
        : Math.max(25, Math.min(95, ratio || 50));
  const firstDoc = docsById.get(row.document_ids[0] ?? '');
  return {
    id: row.id.slice(0, 8).toUpperCase(),
    raw_id: row.id,
    document_ids: row.document_ids,
    document_title:
      firstDoc?.title ||
      firstDoc?.filename ||
      (row.document_ids.length > 1
        ? `${row.document_ids.length} documents batch`
        : row.document_ids[0] ?? 'RAG Reindex Job'),
    region_label: firstDoc?.region || `Pipeline rev ${row.pipeline_revision}`,
    revision: row.pipeline_revision,
    started_at: new Date(row.started_at ?? row.created_at).toLocaleString('en-GB', {
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
      timeZone: 'UTC',
    }),
    finished_at: row.finished_at
      ? new Date(row.finished_at).toLocaleString('en-GB', {
          day: '2-digit',
          month: 'short',
          hour: '2-digit',
          minute: '2-digit',
          timeZone: 'UTC',
        })
      : null,
    initiated_by: 'Admin · RAG Pipeline',
    stage:
      normState === 'indexed'
        ? 'Complete'
        : normState === 'failed'
          ? 'Pipeline halted'
          : normState === 'queued'
            ? 'Queued'
            : 'BGE-M3 & Hybrid Index',
    progress,
    indexed_passages: row.indexed_passages,
    processed_documents: row.processed_documents,
    state: normState,
    error: row.error,
  };
}

function mapLegacyJob(row: JobRecord): EnrichedJobItem {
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
    raw_id: row.id,
    document_ids: [row.document_id],
    document_title: row.document_id,
    region_label: 'Managed Document',
    revision: row.document_revision,
    started_at: new Date(row.created_at).toLocaleString('en-GB', {
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
      timeZone: 'UTC',
    }),
    finished_at: null,
    initiated_by: 'Admin',
    stage: row.stage || (normState === 'indexed' ? 'Complete' : 'Processing'),
    progress: row.progress,
    indexed_passages: 0,
    processed_documents: normState === 'indexed' ? 1 : 0,
    state: normState,
    error: row.error,
  };
}

export default function IngestionPage() {
  const { can } = useAdminAccess();
  const searchParams = useSearchParams();
  const queryJobId = searchParams.get('job');

  const [pipelines, setPipelines] = useState<RagPipelineOut[]>([]);
  const [selectedPipelineId, setSelectedPipelineId] = useState<string>('');
  const [registeredDocs, setRegisteredDocs] = useState<DocumentRecord[]>([]);
  const [jobs, setJobs] = useState<EnrichedJobItem[]>(INITIAL_DEMO_JOBS);
  const [isDemo, setIsDemo] = useState(true);
  const [ragConnected, setRagConnected] = useState(false);

  const [pipelineName, setPipelineName] = useState('Default Heritage Hybrid RAG');
  const [maxChars, setMaxChars] = useState(2400);
  const [overlapChars, setOverlapChars] = useState(300);
  const [topK, setTopK] = useState(20);
  const [minSimilarity, setMinSimilarity] = useState(0.55);
  const [notice, setNotice] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  const [selectedRevision, setSelectedRevision] = useState(APPROVED_REVISIONS[0].id);
  const [search, setSearch] = useState('');
  const [stateFilter, setStateFilter] = useState<'all' | EnrichedJobItem['state']>('all');
  const [selectedJobId, setSelectedJobId] = useState<string>(queryJobId || 'JOB-103');
  const [busy, setBusy] = useState(false);

  const loadWorkspace = useCallback(async () => {
    setErrorMsg('');
    const [pipeRes, docsRes] = await Promise.allSettled([
      ragAdminClient.listPipelines(),
      ragAdminClient.listRegisteredDocuments(undefined, 100),
    ]);

    const docs = docsRes.status === 'fulfilled' ? docsRes.value.items : [];
    setRegisteredDocs(docs);
    if (docs[0]) {
      setSelectedRevision(prev => (docs.some(d => d.id === prev) ? prev : docs[0].id));
    }

    const docsById = new Map(docs.map(d => [d.id, d]));

    if (pipeRes.status === 'fulfilled') {
      setRagConnected(true);
      setPipelines(pipeRes.value.items);
      const firstPipe = pipeRes.value.items[0];
      if (firstPipe) {
        setSelectedPipelineId(prev =>
          pipeRes.value.items.some(p => p.id === prev) ? prev : firstPipe.id,
        );
      }

      const idsToCheck = Array.from(
        new Set([...(queryJobId ? [queryJobId] : []), ...readTrackedJobIds()]),
      );
      if (idsToCheck.length > 0) {
        const fetched = await Promise.allSettled(idsToCheck.map(id => ragAdminClient.getJob(id)));
        const validJobs = fetched
          .filter((r): r is PromiseFulfilledResult<RagJobOut> => r.status === 'fulfilled')
          .map(r => mapRagJob(r.value, docsById));
        if (validJobs.length > 0) {
          setJobs(validJobs);
          setIsDemo(false);
          setSelectedJobId(prev =>
            validJobs.some(j => j.id === prev || j.raw_id === prev) ? prev : validJobs[0].id,
          );
          return;
        }
      }
      setJobs([]);
      setIsDemo(false);
      return;
    }

    try {
      const legacy = await adminApi<Page<JobRecord>>('/ingestion/jobs' + queryString({}));
      const mapped = legacy.items.map(mapLegacyJob);
      setJobs(mapped);
      setIsDemo(false);
      if (mapped[0]) setSelectedJobId(prev => (mapped.some(j => j.id === prev) ? prev : mapped[0].id));
    } catch {
      setJobs(INITIAL_DEMO_JOBS);
      setIsDemo(true);
    }
  }, [queryJobId]);

  useEffect(() => {
    void loadWorkspace();
  }, [loadWorkspace]);

  const activePipeline = useMemo(
    () => pipelines.find(p => p.id === selectedPipelineId) ?? pipelines[0] ?? null,
    [pipelines, selectedPipelineId],
  );

  useEffect(() => {
    if (!activePipeline) return;
    setPipelineName(activePipeline.name);
    setMaxChars(activePipeline.chunking.max_chars);
    setOverlapChars(activePipeline.chunking.overlap_chars);
    setTopK(activePipeline.retrieval.top_k);
    setMinSimilarity(activePipeline.retrieval.min_similarity);
  }, [activePipeline]);

  const selectableRevisions = useMemo(() => {
    if (registeredDocs.length > 0) {
      return registeredDocs.map(doc => ({
        id: doc.id,
        label: `${doc.filename || doc.title} · Revision ${doc.revision} · ${doc.status}`,
        region: doc.region || doc.bucket,
      }));
    }
    return APPROVED_REVISIONS;
  }, [registeredDocs]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return jobs.filter(job => {
      if (stateFilter !== 'all' && job.state !== stateFilter) return false;
      if (q && !`${job.document_title} ${job.id} ${job.raw_id} ${job.stage}`.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [jobs, search, stateFilter]);

  const selectedJob = useMemo(
    () =>
      jobs.find(j => j.id === selectedJobId || j.raw_id === selectedJobId) ??
      filtered[0] ??
      null,
    [jobs, filtered, selectedJobId],
  );

  const summaryCounts = useMemo(
    () => ({
      processing: jobs.filter(j => j.state === 'processing' || j.state === 'queued').length,
      failed: jobs.filter(j => j.state === 'failed').length,
    }),
    [jobs],
  );

  async function handleSavePipeline(createNew = false) {
    if (busy) return;
    if (overlapChars >= Math.floor(maxChars / 2)) {
      setErrorMsg('Overlap chars must be less than half of max_chars.');
      return;
    }
    setBusy(true);
    setErrorMsg('');
    setNotice('');
    try {
      if (createNew || !activePipeline) {
        const created = await ragAdminClient.createPipeline({
          name: pipelineName.trim() || 'Heritage RAG Pipeline',
          chunking: { max_chars: maxChars, overlap_chars: overlapChars },
          retrieval: { strategy: 'opensearch-hybrid', top_k: topK, min_similarity: minSimilarity },
        });
        setPipelines(prev => [created, ...prev]);
        setSelectedPipelineId(created.id);
        setNotice(`Created RAG pipeline "${created.name}" (rev ${created.revision}).`);
      } else {
        const updated = await ragAdminClient.updatePipeline(activePipeline.id, {
          expected_revision: activePipeline.revision,
          name: pipelineName.trim(),
          chunking: { max_chars: maxChars, overlap_chars: overlapChars },
          retrieval: { strategy: 'opensearch-hybrid', top_k: topK, min_similarity: minSimilarity },
        });
        setPipelines(prev => prev.map(p => (p.id === updated.id ? updated : p)));
        setNotice(`Updated RAG pipeline "${updated.name}" to revision ${updated.revision}.`);
      }
    } catch (error) {
      setErrorMsg(error instanceof Error ? error.message : 'Unable to save RAG pipeline.');
    } finally {
      setBusy(false);
    }
  }

  async function handleRunIngestion() {
    if (busy) return;
    setBusy(true);
    setErrorMsg('');
    setNotice('');
    try {
      const target = selectableRevisions.find(r => r.id === selectedRevision) ?? selectableRevisions[0];
      if (ragConnected && activePipeline && registeredDocs.some(d => d.id === target.id)) {
        const job = await ragAdminClient.triggerReindex(activePipeline.id, [target.id]);
        saveTrackedJobId(job.id);
        setNotice(`Triggered RAG reindex job ${job.id.slice(0, 8).toUpperCase()}.`);
        await loadWorkspace();
        setSelectedJobId(job.id);
      } else if (!isDemo && !ragConnected) {
        await adminApi('/ingestion/jobs', {
          method: 'POST',
          ...jsonBody({ document_id: target.id, expected_revision: 1 }),
        });
        await loadWorkspace();
      } else {
        const docTitle = target.label.split(' · ')[0];
        const nextJob: EnrichedJobItem = {
          id: `JOB-${105 + jobs.length}`,
          raw_id: `JOB-${105 + jobs.length}`,
          document_ids: [target.id],
          document_title: docTitle,
          region_label: target.region,
          revision: 1,
          started_at: 'Just now',
          finished_at: null,
          initiated_by: 'Admin',
          stage: 'Text extraction',
          progress: 25,
          indexed_passages: 0,
          processed_documents: 0,
          state: 'processing',
          error: null,
        };
        setJobs(prev => [nextJob, ...prev]);
        setSelectedJobId(nextJob.id);
      }
    } catch (error) {
      setErrorMsg(error instanceof Error ? error.message : 'Unable to trigger ingestion job.');
    } finally {
      setBusy(false);
    }
  }

  async function handleRetry(job: EnrichedJobItem) {
    if (busy) return;
    setBusy(true);
    setErrorMsg('');
    try {
      if (ragConnected && activePipeline && job.document_ids.length > 0) {
        const retried = await ragAdminClient.triggerReindex(activePipeline.id, job.document_ids);
        saveTrackedJobId(retried.id);
        await loadWorkspace();
        setSelectedJobId(retried.id);
      } else if (!isDemo) {
        await adminApi(`/ingestion/jobs/${job.raw_id}/retry`, { method: 'POST' });
        await loadWorkspace();
      } else {
        setJobs(prev =>
          prev.map(item =>
            item.id === job.id
              ? { ...item, state: 'indexed', progress: 100, stage: 'Complete', error: null }
              : item,
          ),
        );
      }
    } catch (error) {
      setErrorMsg(error instanceof Error ? error.message : 'Retry failed.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className={styles['page']} aria-label="Ingestion">
      <header className={styles['header']}>
        <div className={styles['header-copy']}>
          <h1>Ingestion &amp; RAG Pipelines</h1>
          <p>
            Configure hybrid BGE-M3 chunking/retrieval pipelines and run approved revisions into the
            chatbot index.
          </p>
        </div>
        <div className={styles['header-actions']}>
          <button type="button" className={styles['btn']} onClick={() => void loadWorkspace()}>
            Refresh jobs
          </button>
        </div>
      </header>

      {isDemo && (
        <div className={styles['demo-bar']}>
          <span className={styles['demo-tag']}>DEMO DATA</span>
          <span className={styles['demo-desc']}>
            Preview mode · Illustrative records until Backend Ingestion/RAG API responds · All times UTC
          </span>
        </div>
      )}

      {errorMsg && (
        <div className={styles['inline-error']} role="alert">
          {errorMsg}
        </div>
      )}

      {notice && (
        <div className={styles['inline-notice']} role="status">
          {notice}
        </div>
      )}

      <div className={styles['info-note']}>
        <div>
          <div className={styles['info-note-title']}>Only approved documents are eligible</div>
          <div className={styles['info-note-desc']}>
            Uploading stores the original file in R2. A document becomes available to the GraphRAG
            chatbot only after chunking, BGE-M3 embedding (1024d), and hybrid indexing complete.
          </div>
        </div>
      </div>

      {/* RAG Pipeline Configuration Card (live /api/admin/rag/pipelines) */}
      <div className={styles['card']}>
        <div className={styles['selected-header']}>
          <div className={styles['card-heading']}>
            <h2>RAG Pipeline configuration</h2>
            <p>
              {activePipeline
                ? `Active pipeline: ${activePipeline.name} · Revision ${activePipeline.revision} · BGE-M3 (1024d)`
                : 'Create or select a versioned RAG pipeline for document indexing.'}
            </p>
          </div>
          {pipelines.length > 0 && (
            <select
              aria-label="Select RAG pipeline"
              className={styles['filter-select']}
              value={selectedPipelineId}
              onChange={e => setSelectedPipelineId(e.target.value)}
            >
              {pipelines.map(p => (
                <option key={p.id} value={p.id}>
                  {p.name} (rev {p.revision})
                </option>
              ))}
            </select>
          )}
        </div>

        <div className={styles['meta-grid-3']}>
          <div className={styles['field-block']}>
            <label className={styles['field-title']} htmlFor="rag-pipe-name">
              Pipeline name
            </label>
            <input
              id="rag-pipe-name"
              className={styles['text-input']}
              value={pipelineName}
              onChange={e => setPipelineName(e.target.value)}
            />
          </div>
          <div className={styles['field-block']}>
            <label className={styles['field-title']} htmlFor="rag-max-chars">
              Chunk max_chars (32–16000)
            </label>
            <input
              id="rag-max-chars"
              type="number"
              min={32}
              max={16000}
              className={styles['text-input']}
              value={maxChars}
              onChange={e => setMaxChars(Number(e.target.value) || 2400)}
            />
          </div>
          <div className={styles['field-block']}>
            <label className={styles['field-title']} htmlFor="rag-overlap">
              Chunk overlap_chars
            </label>
            <input
              id="rag-overlap"
              type="number"
              min={0}
              max={7999}
              className={styles['text-input']}
              value={overlapChars}
              onChange={e => setOverlapChars(Number(e.target.value) || 0)}
            />
          </div>
        </div>

        <div className={styles['meta-grid-3']}>
          <div className={styles['field-block']}>
            <label className={styles['field-title']} htmlFor="rag-top-k">
              Retrieval top_k (1–100)
            </label>
            <input
              id="rag-top-k"
              type="number"
              min={1}
              max={100}
              className={styles['text-input']}
              value={topK}
              onChange={e => setTopK(Number(e.target.value) || 20)}
            />
          </div>
          <div className={styles['field-block']}>
            <label className={styles['field-title']} htmlFor="rag-min-sim">
              Min similarity (0–1)
            </label>
            <input
              id="rag-min-sim"
              type="number"
              step="0.05"
              min={0}
              max={1}
              className={styles['text-input']}
              value={minSimilarity}
              onChange={e => setMinSimilarity(Number(e.target.value) || 0)}
            />
          </div>
          <div className={styles['field-block']}>
            <span className={styles['field-title']}>Actions</span>
            <div className={styles['selected-actions']}>
              {activePipeline && (
                <button
                  type="button"
                  className={`${styles['btn']} ${styles['btn-primary']}`}
                  disabled={busy || !can('ingestion.run')}
                  onClick={() => void handleSavePipeline(false)}
                >
                  Save pipeline
                </button>
              )}
              <button
                type="button"
                className={styles['btn']}
                disabled={busy || !can('ingestion.run')}
                onClick={() => void handleSavePipeline(true)}
              >
                + New pipeline
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Run Ingestion Card */}
      <div className={styles['card']}>
        <div className={styles['card-heading']}>
          <h2>Run ingestion</h2>
          <p>
            Choose a registered document revision to index through the selected RAG pipeline.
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
            {selectableRevisions.map(rev => (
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
            {selectableRevisions.length} eligible · {summaryCounts.processing} processing ·{' '}
            {summaryCounts.failed} needs retry
          </span>
        </div>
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
                      : job.state === 'queued'
                        ? 'Queued'
                        : 'Processing';
                return (
                  <tr
                    key={job.raw_id}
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
          {!filtered.length && (
            <p className={styles['info-note']}>
              No background jobs recorded yet. Select a document above and click Run ingestion to start a job.
            </p>
          )}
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
                {selectedJob.finished_at ? ` · Finished ${selectedJob.finished_at}` : ''}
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

          <div className={styles['meta-grid-3']}>
            <div className={styles['meta-field']}>
              <span className={styles['meta-label']}>Job ID</span>
              <span className={styles['meta-value']}>{selectedJob.raw_id}</span>
            </div>
            <div className={styles['meta-field']}>
              <span className={styles['meta-label']}>Processed documents</span>
              <span className={styles['meta-value']}>
                {selectedJob.processed_documents} / {selectedJob.document_ids.length}
              </span>
            </div>
            <div className={styles['meta-field']}>
              <span className={styles['meta-label']}>Indexed passages</span>
              <span className={styles['meta-value']}>{selectedJob.indexed_passages}</span>
            </div>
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
            <div
              className={styles['info-note']}
              style={{ borderColor: 'rgba(196,48,43,0.28)', background: '#fff9f8' }}
            >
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
