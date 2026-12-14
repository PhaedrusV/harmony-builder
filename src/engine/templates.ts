/**
 * Chord template dictionary (§5.2). This file is data: add templates here.
 *
 * Order = simplicity order used as ranking key 5 in §5.3.
 *
 * Fields
 *  - intervals:   semitones above the root
 *  - spell:       tonal interval names, same order (used to spell tones by
 *                 interval from the root: D7 → D F♯ A C)
 *  - degrees:     chord-degree numbers, same order (for "(no3)", "no 5th"…)
 *  - suffix:      display suffix in the default style; `delta` = Δ style variant
 *  - core:        major/minor triad on the root when the template is built on
 *                 one (used for PLR tonnetz distance, §5.4)
 *  - xml:         MusicXML <kind> value, its text attribute, and extra degrees
 */
import type { TemplateId } from '../model/types';
import { maskOf, type PcMask } from './pcset';

export interface XmlDegree {
  value: number;
  alter: number;
  type: 'add' | 'alter' | 'subtract';
}

export interface ChordTemplate {
  id: TemplateId;
  intervals: number[];
  spell: string[];
  degrees: number[];
  suffix: string;
  delta?: string;
  core: 'maj' | 'min' | null;
  xml: { kind: string; degrees?: XmlDegree[] };
}

const T = (
  id: string,
  intervals: number[],
  spell: string[],
  degrees: number[],
  suffix: string,
  core: 'maj' | 'min' | null,
  kind: string,
  extra: { delta?: string; degrees?: XmlDegree[] } = {},
): ChordTemplate => ({
  id,
  intervals,
  spell,
  degrees,
  suffix,
  core,
  ...(extra.delta !== undefined ? { delta: extra.delta } : {}),
  xml: extra.degrees ? { kind, degrees: extra.degrees } : { kind },
});

const add = (value: number, alter = 0): XmlDegree => ({ value, alter, type: 'add' });
const sub = (value: number): XmlDegree => ({ value, alter: 0, type: 'subtract' });

export const TEMPLATES: readonly ChordTemplate[] = [
  T('maj', [0, 4, 7], ['1P', '3M', '5P'], [1, 3, 5], '', 'maj', 'major'),
  T('min', [0, 3, 7], ['1P', '3m', '5P'], [1, 3, 5], 'm', 'min', 'minor'),
  T('7', [0, 4, 7, 10], ['1P', '3M', '5P', '7m'], [1, 3, 5, 7], '7', 'maj', 'dominant'),
  T('maj7', [0, 4, 7, 11], ['1P', '3M', '5P', '7M'], [1, 3, 5, 7], 'maj7', 'maj', 'major-seventh', { delta: 'Δ7' }),
  T('m7', [0, 3, 7, 10], ['1P', '3m', '5P', '7m'], [1, 3, 5, 7], 'm7', 'min', 'minor-seventh'),
  T('6', [0, 4, 7, 9], ['1P', '3M', '5P', '6M'], [1, 3, 5, 6], '6', 'maj', 'major-sixth'),
  T('m6', [0, 3, 7, 9], ['1P', '3m', '5P', '6M'], [1, 3, 5, 6], 'm6', 'min', 'minor-sixth'),
  T('dim', [0, 3, 6], ['1P', '3m', '5d'], [1, 3, 5], 'dim', null, 'diminished'),
  T('m7b5', [0, 3, 6, 10], ['1P', '3m', '5d', '7m'], [1, 3, 5, 7], 'm7♭5', null, 'half-diminished'),
  T('dim7', [0, 3, 6, 9], ['1P', '3m', '5d', '7d'], [1, 3, 5, 7], 'dim7', null, 'diminished-seventh'),
  T('aug', [0, 4, 8], ['1P', '3M', '5A'], [1, 3, 5], 'aug', null, 'augmented'),
  T('sus4', [0, 5, 7], ['1P', '4P', '5P'], [1, 4, 5], 'sus4', null, 'suspended-fourth'),
  T('sus2', [0, 2, 7], ['1P', '2M', '5P'], [1, 2, 5], 'sus2', null, 'suspended-second'),
  T('7sus4', [0, 5, 7, 10], ['1P', '4P', '5P', '7m'], [1, 4, 5, 7], '7sus4', null, 'suspended-fourth', {
    degrees: [add(7)],
  }),
  T('add9', [0, 2, 4, 7], ['1P', '2M', '3M', '5P'], [1, 9, 3, 5], 'add9', 'maj', 'major', { degrees: [add(9)] }),
  T('m(add9)', [0, 2, 3, 7], ['1P', '2M', '3m', '5P'], [1, 9, 3, 5], 'm(add9)', 'min', 'minor', {
    degrees: [add(9)],
  }),
  T('9', [0, 2, 4, 7, 10], ['1P', '2M', '3M', '5P', '7m'], [1, 9, 3, 5, 7], '9', 'maj', 'dominant-ninth'),
  T('maj9', [0, 2, 4, 7, 11], ['1P', '2M', '3M', '5P', '7M'], [1, 9, 3, 5, 7], 'maj9', 'maj', 'major-ninth', {
    delta: 'Δ9',
  }),
  T('m9', [0, 2, 3, 7, 10], ['1P', '2M', '3m', '5P', '7m'], [1, 9, 3, 5, 7], 'm9', 'min', 'minor-ninth'),
  T('6/9', [0, 2, 4, 7, 9], ['1P', '2M', '3M', '5P', '6M'], [1, 9, 3, 5, 6], '6/9', 'maj', 'major-sixth', {
    degrees: [add(9)],
  }),
  T('7b9', [0, 1, 4, 7, 10], ['1P', '2m', '3M', '5P', '7m'], [1, 9, 3, 5, 7], '7♭9', 'maj', 'dominant', {
    degrees: [add(9, -1)],
  }),
  T('7#9', [0, 3, 4, 7, 10], ['1P', '2A', '3M', '5P', '7m'], [1, 9, 3, 5, 7], '7♯9', 'maj', 'dominant', {
    degrees: [add(9, 1)],
  }),
  T('aug7', [0, 4, 8, 10], ['1P', '3M', '5A', '7m'], [1, 3, 5, 7], 'aug7', null, 'augmented-seventh'),
  T('mMaj7', [0, 3, 7, 11], ['1P', '3m', '5P', '7M'], [1, 3, 5, 7], 'm(maj7)', 'min', 'major-minor', {
    delta: 'mΔ7',
  }),
  T('11', [0, 2, 4, 5, 7, 10], ['1P', '2M', '3M', '4P', '5P', '7m'], [1, 9, 3, 11, 5, 7], '11', 'maj', 'dominant-11th'),
  T('13', [0, 2, 4, 7, 9, 10], ['1P', '2M', '3M', '5P', '6M', '7m'], [1, 9, 3, 5, 13, 7], '13', 'maj', 'dominant-13th'),
];

