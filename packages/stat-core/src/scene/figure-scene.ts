/**
 * Figure (LayoutSpec) → one SceneDocument: graph panels, image panels, text panels, vector
 * diagram panels and simple shapes, with optional axis alignment across graph panels.
 *
 * Axis alignment lines up plot areas, not panel boxes or text: graph panels whose left edges
 * match (a column) share the y-axis position, panels whose bottom edges match (a row) share
 * the x-axis position, and the opposite plot-area edges match too, so stacked graphs get equal
 * plot widths and side-by-side graphs equal plot heights. Panels in the same `plotSizeGroup`
 * get identical plot-area sizes.
 *
 * Pure TypeScript (zero DOM, zero Node builtins). Graph rendering is injected so this module
 * does not depend on the plot builders.
 */

import type { IllustrationPanelContent } from '../schema/illustration-types.js';
import type {
  DiagramPanelContent,
  ImagePanelContent,
  LayoutPanel,
  LayoutSpec,
  PanelImageCrop,
  MoleculePanelContent,
  PanelInset,
  PanelImageFit,
  PlotSpec,
  ShapePanelContent,
  SigCurveWorkspace,
  TextPanelContent,
  WorkspaceAsset,
} from '../schema/types.js';
import { DEFAULT_TYPOGRAPHY, estimateTextWidthMm, measuringIn, wrapTextToWidthMm, type TypographySpec } from './layout.js';
import { plotInFigure } from './fonts.js';
import {
  BUILTIN_JOURNAL_ARTBOARDS,
  composeMultiPanelFigure,
  layoutPanelLetters,
  type MultiPanelPlacement,
} from './multi-panel.js';
import { neededPlotInsets, renderAtPlotInsets, sceneContentBounds, sceneNodeBounds, type PlotInsetsMm } from './plot-insets.js';
import { parseSvgDiagram } from './svg-import.js';
import { buildMoleculePanelScene, moleculeNaturalSizeMm } from './molecule.js';
import { drawImageAnnotations, imageAnnotationMargins, layoutImagePanel, type ImagePanelLayout } from './image-annotations.js';
import { channelLabelColour, isSplitChannelView, layoutSplitView, splitViewAnnotations } from './picture-channels.js';
import {
  DEFAULT_SPLICE_LINE_COLOR,
  DEFAULT_SPLICE_LINE_WIDTH_PT,
  pictureComposite,
  pictureLevelsLinear,
  picturePieces,
  workspaceAssetSize,
} from './picture-pieces.js';
import { fitPicture } from './picture-fit.js';
import { drawZoomInsets, zoomPartsFromComposite } from './picture-zoom.js';
import { drawFrameStrip, isFrameStrip } from './frame-strip.js';
import {
  PT_TO_MM,
  createEmptySceneDocument,
  getOrCreateLayer,
  type SceneDocument,
  type SceneNode,
} from './types.js';
import { assetDataUri } from './picture-uri.js';
import { base64ToBytes } from '../traces/samples.js';
import type { VectorDrawing } from './vector.js';
import { shownParts, storedDrawing, turnedDrawing } from './stored-drawing.js';
import { maskCovers, pictureMask } from '../illustration/cover.js';
import { movedCommands, silhouetteOfDrawing } from '../illustration/silhouette.js';
import { drawPart, effectsBehind } from '../illustration/drawn-parts.js';
import { illustrationInState } from '../illustration/states.js';
import { insideLoop, lineLoop, partLine, partToPage } from '../illustration/part-geometry.js';
import { drawingInFont, drawingWithOneTextSize, resizeDrawingKeepingSizes, type KeepDrawingSizes } from './drawing-resize.js';
import { drawingWithEdits, drawingWithMoves, fittingDrawingEdits, tagDrawingPieces } from './drawing-edits.js';
import { maxOfAll, minOfAll, pushAll } from '../math/spread-safe.js';

export const DEFAULT_PANEL_GAP_MM = 4;
export const VECTOR_DRAWING_MIME = 'application/vnd.sigcurve.vector+json';

export interface FigureSceneOptions {
  /** Draw a graph at the given size; null when it cannot be drawn (missing data). */
  renderGraph: (plot: PlotSpec, panel: LayoutPanel, widthMm: number, heightMm: number) => SceneDocument | null;
  /** Already-rendered graph scenes keyed by panel id (used at the panel's own size). */
  preRendered?: ReadonlyMap<string, SceneDocument>;
  /** Override `layout.alignAxes`. */
  alignAxes?: boolean;
}

interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

// ---------------------------------------------------------------------------
// Assets
// ---------------------------------------------------------------------------

export function findAsset(ws: Pick<SigCurveWorkspace, 'assets'>, id: string | undefined): WorkspaceAsset | undefined {
  if (!id) return undefined;
  return ws.assets?.find((a) => a.id === id);
}

const drawingCache = new Map<string, { data: string; drawing: VectorDrawing | null }>();

function base64ToUtf8(b64: string): string {
  let bytes: Uint8Array;
  try {
    bytes = base64ToBytes(b64);
  } catch {
    // Stray characters are skipped rather than losing the diagram.
    bytes = base64ToBytes(b64.replace(/[^A-Za-z0-9+/_-]/g, ''));
  }
  return new TextDecoder('utf-8').decode(bytes);
}

/**
 * The vector drawing of a diagram panel (converted drawing asset, or an SVG original parsed on
 * the fly), its text at one size when the panel asks for that, and with what was changed on
 * its single pieces: their wording, look, and whether they are there. Where pieces were moved
 * to is worked in when the drawing is drawn (see `buildDiagramPanelScene`).
 */
export function resolveDiagramDrawing(
  ws: Pick<SigCurveWorkspace, 'assets'>,
  content: DiagramPanelContent,
): VectorDrawing | null {
  const drawing = diagramBeforeEdits(ws, content);
  return drawing && content.edits?.length ? drawingWithEdits(drawing, content.edits) : drawing;
}

/** A panel's drawing as its file has it (its text at one size when the panel asks for that). */
export function diagramBeforeEdits(
  ws: Pick<SigCurveWorkspace, 'assets'>,
  content: DiagramPanelContent,
): VectorDrawing | null {
  const drawing = loadDiagramDrawing(ws, content);
  return drawing && content.oneTextSize ? drawingWithOneTextSize(drawing) : drawing;
}

function loadDiagramDrawing(
  ws: Pick<SigCurveWorkspace, 'assets'>,
  content: DiagramPanelContent,
): VectorDrawing | null {
  const drawingAsset = findAsset(ws, content.drawingAssetId);
  const original = findAsset(ws, content.assetId);
  const source = drawingAsset?.data ? drawingAsset : original?.data && original.mimeType === 'image/svg+xml' ? original : undefined;
  if (!source) return null;
  const key = source.id;
  const cached = drawingCache.get(key);
  if (cached && cached.data === source.data) return cached.drawing;
  let drawing: VectorDrawing | null = null;
  try {
    const text = base64ToUtf8(source.data);
    if (source === drawingAsset) {
      drawing = JSON.parse(text) as VectorDrawing;
    } else {
      drawing = parseSvgDiagram(text).drawing;
    }
    if (!drawing || !drawing.viewBox || !Array.isArray(drawing.items)) drawing = null;
    // Each piece is told its place, so one of them can be picked and changed on the figure page.
    if (drawing) tagDrawingPieces(drawing);
  } catch {
    drawing = null;
  }
  if (drawingCache.size > 64) drawingCache.clear();
  drawingCache.set(key, { data: source.data, drawing });
  return drawing;
}

// Fit / crop geometry lives in picture-fit.ts (shared with image annotations).
export {
  dragPictureCrop,
  fitPicture,
  isPictureCropEmpty,
  type FittedPicture,
  type PictureCropHandle,
  type PictureRect,
} from './picture-fit.js';

function parseDataUriMime(href: string): string {
  const m = /^data:([^;,]+)/i.exec(href);
  return m ? m[1].toLowerCase() : '';
}

// ---------------------------------------------------------------------------
// Non-graph panel scenes
// ---------------------------------------------------------------------------

