import assert from 'node:assert/strict';
import test from 'node:test';
import { AdminIdentityError, readAdminIdentity } from '../features/admin-auth/admin-identity';
import { AdminLoginError, requestAdminLogin } from '../features/admin-auth/admin-login';
import { adminReturnPath } from '../features/admin-auth/redirect';
import { adminLandingPath } from '../features/admin-auth/landing';
import { adminNavigation, isNavItemActive, routePermissions } from '../features/admin/navigation';
import { AdminApiError, createAdminApi } from '../features/admin/api';

const user = { account_id: '1', username: 'Admin', email: 'admin@example.com', role: 'ADMIN' };
function mockApi(responses: Response[], calls: string[]): typeof fetch {
  return async (input, options) => {
    calls.push(String(input));
    assert.equal(options?.credentials, 'omit');
    const response = responses.shift();
    assert.ok(response, 'Unexpected extra API request');
    return response;
  };
}

test('legacy Admin identity works only when /admin/me is absent', async () => {
  const calls: string[] = [];
  const identity = await readAdminIdentity('token', { baseUrl: 'https://api.example/api',
    fetchImpl: mockApi([new Response(null, { status: 404 }), Response.json(user)], calls) });
  assert.equal(identity.legacy, true);
  assert.deepEqual(calls, ['https://api.example/api/admin/me', 'https://api.example/api/auth/me']);
  for (const status of [401, 403, 503]) {
    const deniedCalls: string[] = [];
    await assert.rejects(readAdminIdentity('token', { fetchImpl: mockApi([new Response(null, { status })], deniedCalls) }),
      (error: unknown) => error instanceof AdminIdentityError && error.status === status);
    assert.equal(deniedCalls.length, 1);
  }
});

test('explicit grants govern modern Admin access even when role names differ', async () => {
  const identity = await readAdminIdentity('token', { fetchImpl: mockApi([
    Response.json({ ...user, role: 'KNOWLEDGE_MANAGER', permissions: ['admin.access', 'knowledge.read', 'storage.read'] }),
  ], []) });
  assert.equal(identity.legacy, false);
  assert.equal(adminLandingPath(identity.user), '/admin/documents');
  await assert.rejects(readAdminIdentity('token', { fetchImpl: mockApi([
    Response.json({ ...user, permissions: [] }),
  ], []) }), (error: unknown) => error instanceof AdminIdentityError && error.status === 403);
});

test('Admin login fallback verifies the returned identity and rejects public accounts', async () => {
  const calls: string[] = [];
  const result = await requestAdminLogin(user.email, 'test-password', mockApi([
    new Response(null, { status: 404 }), Response.json({ access_token: 'token' }),
    new Response(null, { status: 404 }), Response.json(user),
  ], calls));
  assert.equal(result.user.role, 'ADMIN');
  assert.ok(calls[0].endsWith('/admin/login'));
  assert.ok(calls[1].endsWith('/auth/login'));
  await assert.rejects(requestAdminLogin('user@example.com', 'test-password', mockApi([
    Response.json({ access_token: 'token' }), new Response(null, { status: 404 }),
    Response.json({ ...user, role: 'USER' }),
  ], [])), (error: unknown) => error instanceof AdminLoginError && error.reason === 'forbidden');
});

test('Admin navigation and return paths keep the workspace on its intended routes', () => {
  for (const path of [null, '/', '//evil.example', '/administrator', '/admin/login', '/admin/../', '/admin\\evil']) {
    assert.equal(adminReturnPath(path), '/admin');
  }
  assert.equal(adminReturnPath('/admin/members?status=active'), '/admin/members?status=active');
  assert.deepEqual(routePermissions('/admin/audit-log'), ['audit.read']);
  const tours = adminNavigation.find(item => item.href === '/admin/heritages');
  assert.ok(tours);
  assert.equal(isNavItemActive(tours, '/admin/studio/42'), true);
  assert.equal(isNavItemActive(tours, '/admin/members'), false);
});

test('Admin mutations preserve errors and do not retry or erase the login session', async () => {
  let requests = 0;
  let unauthorized = 0;
  const api = createAdminApi({ baseUrl: 'https://api.example/api', getToken: () => 'token',
    onUnauthorized: () => { unauthorized += 1; }, fetchImpl: async (_url, options) => {
      requests += 1;
      assert.equal(new Headers(options?.headers).get('Authorization'), 'Bearer token');
      return Response.json({ detail: 'Not permitted' }, { status: 403 });
    } });
  await assert.rejects(api('/roles/2', { method: 'PUT', body: '{}' }),
    (error: unknown) => error instanceof AdminApiError && error.status === 403);
  assert.equal(requests, 1);
  assert.equal(unauthorized, 0);
});

test('missing Members endpoints report the deployment gap without switching databases', async () => {
  const calls: string[] = [];
  const api = createAdminApi({ baseUrl: 'https://api.example/api', getToken: () => 'token',
    fetchImpl: async input => {
      calls.push(String(input));
      return Response.json({ detail: 'Not Found' }, { status: 404 });
    } });
  for (const path of ['/members?limit=200', '/members/roles']) {
    await assert.rejects(api(path), (error: unknown) => error instanceof AdminApiError
      && error.status === 404 && error.message.includes('No local or sample accounts'));
  }
  assert.deepEqual(calls, ['https://api.example/api/admin/members?limit=200', 'https://api.example/api/admin/members/roles']);
});
