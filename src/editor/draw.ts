/**
 * Canvas drawing for the grid, the pinned row labels and the chord lane.
 * Only the visible window is drawn (§4.1: one canvas layer + hit-testing).
 */
import type { SongAnalysis, SpanAnalysis } from '../engine/analysis';
import { overlapping } from '../engine/noteIndex';
import { has, pc } from '../engine/pcset';
import { displaySpelling, spellInKey } from '../engine/pitch';
import { rowLabel, spanAt, spellNote } from '../engine/spelling';
import type { Note, Song, Tick } from '../model/types';
import { laneAtY, xOf, type Geometry } from './geometry';
import { partColor, type Palette } from './theme';

export interface View {
  /** Scroll offset (content coords of the canvas's top-left). */
  sx: number;
  sy: number;
  w: number;
  h: number;
}

export interface DrawState {
  song: Song;
  analysis: SongAnalysis;
  activePartId: string;
  selectedNoteId: string | null;
  cursor: { tick: Tick; midi: number };
  cursorDur: Tick;
  snap: Tick;
  dark: boolean;
  pal: Palette;
}

/** Span whose chord tones are boxed / outlined: the selected note's, else the cursor's. */
export function focusSpan(st: DrawState): SpanAnalysis | undefined {
  const sel = st.selectedNoteId ? st.song.notes.find((n) => n.id === st.selectedNoteId) : undefined;
  return spanAt(st.analysis, sel ? sel.start : st.cursor.tick);
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  ctx.beginPath();
  ctx.roundRect(x, y, Math.max(0, w), Math.max(0, h), Math.min(r, w / 2, h / 2));
}

function visibleLanes(g: Geometry, v: View): [number, number] {
  const a = Math.max(0, laneAtY(g, Math.max(0, v.sy)));
  let b = laneAtY(g, Math.min(g.height - 1, v.sy + v.h));
  if (b < 0) b = g.lanes.length - 1;
  return [a, b];
}

// ---------------------------------------------------------------------------
// Main grid

