import { describe, expect, it } from 'vitest';
import { analyzeSong } from '../src/engine/analysis';
import { rankAt, slotFrom, suggestionPositions, suggestionSlots } from '../src/engine/suggest';
import { placeSuggestion } from '../src/state/actions';
import { createEditorStore, setUi } from '../src/state/store';
import { BEAT, buildSong, type NoteDef } from './helpers';

/** 4 parts top → bottom: P0 melody, P1, P2, P3 bass. */
const RANGES: Array<[number, number]> = [
  [60, 79],
  [55, 72],
  [48, 67],
  [40, 60],
];

function song4(notes: NoteDef[], spans: Array<{ at: number; beats: number; chord?: string }>) {
  const song = buildSong({ nParts: 4, notes, spans });
  song.parts.forEach((p, i) => {
    p.rangeLow = RANGES[i]![0];
    p.rangeHigh = RANGES[i]![1];
  });
  return song;
}

const midis = (a: ReturnType<typeof rankAt>) => a.map((s) => s.midi);

describe('suggestion positions (§4.5)', () => {
  it('uses the other parts’ onsets, and beats where no other part sounds', () => {
    const song = song4(
      [
        { part: 0, pitch: 'E5', at: 0, beats: 1.5 },
        { part: 0, pitch: 'D5', at: 1.5, beats: 0.5 },
        { part: 0, pitch: 'C5', at: 2, beats: 1 },
        // beat 3 silent in every other part → a beat position
        { part: 3, pitch: 'C3', at: 0, beats: 2 },
      ],
      [{ at: 0, beats: 4, chord: 'C' }],
    );
    const a = analyzeSong(song);
    expect(suggestionPositions(a, 'P2', 0, 4 * BEAT).map((t) => t / BEAT)).toEqual([0, 1.5, 2, 3]);
    // the melody's own onsets don't count for the melody
    expect(suggestionPositions(a, 'P0', 0, 4 * BEAT).map((t) => t / BEAT)).toEqual([0, 2, 3]);
  });
});

describe('ranking', () => {
  it('bottom part under a declared chord: the chord’s bass note first', () => {
    const song = song4([{ part: 0, pitch: 'C5', at: 0, beats: 1 }], [{ at: 0, beats: 4, chord: 'C/E' }]);
    const r = rankAt(analyzeSong(song), 'P3', 0);
    expect(r[0]).toMatchObject({ midi: 52, bass: true, rank: 1 }); // E3, nearest E to the range middle (50)
  });

  it('missing chord tones first, then the smallest move, then the rest', () => {
    const song = song4(
      [
        { part: 0, pitch: 'E5', at: 0, beats: 1 },
        { part: 3, pitch: 'C3', at: 0, beats: 1 },
      ],
      [{ at: 0, beats: 4, chord: 'C' }],
    );
    const r = rankAt(analyzeSong(song), 'P2', 0);
    // tenor 48–67, no previous note → reference = middle 58. G is the only missing tone.
    expect(midis(r)).toEqual([55, 67, 60]); // G3 (missing, move 3), G4 (missing, move 9), C4 (move 2)
    expect(r.map((s) => s.missing)).toEqual([true, true, false]);
  });

  it('measures the move from the part’s previous note', () => {
    const song = song4(
      [
        { part: 0, pitch: 'F5', at: 0, beats: 4 },
        { part: 3, pitch: 'F3', at: 0, beats: 4 },
        { part: 2, pitch: 'A4', at: 0, beats: 4 }, // previous tenor note: A4 (69), above the 67 top
        { part: 0, pitch: 'E5', at: 4, beats: 4 },
        { part: 3, pitch: 'C3', at: 4, beats: 4 },
      ],
      [
        { at: 0, beats: 4, chord: 'F' },
        { at: 4, beats: 4, chord: 'C' },
      ],
    );
    const r = rankAt(analyzeSong(song), 'P2', 4 * BEAT);
    expect(r[0]!.midi).toBe(67); // G4: missing, move 2 (G3 is a move of 14)
  });

  it('offers only pitches inside the part’s range (rule 3 as a filter)', () => {
    const song = buildSong({
      nParts: 2,
      notes: [{ part: 0, pitch: 'C4', at: 0, beats: 1 }],
      spans: [
        { at: 0, beats: 4, chord: 'C' },
        { at: 4, beats: 4, chord: 'Bb' },
      ],
    });
    song.parts[0]!.rangeLow = 60;
    song.parts[0]!.rangeHigh = 72;
    const a = analyzeSong(song);
    // from C4 (60): Bb3 (58) would be a move of 2 too, but it is below the range
    expect(midis(rankAt(a, 'P0', 4 * BEAT))).toEqual([62, 65, 70]);
    const all = rankAt(a, 'P0', 4 * BEAT, 100);
    expect(Math.min(...midis(all))).toBeGreaterThanOrEqual(60);
    expect(Math.max(...midis(all))).toBeLessThanOrEqual(72);
  });

  it('two parts: no bass rule, the lower part ranks by missing tones', () => {
    const song = buildSong({
      nParts: 2,
      notes: [
        { part: 1, pitch: 'C5', at: 0, beats: 4 },
        { part: 0, pitch: 'A5', at: 4, beats: 4 },
      ],
      spans: [
        { at: 0, beats: 4, chord: 'C' },
        { at: 4, beats: 4, chord: 'F' },
      ],
    });
    // P1 range 55–79, previous note C5: C is missing and a move of 0, F4/F5 a move of 7/5
    const r = rankAt(analyzeSong(song), 'P1', 4 * BEAT);
    expect(midis(r)).toEqual([72, 77, 65]);
    expect(r.every((x) => !x.bass)).toBe(true);
  });

  it('nothing without a chord', () => {
    const song = song4([], [{ at: 0, beats: 4, chord: 'C' }, { at: 4, beats: 4 }]);
    expect(rankAt(analyzeSong(song), 'P1', 4 * BEAT)).toEqual([]);
  });
});

