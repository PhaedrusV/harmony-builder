/**
 * Chord naming (§5.3): name(effectivePcs, bass, context).
 *
 * 1. Candidates = every (root ∈ effective pcs) × template.
 * 2. fitCost = adds·w.add + omits·w.omit, a missing perfect 5th costing w.omitPerfectFifth.
 * 3. Lexicographic ranking (lower wins), resolved group by group so that the
 *    tonnetz measure can be chosen per tie group (§5.4):
 *      fitCost → [declared reading, see DEVIATION below] → bass rule →
 *      tonnetz distance to reference chord → tonnetz distance to tonic triad →
 *      template simplicity → root closest to tonic on the line of fifths.
 * 4. Format; 5. nothing with fitCost ≤ max → bracketed pc set.
 *
 * DEVIATION (flagged in the Version A notes): when the span has a declared
 * chord, candidates on the declared root whose template contains the declared
 * template rank ahead of the bass rule. Without it, picking Am7 on an empty
 * span (pcs {A C E G}) would display "C6 · picked Am7" with no responsible
 * notes, and picking a dim7 could display any of its four roots. Controlled by
 * settings.naming.preferDeclaredReading.
 */
import { Note } from 'tonal';
import type { DeclaredChord, SongSettings, TemplateId } from '../model/types';
import { bit, isSubset, pcsOf, popcount, rotate, type PcMask } from './pcset';
import { displaySpelling, spellInKey, type KeyInfo } from './pitch';
import { plrDistance, rootLatticeDistance } from './tonnetz';
import {
  addedTone,
  getTemplate,
  TEMPLATE_INDEX,
  TEMPLATE_MASKS,
  TEMPLATES,
  templateSuffix,
  type ChordTemplate,
} from './templates';

export interface ChordRef {
  rootPc: number;
  templateId: TemplateId;
}

export interface Candidate {
  rootPc: number;
  tIndex: number;
  template: ChordTemplate;
  /** Template pcs transposed to the root. */
  tplMask: PcMask;
  addsMask: PcMask;
  omitsMask: PcMask;
  fitCost: number;
}

export interface ChordReading {
  rootPc: number;
  /** ASCII root spelling ("Bb"). */
  rootSpelling: string;
  templateId: TemplateId;
  template: ChordTemplate;
  /** Effective pcs outside the template, ascending by interval above the root. */
  addsPcs: number[];
  /** Template pcs missing from the effective set. */
  omitsPcs: number[];
  bassPc?: number;
  fitCost: number;
  /** ASCII spelling of every pc in template ∪ adds, by interval from the root. */
  toneSpellings: Map<number, string>;
  /** Display name, e.g. "Cmaj7", "C7(no5)", "C/E". */
  name: string;
}

export interface NamingContext {
  key: KeyInfo;
  /** Reading of the nearest preceding span with a chord; tonic triad if none. */
  reference?: ChordRef | undefined;
  declared?: DeclaredChord | undefined;
  settings: SongSettings;
}

export interface NameResult {
  reading: ChordReading | null;
  /** "" for an empty set. */
  name: string;
  /** All candidates with fitCost ≤ max, best first (for debugging/explanations). */
  ranked: Candidate[];
}

const intervalOf = (pc: number, root: number): number => (((pc - root) % 12) + 12) % 12;

export function enumerateCandidates(eff: PcMask, settings: SongSettings): Candidate[] {
  const w = settings.naming;
  const out: Candidate[] = [];
  for (const root of pcsOf(eff)) {
    for (let i = 0; i < TEMPLATES.length; i++) {
      const tplMask = rotate(TEMPLATE_MASKS[i]!, root);
      const addsMask = eff & ~tplMask & 0xfff;
      const omitsMask = tplMask & ~eff & 0xfff;
      let fit = popcount(addsMask) * w.add;
      for (const p of pcsOf(omitsMask)) fit += intervalOf(p, root) === 7 ? w.omitPerfectFifth : w.omit;
      out.push({ rootPc: root, tIndex: i, template: TEMPLATES[i]!, tplMask, addsMask, omitsMask, fitCost: fit });
    }
  }
  return out;
}

