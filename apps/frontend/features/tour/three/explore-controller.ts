import type { StudioExploreAreaConfig } from '@/types/studio';
import * as THREE from "three";
import type { OrbitControls } from "three/addons/controls/OrbitControls.js";
import type { ExploreArea } from "@/types/heritage";
import type { CameraController } from "./camera-controller";
import { clampPointToExploreArea, type ExploreBoundary } from "./explore-area";
import { createWalkCollider } from "./walk-collision";
import {
  createWalkInput,
  MAX_LOOK_PITCH,
  TURN_SPEED_DEG_PER_SECOND,
  WALK_SPEED,
} from "./walk-controls";
import { camLog, camWarn } from "./camera-debug";

export type ExploreMode = "standard" | "free" | "walk" | "orbit";

const LOOK_AHEAD = 1;

export interface WalkDeps {
  camera: THREE.PerspectiveCamera;
  canvas: HTMLElement;
  boundary: ExploreBoundary;
}

export function createExploreController(
  cameraController: CameraController,
  controls: OrbitControls,
  walkDeps?: WalkDeps,
) {
  let entry: ReturnType<CameraController["snapshot"]> | null = null;
  let entryMaxPolarAngle = controls.maxPolarAngle;
  let entryMinDistance = controls.minDistance;
  let entryMaxDistance = controls.maxDistance;
  let authored: StudioExploreAreaConfig | null = null;
  let entryRotate = controls.enableRotate;
  let entryPan = controls.enablePan;
  let entryZoom = controls.enableZoom;

  const input = walkDeps ? createWalkInput(walkDeps.canvas) : null;
  const collider = createWalkCollider();
  const forward = new THREE.Vector3();
  const right = new THREE.Vector3();
  const move = new THREE.Vector3();
  const minimum = new THREE.Vector3();
  const maximum = new THREE.Vector3();
  const yAxis = new THREE.Vector3(0, 1, 0);

  let activeMode: ExploreMode | null = null;
  let walk: { eyeHeight: number; area: ExploreArea | null } | null = null;
  let walkEntryEyeHeight = 0;
  let boundaryVisible = false;

  let area: ExploreArea | null = null;

  const stopWalk = () => {
    if (!walk) return;
    walk = null;
    boundaryVisible = false;
    input?.releaseStick();
    input?.detach();
    controls.enableRotate = entryRotate;
    controls.enablePan = entryPan;
    controls.enableZoom = entryZoom;
    walkDeps?.boundary.show(false);
  };


  const refreshBoundary = (camera: THREE.PerspectiveCamera) => {
    const visible = walkDeps!.boundary.update(camera, walk!.area);
    const changed = visible !== boundaryVisible;
    boundaryVisible = visible;
    return changed;
  };

  return {
    setSettings(next: StudioExploreAreaConfig | null) { authored = next?.enabled ? next : null; },
    constrainOrbit() {
      if (activeMode !== 'orbit' || authored?.mode !== 'guided_bounds' || !walkDeps) return false;
      const position=walkDeps.camera.position;
      const previous=move.copy(position);
      position.clamp(minimum.set(authored.min_bounds.x,authored.min_bounds.y,authored.min_bounds.z),
        maximum.set(authored.max_bounds.x,authored.max_bounds.y,authored.max_bounds.z));
      if (position.equals(previous)) return false;
      controls.target.add(previous.sub(position).negate());
      return true;
    },
    setArea(next: ExploreArea | null) {
      area = next;
      if (walk) walk.area = next;
    },

    setCollisionRoot(root: THREE.Object3D | null) {
      collider.setRoot(root);
    },

    isActive: () => activeMode !== null,

    isWalking: () => walk !== null,

    /** Cần gạt ảo trên mobile — chỉ có tác dụng khi đang đi bộ. */
    setWalkStick(x: number, y: number) {
      input?.setStick(x, y);
    },

    releaseWalkStick() {
      input?.releaseStick();
    },

    setWalkInputEnabled(enabled: boolean) {
      if (!walk || !input) return;
      input.clear();
      if (enabled) input.attach();
      else input.detach();
    },

    enter(mode: ExploreMode, eyeHeight?: number) {
      activeMode = mode;
      if (!entry) {
        entry = cameraController.snapshot();
        entryMaxPolarAngle = controls.maxPolarAngle;
        entryMinDistance = controls.minDistance;
        entryMaxDistance = controls.maxDistance;
        entryRotate = controls.enableRotate;
        entryPan = controls.enablePan;
        entryZoom = controls.enableZoom;
      }

      if (mode === "walk") {
        if (!walkDeps || !input) {
          camWarn(
            "walk",
            "thiếu camera/canvas cho chế độ đi bộ ⇒ lùi về orbit tự do",
          );
        } else {
          stopWalk();
          
          const resolvedEyeHeight =
            typeof eyeHeight === "number" && Number.isFinite(eyeHeight)
              ? eyeHeight
              : walkDeps.camera.position.y;
          walkEntryEyeHeight = resolvedEyeHeight;
          walk = { eyeHeight: resolvedEyeHeight, area };
          input.attach();
          input.clear();
         
          controls.enableRotate = false;
          controls.enablePan = false;
          controls.enableZoom = false;
          controls.maxPolarAngle = Math.PI;
        
          boundaryVisible = false;
          camLog(
            "walk",
            `vào chế độ đi bộ · mắt y=${resolvedEyeHeight.toFixed(3)} · ${area ? `hộp ${area.extents.map((n) => (n * 2).toFixed(1)).join("×")}` : "KHÔNG có explore_area ⇒ chỉ khoá độ cao, không kẹp biên"}`,
          );
          return;
        }
      }

      stopWalk();
      if (mode === 'orbit' && authored && authored.mode !== 'walk') {
        controls.minDistance=authored.min_distance;
        controls.maxDistance=authored.max_distance;
        controls.maxPolarAngle=THREE.MathUtils.degToRad(authored.max_polar_deg);
        controls.enableRotate=true;controls.enableZoom=true;controls.enablePan=true;
        return;
      }
      // Dive Deeper (standard/free): giữ nguyên góc nhìn cố định, không cho kéo/zoom/pan camera.
      controls.enableRotate = false;
      controls.enablePan = false;
      controls.enableZoom = false;
      controls.maxPolarAngle =
        mode === "free" ? Math.PI : Math.max(Math.PI / 2, controls.getPolarAngle());
    },

    reset(duration = 0) {
      input?.clear();
      if (walk) walk.eyeHeight = walkEntryEyeHeight;
      if (entry) cameraController.restore(entry, duration);
      else cameraController.reset(duration);
    },

    resize(ratio: number) {
      if (entry) entry.position.sub(entry.target).multiplyScalar(ratio).add(entry.target);
    },

    exit(duration = 0) {
      activeMode = null;
      stopWalk();
      if (entry) {
        cameraController.restore(entry, duration);
        controls.maxPolarAngle = entryMaxPolarAngle;
        controls.minDistance=entryMinDistance;
        controls.maxDistance=entryMaxDistance;
        // Trả lại đúng bộ cờ của scene view (zoom/pan đã bị khoá ở đó).
        controls.enableRotate = entryRotate;
        controls.enablePan = entryPan;
        controls.enableZoom = entryZoom;
        entry = null;
      }
    },
    updateWalk(delta: number): boolean {
      if (!walk || !walkDeps || !input) return false;
      const look = input.takeLook();
      if (cameraController.isFlying()) return false;

      const threeCamera = walkDeps.camera;
      const { forward: forwardAmount, strafe, turn } = input.read();

      let moved = false;
      const yaw = -turn * THREE.MathUtils.degToRad(TURN_SPEED_DEG_PER_SECOND) * delta - look.x;
      if (yaw !== 0) {
        threeCamera.rotateOnWorldAxis(yAxis, yaw);
        moved = true;
      }

      if (look.y !== 0) {
        threeCamera.getWorldDirection(forward);
        const pitch = Math.asin(THREE.MathUtils.clamp(forward.y, -1, 1));
        const nextPitch = THREE.MathUtils.clamp(pitch - look.y, -MAX_LOOK_PITCH, MAX_LOOK_PITCH);
        const deltaPitch = nextPitch - pitch;
        // rotateX dương ngẩng (đã đo), pitch = asin(dir.y) tăng khi ngẩng.
        if (Math.abs(deltaPitch) > 1e-6) {
          threeCamera.rotateX(deltaPitch);
          moved = true;
        }
      }

      if (forwardAmount !== 0 || strafe !== 0) {
        threeCamera.getWorldDirection(forward);
        forward.y = 0;
        if (forward.lengthSq() < 1e-8) forward.set(0, 0, -1);
        forward.normalize();
        right.crossVectors(forward, yAxis).normalize();

        move
          .set(0, 0, 0)
          .addScaledVector(forward, forwardAmount)
          .addScaledVector(right, strafe);

        if (move.lengthSq() > 0) {
          const amount = Math.min(move.length(), 1);
          move.normalize().multiplyScalar(WALK_SPEED * amount * delta);
          if (authored && !authored.collision_enabled) threeCamera.position.add(move);
          else collider.apply(threeCamera.position, move);
          moved = true;
        }
      }

      if (walk.area && clampPointToExploreArea(threeCamera.position, walk.area)) {
        moved = true;
      }
      if (threeCamera.position.y !== walk.eyeHeight) {
        threeCamera.position.y = walk.eyeHeight;
        moved = true;
      }

      const wallChanged = refreshBoundary(threeCamera);

      if (!moved) return wallChanged;

      threeCamera.up.copy(yAxis);
      threeCamera.getWorldDirection(forward);
      controls.target.copy(threeCamera.position).addScaledVector(forward, LOOK_AHEAD);
      return true;
    },
  };
}
