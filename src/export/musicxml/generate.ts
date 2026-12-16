/**
 * MusicXML 4.0 (partwise) generator (§9.1). The app's model is the single
 * source of truth: the preview, the PDF and the .musicxml file all come from
 * this output.
 *
 * Layouts
 *  - perPart:    one MusicXML part (staff) per app part
 *  - closeScore: parts sharing a staffGroup merge into one MusicXML part as
 *                voice 1 (stems up) and voice 2 (stems down)
 *  - partSheets: one score (file) per selected part
 */
import type { Clef, Note, Part, Song, Tick } from '../../model/types';
import { PPQ } from '../../model/types';
import { analyzeSong, type SongAnalysis } from '../../engine/analysis';
import { measures as measureList, type Measure, grouping, beatUnitTicks } from '../../engine/meter';
import { phraseParts, placeLyrics, type LyricPlacement, type PlacedSyllable } from '../../engine/lyrics';
import { spelledPitch, type KeyInfo } from '../../engine/pitch';
import { spellNote } from '../../engine/spelling';
import { addedTone, TEMPLATE_INDEX, TEMPLATE_MASKS } from '../../engine/templates';
import { keyAt } from '../../engine/analysis';
import { notatable, splitMetric } from './durations';
import { el, empty, esc, node, pretty } from './xml';

export type ScoreLayout = 'perPart' | 'closeScore' | 'partSheets';

export interface MusicXmlOptions {
  /** Parts to include (default: all, in score order). */
  partIds?: string[];
  layout?: ScoreLayout;
  chordSymbols?: boolean;
  /** true = every verse; an array = those verses; false = none. */
  lyrics?: boolean | number[];
  titleBlock?: boolean;
  page?: { size: 'letter' | 'a4'; scale?: number };
  /** ISO date for <encoding-date>; defaults to today (pass one for reproducible output). */
  encodingDate?: string;
  analysis?: SongAnalysis;
  software?: string;
  /**
   * Template-intrinsic chord degrees (the 9 of "add9", the 7 of "7sus4") are
   * written with print-object="no" because the kind text already shows them.
   * Verovio ignores print-object on <degree> and would print "Cadd9(add9)",
   * so the preview/PDF path passes 'omit'. Visible output is identical.
   */
  hiddenDegrees?: 'keep' | 'omit';
  /**
   * Give every sounding <note> an `id` attribute (MusicXML 4.0
   * optional-unique-id). Verovio keeps these ids in its SVG, so the preview
   * can map a tapped notehead back to the model note (§9.2).
   */
  noteIds?: boolean;
}

export interface MusicXmlFile {
  /** Suggested file name (no extension). */
  name: string;
  partIds: string[];
  xml: string;
  /** With `noteIds`: MusicXML note id → model note id. */
  noteIds?: Record<string, string>;
}

interface VoiceDef {
  part: Part;
  voice: number;
  stem?: 'up' | 'down';
}

interface StaffDef {
  xmlId: string;
  name: string;
  abbrev: string;
  clef: Clef;
  voices: VoiceDef[];
}

interface Ev {
  start: Tick;
  dur: Tick;
  note?: Note;
  measureRest?: boolean;
  type?: string;
  dots?: number;
  tieStart?: boolean;
  tieStop?: boolean;
  /** First piece of a model note (carries lyrics). */
  first?: boolean;
  beams?: string[];
  accidental?: string;
  pitch?: { step: string; alter: number; octave: number };
}

const DEFAULTS: Required<Omit<MusicXmlOptions, 'partIds' | 'analysis' | 'encodingDate' | 'noteIds'>> = {
  layout: 'perPart',
  chordSymbols: true,
  lyrics: true,
  titleBlock: true,
  page: { size: 'letter', scale: 1 },
  software: 'Harmony Builder',
  hiddenDegrees: 'keep',
};

// ---------------------------------------------------------------------------

