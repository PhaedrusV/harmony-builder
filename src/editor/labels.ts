/** Human-readable positions for ranges ("m. 3, beat 2", "end of m. 10"). */
import { beatUnitTicks, measureAt, type Measure } from '../engine/meter';
import type { Tick } from '../model/types';

/**
 * A position as a measure and beat. An `end` that falls on a barline reads as
 * the end of the measure before it, so a range over m. 3–10 says "end of m. 10",
 * not "m. 11".
 */
export function positionLabel(ms: Measure[], t: Tick, end = false): string {
  if (!ms.length) return '';
  const m = measureAt(ms, t);
  if (end && t === m.start && m.index > 0) return `end of m. ${ms[m.index - 1]!.number}`;
  const beat = 1 + (t - m.start + m.phase) / beatUnitTicks(m.meter);
  return `m. ${m.number}${beat === 1 ? '' : `, beat ${Number(beat.toFixed(2))}`}`;
}
