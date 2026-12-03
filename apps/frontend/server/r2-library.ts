import { createHash, createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { DeleteObjectCommand, GetObjectCommand, HeadObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3';
import { ADMIN_API_BASE_URL } from '@/config/api';
import { AdminIdentityError, readAdminIdentity, type AdminIdentity } from '@/features/admin-auth/admin-identity';
import { DEFAULT_UPLOAD_LIMIT, uploadFileType } from '@/features/knowledge/file-policy';
import type { KnowledgeObject, KnowledgeUploadRequest } from '@/features/knowledge/types';
import { r2Storage, storagePermissions, validFolderPrefix } from './r2-storage';

const TEXT_LIMIT = 128 * 1024, TTL = 600;
class LibraryError extends Error { constructor(readonly status: number, message: string) { super(message); } }
export interface ObjectStore {
  bucket: string;
  head(key: string): Promise<KnowledgeObject>;
  read(key: string, etag: string): Promise<ReadableStream<Uint8Array>>;
  put(key: string, body: Uint8Array, type: string, metadata: Record<string, string>, etag?: string): Promise<void>;
  remove(key: string): Promise<void>;
}
/** A download keeps the SDK connection alive until the outgoing body finishes. */
export function releaseAfterResponse(response: Response, release: () => void): Response {
  if (!response.body) { release(); return response; }
  const reader = response.body.getReader(); let released = false;
  const finish = () => { if (!released) { released = true; reader.releaseLock(); release(); } };
  const body = new ReadableStream<Uint8Array>({
    async pull(controller) {
      try { const { done, value } = await reader.read(); if (done) { controller.close(); finish(); } else controller.enqueue(value); }
      catch (error) { controller.error(error); finish(); }
    },
    async cancel(reason) { try { await reader.cancel(reason); } finally { finish(); } },
  });
  return new Response(body, { status: response.status, statusText: response.statusText, headers: response.headers });
}
export async function withR2Objects<T>(signal: AbortSignal, action: (store: ObjectStore) => Promise<T>): Promise<T> {
  const { client, bucket } = r2Storage('knowledge');
  const options = { abortSignal: signal };
  let streaming = false;
  try {
    const result = await action({ bucket,
      async head(key) {
        const value = await client.send(new HeadObjectCommand({ Bucket: bucket, Key: key }), options);
        if (!value.ETag || !value.LastModified || value.ContentLength === undefined) throw new Error('Invalid R2 HEAD');
        return { bucket, key, name: key.slice(key.lastIndexOf('/') + 1), size: value.ContentLength,
          lastModified: value.LastModified.toISOString(), etag: value.ETag,
          contentType: value.ContentType ?? 'application/octet-stream', metadata: value.Metadata ?? {} };
      },
      async read(key, etag) {
        const result = await client.send(new GetObjectCommand({ Bucket: bucket, Key: key, IfMatch: etag }), options);
        if (!result.Body) throw new Error('Missing R2 body');
        return result.Body.transformToWebStream();
      },
      async put(key, body, type, metadata, etag) {
        await client.send(new PutObjectCommand({ Bucket: bucket, Key: key, Body: body, ContentLength: body.byteLength,
          ContentType: type, Metadata: metadata, ...(etag ? { IfMatch: etag } : { IfNoneMatch: '*' }) }), options);
      },
      async remove(key) { await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }), options); },
    });
    if (result instanceof Response && result.body && result.headers.has('content-disposition')) {
      streaming = true;
      return releaseAfterResponse(result, () => client.destroy()) as T;
    }
    return result;
  } finally { if (!streaming) client.destroy(); }
}

function objectKey(value: unknown): string {
  if (typeof value !== 'string' || !value || Buffer.byteLength(value) > 1024 || value.endsWith('/')
    || /[\u0000-\u001f\u007f\\]/.test(value) || !validFolderPrefix(value.slice(0, value.lastIndexOf('/') + 1))
    || ['.', '..'].includes(value.slice(value.lastIndexOf('/') + 1))) throw new LibraryError(400, 'Invalid file key.');
  return value;
}
function expectedEtag(value: unknown): string {
  if (typeof value !== 'string' || !/^"[^"\r\n]{1,256}"$/.test(value)) throw new LibraryError(400, 'Reload the file before changing it.');
  return value;
}
async function boundedBody(body: ReadableStream<Uint8Array> | null, max: number): Promise<Uint8Array> {
  if (!body) throw new LibraryError(400, 'Missing file content.');
  const reader = body.getReader(), chunks: Uint8Array[] = []; let length = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read(); if (done) break;
      length += value.byteLength;
      if (length > max) { await reader.cancel(); throw new LibraryError(413, 'File exceeds the allowed size.'); }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  return Buffer.concat(chunks, length);
}
async function json(request: Request): Promise<Record<string, unknown>> {
  if (!request.headers.get('content-type')?.startsWith('application/json')) throw new LibraryError(400, 'Expected JSON.');
  const text = new TextDecoder('utf-8', { fatal: true }).decode(await boundedBody(request.body, TEXT_LIMIT * 7));
  let value: unknown; try { value = JSON.parse(text); } catch { throw new LibraryError(400, 'Invalid JSON.'); }
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new LibraryError(400, 'Invalid request.');
  return value as Record<string, unknown>;
}
interface Ticket { kind: 'upload' | 'download'; id: string; actor: string; bucket: string; key: string; exp: number;
  size: number; type: string; etag?: string }
