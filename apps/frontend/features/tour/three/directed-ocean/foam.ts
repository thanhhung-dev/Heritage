// Ported from directed-games/directed-ocean (MIT License, see ./LICENSE).
// Generates a seamless, tileable procedural sea-foam texture (R: macro web, G: fine bubbles, B: mist).

function hash(x: number, y: number, seed: number): number {
  let h = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(seed, 1442695041);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function smoothstep(a: number, b: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

function periodicNoise(u: number, v: number, cells: number, seed: number): number {
  const x = u * cells;
  const y = v * cells;
  const x0 = Math.floor(x) % cells;
  const y0 = Math.floor(y) % cells;
  const x1 = (x0 + 1) % cells;
  const y1 = (y0 + 1) % cells;
  const fx = x - Math.floor(x);
  const fy = y - Math.floor(y);
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);
  const a = hash(x0, y0, seed);
  const b = hash(x1, y0, seed);
  const c = hash(x0, y1, seed);
  const d = hash(x1, y1, seed);
  return a + (b - a) * sx + (c + (d - c) * sx - (a + (b - a) * sx)) * sy;
}

function makeWorley(cells: number, seed: number) {
  const px = new Float32Array(cells * cells);
  const py = new Float32Array(cells * cells);
  for (let y = 0; y < cells; y++) {
    for (let x = 0; x < cells; x++) {
      const i = y * cells + x;
      px[i] = 0.12 + 0.76 * hash(x, y, seed);
      py[i] = 0.12 + 0.76 * hash(x, y, seed + 97);
    }
  }
  return (u: number, v: number): [number, number] => {
    const gx = u * cells;
    const gy = v * cells;
    const ix = Math.floor(gx);
    const iy = Math.floor(gy);
    const fx = gx - ix;
    const fy = gy - iy;
    let d1 = 9;
    let d2 = 9;
    for (let oy = -1; oy <= 1; oy++) {
      const cy = (iy + oy + cells) % cells;
      for (let ox = -1; ox <= 1; ox++) {
        const cx = (ix + ox + cells) % cells;
        const idx = cy * cells + cx;
        const dx = ox + px[idx] - fx;
        const dy = oy + py[idx] - fy;
        const d = dx * dx + dy * dy;
        if (d < d1) {
          d2 = d1;
          d1 = d;
        } else if (d < d2) {
          d2 = d;
        }
      }
    }
    return [Math.sqrt(d1), Math.sqrt(d2)];
  };
}

let cachedFoamData: { size: number; data: Uint8Array } | null = null;

export function generateFoamData(size = 256): Uint8Array {
  if (cachedFoamData && cachedFoamData.size === size) return cachedFoamData.data;
  const wA = makeWorley(7, 11);
  const wB = makeWorley(15, 29);
  const wC = makeWorley(28, 53);
  const wD = makeWorley(48, 83);
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    const v = (y + 0.5) / size;
    for (let x = 0; x < size; x++) {
      const u = (x + 0.5) / size;
      const warpX =
        (periodicNoise(u, v, 8, 101) - 0.5) * 0.055 +
        (periodicNoise(u, v, 16, 131) - 0.5) * 0.02;
      const warpY =
        (periodicNoise(u, v, 8, 173) - 0.5) * 0.055 +
        (periodicNoise(u, v, 16, 199) - 0.5) * 0.02;
      const wu = (u + warpX + 1) % 1;
      const wv = (v + warpY + 1) % 1;

      const [a1] = wA(wu, wv);
      const [b1, b2] = wB(wu, wv);
      const [c1, c2] = wC(wu, wv);
      const [d1] = wD(wu, wv);

      const fbm =
        0.52 * periodicNoise(wu, wv, 8, 211) +
        0.3 * periodicNoise(wu, wv, 16, 241) +
        0.18 * periodicNoise(wu, wv, 32, 277);

      const largeHoles = smoothstep(0.24, 0.58, a1);
      const medWeb = 1.0 - smoothstep(0.03, 0.22, b2 - b1);
      const medHoles = smoothstep(0.22, 0.56, b1);
      const macro = Math.min(
        1,
        Math.max(0, 0.52 * largeHoles + 0.32 * medHoles + 0.34 * medWeb + 0.26 * fbm - 0.22),
      );

      const fineRims = 1.0 - smoothstep(0.02, 0.18, c2 - c1);
      const microBubbles = smoothstep(0.18, 0.54, d1);
      const fine = Math.min(
        1,
        Math.max(0, 0.48 * microBubbles + 0.42 * fineRims + 0.28 * fbm - 0.14),
      );

      const mist = Math.min(1, Math.max(0, 0.65 * fbm + 0.35 * smoothstep(0.15, 0.65, c1)));

      const i = 4 * (y * size + x);
      data[i] = Math.round(macro * 255);
      data[i + 1] = Math.round(fine * 255);
      data[i + 2] = Math.round(mist * 255);
      data[i + 3] = 255;
    }
  }
  cachedFoamData = { size, data };
  return data;
}
