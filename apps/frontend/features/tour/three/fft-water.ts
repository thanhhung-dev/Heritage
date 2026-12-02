import * as THREE from "three";
import type { HeritageWater } from "@/types/heritage";
import { OceanCascade } from "@/features/water-preview/vendor/threejs-water-free/src/core/cascade.js";
import { PRESETS } from "@/features/water-preview/vendor/threejs-water-free/src/presets.js";

// WebGL adapter for Water Free's unmodified MIT-licensed CPU FFT.
// Attribution/license: features/water-preview/vendor/threejs-water-free/LICENSE.
// It uses the tour's lighting/PMREM, not Water Free's WebGPU/TSL material.
const COMMON = /* glsl */ `
uniform sampler2D hgDisp0;
uniform sampler2D hgDisp1;
uniform sampler2D hgSlope0;
uniform sampler2D hgSlope1;
uniform vec2 hgPatch;
uniform vec2 hgSize;
uniform vec2 hgOrigin;
uniform vec2 hgFocus;
uniform float hgGrid;
uniform float hgTime;
uniform float hgScale;
uniform float hgFoamStrength;
uniform vec4 hgSwell[4];
uniform vec2 hgMotion[4];
varying vec2 vHgXZ;
vec4 hgSampleField(sampler2D field, vec2 uv) {
  #if HG_MANUAL_FILTER == 1
    vec2 pixel = fract(uv) * hgGrid - 0.5;
    vec2 weight = fract(pixel);
    vec2 base = (floor(pixel) + 0.5) / hgGrid;
    vec2 texel = vec2(1.0 / hgGrid);
    return mix(mix(texture2D(field, base), texture2D(field, base + vec2(texel.x, 0.0)), weight.x),
      mix(texture2D(field, base + vec2(0.0, texel.y)), texture2D(field, base + texel), weight.x), weight.y);
  #else
    return texture2D(field, uv);
  #endif
}
vec2 hgSlopeAt(vec2 xz) {
  vec2 slope = hgSampleField(hgSlope0, xz / hgPatch.x).xy
    + hgSampleField(hgSlope1, xz / hgPatch.y).xy;
  for (int i = 0; i < 4; i++) {
    float phase = hgSwell[i].z * dot(hgSwell[i].xy, xz) - hgMotion[i].y * hgTime;
    slope += hgSwell[i].xy * (hgSwell[i].w * hgSwell[i].z * cos(phase));
  }
  return slope;
}
`;

const VERTEX = /* glsl */ `
vec2 hgGridPosition = position.xy * 2.0;
vec2 hgNegative = hgFocus - (1.0 + hgFocus) * pow(max(-hgGridPosition, vec2(0.0)), vec2(1.6));
vec2 hgPositive = hgFocus + (1.0 - hgFocus) * pow(max(hgGridPosition, vec2(0.0)), vec2(1.6));
vec2 hgLocal = mix(hgNegative, hgPositive, step(vec2(0.0), hgGridPosition)) * 0.5;
vec2 hgXZ = vec2(hgLocal.x * hgSize.x, -hgLocal.y * hgSize.y) + hgOrigin;
vec3 hgDisplacement = (hgSampleField(hgDisp0, hgXZ / hgPatch.x).xyz
  + hgSampleField(hgDisp1, hgXZ / hgPatch.y).xyz) * hgScale;
for (int i = 0; i < 4; i++) {
  float phase = hgSwell[i].z * dot(hgSwell[i].xy, hgXZ) - hgMotion[i].y * hgTime;
  hgDisplacement += vec3(
    hgMotion[i].x * hgSwell[i].w * hgSwell[i].x * cos(phase),
    hgSwell[i].w * sin(phase),
    hgMotion[i].x * hgSwell[i].w * hgSwell[i].y * cos(phase));
}
vec2 hgSlope = hgSlopeAt(hgXZ);
`;

