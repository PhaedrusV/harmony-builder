/**
 * Editor state (§2): Zustand store + Immer patches for undo/redo.
 *
 * - Every song edit goes through `edit()`, which records Immer patches and
 *   re-analyzes incrementally (§5.1). Chord picks, part edits and settings are
 *   edits too, so all of them undo.
 * - Drags use a coalescing key: each move is recomputed from the state at the
 *   start of the drag, and the whole drag is one undo step.
 * - View state (row reveals, octave toggles, zoom, selection…) is not in the
 *   undo history; row reveals and octave toggles are still saved with the song.
 */
import { applyPatches, enablePatches, produceWithPatches, setAutoFreeze, type Draft, type Patch } from 'immer';
import { createStore } from 'zustand/vanilla';
import { useStore } from 'zustand';
import { analyzeSong, reanalyze, type DirtyRegion, type SongAnalysis } from '../engine/analysis';
import type { WarningOptions } from '../engine/warnings';
import type { Note, Song, SongView, Tick } from '../model/types';
import { PPQ } from '../model/types';

enablePatches();
// Songs are replaced wholesale and never mutated outside Immer; freezing every
// note costs time on large songs for no safety we need.
setAutoFreeze(false);

export type Theme = 'system' | 'light' | 'dark';

export const ROW_COMPACT = 24;
export const ROW_TOUCH = 44;

export interface UiState {
  activePartId: string;
  /** Base duration in ticks (16th … whole) and dot toggle. */
  duration: Tick;
  dotted: boolean;
  /** Snap in ticks. */
  snap: Tick;
  selectedNoteId: string | null;
  /** Keyboard / entry cursor. */
  cursor: { tick: Tick; midi: number };
  pxPerBeat: number;
  rowHeight: number;
  playOnEntry: boolean;
  theme: Theme;
  panel: null | 'help' | 'parts' | 'songs' | 'settings' | 'export' | 'mix';
  /** Notation preview pane shown (§9.2). */
  preview: boolean;
  /** Open chord picker / "picked X" popover, with its screen anchor. */
  picker: { spanId: string; x: number; y: number } | null;
  badge: { spanId: string; x: number; y: number } | null;
  /** Time-range selection (drag across empty grid cells): loop range, new lyric phrase. */
  range: { start: Tick; end: Tick } | null;
  /** Open lyric editor: an existing phrase, or a new one over `range`. */
  lyricEdit: { phraseId: string | null; x: number; y: number } | null;
  /** Part-writing warnings shown (§4.4). */
  warnings: WarningOptions;
  /** Suggestion mode (§4.5): ranked dots in the active part's lane. */
  suggest: boolean;
}

/** UI settings that are user preferences: kept when another song is opened and saved in localStorage. */
export const PREF_KEYS = ['pxPerBeat', 'rowHeight', 'theme', 'preview', 'playOnEntry', 'duration', 'snap', 'warnings', 'suggest'] as const;
export type Prefs = Pick<UiState, (typeof PREF_KEYS)[number]>;

export function prefsOf(ui: UiState): Prefs {
  const out: Record<string, unknown> = {};
  for (const k of PREF_KEYS) out[k] = ui[k];
  return out as Prefs;
}

export interface HistoryEntry {
  label: string;
  patches: Patch[];
  inverse: Patch[];
  dirty: DirtyRegion | 'full';
  coalesceKey?: string;
  /** A coalescing entry still being extended (drag in progress). */
  open: boolean;
}

export interface EditorState {
  song: Song;
  analysis: SongAnalysis;
  past: HistoryEntry[];
  future: HistoryEntry[];
  /** Bumped on every song change, edits and view changes alike (autosave). */
  revision: number;
  ui: UiState;
}

export const HISTORY_LIMIT = 500;

export const defaultUi = (song: Song): UiState => ({
  // start on the melody (entered first, §1), else the top part
  activePartId: (song.parts.find((p) => p.isMelody) ?? [...song.parts].sort((a, b) => a.order - b.order)[0])?.id ?? '',
  duration: PPQ,
  dotted: false,
  snap: PPQ / 2,
  selectedNoteId: null,
  cursor: { tick: 0, midi: 67 },
  pxPerBeat: 56,
  // §11: 44 px rows on touch-first devices (iPad), so every cell and note is a 44 px target
  rowHeight: typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches ? ROW_TOUCH : ROW_COMPACT,
  playOnEntry: true,
  theme: 'system',
  panel: null,
  preview: true,
  picker: null,
  badge: null,
  range: null,
  lyricEdit: null,
  warnings: { range: true, crossing: true, parallels: true },
  suggest: false,
});

export function createEditorStore(song: Song) {
  return createStore<EditorState>()(() => ({
    song,
    analysis: analyzeSong(song),
    past: [],
    future: [],
    revision: 0,
    ui: defaultUi(song),
  }));
}

export type EditorStore = ReturnType<typeof createEditorStore>;

// ---------------------------------------------------------------------------
// Dirty-region detection: compare note arrays by identity (Immer keeps
// unchanged notes as the same objects), so every action gets incremental
// re-analysis for free.

export function diffDirty(before: Song, after: Song): DirtyRegion | 'full' {
  if (
    before.parts !== after.parts ||
    before.keySpans !== after.keySpans ||
    before.meterSpans !== after.meterSpans ||
    before.settings !== after.settings ||
    before.pickupTicks !== after.pickupTicks
  ) {
    return 'full';
  }
  const ranges: Array<[Tick, Tick]> = [];
  const partIds = new Set<string>();
  if (before.notes !== after.notes) {
    const old = new Map<string, Note>();
    for (const n of before.notes) old.set(n.id, n);
    const touch = (n: Note): void => {
      ranges.push([n.start, n.start + n.dur]);
      partIds.add(n.partId);
    };
    for (const n of after.notes) {
      const o = old.get(n.id);
      if (o !== n) {
        touch(n);
        if (o) touch(o);
      }
      old.delete(n.id);
    }
    for (const o of old.values()) touch(o);
  }
  return { ranges, partIds: [...partIds] };
}

