/** Playback controls (§8): play / stop, loop, metronome, tempo, learning mode, and the Mix panel. */
import { useEffect, useState } from 'react';
import { useStore } from 'zustand';
import { setLoop, setMetronome, togglePlay, transport } from '../audio/player';
import { isIOS } from '../audio/unlock';
import { mixFor } from '../playback/schedule';
import * as A from '../state/actions';
import { closeCoalesce, setUi, useEditor, type EditorStore } from '../state/store';
import { partColor, resolveDark } from './theme';

function MetronomeIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M5.2 2h5.6l2.4 12H2.8z" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" />
      <path d="M8 11.5 11.6 4" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
    </svg>
  );
}

function TempoInput({ store }: { store: EditorStore }) {
  const tempo = useEditor(store, (s) => s.song.tempoBpm);
  const [draft, setDraft] = useState(String(tempo));
  useEffect(() => setDraft(String(tempo)), [tempo]);
  const commit = (v: string, close: boolean): void => {
    const n = Number(v);
    if (Number.isFinite(n) && n >= 20 && n <= 300) A.setTempo(store, n);
    else setDraft(String(store.getState().song.tempoBpm));
    if (close) closeCoalesce(store);
  };
  return (
    <label className="tb-select tempo" title="Tempo, quarter notes per minute">
      ♩=
      <input
        type="number"
        min={20}
        max={300}
        inputMode="numeric"
        value={draft}
        aria-label="Tempo"
        onChange={(e) => {
          setDraft(e.target.value);
          // arrows / spinner give whole values: apply them live; typing applies on Enter or leaving the field
          const n = Number(e.target.value);
          if ((e.nativeEvent as InputEvent).inputType === undefined && n >= 20 && n <= 300) commit(e.target.value, false);
        }}
        onBlur={(e) => commit(e.target.value, true)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') commit((e.target as HTMLInputElement).value, true);
          e.stopPropagation();
        }}
      />
    </label>
  );
}

