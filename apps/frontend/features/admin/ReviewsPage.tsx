'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useAdminAccess } from './AdminShell';
import { opsAdminClient } from './ops/client';
import type { ReviewRecord } from './types';
import styles from './figma-ops.module.css';

interface EnrichedReviewItem {
  id: string;
  document_id: string;
  title: string;
  filename: string;
  revision: number;
  region: string;
  doc_type: string;
  format: string;
  size_label: string;
  pages_label: string;
  submitted_at: string;
  submitted_by_name: string;
  source_url: string;
  object_key: string;
  status: 'pending_review' | 'approved' | 'changes_requested';
  ingestion_label: string;
  note: string;
  preview_heading: string;
  preview_p1: string;
  preview_p2: string;
}

function mapApiReview(row: ReviewRecord): EnrichedReviewItem {
  const normStatus: EnrichedReviewItem['status'] =
    row.status === 'approved'
      ? 'approved'
      : row.status === 'changes_requested'
        ? 'changes_requested'
        : 'pending_review';
  return {
    id: row.id,
    document_id: row.document_id,
    title: row.title,
    filename: row.filename ?? row.title,
    revision: row.document_revision,
    region: row.region ?? 'Unassigned',
    doc_type: row.source_type ?? 'Document',
    format: (row.title.split('.').pop() ?? 'DOC').toUpperCase(),
    size_label: row.size_bytes == null ? 'Not recorded' : `${(row.size_bytes / 1024).toFixed(1)} KB`,
    pages_label: '—',
    submitted_at: new Date(row.created_at).toUTCString(),
    submitted_by_name: row.submitted_by_name ?? `Account #${row.submitted_by}`,
    source_url: row.source_url && /^https?:\/\//i.test(row.source_url) ? row.source_url : '',
    object_key: row.object_key ?? row.document_id,
    status: normStatus,
    ingestion_label: normStatus === 'approved' ? 'Eligible' : 'Not run',
    note: row.note,
    preview_heading: 'Extracted document summary',
    preview_p1: row.note || 'Select View original to inspect full extracted content and chunks.',
    preview_p2: 'Review extraction does not create embeddings or make this document available to the chatbot.',
  };
}

