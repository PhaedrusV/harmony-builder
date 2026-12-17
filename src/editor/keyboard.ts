/**
 * Desktop keyboard map (§4.6).
 */
import { spanAt } from '../engine/spelling';
import { has, pc } from '../engine/pcset';
import { gridLanes, rowVisibility, visibleRange } from '../engine/rows';
import type { Tick } from '../model/types';
import { PPQ } from '../model/types';
import * as A from '../state/actions';
import { redo, setUi, undo, type EditorStore, type UiState } from '../state/store';
import { previewPitch, setLoop, togglePlay, transport } from '../audio/player';

export const DURATIONS: Array<{ key: string; ticks: Tick; label: string; name: string }> = [
  { key: 'q', ticks: PPQ / 4, label: '𝅘𝅥𝅯', name: '16th' },
  { key: 'w', ticks: PPQ / 2, label: '𝅘𝅥𝅮', name: '8th' },
  { key: 'e', ticks: PPQ, label: '𝅘𝅥', name: 'quarter' },
  { key: 'r', ticks: PPQ * 2, label: '𝅗𝅥', name: 'half' },
  { key: 't', ticks: PPQ * 4, label: '𝅝', name: 'whole' },
];

export const entryDuration = (ui: Pick<UiState, 'duration' | 'dotted'>): Tick => (ui.dotted ? Math.round(ui.duration * 1.5) : ui.duration);

export interface KeyHelp {
  keys: string;
  action: string;
}

export const KEY_HELP: KeyHelp[] = [
  { keys: 'Space', action: 'Play / stop from the cursor' },
  { keys: 'L', action: 'Loop the selection (drag across empty cells to select a time range; no selection: the current measure)' },
  { keys: '↑ / ↓', action: 'Move the selected note one diatonic step (no selection: move the cursor row)' },
  { keys: '⇧↑ / ⇧↓', action: 'Move the selected note one chromatic step' },
  { keys: '← / →', action: 'Move the selected note (or the cursor) by one snap' },
  { keys: '⌘/Ctrl ← / →', action: 'Shorten / lengthen the selected note' },
  { keys: 'Q W E R T', action: 'Entry duration: 16th, 8th, quarter, half, whole' },
  { keys: '.', action: 'Toggle dot' },
  { keys: 'N', action: 'Tag the selected note as an NCT (cycles through the kinds)' },
  { keys: 'K', action: 'Open the chord picker for the span under the cursor' },
  { keys: 'Del / ⌫', action: 'Delete the selected note' },
  { keys: '⌘/Ctrl Z, ⇧⌘Z', action: 'Undo / redo' },
  { keys: 'Tab / ⇧Tab', action: 'Next / previous part' },
  { keys: 'Alt+1 … 8', action: 'Choose part 1–8' },
  { keys: 'Enter', action: 'Add a note at the cursor in the active part, then advance (added)' },
  { keys: 'S', action: 'Suggestion mode on / off: ranked dots in the active part' },
  { keys: '1 / 2 / 3', action: 'Suggestion mode: place the 1st / 2nd / 3rd suggestion at the cursor (or the next empty slot), then advance' },
  { keys: 'Esc', action: 'Clear the selection / close popups' },
  { keys: '?', action: 'This list' },
];

function isTyping(t: EventTarget | null): boolean {
  if (!(t instanceof HTMLElement)) return false;
  return t.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName);
}

/** Next visible row above (+1) or below (−1) a pitch; diatonic-only when asked. */
function stepPitch(store: EditorStore, midi: number, dir: 1 | -1, diatonicOnly: boolean): number {
  const s = store.getState();
  const v = rowVisibility(s.song);
  if (diatonicOnly) {
    let m = midi + dir;
    while (m >= 0 && m <= 127 && !has(v.diatonicMask, pc(m))) m += dir;
    return Math.max(0, Math.min(127, m));
  }
  return Math.max(0, Math.min(127, midi + dir));
}

/** Cursor row moves over visible rows only. */
function stepCursorRow(store: EditorStore, midi: number, dir: 1 | -1): number {
  const s = store.getState();
  const lanes = gridLanes(rowVisibility(s.song), visibleRange(s.song, s.ui.activePartId), !!s.song.view?.showAllChromatic).filter(
    (l) => l.kind === 'row',
  );
  const rows = lanes.map((l) => l.midi); // high → low
  if (dir > 0) return rows.filter((m) => m > midi).at(-1) ?? stepPitch(store, midi, 1, true);
  return rows.find((m) => m < midi) ?? stepPitch(store, midi, -1, true);
}

