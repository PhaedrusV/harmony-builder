/**
 * Live notation preview (§9.2): the score engraved by Verovio with the export
 * settings, so it shows the PDF's pages. Re-renders 300 ms after the last
 * edit, in a worker. Tapping a note (or its lyric) selects it in the grid.
 * Beside the grid on wide screens, below it on narrow ones; the divider
 * between them resizes.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { engravingChanged, exportSettingsFor, PAGE_MM, type ExportSettings } from '../export/settings';
import { renderScore, type RenderedFile } from '../output/renderer';
import { onPlayhead } from '../audio/player';
import { setUi, useEditor, type EditorStore } from '../state/store';

export const PREVIEW_DEBOUNCE_MS = 300;
const WIDE_QUERY = '(min-width: 1100px)';
const SIZE_KEY = 'harmony-builder.previewSize';
/** localStorage: "0" when the user hid the preview. */
export const PREVIEW_OPEN_KEY = 'harmony-builder.preview';
const MIN_PANE = 200;
const MIN_GRID = 240;
const ZOOMS = [1, 1.5, 2, 3];
/** Taps within this distance (CSS px) of a note select it: noteheads are small at fit-to-width. */
const TAP_SLOP = 22;

const LAYOUT_NAMES: Record<ExportSettings['layout'], string> = {
  perPart: 'one staff per part',
  closeScore: 'close score',
  partSheets: 'part sheets',
};

type Status = { state: 'loading' | 'ready' | 'error'; ms?: number; msg?: string };

