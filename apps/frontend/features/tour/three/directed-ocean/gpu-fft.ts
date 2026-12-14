// Ported from directed-games/directed-ocean (MIT License, see ./LICENSE).
// WebGL2 3-cascade Stockham IFFT + normal/Jacobian/persistent foam solver using Three.js WebGLRenderTarget.

import * as THREE from "three";
import { OCEAN_CASCADE_LENGTHS, generateSpectrum } from "./spectrum";

const FULLSCREEN_VS = /* glsl */ `
out vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

function makeEvolveModesFS(n: number) {
  return /* glsl */ `
precision highp float;
const int N = ${n};
const float TAU = 6.28318530718;
uniform sampler2D uDesired;
uniform sampler2D uModes;
uniform float uDt;
uniform vec3 uLengths;
out vec4 outModes;
void main() {
  ivec2 px = ivec2(gl_FragCoord.xy);
  int band = px.y / N;
  ivec2 cell = ivec2(px.x, px.y - band * N);
  vec2 signedIdx = vec2(cell.x >= N / 2 ? cell.x - N : cell.x, cell.y >= N / 2 ? cell.y - N : cell.y);
  float len = band == 0 ? uLengths.x : (band == 1 ? uLengths.y : uLengths.z);
  vec2 k = signedIdx * TAU / len;
  float km = length(k);
  float omega = sqrt(9.81 * km);
  float response = clamp(8.0 / max(omega, 0.01), 0.45, 14.0);
  vec4 cur = texelFetch(uModes, px, 0);
  vec4 tgt = texelFetch(uDesired, px, 0);
  outModes = mix(cur, tgt, 1.0 - exp(-uDt / response));
}
`;
}

function makeEvolveWavesFS(n: number) {
  return /* glsl */ `
precision highp float;
const int N = ${n};
const float TAU = 6.28318530718;
uniform sampler2D uModes;
uniform float uTime;
uniform vec3 uLengths;
out vec4 outWaves;
vec2 cmul(vec2 a, vec2 b) { return vec2(a.x * b.x - a.y * b.y, a.x * b.y + a.y * b.x); }
void main() {
  ivec2 px = ivec2(gl_FragCoord.xy);
  int band = px.y / N;
  ivec2 cell = ivec2(px.x, px.y - band * N);
  vec2 signedIdx = vec2(cell.x >= N / 2 ? cell.x - N : cell.x, cell.y >= N / 2 ? cell.y - N : cell.y);
  float len = band == 0 ? uLengths.x : (band == 1 ? uLengths.y : uLengths.z);
  vec2 k = signedIdx * TAU / len;
  float km = length(k);
  float omega = sqrt(9.81 * km);
  vec4 a = texelFetch(uModes, px, 0);
  vec2 phase = vec2(cos(omega * uTime), -sin(omega * uTime) * 0.94);
  vec2 h = cmul(a.xy, phase) + cmul(a.zw, phase) * vec2(1.0, -1.0);
  vec2 unit = k / max(km, 0.00001);
  vec2 plusI = vec2(-h.y, h.x);
  outWaves = vec4(h, plusI * unit.x - h * unit.y);
}
`;
}

function makeFftFS(n: number) {
  return /* glsl */ `
precision highp float;
const int N = ${n};
const int HALF = ${n / 2};
const float TAU = 6.28318530718;
uniform sampler2D uSource;
uniform int uSpan;
uniform int uVertical;
out vec4 outVal;
vec2 cmul(vec2 a, vec2 b) { return vec2(a.x * b.x - a.y * b.y, a.x * b.y + a.y * b.x); }
void main() {
  ivec2 px = ivec2(gl_FragCoord.xy);
  int band = px.y / N;
  int yLocal = px.y - band * N;
  int idx = uVertical == 1 ? yLocal : px.x;
  int step2 = uSpan * 2;
  int block = idx / step2;
  int j = idx - block * step2;
  int k = j >= uSpan ? j - uSpan : j;
  int in0 = block * uSpan + k;
  int in1 = in0 + HALF;
  ivec2 p0 = uVertical == 1 ? ivec2(px.x, band * N + in0) : ivec2(in0, px.y);
  ivec2 p1 = uVertical == 1 ? ivec2(px.x, band * N + in1) : ivec2(in1, px.y);
  vec4 even = texelFetch(uSource, p0, 0);
  vec4 odd = texelFetch(uSource, p1, 0);
  float angle = TAU * float(k) / float(step2);
  vec2 tw = vec2(cos(angle), sin(angle));
  vec4 rot = vec4(cmul(odd.xy, tw), cmul(odd.zw, tw));
  outVal = j >= uSpan ? (even - rot) : (even + rot);
}
`;
}

function makeSurfaceFS(n: number, mode: "disp" | "detail") {
  return /* glsl */ `
