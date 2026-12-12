"use client";

import { useCallback, useEffect, useId, useRef, useState, type MutableRefObject } from "react";
import Image from "next/image";
import { Alert, Button, Card, Collapse, ConfigProvider, Empty, Form, Input, InputNumber, Modal, Select, Skeleton, Tooltip, theme } from "antd";
import { AimOutlined, ArrowLeftOutlined, ArrowRightOutlined, EnvironmentOutlined, PictureOutlined, CloseOutlined, DeleteOutlined, ReloadOutlined, SearchOutlined, WarningOutlined } from "@ant-design/icons";
import { type HeritageInteractive, type HeritageInteractiveHighlight as ApiHighlight, type HeritageScene, type HeritageSummary, type HeritageCamera, type HeritageSkyPreset } from "@/types/heritage";
import { fetchHeritages, fetchTourContent, resolveSceneByKey, sceneKeys, type TourContent } from "@/lib/heritage";
import { toVector3, createCameraController } from "@/features/tour/three/camera-controller";
import { resolveWorldUrl } from "@/features/tour/three/world-model";
import { type ModelProgress, createModelLoader } from "@/features/tour/three/model-loader";
import HighlightPanel from "@/features/tour/components/HighlightPanel";
import styles from "@/app/(admin)/admin/highlights/highlights.module.css";
import * as THREE from "three";
import { TransformControls } from "three/addons/controls/TransformControls.js";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { createEnvironment } from "@/features/tour/three/environment";


export default function HighlightsPage() {
  const [items, setItems] = useState<HeritageSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [query, setQuery] = useState("");
  const [region, setRegion] = useState<string | null>(null);
  const [selected, setSelected] = useState<HeritageSummary | null>(null);
  const [tour, setTour] = useState<TourContent | null>(null);
  const [tourError, setTourError] = useState("");

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");
    void fetchHeritages().then((response) => {
      if (!Array.isArray(response)) throw new Error("Invalid heritage response");
      if (active) setItems(response.filter((item) => item?.slug && item.title));
    }).catch(() => {
      if (active) setError("Chưa tải được danh sách di sản. Kiểm tra kết nối với máy chủ và thử lại.");
    }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [attempt]);

  useEffect(() => {
    let active = true;
    setTour(null);
    setTourError("");
    if (!selected) return;
    void fetchTourContent(selected.slug).then((response) => {
      if (!response?.payload?.heritage || !Array.isArray(response.payload.scenes)) throw new Error("Invalid tour response");
      if (active) setTour(response);
    }).catch(() => { if (active) setTourError("Chưa tải được scene của di sản này. Hãy kiểm tra API tour rồi thử lại."); });
    return () => { active = false; };
  }, [selected]);

  if (selected && tour) return <HighlightEditor heritageSlug={selected.slug} tour={tour} onBack={() => setSelected(null)} />;

  const regions = Array.from(new Set(items.map((item) => item.region?.trim()).filter((value): value is string => Boolean(value)))).sort((a, b) => a.localeCompare(b, "vi"));
  const activeRegion = region && regions.includes(region) ? region : null;
  const normalized = query.trim().toLocaleLowerCase("vi");
  const filtered = items.filter((item) => (!activeRegion || item.region?.trim() === activeRegion) && (item.title + " " + (item.region ?? "")).toLocaleLowerCase("vi").includes(normalized));
  return <ConfigProvider theme={{
    inherit: false, algorithm: theme.defaultAlgorithm,
    token: {
      colorPrimary: "#e96a2d", colorText: "#202b36", colorTextHeading: "#202b36", colorTextSecondary: "#78818a", colorTextPlaceholder: "#9aa2aa",
      colorBgContainer: "#ffffff", colorBgElevated: "#ffffff", colorBgLayout: "#ffffff", colorBorder: "#e7e9ec", colorBorderSecondary: "#edf0f2",
      fontFamily: "Inter, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif", borderRadius: 10, controlHeight: 44, motion: false,
    },
  }}>
    <section className={styles.catalogue} aria-labelledby="highlight-workspace-title" aria-busy={loading}>
      <header className={styles.catalogueHeader}>
        <div className={styles.heroCopy}>
          <span className={styles.catalogueEyebrow}><AimOutlined aria-hidden />HERITAGE <span>/</span> 3D STUDIO</span>
          <h1 id="highlight-workspace-title">Quản lý <span>highlight</span></h1>
          <p>Chọn một di sản. Đặt những điểm chạm để mỗi không gian kể câu chuyện riêng.</p>
          <div className={styles.heroMeta}><span><strong>{loading ? "—" : items.length}</strong> di sản</span><span className={styles.metaDot} aria-hidden /><span><strong>{loading ? "—" : regions.length}</strong> khu vực</span></div>
        </div>
        {!loading && !error && items.length > 0 && <div className={styles.heroArt} aria-hidden>
          {items.slice(0, 3).map((item) => <span className={styles.heroTile} key={item.slug + ":" + attempt}><HeritageCover heritage={item} compact /></span>)}
          <span className={styles.heroSeal}><AimOutlined /></span>
        </div>}
        {!selected && <Button className={styles.reloadButton} icon={<ReloadOutlined aria-hidden />} loading={loading} disabled={loading} onClick={() => setAttempt((value) => value + 1)}>Tải lại</Button>}
      </header>
      {selected ? <div className={styles.catalogueStatus}>
        <Button className={styles.statusBack} icon={<ArrowLeftOutlined aria-hidden />} onClick={() => setSelected(null)}>Quay lại danh sách</Button>
        <div><span className={styles.statusEyebrow}>DI SẢN ĐÃ CHỌN</span><h2>{selected.title}</h2></div>
        {tourError ? <Alert type="error" showIcon title={tourError} action={<Button onClick={() => setSelected({ ...selected })}>Thử lại</Button>} /> : <><p className={styles.loadingCaption} role="status">Đang mở các phân cảnh…</p><Skeleton active paragraph={{ rows: 4 }} /></>}
      </div> : <>
        <div className={styles.collectionHeading}><div><span className={styles.sectionAccent} aria-hidden /><h2>Không gian di sản</h2></div><span className={styles.catalogueCount} role="status" aria-live="polite">{loading ? "Đang tải danh sách…" : error ? "Chưa tải được danh sách" : <><strong>{filtered.length}</strong> {normalized || activeRegion ? "kết quả" : "di sản để khám phá"}</>}</span></div>
        <div className={styles.catalogueToolbar}>
          <div className={styles.regionFilters} role="group" aria-label="Lọc theo khu vực">
            <Button type="text" className={!activeRegion ? styles.regionActive : ""} aria-pressed={!activeRegion} onClick={() => setRegion(null)}>Tất cả<span>{items.length}</span></Button>
            {regions.map((value) => <Button key={value} type="text" className={activeRegion === value ? styles.regionActive : ""} aria-pressed={activeRegion === value} onClick={() => setRegion(value)}>{value}<span>{items.filter((item) => item.region?.trim() === value).length}</span></Button>)}
          </div>
          <Input className={styles.search} prefix={<SearchOutlined aria-hidden />} placeholder="Tìm di sản hoặc khu vực…" aria-label="Tìm di sản" value={query} onChange={(event) => setQuery(event.target.value)} allowClear />
        </div>
        {error && <Alert className={styles.catalogueAlert} type="error" showIcon title={error} action={<Button onClick={() => setAttempt((value) => value + 1)}>Thử lại</Button>} />}
        {!error && (loading ? <div className={styles.tourGrid}>{[0, 1, 2, 3].map((id) => <Skeleton.Node key={id} active className={styles.tourSkeleton} />)}</div>
          : !filtered.length ? <div className={styles.catalogueEmpty}><Empty description={query || activeRegion ? "Không tìm thấy di sản phù hợp." : "Chưa có di sản để cấu hình highlight."}>{(query || activeRegion) && <Button onClick={() => { setQuery(""); setRegion(null); }}>Xóa bộ lọc</Button>}</Empty></div>
          : <div className={styles.tourGrid}>{filtered.map((item) => <Card key={item.slug} role="button" tabIndex={0} aria-label={item.title + (item.region ? " " + item.region : "")} hoverable className={styles.tourCard} onClick={() => setSelected(item)} onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); setSelected(item); } }}>
            <HeritageCover heritage={item} />
            <span className={styles.tourCardBody}>
              <strong className={styles.tourCardTitle} title={item.title}>{item.title}</strong>
              <span className={styles.tourCardDescription}>{item.tagline?.trim() || item.description?.trim() || "Mở di sản để cấu hình nội dung và các điểm tương tác."}</span>
              <span className={styles.cardAction}><span><AimOutlined aria-hidden />Chỉnh highlight</span><span className={styles.cardArrow} aria-hidden><ArrowRightOutlined /></span></span>
            </span>
          </Card>)}</div>)}
      </>}
    </section>
  </ConfigProvider>;
}


function HeritageCover({ heritage, compact = false }: { heritage: HeritageSummary; compact?: boolean }) {
  const [failedSources, setFailedSources] = useState<string[]>([]);
  const sources = Array.from(new Set([heritage.card_image_url, heritage.splash_image_url]
    .filter((value): value is string => Boolean(value?.trim()) && safeUrl(value))));
  const source = sources.find((value) => !failedSources.includes(value));
  return <span className={[styles.tourImage, !source ? styles.coverWithoutImage : ""].join(" ")} aria-hidden>
    <span className={styles.imageFallback}>
      <span className={styles.coverEmblem}><AimOutlined /></span>
      <strong>{heritage.title}</strong>
      {!compact && <span className={styles.coverNote}><PictureOutlined />Chưa có ảnh bìa</span>}
    </span>
    {source && <Image key={source} src={source} alt="" width={640} height={440} unoptimized loading="lazy"
      onError={() => setFailedSources((previous) => previous.includes(source) ? previous : [...previous, source])} />}
    {!compact && <>
      {heritage.region && <span className={styles.regionBadge}><EnvironmentOutlined />{heritage.region}</span>}
      <span className={styles.cardOverlay}><ArrowRightOutlined />Mở trình chỉnh sửa</span>
    </>}
  </span>;
}



type HeritageInteractiveHighlight = ApiHighlight & { artifact_key?: string | null };

type Vector = [number, number, number];

type Placement = "add" | "move" | null;

type VectorField = "lens_pos" | "cam_pos" | "cam_target";


function NumericVector({ label, legend, value, invalidAxes = [], onChange }: { label: string; legend?: string; value: HeritageInteractiveHighlight["lens_pos"]; invalidAxes?: boolean[]; onChange: (value: Vector) => void }) {
  const vector = toVector3(value)?.toArray() ?? [0, 0, 0];
  return <fieldset className={styles.vectorField}><legend>{legend || label}</legend><div className={styles.vectorInputs}>
    {(["X", "Y", "Z"] as const).map((axis, index) => <CoordinateInput key={axis} label={`${label} ${axis}`} axis={`${axis} (m)`} value={vector[index]} invalid={invalidAxes[index]} onCommit={(next) => {
      const result: Vector = [vector[0], vector[1], vector[2]];
      result[index] = next;
      onChange(result);
    }} />)}
  </div></fieldset>;
}


function CoordinateInput({ label, axis, value, invalid = false, onCommit }: { label: string; axis: string; value: number; invalid?: boolean; onCommit: (value: number) => void }) {
  const inputId = useId();
  const [editing, setEditing] = useState<number | null>(value);
  useEffect(() => setEditing(Number(value.toFixed(5))), [value]);
  return <Form.Item className={styles.coordinate} label={axis} htmlFor={inputId} validateStatus={invalid ? "error" : undefined} help={null}>
    <InputNumber id={inputId} aria-label={label} aria-invalid={invalid} value={editing} controls={false} step={0.01} status={invalid ? "error" : undefined} onChange={setEditing}
      onBlur={(event) => {
        const text = event.target.value.trim();
        const next = Number(text);
        if (text && Number.isFinite(next)) { setEditing(next); onCommit(next); }
        else setEditing(Number(value.toFixed(5)));
      }} onPressEnter={(event) => event.currentTarget.blur()} />
  </Form.Item>;
}

