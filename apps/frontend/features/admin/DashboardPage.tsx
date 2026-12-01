'use client';

import { useAdminAccess } from './AdminShell';
import { DashboardView, type Dashboard } from './DashboardView';
import { useAdminQuery } from './use-admin-query';
import type { JobRecord, Page, ReviewRecord } from './types';

const FALLBACK_DASHBOARD: Dashboard = {
  total_documents: 12,
  storage_bytes: 28.4 * 1024 ** 2,
  document_states: { indexed: 9, uploaded: 2, processing: 1 },
  documents_by_region: [
    { region: 'Central Vietnam', count: 6 },
    { region: 'Northern Vietnam', count: 4 },
    { region: 'Southern Vietnam', count: 2 },
  ],
  pending_review: 2,
  ingestion_states: { running: 1, completed: 9, failed: 1 },
  recent_activity: [
    {
      id: 'act-101',
      action: 'Process',
      resource_type: 'Red River oral histories.pdf',
      resource_id: 'JOB-104 · Revision 1',
      actor_account_id: 1,
      result: 'Processing',
      request_id: 'req-demo-101',
      created_at: '2026-10-20T09:12:00Z',
      metadata: {},
    },
    {
      id: 'act-102',
      action: 'Approve',
      resource_type: 'Hoi An conservation guide.pdf',
      resource_id: 'Revision 1',
      actor_account_id: 1,
      result: 'Approved',
      request_id: 'req-demo-102',
      created_at: '2026-10-20T08:55:00Z',
      metadata: {},
    },
    {
      id: 'act-103',
      action: 'Upload',
      resource_type: 'Hue monument inventory.pdf',
      resource_id: 'Revision 1',
      actor_account_id: 2,
      result: 'Stored in R2',
      request_id: 'req-demo-103',
      created_at: '2026-10-20T08:50:00Z',
      metadata: {},
    },
  ],
  evaluation_available: true,
  ingestion_available: true,
  audit_available: true,
};

const FALLBACK_REVIEWS: ReviewRecord[] = [
  {
    id: 'rev-1',
    document_id: 'doc-hue-1',
    document_revision: 1,
    status: 'pending_review',
    note: 'Verify restoration page references.',
    submitted_by: 2,
    decided_by: null,
    created_at: '2026-10-20T08:50:00Z',
    updated_at: '2026-10-20T08:50:00Z',
    title: 'Hue monument inventory.pdf',
  },
  {
    id: 'rev-2',
    document_id: 'doc-cham-1',
    document_revision: 1,
    status: 'pending_review',
    note: 'Field notes from My Son Sanctuary.',
    submitted_by: 3,
    decided_by: null,
    created_at: '2026-10-20T08:40:00Z',
    updated_at: '2026-10-20T08:40:00Z',
    title: 'Cham tower field notes.docx',
  },
];

const FALLBACK_FAILED_JOBS: JobRecord[] = [
  {
    id: 'JOB-103',
    document_id: 'Mekong craft survey.pdf',
    document_revision: 1,
    state: 'failed',
    stage: 'OpenSearch indexing timeout',
    progress: 92,
    attempts: 2,
    error: 'OpenSearch bulk index timed out after 30s',
    cancel_requested: false,
    created_at: '2026-10-20T09:05:00Z',
    updated_at: '2026-10-20T09:07:00Z',
  },
];

export default function DashboardPage() {
  const { can } = useAdminAccess();
  const query = useAdminQuery<Dashboard>('/dashboard');
  const reviews = useAdminQuery<Page<ReviewRecord>>(
    can('review.read') && query.data?.pending_review ? '/reviews?status=pending&limit=5' : null
  );
  const jobs = useAdminQuery<Page<JobRecord>>(
    can('ingestion.read') && query.data?.ingestion_available !== false && query.data?.ingestion_states.failed
      ? '/ingestion/jobs?state=failed&limit=5'
      : null
  );

  const usingFallback = Boolean(query.error) && !query.data;

  return (
    <DashboardView
      data={usingFallback ? FALLBACK_DASHBOARD : query.data}
      loading={query.loading}
      preview={usingFallback}
      error={null}
      onRetry={query.reload}
      can={can}
      reviews={
        usingFallback
          ? { data: FALLBACK_REVIEWS, loading: false, error: null }
          : { ...reviews, data: reviews.data?.items ?? null }
      }
      jobs={
        usingFallback
          ? { data: FALLBACK_FAILED_JOBS, loading: false, error: null }
          : { ...jobs, data: jobs.data?.items ?? null }
      }
    />
  );
}
