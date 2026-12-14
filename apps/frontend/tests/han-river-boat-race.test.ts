import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { raceHighlights } from "../features/tour/three/han-river-boat-race";
import { createSceneHighlights } from "../features/tour/three/scene-highlights";
import type { ModelLoader } from "../features/tour/three/model-loader";

const s4 = { slug: "s4", title: "Đua ghe trên sông Hàn: Nhịp chèo ngày hội" };
const [race] = raceHighlights("cau-song-han", s4, []);

test("S4 fallback keeps unrelated highlights and defers to authored race timing", () => {
  assert.ok(race);
  const authored = { ...race, id: 5, startSeconds: 10, endSeconds: 25 };
  const other = { ...race, id: 6, model_url: "/other.glb", animation_type: null };
  assert.deepEqual(raceHighlights("cau-song-han", s4, [other]), [other, race]);
  assert.deepEqual(raceHighlights("cau-song-han", s4, [authored]), [authored]);
  assert.deepEqual(raceHighlights("cau-rong", s4, []), []);
  assert.deepEqual(raceHighlights("cau-song-han", { ...s4, title: "Cây cầu quay" }, []), []);
  for (const slug of ["s3", "s5"]) assert.deepEqual(raceHighlights("cau-song-han", { ...s4, slug }, []), []);
});

test("real GLB drives four independent teams, paddle spray and wake from narration time", async () => {
  const bytes = await readFile(new URL("../public/models/cau-song-han/ghe-dua.glb", import.meta.url));
  const gltf = await new GLTFLoader().parseAsync(new Uint8Array(bytes).buffer, "");
  const urls: string[] = [];
  const loader = { load: async (url: string) => { urls.push(url); return gltf; } } as unknown as ModelLoader;
  const scene = new THREE.Scene();
  const controller = createSceneHighlights(scene, loader, () => {});
  await controller.set([{ ...race, model_url: "https://cdn.example.com" + race.model_url, startSeconds: 1, endSeconds: 71 }]);
  assert.deepEqual(urls, [race.model_url]);
  const fleet = scene.getObjectByName("HanRiverBoatRace")!;
  assert.equal(fleet.children.length, 4);
  controller.update(0.5);
  assert.equal(fleet.visible, false);
  controller.update(1);
  assert.equal(fleet.visible, true);
  const colors = fleet.children.map(boat => {
    const shirts = boat.getObjectByName("AoDoi") as THREE.SkinnedMesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;
    assert.ok(shirts.skeleton.bones.includes(boat.getObjectByName("Paddle_0") as THREE.Bone));
    return shirts.material.color.getHex();
  });
  assert.equal(new Set(colors).size, 4);
  const boat = fleet.children[0];
  const paddle = boat.getObjectByName("Paddle_0")!;
  const spray = boat.getObjectByName("BowWakeAndSpray") as THREE.Points;
  const geometry = spray.geometry;
  const snapshot = () => [boat.position.z, ...paddle.position.toArray(),
    ...geometry.attributes.position.array.slice(0, 3 * geometry.drawRange.count)];
  const position = (t: number) => { controller.update(1 + t); return boat.position.z; };
  const early = position(20) - position(19);
  assert.ok(position(37) - position(36) > early);
  assert.ok(position(65) - position(64) < 2.1);
  position(33.14);
  const before = snapshot();
  assert.equal(controller.update(34.14), false);
  assert.ok(geometry.drawRange.count > 320, "spray appears in addition to bow foam");
  position(45);
  assert.notDeepEqual(paddle.position.toArray(), before.slice(1, 4));
  position(33.14);
  assert.deepEqual(snapshot(), before);
  controller.update(71);
  assert.equal(fleet.visible, false);
  let disposed = false;
  geometry.addEventListener("dispose", () => { disposed = true; });
  await controller.set([]);
  assert.equal(disposed, true);
  assert.equal(scene.getObjectByName(fleet.name), undefined);
  controller.dispose();
});
