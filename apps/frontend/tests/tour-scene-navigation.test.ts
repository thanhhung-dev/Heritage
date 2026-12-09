import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import * as React from "react";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

Object.assign(globalThis, { React });

import type { ChatOverlayMessage } from "../features/chat/types/chatOverlay";
import {
  readGuestConversation,
  saveGuestConversation,
  sceneConversationScope,
} from "../lib/conversation-storage";
import { sendChatMessageWithProgress } from "../services/chatService";

const requireFromHere = createRequire(import.meta.url);
const cssProxy = new Proxy<Record<string, string>>({}, { get: (_target, key) => String(key) });
requireFromHere.extensions[".css"] = (mod) => {
  mod.exports = { __esModule: true, default: cssProxy };
};

const { ChatMessageList } = requireFromHere("../features/chat/components/ChatMessageList") as typeof import("../features/chat/components/ChatMessageList");
const { ChatOverlayWidget } = requireFromHere("../features/chat/components/ChatOverlayWidget") as typeof import("../features/chat/components/ChatOverlayWidget");

const convId = "11111111-1111-4111-8111-111111111111";
const msgId = "22222222-2222-4222-8222-222222222222";
const msgId2 = "33333333-3333-4333-8333-333333333333";

function browser(t: test.TestContext, token: string | null = null) {
  const values = new Map<string, string>();
  if (token) values.set("heritage_access_token", token);
  const localStorage = {
    get length() { return values.size; },
    key: (index: number) => [...values.keys()][index] ?? null,
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value); },
    removeItem: (key: string) => { values.delete(key); },
  };
  const previousWindow = globalThis.window;
  const previousStorage = globalThis.localStorage;
  const previousFetch = globalThis.fetch;
  Object.defineProperty(globalThis, "window", { value: { localStorage }, configurable: true });
  Object.defineProperty(globalThis, "localStorage", { value: localStorage, configurable: true });
  t.after(() => {
    Object.defineProperty(globalThis, "window", { value: previousWindow, configurable: true });
    Object.defineProperty(globalThis, "localStorage", { value: previousStorage, configurable: true });
    globalThis.fetch = previousFetch;
  });
  return localStorage;
}

function sseResponse(events: unknown[]) {
  const body = events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join("");
  return new Response(body, { status: 200, headers: { "Content-Type": "text/event-stream" } });
}

test("ChatMessageList renders scene choices with reasons and disables stale or retired offers", () => {
  const offer = {
    question: "Bia Khiêm Cung Ký có ý nghĩa gì?",
    destinations: [
      { scene_id: 42, scene_key: "s2", scene_title: "Nhà bia", reason: "Liên quan: Bia Khiêm Cung Ký" },
      { scene_id: 58, scene_key: "s5", scene_title: "Góc nhìn nhà bia", reason: "Liên quan: văn bia" },
    ],
  };
  const active: ChatOverlayMessage[] = [
    { id: msgId, role: "user", content: offer.question, createdAt: "2026-12-09T00:00:00.000Z" },
    {
      id: msgId2, role: "assistant", content: "Chủ đề này liên quan đến các cảnh bên dưới.",
      createdAt: "2026-12-09T00:00:01.000Z", answerType: "suggestion", needsUserChoice: true, sceneNavigation: offer,
    },
  ];
  const activeHtml = renderToStaticMarkup(createElement(ChatMessageList, {
    messages: active, sending: false, progress: null, onSend() {}, hideWelcome: true,
    onSelectScene() {}, onAnswerHere() {},
  }));
  assert.match(activeHtml, /Đến Nhà bia/);
  assert.match(activeHtml, /Liên quan: Bia Khiêm Cung Ký/);
  assert.match(activeHtml, /Đến Góc nhìn nhà bia/);
  assert.match(activeHtml, /Giải thích ngay tại đây/);
  assert.doesNotMatch(activeHtml, /Cần làm rõ đối tượng/);
  assert.doesNotMatch(activeHtml, /<button[^>]*disabled=""[^>]*><span>Đến Nhà bia/);

  const retiredHtml = renderToStaticMarkup(createElement(ChatMessageList, {
    messages: [active[0], { ...active[1], navigationDisabled: true }],
    sending: false, progress: null, onSend() {}, hideWelcome: true,
    onSelectScene() {}, onAnswerHere() {},
  }));
  assert.match(retiredHtml, /<button[^>]*disabled=""[^>]*><span>Đến Nhà bia/);
  assert.doesNotMatch(retiredHtml, /Giải thích ngay tại đây/);

  const supersededHtml = renderToStaticMarkup(createElement(ChatMessageList, {
    messages: [
      ...active,
      {
        id: "44444444-4444-4444-8444-444444444444",
        role: "user",
        content: "Giờ mở cửa?",
        createdAt: "2026-12-09T00:00:02.000Z",
      },
    ],
    sending: false, progress: null, onSend() {}, hideWelcome: true,
    onSelectScene() {}, onAnswerHere() {},
  }));
  assert.match(supersededHtml, /<button[^>]*disabled=""[^>]*><span>Đến Nhà bia/);
  assert.doesNotMatch(supersededHtml, /Giải thích ngay tại đây/);
});

