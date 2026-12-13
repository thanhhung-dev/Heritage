import * as THREE from "three";
import { createFireworkAudio, type FireworkCue } from "./han-river-fireworks-audio";

// Tâm mặt trên của ba bệ trong cau-song-han.glb, dùng cho bản City Web cũ.
const PLATFORM_TOPS = [
  [-194.500, 4.171, -169.910],
  [-194.598, 4.313, -203.254],
  [-194.345, 4.098, -233.937],
] as const;

function platformTops(root: THREE.Object3D) {
  return PLATFORM_TOPS.map(([x, y, z], index) => {
    const platform = root.getObjectByName(`Fireworks_River_Platform_0${index + 1}`);
    if (!platform) return new THREE.Vector3(x, y, z);
    platform.updateWorldMatrix(true, true);
    const bounds = new THREE.Box3().setFromObject(platform);
    const top = bounds.isEmpty() ? platform.getWorldPosition(new THREE.Vector3()) : bounds.getCenter(new THREE.Vector3()).setY(bounds.max.y);
    return root.worldToLocal(top);
  });
}

const PERIOD = 16;
const GOLD = 0xffb640;
// Giây bắt đầu, chỉ số bệ, độ lệch ngang, độ cao, bán kính, màu ngoài, lõi và kiểu nở.
const SHOW = [
  [0, 1, 0, 104, 51, 0xff532e, GOLD, "peony"],
  [1.3, 0, -32, 74, 32, 0xff1654, GOLD, "ring"],
  [1.9, 2, 34, 86, 43, 0x159bff, 0xdf96ff, "peony"],
  [3.7, 1, 4, 122, 59, 0xb04cff, 0xff4384, "peony"],
  [5.2, 0, -22, 76, 35, 0x13ff9a, GOLD, "ring"],
  [5.6, 2, 28, 82, 39, 0xff441c, GOLD, "ring"],
  [7.4, 1, 0, 115, 54, GOLD, 0xff305a, "willow"],
  [9.3, 2, 30, 89, 43, 0x417aff, 0x29ffeb, "peony"],
  [9.6, 0, -32, 89, 43, 0xff1778, 0xffdf94, "peony"],
  [11.6, 0, -53, 86, 41, 0xff3926, GOLD, "peony"],
  [11.6, 2, 53, 86, 41, 0x199aff, GOLD, "peony"],
  [11.6, 1, 0, 142, 67, GOLD, 0xfff6d5, "willow"],
] as const;

const riseTime = (height: number) => 1.2 + height * 0.004;
// Gộp những tiếng trùng nhau ở màn kết để âm lượng không tăng vọt.
const cues = new Map<number, FireworkCue>();
for (const [start, , , height] of SHOW) {
  cues.set(start, "launch");
  cues.set(start + riseTime(height), "burst");
}

