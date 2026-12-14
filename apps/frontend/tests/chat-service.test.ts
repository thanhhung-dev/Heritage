import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { sendChatMessage, sendChatMessageWithProgress, getConversationHistory, listConversations, deleteConversation, getCurrentConversation } from "../services/chatService";
import { ApiError } from "../lib/api";

const conversationId = "11111111-1111-4111-8111-111111111111";
const messageId = "22222222-2222-4222-8222-222222222222";
const reply = {
  conversation_id: conversationId, message_id: messageId,
  answer: "Câu trả lời có nguồn", answer_type: "answered", active_area_id: "lang-tu-duc",
  sources: [{ passage_id: "42", doc: "Nguồn Khiêm Lăng", url: "https://example.test/source", active_area_id: "lang-tu-duc" }],
  follow_up_questions: [], needs_user_choice: false, abstained: false,
};

test("scene invitations survive transport and history while malformed destinations are rejected", async (t) => {
  browser(t);
  const navigation = { question: "Bia Khiêm Cung Ký có ý nghĩa gì?", destinations: [
    { scene_id: 42, scene_key: "s2", scene_title: "Nhà bia", reason: "Liên quan: Bia Khiêm Cung Ký" },
    { scene_id: 58, scene_key: "s5", scene_title: "Góc nhìn nhà bia", reason: "Liên quan: văn bia" },
  ] };
  const data = { ...reply, answer_type: "suggestion", sources: [], scene_navigation: navigation };
  globalThis.fetch = async () => new Response(JSON.stringify(data));
  const result = await sendChatMessage({ message: navigation.question, active_area_id: "lang-tu-duc" });
  assert.deepEqual(result.sceneNavigation, navigation);
  globalThis.fetch = async () => new Response(JSON.stringify({ id: conversationId, total_messages: 1,
    messages: [{ ...data, id: messageId, role: "assistant", content: "Mời bạn chọn cảnh." }],
  }));
  assert.deepEqual((await getConversationHistory(conversationId)).messages[0].sceneNavigation, navigation);
  for (const scene_key of ["https://evil.test", "../s2", "s02"]) {
    globalThis.fetch = async () => new Response(JSON.stringify({ ...data, scene_navigation: {
      ...navigation, destinations: [{ ...navigation.destinations[0], scene_key }],
    } }));
    await assert.rejects(sendChatMessage({ message: "Câu hỏi", active_area_id: "lang-tu-duc" }), /cảnh/i);
  }
});

test("persisted tour transport requires auth and real IDs, and never sends client history", async (t) => {
  const values = browser(t);
  globalThis.fetch = async (url, init) => {
    assert.match(String(url), /\/chat\/message\/stream$/);
    const body = JSON.parse(String(init?.body));
    assert.equal(body.conversation_context, undefined);
    assert.equal(body.start_new, true);
    return new Response(`data: ${JSON.stringify({ type: "result", data: reply })}\n\n`);
  };
  const result = await sendChatMessageWithProgress({ message: "Mới", active_area_id: "lang-tu-duc", heritage_id: 10,
    start_new: true, conversation_context: [{ role: "user", content: "Không được gửi" }],
  }, () => {}, undefined, true);
  assert.equal(result.conversationId, conversationId);
  globalThis.fetch = async () => new Response('data: {"type":"result","data":{"answer":"Thiếu ID","sources":[]}}\n\n');
  await assert.rejects(sendChatMessageWithProgress({ message: "Mới" }, () => {}, undefined, true), /hội thoại/);
  values.clear();
  await assert.rejects(sendChatMessageWithProgress({ message: "Mới" }, () => {}, undefined, true), /đăng nhập/);
});

test("restore selects current on server and requests latest/cursor pages without offset", async (t) => {
  browser(t);
  const urls: string[] = [];
  globalThis.fetch = async (url) => {
    urls.push(String(url));
    if (String(url).includes("/current?")) return new Response(JSON.stringify({ conversation: { id: conversationId } }));
    return new Response(JSON.stringify({ id: conversationId, messages: [], total_messages: 0,
      has_more: true, before: messageId, active_area_id: "khiem-lang" }));
  };
  assert.equal((await getCurrentConversation(10, "khiem-lang"))?.id, conversationId);
  const history = await getConversationHistory(conversationId, undefined, { latest: true, before: messageId });
  assert.equal(history.before, messageId);
  assert.equal(history.hasMore, true);
  assert.match(urls[0], /heritage_id=10&active_area_id=khiem-lang/);
  assert.match(urls[1], /latest=true&before=/);
  assert.equal(urls[1].includes("offset"), false);
});

