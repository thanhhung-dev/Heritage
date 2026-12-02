"use client";

import Link from "next/link";
import dynamic from "next/dynamic";
import type { ReactNode } from "react";
import { Suspense, useEffect, useState } from "react";
import { useParams, usePathname, useRouter, useSearchParams } from "next/navigation";

import { HeritageTourProvider } from "@/context/heritage-tour";
import ContentLoading from "@/components/Loading/ContentLoading";
import SceneSurface from "@/features/tour/SceneSurface";
import HeritageCanvas from "@/features/tour/three/HeritageCanvas";
import type { TourEngine } from "@/features/tour/three/tour-engine";
import { TEST_TOUR } from "@/features/tour/tour-data";
import { adminApi } from '@/features/admin/api';
import type { TourContent } from '@/lib/heritage';
import { ApiError } from "@/config/api";
import { fetchTourContent, resolveSceneByKey, sceneKeys, type TourPlayback } from "@/lib/heritage";
import { isInteractivePath } from "@/lib/tour-routes";
import { resolveContentExperience } from "@/lib/content-experience";
import type { HeritagePayload } from "@/types/heritage";
import editorStyles from "@/features/tour/dev/scene-editor.module.css";
import styles from "./content-shell.module.css";

const TourChatWidget = dynamic(
  () => import("@/features/chat/TourChatWidget").then((module) => module.TourChatWidget),
  { ssr: false, loading: () => null },
);

const MetaverseViewer = dynamic(() => import("@/features/metaverse/MetaverseViewer"), {
  ssr: false,
  loading: () => <ContentLoading label="Đang mở không gian 3D…" />,
});

type TourState = {
  /** `null` = payload thật chưa về (đang tải hoặc lỗi). Không còn payload demo. */
  payload: HeritagePayload | null;
  error: string | null;
  /** Audio + timing theo scene, lấy từ `GET /api/heritages/{slug}/tour`. */
  playback?: Record<string, TourPlayback>;
  modelUrl: string | null;
};

const NOT_FOUND_MESSAGE =
  "Không tìm thấy tour cho địa điểm này. Có thể địa điểm chưa được xuất bản.";

/**
 * Fullscreen 3D tour layout (`/content/{slug}/...`).
 *
 * The tour renders from the single-load payload of
 * `GET /api/heritages/{slug}/tour` — scenes, narration and the model URL all come
 * from the database, so the page never shows invented content. While the request
 * is in flight the splash frame is rendered with the Start button's loading bar
 * (no separate "loading" screen); only a real failure shows a message.
 * Navigating between `/s0..sN` never refetches.
 */
export default function HeritageContentLayout({ children }: { children: ReactNode }) {
  const { slug } = useParams<{ slug: string }>();
  return <Suspense fallback={null}><HeritageContentWorkspace key={slug}>{children}</HeritageContentWorkspace></Suspense>;
}

