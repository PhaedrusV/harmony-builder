/**
 * Harmony Builder data model (spec §3).
 *
 * All times are ticks at PPQ = 480. Pitches are MIDI numbers; spelling is
 * computed by the engine (§5.5) and can be overridden per note.
 *
 * Pure data: no UI dependencies. Everything here must survive JSON round-trip,
 * which is why pitch-class sets are stored as sorted number arrays rather than
 * `Set`s (see SCHEMA notes in schema.ts).
 */

export const PPQ = 480;

/** Ticks. */
export type Tick = number;
/** Pitch class 0..11 (C = 0). */
export type PitchClass = number;
/** MIDI note number. */
export type Midi = number;
export type Id = string;

export type Mode = 'major' | 'minor' | 'dorian' | 'mixolydian';
/**
 * 'bass8va': bass clef sounding an octave higher than written (superscript 8),
 * used for baritone and bass in women's barbershop (see presets.ts).
 */
export type Clef = 'treble' | 'treble8vb' | 'bass' | 'bass8va' | 'alto';
export type StemDir = 'up' | 'down';

export interface KeySpan {
  start: Tick;
  tonicPc: PitchClass;
  /** e.g. "C", "Eb", "F#" (ASCII accidentals, tonal-compatible). */
  tonicSpelling: string;
  mode: Mode;
}

export interface MeterSpan {
  start: Tick;
  /** Time-signature numerator, e.g. 4 in 4/4. */
  beats: number;
  /** Time-signature denominator, e.g. 4 in 4/4. */
  beatUnit: number;
  /**
   * Optional beat grouping in units of `beatUnit` (e.g. [3,3] for 6/8,
   * [2,2,3] for 7/8). Derived from the signature when absent.
   */
  grouping?: number[];
}

export interface Part {
  id: Id;
  name: string;
  abbrev: string;
  /** CSS color. */
  color: string;
  clef: Clef;
  rangeLow: Midi;
  rangeHigh: Midi;
  isMelody: boolean;
  /** Parts sharing a staffGroup merge onto one staff in close score. */
  staffGroup?: string;
  stemDir?: StemDir;
  /** Score order, top (0) to bottom. The bass part is the highest `order`. */
  order: number;
}

export interface Note {
  id: Id;
  partId: Id;
  start: Tick;
  dur: Tick;
  midi: Midi;
  /** ASCII pitch-class spelling, e.g. "F#", "Gb", "B#". Must match midi's pc. */
  spellingOverride?: string;
  /** Explicit tie into the next note of the same part (same pitch, adjacent). */
  tieToNext?: boolean;
}

/** A chord template id from the dictionary in engine/templates.ts. */
export type TemplateId = string;

export interface DeclaredChord {
  rootPc: PitchClass;
  /** ASCII spelling of the root, e.g. "Bb". */
  rootSpelling: string;
  template: TemplateId;
  bassPc?: PitchClass;
}

export interface ChordSpan {
  id: Id;
  start: Tick;
  end: Tick;
  /** What the user picked. The effective (displayed) name is always derived. */
  declared?: DeclaredChord;
}

export type NctKind =
  | 'passing'
  | 'neighbor'
  | 'suspension'
  | 'anticipation'
  | 'appoggiatura'
  | 'escape'
  | 'pedal'
  | 'other';

export const NCT_KINDS: readonly NctKind[] = [
  'passing',
  'neighbor',
  'suspension',
  'anticipation',
  'appoggiatura',
  'escape',
  'pedal',
  'other',
];

/**
 * A non-chord-tone tag on a (note, chord span) pair.
 *
 * Stored tags are user tags or *decisions about* auto suggestions:
 *  - source 'user'                    → active
 *  - source 'auto', rejected: true    → the user rejected the suggestion
 *  - source 'auto', rejected falsy    → the user accepted (confirmed) it
 * Unconfirmed auto suggestions are derived by the engine, not stored, so they
 * can never go stale when notes move.
 */
export interface NctTag {
  noteId: Id;
  chordSpanId: Id;
  kind: NctKind;
  source: 'user' | 'auto';
  rejected?: boolean;
}

