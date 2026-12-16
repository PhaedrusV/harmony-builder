# Harmony Builder

A browser app for writing vocal harmony fast: enter a melody, lay chords over
it, write harmony parts on a piano-roll grid that highlights chord tones, and
export engraved sheet music (PDF / MusicXML).

**Status: Version D**: the grid editor (Version B), live notation preview and
PDF / MusicXML export (Version C), plus playback (learning mode, mute/solo,
loop, metronome, chord taps) and lyrics (typed per time range, per part, with
syllable/note count warnings and "duplicate to part at offset" for rounds).
Next: E touch polish, suggestion mode and warnings.

## Requirements

| Tool | Version | Needed for |
|---|---|---|
| Node.js | 22.12+ on the 22 line, 24, or 26+ | everything (this is Vitest 5's supported range) |
| npm | the one that comes with Node | install and scripts |
| Git | recent (tested with 2.43) | cloning — the repository uses SHA-256 object IDs, which old Gits cannot read |
| `xmllint` (libxml2) | any | optional: MusicXML schema checks in `npm test` |
| Playwright's Chromium | matching `@playwright/test` 1.63 | optional: `npm run e2e` |
| `pdftotext` (poppler) | any | optional: the lyric text checks on exported PDFs in `npm run e2e` |

Tested with Node 22.23.5, npm 10.9.9 and Git 2.43 on Linux. The editor itself
needs a browser with IndexedDB, Pointer Events, canvas, Web Audio and module
Web Workers; so far it has been tested in Chromium only (desktop, and iPad
viewports emulated in Chromium).

## Get an update

If you already have a copy, from inside the `harmony-builder` folder:

```sh
git pull                            # fetch the new version
npm ci                              # install exactly the dependencies it needs
npm test                            # unit tests (about 2 s)
npm run e2e                         # browser tests (about 25 s)
npm run dev                         # then open http://localhost:5173/
```

Run `npm ci` after every pull: versions can add dependencies (Version C added
`jspdf` and `svg2pdf.js`; Version D added none). If `npm run e2e` says
Chromium is missing, run `npx playwright install chromium` once.

To try Version D: open **Songs…** (the song title, top left) → **Examples** →
“Jesus Loves Me”, press **Space** (or ▶) and pick a part under **Learn**. Then
try the example “Row, Row, Row Your Boat”, tap a voice’s words in the
**Lyrics** strip under the grid, and look at the preview.

## Install

```sh
git clone https://github.com/PhaedrusV/harmony-builder.git
cd harmony-builder
npm ci                              # exact versions from package-lock.json
```

`npm ci` installs 119 packages (about 256 MB in `node_modules`) and needs no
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

**Preview.** The notation preview sits beside the grid on wide screens (1100 px
and up) and below it on narrower ones; drag the divider to resize it (the size
is remembered), or hide and show it with **Preview** in the toolbar. It re-engraves 300
ms after your last edit, in a background worker, and shows the pages exactly as
the PDF will have them. Tap a note or its lyric in the preview to select it in
the grid; the grid's selected note is shown in red in the preview.

**Export.** **Export…** (toolbar or preview header) opens the export dialog:
which parts, the layout, chord symbols / lyrics (and which verses) / title
block, Letter or A4, and a scale (100% = a 7 mm staff). The preview follows
these settings, and they are saved with the song. Downloads:

- **PDF**: vector, one engraved page per PDF page. Part sheets come as one PDF
  with each part starting on a new page, or as a zip of one PDF per part.
- **MusicXML** (`.musicxml`, MusicXML 4.0); part sheets come as a zip.
- **Project file** (`.harmony.json`), the same as Songs → Save.

**Playback.** ▶ or **Space** plays from the cursor; it stops by itself at the
end. Drag across empty cells (or along the Lyrics strip) to select a time
range; **⟲** or **L** loops it (or the cursor's measure when nothing is
selected) and starts playback if it was stopped. Tempo (in quarter notes, as
printed in the score) is part of the song and undoes; the metronome accents
each full measure's downbeat. A red playhead runs through the grid, the chord
lane and the Lyrics strip; in the preview the sounding notes turn red and a
line marks them, and both follow the music.

- **Learn** (toolbar): one part at full level, the others quieter. **Mix…**
  sets that level (default 30%, as amplitude: about 10 dB quieter), mute and
  solo per part, and the sound: “ooh” voice samples or a soft synth. The mix
  is saved with the song and doesn't go into undo.
- **Chord lane:** tapping a chord label opens the picker and plays the chord
  as declared, voiced close around middle C. A long-press (touch) or
  right-click opens the span menu, which plays what the parts actually sing at
  the span's start (“▶ Play what the parts sing”) or the declared chord.
- Entering a note plays its pitch (the 🔈 toggle turns that off).
- **iPhone / iPad:** audio starts on your first tap or key press (iOS
  requires that). The ring/silent switch, or silent mode in Control Center,
  also mutes web audio; the Mix panel says so on those devices.

**Lyrics.** Select a time range, then **✎ Lyrics** in the bar that appears (or
drag along the Lyrics strip, which opens the editor directly). Type the
syllables, splitting words with `-` (`Je-sus`) and holding a syllable over
extra notes with `_` (one per note). Tick **All** or the parts that sing it.
The editor counts syllables against note onsets per part, and the strip draws
a red bracket with the counts when they don't match. Tap a phrase in the strip
to edit, move (“Use selection”), delete it, or **Duplicate phrase to part at
offset…** (N measures or beats later), which is how a round is entered: type
it once for the first voice and copy it to the others. The strip shows the
active part's syllables; the export rules are those of Version A (a phrase
that several parts in one staff sing with the same rhythm prints once;
otherwise each voice gets its own named line).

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
npm test            # Vitest: 120 tests in 8 files, about 2 s
npm run e2e         # Playwright: builds the app and drives it in headless Chromium, about 25 s
```

To run all three before a commit: `npm run typecheck && npm test && npm run e2e`.

What `npm test` covers (`tests/`):

| File | Covers |
|---|---|
| `golden.test.ts` | the §13 golden tests, plus checks that the fixture data is sane |
| `engine.test.ts` | Tonnetz distances, chord naming, analysis details (bass, NCTs), incremental re-analysis matching a full one, lyrics, the data model |
| `store.test.ts` | undo/redo consistency, one undo step per drag, note editing, the §13 fixture entered through the edit actions, parts and presets, visible rows and octave toggles, quick chords, an edit-time budget on 8 parts × 128 bars |
| `musicxml.test.ts` | the MusicXML generator: metric splitting, fixture and TTBB stress exports, each validated against the MusicXML 4.0 XSD in `tests/schema/` and rendered with Verovio in Node |
| `output.test.ts` | export settings → MusicXML options and Verovio page/scale/margins, the zip writer (CRC-32 check value; `unzip -t` when installed), preview note ids surviving Verovio in every layout, the title sizing, PDF text helpers |
| `playback.test.ts` | the playback schedule (pure, `src/playback`): mute/solo/learning levels, tied notes merged, windows, metronome clicks in 4/4, 6/8 and with a pickup, close voicings for chord taps, the notes sounding in a span; lyric edit actions with undo; tempo coalescing |
| `lyrics.test.ts` | the Version D lyric export test: the four-voice round (“Row, Row, Row Your Boat”) in all three layouts, the same round built with “duplicate to part at offset”, Verovio engraving all 108 syllables, and the §13 fixture's per-part lyrics |
| `purity.test.ts` | `src/engine`, `src/model`, `src/export` and `src/playback` import nothing but `tonal` and never touch the DOM |

Without `xmllint`, `npm test` reports `113 passed | 7 skipped`. The seven tests
that query or validate the XML are skipped, and the other tests skip their
schema check. Everything else still runs.

Narrower runs:

```sh
npm run test:watch                    # Vitest watch mode
npm test -- tests/golden.test.ts      # one file
npm test -- -t "flip offers"          # tests whose name matches
```

`npm run e2e` builds the app, serves it on port 4174 and runs three files
(7 tests).
Each run gets fresh browser storage, so it never sees your saved songs.

- `e2e/editor.spec.ts` enters the §13 fixture by hand. It clicks the notes onto
  the grid, edits the chord spans from the lane's menu, and picks the chords in
  the picker. It then checks the chord labels, the §13 test 2/3 mismatch,
  undo/redo and autosave across a reload.
- `e2e/export.spec.ts` exports the §13 fixture from the export dialog in all
  three layouts (both part-sheet PDF forms) and checks each download against
  the live preview: PDF page count = preview page count, staves per system,
  file names, zip contents, MusicXML parts. A second test opens a four-part
  CΔ7 song from a project file and checks the Δ reaches the PDF, A4 paper,
  and that tapping a note in the preview selects it in the grid.
- `e2e/playback.spec.ts` (Version D): the §13 fixture played in learning mode
  with Space. It checks the engine's log of every note started (part, pitch,
  tick, start time and length within 2 ms, level 1 for the melody and 0.3 for
  the harmony), the playheads in the grid and the preview, and the stop at the
  end; then offline renders measure the sound itself (melody unchanged, harmony
  at 0.30 of its level, for both sounds). Also: a range selected by dragging,
  looped with L, with the metronome; a chord-label tap (C → C4 E4 G4), the
  “play what the parts sing” menu, a real touch long-press, and the iPad
  silent-switch note. The last test deletes the round's lyrics, types them for
  Voice 1 (checking the count warning), duplicates them to Voices 2–4 at 2, 4
  and 6 measures, and checks the exported MusicXML in all three layouts
  (each voice's words under its own part, entering in measures 1, 3, 5, 7)
  and the PDFs' text (skipped without `pdftotext`).

Useful variants:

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
- **`7 skipped`** in `npm test`: `xmllint` isn't on your `PATH` (see Install).
- **No sound** in the browser: check the tab isn't muted and, on iPhone/iPad,
  the ring/silent switch. “No audio” in the toolbar means the browser refused
  to start Web Audio; its message is in the tooltip.
- **`EBADENGINE`** warnings or odd Vitest/Vite errors: check `node --version`
  against the table above.
- **`git clone` fails at once** on an older system: the repository uses
  SHA-256 object IDs, which old Gits cannot read. Upgrade Git.

## PDF notes

The PDF is made in the browser with jsPDF + svg2pdf.js from the same Verovio
SVG pages the preview shows (`src/output/pdf.ts`). Verovio's SVG needed three
adjustments, all checked by rasterising the PDF:

1. Verovio nests an `<svg class="definition-scale">` with a viewBox but no
   width/height. svg2pdf.js 2.9 then draws the music at about 31% size in the
   top-left corner; giving the nested svg the outer viewBox size fixes it.
2. Music glyphs are `<use>` references to `<defs>` paths and convert
   correctly. But Verovio writes a few glyphs as text in its Leipzig font (♭
   and ♯ in chord symbols, the tempo ♩). Those need the font inside the PDF,
   so Verovio's `Leipzig.ttf` is vendored and embedded (jsPDF subsets it; a
   one-page PDF is about 15–21 KB).
3. Other text uses the standard PDF Times font, which covers Western European
   characters (WinAnsi) only. Δ (the "CΔ7" chord style) comes from the
   standard Symbol font. Any other character outside WinAnsi (for example
   Cyrillic or CJK lyrics) prints as "?"; the export dialog names them, and
   the MusicXML keeps them.

Also, Verovio ignores MusicXML title font sizes, so the title and subtitle are
enlarged in its page header; and jsPDF writes a non-standard CID font
`/Ordering`, which is patched in place.

**Checking the PDF against the preview.** For the §13 fixture and the TTBB
stress test, in every layout (16 pages), each PDF page was rasterised at
150 dpi with poppler's `pdftoppm` and compared with the preview's SVG page
rendered by Chromium at the same size. Page counts match; the ink bounding
boxes agree within 2 px (0.34 mm); 98.7–100% of the preview's ink has PDF ink
within 2 px, and 94.8–99.7% the other way round. The remainder is the
0.13 mm staff lines, which poppler draws solid black and Chromium draws as
anti-aliased grey.

**MuseScore.** The MusicXML files (all three layouts, both samples, 10 files)
import and convert without errors in MuseScore 3.2.3 (the Ubuntu 24.04
package, run headless). MuseScore 4 itself has not been run on them yet.
MuseScore 3.2 draws the title and subtitle on top of each other; it ignores
the credit positions. MuseScore 4 places them with its own text styles (its
importer uses the positions only to tell header from footer).

## Audio notes

- **Samples.** The “ooh” sound is the “Ohh Voices” preset (General MIDI
  program 54) from the FluidR3 GM SoundFont by Frank Wen, MIT licence
  (`src/audio/samples/FluidR3-LICENSE.txt`). `scripts/extract-ooh-samples.py`
  (Python + numpy) extracts six zones (roots C3–F♯5, 48–78) from
  `FluidR3_GM.sf2` as shipped in Debian's `fluid-soundfont-gm` 3.1-5.3
  (sha256 in the script), mixes them to mono, keeps the SoundFont's loop
  points, and matches their loop levels. Total 543 KB of WAV, loaded with the
  audio engine on your first tap, not at page load. Zones keep the
  SoundFont's key ranges: each covers its root and the five semitones above,
  re-pitched to the note and looping while held. Notes below C3 (low basses)
  use the C3 zone pitched down, which sounds darker the lower they go.
- Tone.js's `Sampler` has no loop points, so notes are `ToneBufferSource`s
  with the SoundFont's loop, a 12 ms attack and 220 ms release.
- Playback is scheduled from the song model (§8), not from the notation; ties
  merge into one held note. Tone.js and the samples are a separate 242 KB
  chunk (61 KB gzipped).
- Tone.js 15.1.22 can call a scheduled event twice when one of its scheduling
  windows ends within a millionth of a tick after the event; the tests caught a
  doubled note about once in 50 runs. Each event now ignores a second call at
  the same moment (`oncePerTime` in `src/audio/engine.ts`).
- Levels: four voices at full level are mixed 3 dB lower than one or two (the
  limiter alone let a four-part round clip).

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
                context menus, keyboard map, parts / song / songs panels,
                transport + mix panel, Lyrics strip + lyric editor
src/playback/   playback schedule (§8): pure, like the engine; mix levels,
                sounding events, metronome clicks, chord-tap voicings
src/audio/      unlock.ts (audio context on the first gesture), player.ts (the
                UI's play/stop/loop/audition facade, loaded with the app),
                engine.ts (Tone.js graph and transport, loaded lazily),
                samples/ (“ooh” WAVs + manifest + licence)
src/export/     MusicXML 4.0 generator (§9.1): three layouts; export settings
                (settings.ts: page, scale, Verovio options); zip writer (zip.ts)
src/output/     Verovio render worker + client, SVG → PDF (jsPDF + svg2pdf.js),
                downloads; fonts/ = Verovio's Leipzig font (TTF for the PDF,
                WOFF2 for the preview) and its licence
src/preview/    lazy main-thread Verovio loader (engine demo; worker fallback)
src/demo/       Version A demo page
tests/          golden.test.ts = §13; engine, store, MusicXML, output, playback,
                lyrics, purity tests
e2e/            Playwright: editor smoke test, export test, playback + lyrics test
scripts/        extract-ooh-samples.py (rebuilds src/audio/samples from the SF2)
docs/sketch.jpg grid-layout reference sketch (§4.1–4.3), upright, metadata stripped
```

## Licenses of key dependencies

- `tonal`, `zustand`, `immer` — MIT
- `idb` — ISC
- `tone` — MIT
- “Ohh Voices” samples (`src/audio/samples/`, from FluidR3 GM by Frank Wen) —
  MIT, licence text alongside
- `verovio` — LGPL-3.0, used as an unmodified npm dependency, loaded lazily
- `jspdf`, `svg2pdf.js` — MIT, loaded on first export. Their own dependencies
  are MIT except `pako` (MIT and Zlib) and jsPDF's optional `dompurify`
  (MPL-2.0 or Apache-2.0), which this app never loads.
- Leipzig font (`src/output/fonts/`, from Verovio 6.4.1) — SIL Open Font
  License 1.1, licence text alongside
- MusicXML 4.0 XSD (tests only) — W3C Community Contributor License Agreement
