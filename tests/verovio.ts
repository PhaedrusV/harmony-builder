/** Load the Verovio toolkit in Node (ESM build + modular WASM, per the package README). */
import createVerovioModule from 'verovio/wasm';
import * as esm from 'verovio/esm';

type Toolkit = InstanceType<typeof esm.VerovioToolkit>;

// not in the package's .d.ts, but exported by verovio/esm (dist/verovio.mjs)
const { enableLogToBuffer, enableLog, LOG_WARNING } = esm as unknown as {
  enableLogToBuffer: (on: number, mod: unknown) => void;
  enableLog: (level: number, mod: unknown) => void;
  LOG_WARNING: number;
};

let tkPromise: Promise<Toolkit> | undefined;

export function verovio(): Promise<Toolkit> {
  tkPromise ??= createVerovioModule().then((mod) => {
    // must be enabled after the toolkit exists: its constructor resets logging
    const tk = new esm.VerovioToolkit(mod);
    enableLogToBuffer(1, mod);
    enableLog(LOG_WARNING, mod);
    return tk;
  });
  return tkPromise;
}

export interface RenderResult {
  ok: boolean;
  pages: number;
  svgs: string[];
  log: string;
  errors: string[];
  warnings: string[];
}

export async function renderMusicXml(xml: string, options: Record<string, unknown> = {}): Promise<RenderResult> {
  const tk = await verovio();
  tk.setOptions({ inputFrom: 'xml', pageWidth: 2159, pageHeight: 2794, scale: 40, adjustPageHeight: false, ...options });
  // typed boolean, but the WASM binding returns 1/0
  const ok = Boolean(tk.loadData(xml));
  // getLog() only holds the latest operation's messages: collect after each call
  let log = tk.getLog();
  const pages = ok ? tk.getPageCount() : 0;
  const svgs: string[] = [];
  for (let p = 1; p <= pages; p++) {
    svgs.push(tk.renderToSVG(p));
    log += tk.getLog();
  }
  const lines = log.split('\n').filter(Boolean);
  return {
    ok,
    pages,
    svgs,
    log,
    errors: lines.filter((l) => /error/i.test(l)),
    warnings: lines.filter((l) => /warning/i.test(l)),
  };
}

/**
 * Verovio's own reading of a score: every note attack as "quarterOnset:midiPitch",
 * from its timemap and MIDI rendering. Tied continuations are not attacks.
 */
export async function verovioAttacks(xml: string): Promise<string[]> {
  const tk = await verovio();
  tk.setOptions({ inputFrom: 'xml' });
  if (!tk.loadData(xml)) throw new Error('Verovio could not load the data');
  tk.renderToMIDI();
  // Verovio converts MusicXML ties to MEI <tie startid endid>; a tie's end note
  // is a continuation, not an attack (the timemap lists it as "on" regardless)
  const tieEnds = new Set([...tk.getMEI().matchAll(/<tie\b[^>]*\bendid="#([^"]+)"/g)].map((m) => m[1]!));
  const out: string[] = [];
  for (const e of tk.renderToTimemap()) {
    for (const id of e.on ?? []) {
      if (!tieEnds.has(id)) out.push(`${e.qstamp}:${tk.getMIDIValuesForElement(id).pitch}`);
    }
  }
  return out.sort();
}
