/**
 * Spliced pictures and linear levels.
 *
 * A picture panel shows one or more pieces side by side, left to right. Every piece is drawn at
 * the same pixel scale, so no piece is ever resized to match another; pieces of different
 * heights are aligned at the top. A thin line marks each cut. Each piece has its own crop and its
 * own linear levels (brightness / contrast applied evenly to the whole piece).
 *
 * Label positions (`u`, `v`) are fractions of the whole picture (all pieces, uncropped when there
 * is only one). When pieces are added, cropped, reordered or removed, `setPicturePieces` moves
 * every label so it stays on the same band of the same piece.
 */
import type {
  ImageAnnotation,
  ImagePanelContent,
  ImageZoomInset,
  ImagePiece,
  PanelImageCrop,
  PictureLevels,
  SigCurveWorkspace,
} from '../schema/types.js';

/** Id of the piece a picture that is not spliced stands for. */
export const MAIN_PICTURE_PIECE = 'main';

export const DEFAULT_SPLICE_LINE_COLOR = '#808080';
export const DEFAULT_SPLICE_LINE_WIDTH_PT = 0.3;

export type PictureAssetSize = (assetId: string) => { widthPx: number; heightPx: number } | null;

/** Pixel sizes of the workspace's loaded pictures. */
export function workspaceAssetSize(ws: Pick<SigCurveWorkspace, 'assets'>): PictureAssetSize {
  return (id) => {
    const a = ws.assets?.find((x) => x.id === id);
    return a && a.widthPx && a.heightPx && a.widthPx > 0 && a.heightPx > 0 ? { widthPx: a.widthPx, heightPx: a.heightPx } : null;
  };
}

export function isSplicedPicture(content: Pick<ImagePanelContent, 'pieces'>): boolean {
  return (content.pieces?.length ?? 0) > 1;
}

/**
 * The pieces of a picture, left to right. A picture that is not spliced is one piece holding its
 * file, its crop and its levels.
 */
export function picturePieces(content: ImagePanelContent, singleId: string = MAIN_PICTURE_PIECE): ImagePiece[] {
  if (isSplicedPicture(content)) return content.pieces!;
  const only = content.pieces?.[0];
  return [
    {
      id: only?.id ?? singleId,
      assetId: content.assetId,
      ...(content.crop ? { crop: content.crop } : {}),
      ...(content.levels ? { levels: content.levels } : {}),
    },
  ];
}

/** One piece placed in the whole picture. */
export interface PicturePart {
  piece: ImagePiece;
  /** Part of the piece's file shown, in its pixels. */
  sx: number;
  sy: number;
  sw: number;
  sh: number;
  /** Left edge in the whole picture, in pixels. Every piece starts at the top. */
  ox: number;
  assetW: number;
  assetH: number;
}

export interface PictureComposite {
  /** Size of the whole picture in pixels (before the panel's own crop). */
  widthPx: number;
  heightPx: number;
  parts: PicturePart[];
  spliced: boolean;
}

function cropBounds(crop: PanelImageCrop | undefined): { l: number; t: number; r: number; b: number } {
  const l = Math.max(0, Math.min(0.95, crop?.left ?? 0));
  const t = Math.max(0, Math.min(0.95, crop?.top ?? 0));
  const r = Math.max(0, Math.min(0.95 - l, crop?.right ?? 0));
  const b = Math.max(0, Math.min(0.95 - t, crop?.bottom ?? 0));
  return { l, t, r, b };
}

/**
 * Lay the pieces out. A picture that is not spliced is its whole file (its crop is applied
 * later, by the panel fit); spliced pieces are cropped here and set side by side. Null when a
 * file is missing or its size is unknown.
 */
export function pictureComposite(
  content: ImagePanelContent,
  sizeOf: PictureAssetSize,
  singleId: string = MAIN_PICTURE_PIECE,
): PictureComposite | null {
  const spliced = isSplicedPicture(content);
  const pieces = picturePieces(content, singleId);
  const parts: PicturePart[] = [];
  let ox = 0;
  let h = 0;
  for (const piece of pieces) {
    const size = sizeOf(piece.assetId);
    if (!size) return null;
    const c = spliced ? cropBounds(piece.crop) : { l: 0, t: 0, r: 0, b: 0 };
    const sw = size.widthPx * (1 - c.l - c.r);
    const sh = size.heightPx * (1 - c.t - c.b);
    if (!(sw > 0 && sh > 0)) return null;
    parts.push({ piece, sx: size.widthPx * c.l, sy: size.heightPx * c.t, sw, sh, ox, assetW: size.widthPx, assetH: size.heightPx });
    ox += sw;
    h = Math.max(h, sh);
  }
  return { widthPx: ox, heightPx: h, parts, spliced };
}

