/**
 * Playback facade (§8) for the UI: play / stop, loop, metronome, auditions,
 * and a playhead feed for the grid and the notation preview.
 *
 * Small and loaded with the app. The engine (Tone.js + samples) is a
 * separate chunk, loaded after the first user gesture or the first play.
 */
import { createStore } from 'zustand/vanilla';
import type { Tick } from '../model/types';
import { auditionTones, measureRange, mixFor, soundingInSpan } from '../playback/schedule';
import type { EditorStore } from '../state/store';
import type { Engine, PlayRequest } from './engine';
import { audioContext, unlockAudio } from './unlock';

export interface TransportState {
  playing: boolean;
  /** Engine / samples loading after a play request. */
  loading: boolean;
  loop: boolean;
  metronome: boolean;
  error: string | null;
}

export const transport = createStore<TransportState>(() => ({ playing: false, loading: false, loop: false, metronome: false, error: null }));

let enginePromise: Promise<Engine> | null = null;
let engine: Engine | null = null;
let appStore: EditorStore | null = null;

/** The editor store auditions read the sound setting from. */
export function setAudioStore(store: EditorStore): void {
  appStore = store;
}

function getEngine(): Promise<Engine> {
  if (!enginePromise) {
    const ctx = audioContext() ?? unlockAudio();
    if (!ctx) return Promise.reject(new Error('This browser has no Web Audio.'));
    enginePromise = import('./engine')
      .then((m) => m.Engine.create(ctx))
      .then((e) => (engine = e));
    enginePromise.catch(() => {
      enginePromise = null;
    });
  }
  return enginePromise;
}

/** Start loading Tone.js and the samples (after the first gesture), so the first play is instant. */
export function preloadAudio(): void {
  void getEngine().catch(() => {});
}

// ---------------------------------------------------------------------------
// Idle: suspend the context after a while without sound (saves battery); every
// play / audition is a gesture and resumes it synchronously via unlockAudio().

let idleTimer: ReturnType<typeof setTimeout> | null = null;
function idleLater(): void {
  if (idleTimer) clearTimeout(idleTimer);
  idleTimer = setTimeout(() => {
    const ctx = audioContext();
    if (ctx && ctx.state === 'running' && !transport.getState().playing) void ctx.suspend().catch(() => {});
  }, 30_000);
}

async function ready(): Promise<Engine> {
  const ctx = unlockAudio(); // synchronous: still inside the user's gesture
  if (idleTimer) clearTimeout(idleTimer);
  const e = await getEngine();
  if (ctx && ctx.state !== 'running') await ctx.resume().catch(() => {});
  return e;
}

// ---------------------------------------------------------------------------
// Transport

function loopRange(store: EditorStore): [Tick, Tick] {
  const s = store.getState();
  const r = s.ui.range;
  if (r && r.end > r.start) return [r.start, r.end];
  return measureRange(s.song, s.ui.cursor.tick);
}

function request(store: EditorStore): PlayRequest {
  const s = store.getState();
  const t = transport.getState();
  return { song: s.song, mix: mixFor(s.song), from: s.ui.cursor.tick, loop: t.loop ? loopRange(store) : null, metronome: t.metronome };
}

let unwatch: (() => void) | null = null;
let pending = 0;
function watch(store: EditorStore): void {
  unwatch?.();
  unwatch = store.subscribe((s, p) => {
    if (s.song === p.song && s.ui.range === p.ui.range && s.ui.cursor === p.ui.cursor) return;
    if (s.song === p.song && !transport.getState().loop) return; // cursor / range only matter for the loop
    if (!pending) pending = requestAnimationFrame(() => {
      pending = 0;
      if (transport.getState().playing) engine?.update(request(store));
    });
  });
}

function stopped(): void {
  transport.setState({ playing: false });
  unwatch?.();
  unwatch = null;
  stopFeed();
  idleLater();
}

export async function play(store: EditorStore): Promise<void> {
  transport.setState({ loading: true, error: null });
  try {
    const e = await ready();
    e.play(request(store), stopped);
    transport.setState({ playing: true, loading: false });
    watch(store);
    startFeed();
  } catch (err) {
    transport.setState({ loading: false, playing: false, error: err instanceof Error ? err.message : String(err) });
  }
}

export function stop(): void {
  engine?.stop();
  stopped();
}

export function togglePlay(store: EditorStore): void {
  if (transport.getState().playing) stop();
  else void play(store);
}

/** Loop on/off (L). Turning it on while stopped starts the loop. */
export function setLoop(store: EditorStore, on: boolean): void {
  transport.setState({ loop: on });
  if (transport.getState().playing) engine?.update(request(store));
  else if (on) void play(store);
}

export function setMetronome(store: EditorStore, on: boolean): void {
  transport.setState({ metronome: on });
  if (transport.getState().playing) engine?.update(request(store));
}

// ---------------------------------------------------------------------------
// Playhead feed (one rAF loop while playing)

type Listener = (tick: Tick | null) => void;
const listeners = new Set<Listener>();
let feed = 0;

export function onPlayhead(cb: Listener): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

function startFeed(): void {
  const step = (): void => {
    const t = engine?.playheadTick() ?? null;
    for (const l of listeners) l(t);
    feed = t === null ? 0 : requestAnimationFrame(step);
  };
  if (!feed) feed = requestAnimationFrame(step);
}

function stopFeed(): void {
  if (feed) cancelAnimationFrame(feed);
  feed = 0;
  for (const l of listeners) l(null);
}

export function playheadTick(): Tick | null {
  return engine?.playheadTick() ?? null;
}

// ---------------------------------------------------------------------------
// Auditions

function sound(): 'ooh' | 'synth' {
  return appStore ? mixFor(appStore.getState().song).sound : 'ooh';
}

export async function audition(midis: number[], seconds: number): Promise<void> {
  if (!midis.length) return;
  try {
    const e = await ready();
    e.audition(midis, seconds, sound());
    idleLater();
  } catch {
    // no audio (no output device, blocked): editing still works
  }
}

/** Short pitch preview when a note is entered or moved (§4.4). */
export function previewPitch(midi: number): Promise<void> {
  return audition([midi], 0.3);
}

/** Chord-label tap: the declared tones close around C4. Long-press: what the parts sing (§8). */
export function auditionSpan(store: EditorStore, spanId: string, what: 'declared' | 'sounding'): void {
  const s = store.getState();
  const span = s.analysis.spanById.get(spanId);
  if (!span) return;
  const midis = what === 'declared' ? auditionTones(span) : soundingInSpan(s.song, s.analysis, span.start, span.end).map((x) => x.midi);
  void audition(midis, 1.2);
}

// test hook (Playwright)
(globalThis as { __hbAudio?: unknown }).__hbAudio = {
  engine: () => engine,
  transport,
  ready: () => getEngine(),
};