function placeholder(doc: SceneDocument, rect: Rect, message: string, typo: TypographySpec): void {
  const layer = getOrCreateLayer(doc, 'data-points');
  layer.nodes.push({
    kind: 'rect',
    x: rect.x + 0.2,
    y: rect.y + 0.2,
    width: Math.max(0, rect.w - 0.4),
    height: Math.max(0, rect.h - 0.4),
    fill: '#F4F4F5',
    stroke: '#C9C9CE',
    strokeWidth: 0.2,
    strokeDasharray: [1, 0.8],
    dataAttr: { role: 'panel-placeholder' },
  });
  layer.nodes.push({
    kind: 'text',
    x: rect.x + rect.w / 2,
    y: rect.y + rect.h / 2,
    text: message,
    fontFamily: typo.fontFamily,
    fontSizePt: Math.min(8, typo.tickLabelSizePt),
    fill: '#62626B',
    textAnchor: 'middle',
    dominantBaseline: 'middle',
    dataAttr: { role: 'panel-placeholder' },
  });
}

export function buildImagePanelScene(
  ws: Pick<SigCurveWorkspace, 'assets'>,
  panelId: string,
  content: ImagePanelContent,
  widthMm: number,
  heightMm: number,
  typo: TypographySpec = DEFAULT_TYPOGRAPHY,
): SceneDocument {
  const doc = createEmptySceneDocument(widthMm, heightMm, { defaultFontFamily: typo.fontFamily, backgroundColor: typo.backgroundColor });
  const box: Rect = { x: 0, y: 0, w: widthMm, h: heightMm };
  // Every piece must be a loaded PNG or JPEG.
  for (const piece of picturePieces(content)) {
    const a = findAsset(ws, piece.assetId);
    const okMime = a?.mimeType === 'image/jpeg' || a?.mimeType === 'image/png';
    if (!a || !a.data || !okMime || !(a.widthPx && a.heightPx)) {
      placeholder(doc, box, a ? 'Image not loaded' : 'Image missing', typo);
      return doc;
    }
  }
  const composite = pictureComposite(content, workspaceAssetSize(ws));
  if (!composite) {
    placeholder(doc, box, 'Image not loaded', typo);
    return doc;
  }
  if (isFrameStrip(content)) {
    drawFrameStrip(doc, ws, panelId, content, composite.widthPx, composite.heightPx, box, typo, {
      drawScaleBar: (l) => drawPictureScaleBar(doc, panelId, content.scaleBar, l, typo),
      placeholder: (r, message) => placeholder(doc, r, message, typo),
    });
    return doc;
  }
  if (isSplitChannelView(content)) {
    buildSplitChannelScene(doc, ws, panelId, content, composite.widthPx, composite.heightPx, box, typo);
    return doc;
  }
  // Lane labels, size markers and side labels get room around the picture.
  const fitted = layoutImagePanel(content, composite.widthPx, composite.heightPx, widthMm, heightMm, typo);
  if (!fitted) return doc;
  const layer = getOrCreateLayer(doc, 'data-points');
  // One scale for the whole picture: pieces are never resized to match each other.
  const kx = fitted.dest.w / fitted.source.w;
  const ky = fitted.dest.h / fitted.source.h;
  const view = fitted.source;
  composite.parts.forEach((part, i) => {
    const asset = findAsset(ws, part.piece.assetId)!;
    const mime = asset.mimeType as 'image/png' | 'image/jpeg';
    const x0 = Math.max(view.x, part.ox);
    const x1 = Math.min(view.x + view.w, part.ox + part.sw);
    const y0 = Math.max(view.y, 0);
    const y1 = Math.min(view.y + view.h, part.sh);
    if (!(x1 - x0 > 1e-6 && y1 - y0 > 1e-6)) return;
    const levels = !content.channels?.length && pictureLevelsLinear(part.piece.levels) ? part.piece.levels : undefined;
    layer.nodes.push({
      kind: 'image',
      id: i === 0 ? `${panelId}-image` : `${panelId}-image-${i + 1}`,
      x: fitted.dest.x + (x0 - view.x) * kx,
      y: fitted.dest.y + (y0 - view.y) * ky,
      width: (x1 - x0) * kx,
      height: (y1 - y0) * ky,
      href: assetDataUri(asset),
      mimeType: mime,
      pixelWidth: asset.widthPx!,
      pixelHeight: asset.heightPx!,
      sourceRect: { x: part.sx + (x0 - part.ox), y: part.sy + y0, width: x1 - x0, height: y1 - y0 },
      assetId: asset.id,
      ...(levels ? { levels } : {}),
      dataAttr: composite.spliced ? { role: 'panel-image', piece: String(i + 1) } : { role: 'panel-image' },
    });
  });
  if (composite.spliced) {
    // A thin line at each cut, over the full height of the picture.
    const lineWidth = Math.max(0, content.spliceLine?.widthPt ?? DEFAULT_SPLICE_LINE_WIDTH_PT) * PT_TO_MM;
    if (lineWidth > 0) {
      const cuts = getOrCreateLayer(doc, 'annotations');
      composite.parts.slice(1).forEach((part, i) => {
        if (!(part.ox > view.x + 1e-6 && part.ox < view.x + view.w - 1e-6)) return;
        const x = fitted.dest.x + (part.ox - view.x) * kx;
        cuts.nodes.push({
          kind: 'line',
          id: `${panelId}-splice-${i + 1}`,
          x1: x,
          y1: fitted.dest.y,
          x2: x,
          y2: fitted.dest.y + fitted.dest.h,
          stroke: content.spliceLine?.color ?? DEFAULT_SPLICE_LINE_COLOR,
          strokeWidth: lineWidth,
          dataAttr: { role: 'image-splice-line' },
        });
      });
    }
  }
  if (content.border) {
    getOrCreateLayer(doc, 'annotations').nodes.push({
      kind: 'rect',
      x: fitted.dest.x,
      y: fitted.dest.y,
      width: fitted.dest.w,
      height: fitted.dest.h,
      fill: 'none',
      stroke: typo.inkColor,
      strokeWidth: typo.axisLineWidthMm,
    });
  }
  if (content.zooms?.length) {
    // Enlarged copies over the picture (same embedded pixels, cropped); outlines over everything.
    const parts = zoomPartsFromComposite(composite, (id) => findAsset(ws, id), !content.channels?.length);
    const zoom = drawZoomInsets(panelId, content.zooms, fitted, parts, typo);
    pushAll(layer.nodes, zoom.images);
    pushAll(getOrCreateLayer(doc, 'annotations').nodes, zoom.marks);
  }
  drawPictureScaleBar(doc, panelId, content.scaleBar, fitted, typo);
  if (content.annotations?.length) {
    pushAll(getOrCreateLayer(doc, 'annotations').nodes, drawImageAnnotations(panelId, content, fitted, typo));
  }
  return doc;
}

/** Calibrated scale bar in a corner of a picture (or of one tile of a split view). */
function drawPictureScaleBar(
  doc: SceneDocument,
  panelId: string,
  bar: ImagePanelContent['scaleBar'],
  fitted: Pick<ImagePanelLayout, 'dest' | 'source'>,
  typo: TypographySpec,
): void {
  if (bar?.visible && bar.umPerPixel > 0 && bar.lengthUm > 0) {
    const mmPerPx = fitted.dest.w / fitted.source.w;
    const lenMm = (bar.lengthUm / bar.umPerPixel) * mmPerPx;
    if (Number.isFinite(lenMm) && lenMm > 0.2 && lenMm < fitted.dest.w) {
      const color = bar.color ?? '#FFFFFF';
      const thick = (bar.thicknessPt ?? 2) * PT_TO_MM;
      const inset = 1.5;
      const pos = bar.position ?? 'bottom_right';
      const right = pos.endsWith('right');
      const bottom = pos.startsWith('bottom');
      const x1 = right ? fitted.dest.x + fitted.dest.w - inset - lenMm : fitted.dest.x + inset;
      const y = bottom ? fitted.dest.y + fitted.dest.h - inset - thick / 2 : fitted.dest.y + inset + thick / 2 + (bar.showLabel !== false ? typo.tickLabelSizePt * PT_TO_MM + 0.8 : 0);
      const ann = getOrCreateLayer(doc, 'annotations');
      ann.nodes.push({
        kind: 'rect',
        id: `${panelId}-scalebar`,
        x: x1,
        y: y - thick / 2,
        width: lenMm,
        height: thick,
        fill: color,
        dataAttr: { role: 'image-scale-bar' },
      });
      if (bar.showLabel !== false) {
        ann.nodes.push({
          kind: 'text',
          id: `${panelId}-scalebar-label`,
          x: x1 + lenMm / 2,
          y: y - thick / 2 - 0.7,
          text: `${Number(bar.lengthUm.toPrecision(6))} µm`,
          fontFamily: typo.fontFamily,
          fontSizePt: typo.tickLabelSizePt,
          fill: color,
          textAnchor: 'middle',
          dataAttr: { role: 'image-scale-bar-label' },
        });
      }
    }
  }
}

