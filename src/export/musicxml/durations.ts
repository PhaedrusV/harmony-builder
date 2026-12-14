/**
 * Notatable durations and metric splitting for export.
 *
 * Rule for a note/rest segment inside one measure:
 *  - keep it whole if its length is a notatable value (plain, dotted or
 *    double-dotted) and it does not cross a beat-level boundary that is
 *    metrically STRONGER than the position it starts on (so a half on beat 2
 *    of 4/4 is split at beat 3, but a half on beat 2 of 3/4 is not; a quarter
 *    on an off-beat is split at the next beat);
 *  - otherwise split at the strongest boundary inside it and recurse.
 * Inside a single beat any notatable value is allowed (16th–8th–16th).
 */
import type { Tick } from '../../model/types';
import { PPQ } from '../../model/types';
import { weightInMeasure, type Measure } from '../../engine/meter';

const BASES: Array<[Tick, string]> = [
  [PPQ * 4, 'whole'],
  [PPQ * 2, 'half'],
  [PPQ, 'quarter'],
  [PPQ / 2, 'eighth'],
  [PPQ / 4, '16th'],
  [PPQ / 8, '32nd'],
  [PPQ / 16, '64th'],
];

export interface NoteValue {
  type: string;
  dots: number;
}

export function notatable(dur: Tick): NoteValue | null {
  for (const [ticks, type] of BASES) {
    if (dur === ticks) return { type, dots: 0 };
    if (dur === ticks * 1.5) return { type, dots: 1 };
    if (dur === ticks * 1.75) return { type, dots: 2 };
  }
  return null;
}

const GRID = PPQ / 16; // 64th-note grid for boundary search

/** Split a segment [off, off+dur) (offset within measure m) into notatable pieces. */
export function splitMetric(m: Measure, off: Tick, dur: Tick): Array<{ off: Tick; dur: Tick }> {
  if (dur <= 0) return [];
  const pos = off + m.phase;
  const startW = weightInMeasure(m, pos);
  let bestB = -1;
  let bestW = -Infinity;
  let crosses = false;
  const first = Math.floor(pos / GRID) * GRID + GRID;
  for (let b = first; b < pos + dur; b += GRID) {
    const w = weightInMeasure(m, b);
    if (w >= 1 && w > startW) crosses = true;
    if (w > bestW) {
      bestW = w;
      bestB = b;
    }
  }
  if (notatable(dur) && !crosses) return [{ off, dur }];
  if (bestB < 0) {
    // no grid point inside: peel off the largest notatable value
    const v = BASES.map(([t]) => t).find((t) => t <= dur) ?? dur;
    return v === dur ? [{ off, dur }] : [{ off, dur: v }, ...splitMetric(m, off + v, dur - v)];
  }
  const cut = bestB - m.phase;
  return [...splitMetric(m, off, cut - off), ...splitMetric(m, cut, off + dur - cut)];
}