type Stage = (group: Candidate[]) => number[];

function rankGroup(cands: Candidate[], stages: Stage[], i: number): Candidate[] {
  if (cands.length <= 1 || i >= stages.length) return cands;
  const keys = stages[i]!(cands);
  const order = cands.map((_, j) => j).sort((a, b) => keys[a]! - keys[b]! || a - b);
  const out: Candidate[] = [];
  let j = 0;
  while (j < order.length) {
    let k = j;
    while (k + 1 < order.length && keys[order[k + 1]!] === keys[order[j]!]) k++;
    out.push(...rankGroup(order.slice(j, k + 1).map((x) => cands[x]!), stages, i + 1));
    j = k + 1;
  }
  return out;
}

/** Tonnetz distance stage against a reference chord, with one measure per tie group (§5.4). */
function tonnetzStage(refRoot: number, refCore: 'maj' | 'min' | null): Stage {
  return (group) => {
    const usePlr = refCore !== null && group.every((c) => c.template.core !== null);
    return group.map((c) =>
      usePlr
        ? plrDistance(refRoot, refCore === 'min', c.rootPc, c.template.core === 'min')
        : rootLatticeDistance(refRoot, c.rootPc),
    );
  };
}

export function rankCandidates(eff: PcMask, bassPc: number | undefined, ctx: NamingContext): Candidate[] {
  const w = ctx.settings.naming;
  const viable = enumerateCandidates(eff, ctx.settings).filter((c) => c.fitCost <= w.maxFitCost + 1e-9);
  const { key } = ctx;
  const tonicCore: 'maj' | 'min' = key.tonicTriadMinor ? 'min' : 'maj';
  const ref = ctx.reference;
  const refCore = ref ? getTemplate(ref.templateId).core : tonicCore;
  const refRoot = ref ? ref.rootPc : key.tonicPc;

  const stages: Stage[] = [(g) => g.map((c) => Math.round(c.fitCost * 1000))];
  const d = ctx.declared;
  if (d && w.preferDeclaredReading) {
    const declMask = rotate(TEMPLATE_MASKS[TEMPLATE_INDEX.get(d.template)!]!, d.rootPc);
    stages.push((g) => g.map((c) => (c.rootPc === d.rootPc && isSubset(declMask, c.tplMask) ? 0 : 1)));
  }
  stages.push(
    (g) => g.map((c) => (bassPc !== undefined && bassPc === c.rootPc ? 0 : 1)),
    tonnetzStage(refRoot, refCore),
    tonnetzStage(key.tonicPc, tonicCore),
    (g) => g.map((c) => c.tIndex),
    (g) =>
      g.map((c) => {
        const steps = intervalOf((c.rootPc - key.tonicPc) * 7, 0); // LoF steps above tonic, mod 12
        const signed = steps > 6 ? steps - 12 : steps;
        return Math.abs(signed) * 2 + (signed < 0 ? 1 : 0); // ties → dominant side
      }),
    (g) => g.map((c) => c.rootPc),
  );
  return rankGroup(viable, stages, 0);
}

/** Spell every tone of a (root, template, adds) reading by interval from the root. */
export function spellReading(rootSpelling: string, rootPc: number, tpl: ChordTemplate, addsPcs: number[]): Map<number, string> {
  const m = new Map<number, string>();
  tpl.intervals.forEach((iv, k) => m.set((rootPc + iv) % 12, Note.transpose(rootSpelling, tpl.spell[k]!)));
  const tplRel = TEMPLATE_MASKS[TEMPLATE_INDEX.get(tpl.id)!]!;
  for (const p of addsPcs) m.set(p, Note.transpose(rootSpelling, addedTone(intervalOf(p, rootPc), tplRel).spell));
  return m;
}

