import { addLine, createSong, makeChordSpan, makePart } from '../factory';
import type { Song } from '../types';
import { PPQ } from '../types';

/**
 * Export stress test: TTBB close score in B♭ with a one-beat pickup, ties
 * across barlines, eighth/16th beaming, chromatic voice leading (B♮, E♮, F♯),
 * a melisma, slash chords and secondary dominants. Not musically precious.
 */
export function barbershopStress(): Song {
  const M = PPQ * 4;
  const P = PPQ; // pickup
  const tenor = makePart({ id: 'ten', name: 'Tenor', abbrev: 'T', order: 0, clef: 'treble8vb', staffGroup: 'upper', color: '#d97706' });
  const lead = makePart({ id: 'lead', name: 'Lead', abbrev: 'L', order: 1, clef: 'treble8vb', staffGroup: 'upper', isMelody: true, color: '#1f1f1f' });
  const bari = makePart({ id: 'bari', name: 'Baritone', abbrev: 'Bari', order: 2, clef: 'bass', staffGroup: 'lower', color: '#059669' });
  const bass = makePart({ id: 'bass', name: 'Bass', abbrev: 'B', order: 3, clef: 'bass', staffGroup: 'lower', color: '#7c3aed' });
  const song = createSong({
    id: 'fixture-bbs',
    title: 'Stress Test Tag',
    subtitle: 'close-score export check',
    arranger: 'Harmony Builder',
    keySpans: [{ start: 0, tonicPc: 10, tonicSpelling: 'Bb', mode: 'major' }],
    tempoBpm: 72,
    pickupTicks: P,
    lengthTicks: P + 5 * M,
    parts: [tenor, lead, bari, bass],
  });
  song.settings = { ...song.settings, slashChords: true };

  // pickup: lead alone
  addLine(song, 'lead', 0, 'F3');
  // m1 Bb | m2 G7 | m3 C7 | m4 F7 | m5 Bb
  addLine(song, 'ten', P, 'F4h F4w D4h'); // F4 tied across the barline
  addLine(song, 'ten', P + 2 * M, 'E4q. F4e G4h | Eb4w | D4w');
  addLine(song, 'lead', P, 'D4 D4e C4e Bb3h | B3h D4h | C4s D4s E4s F4s G4. A4e Bb4 | A4w | Bb4w');
  addLine(song, 'bari', P, 'F3w | G3 F#3 G3h | Bb3w | C4w | F3w');
  addLine(song, 'bass', P, 'Bb2w | G2 G2 G2h | C3w | F2w | Bb2w');

  song.chordSpans = [
    makeChordSpan(P, P + M, { rootPc: 10, rootSpelling: 'Bb', template: 'maj' }),
    makeChordSpan(P + M, P + 2 * M, { rootPc: 7, rootSpelling: 'G', template: '7' }),
    makeChordSpan(P + 2 * M, P + 3 * M, { rootPc: 0, rootSpelling: 'C', template: '7' }),
    makeChordSpan(P + 3 * M, P + 4 * M, { rootPc: 5, rootSpelling: 'F', template: '7' }),
    makeChordSpan(P + 4 * M, P + 5 * M, { rootPc: 10, rootSpelling: 'Bb', template: 'maj' }),
  ];

  song.lyricPhrases = [
    // upper staff: different rhythms → voice-specific lines
    { id: 'l-lead', start: 0, end: P + 5 * M, text: 'Oh, my dar-ling, I love you so_ _ _ much, my dear one_', partIds: ['lead'], verse: 1 },
    { id: 'l-ten', start: P, end: P + 5 * M, text: 'Ah_ ooh ooh ah_ ooh ooh', partIds: ['ten'], verse: 1 },
    // lower staff: identical rhythm → printed once
    { id: 'l-low', start: P, end: P + 5 * M, text: 'Mm, oh, oh my dar-ling, yes', partIds: ['bari', 'bass'], verse: 1 },
  ];
  return song;
}
