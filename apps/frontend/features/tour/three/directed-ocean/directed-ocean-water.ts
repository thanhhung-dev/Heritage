// Ported from directed-games/directed-ocean (MIT License, see ./LICENSE).
// Three.js WebGL2 adapter for Directed Ocean 3-cascade GPU FFT water.

import * as THREE from "three";
import type { HeritageWater } from "@/types/heritage";
import { generateFoamData } from "./foam";
import { createDirectedOceanGpuSolver } from "./gpu-fft";

function makeOceanVS(n: number) {
  return /* glsl */ `
precision highp float;
const float INV_N = ${1 / n};
uniform sampler2D uDisp0;
uniform sampler2D uDisp1;
uniform sampler2D uDisp2;
uniform vec3 uLengths;
uniform vec2 uSize;
uniform vec2 uOrigin;
uniform vec2 uFocus;
uniform float uScale;
uniform float uWaveGain;
out vec3 vWorld;
out vec2 vLocal;

vec3 sampleDisp(vec2 q) {
  vec3 sum = texture(uDisp0, q / uLengths.x + 0.5 * INV_N).xyz;
  sum += texture(uDisp1, q / uLengths.y + 0.5 * INV_N).xyz;
  sum += texture(uDisp2, q / uLengths.z + 0.5 * INV_N).xyz;
  return sum;
}

void main() {
  vec2 gridPos = position.xy * 2.0;
  vec2 neg = uFocus - (1.0 + uFocus) * pow(max(-gridPos, vec2(0.0)), vec2(1.6));
  vec2 pos = uFocus + (1.0 - uFocus) * pow(max(gridPos, vec2(0.0)), vec2(1.6));
  vec2 local = mix(neg, pos, step(vec2(0.0), gridPos)) * 0.5;
  vec2 worldXZ = vec2(local.x * uSize.x, -local.y * uSize.y) + uOrigin;
  vec2 q = worldXZ / uScale;
  vec3 disp = sampleDisp(q) * (uScale * uWaveGain);
  vec3 displacedLocal = vec3(
    local.x + disp.x / max(uSize.x, 0.001),
    local.y - disp.z / max(uSize.y, 0.001),
    disp.y
  );
  vec4 worldPos = modelMatrix * vec4(displacedLocal, 1.0);
  vWorld = worldPos.xyz;
  vLocal = q;
  gl_Position = projectionMatrix * viewMatrix * worldPos;
}
`;
}

