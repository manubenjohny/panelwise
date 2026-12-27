/**
 * Zoom insets on pictures: a region of a picture shown enlarged elsewhere on it, with a thin
 * frame, the region outlined, and (optionally) two lines joining the region to its copy.
 *
 * The region is stored in fractions of the whole, uncropped picture (as labels are), so it stays
 * on the same cells when the panel is moved, resized or cropped. The enlarged copy is the same
 * embedded picture drawn again with a crop (`sourceRect`): no pixel is resampled or re-encoded,
 * so every export stays lossless, the picture's levels are applied the same way, and the copy
 * has the region's own proportions (it is never stretched).
 *
 * Pure TypeScript (zero DOM, zero Node builtins).
 */
import type { ImageZoomInset, PictureLevels, WorkspaceAsset } from '../schema/types.js';
import type { ImagePanelLayout } from './image-annotations.js';
import type { TypographySpec } from './layout.js';
import type { PictureRect } from './picture-fit.js';
import { assetDataUri } from './picture-uri.js';
import { pictureLevelsLinear, type PictureComposite } from './picture-pieces.js';
import { PT_TO_MM, type SceneNode } from './types.js';

export const ZOOM_DEFAULT_SIZE = 0.4;
export const ZOOM_DEFAULT_COLOR = '#FFFFFF';
export const ZOOM_DEFAULT_BORDER_PT = 0.75;
/** Smallest region (fraction of the picture each way). */
export const ZOOM_MIN_FRACTION = 0.005;

export type ZoomCorner = 'top_right' | 'top_left' | 'bottom_right' | 'bottom_left';

export const ZOOM_COLOURS: ReadonlyArray<{ id: string; label: string }> = [
  { id: '#FFFFFF', label: 'White' },
  { id: '#000000', label: 'Black' },
  { id: '#FFD400', label: 'Yellow' },
];

