"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { LogoText } from "@/components/LogoText";
import HeritageCanvas from "@/features/tour/three/HeritageCanvas";
import ExploreTooltip from "@/features/tour/components/ExploreTooltip";
import MobileJoystick from "@/features/tour/components/MobileJoystick";
import type { TourEngine } from "@/features/tour/three/tour-engine";
import { tapestryTourVarsStyle } from "@/styles/theme/heritageTheme";
import type { HeritageSummary } from "@/types/heritage";
import shellStyles from "@/app/(tour)/content/[slug]/content-shell.module.css";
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
    const hasAuthoredCamera = engine.useGLBCameraForScene({ sequence: 0, sceneCount: 1 });
    if (!hasAuthoredCamera && heritage.slug === "Ẩm Thực Huế" && modelUrl?.endsWith("/AmThuc-Hue.glb")) {
      // The R2 model has no camera: enter its open central aisle instead of the exterior fit view.
      const pose = engine.getCameraPose();
      pose.position.set(0, 1.8, 7);
      pose.target.set(0, 1.8, 6);
      engine.restoreCameraPose(pose);
    }
    spawn.current = engine.getCameraPose();
    return engine.onContextLostChange((lost) => {
      // The engine stops its render loop on context loss; retry recreates it.
      if (lost) setContextLost(true);
    });
  }, [engine, heritage.slug, modelUrl]);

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
  const loading = !ready && !!modelUrl && !error && !contextLost;
  const loadedPercent = Math.floor(progress * 100);
  const showRealProgress = loadedPercent > 0 && progress < 0.99;
  const loadingLabel = progress >= 0.99
    ? "Đang xử lý không gian 3D…"
    : showRealProgress
      ? `Đang tải không gian 3D ${loadedPercent}%`
      : "Đang tải không gian 3D…";

  return (
    <main className={styles.viewer} style={tapestryTourVarsStyle} aria-label={`Metaverse — ${heritage.title}`}>
      {modelUrl && (
        <HeritageCanvas
          key={attempt}
          modelUrl={modelUrl}
          onReady={setEngine}
          onError={setError}
          onProgress={(value) => setProgress(value.ratio)}
        />
      )}
      {!loading && (
        <header className={styles.header}>
          <Link href="/" className={styles.button}>Về trang chủ</Link>
          <div><span className={styles.label}>Metaverse</span><h1>{heritage.title}</h1></div>
        </header>
      )}

      {loading ? (
        <div className={shellStyles.shell}>
          <div className={shellStyles.loadingStage}>
            <div className={`${shellStyles.splashWrap} ${styles.splashFallback}`}>
              {heritage.splash_image_url && (
                <img className={shellStyles.splash} src={heritage.splash_image_url} alt="" />
              )}
            </div>
            <LogoText className={shellStyles.sHeritageLogo} size={100} />
            <div className={shellStyles.pageGroup}>
              <section className={shellStyles.infoCard} aria-labelledby="metaverse-title">
                {heritage.region && <p className={shellStyles.region}>{heritage.region}</p>}
                <h1 className={shellStyles.title} id="metaverse-title">{heritage.title}</h1>
                {heritage.tagline && <p className={shellStyles.subtitle}>{heritage.tagline}</p>}
              </section>
              <div className={shellStyles.enterButtonGroup} role="status" aria-label={loadingLabel}>
                <div className={shellStyles.loadingBarMain}>
                  <span className={shellStyles.loadingBar} aria-hidden="true" />
                  <span
                    className={`${shellStyles.loadingBarFill} ${
                      progress >= 0.99 ? shellStyles.loadingBarFillReady : showRealProgress ? "" : shellStyles.loadingBarFillLoading
                    }`}
                    style={showRealProgress ? { width: `${Math.max(loadedPercent, 2)}%` } : undefined}
                    aria-hidden="true"
                  />
                  <span className={shellStyles.loadingBarText} aria-hidden="true">{loadingLabel}</span>
                </div>
              </div>
            </div>
          </div>
        </div>
      ) : !ready ? (
        <section className={styles.status} aria-live="polite">
          <h2>{error || contextLost ? "Không tải được không gian 3D" : "Không gian 3D đang được chuẩn bị"}</h2>
          {error ? (
            <p>{error === "WEBGL_UNSUPPORTED"
              ? "Trình duyệt chưa hỗ trợ WebGL. Hãy bật tăng tốc phần cứng hoặc dùng trình duyệt khác."
              : "Không đọc được mô hình. Hãy kiểm tra kết nối và quyền truy cập file 3D."}</p>
          ) : contextLost ? (
            <p>Kết nối đồ họa đã gián đoạn. Bạn có thể tải lại không gian.</p>
          ) : <p>Trải nghiệm sẽ mở khi mô hình sẵn sàng.</p>}
          {(error || contextLost) && <button className={styles.button} onClick={retry}>Thử lại</button>}
        </section>
      ) : null}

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
          {walking && <ExploreTooltip key={attempt} />}
          {walking && <MobileJoystick onChange={(x, y) => engine.setWalkStick(x, y)} onRelease={() => engine.releaseWalkStick()} />}
        </>
      )}
    </main>
  );
}
