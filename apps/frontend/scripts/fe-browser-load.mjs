/** Browser workload, never an HTTP-only substitute. See fe-browser-load.md. */
import { mkdir, readFile, writeFile, appendFile, rename } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { pathToFileURL } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { metricSummary, renderDashboard } from './fe-dashboard.mjs';
import { publicUrl } from './benchmark-3d-utils.mjs';

export function options(argv) {
  const allowed = new Set(['--origin', '--slug', '--output', '--max', '--hold', '--spawn', '--timeout', '--local-summary']);
  const args = {};
  for (let i = 0; i < argv.length; i += 2) {
    if (!allowed.has(argv[i]) || !argv[i + 1] || argv[i + 1].startsWith('--')) throw Error('Unknown/missing argument: ' + argv[i]);
    args[argv[i].slice(2)] = argv[i + 1];
  }
  const url = new URL(args.origin);
  if (url.username || url.password || url.pathname !== '/' || url.search || url.hash ||
      !(url.protocol === 'https:' || (url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)))) throw Error('Use HTTPS origin without credentials/path; HTTP only for loopback');
  if (!args.output) throw Error('--output must be a new directory');
  const slug = args.slug ?? 'lang-tu-duc';
  if (!/^[a-z0-9-]+$/.test(slug)) throw Error('Invalid slug');
  const numeric = (name, fallback, min, max) => {
    const value = Number(args[name] ?? fallback);
    if (!Number.isInteger(value) || value < min || value > max) throw Error(`--${name} must be ${min}..${max}`);
    return value;
  };
  const max = numeric('max', 1, 1, 1000);
  return { origin: url.origin, slug, output: path.resolve(args.output), max, hold: numeric('hold', 120, 10, 600), spawn: numeric('spawn', 1, 1, 10), timeout: numeric('timeout', 120, 10, 300) * 1000, localSummary: args['local-summary'], stages: [...new Set([1, 10, 50, 100, 250, 500, 750, max].filter(n => n <= max))].sort((a, b) => a - b) };
}

export function stopReason(points, now) {
  const recent = points.filter(p => now - p.elapsedSec <= 10);
  if (!recent.length) return null;
  const newest = recent.at(-1);
  if (newest.cpuPercent >= 95 || newest.freeMemoryPercent < 8 || newest.lagMs >= 2000) return 'generator_saturated';
  const oldest = recent[0];
  const done = newest.completed + newest.failed - oldest.completed - oldest.failed;
  if (done >= 20 && (newest.failed - oldest.failed) / done >= 0.05) return 'journey_failure_threshold';
  return null;
}