/** Split view: each visible channel in its own tile next to the merge, same crop and size. */
function buildSplitChannelScene(
  doc: SceneDocument,
  ws: Pick<SigCurveWorkspace, 'assets'>,
  panelId: string,
  content: ImagePanelContent,
  imageW: number,
  imageH: number,
  box: Rect,
  typo: TypographySpec,
): void {
  const marks = splitViewAnnotations(content);
  const m = imageAnnotationMargins(marks, typo);
  const inner = { x: box.x + m.left, y: box.y + m.top, w: box.w - m.left - m.right, h: box.h - m.top - m.bottom };
  const tiles = layoutSplitView(content, imageW, imageH, inner, typo);
  const view = content.channelView ?? {};
  const layer = getOrCreateLayer(doc, 'data-points');
  const ann = getOrCreateLayer(doc, 'annotations');
  const labels = view.labels ?? 'inside';
  const single = view.single ?? 'grey';
  for (const { tile, layout } of tiles) {
    const asset = findAsset(ws, tile.assetId);
    const okMime = asset?.mimeType === 'image/jpeg' || asset?.mimeType === 'image/png';
    if (!asset || !asset.data || !okMime || !(asset.widthPx && asset.heightPx)) {
      placeholder(doc, layout.dest, 'Not ready', typo);
      continue;
    }
    // Channel renders have the merge's pixel size; scale the source in case one differs.
    const sx = asset.widthPx / imageW;
    const sy = asset.heightPx / imageH;
    layer.nodes.push({
      kind: 'image',
      id: `${panelId}-tile-${tile.key}`,
      x: layout.dest.x,
      y: layout.dest.y,
      width: layout.dest.w,
      height: layout.dest.h,
      href: assetDataUri(asset),
      mimeType: asset.mimeType as 'image/png' | 'image/jpeg',
      pixelWidth: asset.widthPx,
      pixelHeight: asset.heightPx,
      sourceRect: { x: layout.source.x * sx, y: layout.source.y * sy, width: layout.source.w * sx, height: layout.source.h * sy },
      assetId: asset.id,
      dataAttr: { role: 'panel-image', tile: tile.key },
    });
    if (content.border) {
      ann.nodes.push({
        kind: 'rect',
        x: layout.dest.x,
        y: layout.dest.y,
        width: layout.dest.w,
        height: layout.dest.h,
        fill: 'none',
        stroke: typo.inkColor,
        strokeWidth: typo.axisLineWidthMm,
      });
    }
    if (labels !== 'none' && tile.label.trim()) {
      const pt = typo.tickLabelSizePt;
      const inside = labels === 'inside';
      const onWhite = tile.kind === 'channel' && single === 'inverted';
      const fill = !inside ? typo.inkColor : tile.kind === 'merge' ? '#FFFFFF' : onWhite ? typo.inkColor : channelLabelColour(tile.channel!.color);
      ann.nodes.push({
        kind: 'text',
        id: `${panelId}-tile-${tile.key}-label`,
        x: inside ? layout.dest.x + 0.8 : layout.dest.x + layout.dest.w / 2,
        y: inside ? layout.dest.y + 0.8 + pt * PT_TO_MM * 0.72 : layout.dest.y - 0.6,
        text: tile.label,
        fontFamily: typo.fontFamily,
        fontSizePt: pt,
        fill,
        textAnchor: inside ? 'start' : 'middle',
        dataAttr: { role: 'channel-label', tile: tile.key },
      });
    }
    if (content.zooms?.length && (view.marksOn !== 'merge' || tile.kind === 'merge')) {
      const part = { href: assetDataUri(asset), mimeType: asset.mimeType as 'image/png' | 'image/jpeg', pixelWidth: asset.widthPx, pixelHeight: asset.heightPx, assetId: asset.id, ox: 0, sx: 0, sy: 0, sw: imageW, sh: imageH, scaleX: sx, scaleY: sy };
      const zoom = drawZoomInsets(`${panelId}-${tile.key}`, content.zooms, layout, [part], typo);
      pushAll(layer.nodes, zoom.images);
      pushAll(ann.nodes, zoom.marks);
    }
    if (marks.length && (view.marksOn !== 'merge' || tile.kind === 'merge')) {
      pushAll(ann.nodes, drawImageAnnotations(`${panelId}-${tile.key}`, { annotations: marks }, layout, typo));
    }
  }
  // The scale bar goes on the merge (or the last tile).
  const barTile = tiles.find((t) => t.tile.kind === 'merge') ?? tiles[tiles.length - 1];
  if (barTile) drawPictureScaleBar(doc, panelId, content.scaleBar, barTile.layout, typo);
}

export function buildTextPanelScene(
  panelId: string,
  content: TextPanelContent,
  widthMm: number,
  heightMm: number,
  typo: TypographySpec = DEFAULT_TYPOGRAPHY,
): SceneDocument {
  const doc = createEmptySceneDocument(widthMm, heightMm, { defaultFontFamily: typo.fontFamily, backgroundColor: typo.backgroundColor });
  const sizePt = content.fontSizePt ?? typo.annotationSizePt;
  const family = content.fontFamily ?? typo.fontFamily;
  const lineH = sizePt * PT_TO_MM * 1.2;
  const bold = content.bold === true;
  const align = content.align ?? 'left';
  const pad = 0.5;
  const maxW = Math.max(4, widthMm - 2 * pad);
  const lines: string[] = [];
  measuringIn(family, () => {
    for (const para of (content.text ?? '').split(/\r?\n/)) {
      if (!para.trim()) {
        lines.push('');
        continue;
      }
      pushAll(lines, wrapTextToWidthMm(para, sizePt, maxW, { bold, maxLines: 200, ellipsis: false }));
    }
  });
  const layer = getOrCreateLayer(doc, 'annotations');
  const x = align === 'center' ? widthMm / 2 : align === 'right' ? widthMm - pad : pad;
  let y = pad + sizePt * PT_TO_MM * 0.8;
  lines.forEach((line, i) => {
    if (y > heightMm + lineH) return;
    if (line) {
      layer.nodes.push({
        kind: 'text',
        id: `${panelId}-text-${i}`,
        x,
        y,
        text: line,
        fontFamily: family,
        fontSizePt: sizePt,
        fontWeight: bold ? 'bold' : 'normal',
        fontStyle: content.italic ? 'italic' : 'normal',
        fill: typo.inkColor,
        textAnchor: align === 'center' ? 'middle' : align === 'right' ? 'end' : 'start',
        dataAttr: { role: 'panel-text' },
      });
    }
    y += lineH;
  });
  return doc;
}

/** The last few sizes each drawing was redrawn at (a panel being dragged asks again and again). */
const resizedCache = new WeakMap<VectorDrawing, Map<string, ReturnType<typeof resizeDrawingKeepingSizes>>>();

function resizedDrawing(drawing: VectorDrawing, keep: KeepDrawingSizes, win: Rect, w: number, h: number, stretch: boolean) {
  const key = [keep.scale, keep.symbols !== false, win.x, win.y, win.w, win.h, w, h, stretch].join('|');
  let sizes = resizedCache.get(drawing);
  if (!sizes) resizedCache.set(drawing, (sizes = new Map()));
  let out = sizes.get(key);
  if (out === undefined) {
    if (sizes.size > 3) sizes.clear();
    sizes.set(key, (out = resizeDrawingKeepingSizes(drawing, keep, win, w, h, stretch)));
  }
  return out;
}

