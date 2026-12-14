/**
 * Measures, beats and metric weight.
 *
 * Metric weights (within a measure):
 *    3  downbeat
 *    2  secondary strong beat (mid-bar of 4-beat / 12/8-type meters)
 *    1  other beats
 *    0  first subdivision of a beat (8th off-beat in 4/4; each 8th in 6/8)
 *   −1, −2 … finer subdivisions
 */
import type { MeterSpan, Song, Tick } from '../model/types';
import { PPQ } from '../model/types';

export interface Measure {
  index: number;
  /** Printed number: pickup = 0, then 1, 2, … */
  number: number;
  start: Tick;
  length: Tick;
  meter: MeterSpan;
  /** Ticks per beat-group boundary, relative to a FULL measure (cumulative). */
  beatStarts: Tick[];
  /** Full-measure length (= length except for the pickup). */
  fullLength: Tick;
  /** Offset to add to (tick − start) to get a position within a full measure (pickup aligns right). */
  phase: Tick;
  isPickup: boolean;
}

export function beatUnitTicks(m: MeterSpan): Tick {
  return (PPQ * 4) / m.beatUnit;
}

export function measureTicks(m: MeterSpan): Tick {
  return m.beats * beatUnitTicks(m);
}

/** Beat grouping in beat units: 4/4 → [1,1,1,1]; 6/8 → [3,3]; 7/8 → [2,2,3]. */
export function grouping(m: MeterSpan): number[] {
  if (m.grouping && m.grouping.length) return m.grouping;
  if (m.beatUnit >= 8 && m.beats % 3 === 0 && m.beats > 3) return Array(m.beats / 3).fill(3);
  if (m.beatUnit >= 8 && (m.beats === 5 || m.beats === 7)) return m.beats === 5 ? [3, 2] : [2, 2, 3];
  return Array(m.beats).fill(1);
}

function beatStartsOf(m: MeterSpan): Tick[] {
  const u = beatUnitTicks(m);
  const starts: Tick[] = [];
  let t = 0;
  for (const g of grouping(m)) {
    starts.push(t);
    t += g * u;
  }
  return starts;
}

const cache = new WeakMap<Song['meterSpans'], Map<string, Measure[]>>();

/** All measures covering [0, max(lengthTicks, untilTick)). */
export function measures(song: Pick<Song, 'meterSpans' | 'pickupTicks' | 'lengthTicks'>, untilTick = 0): Measure[] {
  const end = Math.max(song.lengthTicks, untilTick, 1);
  const k = `${song.pickupTicks}|${end}`;
  let byKey = cache.get(song.meterSpans);
  if (!byKey) {
    byKey = new Map();
    cache.set(song.meterSpans, byKey);
  }
  const hit = byKey.get(k);
  if (hit) return hit;

  const spans = [...song.meterSpans].sort((a, b) => a.start - b.start);
  if (!spans.length) spans.push({ start: 0, beats: 4, beatUnit: 4 });
  const meterAt = (t: Tick): MeterSpan => {
    let cur = spans[0]!;
    for (const s of spans) if (s.start <= t) cur = s;
    return cur;
  };
  const out: Measure[] = [];
  let t = 0;
  let number = 1;
  if (song.pickupTicks > 0) {
    const m = meterAt(0);
    const full = measureTicks(m);
    out.push({
      index: 0,
      number: 0,
      start: 0,
      length: song.pickupTicks,
      meter: m,
      beatStarts: beatStartsOf(m),
      fullLength: full,
      phase: full - song.pickupTicks,
      isPickup: true,
    });
    t = song.pickupTicks;
  }
  while (t < end) {
    const m = meterAt(t);
    const len = measureTicks(m);
    out.push({
      index: out.length,
      number: number++,
      start: t,
      length: len,
      meter: m,
      beatStarts: beatStartsOf(m),
      fullLength: len,
      phase: 0,
      isPickup: false,
    });
    t += len;
  }
  byKey.set(k, out);
  return out;
}

export function measureAt(ms: Measure[], tick: Tick): Measure {
  let lo = 0;
  let hi = ms.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (ms[mid]!.start <= tick) lo = mid;
    else hi = mid - 1;
  }
  return ms[lo]!;
}

/** Metric weight of a position given as an offset within a FULL measure. */
export function weightInMeasure(m: Measure, pos: Tick): number {
  if (pos === 0) return 3;
  const starts = m.beatStarts;
  const gi = starts.indexOf(pos);
  if (gi >= 0) {
    const nGroups = starts.length;
    return nGroups >= 4 && nGroups % 2 === 0 && gi === nGroups / 2 ? 2 : 1;
  }
  // inside a beat group
  let g = 0;
  for (let i = 0; i < starts.length; i++) if (starts[i]! <= pos) g = i;
  const local = pos - starts[g]!;
  const unit = beatUnitTicks(m.meter);
  const groupLen = (grouping(m.meter)[g] ?? 1) * unit;
  if (groupLen > unit) {
    // compound / additive group: beat units are level 0
    if (local % unit === 0) return 0;
    return subLevel(local % unit, unit) - 1;
  }
  return subLevel(local, groupLen);
}

/** 0 for the half of `len`, −1 for quarters, −2 for eighths … */
function subLevel(local: Tick, len: Tick): number {
  let level = 0;
  let div = len / 2;
  while (div >= 1) {
    if (local % div === 0) return level;
    div /= 2;
    level--;
  }
  return level;
}

export function metricWeight(ms: Measure[], tick: Tick): number {
  const m = measureAt(ms, tick);
  return weightInMeasure(m, tick - m.start + m.phase);
}

/** Length of the beat (beat group) containing `tick`. */
export function beatLengthAt(ms: Measure[], tick: Tick): Tick {
  const m = measureAt(ms, tick);
  const pos = tick - m.start + m.phase;
  const starts = m.beatStarts;
  let g = 0;
  for (let i = 0; i < starts.length; i++) if (starts[i]! <= pos) g = i;
  return (grouping(m.meter)[g] ?? 1) * beatUnitTicks(m.meter);
}

/** Strong beats are the downbeat and the secondary strong beat (weight ≥ 2). */
export const STRONG_WEIGHT = 2;
