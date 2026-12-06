/** Isolated UI regression: actual Studio/engine, fixture API, no real database writes.
 * --model-url optionally reads a real public R2 GLB; all edits still use the fixture.
 * Needs existing Playwright (STUDIO_PLAYWRIGHT_MODULE) and optionally STUDIO_CHROMIUM_PATH.
 */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const require = createRequire(import.meta.url);
const { build } = require('esbuild');
const argument = name => { const index = process.argv.indexOf(name); return index < 0 ? undefined : process.argv[index + 1]; };
const { chromium } = require(argument('--playwright') || process.env.STUDIO_PLAYWRIGHT_MODULE || 'playwright');
const THREE = require('three');
const frontend = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const output = argument('--output') ? path.resolve(argument('--output')) : await mkdtemp(path.join(tmpdir(), 'heritage-admin-studio-'));
await mkdir(output, { recursive:true });
const realModel = argument('--model-url');
if (realModel && (new URL(realModel).protocol !== 'https:' || !new URL(realModel).hostname.endsWith('.r2.dev'))) throw Error('Use a public R2 GLB URL for read-only model verification.');
let unavailable = true, rejectSave = 0, version = 0, rejectAttach = false, uploadRequests = 0, failSceneList = true, previewRequests = 0;
const writes = [];
const heritage = { id: 1, slug: 'studio-test', title: 'Di sản · Kiểm thử Studio', publish_state: 'draft', updated_at: '2026-12-03T00:00:00Z', exterior_model_url: realModel || '/model.glb', interior_model_url: null, lat: null, lng: null, language1: { code: 'vi', name: 'Tiếng Việt' }, language2: null, scene_count: 2 };
let state = { signature: 'a'.repeat(64), heritage, scene: { id: 1, heritage_id: 1, sequence: 0, title: 'Phân cảnh kiểm thử', description: '', instant_move: false, camera_path_url: null },
  camera: { mode: 'ab', duration_sec: 8, easing: 'linear', fov: 50, start_fov: 50, end_fov: 55, start_pos: { x: 8, y: 5, z: 10 }, start_target: { x: 0, y: 1, z: 0 }, end_pos: { x: -6, y: 4, z: 8 }, end_target: { x: 0, y: 1.5, z: 0 }, start_up: { x: 0, y: 1, z: 0 }, end_up: { x: 0, y: 1, z: 0 }, loop: false, keyframes: [] },
  environment: { sky_preset: 'morning_hue', hdri_url: '', sun_elevation: 45, sun_azimuth: 0, exposure: 1, ambient_intensity: 1, fog_enabled: false, fog_color: '#ffffff', fog_near: 1, fog_far: 1000 },
  exploreArea: { enabled: false, mode: 'orbit', min_bounds: { x: -10, y: -10, z: -10 }, max_bounds: { x: 10, y: 10, z: 10 }, spawn_pos: { x: 0, y: 2, z: 4 }, spawn_target: { x: 0, y: 0, z: 0 }, min_distance: 0, max_distance: 100, max_polar_deg: 90, collision_enabled: false },
  water: null, hotspots: [], models: [], audio: { signature: 'b'.repeat(64), tracks: [], voices: [] } };