export function formatChordName(
  rootSpelling: string,
  tpl: ChordTemplate,
  addLabels: string[],
  omitDegrees: number[],
  slashSpelling: string | undefined,
  style: 'maj7' | 'Δ7',
): string {
  let s = displaySpelling(rootSpelling) + templateSuffix(tpl, style);
  if (addLabels.length) s += `(add${addLabels.join(',')})`;
  if (omitDegrees.length) s += `(no${omitDegrees.join(',')})`;
  if (slashSpelling) s += `/${displaySpelling(slashSpelling)}`;
  return s;
}

export function bracketName(eff: PcMask, bassPc: number | undefined, key: KeyInfo): string {
  const start = bassPc ?? key.tonicPc;
  const pcs = pcsOf(eff).sort((a, b) => intervalOf(a, start) - intervalOf(b, start));
  return `[${pcs.map((p) => displaySpelling(spellInKey(p, key))).join(' ')}]`;
}

export function readingFromCandidate(c: Candidate, bassPc: number | undefined, ctx: NamingContext): ChordReading {
  const { key, declared, settings } = ctx;
  const rootSpelling = declared && declared.rootPc === c.rootPc ? declared.rootSpelling : spellInKey(c.rootPc, key);
  const addsPcs = pcsOf(c.addsMask).sort((a, b) => intervalOf(a, c.rootPc) - intervalOf(b, c.rootPc));
  const tplRel = TEMPLATE_MASKS[c.tIndex]!;
  const omitsPcs = pcsOf(c.omitsMask);
  const omitDegrees = omitsPcs
    .map((p) => c.template.degrees[c.template.intervals.indexOf(intervalOf(p, c.rootPc))]!)
    .sort((a, b) => a - b);
  const toneSpellings = spellReading(rootSpelling, c.rootPc, c.template, addsPcs);
  // A slash bass picked by the user always shows; otherwise it follows the
  // slashChords setting.
  const explicitSlash = declared?.bassPc !== undefined && declared.bassPc === bassPc;
  const slash =
    (settings.slashChords || explicitSlash) && bassPc !== undefined && bassPc !== c.rootPc
      ? (toneSpellings.get(bassPc) ?? spellInKey(bassPc, key))
      : undefined;
  const name = formatChordName(
    rootSpelling,
    c.template,
    addsPcs.map((p) => addedTone(intervalOf(p, c.rootPc), tplRel).label),
    omitDegrees,
    slash,
    settings.chordStyle,
  );
  return {
    rootPc: c.rootPc,
    rootSpelling,
    templateId: c.template.id,
    template: c.template,
    addsPcs,
    omitsPcs,
    ...(bassPc !== undefined ? { bassPc } : {}),
    fitCost: c.fitCost,
    toneSpellings,
    name,
  };
}

export function nameChord(eff: PcMask, bassPc: number | undefined, ctx: NamingContext): NameResult {
  if (eff === 0) return { reading: null, name: '', ranked: [] };
  const ranked = rankCandidates(eff, bassPc, ctx);
  const best = ranked[0];
  if (!best) return { reading: null, name: bracketName(eff, bassPc, ctx.key), ranked };
  const reading = readingFromCandidate(best, bassPc, ctx);
  return { reading, name: reading.name, ranked };
}

/** Display name of a declared (picked) chord, e.g. for the "picked X" badge. */
export function declaredName(d: DeclaredChord, key: KeyInfo, settings: SongSettings): string {
  const tpl = getTemplate(d.template);
  let slash: string | undefined;
  if (d.bassPc !== undefined && d.bassPc !== d.rootPc) {
    slash = spellReading(d.rootSpelling, d.rootPc, tpl, []).get(d.bassPc) ?? spellInKey(d.bassPc, key);
  }
  return formatChordName(d.rootSpelling, tpl, [], [], slash, settings.chordStyle);
}

/** Pitch-class mask of a declared chord (template tones plus a declared bass). */
export function declaredMask(d: DeclaredChord | undefined): PcMask {
  if (!d) return 0;
  const i = TEMPLATE_INDEX.get(d.template);
  if (i === undefined) throw new Error(`Unknown chord template: ${d.template}`);
  let m = rotate(TEMPLATE_MASKS[i]!, d.rootPc);
  if (d.bassPc !== undefined) m |= bit(d.bassPc);
  return m;
}
