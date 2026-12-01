import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test, { after } from "node:test";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { Message, Source } from "../features/chat/types";

// Node's renderer has no CSS pipeline; keep the real components and replace only styles.
const require = createRequire(import.meta.url);
const previousCssLoader = require.extensions[".css"];
const previousReact = Reflect.get(globalThis, "React");
require.extensions[".css"] = (module) => {
  module.exports = { __esModule: true, default: new Proxy({}, { get: (_target, key) => String(key) }) };
};
Reflect.set(globalThis, "React", React);
const { ChatView } = require("../features/chat/components/ChatView") as typeof import("../features/chat/components/ChatView");
const { ChatMessageList } = require("../features/chat/components/ChatMessageList") as typeof import("../features/chat/components/ChatMessageList");
after(() => {
  if (previousCssLoader) require.extensions[".css"] = previousCssLoader;
  else delete require.extensions[".css"];
  if (previousReact === undefined) Reflect.deleteProperty(globalThis, "React");
  else Reflect.set(globalThis, "React", previousReact);
});

type SourceMessage = Message & { createdAt: string };

const wikiUrl = "https://vi.wikipedia.org/wiki/Tu_Duc";
const message = (sources?: Source[], role: Message["role"] = "assistant"): SourceMessage => ({
  id: "answer-fixture", role, content: "Câu trả lời từ tư liệu.", sources,
  createdAt: "2026-12-01T10:00:00Z",
});
const views = {
  standalone: (messages: SourceMessage[]) => renderToStaticMarkup(React.createElement(ChatView, {
    messages, input: "", loading: false, progress: null, onInputChange() {}, onSend() {},
  })),
};

for (const [name, render] of Object.entries(views)) {
  test(`${name}: displays cited web URLs below the assistant answer`, () => {
    const html = render([message([{ doc: "Tư liệu Wikipedia", url: wikiUrl, source_type: "web" }])]);
    assert.ok(html.includes(`href="${wikiUrl}"`));
    assert.ok(html.indexOf("Câu trả lời từ tư liệu.") < html.indexOf(`href="${wikiUrl}"`));
    assert.match(html, /Nguồn web chưa được thẩm định/);
    assert.match(html, /target="_blank"/);
    assert.match(html, /rel="noopener noreferrer"/);
  });

  test(`${name}: displays RAG URLs with either kb or legacy source metadata`, () => {
    for (const source_type of ["kb", undefined] as const) {
      const html = render([message([{ doc: "Nguồn nội bộ", url: wikiUrl, source_type }])]);
      assert.ok(html.includes(`href="${wikiUrl}"`));
      assert.doesNotMatch(html, /Nguồn web chưa được thẩm định/);
    }
  });

  test(`${name}: deduplicates the same URL across source types`, () => {
    const html = render([message([
      { doc: "Nguồn từ RAG", url: wikiUrl, source_type: "kb" },
      { doc: "Nguồn từ web", url: wikiUrl, source_type: "web" },
    ])]);
    assert.equal(html.split(`href="${wikiUrl}"`).length - 1, 1);
  });

  test(`${name}: rejects unsafe and missing source URLs`, () => {
    const html = render([message([
      { url: "javascript:alert(1)" }, { url: "data:text/html,unsafe" },
      { url: "https://user:secret@example.test/source" }, { url: "not-a-url" }, {},
    ])]);
    assert.doesNotMatch(html, /aria-label="Nguồn của câu trả lời"/);
    assert.doesNotMatch(html, /href="(?:javascript:|data:text\/html|https:\/\/user:)/);
  });

  test(`${name}: never invents sources or adds them to user messages`, () => {
    for (const messages of [[message()], [message([])], [message([{ url: wikiUrl }], "user")]]) {
      const html = render(messages);
      assert.doesNotMatch(html, /aria-label="Nguồn của câu trả lời"/);
      assert.ok(!html.includes(`href="${wikiUrl}"`));
    }
  });
}

// The overlay shows clickable website icons without long source-title labels.
test("tour: displays clickable source icons without title labels", () => {
  const html = renderToStaticMarkup(React.createElement(ChatMessageList, {
    messages: [{ ...message([{ doc: "Tư liệu Wikipedia", url: wikiUrl, source_type: "web" }]), id: "mila-welcome" }],
    sending: false, progress: null, hideWelcome: false, onSend() {},
  }));
  assert.match(html, /Câu trả lời từ tư liệu/);
  assert.match(html, /aria-label="Nguồn của câu trả lời"/);
  assert.ok(html.includes(`href="${wikiUrl}"`));
  assert.match(html, /favicon\.ico/);
  assert.doesNotMatch(html, /class="sourceTitle"/);
  assert.match(html, /target="_blank"/);
});


test("tour: shows website icons only for web-research sources", () => {
  const render = (sources: Source[]) => renderToStaticMarkup(React.createElement(ChatMessageList, {
    messages: [{ ...message(sources), id: "mila-welcome" }],
    sending: false, progress: null, hideWelcome: false, onSend() {},
  }));
  for (const sources of [[], [{ url: wikiUrl, source_type: "kb" }], [{ url: wikiUrl }]] as Source[][]) {
    const html = render(sources);
    assert.doesNotMatch(html, /aria-label="Nguồn của câu trả lời"/);
    assert.ok(!html.includes(`href="${wikiUrl}"`));
  }
  const internalUrl = "https://example.com/internal-source";
  const mixed = render([
    { url: internalUrl, source_type: "kb" },
    { url: wikiUrl, source_type: "web" },
  ]);
  assert.ok(mixed.includes(`href="${wikiUrl}"`));
  assert.ok(!mixed.includes(`href="${internalUrl}"`));
});
