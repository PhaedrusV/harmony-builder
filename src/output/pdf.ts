/**
 * Verovio SVG pages → vector PDF (§9.3) with jsPDF + svg2pdf.js, one SVG page
 * per PDF page. Checked against the rasterised output (see README, "PDF
 * notes"); three fixes are needed for Verovio's SVG:
 *
 * 1. Verovio nests `<svg class="definition-scale" viewBox=…>` without width
 *    or height. svg2pdf.js 2.9 then sizes it wrongly and the music shrinks
 *    into the top-left corner (about 31% scale). Giving the nested svg the
 *    outer viewBox size fixes it; browsers render both forms the same.
 * 2. Music glyphs are `<use xlink:href>` references to `<defs>` paths and
 *    convert correctly. But Verovio also writes some SMuFL glyphs as *text*
 *    in the Leipzig font (♭ ♯ in chord symbols, the tempo ♩). Without the
 *    font in the PDF these come out as garbage, so Verovio's Leipzig.ttf
 *    (SIL OFL 1.1, vendored in ./fonts) is embedded. jsPDF subsets it to
 *    the glyphs used.
 * 3. Other text uses the standard PDF Times font, which covers WinAnsi
 *    (cp1252) only. Δ (the "Δ7" chord style) is drawn from the standard
 *    Symbol font, where it is the character "D". Anything else outside
 *    WinAnsi becomes "?", and the export dialog lists those characters.
 */
import { jsPDF } from 'jspdf';
import { svg2pdf } from 'svg2pdf.js';
import { PAGE_PT, type PageSize } from '../export/settings';
import { fixCidOrdering, isWinAnsi } from './pdfText';
import leipzigUrl from './fonts/Leipzig.ttf?url';

const SVG_NS = 'http://www.w3.org/2000/svg';
const LEIPZIG = 'Leipzig';

let leipzigData: Promise<string> | undefined;
/** The TTF as a binary string, as jsPDF's addFileToVFS wants it. */
function leipzigBinary(): Promise<string> {
  leipzigData ??= fetch(leipzigUrl)
    .then((r) => {
      if (!r.ok) throw new Error(`Could not load the music text font (${r.status})`);
      return r.arrayBuffer();
    })
    .then((buf) => {
      const bytes = new Uint8Array(buf);
      let s = '';
      for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      return s;
    });
  leipzigData.catch(() => (leipzigData = undefined));
  return leipzigData;
}

function fontFamilyOf(node: Node): string {
  const el = (node.nodeType === Node.ELEMENT_NODE ? node : node.parentNode) as Element | null;
  return el?.closest('[font-family]')?.getAttribute('font-family') ?? '';
}

/**
 * Make a Verovio page SVG (already in the DOM) safe for svg2pdf.js.
 * Characters replaced with "?" are added to `replaced`.
 */
export function prepareSvg(svg: SVGSVGElement, replaced: Set<string>): void {
  const vb = svg.viewBox.baseVal;
  for (const inner of svg.querySelectorAll('svg')) {
    if (!inner.hasAttribute('width')) inner.setAttribute('width', String(vb.width));
    if (!inner.hasAttribute('height')) inner.setAttribute('height', String(vb.height));
  }
  // only the regular face of Leipzig is embedded
  for (const el of svg.querySelectorAll(`[font-family="${LEIPZIG}"]`)) {
    el.setAttribute('font-weight', 'normal');
    el.setAttribute('font-style', 'normal');
  }
  const walker = svg.ownerDocument.createTreeWalker(svg, NodeFilter.SHOW_TEXT);
  const texts: Text[] = [];
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const t = n as Text;
    if (t.parentElement?.closest('style, defs')) continue;
    if (fontFamilyOf(t) === LEIPZIG) continue;
    if ([...t.data].some((ch) => !isWinAnsi(ch))) texts.push(t);
  }
  for (const t of texts) {
    const frag = svg.ownerDocument.createDocumentFragment();
    let run = '';
    for (const ch of t.data) {
      if (ch === 'Δ') {
        if (run) frag.append(run);
        run = '';
        const ts = svg.ownerDocument.createElementNS(SVG_NS, 'tspan');
        // jsPDF's standard-font id is lower case; "Symbol" would fall back to Times
        ts.setAttribute('font-family', 'symbol');
        ts.setAttribute('font-weight', 'normal');
        ts.setAttribute('font-style', 'normal');
        ts.textContent = 'D';
        frag.append(ts);
      } else if (isWinAnsi(ch)) run += ch;
      else {
        replaced.add(ch);
        run += '?';
      }
    }
    if (run) frag.append(run);
    t.replaceWith(frag);
  }
}

export interface PdfResult {
  bytes: Uint8Array;
  pages: number;
  /** Characters the PDF fonts cannot show (written as "?"). */
  replaced: string[];
  ms: number;
}

/** Convert SVG pages (one Verovio page each) to one PDF, one PDF page per SVG. */
export async function svgPagesToPdf(pages: string[], size: PageSize, meta: { title: string }): Promise<PdfResult> {
  const t0 = performance.now();
  const [w, h] = PAGE_PT[size];
  const doc = new jsPDF({ unit: 'pt', format: size, orientation: 'portrait', compress: true, putOnlyUsedFonts: true });
  doc.setDocumentProperties({ title: meta.title, creator: 'Harmony Builder' });
  doc.addFileToVFS('Leipzig.ttf', await leipzigBinary());
  doc.addFont('Leipzig.ttf', LEIPZIG, 'normal');
  const replaced = new Set<string>();
  // svg2pdf.js reads layout from the live DOM: render each page off-screen
  const host = document.createElement('div');
  host.setAttribute('aria-hidden', 'true');
  host.style.cssText = `position:fixed;left:-20000px;top:0;width:${w}px;height:${h}px;overflow:hidden;pointer-events:none`;
  document.body.append(host);
  try {
    for (let i = 0; i < pages.length; i++) {
      if (i > 0) doc.addPage(size, 'portrait');
      host.innerHTML = pages[i]!;
      const svg = host.querySelector('svg');
      if (!svg) throw new Error(`Page ${i + 1} has no SVG`);
      svg.setAttribute('width', String(w));
      svg.setAttribute('height', String(h));
      prepareSvg(svg, replaced);
      await svg2pdf(svg, doc, { x: 0, y: 0, width: w, height: h });
    }
  } finally {
    host.remove();
  }
  const raw = fixCidOrdering(doc.output());
  const bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i) & 0xff;
  return { bytes, pages: pages.length, replaced: [...replaced], ms: performance.now() - t0 };
}