let secondSequence = 1;
const storyScenes = () => [state.scene, { ...state.scene, id:2, sequence:secondSequence, title:'Phân cảnh thứ hai' }].sort((a,b)=>a.sequence-b.sequence);
function advance() { state.signature = (++version).toString(16).padStart(64, '0'); }
function content() {
  const scene = { ...state.scene, slug: 's1', camera: { node_name: null, start_position: state.camera.start_pos, start_target: state.camera.start_target, zoom_position: state.camera.end_pos, zoom_target: state.camera.end_target, path_url: null, instant_move: false }, sky: null, water: state.water, models: [], voice_clips: [], media: [], interactive: [], highlights: [] };
  return { modelUrl: heritage.exterior_model_url, payload: { heritage, overview: null, scenes: [scene, { ...scene, id: 2, sequence: secondSequence, slug: 's2', title: 'Phân cảnh thứ hai' }] }, playback: {} };
}
function model() {
  const geometry = new THREE.BoxGeometry(4, 3, 2).toNonIndexed();
  const p = Buffer.from(geometry.attributes.position.array.buffer), n = Buffer.from(geometry.attributes.normal.array.buffer), bin = Buffer.concat([p, n]);
  const doc = { asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0, translation: [0, 1.5, 0] }], meshes: [{ primitives: [{ attributes: { POSITION: 0, NORMAL: 1 }, material: 0 }] }], materials: [{ pbrMetallicRoughness: { baseColorFactor: [.68, .5, .32, 1], metallicFactor: 0, roughnessFactor: .8 }, doubleSided: true }], buffers: [{ byteLength: bin.length }], bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: p.length }, { buffer: 0, byteOffset: p.length, byteLength: n.length }], accessors: [{ bufferView: 0, componentType: 5126, count: geometry.attributes.position.count, type: 'VEC3', min: [-2, -1.5, -1], max: [2, 1.5, 1] }, { bufferView: 1, componentType: 5126, count: geometry.attributes.normal.count, type: 'VEC3' }] };
  let json = Buffer.from(JSON.stringify(doc)); json = Buffer.concat([json, Buffer.alloc((4 - json.length % 4) % 4, 32)]);
  const head = Buffer.alloc(20); head.writeUInt32LE(0x46546c67, 0); head.writeUInt32LE(2, 4); head.writeUInt32LE(28 + json.length + bin.length, 8); head.writeUInt32LE(json.length, 12); head.writeUInt32LE(0x4e4f534a, 16);
  const chunk = Buffer.alloc(8); chunk.writeUInt32LE(bin.length); chunk.writeUInt32LE(0x004e4942, 4); geometry.dispose(); return Buffer.concat([head, json, chunk, bin]);
}
const glb = model();
const server = createServer(async (req, res) => {
  const pathname = new URL(req.url, 'http://localhost').pathname;
  const json = (body, status = 200) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };
  if (pathname === '/api/admin/scenes/1/studio') {
    if (unavailable) return json({ detail: 'API fixture unavailable' }, 503);
    if (req.method === 'PUT') {
      const chunks = []; for await (const chunk of req) chunks.push(chunk); const body = JSON.parse(Buffer.concat(chunks)); writes.push(body);
      if (rejectSave) return json({ detail: 'Save failed for test' }, rejectSave);
      state = { ...state, camera: body.camera, environment: body.environment, exploreArea: body.exploreArea, hotspots: body.hotspots, water: 'water' in body ? body.water : state.water, signature: (++version).toString(16).padStart(64, '0') };
      if (body.narrative) Object.assign(state.scene, body.narrative);
      state.scene.instant_move=body.instant_move;
    }
    return json(state);
  }
  if (pathname === '/api/admin/scenes/1/studio/storyboard') return json({ heritage_id:1, title:heritage.title,
    scenes:storyScenes().map(scene=>({...scene,duration_sec:state.camera.duration_sec,camera_mode:state.camera.mode,keyframe_count:state.camera.keyframes.length,model_url:heritage.exterior_model_url})) });
  if (pathname === '/api/admin/scenes/1/studio/preflight') return json({ scene_id:1, signature:state.signature,
    ready:!!heritage.exterior_model_url, model_source:state.models.length?'scene':heritage.exterior_model_url?'exterior':'missing', model_url:heritage.exterior_model_url,
    issues:heritage.exterior_model_url?[]:[{field:'model',code:'model_missing',message:'Chọn model từ R2.'}] });
  if (pathname === '/api/admin/scenes/1/studio/assets/inspect') return json({ key:new URL(req.url,'http://localhost').searchParams.get('key'), size_bytes:glb.length,
    mesh_count:1,camera_count:0,animations:[],camera_path_eligible:false,duration_sec:null,clip_name:null });
  if (pathname === '/api/admin/assets/uploads') { uploadRequests++; return json({upload_id:'00000000-0000-0000-0000-000000000011',object_key:'storage/upload.glb',upload_url:'https://studio-upload.example/upload',headers:{'Content-Type':'model/gltf-binary'},expires_at:new Date(Date.now()+600000).toISOString()}); }
  if (pathname === '/upload') { for await (const chunk of req) void chunk;res.writeHead(200);res.end();return; }
  if (pathname.endsWith('/00000000-0000-0000-0000-000000000011/complete')) return json({public_url:heritage.exterior_model_url,object_key:'storage/upload.glb'});
  if (pathname === '/api/admin/scenes/1/studio/model-upload') {
    const chunks=[];for await(const chunk of req)chunks.push(chunk);const body=JSON.parse(Buffer.concat(chunks));assert.equal(body.expected_signature,state.signature);
    if(rejectAttach)return json({detail:'Attachment failed for test'},503);
    assert.equal(body.purpose,'world');state.models=[{id:10,file_url:heritage.exterior_model_url,format:'glb',lod_level:0,file_size_bytes:glb.length}];advance();return json(state);
  }
  if (pathname === '/api/admin/scenes/1/studio/shots') {
    const chunks=[]; for await(const chunk of req)chunks.push(chunk);const body=JSON.parse(Buffer.concat(chunks));
    assert.equal(body.expected_signature,state.signature);advance();
    return json({...state,scene:{...state.scene,id:3,sequence:2,title:body.title,description:body.description}},201);
  }
  if (pathname === '/api/admin/heritages/1/scenes/order') {
    const chunks=[];for await(const chunk of req)chunks.push(chunk);const body=JSON.parse(Buffer.concat(chunks));
    assert.deepEqual(body.expected_scene_ids,storyScenes().map(scene=>scene.id));
    state.scene.sequence=body.scene_ids.indexOf(1);secondSequence=body.scene_ids.indexOf(2);advance();
    return json({items:storyScenes(),next_after_sequence:null});
  }
  if (pathname === '/api/admin/scenes/1/studio/assets') {
    const prefix=new URL(req.url,'http://localhost').searchParams.get('prefix')||'';
    return json({bucket:'heritage',prefix,folders:prefix?[]:[{name:'storage',prefix:'storage/'}],
      files:prefix?[{key:'storage/world.glb',name:'world.glb',size_bytes:glb.length}]:[],next_cursor:null});
  }
  if (pathname === '/api/admin/scenes/1/studio/model-reference') {
    const chunks=[];for await(const chunk of req)chunks.push(chunk);const body=JSON.parse(Buffer.concat(chunks));
    assert.equal(body.expected_signature,state.signature);assert.equal(body.object_key,'storage/world.glb');advance();
    state.models=[{id:10,file_url:heritage.exterior_model_url,format:'glb',lod_level:0,file_size_bytes:glb.length}];return json(state);
  }
  if (pathname === '/api/admin/scenes/1/studio/inherit-model') { state.models=[];advance();return json(state); }
  if (pathname === '/api/admin/heritages/1/content') return failSceneList ? json({detail:'Navigation unavailable'},503) : json(content().payload);
  if (pathname === '/api/admin/scenes/1/preview') { previewRequests++; return json({detail:'Preview unavailable'},503); }
  if (pathname === '/model.glb') { res.writeHead(200, { 'Content-Type': 'model/gltf-binary', 'Content-Length': glb.length }); res.end(glb); return; }
  if (pathname.startsWith('/three/')) {
    const file=path.resolve(frontend,'public','.'+pathname),root=path.resolve(frontend,'public','three')+path.sep;
    if(!file.startsWith(root)){res.writeHead(404);res.end();return;}
    try{const data=await readFile(file);res.writeHead(200,{'Content-Type':file.endsWith('.wasm')?'application/wasm':'text/javascript'});res.end(data);}catch{res.writeHead(404);res.end();}return;
  }
  if (pathname.startsWith('/api/')) return json({ detail: 'Unexpected test request' }, 404);
  try { const name = pathname === '/' ? 'index.html' : path.basename(pathname); const data = await readFile(path.join(output, name)); res.writeHead(200, { 'Content-Type': name.endsWith('.css') ? 'text/css' : name.endsWith('.js') ? 'text/javascript' : 'text/html' }); res.end(data); }
  catch { res.writeHead(404); res.end(); }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
let browser, page;
try {
  await build({ stdin: { contents: `import React from 'react';import {createRoot} from 'react-dom/client';import StudioPage from ${JSON.stringify(path.join(frontend, 'features/admin/StudioPage.tsx'))};createRoot(document.getElementById('root')).render(<StudioPage/>);`, resolveDir: frontend, sourcefile: 'studio-check.tsx', loader: 'tsx' }, bundle: true, outdir: output, entryNames: 'app', format: 'esm', splitting: true, jsx: 'automatic', tsconfig: path.join(frontend, 'tsconfig.json'), nodePaths: [path.join(frontend, 'node_modules')],
    define: { 'process.env.NODE_ENV': '"development"', 'process.env.NEXT_PUBLIC_API_URL': JSON.stringify(`${origin}/api`), 'process.env': '{}' }, loader: { '.module.css': 'local-css', '.svg': 'file', '.png': 'file', '.webp': 'file', '.jpg': 'file', '.wasm': 'file' },
    plugins: [{ name: 'isolated-next-router', setup(b) {
      b.onResolve({ filter: /^next\/(navigation|link)$/ }, args => ({ path: args.path, namespace: 'test-router' }));
      b.onLoad({ filter: /.*/, namespace: 'test-router' }, args => ({ resolveDir: frontend, contents: args.path.endsWith('/link') ? `import React from 'react';export default function Link({href,children,...rest}){return React.createElement('a',{href,...rest},children)}` : `export const useParams=()=>({sceneId:'1'});export const useSearchParams=()=>new URLSearchParams(location.search);export const useRouter=()=>({push:url=>{window.__studioNavigation=url}});` }));
    } }], logLevel: 'warning' });
  await writeFile(path.join(output, 'index.html'), `<!doctype html><html lang="vi"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/app.css"><style>body{margin:0;background:#f8f7f3}button,input,select{box-sizing:border-box}</style><div id="root"></div><script>sessionStorage.setItem('heritage_admin_access_token','studio-isolated-test');</script><script type="module" src="/app.js"></script></html>`);
  browser = await chromium.launch({ headless: true, executablePath: argument('--chromium') || process.env.STUDIO_CHROMIUM_PATH || undefined, args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--ignore-gpu-blocklist'] });
  page = await browser.newPage({ viewport: { width: 1360, height: 900 } });
  await page.route('https://studio-upload.example/upload', async route => {
    assert.equal(route.request().headers().authorization, undefined, 'Admin JWT must never reach the model upload destination');
    await route.fulfill({ status:200,headers:{'access-control-allow-origin':origin,'access-control-allow-methods':'PUT,OPTIONS','access-control-allow-headers':'content-type'},body:'' });
  });
  if(realModel){
    // Real R2 permits localhost:3000, not this ephemeral fixture origin. Adapt
    // CORS in the TEST browser only; never change a bucket or production header.
    const cache=new Map();
    await page.route(new URL(realModel).origin+'/**',async route=>{
      const key=route.request().url()+':'+(route.request().headers().range||'');
      let cached=cache.get(key);
      if(!cached){
        const response=await route.fetch({timeout:120000}),body=await response.body();
        const headers={...response.headers(),'access-control-allow-origin':origin,'content-length':String(body.length)};
        delete headers['content-encoding'];cached={status:response.status(),headers,body};cache.set(key,cached);
      }
      await route.fulfill(cached);
    });
  }
  const errors = []; page.on('pageerror', error => errors.push(error.message)); page.setDefaultTimeout(realModel?120000:30000);
  await page.goto(origin); await page.getByRole('heading', { name: 'Chưa mở được phân cảnh' }).waitFor(); unavailable = false;
  await page.getByRole('button', { name: 'Thử lại', exact: true }).click();
  await page.getByRole('heading',{name:'Câu chuyện phân cảnh',exact:true}).waitFor();
  const storyCapture=page.getByRole('button',{name:'Lấy góc A',exact:true});
  await storyCapture.waitFor();await page.waitForFunction(()=>![...document.querySelectorAll('button')].find(button=>button.textContent==='Lấy góc A')?.disabled);
  await page.getByText('Chưa tải được các phân cảnh khác. Bạn vẫn có thể chỉnh phân cảnh hiện tại.',{exact:true}).waitFor();
  assert.equal(await page.locator('canvas').count(),1);assert.equal(previewRequests,0);
  await storyCapture.click();
  await page.screenshot({path:path.join(output,'studio-inline-story.png'),fullPage:false});
  failSceneList=false;
  await page.getByRole('button',{name:'Camera A → B',exact:true}).click();
  const capture = page.getByRole('button', { name: '◎ Lấy góc B từ camera hiện tại', exact: true }); await capture.waitFor();
  await page.waitForFunction(() => ![...document.querySelectorAll('button')].find(b => b.textContent.includes('Lấy góc B từ camera'))?.disabled);
  await page.getByRole('button',{name:'Vừa khung model',exact:true}).click();
  await page.getByRole('button',{name:'◎ Lấy góc A từ camera hiện tại',exact:true}).click();
  const canvas = page.locator('canvas'); assert.equal(await canvas.count(), 1); await page.evaluate(() => { window.__studioCanvas = document.querySelector('canvas'); });
  const box = await canvas.boundingBox(); await page.mouse.move(box.x + box.width * .5, box.y + box.height * .5); await page.mouse.down(); await page.mouse.move(box.x + box.width * .7, box.y + box.height * .6, { steps: 12 }); await page.mouse.up(); await capture.click();
  await page.waitForFunction(() => Number(document.querySelector('input[aria-label="B Position X"]').value) !== -6, null, { timeout: 5000 });
  assert.notEqual(Number(await page.getByLabel('B Position X', { exact: true }).inputValue()), -6);
  await page.getByLabel('FOV góc B (độ)', { exact: true }).fill('65'); await page.getByRole('heading', { name: 'Camera A → B', exact: true }).click();
  await page.getByRole('checkbox',{name:'Chuyển vào phân cảnh tức thì',exact:true}).check();
  await page.getByRole('button', { name: 'Phát preview', exact: true }).click(); await page.waitForFunction(() => Number(document.querySelector('input[type=range]').value) > .1); await page.getByRole('button', { name: 'Tạm dừng preview', exact: true }).click();
  const slider = page.getByRole('slider', { name: 'Thời điểm preview' }); await slider.focus(); await slider.press('End'); assert.equal(Number(await slider.inputValue()), 8);
  await page.screenshot({ path: path.join(output, 'studio-desktop.png'), fullPage: false });
  await page.getByRole('button', { name: 'Mặt nước', exact: true }).click(); await page.getByRole('checkbox', { name: 'Bật mặt nước' }).check(); await page.getByLabel('Nước Y', { exact: true }).fill('-1'); await page.getByRole('heading', { name: 'Mặt nước', exact: true }).click();
  rejectSave = 500; await page.getByRole('button', { name: 'Lưu phân cảnh', exact: true }).click(); await page.getByRole('alert').filter({ hasText: 'Save failed for test' }).waitFor(); assert.equal(await page.getByLabel('Nước Y', { exact: true }).inputValue(), '-1');
  rejectSave = 0; await page.getByRole('button', { name: 'Lưu phân cảnh', exact: true }).click(); await page.getByText('Đã lưu phân cảnh vào database.', { exact: true }).waitFor();
  assert.equal(writes.at(-1).water.position[1], -1); assert.equal(writes.at(-1).camera.end_fov, 65); assert.equal(state.scene.instant_move,true); assert.ok(!('audio' in writes.at(-1))); assert.equal(await page.evaluate(() => window.__studioCanvas === document.querySelector('canvas')), true);
  await page.screenshot({ path: path.join(output, 'studio-water.png'), fullPage: false });
  await page.getByRole('button',{name:'Câu chuyện',exact:true}).click();
  const narrative = page.getByRole('textbox',{name:'Nội dung câu chuyện',exact:true});
  await narrative.fill('Câu chuyện được biên tập trong Admin Studio.');
  await page.getByRole('heading',{name:'Câu chuyện phân cảnh',exact:true}).click();
  await page.getByRole('button',{name:'↶ Hoàn tác',exact:true}).click();assert.equal(await narrative.inputValue(),'');
  await page.getByRole('button',{name:'↷ Làm lại',exact:true}).click();assert.match(await narrative.inputValue(),/Admin Studio/);
  await page.keyboard.press('Control+s');await page.getByText('Đã lưu phân cảnh vào database.',{exact:true}).waitFor();
  assert.match(state.scene.description,/Admin Studio/);await page.reload();
  await page.getByRole('button',{name:'Câu chuyện',exact:true}).click();assert.match(await narrative.inputValue(),/Admin Studio/);
  await page.getByRole('button',{name:'Camera Path',exact:true}).click();await page.getByLabel('Kiểu chuyển động camera').selectOption('keyframes');
  const addShot=page.getByRole('button',{name:'+ Thêm góc quay từ camera hiện tại',exact:true});await addShot.waitFor();await addShot.click();
  await page.getByLabel('Tên góc quay 3',{exact:true}).fill('Góc chi tiết');await page.getByLabel('FOV góc quay 3',{exact:true}).fill('72');
  // Ctrl+S must commit an in-progress numeric input before reading the draft.
  await page.keyboard.press('Control+s');await page.getByText('Đã lưu phân cảnh vào database.',{exact:true}).waitFor();assert.equal(state.camera.keyframes[2].fov,72);
  await page.getByRole('heading',{name:'Camera Path · Keyframes',exact:true}).click();
  await page.getByRole('button',{name:'Tua tới góc quay 3',exact:true}).click();assert.equal(Number(await page.getByRole('slider',{name:'Thời điểm preview'}).inputValue()),12);
  await page.getByRole('button',{name:'Phát preview',exact:true}).click();await page.getByRole('button',{name:'Tạm dừng preview',exact:true}).click();
  await page.getByText('Đã lưu phân cảnh vào database.',{exact:true}).waitFor();
  assert.equal(state.camera.mode,'keyframes');assert.equal(state.camera.keyframes.length,3);assert.equal(state.camera.keyframes[2].fov,72);
  assert.ok(await page.evaluate(()=>{const stage=document.querySelector('[class*="editor-stage"]').getBoundingClientRect();return stage.height<innerHeight&&window.scrollY<100}), 'Long keyframe inspectors must scroll independently of the viewport');
  await page.screenshot({path:path.join(output,'studio-story-keyframes.png'),fullPage:false});
  await page.reload();await page.getByRole('button',{name:'Camera Path',exact:true}).click();await page.getByRole('button',{name:'Tua tới góc quay 3',exact:true}).waitFor();
  assert.equal(await page.getByLabel('FOV góc quay 3',{exact:true}).inputValue(),'72');
  await page.getByRole('button',{name:'Chọn model từ R2',exact:true}).click();await page.getByRole('button',{name:'storage',exact:true}).click();
  await page.getByRole('button',{name:'world.glb',exact:true}).click();
  await page.getByLabel('Vai trò model R2',{exact:true}).click();await page.getByText('GLB camera path',{exact:true}).click();
  await page.getByText('Animation được chọn không điều khiển camera. Chọn file path riêng.',{exact:true}).waitFor();
  assert.equal(await page.getByRole('button',{name:'Áp dụng model',exact:true}).isDisabled(),true);
  await page.getByLabel('Vai trò model R2',{exact:true}).click();await page.getByText('Model 3D của phân cảnh',{exact:true}).click();
  await page.getByRole('button',{name:'Áp dụng model',exact:true}).click();
  await page.getByRole('button',{name:'Dùng model chung của tour',exact:true}).waitFor();
  await page.getByRole('button',{name:'Dùng model chung của tour',exact:true}).click();await page.getByRole('button',{name:'Chọn model từ R2',exact:true}).waitFor();
  await page.getByRole('button',{name:'Môi trường',exact:true}).click();
  await page.getByLabel('Turbidity',{exact:true}).fill('3.5');await page.getByLabel('Độ phủ mây',{exact:true}).fill('0.25');
  await page.getByRole('button',{name:'Lưu phân cảnh',exact:true}).click();await page.getByText('Đã lưu phân cảnh vào database.',{exact:true}).waitFor();
  assert.equal(state.environment.turbidity,3.5);assert.equal(state.environment.cloud_coverage,.25);
  await page.getByRole('button',{name:'Vùng khám phá',exact:true}).first().click();
  await page.getByLabel('Trạng thái vùng khám phá',{exact:true}).selectOption('on');
  await page.getByRole('button',{name:'Căn vùng theo model',exact:true}).click();
  await page.getByLabel('Tiêu đề khám phá',{exact:true}).fill('Khám phá công trình');
  await page.getByLabel('Xoay vùng quanh Y (độ)',{exact:true}).fill('35');await page.keyboard.press('Control+s');
  await page.getByText('Đã lưu phân cảnh vào database.',{exact:true}).waitFor();assert.equal(state.exploreArea.rotation_y_deg,35);
  await page.reload();await page.getByRole('button',{name:'Vùng khám phá',exact:true}).first().click();
  assert.equal(await page.getByLabel('Tiêu đề khám phá',{exact:true}).inputValue(),'Khám phá công trình');
  await page.getByRole('button',{name:'Lưới: Tắt',exact:true}).click();await page.getByRole('button',{name:'Đường camera',exact:true}).click();
  await page.screenshot({path:path.join(output,'studio-exploration-guides.png'),fullPage:false});
  rejectAttach=true;await page.getByLabel('Tải model phân cảnh',{exact:true}).setInputFiles({name:'world.glb',mimeType:'model/gltf-binary',buffer:glb});
  await page.getByRole('button',{name:'Thử gán lại file đã tải',exact:true}).waitFor();assert.equal(uploadRequests,1);
  rejectAttach=false;await page.getByRole('button',{name:'Thử gán lại file đã tải',exact:true}).click();
  await page.getByRole('button',{name:'Dùng model chung của tour',exact:true}).waitFor();assert.equal(uploadRequests,1);
  await page.getByRole('button',{name:'Dùng model chung của tour',exact:true}).click();
  await page.getByRole('button',{name:'Chọn model từ R2',exact:true}).waitFor();
  await page.getByRole('button',{name:'Đưa lên Phân cảnh thứ hai',exact:true}).click();await page.getByRole('button',{name:'Đưa xuống Phân cảnh thứ hai',exact:true}).waitFor();
  assert.equal(state.scene.sequence,1);
  await page.getByRole('button',{name:'+ Thêm phân cảnh cùng model',exact:true}).click();await page.getByLabel('Tên phân cảnh mới',{exact:true}).fill('Phân cảnh tiếp theo');
  await page.getByRole('button',{name:'Tạo phân cảnh',exact:true}).click();await page.waitForFunction(()=>window.__studioNavigation==='/admin/studio/3');
  await page.reload();await page.getByRole('button',{name:'Mặt nước',exact:true}).click();
  await page.getByLabel('Nước Y', { exact: true }).fill('-2'); await page.getByRole('heading', { name: 'Mặt nước', exact: true }).click(); rejectSave = 409; await page.getByRole('button', { name: 'Lưu phân cảnh', exact: true }).click(); await page.getByRole('alert').filter({ hasText: 'Dữ liệu đã được thay đổi' }).waitFor();
  page.once('dialog', d => d.dismiss()); await page.getByRole('button', { name: 'Tải lại dữ liệu', exact: true }).click(); assert.equal(await page.getByLabel('Nước Y', { exact: true }).inputValue(), '-2');
  page.once('dialog', d => d.dismiss()); await page.getByRole('button').filter({ hasText: 'Phân cảnh thứ hai' }).first().click(); assert.equal(new URL(page.url()).pathname, '/');
  await page.setViewportSize({ width: 390, height: 844 }); await page.screenshot({ path: path.join(output, 'studio-mobile.png'), fullPage: true }); assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
  rejectSave = 0; heritage.exterior_model_url = null;
  // Reloading this isolated harness intentionally discards the unsaved local draft.
  page.once('dialog', d => d.accept()); await page.reload(); await page.getByText('Chưa có model cho phân cảnh', { exact: true }).waitFor();
  assert.deepEqual(errors, []);assert.equal(previewRequests,0,'Inline authoring must not depend on the preview endpoint');
  console.log(JSON.stringify({ status: 'PASS', model:realModel?'real public R2 GLB (read only)':'synthetic test geometry', checks: ['load error and retry', 'real WebGL canvas', 'capture B', 'per-endpoint FOV', 'play/pause/seek', 'live water', 'save failure/retry', 'water API roundtrip', 'audio preserved', 'stable canvas', 'narrative reload', 'undo/redo', 'Ctrl+S', 'keyframe capture and reload', 'R2 model picker', 'reject non-camera GLB path', 'model inheritance', 'atmosphere persistence', 'explore bounds from actual model', 'explore intro and rotation reload', 'grid and camera guides', 'verified upload retry without duplicate upload', 'no JWT sent to storage', 'story order', 'new scene navigation', '409 preserves draft', 'navigation guard', 'mobile fit', 'missing model'], screenshots: output }, null, 2));
} catch (error) { if (page) { await page.screenshot({path:path.join(output,'failure.png'),fullPage:true}); console.error((await page.locator('body').innerText()).slice(-2500)); } console.error('Browser artifacts:', output); throw error; }
finally { if(page)await page.unrouteAll({behavior:'ignoreErrors'}); await browser?.close(); await new Promise(resolve => server.close(resolve)); }
