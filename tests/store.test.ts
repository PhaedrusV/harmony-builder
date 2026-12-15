import { beforeEach, describe, expect, it } from 'vitest';
import { analyzeSong } from '../src/engine/analysis';
import { gridLanes, inUseRange, rowVisibility, visibleRange } from '../src/engine/rows';
import { quickChords } from '../src/engine/picker';
import { keyInfo } from '../src/engine/pitch';
import { declaredName } from '../src/engine/naming';
import { createSong, makeChordSpan, midiOf, resetIds } from '../src/model/factory';
import { getPreset, partsFromPreset, PRESETS, presetFromParts } from '../src/model/presets';
import { DEFAULT_SETTINGS } from '../src/model/schema';
import type { Song } from '../src/model/types';
import { PPQ } from '../src/model/types';
import * as A from '../src/state/actions';
import { createEditorStore, edit, redo, undo, type EditorStore } from '../src/state/store';
import { declared } from './helpers';

const BAR = 4 * PPQ;

function newSong(bars = 4): Song {
  resetIds();
  const song = createSong({ lengthTicks: bars * BAR });
  song.parts = partsFromPreset(getPreset('generic')!, (p) => `${p}${Math.random().toString(36).slice(2, 7)}`);
  song.chordSpans = Array.from({ length: bars }, (_, i) => makeChordSpan(i * BAR, (i + 1) * BAR));
  return song;
}

let store: EditorStore;
let melody: string;
let h1: string;
beforeEach(() => {
  store = createEditorStore(newSong());
  const parts = [...store.getState().song.parts].sort((a, b) => a.order - b.order);
  melody = parts[0]!.id;
  h1 = parts[1]!.id;
});

const S = () => store.getState();
const names = () => S().analysis.spans.map((s) => s.label);
/** Incremental analysis must equal a full re-analysis. */
function expectConsistent(): void {
  const full = analyzeSong(S().song);
  expect(S().analysis.spans.map((s) => s.label)).toEqual(full.spans.map((s) => s.label));
  expect(S().analysis.spans.map((s) => [...s.roles.keys()].sort().join())).toEqual(
    full.spans.map((s) => [...s.roles.keys()].sort().join()),
  );
}

/** Enter one "pitch:beats" line into a part, the way the UI does (one addNote per note). */
function enter(partId: string, line: string, at = 0): string[] {
  let t = at;
  const ids: string[] = [];
  for (const tok of line.split(/\s+/).filter((x) => x && x !== '|')) {
    const [p, b] = tok.split(':');
    const dur = Math.round(Number(b ?? 1) * PPQ);
    ids.push(A.addNote(store, { partId, start: t, midi: midiOf(p!), dur }));
    t += dur;
  }
  return ids;
}

describe('undo / redo', () => {
  it('every edit undoes and redoes, and analysis stays consistent', () => {
    enter(melody, 'C5 B4 A4 G4');
    A.pickChord(store, S().song.chordSpans[0]!.id, declared('C'));
    expect(S().past.length).toBe(5);
    expectConsistent();
    const snapshots: string[] = [];
    while (S().past.length) {
      snapshots.push(JSON.stringify(S().song.notes) + JSON.stringify(S().song.chordSpans));
      undo(store);
      expectConsistent();
    }
    expect(S().song.notes).toEqual([]);
    expect(S().song.chordSpans[0]!.declared).toBeUndefined();
    while (S().future.length) {
      redo(store);
      expectConsistent();
    }
    expect(JSON.stringify(S().song.notes) + JSON.stringify(S().song.chordSpans)).toBe(snapshots[0]);
  });

  it('a new edit clears the redo stack', () => {
    enter(melody, 'C5');
    undo(store);
    expect(S().future.length).toBe(1);
    enter(melody, 'D5');
    expect(S().future.length).toBe(0);
  });

  it('a no-op edit adds no history', () => {
    expect(edit(store, 'nothing', () => {})).toBe(false);
    expect(S().past.length).toBe(0);
  });
});

