import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { createR2LibraryHandler, readLibraryTicket, signLibraryTicket, withR2Objects, type ObjectStore } from '../server/r2-library';
import { GetObjectCommand, type S3Client } from '@aws-sdk/client-s3';
import type { KnowledgeObject, KnowledgeUploadTicket } from '../features/knowledge/types';

const admin = { user: { account_id: '1', username: 'Admin', email: 'admin@example.com', role: 'ADMIN' }, legacy: true };
const key = 'qa-library/Di sản Huế.md';
const statusError = (status: number) => Object.assign(new Error('Sensitive storage failure'), { $metadata: { httpStatusCode: status } });
function fixture(options: Partial<Parameters<typeof createR2LibraryHandler>[0]> = {}) {
  const objects = new Map<string, { object: KnowledgeObject; body: Uint8Array }>();
  const store: ObjectStore = { bucket: 'knowledge-heritage',
    async head(key) { const found = objects.get(key); if (!found) throw statusError(404); return structuredClone(found.object); },
    async read(key, etag) { const found = objects.get(key); if (found?.object.etag !== etag) throw statusError(412); return new ReadableStream({ start(controller) { controller.enqueue(found.body); controller.close(); } }); },
    async put(key, body, type, metadata, etag) {
      const previous = objects.get(key);
      if (etag ? previous?.object.etag !== etag : previous !== undefined) throw statusError(412);
      const object = { bucket: store.bucket, key, name: key.slice(key.lastIndexOf('/') + 1), size: body.byteLength,
        contentType: type, etag: '"' + createHash('md5').update(body).digest('hex') + '"', lastModified: new Date().toISOString(), metadata };
      objects.set(key, { object, body });
    },
    async remove(key) { objects.delete(key); },
  };
  const handler = createR2LibraryHandler({ verify: async () => admin, execute: async (_signal, action) => action(store),
    registered: async () => null, secret: () => 'test-only-server-secret', now: () => 1000, ...options });
  const request = (action: string, { method = 'GET', data, ticket, token = 'admin-token', fileKey = key, headers = {} }:
    { method?: string; data?: unknown; ticket?: string; token?: string; fileKey?: string; headers?: Record<string, string> } = {}) => handler(new Request(
      'http://localhost/api/admin/r2/library?' + new URLSearchParams({ action, ...(ticket ? { ticket } : { key: fileKey }) }),
      { method, headers: { ...(token ? { Authorization: 'Bearer ' + token } : {}), ...(typeof data === 'object' && !(data instanceof Uint8Array) ? { 'Content-Type': 'application/json' } : {}), ...headers },
        ...(data === undefined ? {} : { body: data instanceof Uint8Array ? new Uint8Array(data).buffer : typeof data === 'string' ? data : JSON.stringify(data) }) }));
  async function begin(name = 'Di sản Huế.md', size = 5, expectedEtag?: string) {
    const result = await request('upload', { method: 'POST', data: { folder: 'qa-library/', filename: name, size, contentType: 'text/markdown', expectedEtag } });
    assert.equal(result.status, 201); return await result.json() as KnowledgeUploadTicket;
  }
  async function upload(content = 'first') {
    const ticket = await begin('Di sản Huế.md', new TextEncoder().encode(content).length);
    const result = await request('transfer', { method: 'PUT', ticket: ticket.uploadId, data: content, headers: { 'Content-Type': 'text/markdown' } });
    assert.equal(result.status, 200); return ticket;
  }
  return { objects, store, request, begin, upload };
}

test('real-file workflow preserves Unicode key, verifies upload, previews text and downloads as attachment', async () => {
  const { request, upload, objects } = fixture(); const content = '# Di sản Việt Nam';
  const ticket = await upload(content);
  assert.equal(ticket.objectKey, key);
  const complete = await request('complete', { method: 'POST', ticket: ticket.uploadId });
  assert.equal(complete.status, 200); assert.equal((await complete.json()).object.size, Buffer.byteLength(content));
  const preview = await request('preview'); assert.equal(preview.status, 200); assert.equal((await preview.json()).content, content);
  const download = await (await request('download')).json();
  const signed = new URL(download.downloadUrl, 'http://localhost').searchParams.get('ticket')!;
  const file = await request('fetch', { ticket: signed, token: '' });
  assert.equal(await file.text(), content); assert.match(file.headers.get('content-disposition')!, /^attachment;/);
  assert.equal(file.headers.get('cache-control'), 'private, no-store'); assert.equal(objects.size, 1);
});

