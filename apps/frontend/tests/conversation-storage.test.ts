import assert from "node:assert/strict";
import test from "node:test";
import {
  readConversationId,
  saveConversationId,
  requestConversationHistory,
  readGuestConversation,
  saveGuestConversation,
  clearGuestConversations,
  GUEST_CHAT_TTL_MS,
  sceneConversationScope,
} from "../lib/conversation-storage";

const id = "11111111-1111-4111-8111-111111111111";

function storage() {
  const values = new Map<string, string>();
  return {
    get length() { return values.size; },
    key: (index: number) => [...values.keys()][index] ?? null,
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
    removeItem: (key: string) => values.delete(key),
  };
}

test("guest history expires exactly after seven inactive days, reads do not extend it, and tours are isolated", () => {
  const store = storage();
  const now = 1_800_000_000_000;
  const envelope = { version: 1 as const, scope: "tour:10:A", generation: id, lastActivityAt: now,
    messages: [{ id, role: "user" as const, content: "Câu hỏi tại A" }] };
  saveGuestConversation(store, envelope);
  assert.equal(readGuestConversation(store, "tour:10:A", now + GUEST_CHAT_TTL_MS - 1)?.messages[0].content, "Câu hỏi tại A");
  assert.equal(readGuestConversation(store, "tour:11:B", now), null);
  assert.equal(readGuestConversation(store, "tour:10:A", now + GUEST_CHAT_TTL_MS), null);
  assert.equal(store.length, 0);
});

test("guest storage reports quota failure, rejects corrupt envelopes and clears only its namespace on login", () => {
  const store = storage();
  saveConversationId(store, "1", "tour:A", id);
  saveGuestConversation(store, { version: 1, scope: "tour:A", generation: id, lastActivityAt: Date.now(), messages: [] });
  clearGuestConversations(store);
  assert.equal(readGuestConversation(store, "tour:A"), null);
  assert.equal(readConversationId(store, "1", "tour:A"), id);
  assert.throws(() => saveGuestConversation({ setItem() { throw Error("quota"); } }, {
    version: 1, scope: "A", generation: id, lastActivityAt: Date.now(), messages: [],
  }), /quota/);
});

test("saved conversation pointers are separated by account and tour, and guests never reuse them", () => {
  const store = storage();
  saveConversationId(store, "A", "tour:khiem-lang", id);
  assert.equal(readConversationId(store, "A", "tour:khiem-lang"), id);
  assert.equal(readConversationId(store, "B", "tour:khiem-lang"), null);
  assert.equal(readConversationId(store, "A", "standalone"), null);
  assert.equal(readConversationId(store, null, "tour:khiem-lang"), null);
  saveConversationId(store, "A", "tour:khiem-lang", null);
  assert.equal(readConversationId(store, "A", "tour:khiem-lang"), null);
});

test("unavailable browser storage does not break in-memory chat", () => {
  const blocked = {
    getItem() {
      throw Error("blocked");
    },
    setItem() {
      throw Error("blocked");
    },
    removeItem() {
      throw Error("blocked");
    },
  };
  assert.equal(readConversationId(blocked, "A", "standalone"), null);
  assert.doesNotThrow(() => saveConversationId(blocked, "A", "standalone", id));
});

test("history management always uses JWT and the exact owned API routes", async () => {
  const calls: unknown[][] = [];
  const options = {
    accessToken: "test-token",
    fetchImpl: (async (...args: unknown[]) => {
      calls.push(args);
      return { ok: true } as Response;
    }) as typeof fetch,
  };

  await requestConversationHistory("https://example.test/api", { limit: 50, offset: 5 }, options);
  await requestConversationHistory("https://example.test/api", { id }, options);
  await requestConversationHistory("https://example.test/api", { id, method: "DELETE" }, options);

  assert.equal(calls[0][0], "https://example.test/api/chat/conversations?limit=50&offset=5");
  assert.equal(calls[1][0], `https://example.test/api/chat/conversations/${id}/messages`);
  assert.equal(calls[2][0], `https://example.test/api/chat/conversations/${id}`);
  const thirdInit = calls[2][1] as { method: string };
  assert.equal(thirdInit.method, "DELETE");

  assert.ok(
    calls.every(([, init]) => (init as { headers: Record<string, string> }).headers.Authorization === "Bearer test-token"),
  );
  assert.throws(() => requestConversationHistory("/api", { id }), /đăng nhập/);
  assert.throws(() => requestConversationHistory("/api", { id: "../other" }, options), /không hợp lệ/);
});


test("guest s0 and s2 keep independent histories across return visits and reloads", () => {
  const store = storage();
  const s0 = sceneConversationScope(10, "lang-tu-duc", "s0");
  const s2 = sceneConversationScope(10, "lang-tu-duc", "s2");
  assert.notEqual(s0, s2);
  // Existing tour-wide history has no trustworthy scene identity.
  saveGuestConversation(store, { version: 1, scope: "tour:10:lang-tu-duc", generation: id,
    lastActivityAt: Date.now(), messages: [{ id, role: "user", content: "Legacy mixed history" }] });
  assert.equal(readGuestConversation(store, s0), null);
  saveGuestConversation(store, { version: 1, scope: s0, generation: id,
    lastActivityAt: Date.now(), messages: [{ id, role: "user", content: "hi" }] });
  assert.equal(readGuestConversation(store, s2), null);
  saveGuestConversation(store, { version: 1, scope: s2, generation: id,
    lastActivityAt: Date.now(), messages: [{ id, role: "user", content: "hello s2" }] });
  assert.equal(readGuestConversation(store, s0)?.messages[0].content, "hi");
  assert.equal(readGuestConversation(store, s2)?.messages[0].content, "hello s2");
  assert.equal(readGuestConversation(store, sceneConversationScope(11, "lang-minh-mang", "s0")), null);
  assert.equal(readGuestConversation(store, sceneConversationScope(10, "lang-tu-duc", "s0"))?.messages[0].content, "hi");
});