export default function ReviewsPage() {
  const { can } = useAdminAccess();
  const [items, setItems] = useState<EnrichedReviewItem[]>([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [regionFilter, setRegionFilter] = useState('All');
  const [statusFilter, setStatusFilter] = useState<'all' | EnrichedReviewItem['status']>('pending_review');
  const [selectedId, setSelectedId] = useState<string>('');
  const [reason, setReason] = useState('');
  const [confirmModalOpen, setConfirmModalOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState('');

  const load = useCallback(async (signal?: AbortSignal) => {
    setLoading(true); setError('');
    try {
      const res = await opsAdminClient.listReviews(undefined, 200, signal);
      if (!signal?.aborted) {
        setItems(res.items.map(mapApiReview));
        setSelectedId(current => current || res.items[0]?.id || '');
      }
    } catch (failure) {
      if (!signal?.aborted) {
        setItems([]);
        setError(failure instanceof Error ? failure.message : 'Unable to load the review queue.');
      }
    } finally { if (!signal?.aborted) setLoading(false); }
  }, []);
  useEffect(() => {
    const controller = new AbortController(); void load(controller.signal);
    return () => controller.abort();
  }, [load]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return items.filter(item => {
      if (statusFilter !== 'all' && item.status !== statusFilter) return false;
      if (regionFilter !== 'All' && item.region !== regionFilter) return false;
      if (q && !`${item.filename} ${item.title} ${item.submitted_by_name} ${item.region}`.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [items, search, regionFilter, statusFilter]);

  const selected = useMemo(
    () => filtered.find(i => i.id === selectedId) ?? filtered[0] ?? null,
    [filtered, items, selectedId]
  );

  async function applyDecision(decision: 'approved' | 'changes_requested', decisionNote: string) {
    if (!selected || busy || loading || !can('review.decide')) return;
    setBusy(true);
    setFeedback('');
    try {
      const saved = await opsAdminClient.decideReview(selected.id, {
        status: decision, note: decisionNote, expected_revision: selected.revision,
      });
      setItems(previous => previous.map(row => row.id === saved.id ? mapApiReview(saved) : row));
      setReason('');
      setConfirmModalOpen(false);
      setFeedback(
        decision === 'approved'
          ? `Approved “${selected.filename}” (Revision ${selected.revision}). Now eligible for ingestion.`
          : `Requested changes on “${selected.filename}”.`
      );
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Decision could not be saved.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className={styles['page']} aria-label="Pending review">
      <header className={styles['header']}>
        <div className={styles['header-copy']}>
          <h1>Pending review</h1>
          <p>
            Review submitted documents, verify their sources, and approve or request changes before ingestion.
          </p>
        </div>
        <div className={styles['header-actions']}>
          <Link href="/admin/documents" className={styles['btn']}>
            Open Document library
          </Link>
        </div>
      </header>

      {error && <div className={styles['inline-error']} role="alert">{error}<button type="button" className={styles['btn']} onClick={() => void load()}>Retry</button></div>}
      {loading && <p role="status">Loading review queue…</p>}

      {feedback && (
        <div className={styles['info-note']} role="status">
          <div>
            <div className={styles['info-note-title']}>{feedback}</div>
          </div>
        </div>
      )}

      {/* Queue Filter Bar */}
      <div className={styles['stack']}>
        <div className={styles['filter-row']}>
          <input
            type="search"
            className={styles['search-input']}
            placeholder="Search documents…"
            aria-label="Search pending documents"
            value={search}
            onChange={e => setSearch(e.target.value)}
          />
          <select
            className={styles['filter-select']}
            aria-label="Filter by region"
            value={regionFilter}
            onChange={e => setRegionFilter(e.target.value)}
          >
            <option value="All">Region: All</option>
            {Array.from(new Set(items.map(item => item.region))).map(region => <option key={region} value={region}>Region: {region}</option>)}
          </select>
          <select
            className={styles['filter-select']}
            aria-label="Filter by review status"
            value={statusFilter}
            onChange={e => setStatusFilter(e.target.value as typeof statusFilter)}
          >
            <option value="pending_review">Status: Pending review</option>
            <option value="approved">Status: Approved</option>
            <option value="changes_requested">Status: Changes requested</option>
            <option value="all">Status: All</option>
          </select>
          <div className={styles['spacer']} />
          <span className={styles['count-label']}>
            {filtered.length} {filtered.length === 1 ? 'document' : 'documents'} in queue
          </span>
        </div>

        {/* Pending Documents Table */}
        <div className={styles['table-box']}>
          <table className={styles['table']}>
            <thead>
              <tr>
                <th>Document / revision</th>
                <th style={{ width: 110 }}>Format / size</th>
                <th style={{ width: 230 }}>Submitted / uploaded by</th>
                <th style={{ width: 130 }}>Storage</th>
                <th style={{ width: 145 }}>Review</th>
                <th style={{ width: 130 }}>Ingestion</th>
                <th style={{ width: 95 }}>Action</th>
              </tr>
            </thead>
            <tbody>
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={7} style={{ textAlign: 'center', color: '#928f86' }}>
                    No documents match the current filters.
                  </td>
                </tr>
              ) : (
                filtered.map(row => {
                  const isSelected = selected?.id === row.id;
                  return (
                    <tr
                      key={row.id}
                      className={isSelected ? styles['row-selected'] : undefined}
                      onClick={() => setSelectedId(row.id)}
                    >
                      <td>
                        <div className={styles['cell-primary']}>{row.filename}</div>
                        <div className={styles['cell-secondary']}>
                          Revision {row.revision} · {row.region}
                          {isSelected ? ' · Selected' : ''}
                        </div>
                      </td>
                      <td>
                        <div className={styles['cell-primary']} style={{ fontSize: 12 }}>
                          {row.format}
                        </div>
                        <div className={styles['cell-secondary']}>{row.size_label}</div>
                      </td>
                      <td>
                        <div className={styles['cell-primary']} style={{ fontWeight: 400 }}>
                          {row.submitted_at}
                        </div>
                        <div className={styles['cell-secondary']}>{row.submitted_by_name}</div>
                      </td>
                      <td>
                        <span className={styles['status-pill']}>Stored in R2</span>
                      </td>
                      <td>
                        <span
                          className={`${styles['status-pill']} ${
                            row.status === 'approved'
                              ? styles['status-pill-ok']
                              : row.status === 'changes_requested'
                                ? styles['status-pill-danger']
                                : styles['status-pill-warn']
                          }`}
                        >
                          {row.status === 'approved'
                            ? 'Approved'
                            : row.status === 'changes_requested'
                              ? 'Changes requested'
                              : 'Pending review'}
                        </span>
                      </td>
                      <td>
                        <span className={styles['status-pill']}>{row.ingestion_label}</span>
                      </td>
                      <td>
                        <button
                          type="button"
                          className={styles['row-action-btn']}
                          onClick={() => setSelectedId(row.id)}
                        >
                          {isSelected ? 'Reviewing' : 'Review'}
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        <div className={styles['table-footer']}>
          <span>
            Showing {filtered.length} of {items.length} submitted documents · All times UTC
          </span>
          <span>Page 1 of 1</span>
        </div>
      </div>

      {/* 2-Column Figma Review Workspace */}
      {selected && (
        <div className={styles['split-review']}>
          <div className={styles['stack']}>
            <article className={styles['card']}>
              <div className={styles['card-heading']}>
                <h2>{selected.title}</h2>
                <p>
                  Selected document · Revision {selected.revision} · Submitted by{' '}
                  {selected.submitted_by_name}
                </p>
              </div>

              <div className={styles['meta-grid-3']}>
                <div className={styles['meta-field']}>
                  <span className={styles['meta-label']}>Region</span>
                  <span className={styles['meta-value']}>{selected.region}</span>
                </div>
                <div className={styles['meta-field']}>
                  <span className={styles['meta-label']}>Document type</span>
                  <span className={styles['meta-value']}>{selected.doc_type}</span>
                </div>
                <div className={styles['meta-field']}>
                  <span className={styles['meta-label']}>Original file</span>
                  <span className={styles['meta-value']}>
                    {selected.format} · {selected.size_label} · {selected.pages_label}
                  </span>
                </div>
              </div>

              <div className={styles['meta-field']}>
                <span className={styles['meta-label']}>Citation source URL</span>
                <a
                  href={selected.source_url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={styles['meta-value']}
                  style={{ color: '#201f1c' }}
                >
                  {selected.source_url}
                </a>
              </div>

              <div className={styles['meta-grid-2']}>
                <div className={styles['meta-field']}>
                  <span className={styles['meta-label']}>Uploaded by</span>
                  <span className={styles['meta-value']}>
                    {selected.submitted_by_name} · {selected.submitted_at}
                  </span>
                </div>
                <div className={styles['meta-field']}>
                  <span className={styles['meta-label']}>R2 object key</span>
                  <span className={styles['meta-value']}>{selected.object_key}</span>
                </div>
              </div>

              <div className={styles['header-actions']}>
                <Link
                  href={`/admin/documents/details?key=${encodeURIComponent(selected.object_key)}`}
                  className={styles['btn']}
                >
                  View original
                </Link>
                <a
                  href={selected.source_url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={styles['btn']}
                >
                  Open source URL ↗
                </a>
              </div>
            </article>

            <article className={styles['card']}>
              <div className={styles['card-heading']}>
                <h2>Extracted-content preview</h2>
                <p>Review extraction only · {selected.pages_label}</p>
              </div>
              <p style={{ fontWeight: 500 }}>{selected.preview_heading}</p>
              <p>{selected.preview_p1}</p>
              <p>{selected.preview_p2}</p>
              <p className={styles['meta-label']}>
                Preview: 2 paragraphs. Review extraction does not create embeddings or make this
                document available to the chatbot.
              </p>
            </article>

            <div className={styles['info-note']}>
              <div className={styles['info-note-desc']}>
                Review extraction does not create BGE-M3 embeddings or index this document in
                OpenSearch / pgvector. This revision is not available to the chatbot until ingestion
                completes.
              </div>
            </div>
          </div>

          <aside className={styles['stack']}>
            <div className={styles['card']}>
              <div className={styles['card-heading']}>
                <h2>Review decision</h2>
                <p>Decisions apply to revision {selected.revision} only.</p>
              </div>

              <div className={styles['header-actions']}>
                <span className={styles['status-pill']}>
                  {selected.status === 'approved'
                    ? 'Approved'
                    : selected.status === 'changes_requested'
                      ? 'Changes requested'
                      : 'Pending review'}
                </span>
                <span className={styles['status-pill']}>
                  Ingestion: {selected.ingestion_label}
                </span>
              </div>

              <div className={styles['card-heading']}>
                <h3 style={{ fontSize: 16, fontWeight: 600 }}>Before approving</h3>
                <p style={{ color: '#201f1c' }}>
                  Confirm the title, region, document type, and citation source. Check that the
                  extracted content is readable and complete.
                </p>
              </div>

              <div>
                <button
                  type="button"
                  className={`${styles['btn']} ${styles['btn-primary']}`}
                  disabled={busy || !can('review.decide') || selected.status === 'approved'}
                  onClick={() => void applyDecision('approved', 'Verified source and metadata.')}
                >
                  {selected.status === 'approved' ? 'Approved ✓' : 'Approve document'}
                </button>
              </div>

              <p className={styles['meta-label']}>
                Approval makes this revision eligible for ingestion. It does not start processing or
                index the document automatically.
              </p>

              <div className={styles['divider-section']}>
                <label className={styles['field-title']} htmlFor="request-changes-reason">
                  Reason for requesting changes (required)
                </label>
                <input
                  id="request-changes-reason"
                  className={styles['text-input']}
                  placeholder="Add page references for the restoration dates."
                  value={reason}
                  onChange={e => setReason(e.target.value)}
                />
                <span className={styles['meta-label']}>
                  A reason must be provided before requesting changes. It will be sent to the
                  uploader with the decision.
                </span>
                <div>
                  <button
                    type="button"
                    className={styles['btn']}
                    disabled={busy || !can('review.decide') || !reason.trim()}
                    onClick={() => setConfirmModalOpen(true)}
                  >
                    Request changes
                  </button>
                </div>
              </div>
            </div>
          </aside>
        </div>
      )}

      {/* Figma 1001:11056 Request changes confirmation modal */}
      {confirmModalOpen && selected && (
        <div
          className={styles['modal-backdrop']}
          role="dialog"
          aria-modal="true"
          onClick={() => !busy && setConfirmModalOpen(false)}
        >
          <div className={styles['modal-card']} onClick={e => e.stopPropagation()}>
            <div className={styles['card-heading']}>
              <h2>Confirm request changes</h2>
              <p>
                {selected.filename} · Revision {selected.revision}
              </p>
            </div>
            <div className={styles['info-note']}>
              <div>
                <div className={styles['info-note-title']}>Reviewer note</div>
                <div className={styles['info-note-desc']}>{reason}</div>
              </div>
            </div>
            <p className={styles['meta-label']}>
              This revision will remain excluded from ingestion until a new revision is uploaded and
              approved.
            </p>
            <div className={styles['header-actions']} style={{ justifyContent: 'flex-end' }}>
              <button
                type="button"
                className={styles['btn']}
                disabled={busy}
                onClick={() => setConfirmModalOpen(false)}
              >
                Cancel
              </button>
              <button
                type="button"
                className={`${styles['btn']} ${styles['btn-primary']}`}
                disabled={busy}
                onClick={() => void applyDecision('changes_requested', reason.trim())}
              >
                Confirm request changes
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
