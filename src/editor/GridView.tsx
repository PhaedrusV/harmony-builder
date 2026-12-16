/**
 * The grid editor (§4.1–4.4): pinned chord lane (top) and row labels (left),
 * a scrolling canvas grid, Pointer Events throughout.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { soundingAt } from '../engine/noteIndex';
import { spanAt } from '../engine/spelling';
import type { Tick } from '../model/types';
import * as A from '../state/actions';
import { setUi, useEditor, type EditorStore } from '../state/store';
import { previewPitch } from '../audio/preview';
import { drawGrid, drawLabels, drawLane, type DrawState, type LaneHit, type View } from './draw';
import { buildGeometry, LABEL_W, LANE_H, laneAtY, rowMidiAtY, tickAt, xOf, type Geometry } from './geometry';
import { DARK, LIGHT, resolveDark } from './theme';
import { ContextMenu, type MenuState } from './ContextMenu';
import { entryDuration } from './keyboard';

type Drag =
  | { kind: 'move' | 'resize'; noteId: string; key: string; x0: number; y0: number; start: Tick; end: Tick; midi: number; moved: boolean; lastMidi: number }
  | { kind: 'empty'; x0: number; y0: number; tick: Tick; midi: number; moved: boolean }
  | { kind: 'edge'; spanId: string; key: string; x0: number; end: Tick; moved: boolean }
  | { kind: 'span'; spanId: string; x0: number; moved: boolean; badge: boolean; clientX: number; clientY: number };

let dragSeq = 0;
const LONG_PRESS_MS = 500;

export function GridView({ store }: { store: EditorStore }) {
  const scroller = useRef<HTMLDivElement>(null);
  const sizer = useRef<HTMLDivElement>(null);
  const main = useRef<HTMLCanvasElement>(null);
  const labels = useRef<HTMLCanvasElement>(null);
  const lane = useRef<HTMLCanvasElement>(null);
  const geom = useRef<Geometry | null>(null);
  const laneHits = useRef<Map<string, LaneHit>>(new Map());
  const drag = useRef<Drag | null>(null);
  const freeze = useRef<Geometry['range'] | undefined>(undefined);
  const longPress = useRef<ReturnType<typeof setTimeout> | null>(null);
  const frame = useRef(0);
  /** set by wheel zoom: keep this tick under this x (relative to the scroller) */
  const zoomAnchor = useRef<{ tick: Tick; px: number } | null>(null);
  /** Bring the selected note's row into view at the next draw (selection made elsewhere, e.g. the preview). */
  const revealSel = useRef(false);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [menu, setMenu] = useState<MenuState | null>(null);
  const theme = useEditor(store, (s) => s.ui.theme);
  const canHideAbove = useEditor(store, (s) => s.song.view?.revealedHigh !== undefined);
  const canHideBelow = useEditor(store, (s) => s.song.view?.revealedLow !== undefined);

  const draw = useCallback(() => {
    frame.current = 0;
    const el = scroller.current;
    const mc = main.current;
    const lc = labels.current;
    const kc = lane.current;
    if (!el || !mc || !lc || !kc || !sizer.current) return;
    const s = store.getState();
    const dark = resolveDark(s.ui.theme);
    const prev = geom.current;
    const g = buildGeometry(s.song, s.ui.activePartId, s.ui.rowHeight, s.ui.pxPerBeat, freeze.current);
    // keep the view steady when rows appear or disappear: pin the lane in the middle
    // of the view (or the next one below it that survives) to the same screen y
    if (prev && prev.lanes.length && g.lanes.length) {
      const mid = el.scrollTop + el.clientHeight / 2;
      for (let i = Math.max(0, laneAtY(prev, mid)); i < prev.lanes.length; i++) {
        const anchor = prev.lanes[i]!;
        const j = g.lanes.findIndex((l) => l.midi === anchor.midi && l.kind === anchor.kind);
        if (j < 0) continue;
        const delta = g.laneTop[j]! - prev.laneTop[i]!;
        if (delta) el.scrollTop += delta;
        break;
      }
    }
    geom.current = g;
    sizer.current.style.width = `${g.width}px`;
    sizer.current.style.height = `${g.height}px`;
    if (zoomAnchor.current) {
      el.scrollLeft = Math.max(0, xOf(g, zoomAnchor.current.tick) - zoomAnchor.current.px);
      zoomAnchor.current = null;
    }
    if (revealSel.current) {
      revealSel.current = false;
      const sel = s.ui.selectedNoteId ? s.song.notes.find((n) => n.id === s.ui.selectedNoteId) : undefined;
      const i = sel ? g.laneOfMidi.get(sel.midi) : undefined;
      if (i !== undefined) {
        const y = g.laneTop[i]! + g.laneH[i]! / 2;
        if (y < el.scrollTop + 10 || y > el.scrollTop + el.clientHeight - 20) el.scrollTop = Math.max(0, y - el.clientHeight / 2);
      }
    }
    const w = el.clientWidth;
    const h = el.clientHeight;
    const dpr = window.devicePixelRatio || 1;
    const fit = (c: HTMLCanvasElement, cw: number, ch: number): CanvasRenderingContext2D => {
      if (c.width !== Math.round(cw * dpr) || c.height !== Math.round(ch * dpr)) {
        c.width = Math.round(cw * dpr);
        c.height = Math.round(ch * dpr);
        c.style.width = `${cw}px`;
        c.style.height = `${ch}px`;
      }
      const ctx = c.getContext('2d')!;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      return ctx;
    };
    const st: DrawState = {
      song: s.song,
      analysis: s.analysis,
      activePartId: s.ui.activePartId,
      selectedNoteId: s.ui.selectedNoteId,
      cursor: s.ui.cursor,
      cursorDur: entryDuration(s.ui),
      snap: s.ui.snap,
      dark,
      pal: dark ? DARK : LIGHT,
    };
    const view: View = { sx: el.scrollLeft, sy: el.scrollTop, w, h };
    drawGrid(fit(mc, w, h), g, view, st);
    drawLabels(fit(lc, LABEL_W, h), g, view, st, LABEL_W);
    laneHits.current = drawLane(fit(kc, w, LANE_H), g, view, st, LANE_H);
  }, [store]);

  const schedule = useCallback(() => {
    if (!frame.current) frame.current = requestAnimationFrame(draw);
  }, [draw]);

  useEffect(() => store.subscribe(schedule), [store, schedule]);
  useEffect(() => {
    schedule();
  }, [theme, size, schedule]);
  useEffect(() => {
    const mq = matchMedia('(prefers-color-scheme: dark)');
    const on = () => schedule();
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, [schedule]);

  useLayoutEffect(() => {
    const el = scroller.current!;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // test hook (Playwright): screen point of a grid cell / chord-lane position, after scrolling it into view
  useEffect(() => {
    // draw now if a frame is pending, so coordinates match what the next click hits
    const flush = (): void => {
      if (frame.current) {
        cancelAnimationFrame(frame.current);
        draw();
      }
    };
    const hook = {
      point(tick: Tick, midi: number): { x: number; y: number } | null {
        flush();
        const el = scroller.current;
        const g = geom.current;
        const i = g?.laneOfMidi.get(midi);
        if (!el || !g || i === undefined) return null;
        const x = xOf(g, tick);
        const y = g.laneTop[i]! + g.laneH[i]! / 2;
        if (x < el.scrollLeft || x > el.scrollLeft + el.clientWidth - 20) el.scrollLeft = Math.max(0, x - 80);
        if (y < el.scrollTop || y > el.scrollTop + el.clientHeight - 20) el.scrollTop = Math.max(0, y - el.clientHeight / 2);
        const r = el.getBoundingClientRect();
        return { x: r.left + x - el.scrollLeft, y: r.top + y - el.scrollTop };
      },
      lanePoint(tick: Tick): { x: number; y: number } | null {
        flush();
        const el = scroller.current;
        const g = geom.current;
        const k = lane.current;
        if (!el || !g || !k) return null;
        const x = xOf(g, tick);
        if (x < el.scrollLeft || x > el.scrollLeft + el.clientWidth - 20) el.scrollLeft = Math.max(0, x - 80);
        const r = k.getBoundingClientRect();
        return { x: r.left + x - el.scrollLeft, y: r.top + LANE_H * 0.62 };
      },
    };
    const withBadge = {
      ...hook,
      badgePoint(spanId: string): { x: number; y: number } | null {
        flush();
        const b = laneHits.current.get(spanId)?.badge;
        const el = scroller.current;
        const k = lane.current;
        if (!b || !el || !k) return null;
        const r = k.getBoundingClientRect();
        return { x: r.left + b.x - el.scrollLeft + b.w / 2, y: r.top + b.y + b.h / 2 };
      },
    };
    (globalThis as { __harmonyGrid?: typeof withBadge }).__harmonyGrid = withBadge;
  }, [draw]);

  // Ctrl/⌘ + wheel (and trackpad pinch, which browsers send as ctrl+wheel): horizontal zoom at the pointer
  useEffect(() => {
    const el = scroller.current!;
    const onWheel = (e: WheelEvent): void => {
      if (!(e.ctrlKey || e.metaKey)) return;
      e.preventDefault();
      const g = geom.current;
      if (!g) return;
      const px = e.clientX - el.getBoundingClientRect().left;
      const cur = store.getState().ui.pxPerBeat;
      const next = Math.min(240, Math.max(16, cur * Math.exp(-e.deltaY * 0.002)));
      if (next === cur) return;
      zoomAnchor.current = { tick: tickAt(g, el.scrollLeft + px), px };
      setUi(store, { pxPerBeat: next });
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [store]);

  // keep the cursor / selection in view after keyboard moves
  useEffect(
    () =>
      store.subscribe((s, p) => {
        if (s.ui.cursor === p.ui.cursor && s.ui.selectedNoteId === p.ui.selectedNoteId) return;
        if (drag.current) return;
        if (s.ui.selectedNoteId && s.ui.selectedNoteId !== p.ui.selectedNoteId) revealSel.current = true;
        const el = scroller.current;
        const g = geom.current;
        if (!el || !g) return;
        const sel = s.ui.selectedNoteId ? s.song.notes.find((n) => n.id === s.ui.selectedNoteId) : undefined;
        const t = sel ? sel.start : s.ui.cursor.tick;
        const x = xOf(g, t);
        if (x < el.scrollLeft + 20) el.scrollLeft = Math.max(0, x - 40);
        else if (x > el.scrollLeft + el.clientWidth - 60) el.scrollLeft = x - el.clientWidth + 120;
      }),
    [store],
  );

  // ---- helpers
  const contentPoint = (e: { clientX: number; clientY: number }): { x: number; y: number } => {
    const r = main.current!.getBoundingClientRect();
    const el = scroller.current!;
    return { x: e.clientX - r.left + el.scrollLeft, y: e.clientY - r.top + el.scrollTop };
  };

  const hitNote = (x: number, y: number, edgePx: number): { noteId: string; edge: boolean } | null => {
    const g = geom.current;
    if (!g) return null;
    const s = store.getState();
    const li = laneAtY(g, y);
    const laneAt = g.lanes[li];
    if (!laneAt || laneAt.kind !== 'row') return null;
    const t = tickAt(g, x);
    const parts = [...s.song.parts].sort((a, b) => (a.id === s.ui.activePartId ? -1 : b.id === s.ui.activePartId ? 1 : a.order - b.order));
    for (const p of parts) {
      const n = soundingAt(s.analysis.index, p.id, t);
      if (n && n.midi === laneAt.midi) {
        const xe = xOf(g, n.start + n.dur);
        const edge = xe - x <= edgePx && n.dur * g.pxPerTick >= 14;
        return { noteId: n.id, edge };
      }
    }
    return null;
  };

  const clearLongPress = () => {
    if (longPress.current) clearTimeout(longPress.current);
    longPress.current = null;
  };

  const openNoteMenu = (clientX: number, clientY: number, x: number, y: number): void => {
    const g = geom.current;
    if (!g) return;
    const hit = hitNote(x, y, 0);
    const s = store.getState();
    const t = tickAt(g, x);
    if (hit) {
      setUi(store, { selectedNoteId: hit.noteId });
      const span = spanAt(s.analysis, t);
      setMenu({ kind: 'note', noteId: hit.noteId, spanId: span?.spanId ?? null, tick: t, x: clientX, y: clientY });
    }
  };

  const openSpanMenu = (clientX: number, clientY: number, t: Tick): void => {
    const span = spanAt(store.getState().analysis, t);
    if (span) setMenu({ kind: 'span', spanId: span.spanId, tick: t, x: clientX, y: clientY });
  };

  // ---- grid pointer events
  const onDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (e.button !== 0) return;
    setMenu(null);
    const g = geom.current;
    if (!g) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const { x, y } = contentPoint(e);
    const s = store.getState();
    const edgePx = e.pointerType === 'touch' ? 14 : 7;
    const hit = e.altKey ? null : hitNote(x, y, edgePx);
    if (hit) {
      const n = s.song.notes.find((k) => k.id === hit.noteId)!;
      setUi(store, { selectedNoteId: n.id, activePartId: n.partId, cursor: { tick: n.start, midi: n.midi }, picker: null, badge: null });
      drag.current = { kind: hit.edge ? 'resize' : 'move', noteId: n.id, key: `drag${++dragSeq}`, x0: x, y0: y, start: n.start, end: n.start + n.dur, midi: n.midi, moved: false, lastMidi: n.midi };
      freeze.current = g.range;
    } else {
      const midi = rowMidiAtY(g, y);
      if (midi === undefined) return;
      drag.current = { kind: 'empty', x0: x, y0: y, tick: tickAt(g, x), midi, moved: false };
    }
    const cx = e.clientX;
    const cy = e.clientY;
    clearLongPress();
    if (e.pointerType !== 'mouse') {
      longPress.current = setTimeout(() => {
        const d = drag.current;
        if (d && !d.moved) {
          drag.current = null;
          freeze.current = undefined;
          openNoteMenu(cx, cy, x, y);
        }
      }, LONG_PRESS_MS);
    }
  };

  const onMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const d = drag.current;
    const g = geom.current;
    if (!d || !g) return;
    const { x, y } = contentPoint(e);
    if (d.kind === 'edge' || d.kind === 'span') return;
    if (!d.moved && Math.hypot(x - d.x0, y - d.y0) < 4) return;
    d.moved = true;
    clearLongPress();
    const s = store.getState();
    if (d.kind === 'move') {
      const newStart = A.snapTick(s.song, d.start + tickAt(g, x - d.x0), s.ui.snap, 'round');
      const midi = rowMidiAtY(g, y) ?? d.midi;
      A.dragMoveNote(store, d.key, d.noteId, newStart - d.start, midi - d.midi);
      if (midi !== d.lastMidi && s.ui.playOnEntry) void previewPitch(midi);
      d.lastMidi = midi;
    } else if (d.kind === 'resize') {
      const newEnd = A.snapTick(s.song, d.end + tickAt(g, x - d.x0), s.ui.snap, 'round');
      A.dragResizeNote(store, d.key, d.noteId, Math.max(newEnd, d.start + s.ui.snap));
    }
  };

  const onUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    clearLongPress();
    const d = drag.current;
    drag.current = null;
    freeze.current = undefined;
    if (!d) return;
    const s = store.getState();
    if (d.kind === 'empty' && !d.moved) {
      const start = A.snapTick(s.song, d.tick, s.ui.snap, 'floor');
      const partId = s.ui.activePartId;
      if (!partId) return;
      A.addNote(store, { partId, start, midi: d.midi, dur: entryDuration(s.ui) });
      if (s.ui.playOnEntry) void previewPitch(d.midi);
    } else if ((d.kind === 'move' || d.kind === 'resize') && d.moved) {
      A.endDrag(store);
    } else if (d.kind === 'move' && !d.moved && s.ui.playOnEntry && e.pointerType === 'mouse') {
      void previewPitch(d.midi);
    }
    schedule();
  };

  const onContext = (e: React.MouseEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    const { x, y } = contentPoint(e);
    openNoteMenu(e.clientX, e.clientY, x, y);
  };

  // ---- chord lane
  const lanePoint = (e: { clientX: number; clientY: number }): { x: number; y: number } => {
    const r = lane.current!.getBoundingClientRect();
    return { x: e.clientX - r.left + scroller.current!.scrollLeft, y: e.clientY - r.top };
  };

  const onLaneDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (e.button !== 0) return;
    setMenu(null);
    const g = geom.current;
    if (!g) return;
    const { x, y } = lanePoint(e);
    const s = store.getState();
    e.currentTarget.setPointerCapture(e.pointerId);
    const edgePx = e.pointerType === 'touch' ? 14 : 7;
    const spans = s.analysis.spans;
    const edge = spans.find((sp) => sp.end < g.songEnd && Math.abs(xOf(g, sp.end) - x) <= edgePx);
    if (edge) {
      drag.current = { kind: 'edge', spanId: edge.spanId, key: `edge${++dragSeq}`, x0: x, end: edge.end, moved: false };
      return;
    }
    const t = tickAt(g, x);
    const sp = spanAt(s.analysis, t);
    if (!sp) return;
    const b = laneHits.current.get(sp.spanId)?.badge;
    const badge = !!b && x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h;
    drag.current = { kind: 'span', spanId: sp.spanId, x0: x, moved: false, badge, clientX: e.clientX, clientY: e.clientY };
    const cx = e.clientX;
    const cy = e.clientY;
    clearLongPress();
    if (e.pointerType !== 'mouse') {
      longPress.current = setTimeout(() => {
        if (drag.current && !drag.current.moved) {
          drag.current = null;
          openSpanMenu(cx, cy, t);
        }
      }, LONG_PRESS_MS);
    }
  };

  const onLaneMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const d = drag.current;
    const g = geom.current;
    if (!d || !g || (d.kind !== 'edge' && d.kind !== 'span')) return;
    const { x } = lanePoint(e);
    if (!d.moved && Math.abs(x - d.x0) < 4) return;
    d.moved = true;
    clearLongPress();
    if (d.kind === 'edge') {
      const s = store.getState();
      const t = A.snapTick(s.song, d.end + tickAt(g, x - d.x0), s.ui.snap, 'round');
      A.dragSpanEdge(store, d.key, d.spanId, t, s.ui.snap);
    }
  };

  const onLaneUp = () => {
    clearLongPress();
    const d = drag.current;
    drag.current = null;
    if (!d) return;
    if (d.kind === 'edge' && d.moved) A.endDrag(store);
    if (d.kind === 'span' && !d.moved) {
      const anchor = { x: d.clientX, y: lane.current!.getBoundingClientRect().bottom + 4 };
      const sp = store.getState().analysis.spanById.get(d.spanId);
      if (d.badge) setUi(store, { badge: { spanId: d.spanId, ...anchor }, picker: null });
      else setUi(store, { picker: { spanId: d.spanId, ...anchor }, badge: null });
      // the focus (boxed chord tones) follows the clicked span: keep the selection only if it lies in that span
      if (sp)
        setUi(store, (ui) => {
          const sel = ui.selectedNoteId ? store.getState().song.notes.find((n) => n.id === ui.selectedNoteId) : undefined;
          const inside = !!sel && sel.start >= sp.start && sel.start < sp.end;
          return { cursor: { tick: sp.start, midi: ui.cursor.midi }, selectedNoteId: inside ? ui.selectedNoteId : null };
        });
    }
  };

  const onLaneContext = (e: React.MouseEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    const g = geom.current;
    if (!g) return;
    const { x } = lanePoint(e);
    openSpanMenu(e.clientX, e.clientY, tickAt(g, x));
  };

  // ---- labels: chevrons reveal / collapse chromatic rows
  const onLabelsDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const g = geom.current;
    if (!g) return;
    const r = e.currentTarget.getBoundingClientRect();
    const y = e.clientY - r.top + scroller.current!.scrollTop;
    const i = laneAtY(g, y);
    const l = g.lanes[i];
    if (!l) return;
    if (l.kind === 'slot') A.toggleChromatic(store, l.pc);
    else if (l.collapsible && e.clientX - r.left < 22) A.toggleChromatic(store, l.pc);
    else setUi(store, (ui) => ({ cursor: { tick: ui.cursor.tick, midi: l.midi }, selectedNoteId: null }));
  };

  return (
    <div className="grid-area">
      <div className="corner">
        <button className="oct" title="Show one more octave above" aria-label="Show one more octave above" onClick={() => A.octaveToggle(store, 'above', true)}>
          ▲+
        </button>
        {canHideAbove && (
          <button className="oct" title="Hide the extra octave above" aria-label="Hide the extra octave above" onClick={() => A.octaveToggle(store, 'above', false)}>
            ▲−
          </button>
        )}
      </div>
      <canvas ref={lane} className="lane" onPointerDown={onLaneDown} onPointerMove={onLaneMove} onPointerUp={onLaneUp} onPointerCancel={onLaneUp} onContextMenu={onLaneContext} data-testid="chord-lane" />
      <div className="labels-wrap">
        <canvas ref={labels} className="labels" onPointerDown={onLabelsDown} data-testid="row-labels" />
        <div className="oct-bottom">
          <button className="oct" title="Show one more octave below" aria-label="Show one more octave below" onClick={() => A.octaveToggle(store, 'below', true)}>
            ▼+
          </button>
          {canHideBelow && (
            <button className="oct" title="Hide the extra octave below" aria-label="Hide the extra octave below" onClick={() => A.octaveToggle(store, 'below', false)}>
              ▼−
            </button>
          )}
        </div>
      </div>
      <div ref={scroller} className="scroller" onScroll={schedule} data-testid="grid-scroller">
        <div ref={sizer} className="sizer">
          <canvas
            ref={main}
            className="main"
            onPointerDown={onDown}
            onPointerMove={onMove}
            onPointerUp={onUp}
            onPointerCancel={onUp}
            onContextMenu={onContext}
            data-testid="grid"
          />
        </div>
      </div>
      {menu && <ContextMenu store={store} menu={menu} onClose={() => setMenu(null)} />}
    </div>
  );
}

