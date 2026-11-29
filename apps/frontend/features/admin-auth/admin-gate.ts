export const ADMIN_SESSION_COOKIE = "heritage_admin_access_token";

export type AdminAccess = "allowed" | "unauthorized" | "forbidden" | "unavailable";

export type AdminGateAction = {
  type: "next" | "redirect";
  pathname?: string;
  search?: string;
  clearCookie: boolean;
};

export function classifyAdminMe(status: number, body: unknown): AdminAccess {
  if (status === 401) return "unauthorized";
  if (status === 403) return "forbidden";
  if (status < 200 || status >= 300) return "unavailable";
  if (!body || typeof body !== "object" || !("role" in body) || typeof body.role !== "string") return "unavailable";
  return body.role.toLowerCase() === "admin" ? "allowed" : "forbidden";
}

export function adminGateAction(pathname: string, hasToken: boolean, access: AdminAccess | null): AdminGateAction {
  const login = pathname === "/admin/login" || pathname.startsWith("/admin/login/");
  if (pathname !== "/admin" && !pathname.startsWith("/admin/")) return { type: "next", clearCookie: false };

  if (login) {
    if (hasToken && access === "allowed") return { type: "redirect", pathname: "/admin", search: "", clearCookie: false };
    return { type: "next", clearCookie: hasToken && (access === "unauthorized" || access === "forbidden") };
  }

  if (!hasToken) return { type: "redirect", pathname: "/admin/login", search: "", clearCookie: false };
  if (access === "allowed") return { type: "next", clearCookie: false };
  if (access === "forbidden") return { type: "redirect", pathname: "/admin/login", search: "?error=forbidden", clearCookie: true };
  if (access === "unavailable") return { type: "redirect", pathname: "/admin/login", search: "?error=unavailable", clearCookie: false };
  return { type: "redirect", pathname: "/admin/login", search: "", clearCookie: true };
}