test("tour replies require the request snapshot and restored messages retain their original scene", async (t) => {
  browser(t);
  const context = { scene_id: 506, mode: "standard" as const, highlight_id: 6, narration: "partial" as const };
  const snapshot = { scene_id: 506, scene_key: "s3", scene_title: "Cảnh gốc", mode: "standard", highlight_id: 6,
    highlight_title: "Điểm gốc", story_id: null };
  globalThis.fetch = async () => new Response(JSON.stringify({ ...reply, reply_context: snapshot }));
  const result = await sendChatMessage({ message: "Kể thêm", active_area_id: "lang-tu-duc", tour_context: context });
  assert.deepEqual(result.replyContext, snapshot);
  globalThis.fetch = async () => new Response(JSON.stringify({ ...reply, reply_context: { ...snapshot, scene_id: 508 } }));
  await assert.rejects(sendChatMessage({ message: "Kể thêm", active_area_id: "lang-tu-duc", tour_context: context }), /ngữ cảnh/);
  globalThis.fetch = async () => new Response(JSON.stringify(reply));
  await assert.rejects(sendChatMessage({ message: "Kể thêm", active_area_id: "lang-tu-duc", tour_context: context }), /ngữ cảnh/);
  globalThis.fetch = async () => new Response(JSON.stringify({ id: conversationId, active_area_id: "khiem-lang", total_messages: 1,
    messages: [{ ...reply, id: messageId, role: "assistant", content: reply.answer, reply_context: snapshot }],
  }));
  const history = await getConversationHistory(conversationId);
  assert.deepEqual(history.messages[0].replyContext, snapshot);
});

function browser(t: TestContext) {
  const values = new Map<string, string>([["heritage_access_token", "test-access-token"]]);
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
  const originalStorage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  const originalFetch = globalThis.fetch;
  Object.defineProperty(globalThis, "window", { configurable: true, value: {} });
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: { getItem: (key: string) => values.get(key) ?? null } });
  t.after(() => {
    globalThis.fetch = originalFetch;
    if (originalWindow) Object.defineProperty(globalThis, "window", originalWindow); else Reflect.deleteProperty(globalThis, "window");
    if (originalStorage) Object.defineProperty(globalThis, "localStorage", originalStorage); else Reflect.deleteProperty(globalThis, "localStorage");
  });
  return values;
}

test("transient chat accepts replies without persistence IDs and preserves scoped citations", async (t) => {
  const values = browser(t);
  const requests: RequestInit[] = [];
  globalThis.fetch = async (_url, init) => {
    requests.push(init ?? {});
    return new Response(JSON.stringify({
      answer: reply.answer, answer_type: reply.answer_type, active_area_id: reply.active_area_id,
      sources: reply.sources, follow_up_questions: [], needs_user_choice: false, abstained: false,
    }));
  };
  const result = await sendChatMessage({ message: "Câu hỏi", active_area_id: "lang-tu-duc" });
  assert.equal(result.answer, reply.answer);
  assert.equal("conversationId" in result, false);
  assert.match(result.messageId, /^[0-9a-f-]{36}$/i);
  assert.equal(result.sources[0].doc, "Nguồn Khiêm Lăng");
  assert.equal((requests[0].headers as Record<string, string>).Authorization, "Bearer test-access-token");
  values.delete("heritage_access_token");
  await sendChatMessage({ message: "Guest" });
  assert.equal("Authorization" in (requests[1].headers as Record<string, string>), false);
});

test("expired authentication, wrong scope and malformed replies fail safely", async (t) => {
  browser(t);
  globalThis.fetch = async () => new Response(JSON.stringify({ detail: "expired" }), { status: 401 });
  await assert.rejects(sendChatMessage({ message: "test" }), (error: unknown) => error instanceof ApiError && error.status === 401);
  globalThis.fetch = async () => new Response(JSON.stringify({ ...reply, active_area_id: "lang-minh-mang" }));
  await assert.rejects(sendChatMessage({ message: "test", active_area_id: "lang-tu-duc" }), /đúng khu vực/);
  globalThis.fetch = async () => new Response(JSON.stringify({ answer: "old server" }));
  await assert.rejects(sendChatMessage({ message: "test" }), /không đúng định dạng/);
});

