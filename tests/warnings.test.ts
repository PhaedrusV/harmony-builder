import { describe, expect, it } from 'vitest';
import { buildNoteIndex } from '../src/engine/noteIndex';
import { describeWarning, partWarnings } from '../src/engine/warnings';
import { buildSong, type NoteDef } from './helpers';

/** Two-part song (P0 upper, P1 lower); default ranges G3–G5 (55–79). */
function run(notes: NoteDef[], opts = { range: true, crossing: true, parallels: true }, nParts = 2) {
  const song = buildSong({ nParts, notes, spans: [{ at: 0, beats: 16 }] });
  const set = partWarnings(song, buildNoteIndex(song), opts);
  return { song, set, kinds: set.list.map((w) => `${w.kind}@${w.tick / 480}:${w.noteIds.join('+')}`) };
}

describe('range warnings (§4.4)', () => {
  it('flags notes below rangeLow and above rangeHigh, not at the limits', () => {
    const { kinds } = run([
      { part: 0, pitch: 'G3', at: 0, beats: 1 }, // 55 = low limit
      { part: 0, pitch: 'F#3', at: 1, beats: 1 }, // 54 below
      { part: 0, pitch: 'G5', at: 2, beats: 1 }, // 79 = high limit
      { part: 0, pitch: 'A5', at: 3, beats: 1 }, // 81 above
    ]);
    expect(kinds).toEqual(['range@1:N1', 'range@3:N3']);
  });

  it('describes the range in words', () => {
    const { set, song } = run([{ part: 1, pitch: 'C3', at: 0, beats: 1 }]);
    expect(describeWarning(song, set.list[0]!, 'N0')).toBe('outside Harmony 1’s range G3–G5');
  });

  it('can be turned off', () => {
    const { set } = run([{ part: 0, pitch: 'C2', at: 0, beats: 1 }], { range: false, crossing: true, parallels: true });
    expect(set.list).toEqual([]);
  });
});

describe('voice crossing', () => {
  it('marks both notes while the upper part is below the lower part; unison is not a crossing', () => {
    const { kinds } = run([
      { part: 0, pitch: 'E4', at: 0, beats: 1 },
      { part: 1, pitch: 'C4', at: 0, beats: 1 },
      { part: 0, pitch: 'C4', at: 1, beats: 1 }, // unison
      { part: 1, pitch: 'C4', at: 1, beats: 1 },
      { part: 0, pitch: 'B3', at: 2, beats: 2 }, // crosses under G4…
      { part: 1, pitch: 'G4', at: 2, beats: 1 },
      { part: 1, pitch: 'A3', at: 3, beats: 1 }, // …then resolves
    ]);
    expect(kinds).toEqual(['crossing@2:N4+N5']);
  });

  it('uses score order, not part array order, and checks non-adjacent pairs', () => {
    const { kinds, set, song } = run(
      [
        { part: 0, pitch: 'C4', at: 0, beats: 1 },
        { part: 1, pitch: 'B3', at: 0, beats: 1 },
        { part: 2, pitch: 'D4', at: 0, beats: 1 }, // bass above both upper parts
      ],
      undefined,
      3,
    );
    expect(kinds).toEqual(['crossing@0:N0+N2', 'crossing@0:N1+N2']);
    const w = set.byNote.get('N2')!;
    expect(w).toHaveLength(2);
    expect(describeWarning(song, w[0]!, 'N2')).toBe('voice crossing: above Melody');
    expect(describeWarning(song, w[0]!, 'N0')).toBe('voice crossing: below Harmony 2');
  });
});

