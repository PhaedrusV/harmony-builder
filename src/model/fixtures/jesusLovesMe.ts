import { addLine, createSong, makeChordSpan, makePart } from '../factory';
import type { Song } from '../types';
import { PPQ } from '../types';

/**
 * §13 fixture: "Jesus Loves Me" opening (William B. Bradbury, 1862; public domain).
 *
 * Melody pitches checked against Hymnary.org's tune incipit for JESUS LOVES ME
 * (Bradbury): 53323 55661 66555 — i.e. sol mi mi re mi sol sol | la la do la la
 * sol sol | (sol…), which matches the spec's line. The incipit does not encode
 * rhythm; the quarter/half rhythm below is the spec's.
 *
 * Key C, 4/4, no pickup.
 */
export function jesusLovesMe(): Song {
  const M = PPQ * 4; // one measure of 4/4
  const melody = makePart({
    id: 'melody',
    name: 'Melody',
    abbrev: 'Mel.',
    order: 0,
    isMelody: true,
    color: '#1f1f1f',
    clef: 'treble',
    rangeLow: 60,
    rangeHigh: 79,
  });
  const h1 = makePart({
    id: 'h1',
    name: 'Harmony 1',
    abbrev: 'H1',
    order: 1,
    color: '#2563eb',
    clef: 'treble',
    rangeLow: 57,
    rangeHigh: 76,
  });
  const song = createSong({
    id: 'fixture-jlm',
    title: 'Jesus Loves Me',
    composer: 'William B. Bradbury',
    tempoBpm: 96,
    lengthTicks: 4 * M,
    parts: [melody, h1],
  });

  addLine(song, 'melody', 0, 'G4 E4 E4 D4 | E4 G4 G4h | A4 A4 C5 A4 | A4 G4 G4h');
  addLine(song, 'h1', 0, 'C4 G4 G4 E4 | G4 C5 C5h');

  song.chordSpans = [
    makeChordSpan(0, 2 * M, { rootPc: 0, rootSpelling: 'C', template: 'maj' }),
    makeChordSpan(2 * M, 3 * M + PPQ, { rootPc: 5, rootSpelling: 'F', template: 'maj' }),
    makeChordSpan(3 * M + PPQ, 4 * M, { rootPc: 0, rootSpelling: 'C', template: 'maj' }),
  ];

  song.lyricPhrases = [
    { id: 'lp1', start: 0, end: 2 * M, text: 'Je-sus loves me this I know', partIds: ['melody', 'h1'], verse: 1 },
    { id: 'lp2', start: 2 * M, end: 4 * M, text: 'for the Bi-ble tells me so', partIds: ['melody'], verse: 1 },
  ];
  return song;
}
