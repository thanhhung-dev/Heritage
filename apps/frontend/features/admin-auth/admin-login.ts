import { ADMIN_API_BASE_URL } from '@/config/api';
import type { AuthTokens } from '@/lib/auth';
import { AdminIdentityError, readAdminIdentity } from './admin-identity';

type Failure = 'missing-api' | 'credentials' | 'forbidden' | 'rate-limit' | 'validation' | 'server' | 'network' | 'timeout' | 'invalid-response';

export class AdminLoginError extends Error {
  constructor(readonly reason: Failure, readonly status: number | null = null) {
    super(reason);
    this.name = 'AdminLoginError';
  }
}

/** The old and current login contracts use the same configured API server. */
export async function requestAdminLogin(email: string, password: string, fetchImpl: typeof fetch = fetch): Promise<AuthTokens> {
  let response: Response;
  const base = ADMIN_API_BASE_URL.replace(/\/+$/, '');
  const options: RequestInit = {
    method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ email, password }), signal: AbortSignal.timeout(15000),
    cache: 'no-store', credentials: 'omit', redirect: 'error',
  };
  try {
    response = await fetchImpl(`${base}/admin/login`, options);
    if ([404, 405].includes(response.status)) response = await fetchImpl(`${base}/auth/login`, options);
  } catch (error) {
    throw new AdminLoginError(error instanceof Error && ['TimeoutError', 'AbortError'].includes(error.name) ? 'timeout' : 'network');
  }
  if (!response.ok) {
    const reason: Failure = [404, 405].includes(response.status) ? 'missing-api' : response.status === 401 ? 'credentials'
      : response.status === 403 ? 'forbidden' : response.status === 429 ? 'rate-limit'
      : [400, 422].includes(response.status) ? 'validation' : 'server';
    throw new AdminLoginError(reason, response.status);
  }
  const value: unknown = await response.json().catch(() => null);
  if (!value || typeof value !== 'object' || !('access_token' in value)
    || typeof value.access_token !== 'string' || !value.access_token.trim()) throw new AdminLoginError('invalid-response', response.status);
  try {
    const identity = await readAdminIdentity(value.access_token, { fetchImpl });
    return { access_token: value.access_token, token_type: 'bearer', user: identity.user };
  } catch (error) {
    if (error instanceof AdminIdentityError) throw new AdminLoginError(error.status === 401 ? 'credentials'
      : error.status === 403 ? 'forbidden' : error.status === 502 ? 'invalid-response' : 'server', error.status);
    throw new AdminLoginError(error instanceof Error && ['TimeoutError', 'AbortError'].includes(error.name) ? 'timeout' : 'network');
  }
}

export function adminLoginMessage(error: unknown, language: 'en' | 'vi'): string {
  const messages: Record<Failure, [string, string]> = {
    'missing-api': ['This API server does not support Admin sign-in yet. The matching Admin backend must be deployed.', 'Máy chủ API hiện tại chưa có đăng nhập Admin. Cần triển khai backend Admin cùng phiên bản để sử dụng.'],
    credentials: ['Incorrect email or password.', 'Email hoặc mật khẩu không đúng.'],
    forbidden: ['This account is locked or does not have administrator access.', 'Tài khoản bị khóa hoặc chưa được cấp quyền quản trị.'],
    'rate-limit': ['Too many sign-in attempts. Please wait before trying again.', 'Có quá nhiều lần đăng nhập. Vui lòng chờ rồi thử lại.'],
    validation: ['Check your email and password fields.', 'Vui lòng kiểm tra các trường email và mật khẩu.'],
    server: ['The sign-in service is unavailable. Please try again later.', 'Dịch vụ đăng nhập đang gặp lỗi. Vui lòng thử lại sau.'],
    network: ['Cannot connect to the configured API server. Check the API address, connection and allowed frontend origin.', 'Không kết nối được máy chủ API. Cần kiểm tra địa chỉ API, kết nối và cấu hình cho phép truy cập từ frontend.'],
    timeout: ['The API server took too long to respond. Please try again.', 'Máy chủ API phản hồi quá lâu. Vui lòng thử lại.'],
    'invalid-response': ['The sign-in server returned an invalid response. Check that frontend and backend versions match.', 'Máy chủ trả về phản hồi đăng nhập không hợp lệ. Cần kiểm tra phiên bản frontend và backend.'],
  };
  return messages[error instanceof AdminLoginError ? error.reason : 'server'][language === 'vi' ? 1 : 0];
}
