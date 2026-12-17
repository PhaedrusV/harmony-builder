/**
 * Semantic edit actions. Each is one undoable step (drags coalesce into one).
 */
import { current, type Draft } from 'immer';
import { measures, measureAt, type Measure } from '../engine/meter';
import { lofOf, spellingAtLof, pcOfSpelling } from '../engine/pitch';
import { pc } from '../engine/pcset';
import { toggleChromaticRow, toggleOctave, rowVisibility, visibleRange } from '../engine/rows';
import { spellNote } from '../engine/spelling';
import { duplicatePhrase } from '../engine/lyrics';
import { slotFrom, type SuggestionSlot } from '../engine/suggest';
import { makeId } from '../model/factory';
import { PART_COLORS, partsFromPreset, type Preset } from '../model/presets';
import type { ChordSpan, DeclaredChord, ExportSettings, KeySpan, Mode, NctKind, Note, Part, PlaybackMix, Song, SongSettings, Tick } from '../model/types';
import { NCT_KINDS, PPQ } from '../model/types';
import { closeCoalesce, edit, editView, setUi, type EditorStore } from './store';

export const MIN_DUR: Tick = PPQ / 4; // 16th

// ---------------------------------------------------------------------------
// Helpers

function allMeasures(song: Song, until: Tick): Measure[] {
  return measures(song, until);
}

/** Snap a tick to the grid, relative to its measure start (pickups align). */
export function snapTick(song: Song, t: Tick, snap: Tick, mode: 'floor' | 'round' = 'floor'): Tick {
  const tt = Math.max(0, t);
  const m = measureAt(allMeasures(song, tt + 1), tt);
  const rel = (tt - m.start) / snap;
  return m.start + (mode === 'floor' ? Math.floor(rel) : Math.round(rel)) * snap;
}

/**
 * Grow the song to cover `end` (rounded up to a measure), adding one chord
 * span per new measure. `ms` must cover `end`.
 */
function extendTo(d: Draft<Song>, end: Tick, ms: Measure[]): void {
  if (end <= d.lengthTicks) return;
  const last = measureAt(ms, end - 1);
  const newLen = last.start + last.length;
  for (const m of ms) {
    if (m.start >= d.lengthTicks && m.start < newLen) {
      d.chordSpans.push({ id: makeId('c'), start: m.start, end: m.start + m.length });
    }
  }
  d.lengthTicks = newLen;
}

/** Plain (proxy-free) snapshot of the draft's notes: scanning drafts costs a proxy per note. */
const plainNotes = (d: Draft<Song>): Note[] => current(d.notes) as Note[];

/**
 * Replace the draft's whole note list with a plain array. Frozen, because Immer
 * walks every object of an unfrozen array assigned into a draft looking for nested
 * drafts (a few ms per edit at 3,000+ notes, §11); a frozen one it takes as is.
 */
function setNotes(d: Draft<Song>, notes: Note[]): void {
  d.notes = Object.freeze(notes) as Note[];
}

function removeNoteRefs(d: Draft<Song>, ids: Set<string>): void {
  if (!ids.size) return;
  setNotes(d, plainNotes(d).filter((n) => !ids.has(n.id)));
  const tags = current(d.nctTags);
  if (tags.some((t) => ids.has(t.noteId))) d.nctTags = tags.filter((t) => !ids.has(t.noteId));
}

/**
 * Monophonic placement (§3) on a plain array: an earlier overlapping note of
 * the same part is trimmed to end at the new start; a note starting inside
 * the new one is dropped. `note` replaces any note with the same id.
 */
export function placeMonophonic(notes: readonly Note[], note: Note): { notes: Note[]; dropped: Set<string> } {
  const end = note.start + note.dur;
  const out: Note[] = [];
  const dropped = new Set<string>();
  for (const o of notes) {
    if (o.id === note.id) continue;
    if (o.partId !== note.partId || o.start + o.dur <= note.start || o.start >= end) out.push(o);
    else if (o.start < note.start) {
      const t: Note = { ...o, dur: note.start - o.start };
      delete t.tieToNext;
      out.push(t);
    } else dropped.add(o.id);
  }
  out.push(note);
  return { notes: out, dropped };
}

