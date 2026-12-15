# Harmony Builder

A browser app for writing vocal harmony fast: enter a melody, lay chords over
it, write harmony parts on a piano-roll grid that highlights chord tones, and
export engraved sheet music (PDF / MusicXML).

**Status: Version B** — the grid editor: piano-roll grid with chord-tone
highlighting, chord lane and picker, bidirectional chord naming, parts and
presets, undo/redo, autosave. Next: C live preview and export, D playback and
lyrics, E touch polish, suggestion mode and warnings.

## Commands

```sh
npm install
npm test          # Vitest: golden tests, engine, store/undo, MusicXML (XSD + Verovio), purity
npm run e2e       # Playwright: enter the §13 fixture by hand in the built app
npm run dev       # the editor; /#engine shows the Version A engine demo
npm run build     # typecheck + production build
```

`npm run e2e` uses the Chromium that comes with the installed Playwright
(`npx playwright install chromium` if you have none).

`xmllint` (libxml2) is used by the MusicXML tests to validate output against
the vendored MusicXML 4.0 XSD in `tests/schema/`; those checks are skipped if it
is not installed.

## Layout

```
src/model/      Song data model (§3), schema version + migrations, fixtures,
                part presets with cited voice ranges (presets.ts)
src/engine/     Theory engine (§5): pure TS, depends only on `tonal`
  templates.ts    chord template dictionary (data — add templates here)
  naming.ts       candidate ranking + chord-name formatting (§5.3)
  tonnetz.ts      PLR and root-lattice distances (§5.4)
  analysis.ts     bidirectional span analysis, auto-NCT, bass, incremental re-analysis
  spelling.ts     note spelling (§5.5), row labels
  rows.ts         in-key rows, chromatic slots, range in use + octave toggles (§4.2)
  picker.ts       quick chords: diatonic triads, V7, V7/x
  lyrics.ts       syllable parsing and placement (§7)
  meter.ts        measures, beats, metric weight
src/state/      Zustand store; Immer patches for undo/redo (one entry per drag);
                edit actions; IndexedDB autosave, song list, .harmony.json files
src/editor/     the editor UI: canvas grid, chord lane, row labels, picker,
                context menus, keyboard map, parts / song / songs panels
src/audio/      note preview on entry (Tone.js, loaded lazily)
src/export/     MusicXML 4.0 generator (§9.1): three layouts
src/preview/    lazy Verovio loader for the browser
src/demo/       Version A demo page
tests/          golden.test.ts = §13; engine, store, MusicXML, purity tests
e2e/            Playwright editor smoke test
docs/sketch.jpg grid-layout reference sketch (§4.1–4.3), upright, metadata stripped
```

## Licenses of key dependencies

- `tonal`, `zustand`, `immer` — MIT
- `idb` — ISC
- `tone` — MIT
- `verovio` — LGPL-3.0, used as an unmodified npm dependency, loaded lazily
- MusicXML 4.0 XSD (tests only) — W3C Community Contributor License Agreement
