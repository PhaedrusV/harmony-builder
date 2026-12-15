/** New songs from a preset, with one chord span per measure (§4.3). */
import { measures } from '../engine/meter';
import { createSong, makeChordSpan, makeId } from './factory';
import { getPreset, partsFromPreset, type Preset } from './presets';
import type { Mode, Song } from './types';
import { PPQ } from './types';

export interface NewSongOptions {
  title?: string;
  preset?: Pick<Preset, 'parts'>;
  tonicSpelling?: string;
  tonicPc?: number;
  mode?: Mode;
  beats?: number;
  beatUnit?: number;
  pickupTicks?: number;
  bars?: number;
  tempoBpm?: number;
}

export function newSong(o: NewSongOptions = {}): Song {
  const beats = o.beats ?? 4;
  const beatUnit = o.beatUnit ?? 4;
  const pickupTicks = o.pickupTicks ?? 0;
  const bars = Math.max(1, o.bars ?? 8);
  const full = (beats * 4 * PPQ) / beatUnit;
  const song = createSong({
    title: o.title ?? 'Untitled',
    keySpans: [{ start: 0, tonicPc: o.tonicPc ?? 0, tonicSpelling: o.tonicSpelling ?? 'C', mode: o.mode ?? 'major' }],
    meterSpans: [{ start: 0, beats, beatUnit }],
    pickupTicks,
    lengthTicks: pickupTicks + bars * full,
    tempoBpm: o.tempoBpm ?? 96,
  });
  song.parts = partsFromPreset(o.preset ?? getPreset('generic')!, makeId);
  song.chordSpans = measures(song).map((m) => makeChordSpan(m.start, m.start + m.length));
  return song;
}