export function buildDiagramPanelScene(
  ws: Pick<SigCurveWorkspace, 'assets'>,
  panelId: string,
  content: DiagramPanelContent,
  widthMm: number,
  heightMm: number,
  typo: TypographySpec = DEFAULT_TYPOGRAPHY,
): SceneDocument {
  const doc = createEmptySceneDocument(widthMm, heightMm, { defaultFontFamily: typo.fontFamily, backgroundColor: typo.backgroundColor });
  const box: Rect = { x: 0, y: 0, w: widthMm, h: heightMm };
  const drawing = resolveDiagramDrawing(ws, content);
  if (!drawing) {
    placeholder(doc, box, findAsset(ws, content.assetId) ? 'Diagram not loaded' : 'Diagram missing', typo);
    return doc;
  }
  const vb = drawing.viewBox;
  const fitted = fitPicture(vb.width, vb.height, box, content.fit ?? 'contain', content.crop, { x: vb.x, y: vb.y });
  if (!fitted) return doc;
  let shown = drawing;
  // One unit of a moved piece's edit, in the drawing as it is drawn.
  let moveUnit = 1;
  if (content.keepSizes && content.fit !== 'cover') {
    const resized = resizedDrawing(drawing, content.keepSizes, fitted.source, widthMm, heightMm, content.fit === 'stretch');
    if (resized) {
      shown = resized.drawing;
      moveUnit = resized.textScale;
      fitted.dest = { x: 0, y: 0, w: resized.widthMm, h: resized.heightMm };
      fitted.source = { x: 0, y: 0, w: resized.widthMm, h: resized.heightMm };
    }
  }
  if (content.figureFont) shown = drawingInFont(shown, typo.fontFamily);
  if (content.edits?.length) {
    const before = diagramBeforeEdits(ws, content);
    if (before) shown = drawingWithMoves(shown, fittingDrawingEdits(before, content.edits), moveUnit);
  }
  getOrCreateLayer(doc, 'data-points').nodes.push({
    kind: 'vector',
    id: `${panelId}-diagram`,
    x: fitted.dest.x,
    y: fitted.dest.y,
    width: fitted.dest.w,
    height: fitted.dest.h,
    drawing: shown,
    sourceRect: { x: fitted.source.x, y: fitted.source.y, width: fitted.source.w, height: fitted.source.h },
    assetId: content.assetId,
    dataAttr: { role: 'panel-diagram' },
  });
  if (content.border) {
    getOrCreateLayer(doc, 'annotations').nodes.push({
      kind: 'rect',
      x: fitted.dest.x,
      y: fitted.dest.y,
      width: fitted.dest.w,
      height: fitted.dest.h,
      fill: 'none',
      stroke: typo.inkColor,
      strokeWidth: typo.axisLineWidthMm,
    });
  }
  const notes = [...(drawing.rasterizedElements ?? []).map((r) => `Drawn as a picture: ${r}`)];
  if (notes.length > 0 && doc.metadata) doc.metadata.warnings = notes;
  return doc;
}

/**
 * An illustration at its real size, its middle on the middle of the panel. Its parts are drawn from their
 * stored pictures; nothing is worked out from a structure here.
 */
export function buildIllustrationPanelScene(
  ws: Pick<SigCurveWorkspace, 'assets' | 'illustrations'>,
  panelId: string,
  content: IllustrationPanelContent,
  widthMm: number,
  heightMm: number,
  typo: TypographySpec = DEFAULT_TYPOGRAPHY,
  options: {
    /** One step of a drag on the drawing page: shadows and glows may be a little rougher. Never for a file or a print. */
    draft?: boolean;
  } = {},
): SceneDocument {
  const doc = createEmptySceneDocument(widthMm, heightMm, { defaultFontFamily: typo.fontFamily, backgroundColor: typo.backgroundColor });
  const box: Rect = { x: 0, y: 0, w: widthMm, h: heightMm };
  const stored = ws.illustrations?.find((d) => d.id === content.illustrationId);
  if (!stored || stored.parts.length === 0) {
    placeholder(doc, box, stored ? 'Empty schematic' : 'Schematic missing', typo);
    return doc;
  }
  // as the state of this panel shows it: its conformations, what it hides, and what follows a residue
  const illustration = illustrationInState(ws, stored, content.stateId);
  const left = (widthMm - illustration.widthMm) / 2;
  const top = (heightMm - illustration.heightMm) / 2;
  const shown = shownParts(illustration).filter((s) => !s.hidden);
  // the pictures of the molecules, each turned and with the corner of its box on the page of the illustration
  const pictures = new Map<string, { drawing: VectorDrawing; x: number; y: number }>();
  for (const { part, place, drawing: stored } of shown) {
    const picture = stored && storedDrawing(findAsset(ws, stored.assetId));
    if (!picture) continue;
    const drawing = turnedDrawing(picture, place.turnDeg, place.flipped);
    pictures.set(part.id, { drawing, x: place.xMm - drawing.viewBox.width / 2, y: place.yMm - drawing.viewBox.height / 2 });
  }
  const paper = typo.backgroundColor && /^#[0-9a-f]{6}$/i.test(typo.backgroundColor) ? typo.backgroundColor : '#ffffff';
  const labels: SceneNode[] = [];
  for (const [index, { part, place, drawing: stored }] of shown.entries()) {
    if (part.type !== 'molecule') {
      // What rides a membrane and lies in front of it hides the lipids under it. A part that was sent behind
      // the membrane does not: the membrane is drawn whole, over it.
      const riders = part.type === 'membrane' ? shown.filter((s, i) => i > index && s.part.attach?.to === part.id) : [];
      const covers = riders.flatMap((r): ((x: number, y: number, reach: number) => boolean)[] => {
        const picture = pictures.get(r.part.id);
        if (picture) {
          const mask = pictureMask(picture.drawing);
          return [(x, y, reach) => maskCovers(mask, x - picture.x, y - picture.y, reach)];
        }
        const line = r.part.type === 'shape' || r.part.type === 'protein' ? partLine(r.part) : null;
        if (!line?.closed) return [];
        const loop = lineLoop(line, (p) => partToPage(r.place, p));
        return [(x, y) => insideLoop(loop, x, y)];
      });
      const { art, top: above } = drawPart(part, place, {
        ...(options.draft ? { draft: true } : {}),
        look: illustration.look ?? 'flat',
        ink: typo.inkColor,
        paper,
        fontFamily: typo.fontFamily,
        picture: (assetId) => storedDrawing(findAsset(ws, assetId)),
        ...(covers.length ? { covered: (x: number, y: number, reach: number) => covers.some((c) => c(x, y, reach)) } : {}),
      });
      const group = (children: SceneNode[]): SceneNode => ({ kind: 'group', translateX: left, translateY: top, children, dataAttr: { role: 'illustration-part', partId: part.id } });
      if (art.length) getOrCreateLayer(doc, 'data-points').nodes.push({ ...group(art), id: `${panelId}-${part.id}` });
      if (above.length) labels.push({ ...group(above), id: `${panelId}-${part.id}` });
      continue;
    }
    const picture = pictures.get(part.id);
    if (!stored || !picture) {
      const [w, h] = [stored?.widthMm ?? 10, stored?.heightMm ?? 10];
      placeholder(doc, { x: left + place.xMm - w / 2, y: top + place.yMm - h / 2, w, h }, 'Picture missing', typo);
      continue;
    }
    const { width, height } = picture.drawing.viewBox;
    if (part.style?.shadow || part.style?.glow) {
      // the shadow and the glow of a molecule: made from the outline of its whole picture, and drawn behind it
      const outline = silhouetteOfDrawing(picture.drawing);
      const behind = outline.length ? effectsBehind(movedCommands(outline, picture.x, picture.y), part.style, true, 0) : [];
      if (behind.length) getOrCreateLayer(doc, 'data-points').nodes.push({ kind: 'group', id: `${panelId}-${part.id}-behind`, translateX: left, translateY: top, children: behind, dataAttr: { role: 'illustration-part-effect', partId: part.id } });
    }
    getOrCreateLayer(doc, 'data-points').nodes.push({
      kind: 'vector',
      id: `${panelId}-${part.id}`,
      x: left + picture.x,
      y: top + picture.y,
      width,
      height,
      drawing: picture.drawing,
      ...(part.style?.opacity !== undefined ? { opacity: part.style.opacity } : {}),
      assetId: stored.assetId,
      dataAttr: { role: 'illustration-part', partId: part.id },
    });
  }
  // text is on top of the art
  if (labels.length) getOrCreateLayer(doc, 'annotations').nodes.push(...labels);
  return doc;
}

