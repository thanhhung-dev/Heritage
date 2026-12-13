"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useHeritageTour } from "@/context/heritage-tour";
import { parseExploreArea } from "../three/explore-area";
import { resolveWorldFiles } from "../three/world-model";
import type { ExploreMode } from "../three/explore-controller";
import type { TourEngine } from "../three/tour-engine";
import { resolveSceneWater } from "@/lib/scene-water";
import { dragonBreathEnabled } from "../three/dragon-breath";
import { hanRiverBridgeMode } from "../three/han-river-bridge-motion";
import { raceHighlights } from "../three/han-river-boat-race";
import { useNarration } from "./useNarration";
import { useCaptions } from "./useCaptions";
import { useTourAudio } from "./useTourAudio";

export function useTourPlayer({ narrationUrl = null, captionsUrl = null, interactiveRoute = false, allowLookAround = false }: {
  narrationUrl?: string | null;
  captionsUrl?: string | null;
  /** Cùng điều kiện hiện gợi ý Drag to Look Around; Pause không tự mở khóa. */
  allowLookAround?: boolean;
  interactiveRoute?: boolean;
} = {}) {
  const { engine, hasModel, payload, currentSceneKey, currentScene, scenePlayback,
    selectedHighlight, setSelectedHighlight, reportNarration, reportSceneReadiness } = useHeritageTour();
  const interactive = scenePlayback ? currentScene?.interactive[0] ?? null : null;
  const [isMuted, setIsMuted] = useState(false);
  const { playTransition, stopTransition, playExploreReveal, stopExploreReveal } = useTourAudio(
    (currentScene?.use_ambient_audio_alt ? payload.heritage.ambient_audio_alt_url : payload.heritage.ambient_audio_url) ?? null,
    payload.heritage.transition_sfx_url ?? null,
    isMuted,
  );
  const [readyScene, setReadyScene] = useState<{
    key: string;
    engine: TourEngine | null;
    playback: typeof scenePlayback;
  } | null>(null);
  const isSceneTransitioning = readyScene?.key !== currentSceneKey
    || readyScene.engine !== engine || readyScene.playback !== scenePlayback;
  const [ccOn, setCcOn] = useState(true);
  const [sceneError, setSceneError] = useState<string | null>(null);
  useEffect(() => {
    reportSceneReadiness(currentSceneKey, !!currentScene && (!hasModel || !isSceneTransitioning), sceneError);
    return () => reportSceneReadiness(currentSceneKey, false, null);
  }, [currentSceneKey, currentScene, hasModel, isSceneTransitioning, sceneError, reportSceneReadiness]);
  const [zoomed, setZoomed] = useState(false);
  const highlightEntry = useRef<ReturnType<TourEngine["getCameraPose"]> | null>(null);
  const previewClock = useRef(false);
  const [previewSceneId] = useState(() => typeof window === 'undefined' ? null : new URLSearchParams(window.location.search).get('adminPreviewScene'));
  const timelineSceneKey = useRef<string | null>(null);
  const cameraEntry = useRef<{
    engine: TourEngine;
    sceneKey: string;
    initial: boolean;
  } | null>(null);
  /**
   * Engine đã thực sự vào explore chưa. Cần cờ này vì `exploreMode` là giá trị
   * suy ra (có thể đổi vì lý do khác), còn `enterExplore` phải chạy ĐÚNG MỘT LẦN
   * cho mỗi lần vào — gọi lại sẽ chụp đè pose "camera cũ" mà nút Reset cần.
   */
  const exploreActive = useRef(false);
  /** Engine mà `exploreActive` đang nói tới — engine mới thì phải vào lại từ đầu. */
  const exploreEngine = useRef<TourEngine | null>(null);
  const narration = useNarration(narrationUrl ?? scenePlayback?.narrationUrl ?? null, isMuted);
  useEffect(() => {
    reportNarration(currentSceneKey, narration.narrationStatus);
  }, [currentSceneKey, narration.narrationStatus, reportNarration]);
  const fallbackCaptionsVtt = useMemo(() => {
    const clips = currentScene?.voice_clips ?? [];
    const sorted = [...clips].sort((a, b) => a.sort_order - b.sort_order);
    const narrationClip = sorted.find((clip) => clip.audio_url);
    const hasCues = (value?: string | null) => Boolean(value && value.includes("-->"));
    if (narrationClip && hasCues(narrationClip.captions_vtt)) return narrationClip.captions_vtt ?? null;
    return sorted.find((clip) => hasCues(clip.captions_vtt))?.captions_vtt ?? null;
  }, [currentScene]);
  const captions = useCaptions(
    captionsUrl ?? scenePlayback?.captionsUrl ?? null,
    narration.currentTime,
    ccOn,
    scenePlayback?.captionsVtt ?? fallbackCaptionsVtt,
  );
  const { pause, seek, getNarrationAudio } = narration;

  useEffect(() => {
    engine?.setDragonBreath(!!currentScene && dragonBreathEnabled(
      payload.heritage.slug, currentSceneKey, !!currentScene.use_interior_model,
    ));
    return () => engine?.setDragonBreath(false);
  }, [engine, payload.heritage.slug, currentSceneKey, currentScene]);

  useEffect(() => {
    const mode = hanRiverBridgeMode(payload.heritage.slug, currentSceneKey, payload.scenes);
    engine?.setHanRiverBridgeScene(mode, getNarrationAudio);
    return () => engine?.setHanRiverBridgeScene("off");
  }, [engine, payload.heritage.slug, currentSceneKey, payload.scenes, getNarrationAudio]);

  useEffect(() => {
    engine?.setFireworksVolume(isMuted ? 0 : narration.isPlaying ? 0.09 : 0.18);
  }, [engine, isMuted, narration.isPlaying]);

  /**
   * OBB giới hạn vùng đi bộ. Ưu tiên dữ liệu của chính điểm tương tác (backend trả
   * cột JSONB, bản fixture trả object đã tách), rồi mới tới bản sao trong
   * `playback` — hai nguồn này bằng nhau ở fixture hiện tại nhưng API có thể chỉ có
   * một trong hai.
   *
   * Khai báo TRƯỚC các effect: effect đổi cảnh liệt kê nó trong mảng phụ thuộc, mà
   * mảng đó được đọc ngay tại chỗ gọi `useEffect` nên không thể đứng sau.
   */
  const exploreArea = useMemo(
    () => parseExploreArea(interactive?.explore_area) ?? scenePlayback?.exploreArea ?? null,
    [interactive, scenePlayback],
  );
  useEffect(() => {
    if (!engine || isSceneTransitioning) return;
    const fallback = engine.defaultWorldUrl();
    const interior = payload.heritage.interior_model_url;
    const scenes = payload.overview ? [payload.overview, ...payload.scenes] : payload.scenes;
    const uniqueUrls: string[] = [];
    for (const scene of scenes) {
      if (scene.use_interior_model) continue;
      const files = resolveWorldFiles(scene, fallback, interior);
      for (const url of [files.preview, files.full]) {
        if (url && url !== fallback && !uniqueUrls.includes(url)) {
          uniqueUrls.push(url);
        }
      }
    }
    if (uniqueUrls.length === 0) return;

    let cancelled = false;
    let timerId: number | undefined;
    let idleId: number | undefined;
    const scheduleIdle = (work: () => void) => {
      if (typeof window === "undefined") return;
      if (typeof window.requestIdleCallback === "function") {
        idleId = window.requestIdleCallback(work, { timeout: 1500 });
      } else {
        timerId = globalThis.setTimeout(work, 600) as unknown as number;
      }
    };

    scheduleIdle(() => {
      void (async () => {
        for (const url of uniqueUrls) {
          if (cancelled) break;
          await engine.preloadWorld(url);
        }
      })();
    });

    return () => {
      cancelled = true;
      if (idleId !== undefined && typeof window !== "undefined" && typeof window.cancelIdleCallback === "function") {
        window.cancelIdleCallback(idleId);
      }
      if (timerId !== undefined) {
        globalThis.clearTimeout(timerId);
      }
    };
  }, [engine, payload, isSceneTransitioning]);


  useEffect(() => {
    pause();
    previewClock.current=false;
    seek(0);
    stopTransition();
    setReadyScene(null);
    // Trước khi đổi cảnh: chốt pose người dùng đang thấy (có thể đang dí gần một
    // badge) để cảnh mới bay tiếp từ đó, không nhảy về preset cũ.
    engine?.releaseHighlightDolly();
    engine?.exitExplore();
    timelineSceneKey.current = null;
    engine?.setPlaybackTime(0, false);
    let cancelled = false;
    let transitionTimer: number | undefined;
    const waitForArrival = (cameraDuration = 0, withSfx = false) => {
      const sfx = withSfx ? playTransition() : Promise.resolve();
      const arrival =
        cameraDuration > 0
          ? new Promise<void>((resolve) => {
              transitionTimer = window.setTimeout(resolve, cameraDuration * 1000);
            })
          : Promise.resolve();
      void Promise.all([arrival, sfx]).then(() => {
        if (!cancelled) setReadyScene({ key: currentSceneKey, engine, playback: scenePlayback });
      });
    };
    setSceneError(null);
    // Bay từ góc hiện tại tới góc mở đầu; chỉ instant_move mới đặt ngay.
    // Metadata audio đến sau sẽ bật timeline mà không hủy chuyến bay này.
    if (scenePlayback && currentScene) {
      // Timeline và path của cảnh TRƯỚC phải tắt trước: chúng ghi pose mỗi frame nên
      // nếu để chạy trong lúc chờ nạp model/path mới thì camera sẽ nhảy về quỹ đạo cũ.
      engine?.stopCameraTimeline();
      engine?.stopCameraPath();
      const camera = currentScene.camera;
      const changingScene = cameraEntry.current?.engine === engine && cameraEntry.current?.sceneKey !== currentSceneKey;
      if (engine && (cameraEntry.current?.engine !== engine || cameraEntry.current.sceneKey !== currentSceneKey)) {
        cameraEntry.current = {
          engine,
          sceneKey: currentSceneKey,
          // Giữ cờ khi effect chạy lại cho cùng scene (kể cả React Strict Mode).
          initial: cameraEntry.current?.engine !== engine,
        };
      }
      const duration = camera.instant_move || (currentSceneKey === "s0" && cameraEntry.current?.initial) ? 0 : 1.6;
      /** Góc mở đầu theo dữ liệu tĩnh: preset DB → camera nướng trong model → `fit()`. */
      const startWithPreset = () => {
        const usedGLB = !(camera.start_position && camera.start_target) && camera.node_name
          ? engine?.useGLBCamera(camera.node_name, duration) === true
          : false;
        const moved = usedGLB || engine?.flyCameraPreset(camera, false, duration);
        waitForArrival(moved ? duration : 0, !!moved && changingScene && duration > 0);
      };
      // Bản thô (LOD cao) hiện trước. File đầy đủ thay sau, không che màn hình.
      const files = engine
        ? resolveWorldFiles(currentScene, engine.defaultWorldUrl(), payload.heritage.interior_model_url)
        : null;
      const showing = engine?.worldUrl() ?? "";
      const hasPreview = !!files && files.preview !== files.full;
      const alreadyUsable = !files || files.full === showing || (hasPreview && files.preview === showing);
      const coarseFirst = currentScene.use_interior_model === true;
      const worldReady = !engine || !files || alreadyUsable
        ? Promise.resolve(true)
        : engine.setWorldModel(hasPreview ? files.preview : files.full, { coarseFirst });
      const upgradeFull = () => {
        if (!engine || !files || files.preview === files.full || engine.worldUrl() === files.full) return;
        void engine.setWorldModel(files.full, { coarseFirst });
      };
      const startArrival = () => {
        // Path nạp bất đồng bộ (file chỉ vài chục KB): xong thì bay tới khung đầu,
        // lỗi/không có clip thì lùi về preset — không để cảnh đứng hình chờ.
        if (camera.path_url && engine) {
          const url = camera.path_url;
          void engine.setCameraPath(url).then((ready) => {
            if (cancelled) return;
            if (ready) {
              engine.applyCameraPathStart(0);
              waitForArrival(0, changingScene && duration > 0);
            } else startWithPreset();
          });
        } else {
          engine?.stopCameraPath();
          if (engine?.setAuthoredCamera(currentScene.studio?.camera ?? null)) {
            engine.applyCameraPathStart(duration);
            waitForArrival(duration,changingScene && duration > 0);
          } else startWithPreset();
        }
      };
      void worldReady.then((shown) => {
        if (cancelled || !engine || !files) return;
        if (!shown && hasPreview) {
          void engine.setWorldModel(files.full).then((fullShown) => {
            if (cancelled) return;
            if (!fullShown) setSceneError("Không tải được môi trường của cảnh này.");
            else startArrival();
          });
          return;
        }
        if (!shown) setSceneError("Không tải được môi trường của cảnh này.");
        startArrival();
        if (shown) upgradeFull();
      });
    } else {
      engine?.stopCameraTimeline();
      engine?.stopCameraPath();
      waitForArrival();
    }
    engine?.setInteractiveHighlights(interactive?.highlights ?? []);
    // Biên đi bộ thuộc về CẢNH, không thuộc lần vào/ra chế độ — đặt ở đây để đổi
    // cảnh là biên đổi theo, kể cả khi đang ở sẵn trong chế độ đi bộ.
    engine?.setExploreSettings(currentScene?.studio?.exploreArea ?? null);
    engine?.setExploreArea(exploreArea);
    // Bầu trời + đèn + sương mù là thuộc tính của CẢNH (`threeJS_skySet`), đổi
    // cảnh là đổi luôn ánh sáng.
    void engine?.setSky(currentScene?.sky ?? null,currentScene?.studio?.environment ?? null).catch((error:unknown) => {
      if(!cancelled)setSceneError(error instanceof Error ? error.message : 'Unable to load this environment.');
    });
    engine?.setWater(resolveSceneWater(payload.heritage.slug, currentScene, engine?.defaultWorldUrl()));
    const highlights = scenePlayback ? raceHighlights(payload.heritage.slug, currentScene, scenePlayback.timedHighlights ?? []) : [];
    void engine?.setSceneHighlights(highlights).catch((error: unknown) => {
      if (!cancelled) setSceneError(error instanceof Error ? error.message : "Không tải được highlight.");
    });
    // Đổi cảnh là thoát explore; cờ phải hạ theo để effect đồng bộ bên dưới vào
    // lại được nếu URL vẫn còn `/int` (đi thẳng vào route điểm của cảnh khác).
    exploreActive.current = false;
    setSelectedHighlight(null);
    setZoomed(false);
    highlightEntry.current = null;
    const unsubscribe = engine?.onHighlightSelect((item) => {
      setSelectedHighlight(item);
      if (item && scenePlayback && currentScene && item.cam_pos && item.cam_target) {
        highlightEntry.current ??= engine.getCameraPose();
        engine.flyCameraPreset({ ...currentScene.camera, start_position: item.cam_pos, start_target: item.cam_target }, false, 1.2);
        playTransition();
      }
      if (!item) highlightEntry.current = null;
    });
    return () => {
      cancelled = true;
      window.clearTimeout(transitionTimer);
      stopTransition();
      unsubscribe?.();
    };
  }, [engine, currentSceneKey, currentScene, scenePlayback, interactive, exploreArea, pause, seek, playTransition, stopTransition, setSelectedHighlight, payload.heritage.slug, payload.heritage.interior_model_url]);
  useEffect(() => {
    // Truyền cả trạng thái phát: engine cần biết để tự tiến đồng hồ nội bộ giữa
    // các lần React báo thời gian (mượt 60fps thay vì giật theo `timeupdate`).
    if(!previewClock.current)engine?.setPlaybackTime(narration.currentTime, narration.isPlaying);
  }, [engine, narration.currentTime, narration.isPlaying]);

  // Audio đọc xong metadata ⇒ biết thời lượng clip. Bật timeline đúng MỘT lần cho
  // mỗi cảnh: nếu bật lại mỗi khi `duration` đổi, `restore(start)` bên trong sẽ
  // kéo camera giật về đầu cảnh giữa lúc đang bay.
  useEffect(() => {
    if(!engine || !previewSceneId || !currentScene?.studio)return;
    const receive=(event:MessageEvent) => {
      const data=event.data;
      if(event.origin!==window.location.origin || event.source!==window.parent || data?.type!=='heritage-admin:preview-clock'
        || data.sceneId!==previewSceneId || String(currentScene.id)!==previewSceneId ||
        (data.seconds!==null && (typeof data.seconds!=='number' || !Number.isFinite(data.seconds) || data.seconds<0 || data.seconds>86400)) || typeof data.playing!=='boolean')return;
      const ready=engine.hasCameraPath();
      const seconds=data.seconds===null?engine.getPlaybackTime():data.seconds;
      if(ready){previewClock.current=true;pause();engine.stopCameraTimeline();engine.setPlaybackTime(seconds,data.playing,data.seconds!==null);}
      window.parent.postMessage({type:'heritage-admin:preview-clock-result',requestId:data.requestId,sceneId:previewSceneId,ready,seconds},window.location.origin);
    };
    window.addEventListener('message',receive);
    return()=>window.removeEventListener('message',receive);
  },[engine,previewSceneId,currentScene,pause]);

  const hasAudio = narration.hasAudio;
  useEffect(() => {
    if (previewClock.current || !hasAudio || !currentScene || !scenePlayback || isSceneTransitioning) return;
    if (currentScene.camera.instant_move) return;
    // Cảnh có quỹ đạo camera riêng: clip tự bám `playbackClock` nên KHÔNG được
    // bật thêm timeline preset — hai nguồn cùng ghi pose mỗi frame là giật.
    if (engine?.hasCameraPath()) return;
    // Chưa biết thời lượng thì chưa bật được; chờ lần cập nhật kế tiếp.
    if (!narration.duration) return;
    if (timelineSceneKey.current === currentSceneKey) return;
    if (engine?.startCameraTimeline(currentScene.camera, narration.duration)) {
      timelineSceneKey.current = currentSceneKey;
    }
  }, [engine, hasAudio, narration.duration, currentScene, scenePlayback, currentSceneKey, isSceneTransitioning]);

  const applyInteractiveCamera = useCallback((duration = 1.2) => {
    if (interactive?.cam_pos && interactive.cam_target && currentScene) {
      const moved = engine?.flyCameraPreset({ ...currentScene.camera, start_position: interactive.cam_pos, start_target: interactive.cam_target }, false, duration);
      if (moved && duration > 0) playTransition();
      return moved;
    }
    return false;
  }, [interactive, currentScene, engine, playTransition]);

  /**
   * Chế độ explore suy ra TRỰC TIẾP từ dữ liệu điểm tương tác.
   *
   * `free_explore` KHÔNG phải "orbit tự do" mà là đi bộ dưới đất có hàng rào; tên
   * gọi `walk` mới nói đúng việc nó làm. `free` mới là orbit không giới hạn góc.
   */
  const initialExploreMode: ExploreMode =
    currentScene?.studio?.exploreArea?.enabled && currentScene.studio.exploreArea.mode !== 'walk' ? 'orbit' :
    interactive?.mode === "free_explore" ? "walk"
    : interactive?.mode === "free" ? "free"
    : "standard";

  /**
   * Chế độ explore suy ra TRỰC TIẾP từ URL, không giữ state riêng.
   *
   * Giữ thêm một biến state cho cùng một thông tin là mầm lệch trạng thái: bấm
   * Exit thì state tắt mà URL vẫn còn `/int`; F5 vào `/int` thì state rỗng dù URL
   * nói đang ở 3D mode. Ở đây URL là nguồn sự thật duy nhất, `exploreMode` chỉ là
   * hình chiếu của nó nên hai thứ không thể nói khác nhau.
   *
   * Không có `interactive` (cảnh chưa có dữ liệu điểm) thì coi như không vào được.
   */
  const exploreMode: ExploreMode | null =
    interactiveRoute && interactive ? initialExploreMode : null;

  useEffect(() => {
    // Scene dùng pivot sát mắt; Explore/editor phải giữ orbit/đi bộ riêng.
    engine?.setSceneLookAround(scenePlayback !== null && exploreMode === null, allowLookAround);
    return () => engine?.setSceneLookAround(false);
  }, [engine, currentSceneKey, scenePlayback, exploreMode, allowLookAround]);

  /**
   * URL đổi thì engine phải được lệnh tường minh: `enter` chụp pose hiện tại để
   * nút Reset quay về, `exit` khôi phục pose đó. `exploreActive` bảo đảm mỗi lần
   * vào chỉ gọi `enter` một lần — gọi lại sẽ chụp đè "camera cũ".
   */
  useEffect(() => {
    if (!engine) return;

    // Engine mới (canvas dựng lại) không biết gì về lần vào explore trước đó.
    if (exploreEngine.current !== engine) {
      exploreEngine.current = engine;
      exploreActive.current = false;
    }

    if (!exploreMode) {
      if (!exploreActive.current) return;
      exploreActive.current = false;
      engine.exitExplore(1.2);
      playTransition();
      timelineSceneKey.current = null;
      // Trả quyền lại cho camera tự động khi rời Explore (bỏ qua cảnh instant_move
      // và cảnh chưa biết thời lượng clip). Đánh dấu cảnh đã bật để effect bên
      // trên không bật lại lần nữa và kéo camera giật về pose start.
      if (currentScene && !currentScene.camera.instant_move) {
        if (currentScene.camera.path_url) {
          // Quỹ đạo clip đã bị buông lúc vào Explore ⇒ nạp lại và bám ĐÚNG thời
          // điểm audio đang phát (không tua về đầu clip).
          const url = currentScene.camera.path_url;
          void engine.setCameraPath(url).then((ready) => {
            if (ready) engine.resumeCameraPath(1.2);
          });
        } else if (engine.setAuthoredCamera(currentScene.studio?.camera ?? null)) {
          engine.resumeCameraPath(1.2);
        } else if (narration.duration) {
          if (engine.startCameraTimeline(currentScene.camera, narration.duration)) {
            timelineSceneKey.current = currentSceneKey;
          }
        }
      }
      return;
    }

    if (exploreActive.current) return;
    exploreActive.current = true;
    pause();
    // Explore là để người dùng tự do xoay — timeline và quỹ đạo clip đều phải
    // nhường quyền, nếu không camera sẽ bị kéo về quỹ đạo mỗi frame.
    engine.stopCameraTimeline();
    engine.stopCameraPath();
    // Metadata tải trễ không được giành camera từ thao tác chủ động này.
    timelineSceneKey.current = currentSceneKey;
    if (exploreMode === "walk") {
      // Độ cao mắt lấy từ `cam_pos[1]` của điểm tương tác, KHÔNG lấy từ camera
      // hiện tại: lúc này camera còn ở pose cuối cảnh, chưa hạ xuống điểm xuất
      // phát (chuyến bay chạy ngay sau đây mới đưa nó xuống). Không có `cam_pos`
      // thì lùi về tâm hộp đi bộ, rồi mới tới độ cao hiện tại.
      const camPos = interactive?.cam_pos;
      const eyeHeight = Array.isArray(camPos)
        ? camPos[1]
        : (camPos as Record<string, number> | null | undefined)?.y ?? exploreArea?.center[1];
      engine.enterExplore(exploreMode, eyeHeight);
      applyInteractiveCamera();
    } else {
      engine.enterExplore(exploreMode);
      applyInteractiveCamera();
    }
  }, [engine, exploreMode, exploreArea, pause, currentSceneKey, currentScene, narration.duration, applyInteractiveCamera, playTransition, interactive?.cam_pos]);

  return {
    ...narration,
    isSceneTransitioning,
    async play() {
      if (!isSceneTransitioning) await narration.play();
    },
    error: sceneError ?? narration.error,
    isMuted, setIsMuted, ccOn, setCcOn,
    captionText: captions.text,
    captionsError: captions.error,
    exploreMode, selectedHighlight, zoomed, interactive,
    playExploreReveal, stopExploreReveal,
    hasSceneData: scenePlayback !== null,
    initialExploreMode,
    /** Tiêu đề + mô tả của chế độ explore, chỉ có nghĩa khi ĐANG ở trong chế độ. */
    exploreTitle: exploreMode ? scenePlayback?.exploreTitle ?? null : null,
    exploreDescription: exploreMode ? scenePlayback?.exploreDescription ?? null : null,
    /** OBB giới hạn vùng đi bộ của cảnh hiện tại (`null` = không giới hạn). */
    exploreArea,
    toggleCameraView() {
      // Chuyển giữa góc Start và góc Zoom cũng bay mượt. Người dùng chủ động
      // chọn góc thì timeline dừng, tránh bị kéo về quỹ đạo tự động.
      engine?.stopCameraTimeline();
      if (currentScene && engine?.flyCameraPreset(currentScene.camera, !zoomed, 1.2)) {
        timelineSceneKey.current = currentSceneKey;
        setZoomed(!zoomed);
        playTransition();
      }
    },
    resetExplore() {
      engine?.selectHighlight(null);
      // Reset = về đúng điểm xuất phát của chế độ (với đi bộ là `cam_pos`). Bay
      // mượt như mọi chế độ khác: `updateWalk` tự nhường quyền trong lúc bay nên
      // khoá độ cao không cắt ngang đường bay.
      if (!applyInteractiveCamera()) { engine?.resetExplore(1.2); playTransition(); }
    },
    closeHighlight() {
      const pose = highlightEntry.current;
      engine?.selectHighlight(null);
      if (pose) { engine?.restoreCameraPose(pose, 1.2); playTransition(); }
    },
    selectHighlight(id: number) { engine?.selectHighlight(id); },
    /** Cần gạt ảo (mobile) — toạ độ đã chuẩn hoá `[-1, 1]`. */
    setWalkStick(x: number, y: number) { engine?.setWalkStick(x, y); },
    releaseWalkStick() { engine?.releaseWalkStick(); },
    restart() { if (!isSceneTransitioning) void narration.replay(); },
    skipVoiceover: narration.skipToEnd,
    seekBy: (seconds: number) => seek(narration.currentTime + seconds),
  };
}
