/**
 * Persistence (§10): IndexedDB via `idb` for autosave, the song list and user
 * presets; `.harmony.json` files for save/open. Undo history is not saved.
 */
import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import { makeId } from '../model/factory';
import type { Preset } from '../model/presets';
import { parseSong, serializeSong } from '../model/schema';
import type { Song } from '../model/types';
import { PREF_KEYS, prefsOf, setUi, type EditorStore, type UiState } from './store';
import { safeFileName } from '../export/settings';

export interface SongRecord {
  id: string;
  title: string;
  updatedAt: number;
  /** serializeSong() output: the same text as a .harmony.json file. */
  json: string;
}

interface HarmonyDB extends DBSchema {
  songs: { key: string; value: SongRecord; indexes: { updatedAt: number } };
  presets: { key: string; value: Preset };
}

const DB_NAME = 'harmony-builder';
let dbPromise: Promise<IDBPDatabase<HarmonyDB>> | null = null;

export function db(): Promise<IDBPDatabase<HarmonyDB>> {
  dbPromise ??= openDB<HarmonyDB>(DB_NAME, 1, {
    upgrade(d) {
      const songs = d.createObjectStore('songs', { keyPath: 'id' });
      songs.createIndex('updatedAt', 'updatedAt');
      d.createObjectStore('presets', { keyPath: 'id' });
    },
  });
  return dbPromise;
}

export async function listSongs(): Promise<Array<Omit<SongRecord, 'json'>>> {
  const all = await (await db()).getAllFromIndex('songs', 'updatedAt');
  return all.reverse().map(({ id, title, updatedAt }) => ({ id, title, updatedAt }));
}

export async function loadSongRecord(id: string): Promise<Song | undefined> {
  const r = await (await db()).get('songs', id);
  return r ? parseSong(r.json) : undefined;
}

export async function saveSong(song: Song): Promise<void> {
  await (await db()).put('songs', { id: song.id, title: song.title, updatedAt: Date.now(), json: serializeSong(song) });
}

export async function deleteSongRecord(id: string): Promise<void> {
  await (await db()).delete('songs', id);
}

/** Copy of a song with a new id (and fresh title), saved. */
export async function duplicateSong(id: string): Promise<Song | undefined> {
  const s = await loadSongRecord(id);
  if (!s) return undefined;
  const copy: Song = { ...s, id: makeId('song'), title: `${s.title} (copy)` };
  await saveSong(copy);
  return copy;
}

export async function renameSong(id: string, title: string): Promise<void> {
  const s = await loadSongRecord(id);
  if (s) await saveSong({ ...s, title });
}

export async function listUserPresets(): Promise<Preset[]> {
  return (await db()).getAll('presets');
}
export async function saveUserPreset(p: Preset): Promise<void> {
  await (await db()).put('presets', p);
}
export async function deleteUserPreset(id: string): Promise<void> {
  await (await db()).delete('presets', id);
}

const LAST_KEY = 'harmony-builder.lastSong';
export const rememberLastSong = (id: string): void => {
  try {
    localStorage.setItem(LAST_KEY, id);
  } catch {
    /* storage unavailable (private mode): autosave still works */
  }
};
export const lastSongId = (): string | null => {
  try {
    return localStorage.getItem(LAST_KEY);
  } catch {
    return null;
  }
};

const PREFS_KEY = 'harmony-builder.prefs';

/**
 * Restore saved preferences (theme, zoom, warnings, …) over the defaults.
 * Unknown or mistyped values are ignored, so an old or hand-edited entry can't break the UI.
 */
export function restorePrefs(store: EditorStore): void {
  let raw: unknown;
  try {
    raw = JSON.parse(localStorage.getItem(PREFS_KEY) ?? 'null');
  } catch {
    return;
  }
  if (!raw || typeof raw !== 'object') return;
  const ui = store.getState().ui;
  const saved = raw as Record<string, unknown>;
  const next: Record<string, unknown> = {};
  for (const k of PREF_KEYS) {
    const v = saved[k];
    const cur = ui[k];
    if (v === undefined || typeof v !== typeof cur) continue;
    if (k === 'theme' && !['system', 'light', 'dark'].includes(v as string)) continue;
    if (typeof cur === 'object' && cur !== null) {
      const o: Record<string, unknown> = { ...(cur as object) };
      for (const [kk, vv] of Object.entries(v as object)) if (typeof vv === typeof o[kk]) o[kk] = vv;
      next[k] = o;
    } else if (typeof v === 'number' ? Number.isFinite(v) && v > 0 : true) next[k] = v;
  }
  setUi(store, next as Partial<UiState>);
}

/** Save preferences whenever they change. Returns a stop function. */
export function startPrefsSave(store: EditorStore): () => void {
  return store.subscribe((s, prev) => {
    if (s.ui === prev.ui) return;
    const a = prefsOf(s.ui);
    const b = prefsOf(prev.ui);
    if (PREF_KEYS.every((k) => a[k] === b[k])) return;
    try {
      localStorage.setItem(PREFS_KEY, JSON.stringify(a));
    } catch {
      /* storage unavailable */
    }
  });
}

/**
 * Autosave on every committed change, debounced. Returns a stop function.
 * Also flushes when the page is hidden (tab switch, iPad app switch).
 */
export function startAutosave(store: EditorStore, delayMs = 400, onSaved?: (at: number) => void): () => void {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let pending: Song | null = null;
  const flush = (): void => {
    if (timer) clearTimeout(timer);
    timer = null;
    const song = pending;
    pending = null;
    if (song) void saveSong(song).then(() => onSaved?.(Date.now()));
  };
  const unsub = store.subscribe((s, prev) => {
    if (s.revision === prev.revision || s.song === prev.song) return;
    if (s.song.id !== prev.song.id) {
      // another song was opened: save the previous one now; the opener saves the new one
      flush();
      return;
    }
    pending = s.song;
    if (timer) clearTimeout(timer);
    timer = setTimeout(flush, delayMs);
  });
  const onHide = (): void => {
    if (document.visibilityState === 'hidden') flush();
  };
  document.addEventListener('visibilitychange', onHide);
  window.addEventListener('pagehide', flush);
  return () => {
    flush();
    unsub();
    document.removeEventListener('visibilitychange', onHide);
    window.removeEventListener('pagehide', flush);
  };
}

/** Download the song as `<title>.harmony.json`. */
export function downloadSongFile(song: Song): void {
  const blob = new Blob([serializeSong(song)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${safeFileName(song.title)}.harmony.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Read a .harmony.json file; gives it a new id if a different song already uses that id. */
export async function importSongFile(file: File): Promise<Song> {
  const song = parseSong(await file.text());
  const existing = await (await db()).get('songs', song.id);
  const out = existing ? { ...song, id: makeId('song') } : song;
  await saveSong(out);
  return out;
}
