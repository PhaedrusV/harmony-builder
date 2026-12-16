/**
 * Verovio render worker (§9.2, §11): MusicXML generation and engraving run
 * off the main thread so editing never waits on the preview. The toolkit
 * (≈7 MB with inlined WASM) loads when the first render is requested.
 * Verovio's Emscripten build supports workers (ENVIRONMENT_IS_WORKER).
 */
import createVerovioModule from 'verovio/wasm';
import { VerovioToolkit } from 'verovio/esm';
import type { RenderRequest, RenderResponse } from './protocol';
import { renderWith } from './renderCore';

let toolkit: Promise<VerovioToolkit> | undefined;

const scope = self as unknown as {
  onmessage: ((e: MessageEvent<RenderRequest>) => void) | null;
  postMessage(msg: RenderResponse): void;
};

scope.onmessage = async (e) => {
  const { id, song, settings, noteIds } = e.data;
  try {
    toolkit ??= createVerovioModule().then((mod) => new VerovioToolkit(mod));
    const tk = await toolkit;
    scope.postMessage({ id, ok: true, result: renderWith(tk, song, settings, noteIds) });
  } catch (err) {
    scope.postMessage({ id, ok: false, error: err instanceof Error ? err.message : String(err) });
  }
};
