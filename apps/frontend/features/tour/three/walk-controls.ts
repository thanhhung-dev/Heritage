/**
 * Điều khiển đi bộ kiểu phòng trưng bày (Galerio): WASD đi, chuột nhìn.
 *
 * Chuột không còn là cần gạt (kéo dọc = đi). Kéo hoặc pointer-lock: movementX
 * quay ngang, movementY ngẩng/cúi. Cần gạt ảo trên mobile giữ quy ước cũ
 * (dọc = tiến/lùi, ngang = quay) vì ngón tay không có pointer-lock.
 */

/** Vùng chết cho cần gạt ảo (gốc `qT`). */
export const INPUT_DEAD_ZONE = 0.15;
/** Tốc độ quay khi cần gạt ở biên (gốc `KR`). */
export const TURN_SPEED_DEG_PER_SECOND = 90;
/** Tốc độ đi (gốc `jR`). */
export const WALK_SPEED = 5;
/** Radian mỗi pixel chuột. Galerio dùng 0.002 × movement × camMoveSpeed. */
export const LOOK_RAD_PER_PIXEL = 0.002;
/** Trần ngẩng/cúi, đủ thấy trần và sàn, không lật camera. */
export const MAX_LOOK_PITCH = 1.2;

const MOVE_KEYS = new Set(["w", "a", "s", "d"]);

export interface WalkInput {
  /** Tiến/lui, dương là đi tới. */
  forward: number;
  /** Sang ngang, dương là sang phải. */
  strafe: number;
  /** Quay từ cần gạt, dương là quay sang phải. Đã áp vùng chết, trong `[-1, 1]`. */
  turn: number;
}

export interface WalkLook {
  /** Dương = quay phải (radian đã nhân độ nhạy). */
  x: number;
  /** Dương = cúi xuống (radian đã nhân độ nhạy). */
  y: number;
}

export interface WalkInputSource {
  attach(): void;
  detach(): void;
  clear(): void;
  setStick(x: number, y: number): void;
  releaseStick(): void;
  read(): WalkInput;
  /** Lấy và xoá delta nhìn đã tích từ lần gọi trước. */
  takeLook(): WalkLook;
}

const isEditable = (target: EventTarget | null) => {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || target.isContentEditable;
};

const lockTarget = (canvas: HTMLElement) => {
  const doc = canvas.ownerDocument as Document & { pointerLockElement?: Element | null };
  return doc.pointerLockElement ?? null;
};

export function createWalkInput(canvas: HTMLElement): WalkInputSource {
  const keys = new Set<string>();
  /**
   * Cần gạt ảo trên màn hình (mobile). Không phải pointer event trên canvas nên
   * không đi qua chuột; React đẩy giá trị đã chuẩn hoá `[-1, 1]` vào đây.
   */
  const stick = { x: 0, y: 0, active: false };
  const look = { x: 0, y: 0 };
  let pointerId: number | null = null;
  let lastX = 0;
  let lastY = 0;
  let attached = false;

  const addLook = (dx: number, dy: number) => {
    if (!Number.isFinite(dx) || !Number.isFinite(dy)) return;
    look.x += dx * LOOK_RAD_PER_PIXEL;
    look.y += dy * LOOK_RAD_PER_PIXEL;
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.metaKey || event.ctrlKey || event.altKey || isEditable(event.target)) return;
    const key = event.key.toLowerCase();
    if (MOVE_KEYS.has(key)) keys.add(key);
  };

  const onKeyUp = (event: KeyboardEvent) => {
    keys.delete(event.key.toLowerCase());
  };

  // Mất focus giữa chừng (đổi tab, mở hộp thoại) sẽ nuốt luôn keyup ⇒ kẹt phím.
  const onBlur = () => keys.clear();

  const onPointerDown = (event: PointerEvent) => {
    if (pointerId !== null) return;
    pointerId = event.pointerId;
    lastX = event.clientX;
    lastY = event.clientY;
    const el = canvas as HTMLElement & { requestPointerLock?: () => void };
    el.requestPointerLock?.();
    canvas.setPointerCapture?.(event.pointerId);
  };

  const onPointerMove = (event: PointerEvent) => {
    const locked = lockTarget(canvas) === canvas;
    // Pointer-lock bắn cùng event lên canvas và window. Chỉ lấy một nguồn.
    if (locked) {
      if (event.currentTarget !== window) return;
      addLook(event.movementX, event.movementY);
      return;
    }
    if (event.currentTarget === window || event.pointerId !== pointerId) return;
    addLook(event.clientX - lastX, event.clientY - lastY);
    lastX = event.clientX;
    lastY = event.clientY;
  };

  const release = (event: PointerEvent) => {
    if (event.pointerId !== pointerId) return;
    pointerId = null;
    canvas.releasePointerCapture?.(event.pointerId);
  };

  return {
    attach() {
      if (attached) return;
      attached = true;
      window.addEventListener("keydown", onKeyDown);
      window.addEventListener("keyup", onKeyUp);
      window.addEventListener("blur", onBlur);
      canvas.addEventListener("pointerdown", onPointerDown);
      canvas.addEventListener("pointermove", onPointerMove);
      window.addEventListener("pointermove", onPointerMove);
      canvas.addEventListener("pointerup", release);
      canvas.addEventListener("pointercancel", release);
    },

    detach() {
      if (!attached) return;
      attached = false;
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", onBlur);
      canvas.removeEventListener("pointerdown", onPointerDown);
      canvas.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointermove", onPointerMove);
      canvas.removeEventListener("pointerup", release);
      canvas.removeEventListener("pointercancel", release);
      keys.clear();
      look.x = 0;
      look.y = 0;
      pointerId = null;
    },

    clear() {
      keys.clear();
      look.x = 0;
      look.y = 0;
      stick.x = 0;
      stick.y = 0;
      stick.active = false;
    },

    /**
     * Cần gạt ảo: toạ độ đã chuẩn hoá `[-1, 1]`, gốc ở tâm, y dương là kéo XUỐNG
     * (lùi).
     */
    setStick(x: number, y: number) {
      stick.x = Math.max(-1, Math.min(1, x));
      stick.y = Math.max(-1, Math.min(1, y));
      stick.active = true;
    },

    releaseStick() {
      stick.x = 0;
      stick.y = 0;
      stick.active = false;
    },

    read(): WalkInput {
      let forward = 0;
      let strafe = 0;

      if (keys.has("w")) forward += 1;
      if (keys.has("s")) forward -= 1;
      if (keys.has("d")) strafe += 1;
      if (keys.has("a")) strafe -= 1;

      if (stick.active && Math.abs(stick.y) >= INPUT_DEAD_ZONE) forward -= stick.y;

      let turn = 0;
      if (stick.active && Math.abs(stick.x) >= INPUT_DEAD_ZONE) turn += stick.x;
      turn = Math.max(-1, Math.min(1, turn));

      return { forward, strafe, turn };
    },

    takeLook(): WalkLook {
      const next = { x: look.x, y: look.y };
      look.x = 0;
      look.y = 0;
      return next;
    },
  };
}
