/** Harmony Builder editor (Versions B–D). */
import { useCallback, useEffect, useState } from 'react';
import { measureAt } from '../engine/meter';
import { displaySpelling } from '../engine/pitch';
import { spanAt, spellNote } from '../engine/spelling';
import { newSong } from '../model/newSong';
import type { Preset } from '../model/presets';
import { PPQ } from '../model/types';
import * as P from '../state/persist';
import { createEditorStore, loadSong, setUi, useEditor, type EditorStore } from '../state/store';
import { BadgePopover, ChordPicker } from './ChordPicker';
import { GridView } from './GridView';
import { handleKey } from './keyboard';
import { ExportPanel } from './ExportPanel';
import { HelpPanel, PartsPanel, SettingsPanel, SongsPanel } from './Panels';
import { PREVIEW_OPEN_KEY, Workspace } from './PreviewPane';
import { resolveDark } from './theme';
import { warningsOf } from './draw';
import { describeWarning } from '../engine/warnings';
import { Toolbar } from './Toolbar';
import { MixPanel } from './Transport';
import { LyricEditor } from './LyricEditor';
import { PerfPanel } from './PerfPanel';
import { perfSong } from '../model/fixtures/perfSong';
import { preloadAudio, setAudioStore, stop as stopPlayback } from '../audio/player';
import { installAudioUnlock } from '../audio/unlock';

/** #perf: the §11 performance check, on a generated song kept in memory only. */
const PERF = typeof location !== 'undefined' && location.hash === '#perf';

/** One editor store for the page (exposed on window for the Playwright checks). */
export const store: EditorStore = createEditorStore(newSong({ bars: 8 }));
try {
  if (localStorage.getItem(PREVIEW_OPEN_KEY) === '0') setUi(store, { preview: false });
} catch {
  /* storage unavailable */
}
(globalThis as { __harmony?: EditorStore }).__harmony = store;
setAudioStore(store);
// §8: unlock audio on the first gesture (iOS), then load Tone.js and the samples in the background
installAudioUnlock(preloadAudio);
// a different song stops playback
store.subscribe((s, p) => {
  if (s.song.id !== p.song.id) stopPlayback();
});

function StatusBar({ store }: { store: EditorStore }) {
  const s = useEditor(store, (x) => x);
  const { song, analysis, ui } = s;
  const ms = analysis.measures;
  const sel = ui.selectedNoteId ? song.notes.find((n) => n.id === ui.selectedNoteId) : undefined;
  const t = sel ? sel.start : ui.cursor.tick;
  const m = ms.length ? measureAt(ms, t) : undefined;
  const beat = m ? 1 + (t - m.start + m.phase) / ((PPQ * 4) / m.meter.beatUnit) : 1;
  const span = spanAt(analysis, t);
  const key = song.keySpans[0];
  const meter = song.meterSpans[0];
  const part = song.parts.find((p) => p.id === (sel?.partId ?? ui.activePartId));
  // §11 no hover on touch: the selected note's warnings are spelled out here
  const selWarnings = sel ? (warningsOf(analysis, ui.warnings, sel.start, sel.start + sel.dur).byNote.get(sel.id) ?? []).map((w) => describeWarning(song, w, sel.id)) : [];
  return (
    <footer className="status" data-testid="status">
      <span>
        {key ? `${displaySpelling(key.tonicSpelling)} ${key.mode}` : ''} · {meter ? `${meter.beats}/${meter.beatUnit}` : ''} · ♩={song.tempoBpm}
      </span>
      <span>
        m. {m?.number ?? 1}, beat {Number(beat.toFixed(3))}
      </span>
      <span>{part?.name}</span>
      {sel && (
        <span>
          {displaySpelling(spellNote(analysis, sel))}
          {Math.floor(sel.midi / 12) - 1} · {sel.dur / PPQ} {sel.dur === PPQ ? 'beat' : 'beats'}
        </span>
      )}
      {selWarnings.length > 0 && (
        <span className="warn" data-testid="note-warnings" role="status">
          ⚠ {selWarnings.join('; ')}
        </span>
      )}
      {span && (
        <span data-testid="focus-chord" className={span.derived ? 'derived' : ''}>
          {span.label || '—'}
          {span.picked?.mismatch ? ` (picked ${span.picked.name})` : ''}
        </span>
      )}
      <span className="muted right">? shortcuts</span>
    </footer>
  );
}

