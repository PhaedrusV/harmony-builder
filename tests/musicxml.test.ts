import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { generateMusicXml, type ScoreLayout } from '../src/export';
import { splitMetric } from '../src/export/musicxml/durations';
import { measures } from '../src/engine/meter';
import { barbershopStress } from '../src/model/fixtures/barbershopStress';
import { jesusLovesMe } from '../src/model/fixtures/jesusLovesMe';
import { createSong } from '../src/model/factory';
import { PPQ } from '../src/model/types';
import { renderMusicXml, verovioAttacks } from './verovio';
import type { Song } from '../src/model/types';

const SCHEMA = join(__dirname, 'schema', 'musicxml.xsd');
const hasXmllint = (() => {
  try {
    execFileSync('xmllint', ['--version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
})();
const tmp = mkdtempSync(join(tmpdir(), 'hb-xml-'));
let fileNo = 0;
function save(xml: string): string {
  const p = join(tmp, `f${fileNo++}.musicxml`);
  writeFileSync(p, xml);
  return p;
}
/** Validate against the MusicXML 4.0 XSD (vendored in tests/schema). */
function validate(xml: string): void {
  if (!hasXmllint) return;
  execFileSync('xmllint', ['--noout', '--nonet', '--schema', SCHEMA, save(xml)], { stdio: 'pipe' });
}
/** Evaluate an XPath expression with xmllint. */
function xpath(xml: string, expr: string): string {
  return execFileSync('xmllint', ['--nonet', '--xpath', expr, save(xml)], { encoding: 'utf8' }).trim();
}
const count = (xml: string, expr: string): number => Number(xpath(xml, `count(${expr})`));
const noteheads = (svg: string): number => (svg.match(/class="note"/g) ?? []).length;

const OPTS = { encodingDate: '2026-12-14' } as const;

/** The model's note attacks as "quarterOnset:midi" (explicitly tied-into notes excluded). */
function modelAttacks(song: Song, partIds?: string[]): string[] {
  const notes = song.notes.filter((n) => !partIds || partIds.includes(n.partId));
  const tiedInto = new Set(
    notes
      .filter((n) => n.tieToNext)
      .map((n) => notes.find((m) => m.partId === n.partId && m.start === n.start + n.dur && m.midi === n.midi)?.id),
  );
  return notes.filter((n) => !tiedInto.has(n.id)).map((n) => `${n.start / PPQ}:${n.midi}`).sort();
}

describe('test harness sanity (negative controls)', () => {
  it('the Verovio log check reports problems Verovio notices', async () => {
    // Verovio's MusicXML importer is lenient (it accepts even plain text when
    // told the input is MusicXML), so the log is a weak gate on its own; the
    // XSD validation and the attack round-trip below carry most of the weight.
    const noAttributes =
      '<?xml version="1.0"?><score-partwise version="4.0"><part-list><score-part id="P1"><part-name>x</part-name></score-part></part-list>' +
      '<part id="P1"><measure number="1"><note><pitch><step>C</step><octave>4</octave></pitch><duration>1</duration><type>quarter</type></note></measure></part></score-partwise>';
    const r = await renderMusicXml(noAttributes);
    expect(r.warnings.length).toBeGreaterThan(0);
  });
  it.skipIf(!hasXmllint)('the XSD check rejects a misordered note', () => {
    const [f] = generateMusicXml(jesusLovesMe(), OPTS);
    const broken = f!.xml.replace(/<duration>1<\/duration>\s*<voice>1<\/voice>/, '<voice>1</voice><duration>1</duration>');
    expect(() => validate(broken)).toThrow();
  });
  it('the attack round-trip notices a missing tie', async () => {
    const song = barbershopStress();
    const [f] = generateMusicXml(song, { ...OPTS, layout: 'closeScore', hiddenDegrees: 'omit' });
    const broken = f!.xml.replace(/<tie type="(start|stop)"\/>/g, '').replace(/<tied type="(start|stop)"\/>/g, '');
    expect(await verovioAttacks(broken)).not.toEqual(modelAttacks(song));
  });
});

describe('metric splitting', () => {
  const m44 = measures(createSong())[0]!;
  const m34 = measures(createSong({ meterSpans: [{ start: 0, beats: 3, beatUnit: 4 }] }))[0]!;
  const m68 = measures(createSong({ meterSpans: [{ start: 0, beats: 6, beatUnit: 8 }] }))[0]!;
  const q = PPQ;
  const split = (m: typeof m44, off: number, dur: number) => splitMetric(m, off, dur).map((p) => [p.off / q, p.dur / q]);

  it('keeps well-placed values whole', () => {
    expect(split(m44, 0, 4 * q)).toEqual([[0, 4]]);
    expect(split(m44, 0, 3 * q)).toEqual([[0, 3]]); // dotted half on 1
    expect(split(m44, 0, 1.5 * q)).toEqual([[0, 1.5]]); // dotted quarter on 1
    expect(split(m44, 2 * q, 2 * q)).toEqual([[2, 2]]); // half on 3
    expect(split(m44, 0.25 * q, 0.5 * q)).toEqual([[0.25, 0.5]]); // 16th–8th–16th syncopation
    expect(split(m34, q, 2 * q)).toEqual([[1, 2]]); // half on beat 2 of 3/4
  });
  it('shows beat 3 in 4/4 and the beat after an off-beat start', () => {
    expect(split(m44, q, 2 * q)).toEqual([
      [1, 1],
      [2, 1],
    ]);
    expect(split(m44, 0.5 * q, q)).toEqual([
      [0.5, 0.5],
      [1, 0.5],
    ]);
    expect(split(m44, 0, 2.5 * q)).toEqual([
      [0, 2],
      [2, 0.5],
    ]);
  });
  it('6/8: quarter–eighth is fine, a quarter across the dotted-quarter beat is split', () => {
    expect(split(m68, 0, q)).toEqual([[0, 1]]);
    expect(split(m68, q, q)).toEqual([
      [1, 0.5],
      [1.5, 0.5],
    ]);
  });
});

describe('fixture export', () => {
  const song = jesusLovesMe();
  const layouts: ScoreLayout[] = ['perPart', 'closeScore', 'partSheets'];

  for (const layout of layouts) {
    it(`${layout}: valid MusicXML 4.0 that Verovio renders without errors`, async () => {
      const files = generateMusicXml(song, { ...OPTS, layout, hiddenDegrees: 'omit' });
      expect(files).toHaveLength(layout === 'partSheets' ? 2 : 1);
      let heads = 0;
      for (const f of files) {
        validate(generateMusicXml(song, { ...OPTS, layout }).find((g) => g.name === f.name)!.xml);
        const r = await renderMusicXml(f.xml);
        expect(r.ok).toBe(true);
        expect(r.errors).toEqual([]);
        expect(r.pages).toBe(1);
        expect(r.warnings).toEqual([]);
        heads += r.svgs.reduce((n, s) => n + noteheads(s), 0);
        // Verovio's own reading of every attack (onset + pitch) equals the model
        expect(await verovioAttacks(f.xml)).toEqual(modelAttacks(song, f.partIds));
      }
      expect(heads).toBe(21); // 14 melody + 7 harmony
    });
  }

  it.skipIf(!hasXmllint)('writes key, time, clef, tempo, title, chord symbols and lyrics', () => {
    const [f] = generateMusicXml(song, OPTS);
    const x = f!.xml;
    expect(xpath(x, 'string(//work-title)')).toBe('Jesus Loves Me');
    expect(count(x, '//credit[credit-type="title"]')).toBe(1);
    expect(xpath(x, 'string(//part[1]/measure[1]/attributes/key/fifths)')).toBe('0');
    expect(xpath(x, 'string(//part[1]/measure[1]/attributes/time/beats)')).toBe('4');
    expect(xpath(x, 'string(//part[1]/measure[1]//sound/@tempo)')).toBe('96');
    expect(count(x, '//harmony')).toBe(3);
    expect(xpath(x, 'string(//part[1]/measure[4]/harmony/root/root-step)')).toBe('C');
    // the third span starts on beat 2 of bar 4: harmony sits right before the 2nd note
    expect(count(x, '//part[1]/measure[4]/harmony/preceding-sibling::note')).toBe(1);
    expect(count(x, '//part[1]//lyric')).toBe(14);
    expect(count(x, '//part[2]//lyric')).toBe(7);
    expect(xpath(x, 'string(//part[1]/measure[1]/note[1]/lyric/syllabic)')).toBe('begin');
    expect(count(x, '//part[2]/measure[3]/note/rest[@measure="yes"]')).toBe(1);
    expect(count(x, '//measure[last()]/barline/bar-style[.="light-heavy"]')).toBe(2);
  });

  it('options: no chord symbols, no lyrics, no title block, selected parts', () => {
    const [f] = generateMusicXml(song, { ...OPTS, chordSymbols: false, lyrics: false, titleBlock: false, partIds: ['h1'] });
    expect(f!.xml).not.toContain('<harmony');
    expect(f!.xml).not.toContain('<lyric');
    expect(f!.xml).not.toContain('<credit');
    expect(f!.xml).toContain('<part-name>Harmony 1</part-name>');
    expect(f!.xml).not.toContain('<part-name>Melody</part-name>');
  });

  it('part sheets: one score per part with its own lyrics', () => {
    const files = generateMusicXml(song, { ...OPTS, layout: 'partSheets' });
    expect(files.map((f) => f.name)).toEqual(['Jesus Loves Me - Melody', 'Jesus Loves Me - Harmony 1']);
    expect((files[1]!.xml.match(/<lyric /g) ?? []).length).toBe(7);
    expect(files[1]!.xml).toContain('<credit-type>part name</credit-type>');
  });

  it('is deterministic', () => {
    expect(generateMusicXml(song, OPTS)[0]!.xml).toBe(generateMusicXml(song, OPTS)[0]!.xml);
  });
});

describe('close-score stress export (TTBB, B♭, pickup)', () => {
  const song = barbershopStress();
  const [close] = generateMusicXml(song, { ...OPTS, layout: 'closeScore' });
  const x = close!.xml;

  it('valid and renders in Verovio without errors', async () => {
    validate(x);
    const [forVerovio] = generateMusicXml(song, { ...OPTS, layout: 'closeScore', hiddenDegrees: 'omit' });
    const r = await renderMusicXml(forVerovio!.xml);
    expect(r.errors).toEqual([]);
    expect(r.warnings).toEqual([]);
    expect(await verovioAttacks(forVerovio!.xml)).toEqual(modelAttacks(song));
    const total = r.svgs.reduce((n, s) => n + noteheads(s), 0);
    // tenor 8 notes + 1 tied continuation, lead 16 + 1 split dotted quarter, bari 7, bass 7
    expect(total).toBe(9 + 17 + 7 + 7);
  });

  it.skipIf(!hasXmllint)('maps staff groups to two parts with voices 1↑ and 2↓', () => {
    expect(count(x, '//score-part')).toBe(2);
    expect(xpath(x, 'string(//score-part[1]/part-name)')).toBe('Tenor / Lead');
    expect(xpath(x, 'string(//part[1]/measure[1]/attributes/clef/clef-octave-change)')).toBe('-1');
    expect(xpath(x, 'string(//part[2]/measure[1]/attributes/clef/sign)')).toBe('F');
    expect(count(x, '//note[voice="1"][stem="down"]')).toBe(0);
    expect(count(x, '//note[voice="2"][stem="up"]')).toBe(0);
    expect(count(x, '//measure[@number="1"]/backup')).toBe(2);
  });

  it.skipIf(!hasXmllint)('pickup, key signature, ties across the barline, accidentals, beams', () => {
    expect(xpath(x, 'string(//part[1]/measure[1]/@number)')).toBe('0');
    expect(xpath(x, 'string(//part[1]/measure[1]/@implicit)')).toBe('yes');
    expect(xpath(x, 'string(//part[1]/measure[1]/attributes/key/fifths)')).toBe('-2');
    // tenor F4 tied from bar 1 into bar 2
    expect(count(x, '//part[1]/measure[@number="1"]/note[voice="1"]/tie[@type="start"]')).toBe(1);
    expect(count(x, '//part[1]/measure[@number="2"]/note[voice="1"]/tie[@type="stop"]')).toBe(1);
    // B natural in the lead (bar 2); E natural printed once per staff in bar 3
    expect(count(x, '//part[1]/measure[@number="2"]/note[pitch/step="B"]/accidental[.="natural"]')).toBe(1);
    expect(count(x, '//part[1]/measure[@number="3"]/note/accidental[.="natural"]')).toBe(1);
    // baritone's F♯ neighbour, spelled sharp
    expect(count(x, '//part[2]//note[pitch/step="F"][pitch/alter="1"]/accidental[.="sharp"]')).toBe(1);
    // the 16th run is double-beamed
    expect(count(x, '//part[1]/measure[@number="3"]/note/beam[@number="2"]')).toBe(4);
  });

  it.skipIf(!hasXmllint)('lyrics: shared lower-staff phrase printed once; upper voices get separate lines', () => {
    expect(count(x, '//part[2]//note[voice="2"]/lyric')).toBe(0);
    expect(count(x, '//part[2]//note[voice="1"]/lyric')).toBe(7);
    expect(count(x, '//part[1]//note[voice="1"]/lyric[@number="1"]')).toBeGreaterThan(0);
    expect(count(x, '//part[1]//note[voice="2"]/lyric[@number="2"][@name="Lead"]')).toBeGreaterThan(0);
    expect(count(x, '//lyric/extend[@type="start"]')).toBeGreaterThan(0);
  });

  it.skipIf(!hasXmllint)('one staff per part layout gives four parts', async () => {
    const [f] = generateMusicXml(song, { ...OPTS, layout: 'perPart' });
    validate(f!.xml);
    expect(await verovioAttacks(generateMusicXml(song, { ...OPTS, layout: 'perPart', hiddenDegrees: 'omit' })[0]!.xml)).toEqual(
      modelAttacks(song),
    );
    expect(count(f!.xml, '//score-part')).toBe(4);
    expect(count(f!.xml, '//backup')).toBe(0);
  });
});
