/**
 * Chord picker (§4.3): quick row (diatonic + V7 + V7/x), root selector and
 * quality palette, an optional slash bass, recents, and clear. Every pick is
 * one undoable edit and never deletes notes.
 */
import { useMemo, useState } from 'react';
import { declaredName } from '../engine/naming';
import { quickChords, rootChoices } from '../engine/picker';
import { displaySpelling, spellInKey } from '../engine/pitch';
import { spellReading } from '../engine/naming';
import { getTemplate, TEMPLATES, templateSuffix } from '../engine/templates';
import type { DeclaredChord } from '../model/types';
import * as A from '../state/actions';
import { setUi, useEditor, type EditorStore } from '../state/store';
import { placeInWindow, usePopupClose } from './ContextMenu';
import { spellNote } from '../engine/spelling';
import type { SongAnalysis } from '../engine/analysis';
import type { Note } from '../model/types';

const RECENTS_KEY = 'harmony-builder.recentChords';
function loadRecents(): DeclaredChord[] {
  try {
    return JSON.parse(localStorage.getItem(RECENTS_KEY) ?? '[]') as DeclaredChord[];
  } catch {
    return [];
  }
}
function pushRecent(c: DeclaredChord): void {
  const same = (a: DeclaredChord) => a.rootPc === c.rootPc && a.template === c.template && a.bassPc === c.bassPc && a.rootSpelling === c.rootSpelling;
  const list = [c, ...loadRecents().filter((x) => !same(x))].slice(0, 8);
  try {
    localStorage.setItem(RECENTS_KEY, JSON.stringify(list));
  } catch {
    /* ignore */
  }
}

export function ChordPicker({ store }: { store: EditorStore }) {
  const picker = useEditor(store, (s) => s.ui.picker);
  const song = useEditor(store, (s) => s.song);
  const analysis = useEditor(store, (s) => s.analysis);
  const close = () => setUi(store, { picker: null });
  const ref = usePopupClose(close);
  const sa = picker ? analysis.spanById.get(picker.spanId) : undefined;
  const key = sa?.key;
  const declared = sa?.spanRef.declared;
  const [root, setRoot] = useState<{ pc: number; spelling: string } | null>(
    declared ? { pc: declared.rootPc, spelling: declared.rootSpelling } : null,
  );
  const [bass, setBass] = useState<number | undefined>(declared?.bassPc);
  const quick = useMemo(() => (key ? quickChords(key) : []), [key]);
  if (!picker || !sa || !key) return null;

  const name = (c: DeclaredChord) => declaredName(c, key, song.settings);
  const apply = (c: DeclaredChord) => {
    const chord = bass !== undefined && bass !== c.rootPc ? { ...c, bassPc: bass } : c;
    A.pickChord(store, sa.spanId, chord);
    pushRecent(chord);
    close();
  };
  const pos = placeInWindow(picker.x, picker.y, 460, 430);
  const recents = loadRecents();
  const bassOptions = root ? spellReading(root.spelling, root.pc, getTemplate('maj'), []) : null;

  return (
    <div ref={ref} className="picker" style={pos} role="dialog" aria-label="Chord picker">
      <div className="picker-head">
        <span>
          {sa.derived ? 'Derived: ' : 'Picked: '}
          <b className={sa.derived ? 'derived' : ''}>{sa.derived ? sa.label || '—' : name(declared!)}</b>
        </span>
        <button className="link" onClick={() => (A.pickChord(store, sa.spanId, null), close())} disabled={!declared}>
          Clear
        </button>
      </div>
      <div className="picker-sec">In key</div>
      <div className="chips">
        {quick.map((q) => (
          <button key={q.roman} className="chip" onClick={() => apply(q.chord)} title={q.roman}>
            <span className="roman">{q.roman}</span> {name(q.chord)}
          </button>
        ))}
      </div>
      {recents.length > 0 && (
        <>
          <div className="picker-sec">Recent</div>
          <div className="chips">
            {recents.map((c, i) => (
              <button key={i} className="chip" onClick={() => (A.pickChord(store, sa.spanId, c), pushRecent(c), close())}>
                {name(c)}
              </button>
            ))}
          </div>
        </>
      )}
      <div className="picker-sec">Root</div>
      <div className="chips roots">
        {rootChoices(key).map((r) => (
          <button key={r.pc} className={`chip ${root?.pc === r.pc ? 'on' : ''}`} onClick={() => setRoot(r)}>
            {displaySpelling(r.spelling)}
          </button>
        ))}
      </div>
      <div className="picker-sec">Quality {root ? `on ${displaySpelling(root.spelling)}` : '(choose a root)'}</div>
      <div className="chips">
        {TEMPLATES.map((t) => (
          <button
            key={t.id}
            className="chip"
            disabled={!root}
            onClick={() => root && apply({ rootPc: root.pc, rootSpelling: root.spelling, template: t.id })}
          >
            {root ? displaySpelling(root.spelling) : ''}
            {templateSuffix(t, song.settings.chordStyle) || (root ? '' : 'maj')}
          </button>
        ))}
      </div>
      <div className="picker-sec">Bass</div>
      <div className="row">
        <select
          value={bass ?? ''}
          onChange={(e) => {
            const b = e.target.value === '' ? undefined : Number(e.target.value);
            setBass(b);
            // re-pick the current chord with the new bass right away
            if (declared) {
              const { bassPc: _old, ...rest } = declared;
              A.pickChord(store, sa.spanId, b !== undefined && b !== declared.rootPc ? { ...rest, bassPc: b } : rest);
            }
          }}
          aria-label="Slash bass"
        >
          <option value="">root (no slash)</option>
          {Array.from({ length: 12 }, (_, p) => (
            <option key={p} value={p}>
              / {displaySpelling(bassOptions?.get(p) ?? spellInKey(p, key))}
            </option>
          ))}
        </select>
        <span className="hint">{declared ? 'changes the picked chord; kept for the next pick' : 'used by the next pick'}</span>
      </div>
    </div>
  );
}

