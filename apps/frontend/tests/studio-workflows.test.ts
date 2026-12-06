import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createDefaultStudioBundle } from '../features/admin/content-adapter';
import { setStudioBounds, studioBoundsGeometry } from '../features/admin/studio/studio-bounds';
import { createStudioGuides } from '../features/admin/studio/studio-guides';
import { studioDraftIssues } from '../features/admin/studio/studio-validation';
import { frameStudioBounds } from '../features/admin/studio/studio-framing';

test('inline framing fills wide bridge models and keeps all corners visible on desktop and mobile', () => {
  const box = new THREE.Box3(new THREE.Vector3(-250,-5,-10), new THREE.Vector3(250,25,10));
  for (const aspect of [2.2,.7]) {
    const pose = frameStudioBounds(box, aspect)!;
    const camera = new THREE.PerspectiveCamera(pose.fov, aspect, .01, 10000);
    camera.position.set(...pose.position); camera.lookAt(new THREE.Vector3(...pose.target)); camera.updateMatrixWorld();
    let maxHorizontal = 0;
    for (const x of [box.min.x, box.max.x]) for (const y of [box.min.y, box.max.y]) for (const z of [box.min.z, box.max.z]) {
      const projected = new THREE.Vector3(x,y,z).project(camera);
      assert.ok(Math.abs(projected.x) < 1 && Math.abs(projected.y) < 1);
      maxHorizontal = Math.max(maxHorizontal, Math.abs(projected.x));
    }
    assert.ok(maxHorizontal > .6, 'A long bridge should occupy the viewport instead of a small distant strip');
  }
  assert.equal(frameStudioBounds(new THREE.Box3(), 1), null);
});

test('center and full dimensions round-trip without changing spawn or rotation', () => {
  const original = createDefaultStudioBundle(1).exploreArea;
  const changed = setStudioBounds(original, { x:25,y:3,z:-5 }, { x:30,y:6,z:20 });
  assert.deepEqual(studioBoundsGeometry(changed), { center:{ x:25,y:3,z:-5 }, size:{ x:30,y:6,z:20 } });
  assert.deepEqual(changed.spawn_pos, original.spawn_pos);
  assert.notDeepEqual(original.min_bounds, changed.min_bounds);
  assert.throws(() => setStudioBounds(original, { x:0,y:0,z:0 }, { x:1,y:0,z:1 }));
  assert.throws(() => setStudioBounds(original, { x:Infinity,y:0,z:0 }, { x:1,y:1,z:1 }));
});

test('scene guides use actual world bounds, rotated draft area and release geometry', () => {
  const draft = createDefaultStudioBundle(1), before = structuredClone(draft);
  const bounds = new THREE.Box3(new THREE.Vector3(10,2,20), new THREE.Vector3(40,8,50));
  const guide = createStudioGuides(bounds, draft.camera, { ...draft.exploreArea, enabled:true, rotation_y_deg:90 }, { grid:true,camera:true,bounds:true });
  const grid = guide.root.children.find(object => object instanceof THREE.GridHelper)!;
  assert.equal(grid.position.y, 2);
  const wire = guide.root.children.find(object => object instanceof THREE.LineSegments && !(object instanceof THREE.GridHelper) && !(object instanceof THREE.CameraHelper))!;
  assert.equal(wire.rotation.y, Math.PI / 2);
  let disposed = 0;
  guide.root.traverse(object => { if (object instanceof THREE.Line) object.geometry.addEventListener('dispose', () => disposed++); });
  guide.dispose();
  assert.ok(disposed > 0); assert.equal(guide.root.children.length, 0);
  assert.deepEqual(draft, before);
});

test('disabled exploration and optional atmosphere still follow backend validation', () => {
  const draft = createDefaultStudioBundle(1);
  draft.environment.cloud_coverage = 1.5;
  assert.ok(studioDraftIssues(draft).some(issue => issue.includes('mây')));
  draft.environment.cloud_coverage = null;
  draft.exploreArea.enabled = false;
  draft.exploreArea.max_bounds = { ...draft.exploreArea.min_bounds };
  assert.ok(studioDraftIssues(draft).some(issue => issue.includes('giới hạn')));
});
