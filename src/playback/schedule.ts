/**
 * Playback schedule (§8), pure: what sounds when, at what level. The audio
 * engine (src/audio) only turns these lists into sound, so everything here is
 * unit-tested without a browser. Playback is scheduled from the model, never
 * from the notation.
 */
import { measures } from '../engine/meter';
import { soundingAt } from '../engine/noteIndex';
import type { SongAnalysis, SpanAnalysis } from '../engine/analysis';
import { getTemplate } from '../engine/templates';
import type { Id, Note, PlaybackMix, Song, Tick } from '../model/types';
import { PPQ } from '../model/types';

export type { PlaybackMix };

export const DEFAULT_MIX: PlaybackMix = { muted: [], solo: [], learnPartId: null, learnLevel: 0.3, sound: 'ooh' };

/** The song's saved mix with defaults filled in and unknown part ids dropped. */
export function mixFor(song: Song): PlaybackMix {
  const saved = song.view?.playback ?? {};
  const ids = new Set(song.parts.map((p) => p.id));
  const level = typeof saved.learnLevel === 'number' && Number.isFinite(saved.learnLevel) ? saved.learnLevel : DEFAULT_MIX.learnLevel;
  return {
    muted: (saved.muted ?? []).filter((id) => ids.has(id)),
    solo: (saved.solo ?? []).filter((id) => ids.has(id)),
    learnPartId: saved.learnPartId && ids.has(saved.learnPartId) ? saved.learnPartId : null,
    learnLevel: Math.min(1, Math.max(0, level)),
    sound: saved.sound === 'synth' ? 'synth' : 'ooh',
  };
}

/**
 * Linear gain per part (0…1). Mute silences a part; any solo silences every
 * part that is not soloed; learning mode then plays its part at 1 and every
 * other audible part at the learning level.
 */
export function partGains(song: Song, mix: PlaybackMix): Map<Id, number> {
  const out = new Map<Id, number>();
  const solo = new Set(mix.solo);
  const muted = new Set(mix.muted);
  for (const p of song.parts) {
    const audible = !muted.has(p.id) && (solo.size === 0 || solo.has(p.id));
    out.set(p.id, !audible ? 0 : mix.learnPartId === null || mix.learnPartId === p.id ? 1 : mix.learnLevel);
  }
  return out;
}

/** Seconds per tick at a quarter-note tempo (the model's tempo is in quarter notes, like the MusicXML marking). */
export const secondsPerTick = (bpm: number): number => 60 / (bpm * PPQ);

export interface PlayEvent {
  partId: Id;
  /** The first note of a tied chain. */
  noteId: Id;
  midi: number;
  tick: Tick;
  dur: Tick;
}

/** One event per sung note: explicit ties (§3 tieToNext) merge into one held note. */
export function soundingEvents(song: Song): PlayEvent[] {
  const byPart = new Map<Id, Note[]>();
  for (const n of song.notes) {
    let arr = byPart.get(n.partId);
    if (!arr) byPart.set(n.partId, (arr = []));
    arr.push(n);
  }
  const out: PlayEvent[] = [];
  for (const [partId, arr] of byPart) {
    arr.sort((a, b) => a.start - b.start);
    let cur: PlayEvent | null = null;
    let prev: Note | null = null;
    for (const n of arr) {
      if (cur && prev && prev.tieToNext && prev.midi === n.midi && prev.start + prev.dur === n.start) {
        cur.dur = n.start + n.dur - cur.tick;
      } else {
        cur = { partId, noteId: n.id, midi: n.midi, tick: n.start, dur: n.dur };
        out.push(cur);
      }
      prev = n;
    }
  }
  return out.sort((a, b) => a.tick - b.tick || a.midi - b.midi);
}

/**
 * Events inside [from, to): a note already sounding at `from` starts there
 * with what is left of it, and anything running past `to` is cut at `to`
 * (so a loop never leaves notes hanging into its next pass).
 */
