/**
 * Part-writing warnings (§4.4), each can be turned off:
 *  - range:     a note outside its part's range
 *  - crossing:  a part sounding below a part that is lower in score order
 *               (an upper voice under a lower one); unisons are not crossings
 *  - parallels: two parts moving in the same direction from a perfect 5th to a
 *               perfect 5th, or from an octave / unison to an octave / unison
 *               (compound intervals included), with both parts changing pitch
 *               at the same moment. Motion across a rest in either part, and
 *               moves made one part at a time, don't count.
 *
 * Pure: depends only on the model and the note index.
 */
import type { Id, Note, Song, Tick } from '../model/types';
import { neighbors, overlapping, type NoteIndex } from './noteIndex';

export type WarningKind = 'range' | 'crossing' | 'parallel5' | 'parallel8';

export interface PartWarning {
  kind: WarningKind;
  /** Notes that carry the marker (the note itself; both notes of a pair). */
  noteIds: Id[];
  /** Parts involved (one for range, two for the others, upper first). */
  partIds: Id[];
  /** Where it happens: the note's start, the start of the crossing, the arrival of the parallel. */
  tick: Tick;
  /** Parallels: the notes the two parts move from (upper first). */
  fromNoteIds?: Id[];
}

export interface WarningOptions {
  range: boolean;
  crossing: boolean;
  parallels: boolean;
}

export const ALL_WARNINGS: WarningOptions = { range: true, crossing: true, parallels: true };

export interface WarningSet {
  list: PartWarning[];
  byNote: Map<Id, PartWarning[]>;
}

interface Segment {
  a: Note;
  b: Note;
  start: Tick;
  end: Tick;
}

/** Time segments where both parts sound, in order (parts are monophonic, so both arrays are sorted). */
function overlaps(A: Note[], B: Note[]): Segment[] {
  const out: Segment[] = [];
  let i = 0;
  let j = 0;
  while (i < A.length && j < B.length) {
    const a = A[i]!;
    const b = B[j]!;
    const ae = a.start + a.dur;
    const be = b.start + b.dur;
    const s = Math.max(a.start, b.start);
    const e = Math.min(ae, be);
    if (s < e) out.push({ a, b, start: s, end: e });
    if (ae < be) i++;
    else if (be < ae) j++;
    else {
      i++;
      j++;
    }
  }
  return out;
}

/**
 * Each part's notes the warnings for [start, end) depend on: every note sounding in
 * that window, every note overlapping those (they can extend past the edges), and one
 * note on either side (a parallel's "from" notes).
 */
function windowNotes(index: NoteIndex, start: Tick, end: Tick): Map<Id, Note[]> {
  let lo = start;
  let hi = end;
  for (const p of index.partsInOrder) {
    const ov = overlapping(index, p.id, start, end);
    if (!ov.length) continue;
    lo = Math.min(lo, ov[0]!.start);
    hi = Math.max(hi, ov.at(-1)!.start + ov.at(-1)!.dur);
  }
  const out = new Map<Id, Note[]>();
  for (const p of index.partsInOrder) {
    const ov = overlapping(index, p.id, lo, hi);
    if (!ov.length) continue;
    const prev = neighbors(index, ov[0]!).prev;
    const next = neighbors(index, ov.at(-1)!).next;
    out.set(p.id, [...(prev ? [prev] : []), ...ov, ...(next ? [next] : [])]);
  }
  return out;
}

/**
 * All warnings, or with `win` the warnings of the notes sounding in [start, end):
 * those are exactly the ones the whole-song pass gives them (notes outside the window
 * may get fewer). Cost is then proportional to the notes in the window, not the song.
 */
export function partWarnings(song: Song, index: NoteIndex, opts: WarningOptions = ALL_WARNINGS, win?: { start: Tick; end: Tick }): WarningSet {
  const list: PartWarning[] = [];
  const byPart = win ? windowNotes(index, win.start, win.end) : index.byPart;

  if (opts.range) {
    for (const p of index.partsInOrder) {
      for (const n of byPart.get(p.id) ?? []) {
        if (n.midi < p.rangeLow || n.midi > p.rangeHigh) list.push({ kind: 'range', noteIds: [n.id], partIds: [p.id], tick: n.start });
      }
    }
  }

  if (opts.crossing || opts.parallels) {
    const parts = index.partsInOrder;
    for (let i = 0; i < parts.length; i++) {
      for (let j = i + 1; j < parts.length; j++) {
        const up = parts[i]!;
        const low = parts[j]!;
        const segs = overlaps(byPart.get(up.id) ?? [], byPart.get(low.id) ?? []);
        for (let k = 0; k < segs.length; k++) {
          const s2 = segs[k]!;
          if (opts.crossing && s2.a.midi < s2.b.midi) {
            list.push({ kind: 'crossing', noteIds: [s2.a.id, s2.b.id], partIds: [up.id, low.id], tick: s2.start });
          }
          if (!opts.parallels || k === 0) continue;
          const s1 = segs[k - 1]!;
          if (s1.end !== s2.start) continue; // a rest in between
          const da = s2.a.midi - s1.a.midi;
          const db = s2.b.midi - s1.b.midi;
          if (da === 0 || db === 0 || Math.sign(da) !== Math.sign(db)) continue;
          const i1 = Math.abs(s1.a.midi - s1.b.midi) % 12;
          const i2 = Math.abs(s2.a.midi - s2.b.midi) % 12;
          const kind = i1 === 7 && i2 === 7 ? 'parallel5' : i1 === 0 && i2 === 0 ? 'parallel8' : null;
          if (kind) {
            list.push({ kind, noteIds: [s2.a.id, s2.b.id], partIds: [up.id, low.id], tick: s2.start, fromNoteIds: [s1.a.id, s1.b.id] });
          }
        }
      }
    }
  }

  list.sort((x, y) => x.tick - y.tick);
  const byNote = new Map<Id, PartWarning[]>();
  for (const w of list) {
    for (const id of w.noteIds) {
      const arr = byNote.get(id);
      if (arr) arr.push(w);
      else byNote.set(id, [w]);
    }
  }
  return { list, byNote };
}

const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const midiName = (m: number): string => `${NAMES[((m % 12) + 12) % 12]}${Math.floor(m / 12) - 1}`;

const KIND_TEXT: Record<WarningKind, string> = {
  range: 'outside the range',
  crossing: 'voice crossing',
  parallel5: 'parallel 5ths',
  parallel8: 'parallel octaves / unisons',
};

/** One line per warning on a note, e.g. "parallel 5ths with Lead", "outside Tenor’s range C3–A4". */
export function describeWarning(song: Song, w: PartWarning, noteId: Id): string {
  const name = (id: Id): string => song.parts.find((p) => p.id === id)?.name ?? '?';
  if (w.kind === 'range') {
    const p = song.parts.find((x) => x.id === w.partIds[0]);
    return p ? `outside ${p.name}’s range ${midiName(p.rangeLow)}–${midiName(p.rangeHigh)}` : KIND_TEXT.range;
  }
  const mine = song.notes.find((n) => n.id === noteId)?.partId;
  const other = w.partIds.find((id) => id !== mine) ?? w.partIds[1]!;
  if (w.kind === 'crossing') {
    const below = mine === w.partIds[0];
    return `${KIND_TEXT.crossing}: ${below ? 'below' : 'above'} ${name(other)}`;
  }
  return `${KIND_TEXT[w.kind]} with ${name(other)}`;
}