export interface LyricPhrase {
  id: Id;
  start: Tick;
  end: Tick;
  /** Hyphenated syllables: "Je-sus loves me this I know". `_` = melisma note. */
  text: string;
  partIds: Id[] | 'all';
  verse: number;
  /** Shift applied to [start, end) when placing syllables (rounds). */
  offsetTicks?: Tick;
}

export interface NamingWeights {
  /** Cost per effective pc not in the template. */
  add: number;
  /** Cost per template pc missing from the effective set. */
  omit: number;
  /** Cost of a missing perfect 5th (replaces `omit` for that tone). */
  omitPerfectFifth: number;
  /** Candidates with fitCost above this are rejected (bracketed pc set shown). */
  maxFitCost: number;
  /**
   * Prefer the user's declared reading among equally-fitting candidates
   * (DEVIATION from §5.3; see README / Version A notes). Set false for the
   * literal spec ranking.
   */
  preferDeclaredReading: boolean;
}

export interface SongSettings {
  chordStyle: 'maj7' | 'Δ7';
  slashChords: boolean;
  /** Missing-tone indicator ignores a missing perfect 5th. */
  fifthExempt: boolean;
  /** Compute auto NCT suggestions (§5.6). */
  autoNct: boolean;
  /** Auto suggestions only take effect once accepted. */
  autoNctRequiresConfirm: boolean;
  naming: NamingWeights;
}

export interface Song {
  schemaVersion: number;
  id: Id;
  title: string;
  subtitle?: string;
  composer?: string;
  arranger?: string;
  keySpans: KeySpan[];
  meterSpans: MeterSpan[];
  tempoBpm: number;
  /** Anacrusis length in ticks (0 = none). */
  pickupTicks: Tick;
  lengthTicks: Tick;
  parts: Part[];
  chordSpans: ChordSpan[];
  notes: Note[];
  lyricPhrases: LyricPhrase[];
  nctTags: NctTag[];
  /** Chromatic rows the user expanded manually (§4.2). Sorted, unique. */
  revealedChromaticPcs: PitchClass[];
  settings: SongSettings;
  /** Saved grid view state (not part of undo history). Optional: absent = defaults. */
  view?: SongView;
}

/**
 * Grid view state saved with the song. By default the grid shows only the
 * pitch range in use (the notes, plus a small margin); further octaves are
 * revealed with toggles (user decision, Version B review).
 */
export interface SongView {
  /** Lowest / highest MIDI pitch the user revealed beyond the range in use. */
  revealedLow?: Midi;
  revealedHigh?: Midi;
  /** Toolbar toggle: show all 12 pitch-class rows. */
  showAllChromatic?: boolean;
  /** Export dialog / preview settings (§9.3); absent fields take defaults. */
  export?: Partial<ExportSettings>;
  /** Playback mix (§8): mute, solo, learning mode, sound. Absent fields take defaults. */
  playback?: Partial<PlaybackMix>;
}

/** Playback mix (§8), saved with the song like the export settings (not undoable). */
export interface PlaybackMix {
  muted: Id[];
  solo: Id[];
  /** Learning mode: this part at 100 %, every other part at `learnLevel`. null = off. */
  learnPartId: Id | null;
  /** 0…1 amplitude for the other parts in learning mode (default 0.3). */
  learnLevel: number;
  sound: 'ooh' | 'synth';
}

/** Export dialog settings (§9.3). The live preview renders with the same settings. */
export interface ExportSettings {
  /** Parts to include, in score order; null = all parts. */
  partIds: Id[] | null;
  layout: 'perPart' | 'closeScore' | 'partSheets';
  chordSymbols: boolean;
  /** true = every verse; a list = those verses only. */
  lyrics: boolean | number[];
  titleBlock: boolean;
  page: 'letter' | 'a4';
  /** Percent; 100 = a 7 mm staff. */
  scale: number;
  /** Individual part sheets as PDF: one file (each part from a new page) or a zip of files. */
  partSheetPdf: 'combined' | 'zip';
}
