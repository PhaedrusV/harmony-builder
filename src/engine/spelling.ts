/**
 * Note spelling (§5.5).
 *
 *  1. A per-note override always wins.
 *  2. A chord tone of its span (the span containing its onset, not an active
 *     NCT there) takes the chord's spelling (tones spelled by interval from the
 *     root: D7 → D F♯ A C).
 *  3. A diatonic pitch class takes the key's spelling.
 *  4. A chromatic pitch class follows melodic direction: rising → raised lower
 *     diatonic neighbour (C→C♯→D), falling → lowered upper neighbour
 *     (D→D♭→C). Direction is where the line goes next; if the next note
 *     repeats the pitch or there is none, where it came from.
 *  5. Otherwise: closest to the key center on the line of fifths.
 */
import type { Note, Tick } from '../model/types';
import { keyAt, type SongAnalysis, type SpanAnalysis } from './analysis';
import { neighbors, overlapping } from './noteIndex';
import { has, pc } from './pcset';
import { lofInKey, pcOfSpelling, spellInKey, spellingAtLof, type KeyInfo } from './pitch';
import { declaredMask as declaredMaskOf, spellReading } from './naming';
import { getTemplate } from './templates';

export function spanAt(a: SongAnalysis, tick: number): SpanAnalysis | undefined {
  const spans = a.spans;
  let lo = 0;
  let hi = spans.length - 1;
  let found: SpanAnalysis | undefined;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const s = spans[mid]!;
    if (s.start <= tick) {
      if (tick < s.end) found = s;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return found;
}

function chromaticSpelling(p: number, dir: number, key: KeyInfo): string {
  if (dir > 0) return spellingAtLof(lofInKey(p - 1, key) + 7); // raise the diatonic note below
  if (dir < 0) return spellingAtLof(lofInKey(p + 1, key) - 7); // lower the diatonic note above
  return spellInKey(p, key);
}

export type SpellingSource = 'override' | 'chord' | 'key' | 'melodic' | 'fallback';

export function spellNoteWithSource(a: SongAnalysis, note: Note): { spelling: string; source: SpellingSource } {
  const p = pc(note.midi);
  if (note.spellingOverride && pcOfSpelling(note.spellingOverride) === p) {
    return { spelling: note.spellingOverride, source: 'override' };
  }
  const span = spanAt(a, note.start);
  const key = span?.key ?? keyAt(a.song, note.start);
  if (span?.reading && !span.roles.get(note.id)?.active) {
    const s = span.reading.toneSpellings.get(p);
    if (s) return { spelling: s, source: 'chord' };
  }
  if (has(key.diatonicMask, p)) return { spelling: spellInKey(p, key), source: 'key' };
  const { prev, next } = neighbors(a.index, note);
  let dir = next ? Math.sign(next.midi - note.midi) : 0;
  if (dir === 0 && prev) dir = Math.sign(note.midi - prev.midi);
  if (dir !== 0) return { spelling: chromaticSpelling(p, dir, key), source: 'melodic' };
  return { spelling: spellInKey(p, key), source: 'fallback' };
}

export function spellNote(a: SongAnalysis, note: Note): string {
  return spellNoteWithSource(a, note).spelling;
}

/**
 * Label for a pitch row (§4.2): if every spelled occurrence of the pc (notes and
 * declared chord tones) agrees, use it; otherwise the key-preferred spelling.
 */
export function rowLabel(a: SongAnalysis, p: number, key: KeyInfo): string {
  if (has(key.diatonicMask, p)) return spellInKey(p, key);
  const seen = new Set<string>();
  const take = (m: Map<number, Set<string>>): void => {
    for (const sp of m.get(p) ?? []) seen.add(sp);
  };
  let t = 0;
  for (const s of a.spans) {
    if (s.start > t) take(spellingsFrom(a, t, s.start)); // notes outside every span (normally none)
    take(spanSpellings(a, s));
    if (seen.size > 1) return spellInKey(p, key);
    t = Math.max(t, s.end);
  }
  take(spellingsFrom(a, t, Infinity));
  return seen.size === 1 ? [...seen][0]! : spellInKey(p, key);
}

/** Spellings, per pc, of the notes starting in [start, end). */
function spellingsFrom(a: SongAnalysis, start: Tick, end: Tick, into = new Map<number, Set<string>>()): Map<number, Set<string>> {
  for (const partId of a.index.byPart.keys()) {
    for (const n of overlapping(a.index, partId, start, end)) {
      if (n.start < start) continue;
      const p = pc(n.midi);
      let set = into.get(p);
      if (!set) into.set(p, (set = new Set()));
      set.add(spellNote(a, n));
    }
  }
  return into;
}

const spanSpellingCache = new WeakMap<SpanAnalysis, Map<number, Set<string>>>();

/**
 * Spellings, per pc, of the notes starting in a span and of its declared chord's
 * tones. Cached on the span's analysis: reanalysis hands back the same object only
 * when nothing a spelling depends on changed (the span's notes, their neighbours —
 * dirty ranges are widened to them — its key and chord), so after an edit only the
 * re-analyzed spans are spelled again instead of the whole song (§11).
 */
function spanSpellings(a: SongAnalysis, s: SpanAnalysis): Map<number, Set<string>> {
  let m = spanSpellingCache.get(s);
  if (m) return m;
  m = spellingsFrom(a, s.start, s.end);
  const d = s.spanRef.declared;
  if (d) {
    const mask = declaredMaskOf(d);
    for (const [p, sp] of spellReading(d.rootSpelling, d.rootPc, getTemplate(d.template), [])) {
      if (!has(mask, p)) continue;
      let set = m.get(p);
      if (!set) m.set(p, (set = new Set()));
      set.add(sp);
    }
  }
  spanSpellingCache.set(s, m);
  return m;
}
