/**
 * §4.2 row labels, §11: rowLabel caches spellings per span analysis so an edit
 * re-spells only the re-analyzed spans. It must always agree with spelling the
 * whole song from scratch — including after undo/redo, whose cloned note objects
 * once made melodic spelling read the wrong neighbour.
 */
import { describe, expect, it } from 'vitest';
import { analyzeSong, type SongAnalysis } from '../src/engine/analysis';
import { declaredMask } from '../src/engine/naming';
import { has, pc } from '../src/engine/pcset';
import { spellInKey } from '../src/engine/pitch';
import { rowLabel, spellNote } from '../src/engine/spelling';
import { spellReading } from '../src/engine/naming';
import { getTemplate } from '../src/engine/templates';
import { perfSong } from '../src/model/fixtures/perfSong';
import * as A from '../src/state/actions';
import { createEditorStore, undo } from '../src/state/store';

/** The whole-song definition: every spelled occurrence (notes and declared chord tones) agrees → that spelling. */
function reference(a: SongAnalysis, p: number): string {
  const key = a.spans[0]!.key;
  if (has(key.diatonicMask, p)) return spellInKey(p, key);
  const seen = new Set<string>();
  for (const n of a.song.notes) if (pc(n.midi) === p) seen.add(spellNote(a, n));
  for (const s of a.spans) {
    const d = s.spanRef.declared;
    if (d && has(declaredMask(d), p)) {
      const sp = spellReading(d.rootSpelling, d.rootPc, getTemplate(d.template), []).get(p);
      if (sp) seen.add(sp);
    }
  }
  return seen.size === 1 ? [...seen][0]! : spellInKey(p, key);
}

const labels = (a: SongAnalysis) => Array.from({ length: 12 }, (_, p) => rowLabel(a, p, a.spans[0]!.key));
const refs = (a: SongAnalysis) => Array.from({ length: 12 }, (_, p) => reference(a, p));

describe('row labels with per-span caching', () => {
  it('match the whole-song spelling after every kind of edit', () => {
    const store = createEditorStore(perfSong(16, 4));
    const check = (what: string) => {
      const a = store.getState().analysis;
      const cold = analyzeSong(a.song);
      // the incrementally maintained analysis spells every note as a fresh one does (undo/redo included)
      expect(a.song.notes.map((n) => spellNote(a, n)), `${what}: note spellings`).toEqual(a.song.notes.map((n) => spellNote(cold, n)));
      expect(labels(a), what).toEqual(refs(cold));
      expect(labels(cold), `${what} (cold)`).toEqual(refs(cold));
    };
    check('initial');
    const parts = [...store.getState().song.parts].sort((x, y) => x.order - y.order);
    const notesOf = (i: number) => store.getState().analysis.index.byPart.get(parts[i]!.id)!;
    const labelsSeen = new Set<string>();
    // rising chromatic step (C# by direction), then the same pc falling (Db) elsewhere: labels must flip to the key spelling
    for (let k = 0; k < 12; k++) {
      const n = notesOf(k % 4)[10 + k * 3]!;
      A.moveNote(store, n.id, 0, k % 2 ? -1 : 1);
      check(`move ${k}`);
      labels(store.getState().analysis).forEach((l) => labelsSeen.add(l));
    }
    const spans = store.getState().analysis.spans;
    A.pickChord(store, spans[5]!.spanId, { rootPc: 9, rootSpelling: 'A', template: '7' });
    check('A7');
    A.pickChord(store, spans[9]!.spanId, { rootPc: 1, rootSpelling: 'Db', template: 'maj' });
    check('Db');
    const victim = notesOf(1)[20]!;
    A.deleteNote(store, victim.id);
    check('delete');
    const id = A.addNote(store, { partId: parts[2]!.id, start: 8 * 1920 + 240, midi: 61, dur: 240 });
    check('add C#/Db');
    A.moveNote(store, id, 480, 2);
    check('move it on');
    for (let i = 0; i < 6; i++) {
      undo(store);
      check(`undo ${i}`);
    }
    // the edits above did reach chromatic rows with both kinds of label
    expect([...labelsSeen].some((l) => l.includes('#'))).toBe(true);
  });
});
