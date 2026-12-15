/**
 * Part presets (§6). Everything a preset sets stays editable per song.
 *
 * Ranges are sounding pitch, as MIDI numbers (C4 = 60). They seed the
 * out-of-range shading only; correct them freely.
 *
 * SOURCES
 * [Grove] Grove Music Online voice-type definitions, as listed by Yale
 *   University Library, Music Cataloging "Vocal ranges"
 *   (https://web.library.yale.edu/cataloging/music/vocal-ranges):
 *   soprano C4–A5, mezzo-soprano A3–F♯5, alto G3–E5 (contralto F3–D5),
 *   tenor ≈ C3–A4, baritone A2–F4, bass F2–E4.
 *   (Yale also lists New Harvard Dictionary values, which differ by a few
 *   semitones; Grove was chosen as the single consistent set.)
 * [BHS] Barbershop Harmony Society, "Next Generation FAQs"
 *   (https://barbershop.org/next-gen/faq): baritone C3–E4, bass G2–C4; part
 *   order tenor, lead, baritone, bass.
 * [Gray] "Arranging Barbershop" course handout ("Gray"), Spokane Community
 *   College site (https://apps.spokane.edu/InternetContent/AutoWebs/geraldk/Gray-Arranging%20Barbershop.pdf):
 *   tenor B♭3–D5, lead D3–F4, baritone C3–E4; tenor and lead are written an
 *   octave above where they sound (treble-8vb), baritone and bass at pitch.
 * [SAI] Sweet Adelines International: "Barbershop 101"
 *   (https://sweetadelines.com/about/barbershop-101) and "Voice Parts in
 *   Barbershop Singing" handout; barbershop.org "Barbershop Voice Parts and
 *   Voicings" and the BHS Music Educator Guide. Women's barbershop: tenor and
 *   lead on a treble clef at pitch; baritone and bass on a bass clef marked
 *   with a superscript 8, sung an octave higher than written. Part ↔ choir
 *   voice: tenor ≈ soprano I, lead ≈ soprano II, baritone ≈ alto I,
 *   bass ≈ alto II ("doesn't go below an F or E♭ below middle C").
 *
 * CAVEAT: the barbershop and Sweet Adelines pages could not be opened from
 * the build environment (network policy); the facts above come from search
 * result excerpts of those pages. Confidence: moderate.
 */
import type { Clef, Midi, Part, StemDir } from './types';

export interface PresetPart {
  name: string;
  abbrev: string;
  clef: Clef;
  rangeLow: Midi;
  rangeHigh: Midi;
  isMelody: boolean;
  staffGroup?: string;
  stemDir?: StemDir;
}

export interface Preset {
  id: string;
  name: string;
  parts: PresetPart[];
}

/** Distinct part colors, in order. Near-black is lightened in the dark theme. */
export const PART_COLORS = ['#1d1d1f', '#2563eb', '#dc2626', '#16a34a', '#9333ea', '#ea7a0c', '#0e9aa7', '#a16207'];

// Voice-type ranges [Grove]
const SOPRANO = [60, 81] as const; // C4–A5
const MEZZO = [57, 78] as const; // A3–F♯5
const ALTO = [55, 76] as const; // G3–E5
const CONTRALTO = [53, 74] as const; // F3–D5
const TENOR = [48, 69] as const; // C3–A4
const BARITONE = [45, 65] as const; // A2–F4
const BASS = [41, 64] as const; // F2–E4

const p = (
  name: string,
  abbrev: string,
  clef: Clef,
  range: readonly [number, number],
  extra: Partial<PresetPart> = {},
): PresetPart => ({ name, abbrev, clef, rangeLow: range[0], rangeHigh: range[1], isMelody: false, ...extra });

