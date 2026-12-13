import * as THREE from "three";
import type { HeritageInteractiveHighlight } from "@/types/heritage";
import { matchHighlightByMeshName } from "@/lib/metaverse-interactions";
import { toVector3, type DollyTarget } from "./camera-controller";
import { camLog } from "./camera-debug";

const BADGE_SIZE = 0.55;
// Chuẩn hóa lens_scale theo khung nhìn FOV 50°, sâu 50 đơn vị. Mọi cảnh dùng
// chung mốc này để cùng scale có cùng kích thước màn hình, kể cả khi áp sát.
const BADGE_REFERENCE_VIEW_HEIGHT = 2 * 50 * Math.tan(THREE.MathUtils.degToRad(50 / 2));
const MIN_BADGE_RING_DIAMETER_PX = 24;
const BADGE_RING_RATIO = 500 / 1024;
const FALLBACK_VIEWPORT_HEIGHT = 1080;
const HOVER_SCALE = 1.2;
const HOVER_DURATION = 0.3;
const ANIM_SPEED = 12;
const SCALE_EPSILON_SQ = 1e-6;

const HOVER_APPROACH = 0.75;
const HOVER_MIN_DISTANCE = 0.6;

function createBadgeTexture(number: number, hovered = false) {
  const SIZE = 1024;
  const C = SIZE / 2;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = SIZE;

  const context = canvas.getContext("2d");
  if (!context) {
    throw new Error("Không tạo được texture lens badge.");
  }

  const radius = SIZE * BADGE_RING_RATIO / 2;
  const rgb = hovered ? "255, 209, 138" : "255, 255, 255";
  const spread = hovered ? 94 : 68;
  const outer = radius + spread;
  const glow = context.createRadialGradient(C, C, 0, C, C, outer);
  const stop = (distance: number, alpha: number) =>
    glow.addColorStop(distance / outer, `rgba(${rgb}, ${alpha})`);
  stop(0, 0.06);
  stop(radius - spread, 0.1);
  stop(radius - spread * 0.45, 0.23);
  stop(radius - 12, 0.65);
  stop(radius, 1);
  stop(radius + 12, 0.68);
  stop(radius + spread * 0.45, 0.22);
  stop(outer, 0);
  context.fillStyle = glow;
  context.fillRect(0, 0, SIZE, SIZE);

  context.beginPath();
  context.arc(C, C, radius, 0, Math.PI * 2);
  context.strokeStyle = hovered ? "#FFD18A" : "#FFFFFF";
  context.lineWidth = 17;
  context.stroke();

  context.fillStyle = "#fff";
  context.font = "700 180px Arial";
  context.textAlign = "center";
  context.textBaseline = "middle";
  context.fillText(String(number), C, C + 6, 380);

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;

  return texture;
}

