/**
 * Version D: playback schedule (§8) and lyric editing (§7), pure parts.
 */
import { describe, expect, it } from 'vitest';
import { analyzeSong } from '../src/engine/analysis';
import { barbershopStress } from '../src/model/fixtures/barbershopStress';
import { jesusLovesMe } from '../src/model/fixtures/jesusLovesMe';
import { rowYourBoat } from '../src/model/fixtures/rowYourBoat';
import type { Song } from '../src/model/types';
import { PPQ } from '../src/model/types';
import {
  auditionTones,
  clicks,
  closeVoicing,
  DEFAULT_MIX,
  measureRange,
  mixFor,
  partGains,
  playEnd,
  secondsPerTick,
  soundingEvents,
  soundingInSpan,
  windowEvents,
} from '../src/playback/schedule';
import * as A from '../src/state/actions';
import { createEditorStore, redo, undo } from '../src/state/store';
import { BAR } from './helpers';

const withMix = (song: Song, mix: Partial<typeof DEFAULT_MIX>): Song => ({ ...song, view: { ...song.view, playback: mix } });

describe('mix: mute, solo, learning mode', () => {
  const song = jesusLovesMe();

  it('defaults: everything at full level, ooh samples', () => {
    expect(mixFor(song)).toEqual(DEFAULT_MIX);
    expect([...partGains(song, mixFor(song))]).toEqual([
      ['melody', 1],
      ['h1', 1],
    ]);
  });

  it('learning mode: the chosen part at 100 %, the others at 30 % by default', () => {
    const mix = mixFor(withMix(song, { learnPartId: 'h1' }));
    expect(mix.learnLevel).toBe(0.3);
    expect(Object.fromEntries(partGains(song, mix))).toEqual({ melody: 0.3, h1: 1 });
    expect(Object.fromEntries(partGains(song, { ...mix, learnLevel: 0.5 }))).toEqual({ melody: 0.5, h1: 1 });
  });

  it('mute and solo silence parts; learning applies to what is still audible', () => {
    expect(Object.fromEntries(partGains(song, { ...DEFAULT_MIX, muted: ['h1'] }))).toEqual({ melody: 1, h1: 0 });
    expect(Object.fromEntries(partGains(song, { ...DEFAULT_MIX, solo: ['h1'] }))).toEqual({ melody: 0, h1: 1 });
    expect(Object.fromEntries(partGains(song, { ...DEFAULT_MIX, solo: ['h1'], learnPartId: 'melody' }))).toEqual({ melody: 0, h1: 0.3 });
    expect(Object.fromEntries(partGains(song, { ...DEFAULT_MIX, muted: ['melody'], learnPartId: 'melody' }))).toEqual({ melody: 0, h1: 0.3 });
  });

  it('saved mixes are cleaned: unknown parts dropped, level clamped', () => {
    const m = mixFor(withMix(song, { muted: ['gone', 'h1'], solo: ['x'], learnPartId: 'gone', learnLevel: 7, sound: 'synth' }));
    expect(m).toEqual({ muted: ['h1'], solo: [], learnPartId: null, learnLevel: 1, sound: 'synth' });
  });
});

describe('schedule', () => {
  it('the fixture: 14 melody and 7 harmony events, in time order, 10 s at ♩ = 96', () => {
    const song = jesusLovesMe();
    const ev = soundingEvents(song);
    expect(ev.filter((e) => e.partId === 'melody')).toHaveLength(14);
    expect(ev.filter((e) => e.partId === 'h1')).toHaveLength(7);
    expect(ev[0]).toMatchObject({ tick: 0, midi: 60, dur: PPQ }); // H1 C4 sorts below the melody G4
    expect(ev[1]).toMatchObject({ tick: 0, midi: 67, dur: PPQ });
    expect(ev.every((e, i) => i === 0 || ev[i - 1]!.tick <= e.tick)).toBe(true);
    // arithmetic: 4 bars × 4 beats × 480 ticks × 60 / (96 × 480) s = 16 × 0.625 s = 10 s
    expect(playEnd(song) * secondsPerTick(song.tempoBpm)).toBeCloseTo(10, 9);
  });

  it('explicit ties sound as one held note', () => {
    const song = jesusLovesMe();
    const [a, b] = song.notes.filter((n) => n.partId === 'melody').slice(5, 7); // G4 G4h in bar 2
    a!.tieToNext = true;
    expect(a!.midi).toBe(b!.midi);
    const ev = soundingEvents(song).filter((e) => e.partId === 'melody');
    expect(ev).toHaveLength(13);
    expect(ev.find((e) => e.noteId === a!.id)).toMatchObject({ tick: a!.start, dur: 3 * PPQ });
  });

  it('playing from the middle of a note starts that note there; a window cuts notes at its end', () => {
    const ev = soundingEvents(jesusLovesMe());
    const w = windowEvents(ev, BAR + 2 * PPQ + PPQ / 2, 2 * BAR + PPQ);
    // bar 2 beat 3½: the melody G4h and the H1 C5h are half way through
    expect(w.slice(0, 2).map((e) => [e.tick, e.dur, e.midi])).toEqual([
      [BAR + 2.5 * PPQ, 1.5 * PPQ, 67],
      [BAR + 2.5 * PPQ, 1.5 * PPQ, 72],
    ]);
    expect(w.at(-1)).toMatchObject({ tick: 2 * BAR, dur: PPQ, midi: 69 });
  });

  it('metronome: quarter notes in 4/4, dotted quarters in 6/8, accents on downbeats, pickup unaccented', () => {
    const jlm = jesusLovesMe();
    const c = clicks(jlm, 0, playEnd(jlm));
    expect(c).toHaveLength(16);
    expect(c.filter((k) => k.accent).map((k) => k.tick)).toEqual([0, BAR, 2 * BAR, 3 * BAR]);

    const round = rowYourBoat();
    const r = clicks(round, 0, 2 * 3 * PPQ);
    expect(r).toEqual([
      { tick: 0, accent: true },
      { tick: 1.5 * PPQ, accent: false },
      { tick: 3 * PPQ, accent: true },
      { tick: 4.5 * PPQ, accent: false },
    ]);

    const bbs = barbershopStress(); // one-beat pickup in 4/4
    expect(clicks(bbs, 0, PPQ + BAR).slice(0, 3)).toEqual([
      { tick: 0, accent: false },
      { tick: PPQ, accent: true },
      { tick: 2 * PPQ, accent: false },
    ]);
  });

  it('loop range without a selection is the measure at the cursor', () => {
    expect(measureRange(jesusLovesMe(), BAR + 5)).toEqual([BAR, 2 * BAR]);
    expect(measureRange(barbershopStress(), 10)).toEqual([0, PPQ]);
  });
});