export function drawGrid(ctx: CanvasRenderingContext2D, g: Geometry, v: View, st: DrawState): void {
  const { pal, analysis, song } = st;
  ctx.save();
  ctx.translate(-v.sx, -v.sy);
  ctx.fillStyle = pal.bg;
  ctx.fillRect(v.sx, v.sy, v.w, v.h);
  const xEnd = xOf(g, g.songEnd);
  if (xEnd < v.sx + v.w) {
    ctx.fillStyle = pal.ghost;
    ctx.fillRect(Math.max(v.sx, xEnd), v.sy, v.sx + v.w - Math.max(v.sx, xEnd), v.h);
  }
  const t0 = v.sx / g.pxPerTick;
  const t1 = (v.sx + v.w) / g.pxPerTick;
  const [la, lb] = visibleLanes(g, v);
  const right = Math.min(v.sx + v.w, g.width);

  // rows, slots, row lines, octave lines
  for (let i = la; i <= lb; i++) {
    const lane = g.lanes[i]!;
    const y = g.laneTop[i]!;
    const h = g.laneH[i]!;
    if (lane.kind === 'slot') {
      ctx.fillStyle = pal.slot;
      ctx.fillRect(v.sx, y, right - v.sx, h);
      continue;
    }
    if (!lane.diatonic) {
      ctx.fillStyle = pal.chromaticRow;
      ctx.fillRect(v.sx, y, right - v.sx, h);
    }
    ctx.fillStyle = lane.pc === 0 ? pal.octaveLine : pal.rowLine;
    ctx.fillRect(v.sx, y + h - 1, right - v.sx, 1);
  }

  // chord-tone bands (§4.3)
  for (const s of analysis.spans) {
    if (s.end <= t0 || s.start >= t1) continue;
    const x = xOf(g, s.start) + 3;
    const w = xOf(g, s.end) - xOf(g, s.start) - 6;
    const derivedMask = s.derived && s.reading ? s.effectiveMask : 0;
    for (let i = la; i <= lb; i++) {
      const lane = g.lanes[i]!;
      if (lane.kind !== 'row') continue;
      let fill: string | null = null;
      if (has(s.declaredMask, lane.pc)) fill = pal.band;
      else if (has(s.extensionMask, lane.pc)) fill = pal.extension;
      else if (has(derivedMask, lane.pc)) fill = pal.bandDerived;
      if (!fill) continue;
      ctx.fillStyle = fill;
      roundRect(ctx, x, g.laneTop[i]! + g.rowH * 0.2, w, g.rowH * 0.6, 5);
      ctx.fill();
    }
  }

  // vertical lines: snap subdivisions, beats, bars
  for (const m of g.measures) {
    if (m.start + m.length < t0 || m.start > t1) continue;
    const snapPx = st.snap * g.pxPerTick;
    if (snapPx >= 10) {
      ctx.fillStyle = pal.snapLine;
      for (let t = m.start; t < m.start + m.length; t += st.snap) ctx.fillRect(xOf(g, t), v.sy, 1, v.h);
    }
    ctx.fillStyle = pal.beatLine;
    for (const b of m.beatStarts) {
      const t = m.start + b - m.phase;
      if (t > m.start && t < m.start + m.length) ctx.fillRect(xOf(g, t), v.sy, 1, v.h);
    }
    ctx.fillStyle = pal.barLine;
    ctx.fillRect(xOf(g, m.start), v.sy, 1, v.h);
  }
  ctx.fillStyle = pal.barLine;
  ctx.fillRect(xEnd - 1, v.sy, 2, v.h);
  // chord-span boundaries that are not barlines
  ctx.strokeStyle = pal.spanLine;
  ctx.setLineDash([3, 3]);
  ctx.lineWidth = 1;
  const barStarts = new Set(g.measures.map((m) => m.start));
  for (const s of analysis.spans) {
    if (s.start < t0 || s.start > t1 || barStarts.has(s.start)) continue;
    const x = Math.round(xOf(g, s.start)) + 0.5;
    ctx.beginPath();
    ctx.moveTo(x, v.sy);
    ctx.lineTo(x, v.sy + v.h);
    ctx.stroke();
  }
  ctx.setLineDash([]);

  // notes: other parts dimmed, active part on top at full strength (§4.1)
  const parts = [...song.parts].sort((a, b) => (a.id === st.activePartId ? 1 : b.id === st.activePartId ? -1 : b.order - a.order));
  let selected: { note: Note; x: number; y: number; w: number; h: number } | null = null;
  ctx.font = '600 11px system-ui, -apple-system, Segoe UI, sans-serif';
  ctx.textBaseline = 'middle';
  for (const part of parts) {
    const active = part.id === st.activePartId;
    const color = partColor(part.color, st.dark);
    for (const n of overlapping(analysis.index, part.id, t0, t1)) {
      const li = g.laneOfMidi.get(n.midi);
      if (li === undefined) continue;
      const x = xOf(g, n.start) + 1;
      const w = Math.max(3, n.dur * g.pxPerTick - 2);
      const y = g.laneTop[li]! + 3;
      const h = g.rowH - 6;
      const role = spanAt(analysis, n.start)?.roles.get(n.id);
      ctx.globalAlpha = active ? 1 : 0.38;
      if (role && role.origin !== 'auto-rejected') {
        // NCT: auto suggestions dashed (§5.6); user / accepted solid outline
        ctx.fillStyle = color;
        ctx.globalAlpha = (active ? 1 : 0.38) * 0.28;
        roundRect(ctx, x, y, w, h, 4);
        ctx.fill();
        ctx.globalAlpha = active ? 1 : 0.38;
        ctx.strokeStyle = color;
        ctx.lineWidth = 2;
        if (role.origin === 'auto' || role.origin === 'auto-pending') ctx.setLineDash([4, 3]);
        roundRect(ctx, x + 1, y + 1, w - 2, h - 2, 4);
        ctx.stroke();
        ctx.setLineDash([]);
        if (w > 18) {
          ctx.fillStyle = color;
          const tag = role.origin === 'auto-pending' ? `${role.kind[0]}?` : role.kind === 'appoggiatura' ? 'ap' : role.kind[0]!;
          ctx.fillText(tag, x + 5, y + h / 2 + 0.5);
        }
      } else if (!active) {
        // other parts: light fill plus a crisp outline, so they stay legible on the bands without muddying them
        ctx.fillStyle = color;
        ctx.globalAlpha = 0.2;
        roundRect(ctx, x, y, w, h, 4);
        ctx.fill();
        ctx.globalAlpha = 0.75;
        ctx.strokeStyle = color;
        ctx.lineWidth = 1.25;
        roundRect(ctx, x + 0.5, y + 0.5, w - 1, h - 1, 4);
        ctx.stroke();
      } else {
        ctx.fillStyle = color;
        roundRect(ctx, x, y, w, h, 4);
        ctx.fill();
        if (w > 22) {
          ctx.fillStyle = st.dark && color === '#e6e4df' ? '#111' : '#fff';
          ctx.fillText(displaySpelling(spellNote(analysis, n)), x + 5, y + h / 2 + 0.5);
        }
      }
      if (n.id === st.selectedNoteId) selected = { note: n, x, y, w, h };
    }
  }
  ctx.globalAlpha = 1;
  if (selected) {
    ctx.strokeStyle = pal.accent;
    ctx.lineWidth = 2;
    roundRect(ctx, selected.x - 2, selected.y - 2, selected.w + 4, selected.h + 4, 5);
    ctx.stroke();
    ctx.fillStyle = pal.accent;
    ctx.fillRect(selected.x + selected.w - 3, selected.y + 3, 2, selected.h - 6); // resize grip
  }

  // cursor
  const cx = Math.round(xOf(g, st.cursor.tick)) + 0.5;
  ctx.strokeStyle = pal.accent;
  ctx.globalAlpha = 0.5;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(cx, v.sy);
  ctx.lineTo(cx, v.sy + v.h);
  ctx.stroke();
  const cl = g.laneOfMidi.get(st.cursor.midi);
  if (cl !== undefined && !st.selectedNoteId) {
    ctx.setLineDash([2, 2]);
    roundRect(ctx, cx, g.laneTop[cl]! + 2, st.cursorDur * g.pxPerTick, g.rowH - 4, 4);
    ctx.stroke();
    ctx.setLineDash([]);
  }
  ctx.globalAlpha = 1;
  ctx.restore();
}