// ---------------------------------------------------------------------------
// Linear levels
// ---------------------------------------------------------------------------

/** `out = slope · in + intercept` (levels 0–1, clipped), or null when nothing changes. */
export function pictureLevelsLinear(levels: PictureLevels | undefined): { slope: number; intercept: number } | null {
  if (!levels) return null;
  const { black, white } = levels;
  if (!Number.isFinite(black) || !Number.isFinite(white) || !(white - black > 1e-6)) return null;
  let slope = 1 / (white - black);
  let intercept = -black / (white - black);
  if (levels.invert) {
    slope = -slope;
    intercept = 1 - intercept;
  }
  if (Math.abs(slope - 1) < 1e-9 && Math.abs(intercept) < 1e-9) return null;
  return { slope, intercept };
}

/** 8-bit lookup table for the levels (the same map for R, G and B), or null when nothing changes. */
export function pictureLevelsLut(levels: PictureLevels | undefined): Uint8Array | null {
  const lin = pictureLevelsLinear(levels);
  if (!lin) return null;
  const lut = new Uint8Array(256);
  for (let i = 0; i < 256; i++) {
    const v = lin.slope * (i / 255) + lin.intercept;
    lut[i] = Math.round(Math.max(0, Math.min(1, v)) * 255);
  }
  return lut;
}

/** Stable short key for caches. */
export function pictureLevelsKey(levels: PictureLevels | undefined): string {
  const lin = pictureLevelsLinear(levels);
  return lin ? `${lin.slope.toFixed(6)}:${lin.intercept.toFixed(6)}` : '';
}

/** Contrast runs from −1 (an eighth) through 0 (unchanged) to 1 (eight times). */
const CONTRAST_SPAN = 3;

/**
 * Levels from brightness and contrast sliders, both −1…1 (0 = unchanged). Brightness moves the
 * middle grey, contrast narrows or widens the range of input levels spread to black…white.
 * Undefined when the picture is left as it is.
 */
export function levelsFromBrightnessContrast(brightness: number, contrast: number, invert = false): PictureLevels | undefined {
  const b = Math.max(-1, Math.min(1, Number.isFinite(brightness) ? brightness : 0));
  const c = Math.max(-1, Math.min(1, Number.isFinite(contrast) ? contrast : 0));
  const centre = 0.5 - b / 2;
  const width = Math.pow(2, -CONTRAST_SPAN * c);
  const r = (v: number) => Math.round(v * 10000) / 10000;
  const black = r(centre - width / 2);
  const white = r(centre + width / 2);
  if (!invert && Math.abs(black) < 1e-4 && Math.abs(white - 1) < 1e-4) return undefined;
  return { black, white, ...(invert ? { invert: true } : {}) };
}

/** The brightness and contrast (−1…1) that give these levels. */
export function brightnessContrastOf(levels: PictureLevels | undefined): { brightness: number; contrast: number } {
  if (!levels || !(levels.white - levels.black > 1e-6)) return { brightness: 0, contrast: 0 };
  const centre = (levels.black + levels.white) / 2;
  const width = levels.white - levels.black;
  return { brightness: (0.5 - centre) * 2, contrast: -Math.log2(width) / CONTRAST_SPAN };
}

/** Plain-language summary, e.g. "black 12 · white 230 (of 255), inverted". */
export function describePictureLevels(levels: PictureLevels | undefined): string {
  if (!pictureLevelsLinear(levels) || !levels) return 'unchanged';
  const v = (x: number) => Math.round(x * 255);
  return `black ${v(levels.black)} · white ${v(levels.white)} (of 255)${levels.invert ? ', inverted' : ''}`;
}

// ---------------------------------------------------------------------------
// Changing the pieces
// ---------------------------------------------------------------------------

const COORD_MIN = -1;
const COORD_MAX = 2;
const round4 = (v: number) => Math.round(Math.max(COORD_MIN, Math.min(COORD_MAX, v)) * 10000) / 10000;

/** Where a point of the old whole picture lands in the new one (fractions), following its piece. */
function makePointMap(from: PictureComposite, to: PictureComposite) {
  const toById = new Map(to.parts.map((p) => [p.piece.id, p]));
  const partAt = (x: number): PicturePart => {
    for (const p of from.parts) if (x < p.ox + p.sw) return p;
    return from.parts[from.parts.length - 1];
  };
  return (u: number, v: number, forced?: PicturePart): { u: number; v: number } => {
    const x = u * from.widthPx;
    const y = v * from.heightPx;
    const part = forced ?? partAt(x);
    const target = toById.get(part.piece.id);
    if (!target) {
      return { u: round4(x / to.widthPx), v: round4(y / to.heightPx) };
    }
    const ax = part.sx + (x - part.ox);
    const ay = part.sy + y;
    return { u: round4((target.ox + ax - target.sx) / to.widthPx), v: round4((ay - target.sy) / to.heightPx) };
  };
}

