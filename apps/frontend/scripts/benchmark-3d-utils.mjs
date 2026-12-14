export function percentile(values, fraction) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.max(0, Math.ceil(sorted.length * fraction) - 1)];
}

export function summarizeFrames(frames, start, end) {
  const selected = frames.filter(frame => frame.at >= start && frame.at <= end);
  const intervals = selected.slice(1).map((frame, index) => frame.at - selected[index].at);
  return {
    durationMs: end - start,
    renderedFrames: selected.length,
    renderedFps: end > start ? selected.length * 1000 / (end - start) : null,
    frameIntervalP50Ms: percentile(intervals, 0.5),
    frameIntervalP95Ms: percentile(intervals, 0.95),
    frameIntervalP99Ms: percentile(intervals, 0.99),
    gapsOver100Ms: intervals.filter(ms => ms > 100).length,
    cpuSubmitP50Ms: percentile(selected.map(frame => frame.cpuMs), 0.5),
    cpuSubmitP95Ms: percentile(selected.map(frame => frame.cpuMs), 0.95),
    pixelRatioMin: selected.length ? Math.min(...selected.map(frame => frame.pixelRatio)) : null,
    pixelRatioMax: selected.length ? Math.max(...selected.map(frame => frame.pixelRatio)) : null,
    maxDrawCalls: selected.length ? Math.max(...selected.map(frame => frame.calls)) : null,
    maxTriangles: selected.length ? Math.max(...selected.map(frame => frame.triangles)) : null,
  };
}

/** Remove signed asset credentials from exported resource names. */
export function publicUrl(value) {
  try { const url = new URL(value); return url.origin + url.pathname; }
  catch { return '[invalid URL]'; }
}

export function toCsv(rows) {
  if (!rows.length) return '';
  const keys = [...new Set(rows.flatMap(row => Object.keys(row)))];
  const cell = value => '"' + String(value ?? '').replaceAll('"', '""') + '"';
  return [keys.map(cell).join(','), ...rows.map(row => keys.map(key => cell(row[key])).join(','))].join('\n') + '\n';
}

export function hasAssetFailures(resources) {
  return resources.some(resource => {
    if (resource.status >= 400) return true;
    if (!resource.error) return false;
    // React dev lifecycle/scene cleanup can abort a fetch subsequently retried.
    return resource.error !== 'net::ERR_ABORTED' || !resources.some(other =>
      other !== resource && other.url === resource.url && other.status >= 200 &&
      other.status < 300 && other.durationMs !== null && !other.error);
  });
}