/** Replace/insert `note` with the monophonic rule and drop refs to removed notes. */
function place(d: Draft<Song>, note: Note): void {
  const { notes, dropped } = placeMonophonic(plainNotes(d), note);
  setNotes(d, notes);
  if (dropped.size) {
    const tags = current(d.nctTags);
    if (tags.some((t) => dropped.has(t.noteId))) d.nctTags = tags.filter((t) => !dropped.has(t.noteId));
  }
}

const getNote = (d: Draft<Song>, id: string): Note | undefined => plainNotes(d).find((n) => n.id === id);

const clampMidi = (m: number): number => Math.max(0, Math.min(127, m));

// ---------------------------------------------------------------------------
// Notes

export function addNote(store: EditorStore, spec: { partId: string; start: Tick; midi: number; dur: Tick }): string {
  const id = makeId('n');
  const s = store.getState().song;
  const end = spec.start + spec.dur;
  const ms = allMeasures(s, end + 1);
  edit(store, 'Add note', (d) => {
    extendTo(d, end, ms);
    place(d, { id, partId: spec.partId, start: spec.start, dur: spec.dur, midi: spec.midi });
  });
  setUi(store, { selectedNoteId: id, activePartId: spec.partId, cursor: { tick: end, midi: spec.midi } });
  return id;
}

/**
 * Suggestion mode (§4.5): place the rank-th suggestion of the slot at the
 * cursor (or the next slot) in the active part, then move the cursor to the
 * slot's end so the next key press fills the next slot. Returns the placed
 * midi, or false when there is nothing to place.
 */
export function placeSuggestion(store: EditorStore, rank: number, slot?: SuggestionSlot): number | false {
  const s = store.getState();
  const partId = s.ui.activePartId;
  if (!partId) return false;
  const sl = slot ?? slotFrom(s.analysis, partId, s.ui.cursor.tick);
  const opt = sl?.options.find((o) => o.rank === rank);
  if (!sl || !opt) return false;
  addNote(store, { partId, start: sl.tick, midi: opt.midi, dur: sl.end - sl.tick });
  setUi(store, { selectedNoteId: null, cursor: { tick: sl.end, midi: opt.midi } });
  return opt.midi;
}

function moved(n: Note, dTick: Tick, dMidi: number): Note {
  const m: Note = { ...n, start: Math.max(0, n.start + dTick), midi: clampMidi(n.midi + dMidi) };
  if (dMidi !== 0) delete m.spellingOverride;
  return m;
}

/** Drag-move: (dTick, dMidi) are totals since the drag started. */
export function dragMoveNote(store: EditorStore, dragKey: string, noteId: string, dTick: Tick, dMidi: number): void {
  const s = store.getState().song;
  const ms = allMeasures(s, s.lengthTicks + 64 * 4 * PPQ);
  edit(
    store,
    'Move note',
    (d) => {
      const n = getNote(d, noteId);
      if (!n) return;
      const m = moved(n, dTick, dMidi);
      extendTo(d, m.start + m.dur, ms);
      place(d, m);
    },
    { coalesce: dragKey },
  );
}

/** Drag-resize: newEnd is absolute. */
export function dragResizeNote(store: EditorStore, dragKey: string, noteId: string, newEnd: Tick): void {
  const s = store.getState().song;
  const ms = allMeasures(s, Math.max(s.lengthTicks, newEnd) + 4 * 4 * PPQ);
  edit(
    store,
    'Resize note',
    (d) => {
      const n = getNote(d, noteId);
      if (!n) return;
      const m: Note = { ...n, dur: Math.max(MIN_DUR, newEnd - n.start) };
      extendTo(d, m.start + m.dur, ms);
      place(d, m);
    },
    { coalesce: dragKey },
  );
}

export const endDrag = closeCoalesce;

export function moveNote(store: EditorStore, noteId: string, dTick: Tick, dMidi: number): void {
  const s = store.getState().song;
  const ms = allMeasures(s, s.lengthTicks + 4 * 4 * PPQ);
  edit(store, 'Move note', (d) => {
    const n = getNote(d, noteId);
    if (!n) return;
    const m = moved(n, dTick, dMidi);
    extendTo(d, m.start + m.dur, ms);
    place(d, m);
  });
}