/** Move labels so each stays on the same spot of the same piece after the pieces change. */
export function remapPictureAnnotations(
  annotations: ImageAnnotation[],
  from: PictureComposite,
  to: PictureComposite,
): ImageAnnotation[] {
  if (!annotations.length || !from.parts.length || !to.parts.length) return annotations;
  const map = makePointMap(from, to);
  const first = from.parts[0];
  const last = from.parts[from.parts.length - 1];
  return annotations.map((a): ImageAnnotation => {
    switch (a.kind) {
      case 'lanes': {
        const f = map(a.firstU, 0.5);
        const l = map(a.lastU, 0.5);
        return { ...a, firstU: f.u, lastU: l.u };
      }
      case 'markers': {
        const side = a.side === 'right' ? last : first;
        return { ...a, marks: a.marks.map((m) => ({ ...m, v: map(side === last ? 1 : 0, m.v, side).v })) };
      }
      case 'text': {
        if (a.outside) {
          const side = a.outside === 'right' ? last : first;
          return { ...a, v: map(side === last ? 1 : 0, a.v, side).v };
        }
        const p = map(a.u, a.v);
        return { ...a, u: p.u, v: p.v };
      }
      case 'arrow': {
        const p = map(a.u, a.v);
        return { ...a, u: p.u, v: p.v };
      }
      case 'box':
      case 'line': {
        const p0 = map(a.u0, a.v0);
        const p1 = map(a.u1, a.v1);
        return { ...a, u0: p0.u, v0: p0.v, u1: p1.u, v1: p1.v };
      }
    }
  });
}

/**
 * The picture with these pieces (left to right). One piece makes a plain picture again (its
 * crop and levels become the picture's). Labels follow their pieces. Unchanged when a file's
 * size is unknown (labels are then left where they are).
 */
export function setPicturePieces(content: ImagePanelContent, pieces: ImagePiece[], sizeOf: PictureAssetSize): ImagePanelContent {
  if (!pieces.length) return content;
  let next: ImagePanelContent;
  let singleId = MAIN_PICTURE_PIECE;
  if (pieces.length === 1) {
    const p = pieces[0];
    singleId = p.id;
    next = { ...content, assetId: p.assetId, crop: p.crop, levels: p.levels };
    delete next.pieces;
    if (!next.crop) delete next.crop;
    if (!next.levels) delete next.levels;
  } else {
    next = { ...content, assetId: pieces[0].assetId, pieces };
    // The crops now belong to the pieces.
    if (!isSplicedPicture(content)) delete next.crop;
    delete next.levels;
  }
  const fromId = isSplicedPicture(content) ? MAIN_PICTURE_PIECE : (picturePieces(content)[0]?.id ?? MAIN_PICTURE_PIECE);
  const from = pictureComposite(content, sizeOf, fromId);
  const to = pictureComposite(next, sizeOf, singleId);
  if (from && to && content.annotations?.length) {
    next = { ...next, annotations: remapPictureAnnotations(content.annotations, from, to) };
  }
  if (from && to && content.zooms?.length) {
    next = { ...next, zooms: remapZoomRegions(content.zooms, from, to) };
  }
  return next;
}

/** Move zoom regions so each stays on the same spot of the piece under its middle. */
export function remapZoomRegions(zooms: ImageZoomInset[], from: PictureComposite, to: PictureComposite): ImageZoomInset[] {
  if (!zooms.length || !from.parts.length || !to.parts.length) return zooms;
  const map = makePointMap(from, to);
  return zooms.map((z) => {
    const mid = (z.x + z.w / 2) * from.widthPx;
    const part = from.parts.find((p) => mid < p.ox + p.sw) ?? from.parts[from.parts.length - 1];
    const a = map(z.x, z.y, part);
    const b = map(z.x + z.w, z.y + z.h, part);
    return { ...z, x: a.u, y: a.v, w: round4(b.u - a.u), h: round4(b.v - a.v) };
  });
}

let pieceSeq = 0;
export function newPictureMarkId(prefix = 'pc'): string {
  pieceSeq += 1;
  return `${prefix}-${Date.now().toString(36)}${pieceSeq.toString(36)}${Math.random().toString(36).slice(2, 5)}`;
}

/** Add a picture to the right of the others, at the same pixel scale. */
export function splicePicture(content: ImagePanelContent, assetId: string, sizeOf: PictureAssetSize): ImagePanelContent {
  return setPicturePieces(content, [...picturePieces(content), { id: newPictureMarkId(), assetId }], sizeOf);
}