function RotationInput({ value, onCommit }: { value: HeritageInteractiveHighlight["lens_rot"]; onCommit: (value: Vector) => void }) {
  const inputId = useId();
  const format = () => (toVector3(value)?.toArray() ?? [0, 0, 0]).map((part) => Number(THREE.MathUtils.radToDeg(part).toFixed(2))).join(" / ");
  const [text, setText] = useState(format);
  useEffect(() => setText((toVector3(value)?.toArray() ?? [0, 0, 0]).map((part) => Number(THREE.MathUtils.radToDeg(part).toFixed(2))).join(" / ")), [value]);
  return <Form.Item className={styles.fieldLabel} label="Rotation (°)" htmlFor={inputId}><Input id={inputId} aria-label="Góc xoay hotspot" value={text} onChange={(event) => setText(event.target.value)} onBlur={() => {
    const parts = text.trim().split(/[\s,\/]+/).map(Number);
    if (parts.length === 3 && parts.every(Number.isFinite)) onCommit(parts.map(THREE.MathUtils.degToRad) as Vector);
    else setText(format());
  }} onPressEnter={(event) => event.currentTarget.blur()} /></Form.Item>;
}

interface HighlightFormValues {
  popup_title: string;
  popup_text: string;
  artifact_key: string;
  media_url: string;
  audio_url: string;
  media_alt: string;
  media_credit: string;
  captions_url: string;
  guide_question: string;
}

const urlRule = {
  validator: (_rule: unknown, value: unknown) => safeUrl(value) ? Promise.resolve() : Promise.reject(new Error("Nhập URL http/https hoặc đường dẫn bắt đầu bằng / hợp lệ.")),
};


