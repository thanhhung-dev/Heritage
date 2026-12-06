import type { HeritageScene, HeritageWater } from "@/types/heritage";
import { resolveSceneWater } from "@/lib/scene-water";

type Vec3 = [number, number, number];

export interface EditorPose {
  position: Vec3;
  target: Vec3;
  up: Vec3;
  fov: number;
}

/** Local authoring document, not a backend request or a published camera path. */
export interface SceneDraft {
  version: 1;
  heritageSlug: string;
  sceneId: number;
  sceneKey: string;
  title: string;
  description: string;
  start: EditorPose | null;
  end: EditorPose | null;
  durationSeconds: number;
  useAB: boolean;
  /** Optional for compatibility with camera drafts saved before water editing. */
  water?: HeritageWater | null;
}

function vector(value: unknown): Vec3 | null {
  if (!value || typeof value !== "object") return null;
  const xyz = Array.isArray(value) ? value : Object.values({
    x: (value as Record<string, unknown>).x,
    y: (value as Record<string, unknown>).y,
    z: (value as Record<string, unknown>).z,
  });
  return xyz.length === 3 && xyz.every((n) => typeof n === "number" && Number.isFinite(n))
    ? [xyz[0], xyz[1], xyz[2]] as Vec3 : null;
}

function pose(position: unknown, target: unknown): EditorPose | null {
  const p = vector(position);
  const t = vector(target);
  return p && t ? { position: p, target: t, up: [0, 1, 0], fov: 50 } : null;
}

export function createSceneDraft(heritageSlug: string, sceneKey: string, scene: HeritageScene): SceneDraft {
  return {
    version: 1, heritageSlug, sceneId: scene.id, sceneKey,
    title: scene.title, description: scene.description ?? "",
    start: pose(scene.camera.start_position, scene.camera.start_target),
    end: pose(scene.camera.zoom_position, scene.camera.zoom_target),
    durationSeconds: 12, useAB: !scene.camera.path_url,
    water: resolveSceneWater(heritageSlug, scene),
  };
}

function validPose(value: unknown): boolean {
  if (value === null) return true;
  if (!value || typeof value !== "object") return false;
  const p = value as EditorPose;
  return !!vector(p.position) && !!vector(p.target) && !!vector(p.up) &&
    typeof p.fov === "number" && Number.isFinite(p.fov) && p.fov >= 10 && p.fov <= 120 &&
    p.position.some((n, i) => n !== p.target[i]) && p.up.some((n) => n !== 0);
}

function validWater(value: unknown): boolean {
  if (value == null) return true;
  if (typeof value !== "object") return false;
  const water = value as Record<string, unknown>;
  return Object.keys(water).every((key) => ["position", "size", "color", "effect", "waves", "foam", "unitScale", "seaState", "quality"].includes(key)) &&
    Array.isArray(water.position) && water.position.length === 3 &&
    water.position.every((n) => typeof n === "number" && Number.isFinite(n) && Math.abs(n) <= 1_000_000) &&
    Array.isArray(water.size) && water.size.length === 2 &&
    water.size.every((n) => typeof n === "number" && Number.isFinite(n) && n > 0 && n <= 1_000_000) &&
    (water.color === undefined || (typeof water.color === "string" && /^#[0-9a-fA-F]{6}$/.test(water.color))) &&
    (water.effect === undefined || water.effect === "fft") &&
    (water.seaState === undefined || (typeof water.seaState === "string" && ["river", "storm"].includes(water.seaState))) &&
    (water.quality === undefined || (typeof water.quality === "string" && ["economy", "balanced"].includes(water.quality))) &&
    (water.waves === undefined || (typeof water.waves === "number" && Number.isFinite(water.waves) && water.waves >= 0 && water.waves <= 3)) &&
    (water.foam === undefined || (typeof water.foam === "number" && Number.isFinite(water.foam) && water.foam >= 0 && water.foam <= 1)) &&
    (water.unitScale === undefined || (typeof water.unitScale === "number" && Number.isFinite(water.unitScale) && water.unitScale > 0 && water.unitScale <= 1000));
}

export function parseSceneDraft(raw: string, heritageSlug: string, sceneKey: string, sceneId: number): SceneDraft | null {
  try {
    const d = JSON.parse(raw) as SceneDraft | null;
    if (!d || d.version !== 1 || d.heritageSlug !== heritageSlug || d.sceneKey !== sceneKey || d.sceneId !== sceneId ||
      typeof d.title !== "string" || typeof d.description !== "string" || typeof d.useAB !== "boolean" ||
      typeof d.durationSeconds !== "number" || !Number.isFinite(d.durationSeconds) || d.durationSeconds <= 0 ||
      !validPose(d.start) || !validPose(d.end) || !validWater(d.water)) return null;
    return d;
  } catch {
    return null;
  }
}

/** Absolute-time preview: scrubbing backwards is identical to playing forwards. */
export function sampleSceneDraft(draft: SceneDraft, seconds: number): EditorPose | null {
  if (!draft.start || !draft.end || !draft.useAB) return null;
  const t = Math.max(0, Math.min(1, seconds / draft.durationSeconds));
  return interpolateEditorPose(draft.start, draft.end, t);
}

/** Shared absolute-time pose sampling for Dev and Admin authoring. */
export function interpolateEditorPose(start: EditorPose, end: EditorPose, t: number): EditorPose {
  const lerp = (a: Vec3, b: Vec3): Vec3 => a.map((n, i) => n + (b[i] - n) * t) as Vec3;
  return {
    position: lerp(start.position, end.position),
    target: lerp(start.target, end.target),
    up: lerp(start.up, end.up),
    fov: start.fov + (end.fov - start.fov) * t,
  };
}
