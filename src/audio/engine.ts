/**
 * Playback engine (§8) on Tone.js. Loaded lazily (dynamic import) the first
 * time audio is needed, so Tone.js never delays first paint (§11).
 *
 * - Timing runs on Tone's Transport at PPQ 480, the model's tick rate, so
 *   events are scheduled in ticks and follow tempo changes live.
 * - Every part has its own gain node: mute, solo and learning mode are gain
 *   changes, applied at once without rescheduling.
 * - Sound: "ooh" samples from FluidR3_GM (MIT; see samples/FluidR3-LICENSE.txt),
 *   looped on the SoundFont's own loop points so notes of any length sustain,
 *   or a soft synth.
 * - The schedule itself comes from src/playback/schedule.ts (pure, tested).
 */
import * as Tone from 'tone';
import type { Id, Song, Tick } from '../model/types';
import { PPQ } from '../model/types';
import { clicks, partGains, playEnd, secondsPerTick, soundingEvents, windowEvents, type PlaybackMix } from '../playback/schedule';
import { OOH_SAMPLES, type OohSample } from './samples/manifest';

const URLS = import.meta.glob('./samples/*.wav', { eager: true, query: '?url', import: 'default' }) as Record<string, string>;
const urlOf = (file: string): string => URLS[`./samples/${file}`]!;

const ATTACK = 0.012;
const RELEASE = 0.22;
/** Per-voice level before the part gain: four parts at full level stay under the limiter. */
const VOICE = 0.42;
const MASTER = 0.9;
const midiHz = (m: number): number => 440 * 2 ** ((m - 69) / 12);

export function sampleFor(midi: number): OohSample {
  return OOH_SAMPLES.find((s) => midi >= s.low && midi <= s.high) ?? (midi < OOH_SAMPLES[0]!.low ? OOH_SAMPLES[0]! : OOH_SAMPLES.at(-1)!);
}

type Buffers = Map<string, Tone.ToneAudioBuffer>;

async function loadBuffers(): Promise<Buffers> {
  const out: Buffers = new Map();
  await Promise.all(OOH_SAMPLES.map(async (s) => out.set(s.file, await Tone.ToneAudioBuffer.fromUrl(urlOf(s.file)))));
  return out;
}

/** The audio graph for one context (the live one, or an offline render). */
class Graph {
  /**
   * The context this graph lives in. Nodes made later (each note) must name it:
   * Tone.Offline restores the global context before rendering, so notes started
   * during an offline render would otherwise be made in the live context.
   */
  private readonly context = Tone.getContext();
  readonly master: Tone.Gain;
  private readonly limiter: Tone.Limiter;
  private readonly parts = new Map<Id, Tone.Gain>();
  private readonly synths = new Map<Id | '', Tone.PolySynth>();
  private readonly audition: Tone.Gain;
  private readonly clickBus: Tone.Gain;
  private readonly click: Tone.Synth;
  private readonly voices = new Set<Tone.ToneBufferSource>();

  constructor(private readonly buffers: Buffers) {
    this.limiter = new Tone.Limiter({ threshold: -1, context: this.context }).toDestination();
    this.master = new Tone.Gain({ gain: MASTER, context: this.context }).connect(this.limiter);
    this.audition = new Tone.Gain({ gain: 1, context: this.context }).connect(this.master);
    this.clickBus = new Tone.Gain({ gain: 0, context: this.context }).connect(this.master);
    this.click = new Tone.Synth({ context: this.context, oscillator: { type: 'sine' }, envelope: { attack: 0.001, decay: 0.05, sustain: 0, release: 0.02 } }).connect(this.clickBus);
  }

  /** Create / drop part buses and set their levels (20 ms ramp, no clicks). */
  setParts(song: Song, mix: PlaybackMix, now = false): void {
    const gains = partGains(song, mix);
    // headroom for many parts: unchanged up to two, then 1/√n (four parts: −3 dB). The limiter
    // is a fast compressor, not a ceiling; without this a four-part round clipped in renders.
    const master = MASTER * Math.min(1, Math.sqrt(2 / Math.max(1, gains.size)));
    if (now) this.master.gain.value = master;
    else this.master.gain.rampTo(master, 0.02);
    for (const [id, g] of gains) {
      let node = this.parts.get(id);
      if (!node) {
        node = new Tone.Gain({ gain: g, context: this.context }).connect(this.master);
        this.parts.set(id, node);
      } else if (now) node.gain.value = g;
      else node.gain.rampTo(g, 0.02);
    }
    for (const [id, node] of this.parts) {
      if (!gains.has(id)) {
        node.dispose();
        this.parts.delete(id);
        this.synths.get(id)?.dispose();
        this.synths.delete(id);
      }
    }
  }

