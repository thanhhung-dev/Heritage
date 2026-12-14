// Fire ramp and absorption integration adapted from iamtechartist/fire-spell.
// Copyright (c) 2026 Techartist. MIT; see LICENSE in this directory.
import * as THREE from "three";

/** Procedural WebGL volume, without the upstream WebGPU fluid simulation. */
export function createFireVolume(emission: string, cycleSeconds: number) {
  const geometry = new THREE.BoxGeometry(600, 420, 240);
  geometry.translate(300, 130, 0);
  const material = new THREE.ShaderMaterial({
    uniforms: {
      seconds: { value: 0 },
      raySteps: { value: 40 },
      localCamera: { value: new THREE.Vector3() },
    },
    side: THREE.BackSide,
    transparent: true,
    premultipliedAlpha: true,
    depthWrite: false,
    toneMapped: false,
    vertexShader: `
      varying vec3 volumePosition;
      void main() {
        volumePosition = position / 600.0;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform float seconds;
      uniform float raySteps;
      uniform vec3 localCamera;
      uniform mat4 modelViewMatrix;
      uniform mat4 projectionMatrix;
      varying vec3 volumePosition;

      float hash(vec3 p) {
        p = fract(p * 0.1031);
        p += dot(p, p.yzx + 33.33);
        return fract((p.x + p.y) * p.z);
      }
      float noise(vec3 p) {
        vec3 i = floor(p), f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(mix(mix(hash(i), hash(i + vec3(1,0,0)), f.x),
                       mix(hash(i + vec3(0,1,0)), hash(i + vec3(1,1,0)), f.x), f.y),
                   mix(mix(hash(i + vec3(0,0,1)), hash(i + vec3(1,0,1)), f.x),
                       mix(hash(i + vec3(0,1,1)), hash(i + vec3(1,1,1)), f.x), f.y), f.z);
      }
      float billows(vec3 p) {
        float n = noise(p) * 0.64 + noise(p * 2.03 + 11.7) * 0.25;
        if (raySteps > 24.0) n += noise(p * 4.07 + 27.1) * 0.11;
        else n /= 0.89;
        return n;
      }
      // GLSL port of fire-spell's temperature ramp (src/sim.js).
      vec3 fireRamp(float h) {
        vec3 c = mix(vec3(0), vec3(0.30, 0.02, 0), smoothstep(0.2, 0.38, h));
        c = mix(c, vec3(1.1, 0.14, 0.006), smoothstep(0.36, 0.54, h));
        c = mix(c, vec3(2.6, 0.62, 0.035), smoothstep(0.50, 0.78, h));
        c = mix(c, vec3(6.5, 2.7, 0.33), smoothstep(0.76, 1.05, h));
        return mix(c, vec3(15.0, 9.5, 3.2), smoothstep(1.02, 1.45, h));
      }
      vec2 field(vec3 p) {
        if (p.x <= 0.0 || p.x >= 1.0) return vec2(0);
        float birth = mod(seconds - p.x * 1.4 + ${cycleSeconds.toFixed(1)}, ${cycleSeconds.toFixed(1)});
        float emitting = ${emission};
        if (emitting < 0.01) return vec2(0);
        float center = p.x * 0.34 + p.x * p.x * 0.08;
        vec2 crossSection = vec2(p.y - center, p.z);
        float radius = 0.018 + 0.15 * p.x;
        float r = length(crossSection) / radius;
        if (r > 1.6) return vec2(0);
        vec3 flow = p * vec3(9.0, 18.0, 18.0) - vec3(seconds * 7.0, seconds * 2.0, 0.0);
        float n = billows(flow);
        float shape = 1.0 - smoothstep(0.45 + n * 0.5, 0.8 + n * 0.65, r);
        float tail = 1.0 - smoothstep(0.70, 1.0, p.x);
        float density = shape * tail * smoothstep(0.0, 0.025, p.x) * emitting;
        float heat = max(0.0, 1.25 - p.x * 0.65 - r * 0.35 + (n - 0.5) * 0.65);
        return vec2(density, heat);
      }
      void main() {
        vec3 ro = localCamera;
        vec3 rd = normalize(volumePosition - ro);
        // Signed epsilon keeps slab intersections stable for axis-aligned views.
        vec3 inv = sign(rd + vec3(1e-7)) / max(abs(rd), vec3(1e-6));
        vec3 a = (vec3(0.0, -0.1333333, -0.2) - ro) * inv;
        vec3 b = (vec3(1.0, 0.5666667, 0.2) - ro) * inv;
        vec3 nearBox = min(a, b), farBox = max(a, b);
        float start = max(0.0, max(nearBox.x, max(nearBox.y, nearBox.z)));
        float end = min(farBox.x, min(farBox.y, farBox.z));
        if (end <= start) discard;
        float ds = (end - start) / raySteps;
        float jitter = fract(dot(gl_FragCoord.xy, vec2(0.75487766, 0.56984029)));
        float t = start + ds * jitter;
        vec3 col = vec3(0);
        float trans = 1.0, firstHit = -1.0;
        for (int i = 0; i < 40; i++) {
          if (float(i) >= raySteps || trans < 0.02) break;
          vec2 f = field(ro + rd * t);
          if (f.x > 0.005) {
            if (firstHit < 0.0) firstHit = t;
            // Front-to-back absorption, adapted from fire-spell/src/volume.js.
            float hot = smoothstep(0.38, 0.72, f.y);
            float sigS = f.x * 7.0 * (1.0 - hot * 0.92);
            float sigF = f.x * hot * 16.0;
            float sig = sigS + sigF;
            float stepT = exp(-sig * ds);
            vec3 source = (fireRamp(f.y) * sigF + vec3(0.07, 0.055, 0.045) * sigS) / max(sig, 0.001);
            col += trans * source * (1.0 - stepT);
            trans *= stepT;
          }
          t += ds;
        }
        float alpha = 1.0 - trans;
        if (alpha < 0.005 || firstHit < 0.0) discard;
        // Depth-test the first gas sample instead of the back of its proxy box.
        vec4 clip = projectionMatrix * modelViewMatrix * vec4((ro + rd * firstHit) * 600.0, 1.0);
        gl_FragDepth = clip.z / clip.w * 0.5 + 0.5;
        // Compress the HDR ramp locally; keep the existing tour tone mapping intact.
        vec3 color = vec3(1.0) - exp(-col / max(alpha, 0.001) * 0.45);
        gl_FragColor = vec4(color, alpha);
        #include <colorspace_fragment>
        #include <premultiplied_alpha_fragment>
      }
    `,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = "Dragon_Fire";
  mesh.visible = false;
  const inverse = new THREE.Matrix4();
  mesh.onBeforeRender = (_renderer, _scene, camera) => {
    inverse.copy(mesh.matrixWorld).invert();
    material.uniforms.localCamera.value.setFromMatrixPosition(camera.matrixWorld).applyMatrix4(inverse).divideScalar(600);
  };
  return mesh;
}