export function setNoteDur(store: EditorStore, noteId: string, dur: Tick): void {
  const s = store.getState().song;
  const n0 = s.notes.find((n) => n.id === noteId);
  if (!n0) return;
  const ms = allMeasures(s, n0.start + dur + 1);
  edit(store, 'Change duration', (d) => {
    const n = getNote(d, noteId);
    if (!n) return;
    const m: Note = { ...n, dur: Math.max(MIN_DUR, dur) };
    extendTo(d, m.start + m.dur, ms);
    place(d, m);
  });
}

export function deleteNote(store: EditorStore, noteId: string): void {
  edit(store, 'Delete note', (d) => removeNoteRefs(d, new Set([noteId])));
  const ui = store.getState().ui;
  if (ui.selectedNoteId === noteId) setUi(store, { selectedNoteId: null });
}

/** Split a note at tick `at` (strictly inside it). Returns the new note's id. */
export function splitNote(store: EditorStore, noteId: string, at: Tick): string | null {
  const n0 = store.getState().song.notes.find((n) => n.id === noteId);
  if (!n0 || at <= n0.start || at >= n0.start + n0.dur) return null;
  const id = makeId('n');
  edit(store, 'Split note', (d) => {
    const n = getNote(d, noteId)!;
    const first: Note = { ...n, dur: at - n.start };
    delete first.tieToNext;
    const second: Note = { id, partId: n.partId, start: at, dur: n.start + n.dur - at, midi: n.midi };
    if (n.spellingOverride) second.spellingOverride = n.spellingOverride;
    if (n.tieToNext) second.tieToNext = true;
    setNotes(d, [...plainNotes(d).filter((x) => x.id !== noteId), first, second]);
  });
  return id;
}

/** Flip the note's enharmonic spelling (F♯ ↔ G♭, C ↔ B♯ …). */
/** Accidentals of a line-of-fifths position: + sharps, − flats (F…B on the line are naturals). */
const accidentalsAt = (lof: number): number => Math.floor((lof + 1) / 7);

/**
 * The enharmonic flip of a spelling (§4.4 context menu): the same pitch a
 * dozen fifths away with the fewest accidentals, at most one (C♯↔D♭, B↔C♭,
 * E𝄫→D). Undefined when there is none, e.g. a natural D, G or A.
 */
export function flipAlternative(spelling: string): string | undefined {
  const lof = lofOf(spelling);
  const best = [lof - 12, lof + 12]
    .filter((l) => Math.abs(accidentalsAt(l)) <= 1)
    .sort((a, b) => Math.abs(accidentalsAt(a)) - Math.abs(accidentalsAt(b)))[0];
  return best === undefined ? undefined : spellingAtLof(best);
}

export function flipSpelling(store: EditorStore, noteId: string): void {
  const s = store.getState();
  const note = s.song.notes.find((n) => n.id === noteId);
  if (!note) return;
  const current = spellNote(s.analysis, note);
  const alt = flipAlternative(current);
  if (!alt) return;
  let computedWithout: string | undefined;
  if (note.spellingOverride) {
    const tmp: Note = { ...note };
    delete tmp.spellingOverride;
    computedWithout = spellNote(s.analysis, tmp);
  }
  edit(store, 'Flip spelling', (d) => {
    const notes = plainNotes(d);
    const i = notes.findIndex((x) => x.id === noteId);
    if (i < 0) return;
    const n: Note = { ...notes[i]! };
    // dropping the override is enough when that brings back the computed spelling
    if (computedWithout === alt) delete n.spellingOverride;
    else n.spellingOverride = alt;
    setNotes(d, notes.map((x, k) => (k === i ? n : x)));
  });
}

// ---------------------------------------------------------------------------
// NCT tags

function setTag(d: Draft<Song>, noteId: string, spanId: string, tag: { kind: NctKind; source: 'user' | 'auto'; rejected?: boolean } | null): void {
  const rest = d.nctTags.filter((t) => !(t.noteId === noteId && t.chordSpanId === spanId));
  if (tag) rest.push({ noteId, chordSpanId: spanId, ...tag });
  d.nctTags = rest;
}

/** Set (or clear, with null) a user NCT tag on a (note, span) pair. */
export function setUserNct(store: EditorStore, noteId: string, spanId: string, kind: NctKind | null): void {
  edit(store, kind ? 'Tag NCT' : 'Clear NCT tag', (d) => setTag(d, noteId, spanId, kind ? { kind, source: 'user' } : null));
}

