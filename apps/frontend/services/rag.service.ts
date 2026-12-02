import { adminApi, jsonBody, queryString } from '@/features/admin/api';
import { ApiError } from '@/lib/api';
import type { DocumentRecord } from '@/features/admin/types';

export type LibraryDocument = DocumentRecord;

export interface MetadataWrite {
  key: string;
  title: string;
  region: 'hue' | 'da_nang' | null;
  source_type: 'official' | 'academic' | 'management' | 'press' | 'encyclopedia' | 'other' | null;
  source_url: string | null;
  expected_revision: number;
  expected_etag: string;
}

interface DocumentsListResponse {
  items: DocumentRecord[];
  next_cursor: string | null;
}

const DEMO_DOCUMENTS: LibraryDocument[] = [
  {
    id: 'doc-hue-1',
    title: 'Hue monument inventory',
    region: 'hue',
    source_type: 'official',
    source_url: 'https://example.com/demo/hue-monument-inventory',
    bucket: 'heritagegraph-knowledge-r2',
    object_key: 'vietnam/central/Hue monument inventory.md',
    filename: 'Hue monument inventory.md',
    content_type: 'text/markdown',
    size_bytes: 3_240_192,
    etag: 'demo-etag-1',
    revision: 1,
    status: 'uploaded',
    review_status: 'pending_review',
    created_at: '2026-10-20T08:45:00Z',
    updated_at: '2026-10-20T08:50:00Z',
  },
  {
    id: 'doc-hoian-1',
    title: 'Hoi An conservation guide',
    region: 'da_nang',
    source_type: 'management',
    source_url: 'https://example.com/demo/hoian-conservation',
    bucket: 'heritagegraph-knowledge-r2',
    object_key: 'vietnam/central/Hoi An conservation guide.md',
    filename: 'Hoi An conservation guide.md',
    content_type: 'text/markdown',
    size_bytes: 1_845_120,
    etag: 'demo-etag-2',
    revision: 1,
    status: 'indexed',
    review_status: 'approved',
    created_at: '2026-10-19T10:15:00Z',
    updated_at: '2026-10-19T10:20:00Z',
  },
  {
    id: 'doc-redriver-1',
    title: 'Red River oral histories',
    region: null,
    source_type: 'academic',
    source_url: 'https://example.com/demo/red-river-histories',
    bucket: 'heritagegraph-knowledge-r2',
    object_key: 'vietnam/northern/Red River oral histories.md',
    filename: 'Red River oral histories.md',
    content_type: 'text/markdown',
    size_bytes: 2_412_032,
    etag: 'demo-etag-3',
    revision: 1,
    status: 'processing',
    review_status: 'approved',
    created_at: '2026-10-20T09:10:00Z',
    updated_at: '2026-10-20T09:12:00Z',
  },
];

async function fetchOpenApiDocuments(signal?: AbortSignal): Promise<LibraryDocument[]> {
  const page = await adminApi<DocumentsListResponse>('/documents' + queryString({ limit: 200 }), { signal });
  return Array.isArray(page.items) ? page.items : [];
}

export const ragApi = {
  async documentStates(keys: string[], signal?: AbortSignal): Promise<LibraryDocument[]> {
    try {
      return await adminApi<LibraryDocument[]>('/library/states', {
        method: 'POST',
        ...jsonBody({ keys }),
        signal,
      });
    } catch (error) {
      if (error instanceof Error && error.name === 'AbortError') throw error;
      try {
        const docs = await fetchOpenApiDocuments(signal);
        return docs.filter(doc => keys.includes(doc.object_key));
      } catch (innerError) {
        if (innerError instanceof Error && innerError.name === 'AbortError') throw innerError;
        return DEMO_DOCUMENTS.filter(doc => keys.includes(doc.object_key));
      }
    }
  },

  async document(key: string, signal?: AbortSignal): Promise<LibraryDocument | null> {
    try {
      return await adminApi<LibraryDocument>('/library/by-key' + queryString({ key }), { signal });
    } catch (error) {
      if (error instanceof Error && error.name === 'AbortError') throw error;
      try {
        const docs = await fetchOpenApiDocuments(signal);
        return docs.find(doc => doc.object_key === key) ?? null;
      } catch (innerError) {
        if (innerError instanceof Error && innerError.name === 'AbortError') throw innerError;
        return DEMO_DOCUMENTS.find(doc => doc.object_key === key) ?? null;
      }
    }
  },

  async saveMetadata(data: MetadataWrite): Promise<LibraryDocument> {
    try {
      return await adminApi<LibraryDocument>('/library/by-key', { method: 'PUT', ...jsonBody(data) });
    } catch (error) {
      if (!(error instanceof ApiError && [404, 405].includes(error.status))) throw error;
      const docs = await fetchOpenApiDocuments();
      const existing = docs.find(doc => doc.object_key === data.key);
      if (existing) {
        return adminApi<LibraryDocument>(`/documents/${encodeURIComponent(existing.id)}`, {
          method: 'PATCH',
          ...jsonBody({
            title: data.title,
            region: data.region,
            source_type: data.source_type,
            source_url: data.source_url,
          }),
        });
      }
      return adminApi<LibraryDocument>('/documents', {
        method: 'POST',
        ...jsonBody({
          object_key: data.key,
          title: data.title,
          region: data.region,
          source_type: data.source_type,
          source_url: data.source_url,
        }),
      });
    }
  },
};