  partGain(id: Id): number {
    return this.parts.get(id)?.gain.value ?? 0;
  }

  setMetronome(on: boolean): void {
    this.clickBus.gain.rampTo(on ? 0.5 : 0, 0.01);
  }

  /** One note. partId null = the audition bus (chord taps, entry preview), unaffected by the mix. */
  note(partId: Id | null, midi: number, time: number, dur: number, sound: PlaybackMix['sound'], level = 1): void {
    const dest = partId === null ? this.audition : this.parts.get(partId);
    if (!dest) return;
    const s = sampleFor(midi);
    const buf = this.buffers.get(s.file);
    if (sound === 'ooh' && buf?.loaded) {
      const src = new Tone.ToneBufferSource({
        context: this.context,
        url: buf,
        loop: true,
        loopStart: s.loopStart / s.rate,
        loopEnd: s.loopEnd / s.rate,
        playbackRate: 2 ** ((midi - s.root) / 12),
        fadeIn: ATTACK,
        fadeOut: RELEASE,
        curve: 'linear',
      }).connect(dest);
      src.onended = () => this.voices.delete(src);
      this.voices.add(src);
      src.start(time, 0, undefined, VOICE * level);
      src.stop(time + dur);
      return;
    }
    const key = partId ?? '';
    let synth = this.synths.get(key);
    if (!synth) {
      synth = new Tone.PolySynth({
        voice: Tone.Synth,
        context: this.context, // the object form: with (voice, options) the context option is not used
        options: {
          oscillator: { type: 'triangle' },
          envelope: { attack: 0.03, decay: 0.15, sustain: 0.75, release: RELEASE },
        },
      }).connect(dest);
      synth.volume.value = -6;
      this.synths.set(key, synth);
    }
    synth.triggerAttackRelease(midiHz(midi), dur, time, level);
  }

  tick(time: number, accent: boolean): void {
    this.click.triggerAttackRelease(accent ? 1760 : 1320, 0.04, time, accent ? 1 : 0.55);
  }

  /** Fade everything that is sounding (stop). */
  silence(time: number): void {
    for (const v of this.voices) {
      v.fadeOut = 0.06;
      v.stop(time);
    }
    this.voices.clear();
    for (const s of this.synths.values()) s.releaseAll(time);
  }

  dispose(): void {
    this.silence(Tone.now());
    for (const n of this.parts.values()) n.dispose();
    for (const s of this.synths.values()) s.dispose();
    this.click.dispose();
    this.clickBus.dispose();
    this.audition.dispose();
    this.master.dispose();
    this.limiter.dispose();
  }
}

export interface PlayRequest {
  song: Song;
  mix: PlaybackMix;
  /** Start tick (the cursor). */
  from: Tick;
  /** Loop this range instead of playing to the end. */
  loop: [Tick, Tick] | null;
  metronome: boolean;
}

export interface LogEntry {
  partId: Id;
  midi: number;
  tick: Tick;
  /** Audio-context time the note starts. */
  time: number;
  dur: number;
  /** The part's gain when it started (mute / solo / learning). */
  gain: number;
}

/**
 * Tone 15 can call a transport event twice: when one scheduling window ends
 * within 1e-6 tick after the event's tick, the next window snaps back onto it
 * (TickSource.forEachTickBetween, `EQ(offset, 1) ? 0 : offset`, tone 15.1.22).
 * Seen in 2 of about 20 runs of the learning-mode test as a doubled note at
 * tick 3840: at 44.1 kHz and ♩ = 192, with play starting 60 ms ahead, that is
 * the one tick in the song where a window can end exactly on a tick. A repeat
 * within 1 ms is that, never a loop pass (no loop is that short), so it is dropped.
 */
