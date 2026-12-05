import assert from 'node:assert/strict';
import test from 'node:test';
import { clearAuth, getAccessToken, getUser, setAuthTokens, updateStoredUser } from '../lib/auth';
import { clearAdminSession, saveAdminSession } from '../features/admin-auth/admin-session';
import { ADMIN_SESSION_COOKIE } from '../features/admin-auth/admin-gate';

function memoryStorage(): Storage {
  const entries = new Map<string, string>();
  return { get length() { return entries.size; }, key: index => [...entries.keys()][index] ?? null,
    getItem: key => entries.get(key) ?? null, setItem: (key, value) => { entries.set(key, value); },
    removeItem: key => { entries.delete(key); }, clear: () => entries.clear() };
}

test('Admin session synchronizes remember preference, middleware cookie, profile and public logout', () => {
  const keys = ['window', 'document', 'localStorage', 'sessionStorage'] as const;
  const original = keys.map(key => Object.getOwnPropertyDescriptor(globalThis, key));
  const local = memoryStorage();
  const session = memoryStorage();
  let cookie = '';
  const documentMock = { get cookie() { return cookie; }, set cookie(value: string) { cookie = value; } };
  const values = [ { dispatchEvent() {}, location: { protocol: 'http:' } }, documentMock, local, session ];
  keys.forEach((key, index) => Object.defineProperty(globalThis, key, { value: values[index], configurable: true }));
  const tokens = { access_token: 'verified-token', token_type: 'bearer',
    user: { account_id: '1', email: 'admin@example.com', username: 'Admin', role: 'ADMIN' } };
  try {
    assert.equal(saveAdminSession(tokens, false), true);
    assert.equal(local.getItem('heritage_access_token'), null);
    assert.equal(session.getItem('heritage_access_token'), tokens.access_token);
    assert.match(cookie, new RegExp(`^${ADMIN_SESSION_COOKIE}=verified-token;`));
    assert.doesNotMatch(cookie, /Max-Age/);
    assert.equal(getAccessToken(), tokens.access_token);
    updateStoredUser({ username: 'Updated' }, tokens.access_token);
    assert.equal(getUser()?.username, 'Updated');
    clearAuth();
    assert.equal(getAccessToken(), null);
    assert.equal(session.getItem(ADMIN_SESSION_COOKIE), null);
    assert.match(cookie, /Max-Age=0/);

    assert.equal(saveAdminSession(tokens, true), true);
    assert.equal(local.getItem('heritage_access_token'), tokens.access_token);
    assert.equal(session.getItem('heritage_access_token'), null);
    assert.match(cookie, /Max-Age=604800/);
    clearAdminSession();
    assert.equal(getUser(), null);
    assert.match(cookie, /Max-Age=0/);

    assert.equal(saveAdminSession({ ...tokens, user: { ...tokens.user, permissions: [] } }, true), false);
    setAuthTokens(tokens); // Existing public login remains persistent.
    assert.equal(local.getItem('heritage_access_token'), tokens.access_token);
    assert.match(cookie, /Max-Age=0/); // Replacing the public account clears the old Admin cookie.
  } finally {
    keys.forEach((key, index) => {
      const descriptor = original[index];
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    });
  }
});
