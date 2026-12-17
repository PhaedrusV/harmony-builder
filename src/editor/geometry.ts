/**
 * Grid geometry: lanes (pitch rows and collapsed chromatic slots) top to
 * bottom, and ticks ↔ pixels. Shared by drawing and hit-testing.
 */
import { measures, type Measure } from '../engine/meter';
import { gridLanes, rowVisibility, visibleRange, type GridLane, type PitchRange, type RowVisibility } from '../engine/rows';
import type { Song, Tick } from '../model/types';
import { PPQ } from '../model/types';

/** Touch-first device (iPad): controls and canvas targets get 44 px (§11). */
export const COARSE = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
/** Row-label column; wide enough on touch for two 44 px octave buttons side by side. */
export const LABEL_W = COARSE ? 92 : 64;
export const LANE_H = 50;
export const SLOT_H = 8;

export interface Geometry {
  lanes: GridLane[];
  laneTop: number[];
  laneH: number[];
  height: number;
  /** Lane index of each visible pitch row. */
  laneOfMidi: Map<number, number>;
  pxPerTick: number;
  /** Song length plus one empty measure for entry past the end. */
  contentTicks: Tick;
  width: number;
  songEnd: Tick;
  measures: Measure[];
  range: PitchRange;
  vis: RowVisibility;
  rowH: number;
}

export function buildGeometry(song: Song, activePartId: string, rowH: number, pxPerBeat: number, freeze?: PitchRange): Geometry {
  const vis = rowVisibility(song);
  let range = visibleRange(song, activePartId);
  if (freeze) range = { low: Math.min(range.low, freeze.low), high: Math.max(range.high, freeze.high) };
  const lanes = gridLanes(vis, range, !!song.view?.showAllChromatic);
  const laneTop: number[] = [];
  const laneH: number[] = [];
  const laneOfMidi = new Map<number, number>();
  let y = 0;
  lanes.forEach((l, i) => {
    laneTop.push(y);
    const h = l.kind === 'row' ? rowH : SLOT_H;
    laneH.push(h);
    if (l.kind === 'row') laneOfMidi.set(l.midi, i);
    y += h;
  });
  const ms = measures(song, song.lengthTicks);
  const last = ms.at(-1);
  const full = last ? last.fullLength : 4 * PPQ;
  const contentTicks = song.lengthTicks + full;
  const msAll = measures(song, contentTicks);
  const pxPerTick = pxPerBeat / PPQ;
  return {
    lanes,
    laneTop,
    laneH,
    height: y,
    laneOfMidi,
    pxPerTick,
    contentTicks,
    width: Math.ceil(contentTicks * pxPerTick),
    songEnd: song.lengthTicks,
    measures: msAll,
    range,
    vis,
    rowH,
  };
}

/** Lane index at content y, or −1. */
export function laneAtY(g: Geometry, y: number): number {
  if (y < 0 || y >= g.height) return -1;
  let lo = 0;
  let hi = g.lanes.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (g.laneTop[mid]! <= y) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

/** Nearest pitch row (skipping slots) at content y, clamped to the grid. */
export function rowMidiAtY(g: Geometry, y: number): number | undefined {
  const i = laneAtY(g, Math.max(0, Math.min(g.height - 1, y)));
  const lane = g.lanes[i];
  if (!lane) return undefined;
  if (lane.kind === 'row') return lane.midi;
  // a slot: pick the row above or below by which half was hit
  const mid = g.laneTop[i]! + g.laneH[i]! / 2;
  const other = g.lanes[y < mid ? i - 1 : i + 1] ?? g.lanes[y < mid ? i + 1 : i - 1];
  return other?.kind === 'row' ? other.midi : undefined;
}

export const xOf = (g: Geometry, t: Tick): number => t * g.pxPerTick;
export const tickAt = (g: Geometry, x: number): Tick => x / g.pxPerTick;
export const rowTop = (g: Geometry, midi: number): number | undefined => {
  const i = g.laneOfMidi.get(midi);
  return i === undefined ? undefined : g.laneTop[i];
};
