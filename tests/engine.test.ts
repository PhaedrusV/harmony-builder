import { describe, expect, it } from 'vitest';
import { analyzeSong, reanalyze, type SongAnalysis } from '../src/engine/analysis';
import { measures, metricWeight } from '../src/engine/meter';
import { nameChord } from '../src/engine/naming';
import { keyInfo, spellInKey, spelledPitch } from '../src/engine/pitch';
import { parseLyricText, placeLyrics, duplicatePhrase } from '../src/engine/lyrics';
import { spellNote } from '../src/engine/spelling';
import { plrDistance, rootLatticeDistance } from '../src/engine/tonnetz';
import { TEMPLATES } from '../src/engine/templates';
import { jesusLovesMe } from '../src/model/fixtures/jesusLovesMe';
import { createSong, insertNoteMonophonic, makePart, midiOf } from '../src/model/factory';
import { parseSong, serializeSong, migrateSong, SCHEMA_VERSION } from '../src/model/schema';
import type { Note, Song } from '../src/model/types';
import { PPQ } from '../src/model/types';
import { BAR, BEAT, buildSong, ctx, pcs } from './helpers';

describe('tonnetz', () => {
  it('PLR distances used by the golden tests', () => {
    expect(plrDistance(5, false, 9, true)).toBe(1); // F → Am
    expect(plrDistance(5, false, 0, false)).toBe(2); // F → C
    expect(plrDistance(7, false, 0, false)).toBe(2); // G → C
    expect(plrDistance(7, false, 9, true)).toBe(3); // G → Am
    expect(plrDistance(0, false, 0, true)).toBe(1); // P
  });
  it('root lattice: P5/M3/m3 are one step, everything else two', () => {
    expect([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11].map((b) => rootLatticeDistance(0, b))).toEqual([
      0, 2, 2, 1, 1, 1, 2, 1, 1, 1, 2, 2,
    ]);
  });
});

describe('naming', () => {
  it('template dictionary is well-formed', () => {
    for (const t of TEMPLATES) {
      expect(t.intervals.length).toBe(t.spell.length);
      expect(t.intervals.length).toBe(t.degrees.length);
      expect(t.intervals[0]).toBe(0);
    }
    expect(new Set(TEMPLATES.map((t) => t.id)).size).toBe(TEMPLATES.length);
  });
  it('Δ style', () => {
    expect(nameChord(pcs('C', 'E', 'G', 'B'), 0, ctx({ settings: { chordStyle: 'Δ7' } })).name).toBe('CΔ7');
  });
  it('brackets the pc set when nothing fits within fitCost 2', () => {
    // a chromatic cluster: best candidates (add9 on C, m(add9) on C♯) cost 2.25
    expect(nameChord(pcs('C', 'C#', 'D', 'D#', 'E'), undefined, ctx()).name).toBe('[C C♯ D E♭ E]');
    // …whereas C D♭ E F♯ G♯ B♭ is a real chord: F♯9 plus C (fitCost 1)
    expect(nameChord(pcs('C', 'Db', 'E', 'F#', 'G#', 'Bb'), undefined, ctx()).name).toBe('F♯9(add♯11)');
  });
  it('declared reading wins among equal fits (deviation, switchable)', () => {
    const eff = pcs('C', 'E', 'G', 'A');
    expect(nameChord(eff, undefined, ctx({ declared: 'Am7' })).name).toBe('Am7');
    expect(
      nameChord(eff, undefined, ctx({ declared: 'Am7', settings: { naming: { preferDeclaredReading: false } as never } }))
        .name,
    ).toBe('C6');
  });
  it('spells roots near the key center and tones by interval', () => {
    const k = keyInfo({ start: 0, tonicPc: 0, tonicSpelling: 'C', mode: 'major' });
    expect([1, 3, 6, 8, 10].map((p) => spellInKey(p, k))).toEqual(['C#', 'Eb', 'F#', 'Ab', 'Bb']);
    const am = keyInfo({ start: 0, tonicPc: 9, tonicSpelling: 'A', mode: 'minor' });
    expect(spellInKey(8, am)).toBe('G#');
    expect(nameChord(pcs('E', 'G#', 'B', 'D'), undefined, ctx()).name).toBe('E7');
    expect(nameChord(pcs('Bb', 'D', 'F'), undefined, ctx({ key: 'F' })).name).toBe('B♭');
  });
  it('spelledPitch handles B♯ and C♭ octaves', () => {
    expect(spelledPitch('B#', 60)).toEqual({ step: 'B', alter: 1, octave: 3 });
    expect(spelledPitch('Cb', 59)).toEqual({ step: 'C', alter: -1, octave: 4 });
  });
});