export interface ZoomConnector {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

export interface ZoomInsetGeometry {
  zoom: ImageZoomInset;
  /** Region in pixels of the whole picture, clipped to the part shown. */
  regionPx: PictureRect;
  /** Region outline on the panel (mm). */
  region: PictureRect;
  /** The enlarged copy (mm). */
  inset: PictureRect;
  /** Enlargement: size of the copy over the size of the region, on the page. */
  magnification: number;
  connectors: ZoomConnector[];
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const r4 = (v: number) => Math.round(v * 10000) / 10000;

/** Frame width in mm. */
export function zoomBorderMm(zoom: Pick<ImageZoomInset, 'borderPt'>): number {
  return Math.max(0, zoom.borderPt ?? ZOOM_DEFAULT_BORDER_PT) * PT_TO_MM;
}

/** The region kept inside the picture and at least `ZOOM_MIN_FRACTION` each way. */
export function normalizeZoomRegion<T extends Pick<ImageZoomInset, 'x' | 'y' | 'w' | 'h'>>(z: T): T {
  const w = clamp(Number.isFinite(z.w) ? z.w : ZOOM_MIN_FRACTION, ZOOM_MIN_FRACTION, 1);
  const h = clamp(Number.isFinite(z.h) ? z.h : ZOOM_MIN_FRACTION, ZOOM_MIN_FRACTION, 1);
  const x = clamp(Number.isFinite(z.x) ? z.x : 0, 0, 1 - w);
  const y = clamp(Number.isFinite(z.y) ? z.y : 0, 0, 1 - h);
  return { ...z, x: r4(x), y: r4(y), w: r4(w), h: r4(h) };
}

let zoomSeq = 0;
/** A new zoom inset of a region (fractions of the whole picture), in the top-right corner. */
export function newZoomInset(region: { x: number; y: number; w: number; h: number }, options: Partial<ImageZoomInset> = {}): ImageZoomInset {
  zoomSeq += 1;
  return normalizeZoomRegion({
    id: `zm-${Date.now().toString(36)}${zoomSeq.toString(36)}${Math.random().toString(36).slice(2, 5)}`,
    ...options,
    ...region,
  });
}

/**
 * The picture corner for a new zoom's enlarged copy: the one that covers the least of the zoomed
 * region, avoiding corners other zooms already use. Top right when several are equally clear.
 * Worked in fractions of the picture (the copy's height there is size × region h / region w).
 */
export function clearestZoomCorner(
  region: { x: number; y: number; w: number; h: number },
  others: ReadonlyArray<Pick<ImageZoomInset, 'placement'>> = [],
  size = ZOOM_DEFAULT_SIZE,
): ZoomCorner {
  const r = normalizeZoomRegion({ ...region });
  let w = clamp(size, 0.05, 1);
  let h = (w * r.h) / r.w;
  if (h > 1) {
    w /= h;
    h = 1;
  }
  const used = new Set(others.map((o) => o.placement ?? 'top_right'));
  const order: ZoomCorner[] = ['top_right', 'top_left', 'bottom_right', 'bottom_left'];
  let best: ZoomCorner = 'top_right';
  let bestScore = Infinity;
  for (const c of order) {
    const x = c.endsWith('right') ? 1 - w : 0;
    const y = c.startsWith('bottom') ? 1 - h : 0;
    const ox = Math.max(0, Math.min(x + w, r.x + r.w) - Math.max(x, r.x));
    const oy = Math.max(0, Math.min(y + h, r.y + r.h) - Math.max(y, r.y));
    const score = (ox * oy) / (r.w * r.h) + (used.has(c) ? 0.5 : 0);
    if (score < bestScore - 1e-9) {
      best = c;
      bestScore = score;
    }
  }
  return best;
}

/**
 * Two lines from the region to its enlarged copy that cross neither: between the facing corners
 * when the copy is beside, above or below the region, along the outside of the pair when it is
 * off to a diagonal. None when the two overlap.
 */
export function zoomConnectors(a: PictureRect, b: PictureRect): ZoomConnector[] {
  const eps = 1e-6;
  const right = b.x >= a.x + a.w - eps;
  const left = b.x + b.w <= a.x + eps;
  const below = b.y >= a.y + a.h - eps;
  const above = b.y + b.h <= a.y + eps;
  const corner = (r: PictureRect, cx: number, cy: number) => ({ x: r.x + cx * r.w, y: r.y + cy * r.h });
  type C = [number, number];
  let pairs: Array<[C, C]>;
  const side = right || left;
  const vert = above || below;
  if (side && !vert) {
    const ax = right ? 1 : 0;
    const bx = right ? 0 : 1;
    pairs = [
      [
        [ax, 0],
        [bx, 0],
      ],
      [
        [ax, 1],
        [bx, 1],
      ],
    ];
  } else if (vert && !side) {
    const ay = below ? 1 : 0;
    const by = below ? 0 : 1;
    pairs = [
      [
        [0, ay],
        [0, by],
      ],
      [
        [1, ay],
        [1, by],
      ],
    ];
  } else if (side && vert) {
    // Up-right or down-left: top-left and bottom-right corners; otherwise the other two.
    const diag = (right && above) || (left && below);
    pairs = diag
      ? [
          [
            [0, 0],
            [0, 0],
          ],
          [
            [1, 1],
            [1, 1],
          ],
        ]
      : [
          [
            [1, 0],
            [1, 0],
          ],
          [
            [0, 1],
            [0, 1],
          ],
        ];
  } else {
    return [];
  }
  return pairs
    .map(([p, q]) => {
      const s = corner(a, p[0], p[1]);
      const e = corner(b, q[0], q[1]);
      return { x1: s.x, y1: s.y, x2: e.x, y2: e.y };
    })
    .filter((c) => Math.hypot(c.x2 - c.x1, c.y2 - c.y1) > 0.05);
}

/**
 * Where a zoom inset goes on a picture laid out by `layoutImagePanel` (or one tile of a split
 * view). Null when the region lies outside the part of the picture shown, or there is no room.
 */
export function zoomInsetGeometry(zoom: ImageZoomInset, layout: Pick<ImagePanelLayout, 'dest' | 'source' | 'imageW' | 'imageH'>): ZoomInsetGeometry | null {
  const { dest, source, imageW, imageH } = layout;
  if (!(dest.w > 0 && dest.h > 0 && source.w > 0 && source.h > 0 && imageW > 0 && imageH > 0)) return null;
  const z = normalizeZoomRegion(zoom);
  // Region in picture pixels, clipped to what is shown (a crop may hide part of it).
  const x0 = Math.max(z.x * imageW, source.x);
  const y0 = Math.max(z.y * imageH, source.y);
  const x1 = Math.min((z.x + z.w) * imageW, source.x + source.w);
  const y1 = Math.min((z.y + z.h) * imageH, source.y + source.h);
  if (!(x1 - x0 >= 1 - 1e-9 && y1 - y0 >= 1 - 1e-9)) return null;
  const regionPx: PictureRect = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  // Pictures are fitted at one scale both ways.
  const kx = dest.w / source.w;
  const ky = dest.h / source.h;
  const region: PictureRect = { x: dest.x + (x0 - source.x) * kx, y: dest.y + (y0 - source.y) * ky, w: regionPx.w * kx, h: regionPx.h * ky };
  const border = zoomBorderMm(zoom);
  const margin = Math.min(1, Math.min(dest.w, dest.h) * 0.04) + border / 2;
  const maxW = dest.w - 2 * margin;
  const maxH = dest.h - 2 * margin;
  if (!(maxW > 0.5 && maxH > 0.5)) return null;
  // The copy keeps the region's proportions: one scale across and down.
  const aspect = region.h / region.w;
  let w = clamp(Number.isFinite(zoom.size) ? zoom.size! : ZOOM_DEFAULT_SIZE, 0.05, 1) * dest.w;
  w = Math.min(w, maxW);
  let h = w * aspect;
  if (h > maxH) {
    h = maxH;
    w = h / aspect;
  }
  if (!(w > 0.2 && h > 0.2)) return null;
  const place = zoom.placement ?? 'top_right';
  let x: number;
  let y: number;
  if (place === 'custom') {
    const cx = dest.x + clamp(Number.isFinite(zoom.cx) ? zoom.cx! : 0.75, 0, 1) * dest.w;
    const cy = dest.y + clamp(Number.isFinite(zoom.cy) ? zoom.cy! : 0.25, 0, 1) * dest.h;
    x = clamp(cx - w / 2, dest.x + border / 2, dest.x + dest.w - border / 2 - w);
    y = clamp(cy - h / 2, dest.y + border / 2, dest.y + dest.h - border / 2 - h);
  } else {
    x = place.endsWith('right') ? dest.x + dest.w - margin - w : dest.x + margin;
    y = place.startsWith('bottom') ? dest.y + dest.h - margin - h : dest.y + margin;
  }
  const inset: PictureRect = { x, y, w, h };
  return {
    zoom,
    regionPx,
    region,
    inset,
    magnification: w / region.w,
    connectors: zoom.connectors === false ? [] : zoomConnectors(region, inset),
  };
}

/** One picture file drawn in the whole picture (a spliced piece, or a split-view tile). */
export interface ZoomPicturePart {
  href: string;
  mimeType: 'image/png' | 'image/jpeg';
  pixelWidth: number;
  pixelHeight: number;
  assetId?: string;
  /** Left edge in the whole picture (pixels); every part starts at the top. */
  ox: number;
  /** Part of the file shown, in the whole picture's pixels. */
  sx: number;
  sy: number;
  sw: number;
  sh: number;
  /** File pixels per whole-picture pixel. Default 1. */
  scaleX?: number;
  scaleY?: number;
  levels?: PictureLevels;
}

/**
 * The parts of a (possibly spliced) picture, for its zoom insets: each piece's embedded file and
 * its levels (`withLevels` false for fluorescence merges, which use the channel ranges).
 */
export function zoomPartsFromComposite(
  composite: PictureComposite,
  assetOf: (id: string) => WorkspaceAsset | undefined,
  withLevels: boolean,
): ZoomPicturePart[] {
  const out: ZoomPicturePart[] = [];
  for (const part of composite.parts) {
    const a = assetOf(part.piece.assetId);
    if (!a?.data || !(a.mimeType === 'image/png' || a.mimeType === 'image/jpeg') || !(a.widthPx && a.heightPx)) continue;
    const levels = withLevels && pictureLevelsLinear(part.piece.levels) ? part.piece.levels : undefined;
    out.push({
      href: assetDataUri(a),
      mimeType: a.mimeType,
      pixelWidth: a.widthPx,
      pixelHeight: a.heightPx,
      assetId: a.id,
      ox: part.ox,
      sx: part.sx,
      sy: part.sy,
      sw: part.sw,
      sh: part.sh,
      ...(levels ? { levels } : {}),
    });
  }
  return out;
}

/**
 * Scene nodes of the zoom insets: `images` (the enlarged copies, drawn over the picture) and
 * `marks` (region outlines, connectors, frames and labels, drawn over everything else).
 */
export function drawZoomInsets(
  idPrefix: string,
  zooms: readonly ImageZoomInset[] | undefined,
  layout: Pick<ImagePanelLayout, 'dest' | 'source' | 'imageW' | 'imageH'>,
  parts: readonly ZoomPicturePart[],
  typo: Pick<TypographySpec, 'fontFamily' | 'tickLabelSizePt'>,
): { images: SceneNode[]; marks: SceneNode[] } {
  const images: SceneNode[] = [];
  const marks: SceneNode[] = [];
  for (const zoom of zooms ?? []) {
    const g = zoomInsetGeometry(zoom, layout);
    if (!g) continue;
    const id = `${idPrefix}-zoom-${zoom.id}`;
    const m = g.inset.w / g.regionPx.w;
    const rp = g.regionPx;
    parts.forEach((part, k) => {
      const x0 = Math.max(rp.x, part.ox);
      const x1 = Math.min(rp.x + rp.w, part.ox + part.sw);
      const y0 = Math.max(rp.y, 0);
      const y1 = Math.min(rp.y + rp.h, part.sh);
      if (!(x1 - x0 > 1e-6 && y1 - y0 > 1e-6)) return;
      const fx = part.scaleX ?? 1;
      const fy = part.scaleY ?? 1;
      images.push({
        kind: 'image',
        id: k === 0 ? id : `${id}-${k + 1}`,
        x: g.inset.x + (x0 - rp.x) * m,
        y: g.inset.y + (y0 - rp.y) * m,
        width: (x1 - x0) * m,
        height: (y1 - y0) * m,
        href: part.href,
        mimeType: part.mimeType,
        pixelWidth: part.pixelWidth,
        pixelHeight: part.pixelHeight,
        sourceRect: { x: (part.sx + (x0 - part.ox)) * fx, y: (part.sy + y0) * fy, width: (x1 - x0) * fx, height: (y1 - y0) * fy },
        ...(part.assetId ? { assetId: part.assetId } : {}),
        ...(part.levels ? { levels: part.levels } : {}),
        dataAttr: { role: 'image-zoom', zoom: zoom.id },
      });
    });
    const color = zoom.color ?? ZOOM_DEFAULT_COLOR;
    const width = zoomBorderMm(zoom);
    if (width > 0) {
      marks.push({
        kind: 'rect',
        id: `${id}-region`,
        x: g.region.x,
        y: g.region.y,
        width: g.region.w,
        height: g.region.h,
        fill: 'none',
        stroke: color,
        strokeWidth: width,
        dataAttr: { role: 'image-zoom-region', zoom: zoom.id },
      });
      g.connectors.forEach((c, i) =>
        marks.push({
          kind: 'line',
          id: `${id}-connector-${i + 1}`,
          ...c,
          stroke: color,
          strokeWidth: width * 0.75,
          strokeLinecap: 'butt',
          dataAttr: { role: 'image-zoom-connector', zoom: zoom.id },
        }),
      );
      marks.push({
        kind: 'rect',
        id: `${id}-frame`,
        x: g.inset.x,
        y: g.inset.y,
        width: g.inset.w,
        height: g.inset.h,
        fill: 'none',
        stroke: color,
        strokeWidth: width,
        dataAttr: { role: 'image-zoom-frame', zoom: zoom.id },
      });
    }
    const label = zoom.label?.trim();
    if (label) {
      const pt = typo.tickLabelSizePt;
      marks.push({
        kind: 'text',
        id: `${id}-label`,
        x: g.inset.x + 0.8 + width / 2,
        y: g.inset.y + 0.6 + width / 2 + pt * PT_TO_MM * 0.72,
        text: label,
        fontFamily: typo.fontFamily,
        fontSizePt: pt,
        fill: color,
        textAnchor: 'start',
        dataAttr: { role: 'image-zoom-label', zoom: zoom.id },
      });
    }
  }
  return { images, marks };
}

// ---------------------------------------------------------------------------
// Editing
// ---------------------------------------------------------------------------

/** Picture fractions per mm, across and down, for a laid-out picture. */
function uvPerMm(layout: Pick<ImagePanelLayout, 'dest' | 'source' | 'imageW' | 'imageH'>): { u: number; v: number } {
  return { u: layout.source.w / layout.dest.w / layout.imageW, v: layout.source.h / layout.dest.h / layout.imageH };
}

/** Which part of a zoom is dragged on the picture page. */
export type ZoomDragPart = 'region' | 'region-corner' | 'inset' | 'inset-corner';

/**
 * Corner of the enlarged copy that resizes it (0 left / top, 1 right / bottom): the one away
 * from the picture corner it sits in; bottom-right for a copy placed by hand.
 */
export function zoomInsetHandleCorner(zoom: Pick<ImageZoomInset, 'placement'>): { cx: 0 | 1; cy: 0 | 1 } {
  const place = zoom.placement ?? 'top_right';
  if (place === 'custom') return { cx: 1, cy: 1 };
  return { cx: place.endsWith('right') ? 0 : 1, cy: place.startsWith('bottom') ? 0 : 1 };
}

/**
 * The zoom after dragging one of its parts by (dx, dy) mm on a laid-out picture: the region is
 * moved or resized (bottom-right corner), the enlarged copy moved (it then stays where it was
 * put) or resized (its width; the height follows the region).
 */
export function dragZoomInset(
  zoom: ImageZoomInset,
  part: ZoomDragPart,
  layout: Pick<ImagePanelLayout, 'dest' | 'source' | 'imageW' | 'imageH'>,
  dx: number,
  dy: number,
): ImageZoomInset {
  const k = uvPerMm(layout);
  if (part === 'region') {
    return normalizeZoomRegion({ ...zoom, x: zoom.x + dx * k.u, y: zoom.y + dy * k.v });
  }
  if (part === 'region-corner') {
    return normalizeZoomRegion({ ...zoom, w: zoom.w + dx * k.u, h: zoom.h + dy * k.v });
  }
  const g = zoomInsetGeometry(zoom, layout);
  if (!g) return zoom;
  const d = layout.dest;
  if (part === 'inset') {
    const cx = (g.inset.x + g.inset.w / 2 + dx - d.x) / d.w;
    const cy = (g.inset.y + g.inset.h / 2 + dy - d.y) / d.h;
    return { ...zoom, placement: 'custom', cx: r4(clamp(cx, 0, 1)), cy: r4(clamp(cy, 0, 1)) };
  }
  // Corner of the copy: the larger of the two moves sets the width (the height follows).
  const hc = zoomInsetHandleCorner(zoom);
  const gx = (hc.cx === 1 ? 1 : -1) * dx;
  const gy = (hc.cy === 1 ? 1 : -1) * dy * (g.inset.w / g.inset.h);
  const grow = Math.abs(gx) >= Math.abs(gy) ? gx : gy;
  const size = clamp((g.inset.w + grow) / d.w, 0.05, 1);
  // A copy in a corner grows away from it; one placed by hand keeps its top-left corner.
  if ((zoom.placement ?? 'top_right') === 'custom') {
    const w = size * d.w;
    const h = w * (g.inset.h / g.inset.w);
    return { ...zoom, size: r4(size), cx: r4(clamp((g.inset.x + w / 2 - d.x) / d.w, 0, 1)), cy: r4(clamp((g.inset.y + h / 2 - d.y) / d.h, 0, 1)) };
  }
  return { ...zoom, size: r4(size) };
}

/** "×3.2" (on the page). */
export function describeZoomMagnification(g: Pick<ZoomInsetGeometry, 'magnification'> | null): string {
  if (!g || !Number.isFinite(g.magnification)) return '';
  const m = g.magnification;
  return `×${m >= 10 ? Math.round(m) : Number(m.toFixed(1))}`;
}
