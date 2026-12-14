# Harmony Builder

A browser app for writing vocal harmony fast: enter a melody, lay chords over
it, write harmony parts on a piano-roll grid that highlights chord tones, and
export engraved sheet music (PDF / MusicXML).

**Status: Version A** — data model, theory engine, MusicXML generator, tests.
The editor UI starts in Version B.

## Commands

```sh
npm install
npm test          # Vitest: golden tests, engine, MusicXML (XSD + Verovio), purity
npm run dev       # Version A demo page (engine output + Verovio preview)
npm run build     # typecheck + production build
```

`xmllint` (libxml2) is used by the MusicXML tests to validate output against
the vendored MusicXML 4.0 XSD in `tests/schema/`; those checks are skipped if it
is not installed.

## Layout

```
src/model/      Song data model (§3), schema version + migrations, fixtures
src/engine/     Theory engine (§5): pure TS, depends only on `tonal`
  templates.ts    chord template dictionary (data — add templates here)
  naming.ts       candidate ranking + chord-name formatting (§5.3)
  tonnetz.ts      PLR and root-lattice distances (§5.4)
  analysis.ts     bidirectional span analysis, auto-NCT, bass, incremental re-analysis
  spelling.ts     note spelling (§5.5), row labels
  rows.ts         in-key rows with expandable chromatic rows (§4.2)
  lyrics.ts       syllable parsing and placement (§7)
  meter.ts        measures, beats, metric weight
src/export/     MusicXML 4.0 generator (§9.1): three layouts
src/preview/    lazy Verovio loader for the browser
src/demo/       Version A demo page
tests/          golden.test.ts = §13; engine, MusicXML, purity tests
docs/sketch.jpg grid-layout reference sketch (§4.1–4.3), upright, metadata stripped
```

## Licenses of key dependencies

- `tonal` — MIT
- `verovio` — LGPL-3.0, used as an unmodified npm dependency, loaded lazily
- MusicXML 4.0 XSD (tests only) — W3C Community Contributor License Agreement