export function windowEvents(events: readonly PlayEvent[], from: Tick, to: Tick): PlayEvent[] {
  const out: PlayEvent[] = [];
  for (const e of events) {
    const end = e.tick + e.dur;
    if (end <= from || e.tick >= to) continue;
    const s = Math.max(e.tick, from);
    out.push({ ...e, tick: s, dur: Math.min(end, to) - s });
  }
  return out;
}

/** Where playback ends: the last note's end, or the song length when it is empty. */
export function playEnd(song: Song): Tick {
  let end = 0;
  for (const n of song.notes) end = Math.max(end, n.start + n.dur);
  return end || song.lengthTicks;
}

export interface Click {
  tick: Tick;
  /** First beat of a full measure. */
  accent: boolean;
}

/**
 * Metronome clicks in [from, to): one per beat group (quarter notes in 4/4,
 * dotted quarters in 6/8), accented on each downbeat. A pickup measure
 * clicks only the beats it actually has.
 */
export function clicks(song: Song, from: Tick, to: Tick): Click[] {
  const out: Click[] = [];
  for (const m of measures(song, to)) {
    if (m.start >= to || m.start + m.length <= from) continue;
    for (const b of m.beatStarts) {
      const t = m.start + b - m.phase;
      if (t < m.start || t >= m.start + m.length || t < from || t >= to) continue;
      out.push({ tick: t, accent: !m.isPickup && t === m.start });
    }
  }
  return out;
}

/** Measure that contains `t` (the loop range when nothing is selected). */
export function measureRange(song: Song, t: Tick): [Tick, Tick] {
  const ms = measures(song, t + 1);
  const m = ms.find((x) => t >= x.start && t < x.start + x.length) ?? ms.at(-1)!;
  return [m.start, m.start + m.length];
}

/**
 * Close-position voicing of a chord "around C4" (§8, chord-label tap): the
 * tones stacked upward from the root within an octave, placed in the octave
 * whose average pitch is nearest MIDI 60. A slash bass sounds below.
 */
export function closeVoicing(rootPc: number, intervals: readonly number[], bassPc?: number): number[] {
  const rel = [...new Set(intervals.map((i) => ((i % 12) + 12) % 12))].sort((a, b) => a - b);
  let best: number[] = [];
  let bestDist = Infinity;
  for (let base = 36 + rootPc; base <= 72 + rootPc; base += 12) {
    const notes = rel.map((r) => base + r);
    const mean = notes.reduce((s, n) => s + n, 0) / notes.length;
    const d = Math.abs(mean - 60);
    if (d < bestDist - 1e-9) {
      best = notes;
      bestDist = d;
    }
  }
  if (bassPc !== undefined && bassPc !== rootPc) {
    const low = best[0]!;
    let b = low - (((low - bassPc) % 12) + 12) % 12;
    if (b === low) b -= 12;
    best = [b, ...best];
  }
  return best;
}

/** Tones a chord-label tap plays: the declared chord, else the derived reading (with its added tones). */
export function auditionTones(span: SpanAnalysis): number[] {
  const d = span.spanRef.declared;
  if (d) return closeVoicing(d.rootPc, getTemplate(d.template).intervals, d.bassPc);
  const r = span.reading;
  if (!r) return [];
  const added = r.addsPcs.map((p) => (p - r.rootPc + 12) % 12);
  return closeVoicing(r.rootPc, [...r.template.intervals, ...added], r.bassPc);
}

/**
 * What the parts actually sing in a span (§8, chord-label long-press): per
 * part, the note sounding at the span start, else its first note in the span.
 * Low to high.
 */
export function soundingInSpan(song: Song, analysis: SongAnalysis, start: Tick, end: Tick): Array<{ partId: Id; midi: number }> {
  const out: Array<{ partId: Id; midi: number }> = [];
  for (const p of song.parts) {
    let n = soundingAt(analysis.index, p.id, start);
    if (!n) n = (analysis.index.byPart.get(p.id) ?? []).find((x) => x.start >= start && x.start < end);
    if (n) out.push({ partId: p.id, midi: n.midi });
  }
  return out.sort((a, b) => a.midi - b.midi);
}
