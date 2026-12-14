/**
 * Bidirectional chord analysis (§5.1, §5.6).
 *
 *   soundingNotes(S) = notes in any part overlapping S
 *   chordTonePcs(S)  = pcs of sounding notes with no active NCT tag for S
 *   effectivePcs(S)  = declaredPcs(S) ∪ chordTonePcs(S)
 *   displayName(S)   = name(effectivePcs(S), bass(S), context(S))
 *
 * Analysis is incremental: `reanalyze` recomputes only spans touched by an edit
 * (plus the notes on either side of it, whose auto-NCT status may change), then
 * cascades forward only while a span's reference chord changed.
 */
import type { ChordSpan, KeySpan, Note, NctKind, NctTag, Song, Tick } from '../model/types';
import { beatLengthAt, measures, metricWeight, STRONG_WEIGHT, type Measure } from './meter';
import {
  declaredMask as declaredMaskOf,
  declaredName,
  nameChord,
  type ChordReading,
  type ChordRef,
  type NamingContext,
} from './naming';
import {
  buildNoteIndex,
  expandToNeighbors,
  neighbors,
  overlapping,
  soundingAt,
  updateNoteIndex,
  type NoteIndex,
} from './noteIndex';
import { bit, has, pc, type PcMask } from './pcset';
import { keyInfo, type KeyInfo } from './pitch';
import { getTemplate, ordinal } from './templates';

export type NctOrigin = 'user' | 'auto-accepted' | 'auto' | 'auto-pending' | 'auto-rejected';

export interface NoteRole {
  kind: NctKind;
  origin: NctOrigin;
  /** True when the tag removes the note from naming. */
  active: boolean;
}

export interface SpanAnalysis {
  spanId: string;
  /** The ChordSpan object analyzed (identity used for reuse). */
  spanRef: ChordSpan;
  start: Tick;
  end: Tick;
  key: KeyInfo;
  soundingIds: string[];
  /** NCT status of sounding notes that have one (active or not). */
  roles: Map<string, NoteRole>;
  declaredMask: PcMask;
  chordToneMask: PcMask;
  effectiveMask: PcMask;
  /** Effective pcs not in the declared chord (second highlight tint). 0 when undeclared. */
  extensionMask: PcMask;
  bassMidi: number | undefined;
  bassPc: number | undefined;
  refKey: string;
  reading: ChordReading | null;
  /** Effective chord name ("" when the span is empty). */
  name: string;
  /** No declared chord: UI shows the name in italics. */
  derived: boolean;
  /** Present when a chord was picked. */
  picked?: {
    name: string;
    /** Effective chord differs from the pick → "picked X" badge. */
    mismatch: boolean;
    /** Sounding chord-tone notes outside the declared chord. */
    responsibleNoteIds: string[];
  };
  /** Declared chord tones nobody sings, as ordinals ("3rd"). */
  missing: string[];
  /** Chord-lane label, e.g. "Cmaj7 · no 3rd". */
  label: string;
}

export interface SongAnalysis {
  song: Song;
  index: NoteIndex;
  measures: Measure[];
  tagMap: Map<string, NctTag>;
  spans: SpanAnalysis[];
  spanById: Map<string, SpanAnalysis>;
}

export const tagKey = (noteId: string, spanId: string): string => `${noteId}|${spanId}`;

function buildTagMap(tags: NctTag[]): Map<string, NctTag> {
  const m = new Map<string, NctTag>();
  for (const t of tags) m.set(tagKey(t.noteId, t.chordSpanId), t);
  return m;
}

const keyCache = new WeakMap<KeySpan, KeyInfo>();
export function keyAt(song: Song, t: Tick): KeyInfo {
  let cur = song.keySpans[0];
  for (const k of song.keySpans) if (k.start <= t && (!cur || k.start >= cur.start)) cur = k;
  if (!cur) cur = { start: 0, tonicPc: 0, tonicSpelling: 'C', mode: 'major' };
  let info = keyCache.get(cur);
  if (!info) keyCache.set(cur, (info = keyInfo(cur)));
  return info;
}

// ---------------------------------------------------------------------------
// Auto NCT (§5.6)

const isStep = (a: number, b: number): boolean => {
  const d = Math.abs(a - b);
  return d >= 1 && d <= 2;
};

/**
 * Auto NCT suggestion for a note in span S, or null. All must hold:
 *  - pc ∉ declaredPcs(S)
 *  - dur ≤ 1 beat
 *  - onset metrically weak: not on a strong beat (downbeat / mid-bar).
 *    (Spec: "weaker than the beat". Read as "weaker than a strong beat",
 *    because golden test 13 requires a quarter on beat 4 to qualify.)
 *  - approached and left by step (1–2 semitones) within its part, with no
 *    rest on either side
 * Only applies in the span that contains the note's onset (a note held over
 * from an earlier span is never auto-tagged there).
 * Classification: same direction → passing; returns to the previous pitch → neighbor.
 */
