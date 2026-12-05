import { ADMIN_API_BASE_URL } from "@/config/api";
import { clearAuth, getAccessToken, setAuthTokens, updateStoredUser, type User } from "@/lib/auth";
import { AdminIdentityError, canAccessAdmin, readAdminIdentity } from './admin-identity';
import { ADMIN_SESSION_COOKIE } from './admin-gate';
export { canAccessAdmin } from './admin-identity';

const KEY = "heritage_admin_access_token";

export function adminToken(): string | null {
  if (typeof window === "undefined") return null;
  return getAccessToken() || sessionStorage.getItem(KEY) || localStorage.getItem(KEY);
}

export function clearAdminSession() {
  if (typeof window === "undefined") return;
  clearAuth();
}

export function saveAdminSession(value: unknown, remember: boolean): boolean {
  if (!value || typeof value !== "object") return false;
  const result = value as { access_token?: unknown; token_type?: unknown; user?: unknown };
  if (typeof result.access_token !== "string" || !result.access_token || !canAccessAdmin(result.user)) return false;
  clearAdminSession();
  setAuthTokens({
    access_token: result.access_token,
    token_type: typeof result.token_type === "string" ? result.token_type : "bearer",
    user: result.user as User,
  }, remember);
  (remember ? localStorage : sessionStorage).setItem(KEY, result.access_token);
  document.cookie = `${ADMIN_SESSION_COOKIE}=${encodeURIComponent(result.access_token)}; Path=/; SameSite=Lax${remember ? '; Max-Age=604800' : ''}${window.location.protocol === 'https:' ? '; Secure' : ''}`;
  return true;
}

export async function verifyAdmin(token: string, signal?: AbortSignal): Promise<"allowed" | "unauthorized" | "forbidden" | "unavailable"> {
  try {
    const { user } = await readAdminIdentity(token, { signal });
    updateStoredUser({ ...user, permissions: user.permissions }, token);
    return "allowed";
  } catch (error) {
    return error instanceof AdminIdentityError && error.status === 401 ? 'unauthorized'
      : error instanceof AdminIdentityError && error.status === 403 ? 'forbidden' : 'unavailable';
  }
}

export async function signOutAdmin(): Promise<boolean> {
  const token = adminToken();
  try {
    if (!token) return true;
    const response = await fetch(`${ADMIN_API_BASE_URL}/admin/logout`, { method: "POST", headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(8000) });
    return response.ok || response.status === 401;
  } catch { return false; }
  finally { clearAdminSession(); }
}
