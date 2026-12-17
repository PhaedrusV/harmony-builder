/** Side panels: songs (§10), parts & presets (§6), song settings, keyboard help (§4.6). */
import { useEffect, useState } from 'react';
import { measures } from '../engine/meter';
import { displaySpelling } from '../engine/pitch';
import { Note as TNote } from 'tonal';
import { barbershopStress } from '../model/fixtures/barbershopStress';
import { jesusLovesMe } from '../model/fixtures/jesusLovesMe';
import { rowYourBoat } from '../model/fixtures/rowYourBoat';
import { makeId } from '../model/factory';
import { newSong } from '../model/newSong';
import { PRESETS, presetFromParts, type Preset } from '../model/presets';
import type { Clef, Mode, Part, Song, StemDir } from '../model/types';
import { PPQ } from '../model/types';
import * as A from '../state/actions';
import * as P from '../state/persist';
import { loadSong, setUi, useEditor, type EditorStore } from '../state/store';
import { KEY_HELP } from './keyboard';

function Panel({ title, onClose, children, wide }: { title: string; onClose: () => void; children: React.ReactNode; wide?: boolean }) {
  return (
    <div className="panel-backdrop" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <aside className={`panel ${wide ? 'wide' : ''}`} role="dialog" aria-label={title}>
        <div className="panel-head">
          <h2>{title}</h2>
          <button className="tb" onClick={onClose} aria-label="Close">
            ✕
          </button>
        </div>
        <div className="panel-body">{children}</div>
      </aside>
    </div>
  );
}

const close = (store: EditorStore) => () => setUi(store, { panel: null });

// ---------------------------------------------------------------------------
// Songs

const TONICS = ['C', 'G', 'D', 'A', 'E', 'B', 'F#', 'C#', 'F', 'Bb', 'Eb', 'Ab', 'Db', 'Gb', 'Cb'];
const MODES: Mode[] = ['major', 'minor', 'dorian', 'mixolydian'];
const METERS: Array<[number, number]> = [
  [4, 4],
  [3, 4],
  [2, 4],
  [2, 2],
  [6, 8],
  [9, 8],
  [12, 8],
];

