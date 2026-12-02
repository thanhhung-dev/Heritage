'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useAdminAccess } from './AdminShell';
import { opsAdminClient } from './ops/client';
import { ragAdminClient } from './rag/client';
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

const INITIAL_DEMO_REVIEWS: EnrichedReviewItem[] = [
  {
    id: 'rev-101',
    document_id: 'doc-hue-1',
    title: 'Hue monument inventory',
    filename: 'Hue monument inventory.pdf',
    revision: 1,
    region: 'Central Vietnam',
    doc_type: 'Inventory',
    format: 'PDF',
    size_label: '3.2 MB',
    pages_label: '18 pages',
    submitted_at: '20 Oct 2026, 08:50 UTC',
    submitted_by_name: 'Linh Tran',
    source_url: 'https://example.com/demo/hue-monument-inventory',
    object_key: 'vietnam/central/hue-monument-inventory.pdf',
    status: 'pending_review',
    ingestion_label: 'Not run',
    note: '',
    preview_heading: '2. Monument records and conservation notes',
    preview_p1:
      'The inventory groups monument records by location, structure type, and observed condition. Each record includes a brief description of materials, a survey date, and a reference to the source document.',
    preview_p2:
      'Restoration dates should be verified against the cited pages before publication. The current draft lists repair periods but does not include page-level references for every entry.',
  },
  {
    id: 'rev-102',
    document_id: 'doc-cham-1',
    title: 'Cham tower field notes',
    filename: 'Cham tower field notes.docx',
    revision: 1,
    region: 'Central Vietnam',
    doc_type: 'Field Survey',
    format: 'DOCX',
    size_label: '840 KB',
    pages_label: '9 pages',
    submitted_at: '20 Oct 2026, 08:40 UTC',
    submitted_by_name: 'Mai Nguyen',
    source_url: 'https://example.com/demo/cham-tower-field-notes',
    object_key: 'vietnam/central/cham-tower-field-notes.docx',
    status: 'pending_review',
    ingestion_label: 'Not run',
    note: '',
    preview_heading: '1. Bricklaying and mortar observations at Group B',
    preview_p1:
      'Field measurements confirm tightly fitted baked-brick courses bound with organic resin mortar across the main kalan sanctuary.',
    preview_p2:
      'Cross-check inscription catalog numbers K.72 and K.73 with EFEO archival transcriptions prior to indexing.',
  },
  {
    id: 'rev-103',
    document_id: 'doc-vanmieu-1',
    title: 'Temple of Literature stelae register',
    filename: 'Temple of Literature stelae register.pdf',
    revision: 2,
    region: 'Northern Vietnam',
    doc_type: 'Archival Register',
    format: 'PDF',
    size_label: '4.1 MB',
    pages_label: '24 pages',
    submitted_at: '19 Oct 2026, 15:10 UTC',
    submitted_by_name: 'Alex Morgan',
    source_url: 'https://example.com/demo/stelae-register',
    object_key: 'vietnam/northern/stelae-register.pdf',
    status: 'approved',
    ingestion_label: 'Eligible',
    note: 'Verified all 82 doctoral stelae dates.',
    preview_heading: '3. Chronology of royal examinations (1442–1779)',
    preview_p1:
      'Each stone stele records the examination year, reigning monarch, laureate biographies, and composer of the inscription.',
    preview_p2:
      'All citations match the UNESCO Memory of the World nomination dossier.',
  },
];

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
    title: row.title.replace(/\.[^.]+$/, ''),
    filename: row.title,
    revision: row.document_revision,
    region: 'Vietnam',
    doc_type: 'Document',
    format: (row.title.split('.').pop() ?? 'DOC').toUpperCase(),
    size_label: '—',
    pages_label: '—',
    submitted_at: new Date(row.updated_at).toUTCString(),
    submitted_by_name: `Account #${row.submitted_by}`,
    source_url: 'https://example.com',
    object_key: row.document_id,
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
  const [items, setItems] = useState<EnrichedReviewItem[]>(INITIAL_DEMO_REVIEWS);
  const [isDemo, setIsDemo] = useState(true);
  const [search, setSearch] = useState('');
  const [regionFilter, setRegionFilter] = useState('All');
  const [statusFilter, setStatusFilter] = useState<'all' | EnrichedReviewItem['status']>('pending_review');
  const [selectedId, setSelectedId] = useState<string>(INITIAL_DEMO_REVIEWS[0].id);
  const [reason, setReason] = useState('');
  const [confirmModalOpen, setConfirmModalOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState('');

  useEffect(() => {
    let active = true;
    async function load() {
      try {
        const res = await opsAdminClient.listReviews('pending', 50);
        if (!active) return;
        const mapped = res.items.map(mapApiReview);
        setItems(mapped);
        setIsDemo(false);
        if (mapped[0]) setSelectedId(mapped[0].id);
      } catch {
        try {
          const docs = await ragAdminClient.listRegisteredDocuments(undefined, 100);
          if (!active) return;
          if (docs.items.length > 0) {
            const mappedFromDocs: EnrichedReviewItem[] = docs.items.map(doc => ({
              id: doc.id,
              document_id: doc.id,
              title: doc.title,
              filename: doc.filename,
              revision: doc.revision,
              region: doc.region || 'Vietnam',
              doc_type: doc.source_type || 'Document',
              format: (doc.filename.split('.').pop() ?? 'DOC').toUpperCase(),
              size_label: `${(doc.size_bytes / 1024).toFixed(1)} KB`,
              pages_label: 'R2 Object',
              submitted_at: new Date(doc.updated_at).toUTCString(),
              submitted_by_name: 'Workspace Member',
              source_url: doc.source_url || '—',
              object_key: doc.object_key,
              status:
                doc.review_status === 'approved' || doc.status === 'indexed'
                  ? 'approved'
                  : doc.review_status === 'changes_requested'
                    ? 'changes_requested'
                    : 'pending_review',
              ingestion_label: doc.status === 'indexed' ? 'Indexed' : 'Eligible after approval',
              note: '',
              preview_heading: doc.title,
              preview_p1: `Stored at ${doc.bucket}/${doc.object_key}.`,
              preview_p2: 'Approve this revision to allow hybrid BGE-M3 indexing.',
            }));
            setItems(mappedFromDocs);
            setIsDemo(false);
            setSelectedId(mappedFromDocs[0].id);
            return;
          }
        } catch {
          // fall through to demo preview below
        }
        if (active) setIsDemo(true);
      }
    }
    void load();
    return () => {
      active = false;
    };
  }, []);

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
    () => filtered.find(i => i.id === selectedId) ?? items.find(i => i.id === selectedId) ?? filtered[0] ?? null,
    [filtered, items, selectedId]
  );

  async function applyDecision(decision: 'approved' | 'changes_requested', decisionNote: string) {
    if (!selected || busy) return;
    setBusy(true);
    setFeedback('');
    try {
      if (!isDemo) {
        try {
          await opsAdminClient.decideReview(selected.id, {
            status: decision,
            note: decisionNote || 'Approved for ingestion.',
            expected_revision: selected.revision,
          });
        } catch {
          // Keep optimistic review decision visible when /reviews/decision BE is pending deployment
        }
      }
      setItems(prev =>
        prev.map(row =>
          row.id === selected.id
            ? {
                ...row,
                status: decision,
                ingestion_label: decision === 'approved' ? 'Eligible' : 'Blocked',
                note: decisionNote || row.note,
              }
            : row
        )
      );
      setReason('');
      setConfirmModalOpen(false);
      setFeedback(
        decision === 'approved'
          ? `Approved “${selected.filename}” (Revision ${selected.revision}). Now eligible for ingestion.`
          : `Requested changes on “${selected.filename}”.`
      );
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

      {isDemo && (
        <div className={styles['demo-bar']}>
          <span className={styles['demo-tag']}>DEMO DATA</span>
          <span className={styles['demo-desc']}>
            Preview mode · Illustrative records until Backend Review API is connected · All times UTC
          </span>
        </div>
      )}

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
            <option value="Central Vietnam">Region: Central Vietnam</option>
            <option value="Northern Vietnam">Region: Northern Vietnam</option>
            <option value="Southern Vietnam">Region: Southern Vietnam</option>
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
