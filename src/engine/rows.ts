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
