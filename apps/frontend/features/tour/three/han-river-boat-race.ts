import * as THREE from "three";
import { clone } from "three/addons/utils/SkeletonUtils.js";
import type { HeritageScene } from "@/types/heritage";
import type { TimedSceneHighlight } from "./scene-highlights";

export const RACE_TYPE = "han-river-boat-race";
const MODEL = "/models/cau-song-han/ghe-dua.glb";
const TEAMS = [0xff3024, 0xffc917, 0x168cff, 0x12db77];

export function raceHighlights(slug: string, scene: Pick<HeritageScene, "slug" | "title"> | null | undefined,
  items: TimedSceneHighlight[]): TimedSceneHighlight[] {
  if ((slug !== "cau-song-han" && slug !== "han-river-bridge") || scene?.slug !== "s4" ||
      !/đua\s+(ghe|thuyền)/iu.test(scene.title.normalize("NFC"))) return items;
  if (items.some(item => item.animation_type === RACE_TYPE || item.model_url.split(/[?#]/)[0].endsWith("/ghe-dua.glb"))) return items;
  // Mirror seed_cau_song_han_race.sql until the scene has an authored race.
  return [...items, {
    id: -1, animation_type: RACE_TYPE, model_url: MODEL, startSeconds: 0, endSeconds: null,
    position: [-82, 0, 166], rotation: [0, Math.PI, 0], scale: [1, 1, 1],
  }];
}

// The asset policy can prefix a frontend public path with the R2 base URL.
export function raceModelUrl(url: string) {
  return url.split(/[?#]/)[0].endsWith(MODEL) ? MODEL : url;
}

// Integral of a linear speed ramp. Evaluating at absolute audio time also handles seeks.
function ramp(t: number, start: number, duration: number) {
  const elapsed = Math.max(0, t - start);
  return elapsed < duration ? elapsed * elapsed / (2 * duration) : elapsed - duration / 2;
}

function distance(t: number, lane: number) {
  // S4 VTT: accelerate, contest the lead, then coast beyond the finish.
  const sprint = ramp(t, 30.42, 2.16) - ramp(t, 54.52, 3);
  const pass = THREE.MathUtils.smoothstep(t, 44.54, 54.52);
  return 1.87 * t + 0.40 * sprint + (lane - 1.5) * (1.35 - 2.7 * pass)
    + 0.48 * Math.sin(t * 0.39 + lane * 2);
}

// Paddle bones in ghe-dua.glb are rooted at the blades, directly under Keel.
// Sample both waterline crossings once so droplets stay behind as the hull moves.
function bladeContacts(clip: THREE.AnimationClip) {
  const contacts: { phase: number; x: number; z: number; lift: number }[] = [];
  for (const track of clip.tracks) {
    if (!/^Paddle_[0-9]\.position$/.test(track.name)) continue;
    const { times, values } = track;
    for (let i = 1; i < times.length; i++) {
      const k = 3 * i;
      const a = values[k - 2], b = values[k + 1];
      if ((a < 0) === (b < 0)) continue;
      const f = a / (a - b);
      contacts.push({
        phase: THREE.MathUtils.lerp(times[i - 1], times[i], f) / clip.duration,
        x: THREE.MathUtils.lerp(values[k - 3], values[k], f),
        z: THREE.MathUtils.lerp(values[k - 1], values[k + 2], f),
        lift: b > a ? 1 : 0.72,
      });
    }
  }
  return contacts;
}

const FOAM = 320;
const DROPS = 12;
const STRIDE = 2.35;

function createSpray(contacts: ReturnType<typeof bladeContacts>) {
  const geometry = new THREE.BufferGeometry();
  const positions = new THREE.BufferAttribute(new Float32Array(3 * (FOAM + contacts.length * DROPS)), 3);
  positions.setUsage(THREE.DynamicDrawUsage);
  geometry.setAttribute("position", positions);
  const material = new THREE.PointsMaterial({
    color: 0xe4ffff, size: 0.24, transparent: true, opacity: 0.8, depthWrite: false,
  });
  const points = new THREE.Points(geometry, material);
  points.name = "BowWakeAndSpray";
  points.frustumCulled = false;
  return {
    points,
    update(metres: number, stroke: number, speed: number) {
      let count = 0;
      for (let i = 0; i < FOAM; i++) {
        const side = i % 2 ? -1 : 1;
        const u = (i * 0.618034 + metres / 17) % 1;
        const scatter = Math.sin(i * 78.23);
        const trail = u * u * 17;
        const span = 0.18 + trail * 0.147 + scatter * (0.1 + u * 0.32);
        const crest = (1 - u) * speed * (0.05 + 0.045 * Math.cos(i * 17 + stroke * 6.28));
        positions.setXYZ(count++, side * span, 0.065 + crest, 6.95 - trail);
      }
      for (const contact of contacts) {
        const age = THREE.MathUtils.euclideanModulo(stroke - contact.phase, 1) * STRIDE / speed;
        if (age > 0.5) continue;
        for (let i = 0; i < DROPS; i++) {
          const lift = contact.lift * (1.2 + i * 0.12) * Math.sqrt(speed / 2);
          const y = 0.08 + age * (lift - 4.905 * age);
          if (y < 0) continue;
          const spread = 1.2 + Math.cos(i * 36 + contact.z);
          positions.setXYZ(count++, contact.x + Math.sign(contact.x) * age * spread, y,
            contact.z - age * (speed + Math.sin(i * 14)));
        }
      }
      geometry.setDrawRange(0, count);
      positions.needsUpdate = true;
    },
    dispose() { geometry.dispose(); material.dispose(); },
  };
}

export function createBoatRace(source: THREE.Object3D, clips: THREE.AnimationClip[]) {
  const clip = clips.find(item => item.name === "Cheo");
  if (!clip) throw new Error("Mô hình ghe đua thiếu animation Cheo.");
  const contacts = bladeContacts(clip);
  const model = new THREE.Group();
  model.name = "HanRiverBoatRace";
  const crews = TEAMS.map((color, lane) => {
    const boat = clone(source);
    const team = boat.getObjectByName("AoDoi") as THREE.SkinnedMesh<THREE.BufferGeometry, THREE.MeshBasicMaterial> | undefined;
    if (!team?.isSkinnedMesh || !team.material.isMeshBasicMaterial) {
      throw new Error("Mô hình ghe đua thiếu vật liệu áo đội.");
    }
    const jersey = team.material.clone();
    jersey.color.setHex(color);
    team.material = jersey;
    const mixer = new THREE.AnimationMixer(boat);
    mixer.clipAction(clip).play();
    const spray = createSpray(contacts);
    boat.add(spray.points);
    boat.position.x = (lane - 1.5) * 7;
    model.add(boat);
    return { boat, mixer, jersey, spray };
  });
  return {
    model,
    update(seconds: number) {
      crews.forEach(({ boat, mixer, spray }, lane) => {
        const metres = distance(seconds, lane);
        const speed = (distance(seconds + 0.01, lane) - metres) * 100;
        const stroke = metres / STRIDE + lane * 0.16;
        boat.position.z = metres;
        mixer.setTime(THREE.MathUtils.euclideanModulo(stroke, 1) * clip.duration);
        spray.update(metres, stroke, speed);
      });
    },
    dispose() {
      for (const { boat, mixer, jersey, spray } of crews) {
        mixer.stopAllAction();
        mixer.uncacheRoot(boat);
        boat.traverse(child => {
          const mesh = child as THREE.SkinnedMesh;
          if (mesh.isSkinnedMesh) mesh.skeleton.dispose();
        });
        jersey.dispose();
        spray.dispose();
      }
    },
  };
}