describe('analysis details', () => {
  it('bass (user rule): lowest non-NCT note sounding at the span start, in any part', () => {
    const song = buildSong({
      notes: [
        { part: 0, pitch: 'E5', at: 0, beats: 4 },
        { part: 1, pitch: 'G3', at: 0, beats: 4 }, // a crossed-under upper part is the bass
        { part: 3, pitch: 'C4', at: 0, beats: 2 },
        { part: 3, pitch: 'C3', at: 2, beats: 2 }, // later and lower: ignored
      ],
    });
    const s = analyzeSong(song).spans[0]!;
    expect(s.bassMidi).toBe(midiOf('G3'));
    expect(s.bassPc).toBe(7);
  });

  it('bass (user rule): undefined when nothing sounds at the span start', () => {
    const song = buildSong({ notes: [{ part: 3, pitch: 'C3', at: 1, beats: 3 }] });
    const s = analyzeSong(song).spans[0]!;
    expect(s.bassMidi).toBeUndefined();
    expect(s.bassPc).toBeUndefined();
  });

  it('bass (user rule): a declared chord fixes the bass — root, or its slash bass', () => {
    const notes = [
      { part: 0, pitch: 'C5', at: 0, beats: 4 },
      { part: 1, pitch: 'G4', at: 0, beats: 4 },
      { part: 3, pitch: 'E3', at: 0, beats: 4 },
    ];
    const plain = analyzeSong(buildSong({ settings: { slashChords: true }, spans: [{ at: 0, beats: 4, chord: 'C' }], notes }));
    expect(plain.spans[0]!.bassPc).toBe(0); // declared root, not the sung E
    expect(plain.spans[0]!.name).toBe('C');
    // an explicit slash pick shows even with slashChords off
    const slash = analyzeSong(buildSong({ spans: [{ at: 0, beats: 4, chord: 'C/E' }], notes }));
    expect(slash.spans[0]!.bassPc).toBe(4);
    expect(slash.spans[0]!.name).toBe('C/E');
    expect(slash.spans[0]!.picked?.mismatch).toBe(false);
  });

  it('"picked X" badge lists the responsible notes', () => {
    const song = buildSong({
      spans: [{ at: 0, beats: 4, chord: 'C' }],
      notes: [
        { part: 1, pitch: 'Bb4', at: 0, beats: 4 },
        { part: 3, pitch: 'C3', at: 0, beats: 4 },
      ],
    });
    const s = analyzeSong(song).spans[0]!;
    expect(s.name).toBe('C7');
    expect(s.picked).toEqual({ name: 'C', mismatch: true, responsibleNoteIds: ['N0'] });
  });

  it('user NCT tags remove notes from naming; rejected auto tags put them back', () => {
    const song = jesusLovesMe();
    const d = song.notes.find((n) => n.midi === midiOf('D4'))!;
    const span = song.chordSpans[0]!;
    song.nctTags = [{ noteId: d.id, chordSpanId: span.id, kind: 'passing', source: 'auto', rejected: true }];
    expect(analyzeSong(song).spans[0]!.name).toBe('Cadd9');
    song.nctTags = [{ noteId: d.id, chordSpanId: span.id, kind: 'passing', source: 'user' }];
    expect(analyzeSong(song).spans[0]!.name).toBe('C');
  });

  it('auto tags wait for confirmation when the setting says so', () => {
    const song = jesusLovesMe();
    song.settings = { ...song.settings, autoNctRequiresConfirm: true };
    const s = analyzeSong(song).spans[0]!;
    expect([...s.roles.values()][0]?.origin).toBe('auto-pending');
    expect(s.name).toBe('Cadd9');
  });

  it('passing tones are classified as passing', () => {
    const song = buildSong({
      spans: [{ at: 0, beats: 4, chord: 'C' }],
      notes: [
        { part: 0, pitch: 'E4', at: 0, beats: 1 },
        { part: 0, pitch: 'F4', at: 1, beats: 1 },
        { part: 0, pitch: 'G4', at: 2, beats: 2 },
        { part: 3, pitch: 'C3', at: 0, beats: 4 },
      ],
    });
    const s = analyzeSong(song).spans[0]!;
    expect(s.roles.get('N1')?.kind).toBe('passing');
    expect(s.name).toBe('C');
  });

  it('chromatic non-chord tones follow melodic direction', () => {
    const song = buildSong({
      spans: [{ at: 0, beats: 8, chord: 'C' }],
      notes: [
        { part: 0, pitch: 'C5', at: 0, beats: 1 },
        { part: 0, pitch: 'C#5', at: 1, beats: 1 },
        { part: 0, pitch: 'D5', at: 2, beats: 1 },
        { part: 0, pitch: 'Db5', at: 3, beats: 1 },
        { part: 0, pitch: 'C5', at: 4, beats: 4 },
      ],
    });
    const a = analyzeSong(song);
    expect(song.notes.map((n) => spellNote(a, n))).toEqual(['C', 'C#', 'D', 'Db', 'C']);
  });

  it('metric weights in 4/4 and 6/8', () => {
    const s44 = createSong();
    const ms = measures(s44);
    expect([0, 1, 2, 3].map((b) => metricWeight(ms, b * BEAT))).toEqual([3, 1, 2, 1]);
    expect(metricWeight(ms, BEAT / 2)).toBe(0);
    expect(metricWeight(ms, BEAT / 4)).toBe(-1);
    const s68 = createSong({ meterSpans: [{ start: 0, beats: 6, beatUnit: 8 }] });
    const m68 = measures(s68);
    expect([0, 1, 2, 3].map((e) => metricWeight(m68, (e * PPQ) / 2))).toEqual([3, 0, 0, 1]);
  });
});

