/**
 * Lazy Verovio loader for the browser. The toolkit (≈7 MB of JS with inlined
 * WASM) is fetched only the first time a preview is rendered, so it never
 * blocks first paint (§11).
 */
import type { VerovioToolkit } from 'verovio/esm';

let toolkit: Promise<VerovioToolkit> | undefined;

export function loadVerovio(): Promise<VerovioToolkit> {
  toolkit ??= Promise.all([import('verovio/wasm'), import('verovio/esm')]).then(async ([wasm, esm]) => {
    const mod = await wasm.default();
    return new esm.VerovioToolkit(mod);
  });
  return toolkit;
}

export interface PreviewOptions {
  pageWidth?: number;
  scale?: number;
}

/** Render MusicXML to one SVG string per page. */
export async function renderPages(xml: string, opts: PreviewOptions = {}): Promise<string[]> {
  const tk = await loadVerovio();
  tk.setOptions({
    inputFrom: 'xml',
    pageWidth: opts.pageWidth ?? 2100,
    scale: opts.scale ?? 40,
    adjustPageHeight: true,
    footer: 'none',
    svgViewBox: true,
  });
  if (!tk.loadData(xml)) throw new Error('Verovio could not load the score');
  const n = tk.getPageCount();
  return Array.from({ length: n }, (_, i) => tk.renderToSVG(i + 1));
}
