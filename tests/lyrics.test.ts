/**
 * Version D "done when": lyrics export under the correct parts, including a
 * round test (§7, §9.1). Checked on the generated MusicXML (the preview and
 * the PDF are rendered from the same XML).
 */
import { describe, expect, it } from 'vitest';
import { generateMusicXml } from '../src/export';
import { parseLyricText, placeLyrics } from '../src/engine/lyrics';
import { jesusLovesMe } from '../src/model/fixtures/jesusLovesMe';
import { ROUND_TEXT, rowYourBoat } from '../src/model/fixtures/rowYourBoat';
import type { Song } from '../src/model/types';
import { PPQ } from '../src/model/types';
import * as A from '../src/state/actions';
import { createEditorStore } from '../src/state/store';
import { renderMusicXml } from './verovio';

const OPTS = { encodingDate: '2026-12-16' } as const;

interface Syl {
  part: string;
  measure: string;
  voice: string;
  number: string;
  name: string | undefined;
  text: string;
  step: string;
}

/** Every <lyric> with its part, measure, voice and pitch step (a small reader, no xmllint needed). */
function lyricsOf(xml: string): Syl[] {
  const out: Syl[] = [];
  for (const pm of xml.matchAll(/<part id="([^"]+)">([\s\S]*?)<\/part>/g)) {
    for (const mm of pm[2]!.matchAll(/<measure number="([^"]+)"[^>]*>([\s\S]*?)<\/measure>/g)) {
      for (const nm of mm[2]!.matchAll(/<note\b[^>]*>([\s\S]*?)<\/note>/g)) {
        const note = nm[1]!;
        const voice = /<voice>(\d+)<\/voice>/.exec(note)?.[1] ?? '';
        const step = /<step>([A-G])<\/step>/.exec(note)?.[1] ?? '';
        for (const lm of note.matchAll(/<lyric number="(\d+)"(?: name="([^"]*)")?[^>]*>([\s\S]*?)<\/lyric>/g)) {
          const text = /<text>([^<]*)<\/text>/.exec(lm[3]!)?.[1];
          if (text !== undefined) out.push({ part: pm[1]!, measure: mm[1]!, voice, number: lm[1]!, name: lm[2], text, step });
        }
      }
    }
  }
  return out;
}

const words = (s: Syl[]): string => s.map((x) => x.text).join(' ');
const SYLLABLES = parseLyricText(ROUND_TEXT).length;