export function createInteractiveHighlights(
  scene: THREE.Scene,
  canvas?: HTMLCanvasElement,
  onHoverTarget?: (target: DollyTarget | null) => void,
  getModelRoot?: () => THREE.Object3D | null,
) {
  const group = new THREE.Group();
  group.name = "interactive_hotspots";
  group.visible = false;
  scene.add(group);

  const geometry = new THREE.PlaneGeometry(BADGE_SIZE, BADGE_SIZE);
  const markers = new Map<
    number,
    THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>
  >();
  const baseScales = new Map<number, THREE.Vector3>();
  const targetScales = new Map<number, THREE.Vector3>();
  const animatedScales = new Map<number, THREE.Vector3>();
  const hoverProgress = new Map<number, { value: number }>();
  const hoverTextures = new Map<number, THREE.CanvasTexture>();
  const cameraRotation = new THREE.Quaternion();
  const cameraSpacePosition = new THREE.Vector3();
  const listeners = new Set<
    (item: HeritageInteractiveHighlight | null) => void
  >();

  let items: HeritageInteractiveHighlight[] = [];
  let hoveredId: number | null = null;
  let hoveredPoint: THREE.Vector3 | null = null;
  let selectedId: number | null = null;
  let concealOnSelect = true;
  let indexedRoot: THREE.Object3D | null = null;
  let meshTargets: { object: THREE.Object3D; id: number | null }[] = [];
  const bounds = new THREE.Box3();
  const boundsHit = new THREE.Vector3();
  const meshRaycaster = new THREE.Raycaster();
  const meshHits: THREE.Intersection[] = [];

  function isVisible(object: THREE.Object3D) {
    let current: THREE.Object3D | null = object;
    while (current) {
      if (!current.visible) return false;
      current = current.parent;
    }
    return true;
  }

  function boundDistance(object: THREE.Object3D, raycaster: THREE.Raycaster) {
    if (!isVisible(object) || !object.layers.test(raycaster.layers)) return Infinity;
    // Animated/instanced bounds need their own update rules; retain exact picking.
    if (!(object instanceof THREE.Mesh) || object instanceof THREE.SkinnedMesh
      || object instanceof THREE.InstancedMesh) return 0;
    const geometry = object.geometry;
    if (!geometry.boundingBox) geometry.computeBoundingBox();
    if (!geometry.boundingBox) return 0;
    bounds.copy(geometry.boundingBox).applyMatrix4(object.matrixWorld);
    if (bounds.containsPoint(raycaster.ray.origin)) return 0;
    if (!raycaster.ray.intersectBox(bounds, boundsHit)) return Infinity;
    return raycaster.ray.origin.distanceTo(boundsHit);
  }

  function getItem(id: number | null) {
    return items.find((item) => item.id === id) ?? null;
  }

  function refreshTargets() {
    const panelOpen = concealOnSelect && selectedId !== null;

    markers.forEach((_, key) => {
      const baseScale = baseScales.get(key);
      const target = targetScales.get(key);
      if (!baseScale || !target) return;

      if (panelOpen) {
        target.set(0, 0, 0);
        return;
      }

      target.copy(baseScale);
    });
  }

  function select(id: number | null) {
    const item = getItem(id);
    selectedId = item ? item.id : null;

    if (!item && hoveredId !== null) {
      hoveredId = null;
    }

    refreshTargets();
    listeners.forEach((listener) => listener(item));
  }

  function setHovered(id: number | null) {
    if (hoveredId === id) return;
    hoveredId = id;
    camLog("badge", `hovered = ${id === null ? "null (rời badge)" : `id=${id}`}`);
    canvas?.style.setProperty("cursor", id === null ? "default" : "pointer");

    if (!onHoverTarget) return;

    if (id === null) {
      hoveredPoint = null;
      onHoverTarget(null);
      return;
    }

    const marker = markers.get(id);
    if (!marker) {
      onHoverTarget(null);
      return;
    }

    marker.updateWorldMatrix(true, false);
    const point = hoveredPoint ?? (hoveredPoint = new THREE.Vector3());
    marker.getWorldPosition(point);
    onHoverTarget({
      point,
      approach: HOVER_APPROACH,
      minDistance: HOVER_MIN_DISTANCE,
    });
  }

  function hitTest(raycaster: THREE.Raycaster) {
    // Panel đang mở ⇒ mọi badge đang thu về 0: chặn raycast hẳn, nếu không con
    // trỏ vẫn "dính" vào các badge sắp biến mất và camera tiếp tục dí theo chúng.
    if (selectedId !== null) return undefined;

    return raycaster
      .intersectObjects([...markers.values()])
      .find(
        ({ uv }) => uv && Math.hypot(uv.x - 0.5, uv.y - 0.5) < 250 / 1024,
      );
  }

  function hitTestMeshId(raycaster: THREE.Raycaster): number | null {
    if (!getModelRoot || !items.some((item) => item.mesh_name?.trim())) return null;
    const root = getModelRoot();
    if (!root) return null;
    if (indexedRoot !== root) {
      meshTargets = [];
      root.traverse((object) => {
        if (object instanceof THREE.Mesh || object instanceof THREE.Line
          || object instanceof THREE.Points || object instanceof THREE.Sprite) {
          meshTargets.push({ object, id: matchHighlightByMeshName(object, items)?.id ?? null });
        }
      });
      indexedRoot = root;
    }
    root.updateWorldMatrix(true, true);
    meshRaycaster.ray.copy(raycaster.ray);
    meshRaycaster.near = raycaster.near;
    meshRaycaster.far = raycaster.far;
    meshRaycaster.camera = raycaster.camera;
    meshRaycaster.layers.mask = raycaster.layers.mask;
    meshRaycaster.params = raycaster.params;

    // No exhibit under the pointer ⇒ no triangle work on the room/background.
    const candidates = meshTargets
      .filter((target) => target.id !== null)
      .map((target) => ({ ...target, distance: boundDistance(target.object, raycaster) }))
      .filter((target) => Number.isFinite(target.distance) && target.distance <= raycaster.far)
      .sort((a, b) => a.distance - b.distance);
    let nearestId: number | null = null;
    for (const candidate of candidates) {
      if (candidate.distance > meshRaycaster.far) break;
      meshHits.length = 0;
      meshRaycaster.intersectObject(candidate.object, false, meshHits);
      const hit = meshHits[0];
      if (hit && (nearestId === null || hit.distance < meshRaycaster.far)) {
        nearestId = candidate.id;
        meshRaycaster.far = hit.distance;
      }
    }
    if (nearestId === null) return null;

    // Test only possible occluders in front of the nearest exhibit surface.
    for (const target of meshTargets) {
      if (target.id !== null || boundDistance(target.object, raycaster) > meshRaycaster.far) continue;
      meshHits.length = 0;
      meshRaycaster.intersectObject(target.object, false, meshHits);
      if (meshHits[0] && meshHits[0].distance < meshRaycaster.far) return null;
    }
    return nearestId;
  }

  function hitTestId(raycaster: THREE.Raycaster, allowMeshWhenSelected = false): number | null {
    const markerHit = hitTest(raycaster);
    if (markerHit) return markerHit.object.userData.highlightId as number;
    if (selectedId !== null && !allowMeshWhenSelected) return null;
    return hitTestMeshId(raycaster);
  }

  function clear() {
    markers.forEach((marker) => {
      marker.material.map?.dispose();
      marker.material.dispose();
    });

    hoverTextures.forEach((texture) => texture.dispose());

    markers.clear();
    baseScales.clear();
    targetScales.clear();
    animatedScales.clear();
    hoverProgress.clear();
    hoverTextures.clear();
    group.clear();
    items = [];
    indexedRoot = null;
    meshTargets = [];
    meshHits.length = 0;
    hoveredId = null;
    hoveredPoint = null;
    selectedId = null;

    canvas?.style.setProperty("cursor", "default");
    onHoverTarget?.(null);
    select(null);
  }

  return {
    set(highlights: HeritageInteractiveHighlight[]) {
      clear();

      items = [...highlights].sort((a, b) => a.sort_order - b.sort_order);

      for (const [index, item] of items.entries()) {
        const position = toVector3(item.lens_pos);
        if (!position) continue;

        const hotspot = new THREE.Group();
        hotspot.name = `hotspot_${item.id}`;
        hotspot.position.copy(position);

        const normalTexture = createBadgeTexture(index + 1, false);
        const hoverTexture = createBadgeTexture(index + 1, true);

        const progress = { value: 0 };
        hoverProgress.set(item.id, progress);
        hoverTextures.set(item.id, hoverTexture);

        const marker = new THREE.Mesh(
          geometry,
          new THREE.MeshBasicMaterial({
            color: "#ffffff",
            map: normalTexture,
            transparent: true,
            depthTest: false,
            depthWrite: false,
            toneMapped: false,
          }),
        );

        // Trộn hai texture có sẵn trên GPU, giữ số trắng trong suốt chuyển động.
        marker.material.onBeforeCompile = (shader) => {
          shader.uniforms.hoverMap = { value: hoverTexture };
          shader.uniforms.hoverMix = progress;
          shader.fragmentShader = shader.fragmentShader
            .replace("#include <common>", `#include <common>
              uniform sampler2D hoverMap;
              uniform float hoverMix;`)
            .replace("#include <map_fragment>", `
              diffuseColor *= mix(texture2D(map, vMapUv), texture2D(hoverMap, vMapUv), smoothstep(0.0, 1.0, hoverMix));
            `);
        };
        marker.name = "lens_badge";
        marker.renderOrder = 100;

        const scale = toVector3(item.lens_scale);
        if (scale) marker.scale.copy(scale);

        baseScales.set(item.id, marker.scale.clone());
        targetScales.set(item.id, marker.scale.clone());
        animatedScales.set(item.id, marker.scale.clone());
        marker.userData.highlightId = item.id;

        hotspot.add(marker);
        group.add(hotspot);
        markers.set(item.id, marker);
      }
    },

    /**
     * Lerp tỉ lệ badge về đích. Trả về `true` khi còn badge đang chạy animation
     * — vòng render chỉ vẽ khi có gì đó đổi, nên phải báo lại để badge thu nhỏ
     * được vẽ liên tục thay vì đứng hình sau frame đầu.
     */
    update(camera: THREE.Camera, delta = 0.016) {
      if (!group.visible) return false;

      camera.getWorldQuaternion(cameraRotation);
      const projectionScale = camera instanceof THREE.PerspectiveCamera
        ? 2 / (camera.projectionMatrix.elements[5] * BADGE_REFERENCE_VIEW_HEIGHT)
        : null;
      const viewportHeight = canvas?.clientHeight || FALLBACK_VIEWPORT_HEIGHT;
      const minimumScale = MIN_BADGE_RING_DIAMETER_PX * BADGE_REFERENCE_VIEW_HEIGHT
        / (viewportHeight * BADGE_SIZE * BADGE_RING_RATIO);

      let animating = false;

      markers.forEach((marker, key) => {
        marker.quaternion.copy(cameraRotation);

        const target = targetScales.get(key);
        const animatedScale = animatedScales.get(key);
        const baseScale = baseScales.get(key);
        const progress = hoverProgress.get(key);
        if (!target || !animatedScale || !baseScale || !progress) return;

        const end = key === hoveredId ? 1 : 0;
        if (progress.value !== end) {
          // Đảo chiều từ mức hiện tại khi chuột rời vòng giữa hiệu ứng.
          const step = delta / HOVER_DURATION;
          progress.value = THREE.MathUtils.clamp(progress.value + (end ? step : -step), 0, 1);
          animating = true;
        }

        // Chỉ lerp trạng thái ẩn. Bù camera ngay trong frame hiện tại để
        // camera bay hoặc zoom không làm badge phình/co trễ theo animation.
        animatedScale.lerp(target, Math.min(1, delta * ANIM_SPEED));
        const eased = THREE.MathUtils.smoothstep(progress.value, 0, 1);
        marker.scale.copy(animatedScale).multiplyScalar(1 + (HOVER_SCALE - 1) * eased);
        if (projectionScale !== null) {
          // Dữ liệu cũ có scale 0.4–1 cho model nhỏ. Giữ vòng số đủ đọc, nhưng
          // tính sàn từ baseScale để animation ẩn vẫn thu được hoàn toàn về 0.
          const smallerSide = Math.min(Math.abs(baseScale.x), Math.abs(baseScale.y));
          const visibilityScale = smallerSide > 0 ? Math.max(1, minimumScale / smallerSide) : 1;
          marker.getWorldPosition(cameraSpacePosition);
          cameraSpacePosition.applyMatrix4(camera.matrixWorldInverse);
          marker.scale.multiplyScalar(visibilityScale * Math.max(0, -cameraSpacePosition.z) * projectionScale);
        }

        if (animatedScale.distanceToSquared(target) > SCALE_EPSILON_SQ) {
          animating = true;
        }
      });

      return animating;
    },

    select,

    clearHover() {
      if (selectedId === null) setHovered(null);
    },

    hover(raycaster: THREE.Raycaster) {
      if (!group.visible) {
        setHovered(null);
        return;
      }

      // Panel đang mở ⇒ badge đang ẩn dần. Bỏ qua hẳn thay vì gọi
      // `setHovered(null)`: nhả hover lúc này sẽ đẩy `onHoverTarget(null)` và
      // camera bay ngược về pose cũ ngay sau cú bấm.
      if (selectedId !== null) return;

      const id = hitTestId(raycaster);

      setHovered(id);
    },

    show(visible: boolean) {
      group.visible = visible;

      if (!visible) {
        setHovered(null);
      }
    },

    pick(raycaster: THREE.Raycaster) {
      if (!group.visible) return;
      const id = hitTestId(raycaster, true);
      if (id !== null) select(id);
    },
    authoringHit(raycaster: THREE.Raycaster) {
      if (!group.visible) return null;
      const hit = raycaster.intersectObjects([...markers.values()], false)[0];
      const id = hit?.object.userData.highlightId as number | undefined;
      if (id == null || !hit.object.parent) return null;
      return { id, object: hit.object.parent };
    },
    setConcealOnSelect(conceal: boolean) {
      concealOnSelect = conceal;
      refreshTargets();
    },

    subscribe(listener: (item: HeritageInteractiveHighlight | null) => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },

    hoveredId: () => hoveredId,

    selectedId: () => selectedId,

    dispose() {
      listeners.clear();
      clear();
      geometry.dispose();
      scene.remove(group);
    },
  };
}