describe('slots', () => {
  const song = () =>
    song4(
      [
        { part: 0, pitch: 'E5', at: 0, beats: 2 },
        { part: 0, pitch: 'D5', at: 2, beats: 2 },
        { part: 0, pitch: 'C5', at: 4, beats: 4 },
        { part: 2, pitch: 'G3', at: 2, beats: 2 }, // tenor already has beat 2
      ],
      [
        { at: 0, beats: 4, chord: 'C' },
        { at: 4, beats: 4, chord: 'C' },
      ],
    );

  it('skip positions the part already fills, and end at the next position or note', () => {
    const slots = suggestionSlots(analyzeSong(song()), 'P2', 0, 8 * BEAT);
    expect(slots.map((s) => [s.tick / BEAT, s.end / BEAT])).toEqual([
      [0, 2],
      [4, 8],
    ]);
  });

  it('slotFrom finds the slot containing the cursor, else the next one', () => {
    const a = analyzeSong(song());
    expect(slotFrom(a, 'P2', BEAT)?.tick).toBe(0);
    expect(slotFrom(a, 'P2', 2 * BEAT)?.tick).toBe(4 * BEAT);
    expect(slotFrom(a, 'P2', 8 * BEAT)).toBeUndefined();
  });
});

describe('placing from the keyboard (number keys 1–3)', () => {
  it('sketches a 4-part C – F – G – C cadence with keys only', () => {
    const notes: NoteDef[] = [
      { part: 0, pitch: 'E5', at: 0, beats: 4 },
      { part: 0, pitch: 'F5', at: 4, beats: 4 },
      { part: 0, pitch: 'D5', at: 8, beats: 4 },
      { part: 0, pitch: 'C5', at: 12, beats: 4 },
    ];
    const song = song4(notes, [
      { at: 0, beats: 4, chord: 'C' },
      { at: 4, beats: 4, chord: 'F' },
      { at: 8, beats: 4, chord: 'G' },
      { at: 12, beats: 4, chord: 'C' },
    ]);
    const store = createEditorStore(song);
    for (const part of ['P3', 'P2', 'P1']) {
      setUi(store, { activePartId: part, cursor: { tick: 0, midi: 60 }, selectedNoteId: null });
      for (let i = 0; i < 4; i++) expect(placeSuggestion(store, 1)).toBeTypeOf('number');
      expect(placeSuggestion(store, 1)).toBe(false); // nothing left
    }
    const s = store.getState();
    const byBar = [0, 4, 8, 12].map((b) =>
      s.song.notes
        .filter((n) => n.start === b * BEAT)
        .map((n) => n.midi % 12)
        .sort((x, y) => x - y),
    );
    // every chord complete: C E G / F A C / G B D / C E G
    expect(byBar.map((pcs) => [...new Set(pcs)])).toEqual([
      [0, 4, 7],
      [0, 5, 9],
      [2, 7, 11],
      [0, 4, 7],
    ]);
    // bass on the roots, every note a whole measure, one undo step per key press
    expect(s.song.notes.filter((n) => n.partId === 'P3').map((n) => n.midi % 12)).toEqual([0, 5, 7, 0]);
    expect(s.song.notes.every((n) => n.dur === 4 * BEAT)).toBe(true);
    expect(s.past.length).toBe(12);
  });
});
