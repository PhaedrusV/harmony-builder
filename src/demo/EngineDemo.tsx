/**
 * Version A demo: the engine and MusicXML generator on the two fixtures.
 * Not the editor (that is Version B) — a window onto the engine's output.
 */
import { useEffect, useMemo, useState } from 'react';
import { analyzeSong } from '../engine/analysis';
import { pcsOf } from '../engine/pcset';
import { displaySpelling, spellInKey } from '../engine/pitch';
import { placeLyrics } from '../engine/lyrics';
import { spellNote } from '../engine/spelling';
import { generateMusicXml, type ScoreLayout } from '../export';
import { barbershopStress } from '../model/fixtures/barbershopStress';
import { jesusLovesMe } from '../model/fixtures/jesusLovesMe';
import type { Song } from '../model/types';
import { PPQ } from '../model/types';
import { renderPages } from '../preview/verovio';

const FIXTURES: Record<string, () => Song> = {
  'Jesus Loves Me (§13 fixture)': jesusLovesMe,
  'TTBB close-score stress test': barbershopStress,
};

const beatLabel = (t: number, song: Song): string => {
  const rel = t - song.pickupTicks;
  if (rel < 0) return `pickup ${t / PPQ + 1}`;
  const bar = Math.floor(rel / (4 * PPQ)) + 1;
  const beat = Number(((rel % (4 * PPQ)) / PPQ + 1).toFixed(2));
  return `m${bar} b${beat}`;
};

export function EngineDemo() {
  const [fixture, setFixture] = useState(Object.keys(FIXTURES)[0]!);
  const [autoNct, setAutoNct] = useState(true);
  const [slash, setSlash] = useState(false);
  const [delta, setDelta] = useState(false);
  const [layout, setLayout] = useState<ScoreLayout>('perPart');
  const [pages, setPages] = useState<string[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const song = useMemo(() => {
    const s = FIXTURES[fixture]!();
    s.settings = { ...s.settings, autoNct, slashChords: slash || s.settings.slashChords, chordStyle: delta ? 'Δ7' : 'maj7' };
    if (!slash) s.settings = { ...s.settings, slashChords: false };
    return s;
  }, [fixture, autoNct, slash, delta]);
  const analysis = useMemo(() => analyzeSong(song), [song]);
  const lyricWarnings = useMemo(() => placeLyrics(song, analysis.index).warnings, [song, analysis]);
  const files = useMemo(() => generateMusicXml(song, { analysis, layout }), [song, analysis, layout]);
  const previewFiles = useMemo(
    () => generateMusicXml(song, { analysis, layout, hiddenDegrees: 'omit' }),
    [song, analysis, layout],
  );

  useEffect(() => {
    let live = true;
    setPages(null);
    setError(null);
    Promise.all(previewFiles.map((f) => renderPages(f.xml)))
      .then((all) => live && setPages(all.flat()))
      .catch((e: unknown) => live && setError(String(e)));
    return () => {
      live = false;
    };
  }, [previewFiles]);

  const download = (name: string, xml: string) => {
    const url = URL.createObjectURL(new Blob([xml], { type: 'application/vnd.recordare.musicxml+xml' }));
    const a = Object.assign(document.createElement('a'), { href: url, download: `${name}.musicxml` });
    a.click();
    URL.revokeObjectURL(url);
  };

  const noteName = (id: string) => {
    const n = song.notes.find((x) => x.id === id)!;
    const part = song.parts.find((p) => p.id === n.partId)!;
    return `${part.abbrev} ${displaySpelling(spellNote(analysis, n))}${Math.floor(n.midi / 12) - 1} @ ${beatLabel(n.start, song)}`;
  };

  return (
    <div className="demo">
      <header>
        <h1>Harmony Builder — Version A</h1>
        <p className="sub">Theory engine + MusicXML generator. The editor arrives in Version B.</p>
      </header>

      <section className="controls">
        <label>
          Fixture{' '}
          <select value={fixture} onChange={(e) => setFixture(e.target.value)}>
            {Object.keys(FIXTURES).map((k) => (
              <option key={k}>{k}</option>
            ))}
          </select>
        </label>
        <label>
          <input type="checkbox" checked={autoNct} onChange={(e) => setAutoNct(e.target.checked)} /> auto-NCT
        </label>
        <label>
          <input type="checkbox" checked={slash} onChange={(e) => setSlash(e.target.checked)} /> slash chords
        </label>
        <label>
          <input type="checkbox" checked={delta} onChange={(e) => setDelta(e.target.checked)} /> Δ7 style
        </label>
        <label>
          Layout{' '}
          <select value={layout} onChange={(e) => setLayout(e.target.value as ScoreLayout)}>
            <option value="perPart">one staff per part</option>
            <option value="closeScore">close score</option>
            <option value="partSheets">individual part sheets</option>
          </select>
        </label>
      </section>

      <section>
        <h2>Chord spans</h2>
        <table>
          <thead>
            <tr>
              <th>Span</th>
              <th>Picked</th>
              <th>Label</th>
              <th>Effective pcs</th>
              <th>Extension tint</th>
              <th>Bass</th>
              <th>Non-chord tones</th>
            </tr>
          </thead>
          <tbody>
            {analysis.spans.map((s) => (
              <tr key={s.spanId}>
                <td>
                  {beatLabel(s.start, song)} → {beatLabel(s.end, song)}
                </td>
                <td>{s.picked ? s.picked.name : '—'}</td>
                <td className={s.derived ? 'derived' : ''}>
                  {s.label}
                  {s.picked?.mismatch && <span className="badge">picked {s.picked.name}</span>}
                </td>
                <td>{pcsOf(s.effectiveMask).map((p) => displaySpelling(s.reading?.toneSpellings.get(p) ?? spellInKey(p, s.key))).join(' ')}</td>
                <td>{pcsOf(s.extensionMask).map((p) => displaySpelling(s.reading?.toneSpellings.get(p) ?? spellInKey(p, s.key))).join(' ') || '—'}</td>
                <td>{s.bassPc === undefined ? '—' : displaySpelling(s.reading?.toneSpellings.get(s.bassPc) ?? spellInKey(s.bassPc, s.key))}</td>
                <td>
                  {[...s.roles].map(([id, r]) => (
                    <div key={id}>
                      {noteName(id)}: {r.kind} ({r.origin})
                    </div>
                  ))}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="note">
          Lyric syllable-count warnings: {lyricWarnings.length ? JSON.stringify(lyricWarnings) : 'none'}
        </p>
      </section>

      <section>
        <h2>
          Notation (Verovio, lazy-loaded){' '}
          {files.map((f) => (
            <button key={f.name} onClick={() => download(f.name, f.xml)}>
              ⬇ {f.name}.musicxml
            </button>
          ))}
        </h2>
        {error && <p className="error">{error}</p>}
        {!pages && !error && <p className="note">Loading Verovio…</p>}
        <div className="pages">
          {pages?.map((svg, i) => <div key={i} className="page" dangerouslySetInnerHTML={{ __html: svg }} />)}
        </div>
      </section>
    </div>
  );
}
