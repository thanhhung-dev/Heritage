import assert from "node:assert/strict";
import test from "node:test";
import { attachPointerSelection } from "../features/tour/three/pointer-selection";

function setup() {
  const canvas = new EventTarget();
  const events = new EventTarget();
  let selections = 0;
  const dispose = attachPointerSelection(canvas, () => { selections += 1; }, events);
  const pointer = (type: string, props: Record<string, number | boolean> = {}, target = canvas) => {
    const event = new Event(type);
    Object.assign(event, { pointerId: 1, button: 0, isPrimary: true, clientX: 0, clientY: 0 }, props);
    target.dispatchEvent(event);
  };
  return { canvas, events, pointer, dispose, count: () => selections };
}

test("mouse click and touch tap select once, allowing small hand movement", () => {
  const s = setup();
  s.pointer("pointerdown");
  s.pointer("pointerup", { clientX: 3, clientY: 2 });
  assert.equal(s.count(), 1);
  s.pointer("pointerup");
  assert.equal(s.count(), 1, "release without press must not select");
  s.pointer("pointerdown", { pointerId: 2 });
  s.pointer("pointerup", { pointerId: 2 });
  assert.equal(s.count(), 2);
  s.dispose();
});

test("dragging away and back, right click and multiple fingers never select", () => {
  const s = setup();
  s.pointer("pointerdown");
  s.pointer("pointermove", { clientX: 30 }, s.events);
  s.pointer("pointerup");
  s.pointer("pointerdown", { button: 2 });
  s.pointer("pointerup", { button: 2 });
  s.pointer("pointerdown");
  s.pointer("pointerdown", { pointerId: 2, isPrimary: false });
  s.pointer("pointerup");
  assert.equal(s.count(), 0);
  s.dispose();
});

test("cancel, blur, release outside and mismatched pointer prevent stale selections", () => {
  const s = setup();
  for (const type of ["pointercancel", "blur", "pointerup"]) {
    s.pointer("pointerdown");
    s.pointer(type, {}, s.events);
    s.pointer("pointerup");
  }
  s.pointer("pointerdown");
  s.pointer("pointerup", { pointerId: 2 });
  assert.equal(s.count(), 0);
  s.dispose();
  s.pointer("pointerdown");
  s.pointer("pointerup");
  assert.equal(s.count(), 0, "dispose removes all picking listeners");
});
