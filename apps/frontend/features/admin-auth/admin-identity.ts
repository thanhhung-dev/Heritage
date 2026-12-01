import { ADMIN_API_BASE_URL } from '@/config/api';
import type { User } from '@/lib/auth';

export interface AdminIdentity { user: User; legacy: boolean }

export class AdminIdentityError extends Error {
  constructor(readonly status: number) {
    super(status === 401 ? 'Session expired. Please sign in again.'
      : status === 403 ? 'This account does not have administrator access.'
      : 'Unable to verify your administrator account with the API server.');
    this.name = 'AdminIdentityError';
  }
}

// Explicit grants always take precedence over a role label, including an empty list.
export function canAccessAdmin(user: unknown): boolean {
  if (!user || typeof user !== 'object') return false;
  if ('permissions' in user) return Array.isArray(user.permissions) && user.permissions.includes('admin.access');
  return 'role' in user && typeof user.role === 'string' && user.role.trim().toLowerCase() === 'admin';
}

/** Verify a bearer token on the configured server; never trust browser-stored roles. */
export async function readAdminIdentity(token: string, { fetchImpl = fetch, baseUrl = ADMIN_API_BASE_URL, signal }:
  { fetchImpl?: typeof fetch; baseUrl?: string; signal?: AbortSignal } = {}): Promise<AdminIdentity> {
  // Next 14's Edge Runtime has AbortController but no AbortSignal.any().
  const controller = new AbortController();
  const abortFromCaller = () => controller.abort(signal?.reason);
  const timeout = setTimeout(() => controller.abort(new DOMException('Identity verification timed out.', 'TimeoutError')), 15000);
  if (signal?.aborted) abortFromCaller();
  else signal?.addEventListener('abort', abortFromCaller, { once: true });
  try {
    const options: RequestInit = {
      headers: { Accept: 'application/json', Authorization: `Bearer ${token}` },
      cache: 'no-store', credentials: 'omit', redirect: 'error',
      signal: controller.signal,
    };
    const base = baseUrl.replace(/\/+$/, '');
    let response = await fetchImpl(`${base}/admin/me`, options);
    const legacy = response.status === 404 || response.status === 405;
    // Older deployments share authentication with the public site. A denial or
    // outage on the Admin endpoint must never trigger this compatibility path.
    if (legacy) response = await fetchImpl(`${base}/auth/me`, options);
    if (!response.ok) throw new AdminIdentityError(response.status);
    const value: unknown = await response.json().catch(() => null);
    if (!value || typeof value !== 'object' || !('account_id' in value)
      || !['string', 'number'].includes(typeof value.account_id) || !String(value.account_id).trim()
      || !('email' in value) || typeof value.email !== 'string'
      || !('username' in value) || typeof value.username !== 'string'
      || !('role' in value) || typeof value.role !== 'string') throw new AdminIdentityError(502);
    if ('permissions' in value && (!Array.isArray(value.permissions) || !value.permissions.every(item => typeof item === 'string'))) throw new AdminIdentityError(502);
    if (!canAccessAdmin(value)) throw new AdminIdentityError(403);
    if (!legacy && !('permissions' in value)) throw new AdminIdentityError(502);
    const user: User = { account_id: String(value.account_id), email: value.email, username: value.username, role: value.role };
    if ('permissions' in value) user.permissions = value.permissions as string[];
    return { user, legacy };
  } finally {
    clearTimeout(timeout);
    signal?.removeEventListener('abort', abortFromCaller);
  }
}