export function autoNctKind(
  note: Note,
  span: { start: Tick; end: Tick },
  declMask: PcMask,
  index: NoteIndex,
  ms: Measure[],
): NctKind | null {
  if (note.start < span.start || note.start >= span.end) return null;
  if (has(declMask, pc(note.midi))) return null;
  if (note.dur > beatLengthAt(ms, note.start)) return null;
  if (metricWeight(ms, note.start) >= STRONG_WEIGHT) return null;
  const { prev, next } = neighbors(index, note);
  if (!prev || !next) return null;
  if (prev.start + prev.dur !== note.start || next.start !== note.start + note.dur) return null;
  if (!isStep(prev.midi, note.midi) || !isStep(note.midi, next.midi)) return null;
  const dIn = Math.sign(note.midi - prev.midi);
  const dOut = Math.sign(next.midi - note.midi);
  if (dIn === dOut) return 'passing';
  if (next.midi === prev.midi) return 'neighbor';
  return null;
}

function roleFor(
  note: Note,
  span: ChordSpan,
  declMask: PcMask,
  a: Pick<SongAnalysis, 'index' | 'measures' | 'tagMap'>,
  song: Song,
): NoteRole | undefined {
  const tag = a.tagMap.get(tagKey(note.id, span.id));
  if (tag) {
    if (tag.source === 'user') return { kind: tag.kind, origin: 'user', active: true };
    if (tag.rejected) return { kind: tag.kind, origin: 'auto-rejected', active: false };
    return { kind: tag.kind, origin: 'auto-accepted', active: true };
  }
  if (!song.settings.autoNct) return undefined;
  const kind = autoNctKind(note, span, declMask, a.index, a.measures);
  if (!kind) return undefined;
  return song.settings.autoNctRequiresConfirm
    ? { kind, origin: 'auto-pending', active: false }
    : { kind, origin: 'auto', active: true };
}

// ---------------------------------------------------------------------------
// Span analysis

function refKeyOf(ref: ChordRef | undefined): string {
  return ref ? `${ref.rootPc}:${ref.templateId}` : 'tonic';
}

function analyzeSpan(
  span: ChordSpan,
  song: Song,
  a: Pick<SongAnalysis, 'index' | 'measures' | 'tagMap'>,
  ref: ChordRef | undefined,
): SpanAnalysis {
  const key = keyAt(song, span.start);
  const declMask = declaredMaskOf(span.declared);
  const sounding: Note[] = [];
  for (const p of a.index.partsInOrder) sounding.push(...overlapping(a.index, p.id, span.start, span.end));

  const roles = new Map<string, NoteRole>();
  let chordToneMask = 0;
  for (const n of sounding) {
    const r = roleFor(n, span, declMask, a, song);
    if (r) roles.set(n.id, r);
    if (!r || !r.active) chordToneMask |= bit(pc(n.midi));
  }
  const effectiveMask = declMask | chordToneMask;

  // bass(S): the bottom part's non-NCT note sounding at S's start; else its
  // lowest non-NCT note anywhere in S; else undefined. A declared slash bass
  // is the fallback when the bass part is silent.
  let bassMidi: number | undefined;
  const bp = a.index.bassPartId;
  if (bp) {
    const isChordTone = (n: Note): boolean => !roles.get(n.id)?.active;
    const atStart = soundingAt(a.index, bp, span.start);
    if (atStart && isChordTone(atStart)) bassMidi = atStart.midi;
    else {
      for (const n of overlapping(a.index, bp, span.start, span.end)) {
        if (isChordTone(n) && (bassMidi === undefined || n.midi < bassMidi)) bassMidi = n.midi;
      }
    }
  }
  const bassPc = bassMidi !== undefined ? pc(bassMidi) : span.declared?.bassPc;

  const ctx: NamingContext = { key, reference: ref, declared: span.declared, settings: song.settings };
  const { reading, name } = nameChord(effectiveMask, bassPc, ctx);

  let picked: SpanAnalysis['picked'];
  const missing: string[] = [];
  if (span.declared) {
    const d = span.declared;
    const responsibleNoteIds = sounding
      .filter((n) => !roles.get(n.id)?.active && !has(declMask, pc(n.midi)))
      .map((n) => n.id);
    const mismatch =
      !reading ||
      reading.rootPc !== d.rootPc ||
      reading.templateId !== d.template ||
      reading.addsPcs.length > 0 ||
      reading.omitsPcs.length > 0 ||
      (d.bassPc !== undefined && bassPc !== d.bassPc);
    picked = { name: declaredName(d, key, song.settings), mismatch, responsibleNoteIds };

    if (sounding.length) {
      const sung = sounding.reduce((m, n) => m | bit(pc(n.midi)), 0);
      const tpl = getTemplate(d.template);
      tpl.intervals.forEach((iv, k) => {
        if (has(sung, d.rootPc + iv)) return;
        if (iv === 7 && song.settings.fifthExempt) return;
        missing.push(ordinal(tpl.degrees[k]!));
      });
    }
  }
  const label = missing.length ? `${name} · no ${missing.join(', ')}` : name;

  return {
    spanId: span.id,
    spanRef: span,
    start: span.start,
    end: span.end,
    key,
    soundingIds: sounding.map((n) => n.id),
    roles,
    declaredMask: declMask,
    chordToneMask,
    effectiveMask,
    extensionMask: span.declared ? effectiveMask & ~declMask & 0xfff : 0,
    bassMidi,
    bassPc,
    refKey: refKeyOf(ref),
    reading,
    name,
    derived: !span.declared,
    ...(picked ? { picked } : {}),
    missing,
    label,
  };
}