export function generateMusicXml(song: Song, options: MusicXmlOptions = {}): MusicXmlFile[] {
  const opts = { ...DEFAULTS, ...options };
  const analysis = options.analysis ?? analyzeSong(song);
  const placement = placeLyrics(song, analysis.index);
  const ordered = [...song.parts].sort((a, b) => a.order - b.order);
  const selected = options.partIds ? ordered.filter((p) => options.partIds!.includes(p.id)) : ordered;
  if (!selected.length) throw new Error('No parts selected for export');

  if (opts.layout === 'partSheets') {
    return selected.map((p) => ({
      name: `${song.title} - ${p.name}`,
      partIds: [p.id],
      ...writeScore(song, analysis, placement, [staffFor([p], 0, false)], opts, p.name),
    }));
  }
  let staves: StaffDef[];
  if (opts.layout === 'closeScore') {
    const groups = new Map<string, Part[]>();
    for (const p of selected) {
      const k = p.staffGroup ?? `solo:${p.id}`;
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k)!.push(p);
    }
    staves = [...groups.values()].map((g, i) => staffFor(g, i, true));
  } else {
    staves = selected.map((p, i) => staffFor([p], i, false));
  }
  return [{ name: song.title, partIds: selected.map((p) => p.id), ...writeScore(song, analysis, placement, staves, opts) }];
}

function staffFor(parts: Part[], i: number, close: boolean): StaffDef {
  const voices: VoiceDef[] = parts.map((part, v) => {
    const stem = part.stemDir ?? (close && parts.length > 1 ? (v === 0 ? 'up' : v === 1 ? 'down' : undefined) : undefined);
    return stem ? { part, voice: v + 1, stem } : { part, voice: v + 1 };
  });
  return {
    xmlId: `P${i + 1}`,
    name: parts.map((p) => p.name).join(' / '),
    abbrev: parts.map((p) => p.abbrev).join(' / '),
    // A shared staff takes its lowest part's clef (SATB close score puts the
    // tenor, written treble-8vb in open score, on the bass staff).
    clef: parts.at(-1)!.clef,
    voices,
  };
}

// ---------------------------------------------------------------------------
// Events

function voiceEvents(song: Song, a: SongAnalysis, part: Part, ms: Measure[]): Ev[][] {
  const notes = a.index.byPart.get(part.id) ?? [];
  const perMeasure: Ev[][] = ms.map(() => []);
  // pieces of each note, measure by measure
  const pieces = new Map<Note, Ev[]>();
  let ni = 0;
  for (const m of ms) {
    const evs = perMeasure[m.index]!;
    const mEnd = m.start + m.length;
    let cursor = m.start;
    while (ni < notes.length && notes[ni]!.start + notes[ni]!.dur <= m.start) ni++;
    for (let j = ni; j < notes.length && notes[j]!.start < mEnd; j++) {
      const n = notes[j]!;
      const s = Math.max(n.start, m.start, cursor);
      const e = Math.min(n.start + n.dur, mEnd);
      if (e <= s) continue;
      if (s > cursor) pushRests(evs, m, cursor, s);
      for (const p of splitMetric(m, s - m.start, e - s)) {
        const ev: Ev = { start: m.start + p.off, dur: p.dur, note: n };
        evs.push(ev);
        if (!pieces.has(n)) pieces.set(n, []);
        pieces.get(n)!.push(ev);
      }
      cursor = e;
    }
    if (cursor < mEnd) {
      if (cursor === m.start && !m.isPickup) evs.push({ start: m.start, dur: m.length, measureRest: true });
      else pushRests(evs, m, cursor, mEnd);
    }
  }
  // ties: within a note, and explicit tieToNext into an adjacent same-pitch note
  for (let k = 0; k < notes.length; k++) {
    const n = notes[k]!;
    const ps = pieces.get(n) ?? [];
    ps.forEach((ev, i) => {
      ev.first = i === 0;
      if (i > 0) ev.tieStop = true;
      if (i < ps.length - 1) ev.tieStart = true;
    });
    const next = notes[k + 1];
    if (n.tieToNext && next && next.start === n.start + n.dur && next.midi === n.midi) {
      const last = ps.at(-1);
      const firstNext = pieces.get(next)?.[0];
      if (last && firstNext) {
        last.tieStart = true;
        firstNext.tieStop = true;
      }
    }
  }
  for (const evs of perMeasure) {
    for (const ev of evs) {
      if (ev.measureRest) continue;
      const v = notatable(ev.dur);
      if (!v) throw new Error(`Internal: unnotatable duration ${ev.dur} at ${ev.start}`);
      ev.type = v.type;
      ev.dots = v.dots;
      if (ev.note) ev.pitch = spelledPitch(spellNote(a, ev.note), ev.note.midi);
    }
  }
  ms.forEach((m) => beam(perMeasure[m.index]!, m));
  return perMeasure;
}

