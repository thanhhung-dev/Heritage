import assert from "node:assert/strict";
import test from "node:test";
import { createWalkInput, LOOK_RAD_PER_PIXEL } from "../features/tour/three/walk-controls";

function setup(t: test.TestContext) {
  const win = new EventTarget();
  const previousWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
  Object.defineProperty(globalThis, "window", { value: win, configurable: true });
  const canvas = Object.assign(new EventTarget(), {
    requestPointerLock() { assert.fail("The cursor must remain visible"); },
    setPointerCapture() { throw new DOMException("Pointer capture unavailable", "InvalidStateError"); },
    releasePointerCapture() { assert.fail("No pointer was captured"); },
  });
  const input = createWalkInput(canvas as unknown as HTMLElement);
  input.attach();
  t.after(() => {
    input.detach();
    if (previousWindow) Object.defineProperty(globalThis, "window", previousWindow);
    else Reflect.deleteProperty(globalThis, "window");
  });
  const pointer = (target: EventTarget, type: string, props: Record<string, number | string> = {}) => {
    const event = new Event(type);
    Object.assign(event, {
      pointerId: 1, button: 0, buttons: 1, pointerType: "mouse", clientX: 10, clientY: 20,
    }, props);
    target.dispatchEvent(event);
  };
  return { win, canvas, input, pointer };
}

test("dragging outside the canvas looks around without locking or capturing the pointer", (t) => {
  const { win, canvas, input, pointer } = setup(t);
  pointer(canvas, "pointerdown");
  pointer(win, "pointermove", { clientX: 30, clientY: 25 });
  assert.deepEqual(input.takeLook(), { x: 20 * LOOK_RAD_PER_PIXEL, y: 5 * LOOK_RAD_PER_PIXEL });
  pointer(win, "pointerup");
  pointer(win, "pointermove", { clientX: 50 });
  assert.deepEqual(input.takeLook(), { x: 0, y: 0 });
});

test("blur, cancellation, and missed mouse release stop the drag", (t) => {
  const { win, canvas, input, pointer } = setup(t);
  for (const stop of ["blur", "pointercancel", "missed-release"]) {
    pointer(canvas, "pointerdown");
    if (stop === "blur") win.dispatchEvent(new Event("blur"));
    else if (stop === "pointercancel") pointer(win, "pointercancel");
    else pointer(win, "pointermove", { buttons: 0 });
    pointer(win, "pointermove", { clientX: 100 });
    assert.deepEqual(input.takeLook(), { x: 0, y: 0 });
  }
});

test("right mouse and unrelated pointers do not turn the camera; detach removes listeners", (t) => {
  const { win, canvas, input, pointer } = setup(t);
  pointer(canvas, "pointerdown", { button: 2 });
  pointer(win, "pointermove", { clientX: 100 });
  assert.deepEqual(input.takeLook(), { x: 0, y: 0 });
  pointer(canvas, "pointerdown");
  pointer(win, "pointermove", { pointerId: 2, clientX: 100 });
  assert.deepEqual(input.takeLook(), { x: 0, y: 0 });
  input.detach();
  pointer(canvas, "pointerdown");
  pointer(win, "pointermove", { clientX: 100 });
  assert.deepEqual(input.takeLook(), { x: 0, y: 0 });
});
