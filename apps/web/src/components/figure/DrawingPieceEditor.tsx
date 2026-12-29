/**
 * Picking and changing single pieces of an imported drawing on the figure page: a text, a line
 * or a shape is clicked, then reworded, restyled, moved or taken out, without a drawing
 * program. Mounted over the page while one drawing is being edited.
 *
 * The drawing on the page is real SVG; while it is edited each of its pieces says which one it
 * is (`data-piece`), so this layer finds what is under the pointer by asking the page. What is
 * changed goes into the panel's list of edits (see `drawing-edits.ts` in stat-core): the
 * drawing's file is never touched.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import {
  changeDrawingPieces,
  describeDrawingPieces,
  drawingPieceScale,
  figurePanelContentRect,
  moveDrawingPieces,
  resetDrawingPieces,
  type DrawingPieceEdit,
  type DrawingPieceInfo,
  type LayoutPanel,
  type LayoutSpec,
  type WorkspaceAsset,
} from '@sigcurve/stat-core';
import { NumberInput, TextInput, upTo3 } from './panelFields';
import '../../styles/drawing-pieces.css';

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** A piece being dragged: what its `transform` was, and how the screen maps into its parent. */
interface Dragged {
  el: SVGGraphicsElement;
  was: string | null;
  /** Screen pixels → the parent's units (the linear part only). */
  a: number;
  b: number;
  c: number;
  d: number;
}

const AROUND: ReadonlyArray<[number, number]> = [
  [3, 0],
  [-3, 0],
  [0, 3],
  [0, -3],
  [2, 2],
  [-2, 2],
  [2, -2],
  [-2, -2],
];

const HEX = /^#[0-9a-f]{6}$/i;
const typing = (t: EventTarget | null) => t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || t instanceof HTMLSelectElement;

function piecesOn(host: HTMLElement | null): SVGGraphicsElement[] {
  return host ? Array.from(host.querySelectorAll<SVGGraphicsElement>('[data-piece]')) : [];
}

/** Is the point (screen pixels) on this line or shape? A thin line is given a few pixels of room. */
function onShape(el: SVGGeometryElement, x: number, y: number): boolean {
  const ctm = el.getScreenCTM();
  const svg = el.ownerSVGElement;
  if (!ctm || !svg) return false;
  let inv: DOMMatrix;
  try {
    inv = ctm.inverse();
  } catch {
    return false;
  }
  const filled = (el.getAttribute('fill') ?? 'none') !== 'none';
  const stroked = el.hasAttribute('stroke');
  const at = (px: number, py: number) => {
    const p = svg.createSVGPoint();
    p.x = px;
    p.y = py;
    const q = p.matrixTransform(inv);
    try {
      return (filled && el.isPointInFill(q)) || (stroked && el.isPointInStroke(q));
    } catch {
      return false;
    }
  };
  if (at(x, y)) return true;
  return stroked && AROUND.some(([dx, dy]) => at(x + dx, y + dy));
}

function pieceAt(host: HTMLElement | null, x: number, y: number): SVGGraphicsElement | null {
  const els = piecesOn(host);
  // Later pieces are drawn over earlier ones.
  for (let i = els.length - 1; i >= 0; i--) {
    const el = els[i];
    const r = el.getBoundingClientRect();
    if (x < r.left - 4 || x > r.right + 4 || y < r.top - 4 || y > r.bottom + 4) continue;
    if (el instanceof SVGGeometryElement) {
      if (onShape(el, x, y)) return el;
    } else return el;
  }
  return null;
}

const SWATCHES = ['#000000', '#5c5f66', '#adb5bd', '#ffffff', '#c92a2a', '#e8590c', '#f08c00', '#2b8a3e', '#1971c2', '#6741d9'];

