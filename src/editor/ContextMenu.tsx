/**
 * Context menus (§4.4): right-click, or long-press on touch.
 */
import { useEffect, useRef, useState } from 'react';
import { measureAt, measures } from '../engine/meter';
import { displaySpelling } from '../engine/pitch';
import { spellNote } from '../engine/spelling';
import { NCT_KINDS, type NctKind, type Tick } from '../model/types';
import * as A from '../state/actions';
import { setUi, useEditor, type EditorStore } from '../state/store';
import { auditionSpan } from '../audio/player';

export type MenuState =
  | { kind: 'note'; noteId: string; spanId: string | null; tick: Tick; x: number; y: number }
  | { kind: 'span'; spanId: string; tick: Tick; x: number; y: number };

const KIND_LABEL: Record<NctKind, string> = {
  passing: 'Passing',
  neighbor: 'Neighbor',
  suspension: 'Suspension',
  anticipation: 'Anticipation',
  appoggiatura: 'Appoggiatura',
  escape: 'Escape',
  pedal: 'Pedal',
  other: 'Other',
};

function usePopupClose(onClose: () => void) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const down = (e: PointerEvent) => {
      if (!ref.current || ref.current.contains(e.target as Node)) return;
      onClose();
      // a press on the grid that dismisses a popup does only that (no note entry, no drag)
      if (e.target instanceof HTMLCanvasElement) e.stopPropagation();
    };
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      onClose();
      e.preventDefault(); // handled: the editor's own Escape (clear selection) skips it
    };
    window.addEventListener('pointerdown', down, true);
    window.addEventListener('keydown', key, true);
    return () => {
      window.removeEventListener('pointerdown', down, true);
      window.removeEventListener('keydown', key, true);
    };
  }, [onClose]);
  return ref;
}

/** Keep a popup inside the window. */
export function placeInWindow(x: number, y: number, w: number, h: number): { left: number; top: number } {
  return {
    left: Math.max(8, Math.min(x, window.innerWidth - w - 8)),
    top: Math.max(8, Math.min(y, window.innerHeight - h - 8)),
  };
}

