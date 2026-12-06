/** Ant Design library UI smoke test for an isolated local Next preview and identity fixture.
 * Default: read-only root/grid/mobile checks. --write additionally tests an owned R2 prefix.
 * Requires a dedicated Chrome --remote-debugging-port=9233 and the local preview identity.
 * node tests/admin-library.browser.mjs --output <directory> [--write]
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { randomUUID } from 'node:crypto';
const argument = name => { const index = process.argv.indexOf(name); return index < 0 ? undefined : process.argv[index + 1]; };
const origin = argument('--origin') ?? 'http://localhost:3108';
if (!['localhost', '127.0.0.1'].includes(new URL(origin).hostname)) throw Error('This test requires an isolated local preview.');
const cdp = argument('--cdp') ?? 'http://127.0.0.1:9233', output = argument('--output');
if (output) fs.mkdirSync(output, { recursive: true });
const writes = process.argv.includes('--write'), token = 'preview-only-token', headers = { Authorization: 'Bearer ' + token };
const name = 'codex-antd-' + randomUUID().slice(0, 10), prefix = 'qa-library/' + name + '/', renamed = 'qa-library/' + name + '-renamed/';
const filenames = ['Di sản thử.md', 'inventory.json'], ownedFolders = new Set();
const folderName = 'Di sản upload', folderFiles = [folderName + '/source.md', folderName + '/nested/source.md'];
const uploadedFolderFiles = [...folderFiles, ...folderFiles.map(file => 'drop-target/' + file)];
let stagedFolder;
const key = prefix + filenames[0], content = '# Di sản thử nghiệm\n<script>window.untrustedSourceRan=true</script>';
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
async function api(url, init = {}) {
  const response = await fetch(origin + url, { ...init, signal: AbortSignal.timeout(25000), headers: { ...headers, ...(init.body ? { 'Content-Type': 'application/json' } : {}), ...init.headers } });
  const body = await response.json(); if (!response.ok) throw Error('API ' + response.status + ': ' + body.detail); return body;
}
const library = (action, fileKey) => '/api/admin/r2/library?' + new URLSearchParams({ action, key: fileKey });
async function cleanup() {
  for (const filename of [...filenames, ...uploadedFolderFiles]) {
    const fileKey = prefix + filename;
    assert.ok(fileKey.startsWith('qa-library/' + name + '/'));
    const response = await fetch(origin + library('object', fileKey), { headers });
    if (response.status === 404) continue;
    assert.equal(response.status, 200); const object = await response.json();
    await api(library('file', fileKey), { method: 'DELETE', headers: { 'If-Match': object.etag } });
  }
  for (const folder of ownedFolders) {
    assert.ok([prefix, renamed].includes(folder));
    const response = await fetch(origin + '/api/admin/r2/folders', { method: 'DELETE', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify({ space: 'knowledge', prefix: folder }) });
    assert.ok([200, 404].includes(response.status), 'Only empty owned test folders may be cleaned up.');
  }
}
const pages = await fetch(cdp + '/json/list').then(response => response.json());
const target = pages.find(page => page.type === 'page' && !page.url.startsWith('chrome://'));
assert.ok(target, 'Open a blank page in the dedicated test browser.');
const ws = new WebSocket(target.webSocketDebuggerUrl); await new Promise(resolve => { ws.onopen = resolve; });
let id = 0; const pending = new Map(), errors = [];
ws.onmessage = event => { const message = JSON.parse(event.data); if (message.id) { const item = pending.get(message.id); pending.delete(message.id); message.error ? item.reject(Error(JSON.stringify(message.error))) : item.resolve(message.result); }
  if (message.method === 'Fetch.requestPaused') {
    const blocked = new URL(message.params.request.url).searchParams.get('prefix') === '__antd_unavailable__/';
    void call(blocked ? 'Fetch.fulfillRequest' : 'Fetch.continueRequest', blocked ? { requestId: message.params.requestId, responseCode: 503,
      responseHeaders: [{ name: 'Content-Type', value: 'application/json' }], body: Buffer.from(JSON.stringify({ detail: 'Controlled R2 unavailable' })).toString('base64') }
      : { requestId: message.params.requestId }).catch(error => errors.push(error.message));
  }
  if (message.method === 'Runtime.exceptionThrown') errors.push(message.params.exceptionDetails.exception?.description ?? message.params.exceptionDetails.text); };
const call = (method, params = {}) => new Promise((resolve, reject) => { const requestId = ++id; pending.set(requestId, { resolve, reject }); ws.send(JSON.stringify({ id: requestId, method, params })); });
async function evaluate(expression) { const result = await call('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }); if (result.exceptionDetails) throw Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text); return result.result.value; }
async function wait(expression) {
  await call('Page.bringToFront');
  const until = Date.now() + 80000; let readRetries = 0;
  while (Date.now() < until) {
    try {
      if (!await evaluate('Boolean(document.body)')) { await pause(200); continue; }
      if (await evaluate('document.visibilityState==="hidden"')) await call('Page.bringToFront');
      if (await evaluate(expression)) return;
    } catch (error) { if (!/context|innerText/i.test(error.message)) throw error; await pause(200); continue; }
    // Exercise the visible retry control for transient real R2 read failures.
    // The controlled outage below has a different message and is not retried.
    if (readRetries < 2 && await evaluate('document.body.innerText.includes("Cannot read R2 storage")')) {
      await evaluate('Array.from(document.querySelectorAll("button")).find(e=>e.textContent.trim()==="Try again")?.click()'); readRetries += 1;
    }
    await pause(200);
  }
  throw Error('UI timeout: ' + expression + '\n' + await evaluate('document.body.innerText.slice(-1600)'));
}
const button = text => 'Array.from(document.querySelectorAll("button")).find(e=>e.textContent.trim()===' + JSON.stringify(text) + '&&e.getClientRects().length)';
const named = label => 'Array.from(document.querySelectorAll("button")).find(e=>e.getAttribute("aria-label")===' + JSON.stringify(label) + '&&e.getClientRects().length)';
const modal = 'Array.from(document.querySelectorAll(".ant-modal-wrap")).find(e=>getComputedStyle(e).display!=="none")';
const modalPrimary = '(' + modal + ')?.querySelector(".ant-modal-footer .ant-btn-primary")';
const menuItem = text => 'Array.from(document.querySelectorAll("[role=menuitem]")).find(e=>e.textContent.trim()===' + JSON.stringify(text) + '&&e.getClientRects().length)';
async function click(expression) { await wait('!!(' + expression + ')&&!(' + expression + ').disabled'); await call('Runtime.evaluate', { expression: '(' + expression + ').click()', userGesture: true, returnByValue: true }); }
async function input(selector, value) { await wait('!!document.querySelector(' + JSON.stringify(selector) + ')'); await evaluate('(()=>{const e=document.querySelector(' + JSON.stringify(selector) + ');e.focus();e.select()})()'); await call('Input.insertText', { text: value }); }
async function screenshot(name) { if (!output) return; const shot = await call('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false }); fs.writeFileSync(path.join(output, name + '.png'), Buffer.from(shot.data, 'base64')); }
async function navigate(url) { await call('Page.navigate', { url: origin + url }); }
async function noOverflow() { assert.equal(await evaluate('document.documentElement.scrollWidth>innerWidth'), false, 'The layout overflows the viewport'); }
try {
  await call('Page.enable'); await call('Runtime.enable'); await call('Network.enable'); await call('Network.setCacheDisabled', { cacheDisabled: true }); await call('Page.bringToFront');
  await call('Network.setCookie', { name: 'heritage_admin_access_token', value: token, url: origin, path: '/' });
  await call('Page.addScriptToEvaluateOnNewDocument', { source: 'sessionStorage.setItem("heritage_access_token","preview-only-token");sessionStorage.setItem("heritage_user",JSON.stringify({account_id:"r2-test-admin",username:"R2 Test Admin",email:"test@example.invalid",role:"ADMIN"}))' });
  await call('Emulation.setDeviceMetricsOverride', { width: 1536, height: 1000, deviceScaleFactor: 1, mobile: false });
  await navigate('/admin/documents');
  await wait('(()=>{if(document.body.innerText.includes("Cannot read R2 storage")){Array.from(document.querySelectorAll("button")).find(e=>e.textContent.trim()==="Try again")?.click();return false}return document.body.innerText.includes("Connected to R2")&&!!document.querySelector(".ant-table")})()');
  assert.ok(await evaluate('document.body.innerText.includes("knowledge-heritage")')); await noOverflow(); await screenshot('library-antd-desktop');
  assert.ok(await evaluate('!!document.querySelector("[role=tree]")')); console.log('PASS Ant Design table, actual bucket, tree and desktop layout');
  await click('document.querySelector(".ant-segmented-item-label[title=\\"Grid view\\"]")');
  await wait('document.querySelectorAll("article").length>0'); await screenshot('library-antd-grid');
  await click('document.querySelector(".ant-segmented-item-label[title=\\"List view\\"]")'); await wait('!!document.querySelector(".ant-table")');
  await input('input[aria-label="Search this folder"]', 'there-is-no-matching-file-' + name); await wait('document.body.innerText.includes("No matching items")');
  await click(button('Clear filters')); await wait('!document.body.innerText.includes("No matching items")');
  console.log('PASS grid/list toggle, search empty state and reset');
  await call('Fetch.enable', { patterns: [{ urlPattern: origin + '/api/admin/r2/entries*' }] });
  await navigate('/admin/documents?' + new URLSearchParams({ prefix: '__antd_unavailable__/' }));
  await wait('document.body.innerText.includes("Controlled R2 unavailable")');
  assert.equal(await evaluate('document.body.innerText.includes("This folder is empty")'), false);
  assert.equal(await evaluate('(' + button('Upload documents') + ').disabled'), true);
  await call('Fetch.disable'); await navigate('/admin/documents'); await wait('document.body.innerText.includes("Connected to R2")&&!!document.querySelector(".ant-table")');
  console.log('PASS folder load errors cannot be mistaken for an empty folder');
  await call('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await navigate('/admin/documents'); await wait('document.body.innerText.includes("Connected to R2")'); await pause(300); await noOverflow();
  await click(button('Folders')); await wait('Array.from(document.querySelectorAll(".ant-drawer-title")).some(e=>e.textContent==="Browse folders")');
  await screenshot('library-antd-mobile-folders');
  await click('document.querySelector(".ant-drawer-open button[aria-label=Close]")'); await pause(300); await evaluate('window.scrollTo(0,0)'); await screenshot('library-antd-mobile');
  console.log('PASS mobile layout and folder drawer');
  if (writes) {
    await call('Emulation.setDeviceMetricsOverride', { width: 1536, height: 1000, deviceScaleFactor: 1, mobile: false });
    await navigate('/admin/documents?' + new URLSearchParams({ prefix: 'qa-library/' }));
    await click(button('Create folder')); await input('#knowledge-folder-name', '../invalid'); await click(modalPrimary);
    await wait('!!document.querySelector(".ant-form-item-explain-error")');
    await input('#knowledge-folder-name', name); ownedFolders.add(prefix); await click(modalPrimary);
    await wait('!(' + modal + ')&&document.body.innerText.includes(' + JSON.stringify(name) + ')');
    await navigate('/admin/documents?' + new URLSearchParams({ prefix }));
    await click(button('Upload documents')); await wait('!!document.querySelector(".ant-upload-drag input[type=file]")');
    await evaluate('(()=>{const files=new DataTransfer();files.items.add(new File([' + JSON.stringify(content) + '],"Di sản thử.md",{type:"text/markdown"}));files.items.add(new File([\'{"source":"test"}\'],"inventory.json",{type:"application/json"}));files.items.add(new File(["invalid"],"blocked.exe"));const e=document.querySelector(".ant-upload-drag input[type=file]");e.files=files.files;e.dispatchEvent(new Event("change",{bubbles:true}))})()');
    await wait('document.body.innerText.includes("Some files could not be added")&&!!(' + button('Upload 2 files') + ')');
    await screenshot('library-antd-upload'); await click(button('Upload 2 files'));
    await wait('document.body.innerText.includes("2 of 2 stored")'); await click(button('Done'));
    await wait('!!document.querySelector(".ant-table")&&document.body.innerText.includes("Di sản thử.md")');
    await call('Page.reload', { ignoreCache: true });
    await wait('!!(' + button('Di sản thử.md') + ')&&!!(' + button('inventory.json') + ')');
    assert.equal((await api('/api/admin/r2/entries?' + new URLSearchParams({ space: 'knowledge', prefix }))).files.length, 2);
    console.log('PASS folder form validation and batch upload, with invalid file rejected once');
    await input('input[aria-label="Search this folder"]', 'di san thu'); await wait('document.querySelectorAll(".ant-table-row").length===1');
    await click(button('Di sản thử.md')); await wait('!!document.querySelector(".ant-drawer-open pre")');
    assert.equal(await evaluate('window.untrustedSourceRan'), undefined); assert.equal(await evaluate('document.querySelector(".ant-drawer-open pre").textContent'), content);
    await screenshot('library-antd-preview');
    if (output) {
      const downloadPath = path.resolve(output, 'downloads-' + name); fs.mkdirSync(downloadPath);
      const previousPages = new Set((await fetch(cdp + '/json/list').then(response => response.json())).map(page => page.id));
      await call('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath }); await click(button('Download'));
      const until = Date.now() + 20000;
      while (!fs.readdirSync(downloadPath).some(file => file.endsWith('.md')) && Date.now() < until) await pause(200);
      const downloaded = fs.readdirSync(downloadPath).find(file => file.endsWith('.md')); assert.ok(downloaded, 'Download from preview failed');
      assert.equal(fs.readFileSync(path.join(downloadPath, downloaded), 'utf8'), content); fs.unlinkSync(path.join(downloadPath, downloaded));
      for (const page of await fetch(cdp + '/json/list').then(response => response.json())) {
        if (!previousPages.has(page.id) && page.type === 'page' && (page.url === 'about:blank' || page.url.startsWith(origin + '/api/admin/r2/library'))) await call('Target.closeTarget', { targetId: page.id });
      }
      // The download opens a new tab. Restore the app tab so exit animations run.
      await call('Page.bringToFront');
      console.log('PASS download from the preview drawer matches uploaded bytes');
    }
    await click(button('Edit content'));
    await wait('!!document.querySelector(".ant-modal textarea")'); await input('.ant-modal textarea', '# Updated from preview\nDi sản được chỉnh sửa.'); await click(modalPrimary);
    await wait('!(' + modal + ')&&document.querySelector(".ant-drawer-open pre")?.textContent.includes("Updated from preview")');
    assert.equal(await evaluate('location.pathname'), '/admin/documents', 'Inline editing must keep users in the library');
    assert.match((await api(library('preview', key))).content, /Updated from preview/);
    await call('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true }); await pause(300); await noOverflow(); await screenshot('library-antd-mobile-preview');
    await call('Emulation.setDeviceMetricsOverride', { width: 1536, height: 1000, deviceScaleFactor: 1, mobile: false });
    await click(button('Delete file')); await wait('!!(' + modal + ')'); await click(button('Cancel'));
    assert.equal((await api(library('object', key))).key, key);
    await click(button('Delete file')); await click(modalPrimary);
    await wait('!(' + modal + ')&&!document.querySelector(".ant-drawer-open")');
    const missing = await fetch(origin + library('object', key), { headers }); assert.equal(missing.status, 404);
    console.log('PASS safe preview, inline edit, mobile preview, cancel/confirm deletion');
    await click(button('Clear filters')); await wait('document.body.innerText.includes("inventory.json")');
    await click(named('Actions for inventory.json')); await click(menuItem('Delete file')); await click(modalPrimary);
    await wait('document.body.innerText.includes("This folder is empty")');
    // Exercise the actual directory input with real disk files, including duplicate
    // basenames in separate subfolders and one rejected extension.
    stagedFolder = fs.mkdtempSync(path.join(output ? path.resolve(output) : os.tmpdir(), 'folder-picker-'));
    const diskFolder = path.join(stagedFolder, folderName);
    fs.mkdirSync(path.join(diskFolder, 'nested'), { recursive: true });
    fs.writeFileSync(path.join(diskFolder, 'source.md'), '# Folder root source');
    fs.writeFileSync(path.join(diskFolder, 'nested', 'source.md'), '# Nested folder source');
    fs.writeFileSync(path.join(diskFolder, 'blocked.exe'), 'not an allowed document');
    await click(button('Upload documents'));
    await wait('!!document.querySelector(".ant-modal input[webkitdirectory]")');
    const directoryDocument = await call('DOM.getDocument');
    const directoryInput = await call('DOM.querySelector', { nodeId: directoryDocument.root.nodeId, selector: '.ant-modal input[webkitdirectory]' });
    await call('DOM.setFileInputFiles', { nodeId: directoryInput.nodeId, files: [diskFolder] });
    await wait('!!(' + button('Upload 2 files') + ')&&document.body.innerText.includes("nested/source.md")');
    assert.equal(await evaluate('Array.from(document.querySelectorAll(".ant-modal li")).filter(e=>e.textContent.includes("blocked.exe")).length'), 1);
    await call('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
    await pause(300); await noOverflow(); await screenshot('library-folder-upload-mobile');
    await call('Emulation.setDeviceMetricsOverride', { width: 1536, height: 1000, deviceScaleFactor: 1, mobile: false });
    await screenshot('library-folder-upload'); await click(button('Upload 2 files'));
    await wait('document.body.innerText.includes("Upload complete — saved to R2")');
    await click(button('View uploaded files'));
    await wait('new URLSearchParams(location.search).get("prefix")===' + JSON.stringify(prefix + folderName + '/') + '&&!!(' + button('source.md') + ')');
    assert.ok(await evaluate('Array.from(document.querySelectorAll(".ant-tree-title")).some(e=>e.textContent===' + JSON.stringify(folderName) + ')'), 'The folder tree must refresh without reloading');
    await navigate('/admin/documents?' + new URLSearchParams({ prefix }));
    await wait('!!(' + named('Actions for ' + folderName) + ')');
    await call('Page.reload', { ignoreCache: true });
    await wait('!!(' + named('Actions for ' + folderName) + ')');
    await click(button(folderName));
    await wait('!!(' + button('source.md') + ')&&!!(' + named('Actions for nested') + ')');
    await call('Page.reload', { ignoreCache: true });
    await wait('!!(' + button('source.md') + ')&&!!(' + named('Actions for nested') + ')');
    const rootListing = await api('/api/admin/r2/entries?' + new URLSearchParams({ space: 'knowledge', prefix: prefix + folderName + '/' }));
    assert.equal(rootListing.files[0].key, prefix + folderFiles[0]);
    await click(button('nested'));
    await wait('new URLSearchParams(location.search).get("prefix")===' + JSON.stringify(prefix + folderName + '/nested/') + '&&!!(' + button('source.md') + ')');
    await call('Page.reload', { ignoreCache: true }); await wait('!!(' + button('source.md') + ')');
    assert.equal((await api(library('preview', prefix + folderFiles[1]))).content, '# Nested folder source');
    await click(button('source.md')); await wait('document.querySelector(".ant-drawer-open pre")?.textContent==="# Nested folder source"');
    await screenshot('library-folder-upload-reloaded');
    await click('document.querySelector(".ant-drawer-open button[aria-label=Close]")'); await pause(300);
    await navigate('/admin/documents?' + new URLSearchParams({ prefix: prefix + 'drop-target/' }));
    await click(button('Upload documents'));
    const dropPoint = await evaluate('(()=>{const r=document.querySelector(".ant-upload-drag").getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()');
    const dropData = { items: [], files: [diskFolder], dragOperationsMask: 1 };
    for (const type of ['dragEnter', 'dragOver', 'drop']) await call('Input.dispatchDragEvent', { type, ...dropPoint, data: dropData });
    await wait('!!(' + button('Upload 2 files') + ')&&document.body.innerText.includes("nested/source.md")');
    await click(button('Upload 2 files')); await wait('document.body.innerText.includes("Upload complete — saved to R2")');
    await click(button('View uploaded files'));
    await wait('new URLSearchParams(location.search).get("prefix")===' + JSON.stringify(prefix + 'drop-target/' + folderName + '/') + '&&!!(' + button('source.md') + ')');
    assert.equal((await api(library('preview', prefix + 'drop-target/' + folderFiles[1]))).content, '# Nested folder source');
    console.log('PASS native folder drag and drop preserves the same nested structure');
    for (const filename of uploadedFolderFiles) {
      const object = await api(library('object', prefix + filename));
      await api(library('file', prefix + filename), { method: 'DELETE', headers: { 'If-Match': object.etag } });
    }
    console.log('PASS actual folder picker preserves nested Unicode paths, refreshes the tree and survives full page reloads');
    await navigate('/admin/documents?' + new URLSearchParams({ prefix: 'qa-library/' }));
    await click(named('Actions for ' + name)); await click(menuItem('Rename empty folder')); await input('#rename-r2-folder', name + '-renamed');
    ownedFolders.add(renamed); await click(modalPrimary); await wait('!(' + modal + ')&&!!(' + named('Actions for ' + name + '-renamed') + ')');
    await click(named('Actions for ' + name + '-renamed')); await click(menuItem('Delete empty folder')); await click(modalPrimary);
    await wait('!(' + modal + ')&&!(' + named('Actions for ' + name + '-renamed') + ')');
    console.log('PASS row action menu, empty folder rename and confirmed deletion');
  }
  assert.deepEqual(errors, []); console.log('PASS no browser runtime exceptions');
} finally {
  try { if (writes && ownedFolders.size) { await cleanup(); console.log('CLEANUP: only owned test objects and folders removed'); } }
  finally {
    if (stagedFolder) {
      const diskFolder = path.join(stagedFolder, folderName);
      for (const file of ['source.md', path.join('nested', 'source.md'), 'blocked.exe']) { const target = path.join(diskFolder, file); if (fs.existsSync(target)) fs.unlinkSync(target); }
      fs.rmdirSync(path.join(diskFolder, 'nested')); fs.rmdirSync(diskFolder); fs.rmdirSync(stagedFolder);
    }
    ws.close();
  }
}
