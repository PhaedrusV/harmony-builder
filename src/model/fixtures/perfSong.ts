import { createSong, makeChordSpan, makeId, makePart } from '../factory';
import { PART_COLORS } from '../presets';
import type { DeclaredChord, Note, Song } from '../types';
import { PPQ } from '../types';

/**
 * §11 performance fixture: 8 parts × 128 measures of 4/4 in C, a declared
 * chord per measure (I–vi–IV–V), a different rhythm in each part (quarters,
 * eighths, halves, dotted figures), chord tones with passing notes, and a
 * lyric phrase per 4 measures in the top part. Deterministic (seeded PRNG).
 * Not musically precious: it exists to load the grid, the analysis and the
 * warnings the way a big real song would.
 */
export function perfSong(measures = 128, nParts = 8): Song {
  const M = 4 * PPQ;
  // ranges low → high across 8 voices (top first), roughly SSAATTBB
  const RANGES: Array<[number, number]> = [
    [62, 81],
    [60, 79],
    [57, 76],
    [55, 74],
    [52, 69],
    [48, 67],
    [43, 62],
    [40, 60],
  ];
  const parts = Array.from({ length: nParts }, (_, i) =>
    makePart({
      id: `perf${i + 1}`,
      name: `Part ${i + 1}`,
      abbrev: `P${i + 1}`,
      order: i,
      isMelody: i === 0,
      color: PART_COLORS[i % PART_COLORS.length]!,
      clef: i < nParts / 2 ? 'treble' : i < nParts - 2 ? 'treble8vb' : 'bass',
      rangeLow: RANGES[i % 8]![0],
      rangeHigh: RANGES[i % 8]![1],
    }),
  );
  const song = createSong({
    id: 'perf-8x128',
    title: `Performance check (${nParts} parts × ${measures} measures)`,
    keySpans: [{ start: 0, tonicPc: 0, tonicSpelling: 'C', mode: 'major' }],
    meterSpans: [{ start: 0, beats: 4, beatUnit: 4 }],
    tempoBpm: 100,
    lengthTicks: measures * M,
    parts,
  });
  const PROG: DeclaredChord[] = [
    { rootPc: 0, rootSpelling: 'C', template: 'maj' },
    { rootPc: 9, rootSpelling: 'A', template: 'min' },
    { rootPc: 5, rootSpelling: 'F', template: 'maj' },
    { rootPc: 7, rootSpelling: 'G', template: '7' },
  ];
  const TONES: number[][] = [
    [0, 4, 7],
    [9, 0, 4],
    [5, 9, 0],
    [7, 11, 2, 5],
  ];
  song.chordSpans = Array.from({ length: measures }, (_, m) => makeChordSpan(m * M, (m + 1) * M, PROG[m % 4]));

  let seed = 0x9e3779b9;
  const rnd = (): number => {
    // mulberry32
    seed = (seed + 0x6d2b79f5) | 0;
    let t = seed;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  // rhythms in beats, one per part (cycled)
  const RHYTHMS: number[][] = [
    [1, 1, 0.5, 0.5, 1],
    [2, 1, 1],
    [1, 1, 1, 1],
    [1.5, 0.5, 2],
    [0.5, 0.5, 0.5, 0.5, 1, 1],
    [2, 2],
    [1, 1, 2],
    [4],
  ];
  const notes: Note[] = [];
  parts.forEach((p, i) => {
    const rhythm = RHYTHMS[i % RHYTHMS.length]!;
    let prev = Math.round((p.rangeLow + p.rangeHigh) / 2);
    for (let m = 0; m < measures; m++) {
      const tones = TONES[m % 4]!;
      let t = m * M;
      for (const beats of rhythm) {
        const dur = Math.round(beats * PPQ);
        // nearest chord tone to the previous note, sometimes a step instead (passing / neighbor)
        let best = prev;
        let bd = Infinity;
        for (let x = p.rangeLow; x <= p.rangeHigh; x++) {
          if (!tones.includes(x % 12)) continue;
          const d = Math.abs(x - prev) + rnd() * 3;
          if (d < bd) {
            bd = d;
            best = x;
          }
        }
        const midi = beats <= 0.5 && rnd() < 0.4 ? Math.min(p.rangeHigh, Math.max(p.rangeLow, best + (rnd() < 0.5 ? 2 : -1))) : best;
        notes.push({ id: makeId('n'), partId: p.id, start: t, dur, midi });
        prev = midi;
        t += dur;
      }
    }
  });
  song.notes = notes;
  // lyrics: one phrase per 4 measures in the top part, one "la" per note
  const top = parts[0]!.id;
  for (let m = 0; m < measures; m += 4) {
    const n = notes.filter((x) => x.partId === top && x.start >= m * M && x.start < (m + 4) * M).length;
    song.lyricPhrases.push({ id: makeId('l'), start: m * M, end: (m + 4) * M, text: Array(n).fill('la').join(' '), partIds: [top], verse: 1 });
  }
  return song;
}
