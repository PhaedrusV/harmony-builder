/**
 * Row visibility (§4.2).
 *
 * Shown by default: the key's 7 diatonic pitch classes, in every octave.
 * A chromatic row is visible when the user revealed it, or — and then it is
 * locked (cannot be collapsed) — while either holds:
 *   1. any part has a note on that pitch class
 *   2. it is a chord tone of some declared chord
 */
import type { Song } from '../model/types';
import { declaredMask } from './naming';
import { bit, FULL_MASK, has, pc, type PcMask } from './pcset';
import { keyInfo, type KeyInfo } from './pitch';

export interface RowVisibility {
  key: KeyInfo;
  diatonicMask: PcMask;
  /** Chromatic pcs locked open by notes or declared chords. */
  lockedMask: PcMask;
  visibleMask: PcMask;
}

export function rowVisibility(song: Song): RowVisibility {
  // 1.0 UI supports one key; the union over key spans keeps the model honest.
  const keys = (song.keySpans.length ? song.keySpans : [{ start: 0, tonicPc: 0, tonicSpelling: 'C', mode: 'major' as const }]).map(keyInfo);
  const key = keys[0]!;
  const diatonicMask = keys.reduce((m, k) => m | k.diatonicMask, 0);
  let forced = 0;
  for (const n of song.notes) forced |= bit(pc(n.midi));
  for (const s of song.chordSpans) forced |= declaredMask(s.declared);
  const lockedMask = forced & ~diatonicMask & FULL_MASK;
  let revealed = 0;
  for (const p of song.revealedChromaticPcs) revealed |= bit(p);
  return { key, diatonicMask, lockedMask, visibleMask: diatonicMask | lockedMask | revealed };
}

export const isRowVisible = (v: RowVisibility, p: number): boolean => has(v.visibleMask, p);
export const isRowCollapsible = (v: RowVisibility, p: number): boolean =>
  !has(v.diatonicMask, p) && !has(v.lockedMask, p);

/**
 * Toggle a chromatic row. Returns the new revealed list, or the old one
 * unchanged when the row is diatonic or locked (collapse refused).
 */
export function toggleChromaticRow(song: Song, p: number): number[] {
  const v = rowVisibility(song);
  const cur = new Set(song.revealedChromaticPcs);
  // diatonic rows are always shown; locked rows are visible and can't collapse
  if (has(v.diatonicMask, p) || has(v.lockedMask, p)) return song.revealedChromaticPcs;
  if (cur.has(p)) cur.delete(p);
  else cur.add(p);
  return [...cur].sort((a, b) => a - b);
}

/**
 * Collapsed chromatic slots between visible diatonic rows a whole step apart
 * (where the ▸ chevron goes), for pcs not currently visible.
 */
export function collapsedSlots(v: RowVisibility): number[] {
  const out: number[] = [];
  for (let p = 0; p < 12; p++) {
    if (has(v.diatonicMask, p) || has(v.visibleMask, p)) continue;
    if (has(v.diatonicMask, p - 1) && has(v.diatonicMask, p + 1)) out.push(p);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Vertical range (user decision, Version B review): show only the pitch range
// in use, plus a small margin. Octaves beyond it are hidden until revealed
// with the toggles (song.view.revealedLow/High) or until notes use them.

/** Semitones shown beyond the highest and lowest notes. */
export const RANGE_MARGIN = 3;

export interface PitchRange {
  /** Inclusive MIDI bounds. */
  low: number;
  high: number;
}

/**
 * The range in use: the active part's range (`activePartId`; with none, the
 * top part's) together with every note ± RANGE_MARGIN. Octaves outside it stay
 * hidden until a note lands there or the user reveals them (octave toggles).
 */
export function inUseRange(song: Song, activePartId?: string): PitchRange {
  const part = song.parts.find((p) => p.id === activePartId) ?? [...song.parts].sort((a, b) => a.order - b.order)[0];
  let lo = part ? part.rangeLow : 60;
  let hi = part ? part.rangeHigh : 72;
  for (const n of song.notes) {
    if (n.midi - RANGE_MARGIN < lo) lo = n.midi - RANGE_MARGIN;
    if (n.midi + RANGE_MARGIN > hi) hi = n.midi + RANGE_MARGIN;
  }
  return { low: Math.max(0, lo), high: Math.min(127, hi) };
}

/** The range in use widened by the octaves the user revealed. */
export function visibleRange(song: Song, activePartId?: string): PitchRange {
  const r = inUseRange(song, activePartId);
  const v = song.view;
  return {
    low: Math.max(0, Math.min(r.low, v?.revealedLow ?? r.low)),
    high: Math.min(127, Math.max(r.high, v?.revealedHigh ?? r.high)),
  };
}

/**
 * New revealed bound after an octave toggle. `dir` 'up'/'down' picks the
 * edge; `show` reveals one more octave there, otherwise one revealed octave
 * is hidden again (never below the range in use). Returns undefined when the
 * edge is back at the range in use.
 */
export function toggleOctave(song: Song, edge: 'above' | 'below', show: boolean, activePartId?: string): number | undefined {
  const used = inUseRange(song, activePartId);
  const cur = visibleRange(song, activePartId);
  if (edge === 'above') {
    const next = show ? Math.min(127, cur.high + 12) : cur.high - 12;
    return next > used.high ? next : undefined;
  }
  const next = show ? Math.max(0, cur.low - 12) : cur.low + 12;
  return next < used.low ? next : undefined;
}

export type GridLane =
  | { kind: 'row'; midi: number; pc: number; diatonic: boolean; collapsible: boolean }
  /** A collapsed chromatic row between two diatonic rows a whole step apart (▸ chevron). */
  | { kind: 'slot'; midi: number; pc: number };

/** Lanes from the top of the grid down: visible rows and collapsed chromatic slots. */
export function gridLanes(v: RowVisibility, range: PitchRange, showAll = false): GridLane[] {
  const out: GridLane[] = [];
  for (let m = range.high; m >= range.low; m--) {
    const p = pc(m);
    const diatonic = has(v.diatonicMask, p);
    if (diatonic || showAll || has(v.visibleMask, p)) {
      out.push({ kind: 'row', midi: m, pc: p, diatonic, collapsible: !showAll && isRowCollapsible(v, p) });
    } else if (has(v.diatonicMask, p - 1) && has(v.diatonicMask, p + 1)) {
      out.push({ kind: 'slot', midi: m, pc: p });
    }
  }
  // no slot at either edge
  while (out[0]?.kind === 'slot') out.shift();
  while (out.at(-1)?.kind === 'slot') out.pop();
  return out;
}