describe('parallel 5ths and octaves', () => {
  it('flags similar motion from a P5 to a P5, on the arriving notes', () => {
    const { set, kinds } = run([
      { part: 0, pitch: 'G4', at: 0, beats: 1 },
      { part: 1, pitch: 'C4', at: 0, beats: 1 },
      { part: 0, pitch: 'A4', at: 1, beats: 1 },
      { part: 1, pitch: 'D4', at: 1, beats: 1 },
    ]);
    expect(kinds).toEqual(['parallel5@1:N2+N3']);
    expect(set.list[0]!.fromNoteIds).toEqual(['N0', 'N1']);
  });

  it('counts compound intervals and unisons, and only similar motion', () => {
    const { kinds } = run([
      { part: 0, pitch: 'C5', at: 0, beats: 1 },
      { part: 1, pitch: 'C4', at: 0, beats: 1 },
      { part: 0, pitch: 'D5', at: 1, beats: 1 }, // 8ve → 8ve, both up
      { part: 1, pitch: 'D4', at: 1, beats: 1 },
      { part: 0, pitch: 'G4', at: 2, beats: 1 }, // 8ve → unison by contrary motion: not flagged
      { part: 1, pitch: 'G4', at: 2, beats: 1 },
      { part: 0, pitch: 'A4', at: 3, beats: 1 }, // unison → unison, both up
      { part: 1, pitch: 'A4', at: 3, beats: 1 },
      { part: 0, pitch: 'G5', at: 4, beats: 1 }, // 12th (19 semitones), contrary
      { part: 1, pitch: 'C4', at: 4, beats: 1 },
      { part: 0, pitch: 'F5', at: 5, beats: 1 }, // 12th → 12th, both down
      { part: 1, pitch: 'Bb3', at: 5, beats: 1 },
    ]);
    expect(kinds).toEqual(['parallel8@1:N2+N3', 'parallel8@3:N6+N7', 'parallel5@5:N10+N11']);
  });

  it('ignores oblique motion, contrary motion, rests in between and 5th → 4th', () => {
    const { kinds } = run([
      // oblique: lower holds
      { part: 0, pitch: 'G4', at: 0, beats: 1 },
      { part: 1, pitch: 'C4', at: 0, beats: 2 },
      { part: 0, pitch: 'C5', at: 1, beats: 1 }, // 8ve by oblique motion
      // contrary: P5 → P5 by contrary motion (antiparallel)
      { part: 0, pitch: 'G4', at: 2, beats: 1 },
      { part: 1, pitch: 'C4', at: 2, beats: 1 },
      { part: 0, pitch: 'D5', at: 3, beats: 1 },
      { part: 1, pitch: 'G3', at: 3, beats: 1 },
      // rest in the upper part between two 5ths
      { part: 0, pitch: 'G4', at: 4, beats: 1 },
      { part: 1, pitch: 'C4', at: 4, beats: 2 },
      { part: 0, pitch: 'A4', at: 6, beats: 1 },
      { part: 1, pitch: 'D4', at: 6, beats: 1 },
      // 5th → 4th (similar motion), after a rest in both parts
      { part: 0, pitch: 'G4', at: 8, beats: 1 },
      { part: 1, pitch: 'C4', at: 8, beats: 1 },
      { part: 0, pitch: 'A4', at: 9, beats: 1 },
      { part: 1, pitch: 'E4', at: 9, beats: 1 },
    ]);
    // D5/G3 is a 12th but reached by contrary motion; C5/C4 by oblique motion.
    expect(kinds.filter((k) => k.startsWith('parallel'))).toEqual([]);
  });

  it('detects a parallel when the notes change at different moments but both move into the new interval together', () => {
    // Upper re-attacks on beat 1 only; both voices change at beat 2.
    const { kinds } = run([
      { part: 0, pitch: 'G4', at: 0, beats: 1 },
      { part: 0, pitch: 'G4', at: 1, beats: 1 },
      { part: 1, pitch: 'C4', at: 0, beats: 2 },
      { part: 0, pitch: 'F4', at: 2, beats: 1 },
      { part: 1, pitch: 'Bb3', at: 2, beats: 1 },
    ]);
    expect(kinds).toEqual(['parallel5@2:N3+N4']);
  });

  it('describes parallels for each note and can be turned off', () => {
    const notes: NoteDef[] = [
      { part: 0, pitch: 'G4', at: 0, beats: 1 },
      { part: 1, pitch: 'C4', at: 0, beats: 1 },
      { part: 0, pitch: 'A4', at: 1, beats: 1 },
      { part: 1, pitch: 'D4', at: 1, beats: 1 },
    ];
    const on = run(notes);
    expect(describeWarning(on.song, on.set.list[0]!, 'N3')).toBe('parallel 5ths with Melody');
    expect(describeWarning(on.song, on.set.list[0]!, 'N2')).toBe('parallel 5ths with Harmony 1');
    expect(run(notes, { range: true, crossing: true, parallels: false }).set.list).toEqual([]);
  });
});

