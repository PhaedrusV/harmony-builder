/**
 * Chord-picker quick row (§4.3): the key's diatonic chords, V7, and the
 * secondary dominants V7/x. Pure data for the UI.
 */
import type { DeclaredChord, TemplateId } from '../model/types';
import { pc, rotate, popcount } from './pcset';
import { spellInKey, spellingAtLof, pcOfSpelling, type KeyInfo } from './pitch';
import { TEMPLATES, TEMPLATE_MASKS } from './templates';

export interface QuickChord {
  /** Roman numeral, e.g. "ii", "vii°", "V7/V". */
  roman: string;
  chord: DeclaredChord;
}

const ROMAN = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII'];

/** Diatonic scale of the key, tonic first: LoF positions. */
function scaleLofs(key: KeyInfo): number[] {
  const set = Array.from({ length: 7 }, (_, i) => key.lowLof + i);
  // order by pitch class ascending from the tonic
  return set.sort((a, b) => (((a * 7 - key.tonicPc) % 12) + 12) % 12 - (((b * 7 - key.tonicPc) % 12) + 12) % 12);
}

function chordOn(rootLof: number, template: TemplateId): DeclaredChord {
  const rootSpelling = spellingAtLof(rootLof);
  return { rootPc: pcOfSpelling(rootSpelling), rootSpelling, template };
}

/** Template id of the stacked-thirds triad found in the mask, from the root. */
function triadTemplate(rootPc: number, mask: number): TemplateId {
  for (const id of ['maj', 'min', 'dim', 'aug'] as const) {
    const i = TEMPLATES.findIndex((t) => t.id === id);
    if ((rotate(TEMPLATE_MASKS[i]!, rootPc) & ~mask) === 0) return id;
  }
  return 'maj';
}

export function quickChords(key: KeyInfo): QuickChord[] {
  const lofs = scaleLofs(key);
  const pcs = lofs.map((l) => pc(l * 7));
  const scaleMask = key.diatonicMask;
  const out: QuickChord[] = [];
  const triads: Array<{ lof: number; template: TemplateId }> = [];
  for (let d = 0; d < 7; d++) {
    const triadMask = (1 << pcs[d]!) | (1 << pcs[(d + 2) % 7]!) | (1 << pcs[(d + 4) % 7]!);
    const template = triadTemplate(pcs[d]!, triadMask & scaleMask);
    triads.push({ lof: lofs[d]!, template });
    const minorish = template === 'min' || template === 'dim';
    let roman = minorish ? ROMAN[d]!.toLowerCase() : ROMAN[d]!;
    if (template === 'dim') roman += '°';
    if (template === 'aug') roman += '+';
    out.push({ roman, chord: chordOn(lofs[d]!, template) });
  }
  // V7 (a major-minor seventh on the dominant, in every mode)
  out.push({ roman: 'V7', chord: chordOn(lofs[4]!, '7') });
  // V7/x for each diatonic major or minor triad other than the tonic
  for (let d = 1; d < 7; d++) {
    const t = triads[d]!;
    if (t.template !== 'maj' && t.template !== 'min') continue;
    const target = out[d]!.roman;
    out.push({ roman: `V7/${target}`, chord: chordOn(t.lof + 1, '7') });
  }
  return out;
}

/** The 12 roots, spelled for the key (closest to the key center). */
export function rootChoices(key: KeyInfo): Array<{ pc: number; spelling: string }> {
  return Array.from({ length: 12 }, (_, i) => {
    const p = (key.tonicPc + i) % 12;
    return { pc: p, spelling: spellInKey(p, key) };
  });
}

/** Number of tones in a template (for compact palette layout). */
export const templateSize = (i: number): number => popcount(TEMPLATE_MASKS[i]!);
