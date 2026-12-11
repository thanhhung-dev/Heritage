import assert from 'node:assert/strict';
import test from 'node:test';
import { AdminIdentityError } from '../features/admin-auth/admin-identity';
import { createR2BrowserHandler, mapR2Listing } from '../server/r2-browser';
import type { R2BrowserPage } from '../features/knowledge/r2-browser-types';

const page: R2BrowserPage = { bucket: 'knowledge-heritage', prefix: '', folders: [{ name: 'knowledge', prefix: 'knowledge/' }], files: [], nextCursor: null };
const admin = { user: { account_id: '1', username: 'Admin', email: 'admin@example.com', role: 'ADMIN', permissions: ['admin.access', 'knowledge.read', 'storage.read', 'heritage.read'] }, legacy: false };
const request = (query = '', token = 'verified-token') => new Request('http://localhost/api/admin/r2/entries' + query, {
  headers: token ? { Authorization: `Bearer ${token}` } : {},
});

test('R2 listing uses immediate child folders, original metadata and pagination', () => {
  const result = mapR2Listing({
    CommonPrefixes: [{ Prefix: 'knowledge/curated/' }, { Prefix: 'knowledge/processed/' }],
    Contents: [{ Key: 'knowledge/', Size: 0 }, { Key: 'knowledge/notes.md', Size: 1234, LastModified: new Date('2026-12-01T00:00:00Z') }],
    IsTruncated: true, NextContinuationToken: 'next-page',
  }, 'knowledge-heritage', 'knowledge/');
  assert.deepEqual(result.folders.map(folder => folder.name), ['curated', 'processed']);
  assert.deepEqual(result.files, [{ name: 'notes.md', key: 'knowledge/notes.md', size: 1234, updatedAt: '2026-12-01T00:00:00.000Z' }]);
  assert.equal(result.nextCursor, 'next-page');
});

test('R2 endpoint requires a verified Admin and storage.read before accessing any objects', async () => {
  let listings = 0;
  const list = async () => { listings += 1; return page; };
  const handler = createR2BrowserHandler({ verify: async () => admin, list });
  assert.equal((await handler(request('', ''))).status, 401);
  const forbidden = createR2BrowserHandler({ verify: async () => ({ ...admin, user: { ...admin.user, permissions: ['admin.access'] } }), list });
  assert.equal((await forbidden(request())).status, 403);
  for (const status of [401, 403, 503]) {
    const denied = createR2BrowserHandler({ verify: async () => { throw new AdminIdentityError(status); }, list });
    assert.equal((await denied(request())).status, status);
  }
  assert.equal(listings, 0);
});

test('R2 endpoint reads root and exact Unicode prefixes without accepting a caller-selected bucket', async () => {
  let observed: [string, string | undefined] | null = null;
  const handler = createR2BrowserHandler({ verify: async token => { assert.equal(token, 'verified-token'); return admin; },
    list: async (prefix, cursor) => { observed = [prefix, cursor]; return { ...page, prefix }; } });
  const root = await handler(request('?bucket=unrelated-bucket'));
  assert.equal(root.status, 200);
  assert.equal((await root.json()).bucket, 'knowledge-heritage');
  assert.equal(root.headers.get('cache-control'), 'private, no-store');
  const query = new URLSearchParams({ prefix: 'knowledge/Di sản Huế/', cursor: 'opaque+cursor/=' });
  assert.equal((await handler(request('?' + query))).status, 200);
  assert.deepEqual(observed, ['knowledge/Di sản Huế/', 'opaque+cursor/=']);
});

test('R2 failures are shown as errors instead of demo folders or credential details', async () => {
  const handler = createR2BrowserHandler({ verify: async () => admin,
    list: async () => { throw new Error('Sensitive upstream credential detail'); } });
  assert.equal((await handler(request('?prefix=missing-slash'))).status, 400);
  const result = await handler(request());
  assert.equal(result.status, 503);
  assert.doesNotMatch(await result.text(), /Sensitive upstream|vietnam\/|central/);
});

test('R2 listing selects only the fixed knowledge or heritage workspace and enforces its read grant', async () => {
  let selectedSpace = '';
  const handler = createR2BrowserHandler({ verify: async () => admin, list: async (_prefix, _cursor, _signal, space) => {
    selectedSpace = space; return { ...page, bucket: space === 'heritage' ? 'heritage' : 'knowledge-heritage' };
  } });
  assert.equal((await (await handler(request('?space=heritage'))).json()).bucket, 'heritage');
  assert.equal(selectedSpace, 'heritage');
  assert.equal((await handler(request('?space=arbitrary-bucket'))).status, 400);
  const denied = createR2BrowserHandler({ verify: async () => ({ ...admin, user: { ...admin.user, permissions: ['admin.access','knowledge.read','storage.read'] } }) });
  assert.equal((await denied(request('?space=heritage'))).status, 403);
});
