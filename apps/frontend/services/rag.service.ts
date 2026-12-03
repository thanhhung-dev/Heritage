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

async function fetchOpenApiDocuments(signal?: AbortSignal): Promise<LibraryDocument[]> {
  const documents: LibraryDocument[] = [], seen = new Set<string>();
  let cursor: string | null = null;
  do {
    const page: DocumentsListResponse = await adminApi<DocumentsListResponse>('/documents' + queryString({ limit: 200, cursor }), { signal });
    if (!Array.isArray(page.items) || !(page.next_cursor === null || typeof page.next_cursor === 'string')) throw new Error('Invalid document listing.');
    documents.push(...page.items); cursor = page.next_cursor;
    if (cursor) { if (seen.has(cursor) || seen.size >= 100) throw new Error('Document pagination did not finish.'); seen.add(cursor); }
  } while (cursor);
  return documents;
}

export const ragApi = {
  async documentStates(keys: string[], signal?: AbortSignal): Promise<LibraryDocument[]> {
    try {
      return await adminApi<LibraryDocument[]>('/library/states', { method: 'POST', ...jsonBody({ keys }), signal });
    } catch (error) {
      if (!(error instanceof ApiError && [404, 405].includes(error.status))) throw error;
      return (await fetchOpenApiDocuments(signal)).filter(doc => keys.includes(doc.object_key));
    }
  },
  async document(key: string, signal?: AbortSignal): Promise<LibraryDocument | null> {
    try { return await adminApi<LibraryDocument>('/library/by-key' + queryString({ key }), { signal }); }
    catch (error) {
      if (!(error instanceof ApiError && [404, 405].includes(error.status))) throw error;
      return (await fetchOpenApiDocuments(signal)).find(doc => doc.object_key === key) ?? null;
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
