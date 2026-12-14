import * as THREE from "three";

export const DRAGON_RGB_TRAVEL_SECONDS = 8;
export const DRAGON_RGB_STEP_SECONDS = 8;
export const DRAGON_RGB_PALETTE = [0x05ff08, 0x27bccc, 0x365dec, 0xb24bdb, 0xf03c24, 0xffb43b]
  .map((color) => new THREE.Color(color));

export function sampleDragonRgb(target: THREE.Color, seconds: number, x: number, headX: number, tailX: number): THREE.Color {
  const distance = THREE.MathUtils.clamp((headX - x) / Math.max(headX - tailX, 0.001), 0, 1);
  const position = (seconds - distance * DRAGON_RGB_TRAVEL_SECONDS) / DRAGON_RGB_STEP_SECONDS;
  const step = Math.floor(position);
  const index = THREE.MathUtils.euclideanModulo(step, DRAGON_RGB_PALETTE.length);
  return target.copy(DRAGON_RGB_PALETTE[index]).lerp(
    DRAGON_RGB_PALETTE[(index + 1) % DRAGON_RGB_PALETTE.length],
    THREE.MathUtils.smoothstep(position - step, 0.35, 1),
  );
}

export function createDragonRgbUniforms() {
  return {
    dragonRgbSeconds: { value: 0 },
    // Replaced with the authored head/tail rig positions when its JSON arrives.
    dragonRgbHeadX: { value: 2725 },
    dragonRgbTailX: { value: -2190 },
    dragonRgbPalette: { value: DRAGON_RGB_PALETTE },
  };
}

export const DRAGON_RGB_GLSL = `
uniform float dragonRgbSeconds;
uniform float dragonRgbHeadX;
uniform float dragonRgbTailX;
uniform vec3 dragonRgbPalette[6];
vec3 dragonRgbAt(float x) {
  float distanceAlong = clamp((dragonRgbHeadX - x) / max(dragonRgbHeadX - dragonRgbTailX, .001), 0.0, 1.0);
  float p = (dragonRgbSeconds - distanceAlong * ${DRAGON_RGB_TRAVEL_SECONDS.toFixed(1)}) / ${DRAGON_RGB_STEP_SECONDS.toFixed(1)};
  int a = int(mod(floor(p), 6.0));
  int b = int(mod(floor(p) + 1.0, 6.0));
  return mix(dragonRgbPalette[a], dragonRgbPalette[b], smoothstep(.35, 1.0, fract(p)));
}`;