describe('scale', () => {
  it('8 parts × 128 measures of quarter notes in under 50 ms', () => {
    const base = [76, 72, 69, 67, 64, 60, 55, 48];
    const song = buildSong({ nParts: 8, notes: [], spans: [{ at: 0, beats: 512 }] });
    for (let p = 0; p < 8; p++) {
      for (let b = 0; b < 512; b++) song.notes.push({ id: `N${p}-${b}`, partId: `P${p}`, start: b * 480, dur: 480, midi: base[p]! + ((b * 5) % 3) });
    }
    const index = buildNoteIndex(song);
    const t0 = performance.now();
    const set = partWarnings(song, index);
    const ms = performance.now() - t0;
    expect(set.list.length).toBeGreaterThan(0);
    expect(ms).toBeLessThan(50);
  });
});

describe('windowed warnings (§11: only the notes in view are checked)', () => {
  const sig = (ws: readonly { kind: string; noteIds: string[]; tick: number }[] | undefined) =>
    (ws ?? []).map((w) => `${w.kind}@${w.tick}:${w.noteIds.join('+')}`).sort();
  /** Every note sounding in a window gets exactly its whole-song warnings; returns how many notes were compared. */
  function compare(song: ReturnType<typeof buildSong>, windows: ReadonlyArray<readonly [number, number]>): { checked: number; kinds: Set<string> } {
    const index = buildNoteIndex(song);
    const full = partWarnings(song, index);
    let checked = 0;
    for (const [start, end] of windows) {
      const win = partWarnings(song, index, undefined, { start, end });
      for (const n of song.notes) {
        if (n.start + n.dur <= start || n.start >= end) continue;
        expect(sig(win.byNote.get(n.id)), `${n.id} in [${start}, ${end})`).toEqual(sig(full.byNote.get(n.id)));
        checked++;
      }
    }
    return { checked, kinds: new Set(full.list.map((w) => w.kind)) };
  }

  it('match the whole-song pass for parallels, range and a long note across the window edges', () => {
    const song = buildSong({
      nParts: 2,
      spans: [{ at: 0, beats: 16 }],
      notes: [
        { part: 0, pitch: 'C5', at: 0, beats: 1 },
        { part: 0, pitch: 'D5', at: 1, beats: 1 },
        { part: 0, pitch: 'E5', at: 2, beats: 4 }, // long: parallel 5th arriving at beat 2, sounds to beat 6
        { part: 0, pitch: 'A5', at: 6, beats: 1 }, // above the range
        { part: 1, pitch: 'F4', at: 0, beats: 1 },
        { part: 1, pitch: 'G4', at: 1, beats: 1 }, // 5th → 5th (beat 1)
        { part: 1, pitch: 'A4', at: 2, beats: 1 }, // 5th → 5th (beat 2)
        { part: 1, pitch: 'B4', at: 3, beats: 1 },
        { part: 1, pitch: 'F5', at: 5, beats: 1 }, // above E5: crossing late in the long note
      ],
    });
    const B = 480;
    const { checked, kinds } = compare(song, [
      [1.5 * B, 2.5 * B],
      [4 * B, 5 * B], // only the long E5 sounds here; its warnings come from beats 2 and 5
      [2 * B, 2 * B + 1],
      [6 * B, 7 * B],
      [0, 16 * B],
    ]);
    expect(kinds).toEqual(new Set(['range', 'crossing', 'parallel5']));
    expect(checked).toBeGreaterThan(12);
  });

  it('match the whole-song pass on the 8-part performance song', async () => {
    const { perfSong } = await import('../src/model/fixtures/perfSong');
    const { checked, kinds } = compare(perfSong(24, 8), [
      [0, 1920],
      [1000, 2000],
      [3840, 3841],
      [5000, 9000],
      [7680, 15360],
      [40000, 46080],
    ]);
    expect(kinds.has('crossing') && kinds.has('parallel8')).toBe(true);
    expect(checked).toBeGreaterThan(300);
  });
});
