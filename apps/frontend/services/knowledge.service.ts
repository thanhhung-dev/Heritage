import { createAdminApi, jsonBody, queryString } from '@/features/admin/api';
import { checkedCompletion, checkedDownload, checkedFolder, checkedObject, checkedPreview, checkedTicket } from '@/features/knowledge/response-policy';
import type { R2BrowserPage } from '@/features/knowledge/r2-browser-types';
import type { KnowledgeApi, KnowledgeObject, KnowledgePreview, KnowledgeUploadTicket } from '@/features/knowledge/types';

// Browser -> same-origin Node API -> private R2. Credentials stay on the server.
export const libraryRequest = createAdminApi({ baseUrl: '/api' });
export function createKnowledgeApi(request = libraryRequest): KnowledgeApi {
  const path = (action: string, key?: string) => '/r2/library' + queryString({ action, key });
  return {
    async list({ prefix = '', continuationToken, signal } = {}) {
      const page = await request<R2BrowserPage>('/r2/entries' + queryString({ space: 'knowledge', prefix, cursor: continuationToken }), { signal });
      return { bucket: page.bucket, prefix: page.prefix, folders: page.folders,
        files: page.files.map(file => ({ name: file.name, key: file.key, size: file.size, lastModified: file.updatedAt ?? '' })),
        nextContinuationToken: page.nextCursor };
    },
    async object(key, signal) { return checkedObject(await request<KnowledgeObject>(path('object', key), { signal }), key); },
    async preview(key, signal) { return checkedPreview(await request<KnowledgePreview>(path('preview', key), { signal }), key); },
    async beginUpload(data, signal) {
      return checkedTicket(await request<KnowledgeUploadTicket>(path('upload'), { method: 'POST', ...jsonBody(data), signal }), data);
    },
    async complete(uploadId, signal) {
      return checkedCompletion(await request('/r2/library' + queryString({ action: 'complete', ticket: uploadId }), { method: 'POST', signal }), uploadId);
    },
    async download(key, signal) { return checkedDownload(await request(path('download', key), { signal }), key); },
    async createFolder(parentPrefix, folderName, signal) {
      const value = await request<{ prefix: string }>('/r2/folders', { method: 'POST', ...jsonBody({ space: 'knowledge', parent: parentPrefix, name: folderName }), signal });
      return checkedFolder({ prefix: value.prefix, name: folderName }, parentPrefix, folderName);
    },
    async deleteObject(key, signal) {
      const object = checkedObject(await request<KnowledgeObject>(path('object', key), { signal }), key);
      await request(path('file', key), { method: 'DELETE', headers: { 'If-Match': object.etag }, signal });
    },
  };
}
export const knowledgeApi = createKnowledgeApi();

export async function saveR2Text(key: string, content: string, expectedEtag: string): Promise<KnowledgeObject> {
  return checkedObject(await libraryRequest('/r2/library' + queryString({ action: 'content', key }), {
    method: 'PUT', ...jsonBody({ content, expectedEtag }),
  }), key);
}
export async function changeR2Folder(prefix: string, name?: string): Promise<void> {
  await libraryRequest('/r2/folders', { method: name === undefined ? 'DELETE' : 'PATCH', ...jsonBody({ space: 'knowledge', prefix, name }) });
}
export function knowledgeError(error: unknown): string {
  return error instanceof Error && error.message ? error.message : 'Unable to complete this request. Please try again.';
}
export function isAborted(error: unknown): boolean { return error instanceof Error && error.name === 'AbortError'; }