precision highp float;
const int N = ${n};
const int MASK = ${n - 1};
const float CHOP = 1.35;
uniform sampler2D uSpatial;
uniform sampler2D uPrevFoam;
uniform int uBand;
uniform float uLength;
uniform vec2 uWind;
uniform float uDt;
out vec4 outColor;
vec4 at(int x, int z) {
  return texelFetch(uSpatial, ivec2(x & MASK, uBand * N + (z & MASK)), 0);
}
void main() {
  ivec2 px = ivec2(gl_FragCoord.xy);
  float deriv = 0.5 * float(N) / uLength;
  vec3 gain = vec3(CHOP, 1.0, CHOP) * deriv;
  vec3 ex = (at(px.x + 1, px.y).zxw - at(px.x - 1, px.y).zxw) * gain;
  vec3 ez = (at(px.x, px.y + 1).zxw - at(px.x, px.y - 1).zxw) * gain;
  vec3 tx = vec3(1.0, 0.0, 0.0) + ex;
  vec3 tz = vec3(0.0, 0.0, 1.0) + ez;
  vec3 normal = normalize(cross(tz, tx));
  float mean = 0.5 * (tx.x + tz.z);
  float gap = 0.5 * (tx.x - tz.z);
  float squeeze = mean - sqrt(max(gap * gap + tz.x * tx.z, 0.0));
  float downwind = smoothstep(0.0, 0.2, dot(normal.xz, uWind));
  float crest = clamp(1.0 - squeeze, 0.0, 1.0) * downwind;
  vec2 uv = (vec2(px) + 0.5) / float(N) - uWind * 1.35 * uDt / uLength;
  float prev = texture(uPrevFoam, uv).w;
  float foam = max(crest, prev * exp(-uDt / 1.9));
  ${
    mode === "disp"
      ? "vec4 v = at(px.x, px.y); outColor = vec4(v.z * CHOP, v.x, v.w * CHOP, foam);"
      : "outColor = vec4(normal, foam);"
  }
}
`;
}

export function canUseDirectedOceanGpu(renderer?: THREE.WebGLRenderer | null): boolean {
  if (!renderer) return false;
  return Boolean(
    renderer.capabilities.isWebGL2 && renderer.extensions.has("EXT_color_buffer_float"),
  );
}

export interface DirectedOceanSolverParams {
  size: 64 | 128;
  speed: number;
  heading: number;
  fetchKm: number;
  wavelength: number;
  automatic: boolean;
}

export function createDirectedOceanGpuSolver(
  renderer: THREE.WebGLRenderer,
  params: DirectedOceanSolverParams,
) {
  const n = params.size;
  const bands = OCEAN_CASCADE_LENGTHS.length;
  const stages = Math.log2(n);
  const linearFloat = renderer.extensions.has("OES_texture_float_linear");
  const sampleFilter = linearFloat ? THREE.LinearFilter : THREE.NearestFilter;

  const { pairs } = generateSpectrum(params);
  const desiredTex = new THREE.DataTexture(
    pairs,
    n,
    n * bands,
    THREE.RGBAFormat,
    THREE.FloatType,
  );
  desiredTex.minFilter = THREE.NearestFilter;
  desiredTex.magFilter = THREE.NearestFilter;
  desiredTex.generateMipmaps = false;
  desiredTex.needsUpdate = true;

  const makeStackedRT = () =>
    new THREE.WebGLRenderTarget(n, n * bands, {
      type: THREE.FloatType,
      format: THREE.RGBAFormat,
      minFilter: THREE.NearestFilter,
      magFilter: THREE.NearestFilter,
      depthBuffer: false,
      stencilBuffer: false,
    });

  const makeBandRT = () => {
    const rt = new THREE.WebGLRenderTarget(n, n, {
      type: THREE.FloatType,
      format: THREE.RGBAFormat,
      minFilter: sampleFilter,
      magFilter: sampleFilter,
      wrapS: THREE.RepeatWrapping,
      wrapT: THREE.RepeatWrapping,
      depthBuffer: false,
      stencilBuffer: false,
      generateMipmaps: false,
    });
    return rt;
  };

  let modesPrev = makeStackedRT();
  let modesNext = makeStackedRT();
  const fftA = makeStackedRT();
  const fftB = makeStackedRT();

  const dispTargets = Array.from({ length: bands }, () => makeBandRT());
  const detailTargetsA = Array.from({ length: bands }, () => makeBandRT());
  const detailTargetsB = Array.from({ length: bands }, () => makeBandRT());
  let detailFlip = false;

  const lengthsVec = new THREE.Vector3(
    OCEAN_CASCADE_LENGTHS[0],
    OCEAN_CASCADE_LENGTHS[1],
    OCEAN_CASCADE_LENGTHS[2],
  );
  const angle = ((params.heading % 360) * Math.PI) / 180;
  const windVec = new THREE.Vector2(Math.sin(angle), -Math.cos(angle));

  const quadGeo = new THREE.PlaneGeometry(2, 2);
  const quadCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const quadScene = new THREE.Scene();

  const evolveModesMat = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    vertexShader: FULLSCREEN_VS,
    fragmentShader: makeEvolveModesFS(n),
    uniforms: {
      uDesired: { value: desiredTex },
      uModes: { value: desiredTex },
      uDt: { value: 0.016 },
      uLengths: { value: lengthsVec },
    },
    depthTest: false,
    depthWrite: false,
  });

  const evolveWavesMat = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    vertexShader: FULLSCREEN_VS,
    fragmentShader: makeEvolveWavesFS(n),
    uniforms: {
      uModes: { value: modesPrev.texture },
      uTime: { value: 0 },
      uLengths: { value: lengthsVec },
    },
    depthTest: false,
    depthWrite: false,
  });

  const fftMat = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    vertexShader: FULLSCREEN_VS,
    fragmentShader: makeFftFS(n),
    uniforms: {
      uSource: { value: fftA.texture },
      uSpan: { value: 1 },
      uVertical: { value: 0 },
    },
    depthTest: false,
    depthWrite: false,
  });

  const dispMat = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    vertexShader: FULLSCREEN_VS,
    fragmentShader: makeSurfaceFS(n, "disp"),
    uniforms: {
      uSpatial: { value: fftA.texture },
      uPrevFoam: { value: detailTargetsA[0].texture },
      uBand: { value: 0 },
      uLength: { value: OCEAN_CASCADE_LENGTHS[0] },
      uWind: { value: windVec },
      uDt: { value: 0.016 },
    },
    depthTest: false,
    depthWrite: false,
  });

  const detailMat = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    vertexShader: FULLSCREEN_VS,
    fragmentShader: makeSurfaceFS(n, "detail"),
    uniforms: {
      uSpatial: { value: fftA.texture },
      uPrevFoam: { value: detailTargetsA[0].texture },
      uBand: { value: 0 },
      uLength: { value: OCEAN_CASCADE_LENGTHS[0] },
      uWind: { value: windVec },
      uDt: { value: 0.016 },
    },
    depthTest: false,
    depthWrite: false,
  });

  const quadMesh = new THREE.Mesh(quadGeo, evolveModesMat);
  quadMesh.frustumCulled = false;
  quadScene.add(quadMesh);

  let initialized = false;

  function step(time: number, dt: number) {
    const prevTarget = renderer.getRenderTarget();
    const prevAutoClear = renderer.autoClear;
    const prevToneMapping = renderer.toneMapping;
    renderer.autoClear = false;
    renderer.toneMapping = THREE.NoToneMapping;

    const clampedDt = Math.max(0.001, Math.min(dt, 0.1));

    // 1. Evolve modes (first frame starts directly at desired spectrum)
    evolveModesMat.uniforms.uModes.value = initialized ? modesPrev.texture : desiredTex;
    evolveModesMat.uniforms.uDt.value = initialized ? clampedDt : 100.0;
    quadMesh.material = evolveModesMat;
    renderer.setRenderTarget(modesNext);
    renderer.render(quadScene, quadCam);
    const tmp = modesPrev;
    modesPrev = modesNext;
    modesNext = tmp;
    initialized = true;

    // 2. Evolve wave spectrum at current time
    evolveWavesMat.uniforms.uModes.value = modesPrev.texture;
    evolveWavesMat.uniforms.uTime.value = time;
    quadMesh.material = evolveWavesMat;
    renderer.setRenderTarget(fftA);
    renderer.render(quadScene, quadCam);

    // 3. 2D Stockham IFFT (rows then columns)
    quadMesh.material = fftMat;
    let src = fftA;
    let dst = fftB;
    for (let vertical = 0; vertical <= 1; vertical++) {
      fftMat.uniforms.uVertical.value = vertical;
      for (let s = 0; s < stages; s++) {
        fftMat.uniforms.uSpan.value = 1 << s;
        fftMat.uniforms.uSource.value = src.texture;
        renderer.setRenderTarget(dst);
        renderer.render(quadScene, quadCam);
        const swap = src;
        src = dst;
        dst = swap;
      }
    }

    // 4. Compute displacement + normal/Jacobian/persistent foam per cascade
    const prevDetails = detailFlip ? detailTargetsB : detailTargetsA;
    const nextDetails = detailFlip ? detailTargetsA : detailTargetsB;
    for (let band = 0; band < bands; band++) {
      const len = OCEAN_CASCADE_LENGTHS[band];

      dispMat.uniforms.uSpatial.value = src.texture;
      dispMat.uniforms.uPrevFoam.value = prevDetails[band].texture;
      dispMat.uniforms.uBand.value = band;
      dispMat.uniforms.uLength.value = len;
      dispMat.uniforms.uDt.value = clampedDt;
      quadMesh.material = dispMat;
      renderer.setRenderTarget(dispTargets[band]);
      renderer.render(quadScene, quadCam);

      detailMat.uniforms.uSpatial.value = src.texture;
      detailMat.uniforms.uPrevFoam.value = prevDetails[band].texture;
      detailMat.uniforms.uBand.value = band;
      detailMat.uniforms.uLength.value = len;
      detailMat.uniforms.uDt.value = clampedDt;
      quadMesh.material = detailMat;
      renderer.setRenderTarget(nextDetails[band]);
      renderer.render(quadScene, quadCam);
    }
    detailFlip = !detailFlip;

    renderer.setRenderTarget(prevTarget);
    renderer.autoClear = prevAutoClear;
    renderer.toneMapping = prevToneMapping;
  }

  return {
    size: n,
    wind: windVec,
    lengths: lengthsVec,
    get dispTextures(): [THREE.Texture, THREE.Texture, THREE.Texture] {
      return [dispTargets[0].texture, dispTargets[1].texture, dispTargets[2].texture];
    },
    get detailTextures(): [THREE.Texture, THREE.Texture, THREE.Texture] {
      const cur = detailFlip ? detailTargetsB : detailTargetsA;
      return [cur[0].texture, cur[1].texture, cur[2].texture];
    },
    step,
    dispose() {
      quadGeo.dispose();
      evolveModesMat.dispose();
      evolveWavesMat.dispose();
      fftMat.dispose();
      dispMat.dispose();
      detailMat.dispose();
      desiredTex.dispose();
      modesPrev.dispose();
      modesNext.dispose();
      fftA.dispose();
      fftB.dispose();
      for (const rt of dispTargets) rt.dispose();
      for (const rt of detailTargetsA) rt.dispose();
      for (const rt of detailTargetsB) rt.dispose();
    },
  };
}
