"use client";

import { useEffect, useMemo, useState } from "react";
import { LogoText } from "@/components/LogoText";
import HeritageCanvas from "@/features/tour/three/HeritageCanvas";
import ExploreTooltip from "@/features/tour/components/ExploreTooltip";
import MobileJoystick from "@/features/tour/components/MobileJoystick";
import type { TourEngine } from "@/features/tour/three/tour-engine";
import { tapestryTourVarsStyle } from "@/styles/theme/heritageTheme";
import type { HeritagePayload } from "@/types/heritage";
import type { MetaverseArtifactHighlight } from "@/features/metaverse/food-artifacts";
import { resolveMetaverseSpawn } from "@/lib/metaverse-spawn";
import { metaverseInteractions } from "@/lib/metaverse-interactions";
import ArtifactDialog from "@/features/metaverse/ArtifactDialog";
import shellStyles from "@/app/(tour)/content/[slug]/content-shell.module.css";
import styles from "@/features/metaverse/metaverse.module.css";

export default function MetaverseViewer({
  payload, modelUrl,
}: {
  payload: HeritagePayload;
  modelUrl: string | null;
}) {
  const { heritage } = payload;
  const points = useMemo(() => metaverseInteractions(payload), [payload]);
  const [selected, setSelected] = useState<MetaverseArtifactHighlight | null>(null);
  const [engine, setEngine] = useState<TourEngine | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [progress, setProgress] = useState(0);
  const [attempt, setAttempt] = useState(0);
  const [contextLost, setContextLost] = useState(false);

  useEffect(() => {
    if (!engine) return;
    const walkSpawn = resolveMetaverseSpawn(heritage.metaverse_config);
    if (walkSpawn) {
      const pose = engine.getCameraPose();
      pose.position.set(...walkSpawn.position);
      pose.target.set(...walkSpawn.target);
      engine.restoreCameraPose(pose);
    } else {
      engine.useGLBCameraForScene({ sequence: 0, sceneCount: 1 });
    }
    return engine.onContextLostChange((lost) => {
      if (lost) setContextLost(true);
    });
  }, [engine, modelUrl, heritage.metaverse_config]);

  useEffect(() => {
    if (!engine) return;
    engine.setInteractiveHighlights(points);
    engine.setFloatingArtifacts(points);
    const unsubscribe = engine.onHighlightSelect((point) => {
      setSelected(points.find((item) => item.id === point?.id) ?? null);
    });
    return () => {
      unsubscribe();
      engine.setFloatingArtifacts([]);
      engine.setInteractiveHighlights([]);
    };
  }, [engine, points]);

  useEffect(() => {
    if (!engine || contextLost) return;
    engine.enterExplore("walk");
    return () => {
      const pose = engine.getCameraPose();
      engine.releaseWalkStick();
      engine.exitExplore();
      engine.restoreCameraPose(pose);
    };
  }, [engine, contextLost]);

  useEffect(() => {
    engine?.setWalkInputEnabled(!selected);
  }, [engine, selected]);

  const closeArtifact = () => {
    engine?.selectHighlight(null);
    setSelected(null);
  };

  const retry = () => {
    setEngine(null);
    setError(null);
    setProgress(0);
    setContextLost(false);
    setSelected(null);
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
          {selected && <ArtifactDialog
            key={selected.id}
            point={selected}
            engine={engine}
            sourceUrl={selected.source_url}
            onClose={closeArtifact}
          />}
          {!selected && points.length > 0 && <p className={styles.pickHint}>Bấm vào cổ vật để xem mô hình 3D và thông tin</p>}
          {!selected && <ExploreTooltip key={attempt} />}
          {!selected && <MobileJoystick onChange={(x, y) => engine.setWalkStick(x, y)} onRelease={() => engine.releaseWalkStick()} />}
        </>
      )}
    </main>
  );
}
