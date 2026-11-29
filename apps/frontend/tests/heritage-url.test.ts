import assert from "node:assert/strict";
import test from "node:test";
import { fetchTourContent } from "../lib/heritage";

test("tour request uses a single URL encoding for a Unicode route slug", async (t) => {
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  const urls: string[] = [];
  globalThis.fetch = async (url) => {
    urls.push(String(url));
    return new Response(JSON.stringify({ modelUrl: null, payload: { heritage: { id: 48 } }, playback: {} }));
  };

  const routeSlug = encodeURIComponent("Ẩm Thực Huế");
  const tour = await fetchTourContent(routeSlug);

  assert.equal(tour.payload.heritage.id, 48);
  assert.ok(urls[0].endsWith(`/heritages/${routeSlug}/tour`), urls[0]);
});

test("ASCII and encoded percent signs keep their route identity", async (t) => {
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  const urls: string[] = [];
  globalThis.fetch = async (url) => {
    urls.push(String(url));
    return new Response(JSON.stringify({ modelUrl: null, payload: { heritage: { id: 1 } }, playback: {} }));
  };

  await fetchTourContent("lang-tu-duc");
  await fetchTourContent(encodeURIComponent("100% Huế"));

  assert.ok(urls[0].endsWith("/heritages/lang-tu-duc/tour"), urls[0]);
  assert.ok(urls[1].endsWith(`/heritages/${encodeURIComponent("100% Huế")}/tour`), urls[1]);
});