export function BadgePopover({ store }: { store: EditorStore }) {
  const badge = useEditor(store, (s) => s.ui.badge);
  const song = useEditor(store, (s) => s.song);
  const analysis = useEditor(store, (s) => s.analysis);
  const close = () => setUi(store, { badge: null });
  const ref = usePopupClose(close);
  const sa = badge ? analysis.spanById.get(badge.spanId) : undefined;
  if (!badge || !sa?.picked) return null;
  const pos = placeInWindow(badge.x, badge.y, 340, 300);
  const notes = sa.picked.responsibleNoteIds.map((id) => song.notes.find((n) => n.id === id)).filter((n) => !!n);
  const keep = A.canKeepEffective(store, sa.spanId);
  return (
    <div ref={ref} className="picker badge-pop" style={pos} role="dialog" aria-label="Picked chord">
      <div className="picker-head">
        <span>
          Picked <b>{sa.picked.name}</b>, sounding <b>{sa.label}</b>
        </span>
      </div>
      {notes.length === 0 && <div className="hint">No sung note is outside the picked chord (a picked tone is missing).</div>}
      {notes.map((n) => {
        const part = song.parts.find((p) => p.id === n.partId);
        return (
          <div key={n.id} className="resp">
            <span>
              <i className="sw" style={{ background: part?.color }} /> {part?.name} ·{' '}
              {displaySpelling(analysis.spans.length ? spellNoteSafe(analysis, n) : '')}
              {Math.floor(n.midi / 12) - 1}
            </span>
            <span>
              <button className="chip" onClick={() => A.setUserNct(store, n.id, sa.spanId, 'other')}>
                Mark NCT
              </button>
              <button className="chip" onClick={() => A.deleteNote(store, n.id)}>
                Delete
              </button>
            </span>
          </div>
        );
      })}
      <div className="picker-foot">
        <button className="chip" disabled={!keep} onClick={() => (A.keepEffective(store, sa.spanId), close())} title={keep ? '' : 'The effective chord has added tones, so it is not a single template'}>
          Keep “{sa.name}”
        </button>
      </div>
    </div>
  );
}

function spellNoteSafe(a: SongAnalysis, n: Note): string {
  try {
    return spellNote(a, n);
  } catch {
    return '?';
  }
}