export function PreviewPane({ store }: { store: EditorStore }) {
  const [files, setFiles] = useState<RenderedFile[] | null>(null);
  const [status, setStatus] = useState<Status>({ state: 'loading' });
  const [zoom, setZoom] = useState(1);
  /** Completed renders (lets tests wait for a fresh engraving). */
  const [gen, setGen] = useState(0);
  const body = useRef<HTMLDivElement>(null);
  const settings = useEditor(store, (s) => s.song.view?.export);
  const selected = useEditor(store, (s) => s.ui.selectedNoteId);
  const ex = exportSettingsFor(store.getState().song);
  void settings; // subscribe: the summary line follows the settings

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let busy = false;
    let again = false;
    let alive = true;
    const run = async (): Promise<void> => {
      if (busy) {
        again = true;
        return;
      }
      busy = true;
      const song = store.getState().song;
      try {
        const r = await renderScore(song, exportSettingsFor(song), { noteIds: true });
        if (alive) {
          setFiles(r.files);
          setStatus({ state: 'ready', ms: r.ms });
          setGen((g) => g + 1);
        }
      } catch (err) {
        if (alive) setStatus({ state: 'error', msg: err instanceof Error ? err.message : String(err) });
      }
      busy = false;
      if (again && alive) {
        again = false;
        void run();
      }
    };
    void run();
    const unsub = store.subscribe((s, p) => {
      if (!engravingChanged(s.song, p.song)) return;
      clearTimeout(timer);
      timer = setTimeout(() => void run(), PREVIEW_DEBOUNCE_MS);
    });
    return () => {
      alive = false;
      unsub();
      clearTimeout(timer);
    };
  }, [store]);

  // mark the grid's selected note in the score
  useEffect(() => {
    const el = body.current;
    if (!el) return;
    for (const n of el.querySelectorAll('.hb-sel')) n.classList.remove('hb-sel');
    if (!selected || !files) return;
    files.forEach((f, fi) => {
      const sec = el.querySelector(`[data-file="${fi}"]`);
      if (!sec || !f.noteIds) return;
      for (const [xid, nid] of Object.entries(f.noteIds)) {
        if (nid === selected) sec.querySelector(`[id="${xid}"]`)?.classList.add('hb-sel');
      }
    });
  }, [files, selected]);

  // playhead (§8): the sounding notes turn red, a line runs through their system, and the pane follows
  const cursor = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = body.current;
    if (!el || !files) return;
    const byNote = new Map<string, Element[]>();
    files.forEach((f, fi) => {
      const sec = el.querySelector(`[data-file="${fi}"]`);
      if (!sec || !f.noteIds) return;
      for (const [xid, nid] of Object.entries(f.noteIds)) {
        const g = sec.querySelector(`[id="${xid}"]`);
        if (g) byNote.set(nid, [...(byNote.get(nid) ?? []), g]);
      }
    });
    let lit: Element[] = [];
    let lastKey = '';
    const clear = (): void => {
      for (const g of lit) g.classList.remove('hb-play');
      lit = [];
      lastKey = '';
      if (cursor.current) cursor.current.style.display = 'none';
    };
    const off = onPlayhead((t) => {
      if (t === null) return clear();
      const ids = store
        .getState()
        .song.notes.filter((n) => n.start <= t && t < n.start + n.dur)
        .map((n) => n.id);
      const key = ids.join(',');
      if (key === lastKey) return;
      for (const g of lit) g.classList.remove('hb-play');
      lit = ids.flatMap((id) => byNote.get(id) ?? []);
      lastKey = key;
      for (const g of lit) g.classList.add('hb-play');
      const first = lit[0];
      const line = cursor.current;
      if (!first || !line) {
        if (line) line.style.display = 'none';
        return;
      }
      const b = el.getBoundingClientRect();
      const n = first.getBoundingClientRect();
      // the measure's staves (with their lyrics), not the whole system: that box takes in the title
      const sys = (first.closest('g.measure') ?? first).getBoundingClientRect();
      line.style.display = 'block';
      line.style.left = `${n.left + n.width / 2 - b.left + el.scrollLeft}px`;
      line.style.top = `${sys.top - b.top + el.scrollTop - 4}px`;
      line.style.height = `${sys.height + 8}px`;
      if (sys.top < b.top || sys.bottom > b.bottom || n.left < b.left || n.right > b.right) {
        el.scrollTo({ top: el.scrollTop + sys.top - b.top - 24, left: Math.max(0, el.scrollLeft + n.left - b.left - b.width / 3), behavior: 'smooth' });
      }
    });
    return () => {
      off();
      clear();
    };
  }, [files, store]);

  const onClick = useCallback(
    (e: React.MouseEvent) => {
      const target = e.target as Element;
      const sec = target.closest<HTMLElement>('[data-file]');
      if (!sec || !files) return;
      const file = files[Number(sec.dataset['file'])];
      if (!file?.noteIds) return;
      let g = target.closest('g.note');
      if (!g) {
        // nearest note within the tap slop
        let best = TAP_SLOP;
        for (const n of target.closest('.page')?.querySelectorAll('g.note') ?? []) {
          const r = n.getBoundingClientRect();
          const dx = Math.max(r.left - e.clientX, 0, e.clientX - r.right);
          const dy = Math.max(r.top - e.clientY, 0, e.clientY - r.bottom);
          const d = Math.hypot(dx, dy);
          if (d < best) {
            best = d;
            g = n;
          }
        }
      }
      const noteId = g ? file.noteIds[g.id] : undefined;
      const note = noteId ? store.getState().song.notes.find((n) => n.id === noteId) : undefined;
      if (!note) return;
      setUi(store, {
        selectedNoteId: note.id,
        activePartId: note.partId,
        cursor: { tick: note.start, midi: note.midi },
        picker: null,
        badge: null,
      });
    },
    [files, store],
  );

  const [pw, ph] = PAGE_MM[ex.page];
  const pageCount = files?.reduce((s, f) => s + f.pages.length, 0) ?? 0;
  const multi = (files?.length ?? 0) > 1;

  return (
    <section className="preview" aria-label="Notation preview" data-testid="preview">
      <div className="preview-head">
        <strong>Preview</strong>
        <span className="muted preview-sum">
          {ex.page === 'a4' ? 'A4' : 'Letter'} · {ex.scale}% · {LAYOUT_NAMES[ex.layout]}
          {files ? ` · ${pageCount} ${pageCount === 1 ? 'page' : 'pages'}` : ''}
        </span>
        <span className="preview-status" data-testid="preview-status" data-state={status.state}>
          {status.state === 'loading' ? 'Loading notation…' : status.state === 'error' ? `Can't engrave: ${status.msg}` : ''}
        </span>
        <span className="row right">
          <button className="tb" onClick={() => setZoom((z) => ZOOMS[Math.max(0, ZOOMS.indexOf(z) - 1)]!)} disabled={zoom === ZOOMS[0]} aria-label="Zoom out preview">
            −
          </button>
          <button className="tb" onClick={() => setZoom(1)} title="Fit page width" aria-label="Fit page width">
            {zoom === 1 ? 'Fit' : `${zoom * 100}%`}
          </button>
          <button className="tb" onClick={() => setZoom((z) => ZOOMS[Math.min(ZOOMS.length - 1, ZOOMS.indexOf(z) + 1)]!)} disabled={zoom === ZOOMS.at(-1)} aria-label="Zoom in preview">
            +
          </button>
          <button className="tb" onClick={() => setUi(store, { panel: 'export' })} title="Export settings and downloads">
            Export…
          </button>
          <button className="tb" onClick={() => setUi(store, { preview: false })} aria-label="Hide preview" title="Hide preview">
            ✕
          </button>
        </span>
      </div>
      <div className="preview-body" ref={body} onClick={onClick} data-gen={gen} data-ms={status.ms?.toFixed(0)}>
        <div ref={cursor} className="preview-cursor" data-testid="preview-cursor" aria-hidden />
        {files?.map((f, fi) => (
          <div key={fi} data-file={fi} className="preview-file">
            {multi && <div className="preview-file-name">{f.name}</div>}
            {f.pages.map((svg, pi) => (
              <div
                key={pi}
                className="page"
                style={{ width: `calc(${zoom * 100}% - 24px)`, aspectRatio: `${pw} / ${ph}` }}
                data-testid="preview-page"
                aria-label={`Page ${pi + 1}`}
                dangerouslySetInnerHTML={{ __html: svg }}
              />
            ))}
          </div>
        ))}
      </div>
    </section>
  );
}

