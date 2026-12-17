/**
 * #perf page (§11 budgets): loads an 8-part × 128-measure song in memory (no
 * autosave, the saved songs are untouched), then measures
 *   - edit → updated grid, chord labels and status bar: the edit itself
 *     (incl. incremental re-analysis), the grid draw, and React's commit —
 *     budget: under 16 ms;
 *   - scrolling: grid draw time per frame and the frame intervals while the
 *     grid scrolls by script — budget: 60 fps.
 * Open it on the iPad with `npm run dev -- --host`, then http://<computer>:5173/#perf.
 */
import { useState } from 'react';
import { PPQ, type DeclaredChord } from '../model/types';
import * as A from '../state/actions';
import { setUi, type EditorStore } from '../state/store';
import { probe, stat, type Stat } from './perf';

const M = 4 * PPQ;
const EDIT_BUDGET_MS = 16;
const FRAME_60 = 1000 / 60;

interface Grid {
  drawNow(): void;
}
const grid = (): Grid | undefined => (globalThis as { __harmonyGrid?: Grid }).__harmonyGrid;
const frame = (): Promise<number> => new Promise((r) => requestAnimationFrame(r));
/** Resolves after already-queued tasks and microtasks (React's commit for the edit) have run. */
const macrotask = (): Promise<void> =>
  new Promise((r) => {
    const c = new MessageChannel();
    c.port1.onmessage = () => r();
    c.port2.postMessage(0);
  });

export interface EditTiming {
  edit: number;
  draw: number;
  react: number;
  total: number;
}

export interface PerfResults {
  env: { ua: string; dpr: number; coarse: boolean; viewport: string; notes: number; parts: number; measures: number };
  edits: Record<'add' | 'move' | 'chord' | 'all', { total: Stat; edit: Stat; draw: Stat; react: Stat }>;
  scroll: Array<{ label: string; draw: Stat; interval: Stat; displayHz: number; longFrames: number; frames: number }>;
  /** Re-engraving after the edits: frame intervals while the preview's new pages go in. */
  preview: { pages: number; renderMs: number; interval: Stat; longFrames: number; frames: number } | null;
  pass: { edit: boolean; scroll: boolean };
}

