import assert from "node:assert/strict";
import test from "node:test";
import {
  assemblePreviewGlb,
  embeddedKtx2Images,
  ktx2PrefixLength,
  trimKtx2,
} from "../features/tour/three/texture-package";
import { setTextureMinLodPreservingBinding } from "../features/tour/three/progressive-ktx2";

function ktx2(levels: { offset: number; length: number }[], width = 4096) {
  const bytes = new Uint8Array(1024);
  bytes.set([0xab, 0x4b, 0x54, 0x58, 0x20, 0x32, 0x30, 0xbb, 0x0d, 0x0a, 0x1a, 0x0a]);
  const view = new DataView(bytes.buffer);
  view.setUint32(20, width, true);
  view.setUint32(24, width, true);
  view.setUint32(40, levels.length, true);
  view.setUint32(48, 80 + levels.length * 24, true);
  view.setUint32(52, 8, true);
  for (let i = 0; i < levels.length; i += 1) {
    const at = 80 + i * 24;
    view.setBigUint64(at, BigInt(levels[i].offset), true);
    view.setBigUint64(at + 8, BigInt(levels[i].length), true);
  }
  return bytes;
}

test("prefix stops at the 256px mip and trim drops the larger levels", () => {
  const file = ktx2([
    { offset: 800, length: 200 },
    { offset: 500, length: 100 },
    { offset: 300, length: 80 },
    { offset: 200, length: 40 },
    { offset: 120, length: 30 },
  ]);
  assert.equal(ktx2PrefixLength(file, 256), 208);
  const trimmed = trimKtx2(file, 256);
  assert.equal(trimmed.byteLength, 208);
  const view = new DataView(trimmed.buffer);
  assert.equal(view.getUint32(40, true), 1);
  assert.equal(Number(view.getBigUint64(80, true)), 120);
  assert.equal(Number(view.getBigUint64(88, true)), 30);
});

test("preview GLB keeps mesh bytes and renames the trimmed image", () => {
  const mesh = new Uint8Array([1, 2, 3, 4]);
  const image = new Uint8Array([9, 9]);
  const glb = assemblePreviewGlb({
    buffers: [{ byteLength: 1 }],
    bufferViews: [
      { byteOffset: 0, byteLength: 4, target: 34962 },
      { byteOffset: 8, byteLength: 2 },
    ],
    images: [{ mimeType: "image/ktx2", bufferView: 1 }],
    textures: [{ source: 0 }],
  }, new Map([[0, mesh], [1, image]]));
  const view = new DataView(glb.buffer);
  assert.equal(view.getUint32(0, true), 0x46546c67);
  const jsonLength = view.getUint32(12, true);
  const json = JSON.parse(new TextDecoder().decode(glb.subarray(20, 20 + jsonLength)));
  assert.equal(json.images[0].name, "pkg-image-1");
  assert.equal(json.textures[0].name, "pkg-image-1");
  assert.equal(json.bufferViews[1].byteLength, 2);
  assert.equal(embeddedKtx2Images(json)[0]?.bufferView, 1);
  const binAt = 20 + jsonLength + 8;
  assert.deepEqual([...glb.subarray(binAt, binAt + 4)], [1, 2, 3, 4]);
});

test("texture sharpen updates float MIN_LOD and restores Three.js active texture binding", () => {
  const activeBefore = { id: "three-cached-tex" } as unknown as WebGLTexture;
  const texA = { id: "ktx2-a" } as unknown as WebGLTexture;
  const texB = { id: "ktx2-b" } as unknown as WebGLTexture;
  let bound: WebGLTexture | null = activeBefore;
  const recorded: { tex: WebGLTexture | null; pname: number; param: number }[] = [];

  const gl = {
    TEXTURE_2D: 0x0de1,
    TEXTURE_BINDING_2D: 0x8069,
    TEXTURE_MIN_LOD: 0x813a,
    getParameter(pname: number) {
      assert.equal(pname, 0x8069);
      return bound;
    },
    bindTexture(target: number, texture: WebGLTexture | null) {
      assert.equal(target, 0x0de1);
      bound = texture;
    },
    texParameterf(target: number, pname: number, param: number) {
      assert.equal(target, 0x0de1);
      recorded.push({ tex: bound, pname, param });
    },
  } as unknown as WebGL2RenderingContext;

  setTextureMinLodPreservingBinding(gl, [
    { handle: texA, lod: 2.375 },
    { handle: texB, lod: -0.2 },
  ]);

  assert.equal(bound, activeBefore, "must restore active texture binding so Three.js state cache never flickers");
  assert.deepEqual(recorded, [
    { tex: texA, pname: 0x813a, param: 2.375 },
    { tex: texB, pname: 0x813a, param: 0 },
  ]);
});
