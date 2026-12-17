/**
 * Suggestion mode (§4.5): ranked pitches for the active part at each onset of
 * the other parts, or at each beat where no other part is sounding.
 *
 * Ranking, in the spec's order (lexicographic):
 *   1. a chord tone that no other part is singing at that moment;
 *   2. the smallest move from this part's previous note (else its next note,
 *      else the middle of its range);
 *   3. staying within the part's range — applied as a filter: only pitches
 *      inside the range are offered. (With out-of-range candidates, rule 2
 *      ranks a pitch one semitone outside ahead of an in-range pitch two
 *      semitones away, and the dot can land on a hidden row.)
 * Remaining ties go to the pitch nearer the middle of the range, then the lower one.
 *
 * One addition (the user's Version B bass rule: "bass note should be assumed
 * from the chord if that's specified or confirmed"): with three or more parts,
 * in the bottom part under a declared chord, rule 1 is "the chord's bass note"
 * (slash bass, else root) instead of "a missing chord tone".
 *
 * Candidates are the chord's tones: the declared chord, else the derived
 * reading's template (its sung tones plus the tones it omits). No chord, no
 * suggestions.
 *
 * Pure: depends only on the analysis.
 */
import type { Id, Midi, Note, Tick } from '../model/types';
import type { SongAnalysis, SpanAnalysis } from './analysis';
import { overlapping, soundingAt } from './noteIndex';
import { bit, has, pc } from './pcset';
import { spanAt } from './spelling';

export const MAX_SUGGESTIONS = 3;

export interface Suggestion {
  midi: Midi;
  /** 1 = best. */
  rank: number;
  /** Rule 1: a chord tone no other part sings here. */
  missing: boolean;
  /** Bass rule: the declared chord's bass note, in the bottom part (3+ parts). */
  bass: boolean;
  /** Semitones from the reference note (rule 2). */
  move: number;
}

export interface SuggestionSlot {
  tick: Tick;
  /** Where a placed suggestion ends: the next position, the part's next note, or the song end. */
  end: Tick;
  options: Suggestion[];
}

/** Target chord tones of a span: declared chord, else the derived reading's template. */
export function targetMask(span: SpanAnalysis): number {
  if (span.declaredMask) return span.declaredMask;
  if (!span.reading) return 0;
  let m = span.effectiveMask;
  for (const p of span.reading.omitsPcs) m |= bit(p);
  return m;
}

/** Beat starts in [t0, t1). */
function beatTicks(a: SongAnalysis, t0: Tick, t1: Tick): Tick[] {
  const out: Tick[] = [];
  for (const m of a.measures) {
    if (m.start + m.length <= t0) continue;
    if (m.start >= t1) break;
    for (const b of m.beatStarts) {
      const t = m.start + b - m.phase;
      if (t >= m.start && t < m.start + m.length && t >= t0 && t < t1) out.push(t);
    }
  }
  return out;
}

/**
 * Candidate positions in [t0, t1): every onset in another part, plus every
 * beat where no other part sounds. Sorted, unique.
 */
export function suggestionPositions(a: SongAnalysis, partId: Id, t0: Tick, t1: Tick): Tick[] {
  const set = new Set<Tick>();
  const others = a.index.partsInOrder.filter((p) => p.id !== partId);
  for (const p of others) {
    for (const n of overlapping(a.index, p.id, t0, t1)) if (n.start >= t0) set.add(n.start);
  }
  for (const t of beatTicks(a, t0, t1)) {
    if (!others.some((p) => soundingAt(a.index, p.id, t))) set.add(t);
  }
  return [...set].sort((x, y) => x - y);
}

/** This part's note sounding at t, or the nearest before / after it. */
function partContext(arr: readonly Note[], t: Tick): { at?: Note; prev?: Note; next?: Note } {
  let lo = 0;
  let hi = arr.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (arr[mid]!.start <= t) lo = mid + 1;
    else hi = mid;
  }
  // arr[lo-1] starts at or before t
  const before = arr[lo - 1];
  if (before && before.start + before.dur > t) return { at: before, prev: arr[lo - 2], next: arr[lo] };
  return { prev: before, next: arr[lo] };
}

