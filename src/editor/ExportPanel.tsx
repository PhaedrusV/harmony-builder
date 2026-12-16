/** Export dialog (§9.3). The preview pane shows these same settings. */
import { useState } from 'react';
import { exportSettingsFor, safeFileName, SCALE_MAX, SCALE_MIN, versesOf, type ExportSettings } from '../export/settings';
import { downloadSongFile } from '../state/persist';
import type { ExportOutcome } from '../output/exporter';
import { setExportSettings } from '../state/actions';
import { setUi, useEditor, type EditorStore } from '../state/store';

type Busy = null | 'pdf' | 'musicxml';

export function ExportPanel({ store }: { store: EditorStore }) {
  const song = useEditor(store, (s) => s.song);
  const s = exportSettingsFor(song);
  const set = (c: Partial<ExportSettings>): void => setExportSettings(store, c);
  const parts = [...song.parts].sort((a, b) => a.order - b.order);
  const verses = versesOf(song);
  const [busy, setBusy] = useState<Busy>(null);
  const [result, setResult] = useState<{ kind: string; out?: ExportOutcome; error?: string } | null>(null);
  const close = (): void => setUi(store, { panel: null });

  const chosen = (id: string): boolean => !s.partIds || s.partIds.includes(id);
  const togglePart = (id: string, on: boolean): void => {
    const cur = parts.filter((p) => chosen(p.id)).map((p) => p.id);
    const next = on ? [...cur, id] : cur.filter((x) => x !== id);
    if (!next.length) return; // at least one part
    set({ partIds: next.length === parts.length ? null : next });
  };
  const verseOn = (v: number): boolean => s.lyrics === true || (Array.isArray(s.lyrics) && s.lyrics.includes(v));
  const toggleVerse = (v: number, on: boolean): void => {
    const cur = verses.filter(verseOn);
    const next = on ? [...cur, v] : cur.filter((x) => x !== v);
    set({ lyrics: next.length === verses.length ? true : next.length ? next : false });
  };
  // groups that merge in close score, for the layout hint
  const groups = new Map<string, string[]>();
  for (const p of parts) if (p.staffGroup && chosen(p.id)) groups.set(p.staffGroup, [...(groups.get(p.staffGroup) ?? []), p.name]);
  const closeHint = [...groups.values()].filter((g) => g.length > 1).map((g) => g.join(' + ')).join('; ');

  const run = async (kind: Exclude<Busy, null>): Promise<void> => {
    setBusy(kind);
    setResult(null);
    try {
      const cur = store.getState().song;
      // jsPDF + svg2pdf.js (≈490 KB, 156 KB gzipped) load on first export, not with the app
      const ex = await import('../output/exporter');
      const out = kind === 'pdf' ? await ex.exportPdf(cur, exportSettingsFor(cur)) : ex.exportMusicXml(cur, exportSettingsFor(cur));
      setResult({ kind, out });
    } catch (err) {
      setResult({ kind, error: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="panel-backdrop" onPointerDown={(e) => e.target === e.currentTarget && close()}>
      <aside className="panel" role="dialog" aria-label="Export">
        <div className="panel-head">
          <h2>Export</h2>
          <button className="tb" onClick={close} aria-label="Close">
            ✕
          </button>
        </div>
        <div className="panel-body export">
          <p className="hint">The preview shows these settings: the PDF has the same pages.</p>

          <h3>Parts</h3>
          <div className="checks">
            <label>
              <input type="checkbox" checked={!s.partIds} onChange={(e) => e.target.checked && set({ partIds: null })} /> All
            </label>
            {parts.map((p) => (
              <label key={p.id}>
                <input type="checkbox" checked={chosen(p.id)} onChange={(e) => togglePart(p.id, e.target.checked)} /> {p.name}
              </label>
            ))}
          </div>

          <h3>Layout</h3>
          <div className="checks" role="radiogroup" aria-label="Layout">
            <label>
              <input type="radio" name="layout" checked={s.layout === 'perPart'} onChange={() => set({ layout: 'perPart' })} /> One staff per part
            </label>
            <label>
              <input type="radio" name="layout" checked={s.layout === 'closeScore'} onChange={() => set({ layout: 'closeScore' })} /> Close score (staff groups)
              {s.layout === 'closeScore' && <span className="hint"> {closeHint ? `Shared staves: ${closeHint}` : 'No parts share a staff (set staff groups in Parts…)'}</span>}
            </label>
            <label>
              <input type="radio" name="layout" checked={s.layout === 'partSheets'} onChange={() => set({ layout: 'partSheets' })} /> Individual part sheets
            </label>
            {s.layout === 'partSheets' && (
              <div className="sub-checks">
                <label>
                  <input type="radio" name="sheetpdf" checked={s.partSheetPdf === 'combined'} onChange={() => set({ partSheetPdf: 'combined' })} /> One PDF, each part from a new page
                </label>
                <label>
                  <input type="radio" name="sheetpdf" checked={s.partSheetPdf === 'zip'} onChange={() => set({ partSheetPdf: 'zip' })} /> Separate PDFs in a zip
                </label>
              </div>
            )}
          </div>

          <h3>Include</h3>
          <div className="checks">
            <label>
              <input type="checkbox" checked={s.chordSymbols} onChange={(e) => set({ chordSymbols: e.target.checked })} /> Chord symbols
            </label>
            <label>
              <input
                type="checkbox"
                checked={s.lyrics !== false && !(Array.isArray(s.lyrics) && !s.lyrics.length)}
                disabled={!verses.length}
                onChange={(e) => set({ lyrics: e.target.checked })}
              />{' '}
              Lyrics{!verses.length && <span className="hint"> (none in this song)</span>}
            </label>
            {verses.length > 1 && s.lyrics !== false && (
              <div className="sub-checks row wrap">
                {verses.map((v) => (
                  <label key={v}>
                    <input type="checkbox" checked={verseOn(v)} onChange={(e) => toggleVerse(v, e.target.checked)} /> Verse {v}
                  </label>
                ))}
              </div>
            )}
            <label>
              <input type="checkbox" checked={s.titleBlock} onChange={(e) => set({ titleBlock: e.target.checked })} /> Title block
            </label>
          </div>

          <h3>Page</h3>
          <div className="form-grid">
            <label>
              Paper
              <select value={s.page} onChange={(e) => set({ page: e.target.value as ExportSettings['page'] })}>
                <option value="letter">Letter (8.5 × 11 in)</option>
                <option value="a4">A4 (210 × 297 mm)</option>
              </select>
            </label>
            <label>
              Scale: {s.scale}%
              <input
                type="range"
                min={SCALE_MIN}
                max={SCALE_MAX}
                step={5}
                value={s.scale}
                onChange={(e) => set({ scale: Number(e.target.value) })}
                aria-label="Scale"
              />
              <span className="hint">100% = 7 mm staff</span>
            </label>
          </div>

          <h3>Download</h3>
          <div className="row wrap">
            <button className="primary" disabled={!!busy} onClick={() => void run('pdf')} data-testid="export-pdf">
              {busy === 'pdf' ? 'Making PDF…' : 'PDF'}
            </button>
            <button className="primary" disabled={!!busy} onClick={() => void run('musicxml')} data-testid="export-musicxml">
              MusicXML
            </button>
            <button className="chip" disabled={!!busy} onClick={() => {
                downloadSongFile(store.getState().song);
                setResult({ kind: 'project', out: { fileName: `${safeFileName(store.getState().song.title)}.harmony.json`, files: 1, ms: 0 } });
              }} data-testid="export-project">
              Project file (.harmony.json)
            </button>
          </div>
          <div className="export-result" aria-live="polite" data-testid="export-result">
            {result?.error && <p className="danger-text">Export failed: {result.error}</p>}
            {result?.out && (
              <p>
                Saved <strong>{result.out.fileName}</strong>
                {result.out.files > 1 ? ` (${result.out.files} files)` : ''}
                {result.out.pages ? ` · ${result.out.pages} ${result.out.pages === 1 ? 'page' : 'pages'}` : ''}
              </p>
            )}
            {result?.out?.replaced?.length ? (
              <p className="danger-text">
                The PDF fonts can't show {result.out.replaced.map((c) => `“${c}”`).join(' ')}; printed as “?”. MusicXML keeps them.
              </p>
            ) : null}
          </div>
          {s.layout === 'partSheets' && <p className="hint">MusicXML part sheets download as a zip, one file per part.</p>}
        </div>
      </aside>
    </div>
  );
}
