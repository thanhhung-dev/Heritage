import assert from 'node:assert/strict';
import test from 'node:test';
import { createHdriResource } from '../features/tour/three/hdri-resource';
import { hdrDimensions, loadHdriTexture } from '../features/tour/three/hdri-loader';

test('HDRI parser loads actual Radiance pixels and rejects oversized decoded images', async () => {
  const bytes=new TextEncoder().encode('#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n-Y 1 +X 2\n');
  const body=new Uint8Array(bytes.length+8);body.set(bytes);body.set([128,64,32,129,64,128,32,129],bytes.length);
  assert.deepEqual(hdrDimensions(body.buffer),{width:2,height:1});
  assert.throws(()=>hdrDimensions(new TextEncoder().encode('#?RADIANCE\n-Y 9000 +X 9000\n').buffer),/resolution/);
  const original=globalThis.fetch;
  globalThis.fetch=async()=>new Response(body);
  try {
    const texture=await loadHdriTexture('https://assets.example.test/sky.hdr',new AbortController().signal);
    assert.equal(texture.image.width,2);assert.equal(texture.image.height,1);
    assert.ok(texture.image.data && texture.image.data.length>0);texture.dispose();
    globalThis.fetch=async()=>new Response('missing',{status:404});
    await assert.rejects(loadHdriTexture('https://assets.example.test/missing.hdr',new AbortController().signal),/404/);
  } finally {globalThis.fetch=original;}
});

test('late HDRI responses cannot overwrite the current scene and resources are disposed once', async () => {
  const waiting=new Map<string,(value:string)=>void>(),installed:string[]=[],released:string[]=[];
  const manager=createHdriResource<string>(url=>new Promise(resolve=>waiting.set(url,resolve)),value=>installed.push(value),value=>released.push(value));
  const old=manager.select('old'),current=manager.select('current');
  waiting.get('current')!('current-texture');assert.equal(await current,true);
  waiting.get('old')!('stale-texture');assert.equal(await old,false);
  assert.deepEqual(installed,['current-texture']);assert.deepEqual(released,['stale-texture']);
  await manager.select('current');assert.equal(installed.length,2);
  await manager.select(null);assert.deepEqual(released,['stale-texture','current-texture']);
  const last=manager.select('last');manager.dispose();waiting.get('last')!('last-texture');
  assert.equal(await last,false);assert.equal(released.filter(value=>value==='last-texture').length,1);
});