function pushRests(evs: Ev[], m: Measure, from: Tick, to: Tick): void {
  for (const p of splitMetric(m, from - m.start, to - from)) evs.push({ start: m.start + p.off, dur: p.dur });
}

const BEAMABLE = new Map([
  ['eighth', 1],
  ['16th', 2],
  ['32nd', 3],
  ['64th', 4],
]);

/** Explicit <beam> values by the meter's beat grouping. */
function beam(evs: Ev[], m: Measure): void {
  const unit = beatUnitTicks(m.meter);
  const bounds: Tick[] = [];
  let t = 0;
  for (const g of grouping(m.meter)) {
    bounds.push(t);
    t += g * unit;
  }
  const groupOf = (tick: Tick): number => {
    const pos = tick - m.start + m.phase;
    let g = 0;
    for (let i = 0; i < bounds.length; i++) if (bounds[i]! <= pos) g = i;
    return g;
  };
  let run: Ev[] = [];
  const flush = (): void => {
    if (run.length >= 2) {
      const maxLevel = Math.max(...run.map((e) => BEAMABLE.get(e.type!) ?? 0));
      run.forEach((e) => (e.beams = []));
      for (let level = 1; level <= maxLevel; level++) {
        let i = 0;
        while (i < run.length) {
          if ((BEAMABLE.get(run[i]!.type!) ?? 0) < level) {
            i++;
            continue;
          }
          let j = i;
          while (j + 1 < run.length && (BEAMABLE.get(run[j + 1]!.type!) ?? 0) >= level) j++;
          if (level === 1 || j > i) {
            for (let k = i; k <= j; k++) run[k]!.beams![level - 1] = k === i ? 'begin' : k === j ? 'end' : 'continue';
          } else {
            run[i]!.beams![level - 1] = i === 0 ? 'forward hook' : 'backward hook';
          }
          i = j + 1;
        }
      }
    }
    run = [];
  };
  let curGroup = -1;
  for (const ev of evs) {
    const beamable = ev.note && BEAMABLE.has(ev.type ?? '');
    const g = groupOf(ev.start);
    if (!beamable || g !== curGroup || groupOf(ev.start + ev.dur - 1) !== g) flush();
    if (beamable && groupOf(ev.start + ev.dur - 1) === g) {
      run.push(ev);
      curGroup = g;
    } else curGroup = -1;
  }
  flush();
}

// ---------------------------------------------------------------------------
// Accidentals (per staff, per measure; ties carry without re-printing)

const SHARP_ORDER = ['F', 'C', 'G', 'D', 'A', 'E', 'B'];
const ACC_NAME: Record<number, string> = { [-2]: 'flat-flat', [-1]: 'flat', 0: 'natural', 1: 'sharp', 2: 'double-sharp' };

function keyAlter(step: string, fifths: number): number {
  const i = SHARP_ORDER.indexOf(step);
  if (fifths > 0) return i < fifths ? 1 : 0;
  if (fifths < 0) return 6 - i < -fifths ? -1 : 0;
  return 0;
}

