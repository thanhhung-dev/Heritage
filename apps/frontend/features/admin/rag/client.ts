import { adminApi, jsonBody, queryString } from '../api';
import type {
  AdminDocumentsPage,
  RagJobOut,
  RagJobList,
  RagPipelineCreate,
  RagPipelineList,
  RagPipelineOut,
  RagPipelineUpdate,
} from './contracts';

export const ragAdminClient = {
  listPipelines: (cursor?: string, limit = 20, signal?: AbortSignal) =>
    adminApi<RagPipelineList>(`/rag/pipelines${queryString({ cursor, limit })}`, { signal }),

  getPipeline: (pipelineId: string, signal?: AbortSignal) =>
    adminApi<RagPipelineOut>(`/rag/pipelines/${encodeURIComponent(pipelineId)}`, { signal }),

  createPipeline: (data: RagPipelineCreate) =>
    adminApi<RagPipelineOut>('/rag/pipelines', { method: 'POST', ...jsonBody(data) }),

  updatePipeline: (pipelineId: string, data: RagPipelineUpdate) =>
    adminApi<RagPipelineOut>(`/rag/pipelines/${encodeURIComponent(pipelineId)}`, {
      method: 'PATCH',
      ...jsonBody(data),
    }),

  deletePipeline: (pipelineId: string) =>
    adminApi<void>(`/rag/pipelines/${encodeURIComponent(pipelineId)}`, { method: 'DELETE' }),

  triggerReindex: (pipelineId: string, documentIds: string[]) =>
    adminApi<RagJobOut>(`/rag/pipelines/${encodeURIComponent(pipelineId)}/reindex`, {
      method: 'POST',
      ...jsonBody({ document_ids: documentIds }),
    }),

  getJob: (jobId: string, signal?: AbortSignal) =>
    adminApi<RagJobOut>(`/rag/jobs/${encodeURIComponent(jobId)}`, { signal }),

  listJobs: (cursor?: string, signal?: AbortSignal) =>
    adminApi<RagJobList>(`/rag/jobs${queryString({ cursor, limit: 100 })}`, { signal }),

  retryJob: (jobId: string) => adminApi<RagJobOut>(`/rag/jobs/${encodeURIComponent(jobId)}/retry`, { method: 'POST' }),

  listRegisteredDocuments: (
    status?: 'uploaded' | 'indexed' | 'failed' | 'processing',
    limit = 100,
    signal?: AbortSignal,
  ) =>
    adminApi<AdminDocumentsPage>(`/documents${queryString({ status, limit })}`, { signal }),
};
