'use client';

import { useCallback, useEffect, useState } from 'react';
import { useAdminAccess } from './AdminShell';
import { DashboardView, type Dashboard } from './DashboardView';
import { opsAdminClient } from './ops/client';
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
    } catch {
      if (signal?.aborted) return;
      try {
        const aggregated = await opsAdminClient.aggregateLiveDashboard(signal);
        if (signal?.aborted) return;
        setData(aggregated.summary);
        setIsPreview(aggregated.liveSources.length === 0);
      } catch (aggErr) {
        if (signal?.aborted) return;
        setData(null);
        setIsPreview(false);
        setError(aggErr instanceof Error ? aggErr : new Error('Unable to load dashboard data.'));
      }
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
  const jobs = useAdminQuery<Page<JobRecord>>(
    can('ingestion.read') && data?.ingestion_available !== false && data?.ingestion_states.failed
      ? '/ingestion/jobs?state=failed&limit=5'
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
      jobs={{ ...jobs, data: jobs.data?.items ?? null }}
    />
  );
}