export function SongsPanel({ store, userPresets }: { store: EditorStore; userPresets: Preset[] }) {
  const current = useEditor(store, (s) => s.song);
  const [songs, setSongs] = useState<Array<{ id: string; title: string; updatedAt: number }>>([]);
  const [form, setForm] = useState({ title: 'Untitled', preset: 'generic', tonic: 'C', mode: 'major' as Mode, meter: '4/4', pickup: 0, bars: 8, tempo: 96 });
  const refresh = () => void P.listSongs().then(setSongs);
  useEffect(refresh, [current.id]);
  const open = async (song: Song) => {
    await P.saveSong(store.getState().song);
    loadSong(store, song);
    P.rememberLastSong(song.id);
    await P.saveSong(song);
    refresh();
  };
  const allPresets = [...PRESETS, ...userPresets];
  const create = () => {
    const [beats, unit] = form.meter.split('/').map(Number) as [number, number];
    const preset = allPresets.find((p) => p.id === form.preset) ?? PRESETS[0]!;
    const song = newSong({
      title: form.title.trim() || 'Untitled',
      preset,
      tonicSpelling: form.tonic,
      tonicPc: TNote.chroma(form.tonic),
      mode: form.mode,
      beats,
      beatUnit: unit,
      pickupTicks: form.pickup,
      bars: form.bars,
      tempoBpm: form.tempo,
    });
    void open(song);
  };
  const example = (make: () => Song) => {
    const s = make();
    void open({ ...s, id: makeId('song') });
  };
  return (
    <Panel title="Songs" onClose={close(store)} wide>
      <section>
        <h3>New song</h3>
        <div className="form-grid">
          <label>
            Title <input value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} />
          </label>
          <label>
            Parts
            <select value={form.preset} onChange={(e) => setForm({ ...form, preset: e.target.value })}>
              {allPresets.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Key
            <span className="row">
              <select value={form.tonic} onChange={(e) => setForm({ ...form, tonic: e.target.value })}>
                {TONICS.map((t) => (
                  <option key={t} value={t}>
                    {displaySpelling(t)}
                  </option>
                ))}
              </select>
              <select value={form.mode} onChange={(e) => setForm({ ...form, mode: e.target.value as Mode })}>
                {MODES.map((m) => (
                  <option key={m}>{m}</option>
                ))}
              </select>
            </span>
          </label>
          <label>
            Meter
            <select value={form.meter} onChange={(e) => setForm({ ...form, meter: e.target.value })}>
              {METERS.map(([b, u]) => (
                <option key={`${b}/${u}`}>{`${b}/${u}`}</option>
              ))}
            </select>
          </label>
          <label>
            Pickup
            <select value={form.pickup} onChange={(e) => setForm({ ...form, pickup: Number(e.target.value) })}>
              <option value={0}>none</option>
              <option value={PPQ / 2}>1 eighth</option>
              <option value={PPQ}>1 beat</option>
              <option value={2 * PPQ}>2 beats</option>
              <option value={3 * PPQ}>3 beats</option>
            </select>
          </label>
          <label>
            Measures <input type="number" min={1} max={512} value={form.bars} onChange={(e) => setForm({ ...form, bars: Number(e.target.value) })} />
          </label>
          <label>
            Tempo <input type="number" min={20} max={300} value={form.tempo} onChange={(e) => setForm({ ...form, tempo: Number(e.target.value) })} />
          </label>
        </div>
        <button className="primary" onClick={create}>
          Create
        </button>
      </section>
      <section>
        <h3>Your songs</h3>
        <ul className="song-list">
          {songs.map((s) => (
            <li key={s.id} className={s.id === current.id ? 'current' : ''}>
              <button className="link" onClick={() => void P.loadSongRecord(s.id).then((x) => x && open(x))}>
                {s.title || 'Untitled'}
              </button>
              <span className="muted">{new Date(s.updatedAt).toLocaleString()}</span>
              <span className="actions">
                <button
                  className="chip"
                  onClick={async () => {
                    const t = prompt('Rename song', s.title);
                    if (t === null) return;
                    if (s.id === current.id) A.setSongMeta(store, { title: t });
                    else await P.renameSong(s.id, t);
                    refresh();
                  }}
                >
                  Rename
                </button>
                <button className="chip" onClick={async () => (await P.duplicateSong(s.id), refresh())}>
                  Duplicate
                </button>
                <button
                  className="chip danger"
                  disabled={s.id === current.id}
                  title={s.id === current.id ? 'Open another song first' : ''}
                  onClick={async () => {
                    if (!confirm(`Delete “${s.title}”? This cannot be undone.`)) return;
                    await P.deleteSongRecord(s.id);
                    refresh();
                  }}
                >
                  Delete
                </button>
              </span>
            </li>
          ))}
        </ul>
      </section>
      <section>
        <h3>Files</h3>
        <div className="row wrap">
          <button className="chip" onClick={() => P.downloadSongFile(store.getState().song)}>
            Save .harmony.json
          </button>
          <label className="chip file">
            Open .harmony.json…
            <input
              type="file"
              accept=".json,.harmony.json,application/json"
              onChange={async (e) => {
                const f = e.target.files?.[0];
                if (!f) return;
                try {
                  await open(await P.importSongFile(f));
                } catch (err) {
                  alert(`Could not open the file: ${(err as Error).message}`);
                }
                e.target.value = '';
              }}
            />
          </label>
        </div>
        <h3>Examples</h3>
        <div className="row wrap">
          <button className="chip" onClick={() => example(jesusLovesMe)}>
            “Jesus Loves Me” (§13 fixture)
          </button>
          <button className="chip" onClick={() => example(barbershopStress)}>
            Barbershop TTBB stress test
          </button>
          <button className="chip" onClick={() => example(rowYourBoat)}>
            “Row, Row, Row Your Boat” (4-part round)
          </button>
        </div>
      </section>
    </Panel>
  );
}

// ---------------------------------------------------------------------------
// Parts

const CLEFS: Array<{ v: Clef; label: string }> = [
  { v: 'treble', label: 'Treble' },
  { v: 'treble8vb', label: 'Treble 8vb' },
  { v: 'bass', label: 'Bass' },
  { v: 'bass8va', label: 'Bass 8va' },
  { v: 'alto', label: 'Alto' },
];