describe('drags coalesce into one undo step, computed from the drag start', () => {
  it('moving through another note and back restores it', () => {
    const [a, b] = enter(melody, 'C5 E5');
    // drag a right by one beat (onto b: replaces it), then back to the start
    A.dragMoveNote(store, 'd1', a!, PPQ, 0);
    expect(S().song.notes.map((n) => n.id)).toEqual([a]);
    A.dragMoveNote(store, 'd1', a!, 0, 0);
    expect(S().song.notes.map((n) => n.id).sort()).toEqual([a, b].sort());
    A.dragMoveNote(store, 'd1', a!, 2 * PPQ, 2);
    A.endDrag(store);
    expect(S().past.length).toBe(3); // two adds + one drag
    const moved = S().song.notes.find((n) => n.id === a)!;
    expect([moved.start, moved.midi]).toEqual([2 * PPQ, midiOf('D5')]);
    expectConsistent();
    undo(store);
    expect(S().song.notes.find((n) => n.id === a)!.start).toBe(0);
    expectConsistent();
  });

  it('a closed drag does not absorb the next one', () => {
    const [a] = enter(melody, 'C5');
    A.dragMoveNote(store, 'k', a!, PPQ, 0);
    A.endDrag(store);
    A.dragMoveNote(store, 'k', a!, PPQ, 0);
    A.endDrag(store);
    expect(S().song.notes[0]!.start).toBe(2 * PPQ);
    expect(S().past.length).toBe(3);
  });
});

describe('note editing', () => {
  it('monophonic: a new note trims the sounding note of the same part', () => {
    enter(melody, 'C5:4');
    A.addNote(store, { partId: melody, start: 2 * PPQ, midi: midiOf('D5'), dur: PPQ });
    const ns = [...S().song.notes].sort((x, y) => x.start - y.start);
    expect(ns.map((n) => [n.start, n.dur])).toEqual([
      [0, 2 * PPQ],
      [2 * PPQ, PPQ],
    ]);
  });

  it('adding past the end grows the song by whole measures, with one chord span each', () => {
    A.addNote(store, { partId: melody, start: 4 * BAR + PPQ, midi: 72, dur: PPQ });
    expect(S().song.lengthTicks).toBe(5 * BAR);
    expect(S().song.chordSpans.length).toBe(5);
    expect(S().song.chordSpans.at(-1)).toMatchObject({ start: 4 * BAR, end: 5 * BAR });
  });

  it('delete removes the note and its NCT tags; split and flip spelling work', () => {
    const [n] = enter(melody, 'F#4:2');
    const span = S().song.chordSpans[0]!.id;
    A.setUserNct(store, n!, span, 'passing');
    expect(S().song.nctTags.length).toBe(1);
    const second = A.splitNote(store, n!, PPQ)!;
    expect(S().song.notes.map((x) => x.dur)).toEqual([PPQ, PPQ]);
    A.flipSpelling(store, second);
    expect(S().song.notes.find((x) => x.id === second)!.spellingOverride).toBe('Gb');
    A.flipSpelling(store, second); // back to the computed F♯: override dropped
    expect(S().song.notes.find((x) => x.id === second)!.spellingOverride).toBeUndefined();
    A.deleteNote(store, n!);
    expect(S().song.nctTags.length).toBe(0);
  });

  it('flip offers only single-accidental enharmonics', () => {
    expect(['C#', 'Db', 'B', 'Cb', 'E', 'F', 'C', 'Ebb', 'D', 'G', 'A'].map((x) => A.flipAlternative(x) ?? '-')).toEqual(
      ['Db', 'C#', 'Cb', 'B', 'Fb', 'E#', 'B#', 'D', '-', '-', '-'],
    );
  });

  it('N cycles user NCT kinds and back to none', () => {
    const [n] = enter(melody, 'D5');
    const span = S().song.chordSpans[0]!.id;
    A.cycleNct(store, n!, span);
    expect(S().song.nctTags[0]).toMatchObject({ kind: 'passing', source: 'user' });
    for (let i = 0; i < 7; i++) A.cycleNct(store, n!, span);
    expect(S().song.nctTags[0]!.kind).toBe('other');
    A.cycleNct(store, n!, span);
    expect(S().song.nctTags.length).toBe(0);
  });
});

