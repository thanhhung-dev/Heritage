"use client";

import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import type { TourEngine } from "@/features/tour/three/tour-engine";
import type { HeritageInteractiveHighlight } from "@/types/heritage";
import { createArtifactFloat } from "@/features/metaverse/artifact-motion";
import styles from "@/features/metaverse/artifact-model-viewer.module.css";

type ViewerActions = { zoom: (scale: number) => void; reset: () => void; setAutoRotate: (enabled: boolean) => void };

export default function ArtifactModelViewer({ engine, highlight }: {
  engine: TourEngine;
  highlight: HeritageInteractiveHighlight;
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  const actions = useRef<ViewerActions | null>(null);
  const [autoRotate, setAutoRotate] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const model = engine.getArtifactPreview(highlight);
    if (!model) {
      setError("Chưa có mô hình 3D riêng cho hiện vật này.");
      return;
    }
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    } catch {
      setError("Không mở được khung 3D. Hãy đóng và thử lại.");
      return;
    }
    setError(null);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    const canvas = renderer.domElement;
    canvas.tabIndex = 0;
    canvas.setAttribute("aria-label", `Mô hình 3D: ${highlight.popup_title || "Cổ vật"}. Dùng phím mũi tên để xoay, cộng/trừ để phóng to hoặc thu nhỏ.`);
    host.appendChild(canvas);

    const scene = new THREE.Scene();
    scene.add(model, new THREE.HemisphereLight(0xffffff, 0x8e8270, 2.5));
    const key = new THREE.DirectionalLight(0xfff2dc, 3);
    key.position.set(3, 4, 5);
    const fill = new THREE.DirectionalLight(0xd9e8ff, 1.5);
    fill.position.set(-4, 1, -2);
    scene.add(key, fill);
    const camera = new THREE.PerspectiveCamera(35, 1, 0.01, 100);
    camera.layers.enableAll();
    const controls = new OrbitControls(camera, canvas);
    controls.enablePan = false;
    controls.minDistance = 1.15;
    controls.maxDistance = 20;
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const floating = createArtifactFloat();
    const baseY = model.position.y;
    // A single loop drives floating and optional rotation; hidden tabs pause both.
    let frame = 0;
    let rotating = false;
    let lastFrame = 0;
    let contextLost = false;
    const render = () => {
      if (frame || contextLost || document.hidden) return;
      frame = requestAnimationFrame((now) => {
        frame = 0;
        const delta = lastFrame ? Math.min((now - lastFrame) / 1000, 0.1) : 0;
        lastFrame = now;
        model.position.y = baseY + floating.step(delta, reducedMotion.matches);
        if (rotating) controls.update(delta);
        renderer.render(scene, camera);
        if (rotating || !reducedMotion.matches) render();
      });
    };
    const reset = () => {
      const vertical = THREE.MathUtils.degToRad(camera.fov);
      const horizontal = 2 * Math.atan(Math.tan(vertical / 2) * camera.aspect);
      const distance = 1.15 / Math.sin(Math.min(vertical, horizontal) / 2);
      camera.position.set(0, 0.2, 1).normalize().multiplyScalar(Math.min(distance, controls.maxDistance));
      controls.target.set(0, 0, 0);
      controls.update();
      render();
    };
    const zoom = (scale: number) => {
      const offset = camera.position.clone().sub(controls.target);
      const distance = THREE.MathUtils.clamp(offset.length() * scale, controls.minDistance, controls.maxDistance);
      camera.position.copy(controls.target).add(offset.setLength(distance));
      controls.update();
      render();
    };
    const keyDown = (event: KeyboardEvent) => {
      const step = Math.PI / 18;
      const spherical = new THREE.Spherical().setFromVector3(camera.position.clone().sub(controls.target));
      switch (event.key) {
        case "ArrowLeft": spherical.theta -= step; break;
        case "ArrowRight": spherical.theta += step; break;
        case "ArrowUp": spherical.phi -= step; break;
        case "ArrowDown": spherical.phi += step; break;
        case "+": case "=": event.preventDefault(); zoom(0.8); return;
        case "-": event.preventDefault(); zoom(1.25); return;
        case "Home": event.preventDefault(); reset(); return;
        default: return;
      }
      event.preventDefault();
      spherical.makeSafe();
      camera.position.copy(controls.target).add(new THREE.Vector3().setFromSpherical(spherical));
      controls.update();
      render();
    };
    let previousAspect = 0;
    const resize = () => {
      if (host.clientWidth === 0 || host.clientHeight === 0) return;
      camera.aspect = host.clientWidth / host.clientHeight;
      camera.updateProjectionMatrix();
      renderer.setSize(host.clientWidth, host.clientHeight);
      // Preserve the visitor's zoom; refit only the initial view.
      if (previousAspect === 0) reset();
      previousAspect = camera.aspect;
      render();
    };
    const setAutoRotate = (enabled: boolean) => {
      rotating = enabled;
      controls.autoRotate = enabled;
      controls.autoRotateSpeed = 1;
      lastFrame = 0;
      render();
    };
    const visibility = () => {
      lastFrame = 0;
      if (document.hidden && frame) { cancelAnimationFrame(frame); frame = 0; }
      if (!document.hidden) render();
    };
    const lost = (event: Event) => {
      event.preventDefault();
      contextLost = true;
      if (frame) cancelAnimationFrame(frame);
      frame = 0;
      setError("Khung 3D đã gián đoạn. Hãy đóng thông tin và mở lại cổ vật.");
    };
    controls.addEventListener("change", render);
    canvas.addEventListener("keydown", keyDown);
    canvas.addEventListener("webglcontextlost", lost);
    const observer = new ResizeObserver(resize);
    observer.observe(host);
    resize();
    document.addEventListener("visibilitychange", visibility);
    reducedMotion.addEventListener("change", visibility);
    actions.current = { zoom, reset, setAutoRotate };
    return () => {
      actions.current = null;
      observer.disconnect();
      document.removeEventListener("visibilitychange", visibility);
      reducedMotion.removeEventListener("change", visibility);
      controls.removeEventListener("change", render);
      canvas.removeEventListener("keydown", keyDown);
      canvas.removeEventListener("webglcontextlost", lost);
      controls.dispose();
      if (frame) cancelAnimationFrame(frame);
      scene.clear();
      // Assets are shared with the main scene; free only this viewer's GPU context.
      renderer.dispose();
      renderer.forceContextLoss();
      canvas.remove();
    };
  }, [engine, highlight]);

  return (
    <section className={styles.viewer} aria-label="Xem riêng cổ vật trong 3D">

      <div ref={hostRef} className={styles.canvasHost} hidden={!!error} />
      {error ? <p className={styles.error} role="status">{error}</p> : <>
        <div className={styles.toolbar}>
          <button type="button" onClick={() => hostRef.current?.querySelector("canvas")?.focus()} aria-label="Kéo để xoay cổ vật">⤢ <span>Kéo để xoay</span></button>
          <button type="button" aria-pressed={autoRotate} onClick={() => {
            const next = !autoRotate;
            setAutoRotate(next);
            actions.current?.setAutoRotate(next);
          }}>↻ <span>Tự động xoay</span> <u>{autoRotate ? "Bật" : "Tắt"}</u></button>
          <button type="button" aria-label="Phóng to cổ vật" onClick={() => actions.current?.zoom(0.8)}>+</button>
          <button type="button" aria-label="Thu nhỏ cổ vật" onClick={() => actions.current?.zoom(1.25)}>−</button>
          <button type="button" onClick={() => actions.current?.reset()}>Đặt lại góc nhìn</button>
        </div>
        <p className={styles.hint}>Kéo để xoay · Cuộn hoặc chụm hai ngón để thu phóng</p>
      </>}
    </section>
  );
}