export function TransportControls({ store }: { store: EditorStore }) {
  const t = useStore(transport);
  const parts = useEditor(store, (s) => s.song.parts);
  const learn = useEditor(store, (s) => mixFor(s.song).learnPartId);
  const sorted = [...parts].sort((a, b) => a.order - b.order);
  return (
    <div className="tb-group transport" role="group" aria-label="Playback">
      <button
        className={`tb play ${t.playing ? 'on' : ''}`}
        aria-pressed={t.playing}
        aria-label={t.playing ? 'Stop' : 'Play'}
        title={t.error ? `Audio problem: ${t.error}` : 'Play / stop from the cursor (Space)'}
        onClick={() => togglePlay(store)}
        data-testid="play"
        data-state={t.loading ? 'loading' : t.playing ? 'playing' : 'stopped'}
      >
        {t.loading ? '…' : t.playing ? '■' : '▶'}
      </button>
      <button className={`tb ${t.loop ? 'on' : ''}`} aria-pressed={t.loop} aria-label="Loop" title="Loop the selection, or the current measure (L)" onClick={() => setLoop(store, !t.loop)}>
        ⟲
      </button>
      <button className={`tb ${t.metronome ? 'on' : ''}`} aria-pressed={t.metronome} aria-label="Metronome" title="Metronome" onClick={() => setMetronome(store, !t.metronome)}>
        <MetronomeIcon />
      </button>
      <TempoInput store={store} />
      <label className="tb-select" title="Learning mode: one part at full level, the others quieter">
        Learn
        <select value={learn ?? ''} onChange={(e) => A.setPlaybackMix(store, { learnPartId: e.target.value || null })} aria-label="Learning mode part">
          <option value="">off</option>
          {sorted.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
      </label>
      <button className="tb" onClick={() => setUi(store, { panel: 'mix' })} title="Mute, solo, learning level, sound">
        Mix…
      </button>
      {t.error && (
        <span className="danger-text small" role="status">
          No audio
        </span>
      )}
    </div>
  );
}

export function MixPanel({ store }: { store: EditorStore }) {
  const song = useEditor(store, (s) => s.song);
  const theme = useEditor(store, (s) => s.ui.theme);
  const mix = mixFor(song);
  const dark = resolveDark(theme);
  const parts = [...song.parts].sort((a, b) => a.order - b.order);
  const close = (): void => setUi(store, { panel: null });
  const toggle = (k: 'muted' | 'solo', id: string, on: boolean): void =>
    A.setPlaybackMix(store, { [k]: on ? [...mix[k], id] : mix[k].filter((x) => x !== id) });
  return (
    <div className="panel-backdrop" onPointerDown={(e) => e.target === e.currentTarget && close()}>
      <aside className="panel" role="dialog" aria-label="Mix">
        <div className="panel-head">
          <h2>Mix</h2>
          <button className="tb" onClick={close} aria-label="Close">
            ✕
          </button>
        </div>
        <div className="panel-body mix">
          <table className="mix-table">
            <thead>
              <tr>
                <th>Part</th>
                <th title="Mute">Mute</th>
                <th title="Solo">Solo</th>
                <th title="Learning mode: this part at 100 %">Learn</th>
              </tr>
            </thead>
            <tbody>
              {parts.map((p) => (
                <tr key={p.id}>
                  <td>
                    <i className="sw" style={{ background: partColor(p.color, dark) }} /> {p.name}
                  </td>
                  <td>
                    <label className="hit"><input type="checkbox" checked={mix.muted.includes(p.id)} onChange={(e) => toggle('muted', p.id, e.target.checked)} aria-label={`Mute ${p.name}`} /></label>
                  </td>
                  <td>
                    <label className="hit"><input type="checkbox" checked={mix.solo.includes(p.id)} onChange={(e) => toggle('solo', p.id, e.target.checked)} aria-label={`Solo ${p.name}`} /></label>
                  </td>
                  <td>
                    <label className="hit"><input
                      type="radio"
                      name="learn"
                      checked={mix.learnPartId === p.id}
                      onChange={() => A.setPlaybackMix(store, { learnPartId: p.id })}
                      aria-label={`Learn ${p.name}`}
                    /></label>
                  </td>
                </tr>
              ))}
              <tr>
                <td colSpan={3} className="muted">
                  Learning mode off
                </td>
                <td>
                  <label className="hit"><input type="radio" name="learn" checked={mix.learnPartId === null} onChange={() => A.setPlaybackMix(store, { learnPartId: null })} aria-label="Learning mode off" /></label>
                </td>
              </tr>
            </tbody>
          </table>
          <label className="row">
            Other parts in learning mode
            <input
              type="range"
              min={0}
              max={100}
              step={5}
              value={Math.round(mix.learnLevel * 100)}
              onChange={(e) => A.setPlaybackMix(store, { learnLevel: Number(e.target.value) / 100 })}
              aria-label="Learning level"
            />
            <output>{Math.round(mix.learnLevel * 100)} %</output>
          </label>
          <div className="checks" role="radiogroup" aria-label="Sound">
            Sound
            <label>
              <input type="radio" name="sound" checked={mix.sound === 'ooh'} onChange={() => A.setPlaybackMix(store, { sound: 'ooh' })} /> “Ooh” voices
            </label>
            <label>
              <input type="radio" name="sound" checked={mix.sound === 'synth'} onChange={() => A.setPlaybackMix(store, { sound: 'synth' })} /> Soft synth
            </label>
          </div>
          <p className="hint">
            Levels are amplitude: 30 % is about 10 dB quieter. The mix is saved with the song. “Ooh” samples: FluidR3 SoundFont by Frank Wen (MIT licence).
          </p>
          {isIOS() && (
            <p className="hint warn" data-testid="ios-note">
              No sound on iPhone or iPad? The silent (ring/silent) switch, or silent mode in Control Center, also mutes web audio. Turn it off, or use headphones.
            </p>
          )}
        </div>
      </aside>
    </div>
  );
}
