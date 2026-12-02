import { ApiError } from '@/lib/api';
import { adminApi, jsonBody, queryString } from '@/features/admin/api';
import type { DocumentRecord, StoragePage } from '@/features/admin/types';
import {
  checkedCompletion,
  checkedDownload,
  checkedObject,
  checkedPreview,
  checkedTicket,
} from '@/features/knowledge/response-policy';
import type {
  KnowledgeApi,
  KnowledgeFile,
  KnowledgeFolder,
  KnowledgeObject,
  KnowledgePage,
  KnowledgePreview,
} from '@/features/knowledge/types';

const DEMO_BUCKET = 'heritagegraph-knowledge-r2';

const DEMO_FOLDERS: KnowledgeFolder[] = [
  { name: 'central', prefix: 'vietnam/central/' },
  { name: 'northern', prefix: 'vietnam/northern/' },
  { name: 'southern', prefix: 'vietnam/southern/' },
];

const DEMO_FILES: KnowledgeFile[] = [
  {
    name: 'Hue monument inventory.md',
    key: 'vietnam/central/Hue monument inventory.md',
    size: 3_240_192,
    lastModified: '2026-10-20T08:50:00Z',
  },
  {
    name: 'Hoi An conservation guide.md',
    key: 'vietnam/central/Hoi An conservation guide.md',
    size: 1_845_120,
    lastModified: '2026-10-19T10:20:00Z',
  },
  {
    name: 'Cham tower field notes.txt',
    key: 'vietnam/central/Cham tower field notes.txt',
    size: 860_160,
    lastModified: '2026-10-20T08:40:00Z',
  },
  {
    name: 'Red River oral histories.md',
    key: 'vietnam/northern/Red River oral histories.md',
    size: 2_412_032,
    lastModified: '2026-10-20T09:12:00Z',
  },
  {
    name: 'Mekong craft survey.json',
    key: 'vietnam/southern/Mekong craft survey.json',
    size: 1_190_400,
    lastModified: '2026-10-20T09:05:00Z',
  },
];

function fallbackList(prefix = ''): KnowledgePage {
  const normalized = prefix.replace(/^\/+/, '');
  if (!normalized || normalized === 'vietnam/') {
    return {
      bucket: DEMO_BUCKET,
      preview: true,
      prefix: normalized || 'vietnam/',
      folders: DEMO_FOLDERS,
      files: [],
      nextContinuationToken: null,
    };
  }
  return {
    bucket: DEMO_BUCKET,
    preview: true,
    prefix: normalized,
    folders: [],
    files: DEMO_FILES.filter(file => file.key === normalized + file.name),
    nextContinuationToken: null,
  };
}

function storedObject(doc: DocumentRecord): KnowledgeObject {
  return {
    bucket: doc.bucket,
    key: doc.object_key,
    name: doc.filename,
    size: doc.size_bytes,
    lastModified: doc.updated_at,
    contentType: doc.content_type,
    etag: doc.etag,
    metadata: {},
  };
}

const multipartSessions = new Set<string>();

async function findRegisteredDocument(key: string, signal?: AbortSignal): Promise<DocumentRecord | null> {
  try {
    return await adminApi<DocumentRecord>('/library/by-key' + queryString({ key }), { signal });
  } catch (error) {
    if (isAborted(error)) throw error;
    const page = await adminApi<{ items: DocumentRecord[]; next_cursor: string | null }>(
      '/documents' + queryString({ limit: 200 }),
      { signal },
    );
    return page.items.find(doc => doc.object_key === key) ?? null;
  }
}

async function documentId(key: string, signal?: AbortSignal) {
  const doc = await findRegisteredDocument(key, signal);
  if (!doc) throw new Error('Document is not registered yet. Save metadata first.');
  return doc.id;
}