export function signLibraryTicket(value: Ticket, secret: string): string {
  const data = Buffer.from(JSON.stringify(value)).toString('base64url');
  return data + '.' + createHmac('sha256', secret).update('knowledge-library-v1.' + data).digest('base64url');
}
export function readLibraryTicket(value: string, secret: string, now: number): Ticket {
  if (value.length > 8192) throw new LibraryError(400, 'Invalid storage ticket.');
  const [data, signature, extra] = value.split('.');
  const expected = createHmac('sha256', secret).update('knowledge-library-v1.' + data).digest();
  const supplied = Buffer.from(signature ?? '', 'base64url');
  if (!data || extra || supplied.length !== expected.length || !timingSafeEqual(expected, supplied)) throw new LibraryError(403, 'Invalid storage ticket.');
  let ticket: Ticket; try { ticket = JSON.parse(Buffer.from(data, 'base64url').toString()); } catch { throw new LibraryError(400, 'Invalid storage ticket.'); }
  if (!ticket || !['upload', 'download'].includes(ticket.kind) || typeof ticket.id !== 'string' || typeof ticket.actor !== 'string'
    || typeof ticket.bucket !== 'string' || typeof ticket.type !== 'string' || !Number.isSafeInteger(ticket.size) || ticket.size < 0
    || !Number.isSafeInteger(ticket.exp) || ticket.exp <= now || ticket.exp > now + TTL) throw new LibraryError(410, 'Storage ticket expired. Start again.');
  objectKey(ticket.key);
  return ticket;
}
function storageStatus(error: unknown): number | undefined {
  if (error && typeof error === 'object' && '$metadata' in error) return (error.$metadata as { httpStatusCode?: number })?.httpStatusCode;
}
async function existing(store: ObjectStore, key: string) {
  try { return await store.head(key); } catch (error) { if (storageStatus(error) === 404) return null; throw error; }
}

/** Keep the database/RAG deletion and revision rules for registered sources. No anonymous mutation fallback. */
export async function registeredSource(token: string, key: string, bucket: string, signal: AbortSignal): Promise<{ id: string } | null> {
  let cursor: string | null = null;
  const seen = new Set<string>();
  do {
    const query: URLSearchParams = new URLSearchParams({ limit: '200', ...(cursor ? { cursor } : {}) });
    const response: Response = await fetch(`${ADMIN_API_BASE_URL.replace(/\/+$/, '')}/admin/documents?${query}`, {
      headers: { Authorization: `Bearer ${token}` }, cache: 'no-store', redirect: 'error',
      signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]),
    });
    if (!response.ok) throw new LibraryError(response.status === 401 || response.status === 403 ? response.status : 503,
      'Cannot check registered document protection. Restore the document API before changing existing files.');
    const page: { items: { id: string; bucket: string; object_key: string }[]; next_cursor: string | null } = await response.json();
    if (!Array.isArray(page.items) || !(page.next_cursor === null || typeof page.next_cursor === 'string')) throw new LibraryError(502, 'Invalid registered document listing.');
    const doc = page.items.find((item: { object_key?: string; bucket?: string }) => item.object_key === key && item.bucket === bucket);
    if (doc) { if (typeof doc.id !== 'string') throw new LibraryError(502, 'Invalid document identity.'); return { id: doc.id }; }
    cursor = page.next_cursor;
    if (cursor) { if (seen.has(cursor) || seen.size >= 100) throw new LibraryError(502, 'Registered document pagination did not finish.'); seen.add(cursor); }
  } while (cursor);
  return null;
}