const noteName = (m: number) => TNote.fromMidiSharps(m);
function parseNote(s: string): number | null {
  const m = TNote.midi(s.trim().replace('♯', '#').replace('♭', 'b'));
  return m === null ? null : m;
}

function PartRow({ store, part, first, last, onlyOne }: { store: EditorStore; part: Part; first: boolean; last: boolean; onlyOne: boolean }) {
  const up = (c: Partial<Omit<Part, 'id'>>) => A.updatePart(store, part.id, c);
  const text = (k: 'name' | 'abbrev' | 'staffGroup') => ({
    defaultValue: part[k] ?? '',
    onBlur: (e: React.FocusEvent<HTMLInputElement>) => {
      const v = e.target.value.trim();
      if (k === 'staffGroup') up(v ? { staffGroup: v } : { staffGroup: undefined });
      else if (v && v !== part[k]) up({ [k]: v });
    },
    onKeyDown: (e: React.KeyboardEvent<HTMLInputElement>) => e.key === 'Enter' && e.currentTarget.blur(),
  });
  const range = (k: 'rangeLow' | 'rangeHigh') => ({
    defaultValue: noteName(part[k]),
    onBlur: (e: React.FocusEvent<HTMLInputElement>) => {
      const m = parseNote(e.target.value);
      if (m === null) e.target.value = noteName(part[k]);
      else if (m !== part[k]) up({ [k]: m });
    },
    onKeyDown: (e: React.KeyboardEvent<HTMLInputElement>) => e.key === 'Enter' && e.currentTarget.blur(),
  });
  return (
    <tr key={`${part.id}:${part.name}:${part.rangeLow}:${part.rangeHigh}:${part.staffGroup}`}>
      <td>
        <input type="color" value={part.color} onChange={(e) => up({ color: e.target.value })} aria-label="Color" />
      </td>
      <td>
        <input className="w-name" {...text('name')} aria-label="Name" />
      </td>
      <td>
        <input className="w-abbr" {...text('abbrev')} aria-label="Abbreviation" />
      </td>
      <td>
        <select value={part.clef} onChange={(e) => up({ clef: e.target.value as Clef })} aria-label="Clef">
          {CLEFS.map((c) => (
            <option key={c.v} value={c.v}>
              {c.label}
            </option>
          ))}
        </select>
      </td>
      <td className="nowrap">
        <input className="w-note" {...range('rangeLow')} aria-label="Range low" />–<input className="w-note" {...range('rangeHigh')} aria-label="Range high" />
      </td>
      <td>
        <label className="hit">
          <input type="checkbox" checked={part.isMelody} onChange={(e) => up({ isMelody: e.target.checked })} aria-label="Melody" />
        </label>
      </td>
      <td>
        <input className="w-abbr" {...text('staffGroup')} placeholder="—" aria-label="Staff group" />
      </td>
      <td>
        <select value={part.stemDir ?? ''} onChange={(e) => up({ stemDir: (e.target.value || undefined) as StemDir | undefined })} aria-label="Stems">
          <option value="">auto</option>
          <option value="up">up</option>
          <option value="down">down</option>
        </select>
      </td>
      <td className="nowrap">
        <button className="chip" disabled={first} onClick={() => A.movePart(store, part.id, -1)} aria-label="Move up">
          ↑
        </button>
        <button className="chip" disabled={last} onClick={() => A.movePart(store, part.id, 1)} aria-label="Move down">
          ↓
        </button>
        <button
          className="chip danger"
          disabled={onlyOne}
          onClick={() => {
            const n = store.getState().song.notes.filter((x) => x.partId === part.id).length;
            if (n && !confirm(`Delete ${part.name} and its ${n} notes? (Undo restores them.)`)) return;
            A.deletePart(store, part.id);
          }}
          aria-label="Delete part"
        >
          ✕
        </button>
      </td>
    </tr>
  );
}