export function buildShapePanelScene(
  panelId: string,
  content: ShapePanelContent,
  widthMm: number,
  heightMm: number,
  typo: TypographySpec = DEFAULT_TYPOGRAPHY,
): SceneDocument {
  const doc = createEmptySceneDocument(widthMm, heightMm, { defaultFontFamily: typo.fontFamily, backgroundColor: typo.backgroundColor });
  const layer = getOrCreateLayer(doc, 'annotations');
  const sw = (content.strokeWidthPt ?? 0.5) * PT_TO_MM;
  const color = content.color ?? typo.inkColor;
  const dash = content.dashed ? [1.2, 0.9] : undefined;
  const stroke = { stroke: color, strokeWidth: sw, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const, strokeDasharray: dash };
  const labelPt = typo.annotationSizePt;
  const labelH = content.label ? labelPt * PT_TO_MM + 0.8 : 0;
  const pad = sw / 2 + 0.2;
  const pushLabel = (x: number, y: number, anchor: 'start' | 'middle' | 'end' = 'middle', rotateDeg?: number) => {
    if (!content.label) return;
    layer.nodes.push({
      kind: 'text',
      id: `${panelId}-shape-label`,
      x,
      y,
      text: content.label,
      fontFamily: typo.fontFamily,
      fontSizePt: labelPt,
      fill: color,
      textAnchor: anchor,
      rotateDeg,
      dataAttr: { role: 'shape-label' },
    });
  };

  if (content.shape === 'rect') {
    layer.nodes.push({ kind: 'rect', id: `${panelId}-shape`, x: pad, y: pad, width: Math.max(0, widthMm - 2 * pad), height: Math.max(0, heightMm - 2 * pad), fill: 'none', ...stroke });
    pushLabel(widthMm / 2, Math.min(heightMm - 0.5, labelPt * PT_TO_MM + 1));
    return doc;
  }

  if (content.shape === 'bracket') {
    const side = content.side ?? 'top';
    const tip = Math.min(1.5, (side === 'top' || side === 'bottom' ? heightMm : widthMm) / 2);
    let cmds: Array<{ op: 'M' | 'L'; x: number; y: number }>;
    if (side === 'top') {
      const y = pad + labelH;
      cmds = [{ op: 'M', x: pad, y: y + tip }, { op: 'L', x: pad, y }, { op: 'L', x: widthMm - pad, y }, { op: 'L', x: widthMm - pad, y: y + tip }];
      pushLabel(widthMm / 2, y - 0.8);
    } else if (side === 'bottom') {
      const y = heightMm - pad - labelH;
      cmds = [{ op: 'M', x: pad, y: y - tip }, { op: 'L', x: pad, y }, { op: 'L', x: widthMm - pad, y }, { op: 'L', x: widthMm - pad, y: y - tip }];
      pushLabel(widthMm / 2, y + labelPt * PT_TO_MM + 0.6);
    } else if (side === 'left') {
      const x = pad + labelH;
      cmds = [{ op: 'M', x: x + tip, y: pad }, { op: 'L', x, y: pad }, { op: 'L', x, y: heightMm - pad }, { op: 'L', x: x + tip, y: heightMm - pad }];
      pushLabel(x - 0.8, heightMm / 2, 'middle', -90);
    } else {
      const x = widthMm - pad - labelH;
      cmds = [{ op: 'M', x: x - tip, y: pad }, { op: 'L', x, y: pad }, { op: 'L', x, y: heightMm - pad }, { op: 'L', x: x - tip, y: heightMm - pad }];
      pushLabel(x + 0.8 + labelPt * PT_TO_MM * 0.8, heightMm / 2, 'middle', -90);
    }
    layer.nodes.push({ kind: 'path', id: `${panelId}-shape`, commands: cmds, fill: 'none', ...stroke });
    return doc;
  }

  // Lines and arrows.
  const o = content.orientation ?? 'horizontal';
  let x1: number;
  let y1: number;
  let x2: number;
  let y2: number;
  if (o === 'vertical') {
    x1 = x2 = widthMm / 2;
    y1 = pad;
    y2 = heightMm - pad;
  } else if (o === 'diagonal_down') {
    x1 = pad;
    y1 = pad;
    x2 = widthMm - pad;
    y2 = heightMm - pad;
  } else if (o === 'diagonal_up') {
    x1 = pad;
    y1 = heightMm - pad;
    x2 = widthMm - pad;
    y2 = pad;
  } else {
    y1 = y2 = Math.min(heightMm - pad, heightMm / 2 + labelH / 2);
    x1 = pad;
    x2 = widthMm - pad;
  }
  const isArrow = content.shape === 'arrow';
  const heads = content.arrowHeads ?? 'end';
  const headLen = Math.max(1.6, sw * 6);
  const headW = headLen * 0.75;
  const len = Math.hypot(x2 - x1, y2 - y1);
  if (len < 0.1) return doc;
  const ux = (x2 - x1) / len;
  const uy = (y2 - y1) / len;
  const trimStart = isArrow && (heads === 'start' || heads === 'both') ? headLen * 0.85 : 0;
  const trimEnd = isArrow && (heads === 'end' || heads === 'both') ? headLen * 0.85 : 0;
  layer.nodes.push({
    kind: 'line',
    id: `${panelId}-shape`,
    x1: x1 + ux * trimStart,
    y1: y1 + uy * trimStart,
    x2: x2 - ux * trimEnd,
    y2: y2 - uy * trimEnd,
    ...stroke,
  });
  const head = (tx: number, ty: number, dx: number, dy: number, id: string) => {
    const bx = tx - dx * headLen;
    const by = ty - dy * headLen;
    layer.nodes.push({
      kind: 'polygon',
      id,
      points: [
        [tx, ty],
        [bx - dy * (headW / 2), by + dx * (headW / 2)],
        [bx + dy * (headW / 2), by - dx * (headW / 2)],
      ],
      fill: color,
      stroke: color,
      strokeWidth: sw * 0.5,
      strokeLinejoin: 'round',
    });
  };
  if (isArrow && (heads === 'end' || heads === 'both')) head(x2, y2, ux, uy, `${panelId}-shape-head-end`);
  if (isArrow && (heads === 'start' || heads === 'both')) head(x1, y1, -ux, -uy, `${panelId}-shape-head-start`);
  if (content.label) {
    if (o === 'vertical') pushLabel(widthMm / 2 + 1.0, heightMm / 2, 'start');
    else pushLabel((x1 + x2) / 2, Math.min(y1, y2) - 0.9);
  }
  return doc;
}

// ---------------------------------------------------------------------------
// Axis alignment
// ---------------------------------------------------------------------------

interface GraphEntry {
  panel: LayoutPanel;
  plot: PlotSpec;
  rect: Rect;
  natural: SceneDocument;
  needed: PlotInsetsMm;
}

function clusterBy<T>(items: T[], key: (t: T) => number, tol: number): T[][] {
  const sorted = [...items].sort((a, b) => key(a) - key(b));
  const groups: T[][] = [];
  for (const it of sorted) {
    const last = groups[groups.length - 1];
    if (last && Math.abs(key(it) - key(last[0])) <= tol) last.push(it);
    else groups.push([it]);
  }
  return groups;
}

/**
 * Forced plot-area insets per graph panel so axes line up. Exported for tests and for
 * composer guides.
 */
export function computeAlignedInsets(
  entries: ReadonlyArray<{ id: string; rect: Rect; needed: PlotInsetsMm; sizeGroup?: string }>,
  toleranceMm = 1.5,
): Map<string, PlotInsetsMm> {
  const forced = new Map<string, PlotInsetsMm>();
  for (const e of entries) forced.set(e.id, { ...e.needed });

  // Columns: same left edge → shared y-axis x position.
  for (const col of clusterBy([...entries], (e) => e.rect.x, toleranceMm)) {
    if (col.length < 2) continue;
    const axisX = maxOfAll(col.map((e) => e.rect.x + forced.get(e.id)!.left));
    for (const e of col) forced.get(e.id)!.left = axisX - e.rect.x;
  }
  // Same right edge → shared plot right edge.
  for (const col of clusterBy([...entries], (e) => e.rect.x + e.rect.w, toleranceMm)) {
    if (col.length < 2) continue;
    const edge = minOfAll(col.map((e) => e.rect.x + e.rect.w - forced.get(e.id)!.right));
    for (const e of col) forced.get(e.id)!.right = e.rect.x + e.rect.w - edge;
  }
  // Rows: same bottom edge → shared x-axis y position.
  for (const row of clusterBy([...entries], (e) => e.rect.y + e.rect.h, toleranceMm)) {
    if (row.length < 2) continue;
    const axisY = minOfAll(row.map((e) => e.rect.y + e.rect.h - forced.get(e.id)!.bottom));
    for (const e of row) forced.get(e.id)!.bottom = e.rect.y + e.rect.h - axisY;
  }
  // Same top edge → shared plot top.
  for (const row of clusterBy([...entries], (e) => e.rect.y, toleranceMm)) {
    if (row.length < 2) continue;
    const top = maxOfAll(row.map((e) => e.rect.y + forced.get(e.id)!.top));
    for (const e of row) forced.get(e.id)!.top = top - e.rect.y;
  }
  // Same plot-area size within a size group (shrink from the right and the top).
  const groups = new Map<string, typeof entries[number][]>();
  for (const e of entries) {
    if (!e.sizeGroup) continue;
    const g = groups.get(e.sizeGroup) ?? [];
    g.push(e);
    groups.set(e.sizeGroup, g);
  }
  for (const g of groups.values()) {
    if (g.length < 2) continue;
    const w = minOfAll(g.map((e) => e.rect.w - forced.get(e.id)!.left - forced.get(e.id)!.right));
    const h = minOfAll(g.map((e) => e.rect.h - forced.get(e.id)!.top - forced.get(e.id)!.bottom));
    for (const e of g) {
      const f = forced.get(e.id)!;
      f.right = e.rect.w - f.left - w;
      f.top = e.rect.h - f.bottom - h;
    }
  }
  return forced;
}