const FOAM = /* glsl */ `
float hgFoamHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float hgFoamNoise(vec2 p) {
  vec2 cell = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hgFoamHash(cell), hgFoamHash(cell + vec2(1.0, 0.0)), u.x),
    mix(hgFoamHash(cell + vec2(0.0, 1.0)), hgFoamHash(cell + 1.0), u.x), u.y);
}
float hgFoamPattern(vec2 worldXZ, float rawMask) {
  vec2 p = worldXZ / hgScale;
  vec2 flow = vec2(hgTime * 0.07, -hgTime * 0.045);
  float coarse = hgFoamNoise(p * vec2(0.38, 0.7) + flow);
  vec2 rotated = vec2(p.x * 0.8 - p.y * 0.6, p.x * 0.6 + p.y * 0.8);
  float fine = hgFoamNoise(rotated * 1.7 - flow * 0.6);
  float pattern = coarse * 0.65 + fine * 0.35;
  // The Jacobian mask is unbounded: compress it before forming whitecaps.
  float density = smoothstep(0.08, 0.6, rawMask / (1.0 + rawMask));
  float threshold = 1.0 - density * hgFoamStrength * 0.72;
  float edge = max(fwidth(pattern) * 1.5, 0.045);
  float distanceFade = 1.0 - smoothstep(160.0, 1200.0, length(vViewPosition) / hgScale) * 0.7;
  return smoothstep(threshold - edge, threshold + edge, pattern) * density * hgFoamStrength * distanceFade;
}
`;

