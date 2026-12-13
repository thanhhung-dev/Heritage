import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { run, options } from '../scripts/fe-browser-load.mjs';

// Fixture only: validates orchestration, never application performance.
test('real Chrome executes fixture journey and retains completion evidence', {
  skip: !process.env.FE_BROWSER_FIXTURE_TEST || !process.env.PLAYWRIGHT_MODULE,
  timeout: 90000,
}, async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'heritage-fe-fixture-'));
  const server = createServer((req, res) => {
    res.setHeader('content-type', 'text/html');
    res.end('<!doctype html><html><body><main><h1>TEST FIXTURE</h1>' +
      '<a href="/content/lang-tu-duc/s0" aria-label="Start the heritage experience">Start</a>' +
      '<nav role="tablist" aria-label="Tour navigation">' + ['s0', 's2', 's3'].map(key =>
        '<a role="tab" href="/content/lang-tu-duc/' + key + '">' + key + '</a>').join('') + '</nav>' +
      '<script>window.__heritageBenchmark={marks:{"model-ready":1},frames:[],capture:false};' +
      'setInterval(()=>{const b=window.__heritageBenchmark;if(b.capture)b.frames.push({at:performance.now()});},20);' +
      'document.querySelectorAll("nav a").forEach(a=>a.onclick=e=>{e.preventDefault();history.pushState({},"",a.getAttribute("href"));});' +
      '</script></main></body></html>');
  });
  try {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const origin = 'http://127.0.0.1:' + server.address().port;
    const output = path.join(root, 'run');
    const config = options(['--origin', origin, '--output', output, '--hold', '10', '--timeout', '10']);
    const result = await run(config);
    assert.equal(result.status, 'complete', JSON.stringify(result.events));
    assert.equal(result.peakLive, 1);
    assert.equal(result.journeysFailed, 0);
    assert.equal(result.stages[0].coveredSessions, 1);
    assert.ok(result.stages[0].heldSec >= 10);
    assert.ok(result.metrics['Model ready'].count >= 1);
    assert.match(await readFile(path.join(output, 'dashboard.html'), 'utf8'), /chưa đạt 1.000 phiên/);
    assert.ok((await readFile(path.join(output, 'pages.jsonl'), 'utf8')).includes('domContentLoadedMs'));
    await assert.rejects(run(config), { code: 'EEXIST' });
  } finally {
    await new Promise(resolve => server.close(resolve));
    await rm(root, { recursive: true, force: true });
  }
});