// ---------------------------------------------------------------------------
// Incremental analysis must equal full analysis

function summary(a: SongAnalysis): string[] {
  return a.spans.map(
    (s) =>
      `${s.spanId}:${s.name}|${s.label}|${s.effectiveMask}|${s.extensionMask}|${s.bassMidi}|${[...s.roles]
        .map(([k, r]) => `${k}=${r.kind}/${r.origin}`)
        .sort()
        .join(',')}`,
  );
}

function rng(seed: number): () => number {
  let x = seed >>> 0;
  return () => {
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    return (x >>> 0) / 4294967296;
  };
}

function bigSong(nParts: number, nBars: number, seed = 1): Song {
  const r = rng(seed);
  const parts = Array.from({ length: nParts }, (_, i) => makePart({ id: `P${i}`, name: `Part ${i}`, order: i }));
  const song = createSong({ id: 'big', parts, lengthTicks: nBars * BAR });
  const scale = [0, 2, 4, 5, 7, 9, 11];
  const notes: Note[] = [];
  let id = 0;
  for (const p of parts) {
    const base = 72 - p.order * 5;
    let t = 0;
    let deg = 0;
    while (t < nBars * BAR) {
      const dur = [BEAT / 2, BEAT, BEAT, 2 * BEAT][Math.floor(r() * 4)]!;
      deg = Math.max(-5, Math.min(5, deg + Math.floor(r() * 5) - 2));
      const midi = base + Math.floor(deg / 7) * 12 + scale[((deg % 7) + 7) % 7]! + (r() < 0.05 ? 1 : 0);
      notes.push({ id: `n${id++}`, partId: p.id, start: t, dur, midi });
      t += dur;
    }
  }
  song.notes = notes;
  const roots = [0, 5, 7, 9, 2, 4];
  song.chordSpans = Array.from({ length: nBars }, (_, i) => ({
    id: `c${i}`,
    start: i * BAR,
    end: (i + 1) * BAR,
    ...(r() < 0.7
      ? { declared: { rootPc: roots[i % roots.length]!, rootSpelling: ['C', 'F', 'G', 'A', 'D', 'E'][i % 6]!, template: r() < 0.5 ? 'maj' : '7' } }
      : {}),
  }));
  return song;
}

