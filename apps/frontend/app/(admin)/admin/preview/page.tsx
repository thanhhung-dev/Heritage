"use client";

import { Suspense, useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import dynamic from "next/dynamic";
import { useRouter, useSearchParams } from "next/navigation";
import { Alert, Button, ConfigProvider, Drawer, Empty, Input, Progress, Select, Slider, Spin, theme } from "antd";
import { DesktopOutlined, LeftOutlined, MobileOutlined, PlayCircleOutlined, ReloadOutlined, RightOutlined, SoundOutlined } from "@ant-design/icons";
import { API_BASE_URL } from "@/config/api";
import { adminToken, clearAdminSession } from "@/features/admin-auth/admin-session";
import { HeritageTourProvider, useHeritageTour } from "@/context/heritage-tour";
import { resolveSceneByKey, sceneKeys } from "@/lib/heritage";
import type { HeritageInteractiveHighlight, HeritagePayload } from "@/types/heritage";
import type { ScenePlayback } from "@/features/tour/tour-data";
import HeritageCanvas from "@/features/tour/three/HeritageCanvas";
import type { TourEngine } from "@/features/tour/three/tour-engine";
import type { ModelProgress } from "@/features/tour/three/model-loader";
import { useTourPlayer } from "@/features/tour/player/useTourPlayer";
import { useNarration } from "@/features/tour/player/useNarration";
import { useCaptions } from "@/features/tour/player/useCaptions";
import HighlightPanel from "@/features/tour/components/HighlightPanel";
import MobileJoystick from "@/features/tour/components/MobileJoystick";
import styles from "@/app/(admin)/admin/preview/preview.module.css";

type Device = "desktop" | "mobile";
type PreviewHeritage = { id: number; slug: string; title: string; region: string | null; publish_state: string; preview_ready?: boolean; scene_count?: number };
type Catalogue = { items: PreviewHeritage[]; total: number; next_after_id: number | null };
type PreviewTour = {
  modelUrl: string | null;
  payload: HeritagePayload;
  playback: Record<string, ScenePlayback>;
  preview: { mode: "draft"; source: "database"; generated_at: string; publication_state: string; local?: boolean; origin?: string };
};
type PlaybackInfo = { time: number; duration: number; caption: string; hasAudio: boolean; captionsError: string | null };
const LOCAL_PREVIEW = process.env.NEXT_PUBLIC_PREVIEW_LOCAL === "1";
const EMPTY_INFO: PlaybackInfo = { time: 0, duration: 0, caption: "", hasAudio: false, captionsError: null };
// Figma SVG paths and dimensions are embedded to keep the preview in two source files.
const previewIcons = {
  "battery": {
    "size": 24,
    "path": "M22 10V14M3 7H20V17H3V7ZM6 10H17V14H6V10Z",
    "stroke": "#242526",
    "strokeWidth": 1.8
  },
  "chat": {
    "size": 24,
    "path": "M8 8H16M8 12H14M4 3H20V17H10L4 21V3Z",
    "stroke": "#242526",
    "strokeWidth": 1.8
  },
  "check": {
    "size": 20,
    "path": "M4.16667 10L8.33333 14.1667L16.6667 5.83333",
    "stroke": "#27B763",
    "strokeWidth": 1.8
  },
  "chevron": {
    "size": 20,
    "path": "M5 7.5L10 12.5L15 7.5",
    "stroke": "#F7F7F7",
    "strokeWidth": 1.41667
  },
  "fullscreen": {
    "size": 20,
    "path": "M6.66667 2.5H2.5V6.66667M13.3333 2.5H17.5V6.66667M2.5 13.3333V17.5H6.66667M17.5 13.3333V17.5H13.3333",
    "stroke": "#242526",
    "strokeWidth": 1.8
  },
  "lock": {
    "size": 20,
    "path": "M6.66667 8.33333V5.83333C6.66667 4.94928 7.01786 4.10143 7.64298 3.47631C8.2681 2.85119 9.11594 2.5 10 2.5C10.8841 2.5 11.7319 2.85119 12.357 3.47631C12.9821 4.10143 13.3333 4.94928 13.3333 5.83333V8.33333M10 11.6667V14.1667M5 8.33333H15V17.5H5V8.33333Z",
    "stroke": "#F7F7F7",
    "strokeWidth": 1.41667
  },
  "menu": {
    "size": 24,
    "path": "M4 6H20M4 12H20M4 18H20",
    "stroke": "#242526",
    "strokeWidth": 1.8
  },
  "move": {
    "size": 20,
    "path": "M12.5 5L10 2.5L7.5 5M10 2.5V10M10 10V17.5M10 10H2.5M10 10H17.5M12.5 15L10 17.5L7.5 15M5 12.5L2.5 10L5 7.5M15 12.5L17.5 10L15 7.5",
    "stroke": "#F7F7F7",
    "strokeWidth": 1.8
  },
  "pause": {
    "size": 20,
    "path": "M6.66667 4.16667V15.8333M13.3333 4.16667V15.8333",
    "stroke": "#F7F7F7",
    "strokeWidth": 1.8
  },
  "signal": {
    "size": 16,
    "path": "M2.66667 12.6667V10M6 12.6667V7.33333M9.33333 12.6667V4.66667M12.6667 12.6667V2",
    "stroke": "#242526",
    "strokeWidth": 1.8
  },
  "volume": {
    "size": 20,
    "path": "M13.3333 6.66667C16.1111 8.88889 16.1111 11.1111 13.3333 13.3333M2.5 7.5H5.83333L10 4.16667V15.8333L5.83333 12.5H2.5V7.5Z",
    "stroke": "#242526",
    "strokeWidth": 1.8
  },
  "wifi": {
    "size": 18,
    "path": "M1.5 6C6.5 2 11.5 2 16.5 6M3.75 9C7.25 6 10.75 6 14.25 9M6.75 12C8.25 10.5 9.75 10.5 11.25 12M9 14.25V15",
    "stroke": "#242526",
    "strokeWidth": 1.8
  }
} as const;
const MetaversePreview = dynamic(() => import("@/features/metaverse/MetaverseViewer"), { ssr: false, loading: () => <Spin /> });
const formatTime = (seconds: number) => Math.floor(seconds / 60) + ":" + String(Math.floor(seconds % 60)).padStart(2, "0");

class PreviewError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

async function privateRead<T>(path: string, signal: AbortSignal): Promise<T> {
  const token = adminToken();
  if (!token) throw new PreviewError(401, "Phiên quản trị đã hết hạn. Vui lòng đăng nhập lại.");
  const response = await fetch(API_BASE_URL + "/admin/preview/heritages" + path, {
    headers: { Authorization: "Bearer " + token }, cache: "no-store", signal,
  });
  if (!response.ok) {
    const message = response.status === 401 ? "Phiên quản trị đã hết hạn. Vui lòng đăng nhập lại."
      : response.status === 403 ? "Tài khoản này không có quyền xem dữ liệu nháp."
      : response.status === 404 ? "Không tìm thấy dữ liệu preview. Kiểm tra di sản và API preview đang chạy."
      : response.status === 503 ? "Máy chủ dữ liệu preview đang không sẵn sàng. Hãy thử lại."
      : "Không tải được dữ liệu preview (HTTP " + response.status + ").";
    throw new PreviewError(response.status, message);
  }
  return response.json() as Promise<T>;
}

function safeReturnPath(value: string | null): string {
  if (!value || !value.startsWith("/admin") || value.startsWith("//") || /[\\\u0000-\u0020]/.test(value)) return "/admin";
  const url = new URL(value, window.location.origin);
  return url.origin === window.location.origin && (url.pathname === "/admin" || url.pathname.startsWith("/admin/"))
    && !url.pathname.startsWith("/admin/preview") && !url.pathname.startsWith("/admin/login")
    ? url.pathname + url.search + url.hash : "/admin";
}

function Asset({ name }: { name: keyof typeof previewIcons }) {
  const icon = previewIcons[name];
  return <svg className={styles.asset} data-preview-icon={name} width={icon.size} height={icon.size}
    viewBox={`0 0 ${icon.size} ${icon.size}`} preserveAspectRatio="none" overflow="visible" fill="none" aria-hidden="true" focusable="false">
    <path d={icon.path} stroke={icon.stroke} strokeWidth={icon.strokeWidth} strokeLinecap="round" strokeLinejoin="round" />
  </svg>;
}

export default function PreviewPage() {
  return <Suspense fallback={<div className={styles.boot}><Spin /><p>Đang mở preview…</p></div>}><PreviewWorkspace /></Suspense>;
}

function PreviewWorkspace() {
  const router = useRouter();
  const params = useSearchParams();
  const slug = params.get("heritage") ?? "";
  const sceneParam = params.get("scene") ?? "";
  const device: Device = params.get("device") === "mobile" ? "mobile" : "desktop";
  const slugRef = useRef(slug); slugRef.current = slug;
  const [catalogue, setCatalogue] = useState<Catalogue>({ items: [], total: 0, next_after_id: null });
  const [listQuery, setListQuery] = useState("");
  const [search, setSearch] = useState("");
  const [listLoading, setListLoading] = useState(true);
  const [listError, setListError] = useState("");
  const [tour, setTour] = useState<PreviewTour | null>(null);
  const [loading, setLoading] = useState(false);
  const [failure, setFailure] = useState<{ message: string; status: number } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [listAttempt, setListAttempt] = useState(0);
  const [info, setInfo] = useState<PlaybackInfo>(EMPTY_INFO);
  const [localBusy, setLocalBusy] = useState(false);
  const [localMessage, setLocalMessage] = useState("");
  const importFile = useRef<HTMLInputElement>(null);
  const localController = useRef<AbortController | null>(null);
  useEffect(() => () => localController.current?.abort(), []);
  const listController = useRef<AbortController | null>(null);
  const moreBusy = useRef(false);
  const activeTour = tour?.payload.heritage.slug === slug ? tour : null;
  const keys = activeTour ? sceneKeys(activeTour.payload) : [];
  const selectedKey = sceneParam || keys[0] || "";
  const invalidScene = Boolean(activeTour && sceneParam && !keys.includes(sceneParam));
  const currentScene = activeTour && !invalidScene ? resolveSceneByKey(activeTour.payload, selectedKey) : null;
  const metaverse = activeTour?.payload.heritage.experience_type === "metaverse";
  const updateUrl = useCallback((values: Record<string, string | null>) => {
    const query = new URLSearchParams(window.location.search);
    for (const [key, value] of Object.entries(values)) {
      if (value === null) query.delete(key); else query.set(key, value);
    }
    router.replace(window.location.pathname + "?" + query.toString(), { scroll: false });
  }, [router]);

  useEffect(() => {
    const timer = window.setTimeout(() => setListQuery(search.trim()), 250);
    return () => window.clearTimeout(timer);
  }, [search]);
  useEffect(() => {
    const controller = new AbortController();
    listController.current = controller;
    moreBusy.current = false;
    setListLoading(true); setListError("");
    void privateRead<Catalogue>("?limit=100&q=" + encodeURIComponent(listQuery), controller.signal).then((result) => {
      if (controller.signal.aborted) return;
      if (!Array.isArray(result.items)) throw new Error("Dữ liệu danh sách preview không hợp lệ.");
      setCatalogue(result);
      if (!slugRef.current && !listQuery && result.items.length) {
        const ready = LOCAL_PREVIEW ? result.items.find((item) => item.preview_ready && (item.scene_count ?? 0) > 0) ?? result.items.find((item) => item.preview_ready) : undefined;
        const first = ready ?? result.items.find((item) => item.publish_state !== "published") ?? result.items[0];
        updateUrl({ heritage: first.slug, scene: null });
      }
    }).catch((error: unknown) => {
      if (controller.signal.aborted) return;
      setListError(error instanceof Error ? error.message : "Không tải được danh sách preview.");
      if (error instanceof PreviewError && (error.status === 401 || error.status === 403)) {
        setTour(null); setCatalogue({ items: [], total: 0, next_after_id: null });
        setFailure({ message: error.message, status: error.status });
      }
    }).finally(() => { if (!controller.signal.aborted) setListLoading(false); });
    return () => controller.abort();
  }, [listQuery, listAttempt, updateUrl]);
  useEffect(() => {
    setTour(null); setInfo(EMPTY_INFO); setFailure(null);
    if (!slug) { setLoading(false); return; }
    if (slug.length > 200 || /[\u0000-\u001f]/.test(slug)) {
      setFailure({ message: "Mã di sản không hợp lệ.", status: 422 }); setLoading(false); return;
    }
    const controller = new AbortController();
    setLoading(true);
    void privateRead<PreviewTour>("/" + encodeURIComponent(slug) + "/tour", controller.signal).then((result) => {
      if (controller.signal.aborted) return;
      if (result.preview?.mode !== "draft" || result.preview.source !== "database"
        || result.payload?.heritage?.slug !== slug || !Array.isArray(result.payload.scenes)
        || !result.playback || typeof result.playback !== "object") throw new Error("Payload tour preview không hợp lệ.");
      setTour(result);
    }).catch((error: unknown) => {
      if (!controller.signal.aborted) setFailure({ message: error instanceof Error ? error.message : "Không tải được tour nháp.", status: error instanceof PreviewError ? error.status : 0 });
    }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [slug, attempt]);
  useEffect(() => {
    const previous = document.title;
    document.title = (activeTour?.payload.heritage.title ? activeTour.payload.heritage.title + " · " : "") + "Draft Preview · Heritage Admin";
    const meta = document.createElement("meta"); meta.name = "robots"; meta.content = "noindex,nofollow,noarchive"; document.head.appendChild(meta);
    return () => { document.title = previous; meta.remove(); };
  }, [activeTour?.payload.heritage.title]);

  const loadMore = async () => {
    if (!catalogue.next_after_id || moreBusy.current || listLoading) return;
    const controller = listController.current;
    if (!controller || controller.signal.aborted) return;
    moreBusy.current = true;
    try {
      const result = await privateRead<Catalogue>("?limit=100&q=" + encodeURIComponent(listQuery) + "&after_id=" + catalogue.next_after_id, controller.signal);
      if (!controller.signal.aborted) setCatalogue((previous) => ({
        ...result, items: [...previous.items, ...result.items.filter((item) => !previous.items.some((existing) => existing.id === item.id))],
      }));
    } catch (error) {
      if (!controller.signal.aborted) {
        setListError(error instanceof Error ? error.message : "Không tải được trang tiếp theo.");
        if (error instanceof PreviewError && (error.status === 401 || error.status === 403)) {
          setTour(null); setCatalogue({ items: [], total: 0, next_after_id: null });
          setFailure({ message: error.message, status: error.status });
        }
      }
    }
    finally { moreBusy.current = false; }
  };
  const localAction = async (path: "sync" | "import", body?: unknown) => {
    if (!LOCAL_PREVIEW || localBusy) return;
    const controller = new AbortController(); localController.current = controller;
    setLocalBusy(true); setLocalMessage("");
    try {
      const token = adminToken();
      if (!token) throw new PreviewError(401, "Đăng nhập bằng tài khoản admin local.");
      const response = await fetch(API_BASE_URL + "/admin/preview/" + path, {
        method: "POST", headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body), signal: controller.signal, cache: "no-store",
      });
      const result: { detail?: unknown; slug?: string; count?: number; saved?: number; preserved?: number; failed?: string[] } = await response.json();
      if (!response.ok) throw new PreviewError(response.status, typeof result.detail === "string" ? result.detail : "File tour không đúng định dạng. Cần JSON export gồm modelUrl, payload và playback.");
      if (controller.signal.aborted) return;
      setLocalMessage(path === "sync" ? "Đã lưu " + result.saved + "/" + result.count + " tour thật vào database local." + (result.preserved ? " Giữ nguyên " + result.preserved + " bản đã nhập." : "") + (result.failed?.length ? " Chưa tải được: " + result.failed.join(", ") + ". Có thể thử đồng bộ lại." : "") : "Đã nhập bản nháp local. Không thay đổi dữ liệu trên server lead.");
      setListAttempt((value) => value + 1);
      if (result.slug) { updateUrl({ heritage: result.slug, scene: null }); setAttempt((value) => value + 1); }
    } catch (error) {
      if (controller.signal.aborted) return;
      setLocalMessage(error instanceof Error ? error.message : "Không thực hiện được thao tác local.");
      if (error instanceof PreviewError && (error.status === 401 || error.status === 403)) {
        setTour(null); setFailure({ message: error.message, status: error.status });
      }
    } finally { if (!controller.signal.aborted) setLocalBusy(false); }
  };
  const importTour = async (file: File | undefined) => {
    if (!file) return;
    if (file.size > 20 * 1024 * 1024) { setLocalMessage("File JSON vượt giới hạn 20 MB."); return; }
    try { await localAction("import", JSON.parse(await file.text())); }
    catch { setLocalMessage("File JSON không hợp lệ. Hãy chọn file export tour thật."); }
  };
  const goBack = () => router.push(safeReturnPath(params.get("returnTo")));
  const selectedOption = activeTour?.payload.heritage;
  const options = catalogue.items.map((item) => ({ value: item.slug, label: item.title + (item.publish_state !== "published" ? " · Bản nháp" : "") }));
  if (selectedOption && !options.some((item) => item.value === selectedOption.slug)) options.unshift({ value: selectedOption.slug, label: selectedOption.title });
  const status = LOCAL_PREVIEW ? "LOCAL DRAFT PREVIEW" : activeTour?.preview.publication_state === "published" ? "ADMIN PREVIEW — PUBLISHED SOURCE" : "DRAFT PREVIEW — UNPUBLISHED";
  const authFailure = failure?.status === 401 || failure?.status === 403;
  const retry = () => { setAttempt((value) => value + 1); setListAttempt((value) => value + 1); };

  return <ConfigProvider theme={{ inherit: false, algorithm: theme.defaultAlgorithm, token: {
    colorPrimary: "#000000", colorBgContainer: "#ffffff", colorText: "#242526", colorBorder: "#e4e4e4",
    fontFamily: "Inter, Arial, sans-serif", borderRadius: 8, controlHeight: 40, motion: false,
  } }}>
    <main className={styles.workspace} aria-label="Xem trước tour nháp">
      <header className={styles.adminBar}>
        <div className={styles.selectionControls}>
          <div className={styles.previewIdentity}><span>{status}</span><span><Asset name="lock" />Admin only</span></div>
          <div className={styles.selectionRow}>
            <Select aria-label="Chọn di sản preview" className={styles.heritageSelect} value={slug || undefined} placeholder="Chọn di sản" showSearch filterOption={false} onSearch={setSearch} virtual={false}
              loading={listLoading} options={options} suffixIcon={<Asset name="chevron" />} onChange={(value) => { setSearch(""); updateUrl({ heritage: value, scene: null }); }}
              onPopupScroll={(event) => { const target = event.currentTarget; if (target.scrollHeight - target.scrollTop - target.clientHeight < 48) void loadMore(); }} />
            <Select aria-label="Chọn scene preview" value={currentScene ? selectedKey : undefined} placeholder={loading ? "Đang tải scene…" : "Chọn scene"} virtual={false}
              options={keys.map((key, index) => ({ value: key, label: "Scene " + String(index + 1).padStart(2, "0") + " · " + (activeTour ? resolveSceneByKey(activeTour.payload, key)?.title || key : key) }))}
              disabled={!keys.length || loading} suffixIcon={<Asset name="chevron" />} onChange={(value) => updateUrl({ scene: value })} />
          </div>
        </div>
        <div className={styles.deviceControls}><span>Visual simulation</span><div role="group" aria-label="Thiết bị xem trước">
          <Button icon={<DesktopOutlined />} aria-label="Desktop · 1440 / full" aria-pressed={device === "desktop"} className={device === "desktop" ? styles.deviceActive : ""} onClick={() => updateUrl({ device: "desktop" })}>Desktop · 1440 / full</Button>
          <Button icon={<MobileOutlined />} aria-label="Mobile · 390 × 844" aria-pressed={device === "mobile"} className={device === "mobile" ? styles.deviceActive : ""} onClick={() => updateUrl({ device: "mobile" })}>Mobile · 390 × 844</Button>
        </div></div>
        <div className={styles.adminActions}><Button aria-label="Reload draft data" icon={<ReloadOutlined />} onClick={retry} loading={loading || listLoading} disabled={loading || listLoading}>Reload draft data</Button><Button onClick={goBack}>Back to editor</Button><Button onClick={() => router.push("/admin")}>Exit</Button></div>
      </header>
      <section className={styles.stageArea}>
        {LOCAL_PREVIEW && <Alert className={styles.listAlert} type="info" showIcon title="Backend Preview local" description={localMessage || "Dữ liệu và tài khoản chỉ lưu trên máy này. Đồng bộ dữ liệu thật đang công khai hoặc nhập JSON export để xem bản nháp. Các bản nháp chưa công khai của lead cần file export riêng."}
          action={<div className={styles.stateActions}><Button onClick={() => void localAction("sync")} loading={localBusy} disabled={localBusy}>Đồng bộ API lead</Button><Button onClick={() => importFile.current?.click()} disabled={localBusy}>Nhập tour JSON</Button><input ref={importFile} aria-label="Chọn JSON export tour" type="file" accept="application/json,.json" hidden onChange={(event) => { const file = event.currentTarget.files?.[0]; event.currentTarget.value = ""; void importTour(file); }} /></div>} />}

        {listError && !authFailure && <Alert className={styles.listAlert} type="warning" showIcon title={listError} action={<Button onClick={() => setListAttempt((value) => value + 1)}>Thử lại danh sách</Button>} />}
        {failure ? <div className={styles.statePanel}><Alert type="error" showIcon title={authFailure ? "Không thể truy cập bản nháp" : "Không tải được preview"} description={failure.message} /><div className={styles.stateActions}>
          {authFailure ? <Button type="primary" onClick={() => { if (failure.status === 401) clearAdminSession(); router.replace("/admin/login"); }}>Đăng nhập quản trị</Button> : <Button icon={<ReloadOutlined />} onClick={retry}>Thử lại</Button>}<Button onClick={goBack}>Về editor</Button></div></div>
          : loading ? <div className={styles.statePanel} role="status"><Spin size="large" /><h1>Đang tải tour nháp…</h1><p>Lấy dữ liệu đã lưu từ máy chủ.</p></div>
          : !activeTour ? <div className={styles.statePanel}><Empty description={listLoading ? "Đang tải danh sách…" : "Chọn một di sản để xem trước nội dung đã lưu."} /></div>
          : (!keys.length && !metaverse) || invalidScene ? <div className={styles.statePanel}><Empty description={invalidScene ? "Scene trong đường dẫn không còn tồn tại. Hãy chọn lại một scene." : "Di sản chưa có phân cảnh để xem trước."} />{invalidScene && keys.length > 0 && <Button onClick={() => updateUrl({ scene: keys[0] })}>Mở scene đầu tiên</Button>}<Button onClick={goBack}>Về editor</Button></div>
          : <PreviewStage key={activeTour.payload.heritage.slug + ":" + activeTour.preview.generated_at} tour={activeTour} sceneKey={selectedKey} device={device} onScene={(key) => updateUrl({ scene: key })} onInfo={setInfo} />}
      </section>
      {activeTour && (currentScene || metaverse) && !invalidScene && !loading && !failure && <aside className={styles.previewStatus} aria-live="polite">
        <Asset name="check" /><div><strong>Draft data loaded · {currentScene?.title || activeTour.payload.heritage.title}{info.caption ? " · Phụ đề đang đồng bộ" : ""}</strong><p>{device === "mobile" ? "Mobile 390 × 844" : "Desktop 1440 × 900"} / Visual simulation only / Preview không xuất bản thay đổi{activeTour.preview.local ? " · Bản nháp local / " + (activeTour.preview.origin === "published-copy" ? "sao chép từ dữ liệu công khai" : "nhập từ file export") : ""}</p></div>
      </aside>}
    </main>
  </ConfigProvider>;
}

function PreviewStage({ tour, sceneKey, device, onScene, onInfo }: {
  tour: PreviewTour; sceneKey: string; device: Device; onScene: (key: string) => void; onInfo: (info: PlaybackInfo) => void;
}) {
  const [engine, setEngine] = useState<TourEngine | null>(null);
  const [modelError, setModelError] = useState<string | null>(null);
  const [progress, setProgress] = useState(0);
  const [attempt, setAttempt] = useState(0);
  const [info, setInfo] = useState(EMPTY_INFO);
  const modelReady = useCallback((value: TourEngine | null) => { setEngine(value); if (value) setModelError(null); }, []);
  const error = useCallback((value: string) => setModelError(value === "WEBGL_UNSUPPORTED" ? "Trình duyệt không hỗ trợ WebGL. Nội dung scene vẫn có thể xem." : value), []);
  const modelProgress = useCallback((value: ModelProgress) => setProgress(value.ratio), []);
  const receiveInfo = useCallback((value: PlaybackInfo) => { setInfo(value); onInfo(value); }, [onInfo]);
  const current = resolveSceneByKey(tour.payload, sceneKey);
  return <div className={[styles.previewLayout, device === "mobile" ? styles.mobileLayout : styles.desktopLayout].join(" ")}>
    <div className={device === "mobile" ? styles.phoneColumn : styles.desktopColumn}>
      <div className={device === "mobile" ? styles.phoneBezel : styles.desktopBezel}>
        <div className={[styles.deviceViewport, device === "mobile" ? styles.mobileViewport : styles.desktopViewport].join(" ")} data-device={device}>
          {device === "mobile" && <div className={styles.phoneStatus} aria-hidden><span>9:41</span><span className={styles.notch} /><span><Asset name="signal" /><Asset name="wifi" /><Asset name="battery" /></span></div>}
          {tour.payload.heritage.experience_type === "metaverse" ? <div className={styles.metaverseHost} onClickCapture={(event) => { if ((event.target as HTMLElement).closest("a")) event.preventDefault(); }}>
            <MetaversePreview payload={tour.payload} modelUrl={tour.modelUrl} /><span className={styles.draftWatermark}>Visual simulation · Draft</span>
          </div> : <HeritageTourProvider payload={tour.payload} heritageSlug={tour.payload.heritage.slug} currentSceneKey={sceneKey} error={null}
            engine={engine} modelError={modelError} modelProgress={progress} hasModel={Boolean(tour.modelUrl)} playback={tour.playback}>
            <PreviewExperience sceneKey={sceneKey} onScene={onScene} onInfo={receiveInfo} onRetry={() => { setEngine(null); setModelError(null); setProgress(0); setAttempt((value) => value + 1); }}>
              <HeritageCanvas key={attempt} modelUrl={tour.modelUrl} viewportClassName={styles.modelCanvas} onReady={modelReady} onError={error} onProgress={modelProgress} />
            </PreviewExperience>
          </HeritageTourProvider>}
          {device === "mobile" && <div className={styles.homeIndicator} aria-hidden />}
        </div>
      </div>
      {device === "mobile" && <p className={styles.deviceNote}>Admin only · Not visible to visitors</p>}
    </div>
    {device === "mobile" && <aside className={styles.deviceDetails}><span>MOBILE PREVIEW</span><h2>{current?.title || tour.payload.heritage.title}, in your hand</h2><p>Cùng dữ liệu nháp, trong bố cục dành cho thiết bị cảm ứng.</p><dl><div><dt>Viewport</dt><dd>390 × 844 px</dd></div><div><dt>Device frame</dt><dd>414 × 884 px</dd></div><div><dt>Narration</dt><dd>{info.hasAudio ? (tour.payload.heritage.language1?.name || "Audio") + " · " + formatTime(info.duration) : "Chưa có audio"}</dd></div><div><dt>Caption sync</dt><dd>{info.captionsError ? "Lỗi phụ đề" : info.caption ? formatTime(info.time) + " · Đang hiển thị" : "Chưa có cue tại vị trí này"}</dd></div></dl><div className={styles.deviceReady}><Asset name="check" />Draft data loaded</div></aside>}
  </div>;
}

function PreviewExperience({ children, sceneKey, onScene, onInfo, onRetry }: {
  children: ReactNode; sceneKey: string; onScene: (key: string) => void; onInfo: (info: PlaybackInfo) => void; onRetry: () => void;
}) {
  const { payload, currentScene, engine, modelError, modelProgress, hasModel, scenePlayback } = useHeritageTour();
  const player = useTourPlayer({ allowLookAround: true });
  const audioFallback = !engine && (!hasModel || Boolean(modelError));
  const fallbackAudio = useNarration(audioFallback ? scenePlayback?.narrationUrl ?? null : null, player.isMuted);
  const fallbackCaptions = useCaptions(audioFallback ? scenePlayback?.captionsUrl ?? null : null, fallbackAudio.currentTime, player.ccOn);
  const narration = audioFallback ? fallbackAudio : player;
  const [selected, setSelected] = useState<HeritageInteractiveHighlight | null>(null);
  const [sceneMenu, setSceneMenu] = useState(false);
  const [pointMenu, setPointMenu] = useState(false);
  const [playPending, setPlayPending] = useState(false);
  const [fullscreenError, setFullscreenError] = useState("");
  const root = useRef<HTMLDivElement>(null);
  const pauseRef = useRef(narration.pause); pauseRef.current = narration.pause;
  const keys = sceneKeys(payload);
  const index = keys.indexOf(sceneKey);
  const points = currentScene?.interactive[0]?.highlights ?? [];
  const { currentTime, duration, hasAudio } = narration;
  const captionText = audioFallback ? fallbackCaptions.text : player.captionText;
  const captionsError = audioFallback ? fallbackCaptions.error : player.captionsError;
  useEffect(() => { onInfo({ time: currentTime, duration, caption: captionText, hasAudio, captionsError }); }, [onInfo, currentTime, duration, captionText, hasAudio, captionsError]);
  useEffect(() => { setSelected(null); setPointMenu(false); }, [sceneKey]);
  useEffect(() => {
    if (!engine) return;
    return engine.onHighlightSelect((point) => { setSelected(point); if (point) pauseRef.current(); });
  }, [engine, sceneKey]);
  useEffect(() => {
    const pause = () => { if (document.hidden) pauseRef.current(); };
    document.addEventListener("visibilitychange", pause);
    return () => { document.removeEventListener("visibilitychange", pause); pauseRef.current(); };
  }, []);
  useEffect(() => {
    const close = (event: KeyboardEvent) => { if (event.key === "Escape") { engine?.selectHighlight(null); setSelected(null); setPointMenu(false); setSceneMenu(false); } };
    window.addEventListener("keydown", close); return () => window.removeEventListener("keydown", close);
  }, [engine]);
  const toggleFullscreen = async () => {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else if (root.current?.requestFullscreen) await root.current.requestFullscreen();
      else setFullscreenError("Trình duyệt này chưa hỗ trợ fullscreen.");
    } catch { setFullscreenError("Không mở được fullscreen. Bạn vẫn có thể tiếp tục xem preview."); }
  };
  const selectPoint = (point: HeritageInteractiveHighlight) => {
    narration.pause(); setPointMenu(false);
    if (engine) player.selectHighlight(point.id); else setSelected(point);
  };
  const closePoint = () => { player.closeHighlight(); setSelected(null); };
  const loadingModel = hasModel && !engine && !modelError;
  const startNarration = async () => {
    setPlayPending(true);
    try { await narration.play(); } finally { setPlayPending(false); }
  };
  return <div ref={root} className={styles.experience}>
    <nav className={styles.visitorNav} aria-label="Điều hướng trải nghiệm"><div className={styles.brand}>HERITAGE</div><span className={styles.visitorTagline}>Khám phá di sản</span><div className={styles.tourHeading}><strong>{payload.heritage.title}</strong><small>Scene {String(index + 1).padStart(2, "0")} · {currentScene?.title}</small></div><Button className={styles.sceneMenuButton} icon={<Asset name="menu" />} aria-label="Danh sách phân cảnh" onClick={() => setSceneMenu(true)} /><span className={styles.language}>{payload.heritage.language1?.code.toUpperCase() || "—"}</span></nav>
    <div className={styles.viewerBody}>
      <section className={styles.canvasArea} aria-label="Không gian 3D preview">
        {children}
        <div className={styles.sceneCard}><small>SCENE {String(index + 1).padStart(2, "0")} / {String(keys.length).padStart(2, "0")}</small><strong>{currentScene?.title}</strong></div>
        <span className={styles.draftWatermark}>Visual simulation · Draft</span>
        {(loadingModel || modelError || !hasModel) && <div className={styles.modelState} role="status">
          {loadingModel ? <><Spin /><p>Đang tải mô hình…</p><Progress percent={Math.floor(modelProgress * 100)} /></> : <><p>{modelError || "Scene chưa có mô hình 3D."}</p><small>Nội dung, media và audio được giữ nguyên theo dữ liệu nháp.</small>{modelError && <Button icon={<ReloadOutlined />} onClick={onRetry}>Tải lại mô hình</Button>}</>}
        </div>}
        {captionText && <div className={styles.caption} aria-live="off">{captionText}</div>}
        {selected && <div className={styles.highlightHost}><HighlightPanel highlight={selected} highlights={points} muted={player.isMuted} onClose={closePoint} /></div>}
        <div className={styles.canvasActions}><Button aria-label="Mở danh sách hotspot" icon={<Asset name="move" />} onClick={() => setPointMenu(true)}>Hotspots · {points.length}</Button></div>
        {player.exploreMode === "walk" && <MobileJoystick onChange={player.setWalkStick} onRelease={player.releaseWalkStick} />}
      </section>
      <aside className={styles.guidePanel} aria-label="AI Tour Guide"><h2><Asset name="chat" />AI Tour Guide</h2><p>Hướng dẫn viên di sản</p><div className={styles.guideContext}>{currentScene?.description || payload.heritage.tagline || "Nội dung giới thiệu sẽ hiển thị khi được lưu trong scene."}</div><div className={styles.guideNotice}>Hội thoại AI chưa hỗ trợ dữ liệu chưa xuất bản. Preview vẫn kiểm tra đầy đủ scene, media, camera và thuyết minh.</div><Input.TextArea disabled aria-label="AI không khả dụng cho dữ liệu nháp" placeholder="Hỏi về di sản này…" rows={2} /></aside>
      <section className={styles.playback} aria-label="Điều khiển thuyết minh">
        <Button className={styles.playButton} shape="circle" aria-label={narration.isPlaying ? "Tạm dừng thuyết minh" : "Phát thuyết minh"} aria-busy={playPending} disabled={!hasAudio || playPending || (!audioFallback && player.isSceneTransitioning)} onClick={() => narration.isPlaying ? narration.pause() : void startNarration()} icon={narration.isPlaying ? <Asset name="pause" /> : <PlayCircleOutlined />} />
        <div className={styles.audioTitle}><strong>Thuyết minh · {currentScene?.title}</strong><small>{hasAudio ? formatTime(currentTime) + " / " + formatTime(duration) : "Scene chưa có narration"}</small></div>
        <Slider className={styles.seek} ariaLabelForHandle="Tua thuyết minh" ariaValueTextFormatterForHandle={formatTime} min={0} max={duration || 1} step={0.1} value={currentTime} disabled={!hasAudio || !duration} tooltip={{ formatter: (value) => formatTime(value || 0) }} onChange={narration.seek} />
        <span className={styles.playbackSpeed}>1x</span><Button type="text" aria-label={player.isMuted ? "Bật âm thanh" : "Tắt âm thanh"} aria-pressed={player.isMuted} onClick={() => player.setIsMuted(!player.isMuted)} icon={player.isMuted ? <SoundOutlined /> : <Asset name="volume" />} />
        <Button type="text" aria-label="Bật/tắt phụ đề" aria-pressed={player.ccOn} onClick={() => player.setCcOn(!player.ccOn)}>CC</Button><Button type="text" aria-label="Toàn màn hình preview" onClick={() => void toggleFullscreen()} icon={<Asset name="fullscreen" />} />
        <div className={styles.scenePaging}><Button type="text" aria-label="Scene trước" disabled={index <= 0} onClick={() => onScene(keys[index - 1])} icon={<LeftOutlined />} /><Button type="text" aria-label="Scene sau" disabled={index < 0 || index >= keys.length - 1} onClick={() => onScene(keys[index + 1])} icon={<RightOutlined />} /></div>
      </section>
    </div>
    {(narration.error || captionsError || fullscreenError) && <Alert className={styles.runtimeAlert} type="warning" showIcon closable title={narration.error || captionsError || fullscreenError} onClose={() => setFullscreenError("")} />}
    <Drawer title="Phân cảnh trong tour" open={sceneMenu} onClose={() => setSceneMenu(false)} getContainer={false} rootClassName={styles.inFrameDrawer}><div className={styles.menuItems}>{keys.map((key, i) => <Button key={key} aria-pressed={key === sceneKey} onClick={() => { onScene(key); setSceneMenu(false); }}>{String(i + 1).padStart(2, "0")} · {resolveSceneByKey(payload, key)?.title}</Button>)}</div></Drawer>
    <Drawer title="Điểm tương tác" open={pointMenu} onClose={() => setPointMenu(false)} getContainer={false} rootClassName={styles.inFrameDrawer}><div className={styles.menuItems}>{points.length ? points.map((point, i) => <Button key={point.id} onClick={() => selectPoint(point)}>{i + 1}. {point.popup_title || "Hotspot chưa đặt tên"}</Button>) : <Empty description="Scene chưa có hotspot." />}</div></Drawer>
  </div>;
}
