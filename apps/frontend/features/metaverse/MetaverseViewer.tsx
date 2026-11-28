"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import HeritageCanvas from "@/features/tour/three/HeritageCanvas";
import MobileJoystick from "@/features/tour/components/MobileJoystick";
import type { TourEngine } from "@/features/tour/three/tour-engine";
import type { HeritageSummary } from "@/types/heritage";
import styles from "@/features/metaverse/metaverse.module.css";

export default function MetaverseViewer({
  heritage, modelUrl,
}: {
  heritage: HeritageSummary;
  modelUrl: string | null;
}) {
  const [engine, setEngine] = useState<TourEngine | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [progress, setProgress] = useState(0);
  const [attempt, setAttempt] = useState(0);
  const [walking, setWalking] = useState(true);
  const [contextLost, setContextLost] = useState(false);
  const spawn = useRef<ReturnType<TourEngine["getCameraPose"]> | null>(null);

  useEffect(() => {
    if (!engine) return;
    engine.useGLBCameraForScene({ sequence: 0, sceneCount: 1 });
    spawn.current = engine.getCameraPose();
    return engine.onContextLostChange((lost) => {
      // The engine stops its render loop on context loss; retry recreates it.
      if (lost) setContextLost(true);
    });
  }, [engine]);

  useEffect(() => {
    if (!engine || !walking || contextLost) return;
    engine.enterExplore("walk");
    return () => {
      const pose = engine.getCameraPose();
      engine.releaseWalkStick();
      engine.exitExplore();
      engine.restoreCameraPose(pose);
    };
  }, [engine, walking, contextLost]);

  const retry = () => {
    setEngine(null);
    setError(null);
    setProgress(0);
    setContextLost(false);
    setAttempt((value) => value + 1);
  };

  const unavailable = !modelUrl || error || contextLost;
  const ready = !!engine && !unavailable;

  return (
    <main className={styles.viewer} aria-label={`Metaverse — ${heritage.title}`}>
      {modelUrl && (
        <HeritageCanvas
          key={attempt}
          modelUrl={modelUrl}
          onReady={setEngine}
          onError={setError}
          onProgress={(value) => setProgress(value.ratio)}
        />
      )}
      <header className={styles.header}>
        <Link href="/" className={styles.button}>Về trang chủ</Link>
        <div><span className={styles.label}>Metaverse</span><h1>{heritage.title}</h1></div>
      </header>

      {!ready && (
        <section className={styles.status} aria-live="polite">
          <h2>{error || contextLost ? "Không tải được không gian 3D" : modelUrl ? "Đang mở không gian 3D" : "Không gian 3D đang được chuẩn bị"}</h2>
          {error ? (
            <p>{error === "WEBGL_UNSUPPORTED"
              ? "Trình duyệt chưa hỗ trợ WebGL. Hãy bật tăng tốc phần cứng hoặc dùng trình duyệt khác."
              : "Không đọc được mô hình. Hãy kiểm tra kết nối và quyền truy cập file 3D."}</p>
          ) : contextLost ? (
            <p>Kết nối đồ họa đã gián đoạn. Bạn có thể tải lại không gian.</p>
          ) : modelUrl ? (
            <>
              <progress aria-label="Tiến độ tải không gian 3D" max={1} value={progress > 0 ? progress : undefined} />
              <p>{progress > 0 ? `Đã tải ${Math.floor(progress * 100)}%` : "Đang tải và xử lý mô hình…"}</p>
            </>
          ) : <p>Trải nghiệm sẽ mở khi mô hình sẵn sàng.</p>}
          {(error || contextLost) && <button className={styles.button} onClick={retry}>Thử lại</button>}
        </section>
      )}

      {ready && (
        <>
          <div className={styles.controls} aria-label="Điều khiển tham quan">
            <button className={styles.button} onClick={() => {
              engine.resetExplore();
              if (spawn.current) engine.restoreCameraPose(spawn.current);
            }}>Về điểm xuất phát</button>
            <button className={styles.button} aria-pressed={!walking} onClick={() => setWalking((value) => !value)}>
              {walking ? "Tạm dừng di chuyển" : "Tiếp tục di chuyển"}
            </button>
          </div>
          <p className={styles.hint}>{walking ? "W / A / S / D để di chuyển · Giữ và kéo chuột để điều hướng" : "Đã tạm dừng di chuyển"}</p>
          {walking && <MobileJoystick onChange={(x, y) => engine.setWalkStick(x, y)} onRelease={() => engine.releaseWalkStick()} />}
        </>
      )}
    </main>
  );
}