// ---------------------------------------------------------------------------
// Row labels (pinned left)

const labelCache = new WeakMap<SongAnalysis, Map<number, string>>();
function chromaticLabel(a: SongAnalysis, p: number): string {
  let m = labelCache.get(a);
  if (!m) labelCache.set(a, (m = new Map()));
  let s = m.get(p);
  if (s === undefined) {
    const key = a.spans[0]?.key;
    s = key ? rowLabel(a, p, key) : String(p);
    m.set(p, s);
  }
  return s;
}

export function drawLabels(ctx: CanvasRenderingContext2D, g: Geometry, v: View, st: DrawState, width: number): void {
  const { pal } = st;
  ctx.save();
  ctx.fillStyle = pal.laneBg;
  ctx.fillRect(0, 0, width, v.h);
  ctx.translate(0, -v.sy);
  const focus = focusSpan(st);
  const boxMask = focus ? focus.effectiveMask : 0;
  const key = st.analysis.spans[0]?.key;
  const active = st.song.parts.find((p) => p.id === st.activePartId);
  const [la, lb] = visibleLanes(g, v);
  ctx.textBaseline = 'middle';
  for (let i = la; i <= lb; i++) {
    const lane = g.lanes[i]!;
    const y = g.laneTop[i]!;
    const h = g.laneH[i]!;
    if (lane.kind === 'slot') {
      ctx.fillStyle = pal.slot;
      ctx.fillRect(0, y, width, h);
      ctx.fillStyle = pal.muted;
      ctx.font = '9px system-ui, sans-serif';
      ctx.fillText('▸', 6, y + h / 2 + 0.5);
      continue;
    }
    if (!lane.diatonic) {
      ctx.fillStyle = pal.chromaticRow;
      ctx.fillRect(0, y, width, h);
    }
    ctx.fillStyle = lane.pc === 0 ? pal.octaveLine : pal.rowLine;
    ctx.fillRect(0, y + h - 1, width, 1);
    // active part's range: a thin bar in its color
    if (active && lane.midi >= active.rangeLow && lane.midi <= active.rangeHigh) {
      ctx.fillStyle = partColor(active.color, st.dark);
      ctx.globalAlpha = 0.45;
      ctx.fillRect(0, y, 3, h);
      ctx.globalAlpha = 1;
    }
    const name = key ? (lane.diatonic ? spellInKey(lane.pc, key) : chromaticLabel(st.analysis, lane.pc)) : String(lane.pc);
    const text = displaySpelling(name) + (lane.pc === 0 ? String(Math.floor(lane.midi / 12) - 1) : '');
    ctx.font = `${lane.diatonic ? 600 : 500} 13px system-ui, -apple-system, Segoe UI, sans-serif`;
    ctx.fillStyle = lane.diatonic ? pal.text : pal.muted;
    const tw = ctx.measureText(text).width;
    const tx = width - 12 - tw;
    ctx.fillText(text, tx, y + h / 2 + 0.5);
    if (has(boxMask, lane.pc)) {
      // chord tones of the focused span are boxed, as in the sketch
      ctx.strokeStyle = pal.text;
      ctx.lineWidth = 1.25;
      roundRect(ctx, tx - 4, y + 3, tw + 8, h - 6, 3);
      ctx.stroke();
    }
    if (lane.collapsible) {
      ctx.fillStyle = pal.muted;
      ctx.font = '9px system-ui, sans-serif';
      ctx.fillText('▾', 6, y + h / 2 + 0.5);
    }
  }
  ctx.restore();
}

