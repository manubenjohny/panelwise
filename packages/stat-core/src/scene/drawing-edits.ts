/**
 * Changes made on the figure page to single pieces of an imported drawing: a text's wording,
 * size, font and colour; a line's colour, thickness and dashes; a shape's fill; a piece moved
 * or taken out.
 *
 * The drawing itself is never changed. A panel carries a list of edits
 * (`DiagramPanelContent.edits`) and they are worked in each time the drawing is drawn or
 * exported, so taking the list away gives the original back.
 *
 * A piece is named by its place in the drawing, counted from 0 at each level of its groups
 * ("4.0.12"). An edit also remembers what the piece was, so a drawing sent again with other
 * pieces is left alone instead of being changed in the wrong place.
 *
 * The edits are worked in at two moments. What a piece says and looks like, and whether it is
 * there, go in before the drawing is fitted to its panel (the fit reads the text). Moves go in
 * after, so a moved piece follows the pointer exactly and a move never changes how the rest
 * of the drawing is fitted.
 *
 * Pure TypeScript, no DOM.
 */
import type { DrawingPieceEdit } from '../schema/types.js';
import { IDENTITY_MATRIX, invertMatrix2D, multiplyMatrix2D, type Matrix2D, type VectorDrawing, type VectorItem, type VectorPaint } from './vector.js';

/** A piece and what it was when it was picked (see `pieceFingerprint`). */
export interface DrawingPieceRef {
  piece: string;
  was?: string;
}

/** What an edit can change about a piece. */
export type DrawingPieceChange = Partial<Omit<DrawingPieceEdit, 'piece' | 'was'>>;

const HEX = /^#[0-9a-fA-F]{6}$/;

/** Write each piece's name on it. Done once, when a drawing is read. */
export function tagDrawingPieces(drawing: VectorDrawing): void {
  const walk = (items: VectorItem[], prefix: string, depth: number) => {
    if (depth > 300) return;
    items.forEach((item, i) => {
      const id = prefix ? `${prefix}.${i}` : String(i);
      item.piece = id;
      if (item.type === 'group') walk(item.items, id, depth + 1);
    });
  };
  walk(drawing.items, '', 0);
}

/**
 * What a piece is, shortly: enough to tell that a drawing sent again has something else in
 * this place. A text by its words, a line or shape by how it is built, a picture by its size.
 */
export function pieceFingerprint(item: VectorItem): string {
  switch (item.type) {
    case 'text':
      return `t:${item.text}`;
    case 'path':
      return `p:${item.commands.length}`;
    case 'image':
      return `i:${item.pixelWidth}x${item.pixelHeight}`;
    default:
      return `g:${item.items.length}`;
  }
}

const solid = (color: string): VectorPaint => ({ type: 'solid', color: color.toLowerCase() });

/** Does this edit say anything besides where the piece was moved to? */
function changesLook(e: DrawingPieceEdit): boolean {
  return (
    e.hidden === true ||
    e.text !== undefined ||
    e.fontSize !== undefined ||
    e.fontFamily !== undefined ||
    e.bold !== undefined ||
    e.italic !== undefined ||
    e.fill !== undefined ||
    e.stroke !== undefined ||
    e.strokeWidth !== undefined ||
    e.dash !== undefined
  );
}

const moves = (e: DrawingPieceEdit) => (Number.isFinite(e.dx) && e.dx !== 0) || (Number.isFinite(e.dy) && e.dy !== 0);

/** Every piece on the way to the given ones (their groups), and the pieces themselves. */
function onTheWay(pieces: Iterable<string>): Set<string> {
  const out = new Set<string>();
  for (const p of pieces) {
    for (let i = p.indexOf('.'); i >= 0; i = p.indexOf('.', i + 1)) out.add(p.slice(0, i));
    out.add(p);
  }
  return out;
}