test("chat stream forwards backend stages in order and returns its final reply", async (t) => {
  const values = browser(t);
  const progress: string[] = [];
  globalThis.fetch = async (url, init) => {
    assert.match(String(url), /\/chat\/stream$/);
    assert.equal((init?.headers as Record<string, string>).Accept, "text/event-stream");
    const events = [
      { type: "status", stage: "analyzing" },
      { type: "status", stage: "searching" },
      { type: "status", stage: "graph_search" },
      { type: "status", stage: "synthesizing" },
      { type: "result", data: reply },
    ];
    return new Response(events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join(""), {
      headers: { "Content-Type": "text/event-stream" },
    });
  };
  const result = await sendChatMessageWithProgress({ message: "Câu hỏi" }, (stage) => progress.push(stage));
  assert.deepEqual(progress, ["analyzing", "searching", "graph_search", "synthesizing"]);
  assert.equal(result.answer, reply.answer);
  assert.equal(values.get("heritage_access_token"), "test-access-token");
});

test("chat stream surfaces backend errors and rejects unknown progress stages", async (t) => {
  browser(t);
  globalThis.fetch = async () => new Response('data: {"type":"error","message":"Tạm thời lỗi"}\n\n', {
    headers: { "Content-Type": "text/event-stream" },
  });
  await assert.rejects(sendChatMessageWithProgress({ message: "Câu hỏi" }, () => {}), /Tạm thời lỗi/);
  globalThis.fetch = async () => new Response('data: {"type":"status","stage":"invented"}\n\n', {
    headers: { "Content-Type": "text/event-stream" },
  });
  await assert.rejects(sendChatMessageWithProgress({ message: "Câu hỏi" }, () => {}), /không hợp lệ/);
});

test("list, restore and delete use account-owned API data without losing outcome fields", async (t) => {
  browser(t);
  const urls: string[] = [];
  globalThis.fetch = async (url, init) => {
    urls.push(String(url));
    if (init?.method === "DELETE") return new Response(null, { status: 204 });
    if (String(url).includes("/messages")) return new Response(JSON.stringify({
      id: conversationId, active_area_id: "khiem-lang", total_messages: 1,
      messages: [{ id: messageId, conversation_id: conversationId, role: "assistant", content: "Bạn muốn hỏi gì?",
        sources: [], answer_type: "clarification", needs_user_choice: true, abstained: false }],
    }));
    return new Response(JSON.stringify([{ id: conversationId, title: "Hội thoại" }]));
  };
  assert.equal((await listConversations())[0].id, conversationId);
  const history = await getConversationHistory(conversationId);
  assert.equal(history.messages[0].answerType, "clarification");
  assert.equal(history.messages[0].needsUserChoice, true);
  await deleteConversation(conversationId);
  assert.ok(urls[0].includes("/chat/conversations?limit=100"));
  assert.ok(urls[1].includes(`/${conversationId}/messages`));
});


test("current conversation lookup selects the scene and rejects servers returning another scope", async (t) => {
  browser(t);
  globalThis.fetch = async (url) => {
    assert.equal(new URL(String(url)).searchParams.get("scene_id"), "506");
    return new Response(JSON.stringify({ conversation: { id: conversationId, scene_id: 506 } }));
  };
  assert.equal((await getCurrentConversation(10, "lang-tu-duc", undefined, 506))?.id, conversationId);
  globalThis.fetch = async () => new Response(JSON.stringify({ conversation: { id: conversationId, scene_id: 508 } }));
  await assert.rejects(getCurrentConversation(10, "lang-tu-duc", undefined, 506), /cảnh/);
  globalThis.fetch = async () => new Response(JSON.stringify({ conversation: { id: conversationId } }));
  await assert.rejects(getCurrentConversation(10, "lang-tu-duc", undefined, 506), /cảnh/);
});


test("companion tour replies accept uncited model knowledge with verified scene identity", async (t) => {
  browser(t);
  const context = { scene_id: 506, mode: "scene" as const, highlight_id: null, narration: "not_started" as const };
  const snapshot = { scene_id: 506, scene_key: "s0", scene_title: "Bi Đình", mode: "scene", highlight_id: null, story_id: null };
  globalThis.fetch = async () => new Response(`data: ${JSON.stringify({ type: "result", data: {
    answer: "Mình có thể gợi ý bố cục ảnh.", answer_type: "conversation", sources: [],
    active_area_id: "lang-tu-duc", reply_context: snapshot, follow_up_questions: [], resolution_status: "unverified",
  } })}\n\n`);
  const result = await sendChatMessageWithProgress({ message: "Chụp sao cho đẹp?", active_area_id: "lang-tu-duc",
    heritage_id: 10, tour_context: context }, () => {});
  assert.equal(result.answerType, "conversation");
  assert.equal(result.answer, "Mình có thể gợi ý bố cục ảnh.");
  assert.deepEqual(result.sources, []);
  assert.deepEqual(result.replyContext, snapshot);
});