export function createR2LibraryHandler({ verify = readAdminIdentity, execute = withR2Objects,
  secret = () => process.env.R2_SECRET_ACCESS_KEY ?? '', now = () => Math.floor(Date.now() / 1000),
  registered = registeredSource, deleteRegistered = async (token: string, id: string, signal: AbortSignal) => {
    const response = await fetch(`${ADMIN_API_BASE_URL.replace(/\/+$/, '')}/admin/documents/${encodeURIComponent(id)}`, {
      method: 'DELETE', headers: { Authorization: `Bearer ${token}` }, cache: 'no-store', redirect: 'error',
      signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]),
    });
    if (!response.ok && response.status !== 404) {
      const value = await response.json().catch(() => null);
      throw new LibraryError(response.status, typeof value?.detail === 'string' ? value.detail : 'The document backend refused deletion.');
    }
  } }: { verify?: (token: string) => Promise<AdminIdentity>; execute?: typeof withR2Objects; secret?: () => string; now?: () => number;
    registered?: typeof registeredSource; deleteRegistered?: (token: string, id: string, signal: AbortSignal) => Promise<void> } = {}) {
  return async function handle(request: Request): Promise<Response> {
    const headers = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' };
    const respond = (body: unknown, status = 200) => Response.json(body, { status, headers });
    try {
      const query = new URL(request.url).searchParams, action = query.get('action') ?? 'object';
      if (!['object', 'preview', 'download', 'fetch', 'upload', 'transfer', 'complete', 'content', 'file'].includes(action)) throw new LibraryError(400, 'Unknown library action.');
      const method = ['upload', 'complete'].includes(action) ? 'POST' : action === 'transfer' || action === 'content' ? 'PUT' : action === 'file' ? 'DELETE' : 'GET';
      if (request.method !== method) throw new LibraryError(405, 'Unsupported library method.');
      const signingKey = secret(); if (!signingKey) throw new LibraryError(503, 'R2 server configuration is missing.');
      let token = '', identity: AdminIdentity | undefined;
      if (action !== 'fetch') {
        token = /^Bearer\s+(\S+)$/i.exec(request.headers.get('authorization') ?? '')?.[1] ?? '';
        if (!token) throw new LibraryError(401, 'Please sign in to use the document library.');
        identity = await verify(token);
        const write = ['upload', 'transfer', 'complete', 'content', 'file'].includes(action);
        const permissions = [...storagePermissions('knowledge', write), ...(write ? [action === 'file' ? 'knowledge.delete' : 'knowledge.upload'] : []),
          ...(action === 'content' ? ['knowledge.update'] : [])];
        if (!identity.legacy && !permissions.every(permission => identity?.user.permissions?.includes(permission))) throw new LibraryError(403, 'You do not have permission for this library action.');
      }
      return await execute(request.signal, async store => {
        if (['transfer', 'complete', 'fetch'].includes(action)) {
          const signed = query.get('ticket') ?? '', ticket = readLibraryTicket(signed, signingKey, now());
          if (ticket.bucket !== store.bucket || ticket.kind !== (action === 'fetch' ? 'download' : 'upload')
            || (identity && ticket.actor !== identity.user.account_id)) throw new LibraryError(403, 'This ticket belongs to another storage session.');
          if (action === 'fetch') {
            const object = await store.head(ticket.key);
            if (object.etag !== ticket.etag) throw new LibraryError(409, 'The file changed. Request a new download.');
            return new Response(await store.read(ticket.key, object.etag), { headers: { ...headers,
              'Content-Type': 'application/octet-stream', 'Content-Length': String(object.size),
              'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(object.name).replace(/['()*]/g, c => '%' + c.charCodeAt(0).toString(16))}` } });
          }
          if (action === 'transfer') {
            if (request.headers.get('content-type') !== ticket.type) throw new LibraryError(400, 'Upload content type does not match its ticket.');
            const body = await boundedBody(request.body, ticket.size);
            if (body.byteLength !== ticket.size) throw new LibraryError(400, 'Upload size does not match its ticket.');
            const digest = createHash('sha256').update(body).digest('hex');
            const previous = await existing(store, ticket.key);
            if (previous?.metadata['library-upload-id'] === ticket.id && previous.size === ticket.size
              && previous.metadata['library-sha256'] === digest) return respond({ stored: true });
            if (ticket.etag) {
              if (await registered(token, ticket.key, store.bucket, request.signal)) throw new LibraryError(409, 'Registered documents must use the versioned document editor.');
              if (previous?.etag !== ticket.etag) throw new LibraryError(409, 'This file changed. Reload before replacing it.');
            }
            await store.put(ticket.key, body, ticket.type, { ...(previous?.metadata ?? {}), 'library-upload-id': ticket.id, 'library-sha256': digest }, ticket.etag);
            return respond({ stored: true });
          }
          const object = await store.head(ticket.key);
          if (object.metadata['library-upload-id'] !== ticket.id || object.size !== ticket.size || object.contentType !== ticket.type) throw new LibraryError(409, 'The uploaded file is not complete. Retry the upload.');
          return respond({ uploadId: signed, status: 'stored', object });
        }
        if (action === 'upload') {
          const data = await json(request) as unknown as KnowledgeUploadRequest & { expectedEtag?: string };
          if (!validFolderPrefix(data.folder) || typeof data.filename !== 'string') throw new LibraryError(400, 'Invalid upload folder or filename.');
          let type: string;
          try { type = uploadFileType({ name: data.filename, size: data.size } as File); } catch (error) { throw new LibraryError(422, error instanceof Error ? error.message : 'Invalid file.'); }
          if (!Number.isSafeInteger(data.size) || data.size > DEFAULT_UPLOAD_LIMIT || type !== data.contentType) throw new LibraryError(422, 'Invalid upload size or content type.');
          const key = objectKey(data.folder + data.filename), previous = await existing(store, key);
          const etag = data.expectedEtag === undefined ? undefined : expectedEtag(data.expectedEtag);
          if (etag) {
            if (previous?.etag !== etag) throw new LibraryError(409, 'This file changed. Reload before replacing it.');
            if (await registered(token, key, store.bucket, request.signal)) throw new LibraryError(409, 'Registered documents must use the versioned document editor.');
          } else if (previous) throw new LibraryError(409, 'A file with this name already exists. Open it and choose Replace file, or rename your upload.');
          const ticket: Ticket = { kind: 'upload', actor: identity!.user.account_id, bucket: store.bucket, key,
            id: randomUUID(), exp: now() + TTL, size: data.size, type, ...(etag ? { etag } : {}) };
          const signed = signLibraryTicket(ticket, signingKey);
          return respond({ uploadId: signed, objectKey: key, uploadTransport: 'server', method: 'PUT',
            uploadUrl: '/api/admin/r2/library?' + new URLSearchParams({ action: 'transfer', ticket: signed }),
            requiredHeaders: { 'Content-Type': type }, expiresIn: TTL, sessionExpiresAt: new Date(ticket.exp * 1000).toISOString() }, 201);
        }
        const key = objectKey(query.get('key')), object = await store.head(key);
        if (action === 'object') return respond(object);
        if (action === 'download') {
          const signed = signLibraryTicket({ kind: 'download', actor: identity!.user.account_id, id: randomUUID(),
            bucket: store.bucket, key, exp: now() + TTL, size: object.size, type: object.contentType, etag: object.etag }, signingKey);
          return respond({ key, downloadUrl: '/api/admin/r2/library?' + new URLSearchParams({ action: 'fetch', ticket: signed }), expiresIn: TTL });
        }
        if (action === 'preview') {
          if (!/\.(md|txt|json|html|vtt|csv)$/i.test(object.name)) throw new LibraryError(415, 'Preview is available for text files. Download this file to view it.');
          if (object.size > TEXT_LIMIT) throw new LibraryError(413, 'This source is too large for inline preview. Download it instead.');
          const body = await boundedBody(await store.read(key, object.etag), TEXT_LIMIT);
          let content: string; try { content = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(body); } catch { throw new LibraryError(415, 'This source is not UTF-8 text. Download it instead.'); }
          return respond({ key, content, contentType: 'text/plain; charset=utf-8', size: body.byteLength, etag: object.etag });
        }
        const registeredDoc = await registered(token, key, store.bucket, request.signal);
        if (action === 'file') {
          if (request.headers.get('if-match') !== object.etag) throw new LibraryError(409, 'The file changed. Reload before deleting.');
          if (registeredDoc) await deleteRegistered(token, registeredDoc.id, request.signal);
          else await store.remove(key);
          return respond({ deleted: true });
        }
        if (registeredDoc) throw new LibraryError(409, 'Registered documents must use the versioned document editor.');
        const data = await json(request), etag = expectedEtag(data.expectedEtag);
        if (!/\.(md|txt|json|html)$/i.test(object.name) || typeof data.content !== 'string') throw new LibraryError(422, 'Only text, Markdown, JSON and HTML sources can be edited here.');
        const body = new TextEncoder().encode(data.content);
        if (!body.byteLength || body.byteLength > TEXT_LIMIT) throw new LibraryError(422, 'Text content must be between 1 byte and 128 KiB.');
        const metadata = { ...object.metadata };
        delete metadata['library-upload-id']; delete metadata['library-sha256'];
        await store.put(key, body, object.contentType, metadata, etag);
        return respond(await store.head(key));
      });
    } catch (error) {
      if (error instanceof LibraryError) return respond({ detail: error.message }, error.status);
      if (error instanceof AdminIdentityError) return respond({ detail: 'Unable to verify administrator access.' }, [401, 403].includes(error.status) ? error.status : 503);
      const status = storageStatus(error);
      if (status === 404) return respond({ detail: 'File not found. Refresh the folder.' }, 404);
      if (status === 412 || status === 409) return respond({ detail: 'The file changed or this name already exists. Refresh before continuing.' }, 409);
      return respond({ detail: 'R2 could not complete this request. Check the server bucket configuration and object read/write permissions.' }, 503);
    }
  };
}