/** `N` key: cycle none → passing → neighbor → … → other → none. */
export function cycleNct(store: EditorStore, noteId: string, spanId: string): void {
  const t = store.getState().song.nctTags.find((x) => x.noteId === noteId && x.chordSpanId === spanId && x.source === 'user');
  const i = t ? NCT_KINDS.indexOf(t.kind) : -1;
  setUserNct(store, noteId, spanId, i + 1 < NCT_KINDS.length ? NCT_KINDS[i + 1]! : null);
}

/** Accept (true), reject (false) or forget (null) an auto-NCT suggestion. */
export function decideAutoNct(store: EditorStore, noteId: string, spanId: string, kind: NctKind, accept: boolean | null): void {
  edit(store, accept === null ? 'Reset auto NCT' : accept ? 'Accept auto NCT' : 'Reject auto NCT', (d) =>
    setTag(d, noteId, spanId, accept === null ? null : accept ? { kind, source: 'auto' } : { kind, source: 'auto', rejected: true }),
  );
}

// ---------------------------------------------------------------------------
// Chord spans

export function pickChord(store: EditorStore, spanId: string, chord: DeclaredChord | null): void {
  edit(store, chord ? 'Pick chord' : 'Clear chord', (d) => {
    const sp = d.chordSpans.find((x) => x.id === spanId);
    if (!sp) return;
    if (chord) sp.declared = { ...chord };
    else delete sp.declared;
  });
}

/** "Keep the effective name": declared := the effective reading (when it is a plain template). */
export function canKeepEffective(store: EditorStore, spanId: string): boolean {
  const sa = store.getState().analysis.spanById.get(spanId);
  return !!sa?.reading && sa.reading.addsPcs.length === 0;
}

export function keepEffective(store: EditorStore, spanId: string): void {
  const sa = store.getState().analysis.spanById.get(spanId);
  const r = sa?.reading;
  if (!r || r.addsPcs.length) return;
  const chord: DeclaredChord = { rootPc: r.rootPc, rootSpelling: r.rootSpelling, template: r.templateId };
  if (r.bassPc !== undefined && r.bassPc !== r.rootPc && r.name.includes('/')) chord.bassPc = r.bassPc;
  pickChord(store, spanId, chord);
}

/** Drag a span's right edge; a contiguous next span keeps sharing the boundary. */
export function dragSpanEdge(store: EditorStore, dragKey: string, spanId: string, newEnd: Tick, minLen: Tick): void {
  edit(
    store,
    'Resize chord span',
    (d) => {
      const spans = [...d.chordSpans].sort((a, b) => a.start - b.start);
      const i = spans.findIndex((x) => x.id === spanId);
      const sp = spans[i];
      if (!sp) return;
      const next = spans[i + 1];
      const shared = next && next.start === sp.end;
      const hi = next ? (shared ? next.end - minLen : next.start) : d.lengthTicks;
      const end = Math.max(sp.start + minLen, Math.min(hi, newEnd));
      if (shared) next.start = end;
      sp.end = end;
    },
    { coalesce: dragKey },
  );
}

export function splitSpan(store: EditorStore, spanId: string, at: Tick): void {
  const sp0 = store.getState().song.chordSpans.find((x) => x.id === spanId);
  if (!sp0 || at <= sp0.start || at >= sp0.end) return;
  const id = makeId('c');
  edit(store, 'Split chord span', (d) => {
    const sp = d.chordSpans.find((x) => x.id === spanId)!;
    const second: ChordSpan = { id, start: at, end: sp.end };
    if (sp.declared) second.declared = { ...sp.declared };
    sp.end = at;
    d.chordSpans.push(second);
    // NCT tags of notes sounding in the second half follow it
    for (const t of [...d.nctTags]) {
      if (t.chordSpanId !== spanId) continue;
      const n = plainNotes(d).find((x) => x.id === t.noteId);
      if (n && n.start + n.dur > at) {
        if (n.start >= at) t.chordSpanId = id;
        else d.nctTags.push({ ...t, chordSpanId: id });
      }
    }
  });
}

