import { NextResponse, type NextRequest } from "next/server";
import { ADMIN_SESSION_COOKIE, adminGateAction, classifyAdminMe, type AdminAccess } from "@/features/admin-auth/admin-gate";

const API_BASE_URL = process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000/api";

async function verifyAdminCookie(token: string): Promise<AdminAccess> {
  try {
    const response = await fetch(`${API_BASE_URL}/auth/me`, {
      headers: { Authorization: `Bearer ${token}` },
      cache: "no-store",
      signal: AbortSignal.timeout(8000),
    });
    const body: unknown = response.ok ? await response.json() : null;
    return classifyAdminMe(response.status, body);
  } catch {
    return "unavailable";
  }
}


export async function middleware(request: NextRequest) {
  const token = request.cookies.get(ADMIN_SESSION_COOKIE)?.value || "";
  const access = token ? await verifyAdminCookie(token) : null;
  const action = adminGateAction(request.nextUrl.pathname, Boolean(token), access);
  if (action.type === "next") {
    const response = NextResponse.next();
    if (action.clearCookie) response.cookies.set({ name: ADMIN_SESSION_COOKIE, value: "", path: "/", maxAge: 0 });
    return response;
  }
  const url = request.nextUrl.clone();
  url.pathname = action.pathname || "/admin/login";
  url.search = action.search || "";
  const response = NextResponse.redirect(url);
  if (action.clearCookie) response.cookies.set({ name: ADMIN_SESSION_COOKIE, value: "", path: "/", maxAge: 0 });
  return response;
}

export const config = {
  matcher: ["/admin", "/admin/:path*"],
};
