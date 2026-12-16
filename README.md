# Harmony Builder

A browser app for writing vocal harmony fast: enter a melody, lay chords over
it, write harmony parts on a piano-roll grid that highlights chord tones, and
export engraved sheet music (PDF / MusicXML).

**Status: Version B** — the grid editor: piano-roll grid with chord-tone
highlighting, chord lane and picker, bidirectional chord naming, parts and
presets, undo/redo, autosave. Next: C live preview and export, D playback and
lyrics, E touch polish, suggestion mode and warnings.

## Requirements

| Tool | Version | Needed for |
|---|---|---|
| Node.js | 22.12+ on the 22 line, 24, or 26+ | everything (this is Vitest 5's supported range) |
| npm | the one that comes with Node | install and scripts |
| Git | recent (tested with 2.43) | cloning — the repository uses SHA-256 object IDs, which old Gits cannot read |
| `xmllint` (libxml2) | any | optional: MusicXML schema checks in `npm test` |
| Playwright's Chromium | matching `@playwright/test` 1.63 | optional: `npm run e2e` |

Tested with Node 22.23.5, npm 10.9.9 and Git 2.43 on Linux. The editor itself
needs a browser with IndexedDB, Pointer Events, canvas and Web Audio; so far it
has been tested in Chromium only.

## Install

```sh
git clone https://github.com/PhaedrusV/harmony-builder.git
cd harmony-builder
npm ci                              # exact versions from package-lock.json
```

`npm ci` installs 92 packages (about 195 MB in `node_modules`) and needs no
build step. `npm install` also works, but it may move dependencies to newer
versions within their ranges and rewrite `package-lock.json`.

For the schema checks, install `xmllint` if you don't have it:

```sh
xmllint --version                   # already there? (macOS ships it)
sudo apt install libxml2-utils      # Debian / Ubuntu
sudo dnf install libxml2            # Fedora
```

For the browser test, download Playwright's Chromium once:

```sh
npx playwright install chromium
npx playwright install --with-deps chromium   # Linux: also installs system libraries (uses sudo)
```

## Run

```sh
npm run dev       # the editor at http://localhost:5173/
                  # the Version A engine demo at http://localhost:5173/#engine
npm run build     # typecheck, then a production build into dist/
npm run preview   # serve dist/ at http://localhost:4173/
```

Songs are saved in the browser, not on disk: IndexedDB database
`harmony-builder`, plus the localStorage keys `harmony-builder.lastSong` (the
song to reopen) and `harmony-builder.recentChords` (the picker's recents).
Browser storage is per origin, so the dev server (port 5173) and the preview
server (port 4173) keep separate song lists. To move a song between them, or
to keep a copy, use **Songs → Save .harmony.json** and **Open .harmony.json**.
To start from a clean slate, clear the site data for that origin in the
browser's developer tools.

## Test

```sh
npm run typecheck   # tsc over src, tests, e2e and the configs
npm test            # Vitest: 84 tests in 5 files, about 2 s
npm run e2e         # Playwright: builds the app and drives it in headless Chromium, about 5 s
```

To run all three before a commit: `npm run typecheck && npm test && npm run e2e`.

What `npm test` covers (`tests/`):

| File | Covers |
|---|---|
| `golden.test.ts` | the §13 golden tests, plus checks that the fixture data is sane |
| `engine.test.ts` | Tonnetz distances, chord naming, analysis details (bass, NCTs), incremental re-analysis matching a full one, lyrics, the data model |
| `store.test.ts` | undo/redo consistency, one undo step per drag, note editing, the §13 fixture entered through the edit actions, parts and presets, visible rows and octave toggles, quick chords, an edit-time budget on 8 parts × 128 bars |
| `musicxml.test.ts` | the MusicXML generator: metric splitting, fixture and TTBB stress exports, each validated against the MusicXML 4.0 XSD in `tests/schema/` and rendered with Verovio in Node |
| `purity.test.ts` | `src/engine`, `src/model` and `src/export` import nothing but `tonal` and never touch the DOM |

Without `xmllint`, `npm test` reports `78 passed | 6 skipped`. The six tests
that query the XML are skipped, and the other tests skip their schema check.
Everything else still runs.

Narrower runs:

```sh
npm run test:watch                    # Vitest watch mode
npm test -- tests/golden.test.ts      # one file
npm test -- -t "flip offers"          # tests whose name matches
```

`npm run e2e` (`e2e/editor.spec.ts`) builds the app, serves it on port 4174,
and enters the §13 fixture by hand. It clicks the notes onto the grid, edits
the chord spans from the lane's menu, and picks the chords in the picker. It
then checks the chord labels, the §13 test 2/3 mismatch, undo/redo and
autosave across a reload. Each run gets fresh browser storage, so it never
sees your saved songs. Useful variants:

```sh
npm run e2e -- --headed               # watch it in a visible window
npm run e2e -- --debug                # step through with the Playwright inspector
npx playwright test --trace on        # record a trace (the npm script turns tracing off)
npx playwright show-trace test-results/<test folder>/trace.zip
```

Failure details (an error-context file, plus the trace if one was recorded)
go to `test-results/`, which git ignores.

## Troubleshooting

- **`Found another Vite preview process for this project`** when running
  `npm run e2e`: a `vite preview` / `npm run preview` from this checkout is
  still running. Stop it and run again. The dev server doesn't conflict.
- **`http://localhost:4174 is already used`**: something else holds the e2e
  port. The test refuses to reuse it, so it never tests a stale build. Stop
  whatever is on port 4174.
- **`Executable doesn't exist`** from Playwright: its Chromium isn't installed.
  Run `npx playwright install chromium`. Run it again after upgrading
  `@playwright/test`, because each version expects its own browser build.
- **`6 skipped`** in `npm test`: `xmllint` isn't on your `PATH` (see Install).
- **`EBADENGINE`** warnings or odd Vitest/Vite errors: check `node --version`
  against the table above.
- **`git clone` fails at once** on an older system: the repository uses
  SHA-256 object IDs, which old Gits cannot read. Upgrade Git.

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