export function mergeSpanWithNext(store: EditorStore, spanId: string): void {
  const spans = [...store.getState().song.chordSpans].sort((a, b) => a.start - b.start);
  const i = spans.findIndex((x) => x.id === spanId);
  const next = spans[i + 1];
  if (i < 0 || !next) return;
  edit(store, 'Merge chord spans', (d) => {
    const sp = d.chordSpans.find((x) => x.id === spanId)!;
    sp.end = next.end;
    if (!sp.declared && next.declared) sp.declared = { ...next.declared };
    d.chordSpans = d.chordSpans.filter((x) => x.id !== next.id);
    const kept = new Set(d.nctTags.filter((t) => t.chordSpanId === spanId).map((t) => t.noteId));
    d.nctTags = d.nctTags
      .filter((t) => !(t.chordSpanId === next.id && kept.has(t.noteId)))
      .map((t) => (t.chordSpanId === next.id ? { ...t, chordSpanId: spanId } : t));
  });
}

// ---------------------------------------------------------------------------
// Song structure

/** Re-tile chord spans to one per measure, keeping each declared chord at its measure. */
function retileSpans(d: Draft<Song>, ms: Measure[]): void {
  const old = [...d.chordSpans].sort((a, b) => a.start - b.start);
  const at = (t: Tick) => old.find((s) => s.start <= t && t < s.end);
  const spans: ChordSpan[] = [];
  for (const m of ms) {
    if (m.start >= d.lengthTicks) break;
    const prev = at(m.start);
    const sp: ChordSpan = { id: prev && prev.start === m.start ? prev.id : makeId('c'), start: m.start, end: Math.min(d.lengthTicks, m.start + m.length) };
    if (prev?.declared) sp.declared = { ...prev.declared };
    spans.push(sp);
  }
  const ids = new Set(spans.map((s) => s.id));
  d.chordSpans = spans;
  d.nctTags = d.nctTags.filter((t) => ids.has(t.chordSpanId));
}

export function setMeasureCount(store: EditorStore, count: number): void {
  const s = store.getState().song;
  const full = s.meterSpans[0] ? (s.meterSpans[0].beats * 4 * PPQ) / s.meterSpans[0].beatUnit : 4 * PPQ;
  const newLen = s.pickupTicks + Math.max(1, Math.round(count)) * full;
  const ms = allMeasures(s, newLen + full);
  edit(store, 'Change length', (d) => {
    if (newLen > d.lengthTicks) {
      extendTo(d, newLen, ms);
      return;
    }
    d.lengthTicks = newLen;
    const gone = new Set(plainNotes(d).filter((n) => n.start >= newLen).map((n) => n.id));
    if (gone.size) removeNoteRefs(d, gone);
    for (const n of d.notes) if (n.start + n.dur > newLen) n.dur = newLen - n.start;
    d.chordSpans = d.chordSpans.filter((x) => x.start < newLen);
    for (const x of d.chordSpans) if (x.end > newLen) x.end = newLen;
    const ids = new Set(d.chordSpans.map((x) => x.id));
    d.nctTags = d.nctTags.filter((t) => ids.has(t.chordSpanId));
  });
}

export function setMeter(store: EditorStore, beats: number, beatUnit: number, pickupTicks?: Tick): void {
  const s = store.getState().song;
  const barsBefore = measures(s).filter((m) => !m.isPickup).length;
  const pickup = pickupTicks ?? s.pickupTicks;
  const full = (beats * 4 * PPQ) / beatUnit;
  const lastEnd = s.notes.reduce((m, n) => Math.max(m, n.start + n.dur), 0);
  const bars = Math.max(1, barsBefore, Math.ceil((lastEnd - pickup) / full));
  const lengthTicks = pickup + bars * full;
  const meterSpans = [{ start: 0, beats, beatUnit }];
  const ms = measures({ meterSpans, pickupTicks: pickup, lengthTicks });
  edit(store, 'Change meter', (d) => {
    d.meterSpans = meterSpans;
    d.pickupTicks = pickup;
    d.lengthTicks = lengthTicks;
    retileSpans(d, ms);
  });
}

export function setKey(store: EditorStore, tonicSpelling: string, mode: Mode): void {
  const k: KeySpan = { start: 0, tonicPc: pcOfSpelling(tonicSpelling), tonicSpelling, mode };
  edit(store, 'Change key', (d) => {
    d.keySpans = [k];
  });
}

export function setSongMeta(store: EditorStore, meta: Partial<Pick<Song, 'title' | 'subtitle' | 'composer' | 'arranger' | 'tempoBpm'>>): void {
  edit(store, 'Edit song details', (d) => Object.assign(d, meta));
}

