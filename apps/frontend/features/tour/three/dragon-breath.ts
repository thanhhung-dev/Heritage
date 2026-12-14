import * as THREE from "three";
import { createFireVolume } from "./fire-spell/fire-volume";

const CYCLE_SECONDS = 26;
const FIRE_WINDOWS = [[0, 2.4], [4, 6.4], [8, 10.4]] as const;
const WATER_WINDOWS = [[14, 22]] as const;

export function dragonBreathEnabled(slug: string, sceneKey: string, interior: boolean): boolean {
  return slug === "cau-rong" && sceneKey === "s6" && !interior;
}

export function sampleDragonBreath(seconds: number) {
  const t = ((seconds % CYCLE_SECONDS) + CYCLE_SECONDS) % CYCLE_SECONDS;
  return {
    fire: FIRE_WINDOWS.some(([start, end]) => t >= start && t < end),
    water: WATER_WINDOWS.some(([start, end]) => t >= start && t < end),
  };
}

/** Fixed buffers; the GPU advances water particles along their ballistic arcs. */
function createWaterPlume(): THREE.Points<THREE.BufferGeometry, THREE.ShaderMaterial> {
  const count = 1800;
  const seeds = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    seeds[i * 3] = (i + 0.5) / count;
    seeds[i * 3 + 1] = ((i * 0.61803398875) % 1);
    seeds[i * 3 + 2] = ((i * 0.75487766625) % 1);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array(count * 3), 3));
  geometry.setAttribute("seed", new THREE.BufferAttribute(seeds, 3));
  const emission = WATER_WINDOWS.map(([start, end]) =>
    `(step(${start.toFixed(1)}, birth) * (1.0 - step(${end.toFixed(1)}, birth)))`,
  ).join(" + ");
  const material = new THREE.ShaderMaterial({
    uniforms: { seconds: { value: 0 }, viewportHeight: { value: 900 } },
    transparent: true,
    depthWrite: false,
    blending: THREE.NormalBlending,
    toneMapped: false,
    vertexShader: `
      attribute vec3 seed;
      uniform float seconds;
      uniform float viewportHeight;
      varying float opacity;
      varying float variation;
      void main() {
        float lifetime = 2.8;
        float age = mod(seconds + seed.x * lifetime, lifetime);
        float life = age / lifetime;
        variation = seed.z;
        // Gate the birth time, so stopping a jet lets its existing particles drain.
        float birth = mod(seconds - age + ${CYCLE_SECONDS.toFixed(1)}, ${CYCLE_SECONDS.toFixed(1)});
        float emitting = ${emission};
        float angle = seed.y * 6.2831853;
        float radius = sqrt(seed.z);
        vec3 p;
        float size;
        // Dense core breaks into a wider spray and falls under gravity.
        float spread = (3.0 + 85.0 * life * life) * radius;
        p = vec3(255.0 * age, 90.0 * age - 65.0 * age * age, 0.0);
        p.y += cos(angle) * spread;
        p.z += sin(angle) * spread;
        size = mix(3.0, 22.0, life) * mix(0.65, 1.2, seed.z);
        opacity = emitting * smoothstep(0.0, 0.04, life) * (1.0 - smoothstep(0.65, 1.0, life)) * 0.48;
        vec4 viewPosition = modelViewMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * viewPosition;
        // Point size is in drawing-buffer pixels, including device pixel ratio.
        gl_PointSize = clamp(size * projectionMatrix[1][1] * viewportHeight * 0.5 / max(1.0, -viewPosition.z), 1.0, 96.0);
      }
    `,
    fragmentShader: `
      varying float opacity;
      varying float variation;
      void main() {
        vec2 uv = gl_PointCoord * 2.0 - 1.0;
        float r = dot(uv, uv);
        if (r > 1.0 || opacity < 0.001) discard;
        float alpha = exp(-r * 4.0) * (1.0 - smoothstep(0.5, 1.0, r)) * opacity;
        vec3 color = mix(vec3(0.38, 0.68, 0.9), vec3(0.92, 0.97, 1.0), variation);
        gl_FragColor = vec4(color, alpha);
        #include <colorspace_fragment>
      }
    `,
  });
  const plume = new THREE.Points(geometry, material);
  plume.name = "Dragon_Water";
  // CPU positions are placeholders; all motion is calculated in the vertex shader.
  plume.frustumCulled = false;
  return plume;
}

export function createDragonBreath(root: THREE.Group) {
  const group = new THREE.Group();
  group.name = "Dragon_Breath";
  // Model coordinates, inferred one lamp spacing behind FX_AnhLua_Hat_00.
  // The authored flame lights advance along +X/+Y from the mouth.
  group.position.set(2737.317, 340.196, -1.05);
  group.visible = false;
  const emission = FIRE_WINDOWS.map(([start, end]) =>
    `(smoothstep(${start.toFixed(2)}, ${(start + 0.12).toFixed(2)}, birth) * (1.0 - smoothstep(${end.toFixed(2)}, ${(end + 0.18).toFixed(2)}, birth)))`,
  ).join(" + ");
  const fire = createFireVolume(emission, CYCLE_SECONDS);
  const water = createWaterPlume();
  group.add(fire, water);
  root.add(group);
  let seconds = 0;
  let active = false;
  let disposed = false;
  return {
    setActive(next: boolean) {
      if (disposed || active === next) return;
      active = next;
      seconds = 0;
      fire.material.uniforms.seconds.value = 0;
      water.material.uniforms.seconds.value = 0;
      fire.visible = next;
      water.visible = false;
      group.visible = next;
    },
    update(delta: number, animate = true, viewportHeight = 900, viewportWidth = 1200): boolean {
      if (disposed || !active || !root.visible || !animate || !Number.isFinite(delta) || delta <= 0) return false;
      seconds = (seconds + Math.min(delta, 0.1)) % CYCLE_SECONDS;
      fire.material.uniforms.seconds.value = seconds;
      water.material.uniforms.seconds.value = seconds;
      fire.material.uniforms.raySteps.value = viewportWidth <= 700 ? 24 : 40;
      fire.visible = FIRE_WINDOWS.some(([start, end]) => seconds >= start && seconds < end + 1.58);
      water.visible = WATER_WINDOWS.some(([start, end]) => seconds >= start && seconds < end + 2.8);
      water.material.uniforms.viewportHeight.value = viewportHeight;
      return true;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      group.removeFromParent();
      for (const plume of [fire, water]) {
        plume.geometry.dispose();
        plume.material.dispose();
      }
    },
  };
}
