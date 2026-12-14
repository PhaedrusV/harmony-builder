/**
 * Pitch spelling primitives on the line of fifths (LoF), built on tonal.
 *
 * LoF position: C = 0, G = +1, F = −1, F♯ = +6, B♭ = −2 … (tonal's `coord[0]`).
 * Every pitch class p sits at positions ≡ 7·p (mod 12).
 */
import { Note } from 'tonal';
import type { KeySpan, Mode } from '../model/types';
import { bit, type PcMask } from './pcset';

export function lofOf(spelling: string): number {
  const n = Note.get(spelling);
  if (n.empty) throw new Error(`Bad spelling: ${spelling}`);
  return n.coord[0]!;
}

/** ASCII spelling ("F#", "Bb", "C##") at a LoF position. */
export function spellingAtLof(pos: number): string {
  return Note.transposeFifths('C', pos);
}

export function pcOfSpelling(spelling: string): number {
  const c = Note.chroma(spelling);
  if (Number.isNaN(c)) throw new Error(`Bad spelling: ${spelling}`);
  return c;
}

/** The LoF position for pitch class p closest to `center`; ties broken toward `tieSign`. */
export function lofNear(p: number, center: number, tieSign: 1 | -1): number {
  const base = (((p * 7) % 12) + 12) % 12; // a position ≡ 7p (mod 12)
  // candidates base + 12k: pick closest to center
  const k = Math.round((center - base) / 12);
  let best = base + 12 * k;
  for (const cand of [best - 12, best + 12]) {
    const d = Math.abs(cand - center);
    const bd = Math.abs(best - center);
    if (d < bd || (d === bd && Math.sign(cand - best) === tieSign)) best = cand;
  }
  return best;
}

// ---------------------------------------------------------------------------
// Keys

/** LoF offset of the lowest member of the 7-note diatonic set, relative to the tonic. */
const MODE_LOW: Record<Mode, number> = { major: -1, mixolydian: -2, dorian: -3, minor: -4 };

export interface KeyInfo {
  tonicPc: number;
  tonicLof: number;
  mode: Mode;
  /** LoF positions low..low+6 form the diatonic set. */
  lowLof: number;
  /** Middle of the diatonic set on the LoF (§5.5 key center). */
  centerLof: number;
  /** Key-signature fifths (C major / A minor = 0). */
  fifths: number;
  diatonicMask: PcMask;
  /** Tie-break direction for enharmonic choices exactly a tritone from the center. */
  tieSign: 1 | -1;
  /** Tonic triad quality. */
  tonicTriadMinor: boolean;
}

export function keyInfo(k: KeySpan): KeyInfo {
  const tonicLof = lofOf(k.tonicSpelling);
  const lowLof = tonicLof + MODE_LOW[k.mode];
  let diatonicMask = 0;
  for (let i = 0; i < 7; i++) diatonicMask |= bit((lowLof + i) * 7);
  const minorish = k.mode === 'minor' || k.mode === 'dorian';
  return {
    tonicPc: k.tonicPc,
    tonicLof,
    mode: k.mode,
    lowLof,
    centerLof: lowLof + 3,
    fifths: lowLof + 1,
    diatonicMask,
    // Minor keys lean sharp (raised leading tone: G♯ in A minor); major keys
    // lean flat (borrowed ♭VI: A♭ in C major).
    tieSign: minorish ? 1 : -1,
    tonicTriadMinor: minorish,
  };
}

/** Key-preferred spelling of a pitch class: closest to the key center on the LoF. */
export function spellInKey(p: number, key: KeyInfo): string {
  return spellingAtLof(lofNear(p, key.centerLof, key.tieSign));
}

export function lofInKey(p: number, key: KeyInfo): number {
  return lofNear(p, key.centerLof, key.tieSign);
}

// ---------------------------------------------------------------------------
// Display & MusicXML helpers

/** ASCII accidentals → Unicode for display: "F#" → "F♯", "Bbb" → "B𝄫". */
export function displaySpelling(ascii: string): string {
  const letter = ascii.slice(0, 1);
  const acc = ascii.slice(1);
  const map: Record<string, string> = { '': '', '#': '♯', b: '♭', '##': '𝄪', bb: '𝄫' };
  return letter + (map[acc] ?? acc.replace(/#/g, '♯').replace(/b/g, '♭'));
}

export interface SpelledPitch {
  step: string; // C D E F G A B
  alter: number; // −2..2
  octave: number; // scientific octave (C4 = middle C)
}

const LETTER_PC: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

/** Combine a pitch-class spelling with a MIDI number to get step/alter/octave (handles B♯/C♭). */
export function spelledPitch(spelling: string, midi: number): SpelledPitch {
  const n = Note.get(spelling);
  if (n.empty) throw new Error(`Bad spelling: ${spelling}`);
  const letterPc = LETTER_PC[n.letter]!;
  if ((((letterPc + n.alt - midi) % 12) + 12) % 12 !== 0) {
    throw new Error(`Spelling ${spelling} does not match MIDI ${midi}`);
  }
  const octave = Math.floor((midi - n.alt - letterPc) / 12) - 1;
  return { step: n.letter, alter: n.alt, octave };
}
