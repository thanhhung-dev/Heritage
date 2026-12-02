import { NextResponse, type NextRequest } from "next/server";
import { ADMIN_SESSION_COOKIE, adminGateAction, isAdminLoginPath, type AdminAccess } from "@/features/admin-auth/admin-gate";
import { AdminIdentityError, readAdminIdentity } from "@/features/admin-auth/admin-identity";

async function verifyAdminCookie(token: string): Promise<AdminAccess> {
  try {
    await readAdminIdentity(token, { signal: AbortSignal.timeout(8000) });
    return 'allowed';
  } catch (error) {
    return error instanceof AdminIdentityError && error.status === 401 ? 'unauthorized'
      : error instanceof AdminIdentityError && error.status === 403 ? 'forbidden' : 'unavailable';
  }
}


export async function middleware(request: NextRequest) {
  // Login is an explicit account-entry screen, including when an old cookie remains.
  if (isAdminLoginPath(request.nextUrl.pathname)) return NextResponse.next();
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
