import * as THREE from "three";
import type { HeritageWater } from "@/types/heritage";

/** Small repeating normal map; no network assets or reflection render passes. */
function rippleNormals() {
  const size = 64;
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size * Math.PI * 2;
      const v = y / size * Math.PI * 2;
      const normal = new THREE.Vector3(
        0.35 * Math.cos(u + 2 * v) + 0.15 * Math.cos(3 * u - v),
        0.25 * Math.cos(u + 2 * v) - 0.2 * Math.cos(3 * u - v),
        1,
      ).normalize();
      const index = (y * size + x) * 4;
      data[index] = Math.round((normal.x * 0.5 + 0.5) * 255);
      data[index + 1] = Math.round((normal.y * 0.5 + 0.5) * 255);
      data[index + 2] = Math.round((normal.z * 0.5 + 0.5) * 255);
      data[index + 3] = 255;
    }
  }
  const texture = new THREE.DataTexture(data, size, size);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.magFilter = texture.minFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

interface FftWaterInstance {
  mesh: THREE.Object3D;
  place: (next: HeritageWater) => void;
  update: (time: number) => void;
  dispose: () => void;
}

/** Water lives in world coordinates and is independent of the loaded GLB. */
export function createWater(scene: THREE.Scene, options: {
  renderer?: THREE.WebGLRenderer | null;
  linearFloat?: boolean; onChange?: () => void; onError?: (error: unknown) => void;
} = {}) {
  let mesh: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshPhysicalMaterial> | null = null;
  let fft: FftWaterInstance | null = null;
  let fftModule: Promise<typeof import("./fft-water")> | null = null;
  let directedModule: Promise<typeof import("./directed-ocean/directed-ocean-water")> | null = null;
  let signature = "", token = 0, time = 0, rate = 24;
  let disposed = false;
  let elapsed = 0;

  function clearBasic() {
    if (!mesh) return;
    scene.remove(mesh);
    mesh.geometry.dispose();
    mesh.material.normalMap?.dispose();
    mesh.material.dispose();
    mesh = null;
    elapsed = 0;
  }

  function clearFft() {
    if (fft) { scene.remove(fft.mesh); fft.dispose(); fft = null; }
    signature = "";
  }

  return {
    apply(config: HeritageWater | null | undefined) {
      const version = ++token;
      if (disposed) return;
      if (!config) { clearBasic(); clearFft(); return; }
      if (config.effect === "fft") {
        clearBasic();
        const next = JSON.stringify([config.waves, config.foam, config.unitScale, config.seaState, config.quality]);
        if (fft && signature === next) { fft.place(config); return; }
        clearFft();
        const snapshot = structuredClone(config);
        const renderer = options.renderer;
        const useDirectedGpu = Boolean(
          renderer &&
          renderer.capabilities.isWebGL2 &&
          renderer.extensions.has("EXT_color_buffer_float"),
        );
        if (useDirectedGpu && renderer) {
          directedModule ??= import("./directed-ocean/directed-ocean-water");
          return directedModule.then(({ createDirectedOceanWater }) => {
            if (disposed || version !== token) return;
            fft = createDirectedOceanWater(snapshot, renderer);
            fft.update(time);
            signature = next;
            rate = snapshot.quality === "economy" ? 30 : 60;
            scene.add(fft.mesh);
            options.onChange?.();
          }).catch((error: unknown) => {
            directedModule = null;
            if (!disposed && version === token) options.onError?.(error);
          });
        }
        fftModule ??= import("./fft-water");
        return fftModule.then(({ createFftWater }) => {
          if (disposed || version !== token) return;
          fft = createFftWater(snapshot, options.linearFloat ?? true);
          fft.update(time);
          signature = next;
          // Render interpolation more often than FFT: same budgets as Water Lab.
          rate = snapshot.quality === "economy" ? 30 : 45;
          scene.add(fft.mesh);
          options.onChange?.();
        }).catch((error: unknown) => {
          fftModule = null;
          if (!disposed && version === token) options.onError?.(error);
        });
      }
      clearFft();
      rate = 24;
      if (!mesh) {
        mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshPhysicalMaterial({
          color: config.color ?? "#397f89",
          roughness: 0.28,
          metalness: 0.15,
          clearcoat: 1,
          clearcoatRoughness: 0.2,
          normalMap: rippleNormals(),
          normalScale: new THREE.Vector2(0.4, 0.4),
          side: THREE.DoubleSide,
        }));
        mesh.name = "scene-water";
        mesh.rotation.x = -Math.PI / 2;
        scene.add(mesh);
      }
      mesh.position.set(...config.position);
      mesh.scale.set(config.size[0], config.size[1], 1);
      mesh.material.color.set(config.color ?? "#397f89");
      mesh.material.normalMap!.repeat.set(config.size[0] / 20, config.size[1] / 20);
    },
    update(delta: number) {
      if ((!mesh && !fft) || !Number.isFinite(delta) || delta <= 0 ||
          (typeof document !== "undefined" && document.hidden) ||
          (typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches)) return false;
      elapsed += Math.min(delta, 0.1);
      if (fft) {
        time += Math.min(delta, 0.1);
        if (elapsed + 1e-8 < 1 / rate) return false;
        elapsed = Math.max(0, elapsed - Math.floor((elapsed + 1e-8) * rate) / rate);
        fft.update(time);
        return true;
      }
      if (elapsed < 1 / rate) return false;
      time += elapsed;
      const texture = mesh!.material.normalMap!;
      texture.offset.x = (texture.offset.x + elapsed * 0.025) % 1;
      texture.offset.y = (texture.offset.y + elapsed * 0.012) % 1;
      elapsed = 0;
      return true;
    },
    dispose() { disposed = true; token++; clearBasic(); clearFft(); },
  };
}