// ---------------------------------------------------------------------------
// Figure assembly
// ---------------------------------------------------------------------------

/**
 * Typography of a figure: its own font and text size where it has them, else the font of its journal style
 * and 8 pt text. A title is 1 pt larger than the other text.
 */
export function figureTypography(layout: Pick<LayoutSpec, 'journalPreset'> & Partial<Pick<LayoutSpec, 'fontFamily' | 'fontSizePt'>>): TypographySpec {
  const preset = BUILTIN_JOURNAL_ARTBOARDS[layout.journalPreset];
  const size = layout.fontSizePt;
  return {
    ...DEFAULT_TYPOGRAPHY,
    fontFamily: layout.fontFamily ?? preset?.fontFamily ?? DEFAULT_TYPOGRAPHY.fontFamily,
    ...(size && size > 0 ? { titleSizePt: size + 1, axisTitleSizePt: size, tickLabelSizePt: size, legendSizePt: size, annotationSizePt: size } : {}),
  };
}

/** Extra space (mm) the figure keeps under panel letters and titles (`labelPaddingMm`, 0 to 20). */
export function panelLabelPaddingMm(layout: Pick<LayoutSpec, 'labelPaddingMm'>): number {
  const v = layout.labelPaddingMm;
  return typeof v === 'number' && Number.isFinite(v) ? Math.max(0, Math.min(20, v)) : 0;
}

/** Height (mm) of the strip kept above a lettered panel when `reserveLabelSpace` is on. */
export function panelLabelStripMm(layout: Pick<LayoutSpec, 'panelLabelFontSizePt' | 'reserveLabelSpace' | 'labelPaddingMm'>): number {
  return layout.reserveLabelSpace ? layout.panelLabelFontSizePt * PT_TO_MM + 1.2 + panelLabelPaddingMm(layout) : 0;
}