function loadSizes(): { wide?: number; narrow?: number } {
  try {
    return JSON.parse(localStorage.getItem(SIZE_KEY) ?? '{}') as { wide?: number; narrow?: number };
  } catch {
    return {};
  }
}

/** Grid + preview, side by side (wide) or stacked (narrow), with a draggable divider. */
export function Workspace({ store, grid }: { store: EditorStore; grid: React.ReactNode }) {
  const open = useEditor(store, (s) => s.ui.preview);
  const box = useRef<HTMLDivElement>(null);
  const [wide, setWide] = useState(() => matchMedia(WIDE_QUERY).matches);
  const [sizes, setSizes] = useState(loadSizes);
  const axis = wide ? 'wide' : 'narrow';

  useEffect(() => {
    try {
      localStorage.setItem(PREVIEW_OPEN_KEY, open ? '1' : '0');
    } catch {
      /* storage unavailable */
    }
  }, [open]);

  useEffect(() => {
    const mq = matchMedia(WIDE_QUERY);
    const on = (): void => setWide(mq.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);

  const clamp = useCallback(
    (px: number): number => {
      const r = box.current?.getBoundingClientRect();
      const total = r ? (wide ? r.width : r.height) : 1000;
      return Math.round(Math.max(MIN_PANE, Math.min(total - MIN_GRID, px)));
    },
    [wide],
  );
  const setSize = useCallback(
    (px: number, save = false): void => {
      setSizes((s) => {
        const next = { ...s, [axis]: clamp(px) };
        if (save) localStorage.setItem(SIZE_KEY, JSON.stringify(next));
        return next;
      });
    },
    [axis, clamp],
  );

  const drag = useRef(false);
  const fromPointer = (e: React.PointerEvent): number => {
    const r = box.current!.getBoundingClientRect();
    return wide ? r.right - e.clientX : r.bottom - e.clientY;
  };
  const size = sizes[axis];
  const style = size ? ({ '--preview-size': `${clamp(size)}px` } as React.CSSProperties) : undefined;

  return (
    <div ref={box} className={`workspace ${wide ? 'wide' : 'narrow'} ${open ? 'with-preview' : ''}`} style={style}>
      {grid}
      {open && (
        <>
          <div
            className="splitter"
            role="separator"
            tabIndex={0}
            aria-orientation={wide ? 'vertical' : 'horizontal'}
            aria-label="Resize preview"
            onPointerDown={(e) => {
              e.preventDefault(); // no text selection while dragging
              drag.current = true;
              e.currentTarget.setPointerCapture(e.pointerId);
            }}
            onPointerMove={(e) => drag.current && setSize(fromPointer(e))}
            onPointerUp={(e) => {
              if (!drag.current) return;
              drag.current = false;
              setSize(fromPointer(e), true);
            }}
            onPointerCancel={() => (drag.current = false)}
            onKeyDown={(e) => {
              const grow = wide ? e.key === 'ArrowLeft' : e.key === 'ArrowUp';
              const shrink = wide ? e.key === 'ArrowRight' : e.key === 'ArrowDown';
              if (!grow && !shrink) return;
              e.preventDefault();
              const cur = box.current?.querySelector('.preview')?.getBoundingClientRect();
              const now = cur ? (wide ? cur.width : cur.height) : (size ?? 400);
              setSize(now + (grow ? 32 : -32), true);
            }}
          />
          <PreviewPane store={store} />
        </>
      )}
    </div>
  );
}
