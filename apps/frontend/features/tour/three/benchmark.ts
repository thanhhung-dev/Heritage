/** Opt-in instrumentation; records CPU submission, never claims GPU completion. */
export type RenderSample = { at: number; cpuMs: number; calls: number; triangles: number; pixelRatio: number };
export type TourBenchmark = {
  version: 1;
  marks: Record<string, number>;
  capture: boolean;
  hiddenDuringCapture: boolean;
  frames: RenderSample[];
  droppedSamples: number;
};

declare global {
  interface Window { __heritageBenchmark?: TourBenchmark }
}

export function createTourBenchmark(): TourBenchmark | null {
  if (typeof window === "undefined") return null;
  if (new URLSearchParams(window.location.search).get("benchmark") !== "1") return null;
  // Replaced on engine recreation so a stale disposed engine cannot satisfy readiness.
  return (window.__heritageBenchmark = {
    version: 1, marks: {}, capture: false, hiddenDuringCapture: false, frames: [], droppedSamples: 0,
  });
}

export function markBenchmark(state: TourBenchmark | null, name: string) {
  if (state && state.marks[name] === undefined) state.marks[name] = performance.now();
}

export function recordBenchmarkFrame(state: TourBenchmark | null, sample: RenderSample) {
  if (!state?.capture) return;
  if (state.frames.length >= 20000) { state.droppedSamples += 1; return; }
  state.frames.push(sample);
}
