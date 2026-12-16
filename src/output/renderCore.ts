/**
 * Song + export settings → engraved SVG pages, one list per output file
 * (one file, or one per part for individual part sheets). Runs inside the
 * Verovio worker, or on the main thread when workers are unavailable.
 */
import type { VerovioToolkit } from 'verovio/esm';
import type { VerovioOptions } from 'verovio';
import { generateMusicXml } from '../export';
import { musicXmlOptions, verovioOptions, type ExportSettings } from '../export/settings';
import type { Song } from '../model/types';

export interface RenderedFile {
  name: string;
  partIds: string[];
  /** One SVG document per page. */
  pages: string[];
  /** With note ids: MusicXML/SVG note id → model note id (tap-to-select). */
  noteIds?: Record<string, string>;
}

export interface RenderResult {
  files: RenderedFile[];
  /** Time spent generating and engraving, in ms. */
  ms: number;
}

export function renderWith(tk: VerovioToolkit, song: Song, settings: ExportSettings, noteIds: boolean): RenderResult {
  const t0 = performance.now();
  const xmlFiles = generateMusicXml(song, musicXmlOptions(song, settings, 'render', noteIds));
  tk.setOptions(verovioOptions(settings) as VerovioOptions);
  const files = xmlFiles.map((f) => {
    // typed boolean; the WASM binding returns 1/0
    if (!tk.loadData(f.xml)) throw new Error(`Verovio could not read the score "${f.name}"`);
    const n = tk.getPageCount();
    const pages = Array.from({ length: n }, (_, i) => sizeHeader(tk.renderToSVG(i + 1), song));
    return { name: f.name, partIds: f.partIds, pages, ...(f.noteIds ? { noteIds: f.noteIds } : {}) };
  });
  return { files, ms: performance.now() - t0 };
}

const escXml = (t: string): string => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/**
 * Verovio 6.4 ignores MusicXML credit font sizes: title, subtitle and
 * composer all come out at its text size. Enlarge the title and subtitle in
 * the page header group (the preview and the PDF both use this SVG), moving
 * each line up by its growth so it keeps clear of the line below. The header
 * is a flat `<g class="pgHead">` of `<text>` elements, so its first `</g>`
 * closes it.
 */
export function sizeHeader(svg: string, song: Pick<Song, 'title' | 'subtitle'>): string {
  const start = svg.indexOf('class="pgHead"');
  if (start < 0) return svg;
  const end = svg.indexOf('</g>', start);
  if (end < 0) return svg;
  let head = svg.slice(start, end);
  const grow = (text: string | undefined, factor: number): void => {
    if (!text) return;
    const lit = escXml(text).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(`(<tspan [^>]*class="rend"[^>]*\\by=")(-?\\d+(?:\\.\\d+)?)("[^>]*>\\s*<tspan [^>]*class="text"[^>]*>\\s*<tspan font-size=")(\\d+(?:\\.\\d+)?)(px">${lit}</tspan>)`);
    head = head.replace(re, (_, a: string, y: string, b: string, size: string, c: string) => {
      const px = Number(size);
      // ascent ≈ 0.7 em: the extra height goes upward, so lift the baseline by a share of it
      const lift = Math.round(0.35 * (factor - 1) * px);
      return `${a}${Number(y) - lift}${b}${Math.round(px * factor)}${c}`;
    });
  };
  grow(song.title, 1.8);
  grow(song.subtitle, 1.2);
  return svg.slice(0, start) + head + svg.slice(end);
}
