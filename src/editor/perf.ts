/**
 * §11 performance probe. Off by default (zero cost beyond a boolean check);
 * the #perf page turns it on to collect draw timings.
 */
export const probe = {
  on: false,
  /** Duration of each full grid draw (all four canvases), ms. */
  draws: [] as number[],
  /** Hold notation-preview updates (the perf run measures edits without a re-engraving landing in them). */
  previewPaused: false,
  /** Set by the preview: re-engrave now if an update was held. */
  resumePreview: null as null | (() => void),
  /** The preview has an engraving queued, in the worker, or still going into the page. */
  previewBusy: false,
};

export function quantile(xs: readonly number[], q: number): number {
  if (!xs.length) return NaN;
  const s = [...xs].sort((a, b) => a - b);
  const i = Math.min(s.length - 1, Math.max(0, Math.ceil(q * s.length) - 1));
  return s[i]!;
}

export interface Stat {
  n: number;
  p50: number;
  p95: number;
  max: number;
}

export function stat(xs: readonly number[]): Stat {
  return { n: xs.length, p50: quantile(xs, 0.5), p95: quantile(xs, 0.95), max: xs.length ? Math.max(...xs) : NaN };
}
