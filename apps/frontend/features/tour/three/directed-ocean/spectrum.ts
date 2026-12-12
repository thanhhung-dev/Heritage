// Ported from directed-games/directed-ocean (MIT License, see ./LICENSE).
// Deep-water JONSWAP spectrum with Mitsuyasu directional spreading and 3-cascade partition.
// Parameters are in SI units. X is east, -Z is north.

export const OCEAN_CASCADE_LENGTHS = [384, 72, 13.5] as const;
const GRAVITY = 9.81;
const TAU = 2 * Math.PI;
const UPWIND = 0.126;

const LANCZOS = [
  0.99999999999980993,
  676.5203681218851,
  -1259.1392167224028,
  771.32342877765313,
  -176.61502916214059,
  12.507343278686905,
  -0.13857109526572012,
  9.9843695780195716e-6,
  1.5056327351493116e-7,
];

function smoothstep(low: number, high: number, x: number): number {
  const u = Math.min(1, Math.max(0, (x - low) / (high - low)));
  return u * u * (3 - 2 * u);
}

function logGamma(x: number): number {
  if (x < 0.5) return Math.log(Math.PI / Math.sin(Math.PI * x)) - logGamma(1 - x);
  const z = x - 1;
  let sum = LANCZOS[0];
  for (let i = 1; i < LANCZOS.length; i++) sum += LANCZOS[i] / (z + i);
  const t = z + 7.5;
  return 0.5 * Math.log(TAU) + (z + 0.5) * Math.log(t) - t + Math.log(sum);
}

function spreadingNorm(s: number): number {
  return Math.exp(logGamma(s + 1) - logGamma(s + 0.5)) / (2 * Math.sqrt(Math.PI));
}

function spreadingExponent(ratio: number): number {
  return Math.max(0.5, 1.5 * 9.77 * ratio ** (ratio < 1 ? 5 : -2.5));
}

const gaussianCache = new Map<number, Float32Array>();

function getGaussian(size: number): Float32Array {
  const cached = gaussianCache.get(size);
  if (cached) return cached;
  const count = size * size;
  const gaussian = new Float32Array(count * OCEAN_CASCADE_LENGTHS.length * 2);
  let seed = 0x9283ae72;
  function random() {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return (seed + 0.5) / 4294967296;
  }
  for (let i = 0; i < gaussian.length; i += 2) {
    const radius = Math.sqrt(-2 * Math.log(random()));
    const phase = TAU * random();
    gaussian[i] = radius * Math.cos(phase);
    gaussian[i + 1] = radius * Math.sin(phase);
  }
  gaussianCache.set(size, gaussian);
  return gaussian;
}

export interface SpectrumParams {
  size: number;
  speed: number;
  heading: number;
  fetchKm: number;
  wavelength: number;
  automatic: boolean;
}

export function generateSpectrum({
  size,
  speed,
  heading,
  fetchKm,
  wavelength,
  automatic,
}: SpectrumParams): { pairs: Float32Array; peakLength: number } {
  const count = size * size;
  const gaussian = getGaussian(size);
  const crossover = OCEAN_CASCADE_LENGTHS.map((length) => (Math.PI * size) / (1.5 * length));

  function bandWindow(band: number, k: number): number {
    const below = band ? smoothstep(crossover[band - 1] / 1.5, crossover[band - 1] * 1.5, k) : 1;
    return below * (1 - smoothstep(crossover[band] / 1.5, crossover[band] * 1.5, k));
  }

  const wind = Math.max(speed, 0.01);
  const fetch = Math.max(100, fetchKm * 1000);
  const dimensionlessFetch = (GRAVITY * fetch) / (wind * wind);
  const peak = automatic
    ? (Math.max(0.855, 22 * dimensionlessFetch ** (-1 / 3)) * GRAVITY) / wind
    : Math.sqrt((TAU * GRAVITY) / wavelength);
  const peakLength = (TAU * GRAVITY) / (peak * peak);
  const alpha = automatic
    ? 0.076 * dimensionlessFetch ** -0.22
    : 0.076 * ((wind * peak) / (22 * GRAVITY)) ** 0.66;
  const angle = ((heading % 360) * Math.PI) / 180;
  const east = Math.sin(angle);
  const south = -Math.cos(angle);
  const pairs = new Float32Array(count * OCEAN_CASCADE_LENGTHS.length * 4);

  for (let band = 0; band < OCEAN_CASCADE_LENGTHS.length; band++) {
    const length = OCEAN_CASCADE_LENGTHS[band];
    const dk = TAU / length;
    for (let z = 0; z < size; z++) {
      for (let x = 0; x < size; x++) {
        if ((!x && !z) || x === size / 2 || z === size / 2 || !speed) continue;
        const kx = (x < size / 2 ? x : x - size) * dk;
        const kz = (z < size / 2 ? z : z - size) * dk;
        const k = Math.hypot(kx, kz);
        const win = bandWindow(band, k);
        if (win === 0 || k >= (size * dk) / 2) continue;
        const omega = Math.sqrt(GRAVITY * k);
        const ratio = omega / peak;
        const sigma = ratio < 1 ? 0.07 : 0.09;
        const bump = Math.exp(-0.5 * ((ratio - 1) / sigma) ** 2);
        const frequencyEnergy =
          ((alpha * GRAVITY ** 2) / omega ** 5) *
          Math.exp(-1.25 / ratio ** 4) *
          3.3 ** bump;
        const halfAngle = Math.max(0, Math.min(1, (1 + (kx * east + kz * south) / k) / 2));
        const s = spreadingExponent(ratio);
        const spread = spreadingNorm(s) * halfAngle ** s * (UPWIND + (1 - UPWIND) * halfAngle);
        const energy = ((frequencyEnergy * spread * omega) / (2 * k * k)) * dk * dk * win;
        const scale = Math.SQRT1_2 * Math.sqrt(energy);
        const index = band * count + z * size + x;
        const mirror = band * count + ((size - z) % size) * size + ((size - x) % size);
        pairs[4 * index] = pairs[4 * mirror + 2] = gaussian[2 * index] * scale;
        pairs[4 * index + 1] = pairs[4 * mirror + 3] = gaussian[2 * index + 1] * scale;
      }
    }
  }
  return { pairs, peakLength };
}