function modelFilename(url: string): string {
  if (!url) return "Chưa có mô hình 3D";
  const filename = url.split(/[?#]/, 1)[0].split("/").pop() || "model.glb";
  try { return decodeURIComponent(filename); } catch { return filename; }
}

function HighlightEditor({ heritageSlug, tour, onBack }: { heritageSlug: string; tour: TourContent; onBack: () => void }) {
  const keys = sceneKeys(tour.payload);
  const [sceneKey, setSceneKey] = useState(keys[0] ?? "");
  const [modal, modalContext] = Modal.useModal();
  const leaving = useRef(false);
  const [modelAttempt, setModelAttempt] = useState(0);
  const [configId, setConfigId] = useState<number | null>(null);
  const [engine, setEngine] = useState<EditorEngine | null>(null);
  const [modelError, setModelError] = useState("");
  const [progress, setProgress] = useState(0);
  const allowLeave = useRef<() => boolean>(() => true);
  const scene = resolveSceneByKey(tour.payload, sceneKey);
  const config = scene?.interactive.find((entry) => entry.id === configId) ?? scene?.interactive[0] ?? null;
  const baseModel = tour.modelUrl || (scene ? resolveWorldUrl(scene, "", tour.payload.heritage.interior_model_url) : "");
  const modelReady = useCallback((value: EditorEngine | null) => { setEngine(value); setModelError(""); if (!value) setProgress(0); }, []);
  const modelProgress = useCallback((value: ModelProgress) => setProgress(value.ratio), []);
  const onModelError = useCallback((value: string) => setModelError(value === "WEBGL_UNSUPPORTED" ? "Trình duyệt chưa hỗ trợ WebGL. Hãy bật tăng tốc đồ họa để chỉnh mô hình." : value), []);
  const requestLeave = async (proceed: () => void) => {
    if (leaving.current) return;
    if (allowLeave.current()) { proceed(); return; }
    leaving.current = true;
    try {
      const confirmed = await modal.confirm({
        title: "Bạn có thay đổi chưa lưu",
        content: "Rời cấu hình này sẽ bỏ các thay đổi kể từ lần lưu nháp gần nhất. Bạn có thể ở lại để tiếp tục chỉnh sửa hoặc lưu nháp.",
        okText: "Rời và bỏ thay đổi", cancelText: "Tiếp tục chỉnh sửa", okButtonProps: { danger: true }, autoFocusButton: "cancel",
      });
      if (confirmed) proceed();
    } finally { leaving.current = false; }
  };
  const leave = () => { void requestLeave(onBack); };
  const changeScene = (next: string) => { if (next !== sceneKey) void requestLeave(() => { setSceneKey(next); setConfigId(null); }); };
  const changeConfig = (next: number) => { if (next !== config?.id) void requestLeave(() => setConfigId(next)); };

  return <ConfigProvider theme={{ inherit: false, algorithm: theme.defaultAlgorithm, token: { colorPrimary: "#000000", colorBgContainer: "#ffffff", colorBgElevated: "#ffffff", colorText: "#242526", colorTextHeading: "#242526", colorTextSecondary: "rgba(0, 0, 0, 0.62)", colorBorder: "#dddddd", colorError: "#d93636", fontFamily: "Roboto, Arial, sans-serif", borderRadius: 8, controlHeight: 40, motion: false } }}>
    <div className={styles.workspace}>
      <EditorCanvas key={modelAttempt} modelUrl={baseModel || null} onReady={modelReady} onError={onModelError} onProgress={modelProgress} viewportClassName={styles.canvasViewport} />
      {scene ? <SceneHighlightEditor key={`${heritageSlug}/${scene.id}/${config?.id ?? "new"}`} heritageSlug={heritageSlug} tour={tour} scene={scene} sceneKey={sceneKey} config={config}
        engine={engine} modelError={modelError} modelProgress={progress} hasModel={Boolean(baseModel)} onBack={leave} onSceneChange={changeScene} onConfigChange={changeConfig} onRetryModel={() => setModelAttempt((value) => value + 1)} allowLeave={allowLeave} />
        : <div className={styles.noScenes}><Empty description="Tour chưa có scene để đặt highlight." /><Button onClick={onBack}>Quay lại di sản</Button></div>}
      {modalContext}
    </div>
  </ConfigProvider>;
}


function SceneHighlightEditor({ heritageSlug, tour, scene, sceneKey, config, engine, modelError, modelProgress, hasModel, onBack, onSceneChange, onConfigChange, onRetryModel, allowLeave }: {
  heritageSlug: string; tour: TourContent; scene: HeritageScene; sceneKey: string; config: HeritageInteractive | null;
  engine: EditorEngine | null; modelError: string; modelProgress: number; hasModel: boolean;
  onBack: () => void; onSceneChange: (key: string) => void; onConfigChange: (id: number) => void;
  onRetryModel: () => void;
  allowLeave: MutableRefObject<() => boolean>;
}) {
  const [form] = Form.useForm<HighlightFormValues>();
  const formSelection = useRef<number | null>(null);
  const [draft, setDraft] = useState(() => createHighlightDraft(heritageSlug, sceneKey, scene, config));
  const [saved, setSaved] = useState(JSON.stringify(draft));
  const [restored, setRestored] = useState(false);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [placement, setPlacement] = useState<Placement>(null);
  const [gizmoActive, setGizmoActive] = useState(false);
  const [gizmoMode, setGizmoMode] = useState<"translate" | "scale">("translate");
  const [hiddenIds, setHiddenIds] = useState<number[]>([]);
  const [showAudio, setShowAudio] = useState(false);
  const [hasLocalDraft, setHasLocalDraft] = useState(false);
  const draggedId = useRef<number | null>(null);
  const [preview, setPreview] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [reviewing, setReviewing] = useState(false);
  const [replacingMedia, setReplacingMedia] = useState<"image" | "video" | null>(null);
  const [feedback, setFeedback] = useState("");
  const [issues, setIssues] = useState<string[]>([]);
  const [worldLoading, setWorldLoading] = useState(false);
  const [sceneError, setSceneError] = useState("");
  const [contextLost, setContextLost] = useState(false);
  const draftRef = useRef(draft);
  draftRef.current = draft;
  const selectionRef = useRef(selectedId);
  selectionRef.current = selectedId;
  const markerGeometry = JSON.stringify([hiddenIds, draft.highlights.map((point) => [point.id, point.lens_pos, point.lens_scale, point.sort_order])]);
  const selected = draft.highlights.find((point) => point.id === selectedId) ?? null;
  const selectedLabel = selected ? `${draft.highlights.findIndex((point) => point.id === selected.id) + 1}  ${selected.popup_title?.trim() || "Hotspot chưa đặt tên"}` : "";
  useEffect(() => { setShowAudio(false); setIssues([]); setReplacingMedia(null); }, [selectedId]);
  const dirty = JSON.stringify(draft) !== saved;
  const storageKey = `heritage:highlight-draft:v1:${heritageSlug}:${scene.id}:${config?.id ?? "new"}`;
  const available = hasModel && Boolean(engine) && !worldLoading && !contextLost && !sceneError && !modelError;
  useEffect(() => {
    if (!selected) { formSelection.current = null; return; }
    const values: HighlightFormValues = {
      popup_title: selected.popup_title ?? "", popup_text: selected.popup_text ?? "",
      artifact_key: selected.artifact_key ?? "", media_url: selected.media_url ?? "",
      audio_url: selected.audio_url ?? "", media_alt: selected.media_alt ?? "",
      media_credit: selected.media_credit ?? "", captions_url: selected.captions_url ?? "",
      guide_question: selected.guide_stories?.[0]?.question ?? "",
    };
    if (formSelection.current !== selected.id) { form.resetFields(); formSelection.current = selected.id; }
    const changed: Partial<HighlightFormValues> = {};
    for (const key of Object.keys(values) as (keyof HighlightFormValues)[]) {
      if (form.getFieldValue(key) !== values[key]) changed[key] = values[key];
    }
    if (Object.keys(changed).length) form.setFieldsValue(changed);
  }, [form, selected]);

  allowLeave.current = () => !dirty;

  useEffect(() => {
    try {
      const raw = localStorage.getItem(storageKey);
      if (raw) {
        const restoredDraft = parseHighlightDraft(raw, { heritageSlug, sceneKey, sceneId: scene.id, interactiveId: config?.id ?? null });
        if (restoredDraft) {
          setDraft(restoredDraft);
          setHasLocalDraft(true);
          setSaved(JSON.stringify(restoredDraft));
          setFeedback("Đã mở bản nháp trên trình duyệt.");
        } else setFeedback("Bản nháp đã lưu không hợp lệ. Đã mở cấu hình từ tour.");
      }
    } catch { setFeedback("Không đọc được bản nháp trên trình duyệt."); }
    setRestored(true);
  }, [storageKey, heritageSlug, sceneKey, scene.id, config?.id]);

  useEffect(() => {
    const beforeUnload = (event: BeforeUnloadEvent) => { if (dirty) { event.preventDefault(); event.returnValue = ""; } };
    window.addEventListener("beforeunload", beforeUnload);
    return () => window.removeEventListener("beforeunload", beforeUnload);
  }, [dirty]);

  useEffect(() => {
    if (!engine || !restored) return;
    let active = true;
    engine.setSky(scene.sky);
    const unsubscribe = engine.onHighlightSelect((point) => { if (point) { setSelectedId(point.id); setPreview(false); } });
    const unsubscribeLoading = engine.onWorldLoadingChange(setWorldLoading);
    const unsubscribeContext = engine.onContextLostChange(setContextLost);
    setSceneError("");
    setWorldLoading(true);
    const world = resolveWorldUrl(scene, engine.defaultWorldUrl(), tour.payload.heritage.interior_model_url);
    void engine.setWorldModel(world).then((loaded) => {
      if (!active) return;
      setWorldLoading(false);
      if (!loaded) { setSceneError("Không tải được mô hình của scene này."); return; }
      setContextLost(false);
      if (!engine.flyCameraPreset(scene.camera, false, 0) && scene.camera.node_name) engine.useGLBCamera(scene.camera.node_name, 0);
    }).catch(() => { if (active) { setWorldLoading(false); setSceneError("Không tải được mô hình của scene này."); } });
    return () => {
      active = false;
      engine.setHighlightPlacement(null);
      unsubscribe(); unsubscribeLoading(); unsubscribeContext();
      engine.setInteractiveHighlights([]);
    };
  }, [engine, restored, scene, tour.payload.heritage.interior_model_url]);

  useEffect(() => {
    if (!engine || !restored) return;
    engine.setInteractiveHighlights(draftRef.current.highlights.filter((point) => !hiddenIds.includes(point.id)));
    engine.selectHighlight(selectionRef.current);
  }, [engine, restored, markerGeometry, hiddenIds]);

  useEffect(() => { engine?.selectHighlight(selectedId); }, [engine, selectedId]);

  useEffect(() => {
    if (!engine) return;
    if (!placement || !available) { engine.setHighlightPlacement(null); return; }
    engine.setHighlightPlacement((position) => {
      engine.setHighlightPlacement(null);
      if (placement === "add") {
        const point = createHighlight(draftRef.current.highlights, position);
        setDraft((previous) => ({ ...previous, highlights: [...previous.highlights, point] }));
        setSelectedId(point.id);
        setGizmoActive(false);
        setFeedback("Đã thêm highlight tại vị trí vừa chọn.");
      } else if (selectedId !== null) {
        setDraft((previous) => ({ ...previous, highlights: previous.highlights.map((point) => point.id === selectedId ? { ...point, lens_pos: position } : point) }));
        setFeedback("Đã cập nhật vị trí highlight.");
      }
      setPlacement(null);
      setPreview(false);
    });
    return () => engine.setHighlightPlacement(null);
  }, [engine, placement, selectedId, available]);

  useEffect(() => {
    const cancel = (event: KeyboardEvent) => {
      if (event.key === "Escape") { setPlacement(null); setPreview(false); setGizmoActive(false); }
    };
    window.addEventListener("keydown", cancel);
    return () => window.removeEventListener("keydown", cancel);
  }, []);

  useEffect(() => {
    if (!engine) return;
    engine.setHighlightGizmoMode(gizmoMode);
    engine.setHighlightTransform(gizmoActive && available && selectedId !== null && !hiddenIds.includes(selectedId) ? selectedId : null, (position) => {
      const live = engine.readLiveHighlight();
      setDraft((previous) => ({ ...previous, highlights: previous.highlights.map((point) => point.id === selectedId ? { ...point, lens_pos: position, ...(live && gizmoMode === "scale" ? { lens_scale: live.scale } : {}) } : point) }));
      setIssues([]);
      setFeedback(gizmoMode === "scale" ? "Đã đổi kích thước hotspot." : "Đã di chuyển hotspot bằng gizmo.");
    });
    return () => engine.setHighlightTransform(null, null);
  }, [engine, gizmoActive, gizmoMode, selectedId, available, hiddenIds]);
  useEffect(() => {
    engine?.setHighlightMove((id, position) => {
      setDraft((previous) => ({ ...previous, highlights: previous.highlights.map((point) => point.id === id ? { ...point, lens_pos: position } : point) }));
      setIssues([]);
      setFeedback("Đã di chuyển hotspot.");
    });
    return () => engine?.setHighlightMove(null);
  }, [engine]);

  useEffect(() => {
    if (!engine) return;
    const position = toVector3(selected?.cam_pos ?? null);
    const target = toVector3(selected?.cam_target ?? null);
    engine.setFocusCamera(position && target ? { position: position.toArray(), target: target.toArray() } : null);
    return () => engine.setFocusCamera(null);
  }, [engine, selected?.cam_pos, selected?.cam_target]);

  useEffect(() => {
    engine?.setSelectedLabel(available ? selectedLabel : "");
    return () => engine?.setSelectedLabel("");
  }, [engine, selectedLabel, available]);

  const update = (patch: Partial<HeritageInteractiveHighlight>) => {
    setIssues([]);
    setDraft((previous) => ({ ...previous, highlights: previous.highlights.map((point) => point.id === selectedId ? { ...point, ...patch } : point) }));
  };
  const select = (id: number) => { setSelectedId(id); setPreview(false); setPlacement(null); setShowAudio(false); setIssues([]); };
  const setVector = (field: VectorField, value: Vector) => update({ [field]: value });
  const capture = () => {
    if (!engine || !selected || !available) return;
    const pose = engine.getCameraPose();
    update({ cam_pos: pose.position.toArray(), cam_target: pose.target.toArray() });
    setFeedback("Đã lấy góc camera hiện tại cho highlight này.");
  };
  const focus = () => {
    if (!engine || !selected?.cam_pos || !selected.cam_target || !available) return;
    engine.flyCameraPreset({ ...scene.camera, start_position: selected.cam_pos, start_target: selected.cam_target }, false,
      window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 1);
    setFeedback("Đang xem góc camera của highlight.");
  };
  const validate = () => {
    const errors = editorIssues(draft);
    setIssues(errors);
    return errors.length === 0;
  };
  const save = async () => {
    const live = engine?.readLiveHighlight();
    const value = live ? { ...draft, highlights: draft.highlights.map((point) => point.id === live.id ? { ...point, lens_pos: live.position, lens_scale: live.scale } : point) } : draft;
    if (value !== draft) setDraft(value);
    const errors = editorIssues(value);
    setIssues(errors);
    if (errors.length) return;
    try { if (selected) await form.validateFields(); }
    catch { setFeedback("Kiểm tra lại các trường được đánh dấu trong form."); return; }
    try { localStorage.setItem(storageKey, JSON.stringify(value)); setSaved(JSON.stringify(value)); setHasLocalDraft(true); setFeedback("Đã lưu bản nháp trên trình duyệt."); }
    catch { setFeedback("Không lưu được bản nháp. Bạn có thể xuất cấu hình JSON."); }
  };
  const exportDraft = async () => {
    if (!validate()) return;
    try { if (selected) await form.validateFields(); }
    catch { setFeedback("Kiểm tra lại form trước khi xuất cấu hình."); return; }
    const url = URL.createObjectURL(new Blob([JSON.stringify(draft, null, 2)], { type: "application/json" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = `${heritageSlug}-${sceneKey}-highlights.json`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 30000);
    setFeedback("Đã xuất cấu hình highlight.");
  };
  const remove = () => {
    setDraft((previous) => ({ ...previous, highlights: previous.highlights.filter((point) => point.id !== selectedId).map((point, index) => ({ ...point, sort_order: index })) }));
    setHiddenIds((ids) => ids.filter((id) => id !== selectedId));
    setSelectedId(null); setPreview(false); setPlacement(null); setGizmoActive(false); setDeleting(false); setIssues([]);
    setFeedback("Đã xóa highlight khỏi bản nháp.");
  };
  const reset = () => {
    setDraft(createHighlightDraft(heritageSlug, sceneKey, scene, config));
    setSelectedId(null); setPreview(false); setPlacement(null); setGizmoActive(false); setHiddenIds([]); setResetting(false); setShowAudio(false); setIssues([]);
    setFeedback("Đã khôi phục cấu hình của tour. Bấm Lưu nháp để cập nhật bản lưu trên máy.");
  };
  const cancelPlacement = () => { setPlacement(null); setFeedback("Đã hủy chọn vị trí."); };
  const status = modelError || sceneError || (contextLost ? "Mất kết nối WebGL. Tải lại trang để tiếp tục." : "");


  const sceneNumber = String(sceneKeys(tour.payload).indexOf(sceneKey) + 1).padStart(2, "0");
  const worldUrl = resolveWorldUrl(scene, tour.modelUrl || "", tour.payload.heritage.interior_model_url);
  const assetName = modelFilename(worldUrl);
  const asset = scene.models.find((entry) => entry.file_url === worldUrl || modelFilename(entry.file_url) === assetName);
  const assetMeta = [asset?.file_size_bytes ? `${(asset.file_size_bytes / 1048576).toLocaleString("vi", { maximumFractionDigits: 1 })} MB` : null, asset?.format?.toUpperCase() || (/\.gltf(?:$|\?)/i.test(worldUrl) ? "glTF" : "GLB"), asset?.compression, asset ? `LOD ${asset.lod_level}` : null].filter(Boolean).join(" / ");
  const modelBounds = available ? engine?.getModelBounds() : null;
  const boundsTolerance = modelBounds ? Math.max(0.25, modelBounds.getSize(new THREE.Vector3()).length() * 0.02) : 0;
  const coordinateError = (point: HeritageInteractiveHighlight): string => {
    const position = toVector3(point.lens_pos);
    if (!position || !modelBounds) return "";
    const low = modelBounds.min.toArray();
    const high = modelBounds.max.toArray();
    const values = position.toArray();
    const invalid = values.findIndex((value, axis) => value < low[axis] - boundsTolerance || value > high[axis] + boundsTolerance);
    return invalid < 0 ? "" : `${["X", "Y", "Z"][invalid]} = ${values[invalid].toFixed(2)} m nằm ngoài mô hình (${low[invalid].toFixed(2)}–${high[invalid].toFixed(2)} m).`;
  };
  function editorIssues(value: HighlightDraft): string[] {
    const errors = highlightDraftIssues(value);
    value.highlights.forEach((point, i) => {
      if (!point.artifact_key?.trim()) errors.push(`Hotspot ${i + 1}: nhập ArtifactKey trước khi lưu.`);
      else if (point.artifact_key.length > 120) errors.push(`Hotspot ${i + 1}: ArtifactKey tối đa 120 ký tự.`);
      else if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(point.artifact_key)) errors.push(`Hotspot ${i + 1}: ArtifactKey chỉ gồm a–z, 0–9 và dấu gạch nối.`);
      if (point.artifact_key && draft.highlights.some((other) => other.id !== point.id && other.artifact_key === point.artifact_key)) errors.push(`Hotspot ${i + 1}: ArtifactKey đang trùng với hotspot khác trong cấu hình.`);
      const coordinate = coordinateError(point);
      if (coordinate) errors.push(`Hotspot ${i + 1}: ${coordinate}`);
    });
    return errors;
  }
  const draftProblems = editorIssues(draft);
  const pointProblems = draft.highlights.map((point) => editorIssues({ ...draft, highlights: [point] }));
  const invalidCount = pointProblems.filter((problems) => problems.length > 0).length;
  const selectedProblems = selected ? pointProblems[draft.highlights.findIndex((point) => point.id === selected.id)] : [];
  const saveExplanation = draftProblems.length ? (invalidCount || draft.highlights.length) + " hotspot cần kiểm tra trước khi lưu. Chọn “Kiểm tra cấu hình” để xem chi tiết." : "Lưu bản nháp trên trình duyệt này; chưa đồng bộ lên máy chủ.";
  const artifactIssue = !selected?.artifact_key?.trim() ? "Nhập ArtifactKey, chỉ dùng a–z, 0–9 và dấu gạch nối." : !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(selected.artifact_key) ? "ArtifactKey chỉ gồm a–z, 0–9 và dấu gạch nối." : selected.artifact_key.length > 120 ? "ArtifactKey tối đa 120 ký tự." : draft.highlights.some((point) => point.id !== selected.id && point.artifact_key === selected.artifact_key) ? "ArtifactKey đang trùng với hotspot khác trong cấu hình." : "";
  const coordinateIssue = selected ? coordinateError(selected) : "";
  const selectedPosition = toVector3(selected?.lens_pos ?? null)?.toArray();
  const invalidAxes = modelBounds && selectedPosition ? selectedPosition.map((value, axis) => value < modelBounds.min.toArray()[axis] - boundsTolerance || value > modelBounds.max.toArray()[axis] + boundsTolerance) : [];
  const linkedSources = new Set(selected?.guide_stories?.flatMap((story) => story.source_ids) ?? []).size;
  const setMediaType = (kind: "image" | "video") => {
    if (selected?.media_type === kind) return;
    if (selected?.media_url) { setReplacingMedia(kind); return; }
    update({ media_type: kind, media_url: null });
  };
  const startAdd = () => { setGizmoActive(false); setPlacement("add"); setPreview(false); };
  const reorder = (fromId: number, toId: number) => {
    if (fromId === toId) return;
    setDraft((previous) => {
      const highlights = [...previous.highlights];
      const from = highlights.findIndex((point) => point.id === fromId);
      const to = highlights.findIndex((point) => point.id === toId);
      if (from < 0 || to < 0) return previous;
      const [point] = highlights.splice(from, 1);
      highlights.splice(to, 0, point);
      return { ...previous, highlights: highlights.map((entry, index) => ({ ...entry, sort_order: index })) };
    });
    setFeedback("Đã cập nhật thứ tự hotspot.");
  };
  const openPreview = () => {
    if (!selected) return;
    const errors = highlightDraftIssues({ ...draft, highlights: [selected] });
    if (errors.length) { setIssues(errors); return; }
    setPlacement(null); setGizmoActive(false); setPreview(true); focus();
  };

  return <div className={styles.editor}>
    <header className={styles.editorHeader}>
      <Button className={styles.backButton} onClick={onBack} aria-label="Quay lại danh sách di sản">← Chọn di sản</Button>
      <div className={styles.editorTitle}><span>{tour.payload.heritage.title} / Scene {sceneNumber} / 3D Studio</span><h1>{scene.title} · Hotspot editor</h1></div>
      <span className={styles.draftBadge}>Bản nháp</span>
      <span className={styles.draftStatus} role="status"><span className={dirty ? styles.unsavedDot : styles.savedDot} aria-hidden />{dirty ? "Có thay đổi chưa lưu" : hasLocalDraft ? "Đã lưu bản nháp" : "Chưa có thay đổi"}</span>
      <div className={styles.headerActions}>
        <Button onClick={openPreview} disabled={!selected}>Xem thử</Button>
        <Tooltip title={saveExplanation}><span className={styles.saveControl}><Button type="primary" aria-label="Lưu nháp" onClick={save} disabled={!restored || draftProblems.length > 0}>Lưu phân cảnh</Button></span></Tooltip>
      </div>
    </header>

    <aside className={styles.leftPanel} aria-label="Scene và danh sách highlight">
      <p className={styles.sectionLabel}>PHÂN CẢNH</p>
      <div className={styles.sceneCard}>
        <Select<string> variant="borderless" className={styles.sceneSelect} value={sceneKey} onChange={onSceneChange} aria-label="Chọn scene" virtual={false} options={sceneKeys(tour.payload).map((key, i) => ({ value: key, label: `${String(i + 1).padStart(2, "0")} ${resolveSceneByKey(tour.payload, key)?.title || key}` }))} />
        <small>{scene.use_interior_model ? "Interior World" : "Exterior World"} · {available ? "Đã tải" : status ? "Chưa sẵn sàng" : "Đang tải"}</small>
      </div>
      {scene.interactive.length > 1 && <Form.Item className={styles.configField} label="Cấu hình tương tác"><Select<number> className={styles.fullWidth} value={config?.id} onChange={onConfigChange} aria-label="Chọn cấu hình tương tác" virtual={false} options={scene.interactive.map((entry, i) => ({ value: entry.id, label: `Cấu hình ${i + 1} · ${entry.mode}` }))} /></Form.Item>}

      <section className={styles.assetSection} aria-label="Tài nguyên scene">
        <h2 className={styles.sectionLabel}>SCENE ASSETS</h2>
        <p className={styles.assetName} title={worldUrl}>{assetName}</p>
        <p className={styles.assetMeta}>{assetMeta}</p>
        <p className={styles.assetDetails}>{scene.use_interior_model ? "Interior" : "Exterior"}: {scene.title}<br />{tour.payload.heritage.interior_model_url ? "Có mô hình nội thất" : "Không có mô hình nội thất riêng"}</p>
      </section>

      <div className={styles.listHeading}><h2>HOTSPOTS · {draft.highlights.length}</h2></div>
      <p className={styles.listHint}>Kéo để đổi thứ tự</p>
      <div className={styles.highlightList}>
        {!draft.highlights.length ? <div className={styles.emptyList}><AimOutlined aria-hidden /><p>Scene chưa có highlight.</p><span>Chọn Place, sau đó bấm lên mô hình.</span></div>
          : <ol>{draft.highlights.map((point, i) => <li key={point.id} className={`${styles.highlightRow} ${selectedId === point.id ? styles.selectedItem : ""}`} onDragOver={(event) => { if (draggedId.current !== null) event.preventDefault(); }} onDrop={(event) => { event.preventDefault(); if (draggedId.current !== null) reorder(draggedId.current, point.id); draggedId.current = null; }}>
            <Button type="text" className={styles.highlightItem} aria-pressed={selectedId === point.id} onClick={() => select(point.id)}><span className={styles.pointNumber}>{i + 1}</span><strong>{point.popup_title?.trim() || "Hotspot chưa đặt tên"}</strong>{pointProblems[i].length > 0 && <Tooltip title={pointProblems[i][0]}><WarningOutlined className={styles.pointWarning} aria-label="Hotspot cần kiểm tra" /></Tooltip>}</Button>
            <div className={styles.rowActions}>
              <Button type="text" className={styles.dragHandle} draggable aria-label={`Kéo sắp xếp hotspot ${i + 1}`} onDragStart={(event) => { draggedId.current = point.id; event.dataTransfer.effectAllowed = "move"; event.dataTransfer.setData("text/plain", String(point.id)); }} onDragEnd={() => { draggedId.current = null; }}>↕</Button>
              <Button type="text" aria-pressed={!hiddenIds.includes(point.id)} aria-label={`${hiddenIds.includes(point.id) ? "Hiện" : "Ẩn"} hotspot ${i + 1}`} onClick={() => setHiddenIds((ids) => ids.includes(point.id) ? ids.filter((id) => id !== point.id) : [...ids, point.id])}>{hiddenIds.includes(point.id) ? "Đã ẩn" : "Hiện"}</Button>
              <span>·</span><Button type="text" aria-label={`Đưa hotspot ${i + 1} lên`} disabled={i === 0} onClick={() => reorder(point.id, draft.highlights[i - 1].id)}>Lên</Button>
              <span>·</span><Button type="text" aria-label={`Đưa hotspot ${i + 1} xuống`} disabled={i === draft.highlights.length - 1} onClick={() => reorder(point.id, draft.highlights[i + 1].id)}>Xuống</Button>
            </div>
          </li>)}</ol>}
      </div>
      <div className={styles.leftFooter}>
        <Button block disabled={!available} onClick={startAdd}>+ Thêm hotspot</Button>
        <p>Thứ tự này hiển thị trong<br />Guide Stories của phân cảnh.</p>
        {invalidCount > 0 && <Button type="text" className={styles.reviewButton} icon={<WarningOutlined aria-hidden />} onClick={() => setReviewing(true)}>Kiểm tra cấu hình · {invalidCount}</Button>}
        <div className={styles.footerLinks}><Button type="text" onClick={exportDraft} disabled={!restored}>Xuất JSON</Button><Button type="text" onClick={() => setResetting(true)}>Khôi phục từ tour</Button></div>
      </div>
      <div className={styles.placementGuidance}><h3>Đặt trên bề mặt</h3><p>Chọn + Place, sau đó chọn một điểm trên mô hình.<br />Dùng Move Gizmo để tinh chỉnh.</p></div>
    </aside>

    <section className={styles.viewportOverlay} aria-label="Trình chỉnh sửa vị trí 3D">
      <div className={styles.viewportToolbar} role="toolbar" aria-label="Công cụ hotspot">
        <Button className={!placement && !gizmoActive ? styles.toolActive : ""} aria-pressed={!placement && !gizmoActive} onClick={() => { setPlacement(null); setGizmoActive(false); }}>Select</Button>
        <Button className={placement === "add" ? styles.toolActive : ""} aria-label="Thêm điểm" aria-pressed={placement === "add"} disabled={!available} onClick={startAdd}>+ Place Hotspot on Surface</Button>
        <Button className={gizmoActive && gizmoMode === "translate" ? styles.toolActive : ""} aria-pressed={gizmoActive && gizmoMode === "translate"} disabled={!available || !selected || hiddenIds.includes(selected.id)} onClick={() => { setGizmoMode("translate"); setGizmoActive((value) => gizmoMode === "scale" ? true : !value); setPlacement(null); setPreview(false); }}>Move Gizmo</Button>
        <Button className={gizmoActive && gizmoMode === "scale" ? styles.toolActive : ""} aria-label="Chỉnh kích thước hotspot" aria-pressed={gizmoActive && gizmoMode === "scale"} disabled={!available || !selected || hiddenIds.includes(selected.id)} onClick={() => { setGizmoMode("scale"); setGizmoActive((value) => gizmoMode === "translate" ? true : !value); setPlacement(null); setPreview(false); }}>Size</Button>
        <Button disabled={!selected} onClick={() => setDeleting(true)}>Delete Hotspot</Button>
        <span className={styles.toolbarContext}>Perspective · {scene.use_interior_model ? "Interior" : "Exterior"}</span>
      </div>
      <p className={styles.viewportMeta}>{scene.title.toLocaleUpperCase("vi")} / {assetName.toLocaleUpperCase("vi")}</p>
      {placement && <div className={styles.placementNotice} role="status"><AimOutlined aria-hidden /><span>{placement === "add" ? "Bấm lên bề mặt mô hình để thêm hotspot." : "Bấm vị trí mới trên mô hình để di chuyển hotspot."}</span><Button type="text" size="small" icon={<CloseOutlined aria-hidden />} aria-label="Hủy chọn vị trí" onClick={cancelPlacement} /></div>}
      {(!hasModel || !engine || worldLoading || status) && <div className={styles.modelState} role="status"><AimOutlined aria-hidden /><p>{status || (!hasModel ? "Di sản chưa có mô hình 3D." : `Đang tải mô hình… ${Math.round(modelProgress * 100)}%`)}</p>{(!hasModel || status) && <small>Bạn vẫn có thể chỉnh nội dung hotspot có sẵn.</small>}{hasModel && status && <Button icon={<ReloadOutlined aria-hidden />} className={styles.retryModel} onClick={onRetryModel}>Thử tải lại mô hình</Button>}</div>}
      {preview && selected && <div className={styles.previewHost}><HighlightPanel key={selected.id} highlight={selected} highlights={draft.highlights} muted onClose={() => setPreview(false)} /></div>}
      <div className={styles.axisReference} aria-hidden><span>Y ↑</span><span>Z ↙ &nbsp; → X</span></div>
      <div className={styles.viewportFooter}><span>Kéo: xoay · Shift + kéo: di chuyển · Cuộn: thu phóng</span><span className={styles.feedback} role="status" aria-live="polite">{feedback || `${available ? "Mô hình đã tải" : "Chờ mô hình"} · ${draft.highlights.length - hiddenIds.length} hotspots`}</span></div>
    </section>

    <aside className={styles.rightPanel} aria-label="Thuộc tính highlight">
      {!selected ? <div className={styles.emptyInspector}><AimOutlined aria-hidden /><h2>Chọn một hotspot</h2><p>Chọn điểm trên mô hình hoặc trong danh sách để cấu hình nội dung.</p></div> : <>
        <div className={styles.inspectorHeading}><div><h2>Hotspot {String(draft.highlights.findIndex((point) => point.id === selectedId) + 1).padStart(2, "0")}</h2><small className={selectedProblems.length ? styles.invalidText : styles.validText}>Đang chọn · {selectedProblems.length ? "Chưa hợp lệ" : "Sẵn sàng"}</small></div><Button type="text" danger icon={<DeleteOutlined aria-hidden />} aria-label="Xóa highlight" onClick={() => setDeleting(true)} /></div>
        <Form form={form} name="highlight-properties" className={styles.inspectorBody} component="div" layout="vertical" requiredMark={false} colon={false} validateTrigger={["onChange", "onBlur"]}>
          <Form.Item className={styles.fieldLabel} label={<span>PopupTitle</span>} name="popup_title" rules={[{ required: true, whitespace: true, message: "Nhập tên hotspot." }]}><Input aria-label="Tiêu đề highlight"  onChange={(event) => update({ popup_title: event.target.value })} placeholder="Tên hotspot" /></Form.Item>
          <Form.Item className={styles.fieldLabel} label={<span>PopupText</span>} name="popup_text"><Input.TextArea aria-label="Nội dung highlight" rows={2}  onChange={(event) => update({ popup_text: event.target.value })} placeholder="Giới thiệu nội dung tại điểm này" /></Form.Item>
          <Form.Item className={styles.fieldLabel} label={<span>ArtifactKey · slug bắt buộc</span>} name="artifact_key" rules={[{ max: 120, message: "ArtifactKey tối đa 120 ký tự." }, { required: true, whitespace: true, message: "Nhập ArtifactKey." }, { pattern: /^[a-z0-9]+(?:-[a-z0-9]+)*$/, message: "Chỉ dùng a–z, 0–9 và dấu gạch nối." }]} validateStatus={artifactIssue ? "error" : undefined} help={null}><Input maxLength={120} aria-label="ArtifactKey" aria-invalid={Boolean(artifactIssue)} aria-describedby={artifactIssue ? "artifact-key-error" : undefined}  onChange={(event) => update({ artifact_key: event.target.value })} placeholder="vd: mai-lau-ngu-phung" /></Form.Item>
          {artifactIssue && <p id="artifact-key-error" className={`${styles.artifactError} ${styles.invalidText}`}>! {artifactIssue}</p>}
          <div className={styles.linkedRow}><span>Linked Knowledge Passage</span><Tooltip title={linkedSources ? `Guide Stories hiện có ${linkedSources} nguồn. Cần API quản trị xác nhận liên kết passage của hotspot.` : "Dữ liệu tour chưa có trạng thái liên kết passage của hotspot này."}><span className={styles.statusMuted}>Chưa xác minh</span></Tooltip></div>

          <NumericVector label="Vị trí điểm" legend="Transform · LensPos" value={selected.lens_pos} invalidAxes={invalidAxes} onChange={(value) => setVector("lens_pos", value)} />
          <div className={styles.fieldRow}>
            <CoordinateInput label="Kích thước hotspot" axis="Scale" value={toVector3(selected.lens_scale)?.x ?? 1} invalid={Boolean(toVector3(selected.lens_scale)?.toArray().some((value) => value <= 0))} onCommit={(value) => update({ lens_scale: [value, value, value] })} />
            <RotationInput key={selected.id} value={selected.lens_rot} onCommit={(value) => update({ lens_rot: value })} />
          </div>
          {coordinateIssue && <p className={styles.invalidText}>! {coordinateIssue}</p>}

          <div className={styles.formSection}><h3>Rich media</h3></div>
          <div className={styles.richMediaButtons}>
            <Button className={selected.media_type === "image" ? styles.toolActive : ""} aria-pressed={selected.media_type === "image"} onClick={() => setMediaType("image")}>+ Image</Button>
            <Button className={selected.media_type === "video" ? styles.toolActive : ""} aria-pressed={selected.media_type === "video"} onClick={() => setMediaType("video")}>+ Video</Button>
            <Button className={showAudio || selected.audio_url ? styles.toolActive : ""} aria-expanded={Boolean(showAudio || selected.audio_url)} onClick={() => setShowAudio((value) => !value)}>+ Audio</Button>
          </div>
          {selected.media_type && <div className={styles.mediaFields}><Form.Item className={styles.fieldLabel} label={<span>URL {selected.media_type === "video" ? "video" : "hình ảnh"}</span>} name="media_url" rules={[urlRule]}><Input type="url" aria-label="URL media"  onChange={(event) => update({ media_url: event.target.value || null })} placeholder="https://…" /></Form.Item><Button type="text" onClick={() => update({ media_url: null, media_type: null })}>Gỡ media</Button></div>}
          {(showAudio || selected.audio_url) && <div className={styles.mediaFields}><Form.Item className={styles.fieldLabel} label={<span>URL âm thanh</span>} name="audio_url" rules={[urlRule]}><Input type="url" aria-label="URL âm thanh"  onChange={(event) => update({ audio_url: event.target.value || null })} placeholder="https://…" /></Form.Item><Button type="text" onClick={() => { update({ audio_url: null }); setShowAudio(false); }}>Gỡ âm thanh</Button></div>}
          <div className={styles.fieldRow}><Form.Item className={styles.fieldLabel} label={<span>MediaAlt</span>} name="media_alt"><Input aria-label="Mô tả media"  onChange={(event) => update({ media_alt: event.target.value || null })} /></Form.Item><Form.Item className={styles.fieldLabel} label={<span>Credit</span>} name="media_credit"><Input aria-label="Nguồn media"  onChange={(event) => update({ media_credit: event.target.value || null })} /></Form.Item></div>
          <Form.Item className={styles.fieldLabel} label={<span>Guide Stories · Câu hỏi gợi mở</span>} name="guide_question"><Input aria-label="Câu hỏi Guide Stories"  onChange={(event) => { const stories = selected.guide_stories ?? []; const first = stories[0] ?? { id: `highlight-${selected.id}`, label: selected.popup_title || "Câu chuyện di sản", question: "", source_ids: [] }; update({ guide_stories: [{ ...first, question: event.target.value }, ...stories.slice(1)] }); }} /></Form.Item>

          <section className={styles.focusSection} aria-label="Focus Camera"><h3>Focus Camera</h3><div className={styles.focusButtons}><Button aria-label="Lấy góc camera hiện tại" onClick={capture} disabled={!available}>Set from Current View</Button><Button aria-label="Xem góc đã lưu" onClick={focus} disabled={!available || !selected.cam_pos || !selected.cam_target}>Preview Zoom</Button></div><p className={styles.fieldHint}>{selected.cam_pos && selected.cam_target ? "Đã có góc camera · Đường ngắm hiển thị trong viewport." : "Di chuyển đến góc mong muốn, sau đó chọn Set from Current View."}</p></section>
          <Collapse ghost className={styles.advancedCamera} items={[{ key: "details", label: "Tọa độ camera & vị trí bề mặt", children: <><NumericVector label="Vị trí camera" value={selected.cam_pos} onChange={(value) => setVector("cam_pos", value)} /><NumericVector label="Điểm nhìn camera" value={selected.cam_target} onChange={(value) => setVector("cam_target", value)} /><Button block aria-label="Chọn lại vị trí trên mô hình" disabled={!available} onClick={() => { setPlacement("move"); setGizmoActive(false); setPreview(false); }}>Đặt lại trên bề mặt</Button></> }]} />
          <Collapse ghost className={styles.advancedMedia} items={[{ key: "details", label: "Phụ đề", children: <><Form.Item className={styles.fieldLabel} label={<span>URL phụ đề</span>} name="captions_url" rules={[urlRule]}><Input type="url" aria-label="URL phụ đề"  onChange={(event) => update({ captions_url: event.target.value || null })} placeholder="https://…/captions.vtt" /></Form.Item></> }]} />
        </Form>
        <div className={styles.inspectorFooter}><p className={draftProblems.length ? styles.invalidText : styles.saveHint}>{selectedProblems[0] || (draftProblems.length ? "Hotspot khác còn lỗi. Chọn Kiểm tra cấu hình ở danh sách bên trái." : "Lưu nháp trên trình duyệt · Chưa đồng bộ máy chủ.")}</p><Tooltip title={saveExplanation}><span className={styles.saveControl}><Button block type="primary" disabled={!restored || draftProblems.length > 0} onClick={save}>Lưu hotspot</Button></span></Tooltip></div>
      </>}
    </aside>
    {issues.length > 0 && <div className={styles.validation}><Alert type="error" showIcon title="Kiểm tra lại cấu hình" description={<ul>{issues.map((issue) => <li key={issue}>{issue}</li>)}</ul>} closable onClose={() => setIssues([])} /></div>}
    <Modal open={reviewing} title="Kiểm tra cấu hình hotspot" footer={<Button onClick={() => setReviewing(false)}>Đóng</Button>} onCancel={() => setReviewing(false)}>
      <p className={styles.reviewIntro}>Hoàn thiện các trường dưới đây để lưu cấu hình. Chọn một hotspot để mở thuộc tính của điểm đó.</p>
      <div className={styles.issueList}>{draft.highlights.map((point, index) => pointProblems[index].length > 0 && <div className={styles.issueItem} key={point.id}><Button type="link" onClick={() => { select(point.id); setReviewing(false); }}>{index + 1}. {point.popup_title?.trim() || "Hotspot chưa đặt tên"}</Button><ul>{pointProblems[index].map((issue) => <li key={issue}>{issue.replace(/^(?:Hotspot|Highlight) \d+:?\s*/, "")}</li>)}</ul></div>)}</div>
    </Modal>
    <Modal open={Boolean(replacingMedia)} title="Thay loại media?" okText="Thay media" cancelText="Giữ media hiện tại" onCancel={() => setReplacingMedia(null)} onOk={() => { if (replacingMedia) update({ media_type: replacingMedia, media_url: null }); setReplacingMedia(null); }}><p>Đường dẫn media hiện tại sẽ được gỡ khỏi hotspot này. Nội dung, nguồn và âm thanh vẫn được giữ lại.</p></Modal>
    <Modal open={deleting} title="Xóa highlight?" okText="Xóa highlight" okButtonProps={{ danger: true }} cancelText="Giữ lại" onOk={remove} onCancel={() => setDeleting(false)}><p>Điểm “{selected?.popup_title || "chưa đặt tên"}” sẽ được xóa khỏi bản nháp của scene này.</p></Modal>
    <Modal open={resetting} title="Khôi phục cấu hình từ tour?" okText="Khôi phục" cancelText="Hủy" onOk={reset} onCancel={() => setResetting(false)}><p>Các thay đổi đang chỉnh sẽ được thay bằng cấu hình tour đã tải.</p></Modal>
  </div>;

}


type Vector3 = [number, number, number];


interface HighlightDraft {
  version: 1;
  heritageSlug: string;
  sceneKey: string;
  sceneId: number;
  interactiveId: number | null;
  highlights: HeritageInteractiveHighlight[];
}


type DraftAssociation = Pick<HighlightDraft,
  "heritageSlug" | "sceneKey" | "sceneId" | "interactiveId"
>;


function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}


function vector(value: unknown): Vector3 | null {
  if (!Array.isArray(value) && !record(value)) return null;
  if (record(value) && (Object.keys(value).length !== 3 ||
    !["x", "y", "z"].every((key) => Object.hasOwn(value, key)))) return null;
  const values: unknown[] = Array.isArray(value) ? value : [value.x, value.y, value.z];
  return values.length === 3 && values.every((part) => typeof part === "number" && Number.isFinite(part))
    ? values as Vector3 : null;
}


function nullableText(value: unknown): boolean {
  return value === null || typeof value === "string";
}


function safeUrl(value: unknown): boolean {
  if (value === null || value === undefined || value === "") return true;
  if (typeof value !== "string" || /[\\\u0000-\u0020\u007f]/.test(value)) return false;
  if (/^\/(?!\/)/.test(value)) return true;
  if (!/^https?:\/\//i.test(value)) return false;
  try {
    const url = new URL(value);
    return (url.protocol === "https:" || url.protocol === "http:") && !!url.hostname;
  } catch {
    return false;
  }
}


function validGuideStories(value: unknown): boolean {
  return value === undefined || Array.isArray(value) && value.every((story) => record(story) &&
    typeof story.id === "string" && typeof story.label === "string" &&
    typeof story.question === "string" && Array.isArray(story.source_ids) &&
    story.source_ids.every((source) => typeof source === "string"));
}


function validHighlight(value: unknown): value is HeritageInteractiveHighlight {
  if (!record(value) || !Number.isSafeInteger(value.id) ||
    typeof value.sort_order !== "number" || !Number.isFinite(value.sort_order) ||
    !["popup_title", "popup_text", "media_url"].every((key) => nullableText(value[key])) ||
    !["thumb_url", "media_type", "media_alt", "media_credit", "captions_url", "audio_url"]
      .every((key) => value[key] === undefined || nullableText(value[key])) ||
    !validGuideStories(value.guide_stories) || (value.artifact_key !== undefined && !nullableText(value.artifact_key))) return false;
  if (!["lens_pos", "lens_rot", "lens_scale", "cam_pos", "cam_target"]
    .every((key) => value[key] === null || vector(value[key]) !== null)) return false;
  const scale = vector(value.lens_scale);
  return (!scale || scale.every((part) => part > 0)) &&
    ["media_url", "thumb_url", "captions_url", "audio_url"].every((key) => safeUrl(value[key]));
}


function createHighlightDraft(
  heritageSlug: string,
  sceneKey: string,
  scene: HeritageScene,
  interactive: HeritageInteractive | null,
): HighlightDraft {
  return {
    version: 1,
    heritageSlug,
    sceneKey,
    sceneId: scene.id,
    interactiveId: interactive?.id ?? null,
    highlights: structuredClone(interactive?.highlights ?? []).map((point) => {
      if (point.media_type || !point.media_url) return point;
      const pathname = point.media_url.split(/[?#]/, 1)[0];
      const mediaType = /\.(?:avif|bmp|gif|jpe?g|png|svg|webp)$/i.test(pathname) ? "image"
        : /\.(?:mp4|m4v|mov|webm|ogv)$/i.test(pathname) ? "video" : null;
      return mediaType ? { ...point, media_type: mediaType } : point;
    })
      .sort((a, b) => a.sort_order - b.sort_order),
  };
}


function parseHighlightDraft(raw: string, expected: DraftAssociation): HighlightDraft | null {
  try {
    const draft: unknown = JSON.parse(raw);
    if (!record(draft) || draft.version !== 1 ||
      typeof draft.heritageSlug !== "string" || !draft.heritageSlug ||
      typeof draft.sceneKey !== "string" || !draft.sceneKey ||
      !Number.isSafeInteger(draft.sceneId) ||
      !(draft.interactiveId === null || Number.isSafeInteger(draft.interactiveId)) ||
      draft.heritageSlug !== expected.heritageSlug || draft.sceneKey !== expected.sceneKey ||
      draft.sceneId !== expected.sceneId || draft.interactiveId !== expected.interactiveId ||
      !Array.isArray(draft.highlights) || !draft.highlights.every(validHighlight) ||
      new Set(draft.highlights.map((highlight) => highlight.id)).size !== draft.highlights.length) return null;
    return draft as unknown as HighlightDraft;
  } catch {
    return null;
  }
}


function createHighlight(
  slots: HeritageInteractiveHighlight[],
  position: Vector3,
): HeritageInteractiveHighlight {
  if (!vector(position)) throw new Error("Tọa độ highlight phải có ba số hữu hạn.");
  const id = slots.reduce((minimum, item) => Math.min(minimum, item.id), 0) - 1;
  if (!Number.isSafeInteger(id)) throw new Error("Không thể tạo thêm mã highlight trong bản nháp này.");
  return {
    id,
    popup_title: "Highlight mới",
    popup_text: "",
    media_url: null,
    media_type: null,
    media_alt: null,
    media_credit: null,
    audio_url: null,
    captions_url: null,
    cam_pos: null,
    cam_target: null,
    lens_pos: [...position],
    lens_rot: [0, 0, 0],
    lens_scale: [1, 1, 1],
    sort_order: slots.reduce((maximum, item) => Math.max(maximum, item.sort_order), 0) + 1,
  };
}


function highlightDraftIssues(draft: HighlightDraft): string[] {
  let parsed: HighlightDraft | null;
  try { parsed = parseHighlightDraft(JSON.stringify(draft), draft); }
  catch { parsed = null; }
  if (!parsed) {
    const details = draft.highlights.flatMap((point, index) => {
      const errors: string[] = [];
      const label = "Hotspot " + (index + 1);
      (["media_url", "audio_url", "captions_url", "thumb_url"] as const).forEach((field) => {
        if (!safeUrl(point[field])) errors.push(label + ": " + { media_url: "URL media", audio_url: "URL âm thanh", captions_url: "URL phụ đề", thumb_url: "URL ảnh thu nhỏ" }[field] + " không hợp lệ.");
      });
      const scale = vector(point.lens_scale);
      if (point.lens_scale && (!scale || scale.some((part) => part <= 0))) errors.push(label + ": kích thước hotspot phải là số lớn hơn 0.");
      (["lens_pos", "lens_rot", "cam_pos", "cam_target"] as const).forEach((field) => {
        if (point[field] !== null && !vector(point[field])) errors.push(label + ": " + field + " cần đủ ba số hữu hạn.");
      });
      return errors;
    });
    return details.length ? details : ["Bản nháp chứa dữ liệu không hợp lệ. Kiểm tra tọa độ, kích thước và đường dẫn media."];
  }
  const issues: string[] = [];
  parsed.highlights.forEach((highlight, index) => {
    const label = `Highlight ${index + 1}`;
    if (!highlight.popup_title?.trim()) issues.push(`${label} cần có tiêu đề.`);
    if (!vector(highlight.lens_pos)) issues.push(`${label} cần có vị trí trên mô hình 3D.`);
    const camera = vector(highlight.cam_pos);
    const target = vector(highlight.cam_target);
    if (!!camera !== !!target) issues.push(`${label} cần có đủ vị trí camera và điểm nhìn.`);
    if (camera && target && camera.every((part, axis) => part === target[axis])) {
      issues.push(`${label} có vị trí camera trùng với điểm nhìn.`);
    }
    if (highlight.media_url && !["image", "video"].includes(highlight.media_type ?? "")) {
      issues.push(`${label} cần chọn loại media là ảnh hoặc video.`);
    }
  });
  return issues;
}



type EditorEngine = ReturnType<typeof createEditorEngine>;


function EditorCanvas({ modelUrl, onReady, onError, onProgress, viewportClassName }: {
  modelUrl: string | null;
  onReady: (engine: EditorEngine | null) => void;
  onError: (message: string) => void;
  onProgress: (progress: ModelProgress) => void;
  viewportClassName: string;
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  const callbacks = useRef({ onReady, onError, onProgress });
  callbacks.current = { onReady, onError, onProgress };

  useEffect(() => {
    callbacks.current.onReady(null);
    if (!hostRef.current || !modelUrl) return;
    let active = true;
    let engine: EditorEngine | null = null;
    try {
      engine = createEditorEngine(hostRef.current, modelUrl,
        (progress) => { if (active) callbacks.current.onProgress(progress); });
      const current = engine;
      void current.setWorldModel(modelUrl).then((loaded) => {
        if (!active) return;
        if (loaded) callbacks.current.onReady(current);
        else callbacks.current.onError("Không tải được mô hình 3D. Kiểm tra đường dẫn và kết nối rồi thử lại.");
      });
    } catch (cause) {
      callbacks.current.onError(cause instanceof Error ? cause.message : "Không thể khởi tạo mô hình 3D.");
    }
    return () => { active = false; engine?.dispose(); };
  }, [modelUrl]);

  return <div ref={hostRef} className={viewportClassName} />;
}


/** The admin editor owns its scene, controls and markers; tour playback stays independent. */
function createEditorEngine(host: HTMLDivElement, modelUrl: string, onProgress: (progress: ModelProgress) => void) {
  let renderer: THREE.WebGLRenderer;
  try {
    renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
  } catch {
    throw new Error("WEBGL_UNSUPPORTED");
  }
  const canvas = renderer.domElement;
  canvas.setAttribute("aria-label", "Model 3D — kéo ngang để xoay");
  canvas.style.width = "100%";
  canvas.style.height = "100%";
  canvas.style.display = "block";
  canvas.style.touchAction = "none";
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(50, 1, 0.01, 10000);
  camera.position.set(10, 8, 12);
  let environment: ReturnType<typeof createEnvironment>;
  let loader: ReturnType<typeof createModelLoader>;
  try {
    environment = createEnvironment(scene, renderer);
    loader = createModelLoader(renderer);
  } catch (cause) {
    renderer.dispose();
    renderer.forceContextLoss();
    throw cause;
  }
  host.appendChild(canvas);
  const selectedLabel = document.createElement("button");
  selectedLabel.type = "button";
  selectedLabel.className = styles.projectionLabel;
  selectedLabel.hidden = true;
  selectedLabel.style.bottom = "auto";
  selectedLabel.style.pointerEvents = "auto";
  selectedLabel.style.transform = "translateY(-50%)";
  host.appendChild(selectedLabel);
  // Register the gizmo before OrbitControls so an axis drag claims the pointer first.
  const transform = new TransformControls(camera, canvas);
  transform.setMode("translate");
  transform.setSpace("world");
  transform.setSize(0.8);
  transform.enabled = false;
  const transformHelper = transform.getHelper();
  transformHelper.name = "admin_highlight_transform";
  scene.add(transformHelper);
  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;
  controls.enableRotate = controls.enablePan = controls.enableZoom = true;
  const cameraController = createCameraController(camera, controls);
  const releaseCameraEditing = cameraController.enableEditing();
  const markerGroup = new THREE.Group();
  markerGroup.name = "admin_highlight_markers";
  scene.add(markerGroup);
  const markers = new Map<number, {
    sprite: THREE.Sprite;
    normal: THREE.CanvasTexture;
    selected: THREE.CanvasTexture;
    hover: THREE.CanvasTexture;
    selectedHover: THREE.CanvasTexture;
  }>();
  const worlds = new Map<string, { root: THREE.Object3D; cameras: THREE.Camera[]; bounds: THREE.Box3 }>();
  const grid = new THREE.GridHelper(1, 40, "#bdbdb5", "#cecec6");
  grid.name = "admin_workbench_grid";
  grid.visible = false;
  const gridMaterials = Array.isArray(grid.material) ? grid.material : [grid.material];
  gridMaterials.forEach((material) => {
    material.transparent = true;
    material.opacity = 0.42;
    material.depthWrite = false;
    material.toneMapped = false;
  });
  scene.add(grid);
  const focusGeometry = new THREE.BufferGeometry();
  const focusMaterial = new THREE.LineDashedMaterial({
    color: "#ed7a2f", dashSize: 0.2, gapSize: 0.13,
    transparent: true, opacity: 0.9, depthTest: false, depthWrite: false, toneMapped: false,
  });
  const focusLine = new THREE.Line(focusGeometry, focusMaterial);
  focusLine.name = "admin_highlight_camera_sightline";
  focusLine.renderOrder = 90;
  focusLine.visible = false;
  scene.add(focusLine);
  const highlightListeners = new Set<(point: HeritageInteractiveHighlight | null) => void>();
  const loadingListeners = new Set<(loading: boolean) => void>();
  const contextListeners = new Set<(lost: boolean) => void>();
  const raycaster = new THREE.Raycaster();
  const pointer = new THREE.Vector2();
  let items: HeritageInteractiveHighlight[] = [];
  let selectedId: number | null = null;
  let selectedLabelText = "";
  let hoveredId: number | null = null;
  let activeRoot: THREE.Object3D | null = null;
  let activeUrl: string | null = null;
  let requestedUrl: string | null = null;
  let worldToken = 0;
  let worldLoading = false;
  let contextLost = false;
  let disposed = false;
  let needsRender = true;
  let skyPreset: HeritageSkyPreset | null = null;
  let placement: ((position: [number, number, number]) => void) | null = null;
  let transformId: number | null = null;
  let transformCommit: ((position: [number, number, number]) => void) | null = null;
  let moveCommit: ((id: number, position: [number, number, number]) => void) | null = null;
  let markerDrag: { id: number; object: THREE.Object3D; plane: THREE.Plane; offset: THREE.Vector3 } | null = null;
  let transformStart: THREE.Vector3 | null = null;
  let transformStartScale = 1;
  let deferredHighlights: HeritageInteractiveHighlight[] | null = null;
  let gesture: { id: number; x: number; y: number; dragged: boolean } | null = null;
  let frame = 0;
  let lastFrame = 0;

  const invalidate = () => { needsRender = true; };
  const notifyLoading = (loading: boolean) => {
    worldLoading = loading;
    syncTransform();
    loadingListeners.forEach((listener) => listener(loading));
  };
  const unsubscribeProgress = loader.onProgress((url, progress) => {
    if (!disposed && worldLoading && url === requestedUrl) onProgress(progress);
  });
  const relaxZoom = () => {
    controls.minDistance = Math.min(camera.near * 2, camera.position.distanceTo(controls.target));
  };
  const resize = () => {
    if (disposed) return;
    const { width, height } = host.getBoundingClientRect();
    if (width <= 0 || height <= 0) return;
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    renderer.setSize(width, height, false);
    invalidate();
  };
  const observer = new ResizeObserver(resize);
  observer.observe(host);
  resize();

  function badgeTexture(number: number, state: "normal" | "selected" | "hover" | "selectedHover") {
    const surface = document.createElement("canvas");
    surface.width = surface.height = 256;
    const context = surface.getContext("2d");
    if (!context) throw new Error("Không tạo được nhãn highlight.");
    if (state === "hover" || state === "selectedHover") {
      const glow = context.createRadialGradient(128, 128, 78, 128, 128, 126);
      glow.addColorStop(0, "rgba(255,181,90,0.8)");
      glow.addColorStop(1, "rgba(255,181,90,0)");
      context.fillStyle = glow;
      context.fillRect(0, 0, 256, 256);
    }
    context.beginPath();
    context.arc(128, 128, 84, 0, Math.PI * 2);
    context.fillStyle = state === "selected" || state === "selectedHover" ? "#242424" : "#ffffff";
    context.fill();
    context.lineWidth = 7;
    context.strokeStyle = state === "normal" ? "#dddcd6" : "#ef8138";
    context.stroke();
    context.fillStyle = state === "selected" || state === "selectedHover" ? "#ffffff" : "#262626";
    context.font = "600 98px Arial, sans-serif";
    context.textAlign = "center";
    context.textBaseline = "middle";
    context.fillText(String(number), 128, 132);
    const texture = new THREE.CanvasTexture(surface);
    texture.colorSpace = THREE.SRGBColorSpace;
    return texture;
  }

  function refreshMarkers() {
    markers.forEach(({ sprite, normal, selected, hover, selectedHover }, id) => {
      const texture = id === selectedId ? id === hoveredId ? selectedHover : selected : id === hoveredId ? hover : normal;
      if (sprite.material.map !== texture) {
        sprite.material.map = texture;
        sprite.material.needsUpdate = true;
      }
    });
    canvas.style.cursor = transform.dragging ? "grabbing" : transform.enabled && transform.axis ? "move"
      : placement ? "crosshair" : hoveredId === null ? "grab" : "pointer";
    updateSelectedLabel();
    invalidate();
  }

  function updateSelectedLabel() {
    const sprite = selectedId === null ? null : markers.get(selectedId)?.sprite;
    if (!sprite || !selectedLabelText || disposed || contextLost || worldLoading) {
      selectedLabel.hidden = true;
      return;
    }
    camera.updateMatrixWorld();
    const position = sprite.getWorldPosition(new THREE.Vector3());
    const viewPosition = position.clone().applyMatrix4(camera.matrixWorldInverse);
    const projected = position.project(camera);
    if (viewPosition.z >= 0 || projected.z < -1 || projected.z > 1 || Math.abs(projected.x) > 1 || Math.abs(projected.y) > 1) {
      selectedLabel.hidden = true;
      return;
    }
    const width = host.clientWidth;
    const height = host.clientHeight;
    const x = (projected.x + 1) * width / 2;
    const y = (1 - projected.y) * height / 2;
    const radius = Math.abs(sprite.scale.x) * height / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2) * -viewPosition.z) * 84 / 256;
    selectedLabel.hidden = false;
    selectedLabel.style.pointerEvents = transform.enabled || placement ? "none" : "auto";
    const labelWidth = selectedLabel.offsetWidth;
    const right = x + radius + 8;
    const leftSide = x - radius - labelWidth - 8;
    const preferred = transform.enabled && leftSide >= 8 ? leftSide : right;
    const left = preferred + labelWidth <= width - 8 ? preferred : Math.max(8, leftSide);
    selectedLabel.style.left = `${left}px`;
    selectedLabel.style.top = `${Math.max(18, Math.min(height - 18, y))}px`;
  }

  function clearMarkers() {
    selectedLabel.hidden = true;
    transform.detach();
    markers.forEach(({ sprite, normal, selected, hover, selectedHover }) => {
      sprite.material.dispose();
      normal.dispose();
      selected.dispose();
      hover.dispose();
      selectedHover.dispose();
    });
    markers.clear();
    markerGroup.clear();
  }

  function syncTransform() {
    const sprite = transformId === null ? null : markers.get(transformId)?.sprite;
    const enabled = Boolean(sprite && transformCommit && !placement && !worldLoading && !contextLost);
    if (enabled && sprite) {
      if (transform.object !== sprite) transform.attach(sprite);
    } else {
      transform.detach();
    }
    transform.enabled = enabled;
    controls.enabled = !contextLost && !transform.dragging;
    invalidate();
  }

  function cancelTransform() {
    if (transform.dragging && transform.object && transformStart) {
      transform.object.position.copy(transformStart);
      transform.object.updateMatrixWorld();
    }
    deferredHighlights = null;
    transform.dragging = false;
    transform.axis = null;
    transformStart = null;
    controls.enabled = !contextLost;
    invalidate();
  }

  function applyHighlights(highlights: HeritageInteractiveHighlight[]) {
    clearMarkers();
    items = [...highlights].sort((a, b) => a.sort_order - b.sort_order);
    hoveredId = null;
    for (const [index, point] of items.entries()) {
      const position = toVector3(point.lens_pos);
      if (!position) continue;
      const normal = badgeTexture(index + 1, "normal");
      const selected = badgeTexture(index + 1, "selected");
      const hover = badgeTexture(index + 1, "hover");
      const selectedHover = badgeTexture(index + 1, "selectedHover");
      const sprite = new THREE.Sprite(new THREE.SpriteMaterial({
        map: normal, transparent: true, depthTest: false, depthWrite: false, toneMapped: false,
      }));
      sprite.name = `admin_highlight_${point.id}`;
      sprite.position.copy(position);
      const scale = toVector3(point.lens_scale) ?? new THREE.Vector3(1, 1, 1);
      sprite.scale.copy(scale).multiplyScalar(0.37);
      sprite.userData.highlightId = point.id;
      sprite.renderOrder = 100;
      markerGroup.add(sprite);
      markers.set(point.id, { sprite, normal, selected, hover, selectedHover });
    }
    if (!markers.has(selectedId ?? NaN)) selectedId = null;
    syncTransform();
    refreshMarkers();
  }

  function applyWorkbenchEnvironment() {
    environment.apply(skyPreset);
    // Preserve the authored light and environment map in the neutral editor studio.
    scene.background = new THREE.Color("#f1f0ed");
    const clouds = scene.getObjectByName("Tour clouds");
    if (clouds) clouds.visible = false;
  }
  applyWorkbenchEnvironment();

  function updateGrid(bounds: THREE.Box3) {
    const size = bounds.getSize(new THREE.Vector3());
    const center = bounds.getCenter(new THREE.Vector3());
    const span = Math.max(size.x, size.z, size.y * 0.5, 0.01) * 1.6;
    grid.scale.setScalar(span);
    grid.position.set(center.x, bounds.min.y - span * 0.0005, center.z);
    grid.visible = true;
  }

  function visibleMeshes() {
    const meshes: THREE.Mesh[] = [];
    activeRoot?.traverseVisible((object) => {
      if (!(object instanceof THREE.Mesh)) return;
      const materials = Array.isArray(object.material) ? object.material : [object.material];
      if (materials.some((material) => material.visible)) meshes.push(object);
    });
    return meshes;
  }

  function updateRay(event: PointerEvent) {
    const bounds = canvas.getBoundingClientRect();
    if (!bounds.width || !bounds.height) return false;
    pointer.set((event.clientX - bounds.left) / bounds.width * 2 - 1,
      -(event.clientY - bounds.top) / bounds.height * 2 + 1);
    if (Math.abs(pointer.x) > 1 || Math.abs(pointer.y) > 1) return false;
    camera.updateMatrixWorld();
    scene.updateMatrixWorld();
    raycaster.near = camera.near;
    raycaster.far = camera.far;
    raycaster.setFromCamera(pointer, camera);
    return true;
  }

  function markerHit() {
    return raycaster.intersectObjects([...markers.values()].map((marker) => marker.sprite), false)
      .find((hit) => hit.uv && Math.hypot(hit.uv.x - 0.5, hit.uv.y - 0.5) <= 88 / 256);
  }

  const onPointerDown = (event: PointerEvent) => {
    gesture = !contextLost && !worldLoading && event.button === 0 && event.isPrimary !== false
      ? { id: event.pointerId, x: event.clientX, y: event.clientY, dragged: false } : null;
    if (!gesture || placement || transform.axis !== null || !updateRay(event)) return;
    const hit = raycaster.intersectObjects([...markers.values()].map((marker) => marker.sprite), false)[0];
    if (!hit) return;
    const origin = hit.object.getWorldPosition(new THREE.Vector3());
    const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(camera.getWorldDirection(new THREE.Vector3()), origin);
    const point = raycaster.ray.intersectPlane(plane, new THREE.Vector3()) ?? origin;
    markerDrag = { id: hit.object.userData.highlightId as number, object: hit.object, plane, offset: origin.clone().sub(point) };
    controls.enabled = false;
    event.stopPropagation();
  };
  const onLabelPointerDown = (event: PointerEvent) => { event.stopPropagation(); };
  const onLabelClick = (event: MouseEvent) => {
    event.stopPropagation();
    const point = items.find((item) => item.id === selectedId) ?? null;
    if (point) highlightListeners.forEach((listener) => listener(point));
  };
  const cancelGesture = () => {
    if (markerDrag) {
      const drag = markerDrag;
      markerDrag = null;
      controls.enabled = !contextLost;
      const position = drag.object.getWorldPosition(new THREE.Vector3());
      if ([position.x, position.y, position.z].every(Number.isFinite)) moveCommit?.(drag.id, [position.x, position.y, position.z]);
    }
    gesture = null;
  };
  const onPointerMove = (event: PointerEvent) => {
    if (markerDrag && event.buttons) {
      if (updateRay(event)) {
        const point = raycaster.ray.intersectPlane(markerDrag.plane, new THREE.Vector3());
        if (point) { markerDrag.object.position.copy(point.add(markerDrag.offset)); invalidate(); }
      }
      return;
    }
    if (gesture && event.pointerId === gesture.id && Math.hypot(event.clientX - gesture.x, event.clientY - gesture.y) > 6) {
      gesture.dragged = true;
    }
    if (event.target !== canvas || event.buttons || placement || contextLost || worldLoading ||
      transform.dragging || (transform.enabled && transform.axis !== null)) return;
    const id = updateRay(event) ? markerHit()?.object.userData.highlightId as number | undefined : undefined;
    if ((id ?? null) !== hoveredId) { hoveredId = id ?? null; refreshMarkers(); }
  };
  const cancelInteraction = () => { if (markerDrag) cancelGesture(); else gesture = null; cancelTransform(); refreshMarkers(); };
  const onPointerLeave = () => { hoveredId = null; refreshMarkers(); };
  const onPointerUp = (event: PointerEvent) => {
    if (markerDrag) {
      const drag = markerDrag;
      markerDrag = null;
      controls.enabled = !contextLost;
      const position = drag.object.getWorldPosition(new THREE.Vector3());
      gesture = null;
      if ([position.x, position.y, position.z].every(Number.isFinite)) {
        const value: [number, number, number] = [position.x, position.y, position.z];
        items = items.map((point) => point.id === drag.id ? { ...point, lens_pos: value } : point);
        moveCommit?.(drag.id, value);
      }
      return;
    }
    const started = gesture;
    gesture = null;
    if (!started || contextLost || worldLoading || transform.dragging || event.button !== 0 || event.isPrimary === false ||
      event.pointerId !== started.id || started.dragged ||
      Math.hypot(event.clientX - started.x, event.clientY - started.y) > 6 || !updateRay(event)) return;
    if (placement) {
      const meshes = visibleMeshes();
      const hit = raycaster.intersectObjects(meshes, false).find((entry) => {
        const mesh = entry.object as THREE.Mesh;
        const material = Array.isArray(mesh.material) ? mesh.material[entry.face?.materialIndex ?? 0] : mesh.material;
        return material?.visible && [entry.point.x, entry.point.y, entry.point.z].every(Number.isFinite);
      });
      if (hit) placement([hit.point.x, hit.point.y, hit.point.z]);
    } else {
      const hit = markerHit();
      if (hit) {
        selectedId = hit.object.userData.highlightId as number;
        refreshMarkers();
        const point = items.find((item) => item.id === selectedId) ?? null;
        highlightListeners.forEach((listener) => listener(point));
      }
    }
  };
  const stopFlight = () => {
    if (cameraController.isFlying()) cameraController.restore(cameraController.snapshot());
  };
  const onTransformMouseDown = () => {
    gesture = null;
    hoveredId = null;
    transformStart = transform.object?.position.clone() ?? null;
    transformStartScale = transform.object ? transform.object.scale.x / 0.37 : 1;
    stopFlight();
    refreshMarkers();
  };
  const onTransformMouseUp = () => {
    const object = transform.object;
    if (!object || transformId === null || !transformCommit || !transformStart) return;
    const position = object.getWorldPosition(new THREE.Vector3());
    if (![position.x, position.y, position.z].every(Number.isFinite)) {
      object.position.copy(transformStart);
      invalidate();
      return;
    }
    const uniform = object.scale.x / 0.37;
    if (object.position.distanceToSquared(transformStart) < 1e-16 && Math.abs(uniform - transformStartScale) < 1e-4) return;
    const value: [number, number, number] = [position.x, position.y, position.z];
    items = items.map((point) => point.id === transformId ? { ...point, lens_pos: value } : point);
    if (deferredHighlights) {
      deferredHighlights = deferredHighlights.map((point) => point.id === transformId ? { ...point, lens_pos: value } : point);
    }
    transformCommit(value);
    invalidate();
  };
  const onTransformDraggingChanged = () => {
    controls.enabled = !contextLost && !transform.dragging;
    if (!transform.dragging) {
      transformStart = null;
      const pending = deferredHighlights;
      deferredHighlights = null;
      if (pending) applyHighlights(pending);
    }
    refreshMarkers();
  };
  const onTransformChange = () => {
    if (transform.axis !== null) hoveredId = null;
    refreshMarkers();
  };
  const onContextLost = (event: Event) => {
    event.preventDefault();
    contextLost = true;
    selectedLabel.hidden = true;
    gesture = null;
    cancelTransform();
    syncTransform();
    controls.enabled = false;
    contextListeners.forEach((listener) => listener(true));
  };
  const onContextRestored = () => {
    if (disposed) return;
    environment.dispose();
    environment = createEnvironment(scene, renderer);
    applyWorkbenchEnvironment();
    contextLost = false;
    syncTransform();
    contextListeners.forEach((listener) => listener(false));
    resize();
  };
  controls.addEventListener("change", invalidate);
  controls.addEventListener("start", stopFlight);
  transform.addEventListener("change", onTransformChange);
  transform.addEventListener("objectChange", onTransformMouseUp);
  transform.addEventListener("mouseDown", onTransformMouseDown);
  transform.addEventListener("mouseUp", onTransformMouseUp);
  transform.addEventListener("dragging-changed", onTransformDraggingChanged);
  selectedLabel.addEventListener("pointerdown", onLabelPointerDown);
  selectedLabel.addEventListener("click", onLabelClick);
  canvas.addEventListener("pointerdown", onPointerDown, true);
  canvas.addEventListener("pointerup", onPointerUp, true);
  canvas.addEventListener("pointerleave", onPointerLeave);
  canvas.addEventListener("webglcontextlost", onContextLost);
  canvas.addEventListener("webglcontextrestored", onContextRestored);
  window.addEventListener("pointermove", onPointerMove, true);
  window.addEventListener("pointercancel", cancelInteraction, true);
  window.addEventListener("blur", cancelInteraction);
  canvas.addEventListener("lostpointercapture", cancelGesture);

  const tick = (now: number) => {
    if (disposed) return;
    frame = requestAnimationFrame(tick);
    if (contextLost || document.hidden || now - lastFrame < 1000 / 30) return;
    const delta = Math.min((now - lastFrame) / 1000 || 1 / 30, 0.1);
    lastFrame = now;
    const flying = cameraController.update(delta);
    const moved = !flying && !transform.dragging && controls.update();
    const clouds = environment.update(delta);
    if (needsRender || flying || moved || clouds) {
      renderer.render(scene, camera);
      updateSelectedLabel();
      needsRender = false;
    }
  };
  frame = requestAnimationFrame(tick);

  return {
    defaultWorldUrl: () => modelUrl,
    setSky(preset: HeritageSkyPreset | null) {
      skyPreset = preset;
      if (!contextLost) applyWorkbenchEnvironment();
      invalidate();
    },
    async setWorldModel(url: string): Promise<boolean> {
      if (disposed) return false;
      const next = url.trim() || modelUrl;
      const token = ++worldToken;
      requestedUrl = next;
      gesture = null;
      cancelTransform();
      focusLine.visible = false;
      stopFlight();
      if (next === activeUrl && activeRoot) {
        notifyLoading(false);
        onProgress({ loaded: 0, total: 0, ratio: 1 });
        return true;
      }
      notifyLoading(true);
      onProgress({ loaded: 0, total: 0, ratio: 0 });
      try {
        let world = worlds.get(next);
        if (!world) {
          const gltf = await loader.load(next);
          if (disposed || token !== worldToken) return false;
          const bounds = new THREE.Box3().setFromObject(gltf.scene);
          if (bounds.isEmpty() || bounds.getSize(new THREE.Vector3()).lengthSq() < 1e-12 ||
            ![...bounds.min.toArray(), ...bounds.max.toArray()].every(Number.isFinite)) return false;
          world = { root: gltf.scene, cameras: gltf.cameras, bounds };
          worlds.set(next, world);
        }
        if (disposed || token !== worldToken) return false;
        // Preserve every authored model transform and all world-space highlight coordinates.
        if (activeRoot) scene.remove(activeRoot);
        scene.add(world.root);
        activeRoot = world.root;
        activeUrl = next;
        updateGrid(world.bounds);
        cameraController.fit(world.root);
        relaxZoom();
        onProgress({ loaded: 0, total: 0, ratio: 1 });
        invalidate();
        return true;
      } catch {
        // Keep the last working world visible; the caller disables placement after failure.
        return false;
      } finally {
        if (!disposed && token === worldToken) notifyLoading(false);
      }
    },
    flyCameraPreset(preset: HeritageCamera, zoom = false, duration = 1.6) {
      const position = toVector3(zoom ? preset.zoom_position : preset.start_position);
      const target = toVector3(zoom ? preset.zoom_target : preset.start_target);
      if (!position || !target || position.distanceToSquared(target) < 1e-12) return false;
      const applied = cameraController.flyToPreset(preset, zoom, duration);
      relaxZoom();
      invalidate();
      return applied;
    },
    useGLBCamera(name: string, duration = 0) {
      const wanted = name.trim().toLowerCase();
      const source = worlds.get(activeUrl ?? "")?.cameras.find((item) => item.name.trim().toLowerCase() === wanted);
      if (!(source instanceof THREE.PerspectiveCamera) || !activeRoot) return false;
      activeRoot.updateWorldMatrix(true, true);
      const targets = new Set([`${wanted}_target`, `${wanted}.target`, "cam_target", "camera_target", "cameratarget", "target"]);
      let target: THREE.Vector3 | null = null;
      activeRoot.traverse((object) => {
        if (!target && object !== activeRoot && targets.has(object.name.trim().toLowerCase())) {
          target = object.getWorldPosition(new THREE.Vector3());
        }
      });
      if (!target) {
        const probe = new THREE.Raycaster(source.getWorldPosition(new THREE.Vector3()), source.getWorldDirection(new THREE.Vector3()));
        target = probe.intersectObjects(visibleMeshes(), false)[0]?.point.clone() ?? null;
      }
      cameraController.useGLBCamera(source, target, duration);
      relaxZoom();
      invalidate();
      return true;
    },
    getCameraPose: cameraController.snapshot,
    getModelBounds: () => worlds.get(activeUrl ?? "")?.bounds.clone() ?? null,
    setFocusCamera(pose: { position: [number, number, number]; target: [number, number, number] } | null) {
      const position = toVector3(pose?.position ?? null);
      const target = toVector3(pose?.target ?? null);
      focusLine.visible = Boolean(position && target && position.distanceToSquared(target) > 1e-12);
      if (position && target && focusLine.visible) {
        focusGeometry.setFromPoints([position, target]);
        const distance = position.distanceTo(target);
        focusMaterial.dashSize = distance / 24;
        focusMaterial.gapSize = distance / 40;
        focusLine.computeLineDistances();
        focusGeometry.computeBoundingSphere();
      }
      invalidate();
    },
    setInteractiveHighlights(highlights: HeritageInteractiveHighlight[]) {
      if (transform.dragging) { deferredHighlights = [...highlights]; return; }
      applyHighlights(highlights);
    },
    selectHighlight(id: number | null) {
      selectedId = id !== null && markers.has(id) ? id : null;
      refreshMarkers();
    },
    setSelectedLabel(text: string) {
      selectedLabelText = text.trim();
      selectedLabel.textContent = selectedLabelText;
      selectedLabel.setAttribute("aria-label", selectedLabelText ? `Chọn hotspot ${selectedLabelText}` : "Chọn hotspot");
      updateSelectedLabel();
      invalidate();
    },
    setHighlightTransform(id: number | null, onCommit: ((position: [number, number, number]) => void) | null) {
      if (transformId !== id || !onCommit) cancelTransform();
      transformId = id;
      transformCommit = onCommit;
      gesture = null;
      syncTransform();
      refreshMarkers();
    },
    setHighlightGizmoMode(mode: "translate" | "scale") { transform.setMode(mode); invalidate(); },
    setHighlightMove(onCommit: ((id: number, position: [number, number, number]) => void) | null) { moveCommit = onCommit; },
    readLiveHighlight() {
      const object = markerDrag?.object ?? transform.object;
      const id = markerDrag?.id ?? transformId;
      if (!object || id === null) return null;
      const position = object.getWorldPosition(new THREE.Vector3());
      const uniform = object.scale.x / 0.37;
      if (![position.x, position.y, position.z].every(Number.isFinite) || !(uniform > 0)) return null;
      return { id, position: [position.x, position.y, position.z] as [number, number, number], scale: [uniform, uniform, uniform] as [number, number, number] };
    },
    onHighlightSelect(listener: (point: HeritageInteractiveHighlight | null) => void) {
      highlightListeners.add(listener);
      return () => { highlightListeners.delete(listener); };
    },
    onWorldLoadingChange(listener: (loading: boolean) => void) {
      loadingListeners.add(listener);
      listener(worldLoading);
      return () => { loadingListeners.delete(listener); };
    },
    onContextLostChange(listener: (lost: boolean) => void) {
      contextListeners.add(listener);
      listener(contextLost);
      return () => { contextListeners.delete(listener); };
    },
    setHighlightPlacement(callback: ((position: [number, number, number]) => void) | null) {
      if (callback) cancelTransform();
      placement = callback;
      gesture = null;
      hoveredId = null;
      syncTransform();
      refreshMarkers();
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      worldToken += 1;
      cancelAnimationFrame(frame);
      observer.disconnect();
      controls.removeEventListener("change", invalidate);
      controls.removeEventListener("start", stopFlight);
      transform.removeEventListener("change", onTransformChange);
      transform.removeEventListener("objectChange", onTransformMouseUp);
      transform.removeEventListener("mouseDown", onTransformMouseDown);
      transform.removeEventListener("mouseUp", onTransformMouseUp);
      transform.removeEventListener("dragging-changed", onTransformDraggingChanged);
      selectedLabel.removeEventListener("pointerdown", onLabelPointerDown);
      selectedLabel.removeEventListener("click", onLabelClick);
      canvas.removeEventListener("pointerdown", onPointerDown, true);
      canvas.removeEventListener("pointerup", onPointerUp, true);
      canvas.removeEventListener("pointerleave", onPointerLeave);
      canvas.removeEventListener("lostpointercapture", cancelGesture);
      canvas.removeEventListener("webglcontextlost", onContextLost);
      canvas.removeEventListener("webglcontextrestored", onContextRestored);
      window.removeEventListener("pointermove", onPointerMove, true);
      window.removeEventListener("pointercancel", cancelInteraction, true);
      window.removeEventListener("blur", cancelInteraction);
      unsubscribeProgress();
      highlightListeners.clear();
      loadingListeners.clear();
      contextListeners.clear();
      placement = null;
      gesture = null;
      transformCommit = null;
      deferredHighlights = null;
      releaseCameraEditing();
      controls.dispose();
      clearMarkers();
      transform.dispose();
      scene.remove(transformHelper);
      grid.geometry.dispose();
      gridMaterials.forEach((material) => material.dispose());
      focusGeometry.dispose();
      focusMaterial.dispose();
      environment.dispose();
      loader.dispose();
      worlds.clear();
      scene.clear();
      renderer.renderLists.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
      selectedLabel.remove();
      canvas.remove();
    },
  };
}