function applyAccidentals(voices: Ev[][], key: KeyInfo): void {
  const all = voices.flat().filter((e) => e.pitch).sort((x, y) => x.start - y.start);
  const state = new Map<string, number>();
  for (const ev of all) {
    const p = ev.pitch!;
    const k = `${p.step}${p.octave}`;
    if (ev.tieStop) continue;
    const cur = state.has(k) ? state.get(k)! : keyAlter(p.step, key.fifths);
    if (p.alter !== cur) {
      ev.accidental = ACC_NAME[p.alter];
      state.set(k, p.alter);
    }
  }
}

// ---------------------------------------------------------------------------
// Chord symbols

function harmonyXml(
  a: SongAnalysis,
  spanIdx: number,
  offset: Tick,
  div: (t: Tick) => number,
  hiddenDegrees: 'keep' | 'omit',
): string | null {
  const s = a.spans[spanIdx]!;
  const r = s.reading;
  if (!r) return null;
  const rp = spelledPitch(r.rootSpelling, 60 + r.rootPc);
  const kids: string[] = [];
  kids.push(node('root', [el('root-step', rp.step), ...(rp.alter ? [el('root-alter', rp.alter)] : [])]));
  const style = a.song.settings.chordStyle;
  const text = style === 'Δ7' && r.template.delta !== undefined ? r.template.delta : r.template.suffix;
  kids.push(el('kind', r.template.xml.kind, { text }));
  if (a.song.settings.slashChords && r.bassPc !== undefined && r.bassPc !== r.rootPc) {
    const bs = r.toneSpellings.get(r.bassPc);
    if (bs) {
      const bp = spelledPitch(bs, 60 + r.bassPc);
      kids.push(node('bass', [el('bass-step', bp.step), ...(bp.alter ? [el('bass-alter', bp.alter)] : [])]));
    }
  }
  const degree = (value: number, alter: number, type: string, printed = true): string =>
    node('degree', [el('degree-value', value), el('degree-alter', alter), el('degree-type', type)], {
      'print-object': printed ? undefined : 'no',
    });
  // degrees that are part of the template's identity are already in the kind
  // text ("add9", "7sus4"): keep them for meaning, hide them from display
  if (hiddenDegrees === 'keep') {
    for (const d of r.template.xml.degrees ?? []) kids.push(degree(d.value, d.alter, d.type, false));
  }
  const rel = TEMPLATE_MASKS[TEMPLATE_INDEX.get(r.templateId)!]!;
  for (const p of r.addsPcs) {
    const x = addedTone((p - r.rootPc + 12) % 12, rel).xml;
    kids.push(degree(x.value, x.alter, 'add'));
  }
  for (const p of r.omitsPcs) {
    const iv = (p - r.rootPc + 12) % 12;
    kids.push(degree(r.template.degrees[r.template.intervals.indexOf(iv)]!, 0, 'subtract'));
  }
  if (offset > 0) kids.push(el('offset', div(offset)));
  return node('harmony', kids, { 'print-frame': 'no' });
}

// ---------------------------------------------------------------------------
// Lyrics

interface LyricLine {
  number: number;
  name?: string;
}

/** Decide, per staff voice and phrase, which lyric line (if any) prints. */
function lyricLines(song: Song, staff: StaffDef, placement: LyricPlacement): Map<string, LyricLine | null> {
  // key: `${voiceIdx}|${phraseId}` → line or null (suppressed)
  const out = new Map<string, LyricLine | null>();
  const maxVerse = Math.max(1, ...song.lyricPhrases.map((p) => p.verse));
  const notesById = new Map(song.notes.map((n) => [n.id, n]));
  for (const phrase of song.lyricPhrases) {
    const assigned = new Set(phraseParts(song, phrase));
    const onVoices = staff.voices.filter((v) => assigned.has(v.part.id));
    const rhythm = (v: VoiceDef): string =>
      (placement.onsets.get(phrase.id)?.get(v.part.id) ?? [])
        .map((id) => notesById.get(id)!)
        .map((n) => `${n.start}:${n.dur}`)
        .join(',');
    const shared =
      staff.voices.length > 1 &&
      onVoices.length === staff.voices.length &&
      onVoices.every((v) => rhythm(v) === rhythm(onVoices[0]!));
    staff.voices.forEach((v, vi) => {
      const k = `${vi}|${phrase.id}`;
      if (!assigned.has(v.part.id)) return;
      if (shared) {
        out.set(k, vi === 0 ? { number: phrase.verse } : null);
      } else {
        out.set(k, staff.voices.length > 1 ? { number: vi * maxVerse + phrase.verse, name: v.part.name } : { number: phrase.verse });
      }
    });
  }
  return out;
}