test('upload requires verified permissions before storage access', async () => {
  let accessed = false;
  const { request } = fixture({ verify: async () => ({ ...admin, legacy: false, user: { ...admin.user, permissions: ['admin.access', 'knowledge.read', 'storage.read'] } }),
    execute: async () => { accessed = true; throw Error('must not run'); } });
  assert.equal((await request('object', { token: '' })).status, 401);
  assert.equal((await request('upload', { method: 'POST', data: {} })).status, 403); assert.equal(accessed, false);
});

test('new uploads never overwrite existing keys; retry acknowledges only identical uploaded bytes', async () => {
  const { request, upload, objects } = fixture(); const ticket = await upload();
  assert.equal((await request('upload', { method: 'POST', data: { folder: 'qa-library/', filename: 'Di sản Huế.md', size: 5, contentType: 'text/markdown' } })).status, 409);
  assert.equal((await request('transfer', { method: 'PUT', ticket: ticket.uploadId, data: 'first', headers: { 'Content-Type': 'text/markdown' } })).status, 200);
  assert.equal((await request('transfer', { method: 'PUT', ticket: ticket.uploadId, data: 'other', headers: { 'Content-Type': 'text/markdown' } })).status, 409);
  assert.equal(new TextDecoder().decode(objects.get(key)!.body), 'first');
});

test('unregistered content can be edited; stale ETag keeps newer content and metadata', async () => {
  const { request, upload, objects } = fixture(); await upload(); const etag = objects.get(key)!.object.etag;
  assert.equal((await request('content', { method: 'PUT', data: { content: 'updated source', expectedEtag: etag } })).status, 200);
  const stale = await request('content', { method: 'PUT', data: { content: 'lost update', expectedEtag: etag } });
  assert.equal(stale.status, 409); assert.equal(new TextDecoder().decode(objects.get(key)!.body), 'updated source');
});

test('unregistered file replacement keeps its original path and checks concurrent changes', async () => {
  const { request, upload, begin, objects } = fixture(); await upload(); const etag = objects.get(key)!.object.etag;
  const ticket = await begin('Di sản Huế.md', 6, etag);
  assert.equal((await request('transfer', { method: 'PUT', ticket: ticket.uploadId, data: 'second', headers: { 'Content-Type': 'text/markdown' } })).status, 200);
  assert.equal((await request('complete', { method: 'POST', ticket: ticket.uploadId })).status, 200);
  assert.equal(new TextDecoder().decode(objects.get(key)!.body), 'second'); assert.equal(objects.size, 1);
});

test('registered documents cannot bypass revision or backend deletion protections', async () => {
  let delegated = '';
  const { request, upload, objects } = fixture({ registered: async () => ({ id: 'real-doc' }), deleteRegistered: async (_token, id) => { delegated = id; throw statusError(409); } });
  await upload(); const etag = objects.get(key)!.object.etag;
  assert.equal((await request('content', { method: 'PUT', data: { content: 'bypass', expectedEtag: etag } })).status, 409);
  assert.equal((await request('file', { method: 'DELETE', headers: { 'If-Match': etag } })).status, 409);
  assert.equal(delegated, 'real-doc'); assert.equal(objects.size, 1);
});

test('file delete checks ETag, removes only selected object and never accepts a folder', async () => {
  const { request, upload, objects, store } = fixture(); await upload();
  await store.put('qa-library/other.md', new TextEncoder().encode('keep'), 'text/markdown', {});
  assert.equal((await request('file', { method: 'DELETE', headers: { 'If-Match': '"old"' } })).status, 409);
  assert.equal((await request('file', { method: 'DELETE', headers: { 'If-Match': objects.get(key)!.object.etag } })).status, 200);
  assert.equal(objects.has(key), false); assert.equal(objects.has('qa-library/other.md'), true);
  assert.equal((await request('file', { method: 'DELETE', fileKey: 'qa-library/' })).status, 400);
});

