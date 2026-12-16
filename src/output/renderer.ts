/**
 * Render client: sends render jobs to the Verovio worker, one at a time in
 * order. If a module worker cannot start (very old browsers), jobs run on the
 * main thread instead, with the same code.
 */
import type { ExportSettings } from '../export/settings';
import type { Song } from '../model/types';
import { loadVerovio } from '../preview/verovio';
import type { RenderRequest, RenderResponse } from './protocol';
import { renderWith, type RenderResult } from './renderCore';

export type { RenderedFile, RenderResult } from './renderCore';

interface Job {
  req: RenderRequest;
  resolve: (r: RenderResult) => void;
  reject: (e: Error) => void;
}

let worker: Worker | null | undefined;
let workerAnswered = false;
let seq = 0;
const pending = new Map<number, Job>();

async function onMainThread(job: Job): Promise<void> {
  try {
    const tk = await loadVerovio();
    job.resolve(renderWith(tk, job.req.song, job.req.settings, job.req.noteIds));
  } catch (err) {
    job.reject(err instanceof Error ? err : new Error(String(err)));
  }
}

function getWorker(): Worker | null {
  if (worker !== undefined) return worker;
  try {
    worker = new Worker(new URL('./verovio.worker.ts', import.meta.url), { type: 'module' });
  } catch {
    worker = null;
    return worker;
  }
  worker.onmessage = (e: MessageEvent<RenderResponse>) => {
    workerAnswered = true;
    const job = pending.get(e.data.id);
    if (!job) return;
    pending.delete(e.data.id);
    if (e.data.ok) job.resolve(e.data.result);
    else job.reject(new Error(e.data.error));
  };
  worker.onerror = (e) => {
    // A worker that never answered could not start: fall back for good.
    if (workerAnswered) {
      console.warn('Render worker error', e.message);
      return;
    }
    e.preventDefault();
    worker?.terminate();
    worker = null;
    const jobs = [...pending.values()];
    pending.clear();
    for (const job of jobs) void onMainThread(job);
  };
  return worker;
}

/** Engrave the song with the given export settings. */
export function renderScore(song: Song, settings: ExportSettings, opts: { noteIds?: boolean } = {}): Promise<RenderResult> {
  return new Promise((resolve, reject) => {
    const job: Job = { req: { id: ++seq, song, settings, noteIds: !!opts.noteIds }, resolve, reject };
    const w = getWorker();
    if (!w) {
      void onMainThread(job);
      return;
    }
    pending.set(job.req.id, job);
    w.postMessage(job.req);
  });
}
