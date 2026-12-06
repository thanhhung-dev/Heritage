import assert from 'node:assert/strict';
import test from 'node:test';
import { AdminApiError, createAdminApi } from '../features/admin/api';
import {
  formatUtcTimestamp,
  isAdminRole,
  isMemberActive,
  memberDisplayName,
  memberStatusLabel,
  paginationRange,
  roleDisplayName,
  sameLibraryScopes,
  summarizeAccountCounts,
  validateCreateMemberForm,
} from '../features/admin/members/helpers';

test('member display helpers resolve full_name, role labels, and account status', () => {
  assert.equal(memberDisplayName({ full_name: 'Nguyen An', username: 'nguyenan', email: 'an@example.com' }), 'Nguyen An');
  assert.equal(memberDisplayName({ full_name: '  ', username: 'user1', email: 'u@example.com' }), 'user1');
  assert.equal(roleDisplayName('ADMIN'), 'Admin');
  assert.equal(roleDisplayName('USER'), 'Member');
  assert.equal(isAdminRole('admin'), true);
  assert.equal(isAdminRole('USER'), false);

  const futureLock = new Date(Date.now() + 60_000).toISOString();
  assert.equal(isMemberActive({ is_active: true, locked_until: null }), true);
  assert.equal(isMemberActive({ is_active: false, locked_until: null }), false);
  assert.equal(isMemberActive({ is_active: true, locked_until: futureLock }), false);
  assert.equal(isMemberActive({ is_active: true, locked_until: '2026-12-02T09:30:00' }, Date.UTC(2026, 11, 2, 9)), false);
  assert.equal(isMemberActive({ is_active: true, locked_until: 'invalid' }), false);

  assert.equal(memberStatusLabel({ is_active: true, locked_until: null, setup_required: false }), 'Active');
  assert.equal(memberStatusLabel({ is_active: true, locked_until: null, setup_required: true }), 'Pending setup');
  assert.equal(memberStatusLabel({ is_active: false, locked_until: null, setup_required: true }), 'Locked');
});

test('member formatting, library scope comparison, and form validation work cleanly', () => {
  assert.equal(formatUtcTimestamp(null, 'Never'), 'Never');
  assert.equal(formatUtcTimestamp('not-a-date', 'Never'), 'Never');
  assert.equal(formatUtcTimestamp('2026-12-01T08:05:00Z'), '2026-12-01 08:05');
  assert.equal(formatUtcTimestamp('2026-12-01T08:05:00'), '2026-12-01 08:05');
  assert.equal(formatUtcTimestamp('2026-12-01T08:05:00+07:00'), '2026-12-01 01:05');
  assert.equal(summarizeAccountCounts(6, 2, 4), '6 accounts · 2 Admins · 4 Members');
  assert.equal(summarizeAccountCounts(1, 1, 0), '1 account · 1 Admin · 0 Members');
  assert.equal(paginationRange(0, 0, 0), 'Showing 0 of 0 accounts');
  assert.equal(paginationRange(20, 15, 35), 'Showing 21–35 of 35 accounts');
  assert.equal(paginationRange(0, 10, 5), 'Showing 1–5 of 5 accounts');

  assert.equal(
    sameLibraryScopes(
      [{ bucket: 'b', prefix: 'hue/', label: 'hue' }, { bucket: 'b', prefix: 'da-nang/', label: 'da-nang' }],
      [{ bucket: 'b', prefix: 'da-nang/', label: 'da-nang' }, { bucket: 'b', prefix: 'hue/', label: 'hue' }],
    ),
    true,
  );
  assert.equal(
    sameLibraryScopes([{ bucket: 'b', prefix: 'hue/', label: 'hue' }], []),
    false,
  );

  assert.equal(
    validateCreateMemberForm({ fullName: '', email: 'a@b.com', roleId: '1', sendSetupEmail: true, password: '' }),
    'Full name is required.',
  );
  assert.equal(
    validateCreateMemberForm({ fullName: 'A', email: 'bad-email', roleId: '1', sendSetupEmail: true, password: '' }),
    'Enter a valid email address.',
  );
  assert.equal(
    validateCreateMemberForm({ fullName: 'A', email: 'a@b.com', roleId: '1', sendSetupEmail: false, password: 'short' }),
    'Initial password must be at least 12 characters.',
  );
  assert.equal(
    validateCreateMemberForm({ fullName: 'A', email: 'a@b.com', roleId: '1', sendSetupEmail: true, password: '' }),
    null,
  );
  assert.equal(
    validateCreateMemberForm({ fullName: 'A', email: 'a@b.com', roleId: '1', sendSetupEmail: false, password: 'Valid-Password!123' }),
    null,
  );
});

test('adminApi reports missing backend Members routes without mock fallback and preserves 409', async () => {
  for (const path of ['/members', '/members/roles', '/members/capabilities', '/members/libraries', '/members/2/setup-email']) {
    const api = createAdminApi({
      baseUrl: 'https://dev-api.worldheritagea.tech/api',
      getToken: () => 'admin-jwt',
      fetchImpl: async () => Response.json({ detail: 'Not Found' }, { status: 404 }),
    });
    await assert.rejects(
      api(path),
      (error: unknown) =>
        error instanceof AdminApiError &&
        error.status === 404 &&
        error.message.includes('No local or sample accounts have been substituted'),
    );
  }

  const domainNotFoundApi = createAdminApi({
    baseUrl: 'https://dev-api.worldheritagea.tech/api',
    getToken: () => 'admin-jwt',
    fetchImpl: async () => Response.json({ detail: 'Account not found.' }, { status: 404 }),
  });
  await assert.rejects(
    domainNotFoundApi('/members/999'),
    (error: unknown) => error instanceof AdminApiError && error.status === 404 && error.message === 'Account not found.',
  );

  const conflictApi = createAdminApi({
    baseUrl: 'https://dev-api.worldheritagea.tech/api',
    getToken: () => 'admin-jwt',
    fetchImpl: async () => Response.json({ detail: 'This account changed. Reload before saving.' }, { status: 409 }),
  });
  await assert.rejects(
    conflictApi('/members/2', { method: 'PATCH' }),
    (error: unknown) =>
      error instanceof AdminApiError && error.status === 409 && error.message.includes('Reload before saving'),
  );
});