test('tickets are signed, expiring, bound to actor and bucket, and cannot be used as another operation', async () => {
  const { request, begin } = fixture(); const ticket = await begin();
  assert.equal((await request('complete', { method: 'POST', ticket: ticket.uploadId + 'tampered' })).status, 403);
  assert.throws(() => readLibraryTicket(ticket.uploadId, 'test-only-server-secret', 1601));
  const value = readLibraryTicket(ticket.uploadId, 'test-only-server-secret', 1000);
  for (const changed of [{ actor: 'another' }, { bucket: 'heritage' }, { kind: 'download' as const }]) {
    const signed = signLibraryTicket({ ...value, ...changed }, 'test-only-server-secret');
    assert.equal((await request('complete', { method: 'POST', ticket: signed })).status, 403);
  }
  assert.equal((await request('fetch', { ticket: ticket.uploadId, token: '' })).status, 403);
});

test('invalid paths, upload sizes, forged MIME and excessive text are rejected without writes', async () => {
  const { request, objects } = fixture();
  for (const folder of ['../', '/outside/', 'folder/../', 'bad\\/']) {
    assert.equal((await request('upload', { method: 'POST', data: { folder, filename: 'source.md', contentType: 'text/markdown', size: 3 } })).status, 400);
  }
  for (const size of [0, -1, 1.5, 26 * 1024 * 1024]) {
    assert.equal((await request('upload', { method: 'POST', data: { folder: '', filename: 'source.md', contentType: 'text/markdown', size } })).status, 422);
  }
  assert.equal((await request('upload', { method: 'POST', data: { folder: '', filename: 'source.md', contentType: 'text/html', size: 3 } })).status, 422);
  assert.equal(objects.size, 0);
});

test('upload verification refuses missing, truncated and incorrectly typed content', async () => {
  const { request, begin } = fixture(); const ticket = await begin();
  assert.equal((await request('complete', { method: 'POST', ticket: ticket.uploadId })).status, 404);
  assert.equal((await request('transfer', { method: 'PUT', ticket: ticket.uploadId, data: 'small', headers: { 'Content-Type': 'text/html' } })).status, 400);
  assert.equal((await request('transfer', { method: 'PUT', ticket: ticket.uploadId, data: 'xx', headers: { 'Content-Type': 'text/markdown' } })).status, 400);
  assert.equal((await request('transfer', { method: 'PUT', ticket: ticket.uploadId, data: 'too long', headers: { 'Content-Type': 'text/markdown' } })).status, 413);
});

test('binary and oversized previews return clear errors instead of fabricated content', async () => {
  const { request, store } = fixture();
  await store.put('qa-library/source.pdf', new Uint8Array([1, 2, 3]), 'application/pdf', {});
  assert.equal((await request('preview', { fileKey: 'qa-library/source.pdf' })).status, 415);
  await store.put(key, new Uint8Array(128 * 1024 + 1), 'text/markdown', {});
  assert.equal((await request('preview')).status, 413);
});

test('storage failures do not expose credentials or become sample documents', async () => {
  const { request } = fixture({ execute: async () => { throw Error('SECRET_CREDENTIAL'); } });
  const result = await request('object'); assert.equal(result.status, 503);
  assert.doesNotMatch(await result.text(), /SECRET_CREDENTIAL|demo|vietnam\//);
});

test('parallel object requests and streamed downloads never destroy the shared R2 client', async () => {
  let destroyed = false;
  const client = {
    destroy() { destroyed = true; },
    async send(command: unknown) {
      assert.equal(destroyed, false, 'A previous request must not tear down another upload or download');
      if (command instanceof GetObjectCommand) return { Body: { transformToWebStream: () => new ReadableStream<Uint8Array>({
        pull(controller) { assert.equal(destroyed, false); controller.enqueue(new TextEncoder().encode('source')); controller.close(); },
      }) } };
      return { ETag: '"etag"', LastModified: new Date(), ContentLength: 6 };
    },
  } as unknown as S3Client;
  const signal = new AbortController().signal, storage = { client, bucket: 'knowledge-heritage' };
  const download = await withR2Objects(signal, async store => new Response(await store.read('source.md', '"etag"'), {
    headers: { 'Content-Disposition': 'attachment' },
  }), storage);
  await Promise.all([withR2Objects(signal, store => store.head('a.md'), storage), withR2Objects(signal, store => store.head('b.md'), storage)]);
  assert.equal(await download.text(), 'source'); assert.equal(destroyed, false);
  await assert.rejects(() => withR2Objects(signal, async () => { throw Error('request failed'); }, storage), /request failed/);
  assert.equal(destroyed, false, 'A failed request must leave the shared client usable');
});
