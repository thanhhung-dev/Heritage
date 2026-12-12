import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test, { after } from "node:test";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";

const require = createRequire(import.meta.url);
const previousCssLoader = require.extensions[".css"];
const previousReact = Reflect.get(globalThis, "React");
require.extensions[".css"] = (module) => {
  module.exports = { __esModule: true, default: new Proxy({}, { get: (_target, key) => String(key) }) };
};
Reflect.set(globalThis, "React", React);
const { ChatToggleButton } = require("../features/chat/components/ChatToggleButton") as typeof import("../features/chat/components/ChatToggleButton");
after(() => {
  if (previousCssLoader) require.extensions[".css"] = previousCssLoader;
  else delete require.extensions[".css"];
  if (previousReact === undefined) Reflect.deleteProperty(globalThis, "React");
  else Reflect.set(globalThis, "React", previousReact);
});

test("closed Ask AI trigger shows the grounded scene question as the invitation", () => {
  const question = "Vì sao bia đá ở Lăng Tự Đức có hai tên gọi?";
  const html = renderToStaticMarkup(React.createElement(ChatToggleButton, {
    panelId: "chat", open: false, online: true, question, onClick() {},
  }));
  assert.match(html, /data-chat-trigger/);
  assert.match(html, /class="triggerAlert"/);
  assert.match(html, /Gợi ý khám phá/);
  assert.ok(html.includes(question));
  assert.ok(html.indexOf('class="triggerAlert"') < html.indexOf('class="triggerBot"'));
  assert.match(html, /Ask AI/);
  assert.match(html, /aria-expanded="false"/);
});

test("trigger keeps its original invitation without a question or when chat is open", () => {
  const closed = renderToStaticMarkup(React.createElement(ChatToggleButton, {
    panelId: "chat", open: false, online: true, onClick() {},
  }));
  const opened = renderToStaticMarkup(React.createElement(ChatToggleButton, {
    panelId: "chat", open: true, online: true, question: "Câu hỏi không được hiện", onClick() {},
  }));
  const offline = renderToStaticMarkup(React.createElement(ChatToggleButton, {
    panelId: "chat", open: false, online: false, question: "Câu hỏi không được hiện", onClick() {},
  }));
  assert.match(closed, /Ask AI/);
  assert.doesNotMatch(closed, /data-has-question="true"/);
  assert.doesNotMatch(closed, /class="triggerAlert"/);
  assert.doesNotMatch(opened, /Câu hỏi không được hiện/);
  assert.doesNotMatch(offline, /Câu hỏi không được hiện/);
});
