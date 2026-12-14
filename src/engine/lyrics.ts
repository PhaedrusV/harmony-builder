/**
 * Lyric syllables (§7): parsing and placement onto note onsets.
 *
 * Text conventions: whitespace separates words, `-` splits syllables
 * ("Je-sus"), a trailing `-` continues the word into the next token, and each
 * `_` is one melisma note extending the previous syllable ("Lord_ _" = 3 notes).
 */
import type { LyricPhrase, Note, Song, Tick } from '../model/types';
import type { NoteIndex } from './noteIndex';
import { buildNoteIndex } from './noteIndex';
import { makeId } from '../model/factory';

export type Syllabic = 'single' | 'begin' | 'middle' | 'end';

export type LyricToken = { kind: 'syllable'; text: string; syllabic: Syllabic } | { kind: 'melisma' };

export function parseLyricText(text: string): LyricToken[] {
  const raw: Array<{ text: string; before: boolean; after: boolean } | null> = [];
  let continuing = false;
  for (const word of text.trim().split(/\s+/).filter(Boolean)) {
    const pieces = word.split('-');
    pieces.forEach((piece, i) => {
      const m = /^(.*?)(_*)$/u.exec(piece)!;
      const body = m[1]!;
      const unders = m[2]!.length;
      const hyphenAfter = i < pieces.length - 1;
      if (body) {
        raw.push({ text: body, before: continuing, after: hyphenAfter });
        continuing = hyphenAfter;
      } else if (hyphenAfter) {
        continuing = true;
      }
      for (let k = 0; k < unders; k++) raw.push(null);
    });
  }
  return raw.map((r) => {
    if (!r) return { kind: 'melisma' } as const;
    const syllabic: Syllabic = r.before ? (r.after ? 'middle' : 'end') : r.after ? 'begin' : 'single';
    return { kind: 'syllable', text: r.text, syllabic } as const;
  });
}

export interface PlacedSyllable {
  phraseId: string;
  partId: string;
  noteId: string;
  verse: number;
  /** null on melisma continuation notes. */
  text: string | null;
  syllabic?: Syllabic;
  /** Extender line (only on single/end syllables): start on the syllable, continue/stop on melisma notes. */
  extend?: 'start' | 'continue' | 'stop';
}

export interface LyricWarning {
  phraseId: string;
  partId: string;
  syllables: number;
  notes: number;
}

export interface LyricPlacement {
  /** noteId → placed syllables (one per verse). */
  byNote: Map<string, PlacedSyllable[]>;
  warnings: LyricWarning[];
  /** phraseId → partId → onset note ids used. */
  onsets: Map<string, Map<string, string[]>>;
}

export function phraseParts(song: Song, phrase: LyricPhrase): string[] {
  return phrase.partIds === 'all' ? song.parts.map((p) => p.id) : phrase.partIds;
}

/** Notes of a part that start a new sung onset inside [start, end) (tie continuations excluded). */
export function onsetsIn(index: NoteIndex, partId: string, start: Tick, end: Tick): Note[] {
  const arr = index.byPart.get(partId) ?? [];
  const out: Note[] = [];
  for (let i = 0; i < arr.length; i++) {
    const n = arr[i]!;
    if (n.start < start || n.start >= end) continue;
    const prev = arr[i - 1];
    if (prev && prev.tieToNext && prev.start + prev.dur === n.start && prev.midi === n.midi) continue;
    out.push(n);
  }
  return out;
}

export function placeLyrics(song: Song, index: NoteIndex = buildNoteIndex(song)): LyricPlacement {
  const byNote = new Map<string, PlacedSyllable[]>();
  const warnings: LyricWarning[] = [];
  const onsets = new Map<string, Map<string, string[]>>();
  const push = (ps: PlacedSyllable): void => {
    let arr = byNote.get(ps.noteId);
    if (!arr) byNote.set(ps.noteId, (arr = []));
    arr.push(ps);
  };

  for (const phrase of song.lyricPhrases) {
    const tokens = parseLyricText(phrase.text);
    const off = phrase.offsetTicks ?? 0;
    const perPart = new Map<string, string[]>();
    onsets.set(phrase.id, perPart);
    for (const partId of phraseParts(song, phrase)) {
      const notes = onsetsIn(index, partId, phrase.start + off, phrase.end + off);
      perPart.set(
        partId,
        notes.map((n) => n.id),
      );
      if (notes.length !== tokens.length) {
        warnings.push({ phraseId: phrase.id, partId, syllables: tokens.length, notes: notes.length });
      }
      let lastSyl: PlacedSyllable | undefined;
      const count = Math.min(notes.length, tokens.length);
      for (let i = 0; i < count; i++) {
        const tok = tokens[i]!;
        const note = notes[i]!;
        if (tok.kind === 'syllable') {
          lastSyl = { phraseId: phrase.id, partId, noteId: note.id, verse: phrase.verse, text: tok.text, syllabic: tok.syllabic };
          push(lastSyl);
          continue;
        }
        // melisma note
        const extendable = lastSyl && (lastSyl.syllabic === 'single' || lastSyl.syllabic === 'end');
        if (extendable && lastSyl) lastSyl.extend ??= 'start';
        const nextIsMelisma = tokens[i + 1]?.kind === 'melisma' && i + 1 < count;
        const ps: PlacedSyllable = { phraseId: phrase.id, partId, noteId: note.id, verse: phrase.verse, text: null };
        if (extendable) ps.extend = nextIsMelisma ? 'continue' : 'stop';
        push(ps);
      }
    }
  }
  return { byNote, warnings, onsets };
}

/** "Duplicate phrase to part at offset…" (rounds / staggered entries). */
export function duplicatePhrase(phrase: LyricPhrase, partId: string, offsetTicks: Tick): LyricPhrase {
  return {
    ...phrase,
    id: makeId('lp'),
    partIds: [partId],
    start: phrase.start + offsetTicks,
    end: phrase.end + offsetTicks,
  };
}
