/**
 * Audio unlock (§8: "On iOS/iPadOS, unlock the audio context on the first
 * user gesture").
 *
 * Browsers start an AudioContext only from a user gesture, and iOS Safari is
 * strict about it: resume() has to run inside the gesture's handler. Tone.js
 * is loaded lazily (§11), so it cannot be what resumes the context on the
 * first tap. This module creates and resumes the one AudioContext the app
 * uses, synchronously, on the first gesture anywhere (and again from every
 * play / audition gesture), and plays one silent sample, which is what
 * finishes the unlock on older iOS versions. The engine hands this context to
 * Tone.js when it loads.
 *
 * Activation-triggering events (HTML spec): keydown, mousedown, pointerdown
 * from a mouse, pointerup from touch/pen, touchend. A touch pointerdown is NOT
 * one, so touches unlock on release.
 */
type AC = typeof AudioContext;

let ctx: AudioContext | null = null;

export function audioContext(): AudioContext | null {
  return ctx;
}

/** Create / resume the context. Call from a user gesture. Returns null where Web Audio is missing. */
export function unlockAudio(): AudioContext | null {
  const Ctor = (globalThis as { AudioContext?: AC; webkitAudioContext?: AC }).AudioContext ?? (globalThis as { webkitAudioContext?: AC }).webkitAudioContext;
  if (!Ctor) return null;
  try {
    ctx ??= new Ctor({ latencyHint: 'interactive' });
    if (ctx.state !== 'running') {
      void ctx.resume().catch(() => {});
      const b = ctx.createBuffer(1, 1, ctx.sampleRate);
      const s = ctx.createBufferSource();
      s.buffer = b;
      s.connect(ctx.destination);
      s.start(0);
    }
  } catch {
    return null;
  }
  return ctx;
}

const EVENTS = ['pointerdown', 'pointerup', 'touchend', 'keydown', 'mousedown'] as const;

/** Listen for the first gesture; `onFirst` runs once, after the context exists (preload the engine there). */
export function installAudioUnlock(onFirst?: () => void): () => void {
  let first = true;
  const remove = (): void => EVENTS.forEach((t) => window.removeEventListener(t, handler, true));
  function handler(e: Event): void {
    if (e.type === 'pointerdown' && (e as PointerEvent).pointerType !== 'mouse') return;
    if (e.type === 'keydown' && (e as KeyboardEvent).key === 'Escape') return;
    const c = unlockAudio();
    if (!c) return remove();
    if (first) {
      first = false;
      onFirst?.();
    }
    if (c.state === 'running') remove();
    else void c.resume().then(() => c.state === 'running' && remove(), () => {});
  }
  EVENTS.forEach((t) => window.addEventListener(t, handler, true));
  return remove;
}

/** iPhone / iPad (iPadOS reports itself as a Mac with touch). */
export function isIOS(): boolean {
  if (typeof navigator === 'undefined') return false;
  return /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
}
