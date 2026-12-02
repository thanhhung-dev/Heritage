"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import type { WaterPreviewController, WaterPreviewStats } from "./preview-engine";
import type { WaterPreviewSettings } from "./preview-policy";
import styles from "./water-preview.module.css";

const INITIAL_SETTINGS: WaterPreviewSettings = { quality: "auto", lighting: "day", seaState: "river", waves: 0.65, foam: 0.35, paused: false };
const QUALITY_LABELS = { economy: "Nhẹ", balanced: "Cân bằng", high: "Cao" };

export default function WaterPreview() {
  const host = useRef<HTMLDivElement>(null);
  const controller = useRef<WaterPreviewController | null>(null);
  const [settings, setSettings] = useState(INITIAL_SETTINGS);
  const latest = useRef(settings);
  latest.current = settings;
  const [stats, setStats] = useState<WaterPreviewStats | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setError(null);
    setStats(null);
    const failed = (cause: unknown) => {
      if (cancelled) return;
      controller.current?.dispose();
      controller.current = null;
      setError(cause instanceof Error ? cause.message : "Không thể khởi tạo mặt nước trên thiết bị này.");
    };
    // WebGPU/TSL and the FFT library are downloaded only on this preview route.
    void import("./preview-engine").then(({ mountWaterPreview }) => {
      if (cancelled || !host.current) return;
      controller.current = mountWaterPreview(host.current, latest.current,
        (value) => { if (!cancelled) setStats(value); }, failed);
    }).catch(failed);
    return () => {
      cancelled = true;
      controller.current?.dispose();
      controller.current = null;
    };
  }, [attempt]);

  useEffect(() => {
    // Rebuild spectra once after a slider settles, not on every pointer event.
    const timer = window.setTimeout(() => {
      try { controller.current?.configure(settings); }
      catch (cause) {
        controller.current?.dispose();
        controller.current = null;
        setError(cause instanceof Error ? cause.message : "Không áp dụng được cấu hình nước.");
      }
    }, 180);
    return () => window.clearTimeout(timer);
  }, [settings]);

  return <main className={styles.page}>
    <div className={styles.canvas} ref={host} />
    <div className={styles.shade} />
    <header className={styles.header}>
      <Link href="/" className={styles.brand}>H<span>HeritageGraph</span></Link>
      <span className={styles.badge}>WATER LAB</span>
      <Link href="/" className={styles.back}>Về trang chủ ↗</Link>
    </header>
    <div className={styles.intro}>
      <p className={styles.eyebrow}>THREE.JS WATER FREE</p>
      <h1>Xem thử mặt nước</h1>
      <p>Từ sông êm đến sóng bão, từ ban ngày đến đêm.<br />Kéo để xoay · Cuộn để đến gần.</p>
    </div>
    {!stats && !error && <div className={styles.status} role="status">Đang chuẩn bị mặt nước…</div>}
    {error && <div className={styles.status} role="alert">
      <h2>Chưa mở được bản preview</h2><p>{error}</p>
      <button type="button" onClick={() => setAttempt((value) => value + 1)}>Thử lại</button>
    </div>}
    <aside className={styles.controls} aria-label="Cấu hình xem thử mặt nước">
      <p className={styles.eyebrow}>ĐIỀU CHỈNH TRỰC TIẾP</p>
      <h2>{settings.seaState === "storm" ? "Sóng bão, cuộn mạnh" : "Nước sông, gợn nhẹ"}</h2>
      <label className={styles.field}>Chất lượng
        <select value={settings.quality} onChange={(event) => setSettings({ ...settings,
          quality: event.target.value as WaterPreviewSettings["quality"] })}>
          <option value="auto">Tự động · khuyên dùng</option>
          <option value="economy">Nhẹ · ưu tiên hiệu năng</option>
          <option value="balanced">Cân bằng</option>
          <option value="high">Cao · nhiều chi tiết</option>
        </select>
      </label>
      <p className={styles.help}>Tự động bắt đầu ở mức Cân bằng và giảm tải khi tốc độ vẽ thấp kéo dài.</p>
      <div className={styles.field}><span>Trạng thái mặt nước</span>
        <div className={styles.segmented} role="group" aria-label="Chọn trạng thái sóng">
          <button type="button" aria-pressed={settings.seaState === "river"}
            onClick={() => setSettings({ ...settings, seaState: "river", waves: 0.65, foam: 0.35 })}>Sông êm</button>
          <button type="button" aria-pressed={settings.seaState === "storm"}
            onClick={() => setSettings({ ...settings, seaState: "storm", waves: 1, foam: 0.85 })}>Bão</button>
        </div>
      </div>
      <label className={styles.field}>Độ mạnh sóng <output>{settings.waves.toFixed(2)}×</output>
        <input type="range" min={0} max={3} step={0.05} value={settings.waves}
          onChange={(event) => setSettings({ ...settings, waves: Number(event.target.value) })} />
      </label>
      <p className={styles.help}>Mức 1× theo trạng thái đã chọn. Chọn Bão rồi tăng đến 3× để thử sóng lớn hơn.</p>
      <label className={styles.field}>Lượng bọt <output>{Math.round(settings.foam * 100)}%</output>
        <input type="range" min={0} max={1} step={0.05} value={settings.foam}
          onChange={(event) => setSettings({ ...settings, foam: Number(event.target.value) })} />
      </label>
      <div className={styles.field}><span>Ánh sáng</span>
        <div className={styles.segmented} role="group" aria-label="Chọn ánh sáng">
          <button type="button" aria-pressed={settings.lighting === "day"} onClick={() => setSettings({ ...settings, lighting: "day" })}>Ban ngày</button>
          <button type="button" aria-pressed={settings.lighting === "sunset"} onClick={() => setSettings({ ...settings, lighting: "sunset" })}>Hoàng hôn</button>
          <button type="button" aria-pressed={settings.lighting === "night"} onClick={() => setSettings({ ...settings, lighting: "night" })}>Ban đêm</button>
        </div>
      </div>
      <button className={styles.pause} type="button" aria-pressed={settings.paused}
        onClick={() => setSettings({ ...settings, paused: !settings.paused })}>{settings.paused ? "Tiếp tục chuyển động" : "Tạm dừng chuyển động"}</button>
      {stats?.reducedMotion && <p className={styles.help}>Đang giữ nước đứng yên theo tùy chọn giảm chuyển động của thiết bị.</p>}
      <p className={styles.note}>Bản thử kỹ thuật độc lập, chưa dùng model Cầu Rồng. Không ghi database.</p>
      <a className={styles.source} href="https://github.com/baditaflorin/threejs-water-free" target="_blank" rel="noreferrer">Water Free · Florin Badita · MIT ↗</a>
    </aside>
    <div className={styles.metrics} aria-label="Hiệu năng đo được">
      <span><strong>{stats ? stats.fps : "—"}</strong> FPS đo được</span>
      <span>{stats ? QUALITY_LABELS[stats.quality] : "Đang tải"} · {stats?.backend ?? "Renderer"}</span>
      <span>FFT {stats ? stats.simulationMs.toFixed(1) : "—"} ms · DPR {stats ? stats.pixelRatio.toFixed(2) : "—"}</span>
    </div>
  </main>;
}
