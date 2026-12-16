/**
 * Export actions behind the export dialog (§9.3): vector PDF, MusicXML and
 * the project file. Individual part sheets become one PDF (each part from a
 * new page) or a zip of per-part PDFs; MusicXML part sheets always zip.
 */
import { generateMusicXml } from '../export';
import { musicXmlOptions, safeFileName, type ExportSettings } from '../export/settings';
import { zip } from '../export/zip';
import type { Song } from '../model/types';
import { downloadBlob } from './download';
import { svgPagesToPdf } from './pdf';
import { renderScore } from './renderer';

export interface ExportOutcome {
  /** File name offered for download. */
  fileName: string;
  /** Files inside (zip) or 1. */
  files: number;
  /** PDF pages in total. */
  pages?: number;
  /** Characters the PDF fonts could not show. */
  replaced?: string[];
  ms: number;
}

const MUSICXML_TYPE = 'application/vnd.recordare.musicxml+xml';

export async function exportPdf(song: Song, settings: ExportSettings): Promise<ExportOutcome> {
  const t0 = performance.now();
  const { files } = await renderScore(song, settings);
  const title = safeFileName(song.title);
  const meta = (name: string) => ({ title: name });
  if (settings.layout === 'partSheets' && settings.partSheetPdf === 'zip') {
    const pdfs = [];
    for (const f of files) pdfs.push({ name: `${safeFileName(f.name)}.pdf`, ...(await svgPagesToPdf(f.pages, settings.page, meta(f.name))) });
    const fileName = `${title} - parts.zip`;
    downloadBlob(zip(pdfs.map((p) => ({ name: p.name, data: p.bytes }))), fileName, 'application/zip');
    return {
      fileName,
      files: pdfs.length,
      pages: pdfs.reduce((s, p) => s + p.pages, 0),
      replaced: [...new Set(pdfs.flatMap((p) => p.replaced))],
      ms: performance.now() - t0,
    };
  }
  const pdf = await svgPagesToPdf(files.flatMap((f) => f.pages), settings.page, meta(song.title));
  const fileName = `${title}${settings.layout === 'partSheets' ? ' - parts' : ''}.pdf`;
  downloadBlob(pdf.bytes, fileName, 'application/pdf');
  return { fileName, files: 1, pages: pdf.pages, replaced: pdf.replaced, ms: performance.now() - t0 };
}

export function exportMusicXml(song: Song, settings: ExportSettings): ExportOutcome {
  const t0 = performance.now();
  const files = generateMusicXml(song, musicXmlOptions(song, settings, 'file'));
  const title = safeFileName(song.title);
  if (files.length === 1) {
    const fileName = `${title}.musicxml`;
    downloadBlob(files[0]!.xml, fileName, MUSICXML_TYPE);
    return { fileName, files: 1, ms: performance.now() - t0 };
  }
  const fileName = `${title} - MusicXML parts.zip`;
  downloadBlob(zip(files.map((f) => ({ name: `${safeFileName(f.name)}.musicxml`, data: f.xml }))), fileName, 'application/zip');
  return { fileName, files: files.length, ms: performance.now() - t0 };
}