function ColorField({
  label,
  value,
  testId,
  allowNone,
  onPick,
}: {
  label: string;
  /** `#rrggbb`, `'none'`, `'gradient'`, or null when the pieces differ. */
  value: string | null;
  testId: string;
  allowNone?: boolean;
  /** `live` while a color is being dragged in the picker: those changes are one undo step. */
  onPick: (color: string, live: boolean) => void;
}) {
  const [open, setOpen] = useState(false);
  const shown = value && HEX.test(value) ? value.toLowerCase() : null;
  return (
    <span className="dp-color">
      <button
        type="button"
        className="dp-chip"
        data-testid={testId}
        aria-label={label}
        aria-expanded={open}
        title={label}
        onClick={() => setOpen((v) => !v)}
      >
        <span className={`dp-chip-color${shown ? '' : ' none'}`} style={shown ? { background: shown } : undefined} />
        <span>{label}</span>
      </button>
      {open && (
        <span className="dp-swatches" role="group" aria-label={`${label}: colors`}>
          {SWATCHES.map((c) => (
            <button
              key={c}
              type="button"
              className={`dp-swatch${shown === c ? ' on' : ''}`}
              style={{ background: c }}
              aria-label={c}
              title={c}
              data-testid={`${testId}-${c.slice(1)}`}
              onClick={() => {
                onPick(c, false);
                setOpen(false);
              }}
            />
          ))}
          <input
            type="color"
            className="dp-custom"
            aria-label={`${label}: another color`}
            title="Another color"
            data-testid={`${testId}-custom`}
            value={shown ?? '#000000'}
            onChange={(e) => onPick(e.target.value.toLowerCase(), true)}
          />
          {allowNone && (
            <button
              type="button"
              className="sc-btn sc-btn-sm"
              data-testid={`${testId}-none`}
              onClick={() => {
                onPick('none', false);
                setOpen(false);
              }}
            >
              None
            </button>
          )}
        </span>
      )}
    </span>
  );
}

const DASHES: Array<{ id: 'solid' | 'dashed' | 'dotted'; label: string }> = [
  { id: 'solid', label: 'Solid' },
  { id: 'dashed', label: 'Dashed' },
  { id: 'dotted', label: 'Dotted' },
];

/** The value all pieces share, or null when they differ. */
function shared<T>(infos: readonly DrawingPieceInfo[], pick: (i: DrawingPieceInfo) => T | undefined): T | null {
  if (infos.length === 0) return null;
  const first = pick(infos[0]);
  if (first === undefined) return null;
  return infos.every((i) => {
    const v = pick(i);
    return typeof v === 'number' && typeof first === 'number' ? Math.abs(v - first) < 0.011 : v === first;
  })
    ? first
    : null;
}