describe('chords and the §13 fixture entered by hand', () => {
  it('reproduces the fixture labels (C · no root / F · no root / C) and test 2/3 behaviour', () => {
    // Version B "done when": enter the fixture the way a user would.
    enter(melody, 'G4 E4 E4 D4 | E4 G4 G4:2 | A4 A4 C5 A4 | A4 G4 G4:2');
    enter(h1, 'C4 G4 G4 E4 | G4 C5 C5:2');
    const spans = () => [...S().song.chordSpans].sort((a, b) => a.start - b.start);
    // C (bars 1–2) | F (bar 3 → bar 4 beat 1) | C (bar 4 beats 2–4)
    A.mergeSpanWithNext(store, spans()[0]!.id);
    A.splitSpan(store, spans()[2]!.id, 3 * BAR + PPQ);
    A.mergeSpanWithNext(store, spans()[1]!.id);
    expect(spans().map((s) => [s.start, s.end])).toEqual([
      [0, 2 * BAR],
      [2 * BAR, 3 * BAR + PPQ],
      [3 * BAR + PPQ, 4 * BAR],
    ]);
    A.pickChord(store, spans()[0]!.id, declared('C'));
    A.pickChord(store, spans()[1]!.id, declared('F'));
    A.pickChord(store, spans()[2]!.id, declared('C'));
    expectConsistent();
    expect(names()).toEqual(['C', 'F · no root', 'C · no root, 3rd']);
    // the melody D is auto-tagged and left out of the name
    const d = S().song.notes.find((n) => n.midi === midiOf('D4'))!;
    expect(S().analysis.spans[0]!.roles.get(d.id)).toMatchObject({ kind: 'neighbor', active: true });

    // test 2: a harmony B in span 1 → Cmaj7 with the extension tint; test 3: delete → C
    const b = A.addNote(store, { partId: h1, start: 2 * PPQ, midi: midiOf('B3'), dur: PPQ });
    expect(S().analysis.spans[0]!.name).toBe('Cmaj7');
    expect(S().analysis.spans[0]!.picked).toMatchObject({ name: 'C', mismatch: true, responsibleNoteIds: [b] });
    expect(S().analysis.spans[0]!.extensionMask).toBe(1 << 11);
    A.deleteNote(store, b);
    expect(S().analysis.spans[0]!.name).toBe('C');
    expectConsistent();
  });

  it('keep effective name updates the declared chord', () => {
    enter(melody, 'B4:4');
    enter(h1, 'E4:4');
    const span = S().song.chordSpans[0]!.id;
    A.pickChord(store, span, declared('C'));
    expect(S().analysis.spans[0]!.name).toBe('Cmaj7');
    expect(A.canKeepEffective(store, span)).toBe(true);
    A.keepEffective(store, span);
    expect(S().song.chordSpans[0]!.declared).toMatchObject({ rootPc: 0, template: 'maj7' });
    expect(S().analysis.spans[0]!.picked?.mismatch).toBe(false);
  });

  it('accepting / rejecting an auto NCT is stored and undoable', () => {
    enter(melody, 'E4 D4 E4 C4');
    const span = S().song.chordSpans[0]!.id;
    A.pickChord(store, span, declared('C'));
    const d = S().song.notes.find((n) => n.midi === midiOf('D4'))!.id;
    expect(S().analysis.spans[0]!.label).toBe('C');
    A.decideAutoNct(store, d, span, 'neighbor', false);
    expect(S().analysis.spans[0]!.name).toBe('Cadd9');
    undo(store);
    expect(S().analysis.spans[0]!.name).toBe('C');
  });

  it('span edge drag keeps a shared boundary and clamps', () => {
    const [s0, s1] = [...S().song.chordSpans].sort((a, b) => a.start - b.start);
    A.dragSpanEdge(store, 'e', s0!.id, BAR + PPQ, PPQ);
    A.dragSpanEdge(store, 'e', s0!.id, 5 * BAR, PPQ); // clamped to leave one beat
    A.endDrag(store);
    const byId = new Map(S().song.chordSpans.map((s) => [s.id, s]));
    expect(byId.get(s0!.id)).toMatchObject({ start: 0, end: 2 * BAR - PPQ });
    expect(byId.get(s1!.id)).toMatchObject({ start: 2 * BAR - PPQ, end: 2 * BAR });
    expect(S().past.length).toBe(1);
  });
});

