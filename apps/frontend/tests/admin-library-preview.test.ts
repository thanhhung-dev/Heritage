import assert from 'node:assert/strict';
import test from 'node:test';
import { createKnowledgeApi, knowledgeApi } from '../services/knowledge.service';
import { downloadKnowledgeFile } from '../features/knowledge/knowledge-actions';
import { createAdminApi } from '../features/admin/api';
import { readKnowledgePage } from '../features/knowledge/folder-state';
import { checkedDownload, checkedTicket } from '../features/knowledge/response-policy';

test('main library reads the complete knowledge bucket through the authenticated same-origin channel', async () => {
  const observed: string[] = [];
  const request = createAdminApi({ baseUrl: '/api', getToken: () => 'admin-token', fetchImpl: async (input, init) => {
    const url = new URL(String(input), 'http://localhost'); observed.push(url.pathname);
    assert.equal(new Headers(init?.headers).get('Authorization'), 'Bearer admin-token');
    assert.equal(url.searchParams.get('space'), 'knowledge');
    const prefix = url.searchParams.get('prefix') ?? '';
    return Response.json({ bucket: 'knowledge-heritage', prefix,
      folders: prefix ? [] : ['curated', 'knowledge', 'qa-library', 'tour-context'].map(name => ({ name, prefix: name + '/' })),
      files: prefix ? [{ key: prefix + 'source.md', name: 'source.md', size: 9, updatedAt: '2026-12-03T00:00:00Z' }] : [], nextCursor: null });
  } });
  const api = createKnowledgeApi(request), root = await readKnowledgePage(api);
  assert.equal(root.prefix, ''); assert.equal(root.bucket, 'knowledge-heritage'); assert.equal(root.preview, undefined);
  assert.equal(root.folders.length, 4);
  const child = await readKnowledgePage(api, 'knowledge/');
  assert.equal(child.files[0].key, 'knowledge/source.md'); assert.equal(child.files[0].lastModified, '2026-12-03T00:00:00Z');
  assert.deepEqual(observed, ['/api/admin/r2/entries', '/api/admin/r2/entries']);
});

test('API outages and anonymous sessions remain errors and never produce demo folders', async () => {
  const unavailable = createKnowledgeApi(createAdminApi({ baseUrl: '/api', getToken: () => 'token', fetchImpl: async () => Response.json({ detail: 'Storage unavailable' }, { status: 503 }) }));
  await assert.rejects(() => readKnowledgePage(unavailable), /Storage unavailable/);
  const anonymous = createKnowledgeApi(createAdminApi({ getToken: () => null }));
  await assert.rejects(() => readKnowledgePage(anonymous), /sign in/i);
});

test('server tickets cannot redirect Admin bearer tokens to another origin or path', () => {
  const data = { folder: 'knowledge/', filename: 'source.md', contentType: 'text/markdown', size: 9 };
  const ticket = { uploadId: 'opaque.signed', objectKey: 'knowledge/source.md', method: 'PUT' as const, expiresIn: 600,
    sessionExpiresAt: '2026-12-03T00:00:00Z', uploadTransport: 'server' as const, requiredHeaders: { 'Content-Type': 'text/markdown' },
    uploadUrl: '/api/admin/r2/library?action=transfer&ticket=opaque.signed' };
  assert.equal(checkedTicket(ticket, data), ticket);
  for (const uploadUrl of ['https://evil.example/steal', '//evil.example/steal', '/api/admin/members', '/api/admin/r2/library?action=transfer&ticket=other']) {
    assert.throws(() => checkedTicket({ ...ticket, uploadUrl }, data));
  }
  assert.throws(() => checkedTicket({ ...ticket, requiredHeaders: { ...ticket.requiredHeaders, Authorization: 'sensitive' } }, data));
  assert.doesNotThrow(() => checkedDownload({ key: 'source.md', expiresIn: 600, downloadUrl: '/api/admin/r2/library?action=fetch&ticket=opaque.signed' }, 'source.md'));
  assert.throws(() => checkedDownload({ key: 'source.md', expiresIn: 600, downloadUrl: '//evil.example/steal' }, 'source.md'));
});

test('the download button resolves a signed server path before navigating an about:blank popup', async t => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'window');
  let destination = '';
  const popup = { opener: {} as unknown, location: { replace(url: string) { destination = url; } }, close() {} };
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { location: { origin: 'http://localhost:3000' }, open: () => popup } });
  t.mock.method(knowledgeApi, 'download', async () => ({ key: 'source.md', expiresIn: 600, downloadUrl: '/api/admin/r2/library?action=fetch&ticket=opaque.signed' }));
  try {
    await downloadKnowledgeFile('source.md');
    assert.equal(destination, 'http://localhost:3000/api/admin/r2/library?action=fetch&ticket=opaque.signed');
    assert.equal(popup.opener, null);
  } finally { if (previous) Object.defineProperty(globalThis, 'window', previous); else Reflect.deleteProperty(globalThis, 'window'); }
});