describe('incremental analysis', () => {
  it('matches a full re-analysis across 300 random edits', () => {
    let song = bigSong(4, 24, 7);
    let a = analyzeSong(song);
    const r = rng(99);
    for (let step = 0; step < 300; step++) {
      const victim = song.notes[Math.floor(r() * song.notes.length)]!;
      const op = r();
      let after: Note | undefined;
      let notes = song.notes;
      if (op < 0.3) {
        notes = notes.filter((n) => n !== victim); // delete
      } else if (op < 0.7) {
        after = { ...victim, midi: victim.midi + (r() < 0.5 ? -1 : 2) }; // repitch
        notes = notes.map((n) => (n === victim ? after! : n));
      } else {
        // insert a new note (monophonic insert may trim/replace others)
        const draft: Song = { ...song, notes: notes.map((n) => ({ ...n })) };
        const start = Math.floor(r() * 24 * 8) * (BEAT / 2);
        after = { id: `x${step}`, partId: victim.partId, start, dur: BEAT, midi: 60 + Math.floor(r() * 12) };
        const before = draft.notes.filter((n) => n.partId === victim.partId && n.start < start + BEAT && n.start + n.dur > start);
        insertNoteMonophonic(draft, after);
        // keep object identity for untouched notes so the index can be shared
        const byId = new Map(song.notes.map((n) => [n.id, n]));
        notes = draft.notes.map((n) => {
          const o = byId.get(n.id);
          return o && o.start === n.start && o.dur === n.dur && o.midi === n.midi ? o : n;
        });
        const lo = Math.min(start, ...before.map((n) => n.start));
        const hi = Math.max(start + BEAT, ...before.map((n) => n.start + n.dur));
        const next = { ...song, notes };
        a = reanalyze(a, next, { ranges: [[lo, hi]], partIds: [victim.partId] });
        song = next;
        expect(summary(a)).toEqual(summary(analyzeSong(song)));
        continue;
      }
      const next = { ...song, notes };
      const ranges: Array<[number, number]> = [[victim.start, victim.start + victim.dur]];
      if (after) ranges.push([after.start, after.start + after.dur]);
      a = reanalyze(a, next, { ranges, partIds: [victim.partId] });
      song = next;
      expect(summary(a)).toEqual(summary(analyzeSong(song)));
    }
  });

  it('meets the 2 ms per-edit budget on 8 parts × 128 measures', () => {
    const song = bigSong(8, 128, 3);
    const full0 = performance.now();
    let a = analyzeSong(song);
    const fullMs = performance.now() - full0;
    const times: number[] = [];
    let cur = song;
    for (let i = 0; i < 200; i++) {
      const victim = cur.notes[(i * 7919) % cur.notes.length]!;
      const after = { ...victim, midi: victim.midi + (i % 2 ? 1 : -1) };
      const next = { ...cur, notes: cur.notes.map((n) => (n === victim ? after : n)) };
      const t0 = performance.now();
      a = reanalyze(a, next, { ranges: [[victim.start, victim.start + victim.dur]], partIds: [victim.partId] });
      times.push(performance.now() - t0);
      cur = next;
    }
    times.sort((x, y) => x - y);
    const median = times[100]!;
    const p95 = times[190]!;
    console.info(
      `[perf] notes=${song.notes.length} full=${fullMs.toFixed(2)}ms incremental median=${median.toFixed(3)}ms p95=${p95.toFixed(3)}ms`,
    );
    expect(median).toBeLessThan(2);
  });
});