// ---------------------------------------------------------------------------
// Chord lane (pinned top)

export interface LaneHit {
  spanId: string;
  /** "picked X" badge rect in content x / lane y. */
  badge?: { x: number; y: number; w: number; h: number };
}

export function drawLane(ctx: CanvasRenderingContext2D, g: Geometry, v: View, st: DrawState, height: number): Map<string, LaneHit> {
  const { pal, analysis } = st;
  const hits = new Map<string, LaneHit>();
  ctx.save();
  ctx.fillStyle = pal.laneBg;
  ctx.fillRect(0, 0, v.w, height);
  ctx.translate(-v.sx, 0);
  const t0 = v.sx / g.pxPerTick;
  const t1 = (v.sx + v.w) / g.pxPerTick;
  // measure numbers
  ctx.font = '10px system-ui, sans-serif';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = pal.muted;
  for (const m of g.measures) {
    if (m.start > t1 || m.start + m.length < t0) continue;
    if (m.start >= g.songEnd) {
      ctx.fillText('+', xOf(g, m.start) + 4, 9);
      continue;
    }
    ctx.fillText(String(m.number), xOf(g, m.start) + 4, 9);
  }
  const focus = focusSpan(st);
  for (const s of analysis.spans) {
    if (s.end < t0 || s.start > t1) continue;
    const x = xOf(g, s.start) + 2;
    const w = xOf(g, s.end) - xOf(g, s.start) - 4;
    const y = 18;
    const h = height - 22;
    ctx.fillStyle = pal.spanFill;
    roundRect(ctx, x, y, w, h, 6);
    ctx.fill();
    ctx.strokeStyle = s === focus ? pal.text : pal.spanBorder;
    ctx.lineWidth = s === focus ? 1.5 : 1;
    roundRect(ctx, x + 0.5, y + 0.5, w - 1, h - 1, 6);
    ctx.stroke();
    // resize grip on the right edge
    ctx.fillStyle = pal.spanBorder;
    ctx.fillRect(x + w - 4, y + h / 2 - 6, 2, 12);

    ctx.save();
    ctx.beginPath();
    ctx.rect(x + 4, y, w - 10, h);
    ctx.clip();
    const label = s.label || (s.derived ? '—' : '');
    ctx.font = `${s.derived ? 'italic 500' : '650'} 15px system-ui, -apple-system, Segoe UI, sans-serif`;
    ctx.fillStyle = s.derived ? pal.muted : pal.text;
    ctx.fillText(label, x + 8, y + h / 2 + 0.5);
    const hit: LaneHit = { spanId: s.spanId };
    if (s.picked?.mismatch) {
      const lw = ctx.measureText(label).width;
      ctx.font = '500 10.5px system-ui, sans-serif';
      const text = `picked ${s.picked.name}`;
      const bw = ctx.measureText(text).width + 12;
      const bx = x + 8 + lw + 8;
      const by = y + h / 2 - 9;
      ctx.fillStyle = pal.ghost;
      roundRect(ctx, bx, by, bw, 18, 9);
      ctx.fill();
      ctx.strokeStyle = pal.spanBorder;
      ctx.stroke();
      ctx.fillStyle = pal.text;
      ctx.fillText(text, bx + 6, by + 9.5);
      hit.badge = { x: bx, y: by, w: bw, h: 18 };
    }
    ctx.restore();
    hits.set(s.spanId, hit);
  }
  ctx.restore();
  return hits;
}

export const pcOfMidi = pc;
