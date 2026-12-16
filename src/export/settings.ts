/**
 * Export / preview settings (§9.3) and how they map onto the MusicXML
 * generator and Verovio. Pure: shared by the editor, the render worker and
 * the tests. The live preview renders with exactly these settings, so what
 * the preview shows is what the PDF contains (§9.2, §9.3).
 */
import type { ExportSettings, Song } from '../model/types';
import type { MusicXmlOptions } from './musicxml/generate';

export type { ExportSettings };
export type PageSize = ExportSettings['page'];

export const DEFAULT_EXPORT: ExportSettings = {
  partIds: null,
  layout: 'perPart',
  chordSymbols: true,
  lyrics: true,
  titleBlock: true,
  page: 'letter',
  scale: 100,
  partSheetPdf: 'combined',
};

export const SCALE_MIN = 50;
export const SCALE_MAX = 150;

/** Page size in millimetres (US Letter 8.5 × 11 in; ISO A4). */
export const PAGE_MM: Record<PageSize, [number, number]> = { letter: [215.9, 279.4], a4: [210, 297] };
/** Page size in PDF points (1/72 in). */
export const PAGE_PT: Record<PageSize, [number, number]> = {
  letter: [612, 792],
  a4: [(210 / 25.4) * 72, (297 / 25.4) * 72],
};

/** Printed page margin for the PDF, whatever the scale. */
export const MARGIN_MM = 12;

/** The song's saved settings, completed with defaults and checked against its parts. */
export function exportSettingsFor(song: Song): ExportSettings {
  const saved = song.view?.export ?? {};
  const s: ExportSettings = { ...DEFAULT_EXPORT, ...saved };
  if (s.partIds) {
    const ids = s.partIds.filter((id) => song.parts.some((p) => p.id === id));
    s.partIds = ids.length && ids.length < song.parts.length ? ids : null;
  }
  s.scale = Math.min(SCALE_MAX, Math.max(SCALE_MIN, Math.round(s.scale || 100)));
  return s;
}

/** Verses present in the song's lyrics, ascending. */
export function versesOf(song: Song): number[] {
  return [...new Set(song.lyricPhrases.map((p) => p.verse))].sort((a, b) => a - b);
}

/** Part ids to export, in score order. */
export function selectedPartIds(song: Song, s: ExportSettings): string[] {
  const ordered = [...song.parts].sort((a, b) => a.order - b.order).map((p) => p.id);
  return s.partIds ? ordered.filter((id) => s.partIds!.includes(id)) : ordered;
}

/**
 * Generator options. `purpose: 'render'` is the Verovio path (preview and
 * PDF): hidden template degrees are omitted and, for the preview, notes carry
 * ids for tap-to-select. `'file'` is the .musicxml download.
 */
export function musicXmlOptions(song: Song, s: ExportSettings, purpose: 'file' | 'render', noteIds = false): MusicXmlOptions {
  return {
    partIds: selectedPartIds(song, s),
    layout: s.layout,
    chordSymbols: s.chordSymbols,
    lyrics: s.lyrics,
    titleBlock: s.titleBlock,
    page: { size: s.page, scale: s.scale / 100 },
    ...(purpose === 'render' ? { hiddenDegrees: 'omit' as const, noteIds } : {}),
  };
}

/**
 * Verovio toolkit options for a printed page. Verovio page units are tenths
 * of a millimetre. Its staff space at scale 100 is 1.8 mm (a 7.2 mm staff,
 * measured from its SVG: staff lines 180 definition units apart, 10
 * definition units per page unit), so a 7 mm staff is scale 100 × 7 / 7.2.
 * `scaleToPageSize` keeps the page at paper size and scales the music inside
 * it (without it, `scale` only zooms the SVG). Margins are given in scaled
 * units, hence the division by the scale.
 */
export function verovioOptions(s: ExportSettings): Record<string, string | number | boolean> {
  const [w, h] = PAGE_MM[s.page];
  const scale = Math.max(1, Math.round((s.scale * 7) / 7.2));
  const margin = Math.round((MARGIN_MM * 10 * 100) / scale);
  return {
    inputFrom: 'xml',
    pageWidth: Math.round(w * 10),
    pageHeight: Math.round(h * 10),
    scale,
    scaleToPageSize: true,
    adjustPageHeight: false,
    pageMarginLeft: margin,
    pageMarginRight: margin,
    pageMarginTop: margin,
    pageMarginBottom: margin,
    breaks: 'auto',
    header: s.titleBlock ? 'auto' : 'none',
    footer: 'none',
    svgViewBox: true,
    // Leipzig text glyphs (♭ ♯ in chord symbols, the tempo note) use the
    // app's one @font-face (editor.css) and the PDF's embedded TTF, instead of
    // a 59 KB copy of the font inside every page
    smuflTextFont: 'none',
  };
}

/** Song fields that change the engraving. Row reveals and other view state do not; export settings do. */
export function engravingChanged(a: Song, b: Song): boolean {
  if (a === b) return false;
  const keys: Array<keyof Song> = [
    'id', 'title', 'subtitle', 'composer', 'arranger', 'keySpans', 'meterSpans', 'tempoBpm',
    'pickupTicks', 'lengthTicks', 'parts', 'chordSpans', 'notes', 'lyricPhrases', 'nctTags', 'settings',
  ];
  return keys.some((k) => a[k] !== b[k]) || a.view?.export !== b.view?.export;
}

/** A file-system-safe base name. */
export function safeFileName(name: string): string {
  return (name || 'Untitled').replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '_').trim() || 'Untitled';
}