/** The piece with this name, and everything its groups do to it (their transforms, outermost first). */
export function findDrawingPiece(drawing: VectorDrawing, piece: string): { item: VectorItem; within: Matrix2D } | null {
  let items: readonly VectorItem[] = drawing.items;
  let within: Matrix2D = IDENTITY_MATRIX;
  const way = onTheWay([piece]);
  for (let depth = 0; depth < 300; depth++) {
    const item = items.find((it) => it.piece !== undefined && way.has(it.piece));
    if (!item) return null;
    if (item.piece === piece) return { item, within };
    if (item.type !== 'group') return null;
    if (item.transform) within = multiplyMatrix2D(within, item.transform);
    items = item.items;
  }
  return null;
}

/** The edits that still fit the drawing they were made on: the piece is there and is what it was. */
export function fittingDrawingEdits(drawing: VectorDrawing, edits: readonly DrawingPieceEdit[] | undefined): DrawingPieceEdit[] {
  if (!edits?.length) return [];
  let known = fitting.get(drawing);
  if (!known) fitting.set(drawing, (known = new WeakMap()));
  let out = known.get(edits);
  if (!out) {
    out = edits.filter((e) => {
      const found = findDrawingPiece(drawing, e.piece);
      return found !== null && found.item.type !== 'group' && (e.was === undefined || e.was === pieceFingerprint(found.item));
    });
    known.set(edits, out);
  }
  return out;
}
const fitting = new WeakMap<VectorDrawing, WeakMap<readonly DrawingPieceEdit[], DrawingPieceEdit[]>>();

/** How many of a panel's edits no longer fit its drawing (it was sent again with other pieces). */
export function staleDrawingEdits(drawing: VectorDrawing, edits: readonly DrawingPieceEdit[] | undefined): number {
  return (edits?.length ?? 0) - fittingDrawingEdits(drawing, edits).length;
}

function dashesFor(dash: 'solid' | 'dashed' | 'dotted', width: number): number[] | undefined {
  if (dash === 'dashed') return [4 * width, 2.5 * width];
  if (dash === 'dotted') return [width, 1.6 * width];
  return undefined;
}

/** How a line is dashed, in the three kinds the figure page offers ('other' for the file's own pattern). */
export function dashKind(dash: readonly number[] | undefined, width: number): 'solid' | 'dashed' | 'dotted' | 'other' {
  if (!dash?.length || !dash.some((d) => d > 0)) return 'solid';
  const near = (a: readonly number[] | undefined) => a !== undefined && a.length === dash.length && a.every((v, i) => Math.abs(v - dash[i]) <= 0.02 * Math.max(v, width, 1e-9));
  if (near(dashesFor('dashed', width))) return 'dashed';
  if (near(dashesFor('dotted', width))) return 'dotted';
  return 'other';
}

/** One piece with its edit worked in; null when it is taken out. */
function edited(item: VectorItem, e: DrawingPieceEdit): VectorItem | null {
  if (e.hidden) return null;
  if (item.type === 'text') {
    if (e.text !== undefined && e.text.trim() === '') return null;
    const next = { ...item };
    if (e.text !== undefined) next.text = e.text;
    if (e.fontSize !== undefined && e.fontSize > 0 && Number.isFinite(e.fontSize)) next.fontSize = e.fontSize;
    if (e.fontFamily) next.fontFamily = e.fontFamily;
    if (e.bold !== undefined) next.fontWeight = e.bold ? 'bold' : 'normal';
    if (e.italic !== undefined) next.fontStyle = e.italic ? 'italic' : 'normal';
    if (e.fill !== undefined && HEX.test(e.fill)) next.fill = solid(e.fill);
    return next;
  }
  if (item.type === 'path') {
    const next = { ...item };
    if (e.fill === 'none') next.fill = null;
    else if (e.fill !== undefined && HEX.test(e.fill)) next.fill = solid(e.fill);
    if (e.stroke === 'none') next.stroke = null;
    else {
      const width = e.strokeWidth !== undefined && e.strokeWidth > 0 && Number.isFinite(e.strokeWidth) ? e.strokeWidth : undefined;
      const paint = e.stroke !== undefined && HEX.test(e.stroke) ? solid(e.stroke) : undefined;
      // A shape without an outline gets one only when the edit says how thick it is.
      const stroke = item.stroke ?? (paint && width ? { paint, width } : null);
      if (stroke && (paint || width || e.dash)) {
        const was = stroke.width;
        const now = width ?? was;
        const kept = stroke.dash && now !== was && was > 0 ? stroke.dash.map((d) => (d * now) / was) : stroke.dash;
        const dash = e.dash ? dashesFor(e.dash, now) : kept;
        const { dash: _d, dashOffset, ...rest } = stroke;
        void _d;
        next.stroke = { ...rest, ...(paint ? { paint } : {}), width: now, ...(dash ? { dash } : {}), ...(dash && dashOffset && !e.dash ? { dashOffset } : {}) };
      }
    }
    return next.fill || (next.stroke && next.stroke.width > 0) ? next : null;
  }
  return item;
}