function mergeDirty(a: DirtyRegion | 'full', b: DirtyRegion | 'full'): DirtyRegion | 'full' {
  if (a === 'full' || b === 'full') return 'full';
  return { ranges: [...a.ranges, ...b.ranges], partIds: [...new Set([...a.partIds, ...b.partIds])] };
}

function analyzeAfter(prev: SongAnalysis, song: Song, dirty: DirtyRegion | 'full'): SongAnalysis {
  return dirty === 'full' ? analyzeSong(song) : reanalyze(prev, song, dirty);
}

// ---------------------------------------------------------------------------
// Edits

export interface EditOptions {
  /**
   * Coalesce with the previous entry while it has the same key and is open:
   * the recipe is re-run against the state before the first coalesced edit
   * (so a drag is a function of its total delta), and the result replaces the
   * open entry. Close it with `closeCoalesce`.
   */
  coalesce?: string;
}

/** Apply an undoable song edit. Returns false when nothing changed. */
export function edit(store: EditorStore, label: string, recipe: (d: Draft<Song>) => void, opts: EditOptions = {}): boolean {
  const s = store.getState();
  const last = s.past.at(-1);
  const extending = !!opts.coalesce && !!last && last.open && last.coalesceKey === opts.coalesce;

  const base = extending ? applyPatches(s.song, last.inverse) : s.song;
  const [next, patches, inverse] = produceWithPatches(base, recipe);
  if (!extending && patches.length === 0) return false;

  const forward = diffDirty(base, next);
  const dirty = extending ? mergeDirty(last.dirty, forward) : forward;
  // the analysis we hold is for s.song; dirty covers base→s.song and base→next
  const analysis = analyzeAfter(s.analysis, next, extending ? mergeDirty(dirty, diffDirty(s.song, next)) : dirty);

  const entry: HistoryEntry = {
    label,
    patches,
    inverse,
    dirty,
    ...(opts.coalesce ? { coalesceKey: opts.coalesce } : {}),
    open: !!opts.coalesce,
  };
  let past = extending ? [...s.past.slice(0, -1), entry] : [...s.past.map(closeEntry), entry];
  if (extending && patches.length === 0) past = s.past.slice(0, -1); // the drag came back to its start
  if (past.length > HISTORY_LIMIT) past = past.slice(past.length - HISTORY_LIMIT);
  store.setState({ song: next, analysis, past, future: [], revision: s.revision + 1 });
  return true;
}

const closeEntry = (e: HistoryEntry): HistoryEntry => (e.open ? { ...e, open: false } : e);

/** End a coalescing run (pointer up). */
export function closeCoalesce(store: EditorStore): void {
  const s = store.getState();
  const last = s.past.at(-1);
  if (last?.open) store.setState({ past: [...s.past.slice(0, -1), closeEntry(last)] });
}

export function undo(store: EditorStore): boolean {
  const s = store.getState();
  const entry = s.past.at(-1);
  if (!entry) return false;
  const song = applyPatches(s.song, entry.inverse);
  store.setState({
    song,
    analysis: analyzeAfter(s.analysis, song, entry.dirty),
    past: s.past.slice(0, -1),
    future: [...s.future, closeEntry(entry)],
    revision: s.revision + 1,
    ui: fixSelection(s.ui, song),
  });
  return true;
}

export function redo(store: EditorStore): boolean {
  const s = store.getState();
  const entry = s.future.at(-1);
  if (!entry) return false;
  const song = applyPatches(s.song, entry.patches);
  store.setState({
    song,
    analysis: analyzeAfter(s.analysis, song, entry.dirty),
    past: [...s.past, entry],
    future: s.future.slice(0, -1),
    revision: s.revision + 1,
    ui: fixSelection(s.ui, song),
  });
  return true;
}

function fixSelection(ui: UiState, song: Song): UiState {
  let out = ui;
  if (ui.selectedNoteId && !song.notes.some((n) => n.id === ui.selectedNoteId)) out = { ...out, selectedNoteId: null };
  if (!song.parts.some((p) => p.id === ui.activePartId)) {
    out = { ...out, activePartId: [...song.parts].sort((a, b) => a.order - b.order)[0]?.id ?? '' };
  }
  return out;
}

/**
 * Change saved view state (row reveals, octave toggles): saved with the song
 * but not undoable. Uses plain object spread, so undo patches (which never
 * touch these fields) still apply.
 */
export function editView(store: EditorStore, change: { revealedChromaticPcs?: number[]; view?: SongView }): void {
  const s = store.getState();
  const song: Song = { ...s.song, ...change };
  // row reveals do not change any chord analysis; keep the analysis but point it at the new song
  store.setState({ song, analysis: { ...s.analysis, song }, revision: s.revision + 1 });
}

/** Replace the whole song (open / new). Clears history. */
export function loadSong(store: EditorStore, song: Song): void {
  const s = store.getState();
  store.setState({
    song,
    analysis: analyzeSong(song),
    past: [],
    future: [],
    revision: s.revision + 1,
    ui: { ...defaultUi(song), ...prefsOf(s.ui) },
  });
}

export function setUi(store: EditorStore, change: Partial<UiState> | ((ui: UiState) => Partial<UiState>)): void {
  const s = store.getState();
  const c = typeof change === 'function' ? change(s.ui) : change;
  store.setState({ ui: { ...s.ui, ...c } });
}

export function useEditor<T>(store: EditorStore, selector: (s: EditorState) => T): T {
  return useStore(store, selector);
}