function HeritageContentWorkspace({ children }: { children: ReactNode }) {
  const params = useParams<{ slug: string; sceneKey?: string }>();
  const router = useRouter();
  const pathname = usePathname();
  const search = useSearchParams();
  const editingScene = process.env.NODE_ENV === "development" && search.get("dev") === "scene" && !!params.sceneKey;
  const slug = params.slug;
  const [previewScene] = useState(() => search.get("adminPreviewScene"));
  // `/content/{slug}/{sceneKey}/int` ⇒ đang ở chế độ điểm tương tác. Layout là nơi
  // biết URL, nên nó quyết định; `HeritageViewer` và `useTourPlayer` chỉ tiêu thụ
  // cờ này, không tự đoán lại từ pathname.
  const interactiveRoute = isInteractivePath(pathname);
  const fixture = slug === "tapestry-test" ? TEST_TOUR : null;
  const [engine, setEngine] = useState<TourEngine | null>(null);
  useEffect(() => {
    if (!previewScene) return;
    const receive = (event: MessageEvent) => {
      if (event.origin !== window.location.origin || event.source !== window.parent ||
          event.data?.type !== 'heritage-admin:camera-request' || event.data.sceneId !== previewScene) return;
      const pose = engine?.getCameraPose();
      window.parent.postMessage({ type:'heritage-admin:camera-response', requestId:event.data.requestId,
        sceneId:previewScene, pose:pose ? { position:{x:pose.position.x,y:pose.position.y,z:pose.position.z},
          target:{x:pose.target.x,y:pose.target.y,z:pose.target.z},fov:pose.fov } : null },window.location.origin);
    };
    window.addEventListener('message',receive);
    return () => window.removeEventListener('message',receive);
  },[engine,previewScene]);

  const [modelError, setModelError] = useState<string | null>(null);
  /** 0..1 — tiến độ tải GLB, đẩy lên trang splash để thanh loading chạy theo % thật. */
  const [modelProgress, setModelProgress] = useState(0);

  const [state, setState] = useState<TourState>({
    payload: fixture?.payload ?? null,
    error: null,
    playback: fixture?.playback,
    modelUrl: fixture?.modelUrl ?? null,
  });

  const payload = fixture?.payload ?? state.payload;

  // Scene lấy từ DB (`GET /api/heritages/{slug}/tour`) nên KHÔNG phụ thuộc model 3D:
  // model có thể chưa có trên R2 mà nội dung scene vẫn phải mở được. Chỉ chặn khi
  // payload thật đã về và sceneKey không tồn tại (deep-link sai).
  const sceneKeyValid =
    !params.sceneKey ||
    !payload ||
    sceneKeys(payload).includes(params.sceneKey);

  useEffect(() => {
    if (!payload) return;
    const heritage = payload.heritage;
    const activeScene = params.sceneKey
      ? resolveSceneByKey(payload, params.sceneKey)
      : null;
    const heritageLabel = heritage.title || slug;
    const nextTitle = activeScene?.title
      ? `${activeScene.title} · ${heritageLabel} · Heritage`
      : heritage.tagline
        ? `${heritageLabel} — ${heritage.tagline} · Heritage`
        : `${heritageLabel} · Heritage`;
    const nextDescription =
      activeScene?.description || heritage.tagline || heritage.description || "";

    const prevTitle = document.title;
    document.title = nextTitle;

    const meta = document.querySelector<HTMLMetaElement>(
      'meta[name="description"]',
    );
    const prevDescription = meta?.getAttribute("content") ?? null;
    if (meta && nextDescription) {
      meta.setAttribute("content", nextDescription);
    }

    return () => {
      document.title = prevTitle;
      if (meta && prevDescription !== null) {
        meta.setAttribute("content", prevDescription);
      }
    };
  }, [payload, params.sceneKey, slug]);

  useEffect(() => {
    if (params.sceneKey && !sceneKeyValid) {
      router.replace(`/content/${slug}`);
    }
  }, [params.sceneKey, sceneKeyValid, router, slug]);

  useEffect(() => {
    if (fixture) return;
    let cancelled = false;

    const load = previewScene && /^[1-9]\d*$/.test(previewScene)
      ? adminApi<TourContent>(`/scenes/${previewScene}/preview`)
      : fetchTourContent(slug);
    load
      .then((tour) => {
        if (cancelled) return;
        const next = tour?.payload;
        if (!next) {
          setState({ payload: null, error: NOT_FOUND_MESSAGE, modelUrl: null });
          return;
        }
        const experience = resolveContentExperience(tour);
        if (experience.kind === "empty") {
          setState({ payload: null, error: "Nội dung tham quan đang được chuẩn bị.", modelUrl: null });
          return;
        }
        setState({
          payload: next,
          error: null,
          playback: tour.playback,
          modelUrl: experience.modelUrl,
        });
      })
      .catch((err) => {
        if (cancelled) return;
        // 404 = slug không tồn tại/chưa xuất bản: thông báo gọn, không phơi chuỗi
        // lỗi HTTP thô của apiClient.
        const notFound = err instanceof ApiError && err.status === 404;
        setState({
          payload: null,
          error: notFound
            ? NOT_FOUND_MESSAGE
            : err instanceof Error && err.message
              ? `Không tải được tour: ${err.message}`
              : "Không tải được tour từ backend.",
          modelUrl: null,
        });
      });

    return () => {
      cancelled = true;
    };
  }, [slug, fixture, previewScene]);

  if (!payload) {
    // Lỗi thật (404 / backend chết) mới được phép có màn riêng.
    if (state.error) {
      return (
        <div className={styles.shell}>
          <div className={styles.statusScreen} role="status" aria-live="polite">
            <p className={styles.statusTitle}>Không mở được tour</p>
            <p className={styles.statusHint}>{state.error}</p>
            <Link className={styles.statusLink} href="/">
              Về trang chủ
            </Link>
          </div>
        </div>
      );
    }

    return (
      <div className={styles.shell}>
        <ContentLoading
          className={styles.initialLoader}
          label="Loading heritage tour…"
        />
      </div>
    );
  }

  if (payload.heritage.experience_type === "metaverse") {
    return <MetaverseViewer payload={payload} modelUrl={state.modelUrl} />;
  }

  return (
    <div className={styles.shell}>
      <HeritageTourProvider
        payload={payload}
        heritageSlug={slug}
        currentSceneKey={params.sceneKey ?? "s0"}
        error={state.error}
        engine={engine}
        modelError={modelError}
        modelProgress={modelProgress}
        hasModel={Boolean(fixture?.modelUrl ?? state.modelUrl)}
        interactiveRoute={interactiveRoute}
        playback={fixture?.playback ?? state.playback}
      >
        <HeritageCanvas
          viewportClassName={editingScene ? editorStyles.canvasViewport : undefined}
          onReady={setEngine}
          onError={setModelError}
          onProgress={(progress) => setModelProgress(progress.ratio)}
          // `null` (không phải `undefined`) để báo rõ "chưa có model": HeritageCanvas
          // chỉ dựng engine khi có URL, còn không thì hiện ảnh splash làm nền.
          modelUrl={fixture?.modelUrl ?? state.modelUrl ?? null}
          fallbackImageUrl={payload.heritage.splash_image_url}
        />
        {params.sceneKey && !editingScene ? <div className={styles.cornerShadow} aria-hidden="true" /> : null}
        {params.sceneKey ? <SceneSurface interactiveRoute={interactiveRoute} editingScene={editingScene} /> : null}
        {params.sceneKey ? <TourChatWidget /> : null}
        {children}
      </HeritageTourProvider>
    </div>
  );
}