/** A drawing with new items on the way to the changed pieces; every other item is the same object. */
function rebuilt(drawing: VectorDrawing, way: ReadonlySet<string>, change: (item: VectorItem, within: Matrix2D) => VectorItem | null): VectorDrawing {
  const walk = (items: readonly VectorItem[], within: Matrix2D, depth: number): VectorItem[] => {
    let out: VectorItem[] | null = null;
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      let next: VectorItem | null = item;
      if (item.piece !== undefined && way.has(item.piece) && depth < 300) {
        if (item.type === 'group') {
          const inner = walk(item.items, item.transform ? multiplyMatrix2D(within, item.transform) : within, depth + 1);
          if (inner !== item.items) next = { ...item, items: inner };
        } else next = change(item, within);
      }
      if (next !== item && !out) out = items.slice(0, i);
      if (out && next) out.push(next);
    }
    return out ?? (items as VectorItem[]);
  };
  const items = walk(drawing.items, IDENTITY_MATRIX, 0);
  return items === drawing.items ? drawing : { ...drawing, items };
}

const looks = new WeakMap<VectorDrawing, Map<string, VectorDrawing>>();

/**
 * The drawing with its edits worked in, all but the moves (see `drawingWithMoves`). The same
 * edits give the same object back, so what is worked out from a drawing is worked out once;
 * a piece being dragged does not change it.
 */
export function drawingWithEdits(drawing: VectorDrawing, edits: readonly DrawingPieceEdit[] | undefined): VectorDrawing {
  const fit = fittingDrawingEdits(drawing, edits).filter(changesLook);
  if (fit.length === 0) return drawing;
  const key = JSON.stringify(fit.map(({ dx: _x, dy: _y, ...rest }) => rest));
  let known = looks.get(drawing);
  if (!known) looks.set(drawing, (known = new Map()));
  let out = known.get(key);
  if (!out) {
    const byPiece = new Map(fit.map((e) => [e.piece, e]));
    out = rebuilt(drawing, onTheWay(byPiece.keys()), (item) => {
      const e = item.piece === undefined ? undefined : byPiece.get(item.piece);
      return e ? edited(item, e) : item;
    });
    if (known.size > 5) known.clear();
    known.set(key, out);
  }
  return out;
}

/**
 * The moves of a drawing's edits, worked into the drawing as it is drawn. `perUnit` is the
 * size of one unit of an edit's `dx` / `dy` in the drawing given here: 1 for a drawing in its
 * own units, the size of its text for one that was fitted to a panel keeping its sizes.
 * A piece whose font was set keeps it (the panel may write all text in the figure's font).
 */
