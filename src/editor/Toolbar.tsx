/** Toolbar: song, undo/redo, part switcher + legend (§4.1), durations, snap, rows, zoom. */
import { PPQ } from '../model/types';
import * as A from '../state/actions';
import { redo, setUi, undo, useEditor, type EditorStore } from '../state/store';
import { partColor, resolveDark } from './theme';
import { DURATIONS } from './keyboard';
import { TransportControls } from './Transport';

const SNAPS = [
  { t: PPQ / 4, label: '16th' },
  { t: PPQ / 2, label: '8th' },
  { t: PPQ, label: 'beat' },
];

export function Toolbar({ store, savedAt }: { store: EditorStore; savedAt: number | null }) {
  const title = useEditor(store, (s) => s.song.title);
  const parts = useEditor(store, (s) => s.song.parts);
  const ui = useEditor(store, (s) => s.ui);
  const canUndo = useEditor(store, (s) => s.past.length > 0);
  const canRedo = useEditor(store, (s) => s.future.length > 0);
  const undoLabel = useEditor(store, (s) => s.past.at(-1)?.label);
  const redoLabel = useEditor(store, (s) => s.future.at(-1)?.label);
  const showAll = useEditor(store, (s) => !!s.song.view?.showAllChromatic);
  const dark = resolveDark(ui.theme);
  const sorted = [...parts].sort((a, b) => a.order - b.order);

  return (
    <header className="toolbar" role="toolbar">
      <div className="tb-group">
        <button className="title-btn" onClick={() => setUi(store, { panel: 'songs' })} title="Songs">
          <span className="app-mark">♪</span> {title || 'Untitled'}
        </button>
        <span className="saved" aria-live="polite">{savedAt ? 'Saved' : ''}</span>
      </div>
      <TransportControls store={store} />
      <div className="tb-group">
        <button className="tb" onClick={() => undo(store)} disabled={!canUndo} title={undoLabel ? `Undo ${undoLabel}` : 'Undo'} aria-label="Undo">
          ↶
        </button>
        <button className="tb" onClick={() => redo(store)} disabled={!canRedo} title={redoLabel ? `Redo ${redoLabel}` : 'Redo'} aria-label="Redo">
          ↷
        </button>
      </div>
      <div className="tb-group parts" role="radiogroup" aria-label="Active part">
        {sorted.map((p, i) => (
          <button
            key={p.id}
            role="radio"
            aria-checked={p.id === ui.activePartId}
            className={`part-btn ${p.id === ui.activePartId ? 'on' : ''}`}
            onClick={() => setUi(store, { activePartId: p.id, selectedNoteId: null })}
            title={`${p.name} (Alt+${i + 1})`}
          >
            <i className="sw" style={{ background: partColor(p.color, dark) }} />
            {p.name}
          </button>
        ))}
        <button className="tb" onClick={() => setUi(store, { panel: 'parts' })} title="Parts and presets">
          Parts…
        </button>
      </div>
      <div className="tb-group" role="radiogroup" aria-label="Duration">
        {DURATIONS.map((d) => (
          <button
            key={d.key}
            role="radio"
            aria-checked={ui.duration === d.ticks}
            className={`tb dur ${ui.duration === d.ticks ? 'on' : ''}`}
            onClick={() => setUi(store, { duration: d.ticks })}
            title={`${d.name} (${d.key.toUpperCase()})`}
            aria-label={d.name}
          >
            {d.label}
          </button>
        ))}
        <button className={`tb ${ui.dotted ? 'on' : ''}`} aria-pressed={ui.dotted} onClick={() => setUi(store, { dotted: !ui.dotted })} title="Dot (.)" aria-label="Dot">
          ·
        </button>
        <label className="tb-select" title="Snap">
          Snap
          <select value={ui.snap} onChange={(e) => setUi(store, { snap: Number(e.target.value) })}>
            {SNAPS.map((s) => (
              <option key={s.t} value={s.t}>
                {s.label}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="tb-group">
        <button
          className={`tb ${ui.suggest ? 'on' : ''}`}
          aria-pressed={ui.suggest}
          onClick={() => setUi(store, { suggest: !ui.suggest })}
          title="Suggestion mode (S): ranked dots for the active part; tap one or press 1–3"
        >
          Suggest
        </button>
        <button className={`tb ${showAll ? 'on' : ''}`} aria-pressed={showAll} onClick={() => A.toggleAllChromatic(store)} title="Show all 12 rows">
          All 12
        </button>
        <button className="tb" onClick={() => setUi(store, { pxPerBeat: Math.max(16, ui.pxPerBeat / 1.25) })} title="Zoom out" aria-label="Zoom out">
          −
        </button>
        <button className="tb" onClick={() => setUi(store, { pxPerBeat: Math.min(240, ui.pxPerBeat * 1.25) })} title="Zoom in" aria-label="Zoom in">
          +
        </button>
        <button className={`tb ${ui.playOnEntry ? 'on' : ''}`} aria-pressed={ui.playOnEntry} onClick={() => setUi(store, { playOnEntry: !ui.playOnEntry })} title="Play notes and chords as you tap them">
          {ui.playOnEntry ? '🔈' : '🔇'}
        </button>
      </div>
      <div className="tb-group right">
        <button className={`tb ${ui.preview ? 'on' : ''}`} aria-pressed={ui.preview} onClick={() => setUi(store, { preview: !ui.preview })} title="Show or hide the notation preview">
          Preview
        </button>
        <button className="tb" onClick={() => setUi(store, { panel: 'export' })} title="Export PDF, MusicXML or the project file">
          Export…
        </button>
        <button className="tb" onClick={() => setUi(store, { panel: 'settings' })} title="Song settings">
          Song…
        </button>
        <button
          className="tb"
          onClick={() => setUi(store, { theme: ui.theme === 'system' ? (dark ? 'light' : 'dark') : ui.theme === 'dark' ? 'light' : 'dark' })}
          title="Light / dark"
          aria-label="Toggle theme"
        >
          {dark ? '☀' : '☾'}
        </button>
        <button className="tb" onClick={() => setUi(store, { panel: 'help' })} title="Keyboard shortcuts (?)" aria-label="Help">
          ?
        </button>
      </div>
    </header>
  );
}
