import { ADMIN_API_BASE_URL } from '@/config/api';
import { ApiError } from '@/lib/api';
import { adminToken } from '@/features/admin-auth/admin-session';

export class AdminApiError extends ApiError {
  constructor(message: string, status: number, readonly requestId: string | null = null) {
    super(message, status);
  }
}

/** A single backend, no implicit mutation retries and no bearer tokens on R2 requests. */
export function createAdminApi({ baseUrl = ADMIN_API_BASE_URL, fetchImpl = fetch, getToken = adminToken,
  onUnauthorized = () => {} }: { baseUrl?: string; fetchImpl?: typeof fetch;
  getToken?: () => string | null; onUnauthorized?: () => void } = {}) {
  return async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
    if (!path.startsWith('/') || path.startsWith('//') || path.includes('\\')) throw new Error('Invalid admin API path.');
    const token = getToken();
    if (!token) throw new AdminApiError('Please sign in to continue.', 401);
    const headers = new Headers(options.headers);
    headers.set('Accept', 'application/json');
    headers.set('Authorization', `Bearer ${token}`);
    if (options.body) headers.set('Content-Type', 'application/json');
    const response = await fetchImpl(`${baseUrl.replace(/\/+$/, '')}/admin${path}`, {
      ...options, headers, cache: 'no-store', credentials: 'omit',
      signal: options.signal ? AbortSignal.any([options.signal, AbortSignal.timeout(30000)]) : AbortSignal.timeout(30000),
    });
    if (response.status === 401) onUnauthorized();
    if (response.status === 204) return undefined as T;
    const body: unknown = await response.json().catch(() => null);
    if (!response.ok) {
      const detail = body && typeof body === 'object' && 'detail' in body ? body.detail : null;
      const messages: Record<number, string> = { 401: 'Session expired. Please sign in again.',
        403: 'You do not have permission for this action.', 409: 'This record changed. Reload before continuing.',
        422: 'Check the submitted fields.', 503: 'Service unavailable. Please try again later.' };
      const routePath = path.split('?')[0];
      const isStaticMembersRoute = ['/members', '/members/roles', '/members/capabilities', '/members/libraries'].includes(routePath);
      const isMissingMembersSubroute = routePath.startsWith('/members/') && (detail === null || detail === 'Not Found');
      if (response.status === 404 && ['/me', '/dashboard'].includes(routePath)) {
        throw new AdminApiError(
          'The configured backend does not provide this Admin API. Deploy the matching backend version before using the workspace.',
          404,
          response.headers.get('X-Correlation-ID'),
        );
      }
      if (response.status === 404 && (isStaticMembersRoute || isMissingMembersSubroute)) {
        throw new AdminApiError(
          'The configured API does not provide Members yet. Deploy the Members backend connected to your database. No local or sample accounts have been substituted.',
          404,
          response.headers.get('X-Correlation-ID'),
        );
      }
      throw new AdminApiError(typeof detail === 'string' ? detail : messages[response.status] ?? `Request failed (${response.status}).`,
        response.status, response.headers.get('X-Correlation-ID'));
    }
    if (body === null) throw new AdminApiError('The server returned an invalid response.', 502);
    return body as T;
  };
}

export const adminApi = createAdminApi();
export const jsonBody = (value: unknown): Pick<RequestInit, 'body'> => ({ body: JSON.stringify(value) });
export function queryString(values: Record<string, string | number | null | undefined>) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(values)) if (value !== undefined && value !== null && value !== '') params.set(key, String(value));
  return params.size ? `?${params}` : '';
}
