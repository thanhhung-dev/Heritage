'use client';

import { useCallback, useEffect, useState } from 'react';
import { useAdminAccess } from './AdminShell';
import { DashboardView, type Dashboard } from './DashboardView';
import { opsAdminClient } from './ops/client';
import type { RagJobList } from './rag/contracts';
import type { JobRecord, Page, ReviewRecord } from './types';
import { useAdminQuery } from './use-admin-query';

export default function DashboardPage() {
  const { can } = useAdminAccess();
  const [data, setData] = useState<Dashboard | null>(null);
  const [loading, setLoading] = useState(true);
  const [isPreview, setIsPreview] = useState(false);
  const [error, setError] = useState<Error | null>(null);

  const loadDashboard = useCallback(async (signal?: AbortSignal) => {
    setLoading(true);
    setError(null);
    try {
      const direct = await opsAdminClient.dashboard(signal);
      if (signal?.aborted) return;
      setData(direct);
      setIsPreview(false);
    } catch (error) {
      if (signal?.aborted) return;
      setData(null); setIsPreview(false);
      setError(error instanceof Error ? error : new Error('Unable to load dashboard data.'));
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void loadDashboard(controller.signal);
    return () => controller.abort();
  }, [loadDashboard]);

  const reviews = useAdminQuery<Page<ReviewRecord>>(
    can('review.read') && data?.pending_review ? '/reviews?status=pending&limit=5' : null,
  );
  const jobs = useAdminQuery<RagJobList>(
    can('ingestion.read') && data?.ingestion_available !== false && data?.ingestion_states.failed
      ? '/rag/jobs?status=FAILED&limit=5'
      : null,
  );

  return (
    <DashboardView
      data={data}
      loading={loading}
      preview={isPreview}
      error={error}
      onRetry={() => void loadDashboard()}
      can={can}
      reviews={{ ...reviews, data: reviews.data?.items ?? null }}
      jobs={{ ...jobs, data: jobs.data?.items.map((job): JobRecord => ({
        id: job.id, document_id: `${job.document_ids.length} documents`, document_revision: job.pipeline_revision,
        state: job.status.toLowerCase(), stage: job.pipeline_id, progress: 0, attempts: 1,
        error: job.error, cancel_requested: false, created_at: job.created_at, updated_at: job.finished_at ?? job.created_at,
      })) ?? null }}
    />
  );
}