export function handleKey(store: EditorStore, e: KeyboardEvent): boolean {
  if (isTyping(e.target)) return false;
  const s = store.getState();
  const ui = s.ui;
  const mod = e.metaKey || e.ctrlKey;
  const sel = ui.selectedNoteId ? s.song.notes.find((n) => n.id === ui.selectedNoteId) : undefined;
  const k = e.key;

  if (mod && (k === 'z' || k === 'Z')) {
    if (e.shiftKey) redo(store);
    else undo(store);
    return true;
  }
  if (mod && (k === 'y' || k === 'Y')) {
    redo(store);
    return true;
  }
  if (k === 'Escape') {
    setUi(store, { selectedNoteId: null, picker: null, badge: null, range: null, lyricEdit: null, panel: ui.panel === 'help' ? null : ui.panel });
    return true;
  }
  if (k === '?') {
    setUi(store, { panel: ui.panel === 'help' ? null : 'help' });
    return true;
  }
  if (ui.panel && ui.panel !== 'help') return false;

  if (k === 'Tab') {
    const parts = [...s.song.parts].sort((a, b) => a.order - b.order);
    const i = parts.findIndex((p) => p.id === ui.activePartId);
    const next = parts[(i + (e.shiftKey ? -1 : 1) + parts.length) % parts.length];
    if (next) setUi(store, { activePartId: next.id, selectedNoteId: null });
    return true;
  }
  if (e.altKey && /^Digit[1-8]$/.test(e.code)) {
    const parts = [...s.song.parts].sort((a, b) => a.order - b.order);
    const p = parts[Number(e.code.slice(5)) - 1];
    if (p) setUi(store, { activePartId: p.id, selectedNoteId: null });
    return true;
  }
  if (mod) {
    if (k === 'ArrowLeft' || k === 'ArrowRight') {
      if (sel) A.setNoteDur(store, sel.id, sel.dur + (k === 'ArrowRight' ? ui.snap : -ui.snap));
      return true;
    }
    return false;
  }

  const durKey = DURATIONS.find((d) => d.key === k.toLowerCase());
  if (durKey && !e.altKey) {
    // entry duration only: a just-entered note stays selected, so resizing it here
    // would change the previous note mid-entry (⌘←/→ resizes the selection)
    setUi(store, { duration: durKey.ticks });
    return true;
  }
  switch (k) {
    case '.': {
      setUi(store, { dotted: !ui.dotted });
      return true;
    }
    case 'ArrowUp':
    case 'ArrowDown': {
      const dir = k === 'ArrowUp' ? 1 : -1;
      if (sel) {
        const target = stepPitch(store, sel.midi, dir, !e.shiftKey);
        A.moveNote(store, sel.id, 0, target - sel.midi);
        setUi(store, { cursor: { tick: sel.start, midi: target } });
        if (ui.playOnEntry) void previewPitch(target);
      } else {
        setUi(store, { cursor: { tick: ui.cursor.tick, midi: stepCursorRow(store, ui.cursor.midi, dir) } });
      }
      return true;
    }
    case 'ArrowLeft':
    case 'ArrowRight': {
      const d = k === 'ArrowRight' ? ui.snap : -ui.snap;
      if (sel) {
        A.moveNote(store, sel.id, d, 0);
        setUi(store, { cursor: { tick: Math.max(0, sel.start + d), midi: sel.midi } });
      } else {
        setUi(store, { cursor: { tick: Math.max(0, A.snapTick(s.song, ui.cursor.tick, ui.snap, 'round') + d), midi: ui.cursor.midi } });
      }
      return true;
    }
    case 'n':
    case 'N': {
      if (!sel) return true;
      const span = spanAt(s.analysis, sel.start);
      if (span) A.cycleNct(store, sel.id, span.spanId);
      return true;
    }
    case 'k':
    case 'K': {
      const span = spanAt(s.analysis, sel ? sel.start : ui.cursor.tick);
      const lane = document.querySelector('[data-testid="chord-lane"]')?.getBoundingClientRect();
      if (span) setUi(store, { picker: { spanId: span.spanId, x: (lane?.left ?? 0) + 80, y: (lane?.bottom ?? 100) + 4 }, badge: null });
      return true;
    }
    case 'Delete':
    case 'Backspace':
      if (sel) A.deleteNote(store, sel.id);
      return true;
    case 'Enter': {
      if (!ui.activePartId) return true;
      const start = A.snapTick(s.song, ui.cursor.tick, ui.snap, 'round');
      const dur = entryDuration(ui);
      A.addNote(store, { partId: ui.activePartId, start, midi: ui.cursor.midi, dur });
      setUi(store, { selectedNoteId: null, cursor: { tick: start + dur, midi: ui.cursor.midi } });
      if (ui.playOnEntry) void previewPitch(ui.cursor.midi);
      return true;
    }
    case 's':
    case 'S':
      if (e.altKey) return false;
      setUi(store, { suggest: !ui.suggest });
      return true;
    case '1':
    case '2':
    case '3': {
      if (!ui.suggest || e.altKey) return false;
      const midi = A.placeSuggestion(store, Number(k));
      if (midi !== false && ui.playOnEntry) void previewPitch(midi);
      return true;
    }
    case ' ':
      togglePlay(store);
      return true;
    case 'l':
    case 'L':
      setLoop(store, !transport.getState().loop);
      return true;
    default:
      return false;
  }
}