export function App() {
  const [ready, setReady] = useState(false);
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const [userPresets, setUserPresets] = useState<Preset[]>([]);
  const panel = useEditor(store, (s) => s.ui.panel);
  const picker = useEditor(store, (s) => s.ui.picker);
  const badge = useEditor(store, (s) => s.ui.badge);
  const lyricEdit = useEditor(store, (s) => s.ui.lyricEdit);
  const theme = useEditor(store, (s) => s.ui.theme);
  const reloadPresets = useCallback(() => void P.listUserPresets().then(setUserPresets).catch(() => {}), []);

  useEffect(() => {
    let stop: (() => void) | undefined;
    let cancelled = false;
    (async () => {
      if (PERF) {
        // no storage at all: nothing is loaded, saved or remembered
        loadSong(store, perfSong());
        setReady(true);
        return;
      }
      try {
        const last = P.lastSongId();
        let song = last ? await P.loadSongRecord(last) : undefined;
        if (!song) {
          const list = await P.listSongs();
          if (list[0]) song = await P.loadSongRecord(list[0].id);
        }
        if (!song) {
          song = newSong({ title: 'Untitled', bars: 8 });
          await P.saveSong(song);
        }
        if (cancelled) return;
        P.restorePrefs(store);
        loadSong(store, song);
        P.rememberLastSong(song.id);
        reloadPresets();
        const stopSave = P.startAutosave(store, 400, setSavedAt);
        const stopPrefs = P.startPrefsSave(store);
        stop = () => {
          stopSave();
          stopPrefs();
        };
      } catch (err) {
        console.warn('Storage unavailable; working without autosave', err);
      }
      if (!cancelled) setReady(true);
    })();
    return () => {
      cancelled = true;
      stop?.();
    };
  }, [reloadPresets]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return; // a popup already handled it
      if (handleKey(store, e)) e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => {
    const apply = () => {
      document.documentElement.dataset.theme = resolveDark(theme) ? 'dark' : 'light';
    };
    apply();
    const mq = matchMedia('(prefers-color-scheme: dark)');
    mq.addEventListener('change', apply);
    return () => mq.removeEventListener('change', apply);
  }, [theme]);

  useEffect(() => {
    if (savedAt === null) return;
    const t = setTimeout(() => setSavedAt(null), 1500);
    return () => clearTimeout(t);
  }, [savedAt]);

  return (
    <div className="app" data-ready={ready ? 'yes' : 'no'}>
      <Toolbar store={store} savedAt={savedAt} />
      <Workspace store={store} grid={<GridView store={store} />} />
      <StatusBar store={store} />
      {picker && <ChordPicker key={`${picker.spanId}:${picker.x}:${picker.y}`} store={store} />}
      {badge && <BadgePopover store={store} />}
      {panel === 'songs' && <SongsPanel store={store} userPresets={userPresets} />}
      {panel === 'parts' && <PartsPanel store={store} userPresets={userPresets} reloadPresets={reloadPresets} />}
      {panel === 'settings' && <SettingsPanel store={store} />}
      {panel === 'help' && <HelpPanel store={store} />}
      {panel === 'export' && <ExportPanel store={store} />}
      {panel === 'mix' && <MixPanel store={store} />}
      {lyricEdit && <LyricEditor key={`${lyricEdit.phraseId ?? 'new'}:${lyricEdit.x}:${lyricEdit.y}`} store={store} />}
      {PERF && ready && <PerfPanel store={store} />}
    </div>
  );
}
