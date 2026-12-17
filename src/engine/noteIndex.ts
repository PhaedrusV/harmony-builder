/**
 * Per-part, start-sorted note arrays. Parts are monophonic (§3), so within a
 * part both starts and ends are sorted, which makes overlap queries and
 * neighbour lookups binary searches.
 */
import type { Note, Part, Song, Tick } from '../model/types';

export interface NoteIndex {
  notes: Song['notes'];
  byPart: Map<string, Note[]>;
  /** Parts sorted by score order, top first. */
  partsInOrder: Part[];
  /** The bottom part in score order (highest `order`): the bass voice. */
  bassPartId: string | undefined;
}

function sortPart(notes: Note[]): Note[] {
  return notes.sort((a, b) => a.start - b.start || a.dur - b.dur);
}

export function buildNoteIndex(song: Song): NoteIndex {
  const byPart = new Map<string, Note[]>();
  for (const p of song.parts) byPart.set(p.id, []);
  for (const n of song.notes) {
    let arr = byPart.get(n.partId);
    if (!arr) byPart.set(n.partId, (arr = []));
    arr.push(n);
  }
  for (const arr of byPart.values()) sortPart(arr);
  const partsInOrder = [...song.parts].sort((a, b) => a.order - b.order);
  return { notes: song.notes, byPart, partsInOrder, bassPartId: partsInOrder.at(-1)?.id };
}

/** Rebuild only the given parts (other parts' arrays are shared with `prev`). */
export function updateNoteIndex(prev: NoteIndex, song: Song, partIds: Iterable<string>): NoteIndex {
  if (prev.notes === song.notes) return prev;
  const ids = new Set(partIds);
  const byPart = new Map(prev.byPart);
  for (const id of ids) byPart.set(id, []);
  for (const n of song.notes) if (ids.has(n.partId)) byPart.get(n.partId)!.push(n);
  for (const id of ids) sortPart(byPart.get(id)!);
  return { ...prev, notes: song.notes, byPart };
}

/** First index whose note ends after `t`. */
function firstEndingAfter(arr: Note[], t: Tick): number {
  let lo = 0;
  let hi = arr.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    const n = arr[mid]!;
    if (n.start + n.dur > t) hi = mid;
    else lo = mid + 1;
  }
  return lo;
}

/** First index whose note starts at or after `t`. */
function firstStartingAtOrAfter(arr: Note[], t: Tick): number {
  let lo = 0;
  let hi = arr.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (arr[mid]!.start >= t) hi = mid;
    else lo = mid + 1;
  }
  return lo;
}

/** Notes of a part overlapping [start, end). */
export function overlapping(index: NoteIndex, partId: string, start: Tick, end: Tick): Note[] {
  const arr = index.byPart.get(partId);
  if (!arr) return [];
  const out: Note[] = [];
  for (let i = firstEndingAfter(arr, start); i < arr.length && arr[i]!.start < end; i++) out.push(arr[i]!);
  return out;
}

/** Note of a part sounding at tick t, if any. */
export function soundingAt(index: NoteIndex, partId: string, t: Tick): Note | undefined {
  const arr = index.byPart.get(partId);
  if (!arr) return undefined;
  const n = arr[firstEndingAfter(arr, t)];
  return n && n.start <= t ? n : undefined;
}

/**
 * Previous and next notes in the same part (any gap). Matched by id, not object
 * identity: undo/redo rebuilds note objects (Immer clones patch values) while the
 * index keeps its equal-valued copies for the parts the edit didn't touch.
 */
export function neighbors(index: NoteIndex, note: Note): { prev: Note | undefined; next: Note | undefined } {
  const arr = index.byPart.get(note.partId) ?? [];
  let i = firstStartingAtOrAfter(arr, note.start);
  while (i < arr.length && arr[i]!.id !== note.id && arr[i]!.start === note.start) i++;
  if (arr[i]?.id !== note.id) {
    // not indexed (shouldn't happen) — fall back to positional neighbours
    const j = firstStartingAtOrAfter(arr, note.start);
    return { prev: arr[j - 1], next: arr[j] };
  }
  return { prev: arr[i - 1], next: arr[i + 1] };
}

/** Expand [start, end) to cover the notes immediately before and after it in a part. */
export function expandToNeighbors(index: NoteIndex, partId: string, start: Tick, end: Tick): [Tick, Tick] {
  const arr = index.byPart.get(partId);
  if (!arr || !arr.length) return [start, end];
  let s = start;
  let e = end;
  const i = firstEndingAfter(arr, start); // first note ending after start
  const before = arr[i - 1];
  if (before) s = Math.min(s, before.start);
  const j = firstStartingAtOrAfter(arr, end);
  const after = arr[j];
  if (after) e = Math.max(e, after.start + after.dur);
  // notes straddling the range edges
  const straddle = arr[i];
  if (straddle && straddle.start < s) s = straddle.start;
  const last = arr[j - 1];
  if (last && last.start + last.dur > e) e = last.start + last.dur;
  return [s, e];
}