describe('parts and presets', () => {
  it('apply preset maps parts by order and keeps notes', () => {
    enter(melody, 'C5');
    A.applyPreset(store, getPreset('satb')!);
    const parts = [...S().song.parts].sort((a, b) => a.order - b.order);
    expect(parts.map((p) => p.name)).toEqual(['Soprano', 'Alto', 'Tenor', 'Bass']);
    expect(parts[0]!.id).toBe(melody);
    expect(S().song.notes.length).toBe(1);
    A.applyPreset(store, getPreset('ssa')!);
    expect(S().song.parts.length).toBe(3);
    undo(store);
    expect(S().song.parts.length).toBe(4);
  });

  it('add / delete / reorder parts (1–8)', () => {
    for (let i = 0; i < 10; i++) A.addPart(store);
    expect(S().song.parts.length).toBe(8);
    const last = [...S().song.parts].sort((a, b) => a.order - b.order).at(-1)!;
    A.movePart(store, last.id, -1);
    expect(S().song.parts.find((p) => p.id === last.id)!.order).toBe(6);
    enter(h1, 'C4');
    A.deletePart(store, h1);
    expect(S().song.notes.length).toBe(0);
    expect([...S().song.parts].map((p) => p.order).sort()).toEqual([0, 1, 2, 3, 4, 5, 6]);
  });

  it('every preset is well formed; saved presets round-trip', () => {
    for (const p of PRESETS) {
      expect(p.parts.length).toBeGreaterThanOrEqual(1);
      expect(p.parts.length).toBeLessThanOrEqual(8);
      for (const part of p.parts) expect(part.rangeLow).toBeLessThan(part.rangeHigh);
      expect(p.parts.filter((x) => x.isMelody).length).toBe(1);
    }
    const ttbb = getPreset('barbershop-ttbb')!;
    expect(ttbb.parts.map((x) => [x.name, x.clef, x.stemDir, x.staffGroup])).toEqual([
      ['Tenor', 'treble8vb', 'up', 'upper'],
      ['Lead', 'treble8vb', 'down', 'upper'],
      ['Baritone', 'bass', 'up', 'lower'],
      ['Bass', 'bass', 'down', 'lower'],
    ]);
    expect(getPreset('barbershop-ssaa')!.parts.map((x) => x.clef)).toEqual(['treble', 'treble', 'bass8va', 'bass8va']);
    const mine = presetFromParts('u1', 'Mine', S().song.parts);
    expect(partsFromPreset(mine, (p) => p + '1').map((p) => p.name)).toEqual(
      [...S().song.parts].sort((a, b) => a.order - b.order).map((p) => p.name),
    );
  });
});