export function ContextMenu({ store, menu, onClose }: { store: EditorStore; menu: MenuState; onClose: () => void }) {
  const ref = usePopupClose(onClose);
  const song = useEditor(store, (s) => s.song);
  const analysis = useEditor(store, (s) => s.analysis);
  const [nctOpen, setNctOpen] = useState(false);
  const run = (f: () => void) => () => {
    f();
    onClose();
  };
  const pos = placeInWindow(menu.x, menu.y, 260, menu.kind === 'note' ? 330 : 290);
  let body: React.ReactNode = null;

  if (menu.kind === 'note') {
    const note = song.notes.find((n) => n.id === menu.noteId);
    if (!note) return null;
    const part = song.parts.find((p) => p.id === note.partId);
    const spelling = spellNote(analysis, note);
    const sa = menu.spanId ? analysis.spanById.get(menu.spanId) : undefined;
    const role = sa?.roles.get(note.id);
    const userTag = song.nctTags.find((t) => t.noteId === note.id && t.chordSpanId === menu.spanId && t.source === 'user');
    const alt = A.flipAlternative(spelling);
    // the beat boundary nearest the pointer, strictly inside the note
    const ms = measures(song, note.start + note.dur + 1);
    const beats: Tick[] = [];
    for (let t = note.start; t < note.start + note.dur; ) {
      const m = measureAt(ms, t);
      for (const b of m.beatStarts) {
        const bt = m.start + b - m.phase;
        if (bt > note.start && bt < note.start + note.dur) beats.push(bt);
      }
      t = m.start + m.length;
    }
    const split = beats.sort((a, b) => Math.abs(a - menu.tick) - Math.abs(b - menu.tick))[0];
    body = (
      <>
        <div className="menu-head">
          {part?.name} · {displaySpelling(spelling)}
          {Math.floor(note.midi / 12) - 1}
        </div>
        {menu.spanId && (
          <button className="menu-item" onClick={() => setNctOpen((o) => !o)} aria-expanded={nctOpen}>
            NCT tag {nctOpen ? '▾' : '▸'} <span className="menu-note">{userTag ? KIND_LABEL[userTag.kind] : ''}</span>
          </button>
        )}
        {nctOpen && menu.spanId && (
          <div className="menu-sub">
            {NCT_KINDS.map((k) => (
              <button key={k} className="menu-item" onClick={run(() => A.setUserNct(store, note.id, menu.spanId!, k))}>
                {userTag?.kind === k ? '✓ ' : ''}
                {KIND_LABEL[k]}
              </button>
            ))}
            <button className="menu-item" disabled={!userTag} onClick={run(() => A.setUserNct(store, note.id, menu.spanId!, null))}>
              None
            </button>
          </div>
        )}
        {role && (role.origin === 'auto' || role.origin === 'auto-pending') && (
          <>
            <button className="menu-item" onClick={run(() => A.decideAutoNct(store, note.id, menu.spanId!, role.kind, true))}>
              Accept auto NCT ({KIND_LABEL[role.kind].toLowerCase()})
            </button>
            <button className="menu-item" onClick={run(() => A.decideAutoNct(store, note.id, menu.spanId!, role.kind, false))}>
              Reject auto NCT
            </button>
          </>
        )}
        {role && (role.origin === 'auto-accepted' || role.origin === 'auto-rejected') && (
          <button className="menu-item" onClick={run(() => A.decideAutoNct(store, note.id, menu.spanId!, role.kind, null))}>
            Reset auto NCT ({role.origin === 'auto-accepted' ? 'accepted' : 'rejected'})
          </button>
        )}
        <button className="menu-item" disabled={!alt} onClick={run(() => A.flipSpelling(store, note.id))}>
          {alt ? `Flip spelling (${displaySpelling(spelling)} → ${displaySpelling(alt)})` : `Flip spelling (${displaySpelling(spelling)} has none)`}
        </button>
        <button className="menu-item" disabled={split === undefined} onClick={run(() => split !== undefined && A.splitNote(store, note.id, split))}>
          Split at beat
        </button>
        <button className="menu-item danger" onClick={run(() => A.deleteNote(store, note.id))}>
          Delete
        </button>
      </>
    );
  } else {
    const spans = [...song.chordSpans].sort((a, b) => a.start - b.start);
    const i = spans.findIndex((s) => s.id === menu.spanId);
    const sp = spans[i];
    if (!sp) return null;
    const snap = store.getState().ui.snap;
    const at = A.snapTick(song, menu.tick, snap, 'round');
    const sa = analysis.spanById.get(sp.id);
    body = (
      <>
        <div className="menu-head">Chord span · {sa?.label || '—'}</div>
        <button className="menu-item" onClick={run(() => auditionSpan(store, sp.id, 'declared'))}>
          ▶ Play the chord
        </button>
        <button className="menu-item" onClick={run(() => auditionSpan(store, sp.id, 'sounding'))}>
          ▶ Play what the parts sing
        </button>
        <button className="menu-item" onClick={run(() => setUi(store, { picker: { spanId: sp.id, x: menu.x, y: menu.y }, badge: null }))}>
          Pick chord…
        </button>
        <button className="menu-item" disabled={!(at > sp.start && at < sp.end)} onClick={run(() => A.splitSpan(store, sp.id, at))}>
          Split here
        </button>
        <button className="menu-item" disabled={!spans[i + 1]} onClick={run(() => A.mergeSpanWithNext(store, sp.id))}>
          Merge with next
        </button>
        <button className="menu-item" disabled={!sp.declared} onClick={run(() => A.pickChord(store, sp.id, null))}>
          Clear chord
        </button>
      </>
    );
  }
  return (
    <div ref={ref} className="menu" role="menu" style={pos} onContextMenu={(e) => e.preventDefault()}>
      {body}
    </div>
  );
}

export { usePopupClose };
