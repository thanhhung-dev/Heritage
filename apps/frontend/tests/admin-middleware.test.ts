import assert from 'node:assert/strict';
import test from 'node:test';
import { NextRequest } from 'next/server';
import { middleware } from '../middleware';
import { ADMIN_SESSION_COOKIE } from '../features/admin-auth/admin-gate';

test('Admin middleware verifies sessions when Edge Runtime has no AbortSignal.any', async () => {
  const originalAny = Object.getOwnPropertyDescriptor(AbortSignal, 'any');
  const originalFetch = globalThis.fetch;
  Object.defineProperty(AbortSignal, 'any', { value: undefined, configurable: true });
  const user = { account_id: '1', username: 'Admin', email: 'admin@example.com', role: 'ADMIN' };
  const cases = [
    { path: '/admin', responses: [new Response(null, { status: 404 }), Response.json(user)], destination: null },
    { path: '/admin', responses: [Response.json({ ...user, permissions: ['admin.access', 'dashboard.read'] })], destination: null },
    { path: '/admin/login', responses: [Response.json({ ...user, permissions: ['admin.access'] })], destination: '/admin' },
    { path: '/admin', responses: [new Response(null, { status: 403 })], destination: '/admin/login?error=forbidden' },
    { path: '/admin', responses: [new Response(null, { status: 503 })], destination: '/admin/login?error=unavailable' },
  ];
  try {
    for (const scenario of cases) {
      const responses = [...scenario.responses];
      globalThis.fetch = async (_url, init) => {
        assert.equal(new Headers(init?.headers).get('Authorization'), 'Bearer verified-token');
        assert.ok(init?.signal);
        const response = responses.shift();
        assert.ok(response, 'Unexpected extra verification request');
        return response;
      };
      const response = await middleware(new NextRequest(`http://localhost:3000${scenario.path}`, {
        headers: { cookie: `${ADMIN_SESSION_COOKIE}=verified-token` },
      }));
      if (scenario.destination) {
        assert.equal(response.headers.get('location'), `http://localhost:3000${scenario.destination}`);
      } else {
        assert.equal(response.headers.get('location'), null, 'Verified Admin must reach dashboard');
        assert.equal(response.headers.get('x-middleware-next'), '1');
      }
      assert.equal(responses.length, 0);
    }
  } finally {
    globalThis.fetch = originalFetch;
    if (originalAny) Object.defineProperty(AbortSignal, 'any', originalAny);
    else Reflect.deleteProperty(AbortSignal, 'any');
  }
});