let droppedRepeats = 0;
function oncePerTime(cb: (time: number) => void): (time: number) => void {
  let last = -Infinity;
  return (time) => {
    if (Math.abs(time - last) < 0.001) {
      droppedRepeats++;
      return;
    }
    last = time;
    cb(time);
  };
}

/**
 * Schedule a song's notes (and clicks) on a transport. Shared by live
 * playback and offline renders, so both play exactly the same events.
 */
function scheduleOn(
  transport: ReturnType<typeof Tone.getTransport>,
  graph: Graph,
  req: Omit<PlayRequest, 'metronome'>,
  window: [Tick, Tick],
  soundNow: () => PlaybackMix['sound'],
  onNote?: (e: LogEntry) => void,
  onClick?: (c: { tick: Tick; accent: boolean; time: number }) => void,
): void {
  const evs = windowEvents(soundingEvents(req.song), window[0], window[1]);
  for (const ev of evs) {
    transport.schedule(oncePerTime((time) => {
      const dur = ev.dur * secondsPerTick(transport.bpm.value);
      graph.note(ev.partId, ev.midi, time, dur, soundNow());
      onNote?.({ partId: ev.partId, midi: ev.midi, tick: ev.tick, time, dur, gain: graph.partGain(ev.partId) });
    }), `${ev.tick}i`);
  }
  for (const c of clicks(req.song, window[0], window[1]))
    transport.schedule(oncePerTime((time) => {
      graph.tick(time, c.accent);
      onClick?.({ tick: c.tick, accent: c.accent, time });
    }), `${c.tick}i`);
}

/** Append to a bounded diagnostics log. */
function keep<T>(log: T[], e: T): void {
  log.push(e);
  if (log.length > 1000) log.splice(0, log.length - 1000);
}

export class Engine {
  private readonly graph: Graph;
  private readonly transport: ReturnType<typeof Tone.getTransport>;
  private req: PlayRequest | null = null;
  private window: [Tick, Tick] = [0, 0];
  /** Context time the transport starts at (play is scheduled slightly ahead). */
  private startAt = 0;
  private onEnd: (() => void) | null = null;
  /** Last notes started (test hook / diagnostics). */
  readonly log: LogEntry[] = [];
  /** Last metronome clicks (test hook). */
  readonly clickLog: Array<{ tick: Tick; accent: boolean; time: number }> = [];
  /** Last chord taps / note previews (test hook). */
  readonly auditionLog: Array<{ midis: number[]; time: number; sound: PlaybackMix['sound'] }> = [];

  private constructor(private readonly buffers: Buffers) {
    this.transport = Tone.getTransport();
    this.transport.PPQ = PPQ;
    this.graph = new Graph(buffers);
  }

  /** Take over the app's AudioContext (created on the first gesture) and load the samples. */
  static async create(raw: AudioContext): Promise<Engine> {
    Tone.setContext(raw, true);
    const buffers = await loadBuffers();
    return new Engine(buffers);
  }

  /** From the play request (the transport itself starts 60 ms later) until stop or the end. */
  get playing(): boolean {
    return this.req !== null;
  }

  /** The tick being heard now (output latency allowed for), or null when stopped. */
  playheadTick(): Tick | null {
    if (!this.playing) return null;
    const raw = Tone.getContext().rawContext as AudioContext;
    const t = raw.currentTime - (raw.outputLatency || 0);
    if (t < this.startAt) return this.window[0];
    return Math.max(this.window[0], this.transport.getTicksAtTime(t));
  }

  play(req: PlayRequest, onEnd: () => void): void {
    this.stop();
    this.req = req;
    this.onEnd = onEnd;
    this.graph.setParts(req.song, req.mix, true);
    this.graph.setMetronome(req.metronome);
    this.transport.bpm.value = req.song.tempoBpm;
    const end = playEnd(req.song);
    const from = req.from >= end ? 0 : req.from;
    this.window = req.loop ?? [from, end];
    this.transport.loop = !!req.loop;
    if (req.loop) this.transport.setLoopPoints(`${req.loop[0]}i`, `${req.loop[1]}i`);
    this.scheduleAll();
    this.startAt = Tone.now() + 0.06;
    this.transport.start(this.startAt, `${this.window[0]}i`);
  }