export function drawingWithMoves(shown: VectorDrawing, edits: readonly DrawingPieceEdit[], perUnit = 1): VectorDrawing {
  const byPiece = new Map<string, DrawingPieceEdit>();
  for (const e of edits) if (!e.hidden && (moves(e) || e.fontFamily)) byPiece.set(e.piece, e);
  if (byPiece.size === 0) return shown;
  return rebuilt(shown, onTheWay(byPiece.keys()), (item, within) => {
    const e = item.piece === undefined ? undefined : byPiece.get(item.piece);
    if (!e) return item;
    let next = item;
    if (e.fontFamily && next.type === 'text' && next.fontFamily !== e.fontFamily) next = { ...next, fontFamily: e.fontFamily };
    if (moves(e)) {
      const back = invertMatrix2D(within);
      if (back) {
        const by: Matrix2D = [1, 0, 0, 1, (e.dx ?? 0) * perUnit, (e.dy ?? 0) * perUnit];
        const transform = multiplyMatrix2D(multiplyMatrix2D(back, multiplyMatrix2D(by, within)), next.transform ?? IDENTITY_MATRIX);
        next = { ...next, transform };
      }
    }
    return next;
  });
}

// ---------------------------------------------------------------------------
// Making and changing the list
// ---------------------------------------------------------------------------

function tidy(e: DrawingPieceEdit): DrawingPieceEdit | null {
  const out: DrawingPieceEdit = { piece: e.piece, ...(e.was !== undefined ? { was: e.was } : {}) };
  const rest = e as unknown as Record<string, unknown>;
  const into = out as unknown as Record<string, unknown>;
  let any = false;
  for (const k of ['hidden', 'dx', 'dy', 'text', 'fontSize', 'fontFamily', 'bold', 'italic', 'fill', 'stroke', 'strokeWidth', 'dash'] as const) {
    const v = rest[k];
    if (v === undefined || v === null) continue;
    if (k === 'hidden' && v !== true) continue;
    if ((k === 'dx' || k === 'dy') && !(typeof v === 'number' && Number.isFinite(v) && Math.abs(v) > 1e-9)) continue;
    into[k] = v;
    any = true;
  }
  return any ? out : null;
}

/**
 * The list with a change made to some pieces. A value of `undefined` in `change` takes that
 * part of their edits away again. Pieces without an edit get one.
 */
export function changeDrawingPieces(
  edits: readonly DrawingPieceEdit[] | undefined,
  pieces: readonly DrawingPieceRef[],
  change: DrawingPieceChange,
): DrawingPieceEdit[] {
  const out = [...(edits ?? [])];
  for (const ref of pieces) {
    const i = out.findIndex((e) => e.piece === ref.piece);
    const base: DrawingPieceEdit = i >= 0 ? out[i] : { piece: ref.piece, ...(ref.was !== undefined ? { was: ref.was } : {}) };
    const next = tidy({ ...base, ...change, piece: base.piece, ...(base.was !== undefined ? { was: base.was } : {}) } as DrawingPieceEdit);
    if (i >= 0) {
      if (next) out[i] = next;
      else out.splice(i, 1);
    } else if (next) out.push(next);
  }
  return out;
}

/** The list with some pieces moved further by `dx`, `dy` (the drawing's units). */
export function moveDrawingPieces(edits: readonly DrawingPieceEdit[] | undefined, pieces: readonly DrawingPieceRef[], dx: number, dy: number): DrawingPieceEdit[] {
  let out = [...(edits ?? [])];
  for (const ref of pieces) {
    const was = out.find((e) => e.piece === ref.piece);
    out = changeDrawingPieces(out, [ref], { dx: (was?.dx ?? 0) + dx, dy: (was?.dy ?? 0) + dy });
  }
  return out;
}

/** The list without the edits of some pieces: they are as the file has them again. */
export function resetDrawingPieces(edits: readonly DrawingPieceEdit[] | undefined, pieces: readonly DrawingPieceRef[]): DrawingPieceEdit[] {
  const gone = new Set(pieces.map((p) => p.piece));
  return (edits ?? []).filter((e) => !gone.has(e.piece));
}