export function setSettings(store: EditorStore, change: Partial<SongSettings>): void {
  edit(store, 'Change settings', (d) => {
    d.settings = { ...d.settings, ...change };
  });
}

// ---------------------------------------------------------------------------
// Parts

export const MAX_PARTS = 8;

export function addPart(store: EditorStore): string | null {
  const s = store.getState().song;
  if (s.parts.length >= MAX_PARTS) return null;
  const id = makeId('p');
  const order = s.parts.reduce((m, p) => Math.max(m, p.order + 1), 0);
  const used = new Set(s.parts.map((p) => p.color));
  const color = PART_COLORS.find((c) => !used.has(c)) ?? PART_COLORS[order % PART_COLORS.length]!;
  const last = [...s.parts].sort((a, b) => a.order - b.order).at(-1);
  edit(store, 'Add part', (d) => {
    d.parts.push({
      id,
      name: `Part ${d.parts.length + 1}`,
      abbrev: `P${d.parts.length + 1}`,
      color,
      clef: last?.clef ?? 'treble',
      rangeLow: last?.rangeLow ?? 55,
      rangeHigh: last?.rangeHigh ?? 79,
      isMelody: false,
      order,
    });
  });
  return id;
}

export function updatePart(store: EditorStore, partId: string, change: Partial<Omit<Part, 'id'>>): void {
  edit(store, 'Edit part', (d) => {
    const p = d.parts.find((x) => x.id === partId);
    if (p) Object.assign(p, change);
  });
}

export function deletePart(store: EditorStore, partId: string): boolean {
  const s = store.getState().song;
  if (s.parts.length <= 1) return false;
  edit(store, 'Delete part', (d) => {
    d.parts = d.parts.filter((p) => p.id !== partId);
    const gone = new Set(plainNotes(d).filter((n) => n.partId === partId).map((n) => n.id));
    removeNoteRefs(d, gone);
    for (const lp of d.lyricPhrases) if (Array.isArray(lp.partIds)) lp.partIds = lp.partIds.filter((x) => x !== partId);
    [...d.parts].sort((a, b) => a.order - b.order).forEach((p, i) => (p.order = i));
  });
  if (store.getState().ui.activePartId === partId) {
    setUi(store, { activePartId: [...store.getState().song.parts].sort((a, b) => a.order - b.order)[0]!.id });
  }
  return true;
}

/** Move a part up (−1) or down (+1) in score order. */
export function movePart(store: EditorStore, partId: string, dir: -1 | 1): void {
  edit(store, 'Reorder parts', (d) => {
    const sorted = [...d.parts].sort((a, b) => a.order - b.order);
    const i = sorted.findIndex((p) => p.id === partId);
    const j = i + dir;
    if (i < 0 || j < 0 || j >= sorted.length) return;
    [sorted[i], sorted[j]] = [sorted[j]!, sorted[i]!];
    sorted.forEach((p, k) => (p.order = k));
  });
}

/**
 * Apply a preset to the song's parts, matched by score order: existing parts
 * keep their ids and notes and take the preset's properties; extra preset
 * parts are added; extra song parts (and their notes) are removed.
 */
export function applyPreset(store: EditorStore, preset: Pick<Preset, 'parts'>): void {
  const fresh = partsFromPreset(preset, makeId);
  edit(store, 'Apply preset', (d) => {
    const sorted = [...d.parts].sort((a, b) => a.order - b.order);
    const next: Part[] = fresh.map((fp, i) => {
      const old = sorted[i];
      return old ? { ...fp, id: old.id } : fp;
    });
    const keep = new Set(next.map((p) => p.id));
    const gone = new Set(plainNotes(d).filter((n) => !keep.has(n.partId)).map((n) => n.id));
    if (gone.size) removeNoteRefs(d, gone);
    d.parts = next;
  });
  const s = store.getState();
  if (!s.song.parts.some((p) => p.id === s.ui.activePartId)) setUi(store, { activePartId: s.song.parts[0]!.id });
}

// ---------------------------------------------------------------------------
// View (saved, not undoable)

export function toggleChromatic(store: EditorStore, p: number): void {
  const s = store.getState().song;
  const next = toggleChromaticRow(s, p);
  if (next !== s.revealedChromaticPcs) editView(store, { revealedChromaticPcs: next });
}

