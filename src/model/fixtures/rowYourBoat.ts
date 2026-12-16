import { addLine, createSong, makeChordSpan, makePart } from '../factory';
import { PART_COLORS } from '../presets';
import type { LyricPhrase, Song } from '../types';
import { PPQ } from '../types';

/**
 * Round fixture (Version D: "lyrics export under the correct parts, including
 * a round test"): "Row, Row, Row Your Boat", traditional, public domain.
 *
 * The melody is the commonly sung version, in 6/8. It was written down from
 * memory and NOT checked against a printed source (none was reachable from
 * the build environment); it is a test and demo song, not a spec fixture.
 *
 * Four voices enter two measures apart and sing the tune once each. Voice 1's
 * lyric phrase is copied to the other voices at +2, +4 and +6 measures, as
 * "Duplicate phrase to part at offset…" does (§7).
 */
export const ROUND_TUNE = 'C4q. C4q. | C4q D4e E4q. | E4q D4e E4q F4e | G4h. | C5e C5e C5e G4e G4e G4e | E4e E4e E4e C4e C4e C4e | G4q F4e E4q D4e | C4h.';
export const ROUND_TEXT = 'Row, row, row your boat, gent-ly down the stream. Mer-ri-ly, mer-ri-ly, mer-ri-ly, mer-ri-ly, life is but a dream.';

export function rowYourBoat(): Song {
  const M = PPQ * 3; // one measure of 6/8
  const voices = [1, 2, 3, 4].map((i) =>
    makePart({
      id: `v${i}`,
      name: `Voice ${i}`,
      abbrev: `V${i}`,
      order: i - 1,
      isMelody: i === 1,
      color: PART_COLORS[i - 1]!,
      clef: 'treble',
      rangeLow: 60,
      rangeHigh: 79,
    }),
  );
  const song = createSong({
    id: 'fixture-round',
    title: 'Row, Row, Row Your Boat',
    subtitle: 'round for four voices',
    composer: 'Traditional',
    meterSpans: [{ start: 0, beats: 6, beatUnit: 8 }],
    tempoBpm: 132, // ♩ = 132, i.e. ♩. = 88
    lengthTicks: 14 * M,
    parts: voices,
  });
  const lyrics: LyricPhrase[] = [];
  voices.forEach((v, i) => {
    const at = 2 * i * M;
    addLine(song, v.id, at, ROUND_TUNE);
    lyrics.push({ id: `lr${i + 1}`, start: at, end: at + 8 * M, text: ROUND_TEXT, partIds: [v.id], verse: 1 });
  });
  song.lyricPhrases = lyrics;
  song.chordSpans = Array.from({ length: 14 }, (_, i) => makeChordSpan(i * M, (i + 1) * M, { rootPc: 0, rootSpelling: 'C', template: 'maj' }));
  return song;
}
