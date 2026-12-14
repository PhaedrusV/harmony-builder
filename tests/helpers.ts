import { createSong, makePart, midiOf, resetIds } from '../src/model/factory';
import { DEFAULT_SETTINGS } from '../src/model/schema';
import type { DeclaredChord, Mode, Song, SongSettings } from '../src/model/types';
import { PPQ } from '../src/model/types';
import { keyInfo, pcOfSpelling } from '../src/engine/pitch';
import { getTemplate } from '../src/engine/templates';
import { maskOf } from '../src/engine/pcset';
import type { NamingContext, ChordRef } from '../src/engine/naming';

export const BEAT = PPQ;
export const BAR = 4 * PPQ;

export function settings(over: Partial<SongSettings> = {}): SongSettings {
  return { ...DEFAULT_SETTINGS, ...over, naming: { ...DEFAULT_SETTINGS.naming, ...(over.naming ?? {}) } };
}

export function ctx(
  opts: { key?: string; mode?: Mode; ref?: string; declared?: string; settings?: Partial<SongSettings> } = {},
): NamingContext {
  const tonic = opts.key ?? 'C';
  return {
    key: keyInfo({ start: 0, tonicPc: pcOfSpelling(tonic), tonicSpelling: tonic, mode: opts.mode ?? 'major' }),
    reference: opts.ref ? chordRef(opts.ref) : undefined,
    declared: opts.declared ? declared(opts.declared) : undefined,
    settings: settings(opts.settings),
  };
}

/** "Am7" → { rootPc: 9, templateId: 'm7' } (root + template id). */
export function chordRef(sym: string): ChordRef {
  const d = declared(sym);
  return { rootPc: d.rootPc, templateId: d.template };
}

/** Parse "C", "Am7", "D7", "F#m", "Bbmaj7", "C/E" into a DeclaredChord. Template ids per templates.ts. */
export function declared(sym: string): DeclaredChord {
  const [main, bass] = sym.split('/');
  const m = /^([A-G](?:#|b)?)(.*)$/.exec(main!);
  if (!m) throw new Error(`bad chord ${sym}`);
  const root = m[1]!;
  const q = m[2]!;
  const template = q === '' ? 'maj' : q === 'm' ? 'min' : q;
  getTemplate(template); // validate
  return {
    rootPc: pcOfSpelling(root),
    rootSpelling: root,
    template,
    ...(bass ? { bassPc: pcOfSpelling(bass) } : {}),
  };
}

export const pcs = (...names: string[]): number => maskOf(names.map(pcOfSpelling));

export interface NoteDef {
  part: number; // index into parts
  pitch: string;
  /** start in beats */
  at: number;
  beats: number;
}

/**
 * Build a song with `nParts` parts (order 0..n-1, bottom = last), notes and
 * chord spans given in beats.
 */
export function buildSong(def: {
  nParts?: number;
  key?: string;
  mode?: Mode;
  spans?: Array<{ at: number; beats: number; chord?: string }>;
  notes?: NoteDef[];
  settings?: Partial<SongSettings>;
}): Song {
  resetIds();
  const n = def.nParts ?? 4;
  const tonic = def.key ?? 'C';
  const parts = Array.from({ length: n }, (_, i) =>
    makePart({ id: `P${i}`, name: i === 0 ? 'Melody' : `Harmony ${i}`, order: i, isMelody: i === 0 }),
  );
  const song = createSong({
    id: 'test',
    keySpans: [{ start: 0, tonicPc: pcOfSpelling(tonic), tonicSpelling: tonic, mode: def.mode ?? 'major' }],
    parts,
    settings: settings(def.settings),
  });
  song.chordSpans = (def.spans ?? [{ at: 0, beats: 4 }]).map((s, i) => ({
    id: `S${i}`,
    start: s.at * BEAT,
    end: (s.at + s.beats) * BEAT,
    ...(s.chord ? { declared: declared(s.chord) } : {}),
  }));
  song.notes = (def.notes ?? []).map((d, i) => ({
    id: `N${i}`,
    partId: `P${d.part}`,
    start: d.at * BEAT,
    dur: d.beats * BEAT,
    midi: midiOf(d.pitch),
  }));
  const end = Math.max(...song.chordSpans.map((s) => s.end), ...song.notes.map((x) => x.start + x.dur), BAR);
  song.lengthTicks = Math.ceil(end / BAR) * BAR;
  return song;
}
