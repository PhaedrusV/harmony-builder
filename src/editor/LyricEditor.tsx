/**
 * Lyric phrase editor (§7): type the text over a time range, tick the parts
 * on a chip row (All / each part), see per-part syllable and note counts, and
 * "Duplicate phrase to part at offset…" for rounds and staggered entries.
 */
import { useCallback, useMemo, useState } from 'react';
import { measureAt, beatUnitTicks, measureTicks } from '../engine/meter';
import { positionLabel } from './labels';
import { onsetsIn, parseLyricText } from '../engine/lyrics';
import type { Tick } from '../model/types';
import * as A from '../state/actions';
import { setUi, useEditor, type EditorStore } from '../state/store';
import { partColor, resolveDark } from './theme';
import { usePopupClose } from './ContextMenu';

const WIDTH = 440;

export function LyricEditor({ store }: { store: EditorStore }) {
  const edit = useEditor(store, (s) => s.ui.lyricEdit)!;
  const song = useEditor(store, (s) => s.song);
  const analysis = useEditor(store, (s) => s.analysis);
  const range = useEditor(store, (s) => s.ui.range);
  const activePartId = useEditor(store, (s) => s.ui.activePartId);
  const theme = useEditor(store, (s) => s.ui.theme);
  const dark = resolveDark(theme);
  const phrase = edit.phraseId ? song.lyricPhrases.find((p) => p.id === edit.phraseId) : undefined;
  const parts = [...song.parts].sort((a, b) => a.order - b.order);

  const [text, setText] = useState(phrase?.text ?? '');
  const [partIds, setPartIds] = useState<string[] | 'all'>(phrase?.partIds ?? (activePartId ? [activePartId] : 'all'));
  const [verse, setVerse] = useState(phrase?.verse ?? 1);
  const [span, setSpan] = useState<{ start: Tick; end: Tick } | null>(phrase ? { start: phrase.start, end: phrase.end } : range);
  const [dupPart, setDupPart] = useState(parts.find((p) => !(phrase?.partIds === 'all' || phrase?.partIds.includes(p.id)))?.id ?? parts[0]?.id ?? '');
  const [dupBy, setDupBy] = useState(1);
  const [dupUnit, setDupUnit] = useState<'measures' | 'beats'>('measures');
  const [done, setDone] = useState<string | null>(null);

  const close = useCallback(() => setUi(store, { lyricEdit: null }), [store]);
  const ref = usePopupClose(close);

  const on = (id: string): boolean => partIds === 'all' || partIds.includes(id);
  const togglePart = (id: string): void => {
    const cur = partIds === 'all' ? parts.map((p) => p.id) : partIds;
    const next = cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id];
    if (next.length) setPartIds(next);
  };

  // live counts (§7: warn with per-part counts when syllables ≠ notes)
  const syllables = useMemo(() => parseLyricText(text).length, [text]);
  const off = phrase?.offsetTicks ?? 0;
  const counts = parts
    .filter((p) => on(p.id))
    .map((p) => ({ part: p, notes: span ? onsetsIn(analysis.index, p.id, span.start + off, span.end + off).length : 0 }));

  const where = (t: Tick, end = false): string => positionLabel(analysis.measures, t, end);

  const save = (): void => {
    if (!span || !text.trim()) return;
    if (phrase) A.updateLyricPhrase(store, phrase.id, { text, partIds, verse, start: span.start, end: span.end });
    else {
      A.addLyricPhrase(store, { text, partIds, verse, start: span.start, end: span.end });
      setUi(store, { range: null });
    }
    close();
  };

  const duplicate = (): void => {
    if (!phrase || !dupPart) return;
    const meter = analysis.measures.length ? measureAt(analysis.measures, phrase.start).meter : song.meterSpans[0]!;
    const ticks = Math.round(dupBy * (dupUnit === 'measures' ? measureTicks(meter) : beatUnitTicks(meter)));
    const id = A.duplicateLyricPhrase(store, phrase.id, dupPart, ticks);
    const name = parts.find((p) => p.id === dupPart)?.name ?? '';
    setDone(id ? `Copied to ${name}, ${dupBy} ${dupUnit} later.` : 'That offset would start before the song.');
  };

  const pos = (() => {
    const h = phrase ? 420 : 330;
    const left = Math.max(8, Math.min(edit.x - 40, window.innerWidth - WIDTH - 8));
    const top = edit.y > window.innerHeight / 2 ? Math.max(8, edit.y - h - 8) : Math.min(edit.y + 8, window.innerHeight - h - 8);
    return { left, top };
  })();

  return (
    <div
      ref={ref}
      className="lyric-editor"
      role="dialog"
      aria-label={phrase ? 'Edit lyrics' : 'Add lyrics'}
      style={pos}
      onKeyDown={(e) => {
        if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) save();
        e.stopPropagation(); // typing here never reaches the grid's shortcuts
      }}
    >
      <div className="row">
        <strong>{phrase ? 'Lyrics' : 'New lyrics'}</strong>
        <span className="hint">{span ? `${where(span.start)} → ${where(span.end, true)}` : 'Select a time range first'}</span>
        {phrase && range && (range.start !== span?.start || range.end !== span?.end) && (
          <button className="link" onClick={() => setSpan(range)} title="Move this phrase to the selected time range">
            Use selection
          </button>
        )}
      </div>
      <textarea
        autoFocus
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder="Je-sus loves me this I know"
        aria-label="Lyric text"
        spellCheck={false}
      />
      <div className="hint">“-” splits syllables (Je-sus); each “_” holds the last syllable over one more note.</div>
      <div className="chip-row" role="group" aria-label="Parts">
        <button className={`chip ${partIds === 'all' ? 'on' : ''}`} aria-pressed={partIds === 'all'} onClick={() => setPartIds(partIds === 'all' && activePartId ? [activePartId] : 'all')}>
          All
        </button>
        {parts.map((p) => (
          <button key={p.id} className={`chip ${partIds !== 'all' && on(p.id) ? 'on' : ''}`} aria-pressed={partIds !== 'all' && on(p.id)} onClick={() => togglePart(p.id)}>
            <i className="sw" style={{ background: partColor(p.color, dark) }} /> {p.name}
          </button>
        ))}
      </div>
      <div className="counts" data-testid="lyric-counts">
        {counts.map(({ part, notes }) => (
          <span key={part.id} className={text.trim() && notes !== syllables ? 'bad' : ''}>
            {part.name}: {syllables} {syllables === 1 ? 'syllable' : 'syllables'}, {notes} {notes === 1 ? 'note' : 'notes'}
            {text.trim() && notes !== syllables ? ' ⚠' : ''}
          </span>
        ))}
      </div>
      <div className="actions">
        <label className="tb-select">
          Verse
          <select value={verse} onChange={(e) => setVerse(Number(e.target.value))} aria-label="Verse">
            {[1, 2, 3, 4, 5, 6].map((v) => (
              <option key={v} value={v}>
                {v}
              </option>
            ))}
          </select>
        </label>
        <span className="spacer" />
        {phrase && (
          <button
            className="tb danger-text"
            onClick={() => {
              A.deleteLyricPhrase(store, phrase.id);
              close();
            }}
          >
            Delete
          </button>
        )}
        <button className="tb" onClick={close}>
          Cancel
        </button>
        <button className="primary" onClick={save} disabled={!span || !text.trim()}>
          {phrase ? 'Save' : 'Add'}
        </button>
      </div>
      {phrase && (
        <details open={!!done}>
          <summary>Duplicate phrase to part at offset… (rounds)</summary>
          <div className="row">
            <select value={dupPart} onChange={(e) => setDupPart(e.target.value)} aria-label="Duplicate to part">
              {parts.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
            <span>at +</span>
            <input type="number" min={-64} max={64} step={1} value={dupBy} onChange={(e) => setDupBy(Number(e.target.value))} aria-label="Offset" style={{ width: '4.5em' }} />
            <select value={dupUnit} onChange={(e) => setDupUnit(e.target.value as 'measures' | 'beats')} aria-label="Offset unit">
              <option value="measures">measures</option>
              <option value="beats">beats</option>
            </select>
            <button className="tb" onClick={duplicate}>
              Duplicate
            </button>
          </div>
          {done && (
            <div className="hint" role="status">
              {done}
            </div>
          )}
        </details>
      )}
    </div>
  );
}