describe('lyrics', () => {
  it('parses hyphens, words and melismas', () => {
    expect(parseLyricText('Je-sus loves me')).toEqual([
      { kind: 'syllable', text: 'Je', syllabic: 'begin' },
      { kind: 'syllable', text: 'sus', syllabic: 'end' },
      { kind: 'syllable', text: 'loves', syllabic: 'single' },
      { kind: 'syllable', text: 'me', syllabic: 'single' },
    ]);
    expect(parseLyricText('A-men_ _').map((t) => (t.kind === 'melisma' ? '_' : t.text))).toEqual(['A', 'men', '_', '_']);
    expect(parseLyricText('Hal-le- lu-jah').map((t) => (t.kind === 'syllable' ? t.syllabic : '_'))).toEqual([
      'begin',
      'middle',
      'middle',
      'end',
    ]);
  });

  it('fixture: per-part assignment, and Harmony 1 has no syllable-count warning', () => {
    const song = jesusLovesMe();
    const pl = placeLyrics(song);
    expect(pl.warnings).toEqual([]);
    const h1 = song.notes.filter((n) => n.partId === 'h1');
    expect(h1.map((n) => pl.byNote.get(n.id)?.[0]?.text)).toEqual(['Je', 'sus', 'loves', 'me', 'this', 'I', 'know']);
    const mel = song.notes.filter((n) => n.partId === 'melody').slice(7);
    expect(mel.map((n) => pl.byNote.get(n.id)?.[0]?.text)).toEqual(['for', 'the', 'Bi', 'ble', 'tells', 'me', 'so']);
  });

  it('warns with per-part counts on a mismatch', () => {
    const song = jesusLovesMe();
    song.lyricPhrases[1] = { ...song.lyricPhrases[1]!, partIds: ['melody', 'h1'] };
    const w = placeLyrics(song).warnings;
    expect(w).toEqual([{ phraseId: 'lp2', partId: 'h1', syllables: 7, notes: 0 }]);
  });

  it('round: duplicating a phrase to another part at an offset', () => {
    const song = jesusLovesMe();
    // Harmony 1 sings the melody's phrase 1 two bars later
    song.notes.push(
      ...song.notes
        .filter((n) => n.partId === 'melody' && n.start < 2 * BAR)
        .map((n) => ({ ...n, id: `r${n.id}`, partId: 'h1', start: n.start + 2 * BAR })),
    );
    const dup = duplicatePhrase({ ...song.lyricPhrases[0]!, partIds: ['melody'] }, 'h1', 2 * BAR);
    song.lyricPhrases.push(dup);
    const pl = placeLyrics(song);
    expect(pl.warnings).toEqual([]);
    expect(pl.onsets.get(dup.id)?.get('h1')).toHaveLength(7);
  });
});

describe('model', () => {
  it('monophonic insert trims an earlier overlapping note and replaces a later one', () => {
    const song = createSong({ parts: [makePart({ id: 'p', name: 'p', order: 0 })] });
    song.notes = [
      { id: 'a', partId: 'p', start: 0, dur: 2 * BEAT, midi: 60 },
      { id: 'b', partId: 'p', start: 2 * BEAT, dur: BEAT, midi: 62 },
      { id: 'c', partId: 'p', start: 3 * BEAT, dur: BEAT, midi: 64 },
    ];
    insertNoteMonophonic(song, { id: 'n', partId: 'p', start: BEAT, dur: 2 * BEAT, midi: 67 });
    expect(song.notes.map((n) => [n.id, n.start / BEAT, n.dur / BEAT])).toEqual([
      ['a', 0, 1],
      ['c', 3, 1],
      ['n', 1, 2],
    ]);
  });

  it('schema: round-trips JSON and migrates unversioned documents', () => {
    const song = jesusLovesMe();
    const back = parseSong(serializeSong(song));
    expect(back).toEqual(song);
    const legacy = JSON.parse(serializeSong(song));
    delete legacy.schemaVersion;
    delete legacy.revealedChromaticPcs;
    expect(migrateSong(legacy).schemaVersion).toBe(SCHEMA_VERSION);
    expect(() => migrateSong({ ...legacy, schemaVersion: SCHEMA_VERSION + 1 })).toThrow(/newer version/);
  });
});