function makeOceanFS(n: number) {
  return /* glsl */ `
precision highp float;
const float INV_N = ${1 / n};
uniform sampler2D uDetail0;
uniform sampler2D uDetail1;
uniform sampler2D uDetail2;
uniform sampler2D uFoamTex;
uniform vec3 uLengths;
uniform vec2 uWind;
uniform float uTime;
uniform float uFoam;
uniform vec3 uDeepColor;
uniform vec3 uSheenColor;
uniform vec3 uFoamColor;
in vec3 vWorld;
in vec2 vLocal;
out vec4 fragColor;
#define gl_FragColor fragColor

vec4 surfaceDetail(vec2 q) {
  vec3 normal = vec3(0.0, 1.0, 0.0);
  float foam = 0.0;

  vec4 s0 = texture(uDetail0, q / uLengths.x + 0.5 * INV_N);
  vec3 n0 = normalize(s0.xyz);
  normal += vec3(n0.x, n0.y - 1.0, n0.z);
  foam = max(foam, s0.w);

  vec4 s1 = texture(uDetail1, q / uLengths.y + 0.5 * INV_N);
  vec3 n1 = normalize(s1.xyz);
  normal += vec3(n1.x, n1.y - 1.0, n1.z);
  foam = max(foam, s1.w);

  vec4 s2 = texture(uDetail2, q / uLengths.z + 0.5 * INV_N);
  vec3 n2 = normalize(s2.xyz);
  normal += vec3(n2.x, n2.y - 1.0, n2.z);
  foam = max(foam, s2.w);

  // Soften distant micro-normals to prevent horizon specular shimmer.
  float dist = length(cameraPosition - vWorld);
  float calm = smoothstep(140.0, 720.0, dist);
  vec3 finalNormal = normalize(mix(normalize(normal), vec3(0.0, 1.0, 0.0), calm * 0.55));
  return vec4(finalNormal, foam * (1.0 - calm * 0.45));
}

float compositeFoam(vec2 q, float crest) {
  vec2 drift = uWind * uTime * 0.035;
  float macroWeb = texture(uFoamTex, q / 22.0 - drift).r;
  vec2 fineUV = vec2(q.x * 0.866 - q.y * 0.5, q.x * 0.5 + q.y * 0.866) / 7.5 - drift * 1.6;
  float fineBubbles = texture(uFoamTex, fineUV).g;
  float pattern = clamp(macroWeb * 0.56 + fineBubbles * 0.56, 0.0, 1.0);
  float crestRaw = smoothstep(0.11, 0.56, crest);
  float crestFoam = crestRaw * smoothstep(0.15, 0.62, pattern + crestRaw * 0.48);
  return clamp(crestFoam, 0.0, 1.0) * uFoam;
}

void main() {
  vec4 detail = surfaceDetail(vLocal);
  vec3 viewDir = normalize(cameraPosition - vWorld);
  float grazing = pow(1.0 - clamp(dot(detail.xyz, viewDir), 0.0, 1.0), 2.2);
  float steepness = clamp(1.0 - detail.y, 0.0, 1.0);
  float whitecaps = compositeFoam(vLocal, detail.w);

  float tint = clamp(grazing + 0.75 * steepness, 0.0, 1.0);
  vec3 color = mix(mix(uDeepColor, uSheenColor, tint), uFoamColor, whitecaps);
  fragColor = vec4(color, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;
}

export function createDirectedOceanWater(
  config: HeritageWater,
  renderer: THREE.WebGLRenderer,
) {
  const economy = config.quality === "economy";
  const grid: 64 | 128 = economy ? 64 : 128;
  const scale = Math.max(0.001, config.unitScale ?? 1);
  const strength = Math.max(0, Math.min(3, config.waves ?? 0.65));
  const isStorm = config.seaState === "storm";

  // Map HeritageWater parameters to physical wind speed & fetch for JONSWAP spectrum.
  const windSpeed = isStorm ? 12 + strength * 4 : 5.5 + strength * 5.5;
  const solver = createDirectedOceanGpuSolver(renderer, {
    size: grid,
    speed: windSpeed,
    heading: 235,
    fetchKm: isStorm ? 80 : 35,
    wavelength: isStorm ? 95 : 42,
    automatic: false,
  });

  const foamSize = 256;
  const foamTex = new THREE.DataTexture(
    generateFoamData(foamSize),
    foamSize,
    foamSize,
    THREE.RGBAFormat,
    THREE.UnsignedByteType,
  );
  foamTex.wrapS = THREE.RepeatWrapping;
  foamTex.wrapT = THREE.RepeatWrapping;
  foamTex.minFilter = THREE.LinearMipmapLinearFilter;
  foamTex.magFilter = THREE.LinearFilter;
  foamTex.generateMipmaps = true;
  foamTex.needsUpdate = true;

  // Directed Ocean default linear palette, overridden by config.color when provided.
  const deepDefault = new THREE.Color(16 / 255, 58 / 255, 67 / 255).convertSRGBToLinear();
  const sheenDefault = new THREE.Color(134 / 255, 189 / 255, 184 / 255).convertSRGBToLinear();
  const foamDefault = new THREE.Color(226 / 255, 238 / 255, 232 / 255).convertSRGBToLinear();

  const deepColor = deepDefault.clone();
  const sheenColor = sheenDefault.clone();
  const foamColor = foamDefault.clone();

  function applyColor(hex?: string) {
    deepColor.copy(deepDefault);
    sheenColor.copy(sheenDefault);
    foamColor.copy(foamDefault);
    if (hex) {
      const tint = new THREE.Color(hex);
      const luma = 0.2126 * tint.r + 0.7152 * tint.g + 0.0722 * tint.b;
      deepColor.copy(tint).multiplyScalar(0.55);
      sheenColor.copy(tint).lerp(new THREE.Color(1, 1, 1), 0.06 + 0.14 * luma);
      foamColor.copy(foamDefault).lerp(tint, 0.55 * (1 - luma));
    }
  }
  applyColor(config.color);

  const uniforms = {
    uDisp0: { value: solver.dispTextures[0] },
    uDisp1: { value: solver.dispTextures[1] },
    uDisp2: { value: solver.dispTextures[2] },
    uDetail0: { value: solver.detailTextures[0] },
    uDetail1: { value: solver.detailTextures[1] },
    uDetail2: { value: solver.detailTextures[2] },
    uFoamTex: { value: foamTex },
    uLengths: { value: solver.lengths },
    uWind: { value: solver.wind },
    uSize: { value: new THREE.Vector2(...config.size) },
    uOrigin: { value: new THREE.Vector2(config.position[0], config.position[2]) },
    uFocus: { value: new THREE.Vector2(0, 0) },
    uScale: { value: scale },
    uWaveGain: { value: Math.max(0.15, Math.min(1.6, 0.55 + strength * 0.55)) },
    uTime: { value: 0 },
    uFoam: { value: Math.max(0, Math.min(2, config.foam ?? 0.55)) },
    uDeepColor: { value: deepColor },
    uSheenColor: { value: sheenColor },
    uFoamColor: { value: foamColor },
  };

  const material = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    vertexShader: makeOceanVS(grid),
    fragmentShader: makeOceanFS(grid),
    uniforms,
    side: THREE.DoubleSide,
  });

  const geometry = new THREE.PlaneGeometry(1, 1, economy ? 96 : 160, economy ? 72 : 112);
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = "scene-water";
  mesh.rotation.x = -Math.PI / 2;
  mesh.frustumCulled = false;

  const focus = new THREE.Vector3();
  mesh.onBeforeRender = (_renderer, _scene, camera) => {
    focus.copy(camera.position).sub(mesh.position);
    uniforms.uFocus.value.set(
      THREE.MathUtils.clamp((focus.x * 2) / Math.max(mesh.scale.x, 1e-4), -0.92, 0.92),
      THREE.MathUtils.clamp((-focus.z * 2) / Math.max(mesh.scale.y, 1e-4), -0.92, 0.92),
    );
  };

  let lastTime = 0;
  let stepped = false;

  const place = (next: HeritageWater) => {
    mesh.position.set(...next.position);
    mesh.scale.set(next.size[0], next.size[1], 1);
    uniforms.uSize.value.set(next.size[0], next.size[1]);
    uniforms.uOrigin.value.set(next.position[0], next.position[2]);
    applyColor(next.color);
  };
  place(config);

  return {
    mesh,
    place,
    update(time: number) {
      const dt = stepped ? Math.max(0.001, time - lastTime) : 0.016;
      lastTime = time;
      stepped = true;
      solver.step(time, dt);
      const [d0, d1, d2] = solver.detailTextures;
      uniforms.uDetail0.value = d0;
      uniforms.uDetail1.value = d1;
      uniforms.uDetail2.value = d2;
      uniforms.uTime.value = time;
    },
    dispose() {
      geometry.dispose();
      material.dispose();
      foamTex.dispose();
      solver.dispose();
    },
  };
}
