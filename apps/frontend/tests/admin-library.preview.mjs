/** Local-only identity fixture for the library browser regression. Never deploy this helper.
 * R2 reads/writes still use the real server credentials from frontend/.env.local.
 * Start: node tests/admin-library.preview.mjs
 * A separate dedicated Chrome and tests/admin-library.browser.mjs drive the UI.
 */
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
if (process.env.NODE_ENV === 'production') throw Error('The browser identity fixture is development-only.');
const require = createRequire(import.meta.url), frontend = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const webPort = Number(process.env.LIBRARY_PREVIEW_PORT ?? 3108), apiPort = Number(process.env.LIBRARY_FIXTURE_PORT ?? 3109);
for (const port of [webPort, apiPort]) if (!Number.isInteger(port) || port < 1024 || port > 65535) throw Error('Invalid preview port.');
process.env.NEXT_PUBLIC_API_URL = `http://127.0.0.1:${apiPort}/api`;
// Next loads the server R2 environment itself, after capturing this API override.
const permissions = ['admin.access', 'knowledge.read', 'knowledge.upload', 'knowledge.update', 'knowledge.delete', 'storage.read', 'storage.manage', 'storage.upload'];
const user = { account_id: 'r2-test-admin', username: 'R2 Test Admin', email: 'test@example.invalid', role: 'ADMIN', permissions };
const api = http.createServer((request, response) => {
  response.setHeader('Content-Type', 'application/json');
  response.setHeader('Access-Control-Allow-Origin', `http://localhost:${webPort}`);
  response.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
  if (request.method === 'OPTIONS') { response.writeHead(204); response.end(); return; }
  if (request.headers.authorization !== 'Bearer preview-only-token') { response.writeHead(401); response.end(JSON.stringify({ detail: 'Isolated test session required' })); return; }
  if (request.url === '/api/admin/me' || request.url === '/api/auth/me') { response.end(JSON.stringify(user)); return; }
  if (request.url.startsWith('/api/admin/documents?')) { response.end(JSON.stringify({ items: [], next_cursor: null })); return; }
  if (request.url === '/api/admin/library/states') { response.end('[]'); return; }
  response.writeHead(404); response.end(JSON.stringify({ detail: 'Not Found' }));
});
api.listen(apiPort, '127.0.0.1');
const config = require('../next.config.js');
const app = require('next')({ dev: true, dir: frontend, conf: { ...config, distDir: '.next/library-preview',
  // Keep browser and server bundles on the fixture API during HMR env reloads.
  env: { ...config.env, NEXT_PUBLIC_API_URL: `http://127.0.0.1:${apiPort}/api` } } });
let server;
await app.prepare(); server = http.createServer(app.getRequestHandler());
server.listen(webPort, '127.0.0.1', () => { console.log(`Library preview: http://localhost:${webPort}; isolated identity, real R2 storage.`); });
const close = () => { api.close(); server?.close(); process.exit(0); };
process.on('SIGINT', close); process.on('SIGTERM', close);