export const PRESETS: readonly Preset[] = [
  {
    id: 'generic',
    name: 'Generic',
    parts: [
      p('Melody', 'Mel', 'treble', SOPRANO, { isMelody: true }),
      p('Harmony 1', 'H1', 'treble', ALTO),
      p('Harmony 2', 'H2', 'treble8vb', TENOR),
      p('Harmony 3', 'H3', 'bass', BASS),
    ],
  },
  {
    id: 'satb',
    name: 'SATB',
    parts: [
      p('Soprano', 'S', 'treble', SOPRANO, { isMelody: true, staffGroup: 'upper', stemDir: 'up' }),
      p('Alto', 'A', 'treble', ALTO, { staffGroup: 'upper', stemDir: 'down' }),
      p('Tenor', 'T', 'treble8vb', TENOR, { staffGroup: 'lower', stemDir: 'up' }),
      p('Bass', 'B', 'bass', BASS, { staffGroup: 'lower', stemDir: 'down' }),
    ],
  },
  {
    id: 'ssa',
    name: 'SSA',
    parts: [
      p('Soprano 1', 'S1', 'treble', SOPRANO, { isMelody: true }),
      p('Soprano 2', 'S2', 'treble', MEZZO),
      p('Alto', 'A', 'treble', ALTO),
    ],
  },
  {
    id: 'ttb',
    name: 'TTB',
    parts: [
      p('Tenor 1', 'T1', 'treble8vb', TENOR, { isMelody: true }),
      p('Tenor 2', 'T2', 'treble8vb', TENOR),
      p('Bass', 'B', 'bass', BASS),
    ],
  },
  {
    id: 'sab',
    name: 'SAB',
    parts: [
      p('Soprano', 'S', 'treble', SOPRANO, { isMelody: true }),
      p('Alto', 'A', 'treble', ALTO),
      p('Baritone', 'Bar', 'bass', BARITONE),
    ],
  },
  {
    id: 'barbershop-ttbb',
    name: 'Barbershop (TTBB)',
    // Close score (§6): Tenor + Lead on a treble-8vb staff (Tenor stems up,
    // Lead down); Baritone + Bass on a bass staff (Baritone up, Bass down).
    parts: [
      p('Tenor', 'T', 'treble8vb', [58, 74], { staffGroup: 'upper', stemDir: 'up' }), // B♭3–D5 [Gray]
      p('Lead', 'L', 'treble8vb', [50, 65], { isMelody: true, staffGroup: 'upper', stemDir: 'down' }), // D3–F4 [Gray]
      p('Baritone', 'Bar', 'bass', [48, 64], { staffGroup: 'lower', stemDir: 'up' }), // C3–E4 [BHS][Gray]
      p('Bass', 'B', 'bass', [43, 60], { staffGroup: 'lower', stemDir: 'down' }), // G2–C4 [BHS]
    ],
  },
  {
    id: 'barbershop-ssaa',
    name: "Women's barbershop (Sweet Adelines)",
    // [SAI]: treble staff at pitch for Tenor + Lead; bass clef with a
    // superscript 8 (sounds an octave higher) for Baritone + Bass.
    parts: [
      p('Tenor', 'T', 'treble', SOPRANO, { staffGroup: 'upper', stemDir: 'up' }), // ≈ soprano I [SAI][Grove]
      p('Lead', 'L', 'treble', MEZZO, { isMelody: true, staffGroup: 'upper', stemDir: 'down' }), // ≈ soprano II
      p('Baritone', 'Bar', 'bass8va', ALTO, { staffGroup: 'lower', stemDir: 'up' }), // ≈ alto I
      p('Bass', 'B', 'bass8va', [51, CONTRALTO[1]], { staffGroup: 'lower', stemDir: 'down' }), // ≈ alto II, down to E♭3 [SAI]
    ],
  },
  {
    id: 'custom',
    name: 'Custom (blank)',
    parts: [p('Part 1', 'P1', 'treble', SOPRANO, { isMelody: true })],
  },
];

export function getPreset(id: string): Preset | undefined {
  return PRESETS.find((x) => x.id === id);
}

/** Parts for a preset, with fresh ids, colors and order. */
export function partsFromPreset(preset: Pick<Preset, 'parts'>, makeId: (prefix: string) => string): Part[] {
  return preset.parts.map((pp, i) => ({
    id: makeId('p'),
    ...pp,
    color: PART_COLORS[i % PART_COLORS.length]!,
    order: i,
  }));
}

/** A song's parts as a reusable preset (ids, colors and order dropped). */
export function presetFromParts(id: string, name: string, parts: readonly Part[]): Preset {
  return {
    id,
    name,
    parts: [...parts]
      .sort((a, b) => a.order - b.order)
      .map(({ name: n, abbrev, clef, rangeLow, rangeHigh, isMelody, staffGroup, stemDir }) => ({
        name: n,
        abbrev,
        clef,
        rangeLow,
        rangeHigh,
        isMelody,
        ...(staffGroup !== undefined ? { staffGroup } : {}),
        ...(stemDir !== undefined ? { stemDir } : {}),
      })),
  };
}