// Một bộ đệm cố định cho cả màn. Mỗi đuôi lấy mẫu cùng quỹ đạo ở các thời điểm trước đó.
function createParticles(tops: THREE.Vector3[]) {
  const positions: number[] = [], flights: number[] = [], rays: number[] = [], tints: number[] = [];
  const gold = new THREE.Color(GOLD);
  const segments: number[] = [];
  const rises: number[] = [];
  for (const [start, platform, dx, height, radius, outer, inner, style] of SHOW) {
    const origin = tops[platform];
    const add = (x: number, y: number, z: number, tail: number, color: THREE.Color, life: number) => {
      const index = rises.length;
      if (tail > 0) segments.push(index - 1, index);
      rises.push(riseTime(height));
      positions.push(origin.x, origin.y, origin.z);
      flights.push(start, dx, height, (1 - platform) * 12);
      rays.push(x, y, z, tail);
      tints.push(color.r, color.g, color.b, life);
    };
    // Vệt đi lên và quầng sáng tại tâm khi nở.
    for (let i = 0; i < 64; i++) add(0, 0, 0, i / 64, gold, 0);
    add(0, 0, 0, 0, new THREE.Color(outer), -1);
    const shell = new THREE.Color(outer), core = new THREE.Color(inner);
    // Quạt thấp ở chân mỗi bệ. Mỗi tia khởi đầu đúng tại bệ, xòe dần ra hai phía.
    for (let i = -5; i <= 5; i++) {
      const angle = i * 0.19;
      for (let j = 0; j < 26; j++) {
        add(26 * Math.sin(angle), 38 * Math.cos(angle), -19 * Math.sin(angle), j / 25, i % 2 ? shell : gold, -2);
      }
    }
    const count = style === "ring" ? 84 : style === "willow" ? 136 : 188;
    for (let i = 0; i < count + 56; i++) {
      const inside = i >= count;
      const ring = !inside && style === "ring";
      const y = 1 - 2 * (inside ? (i - count + 0.5) / 56 : (i + 0.5) / count);
      const angle = ring ? i * Math.PI * 2 / count : i * 2.399963 + start;
      const size = radius * (inside ? 0.46 : 1) * (0.94 + 0.06 * Math.sin(13 * angle));
      const r = Math.sqrt(1 - y * y) * size;
      const life = (style === "willow" && !inside ? 3.25 : 1.95) + 0.32 * Math.sin(7 * angle);
      const x = ring ? 0.81 * radius * Math.cos(angle) : r * Math.cos(angle);
      const z = ring ? -0.59 * radius * Math.cos(angle) : r * Math.sin(angle);
      for (let j = 0; j < 14; j++) {
        add(x, ring ? radius * Math.sin(angle) : y * size, z, j / 13, inside ? core : shell, life);
      }
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("flight", new THREE.Float32BufferAttribute(flights, 4));
  geometry.setAttribute("ray", new THREE.Float32BufferAttribute(rays, 4));
  geometry.setAttribute("tint", new THREE.Float32BufferAttribute(tints, 4));
  geometry.setAttribute("rise", new THREE.Float32BufferAttribute(rises, 1));
  const trails = new THREE.BufferGeometry();
  for (const [name, attr] of Object.entries(geometry.attributes)) trails.setAttribute(name, attr);
  trails.setIndex(segments);
  return { geometry, trails };
}

export function createHanRiverFireworks(root: THREE.Object3D) {
  const { geometry, trails } = createParticles(platformTops(root));
  const time = new THREE.Uniform(0);
  const viewport = new THREE.Uniform(new THREE.Vector2());
  const material = new THREE.ShaderMaterial({
    uniforms: { time, viewport, period: { value: PERIOD } },
    transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false,
    vertexShader: `
      uniform float time;
      uniform float period;
      uniform vec2 viewport;
      attribute vec4 flight;
      attribute vec4 ray;
      attribute vec4 tint;
      attribute float rise;
      varying vec4 spark;
      void main() {
        float age = mod(time - flight.x + period, period);
        float t = age - rise;
        float tail = ray.w;
        vec3 travel = flight.yzw;
        vec3 p = position + travel;
        float size = 0.0;
        spark = vec4(tint.rgb, 0.0);
        if (tint.w == 0.0) {
          float progress = clamp((age - tail * 0.72) / rise, 0.0, 1.0);
          p = position + travel * progress;
          p.y += flight.z * 0.70 * progress * (1.0 - progress);
          if (progress > 0.0 && progress < 1.0) {
            size = tail == 0.0 ? 4.2 : 1.4;
            spark.a = (1.0 - tail) * (1.0 - tail);
          }
        } else if (tint.w == -2.0) {
          float u = clamp(age - 0.6 * tail - abs(ray.x) * 0.009, 0.0, 1.45);
          p = position + ray.xyz * u;
          p.y -= 18.0 * u * u;
          size = mix(2.6, 0.6, tail);
          spark.a = (1.0 - tail) * smoothstep(0.0, 0.12, u) * (1.0 - smoothstep(0.7, 1.45, u));
        } else if (tint.w < 0.0) {
          if (t >= 0.0 && t < 0.48) {
            size = 35.0 + t * 65.0;
            spark.a = 0.75 * exp(-8.0 * t);
          }
        } else if (t >= 0.0 && t < tint.w) {
          bool willow = tint.w > 2.6;
          float u = t - tail * (willow ? 0.74 + 0.32 * t : 0.46 + 0.16 * t);
          if (u > 0.0) {
            p += ray.xyz * (1.0 - exp((willow ? -1.52 : -2.45) * u));
            p.y -= 5.2 * u * u;
            p.x += 1.25 * u * u;
            float fade = 1.0 - smoothstep(0.48, 1.0, t / tint.w);
            float glitter = 0.5 + 0.5 * cos(23.0 * t + 45.0 * tint.w + 14.0 * tail);
            float twinkle = mix(1.0, glitter, smoothstep(0.4, 0.85, t / tint.w));
            spark.a = (1.0 - tail) * fade * twinkle;
            spark.rgb = mix(tint.rgb, vec3(1.0, 0.42, 0.05), 0.7 * (1.0 - fade));
            size = tail == 0.0 ? 2.6 : 1.15;
          }
        }
        #ifndef TRAIL
        if (spark.a < 0.005 || (tail > 0.0 && tint.w > 0.0 && tint.w < 2.6)) {
          gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
          gl_PointSize = 1.0;
          return;
        }
        #endif
        vec4 view = modelViewMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * view;
        float pixels = 0.5 * viewport.y * projectionMatrix[1][1] / max(1.0, -view.z);
        #ifdef TRAIL
          spark.a *= tint.w > 0.0 ? clamp(pixels * 0.46, 0.13, 0.8) : 0.72;
        #else
          if (tail > 0.0) spark.a *= clamp(pixels * 0.25, 0.06, 0.42);
          gl_PointSize = clamp(size * max(pixels, 1.25), 1.5, size > 10.0 ? 128.0 : 13.0);
        #endif
      }`,
    fragmentShader: `
      varying vec4 spark;
      void main() {
        vec2 uv = gl_PointCoord * 2.0 - 1.0;
        float r2 = dot(uv, uv);
        float core = exp(-10.0 * r2);
        float glow = exp(-3.5 * r2) * (1.0 - smoothstep(0.65, 1.0, r2));
        gl_FragColor = vec4(mix(spark.rgb, vec3(1.0), 0.32 * core), spark.a * (core + 0.47 * glow));
        #include <colorspace_fragment>
      }`,
  });
  const points = new THREE.Points(geometry, material);
  const trailMaterial = new THREE.ShaderMaterial({
    uniforms: material.uniforms, defines: { TRAIL: 1 }, vertexShader: material.vertexShader,
    transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false,
    fragmentShader: `
      varying vec4 spark;
      void main() {
        gl_FragColor = spark;
        #include <colorspace_fragment>
      }`,
  });
  const lines = new THREE.LineSegments(trails, trailMaterial);
  lines.name = "HanFireworkTrails";
  lines.frustumCulled = false;
  lines.raycast = () => {};
  points.add(lines);
  points.name = "HanRiverFireworks";
  points.visible = false;
  points.frustumCulled = false;
  points.raycast = () => {};
  lines.onBeforeRender = points.onBeforeRender = (renderer) => { renderer.getDrawingBufferSize(viewport.value); };
  root.add(points);
  let audio: ReturnType<typeof createFireworkAudio> | undefined;
  let volume = 0;
  return {
    setVolume(next: number) {
      volume = next;
      audio?.setVolume(volume);
    },
    update(delta: number, motionAllowed: boolean) {
      if (!motionAllowed) {
        const changed = points.visible;
        if (changed) audio?.stop();
        points.visible = false;
        return changed;
      }
      if (!Number.isFinite(delta) || delta <= 0) return false;
      points.visible = true;
      if (volume > 0 && audio === undefined) {
        audio = createFireworkAudio();
        audio?.setVolume(volume);
      }
      const previous = time.value;
      // Khử sai số cộng dồn ở cuối vòng để tiếng đầu tiên không phát sớm một khung hình.
      const wrapped = (previous + delta) % PERIOD;
      const next = wrapped < 1e-9 || PERIOD - wrapped < 1e-9 ? 0 : wrapped;
      if (audio && volume > 0) {
        for (const [at, cue] of cues) {
          const crossed = next < previous ? at >= previous || at < next : at >= previous && at < next;
          if (crossed) audio.play(cue, 0.93 + 0.13 * Math.random());
        }
      }
      time.value = next;
      return true;
    },
    dispose() {
      audio?.dispose();
      points.removeFromParent();
      trails.dispose();
      trailMaterial.dispose();
      geometry.dispose();
      material.dispose();
    },
  };
}