export const TEMPLATE_INDEX = new Map<TemplateId, number>(TEMPLATES.map((t, i) => [t.id, i]));
export const TEMPLATE_MASKS: readonly PcMask[] = TEMPLATES.map((t) => maskOf(t.intervals));

export function getTemplate(id: TemplateId): ChordTemplate {
  const i = TEMPLATE_INDEX.get(id);
  if (i === undefined) throw new Error(`Unknown chord template: ${id}`);
  return TEMPLATES[i]!;
}

export function templateSuffix(t: ChordTemplate, style: 'maj7' | 'Δ7'): string {
  return style === 'Δ7' && t.delta !== undefined ? t.delta : t.suffix;
}

/**
 * Spelling interval and degree label for an *added* tone (pc not in the template),
 * relative to the root. Depends on what the template already has.
 */
export function addedTone(semis: number, tplMask: PcMask): { spell: string; label: string; xml: XmlDegree } {
  const hasM3 = (tplMask & (1 << 4)) !== 0;
  const hasP5 = (tplMask & (1 << 7)) !== 0;
  const has7 = (tplMask & ((1 << 10) | (1 << 11))) !== 0;
  switch (semis) {
    case 1:
      return { spell: '2m', label: '♭9', xml: add(9, -1) };
    case 2:
      return { spell: '2M', label: '9', xml: add(9) };
    case 3:
      return hasM3 ? { spell: '2A', label: '♯9', xml: add(9, 1) } : { spell: '3m', label: '♭3', xml: add(3, -1) };
    case 4:
      return { spell: '3M', label: '3', xml: add(3) };
    case 5:
      return { spell: '4P', label: '11', xml: add(11) };
    case 6:
      return hasP5 ? { spell: '4A', label: '♯11', xml: add(11, 1) } : { spell: '5d', label: '♭5', xml: add(5, -1) };
    case 7:
      return { spell: '5P', label: '5', xml: add(5) };
    case 8:
      return hasP5 ? { spell: '6m', label: '♭13', xml: add(13, -1) } : { spell: '5A', label: '♯5', xml: add(5, 1) };
    case 9:
      return has7 ? { spell: '6M', label: '13', xml: add(13) } : { spell: '6M', label: '6', xml: add(6) };
    case 10:
      return { spell: '7m', label: '♭7', xml: add(7) };
    case 11:
      return { spell: '7M', label: 'maj7', xml: add(7, 1) };
    default:
      throw new Error(`addedTone: bad interval ${semis}`);
  }
}

export function ordinal(degree: number): string {
  if (degree === 1) return 'root';
  const suffix = degree === 2 ? 'nd' : degree === 3 ? 'rd' : 'th';
  return `${degree}${suffix}`;
}