describe('chord-label audition', () => {
  it('declared tones in close position around C4; slash bass below', () => {
    expect(closeVoicing(0, [0, 4, 7])).toEqual([60, 64, 67]); // C4 E4 G4
    expect(closeVoicing(5, [0, 4, 7])).toEqual([53, 57, 60]); // F3 A3 C4 (mean 56.7 is nearer 60 than 68.7)
    expect(closeVoicing(7, [0, 4, 7, 10])).toEqual([55, 59, 62, 65]); // G3 B3 D4 F4
    expect(closeVoicing(2, [0, 4, 7, 10])).toEqual([50, 54, 57, 60]); // D3 F#3 A3 C4
    expect(closeVoicing(0, [0, 4, 7], 4)).toEqual([52, 60, 64, 67]); // C/E: E3 under C4 E4 G4
    expect(closeVoicing(0, [0, 4, 7, 14])).toEqual([60, 62, 64, 67]); // the 9th folds into the octave
  });

  it('a tap plays the declared chord; long-press plays what the parts sing', () => {
    const song = jesusLovesMe();
    const a = analyzeSong(song);
    expect(auditionTones(a.spans[0]!)).toEqual([60, 64, 67]);
    expect(auditionTones(a.spans[1]!)).toEqual([53, 57, 60]);
    expect(soundingInSpan(song, a, a.spans[0]!.start, a.spans[0]!.end)).toEqual([
      { partId: 'h1', midi: 60 },
      { partId: 'melody', midi: 67 },
    ]);
    expect(soundingInSpan(song, a, a.spans[1]!.start, a.spans[1]!.end)).toEqual([{ partId: 'melody', midi: 69 }]);
  });

  it('an undeclared span plays its derived reading', () => {
    const song = jesusLovesMe();
    song.chordSpans[0] = { id: song.chordSpans[0]!.id, start: 0, end: 2 * BAR };
    const a = analyzeSong(song);
    expect(a.spans[0]!.derived).toBe(true);
    expect(auditionTones(a.spans[0]!)).toEqual([60, 64, 67]); // derived C (the D is an auto passing tone)
  });
});

describe('lyric editing (§7)', () => {
  it('add, edit, duplicate to a part at an offset, delete: each one undo step', () => {
    const store = createEditorStore(jesusLovesMe());
    const n0 = store.getState().song.lyricPhrases.length;
    const id = A.addLyricPhrase(store, { start: 0, end: BAR, text: '  la  la la la ', partIds: 'all', verse: 2 });
    let p = store.getState().song.lyricPhrases.find((x) => x.id === id)!;
    expect(p).toMatchObject({ text: 'la la la la', partIds: 'all', verse: 2 });

    A.updateLyricPhrase(store, id, { partIds: ['h1'], verse: 0 });
    p = store.getState().song.lyricPhrases.find((x) => x.id === id)!;
    expect(p).toMatchObject({ partIds: ['h1'], verse: 1 });

    const copy = A.duplicateLyricPhrase(store, id, 'melody', 2 * BAR)!;
    const c = store.getState().song.lyricPhrases.find((x) => x.id === copy)!;
    expect(c).toMatchObject({ start: 2 * BAR, end: 3 * BAR, partIds: ['melody'], text: 'la la la la' });

    A.deleteLyricPhrase(store, id);
    expect(store.getState().song.lyricPhrases.map((x) => x.id)).not.toContain(id);
    expect(store.getState().song.lyricPhrases).toHaveLength(n0 + 1);

    undo(store);
    undo(store);
    undo(store);
    expect(store.getState().song.lyricPhrases.find((x) => x.id === id)).toMatchObject({ partIds: 'all', verse: 2 });
    undo(store);
    expect(store.getState().song.lyricPhrases).toHaveLength(n0);
    redo(store);
    expect(store.getState().song.lyricPhrases).toHaveLength(n0 + 1);
  });

  it('the playback mix is saved with the song but is not an undo step', () => {
    const store = createEditorStore(jesusLovesMe());
    A.setPlaybackMix(store, { learnPartId: 'h1' });
    expect(mixFor(store.getState().song).learnPartId).toBe('h1');
    expect(store.getState().past).toHaveLength(0);
    A.setTempo(store, 120);
    A.setTempo(store, 126);
    expect(store.getState().song.tempoBpm).toBe(126);
    expect(store.getState().past).toHaveLength(1); // a tempo drag is one step
    undo(store);
    expect(store.getState().song.tempoBpm).toBe(96);
  });
});