export function createFftWater(config: HeritageWater, linearFloat = true) {
  const scale = config.unitScale ?? 1;
  const strength = Math.max(0, Math.min(3, config.waves ?? 0.65));
  const base = PRESETS[config.seaState === "storm" ? "storm" : "calm"];
  const economy = config.quality === "economy";
  const grid = economy ? 32 : 64;
  const cascades = base.ocean.cascades.map((source) => new OceanCascade({
    ...source, size: grid, waveHeight: source.waveHeight * strength,
  }));
  const fields = cascades.flatMap((cascade) => [cascade.displacement, cascade.slope]);
  const previousFields = fields.map((field) => new Float32Array(field.length));
  const displayFields = fields.map((field) => new Float32Array(field.length));
  const textures = displayFields.map((data) => {
    const texture = new THREE.DataTexture(data, grid, grid, THREE.RGBAFormat, THREE.FloatType);
    texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
    texture.minFilter = texture.magFilter = linearFloat ? THREE.LinearFilter : THREE.NearestFilter;
    texture.generateMipmaps = false;
    texture.needsUpdate = true;
    return texture;
  });
  const swells = Array.from({ length: 4 }, () => new THREE.Vector4());
  const motion = Array.from({ length: 4 }, () => new THREE.Vector2());
  base.ocean.gerstner.slice(0, 4).forEach((wave, i) => {
    const direction = new THREE.Vector2(wave.direction[0], wave.direction[1]).normalize();
    const k = 2 * Math.PI / wave.wavelength;
    swells[i].set(direction.x, direction.y, k / scale, wave.amplitude * strength * scale);
    motion[i].set(wave.steepness ?? 0.5, Math.sqrt(9.81 * k) * (wave.speed ?? 1));
  });
  const uniforms = {
    hgDisp0: { value: textures[0] }, hgSlope0: { value: textures[1] },
    hgDisp1: { value: textures[2] }, hgSlope1: { value: textures[3] },
    hgPatch: { value: new THREE.Vector2(cascades[0].patchSize * scale, cascades[1].patchSize * scale) },
    hgSize: { value: new THREE.Vector2(...config.size) },
    hgOrigin: { value: new THREE.Vector2(config.position[0], config.position[2]) },
    hgFocus: { value: new THREE.Vector2() }, hgGrid: { value: grid },
    hgTime: { value: 0 }, hgScale: { value: scale },
    hgFoamStrength: { value: Math.max(0, Math.min(1, config.foam ?? 0.35)) },
    hgSwell: { value: swells }, hgMotion: { value: motion },
  };
  const material = new THREE.MeshPhysicalMaterial({
    color: config.color ?? "#0d5f72", roughness: 0.2, metalness: 0,
    ior: 1.333, clearcoat: 0.35, clearcoatRoughness: 0.18, side: THREE.DoubleSide,
  });
  material.defines = { ...material.defines, HG_MANUAL_FILTER: linearFloat ? 0 : 1 };
  material.customProgramCacheKey = () => "heritage-water-free-fft-v2";
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", `#include <common>\n${COMMON}`)
      .replace("#include <beginnormal_vertex>", `${VERTEX}\n#include <beginnormal_vertex>\nobjectNormal = normalize(vec3(-hgSlope.x * hgSize.x, hgSlope.y * hgSize.y, 1.0));`)
      .replace("#include <begin_vertex>", `#include <begin_vertex>\ntransformed.xy = hgLocal;\ntransformed += vec3(hgDisplacement.x / hgSize.x, -hgDisplacement.z / hgSize.y, hgDisplacement.y);\nvHgXZ = hgXZ;`);
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", `#include <common>\n${COMMON}\n${FOAM}`)
      .replace("#include <color_fragment>", `#include <color_fragment>
        float hgRawFoam = max(hgSampleField(hgDisp0, vHgXZ / hgPatch.x).a,
          hgSampleField(hgDisp1, vHgXZ / hgPatch.y).a);
        float hgFoam = hgFoamPattern(vHgXZ, hgRawFoam);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.8, 0.88, 0.87), hgFoam);`)
      .replace("#include <roughnessmap_fragment>", `#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, 0.8, hgFoam);`)
      .replace("#include <normal_fragment_maps>", `#include <normal_fragment_maps>
        vec2 hgDetailSlope = hgSlopeAt(vHgXZ);
        hgDetailSlope *= 1.0 - smoothstep(180.0, 1200.0, length(vViewPosition) / hgScale) * 0.65;
        normal = normalize(mat3(viewMatrix) * vec3(-hgDetailSlope.x, 1.0, -hgDetailSlope.y));
        #ifdef DOUBLE_SIDED
          normal *= faceDirection;
        #endif`);
  };
  const geometry = new THREE.PlaneGeometry(1, 1, economy ? 96 : 160, economy ? 64 : 112);
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = "scene-water-free-fft";
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.set(...config.position);
  mesh.scale.set(config.size[0], config.size[1], 1);
  // Shader displacement is not represented in the geometry's CPU bounds.
  mesh.frustumCulled = false;
  const cameraPosition = new THREE.Vector3();
  mesh.onBeforeRender = (_renderer, _scene, camera) => {
    camera.getWorldPosition(cameraPosition);
    uniforms.hgFocus.value.set(
      THREE.MathUtils.clamp((cameraPosition.x - uniforms.hgOrigin.value.x) * 2 / uniforms.hgSize.value.x, -0.85, 0.85),
      THREE.MathUtils.clamp(-(cameraPosition.z - uniforms.hgOrigin.value.y) * 2 / uniforms.hgSize.value.y, -0.85, 0.85),
    );
  };
  let disposed = false;
  let simulationStart = Number.NaN;
  const simulationStep = 1 / (economy ? 15 : 24);
  function simulate(seconds: number) { cascades.forEach((cascade) => cascade.update(seconds)); }
  function update(seconds: number) {
    if (disposed || !Number.isFinite(seconds)) return;
    if (!Number.isFinite(simulationStart) || seconds < simulationStart || seconds - simulationStart > simulationStep * 3) {
      simulationStart = Math.floor(seconds / simulationStep) * simulationStep;
      simulate(simulationStart);
      previousFields.forEach((field, i) => field.set(fields[i]));
      simulate(simulationStart + simulationStep);
    } else {
      while (seconds > simulationStart + simulationStep + 1e-9) {
        previousFields.forEach((field, i) => field.set(fields[i]));
        simulationStart += simulationStep;
        simulate(simulationStart + simulationStep);
      }
    }
    const alpha = THREE.MathUtils.clamp((seconds - simulationStart) / simulationStep, 0, 1);
    displayFields.forEach((display, i) => {
      const previous = previousFields[i], next = fields[i];
      for (let n = 0; n < display.length; n++) display[n] = previous[n] + (next[n] - previous[n]) * alpha;
    });
    uniforms.hgTime.value = seconds;
    textures.forEach((texture) => { texture.needsUpdate = true; });
  }
  update(0);
  return {
    mesh, textures, update,
    place(next: HeritageWater) {
      mesh.position.set(...next.position);
      mesh.scale.set(next.size[0], next.size[1], 1);
      uniforms.hgOrigin.value.set(next.position[0], next.position[2]);
      uniforms.hgSize.value.set(...next.size);
      material.color.set(next.color ?? "#0d5f72");
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      geometry.dispose(); material.dispose(); textures.forEach((texture) => texture.dispose());
    },
  };
}