export function DrawingPieceEditor({
  host,
  layout,
  panel,
  assets,
  markup,
  onEdits,
  onClose,
}: {
  /** The page: it holds the figure's SVG, in which the edited drawing's pieces say which they are. */
  host: HTMLElement | null;
  layout: LayoutSpec;
  panel: LayoutPanel;
  assets: readonly WorkspaceAsset[];
  /** The figure as it is drawn now: pieces are measured again when it changes. */
  markup: string;
  /** Changes without a summary are joined into one undo step. */
  onEdits: (edits: DrawingPieceEdit[], summary?: string) => void;
  onClose: () => void;
}) {
  const layer = useRef<HTMLDivElement>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [hover, setHover] = useState<string | null>(null);
  const [marquee, setMarquee] = useState<Box | null>(null);
  const [shift, setShift] = useState<{ dx: number; dy: number } | null>(null);
  const [boxes, setBoxes] = useState<Map<string, Box>>(new Map());
  const [page, setPage] = useState<{ w: number; h: number }>({ w: 0, h: 0 });

  const ws = useMemo(() => ({ assets: [...assets] }), [assets]);
  const edits = panel.content?.kind === 'diagram' ? panel.content.edits : undefined;
  const infos = useMemo(() => describeDrawingPieces(layout, panel, ws, selected), [layout, panel, ws, selected]);
  const scale = useMemo(() => drawingPieceScale(layout, panel, ws), [layout, panel, ws]);
  const pxPerMm = page.w > 0 ? page.w / layout.widthMm : 1;

  // The panel on the page, in the layer's pixels.
  const frame: Box = { x: panel.xMm * pxPerMm, y: panel.yMm * pxPerMm, w: panel.widthMm * pxPerMm, h: panel.heightMm * pxPerMm };
  const content = figurePanelContentRect(layout, panel);
  const area = content.w * content.h * pxPerMm * pxPerMm;

  /** Where the pieces are now, in the layer's pixels. */
  const measure = useCallback(() => {
    const el = layer.current;
    if (!el) return;
    const base = el.getBoundingClientRect();
    setPage((p) => (Math.abs(p.w - base.width) < 0.01 && Math.abs(p.h - base.height) < 0.01 ? p : { w: base.width, h: base.height }));
    const want = new Set(selected);
    if (hover) want.add(hover);
    const next = new Map<string, Box>();
    if (want.size > 0) {
      for (const p of piecesOn(host)) {
        const id = p.getAttribute('data-piece') ?? '';
        if (!want.has(id)) continue;
        const r = p.getBoundingClientRect();
        next.set(id, { x: r.left - base.left, y: r.top - base.top, w: r.width, h: r.height });
      }
    }
    setBoxes(next);
  }, [host, selected, hover]);

  useLayoutEffect(() => {
    measure();
  }, [measure, markup]);

  // The page is zoomed or the window resized: the boxes around the pieces follow.
  useEffect(() => {
    window.addEventListener('resize', measure);
    const el = layer.current;
    const seen = el && typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => measure()) : null;
    if (el && seen) seen.observe(el);
    return () => {
      window.removeEventListener('resize', measure);
      seen?.disconnect();
    };
  }, [measure]);

  // Pieces that are gone (taken out, or the drawing was undone to another state) are let go of.
  useEffect(() => {
    if (selected.length === 0) return;
    const there = new Set(piecesOn(host).map((p) => p.getAttribute('data-piece')));
    if (there.size === 0) return;
    if (selected.some((id) => !there.has(id))) setSelected((cur) => cur.filter((id) => there.has(id)));
  }, [host, markup, selected]);

  const refsOf = useCallback((list: readonly DrawingPieceInfo[]) => list.map((i) => ({ piece: i.piece, was: i.was })), []);
  const named = (n: number) => (n === 1 ? '1 piece' : `${n} pieces`);

  // ---- Pointer: pick, move, or drag a box around several -------------------------------------

  const drag = useRef<{
    kind: 'move' | 'box';
    x0: number;
    y0: number;
    ids: string[];
    moved: boolean;
    parts: Dragged[];
  } | null>(null);

  const inFrame = (x: number, y: number) => x >= frame.x - 2 && x <= frame.x + frame.w + 2 && y >= frame.y - 2 && y <= frame.y + frame.h + 2;

  /** A shape as large as the drawing (a white page, a plot's background) is picked but not dragged. */
  const isBackdrop = (el: Element) => {
    const r = el.getBoundingClientRect();
    return area > 0 && r.width * r.height > 0.5 * area;
  };

  const restore = (parts: readonly Dragged[]) => {
    for (const p of parts) {
      if (p.was === null) p.el.removeAttribute('transform');
      else p.el.setAttribute('transform', p.was);
    }
  };

  const onPointerDown = (ev: ReactPointerEvent<HTMLDivElement>) => {
    if (ev.button !== 0 || ev.target !== ev.currentTarget) return;
    const base = ev.currentTarget.getBoundingClientRect();
    const x = ev.clientX - base.left;
    const y = ev.clientY - base.top;
    if (!inFrame(x, y)) {
      onClose();
      return;
    }
    ev.preventDefault();
    (document.activeElement as HTMLElement | null)?.blur?.();
    const el = pieceAt(host, ev.clientX, ev.clientY);
    const id = el?.getAttribute('data-piece') ?? null;
    try {
      ev.currentTarget.setPointerCapture(ev.pointerId);
    } catch {
      // ignore synthetic pointer events
    }
    if (el && id) {
      if (ev.shiftKey) {
        setSelected((cur) => (cur.includes(id) ? cur.filter((p) => p !== id) : [...cur, id]));
        return;
      }
      const ids = selected.includes(id) ? selected : [id];
      if (ids !== selected) setSelected(ids);
      drag.current = { kind: isBackdrop(el) ? 'box' : 'move', x0: ev.clientX, y0: ev.clientY, ids, moved: false, parts: [] };
      return;
    }
    if (!ev.shiftKey) setSelected([]);
    drag.current = { kind: 'box', x0: ev.clientX, y0: ev.clientY, ids: ev.shiftKey ? selected : [], moved: false, parts: [] };
  };

  const hoverFrame = useRef(0);
  const onPointerMove = (ev: ReactPointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d) {
      if (ev.target !== ev.currentTarget) return;
      const { clientX, clientY } = ev;
      cancelAnimationFrame(hoverFrame.current);
      hoverFrame.current = requestAnimationFrame(() => {
        const id = pieceAt(host, clientX, clientY)?.getAttribute('data-piece') ?? null;
        setHover((cur) => (cur === id ? cur : id));
      });
      return;
    }
    let dx = ev.clientX - d.x0;
    let dy = ev.clientY - d.y0;
    if (!d.moved && Math.hypot(dx, dy) < 3) return;
    if (d.kind === 'box') {
      d.moved = true;
      const base = ev.currentTarget.getBoundingClientRect();
      setMarquee({ x: Math.min(d.x0, ev.clientX) - base.left, y: Math.min(d.y0, ev.clientY) - base.top, w: Math.abs(dx), h: Math.abs(dy) });
      return;
    }
    if (!d.moved) {
      d.moved = true;
      setHover(null);
      const want = new Set(d.ids);
      for (const el of piecesOn(host)) {
        if (!want.has(el.getAttribute('data-piece') ?? '')) continue;
        const m = (el.parentNode as SVGGraphicsElement | null)?.getScreenCTM?.();
        const det = m ? m.a * m.d - m.b * m.c : 0;
        if (!m || Math.abs(det) < 1e-12) continue;
        d.parts.push({ el, was: el.getAttribute('transform'), a: m.d / det, b: -m.b / det, c: -m.c / det, d: m.a / det });
      }
    }
    // Shift keeps the move straight across or straight up.
    if (ev.shiftKey) {
      if (Math.abs(dx) >= Math.abs(dy)) dy = 0;
      else dx = 0;
    }
    for (const p of d.parts) {
      const tx = p.a * dx + p.c * dy;
      const ty = p.b * dx + p.d * dy;
      p.el.setAttribute('transform', `translate(${tx} ${ty})${p.was ? ` ${p.was}` : ''}`);
    }
    setShift({ dx, dy });
  };

  const onPointerUp = (ev: ReactPointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    drag.current = null;
    try {
      ev.currentTarget.releasePointerCapture(ev.pointerId);
    } catch {
      // not captured
    }
    if (!d) return;
    if (d.kind === 'box') {
      setMarquee(null);
      if (!d.moved) return;
      const l = Math.min(d.x0, ev.clientX);
      const r = Math.max(d.x0, ev.clientX);
      const t = Math.min(d.y0, ev.clientY);
      const b = Math.max(d.y0, ev.clientY);
      const inside = piecesOn(host)
        .filter((el) => {
          const q = el.getBoundingClientRect();
          return q.width + q.height > 0 && q.left >= l && q.right <= r && q.top >= t && q.bottom <= b && !isBackdrop(el);
        })
        .map((el) => el.getAttribute('data-piece') ?? '');
      setSelected([...new Set([...d.ids, ...inside])]);
      return;
    }
    if (!d.moved) return;
    restore(d.parts);
    setShift(null);
    let dx = ev.clientX - d.x0;
    let dy = ev.clientY - d.y0;
    if (ev.shiftKey) {
      if (Math.abs(dx) >= Math.abs(dy)) dy = 0;
      else dx = 0;
    }
    if (!scale || !(scale.x > 0 && scale.y > 0)) return;
    const refs = refsOf(describeDrawingPieces(layout, panel, ws, d.ids));
    if (refs.length === 0) return;
    onEdits(moveDrawingPieces(edits, refs, dx / pxPerMm / scale.x, dy / pxPerMm / scale.y), `Moved ${named(refs.length)} of the drawing`);
  };

  const onPointerCancel = () => {
    const d = drag.current;
    drag.current = null;
    if (d) restore(d.parts);
    setShift(null);
    setMarquee(null);
  };

  // A piece left mid-drag (the page was drawn again, or this layer went away) gets its place back.
  useEffect(
    () => () => {
      if (drag.current) restore(drag.current.parts);
    },
    [],
  );

  // ---- Keys ----------------------------------------------------------------------------------

  const keys = useRef({ infos, edits, scale, selected, onEdits, onClose });
  keys.current = { infos, edits, scale, selected, onEdits, onClose };
  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      const k = keys.current;
      const stop = () => {
        ev.preventDefault();
        ev.stopPropagation();
        ev.stopImmediatePropagation();
      };
      if (typing(ev.target)) {
        if (ev.key === 'Escape') {
          stop();
          (ev.target as HTMLElement).blur();
        }
        return;
      }
      if (ev.key === 'Escape') {
        stop();
        if (k.selected.length > 0) setSelected([]);
        else k.onClose();
        return;
      }
      if ((ev.key === 'a' || ev.key === 'A') && (ev.ctrlKey || ev.metaKey)) {
        stop();
        setSelected(
          piecesOn(host)
            .filter((el) => !isBackdropRef.current(el))
            .map((el) => el.getAttribute('data-piece') ?? ''),
        );
        return;
      }
      if (k.infos.length === 0) return;
      const refs = k.infos.map((i) => ({ piece: i.piece, was: i.was }));
      if (ev.key === 'Delete' || ev.key === 'Backspace') {
        stop();
        k.onEdits(changeDrawingPieces(k.edits, refs, { hidden: true }), `Took ${refs.length === 1 ? '1 piece' : `${refs.length} pieces`} out of the drawing`);
        setSelected([]);
        return;
      }
      const step = ev.shiftKey ? 1 : 0.1;
      const by: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
      const move = by[ev.key];
      if (move && k.scale && k.scale.x > 0 && k.scale.y > 0) {
        stop();
        // Steps of a tenth of a millimetre on the page (a millimetre with Shift), joined into one undo step.
        k.onEdits(moveDrawingPieces(k.edits, refs, move[0] / k.scale.x, move[1] / k.scale.y));
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [host]);
  const isBackdropRef = useRef(isBackdrop);
  isBackdropRef.current = isBackdrop;

  // ---- The bar -------------------------------------------------------------------------------

  const texts = infos.filter((i) => i.type === 'text');
  const shapes = infos.filter((i) => i.type === 'path');
  const lined = shapes.filter((i) => i.stroke !== 'none' && i.strokeWidthPt !== undefined);
  const refs = refsOf(infos);

  const each = (list: readonly DrawingPieceInfo[], change: (i: DrawingPieceInfo) => Parameters<typeof changeDrawingPieces>[2], summary?: string) => {
    let next = edits ?? [];
    for (const i of list) next = changeDrawingPieces(next, [{ piece: i.piece, was: i.was }], change(i));
    onEdits(next, summary);
  };

  const size = shared(texts, (i) => (i.fontSizePt === undefined ? undefined : upTo3(i.fontSizePt)));
  const thickness = shared(lined, (i) => (i.strokeWidthPt === undefined ? undefined : upTo3(i.strokeWidthPt)));
  const bold = texts.length > 0 && texts.every((i) => i.bold);
  const italic = texts.length > 0 && texts.every((i) => i.italic);
  const dash = shared(lined, (i) => i.dash);
  const anyChanged = infos.some((i) => i.changed);

  // Above the panel when there is room, else under it.
  const barRef = useRef<HTMLDivElement>(null);
  const [barH, setBarH] = useState(40);
  useLayoutEffect(() => {
    const h = barRef.current?.offsetHeight ?? 40;
    setBarH((cur) => (Math.abs(cur - h) < 1 ? cur : h));
  });
  const barAbove = frame.y - barH - 8 >= -60;
  const barTop = barAbove ? frame.y - barH - 8 : frame.y + frame.h + 8;
  const barLeft = Math.max(0, Math.min(frame.x, Math.max(0, page.w - 380)));

  const shifted = (b: Box): Box => (shift ? { ...b, x: b.x + shift.dx, y: b.y + shift.dy } : b);
  const style = (b: Box) => ({ left: b.x - 2, top: b.y - 2, width: b.w + 4, height: b.h + 4 });

  return (
    <div
      ref={layer}
      className="dp-layer"
      data-testid="drawing-piece-layer"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerCancel}
      onPointerLeave={() => setHover(null)}
      onDoubleClick={(ev) => ev.stopPropagation()}
    >
      {/* The rest of the page is veiled: only this drawing is being worked on. */}
      <div className="dp-veil" style={{ left: 0, top: 0, right: 0, height: Math.max(0, frame.y) }} />
      <div className="dp-veil" style={{ left: 0, top: frame.y + frame.h, right: 0, bottom: 0 }} />
      <div className="dp-veil" style={{ left: 0, top: frame.y, width: Math.max(0, frame.x), height: frame.h }} />
      <div className="dp-veil" style={{ left: frame.x + frame.w, top: frame.y, right: 0, height: frame.h }} />
      <div className="dp-frame" style={{ left: frame.x, top: frame.y, width: frame.w, height: frame.h }} />

      {hover && !selected.includes(hover) && boxes.get(hover) && !drag.current && <div className="dp-box hover" style={style(boxes.get(hover)!)} />}
      {selected.map((id) => {
        const b = boxes.get(id);
        return b ? <div key={id} className="dp-box" data-testid={`drawing-piece-box-${id}`} style={style(shifted(b))} /> : null;
      })}
      {marquee && <div className="dp-marquee" style={{ left: marquee.x, top: marquee.y, width: marquee.w, height: marquee.h }} />}

      <div
        ref={barRef}
        className="dp-bar"
        data-testid="drawing-piece-bar"
        role="toolbar"
        aria-label="Pieces of the drawing"
        style={{ left: barLeft, top: barTop }}
        onPointerDown={(ev) => ev.stopPropagation()}
      >
        {infos.length === 0 ? (
          <span className="dp-hint" data-testid="drawing-piece-hint">
            Click a text, line or shape. Shift-click adds one; drag a box to pick several.
          </span>
        ) : (
          <>
            <span className="dp-count" data-testid="drawing-piece-count">
              {named(infos.length)}
            </span>
            {texts.length === 1 && infos.length === 1 && (
              <span className="dp-field wide">
                <TextInput
                  value={texts[0].text ?? ''}
                  ariaLabel="Wording of the text"
                  testId="drawing-piece-text"
                  drawn={false}
                  onCommit={(v) => {
                    if (v.trim() === '') return;
                    onEdits(changeDrawingPieces(edits, refs, { text: v }), 'Reworded a text of the drawing');
                  }}
                />
              </span>
            )}
            {texts.length > 0 && (
              <>
                <label className="dp-field">
                  <span>Size</span>
                  <NumberInput
                    value={size ?? undefined}
                    min={2}
                    max={96}
                    step={0.5}
                    compact
                    ariaLabel="Text size in points"
                    testId="drawing-piece-size"
                    onCommit={(v) => v && each(texts, (i) => ({ fontSize: v / i.ptPerUnit }), `Set ${named(texts.length)} of text to ${v} pt`)}
                  />
                  <span>pt</span>
                </label>
                <button
                  type="button"
                  className={`dp-toggle${bold ? ' on' : ''}`}
                  aria-pressed={bold}
                  aria-label="Bold"
                  title="Bold"
                  data-testid="drawing-piece-bold"
                  onClick={() => onEdits(changeDrawingPieces(edits, refsOf(texts), { bold: !bold }), bold ? 'Made text of the drawing regular' : 'Made text of the drawing bold')}
                >
                  <b>B</b>
                </button>
                <button
                  type="button"
                  className={`dp-toggle${italic ? ' on' : ''}`}
                  aria-pressed={italic}
                  aria-label="Italic"
                  title="Italic"
                  data-testid="drawing-piece-italic"
                  onClick={() => onEdits(changeDrawingPieces(edits, refsOf(texts), { italic: !italic }), italic ? 'Made text of the drawing upright' : 'Made text of the drawing italic')}
                >
                  <i>I</i>
                </button>
                <ColorField
                  label="Text"
                  value={shared(texts, (i) => i.fill)}
                  testId="drawing-piece-text-color"
                  onPick={(c, live) => onEdits(changeDrawingPieces(edits, refsOf(texts), { fill: c }), live ? undefined : 'Colored text of the drawing')}
                />
              </>
            )}
            {shapes.length > 0 && (
              <>
                <ColorField
                  label="Line"
                  value={shared(shapes, (i) => i.stroke)}
                  testId="drawing-piece-line-color"
                  allowNone
                  onPick={(c, live) =>
                    each(
                      shapes,
                      // A shape without an outline gets a thin one with its color.
                      (i) => (c !== 'none' && i.strokeWidthPt === undefined ? { stroke: c, strokeWidth: 0.5 / i.ptPerUnit } : { stroke: c }),
                      live ? undefined : c === 'none' ? 'Took the line off pieces of the drawing' : 'Colored lines of the drawing',
                    )
                  }
                />
                {lined.length > 0 && (
                  <>
                    <label className="dp-field">
                      <NumberInput
                        value={thickness ?? undefined}
                        min={0.05}
                        max={24}
                        step={0.25}
                        compact
                        ariaLabel="Line thickness in points"
                        testId="drawing-piece-thickness"
                        onCommit={(v) => v && each(lined, (i) => ({ strokeWidth: v / i.ptPerUnit }), `Set ${named(lined.length)} to a ${v} pt line`)}
                      />
                      <span>pt</span>
                    </label>
                    <span className="dp-seg" role="radiogroup" aria-label="Line style">
                      {DASHES.map((o) => (
                        <button
                          key={o.id}
                          type="button"
                          role="radio"
                          aria-checked={dash === o.id}
                          className={dash === o.id ? 'on' : ''}
                          data-testid={`drawing-piece-dash-${o.id}`}
                          onClick={() => onEdits(changeDrawingPieces(edits, refsOf(lined), { dash: o.id }), `Made lines of the drawing ${o.label.toLowerCase()}`)}
                        >
                          {o.label}
                        </button>
                      ))}
                    </span>
                  </>
                )}
                <ColorField
                  label="Fill"
                  value={shared(shapes, (i) => i.fill)}
                  testId="drawing-piece-fill"
                  allowNone
                  onPick={(c, live) =>
                    onEdits(changeDrawingPieces(edits, refsOf(shapes), { fill: c }), live ? undefined : c === 'none' ? 'Took the fill off pieces of the drawing' : 'Filled pieces of the drawing')
                  }
                />
              </>
            )}
            <button
              type="button"
              className="sc-btn sc-btn-sm"
              data-testid="drawing-piece-delete"
              title="Take out of the drawing (Delete)"
              onClick={() => {
                onEdits(changeDrawingPieces(edits, refs, { hidden: true }), `Took ${named(refs.length)} out of the drawing`);
                setSelected([]);
              }}
            >
              Delete
            </button>
            {anyChanged && (
              <button
                type="button"
                className="sc-btn sc-btn-sm"
                data-testid="drawing-piece-reset"
                title="As the drawing's file has it"
                onClick={() => onEdits(resetDrawingPieces(edits, refs), `Put ${named(refs.length)} of the drawing back as it was`)}
              >
                Reset
              </button>
            )}
          </>
        )}
        <button type="button" className="sc-btn sc-btn-sm dp-done" data-testid="drawing-piece-done" title="Back to the figure (Esc)" onClick={onClose}>
          Done
        </button>
      </div>
    </div>
  );
}