const sortedSpans = (song: Song): ChordSpan[] => [...song.chordSpans].sort((x, y) => x.start - y.start);
const refOf = (s: SpanAnalysis): ChordRef | undefined =>
  s.reading ? { rootPc: s.reading.rootPc, templateId: s.reading.templateId } : undefined;

export function analyzeSong(song: Song): SongAnalysis {
  const index = buildNoteIndex(song);
  const maxEnd = song.notes.reduce((m, n) => Math.max(m, n.start + n.dur), 0);
  const base = { index, measures: measures(song, maxEnd), tagMap: buildTagMap(song.nctTags) };
  const spans: SpanAnalysis[] = [];
  let ref: ChordRef | undefined;
  for (const span of sortedSpans(song)) {
    const sa = analyzeSpan(span, song, base, ref);
    spans.push(sa);
    ref = refOf(sa) ?? ref;
  }
  return { song, ...base, spans, spanById: new Map(spans.map((s) => [s.spanId, s])) };
}

export interface DirtyRegion {
  /** Tick ranges touched by the edit: old AND new extents of edited notes. */
  ranges: Array<[Tick, Tick]>;
  /** Parts whose notes changed. */
  partIds: string[];
}

/**
 * Incremental re-analysis after an edit. Falls back to a full analysis when
 * global inputs (parts, key, meter, settings) changed.
 */
export function reanalyze(prev: SongAnalysis, song: Song, dirty: DirtyRegion): SongAnalysis {
  const old = prev.song;
  if (
    song.parts !== old.parts ||
    song.keySpans !== old.keySpans ||
    song.meterSpans !== old.meterSpans ||
    song.settings !== old.settings ||
    song.pickupTicks !== old.pickupTicks
  ) {
    return analyzeSong(song);
  }
  const index = updateNoteIndex(prev.index, song, dirty.partIds);
  const maxEnd = song.notes.reduce((m, n) => Math.max(m, n.start + n.dur), 0);
  const ms = measures(song, maxEnd);
  const tagMap = song.nctTags === old.nctTags ? prev.tagMap : buildTagMap(song.nctTags);
  const base = { index, measures: ms, tagMap };

  // ranges widened to the neighbouring notes of every touched part
  const ranges: Array<[Tick, Tick]> = [];
  for (const [s, e] of dirty.ranges) {
    let lo = s;
    let hi = e;
    for (const pid of dirty.partIds) {
      const [a, b] = expandToNeighbors(index, pid, s, e);
      lo = Math.min(lo, a);
      hi = Math.max(hi, b);
    }
    ranges.push([lo, hi]);
  }
  // spans whose NCT tags changed
  const tagDirty = new Set<string>();
  if (tagMap !== prev.tagMap) {
    for (const [k, t] of tagMap) if (prev.tagMap.get(k) !== t) tagDirty.add(t.chordSpanId);
    for (const [k, t] of prev.tagMap) if (!tagMap.has(k)) tagDirty.add(t.chordSpanId);
  }
  const isDirty = (span: ChordSpan): boolean => {
    const was = prev.spanById.get(span.id);
    if (!was || was.spanRef !== span || tagDirty.has(span.id)) return true;
    return ranges.some(([s, e]) => span.start < e && span.end > s);
  };

  // Reuse a span's previous result unless it is dirty or its reference chord
  // changed (the cascade stops by itself once readings stop changing).
  const spans: SpanAnalysis[] = [];
  let ref: ChordRef | undefined;
  for (const span of sortedSpans(song)) {
    const was = prev.spanById.get(span.id);
    const sa =
      was && !isDirty(span) && was.refKey === refKeyOf(ref) ? was : analyzeSpan(span, song, base, ref);
    spans.push(sa);
    ref = refOf(sa) ?? ref;
  }
  return { song, ...base, spans, spanById: new Map(spans.map((s) => [s.spanId, s])) };
}
