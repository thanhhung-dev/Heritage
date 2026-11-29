import assert from "node:assert/strict";
import test from "node:test";
import { adminGateAction, classifyAdminMe } from "../features/admin-auth/admin-gate";

test("admin document is withheld until the current database role is admin", () => {
  assert.deepEqual(adminGateAction("/admin", false, null), {
    type: "redirect", pathname: "/admin/login", search: "", clearCookie: false,
  });
  assert.deepEqual(adminGateAction("/admin/audit-log", true, "allowed"), {
    type: "next", clearCookie: false,
  });
  assert.deepEqual(adminGateAction("/admin/members", true, "forbidden"), {
    type: "redirect", pathname: "/admin/login", search: "?error=forbidden", clearCookie: true,
  });
  assert.deepEqual(adminGateAction("/admin", true, "unauthorized"), {
    type: "redirect", pathname: "/admin/login", search: "", clearCookie: true,
  });
  assert.deepEqual(adminGateAction("/admin", true, "unavailable"), {
    type: "redirect", pathname: "/admin/login", search: "?error=unavailable", clearCookie: false,
  });
});

test("login stays reachable and does not loop when verification is down", () => {
  assert.deepEqual(adminGateAction("/admin/login", false, null), { type: "next", clearCookie: false });
  assert.deepEqual(adminGateAction("/admin/login", true, "unavailable"), { type: "next", clearCookie: false });
  assert.deepEqual(adminGateAction("/admin/login", true, "unauthorized"), { type: "next", clearCookie: true });
  assert.deepEqual(adminGateAction("/admin/login", true, "allowed"), {
    type: "redirect", pathname: "/admin", search: "", clearCookie: false,
  });
});

test("auth me role comes from the response, not a cookie flag", () => {
  assert.equal(classifyAdminMe(200, { role: "ADMIN" }), "allowed");
  assert.equal(classifyAdminMe(200, { role: "user" }), "forbidden");
  assert.equal(classifyAdminMe(401, { role: "admin" }), "unauthorized");
  assert.equal(classifyAdminMe(403, null), "forbidden");
  assert.equal(classifyAdminMe(503, null), "unavailable");
  assert.equal(classifyAdminMe(200, {}), "unavailable");
});