  private scheduleAll(): void {
    const req = this.req;
    if (!req) return;
    this.transport.cancel(0);
    scheduleOn(
      this.transport,
      this.graph,
      req,
      this.window,
      () => this.req?.mix.sound ?? 'ooh',
      (e) => keep(this.log, e),
      (c) => {
        if (this.req?.metronome) keep(this.clickLog, c);
      },
    );
    if (!req.loop) {
      this.transport.schedule((time) => {
        Tone.getDraw().schedule(() => this.finish(), time + RELEASE);
      }, `${this.window[1]}i`);
    }
  }

  private finish(): void {
    const cb = this.onEnd;
    this.stop();
    cb?.();
  }

  /** The song, mix, loop or metronome changed during playback: levels at once, events rescheduled from here on. */
  update(next: PlayRequest): void {
    const prev = this.req;
    if (!prev) return;
    this.req = next;
    this.graph.setParts(next.song, next.mix);
    this.graph.setMetronome(next.metronome);
    if (next.song.tempoBpm !== prev.song.tempoBpm) this.transport.bpm.value = next.song.tempoBpm;
    const loopChanged = prev.loop?.[0] !== next.loop?.[0] || prev.loop?.[1] !== next.loop?.[1];
    if (loopChanged) {
      if (next.loop) {
        this.window = next.loop;
        this.transport.setLoopPoints(`${next.loop[0]}i`, `${next.loop[1]}i`);
        this.transport.loop = true;
        const t = this.transport.ticks;
        if (t < next.loop[0] || t >= next.loop[1]) this.transport.ticks = next.loop[0];
      } else {
        this.transport.loop = false;
        this.window = [this.window[0], playEnd(next.song)];
      }
    } else if (next.song !== prev.song && !next.loop) {
      this.window = [this.window[0], playEnd(next.song)];
    }
    if (loopChanged || next.song !== prev.song) this.scheduleAll();
  }

  stop(): void {
    this.transport.stop(); // also cancels a start still pending (play schedules it 60 ms ahead)
    this.transport.cancel(0);
    this.graph.silence(Tone.now());
    this.req = null;
    this.onEnd = null;
  }

  /** Chord taps and note-entry previews: straight to the output, now. */
  audition(midis: number[], dur: number, sound: PlaybackMix['sound']): void {
    const t = Tone.now() + 0.01;
    keep(this.auditionLog, { midis, time: t, sound });
    for (const m of midis) this.graph.note(null, m, t, dur, sound, midis.length > 3 ? 0.75 : 1);
  }

  /** Repeated transport calls dropped so far (test hook; see oncePerTime). */
  get droppedRepeats(): number {
    return droppedRepeats;
  }

  /** Current level of each part's bus (test hook). */
  gains(): Record<Id, number> {
    const out: Record<Id, number> = {};
    for (const p of this.req?.song.parts ?? []) out[p.id] = this.graph.partGain(p.id);
    return out;
  }

  /**
   * Render a song offline with the same graph and schedule (test hook: lets
   * a test measure what learning mode actually does to the sound).
   * Returns RMS per 50 ms window, mono (and the samples, when asked).
   */
  async renderOffline(
    req: Omit<PlayRequest, 'metronome'>,
    seconds: number,
    opts: { sampleRate?: number; samples?: boolean } = {},
  ): Promise<{ rms: number[]; sampleRate: number; samples?: number[] }> {
    const sampleRate = opts.sampleRate ?? 22050;
    const buffer = await Tone.Offline(async ({ transport }) => {
      const buffers = await loadBuffers(); // decoded in the offline context
      const g = new Graph(buffers);
      transport.PPQ = PPQ;
      transport.bpm.value = req.song.tempoBpm;
      g.setParts(req.song, req.mix, true);
      const end = playEnd(req.song);
      scheduleOn(transport, g, req, req.loop ?? [req.from, end], () => req.mix.sound);
      transport.start(0, `${req.from}i`);
    }, seconds, 1, sampleRate);
    const data = buffer.getChannelData(0);
    const win = Math.round(sampleRate * 0.05);
    const rms: number[] = [];
    for (let i = 0; i + win <= data.length; i += win) {
      let s = 0;
      for (let k = i; k < i + win; k++) s += data[k]! * data[k]!;
      rms.push(Math.sqrt(s / win));
    }
    return opts.samples ? { rms, sampleRate, samples: Array.from(data) } : { rms, sampleRate };
  }
}