/** Black or white, whichever reads better on a colour. */
export function readableTextColor(fill: string, ink = '#111114'): string {
  const m = /^#?([0-9a-f]{6})/i.exec(fill.trim());
  if (!m) return ink;
  const [r, g, b] = [0, 2, 4].map((i) => {
    const v = parseInt(m[1].slice(i, i + 2), 16) / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return (lum + 0.05) / 0.05 >= 1.05 / (lum + 0.05) ? ink : '#FFFFFF';
}

export interface PanelTitleBox {
  /** The bar, in figure mm. It starts right of the panel letter. */
  x: number;
  y: number;
  w: number;
  h: number;
  lines: string[];
  /** Height taken from the top of the panel, with the space below the bar. */
  stripMm: number;
}

/** Where a panel's title goes, or null when it has none (text and shapes never do). */
export function panelTitleBox(
  layout: LayoutSpec,
  panel: LayoutPanel,
  letters: ReadonlyMap<string, string> = layoutPanelLetters(layout),
): PanelTitleBox | null {
  const t = panel.title;
  const kind = panel.content?.kind;
  if (!t?.text.trim() || kind === 'text' || kind === 'shape') return null;
  const letter = letters.get(panel.id) ?? '';
  const left = letter ? 2 + estimateTextWidthMm(letter, layout.panelLabelFontSizePt, true) : 0;
  const w = Math.max(5, panel.widthMm - left);
  const typo = figureTypography(layout);
  const size = t.fontSizePt ?? typo.annotationSizePt;
  const lines = measuringIn(t.fontFamily ?? typo.fontFamily, () => wrapTextToWidthMm(t.text.trim(), size, w - (t.fill ? 2 : 0), { bold: t.bold !== false, maxLines: 6, ellipsis: true }));
  const h = lines.length * size * PT_TO_MM * 1.2 + (t.fill ? 1.2 : 0.4);
  const pad = panelLabelPaddingMm(layout);
  const letterStrip = letter ? panelLabelStripMm({ panelLabelFontSizePt: layout.panelLabelFontSizePt, reserveLabelSpace: true, labelPaddingMm: pad }) : 0;
  return { x: panel.xMm + left, y: panel.yMm, w, h, lines, stripMm: Math.max(h + 1 + pad, letterStrip) };
}

function panelTitleNodes(panel: LayoutPanel, box: PanelTitleBox, typo: TypographySpec): SceneNode[] {
  const t = panel.title!;
  const size = t.fontSizePt ?? typo.annotationSizePt;
  const lineH = size * PT_TO_MM * 1.2;
  const align = t.align ?? 'center';
  const pad = t.fill ? 1 : 0;
  const data = { role: 'panel-title', panelId: panel.id };
  const nodes: SceneNode[] = [];
  if (t.fill) nodes.push({ kind: 'rect', id: `panel-title-bar-${panel.id}`, x: box.x, y: box.y, width: box.w, height: box.h, fill: t.fill, dataAttr: data });
  const top = box.y + (box.h - box.lines.length * lineH) / 2;
  box.lines.forEach((line, i) => {
    if (!line) return;
    nodes.push({
      kind: 'text',
      id: `panel-title-${panel.id}-${i}`,
      x: align === 'center' ? box.x + box.w / 2 : align === 'right' ? box.x + box.w - pad : box.x + pad,
      y: top + (i + 0.5) * lineH + 0.36 * size * PT_TO_MM,
      text: line,
      fontFamily: t.fontFamily ?? typo.fontFamily,
      fontSizePt: size,
      fontWeight: t.bold === false ? 'normal' : 'bold',
      fontStyle: t.italic ? 'italic' : 'normal',
      fill: t.color ?? (t.fill ? readableTextColor(t.fill, typo.inkColor) : typo.inkColor),
      textAnchor: align === 'center' ? 'middle' : align === 'right' ? 'end' : 'start',
      dataAttr: data,
    });
  });
  return nodes;
}

/** Height (mm) kept at the top of a panel for its letter and title. */
export function panelTopStripMm(layout: LayoutSpec, panel: LayoutPanel, letters: ReadonlyMap<string, string> = layoutPanelLetters(layout)): number {
  // A picture or diagram fills its cell, so its letter always gets a strip above it (a dark
  // micrograph would hide a black letter); graphs keep theirs in the margin unless asked.
  const kind = panel.content?.kind;
  const always = kind === 'image' || kind === 'diagram' || kind === 'molecule' || kind === 'illustration' || layout.reserveLabelSpace === true;
  const letter = letters.get(panel.id)
    ? panelLabelStripMm({ panelLabelFontSizePt: layout.panelLabelFontSizePt, reserveLabelSpace: always, labelPaddingMm: layout.labelPaddingMm })
    : 0;
  return Math.max(letter, panelTitleBox(layout, panel, letters)?.stripMm ?? 0);
}

/**
 * Where a panel's content is drawn (figure mm): the panel minus the strip kept above it for
 * its letter and title. The figure editor uses it to map clicks onto pictures.
 */
export function figurePanelContentRect(
  layout: LayoutSpec,
  panel: LayoutPanel,
  letters: ReadonlyMap<string, string> = layoutPanelLetters(layout),
): { x: number; y: number; w: number; h: number } {
  const s = Math.min(panelTopStripMm(layout, panel, letters), panel.heightMm * (panel.title ? 0.6 : 0.4));
  return { x: panel.xMm, y: panel.yMm + s, w: panel.widthMm, h: Math.max(1, panel.heightMm - s) };
}

export function buildFigureScene(
  layout: LayoutSpec,
  workspace: Pick<SigCurveWorkspace, 'plots' | 'assets' | 'illustrations'>,
  options: FigureSceneOptions,
): SceneDocument {
  return measuringIn(figureTypography(layout).fontFamily, () => buildFigureSceneIn(layout, workspace, options));
}

function buildFigureSceneIn(layout: LayoutSpec, workspace: Pick<SigCurveWorkspace, 'plots' | 'assets' | 'illustrations'>, options: FigureSceneOptions): SceneDocument {
  const letters = layoutPanelLetters(layout);
  const typo = figureTypography(layout);
  const align = options.alignAxes ?? layout.alignAxes === true;
  const contentRect = (p: LayoutPanel): Rect => figurePanelContentRect(layout, p, letters);

  const scenes = new Map<string, { scene: SceneDocument; dx: number; dy: number }>();
  const graphs: GraphEntry[] = [];

  for (const panel of layout.panels) {
    if (panel.unplaced) continue;
    const rect = contentRect(panel);
    const c = panel.content;
    if (c) {
      let scene: SceneDocument;
      if (c.kind === 'image') scene = buildImagePanelScene(workspace, panel.id, c, rect.w, rect.h, typo);
      else if (c.kind === 'text') scene = buildTextPanelScene(panel.id, c, rect.w, rect.h, typo);
      else if (c.kind === 'diagram') scene = buildDiagramPanelScene(workspace, panel.id, c, rect.w, rect.h, typo);
      else if (c.kind === 'molecule') scene = buildMoleculePanelScene(panel.id, c, rect.w, rect.h, typo);
      else if (c.kind === 'illustration') scene = buildIllustrationPanelScene(workspace, panel.id, c, rect.w, rect.h, typo);
      else scene = buildShapePanelScene(panel.id, c, rect.w, rect.h, typo);
      scenes.set(panel.id, { scene, dx: 0, dy: 0 });
      continue;
    }
    const own = workspace.plots.find((p) => p.id === panel.plotId);
    if (!own) continue;
    // in the font and the text size of the figure, where the graph has none of its own
    const plot = plotInFigure(layout, own);
    const pre = options.preRendered?.get(panel.id);
    const natural =
      pre && Math.abs(pre.widthMm - rect.w) < 0.01 && Math.abs(pre.heightMm - rect.h) < 0.01
        ? pre
        : options.renderGraph(plot, panel, rect.w, rect.h);
    if (!natural) continue;
    scenes.set(panel.id, { scene: natural, dx: 0, dy: 0 });
    if (align) {
      const needed = neededPlotInsets(natural);
      if (needed) graphs.push({ panel, plot, rect, natural, needed });
    }
  }

  if (align && graphs.length > 0) {
    const forced = computeAlignedInsets(
      graphs.map((g) => ({ id: g.panel.id, rect: g.rect, needed: g.needed, sizeGroup: g.panel.plotSizeGroup })),
    );
    for (const g of graphs) {
      const f = forced.get(g.panel.id);
      if (!f) continue;
      const aligned = renderAtPlotInsets(
        (w, h) => options.renderGraph(g.plot, g.panel, w, h),
        g.rect.w,
        g.rect.h,
        f,
        g.natural,
      );
      if (aligned) scenes.set(g.panel.id, { scene: aligned, dx: 0, dy: 0 });
    }
  }

  // Draw in z-order (stable), letters always from reading order.
  const order = layout.panels
    .map((p, i) => ({ p, i }))
    .sort((a, b) => (a.p.zIndex ?? 0) - (b.p.zIndex ?? 0) || a.i - b.i)
    .map((e) => e.p);
  const placements: MultiPanelPlacement[] = [];
  for (const panel of order) {
    const entry = scenes.get(panel.id);
    if (!entry) continue;
    const rect = contentRect(panel);
    const title = panelTitleBox(layout, panel, letters);
    placements.push({
      id: panel.id,
      label: letters.get(panel.id) ?? '',
      xMm: rect.x + entry.dx,
      yMm: rect.y + entry.dy,
      scene: withPanelInsets(entry.scene, panel, rect, typo),
      labelXMm: panel.xMm,
      labelYMm: panel.yMm,
      ...(title ? { title: panelTitleNodes(panel, title, typo) } : {}),
      frame: { xMm: panel.xMm, yMm: panel.yMm, widthMm: panel.widthMm, heightMm: panel.heightMm },
    });
  }

  const preset = BUILTIN_JOURNAL_ARTBOARDS[layout.journalPreset];
  const doc = composeMultiPanelFigure({
    title: layout.name,
    journalPreset: layout.journalPreset,
    widthMm: layout.widthMm ?? preset?.widthMm ?? 183,
    heightMm: layout.heightMm ?? preset?.heightMm ?? 120,
    panelLabelStyle: layout.panelLabelStyle,
    panelLabelSizePt: layout.panelLabelFontSizePt,
    // the panel letters are in the font of the figure
    typography: { fontFamily: typo.fontFamily },
    backgroundColor: layout.backgroundColor,
    panels: placements,
  });
  const warnings: string[] = [];
  for (const p of placements) for (const w of p.scene.metadata?.warnings ?? []) warnings.push(`${p.label || p.id}: ${w}`);
  if (warnings.length > 0 && doc.metadata) doc.metadata.warnings = warnings;
  return doc;
}

// ---------------------------------------------------------------------------
// Structures placed on a panel
// ---------------------------------------------------------------------------

export interface PanelInsetBox {
  inset: PanelInset;
  /** Figure mm. */
  x: number;
  y: number;
  w: number;
  h: number;
}

function insetBox(inset: PanelInset, rect: Rect, typo: TypographySpec): PanelInsetBox {
  const nat = moleculeNaturalSizeMm(inset.content, typo);
  const w = Math.min(nat.widthMm, rect.w);
  const h = Math.min(nat.heightMm, rect.h);
  // Centred where it was put, kept inside the panel.
  const at = (c: number, start: number, size: number, own: number) =>
    Math.max(start, Math.min(start + size - own, start + c * size - own / 2));
  return { inset, x: at(inset.cx, rect.x, rect.w, w), y: at(inset.cy, rect.y, rect.h, h), w, h };
}

/**
 * Where each structure placed on a panel sits (figure mm). It keeps its own bond length (smaller
 * only if the panel is smaller than it) and moves with the panel.
 */
export function panelInsetBoxes(
  layout: LayoutSpec,
  panel: LayoutPanel,
  letters: ReadonlyMap<string, string> = layoutPanelLetters(layout),
): PanelInsetBox[] {
  if (!panel.insets?.length) return [];
  const rect = figurePanelContentRect(layout, panel, letters);
  const typo = figureTypography(layout);
  return panel.insets.map((inset) => insetBox(inset, rect, typo));
}

/**
 * Where a structure put on a panel goes by default: the spot in the plot area (or the panel) where
 * it covers least of what is drawn there (points, curves, error bars, legend, labels), the one
 * nearest the top-right corner when several are free. `doc` is the figure as drawn now.
 */
export function suggestPanelInsetPlace(
  doc: SceneDocument,
  layout: LayoutSpec,
  panel: LayoutPanel,
  content: MoleculePanelContent,
  letters: ReadonlyMap<string, string> = layoutPanelLetters(layout),
): { cx: number; cy: number } {
  const rect = figurePanelContentRect(layout, panel, letters);
  const nat = moleculeNaturalSizeMm(content, figureTypography(layout));
  const w = Math.min(nat.widthMm, rect.w);
  const h = Math.min(nat.heightMm, rect.h);
  const plot = doc.metadata?.panels?.find((p) => p.panelId === panel.id)?.plotBoxMm;
  const area = plot && plot.width >= w && plot.height >= h ? plot : { x: rect.x, y: rect.y, width: rect.w, height: rect.h };

  // What is drawn on the panel, as boxes; lines and curves as 1 mm pieces so a trace across the
  // plot does not count as covering all of it.
  const ink: Array<{ x0: number; y0: number; x1: number; y1: number }> = [];
  const pad = 0.15;
  const addBox = (x0: number, y0: number, x1: number, y1: number) => {
    if ([x0, y0, x1, y1].every(Number.isFinite)) ink.push({ x0: x0 - pad, y0: y0 - pad, x1: x1 + pad, y1: y1 + pad });
  };
  const addSeg = (xa: number, ya: number, xb: number, yb: number) => {
    const n = Math.min(400, Math.max(1, Math.ceil(Math.hypot(xb - xa, yb - ya))));
    for (let i = 0; i < n; i++) {
      const p = i / n;
      const q = (i + 1) / n;
      const x0 = xa + (xb - xa) * p;
      const y0 = ya + (yb - ya) * p;
      const x1 = xa + (xb - xa) * q;
      const y1 = ya + (yb - ya) * q;
      addBox(Math.min(x0, x1), Math.min(y0, y1), Math.max(x0, x1), Math.max(y0, y1));
    }
  };
  const walk = (n: SceneNode, tx: number, ty: number) => {
    if (n.kind === 'group') {
      for (const c of n.children) walk(c, tx + (n.translateX ?? 0), ty + (n.translateY ?? 0));
    } else if (n.kind === 'line') {
      addSeg(n.x1 + tx, n.y1 + ty, n.x2 + tx, n.y2 + ty);
    } else if (n.kind === 'polyline' || n.kind === 'polygon') {
      for (let i = 1; i < n.points.length; i++) {
        addSeg(n.points[i - 1][0] + tx, n.points[i - 1][1] + ty, n.points[i][0] + tx, n.points[i][1] + ty);
      }
    } else if (n.kind === 'path') {
      let prev: [number, number] | null = null;
      for (const c of n.commands) {
        if (c.op === 'Z') continue;
        const pt: [number, number] = [c.x + tx, c.y + ty];
        if (prev && c.op !== 'M') addSeg(prev[0], prev[1], pt[0], pt[1]);
        else addBox(pt[0], pt[1], pt[0], pt[1]);
        prev = pt;
      }
    } else {
      const bb = sceneNodeBounds(n, tx, ty);
      if (bb) addBox(bb.minX, bb.minY, bb.maxX, bb.maxY);
    }
  };
  for (const layer of doc.layers) {
    if (layer.id === 'background' || layer.id === 'grid' || layer.id === 'axes') continue;
    for (const n of layer.nodes) if (n.kind === 'group' && n.dataAttr?.panelId === panel.id) walk(n, 0, 0);
  }

  const m = 0.8;
  const steps = (start: number, size: number, own: number) => {
    const lo = start + m;
    const hi = start + size - own - m;
    if (hi <= lo) return [start + (size - own) / 2];
    return Array.from({ length: 9 }, (_, i) => lo + ((hi - lo) * i) / 8);
  };
  let best = { score: Infinity, dist: Infinity, x: rect.x + (rect.w - w) / 2, y: rect.y + (rect.h - h) / 2 };
  for (const y of steps(area.y, area.height, h)) {
    for (const x of steps(area.x, area.width, w)) {
      let score = 0;
      for (const b of ink) {
        const ox = Math.min(x + w, b.x1) - Math.max(x, b.x0);
        const oy = Math.min(y + h, b.y1) - Math.max(y, b.y0);
        if (ox > 0 && oy > 0) score += ox * oy;
      }
      score = Math.round(score * 20) / 20;
      const dist = Math.hypot(area.x + area.width - (x + w), y - area.y);
      if (score < best.score || (score === best.score && dist < best.dist)) best = { score, dist, x, y };
    }
  }
  const frac = (v: number) => Math.round(Math.max(0, Math.min(1, v)) * 1000) / 1000;
  return { cx: frac((best.x + w / 2 - rect.x) / rect.w), cy: frac((best.y + h / 2 - rect.y) / rect.h) };
}

/** The panel's drawing with its structures on top (a copy; the panel's own scene is untouched). */
function withPanelInsets(scene: SceneDocument, panel: LayoutPanel, rect: Rect, typo: TypographySpec): SceneDocument {
  if (!panel.insets?.length) return scene;
  const groups: SceneNode[] = panel.insets.map((inset) => {
    const b = insetBox(inset, rect, typo);
    const drawn = buildMoleculePanelScene(`${panel.id}-inset-${inset.id}`, inset.content, b.w, b.h, typo);
    const children: SceneNode[] = [];
    if (inset.background) {
      children.push({ kind: 'rect', x: 0, y: 0, width: b.w, height: b.h, fill: typo.backgroundColor || '#FFFFFF', stroke: 'none' });
    }
    for (const layer of drawn.layers) for (const n of layer.nodes) children.push(n);
    return {
      kind: 'group',
      id: `${panel.id}-inset-${inset.id}`,
      translateX: b.x - rect.x,
      translateY: b.y - rect.y,
      children,
      dataAttr: { role: 'panel-inset', insetId: inset.id },
    };
  });
  const has = scene.layers.some((l) => l.id === 'annotations');
  return {
    ...scene,
    layers: has
      ? scene.layers.map((l) => (l.id === 'annotations' ? { ...l, nodes: [...l.nodes, ...groups] } : l))
      : [...scene.layers, { id: 'annotations', nodes: groups }],
  };
}

/** Rough width of a text block, for UI sizing of new text panels. */
export function estimateTextPanelSizeMm(text: string, fontSizePt = 8): { widthMm: number; heightMm: number } {
  const lines = text.split(/\r?\n/);
  const w = maxOfAll(10, lines.map((l) => estimateTextWidthMm(l, fontSizePt)));
  return { widthMm: w + 2, heightMm: lines.length * fontSizePt * PT_TO_MM * 1.2 + 2 };
}

/** Parse a data-URI mime type (exported for renderers needing to check image types). */
export const dataUriMimeType = parseDataUriMime;

// ---------------------------------------------------------------------------
// Legend dragging in a figure
// ---------------------------------------------------------------------------

export interface FigureLegendHit {
  /** Legend box on the page (figure mm). */
  bounds: { x: number; y: number; width: number; height: number };
  /** The legend's position inside its graph (graph mm), as `legend.offsetMm` stores it. */
  offsetMm: { x: number; y: number };
}

/** Find the legend of a graph panel in a composed figure scene. */
export function findPanelLegend(doc: SceneDocument, panelId: string): FigureLegendHit | null {
  let found: { node: SceneNode; tx: number; ty: number } | null = null;
  const walk = (n: SceneNode, tx: number, ty: number, inPanel: boolean) => {
    if (found) return;
    const mine = inPanel || n.dataAttr?.panelId === panelId;
    if (mine && n.dataAttr?.role === 'legend') {
      found = { node: n, tx, ty };
      return;
    }
    if (n.kind === 'group') {
      for (const c of n.children) walk(c, tx + (n.translateX ?? 0), ty + (n.translateY ?? 0), mine);
    }
  };
  for (const layer of doc.layers) {
    if (layer.id !== 'legend') continue;
    for (const n of layer.nodes) walk(n, 0, 0, false);
  }
  if (!found) return null;
  const { node, tx, ty } = found as { node: SceneNode; tx: number; ty: number };
  const x = Number(node.dataAttr?.xMm);
  const y = Number(node.dataAttr?.yMm);
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  const sub: SceneDocument = {
    ...doc,
    layers: [{ id: 'legend', nodes: [{ kind: 'group', translateX: tx, translateY: ty, children: [node] }] }],
  };
  const b = sceneContentBounds(sub);
  if (!b) return null;
  return { bounds: { x: b.minX, y: b.minY, width: b.maxX - b.minX, height: b.maxY - b.minY }, offsetMm: { x, y } };
}

/**
 * New `legend.offsetMm` after dragging a legend by (dx, dy) figure mm. `scale` is the panel's
 * drawn size over the graph's own size (1 when the graph is drawn at the panel size). The
 * legend is kept inside the panel rectangle.
 */
export function legendOffsetAfterDrag(
  hit: FigureLegendHit,
  dxMm: number,
  dyMm: number,
  panelRect: { xMm: number; yMm: number; widthMm: number; heightMm: number },
  scale = 1,
): { x: number; y: number } {
  const s = scale > 0 ? scale : 1;
  const minDx = panelRect.xMm - hit.bounds.x;
  const maxDx = panelRect.xMm + panelRect.widthMm - (hit.bounds.x + hit.bounds.width);
  const minDy = panelRect.yMm - hit.bounds.y;
  const maxDy = panelRect.yMm + panelRect.heightMm - (hit.bounds.y + hit.bounds.height);
  const dx = Math.max(Math.min(minDx, 0), Math.min(Math.max(maxDx, 0), dxMm));
  const dy = Math.max(Math.min(minDy, 0), Math.min(Math.max(maxDy, 0), dyMm));
  const r = (v: number) => Math.round(v * 100) / 100;
  return { x: r(hit.offsetMm.x + dx / s), y: r(hit.offsetMm.y + dy / s) };
}
