import { adminApi, jsonBody, queryString } from '../api';
import { heritageAdminClient } from '../heritages/client';
import { ragAdminClient } from '../rag/client';
import type {
  AuditLogFilters,
  AuditLogPage,
  DashboardSummary,
  Page,
  ReviewDecisionPayload,
  ReviewRecord,
  ReviewSubmitPayload,
  RoleGrantsUpdatePayload,
  RoleRecord,
} from './contracts';

export const opsAdminClient = {
  dashboard: (signal?: AbortSignal) => adminApi<DashboardSummary>('/dashboard', { signal }),

  /**
   * Aggregates live metrics from deployed endpoints (/api/heritages, /api/admin/documents, /api/admin/rag/pipelines)
   * when the dedicated /api/admin/dashboard endpoint is not yet deployed.
   */
  async aggregateLiveDashboard(signal?: AbortSignal): Promise<{
    summary: DashboardSummary;
    liveSources: string[];
  }> {
    const liveSources: string[] = [];
    const [heritagesRes, docsRes, pipelinesRes] = await Promise.allSettled([
      heritageAdminClient.listPublicHeritages(signal),
      ragAdminClient.listRegisteredDocuments(undefined, 200, signal),
      ragAdminClient.listPipelines(undefined, 50, signal),
    ]);

    const heritages = heritagesRes.status === 'fulfilled' ? heritagesRes.value : [];
    if (heritagesRes.status === 'fulfilled') liveSources.push('heritages');

    const docs = docsRes.status === 'fulfilled' ? docsRes.value.items : [];
    if (docsRes.status === 'fulfilled') liveSources.push('documents');

    const pipelines = pipelinesRes.status === 'fulfilled' ? pipelinesRes.value.items : [];
    if (pipelinesRes.status === 'fulfilled') liveSources.push('rag');

    const states: Record<string, number> = { uploaded: 0, processing: 0, indexed: 0, failed: 0 };
    const regionMap = new Map<string, number>();
    let storageBytes = 0;

    for (const doc of docs) {
      states[doc.status] = (states[doc.status] ?? 0) + 1;
      storageBytes += doc.size_bytes ?? 0;
      const reg = doc.region || 'Unassigned';
      regionMap.set(reg, (regionMap.get(reg) ?? 0) + 1);
    }

    if (regionMap.size === 0 && heritages.length > 0) {
      for (const h of heritages) {
        const reg = h.region || 'Unassigned';
        regionMap.set(reg, (regionMap.get(reg) ?? 0) + 1);
      }
    }

    const summary: DashboardSummary = {
      total_documents: docs.length,
      storage_bytes: storageBytes,
      document_states: states,
      documents_by_region: Array.from(regionMap.entries()).map(([region, count]) => ({ region, count })),
      pending_review: docsRes.status === 'fulfilled'
        ? docs.filter(d => d.review_status === 'pending_review').length
        : null,
      ingestion_states: {
        running: states.processing ?? 0,
        completed: states.indexed ?? 0,
        failed: states.failed ?? 0,
      },
      recent_activity: [],
      evaluation_available: false,
      ingestion_available: docsRes.status === 'fulfilled' || pipelinesRes.status === 'fulfilled',
      audit_available: false,
      total_heritages: heritages.length,
      published_heritages: heritages.filter(h => h.publish_state === 'published').length,
      rag_pipelines_count: pipelines.length,
    };

    return { summary, liveSources };
  },

  // Pending Review & Request Changes (/api/admin/reviews)
  listReviews: (status?: string, limit = 50, signal?: AbortSignal) =>
    adminApi<Page<ReviewRecord>>(`/reviews${queryString({ status, limit })}`, { signal }),

  submitReview: (payload: ReviewSubmitPayload) =>
    adminApi<ReviewRecord>('/reviews', { method: 'POST', ...jsonBody(payload) }),

  decideReview: (reviewId: string, payload: ReviewDecisionPayload) =>
    adminApi<ReviewRecord>(`/reviews/${encodeURIComponent(reviewId)}/decision`, {
      method: 'POST',
      ...jsonBody(payload),
    }),

  // Roles & Permissions (/api/admin/roles, /api/admin/permissions)
  listRoles: (signal?: AbortSignal) => adminApi<RoleRecord[]>('/roles', { signal }),

  listPermissions: (signal?: AbortSignal) => adminApi<string[]>('/permissions', { signal }),

  updateRolePermissions: (roleId: number, payload: RoleGrantsUpdatePayload) =>
    adminApi<RoleRecord>(`/roles/${roleId}/permissions`, {
      method: 'PUT',
      ...jsonBody(payload),
    }),

  // Activity Log (/api/admin/audit-log)
  listAuditEvents: (filters: AuditLogFilters = {}, signal?: AbortSignal) =>
    adminApi<AuditLogPage>(`/audit-log${queryString({ ...filters })}`, { signal }),
};