function lyricXml(ps: PlacedSyllable, line: LyricLine): string {
  const kids: string[] = [];
  if (ps.text !== null) {
    kids.push(el('syllabic', ps.syllabic ?? 'single'), el('text', ps.text));
    if (ps.extend === 'start') kids.push(empty('extend', { type: 'start' }));
  } else if (ps.extend) {
    kids.push(empty('extend', { type: ps.extend }));
  } else return '';
  return node('lyric', kids, { number: line.number, name: line.name, placement: 'below' });
}

// ---------------------------------------------------------------------------
// Score

const CLEF_XML: Record<Clef, string[]> = {
  treble: [el('sign', 'G'), el('line', 2)],
  treble8vb: [el('sign', 'G'), el('line', 2), el('clef-octave-change', -1)],
  bass: [el('sign', 'F'), el('line', 4)],
  bass8va: [el('sign', 'F'), el('line', 4), el('clef-octave-change', 1)],
  alto: [el('sign', 'C'), el('line', 3)],
};

function gcd(a: number, b: number): number {
  while (b) [a, b] = [b, a % b];
  return Math.abs(a);
}

function writeScore(
  song: Song,
  a: SongAnalysis,
  placement: LyricPlacement,
  staves: StaffDef[],
  opts: typeof DEFAULTS & MusicXmlOptions,
  partSheetName?: string,
): { xml: string; noteIds?: Record<string, string> } {
  const noteIds: Record<string, string> | undefined = opts.noteIds ? {} : undefined;
  const idFor = (ev: Ev): string | undefined => {
    if (!noteIds || !ev.note) return undefined;
    const id = `hbn-${Object.keys(noteIds).length + 1}`;
    noteIds[id] = ev.note.id;
    return id;
  };
  const maxEnd = song.notes.reduce((m, n) => Math.max(m, n.start + n.dur), 0);
  const ms = measureList(song, maxEnd);
  const key = keyAt(song, 0);
  const verses = opts.lyrics === true ? null : opts.lyrics === false ? new Set<number>() : new Set(opts.lyrics);

  // events for every staff voice
  const events = staves.map((st) => st.voices.map((v) => voiceEvents(song, a, v.part, ms)));
  staves.forEach((_, si) => ms.forEach((m) => applyAccidentals(events[si]!.map((v) => v[m.index]!), key)));

  // divisions: gcd of every tick value used
  let g = PPQ;
  for (const st of events) for (const v of st) for (const mevs of v) for (const e of mevs) g = gcd(gcd(g, e.start), e.dur);
  for (const m of ms) g = gcd(gcd(g, m.start), m.length);
  for (const s of a.spans) g = gcd(g, s.start);
  const div = (t: Tick): number => t / g;

  const page = opts.page ?? DEFAULTS.page;
  const mm = 7 * (page.scale ?? 1);
  const [wMm, hMm] = page.size === 'a4' ? [210, 297] : [215.9, 279.4];
  const tenths = (x: number): number => Math.round((x / mm) * 40 * 100) / 100;
  const pageW = tenths(wMm);
  const pageH = tenths(hMm);
  const margin = 80;

  const head: string[] = [];
  if (opts.titleBlock) {
    head.push(node('work', [el('work-title', song.title)]));
    if (partSheetName) head.push(el('movement-title', `${song.title} — ${partSheetName}`));
  }
  const creators: string[] = [];
  if (song.composer) creators.push(el('creator', song.composer, { type: 'composer' }));
  if (song.arranger) creators.push(el('creator', song.arranger, { type: 'arranger' }));
  const date = opts.encodingDate ?? new Date().toISOString().slice(0, 10);
  head.push(
    node('identification', [
      ...creators,
      node('encoding', [el('software', opts.software ?? DEFAULTS.software), el('encoding-date', date)]),
    ]),
  );
  head.push(
    node('defaults', [
      node('scaling', [el('millimeters', mm), el('tenths', 40)]),
      node('page-layout', [
        el('page-height', pageH),
        el('page-width', pageW),
        node(
          'page-margins',
          [el('left-margin', margin), el('right-margin', margin), el('top-margin', margin), el('bottom-margin', margin)],
          { type: 'both' },
        ),
      ]),
    ]),
  );
  if (opts.titleBlock) {
    const credit = (type: string, text: string, x: number, y: number, justify: string, size: number, valign = 'top'): string =>
      node('credit', [
        el('credit-type', type),
        el('credit-words', text, {
          'default-x': x,
          'default-y': y,
          justify,
          valign,
          'font-size': size,
        }),
      ], { page: 1 });
    head.push(credit('title', song.title, pageW / 2, pageH - margin, 'center', 22));
    // For readers that place credits by default-y: a 22 pt title is ≈44 tenths
    // tall, so the subtitle starts 70 tenths (≈12 mm at 100%) below the title's
    // top, and the composer / arranger / part-name lines below the subtitle.
    // (MuseScore 4 uses default-y only to tell header from footer and lays
    // title and subtitle out with its own text styles: importmusicxmlpass1.cpp,
    // addCreditWords, v4.6.5.)
    if (song.subtitle) head.push(credit('subtitle', song.subtitle, pageW / 2, pageH - margin - 70, 'center', 14));
    if (song.composer) head.push(credit('composer', song.composer, pageW - margin, pageH - margin - 115, 'right', 10, 'bottom'));
    if (song.arranger) head.push(credit('arranger', `arr. ${song.arranger}`, pageW - margin, pageH - margin - 135, 'right', 10, 'bottom'));
    if (partSheetName) head.push(credit('part name', partSheetName, margin, pageH - margin - 115, 'left', 12, 'bottom'));
  }

  // part list
  const partList: string[] = [];
  if (staves.length > 1) {
    partList.push(
      node('part-group', [el('group-symbol', 'bracket'), el('group-barline', 'no')], { type: 'start', number: 1 }),
    );
  }
  for (const st of staves) {
    partList.push(
      node(
        'score-part',
        [
          el('part-name', st.name),
          el('part-abbreviation', st.abbrev),
          node('score-instrument', [el('instrument-name', 'Voice')], { id: `${st.xmlId}-I1` }),
          node('midi-instrument', [el('midi-channel', 1), el('midi-program', 54)], { id: `${st.xmlId}-I1` }),
        ],
        { id: st.xmlId },
      ),
    );
  }
  if (staves.length > 1) partList.push(empty('part-group', { type: 'stop', number: 1 }));

  // parts
  const partsXml = staves.map((st, si) => {
    const lines = lyricLines(song, st, placement);
    const measuresXml = ms.map((m) => {
      const kids: string[] = [];
      if (m.index === 0) {
        kids.push(
          node('attributes', [
            el('divisions', PPQ / g),
            node('key', [el('fifths', key.fifths), el('mode', key.mode)]),
            node('time', [el('beats', m.meter.beats), el('beat-type', m.meter.beatUnit)]),
            node('clef', CLEF_XML[st.clef]),
          ]),
        );
        if (si === 0) {
          kids.push(
            node(
              'direction',
              [
                node('direction-type', [
                  node('metronome', [el('beat-unit', 'quarter'), el('per-minute', song.tempoBpm)], { parentheses: 'no' }),
                ]),
                empty('sound', { tempo: song.tempoBpm }),
              ],
              { placement: 'above' },
            ),
          );
        }
      }
      st.voices.forEach((v, vi) => {
        if (vi > 0) kids.push(node('backup', [el('duration', div(m.length))]));
        const evs = events[si]![vi]![m.index]!;
        // chord symbols ride on the top staff's first voice
        const harmonies: Array<{ at: Tick; idx: number }> = [];
        if (opts.chordSymbols && si === 0 && vi === 0) {
          a.spans.forEach((s, idx) => {
            if (s.start >= m.start && s.start < m.start + m.length && s.reading) harmonies.push({ at: s.start, idx });
          });
        }
        for (const ev of evs) {
          for (const h of harmonies) {
            if (h.at >= ev.start && h.at < ev.start + ev.dur) {
              const hx = harmonyXml(a, h.idx, h.at - ev.start, div, opts.hiddenDegrees ?? 'keep');
              if (hx) kids.push(hx);
            }
          }
          kids.push(noteXml(ev, v, div, lines, vi, placement, verses, idFor(ev)));
        }
      });
      if (m.index === ms.length - 1) {
        kids.push(node('barline', [el('bar-style', 'light-heavy')], { location: 'right' }));
      }
      const mAttrs: Record<string, string | number | undefined> = { number: m.number };
      if (m.isPickup) mAttrs['implicit'] = 'yes';
      return node('measure', kids, mAttrs);
    });
    return node('part', measuresXml, { id: st.xmlId });
  });

  const body = node('score-partwise', [...head, node('part-list', partList), ...partsXml], { version: '4.0' });
  const xml = pretty(
    '<?xml version="1.0" encoding="UTF-8" standalone="no"?>' +
      '<!DOCTYPE score-partwise PUBLIC "-//Recordare//DTD MusicXML 4.0 Partwise//EN" "http://www.musicxml.org/dtds/partwise.dtd">' +
      body,
  );
  return noteIds ? { xml, noteIds } : { xml };
}