describe('rows: range in use, octave toggles, chromatic rows', () => {
  it('shows only the range in use; octave toggles reveal and hide', () => {
    enter(melody, 'C4 E4 G4 C5');
    // the active (here: top) part's range C4–A5 together with the notes ± 3
    expect(inUseRange(S().song)).toEqual({ low: 57, high: 81 });
    // a lower active part brings its own range into use
    const h3 = [...S().song.parts].sort((a, b) => a.order - b.order)[3]!;
    expect(inUseRange(S().song, h3.id)).toEqual({ low: h3.rangeLow, high: 75 });
    A.octaveToggle(store, 'below', true);
    expect(visibleRange(S().song).low).toBe(45);
    expect(S().past.length).toBe(4); // view changes are not undoable edits
    A.octaveToggle(store, 'below', false);
    expect(S().song.view?.revealedLow).toBeUndefined();
    // a note in a revealed octave puts it in use
    A.octaveToggle(store, 'below', true);
    A.addNote(store, { partId: h1, start: 0, midi: 43, dur: PPQ });
    expect(visibleRange(S().song).low).toBe(40);
  });

  it('empty song: the active part range; lanes carry collapsed slots between whole steps', () => {
    const song = S().song;
    expect(inUseRange(song, melody)).toEqual({ low: 60, high: 81 });
    const lanes = gridLanes(rowVisibility(song), { low: 60, high: 72 });
    expect(lanes.map((l) => (l.kind === 'slot' ? `·${l.midi}` : `${l.midi}`)).join(' ')).toBe(
      '72 71 ·70 69 ·68 67 ·66 65 64 ·63 62 ·61 60',
    );
    A.toggleChromatic(store, 6);
    const l2 = gridLanes(rowVisibility(S().song), { low: 60, high: 72 });
    expect(l2.find((l) => l.midi === 66)).toMatchObject({ kind: 'row', collapsible: true });
    A.toggleAllChromatic(store);
    expect(gridLanes(rowVisibility(S().song), { low: 60, high: 72 }, true).length).toBe(13);
  });
});

describe('quick chords', () => {
  it('C major: diatonic triads, V7 and secondary dominants', () => {
    const k = keyInfo({ start: 0, tonicPc: 0, tonicSpelling: 'C', mode: 'major' });
    expect(quickChords(k).map((q) => `${q.roman}=${declaredName(q.chord, k, DEFAULT_SETTINGS)}`)).toEqual([
      'I=C', 'ii=Dm', 'iii=Em', 'IV=F', 'V=G', 'vi=Am', 'vii°=Bdim', 'V7=G7',
      'V7/ii=A7', 'V7/iii=B7', 'V7/IV=C7', 'V7/V=D7', 'V7/vi=E7',
    ]);
  });
  it('A minor: i ii° III iv v VI VII, V7 = E7', () => {
    const k = keyInfo({ start: 0, tonicPc: 9, tonicSpelling: 'A', mode: 'minor' });
    const q = quickChords(k).map((x) => `${x.roman}=${declaredName(x.chord, k, DEFAULT_SETTINGS)}`);
    expect(q.slice(0, 8)).toEqual(['i=Am', 'ii°=Bdim', 'III=C', 'iv=Dm', 'v=Em', 'VI=F', 'VII=G', 'V7=E7']);
  });
});

describe('performance', () => {
  it('an edit on a large song (8 parts × 128 bars) stays well under budget', () => {
    resetIds();
    const song = createSong({ lengthTicks: 128 * BAR });
    for (let i = 0; i < 8; i++) {
      song.parts.push({ id: `p${i}`, name: `P${i}`, abbrev: `P${i}`, color: '#000', clef: 'treble', rangeLow: 40, rangeHigh: 90, isMelody: i === 0, order: i });
    }
    song.chordSpans = Array.from({ length: 128 }, (_, i) => makeChordSpan(i * BAR, (i + 1) * BAR, declared(['C', 'F', 'G7', 'Am'][i % 4]!)));
    for (let i = 0; i < 8; i++) for (let t = 0; t < 128 * BAR; t += PPQ) song.notes.push({ id: `n${i}_${t}`, partId: `p${i}`, start: t, dur: PPQ, midi: 48 + i * 4 + ((t / PPQ) % 5) });
    const big = createEditorStore(song);
    const times: number[] = [];
    for (let k = 0; k < 60; k++) {
      const t0 = performance.now();
      A.moveNote(big, `n3_${(k * 7 % 500) * PPQ}`, 0, 1);
      times.push(performance.now() - t0);
    }
    times.sort((a, b) => a - b);
    const median = times[30]!;
    // §5.1: < 2 ms per edit for the re-analysis; the whole edit (Immer + diff + analysis) is measured here
    expect(median).toBeLessThan(8);
    console.log(`edit median ${median.toFixed(2)} ms, p95 ${times[57]!.toFixed(2)} ms, notes ${song.notes.length}`);
  });
});