/** Ranked suggestions for one position (the part must be silent there). */
export function rankAt(a: SongAnalysis, partId: Id, t: Tick, max = MAX_SUGGESTIONS): Suggestion[] {
  const part = a.index.partsInOrder.find((p) => p.id === partId);
  const span = spanAt(a, t);
  if (!part || !span) return [];
  const target = targetMask(span);
  if (!target) return [];
  let sung = 0;
  for (const p of a.index.partsInOrder) {
    if (p.id === partId) continue;
    const n = soundingAt(a.index, p.id, t);
    if (n) sung |= bit(pc(n.midi));
  }
  const ctx = partContext(a.index.byPart.get(partId) ?? [], t);
  const center = (part.rangeLow + part.rangeHigh) / 2;
  const ref = ctx.prev?.midi ?? ctx.next?.midi ?? Math.round(center);
  const isBass = a.index.partsInOrder.length >= 3 && a.index.bassPartId === partId;
  const decl = span.spanRef.declared;
  const bassPc = isBass && decl ? (decl.bassPc ?? decl.rootPc) : undefined;

  const all: Suggestion[] = [];
  for (let m = Math.max(0, part.rangeLow); m <= Math.min(127, part.rangeHigh); m++) {
    const p = pc(m);
    if (!has(target, p)) continue;
    all.push({
      midi: m,
      rank: 0,
      missing: !has(sung, p),
      bass: bassPc !== undefined && p === bassPc,
      move: Math.abs(m - ref),
    });
  }
  const first = bassPc !== undefined ? (x: Suggestion) => +x.bass : (x: Suggestion) => +x.missing;
  all.sort(
    (x, y) =>
      first(y) - first(x) ||
      x.move - y.move ||
      Math.abs(x.midi - center) - Math.abs(y.midi - center) ||
      x.midi - y.midi,
  );
  return all.slice(0, max).map((s, i) => ({ ...s, rank: i + 1 }));
}

/**
 * Suggestion slots for a part in [t0, t1): positions where the part is silent,
 * each with up to `max` ranked options.
 */
export function suggestionSlots(a: SongAnalysis, partId: Id, t0: Tick, t1: Tick, max = MAX_SUGGESTIONS): SuggestionSlot[] {
  const songEnd = a.song.lengthTicks;
  const hi = Math.min(songEnd, t1);
  if (hi <= t0) return [];
  // look one measure past t1 for the last slot's end
  const lookahead = Math.min(songEnd, hi + (a.measures.at(-1)?.fullLength ?? 1920));
  const pos = suggestionPositions(a, partId, t0, lookahead);
  const arr = a.index.byPart.get(partId) ?? [];
  const out: SuggestionSlot[] = [];
  for (let i = 0; i < pos.length; i++) {
    const t = pos[i]!;
    if (t >= hi) break;
    const c = partContext(arr, t);
    if (c.at) continue;
    const end = Math.min(pos[i + 1] ?? songEnd, c.next?.start ?? songEnd, songEnd);
    if (end <= t) continue;
    const options = rankAt(a, partId, t, max);
    if (options.length) out.push({ tick: t, end, options });
  }
  return out;
}

/** The slot a number key fills: the one containing `tick`, else the first after it. */
export function slotFrom(a: SongAnalysis, partId: Id, tick: Tick): SuggestionSlot | undefined {
  const step = (a.measures.at(-1)?.fullLength ?? 1920) * 4;
  for (let t0 = Math.max(0, tick - step); t0 < a.song.lengthTicks; t0 += step) {
    const slot = suggestionSlots(a, partId, t0, t0 + step).find((s) => s.end > tick);
    if (slot) return slot;
  }
  return undefined;
}
