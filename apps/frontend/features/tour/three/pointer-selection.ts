/** A drag stays a drag even if the pointer returns to its starting position. */
export function attachPointerSelection(
  canvas: EventTarget,
  onSelect: (event: PointerEvent) => void,
  events: EventTarget = window,
) {
  let press: { id: number; x: number; y: number; dragged: boolean } | null = null;
  const cancel = () => { press = null; };
  const moved = (event: PointerEvent) => {
    if (press && press.id === event.pointerId && Math.hypot(event.clientX - press.x, event.clientY - press.y) > 6) {
      press.dragged = true;
    }
  };
  const down = (event: PointerEvent) => {
    if (event.button !== 0 || event.isPrimary === false || press) { cancel(); return; }
    press = { id: event.pointerId, x: event.clientX, y: event.clientY, dragged: false };
  };
  const up = (event: PointerEvent) => {
    moved(event);
    const selected = press && press.id === event.pointerId && event.button === 0 && !press.dragged;
    cancel();
    if (selected) onSelect(event);
  };
  const onDown = down as EventListener;
  const onMove = moved as EventListener;
  const onUp = up as EventListener;
  canvas.addEventListener("pointerdown", onDown);
  canvas.addEventListener("pointerup", onUp);
  events.addEventListener("pointermove", onMove);
  events.addEventListener("pointerup", cancel);
  events.addEventListener("pointercancel", cancel);
  events.addEventListener("blur", cancel);
  return () => {
    cancel();
    canvas.removeEventListener("pointerdown", onDown);
    canvas.removeEventListener("pointerup", onUp);
    events.removeEventListener("pointermove", onMove);
    events.removeEventListener("pointerup", cancel);
    events.removeEventListener("pointercancel", cancel);
    events.removeEventListener("blur", cancel);
  };
}