describe('round: one phrase copied to each voice two measures later', () => {
  const song = rowYourBoat();

  it('every voice gets the whole text on its own notes, with no count warnings', () => {
    expect(SYLLABLES).toBe(27);
    const pl = placeLyrics(song);
    expect(pl.warnings).toEqual([]);
    for (const v of ['v1', 'v2', 'v3', 'v4']) {
      const notes = song.notes.filter((n) => n.partId === v).sort((a, b) => a.start - b.start);
      expect(notes).toHaveLength(27);
      expect(notes.map((n) => pl.byNote.get(n.id)?.[0]?.partId)).toEqual(Array(27).fill(v));
    }
  });

  it('one staff per part: each voice’s first “Row,” sits in its entry measure (1, 3, 5, 7)', () => {
    const [f] = generateMusicXml(song, { ...OPTS, layout: 'perPart' });
    const syl = lyricsOf(f!.xml);
    const parts = [...new Set(syl.map((s) => s.part))];
    expect(parts).toHaveLength(4);
    parts.forEach((p, i) => {
      const mine = syl.filter((s) => s.part === p);
      expect(mine).toHaveLength(27);
      expect(mine[0]).toMatchObject({ measure: String(2 * i + 1), text: 'Row,', step: 'C', number: '1' });
      expect(mine.at(-1)).toMatchObject({ measure: String(2 * i + 8), text: 'dream.', step: 'C' });
      expect(words(mine)).toBe('Row, row, row your boat, gent ly down the stream. Mer ri ly, mer ri ly, mer ri ly, mer ri ly, life is but a dream.');
    });
  });

  it('close score: two voices per staff with different rhythms get their own named lines', () => {
    const grouped: Song = {
      ...song,
      parts: song.parts.map((p) => ({ ...p, staffGroup: p.order < 2 ? 'upper' : 'lower', stemDir: p.order % 2 ? 'down' : 'up' })),
    };
    const [f] = generateMusicXml(grouped, { ...OPTS, layout: 'closeScore' });
    const syl = lyricsOf(f!.xml);
    const [upper, lower] = [...new Set(syl.map((s) => s.part))];
    const line = (part: string, voice: string) => syl.filter((s) => s.part === part && s.voice === voice);
    expect(line(upper!, '1').every((s) => s.number === '1' && s.name === 'Voice 1')).toBe(true);
    expect(line(upper!, '2').every((s) => s.number === '2' && s.name === 'Voice 2')).toBe(true);
    expect(line(lower!, '1').every((s) => s.name === 'Voice 3')).toBe(true);
    expect(line(lower!, '2').every((s) => s.name === 'Voice 4')).toBe(true);
    expect(line(upper!, '2')[0]).toMatchObject({ measure: '3', text: 'Row,' });
    expect(line(lower!, '1')[0]).toMatchObject({ measure: '5', text: 'Row,' });
    expect(line(lower!, '2')[0]).toMatchObject({ measure: '7', text: 'Row,' });
    for (const v of [line(upper!, '1'), line(upper!, '2'), line(lower!, '1'), line(lower!, '2')]) expect(v).toHaveLength(27);
  });

  it('part sheets: each sheet carries only its own voice’s lyrics', () => {
    const files = generateMusicXml(song, { ...OPTS, layout: 'partSheets' });
    expect(files).toHaveLength(4);
    files.forEach((f, i) => {
      const syl = lyricsOf(f.xml);
      expect(syl).toHaveLength(27);
      expect(syl[0]).toMatchObject({ measure: String(2 * i + 1), text: 'Row,' });
    });
  });

  it('built through the editor: “duplicate to part at offset” makes the same round', () => {
    const store = createEditorStore(rowYourBoat());
    const s0 = store.getState().song;
    // keep voice 1's phrase only, then copy it to voices 2–4
    for (const p of s0.lyricPhrases.slice(1)) A.deleteLyricPhrase(store, p.id);
    const M = 3 * PPQ;
    for (const [v, k] of [['v2', 2], ['v3', 4], ['v4', 6]] as const) A.duplicateLyricPhrase(store, 'lr1', v, k * M);
    const viaEditor = lyricsOf(generateMusicXml(store.getState().song, { ...OPTS, layout: 'perPart' })[0]!.xml);
    const fixture = lyricsOf(generateMusicXml(rowYourBoat(), { ...OPTS, layout: 'perPart' })[0]!.xml);
    expect(viaEditor).toEqual(fixture);
  });

  it('Verovio engraves the lyrics: 4 × 27 syllables, no errors', async () => {
    const [f] = generateMusicXml(song, { ...OPTS, layout: 'perPart', hiddenDegrees: 'omit' });
    const r = await renderMusicXml(f!.xml);
    expect(r.ok).toBe(true);
    expect(r.errors).toEqual([]);
    expect((r.svgs.join('').match(/class="syl"/g) ?? []).length).toBe(4 * 27);
  });
});

describe('per-part assignment on the §13 fixture', () => {
  it('phrase 1 under Melody and Harmony 1, phrase 2 under Melody only, in every layout', () => {
    const song = jesusLovesMe();
    const per = lyricsOf(generateMusicXml(song, { ...OPTS, layout: 'perPart' })[0]!.xml);
    const [mel, h1] = [...new Set(per.map((s) => s.part))];
    expect(words(per.filter((s) => s.part === mel))).toBe('Je sus loves me this I know for the Bi ble tells me so');
    expect(words(per.filter((s) => s.part === h1))).toBe('Je sus loves me this I know');
    const sheets = generateMusicXml(song, { ...OPTS, layout: 'partSheets' }).map((f) => words(lyricsOf(f.xml)));
    expect(sheets).toEqual(['Je sus loves me this I know for the Bi ble tells me so', 'Je sus loves me this I know']);
    expect(placeLyrics(song).warnings).toEqual([]);
  });
});
