/**
 * §13 golden tests. Key C major unless noted. "No bass" = the bottom part
 * (highest `order`) has no notes in the span.
 *
 * Each naming case is checked twice where it makes sense: directly against
 * name(effectivePcs, bass, context) and end-to-end through a Song.
 */
import { describe, expect, it } from 'vitest';
import { analyzeSong, reanalyze } from '../src/engine/analysis';
import { nameChord } from '../src/engine/naming';
import { bit } from '../src/engine/pcset';
import { pcOfSpelling } from '../src/engine/pitch';
import { isRowCollapsible, isRowVisible, rowVisibility, toggleChromaticRow } from '../src/engine/rows';
import { spellNote } from '../src/engine/spelling';
import { jesusLovesMe } from '../src/model/fixtures/jesusLovesMe';
import { midiOf } from '../src/model/factory';
import { BAR, BEAT, buildSong, ctx, pcs } from './helpers';

const name = (mask: number, bass?: string, c = ctx()): string =>
  nameChord(mask, bass === undefined ? undefined : pcOfSpelling(bass), c).name;

const spanName = (song: ReturnType<typeof buildSong>, i: number): string => analyzeSong(song).spans[i]!.name;

describe('§13 golden tests', () => {
  it('1. effective {C,E,G} → C', () => {
    expect(name(pcs('C', 'E', 'G'))).toBe('C');
    const song = buildSong({
      notes: [
        { part: 0, pitch: 'G4', at: 0, beats: 4 },
        { part: 1, pitch: 'E4', at: 0, beats: 4 },
        { part: 3, pitch: 'C3', at: 0, beats: 4 },
      ],
    });
    expect(spanName(song, 0)).toBe('C');
  });

  const test2Song = () =>
    buildSong({
      nParts: 3,
      spans: [{ at: 0, beats: 4, chord: 'C' }],
      notes: [
        { part: 0, pitch: 'G4', at: 0, beats: 4 },
        { part: 1, pitch: 'B4', at: 0, beats: 4 }, // Harmony 1 adds B
        { part: 2, pitch: 'C3', at: 0, beats: 4 },
      ],
    });

  it('2. declared C + Harmony B → Cmaj7; B rows get the extension tint', () => {
    const a = analyzeSong(test2Song());
    const s = a.spans[0]!;
    expect(s.name).toBe('Cmaj7');
    expect(s.extensionMask).toBe(bit(11)); // B only
    expect(s.declaredMask).toBe(pcs('C', 'E', 'G'));
  });

  it('3. test 2, then the B deleted → C', () => {
    const song = test2Song();
    const a1 = analyzeSong(song);
    const b = song.notes.find((n) => n.midi === midiOf('B4'))!;
    const song2 = { ...song, notes: song.notes.filter((n) => n !== b) };
    // incremental path, as the editor will use it
    const a2 = reanalyze(a1, song2, { ranges: [[b.start, b.start + b.dur]], partIds: [b.partId] });
    expect(a2.spans[0]!.name).toBe('C');
    expect(a2.spans[0]!.extensionMask).toBe(0);
    expect(analyzeSong(song2).spans[0]!.name).toBe('C');
  });

  it('4. declared C + B♭ → C7', () => {
    const song = buildSong({
      nParts: 3,
      spans: [{ at: 0, beats: 4, chord: 'C' }],
      notes: [
        { part: 1, pitch: 'Bb4', at: 0, beats: 4 },
        { part: 2, pitch: 'C3', at: 0, beats: 4 },
      ],
    });
    expect(spanName(song, 0)).toBe('C7');
  });

  it('5. {C,E,G,A}, bass C → C6', () => {
    expect(name(pcs('C', 'E', 'G', 'A'), 'C')).toBe('C6');
    const song = buildSong({
      notes: [
        { part: 0, pitch: 'A4', at: 0, beats: 4 },
        { part: 1, pitch: 'G4', at: 0, beats: 4 },
        { part: 2, pitch: 'E4', at: 0, beats: 4 },
        { part: 3, pitch: 'C3', at: 0, beats: 4 },
      ],
    });
    expect(spanName(song, 0)).toBe('C6');
  });

  it('6. {C,E,G,A}, bass A → Am7', () => {
    expect(name(pcs('C', 'E', 'G', 'A'), 'A')).toBe('Am7');
    const song = buildSong({
      notes: [
        { part: 0, pitch: 'G4', at: 0, beats: 4 },
        { part: 1, pitch: 'E4', at: 0, beats: 4 },
        { part: 2, pitch: 'C4', at: 0, beats: 4 },
        { part: 3, pitch: 'A2', at: 0, beats: 4 },
      ],
    });
    expect(spanName(song, 0)).toBe('Am7');
  });

  // §13 "no bass" (the lowest part is silent). Under the user's bass rule the
  // bass is the lowest note sounding at the span start, here the E4, which is
  // the root of neither C6 nor Am7, so the bass stage ties and the tonnetz
  // stage decides, as the test intends. A second variant has nothing sounding
  // at the start (bass undefined).
  const upperCEGA = (at: number, lead = 0) => [
    { part: 0, pitch: 'A4', at: at + lead, beats: 4 - lead },
    { part: 1, pitch: 'G4', at: at + lead, beats: 4 - lead },
    { part: 2, pitch: 'E4', at: at + lead, beats: 2 - lead },
    { part: 2, pitch: 'C4', at: at + 2, beats: 2 },
    // part 3 (bass) silent
  ];

  it('7. {C,E,G,A}, no bass, previous chord F → Am7 (PLR F→Am = 1, F→C = 2)', () => {
    expect(name(pcs('C', 'E', 'G', 'A'), undefined, ctx({ ref: 'F' }))).toBe('Am7');
    for (const lead of [0, 1]) {
      const song = buildSong({
        spans: [
          { at: 0, beats: 4, chord: 'F' },
          { at: 4, beats: 4 },
        ],
        notes: upperCEGA(4, lead),
      });
      const a = analyzeSong(song);
      expect(a.spans[0]!.name).toBe('F');
      expect(a.spans[1]!.bassPc).toBe(lead ? undefined : 4);
      expect(a.spans[1]!.name).toBe('Am7');
    }
  });

  it('8. {C,E,G,A}, no bass, previous chord G → C6 (PLR G→C = 2, G→Am = 3)', () => {
    expect(name(pcs('C', 'E', 'G', 'A'), undefined, ctx({ ref: 'G' }))).toBe('C6');
    for (const lead of [0, 1]) {
      const song = buildSong({
        spans: [
          { at: 0, beats: 4, chord: 'G' },
          { at: 4, beats: 4 },
        ],
        notes: upperCEGA(4, lead),
      });
      expect(spanName(song, 1)).toBe('C6');
    }
  });

  it('9. {C,E,G}, bass E, slash on → C/E (not an E chord)', () => {
    expect(name(pcs('C', 'E', 'G'), 'E', ctx({ settings: { slashChords: true } }))).toBe('C/E');
    const song = buildSong({
      settings: { slashChords: true },
      notes: [
        { part: 0, pitch: 'C5', at: 0, beats: 4 },
        { part: 1, pitch: 'G4', at: 0, beats: 4 },
        { part: 3, pitch: 'E3', at: 0, beats: 4 },
      ],
    });
    expect(spanName(song, 0)).toBe('C/E');
  });

  it('10. {D,F♯,A,C} → D7, spelled D F♯ A C', () => {
    const r = nameChord(pcs('D', 'F#', 'A', 'C'), undefined, ctx());
    expect(r.name).toBe('D7');
    expect([2, 6, 9, 0].map((p) => r.reading!.toneSpellings.get(p))).toEqual(['D', 'F#', 'A', 'C']);
    const song = buildSong({
      notes: [
        { part: 0, pitch: 'C5', at: 0, beats: 4 },
        { part: 1, pitch: 'A4', at: 0, beats: 4 },
        { part: 2, pitch: 'F#4', at: 0, beats: 4 },
        { part: 3, pitch: 'D3', at: 0, beats: 4 },
      ],
    });
    const a = analyzeSong(song);
    expect(a.spans[0]!.name).toBe('D7');
    expect(song.notes.map((n) => spellNote(a, n))).toEqual(['C', 'A', 'F#', 'D']);
    expect(song.notes.map((n) => spellNote(a, n))).not.toContain('Gb');
  });

  it('11. {C,E,B♭} → C7(no5); missing-5th indicator silent when the 5th is exempt', () => {
    expect(name(pcs('C', 'E', 'Bb'))).toBe('C7(no5)');
    const notes = [
      { part: 0, pitch: 'Bb4', at: 0, beats: 4 },
      { part: 1, pitch: 'E4', at: 0, beats: 4 },
      { part: 3, pitch: 'C3', at: 0, beats: 4 },
    ];
    // undeclared: name carries (no5); there is no declared chord to be missing tones from
    const free = analyzeSong(buildSong({ notes })).spans[0]!;
    expect(free.name).toBe('C7(no5)');
    expect(free.label).toBe('C7(no5)');
    // declared C7, nobody sings G: exempt → silent; not exempt → shown
    const exempt = analyzeSong(buildSong({ notes, spans: [{ at: 0, beats: 4, chord: 'C7' }] })).spans[0]!;
    expect(exempt.missing).toEqual([]);
    expect(exempt.label).toBe('C7');
    const strict = analyzeSong(
      buildSong({ notes, spans: [{ at: 0, beats: 4, chord: 'C7' }], settings: { fifthExempt: false } }),
    ).spans[0]!;
    expect(strict.label).toBe('C7 · no 5th');
  });

  it('12. fixture, melody D untagged, auto-NCT off → span 1 = C(add9)/Cadd9', () => {
    const song = jesusLovesMe();
    song.settings = { ...song.settings, autoNct: false };
    const a = analyzeSong(song);
    expect(['Cadd9', 'C(add9)']).toContain(a.spans[0]!.name);
    expect(a.spans[1]!.name).toBe('F');
    expect(a.spans[2]!.name).toBe('C');
  });

  it('13. fixture, auto-NCT on → the D is auto-tagged; span 1 = C', () => {
    const song = jesusLovesMe();
    const a = analyzeSong(song);
    const d = song.notes.find((n) => n.partId === 'melody' && n.midi === midiOf('D4'))!;
    const role = a.spans[0]!.roles.get(d.id);
    expect(role?.origin).toBe('auto');
    expect(role?.active).toBe(true);
    // §13 says "passing"; E4–D4–E4 is a neighbor by §5.6's own rule. The user
    // ruled (Version B review) that only the name matters: the NCT is left out
    // of it. The classifier's kind is kept as §5.6 defines it.
    expect(role?.kind).toBe('neighbor');
    expect(a.spans[0]!.name).toBe('C');
    // no other note is auto-tagged anywhere in the fixture
    const tagged = a.spans.flatMap((s) => [...s.roles.keys()]);
    expect(tagged).toEqual([d.id]);
  });

  it('14. declared D7 in key C → F♯ rows revealed; an empty C♯ row stays collapsed', () => {
    const song = buildSong({ spans: [{ at: 0, beats: 4, chord: 'D7' }] });
    const v = rowVisibility(song);
    expect(isRowVisible(v, 6)).toBe(true);
    expect(isRowCollapsible(v, 6)).toBe(false);
    expect(isRowVisible(v, 1)).toBe(false);
    expect(isRowCollapsible(v, 1)).toBe(true);
  });

  it('15. a note on a chromatic row keeps that row from collapsing while it exists', () => {
    const song = buildSong({ notes: [{ part: 1, pitch: 'Eb4', at: 0, beats: 1 }] });
    song.revealedChromaticPcs = [3];
    expect(isRowCollapsible(rowVisibility(song), 3)).toBe(false);
    expect(toggleChromaticRow(song, 3)).toEqual([3]); // collapse refused
    expect(isRowVisible(rowVisibility(song), 3)).toBe(true);
    song.notes = [];
    expect(isRowCollapsible(rowVisibility(song), 3)).toBe(true);
    expect(toggleChromaticRow(song, 3)).toEqual([]); // back to manual control
  });
});

describe('fixture sanity', () => {
  it('has the §13 spans', () => {
    const song = jesusLovesMe();
    expect(song.chordSpans.map((s) => [s.start / BEAT, s.end / BEAT])).toEqual([
      [0, 8],
      [8, 13],
      [13, 16],
    ]);
    expect(song.lengthTicks).toBe(4 * BAR);
  });
});
