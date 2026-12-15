/**
 * Short pitch preview when a note is entered (§4.4). Tone.js (§2) is loaded
 * lazily on first use so it never delays first paint. Full playback is
 * Version D (§8).
 */
type ToneModule = typeof import('tone');
type Voice = { triggerAttackRelease: (f: number, d: number) => unknown };

let tone: Promise<{ T: ToneModule; synth: Voice }> | null = null;

function load(): Promise<{ T: ToneModule; synth: Voice }> {
  tone ??= import('tone').then((T) => {
    const synth = new T.Synth({
      oscillator: { type: 'triangle' },
      envelope: { attack: 0.01, decay: 0.12, sustain: 0.25, release: 0.35 },
      volume: -12,
    }).toDestination();
    return { T, synth };
  });
  return tone;
}

export const midiToHz = (m: number): number => 440 * 2 ** ((m - 69) / 12);

/** Play a MIDI pitch briefly. Must be called from a user gesture the first time (audio unlock). */
export async function previewPitch(midi: number): Promise<void> {
  try {
    const { T, synth } = await load();
    await T.start();
    synth.triggerAttackRelease(midiToHz(midi), 0.28);
  } catch {
    // audio unavailable (no output device, blocked autoplay): entry still works
  }
}
