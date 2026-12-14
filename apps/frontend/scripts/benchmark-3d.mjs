/** Sequential browser benchmark. See benchmark-3d.md for setup and interpretation. */
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { pathToFileURL } from 'node:url';
import { hasAssetFailures, publicUrl, summarizeFrames, toCsv } from './benchmark-3d-utils.mjs';

function argument(name, fallback) {
  const index = process.argv.indexOf(name);
  if (index < 0) return fallback;
  const value = process.argv[index + 1];
  if (!value || value.startsWith('--')) throw Error('Missing value for ' + name);
  return value;
}
if (process.argv.includes('--help')) {
  console.log('node scripts/benchmark-3d.mjs --origin URL --slug SLUG [--seconds 10] [--timeout 180] [--output DIR] [--channel chrome] [--headless]');
  process.exit(0);
}
const origin = new URL(argument('--origin', process.env.FRONTEND_URL));
if (!['http:', 'https:'].includes(origin.protocol) || origin.username || origin.password || origin.search || origin.hash || origin.pathname !== '/') {
  throw Error('--origin must be an HTTP(S) origin without a path, query or credentials');
}
const slug = argument('--slug', process.env.HERITAGE_SLUG);
if (!slug || slug.includes('/')) throw Error('Provide --slug for a published heritage with a 3D model');
const seconds = Number(argument('--seconds', '10'));
const timeout = Number(argument('--timeout', '180')) * 1000;
if (!Number.isFinite(seconds) || seconds < 3 || seconds > 60 || !Number.isFinite(timeout) || timeout < 1000 || timeout > 600000) {
  throw Error('--seconds must be 3..60; --timeout must be 1..600 seconds');
}
const output = path.resolve(argument('--output', 'benchmark-3d-' + new Date().toISOString().replaceAll(':', '-')));
const channel = argument('--channel', 'chrome');
const headless = process.argv.includes('--headless');
let chromium;
try {
  const modulePath = process.env.PLAYWRIGHT_MODULE;
  ({ chromium } = await import(modulePath ? pathToFileURL(path.resolve(modulePath)).href : 'playwright'));
} catch (cause) {
  throw Error('Playwright unavailable. Set PLAYWRIGHT_MODULE to an existing playwright/index.mjs; see benchmark-3d.md.', { cause });
}
await mkdir(output, { recursive: true });
const browser = await chromium.launch({ channel, headless });
const report = {
  version: 1, startedAt: new Date().toISOString(), origin: origin.origin, slug,
  browserVersion: browser.version(), channel, headless,
  machine: { platform: os.platform(), arch: os.arch(), cpu: os.cpus()[0]?.model, logicalCpus: os.cpus().length, totalMemoryBytes: os.totalmem() },
  viewport: { width: 1440, height: 900, deviceScaleFactor: 1 },
  secondsPerScene: seconds, runs: [],
};
const rows = [];
let failed = false;
try {
  const browserCdp = await browser.newBrowserCDPSession();
  report.gpu = (await browserCdp.send('SystemInfo.getInfo')).gpu;
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1, serviceWorkers: 'block', reducedMotion: 'no-preference' });
  const page = await context.newPage();
  await page.addInitScript(() => {
    document.addEventListener('visibilitychange', () => {
      const state = window.__heritageBenchmark;
      if (state?.capture && document.hidden) state.hiddenDuringCapture = true;
    });
  });
  page.setDefaultTimeout(timeout);
  const cdp = await context.newCDPSession(page);
  await cdp.send('Network.enable');
  // Routing disables HTTP caching. Do not use page.route() in these runs.
  const requests = new Map();
  let currentRun;
  const assetPattern = /\.(?:glb|gltf|bin|ktx2|basis|wasm)(?:[?#]|$)|\/three\/(?:basis|draco)\//i;
  cdp.on('Network.requestWillBeSent', event => {
    if (!currentRun || !assetPattern.test(event.request.url)) return;
    const resource = { url: publicUrl(event.request.url), method: event.request.method, startedAt: event.timestamp, status: null, fromDiskCache: false, fromMemoryCache: false, bytesOnWire: null, durationMs: null, error: null };
    requests.set(event.requestId, resource);
    currentRun.resources.push(resource);
  });
  cdp.on('Network.requestServedFromCache', event => {
    const resource = requests.get(event.requestId);
    if (resource) resource.fromMemoryCache = true;
  });
  cdp.on('Network.responseReceived', event => {
    const resource = requests.get(event.requestId);
    if (!resource) return;
    resource.status = event.response.status;
    resource.fromDiskCache = Boolean(event.response.fromDiskCache);
    resource.fromServiceWorker = Boolean(event.response.fromServiceWorker);
  });
  cdp.on('Network.loadingFinished', event => {
    const resource = requests.get(event.requestId);
    if (!resource) return;
    resource.durationMs = (event.timestamp - resource.startedAt) * 1000;
    resource.bytesOnWire = event.encodedDataLength;
    delete resource.startedAt;
  });
  cdp.on('Network.loadingFailed', event => {
    const resource = requests.get(event.requestId);
    if (resource) { resource.error = event.errorText; delete resource.startedAt; }
  });
  page.on('pageerror', error => currentRun?.errors.push({ type: 'pageerror', message: error.message }));
  page.on('response', response => {
    if (response.status() >= 400) currentRun?.errors.push({ type: 'http', status: response.status(), url: publicUrl(response.url()) });
  });
  page.on('requestfailed', request => {
    currentRun?.requestFailures.push({ url: publicUrl(request.url()), error: request.failure()?.errorText });
  });
  const url = origin.origin + '/content/' + encodeURIComponent(slug) + '?benchmark=1';
  for (const cache of ['browser-cold', 'browser-warm']) {
    currentRun = { cache, resources: [], errors: [], requestFailures: [], scenes: [], status: 'running' };
    report.runs.push(currentRun);
    requests.clear();
    console.log('Starting ' + cache + ': ' + publicUrl(url));
    try {
      await page.goto(url, { waitUntil: 'domcontentloaded', timeout });
      await page.bringToFront();
      await page.waitForFunction(() => {
        const state = window.__heritageBenchmark;
        return state?.marks['model-error'] !== undefined || (
          state?.marks['model-ready'] !== undefined && state.marks['first-model-render'] !== undefined &&
          state.marks['textures-settled'] !== undefined && state.marks['refinement-drained'] !== undefined
        );
      }, null, { timeout });
      const initial = await page.evaluate(() => window.__heritageBenchmark);
      if (initial.marks['model-error'] !== undefined) throw Error('Initial model load failed');
      currentRun.loadMarksMsSinceNavigation = initial.marks;
      rows.push({ cache, scenePath: '[load]', ...initial.marks });
      await page.getByRole('link', { name: 'Start the heritage experience', exact: true }).click();
      await page.waitForURL(url => url.pathname.endsWith('/s0'));
      const navigation = page.getByRole('tablist', { name: 'Tour navigation', exact: true });
      await navigation.waitFor();
      const scenePaths = await navigation.locator('a[href]').evaluateAll(links => [...new Set(links.map(link => new URL(link.href).pathname))].slice(0, 3));
      if (!scenePaths.length) throw Error('No scene links found');
      for (const scenePath of scenePaths) {
        await page.evaluate(() => {
          const state = window.__heritageBenchmark;
          if (!state) throw Error('Benchmark engine unavailable');
          state.frames = []; state.capture = true; state.droppedSamples = 0; state.hiddenDuringCapture = document.hidden;
          state.marks['sample-start'] = performance.now();
        });
        await navigation.locator('a[href="' + scenePath + '"]').click();
        await page.waitForURL(url => url.pathname === scenePath);
        // Timed window intentionally includes transitions and real playback stalls.
        await page.waitForTimeout(seconds * 1000);
        const sample = await page.evaluate(() => {
          const state = window.__heritageBenchmark;
          if (!state) throw Error('Benchmark engine disappeared');
          state.capture = false;
          return { start: state.marks['sample-start'], end: performance.now(), frames: state.frames, droppedSamples: state.droppedSamples, hidden: document.hidden || state.hiddenDuringCapture, userAgent: navigator.userAgent };
        });
        if (sample.hidden || sample.droppedSamples) throw Error('Invalid capture: hidden page or frame buffer overflow');
        await page.getByLabel('Loading', { exact: true }).waitFor({ state: 'hidden', timeout });
        await page.getByLabel('Loading texture', { exact: true }).waitFor({ state: 'hidden', timeout });
        const summary = summarizeFrames(sample.frames, sample.start, sample.end);
        if (!summary.renderedFrames) throw Error('No rendered frames for ' + scenePath);
        currentRun.scenes.push({ scenePath, ...sample, summary });
        rows.push({ cache, scenePath, ...summary });
        console.log(cache + ' ' + scenePath + ': ' + summary.renderedFps.toFixed(1) + ' rendered frames/s');
      }
      await page.screenshot({ path: path.join(output, cache + '.png') });
      if (currentRun.errors.length || hasAssetFailures(currentRun.resources)) {
        throw Error('Browser or asset errors recorded; see report.json');
      }
      currentRun.status = 'complete';
    } catch (error) {
      currentRun.status = 'failed';
      currentRun.failure = error.message;
      failed = true;
      console.error(cache + ' failed: ' + error.message);
      break;
    } finally {
      await writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2));
      await writeFile(path.join(output, 'scenes.csv'), toCsv(rows));
    }
  }
} finally {
  await browser.close();
}
console.log('Report: ' + output);
if (failed) process.exitCode = 1;
