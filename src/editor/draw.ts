/**
 * Canvas drawing for the grid, the pinned row labels and the chord lane.
 * Only the visible window is drawn (§4.1: one canvas layer + hit-testing).
 */
import type { SongAnalysis, SpanAnalysis } from '../engine/analysis';
import { overlapping } from '../engine/noteIndex';
import { has, pc } from '../engine/pcset';
import { displaySpelling, spellInKey } from '../engine/pitch';
import { rowLabel, spanAt, spellNote } from '../engine/spelling';
import { PPQ, type Note, type Song, type Tick } from '../model/types';
import { phraseParts, placeLyrics, type LyricPlacement } from '../engine/lyrics';
import { partWarnings, type PartWarning, type WarningOptions, type WarningSet } from '../engine/warnings';
import { suggestionSlots, type SuggestionSlot } from '../engine/suggest';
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
  /** Time-range selection (loop / new lyric phrase). */
  range: { start: Tick; end: Tick } | null;
  /** Part-writing warnings to mark (§4.4). */
  warnings: WarningOptions;
  /** Suggestion mode (§4.5). */
  suggest: boolean;
}

/** A drawn suggestion dot (content coordinates), for tapping. */
export interface SuggestDot {
  x: number;
  y: number;
  rank: number;
  midi: number;
  slot: SuggestionSlot;
}

const slotCache = new WeakMap<SongAnalysis, Map<string, SuggestionSlot[]>>();

/** Suggestion slots of the measures overlapping [t0, t1), cached per analysis, part and measure. */
export function slotsInView(a: SongAnalysis, partId: string, t0: Tick, t1: Tick): SuggestionSlot[] {
  let cache = slotCache.get(a);
  if (!cache) slotCache.set(a, (cache = new Map()));
  const out: SuggestionSlot[] = [];
  for (const m of a.measures) {
    if (m.start + m.length <= t0) continue;
    if (m.start >= t1) break;
    const key = `${partId}:${m.index}`;
    let slots = cache.get(key);
    if (!slots) cache.set(key, (slots = suggestionSlots(a, partId, m.start, m.start + m.length)));
    out.push(...slots);
  }
  return out;
}

const WARN_CHUNK = 8 * PPQ;
const warningCache = new WeakMap<SongAnalysis, Map<string, WarningSet>>();

/**
 * Warnings for the notes sounding in [t0, t1), cached per analysis, option set and
 * window (rounded out to 8-beat chunks). Only the notes in view are checked, so an
 * edit to a long song costs the same as one to a short song (§11).
 */
export function warningsOf(a: SongAnalysis, opts: WarningOptions, t0: Tick, t1: Tick): WarningSet {
  const start = Math.floor(t0 / WARN_CHUNK) * WARN_CHUNK;
  const end = Math.ceil(t1 / WARN_CHUNK) * WARN_CHUNK;
  const key = `${+opts.range}${+opts.crossing}${+opts.parallels}:${start}:${end}`;
  let byKey = warningCache.get(a);
  if (!byKey) warningCache.set(a, (byKey = new Map()));
  let set = byKey.get(key);
  if (!set) {
    if (byKey.size > 8) byKey.clear();
    byKey.set(key, (set = partWarnings(a.song, a.index, opts, { start, end })));
  }
  return set;
}

/** Badge text for a note's warnings: "×" crossing, "5" / "8" parallels (range is shown by hatching). */
export function badgeText(ws: readonly PartWarning[]): string {
  let t = '';
  if (ws.some((w) => w.kind === 'crossing')) t += '×';
  if (ws.some((w) => w.kind === 'parallel5')) t += '5';
  if (ws.some((w) => w.kind === 'parallel8')) t += '8';
  return t;
}