function rng(seed: number): () => number {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = seed;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

async function timeEdit(fn: () => void): Promise<EditTiming> {
  await frame(); // start right after a frame, with the main thread idle
  const t0 = performance.now();
  fn();
  const t1 = performance.now();
  grid()?.drawNow();
  const t2 = performance.now();
  await macrotask();
  const t3 = performance.now();
  performance.measure('hb-perf:edit', { start: t0, end: t3 }); // for profiling traces
  return { edit: t1 - t0, draw: t2 - t1, react: t3 - t2, total: t3 - t0 };
}

const CHORDS: DeclaredChord[] = [
  { rootPc: 2, rootSpelling: 'D', template: 'min' },
  { rootPc: 4, rootSpelling: 'E', template: 'min' },
  { rootPc: 9, rootSpelling: 'A', template: '7' },
];

export async function runPerf(store: EditorStore, onStatus: (s: string) => void = () => {}, perKind = 40): Promise<PerfResults> {
  const r = rng(7);
  const song0 = store.getState().song;
  const parts = [...song0.parts].sort((a, b) => a.order - b.order);
  const measures = Math.round(song0.lengthTicks / M);
  setUi(store, { panel: null, picker: null, badge: null, lyricEdit: null, range: null, selectedNoteId: null });
  await frame();
  // the preview's engraving of the loaded song must be in first, or it lands inside the edits
  const waitFrom = performance.now();
  while (probe.previewBusy && performance.now() - waitFrom < 120_000) {
    onStatus('Waiting for the notation preview…');
    await frame();
  }
  for (let i = 0; i < 30; i++) await frame(); // and let the page settle
  const genOf = (): number => Number(document.querySelector<HTMLElement>('.preview-body')?.dataset['gen'] ?? NaN);
  const previewOn = Number.isFinite(genOf());
  // edits are measured with preview updates held; the re-engraving is measured on its own below
  probe.previewPaused = true;
  performance.mark('hb-perf:edits');

  const runs: Record<'add' | 'move' | 'chord', EditTiming[]> = { add: [], move: [], chord: [] };
  for (let i = 0; i < perKind; i++) {
    onStatus(`Edits ${i + 1}/${perKind}…`);
    const m = 8 + Math.floor(r() * (measures - 16));
    const p = parts[Math.floor(r() * parts.length)]!;
    setUi(store, { activePartId: p.id });
    // add a quarter note on a random beat
    const start = m * M + Math.floor(r() * 4) * PPQ;
    runs.add.push(await timeEdit(() => A.addNote(store, { partId: p.id, start, midi: Math.round((p.rangeLow + p.rangeHigh) / 2), dur: PPQ })));
    // move a note of that part one semitone
    const s = store.getState();
    const cand = s.analysis.index.byPart.get(p.id)!.filter((n) => n.start >= m * M && n.start < (m + 1) * M);
    const n = cand[Math.floor(r() * cand.length)];
    if (n) runs.move.push(await timeEdit(() => A.moveNote(store, n.id, 0, n.midi < p.rangeHigh ? 1 : -1)));
    // pick a chord on a random span
    const span = store.getState().analysis.spans[8 + Math.floor(r() * (measures - 16))];
    if (span) runs.chord.push(await timeEdit(() => A.pickChord(store, span.spanId, CHORDS[i % CHORDS.length]!)));
  }
  const all = [...runs.add, ...runs.move, ...runs.chord];
  performance.mark('hb-perf:edits-end');

  // the held re-engraving: frame intervals from the moment it starts until its pages are in
  let preview: PerfResults['preview'] = null;
  probe.previewPaused = false;
  if (previewOn) {
    onStatus('Preview re-engraving…');
    const gen0 = genOf();
    const intervals: number[] = [];
    probe.resumePreview?.();
    let last = await frame();
    const tStart = last;
    while (genOf() === gen0 && last - tStart < 60000) {
      const t = await frame();
      intervals.push(t - last);
      last = t;
    }
    for (let i = 0; i < 20; i++) {
      const t = await frame();
      intervals.push(t - last);
      last = t;
    }
    const body = document.querySelector<HTMLElement>('.preview-body');
    preview = {
      pages: document.querySelectorAll('[data-testid="preview-page"]').length,
      renderMs: Number(body?.dataset['ms'] ?? NaN),
      interval: stat(intervals),
      longFrames: intervals.filter((x) => x > 1.5 * FRAME_60).length,
      frames: intervals.length,
    };
  }
  const summarize = (xs: EditTiming[]) => ({
    total: stat(xs.map((x) => x.total)),
    edit: stat(xs.map((x) => x.edit)),
    draw: stat(xs.map((x) => x.draw)),
    react: stat(xs.map((x) => x.react)),
  });

  // scrolling: horizontal sweep with a vertical sway, ~4 s each, without and with suggestion dots
  const scroller = document.querySelector<HTMLElement>('[data-testid="grid-scroller"]');
  const scroll: PerfResults['scroll'] = [];
  for (const [label, suggest] of [
    ['scroll', false],
    ['scroll + suggestions', true],
  ] as const) {
    if (!scroller) break;
    setUi(store, { suggest, activePartId: parts[2]!.id, selectedNoteId: null });
    scroller.scrollLeft = 0;
    scroller.scrollTop = 0;
    for (let i = 0; i < 10; i++) await frame();
    probe.draws.length = 0;
    probe.on = true;
    const intervals: number[] = [];
    let last = await frame();
    const maxTop = Math.max(0, scroller.scrollHeight - scroller.clientHeight);
    for (let i = 0; i < 240; i++) {
      onStatus(`${label}: frame ${i + 1}/240…`);
      scroller.scrollLeft += 12;
      scroller.scrollTop = (maxTop / 2) * (1 - Math.cos(i / 30));
      const t = await frame();
      intervals.push(t - last);
      last = t;
    }
    probe.on = false;
    const median = stat(intervals).p50;
    // the budget is 60 fps whatever the display (60 or 120 Hz ProMotion): a long frame is one
    // that misses a 60 fps frame by more than half a frame (> 25 ms)
    const limit = 1.5 * FRAME_60;
    scroll.push({
      label,
      draw: stat(probe.draws),
      interval: stat(intervals),
      displayHz: Math.round(1000 / median),
      longFrames: intervals.filter((x) => x > limit).length,
      frames: intervals.length,
    });
  }
  setUi(store, { suggest: false });

  const edits = { add: summarize(runs.add), move: summarize(runs.move), chord: summarize(runs.chord), all: summarize(all) };
  const s = store.getState();
  const res: PerfResults = {
    env: {
      ua: navigator.userAgent,
      dpr: devicePixelRatio,
      coarse: matchMedia('(pointer: coarse)').matches,
      viewport: `${innerWidth}×${innerHeight}`,
      notes: s.song.notes.length,
      parts: s.song.parts.length,
      measures,
    },
    edits,
    scroll,
    preview,
    pass: {
      edit: edits.all.total.p95 < EDIT_BUDGET_MS,
      // draw fits comfortably in a 60 fps frame and at most 1 % of frames run long
      scroll: scroll.length > 0 && scroll.every((x) => x.draw.p95 < FRAME_60 / 2 && x.longFrames <= Math.floor(x.frames / 100)),
    },
  };
  onStatus('Done');
  return res;
}

const f = (x: number): string => (Number.isFinite(x) ? x.toFixed(x < 10 ? 2 : 1) : '–');

export function PerfPanel({ store }: { store: EditorStore }) {
  const [status, setStatus] = useState('Ready: an 8-part × 128-measure song is loaded (not saved).');
  const [res, setRes] = useState<PerfResults | null>(null);
  const [busy, setBusy] = useState(false);
  const run = async (): Promise<void> => {
    setBusy(true);
    setRes(null);
    try {
      setRes(await runPerf(store, setStatus));
    } catch (e) {
      setStatus(`Failed: ${e instanceof Error ? e.message : String(e)}`);
    }
    setBusy(false);
  };
  (globalThis as { __hbPerf?: unknown }).__hbPerf = { run: (perKind?: number) => runPerf(store, setStatus, perKind) };
  const ok = (b: boolean) => <b className={b ? 'perf-ok' : 'perf-bad'}>{b ? 'PASS' : 'FAIL'}</b>;
  return (
    <section className="perf-panel" aria-label="Performance check" data-results={res ? JSON.stringify(res) : undefined}>
      <header>
        <strong>Performance check (§11)</strong>
        <button onClick={() => void run()} disabled={busy}>
          {busy ? 'Running…' : res ? 'Run again' : 'Run'}
        </button>
      </header>
      <p className="muted" role="status">
        {status}
      </p>
      {res && (
        <>
          <table>
            <thead>
              <tr>
                <th>Edit → updated grid, labels, status</th>
                <th>p50</th>
                <th>p95</th>
                <th>max</th>
              </tr>
            </thead>
            <tbody>
              {(['add', 'move', 'chord'] as const).map((k) => (
                <tr key={k}>
                  <td>{k === 'add' ? 'Add a note' : k === 'move' ? 'Move a note' : 'Pick a chord'}</td>
                  <td>{f(res.edits[k].total.p50)}</td>
                  <td>{f(res.edits[k].total.p95)}</td>
                  <td>{f(res.edits[k].total.max)}</td>
                </tr>
              ))}
              <tr>
                <td>
                  All edits (budget p95 &lt; {EDIT_BUDGET_MS} ms) {ok(res.pass.edit)}
                </td>
                <td>{f(res.edits.all.total.p50)}</td>
                <td>{f(res.edits.all.total.p95)}</td>
                <td>{f(res.edits.all.total.max)}</td>
              </tr>
              <tr className="muted">
                <td>…of which edit + analysis / draw / React (p95)</td>
                <td colSpan={3}>
                  {f(res.edits.all.edit.p95)} / {f(res.edits.all.draw.p95)} / {f(res.edits.all.react.p95)}
                </td>
              </tr>
            </tbody>
          </table>
          <table>
            <thead>
              <tr>
                <th>Scrolling {ok(res.pass.scroll)}</th>
                <th>draw p50</th>
                <th>draw p95</th>
                <th>frame p95</th>
                <th>long frames</th>
              </tr>
            </thead>
            <tbody>
              {res.scroll.map((x) => (
                <tr key={x.label}>
                  <td>
                    {x.label} ({x.displayHz} Hz)
                  </td>
                  <td>{f(x.draw.p50)}</td>
                  <td>{f(x.draw.p95)}</td>
                  <td>{f(x.interval.p95)}</td>
                  <td>
                    {x.longFrames} / {x.frames}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {res.preview && (
            <p>
              Preview re-engraving ({res.preview.pages} pages, {f(res.preview.renderMs)} ms in the worker): longest frame {f(res.preview.interval.max)} ms, {res.preview.longFrames} long frames
              of {res.preview.frames}.
            </p>
          )}
          <p className="muted">
            Times in ms. {res.env.parts} parts, {res.env.measures} measures, {res.env.notes} notes · {res.env.viewport} @{res.env.dpr}x · {res.env.coarse ? 'touch' : 'mouse'}. Scroll passes when the draw
            p95 is under half a 60 fps frame ({f(FRAME_60 / 2)} ms) and at most 1 % of frames run long (over {f(1.5 * FRAME_60)} ms, a missed 60 fps frame).
          </p>
        </>
      )}
    </section>
  );
}
