import { API_BASE_URL } from "@/config/api";
import { ADMIN_SESSION_COOKIE, classifyAdminMe } from "./admin-gate";

const KEY = "heritage_admin_access_token";

export function adminToken(): string | null {
  return sessionStorage.getItem(KEY) || localStorage.getItem(KEY) || readAdminCookie();
}

export function clearAdminSession() {
  sessionStorage.removeItem(KEY);
  localStorage.removeItem(KEY);
  clearAdminCookie();
}

export function saveAdminSession(value: unknown, remember: boolean): boolean {
  if (!value || typeof value !== "object") return false;
  const result = value as { access_token?: unknown; user?: { role?: unknown } };
  if (typeof result.access_token !== "string" || !result.access_token || typeof result.user?.role !== "string" || result.user.role.toLowerCase() !== "admin") return false;
  clearAdminSession();
  (remember ? localStorage : sessionStorage).setItem(KEY, result.access_token);
  writeAdminCookie(result.access_token, remember);
  return true;
}

export async function verifyAdmin(token: string, signal?: AbortSignal): Promise<"allowed" | "unauthorized" | "forbidden" | "unavailable"> {
  try {
    const response = await fetch(`${API_BASE_URL}/auth/me`, { headers: { Authorization: `Bearer ${token}` }, cache: "no-store", signal });
    const user: unknown = response.ok ? await response.json() : null;
    return classifyAdminMe(response.status, user);
  } catch { return "unavailable"; }
}

export async function signOutAdmin(): Promise<boolean> {
  const token = adminToken();
  try {
    if (!token) return true;
    const response = await fetch(`${API_BASE_URL}/admin/logout`, { method: "POST", headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(8000) });
    return response.ok;
  } catch { return false; }
  finally { clearAdminSession(); }
}

function readAdminCookie(): string | null {
  if (typeof document === "undefined") return null;
  for (const part of document.cookie.split(";")) {
    const item = part.trim();
    const eq = item.indexOf("=");
    if (eq === -1 || item.slice(0, eq) !== ADMIN_SESSION_COOKIE) continue;
    try {
      return decodeURIComponent(item.slice(eq + 1)) || null;
    } catch {
      return null;
    }
  }
  return null;
}

function writeAdminCookie(token: string, remember: boolean) {
  if (typeof document === "undefined") return;
  const secure = window.location.protocol === "https:" ? "; Secure" : "";
  const persistence = remember ? "; Max-Age=3600" : "";
  document.cookie = `${ADMIN_SESSION_COOKIE}=${encodeURIComponent(token)}; Path=/; SameSite=Lax${persistence}${secure}`;
}

function clearAdminCookie() {
  if (typeof document === "undefined") return;
  const secure = window.location.protocol === "https:" ? "; Secure" : "";
  document.cookie = `${ADMIN_SESSION_COOKIE}=; Path=/; Max-Age=0; SameSite=Lax${secure}`;
}