export function toggleAllChromatic(store: EditorStore): void {
  const s = store.getState().song;
  editView(store, { view: { ...s.view, showAllChromatic: !s.view?.showAllChromatic } });
}

export function octaveToggle(store: EditorStore, edge: 'above' | 'below', show: boolean): void {
  const s = store.getState();
  const bound = toggleOctave(s.song, edge, show, s.ui.activePartId);
  const view = { ...s.song.view };
  if (edge === 'above') {
    if (bound === undefined) delete view.revealedHigh;
    else view.revealedHigh = bound;
  } else if (bound === undefined) delete view.revealedLow;
  else view.revealedLow = bound;
  editView(store, { view });
}

/** Whether an octave toggle can hide revealed rows at that edge. */
export function canHideOctave(song: Song, edge: 'above' | 'below'): boolean {
  return edge === 'above' ? song.view?.revealedHigh !== undefined : song.view?.revealedLow !== undefined;
}

export { rowVisibility, visibleRange };

/** Export dialog / preview settings (§9.3): saved with the song, not undoable. */
export function setExportSettings(store: EditorStore, change: Partial<ExportSettings>): void {
  const s = store.getState().song;
  editView(store, { view: { ...s.view, export: { ...s.view?.export, ...change } } });
}

// ---------------------------------------------------------------------------
// Lyrics (§7)

export interface LyricDraft {
  start: Tick;
  end: Tick;
  text: string;
  partIds: string[] | 'all';
  verse: number;
}

function cleanLyric<T extends Partial<LyricDraft>>(d: T): T {
  const out = { ...d };
  if (out.text !== undefined) out.text = out.text.replace(/\s+/g, ' ').trim();
  if (out.verse !== undefined) out.verse = Math.max(1, Math.min(9, Math.round(out.verse)));
  if (out.start !== undefined) out.start = Math.max(0, out.start);
  return out;
}

/** Add a lyric phrase over a time range. Returns its id. */
export function addLyricPhrase(store: EditorStore, draft: LyricDraft): string {
  const id = makeId('lp');
  const d0 = cleanLyric(draft);
  if (d0.end <= d0.start) throw new Error('A lyric phrase needs a time range');
  edit(store, 'add lyrics', (d) => {
    d.lyricPhrases.push({ id, ...d0 });
  });
  return id;
}

export function updateLyricPhrase(store: EditorStore, phraseId: string, change: Partial<LyricDraft>): void {
  const c = cleanLyric(change);
  edit(store, 'edit lyrics', (d) => {
    const p = d.lyricPhrases.find((x) => x.id === phraseId);
    if (!p) return;
    Object.assign(p, c);
    if (p.end <= p.start) p.end = p.start + PPQ;
  });
}

export function deleteLyricPhrase(store: EditorStore, phraseId: string): void {
  edit(store, 'delete lyrics', (d) => {
    d.lyricPhrases = d.lyricPhrases.filter((x) => x.id !== phraseId);
  });
}

/** "Duplicate phrase to part at offset…" (§7: rounds and staggered entries). Returns the copy's id. */
export function duplicateLyricPhrase(store: EditorStore, phraseId: string, partId: string, offsetTicks: Tick): string | null {
  const src = store.getState().song.lyricPhrases.find((x) => x.id === phraseId);
  if (!src || src.start + offsetTicks < 0) return null;
  const copy = duplicatePhrase(src, partId, offsetTicks);
  edit(store, 'duplicate lyrics', (d) => {
    d.lyricPhrases.push(copy);
  });
  return copy.id;
}

// ---------------------------------------------------------------------------
// Playback mix (§8): saved with the song, not undoable (like the export settings)

export function setPlaybackMix(store: EditorStore, change: Partial<PlaybackMix>): void {
  const s = store.getState().song;
  editView(store, { view: { ...s.view, playback: { ...s.view?.playback, ...change } } });
}

/** Tempo is part of the song (it is printed in the score), so it undoes. */
export function setTempo(store: EditorStore, bpm: number): void {
  const t = Math.round(Math.min(300, Math.max(20, bpm)));
  edit(store, 'tempo', (d) => {
    d.tempoBpm = t;
  }, { coalesce: 'tempo' });
}