function noteXml(
  ev: Ev,
  v: VoiceDef,
  div: (t: Tick) => number,
  lines: Map<string, LyricLine | null>,
  vi: number,
  placement: LyricPlacement,
  verses: Set<number> | null,
  id?: string,
): string {
  const kids: string[] = [];
  if (ev.measureRest) {
    kids.push(empty('rest', { measure: 'yes' }), el('duration', div(ev.dur)), el('voice', v.voice));
    return node('note', kids);
  }
  if (ev.pitch) {
    const p = ev.pitch;
    kids.push(node('pitch', [el('step', p.step), ...(p.alter ? [el('alter', p.alter)] : []), el('octave', p.octave)]));
  } else kids.push(empty('rest'));
  kids.push(el('duration', div(ev.dur)));
  if (ev.tieStop) kids.push(empty('tie', { type: 'stop' }));
  if (ev.tieStart) kids.push(empty('tie', { type: 'start' }));
  kids.push(el('voice', v.voice), el('type', ev.type!));
  for (let i = 0; i < (ev.dots ?? 0); i++) kids.push(empty('dot'));
  if (ev.accidental) kids.push(el('accidental', ev.accidental));
  if (ev.note && v.stem) kids.push(el('stem', v.stem));
  (ev.beams ?? []).forEach((b, i) => b && kids.push(el('beam', b, { number: i + 1 })));
  if (ev.tieStop || ev.tieStart) {
    kids.push(
      node('notations', [
        ...(ev.tieStop ? [empty('tied', { type: 'stop' })] : []),
        ...(ev.tieStart ? [empty('tied', { type: 'start' })] : []),
      ]),
    );
  }
  if (ev.note && ev.first) {
    for (const ps of placement.byNote.get(ev.note.id) ?? []) {
      if (verses && !verses.has(ps.verse)) continue;
      const line = lines.get(`${vi}|${ps.phraseId}`);
      if (!line) continue;
      const x = lyricXml(ps, line);
      if (x) kids.push(x);
    }
  }
  return node('note', kids, id ? { id } : undefined);
}

export { esc };
