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
import type { Note } from '../model/types';
import { keyAt, type SongAnalysis, type SpanAnalysis } from './analysis';
import { neighbors } from './noteIndex';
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
  for (const n of a.song.notes) if (pc(n.midi) === p) seen.add(spellNote(a, n));
  for (const s of a.spans) {
    const d = s.spanRef.declared;
    if (d && has(declaredMaskOf(d), p)) {
      const sp = spellReading(d.rootSpelling, d.rootPc, getTemplate(d.template), []).get(p);
      if (sp) seen.add(sp);
    }
  }
  return seen.size === 1 ? [...seen][0]! : spellInKey(p, key);
}