export function PartsPanel({ store, userPresets, reloadPresets }: { store: EditorStore; userPresets: Preset[]; reloadPresets: () => void }) {
  const parts = useEditor(store, (s) => s.song.parts);
  const sorted = [...parts].sort((a, b) => a.order - b.order);
  const [presetId, setPresetId] = useState('generic');
  const all = [...PRESETS, ...userPresets];
  const apply = () => {
    const p = all.find((x) => x.id === presetId);
    if (!p) return;
    const s = store.getState().song;
    const removed = sorted.slice(p.parts.length);
    const lost = s.notes.filter((n) => removed.some((r) => r.id === n.partId)).length;
    if (lost && !confirm(`${p.name} has ${p.parts.length} parts; ${removed.map((r) => r.name).join(', ')} and ${lost} notes will be removed. (Undo restores them.)`)) return;
    A.applyPreset(store, p);
  };
  return (
    <Panel title="Parts" onClose={close(store)} wide>
      <table className="parts-table">
        <thead>
          <tr>
            <th />
            <th>Name</th>
            <th>Abbr.</th>
            <th>Clef</th>
            <th>Range</th>
            <th>Melody</th>
            <th>Staff group</th>
            <th>Stems</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {sorted.map((p, i) => (
            <PartRow key={`${p.id}:${p.name}:${p.abbrev}:${p.rangeLow}:${p.rangeHigh}:${p.staffGroup ?? ''}`} store={store} part={p} first={i === 0} last={i === sorted.length - 1} onlyOne={sorted.length === 1} />
          ))}
        </tbody>
      </table>
      <button className="chip" disabled={parts.length >= A.MAX_PARTS} onClick={() => A.addPart(store)}>
        + Add part
      </button>
      <span className="hint"> 1–8 parts. Parts sharing a staff group share one staff in close score.</span>
      <section>
        <h3>Presets</h3>
        <div className="row wrap">
          <select value={presetId} onChange={(e) => setPresetId(e.target.value)} aria-label="Preset">
            {all.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
          <button className="chip" onClick={apply}>
            Apply to this song
          </button>
          <button
            className="chip"
            onClick={async () => {
              const name = prompt('Preset name', 'My setup');
              if (!name) return;
              await P.saveUserPreset(presetFromParts(`user-${makeId('ps')}`, name, store.getState().song.parts));
              reloadPresets();
            }}
          >
            Save current parts as preset
          </button>
        </div>
        {userPresets.length > 0 && (
          <ul className="song-list">
            {userPresets.map((p) => (
              <li key={p.id}>
                {p.name} <span className="muted">({p.parts.map((x) => x.name).join(', ')})</span>
                <button className="chip danger" onClick={async () => (await P.deleteUserPreset(p.id), reloadPresets())}>
                  Delete
                </button>
              </li>
            ))}
          </ul>
        )}
        <p className="hint">
          Ranges are commonly published values (sources in <code>src/model/presets.ts</code>); edit them freely. Women’s barbershop writes baritone and bass in a
          bass clef that sounds an octave higher (“Bass 8va”).
        </p>
      </section>
    </Panel>
  );
}

// ---------------------------------------------------------------------------
// Song settings

export function SettingsPanel({ store }: { store: EditorStore }) {
  const song = useEditor(store, (s) => s.song);
  const key = song.keySpans[0]!;
  const meter = song.meterSpans[0]!;
  const bars = measures(song).filter((m) => !m.isPickup).length;
  const meta = (k: 'title' | 'subtitle' | 'composer' | 'arranger') => ({
    defaultValue: song[k] ?? '',
    onBlur: (e: React.FocusEvent<HTMLInputElement>) => e.target.value !== (song[k] ?? '') && A.setSongMeta(store, { [k]: e.target.value }),
    onKeyDown: (e: React.KeyboardEvent<HTMLInputElement>) => e.key === 'Enter' && e.currentTarget.blur(),
  });
  const set = song.settings;
  return (
    <Panel title="Song" onClose={close(store)}>
      <div className="form-grid" key={song.id + song.title}>
        <label>
          Title <input {...meta('title')} />
        </label>
        <label>
          Subtitle <input {...meta('subtitle')} />
        </label>
        <label>
          Composer <input {...meta('composer')} />
        </label>
        <label>
          Arranger <input {...meta('arranger')} />
        </label>
        <label>
          Key
          <span className="row">
            <select value={key.tonicSpelling} onChange={(e) => A.setKey(store, e.target.value, key.mode)}>
              {TONICS.map((t) => (
                <option key={t} value={t}>
                  {displaySpelling(t)}
                </option>
              ))}
            </select>
            <select value={key.mode} onChange={(e) => A.setKey(store, key.tonicSpelling, e.target.value as Mode)}>
              {MODES.map((m) => (
                <option key={m}>{m}</option>
              ))}
            </select>
          </span>
        </label>
        <label>
          Meter
          <select
            value={`${meter.beats}/${meter.beatUnit}`}
            onChange={(e) => {
              const [b, u] = e.target.value.split('/').map(Number) as [number, number];
              A.setMeter(store, b, u);
            }}
          >
            {METERS.map(([b, u]) => (
              <option key={`${b}/${u}`}>{`${b}/${u}`}</option>
            ))}
          </select>
        </label>
        <label>
          Pickup
          <select value={song.pickupTicks} onChange={(e) => A.setMeter(store, meter.beats, meter.beatUnit, Number(e.target.value))}>
            <option value={0}>none</option>
            <option value={PPQ / 2}>1 eighth</option>
            <option value={PPQ}>1 beat</option>
            <option value={2 * PPQ}>2 beats</option>
            <option value={3 * PPQ}>3 beats</option>
          </select>
        </label>
        <label>
          Measures
          <input
            type="number"
            min={1}
            max={512}
            defaultValue={bars}
            key={bars}
            onBlur={(e) => {
              const n = Number(e.target.value);
              if (!Number.isFinite(n) || n === bars) return;
              const lost = song.notes.filter((x) => x.start >= song.pickupTicks + n * ((meter.beats * 4 * PPQ) / meter.beatUnit)).length;
              if (lost && !confirm(`${lost} notes past measure ${n} will be removed. (Undo restores them.)`)) {
                e.target.value = String(bars);
                return;
              }
              A.setMeasureCount(store, n);
            }}
          />
        </label>
        <label>
          Tempo <input type="number" min={20} max={300} defaultValue={song.tempoBpm} onBlur={(e) => A.setSongMeta(store, { tempoBpm: Number(e.target.value) || song.tempoBpm })} />
        </label>
      </div>
      <h3>Chord names</h3>
      <div className="checks">
        <label>
          <input type="radio" checked={set.chordStyle === 'maj7'} onChange={() => A.setSettings(store, { chordStyle: 'maj7' })} /> Cmaj7
        </label>
        <label>
          <input type="radio" checked={set.chordStyle === 'Δ7'} onChange={() => A.setSettings(store, { chordStyle: 'Δ7' })} /> CΔ7
        </label>
        <label>
          <input type="checkbox" checked={set.slashChords} onChange={(e) => A.setSettings(store, { slashChords: e.target.checked })} /> Slash chords for derived chords (C/E)
        </label>
        <label>
          <input type="checkbox" checked={set.fifthExempt} onChange={(e) => A.setSettings(store, { fifthExempt: e.target.checked })} /> A missing 5th is not flagged
        </label>
        <label>
          <input type="checkbox" checked={set.autoNct} onChange={(e) => A.setSettings(store, { autoNct: e.target.checked })} /> Suggest passing / neighbor tones automatically
        </label>
        <label>
          <input
            type="checkbox"
            checked={set.autoNctRequiresConfirm}
            disabled={!set.autoNct}
            onChange={(e) => A.setSettings(store, { autoNctRequiresConfirm: e.target.checked })}
          />{' '}
          …only after I accept each one
        </label>
      </div>
      <WarningChecks store={store} />
      <DisplayPrefs store={store} />
    </Panel>
  );
}

/** Row height: 44 px rows give 44 px touch targets (§11), the default on touch-first devices. */
function DisplayPrefs({ store }: { store: EditorStore }) {
  const rowHeight = useEditor(store, (s) => s.ui.rowHeight);
  return (
    <>
      <h3>Display (all songs)</h3>
      <div className="form-grid">
        <label>
          Row height
          <select value={rowHeight} onChange={(e) => setUi(store, { rowHeight: Number(e.target.value) })}>
            {![24, 32, 44].includes(rowHeight) && <option value={rowHeight}>{rowHeight} px</option>}
            <option value={24}>Compact (24 px)</option>
            <option value={32}>Medium (32 px)</option>
            <option value={44}>Touch (44 px)</option>
          </select>
        </label>
      </div>
    </>
  );
}

/** §4.4: each warning can be turned off. A preference, so it applies to every song. */
function WarningChecks({ store }: { store: EditorStore }) {
  const w = useEditor(store, (s) => s.ui.warnings);
  const toggle = (k: keyof typeof w) => (e: React.ChangeEvent<HTMLInputElement>) => setUi(store, { warnings: { ...w, [k]: e.target.checked } });
  return (
    <>
      <h3>Warnings (all songs)</h3>
      <div className="checks" role="group" aria-label="Warnings">
        <label>
          <input type="checkbox" checked={w.range} onChange={toggle('range')} /> Notes outside the part’s range (hatched)
        </label>
        <label>
          <input type="checkbox" checked={w.crossing} onChange={toggle('crossing')} /> Voice crossing (×)
        </label>
        <label>
          <input type="checkbox" checked={w.parallels} onChange={toggle('parallels')} /> Parallel 5ths and octaves (5, 8)
        </label>
      </div>
    </>
  );
}

// ---------------------------------------------------------------------------
// Help

export function HelpPanel({ store }: { store: EditorStore }) {
  return (
    <Panel title="Keyboard and mouse" onClose={close(store)}>
      <table className="keys">
        <tbody>
          {KEY_HELP.map((k) => (
            <tr key={k.keys}>
              <td>
                <kbd>{k.keys}</kbd>
              </td>
              <td>{k.action}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <h3>Mouse and touch</h3>
      <ul className="tips">
        <li>Click an empty cell: add a note in the active part (current duration, snapped). Alt-click adds even on top of another part’s note.</li>
        <li>Drag a note to move it; drag its right edge to resize. Click another part’s note to select it and make that part active.</li>
        <li>Right-click (long-press on touch): NCT tag, accept/reject an auto suggestion, flip spelling, split, delete.</li>
        <li>Chord lane: click a span to pick a chord (it also plays the chord, voiced around middle C); long-press plays what the parts actually sing. Drag a span’s right edge to resize; right-click to split, merge, clear or play. “picked X” lists the notes responsible.</li>
        <li>Row labels: ▸ expands a chromatic row, ▾ collapses it. ▲+ / ▼+ reveal another octave.</li>
        <li>Touch: pinch to zoom the grid in time; drag with two fingers to scroll. Song… → Row height sets 44 px rows (the default on touch screens).</li>
        <li>Drag across empty cells (or along the Lyrics strip) to select a time range. The bar that appears loops it (⟲) or adds lyrics to it (✎).</li>
      </ul>
      <h3>Playback</h3>
      <ul className="tips">
        <li>▶ (or Space) plays from the cursor. ⟲ Loop (or L) repeats the selected range, or the cursor’s measure.</li>
        <li>Learn: pick a part to hear it at full level and the others quieter; Mix… sets that level, mute and solo, and the sound.</li>
        <li>iPhone and iPad: the ring/silent switch can mute web audio. If you hear nothing, flip it to ring.</li>
      </ul>
      <h3>Suggestions</h3>
      <ul className="tips">
        <li>Suggest (or S) puts up to three ranked dots in each empty slot of the active part: at every note start in the other parts, or on each beat where nobody sings.</li>
        <li>Rank: a chord tone nobody is singing first, then the smallest move from the part’s previous note, then staying in range. In the bottom part, a picked chord’s bass note comes first.</li>
        <li>Press 1, 2 or 3 to place that suggestion at the cursor (or the next empty slot); the cursor moves on, so a part can be filled key by key. Tapping a dot places it too.</li>
      </ul>
      <h3>Warnings</h3>
      <ul className="tips">
        <li>Hatched note: outside its part’s range. × voice crossing. 5 / 8: parallel 5ths or octaves (unisons count) between two parts, marked on both arriving notes.</li>
        <li>Select a note to read its warnings in the status bar. Song… turns each kind off.</li>
      </ul>
      <h3>Lyrics</h3>
      <ul className="tips">
        <li>Type syllables split with “-” (Je-sus). Each “_” holds the previous syllable over one more note (melisma).</li>
        <li>Tick All or the parts that sing the phrase. A red bracket in the Lyrics strip means its syllables and notes don’t match; the editor shows the counts per part.</li>
        <li>Rounds: open a phrase and use “Duplicate phrase to part at offset…”.</li>
      </ul>
    </Panel>
  );
}
