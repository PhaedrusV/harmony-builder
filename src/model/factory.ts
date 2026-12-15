import { Note as TNote } from 'tonal';
import { DEFAULT_SETTINGS, SCHEMA_VERSION } from './schema';
import type { ChordSpan, DeclaredChord, Note, Part, Song, Tick } from './types';
import { PPQ } from './types';

let idCounter = 0;
/**
 * Random per-process prefix so ids made in different sessions never collide
 * when songs are reopened. `resetIds()` clears it for deterministic tests.
 */
let idSession = Math.floor(Math.random() * 36 ** 5).toString(36).padStart(5, '0');
/** Short unique ids, e.g. "n4k2xz1". Deterministic after `resetIds()` (tests). */
export function makeId(prefix = 'id'): string {
  idCounter += 1;
  return `${prefix}${idSession}${idCounter.toString(36)}`;
}
export function resetIds(): void {
  idCounter = 0;
  idSession = '';
}

export function createSong(init: Partial<Song> = {}): Song {
  return {
    schemaVersion: SCHEMA_VERSION,
    id: init.id ?? makeId('song'),
    title: 'Untitled',
    keySpans: [{ start: 0, tonicPc: 0, tonicSpelling: 'C', mode: 'major' }],
    meterSpans: [{ start: 0, beats: 4, beatUnit: 4 }],
    tempoBpm: 96,
    pickupTicks: 0,
    lengthTicks: 4 * 4 * PPQ,
    parts: [],
    chordSpans: [],
    notes: [],
    lyricPhrases: [],
    nctTags: [],
    revealedChromaticPcs: [],
    ...init,
    settings: { ...DEFAULT_SETTINGS, ...(init.settings ?? {}) },
  };
}

/** MIDI number from a scientific pitch name ("C4" = 60). Throws on bad input. */
export function midiOf(name: string): number {
  const m = TNote.midi(name);
  if (m === null) throw new Error(`Bad note name: ${name}`);
  return m;
}

/**
 * Insert a note into its part, keeping the part monophonic (§3):
 * an older note that starts earlier and overlaps is trimmed to end at the new
 * note's start; an older note that starts inside the new note is replaced.
 * Works on plain objects and on Immer drafts.
 */
export function insertNoteMonophonic(song: Song, note: Note): void {
  const end = note.start + note.dur;
  const keep: Note[] = [];
  for (const other of song.notes) {
    if (other.partId !== note.partId || other.id === note.id) {
      keep.push(other);
      continue;
    }
    const oEnd = other.start + other.dur;
    if (oEnd <= note.start || other.start >= end) {
      keep.push(other);
    } else if (other.start < note.start) {
      other.dur = note.start - other.start;
      other.tieToNext = false;
      keep.push(other);
    }
    // else: starts inside the new note → replaced (dropped)
  }
  keep.push(note);
  song.notes = keep;
}

export interface NoteSpec {
  /** Scientific pitch name, e.g. "G4". */
  pitch: string;
  /** Duration in beats (quarter = 1). */
  beats: number;
}

/** Parse "G4 E4 E4 D4 | E4 G4 G4h" (h = half, w = whole, e = eighth, q/none = quarter, trailing '.' = dotted). */
export function parseLine(line: string): NoteSpec[] {
  const out: NoteSpec[] = [];
  for (const tok of line.split(/\s+/)) {
    if (!tok || tok === '|') continue;
    const m = /^([A-Ga-g][#b]*-?\d)([whqes]?)(\.?)$/.exec(tok);
    if (!m) throw new Error(`Bad token: ${tok}`);
    const base = { w: 4, h: 2, q: 1, e: 0.5, s: 0.25, '': 1 }[m[2] as 'w' | 'h' | 'q' | 'e' | 's' | ''];
    out.push({ pitch: m[1]!, beats: m[3] ? base * 1.5 : base });
  }
  return out;
}

/** Append notes from a line to a part, starting at `start`. Returns end tick. */
export function addLine(song: Song, partId: string, start: Tick, line: string): Tick {
  let t = start;
  for (const spec of parseLine(line)) {
    const dur = Math.round(spec.beats * PPQ);
    song.notes.push({ id: makeId('n'), partId, start: t, dur, midi: midiOf(spec.pitch) });
    t += dur;
  }
  return t;
}

export function makePart(init: Partial<Part> & Pick<Part, 'name' | 'order'>): Part {
  return {
    id: init.id ?? makeId('p'),
    abbrev: init.name.slice(0, 3),
    color: '#333333',
    clef: 'treble',
    rangeLow: 55,
    rangeHigh: 79,
    isMelody: false,
    ...init,
  };
}

export function makeChordSpan(start: Tick, end: Tick, declared?: DeclaredChord): ChordSpan {
  return declared ? { id: makeId('c'), start, end, declared } : { id: makeId('c'), start, end };
}
