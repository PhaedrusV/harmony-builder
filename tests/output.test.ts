/** Version C: export settings, zip writer, preview note ids, PDF text helpers. */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_EXPORT,
  crc32,
  engravingChanged,
  exportSettingsFor,
  generateMusicXml,
  musicXmlOptions,
  safeFileName,
  uniqueNames,
  verovioOptions,
  versesOf,
  zip,
} from '../src/export';
import { barbershopStress } from '../src/model/fixtures/barbershopStress';
import { jesusLovesMe } from '../src/model/fixtures/jesusLovesMe';
import type { ExportSettings, Song } from '../src/model/types';
import { renderWith, sizeHeader } from '../src/output/renderCore';
import { fixCidOrdering, isWinAnsi } from '../src/output/pdfText';
import { verovio } from './verovio';

const has = (cmd: string, arg = '--version'): boolean => {
  try {
    execFileSync(cmd, [arg], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
};
const tmp = mkdtempSync(join(tmpdir(), 'hb-out-'));
const withExport = (song: Song, e: Partial<ExportSettings>): Song => ({
  ...song,
  view: { ...song.view, export: e },
});

describe('export settings', () => {
  it('fills defaults and drops unknown or all-inclusive part lists', () => {
    const song = barbershopStress();
    expect(exportSettingsFor(song)).toEqual(DEFAULT_EXPORT);
    expect(exportSettingsFor(withExport(song, { partIds: ['lead', 'nope'] })).partIds).toEqual(['lead']);
    expect(exportSettingsFor(withExport(song, { partIds: ['nope'] })).partIds).toBeNull();
    expect(exportSettingsFor(withExport(song, { partIds: song.parts.map((p) => p.id) })).partIds).toBeNull();
    expect(exportSettingsFor(withExport(song, { scale: 999 })).scale).toBe(150);
    expect(exportSettingsFor(withExport(song, { scale: 3 })).scale).toBe(50);
  });

  it('maps page and scale onto Verovio: tenths of a mm, 7 mm staff at 100%, 12 mm margins', () => {
    const letter = verovioOptions({ ...DEFAULT_EXPORT });
    expect(letter).toMatchObject({ pageWidth: 2159, pageHeight: 2794, scale: 97, scaleToPageSize: true, adjustPageHeight: false });
    expect(letter['pageMarginLeft']).toBe(124); // 12 mm = 120 tenths of a mm, in scaled units: 120 × 100 / 97
    const a4 = verovioOptions({ ...DEFAULT_EXPORT, page: 'a4', scale: 50 });
    expect(a4).toMatchObject({ pageWidth: 2100, pageHeight: 2970, scale: 49, pageMarginTop: 245 });
    expect(verovioOptions({ ...DEFAULT_EXPORT, titleBlock: false })['header']).toBe('none');
  });

  it('passes parts in score order, includes and page to the generator', () => {
    const song = barbershopStress();
    const o = musicXmlOptions(song, { ...DEFAULT_EXPORT, partIds: ['bass', 'ten'], lyrics: [2], chordSymbols: false, page: 'a4', scale: 80 }, 'file');
    expect(o).toMatchObject({ partIds: ['ten', 'bass'], lyrics: [2], chordSymbols: false, page: { size: 'a4', scale: 0.8 } });
    expect(o.hiddenDegrees).toBeUndefined();
    expect(musicXmlOptions(song, DEFAULT_EXPORT, 'render', true)).toMatchObject({ hiddenDegrees: 'omit', noteIds: true });
  });

  it('lists verses and makes safe file names', () => {
    expect(versesOf(jesusLovesMe())).toEqual([1]);
    expect(safeFileName('A/B: "C"?')).toBe('A_B_ _C_');
    expect(safeFileName('  ')).toBe('Untitled');
  });

  it('re-engraves only when the engraving can change', () => {
    const a = jesusLovesMe();
    expect(engravingChanged(a, { ...a, view: { ...a.view, showAllChromatic: true } })).toBe(false);
    expect(engravingChanged(a, { ...a, revealedChromaticPcs: [1] })).toBe(false);
    expect(engravingChanged(a, { ...a, notes: [...a.notes] })).toBe(true);
    expect(engravingChanged(a, withExport(a, { layout: 'closeScore' }))).toBe(true);
  });
});

describe('zip writer', () => {
  it('CRC-32 matches the standard check value', () => {
    expect(crc32(new TextEncoder().encode('123456789'))).toBe(0xcbf43926);
    expect(crc32(new Uint8Array())).toBe(0);
  });

  it('writes a valid stored zip with UTF-8 names', () => {
    const z = zip([
      { name: 'Tenor ♭.musicxml', data: '<a/>', date: new Date(2026, 11, 16, 10, 30, 4) },
      { name: 'b.bin', data: new Uint8Array([0, 1, 2, 255]) },
    ]);
    const v = new DataView(z.buffer);
    expect(v.getUint32(0, true)).toBe(0x04034b50);
    const eocd = z.length - 22;
    expect(v.getUint32(eocd, true)).toBe(0x06054b50);
    expect(v.getUint16(eocd + 10, true)).toBe(2);
    // DOS date/time of the first entry: 2026-12-16 10:30:04
    expect(v.getUint16(10, true)).toBe((10 << 11) | (30 << 5) | 2);
    expect(v.getUint16(12, true)).toBe(((2026 - 1980) << 9) | (12 << 5) | 16);
    if (has('unzip', '-v')) {
      const p = join(tmp, 't.zip');
      writeFileSync(p, z);
      expect(execFileSync('unzip', ['-t', p], { encoding: 'utf8' })).toContain('No errors detected');
      expect(execFileSync('unzip', ['-p', p, 'Tenor ♭.musicxml'], { encoding: 'utf8' })).toBe('<a/>');
    }
  });

  it('never lets two entries share a name', () => {
    expect(uniqueNames(['a.pdf', 'A.pdf', 'a.pdf', 'b'])).toEqual(['a.pdf', 'A (2).pdf', 'a (3).pdf', 'b']);
  });
});

describe('preview note ids (tap-to-select)', () => {
  it('gives every sounding note a unique id mapped to its model note', () => {
    const song = barbershopStress();
    const [f] = generateMusicXml(song, { encodingDate: '2026-12-16', noteIds: true });
    const ids = [...f!.xml.matchAll(/<note id="([^"]+)"/g)].map((m) => m[1]!);
    expect(new Set(ids).size).toBe(ids.length);
    expect(Object.keys(f!.noteIds!).sort()).toEqual([...ids].sort());
    // every model note is reachable (tied continuations map to the same note)
    expect(new Set(Object.values(f!.noteIds!))).toEqual(new Set(song.notes.map((n) => n.id)));
    // rests carry no id
    expect(f!.xml).not.toMatch(/<note id="[^"]+">\s*<rest/);
    // the plain file export is unchanged
    expect(generateMusicXml(song, { encodingDate: '2026-12-16' })[0]!.xml).not.toContain('<note id=');
  });

  it.skipIf(!has('xmllint'))('stays valid MusicXML 4.0 with ids', () => {
    const [f] = generateMusicXml(jesusLovesMe(), { encodingDate: '2026-12-16', noteIds: true, layout: 'closeScore' });
    const p = join(tmp, 'ids.musicxml');
    writeFileSync(p, f!.xml);
    execFileSync('xmllint', ['--noout', '--nonet', '--schema', join(__dirname, 'schema', 'musicxml.xsd'), p], { stdio: 'pipe' });
  });

  it('Verovio keeps the ids on its note groups, in every layout', async () => {
    const tk = await verovio();
    const song = barbershopStress();
    for (const layout of ['perPart', 'closeScore', 'partSheets'] as const) {
      const r = renderWith(tk, song, { ...DEFAULT_EXPORT, layout }, true);
      expect(r.files.length).toBe(layout === 'partSheets' ? 4 : 1);
      for (const f of r.files) {
        const svg = f.pages.join('');
        const svgIds = [...svg.matchAll(/<g id="(hbn-\d+)" class="note"/g)].map((m) => m[1]!);
        expect(svgIds.length).toBeGreaterThan(0);
        expect(new Set(svgIds)).toEqual(new Set(Object.keys(f.noteIds!)));
      }
    }
  });
});

describe('page header and PDF text', () => {
  it('enlarges the title and subtitle in the Verovio header only, lifting them clear', () => {
    const line = (y: number, t: string): string =>
      `<text font-size="0px"><tspan id="r${y}" class="rend" x="100" y="${y}" text-anchor="middle"><tspan id="t${y}" class="text"><tspan font-size="405px">${t}</tspan></tspan></tspan></text>`;
    const svg = `<g class="pgHead">${line(269, 'Tom &amp; Jerry')}${line(700, 'Sub')}${line(900, 'Composer')}</g><g class="verse"><tspan font-size="405px">Tom &amp; Jerry</tspan></g>`;
    const out = sizeHeader(svg, { title: 'Tom & Jerry', subtitle: 'Sub' });
    // title: 405 × 1.8 = 729 px, lifted 0.35 × 0.8 × 405 = 113
    expect(out).toContain(line(156, 'Tom &amp; Jerry').replace('r156', 'r269').replace('t156', 't269').replace('405px', '729px'));
    // subtitle: 405 × 1.2 = 486 px, lifted 0.35 × 0.2 × 405 = 28
    expect(out).toContain('y="672"');
    expect(out).toContain('<tspan font-size="486px">Sub</tspan>');
    expect(out).toContain(line(900, 'Composer'));
    expect(out).toMatch(/class="verse"><tspan font-size="405px">Tom &amp; Jerry/);
    expect(sizeHeader('<svg/>', { title: 'x' })).toBe('<svg/>');
  });

  it('knows which characters the standard PDF fonts can show', () => {
    for (const ch of ['A', 'é', '’', '“', '—', '…', '€', '°', 'ø']) expect(isWinAnsi(ch), ch).toBe(true);
    for (const ch of ['Δ', '♭', '♯', 'Ж', '你', '🎵']) expect(isWinAnsi(ch), ch).toBe(false);
  });

  it('fixes the CID ordering without moving any byte', () => {
    const pdf = '<< /Registry (Adobe) /Ordering (Identity-H) /Supplement 0 >>';
    const out = fixCidOrdering(pdf);
    expect(out).toContain('/Ordering (Identity)');
    expect(out.length).toBe(pdf.length);
  });
});