export const knowledgeApi: KnowledgeApi = {
  async abort(uploadId) {
    if (multipartSessions.has(uploadId)) {
      await adminApi<void>(`/uploads/multipart/${encodeURIComponent(uploadId)}`, { method: 'DELETE' });
      multipartSessions.delete(uploadId);
    }
  },
  async list({ prefix, continuationToken, limit = 100, signal } = {}) {
    try {
      const page = await adminApi<StoragePage & { bucket: string }>(
        '/storage/entries' + queryString({ prefix, cursor: continuationToken, limit }),
        { signal }
      );
      return {
        bucket: page.bucket,
        prefix: page.prefix,
        folders: page.entries
          .filter(e => e.kind === 'folder')
          .map(e => ({ name: e.name, prefix: e.key })),
        files: page.entries
          .filter(e => e.kind === 'file')
          .map(e => ({
            name: e.name,
            key: e.key,
            size: e.size_bytes ?? 0,
            lastModified: e.updated_at ?? '',
          })),
        nextContinuationToken: page.next_cursor,
      };
    } catch (error) {
      if (isAborted(error)) throw error;
      return fallbackList(prefix);
    }
  },
  async object(key, signal) {
    try {
      return checkedObject(
        await adminApi<KnowledgeObject>('/library/object' + queryString({ key }), { signal }),
        key
      );
    } catch (error) {
      if (isAborted(error)) throw error;
      try {
        const registered = await findRegisteredDocument(key, signal);
        if (registered) return checkedObject(storedObject(registered), key);
      } catch (innerError) {
        if (isAborted(innerError)) throw innerError;
      }
      const found = DEMO_FILES.find(f => f.key === key) ?? {
        name: key.split('/').pop() || key,
        key,
        size: 1024,
        lastModified: '2026-10-20T08:50:00Z',
      };
      return {
        ...found,
        bucket: DEMO_BUCKET,
        contentType: 'text/markdown; charset=utf-8',
        etag: 'demo-etag-1',
        metadata: { region: 'hue', source_type: 'official' },
      };
    }
  },
  async preview(key, signal) {
    try {
      return checkedPreview(
        await adminApi<KnowledgePreview>('/library/preview' + queryString({ key }), { signal }),
        key
      );
    } catch (error) {
      if (isAborted(error)) throw error;
      try {
        const registered = await findRegisteredDocument(key, signal);
        if (registered && /\.(md|txt|json|vtt)$/i.test(registered.filename)) {
          const dl = await adminApi<{ url: string; expires_in: number }>(
            `/documents/${encodeURIComponent(registered.id)}/download-url`,
            { signal },
          );
          const rawResp = await fetch(dl.url, { cache: 'no-store', signal });
          if (rawResp.ok) {
            const text = await rawResp.text();
            return checkedPreview(
              {
                key,
                content: text,
                contentType: registered.content_type || 'text/plain; charset=utf-8',
                size: registered.size_bytes,
                etag: registered.etag,
              },
              key,
            );
          }
        }
      } catch (innerError) {
        if (isAborted(innerError)) throw innerError;
      }
      const content = `# ${key.split('/').pop() ?? key}\n\n2. Monument records and conservation notes\n\nThe inventory groups monument records by location, structure type, and observed condition. Each record includes a brief description of materials, a survey date, and a reference to the source document.\n\nRestoration dates should be verified against the cited pages before publication.`;
      return {
        key,
        content,
        contentType: 'text/plain; charset=utf-8',
        size: content.length,
        etag: 'demo-etag-1',
      };
    }
  },
  async beginUpload(data, signal) {
    if (data.size > 8 * 1024 * 1024) {
      const ticket = await adminApi<{
        upload_id: string;
        object_key: string;
        part_size: number;
        part_count: number;
        expires_at: string;
      }>('/uploads/multipart', {
        method: 'POST',
        ...jsonBody({
          parent_prefix: data.folder,
          filename: data.filename,
          content_type: data.contentType,
          size_bytes: data.size,
        }),
        signal,
      });
      multipartSessions.add(ticket.upload_id);
      return checkedTicket(
        {
          uploadId: ticket.upload_id,
          objectKey: ticket.object_key,
          uploadUrl: '',
          requiredHeaders: {},
          method: 'PUT',
          expiresIn: 600,
          sessionExpiresAt: ticket.expires_at,
          uploadTransport: 'multipart',
          multipart: { partSize: ticket.part_size, partCount: ticket.part_count },
        },
        data
      );
    }
    const ticket = await adminApi<{
      upload_id: string;
      object_key: string;
      upload_url: string;
      headers: Record<string, string>;
      expires_at: string;
    }>('/uploads', {
      method: 'POST',
      ...jsonBody({
        parent_prefix: data.folder,
        filename: data.filename,
        content_type: data.contentType,
        size_bytes: data.size,
      }),
      signal,
    });
    return checkedTicket(
      {
        uploadId: ticket.upload_id,
        objectKey: ticket.object_key,
        uploadUrl: ticket.upload_url,
        requiredHeaders: ticket.headers,
        method: 'PUT',
        expiresIn: 600,
        sessionExpiresAt: ticket.expires_at,
        uploadTransport: 'direct',
      },
      data
    );
  },
  async complete(uploadId, signal) {
    const doc = await adminApi<DocumentRecord>(
      `/uploads/${multipartSessions.has(uploadId) ? 'multipart/' : ''}${encodeURIComponent(uploadId)}/complete`,
      { method: 'POST', signal }
    );
    multipartSessions.delete(uploadId);
    return checkedCompletion({ uploadId, status: 'stored', object: storedObject(doc) }, uploadId);
  },
  async download(key, signal) {
    const id = await documentId(key, signal);
    const value = await adminApi<{ url: string; expires_in: number }>(`/documents/${id}/download-url`, {
      signal,
    });
    return checkedDownload({ key, downloadUrl: value.url, expiresIn: value.expires_in }, key);
  },
  async createFolder(parentPrefix, folderName, signal) {
    const value = await adminApi<{ prefix: string }>('/storage/folders', {
      method: 'POST',
      ...jsonBody({ parent_prefix: parentPrefix, name: folderName }),
      signal,
    });
    return { name: folderName, prefix: value.prefix };
  },
  async deleteObject(key, signal) {
    const id = await documentId(key, signal);
    await adminApi<void>(`/documents/${id}`, { method: 'DELETE', signal });
  },
};

export function knowledgeError(error: unknown): string {
  return error instanceof Error && error.message
    ? error.message
    : 'Unable to complete this request. Please try again.';
}

export function isAborted(error: unknown): boolean {
  return error instanceof Error && error.name === 'AbortError';
}

void ApiError;
