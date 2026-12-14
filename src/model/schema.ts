import type { NamingWeights, Song, SongSettings } from './types';

/** Current schema version. Bump and add a migration whenever Song changes shape. */
export const SCHEMA_VERSION = 1;

export const DEFAULT_NAMING: NamingWeights = {
  add: 1,
  omit: 1,
  omitPerfectFifth: 0.25,
  maxFitCost: 2,
  preferDeclaredReading: true,
};

export const DEFAULT_SETTINGS: SongSettings = {
  chordStyle: 'maj7',
  slashChords: false,
  fifthExempt: true,
  autoNct: true,
  autoNctRequiresConfirm: false,
  naming: DEFAULT_NAMING,
};

type AnyRecord = Record<string, unknown>;
type Migration = (doc: AnyRecord) => AnyRecord;

/**
 * migrations[n] upgrades a version-n document to version n+1.
 * Version 0 = pre-versioned drafts (no schemaVersion field).
 */
const migrations: Record<number, Migration> = {
  0: (doc) => {
    const revealed = doc['revealedChromaticPcs'];
    return {
      ...doc,
      // early drafts serialized the Set as an object or omitted it
      revealedChromaticPcs: Array.isArray(revealed) ? revealed : [],
      settings: { ...DEFAULT_SETTINGS, ...((doc['settings'] as AnyRecord | undefined) ?? {}) },
      schemaVersion: 1,
    };
  },
};

export class SchemaError extends Error {}

/** Upgrade any stored document to the current schema. Throws on future versions. */
export function migrateSong(raw: unknown): Song {
  if (typeof raw !== 'object' || raw === null) throw new SchemaError('Song document is not an object');
  let doc = raw as AnyRecord;
  let v = typeof doc['schemaVersion'] === 'number' ? (doc['schemaVersion'] as number) : 0;
  if (v > SCHEMA_VERSION) {
    throw new SchemaError(`Song was saved by a newer version (schema ${v}; this app reads ≤ ${SCHEMA_VERSION})`);
  }
  while (v < SCHEMA_VERSION) {
    const m = migrations[v];
    if (!m) throw new SchemaError(`No migration from schema ${v}`);
    doc = m(doc);
    v = doc['schemaVersion'] as number;
  }
  const song = doc as unknown as Song;
  // fill settings added since the document was written
  song.settings = {
    ...DEFAULT_SETTINGS,
    ...song.settings,
    naming: { ...DEFAULT_NAMING, ...(song.settings?.naming ?? {}) },
  };
  song.revealedChromaticPcs = [...new Set(song.revealedChromaticPcs ?? [])].sort((a, b) => a - b);
  return song;
}

/** Serialize for a `.harmony.json` file. */
export function serializeSong(song: Song): string {
  return JSON.stringify({ ...song, schemaVersion: SCHEMA_VERSION }, null, 2);
}

export function parseSong(json: string): Song {
  return migrateSong(JSON.parse(json));
}