let hatchCache: { ink: string; pattern: CanvasPattern | null; ctx: CanvasRenderingContext2D } | null = null;
function hatch(ctx: CanvasRenderingContext2D, ink: string): CanvasPattern | string {
  if (hatchCache && hatchCache.ink === ink && hatchCache.ctx === ctx) return hatchCache.pattern ?? ink;
  const c = document.createElement('canvas');
  c.width = c.height = 8;
  const x = c.getContext('2d')!;
  x.strokeStyle = ink;
  x.lineWidth = 1.5;
  x.beginPath();
  for (const o of [-8, 0, 8]) {
    x.moveTo(o, 8);
    x.lineTo(o + 8, 0);
  }
  x.stroke();
  const pattern = ctx.createPattern(c, 'repeat');
  hatchCache = { ink, pattern, ctx };
  return pattern ?? ink;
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

export function drawGrid(ctx: CanvasRenderingContext2D, g: Geometry, v: View, st: DrawState): SuggestDot[] {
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

  // time-range selection
  if (st.range) {
    const x0 = xOf(g, st.range.start);
    ctx.fillStyle = st.dark ? 'rgba(120, 160, 255, 0.14)' : 'rgba(37, 99, 235, 0.09)';
    ctx.fillRect(x0, v.sy, xOf(g, st.range.end) - x0, v.h);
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
  const warnSet = st.warnings.range || st.warnings.crossing || st.warnings.parallels ? warningsOf(analysis, st.warnings, t0, t1) : null;
  const warned: Array<{ ws: PartWarning[]; x: number; y: number; w: number; h: number; active: boolean }> = [];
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
      const ws = warnSet?.byNote.get(n.id);
      if (ws) warned.push({ ws, x, y, w, h, active });
    }
  }
  ctx.globalAlpha = 1;

  // warnings (§4.4), in neutral ink so they add no color-coding (§11):
  // out-of-range notes hatched, crossings and parallels badged on the note's corner
  if (warned.length) {
    const ink = pal.text;
    ctx.font = '700 10px system-ui, -apple-system, Segoe UI, sans-serif';
    ctx.textAlign = 'center';
    for (const m of warned) {
      ctx.globalAlpha = m.active ? 0.85 : 0.55;
      if (m.ws.some((w) => w.kind === 'range')) {
        ctx.fillStyle = hatch(ctx, ink);
        roundRect(ctx, m.x, m.y, m.w, m.h, 4);
        ctx.fill();
      }
      const t = badgeText(m.ws);
      if (!t) continue;
      const bw = Math.max(13, ctx.measureText(t).width + 6);
      const bx = m.x + m.w - bw / 2 - 1;
      const by = m.y - 1;
      ctx.globalAlpha = m.active ? 1 : 0.7;
      ctx.fillStyle = ink;
      roundRect(ctx, bx - bw / 2, by - 6.5, bw, 13, 6.5);
      ctx.fill();
      ctx.fillStyle = pal.bg;
      ctx.fillText(t, bx, by + 0.5);
    }
    ctx.textAlign = 'start';
    ctx.globalAlpha = 1;
  }
  if (selected) {
    ctx.strokeStyle = pal.accent;
    ctx.lineWidth = 2;
    roundRect(ctx, selected.x - 2, selected.y - 2, selected.w + 4, selected.h + 4, 5);
    ctx.stroke();
    ctx.fillStyle = pal.accent;
    ctx.fillRect(selected.x + selected.w - 3, selected.y + 3, 2, selected.h - 6); // resize grip
  }

  // suggestion dots (§4.5): ranked 1–3 in the active part's color; the best one shows the slot's length
  const dots: SuggestDot[] = [];
  const activePart = song.parts.find((p) => p.id === st.activePartId);
  if (st.suggest && activePart) {
    const color = partColor(activePart.color, st.dark);
    const ink = st.dark && color === '#e6e4df' ? '#111' : '#fff';
    ctx.font = '700 10px system-ui, -apple-system, Segoe UI, sans-serif';
    ctx.textAlign = 'center';
    // a suggestion on a collapsed chromatic row sits on its slot (the ▸ strip)
    const slotLane = new Map<number, number>();
    g.lanes.forEach((l, i) => l.kind === 'slot' && slotLane.set(l.midi, i));
    for (const slot of slotsInView(analysis, activePart.id, t0, t1)) {
      const sx = xOf(g, slot.tick);
      const sw = (slot.end - slot.tick) * g.pxPerTick;
      for (const o of slot.options) {
        const row = g.laneOfMidi.get(o.midi);
        const li = row ?? slotLane.get(o.midi);
        if (li === undefined) continue;
        const cy = g.laneTop[li]! + g.laneH[li]! / 2;
        const cx = sx + Math.min(12, Math.max(7, sw / 2));
        if (o.rank === 1 && row !== undefined) {
          ctx.globalAlpha = 0.55;
          ctx.strokeStyle = color;
          ctx.lineWidth = 1.25;
          ctx.setLineDash([3, 3]);
          roundRect(ctx, sx + 1.5, g.laneTop[li]! + 3.5, sw - 3, g.rowH - 7, 4);
          ctx.stroke();
          ctx.setLineDash([]);
        }
        const r = o.rank === 1 ? 8 : o.rank === 2 ? 7 : 6.5;
        ctx.globalAlpha = o.rank === 1 ? 1 : o.rank === 2 ? 0.72 : 0.5;
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.arc(cx, cy, r, 0, Math.PI * 2);
        ctx.fill();
        ctx.globalAlpha = 1;
        ctx.fillStyle = ink;
        ctx.fillText(String(o.rank), cx, cy + 0.5);
        dots.push({ x: cx, y: cy, rank: o.rank, midi: o.midi, slot });
      }
    }
    ctx.textAlign = 'start';
    ctx.globalAlpha = 1;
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
  return dots;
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

// ---------------------------------------------------------------------------
// Lyric lane (pinned bottom, §7: "lyrics show in a strip under the active part's notes")

export const LYRIC_TOP = 16;
export const LYRIC_LINE = 18;

/** Verse numbers in use, ascending (one text line each). */
export function verseLines(song: Song): number[] {
  return [...new Set(song.lyricPhrases.map((p) => p.verse))].sort((a, b) => a - b);
}

/** Lane height: a bracket strip plus one line per verse; at least a 44 px touch target (§11). */
export function lyricLaneHeight(song: Song): number {
  return Math.max(44, LYRIC_TOP + Math.max(1, verseLines(song).length) * LYRIC_LINE + 4);
}

const placementCache = new WeakMap<SongAnalysis, LyricPlacement>();
export function placementOf(a: SongAnalysis): LyricPlacement {
  let p = placementCache.get(a);
  if (!p) placementCache.set(a, (p = placeLyrics(a.song, a.index)));
  return p;
}

export interface LyricHit {
  phraseId: string;
  x0: number;
  x1: number;
}

export function drawLyricLane(ctx: CanvasRenderingContext2D, g: Geometry, v: View, st: DrawState, height: number): LyricHit[] {
  const { pal, song, analysis } = st;
  const hits: LyricHit[] = [];
  ctx.save();
  ctx.fillStyle = pal.laneBg;
  ctx.fillRect(0, 0, v.w, height);
  ctx.translate(-v.sx, 0);
  const t0 = v.sx / g.pxPerTick;
  const t1 = (v.sx + v.w) / g.pxPerTick;
  if (st.range) {
    const x0 = xOf(g, st.range.start);
    ctx.fillStyle = st.dark ? 'rgba(120, 160, 255, 0.16)' : 'rgba(37, 99, 235, 0.10)';
    ctx.fillRect(x0, 0, xOf(g, st.range.end) - x0, height);
  }
  ctx.fillStyle = pal.barLine;
  for (const m of g.measures) if (m.start >= t0 && m.start <= t1) ctx.fillRect(xOf(g, m.start), 0, 1, height);

  const placement = placementOf(analysis);
  const lines = verseLines(song);
  const lineOf = new Map(lines.map((vn, i) => [vn, i]));
  const active = st.activePartId;
  const part = song.parts.find((p) => p.id === active);
  const color = part ? partColor(part.color, st.dark) : pal.text;
  ctx.textBaseline = 'middle';

  // phrase brackets (phrases sung by the active part) with count warnings
  for (const ph of song.lyricPhrases) {
    if (!phraseParts(song, ph).includes(active)) continue;
    const off = ph.offsetTicks ?? 0;
    const a = ph.start + off;
    const b = ph.end + off;
    if (b < t0 || a > t1) continue;
    const x0 = xOf(g, a) + 2;
    const x1 = xOf(g, b) - 2;
    hits.push({ phraseId: ph.id, x0, x1 });
    const warn = placement.warnings.find((w) => w.phraseId === ph.id && w.partId === active);
    ctx.strokeStyle = warn ? '#d0312d' : pal.spanBorder;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(x0, 11);
    ctx.lineTo(x0, 5);
    ctx.lineTo(x1, 5);
    ctx.lineTo(x1, 11);
    ctx.stroke();
    ctx.font = '600 10px system-ui, sans-serif';
    let label = lines.length > 1 ? `v${ph.verse}` : '';
    if (warn) label = `⚠ ${warn.syllables} syllables / ${warn.notes} notes${label ? ` · ${label}` : ''}`;
    if (label) {
      const w = ctx.measureText(label).width + 8;
      ctx.fillStyle = pal.laneBg;
      ctx.fillRect(x0 + 6, 0, w, 11);
      ctx.fillStyle = warn ? '#d0312d' : pal.muted;
      ctx.fillText(label, x0 + 10, 5.5);
    }
  }

  // syllables under the active part's notes, one line per verse
  ctx.font = '13px system-ui, -apple-system, Segoe UI, sans-serif';
  /** Where the last syllable on each verse line ended: short notes push the next one right instead of overlapping. */
  const lineEnd = new Map<number, number>();
  for (const n of overlapping(analysis.index, active, t0 - 4 * 480, t1)) {
    for (const ps of placement.byNote.get(n.id) ?? []) {
      if (ps.partId !== active) continue;
      const line = lineOf.get(ps.verse) ?? 0;
      const y = LYRIC_TOP + line * LYRIC_LINE + LYRIC_LINE / 2;
      const x0 = xOf(g, n.start) + 3;
      const xe = xOf(g, n.start + n.dur) - 3;
      if (ps.text !== null) {
        const x = Math.max(x0, (lineEnd.get(line) ?? -Infinity) + 5);
        const hyphen = ps.syllabic === 'begin' || ps.syllabic === 'middle';
        ctx.fillStyle = pal.text;
        ctx.fillText(ps.text, x, y);
        const tw = ctx.measureText(ps.text).width;
        lineEnd.set(line, x + tw);
        if (hyphen) {
          const hx = Math.max(x + tw + 3, (x + tw + xe) / 2);
          ctx.fillStyle = pal.muted;
          ctx.fillText('-', hx, y);
          lineEnd.set(line, hx + ctx.measureText('-').width);
        }
        if (ps.extend === 'start') {
          ctx.fillStyle = color;
          ctx.fillRect(x + tw + 2, y + 6, Math.max(0, xe - x - tw - 2), 1.5);
        }
      } else if (ps.extend) {
        ctx.fillStyle = color;
        ctx.fillRect(x0 - 6, y + 6, xe - x0 + 6, 1.5);
      }
    }
  }
  if (!song.lyricPhrases.length) {
    ctx.fillStyle = pal.muted;
    ctx.font = '12px system-ui, sans-serif';
    ctx.fillText('Lyrics: drag across empty cells (or here) to select a time range, then ✎ Lyrics', v.sx + 8, LYRIC_TOP + LYRIC_LINE / 2);
  }
  ctx.restore();
  return hits;
}

export const pcOfMidi = pc;
