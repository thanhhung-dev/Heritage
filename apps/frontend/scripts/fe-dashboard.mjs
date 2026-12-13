import { readFile, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { percentile } from './benchmark-3d-utils.mjs';

export const escapeHtml = value => String(value ?? '—').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
const num = (value, digits = 0) => Number.isFinite(value) ? value.toLocaleString('vi-VN', { maximumFractionDigits: digits }) : '—';
const cell = value => `<td>${escapeHtml(value)}</td>`;
const table = (headers, rows) => `<div class="scroll"><table><thead><tr>${headers.map(h => `<th scope="col">${escapeHtml(h)}</th>`).join('')}</tr></thead><tbody>${rows.map(row => `<tr>${row.map(cell).join('')}</tr>`).join('')}</tbody></table></div>`;

export function summarizeLocal(ui, three) {
  return {
    origin: ui.origin, deviceNote: ui.deviceNote,
    pages: ui.pages.map(p => ({ mode: p.mode, path: p.path, status: p.status, result: p.result, errors: p.errors.length, overflow: p.metrics.horizontalOverflow, lcpMs: p.metrics.lcpMs, cls: p.metrics.cls })),
    mobileTour: { result: ui.mobileTour?.result, scenes: ui.mobileTour?.scenes.length },
    threeOrigin: three.origin, machine: three.machine, startedAt: three.startedAt,
    runs: three.runs.map(r => ({ cache: r.cache, status: r.status, modelReadyMs: r.loadMarksMsSinceNavigation?.['model-ready'], errors: r.errors.length, requestFailures: r.requestFailures.length, scenes: r.scenes.map(s => ({ path: s.scenePath, ...s.summary })) })),
  };
}

export function outcome(report) {
  if (!report) return 'Chưa chạy';
  if (report.status === 'running') return 'Đang chạy';
  if (report.status !== 'complete') return `Chưa hoàn tất: ${report.reason ?? report.status}`;
  const last = report.stages.at(-1);
  if (!last || !last.complete || report.journeysFailed || report.browserErrors || report.httpErrors || report.networkErrors) return 'Đã kết thúc; có lỗi hoặc thiếu bằng chứng';
  if (last.target < 1000 || last.minLive < 1000) return 'Hoàn tất mức đã chọn; chưa đạt 1.000 phiên';
  return 'Đã giữ 1.000 phiên; xem thời lượng và số lượt hoàn tất';
}

export function timelineSvg(points) {
  if (!points.length) return '<p>Chưa có mẫu tải.</p>';
  const maxTime = Math.max(1, ...points.map(p => p.elapsedSec));
  const maxUsers = Math.max(1, ...points.map(p => Math.max(p.target, p.live)));
  const coords = key => points.map(p => `${(55 + p.elapsedSec / maxTime * 700).toFixed(1)},${(205 - p[key] / maxUsers * 170).toFixed(1)}`).join(' ');
  return `<svg viewBox="0 0 800 250" role="img" aria-label="Số phiên đồng thời theo thời gian. Mục tiêu nét đứt, thực tế nét liền."><text x="10" y="25">Phiên</text><text x="10" y="45">${num(maxUsers)}</text><text x="30" y="210">0</text><text x="55" y="238">0 s</text><text x="690" y="238">${num(maxTime)} s</text><polyline points="${coords('target')}" fill="none" stroke="var(--secondary)" stroke-width="3" stroke-dasharray="7 5"/><polyline points="${coords('live')}" fill="none" stroke="var(--primary)" stroke-width="3"/></svg><p class="small">Nét liền: phiên mở thực tế · Nét đứt: mục tiêu</p>`;
}

export function renderDashboard({ local, load } = {}) {
  const metric = (label, value, note) => `<article><span>${escapeHtml(label)}</span><strong>${escapeHtml(value)}</strong><small>${escapeHtml(note)}</small></article>`;
  const localSection = local ? `<section><h2>Đối chiếu local</h2><p>${escapeHtml(local.origin)} · ${escapeHtml(local.machine.cpu)} · mobile giả lập, chưa đo điện thoại thật</p>
    ${table(['Thiết bị', 'Trang', 'HTTP', 'Kết quả', 'LCP (ms)', 'CLS', 'Tràn ngang'], local.pages.map(p => [p.mode, p.path, p.status, p.result, num(p.lcpMs), num(p.cls, 4), p.overflow ? 'Có' : 'Không']))}
    <h3>Tour Tự Đức trên desktop local</h3>${table(['Cache', 'Trạng thái', 'Model ready (s)', 'Scene', 'Render FPS', 'Gap >100 ms'], local.runs.flatMap(r => r.scenes.map(s => [r.cache, r.status, num(r.modelReadyMs / 1000, 2), s.path, num(s.renderedFps, 1), s.gapsOver100Ms])))}
    <p class="small">Model ready tính từ navigation. Render FPS là số lần render/cửa sổ đo. Có ${local.runs.reduce((n, r) => n + r.requestFailures, 0)} request bị hủy/lỗi được lưu trong báo cáo gốc; cần đối chiếu retry. Kết quả local không chứng minh tải deploy.</p></section>` : '';
  const loadSection = load ? `<p><b>${escapeHtml(outcome(load))}</b></p><p>${escapeHtml(load.origin)} · bắt đầu ${escapeHtml(load.startedAt)} · ${escapeHtml(load.browserVersion ?? 'chưa mở browser')}</p>
    <div class="metrics">${metric('Phiên mở cao nhất', num(load.peakLive), 'Browser context riêng, một trang/phiên')}${metric('Lượt hoàn tất / thất bại', `${num(load.journeysCompleted)} / ${num(load.journeysFailed)}`, 'Mỗi lượt: 3 trang và tour 3 scene')}${metric('Lỗi JS / HTTP / mạng', `${num(load.browserErrors)} / ${num(load.httpErrors)} / ${num(load.networkErrors)}`, 'Đếm sự kiện; request hủy được ghi riêng')}</div>
    <section><h2>Tải theo thời gian</h2>${timelineSvg(load.timeline)}${table(['Mục tiêu', 'Phiên tối thiểu khi giữ tải', 'Giữ tải (s)', 'Lượt OK / lỗi', 'Trạng thái'], load.stages.map(s => [s.target, s.minLive ?? '—', num(s.heldSec, 1), `${s.completed ?? 0} / ${s.failed ?? 0}`, s.complete ? 'Hoàn tất' : 'Chưa hoàn tất']))}</section>
    <section><h2>Thời gian đo trên deploy</h2>${table(['Phép đo', 'Số mẫu', 'p50 (ms)', 'p95 (ms)', 'p99 (ms)'], Object.entries(load.metrics).map(([key, m]) => [key, m.count, num(m.p50), num(m.p95), num(m.p99)]))}
    <p class="small">Trang: navigation đến DOMContentLoaded. Model ready: từ navigation tour. Percentile của tối đa 20.000 mẫu gần nhất mỗi phép đo, kể cả ramp; chưa tách cache. LCP/CLS từng navigation nằm trong pages.jsonl. FPS đo riêng bằng benchmark-3d.mjs để tránh tranh GPU giữa các phiên.</p></section>
    <section><h2>Máy tạo tải</h2><p>${escapeHtml(load.machine.cpu)} · ${num(load.machine.logicalCpus)} CPU logic · ${num(load.machine.totalMemoryBytes / 2 ** 30, 1)} GiB RAM · headless Chrome</p>
    <p>Mẫu cuối: CPU ${num(load.timeline.at(-1)?.cpuPercent, 1)}% · RAM trống ${num(load.timeline.at(-1)?.freeMemoryPercent, 1)}% · event loop lag ${num(load.timeline.at(-1)?.lagMs)} ms.</p>
    <p class="small">Đây là phiên trình duyệt độc lập trong các tiến trình Chrome dùng chung máy. Không tương đương 1.000 thiết bị vật lý hoặc 1.000 tiến trình Chrome. Cần metrics phía server để xác định nghẽn ở server.</p></section>
    <section><h2>Giới hạn phép đo</h2><p>generator_saturated: chạm điều kiện bảo vệ máy tạo tải. RAM trống dưới 8% là ngưỡng thận trọng, chưa tính đầy đủ cache có thể thu hồi trên macOS; chưa chứng minh website quá tải. Xem timeline.jsonl để xác định chỉ số đã chạm ngưỡng.</p></section>
    <section><h2>Sự kiện gần nhất</h2>${table(['Loại', 'Chi tiết'], load.events.map(e => [e.type, e.detail]))}</section>` : `<section><h2>FE deploy · mục tiêu 1.000 phiên</h2><p><b>Chưa chạy — đang chờ URL deploy và máy tạo tải.</b></p><p>Chưa có số liệu lỗi, độ trễ hoặc số phiên đồng thời trên deploy.</p></section>`;
  return `<!doctype html><html lang="vi"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">${load?.status === 'running' ? '<meta http-equiv="refresh" content="5">' : ''}<title>Heritage · Báo cáo FE</title>
    <style>:root{color-scheme:light dark;--bg:#f5f7fa;--fg:#182836;--surface:#fff;--line:#d6dfe6;--primary:#007663;--secondary:#946400}@media(prefers-color-scheme:dark){:root{--bg:#101d26;--fg:#e4edf4;--surface:#192b38;--line:#3d5362;--primary:#5ed9bd;--secondary:#e8bf69}}*{box-sizing:border-box}body{background:var(--bg);color:var(--fg);font:16px/1.6 system-ui;margin:0}main{max-width:1160px;margin:auto;padding:28px}h1{font-size:30px}h2{font-size:22px}h3{font-size:18px}h1,h2,h3,p{margin:0 0 16px}header{padding:10px 0 24px}section{margin-top:24px;padding:24px;background:var(--surface);border-radius:12px}.metrics{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:16px;margin:24px 0}article{padding:20px;background:var(--surface);border-radius:12px}strong{display:block;font-size:30px;color:var(--primary);font-variant-numeric:tabular-nums}small,.small{font-size:14px}small{display:block}.scroll{overflow-x:auto}table{border-collapse:collapse;width:100%;min-width:680px;font-size:14px;margin:14px 0}th,td{padding:12px 8px;text-align:left;border-bottom:1px solid var(--line);overflow-wrap:normal}td{font-variant-numeric:tabular-nums}svg{width:100%;height:auto}svg text{fill:var(--fg);font:14px system-ui}p{overflow-wrap:anywhere}@media(max-width:520px){main{padding:16px}section{padding:16px}h1{font-size:25px}}@media print{section{break-inside:avoid}body{font-size:12px}main{padding:0}}</style></head>
    <body><main><header><p>HERITAGE / QUALITY REPORT</p><h1>Kiểm thử frontend</h1><p>Ngày xuất báo cáo: ${escapeHtml(new Date().toLocaleDateString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' }))} · Local và deploy có bằng chứng riêng</p></header>${loadSection}${localSection}<footer><p class="small">Số liệu quan sát của từng lượt chạy; chưa phải cam kết sức chứa hoặc hiệu năng điện thoại thật.</p></footer></main></body></html>`;
}

export function metricSummary(values) {
  return { count: values.length, p50: percentile(values, 0.5), p95: percentile(values, 0.95), p99: percentile(values, 0.99) };
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const arg = name => { const i = process.argv.indexOf(name); return i >= 0 ? process.argv[i + 1] : undefined; };
  const output = arg('--output');
  if (!output) throw Error('Provide --output DIR [--ui FILE --three FILE] [--load FILE]');
  const json = async name => JSON.parse(await readFile(arg(name), 'utf8'));
  const local = arg('--ui') && arg('--three') ? summarizeLocal(await json('--ui'), await json('--three')) : undefined;
  const load = arg('--load') ? await json('--load') : undefined;
  await mkdir(output, { recursive: true });
  await writeFile(path.join(output, 'dashboard.html'), renderDashboard({ local, load }));
  if (local) await writeFile(path.join(output, 'local-summary.json'), JSON.stringify(local, null, 2));
  console.log(path.resolve(output, 'dashboard.html'));
}