test("ChatOverlayWidget shows waiting and error navigation notices with answer-here action", () => {
  const html = renderToStaticMarkup(createElement(ChatOverlayWidget, {
    open: true, onOpenChange() {}, messages: [], input: "", sending: false, progress: null,
    disabled: false, error: null, onInputChange() {}, onSend() {}, onNewConversation() {},
    onAnswerHere() {},
    navigationNotice: "Chưa tải được Nhà bia. Mình chưa tự giải thích tiếp.",
  }));
  assert.match(html, /Chưa tải được Nhà bia\. Mình chưa tự giải thích tiếp\./);
  assert.match(html, /Giải thích ngay tại đây/);
});

test("guest per-scene storage preserves valid sceneNavigation and rejects malformed entries", (t) => {
  const store = browser(t);
  const scopeS0 = sceneConversationScope(7, "lang-tu-duc", "s0");
  const scopeS2 = sceneConversationScope(7, "lang-tu-duc", "s2");
  const offer = {
    question: "Bia Khiêm Cung Ký có ý nghĩa gì?",
    destinations: [
      { scene_id: 42, scene_key: "s2", scene_title: "Nhà bia", reason: "Liên quan: Bia Khiêm Cung Ký" },
    ],
  };
  saveGuestConversation(store, {
    version: 1, scope: scopeS0, generation: convId, lastActivityAt: Date.now(),
    messages: [{ id: msgId, role: "assistant", content: "Mời bạn chọn cảnh.", sceneNavigation: offer }],
  });
  assert.deepEqual(readGuestConversation(store, scopeS0)?.messages[0].sceneNavigation, offer);
  assert.equal(readGuestConversation(store, scopeS2), null);

  saveGuestConversation(store, {
    version: 1, scope: scopeS2, generation: convId, lastActivityAt: Date.now(),
    messages: [{
      id: msgId2, role: "assistant", content: "Bad",
      sceneNavigation: {
        question: "Q",
        destinations: [{ scene_id: 42, scene_key: "https://evil.test", scene_title: "Nhà bia", reason: "R" }],
      },
    }],
  });
  assert.equal(readGuestConversation(store, scopeS2), null);
});

test("streaming transport sends scene_navigation intents for guest and signed-in accounts and aborts late replies", async (t) => {
  browser(t, "signed-in-jwt");
  const sentPayloads: Array<{ url: string; auth: string | null; body: Record<string, unknown> }> = [];
  const replyContext = { scene_id: 42, scene_key: "s2", scene_title: "Nhà bia", mode: "scene" as const };
  globalThis.fetch = async (url, init) => {
    const headers = new Headers(init?.headers);
    sentPayloads.push({
      url: String(url),
      auth: headers.get("Authorization"),
      body: JSON.parse(String(init?.body ?? "{}")),
    });
    return sseResponse([
      { type: "status", stage: "analyzing" },
      {
        type: "result",
        data: {
          conversation_id: convId, message_id: msgId, answer: "Giải thích về Bia Khiêm Cung Ký.",
          sources: [{ chunk_id: "p1", doc: "Bia Khiêm Cung Ký", text: "Văn bia tự thuật", active_area_id: "lang-tu-duc" }],
          answer_type: "answered", follow_up_questions: [],
          needs_user_choice: false, abstained: false, active_area_id: "lang-tu-duc",
          reply_context: replyContext, scene_navigation: null,
        },
      },
    ]);
  };

  const arrived = await sendChatMessageWithProgress(
    {
      message: "Bia Khiêm Cung Ký có ý nghĩa gì?",
      active_area_id: "lang-tu-duc",
      heritage_id: 7,
      tour_context: { scene_id: 42, mode: "scene", highlight_id: null, narration: "not_started" },
      scene_navigation: { action: "arrived", question: "Bia Khiêm Cung Ký có ý nghĩa gì?", target_scene_id: 42 },
    },
    () => {},
    undefined,
    true,
  );
  assert.equal(sentPayloads[0].auth, "Bearer signed-in-jwt");
  assert.match(sentPayloads[0].url, /\/chat\/message\/stream$/);
  assert.deepEqual(sentPayloads[0].body.scene_navigation, {
    action: "arrived", question: "Bia Khiêm Cung Ký có ý nghĩa gì?", target_scene_id: 42,
  });
  assert.equal(arrived.sceneNavigation, undefined);

  const controller = new AbortController();
  globalThis.fetch = async (_url, init) => new Promise<Response>((_resolve, reject) => {
    init?.signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")));
  });
  const pending = sendChatMessageWithProgress(
    {
      message: "Câu hỏi cũ",
      active_area_id: "lang-tu-duc",
      heritage_id: 7,
      tour_context: { scene_id: 31, mode: "scene", highlight_id: null, narration: "not_started" },
      scene_navigation: { action: "suggest" },
    },
    () => {},
    controller.signal,
    false,
  );
  controller.abort();
  await assert.rejects(pending, /AbortError|Aborted/);
});