function systemCpu() {
  const times = os.cpus().map(cpu => cpu.times);
  return { idle: times.reduce((s, t) => s + t.idle, 0), total: times.reduce((s, t) => s + Object.values(t).reduce((a, b) => a + b, 0), 0) };
}
const cleanError = error => String(error?.message ?? error).replace(/https?:\/\/[^\s"'<>]+/g, publicUrl).slice(0, 500);

export async function run(config) {
  // Refuse to overwrite any prior evidence. Validate/import tooling before launching.
  const modulePath = process.env.PLAYWRIGHT_MODULE;
  const { chromium } = await import(modulePath ? pathToFileURL(path.resolve(modulePath)).href : 'playwright');
  const local = config.localSummary ? JSON.parse(await readFile(config.localSummary, 'utf8')) : undefined;
  await mkdir(config.output, { recursive: false });
  const started = Date.now();
  const report = { version: 1, origin: config.origin, slug: config.slug, status: 'running', startedAt: new Date().toISOString(), config,
    machine: { cpu: os.cpus()[0]?.model, logicalCpus: os.cpus().length, totalMemoryBytes: os.totalmem() },
    peakLive: 0, journeysCompleted: 0, journeysFailed: 0, browserErrors: 0, httpErrors: 0, networkErrors: 0, abortedRequests: 0, metrics: {}, stages: [], timeline: [], events: [] };
  const browsers = [], sessions = [], workers = [], values = {};
  let stopped = false, target = 0, live = 0, stage, unhealthySince, cpu = systemCpu(), lastTick = Date.now(), journal = Promise.resolve();
  const elapsed = () => (Date.now() - started) / 1000;
  const log = (file, value) => { journal = journal.then(() => appendFile(path.join(config.output, file), JSON.stringify(value) + '\n')); };
  const event = (type, detail) => { const e = { at: new Date().toISOString(), type, detail }; report.events = [...report.events.slice(-49), e]; log('events.jsonl', e); };
  const stop = reason => { if (!stopped) { stopped = true; report.reason = reason; event('stop', reason); } };
  const interrupt = () => stop('interrupted');
  process.once('SIGINT', interrupt); process.once('SIGTERM', interrupt);
  const record = (key, value) => { if (Number.isFinite(value)) { const a = values[key] ??= []; a.push(value); if (a.length > 20000) a.shift(); } };
  const snapshot = async () => {
    report.updatedAt = new Date().toISOString();
    report.metrics = Object.fromEntries(Object.entries(values).map(([k, v]) => [k, metricSummary(v)]));
    await writeFile(path.join(config.output, 'summary.json.tmp'), JSON.stringify(report, null, 2));
    await rename(path.join(config.output, 'summary.json.tmp'), path.join(config.output, 'summary.json'));
    await writeFile(path.join(config.output, 'dashboard.html.tmp'), renderDashboard({ local, load: report }));
    await rename(path.join(config.output, 'dashboard.html.tmp'), path.join(config.output, 'dashboard.html'));
    await journal;
  };
  let monitor;
  try {
    await snapshot();
    const tick = async () => {
      const now = Date.now(), nextCpu = systemCpu();
      const sample = { elapsedSec: elapsed(), target, live, completed: report.journeysCompleted, failed: report.journeysFailed,
        cpuPercent: nextCpu.total > cpu.total ? 100 * (1 - (nextCpu.idle - cpu.idle) / (nextCpu.total - cpu.total)) : 0,
        freeMemoryPercent: os.freemem() / os.totalmem() * 100, lagMs: Math.max(0, now - lastTick - 1000) };
      cpu = nextCpu; lastTick = now;
      report.timeline.push(sample); log('timeline.jsonl', sample);
      if (stage?.holdStarted) stage.minLive = Math.min(stage.minLive, live);
      const reason = stopReason(report.timeline, sample.elapsedSec);
      if (reason) { unhealthySince ??= sample.elapsedSec; if (sample.elapsedSec - unhealthySince >= 30) stop(reason); } else unhealthySince = undefined;
      if (elapsed() > 3600) stop('time_limit');
      await snapshot();
    };
    monitor = (async () => {
      while (!stopped) { await delay(1000); try { await tick(); } catch (error) { stop('monitor_error'); console.error(cleanError(error)); } }
    })();
    async function journey(session) {
      const { page } = session;
      const before = session.errors;
      const visit = async route => {
        const response = await page.goto(config.origin + route, { waitUntil: 'domcontentloaded', timeout: config.timeout });
        if (!response?.ok() || new URL(page.url()).origin !== config.origin || new URL(page.url()).pathname !== route.split('?')[0]) throw Error('Navigation failed or redirected: ' + route);
        await page.locator('main').first().waitFor({ state: 'visible' });
      };
      for (const route of ['/', '/explore', '/library']) {
        await visit(route);
        await page.waitForTimeout(1000);
        const metrics = await page.evaluate(() => {
          const nav = performance.getEntriesByType('navigation')[0];
          return { domContentLoadedMs: nav?.domContentLoadedEventEnd, ttfbMs: nav?.responseStart, lcpMs: window.__feVitals?.lcp ?? null, cls: window.__feVitals?.cls ?? null, overflow: document.documentElement.scrollWidth > innerWidth + 1, width: innerWidth };
        });
        log('pages.jsonl', { at: new Date().toISOString(), session: session.id, route, status: 200, ...metrics });
        record(route + ' DOMContentLoaded', metrics.domContentLoadedMs);
        if (metrics.overflow) throw Error('Horizontal overflow: ' + route);
      }
      await visit('/content/' + config.slug + '?benchmark=1');
      await page.waitForFunction(() => window.__heritageBenchmark?.marks['model-ready'] !== undefined || window.__heritageBenchmark?.marks['model-error'] !== undefined, null, { timeout: config.timeout });
      const marks = await page.evaluate(() => window.__heritageBenchmark.marks);
      if (marks['model-error'] !== undefined) throw Error('Model load failed');
      record('Model ready', marks['model-ready']);
      await page.getByRole('link', { name: 'Start the heritage experience', exact: true }).click();
      await page.waitForURL(url => url.pathname.endsWith('/s0'));
      const nav = page.getByRole('tablist', { name: 'Tour navigation', exact: true });
      await nav.waitFor({ state: 'visible' });
      await nav.locator('a[href]').first().waitFor({ state: 'visible' });
      const routes = await nav.locator('a[href]').evaluateAll(links => [...new Set(links.map(a => new URL(a.href).pathname))].slice(0, 3));
      if (routes.length !== 3) throw Error('Expected three distinct tour scenes');
      for (const route of routes) {
        const start = Date.now();
        await nav.locator(`a[href="${route}"]`).click();
        await page.waitForURL(url => url.pathname === route);
        await page.getByLabel('Loading', { exact: true }).waitFor({ state: 'hidden' });
        await page.getByLabel('Loading texture', { exact: true }).waitFor({ state: 'hidden' });
        // Verify actual renderer submission; URL changes alone do not prove 3D renders.
        await page.evaluate(() => { const b = window.__heritageBenchmark; if (!b) throw Error('Benchmark missing'); b.frames = []; b.capture = true; });
        await page.waitForFunction(() => window.__heritageBenchmark?.frames.length > 0);
        await page.evaluate(() => { window.__heritageBenchmark.capture = false; window.__heritageBenchmark.frames = []; });
        record('Scene transition', Date.now() - start);
        await page.waitForTimeout(2000);
      }
      if (session.errors !== before) throw Error('JS/HTTP/network error during journey; see events');
    }
    async function addSession(id) {
      if (id % 20 === 0) {
        const browser = await chromium.launch({ channel: 'chrome', headless: true, timeout: config.timeout });
        if (stopped) { await browser.close(); return; }
        report.browserVersion ??= browser.version();
        browsers.push(browser);
        browser.on('disconnected', () => { if (!stopped) stop('browser_disconnected'); });
      }
      const context = await browsers.at(-1).newContext({ viewport: id % 2 ? { width: 390, height: 844 } : { width: 1440, height: 900 }, serviceWorkers: 'block' });
      const session = { id, context, page: null, errors: 0 }; sessions.push(session);
      if (stopped) return;
      const page = session.page = await context.newPage();
      page.setDefaultTimeout(config.timeout);
      await page.addInitScript(() => {
        window.__feVitals = { lcp: null, cls: 0 };
        new PerformanceObserver(list => { for (const e of list.getEntries()) window.__feVitals.lcp = e.startTime; }).observe({ type: 'largest-contentful-paint', buffered: true });
        new PerformanceObserver(list => { for (const e of list.getEntries()) if (!e.hadRecentInput) window.__feVitals.cls += e.value; }).observe({ type: 'layout-shift', buffered: true });
      });
      const errorEvent = (type, detail) => { session.errors++; report[type]++; event(type, `session ${id}: ${detail}`); };
      page.on('pageerror', e => errorEvent('browserErrors', cleanError(e)));
      page.on('response', r => { if (r.status() >= 400) errorEvent('httpErrors', `${r.status()} ${publicUrl(r.url())}`); });
      page.on('requestfailed', r => {
        if (r.failure()?.errorText === 'net::ERR_ABORTED') { report.abortedRequests++; return; }
        errorEvent('networkErrors', `${r.failure()?.errorText} ${publicUrl(r.url())}`);
      });
      page.on('crash', () => { errorEvent('browserErrors', 'page crashed'); stop('page_crashed'); });
      page.on('close', () => { if (!stopped) stop('page_closed'); });
      live++; report.peakLive = Math.max(report.peakLive, live);
      workers.push((async () => {
        try {
          while (!stopped) {
            const currentStage = stage;
            try { await journey(session); if (!stopped) { report.journeysCompleted++; currentStage.completed++; if (stage === currentStage && stage.holdStarted) stage.covered.add(id); } }
            catch (error) { if (!stopped) { report.journeysFailed++; currentStage.failed++; event('journeyFailed', `session ${id}: ${cleanError(error)}`); } }
            if (!stopped) await delay(3000);
          }
        } finally { live--; }
      })());
    }
    for (target of config.stages) {
      if (stopped) break;
      const covered = new Set();
      stage = { target, complete: false, startedSec: elapsed(), heldSec: 0, minLive: null, completed: 0, failed: 0 };
      // Set is private, never serialized.
      Object.defineProperty(stage, 'covered', { value: covered });
      report.stages.push(stage);
      event('stage', `target ${target}`);
      const rampDeadline = Date.now() + target / config.spawn * 1000 + config.timeout + 60000;
      while (sessions.length < target && !stopped) {
        if (Date.now() > rampDeadline) { stop('generator_target_not_reached'); break; }
        if (unhealthySince !== undefined) { await delay(1000); continue; }
        await addSession(sessions.length); await delay(1000 / config.spawn);
      }
      if (stopped) break;
      if (live !== target) { stop('generator_target_not_reached'); break; }
      stage.holdStarted = elapsed(); stage.minLive = live;
      const holdDeadline = Date.now() + (config.hold * 1000) + 6 * config.timeout;
      while (!stopped && (elapsed() - stage.holdStarted < config.hold || covered.size < target)) {
        stage.heldSec = elapsed() - stage.holdStarted;
        if (Date.now() > holdDeadline) { stop('journey_coverage_not_reached'); break; }
        await delay(250);
      }
      stage.heldSec = elapsed() - stage.holdStarted; stage.coveredSessions = covered.size;
      stage.complete = !stopped && stage.minLive === target && covered.size === target;
    }
    if (!stopped) { report.status = 'complete'; stop('maximum_stage_completed'); }
  } catch (error) { stop('runner_error'); event('runnerError', cleanError(error)); }
  finally {
    stopped = true;
    await monitor;
    if (report.status !== 'complete') report.status = 'incomplete';
    // Closing contexts cancels navigation/waits, preserving partial evidence on interruption.
    await Promise.allSettled(sessions.map(s => s.context.close()));
    await Promise.allSettled(workers);
    await Promise.allSettled(browsers.map(b => b.close()));
    process.removeListener('SIGINT', interrupt); process.removeListener('SIGTERM', interrupt);
    report.finishedAt = new Date().toISOString();
    await snapshot();
  }
  return report;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  if (process.argv.includes('--help')) {
    console.log('node scripts/fe-browser-load.mjs --origin HTTPS_ORIGIN --output NEW_DIR [--slug lang-tu-duc] [--max 1..1000] [--hold 120] [--spawn 1] [--timeout 120] [--local-summary FILE]');
  } else {
    const report = await run(options(process.argv.slice(2)));
    console.log(`Dashboard: ${report.config.output}/dashboard.html (${report.status}: ${report.reason})`);
    if (report.status !== 'complete' || report.journeysFailed || report.browserErrors || report.httpErrors || report.networkErrors) process.exitCode = 2;
  }
}
