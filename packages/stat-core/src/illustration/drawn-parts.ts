/**
 * The parts of an illustration that are drawn from their inputs each time: shapes, labels, arrows, ions,
 * membranes and markers. `drawPart` gives scene nodes on the page of the illustration, in mm.
 *
 * Line weights and text are in points and are never scaled with anything, so a line of 0.5 pt is 0.5 pt in
 * every export and Check Project sees a line or a label that is too small. A part of one color is drawn with
 * solid paint; a fill that runs from one color to another is a small drawing of its own.
 */

import { turnedDrawing } from '../scene/stored-drawing.js';
import type { VectorDrawing, VectorGradientStop, VectorLinearGradient, VectorPaint, VectorPathItem } from '../scene/vector.js';
import type { ArtworkPart, ArrowEnd, ArrowPart, DomainMapPart, TimelinePart, DrawnPart, IllustrationLook, IonPart, LabelPart, MarkerPart, MembranePart, OrganellePart, PartPlace, ProteinPart, PtmPart, PartGlow, PartShadow, PartStyle, ShapePart, StrandPart, TopologyPart } from '../schema/illustration-types.js';
import { layoutOrganelle, layoutStrand, type BioPiece } from './biology.js';
import { layoutProtein } from './proteins.js';
import { layoutPtm } from './ptm.js';
import { estimateTextWidthMm } from '../scene/layout.js';
import { DOMAIN_MAP_DEFAULTS, DOMAIN_MARK, layoutDomainMap, type DomainMapBox } from './domain-map.js';
import { chainCurves, layoutTopology, type TopologyCurve } from './topology.js';
import type { DiagramText } from './diagram-text.js';
import { layoutTimeline, type TimelineBox } from './timeline.js';
import { PT_TO_MM, type PathCommand, type SceneNode, type ScenePathNode } from '../scene/types.js';
import { darker, lighter, mixColors } from '../structure/draw-colors.js';
import { movedCommands, silhouetteOfNodes } from './silhouette.js';
import { round3 } from '../structure/draw-paths.js';
import { arrowEndMm, drawnCommands, lineBack, lineBeside, pairGapMm, ionPlaces, LABEL_SIZE_PT, labelSize, lineLength, linePath, lineThrough, membraneLine, ovalLine, partBox, partLine, partToPage, pointOnLine, ptmSiteText, roundedLine, trimLine, walkLine, type Line, type Point } from './part-geometry.js';

/** What is the same for every part of one drawing. */
export interface DrawPartContext {
  look: IllustrationLook;
  /** The color of text and plain lines, and the paper. */
  ink: string;
  paper: string;
  fontFamily?: string;
  /**
   * For a membrane: tells whether a point of the page is under a part that rides it, so that no lipid is drawn
   * there. `reach` (mm) widens the part.
   */
  covered?: (x: number, y: number, reach: number) => boolean;
  /** For art from a file: the stored drawing of an asset, or null when it is missing or damaged. */
  picture?: (assetId: string) => VectorDrawing | null;
  /** The picture is one step of a drag: the edge of a shadow or a glow may be rougher, so that the drag runs smoothly. */
  draft?: boolean;
}

export interface DrawnPartNodes {
  /** In the order of the parts, with everything else of the drawing. */
  art: SceneNode[];
  /** On top of all parts: the text of labels and their leader lines. */
  top: SceneNode[];
}

/** Line weights, points. */
export const SHAPE_LINE_PT = 0.5;
export const ARROW_LINE_PT = 0.75;
export const LEADER_LINE_PT = 0.35;
/** Fill of a shape that has none of its own, and the color of a membrane that has none. */
export const SHAPE_FILL = '#dfe6ee';
export const MEMBRANE_COLOR = '#d8ccb6';
/** The color of the tails of lipids with heads of this color, when they have none of their own. */
export const lipidTailColor = (heads: string): string => darker(heads, 0.25);

const mm = (points: number): number => Math.round(points * PT_TO_MM * 1e5) / 1e5;
const dashes = (points: number): number[] => [round3(Math.max(1.2, 3 * points) * PT_TO_MM), round3(Math.max(0.9, 2.2 * points) * PT_TO_MM)];

interface Paint {
  fill: string;
  stroke: string;
  weight: number;
  dashed: boolean;
}
/** `none` as a color means that there is none. */
function paintOf(style: PartStyle | undefined, look: IllustrationLook, defaults: { fill: string; stroke: string; weight: number }, paper: string): Paint {
  const own = style?.fill ?? defaults.fill;
  const fill = own === 'none' ? 'none' : look === 'line' ? paper : own;
  return { fill, stroke: style?.stroke ?? defaults.stroke, weight: style?.strokeWidthPt ?? defaults.weight, dashed: style?.dashed === true };
}
function pathNode(commands: PathCommand[], paint: { fill?: string; stroke?: string; weight?: number; dashed?: boolean }, opacity?: number): ScenePathNode[] {
  if (commands.length < 2) return [];
  const stroked = paint.stroke !== undefined && paint.stroke !== 'none' && (paint.weight ?? 0) > 0;
  return [
    {
      kind: 'path',
      commands,
      fill: paint.fill ?? 'none',
      ...(stroked ? { stroke: paint.stroke, strokeWidth: mm(paint.weight!), strokeLinejoin: 'round' as const, strokeLinecap: 'round' as const } : { stroke: 'none' }),
      ...(stroked && paint.dashed ? { strokeDasharray: dashes(paint.weight!), strokeLinecap: 'butt' as const } : {}),
      ...(opacity !== undefined && opacity < 1 ? { opacity } : {}),
    },
  ];
}
/** The box of an outline on the page, with the handles of its curves. */
function commandBox(commands: PathCommand[]): { x0: number; y0: number; x1: number; y1: number } {
  const b = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
  const take = (x: number, y: number): void => {
    [b.x0, b.y0, b.x1, b.y1] = [Math.min(b.x0, x), Math.min(b.y0, y), Math.max(b.x1, x), Math.max(b.y1, y)];
  };
  for (const c of commands) {
    if (c.op === 'Z') continue;
    take(c.x, c.y);
    if (c.op === 'C') take(c.x2, c.y2);
    if (c.op === 'C' || c.op === 'Q') take(c.x1, c.y1);
  }
  return Number.isFinite(b.x0) ? b : { x0: 0, y0: 0, x1: 0, y1: 0 };
}
/** A shape in its own frame and where it lies, for a fill that turns with it. */
interface FillFrame {
  place: PartPlace;
  box: { x0: number; y0: number; x1: number; y1: number };
}
/** How a fill runs: its second and third color, where its middle lies, and how much of the color is left at its end. */
interface FillRun {
  /** Absent: the fill keeps its color and only fades. */
  to?: string;
  via?: string;
  middle: number;
  end: number;
}
/** The run of a style. Null when it asks for one color that does not fade. */
function fillRunOf(style: PartStyle | undefined): FillRun | null {
  const end = Math.max(0, Math.min(1, style?.fillEndOpacity ?? 1));
  const to = style?.fillTo && style.fillTo !== 'none' ? style.fillTo : undefined;
  if (!to && end >= 1) return null;
  const via = to && style?.fillVia && style.fillVia !== 'none' ? style.fillVia : undefined;
  return { ...(to ? { to } : {}), ...(via ? { via } : {}), middle: Math.max(0.05, Math.min(0.95, style?.fillMiddle ?? 0.5)), end };
}
/** The stops of a run from one color to another, perhaps by way of a third. A fade is even along the run, wherever the middle color lies. */
function runStops(run: FillRun, from: string, to: string | undefined, via: string | undefined): VectorGradientStop[] {
  const last = to ?? from;
  const left = (opacity: number): { opacity?: number } => (opacity < 1 ? { opacity: round3(opacity) } : {});
  if (via === undefined && Math.abs(run.middle - 0.5) <= 1e-6) return [{ offset: 0, color: from }, { offset: 1, color: last, ...left(run.end) }];
  return [{ offset: 0, color: from }, { offset: round3(run.middle), color: via ?? mixColors(from, last, 0.5), ...left(1 - (1 - run.end) * run.middle) }, { offset: 1, color: last, ...left(run.end) }];
}
/** The color and how much of it there is at a place along a run, 0 to 1. */
function stopAt(stops: readonly VectorGradientStop[], t: number): { color: string; opacity: number } {
  const at = Math.max(0, Math.min(1, t));
  let i = 1;
  while (i < stops.length - 1 && stops[i].offset < at) i++;
  const [a, b] = [stops[i - 1], stops[i]];
  const k = b.offset > a.offset ? Math.max(0, Math.min(1, (at - a.offset) / (b.offset - a.offset))) : 1;
  return { color: mixColors(a.color, b.color, k), opacity: (a.opacity ?? 1) + ((b.opacity ?? 1) - (a.opacity ?? 1)) * k };
}
/** Where a fill runs on the page: a paint for any stops, and how far along the run a point of the page lies (0 to 1). */
interface FillGeometry {
  paint: (stops: VectorGradientStop[]) => VectorPaint;
  at: (x: number, y: number) => number;
}
/**
 * Where the fill of a style runs. Straight: along `fillAngleDeg` in the frame of the part, from one end of the
 * part to the other (or, for a drawing made before there was an angle, down, up, right or left on the page).
 * Round: from the middle of the part out to its edge, as an oval of the part's own width and height; or, with
 * `fillFrom`, a circle about that point that reaches the farthest point of the outline.
 */
function fillGeometry(style: PartStyle | undefined, commands: readonly PathCommand[], frame?: FillFrame): FillGeometry {
  const b = commandBox(commands as PathCommand[]);
  const six = (v: number): number => Math.round(v * 1e6) / 1e6 + 0;
  const round = (m: [number, number, number, number, number, number]): FillGeometry => {
    const det = m[0] * m[3] - m[1] * m[2] || 1e-9;
    return {
      paint: (stops) => ({ type: 'radial', cx: 0, cy: 0, r: 1, stops, transform: m }),
      at: (x, y) => Math.hypot((m[3] * (x - m[4]) - m[2] * (y - m[5])) / det, (-m[1] * (x - m[4]) + m[0] * (y - m[5])) / det),
    };
  };
  const straight = (x1: number, y1: number, x2: number, y2: number): FillGeometry => {
    const [p, q] = [[round3(x1), round3(y1)], [round3(x2), round3(y2)]];
    const long = (q[0] - p[0]) ** 2 + (q[1] - p[1]) ** 2 || 1e-9;
    return { paint: (stops) => ({ type: 'linear', x1: p[0], y1: p[1], x2: q[0], y2: q[1], stops }), at: (x, y) => ((x - p[0]) * (q[0] - p[0]) + (y - p[1]) * (q[1] - p[1])) / long };
  };
  if (style?.fillKind === 'radial') {
    if (!frame) {
      const [rx, ry] = [Math.max(0.01, (b.x1 - b.x0) / 2), Math.max(0.01, (b.y1 - b.y0) / 2)];
      return round([round3(rx), 0, 0, round3(ry), round3((b.x0 + b.x1) / 2), round3((b.y0 + b.y1) / 2)]);
    }
    const { place, box } = frame;
    if (style.fillFrom) {
      // a circle about a point of the part, out to the farthest point of its outline
      const from = partToPage(place, [box.x0 + style.fillFrom[0] * (box.x1 - box.x0), box.y0 + style.fillFrom[1] * (box.y1 - box.y0)]);
      let r = 0;
      for (const c of commands) if (c.op !== 'Z') r = Math.max(r, Math.hypot(c.x - from[0], c.y - from[1]));
      r = Math.max(0.01, round3(r));
      return round([r, 0, 0, r, round3(from[0]), round3(from[1])]);
    }
    // a circle of radius 1 is made as wide and as high as the part, then turned and put where the part is
    const [rx, ry] = [Math.max(0.01, (box.x1 - box.x0) / 2), Math.max(0.01, (box.y1 - box.y0) / 2)];
    const middleAt = partToPage(place, [(box.x0 + box.x1) / 2, (box.y0 + box.y1) / 2]);
    const turn = ((place.turnDeg ?? 0) * Math.PI) / 180;
    const [c, s] = [Math.cos(turn), Math.sin(turn)];
    const flip = place.flipped ? -1 : 1;
    return round([six(flip * c * rx), six(flip * s * rx), six(-s * ry), six(c * ry), round3(middleAt[0]), round3(middleAt[1])]);
  }
  if (style?.fillAngleDeg === undefined || !frame) {
    const run = style?.fillRun ?? 'down';
    const [x1, y1, x2, y2] = run === 'down' ? [b.x0, b.y0, b.x0, b.y1] : run === 'up' ? [b.x0, b.y1, b.x0, b.y0] : run === 'right' ? [b.x0, b.y0, b.x1, b.y0] : [b.x1, b.y0, b.x0, b.y0];
    return straight(x1, y1, x2, y2);
  }
  // from the corner of the part's box that lies farthest back along the direction to the one farthest ahead
  const { place, box } = frame;
  const angle = (style.fillAngleDeg * Math.PI) / 180;
  const [ux, uy] = [Math.cos(angle), Math.sin(angle)];
  const [mx, my] = [(box.x0 + box.x1) / 2, (box.y0 + box.y1) / 2];
  const reach = (Math.abs(ux) * (box.x1 - box.x0)) / 2 + (Math.abs(uy) * (box.y1 - box.y0)) / 2;
  const [from, end] = [partToPage(place, [mx - ux * reach, my - uy * reach]), partToPage(place, [mx + ux * reach, my + uy * reach])];
  return straight(from[0], from[1], end[0], end[1]);
}
/**
 * The fill of a shape that runs from its color to a second one, perhaps by way of a third, or that fades out.
 * Null when the style asks for one color only.
 */
function runningFill(style: PartStyle | undefined, fill: string, commands: PathCommand[], frame?: FillFrame): VectorPaint | null {
  const run = fillRunOf(style);
  if (!run || fill === 'none') return null;
  if (run.end >= 1 && !run.via && run.to!.toLowerCase() === fill.toLowerCase()) return null;
  return fillGeometry(style, commands, frame).paint(runStops(run, fill, run.to, run.via));
}
/** The inside of an outline with a paint that is more than one color, as a small drawing of one path. */
function fillNode(commands: PathCommand[], paint: VectorPaint, opacity?: number): SceneNode {
  const b = commandBox(commands);
  const pad = 0.2;
  const drawing: VectorDrawing = { viewBox: { x: b.x0 - pad, y: b.y0 - pad, width: b.x1 - b.x0 + 2 * pad, height: b.y1 - b.y0 + 2 * pad }, warnings: [], items: [{ type: 'path', commands, fill: paint, stroke: null }] };
  return { kind: 'vector', x: round3(b.x0 - pad), y: round3(b.y0 - pad), width: round3(b.x1 - b.x0 + 2 * pad), height: round3(b.y1 - b.y0 + 2 * pad), drawing, ...(opacity !== undefined && opacity < 1 ? { opacity } : {}) };
}
/** What a shadow and a glow are when they are first switched on. */
export const DEFAULT_SHADOW: PartShadow = { dxMm: 0.6, dyMm: 0.6, blurMm: 0.8, color: '#000000', strength: 0.3 };
export const DEFAULT_GLOW: PartGlow = { sizeMm: 1, color: '#f2c14e', strength: 0.6 };
/** How many copies of an outline make a soft edge. */
const SOFT_LAYERS = 6;
/**
 * A soft copy of an outline: the outline again and again, each time with a wider line and all of them faint, so
 * that together they are `strength` dark at the outline and fade out over `spreadMm`. No filter is used, so every
 * kind of export draws it the same.
 */
function softLayers(commands: PathCommand[], filled: boolean, look: { color: string; strength: number; spreadMm: number; lineMm: number; dxMm?: number; dyMm?: number }, opacity?: number): ScenePathNode[] {
  const strength = Math.max(0, Math.min(0.98, look.strength * (opacity ?? 1)));
  if (strength <= 0 || commands.length < 2) return [];
  const [dx, dy] = [look.dxMm ?? 0, look.dyMm ?? 0];
  const moved = !dx && !dy ? commands : commands.map((c): PathCommand => {
    if (c.op === 'Z') return c;
    const at = { x: round3(c.x + dx), y: round3(c.y + dy) };
    if (c.op === 'C') return { op: 'C', x1: round3(c.x1 + dx), y1: round3(c.y1 + dy), x2: round3(c.x2 + dx), y2: round3(c.y2 + dy), ...at };
    if (c.op === 'Q') return { op: 'Q', x1: round3(c.x1 + dx), y1: round3(c.y1 + dy), ...at };
    return { op: c.op, ...at };
  });
  const n = look.spreadMm > 0.02 ? SOFT_LAYERS : 1;
  const each = Math.round((1 - Math.pow(1 - strength, 1 / n)) * 10000) / 10000;
  const out: ScenePathNode[] = [];
  for (let i = n; i >= 1; i--) {
    const width = look.lineMm + (n === 1 ? 0 : (2 * look.spreadMm * i) / n);
    out.push({ kind: 'path', commands: moved, fill: filled ? look.color : 'none', ...(width > 0 ? { stroke: look.color, strokeWidth: round3(width), strokeLinejoin: 'round' as const, strokeLinecap: 'round' as const } : { stroke: 'none' }), opacity: each });
  }
  return out;
}
/** What lies behind a shape: its shadow, then its glow. `commands` is its outline on the page. */
export function effectsBehind(commands: PathCommand[], style: PartStyle | undefined, filled: boolean, lineMm: number): ScenePathNode[] {
  const out: ScenePathNode[] = [];
  const { shadow, glow } = style ?? {};
  if (shadow) out.push(...softLayers(commands, filled, { color: shadow.color, strength: shadow.strength, spreadMm: shadow.blurMm, lineMm, dxMm: shadow.dxMm, dyMm: shadow.dyMm }, style?.opacity));
  // a glow is around the outline only, so that a shape one can see through is not tinted by it
  if (glow && glow.sizeMm > 0) out.push(...softLayers(commands, false, { color: glow.color, strength: glow.strength, spreadMm: glow.sizeMm, lineMm }, style?.opacity));
  return out;
}
const circleCommands = (x: number, y: number, r: number): PathCommand[] => linePath(ovalLine(2 * r, 2 * r), (p) => [p[0] + x, p[1] + y]);

/**
 * A free outline, as art converted to shapes gives it. It is drawn as a small drawing of one path, which keeps
 * holes and several stretches as they are in every kind of export.
 */
function drawPathShape(part: ShapePart & { params: { shape: 'path' } }, place: PartPlace, ctx: DrawPartContext): SceneNode[] {
  const p = part.params;
  const filled = p.commands.some((c) => c.op === 'Z') || (part.style?.fill !== undefined && part.style.fill !== 'none');
  const paint = paintOf(part.style, ctx.look, { fill: filled ? SHAPE_FILL : 'none', stroke: 'none', weight: SHAPE_LINE_PT }, ctx.paper);
  const stroked = paint.stroke !== 'none' && paint.weight > 0;
  const to = (x: number, y: number): Point => partToPage(place, [x, y]);
  const commands = drawnCommands(p.commands).map((c): PathCommand => {
    if (c.op === 'Z') return c;
    const [x, y] = to(c.x, c.y);
    if (c.op === 'C') return { op: 'C', x1: to(c.x1, c.y1)[0], y1: to(c.x1, c.y1)[1], x2: to(c.x2, c.y2)[0], y2: to(c.x2, c.y2)[1], x, y };
    if (c.op === 'Q') return { op: 'Q', x1: to(c.x1, c.y1)[0], y1: to(c.x1, c.y1)[1], x, y };
    return { op: c.op, x, y };
  });
  const corners = (() => {
    const b = partBox(part);
    return [to(b.x0, b.y0), to(b.x1, b.y0), to(b.x1, b.y1), to(b.x0, b.y1)];
  })();
  const pad = (stroked ? mm(paint.weight) : 0) + 0.2;
  const [x0, y0] = [Math.min(...corners.map((c) => c[0])) - pad, Math.min(...corners.map((c) => c[1])) - pad];
  const [x1, y1] = [Math.max(...corners.map((c) => c[0])) + pad, Math.max(...corners.map((c) => c[1])) + pad];
  const drawing: VectorDrawing = {
    viewBox: { x: x0, y: y0, width: x1 - x0, height: y1 - y0 },
    warnings: [],
    items: [
      {
        type: 'path',
        commands,
        fill: paint.fill === 'none' ? null : ((ctx.look !== 'line' ? runningFill(part.style, paint.fill, commands, { place, box: partBox(part) }) : null) ?? { type: 'solid', color: paint.fill }),
        ...(p.evenOdd ? { fillRule: 'evenodd' as const } : {}),
        stroke: stroked ? { paint: { type: 'solid', color: paint.stroke }, width: mm(paint.weight), lineJoin: 'round', lineCap: 'round', ...(paint.dashed ? { dash: dashes(paint.weight) } : {}) } : null,
      },
    ],
  };
  return [...effectsBehind(commands, part.style, filled && paint.fill !== 'none', stroked ? mm(paint.weight) : 0), { kind: 'vector', x: round3(x0), y: round3(y0), width: round3(x1 - x0), height: round3(y1 - y0), drawing, ...(part.style?.opacity !== undefined && part.style.opacity < 1 ? { opacity: part.style.opacity } : {}) }];
}

function drawShape(part: ShapePart, place: PartPlace, ctx: DrawPartContext): SceneNode[] {
  if (part.params.shape === 'path') return drawPathShape(part as ShapePart & { params: { shape: 'path' } }, place, ctx);
  const line = partLine(part)!;
  const open = !line.closed;
  const paint = paintOf(part.style, ctx.look, { fill: open ? 'none' : SHAPE_FILL, stroke: ctx.ink, weight: SHAPE_LINE_PT }, ctx.paper);
  const to = (p: Readonly<Point>): Point => partToPage(place, p);
  const outline = linePath(line, to);
  const lineMm = paint.stroke !== 'none' && paint.weight > 0 ? mm(paint.weight) : 0;
  const out: SceneNode[] = effectsBehind(outline, part.style, !open && paint.fill !== 'none', lineMm);
  // a fill of two colors is drawn as a small drawing under the line of the shape
  const run = !open && ctx.look !== 'line' ? runningFill(part.style, paint.fill, outline, { place, box: partBox(part) }) : null;
  if (run) out.push(fillNode(outline, run, part.style?.opacity));
  out.push(...pathNode(outline, { ...paint, fill: open || run ? 'none' : paint.fill }, part.style?.opacity));
  if (ctx.look === 'soft' && !open && paint.fill !== 'none' && !run) {
    // a paler shape inside, toward the upper left: a little depth without a gradient
    const b = partBox(part);
    const [w, h] = [b.x1 - b.x0, b.y1 - b.y0];
    const inset = Math.min(w, h) * 0.16;
    if (inset > 0.15) {
      const [cx, cy] = [(b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2];
      const [sx, sy] = [(w - 2 * inset) / w, (h - 2 * inset) / h];
      const inner = (p: Readonly<Point>): Point => to([cx + (p[0] - cx) * sx - inset * 0.3, cy + (p[1] - cy) * sy - inset * 0.3]);
      out.push(...pathNode(linePath(line, inner), { fill: lighter(paint.fill, 0.26) }, part.style?.opacity));
    }
  }
  return out;
}

function drawEnd(kind: ArrowEnd | undefined, tip: Point, along: Point, color: string, weight: number, size: number): SceneNode[] {
  if (!kind || kind === 'none') return [];
  const [ax, ay] = along;
  const [nx, ny] = [-ay, ax];
  if (kind === 'arrow') {
    const half = size * 0.42;
    const back: Point = [tip[0] - ax * size, tip[1] - ay * size];
    const commands: PathCommand[] = [
      { op: 'M', x: round3(tip[0]), y: round3(tip[1]) },
      { op: 'L', x: round3(back[0] + nx * half), y: round3(back[1] + ny * half) },
      { op: 'L', x: round3(back[0] - nx * half), y: round3(back[1] - ny * half) },
      { op: 'Z' },
    ];
    return pathNode(commands, { fill: color });
  }
  if (kind === 'half-left' || kind === 'half-right') {
    // one barb; on its other side the edge of the line runs on to the tip
    const [side, half, edge] = [kind === 'half-left' ? -1 : 1, size * 0.42, mm(weight) / 2];
    const back: Point = [tip[0] - ax * size, tip[1] - ay * size];
    const beside = (p: Readonly<Point>, by: number): { x: number; y: number } => ({ x: round3(p[0] + nx * side * by), y: round3(p[1] + ny * side * by) });
    return pathNode([{ op: 'M', ...beside(tip, -edge) }, { op: 'L', ...beside(back, half) }, { op: 'L', ...beside(back, -edge) }, { op: 'Z' }], { fill: color });
  }
  if (kind === 'bar') {
    const half = size * 0.6;
    return pathNode(
      [
        { op: 'M', x: round3(tip[0] + nx * half), y: round3(tip[1] + ny * half) },
        { op: 'L', x: round3(tip[0] - nx * half), y: round3(tip[1] - ny * half) },
      ],
      { stroke: color, weight },
    ).map((n) => ({ ...n, strokeLinecap: 'butt' as const }));
  }
  return pathNode(circleCommands(tip[0], tip[1], size * 0.3), { fill: color });
}

/** How far the corners of a right-angled arrow are rounded off, mm. */
export const ELBOW_CORNER_MM = 0.9;
function drawArrow(part: ArrowPart, place: PartPlace, ctx: DrawPartContext): SceneNode[] {
  const { points, curved } = part.params;
  const onPage = points.map((p) => partToPage(place, p));
  // an arrow that finds its way with right angles has its corners rounded off a little
  const whole = part.params.route === 'elbow' && curved !== true ? roundedLine(onPage, ELBOW_CORNER_MM) : lineThrough(onPage, curved === true);
  if (!whole.pieces.length) return [];
  const color = part.style?.stroke ?? ctx.ink;
  const weight = part.style?.strokeWidthPt ?? ARROW_LINE_PT;
  const size = arrowEndMm(weight, part.params.endScale);
  const one = (line: Line, head: ArrowEnd, tail?: ArrowEnd): SceneNode[] => drawArrowLine(line, head, tail, { color, weight, size, dashed: part.style?.dashed, opacity: part.style?.opacity });
  if (!part.params.pair) return one(whole, part.params.head, part.params.tail);
  // there on the left of the way, back on its other side, as an equilibrium is written
  const half = pairGapMm(part.params, weight) / 2;
  const back = lineBack(lineBeside(whole, half));
  const less = ((1 - (part.params.backShare ?? 1)) * lineLength(back)) / 2;
  return [...one(lineBeside(whole, -half), part.params.head), ...one(less > 1e-6 ? trimLine(back, less, less) : back, part.params.head)];
}
function drawArrowLine(whole: Line, head: ArrowEnd, tail: ArrowEnd | undefined, look: { color: string; weight: number; size: number; dashed?: boolean; opacity?: number }): SceneNode[] {
  if (!whole.pieces.length) return [];
  const { color, weight, size } = look;
  const length = lineLength(whole);
  // the line ends inside an arrow head, so that its tip is sharp
  const under = (kind: ArrowEnd | undefined): number => (kind === 'arrow' || kind === 'half-left' || kind === 'half-right' ? Math.min(size * 0.7, length * 0.45) : 0);
  const shaft: Line = under(tail) || under(head) ? trimLine(whole, under(tail), under(head)) : whole;
  const start = pointOnLine(whole, 0)!;
  const end = pointOnLine(whole, 1)!;
  const first = whole.pieces[0];
  const last = whole.pieces[whole.pieces.length - 1];
  // the way the line leaves its ends
  const way = (a: Readonly<Point>, b: Readonly<Point>, fallback: Point): Point => {
    const m = Math.hypot(b[0] - a[0], b[1] - a[1]);
    return m > 1e-9 ? [(b[0] - a[0]) / m, (b[1] - a[1]) / m] : fallback;
  };
  const headWay = way(last[2], last[3], end.along);
  const tailWay = way(first[1], first[0], [-start.along[0], -start.along[1]]);
  return [
    ...pathNode(linePath(shaft), { stroke: color, weight, dashed: look.dashed }, look.opacity).map((n) => ({ ...n, strokeLinecap: 'butt' as const })),
    ...drawEnd(tail, first[0], tailWay, color, weight, size),
    ...drawEnd(head, last[3], headWay, color, weight, size),
  ];
}

function drawIon(part: IonPart, place: PartPlace, ctx: DrawPartContext): SceneNode[] {
  const places = ionPlaces(part.params);
  if (places.length === 1) return drawBall(part, place.xMm, place.yMm, ctx, part.params.label);
  return places.flatMap((p) => drawBall(part, ...partToPage(place, p), ctx));
}
function drawBall(part: IonPart, x: number, y: number, ctx: DrawPartContext, label?: string): SceneNode[] {
  const { radiusMm: r, color } = part.params;
  const line = part.style?.stroke ?? darker(color, 0.35);
  const out: SceneNode[] = [
    {
      kind: 'circle',
      cx: round3(x),
      cy: round3(y),
      r: round3(r),
      fill: ctx.look === 'line' ? ctx.paper : (part.style?.fill ?? color),
      stroke: line,
      strokeWidth: mm(part.style?.strokeWidthPt ?? SHAPE_LINE_PT),
      ...(part.style?.opacity !== undefined && part.style.opacity < 1 ? { opacity: part.style.opacity } : {}),
    },
  ];
  if (ctx.look === 'soft' && r > 0.4) out.push({ kind: 'circle', cx: round3(x - r * 0.28), cy: round3(y - r * 0.28), r: round3(r * 0.36), fill: lighter(color, 0.5), stroke: 'none' });
  if (label?.trim()) {
    out.push({
      kind: 'text',
      x: round3(x + r + 0.6),
      y: round3(y),
      text: label,
      fontSizePt: LABEL_SIZE_PT,
      ...(ctx.fontFamily ? { fontFamily: ctx.fontFamily } : {}),
      fill: ctx.ink,
      textAnchor: 'start',
      dominantBaseline: 'central',
    });
  }
  return out;
}

function drawMarker(part: MarkerPart, place: PartPlace, ctx: DrawPartContext): SceneNode[] {
  const { mark, sizeMm, color } = part.params;
  const r = sizeMm / 2;
  const [x, y] = [place.xMm, place.yMm];
  const opacity = part.style?.opacity;
  // a thin edge in the color of the paper, so that the mark reads on a molecule of any color
  const edge = { stroke: ctx.paper, weight: LEADER_LINE_PT };
  if (mark === 'ring') return pathNode(circleCommands(x, y, r), { stroke: color, weight: part.style?.strokeWidthPt ?? 1 }, opacity);
  if (mark === 'dot') return pathNode(circleCommands(x, y, r), { fill: color, ...edge }, opacity);
  const corners: Point[] = [];
  const n = mark === 'star' ? 10 : mark === 'triangle' ? 3 : 4;
  // a square stands on its side, a diamond on its corner
  const turn = mark === 'square' ? Math.PI / 4 : 0;
  for (let i = 0; i < n; i++) {
    const a = -Math.PI / 2 + turn + (2 * Math.PI * i) / n;
    const m = mark === 'star' && i % 2 ? r * 0.45 : r;
    corners.push(partToPage(place, [m * Math.cos(a), m * Math.sin(a)]));
  }
  return pathNode(linePath(lineThrough(corners, false, true)), { fill: color, ...edge }, opacity);
}

function drawLabel(part: LabelPart, place: PartPlace, ctx: DrawPartContext): SceneNode[] {
  const { text, sizePt = LABEL_SIZE_PT, color, bold, italic, align = 'center', leader, leaderTo } = part.params;
  // in its own font, else in that of the figure
  const family = part.params.fontFamily ?? ctx.fontFamily;
  const out: SceneNode[] = [];
  // the leader ends where the label is attached, or at its own free end
  const offset = part.attach ? (part.attach.offsetMm ?? [0, 0]) : undefined;
  const end: Point | null = !leader ? null : offset ? [place.xMm - offset[0], place.yMm - offset[1]] : leaderTo ? [place.xMm + leaderTo[0], place.yMm + leaderTo[1]] : null;
  if (end) {
    // from the edge of the text that looks at the end, with a little air
    const { widthMm: w, heightMm: h } = labelSize(part.params);
    const b = partBox(part);
    const [cx, cy] = [(b.x0 + b.x1) / 2, 0];
    const [dx, dy] = [end[0] - (place.xMm + cx), end[1] - (place.yMm + cy)];
    const length = Math.hypot(dx, dy);
    const [hw, hh] = [w / 2 + 0.5, h / 2 + 0.3];
    const reach = Math.min(Math.abs(dx) > 1e-9 ? hw / Math.abs(dx) : Infinity, Math.abs(dy) > 1e-9 ? hh / Math.abs(dy) : Infinity);
    if (length > 1e-6 && reach < 1) {
      out.push(
        ...pathNode(
          [
            { op: 'M', x: round3(place.xMm + cx + dx * reach), y: round3(place.yMm + cy + dy * reach) },
            { op: 'L', x: round3(end[0]), y: round3(end[1]) },
          ],
          { stroke: color ?? ctx.ink, weight: part.style?.strokeWidthPt ?? LEADER_LINE_PT, dashed: part.attach?.far === true || part.style?.dashed === true },
        ),
      );
    }
  }
  if (text.trim()) {
    out.push({
      kind: 'text',
      x: round3(place.xMm),
      y: round3(place.yMm),
      text,
      fontSizePt: sizePt,
      ...(family ? { fontFamily: family } : {}),
      ...(bold ? { fontWeight: 'bold' as const } : {}),
      ...(italic ? { fontStyle: 'italic' as const } : {}),
      fill: color ?? ctx.ink,
      textAnchor: align === 'left' ? 'start' : align === 'right' ? 'end' : 'middle',
      dominantBaseline: 'central',
      ...(place.turnDeg ? { rotateDeg: place.turnDeg } : {}),
      ...(part.style?.opacity !== undefined && part.style.opacity < 1 ? { opacity: part.style.opacity } : {}),
    });
  }
  return out;
}

/** A closed membrane with a fill has its inside in that color (the lumen of a store, the inside of a cell), under the membrane itself. */
function drawMembrane(part: MembranePart, place: PartPlace, ctx: DrawPartContext): SceneNode[] {
  const inside = part.style?.fill;
  const middle = membraneLine(part.params);
  const lumen = middle.closed && inside && inside !== 'none' && ctx.look !== 'line' ? pathNode(linePath(middle, (p) => partToPage(place, p)), { fill: inside }, part.style?.opacity) : [];
  // the lower side of a sheet is its inner one; of a closed membrane, the side its middle is on
  let inner: 1 | -1 = 1;
  if (middle.closed && part.params.lipids) {
    const walk = walkLine(middle, 1);
    const turn = walk.reduce((sum, w, i) => {
      const next = walk[(i + 1) % walk.length]!;
      return sum + w.point[0] * next.point[1] - next.point[0] * w.point[1];
    }, 0);
    inner = turn >= 0 ? 1 : -1;
  }
  return [...lumen, ...membraneBody(part, place, ctx, inner)];
}

/** `inner`: on which side of its line the inner leaflet is, 1 to the right of the way it runs (below a line from left to right). */
function membraneBody(part: MembranePart, place: PartPlace, ctx: DrawPartContext, inner: 1 | -1 = 1): SceneNode[] {
  const { thicknessMm: thickness, draw } = part.params;
  const color = part.params.color ?? MEMBRANE_COLOR;
  const middle = membraneLine(part.params);
  if (!middle.pieces.length || !(thickness > 0)) return [];
  const to = (p: Readonly<Point>): Point => partToPage(place, p);
  const opacity = part.style?.opacity;
  const dark = part.style?.stroke ?? darker(color, 0.38);
  const covered = ctx.covered;
  if (draw === 'line') {
    const weight = part.style?.strokeWidthPt ?? 1.5;
    if (!covered) return pathNode(linePath(middle, to), { stroke: dark, weight, dashed: part.style?.dashed }, opacity);
    return runs(middle, 0.3, (w) => !covered(...to(w.point), 0.2)).flatMap((run) => pathNode(polyline(run.map((w) => to(w.point))), { stroke: dark, weight, dashed: part.style?.dashed }, opacity));
  }
  if (draw === 'band') {
    const half = thickness / 2;
    const fill = ctx.look === 'line' ? ctx.paper : lighter(color, 0.45);
    const out: SceneNode[] = [];
    const whole = !covered && middle.closed;
    for (const run of runs(middle, 0.3, (w) => !covered?.(...to(w.point), 0.2))) {
      const side = (sign: number): Point[] => run.map((w) => to([w.point[0] - w.along[1] * half * sign, w.point[1] + w.along[0] * half * sign]));
      const [a, b] = [side(1), side(-1)];
      if (whole) {
        // a closed membrane is a ring: round the outer edge, then back round the inner one, which leaves the inside open
        out.push(...pathNode([...polyline([...a, a[0], b[0], ...[...b].reverse()]), { op: 'Z' }], { fill }, opacity));
        out.push(...pathNode([...polyline(a), { op: 'Z' }], { stroke: dark, weight: part.style?.strokeWidthPt ?? SHAPE_LINE_PT }, opacity));
        out.push(...pathNode([...polyline(b), { op: 'Z' }], { stroke: dark, weight: part.style?.strokeWidthPt ?? SHAPE_LINE_PT }, opacity));
      } else {
        out.push(...pathNode([...polyline([...a, ...b.reverse()]), { op: 'Z' }], { fill }, opacity));
        b.reverse();
        for (const edge of [a, b]) out.push(...pathNode(polyline(edge), { stroke: dark, weight: part.style?.strokeWidthPt ?? SHAPE_LINE_PT }, opacity));
      }
    }
    return out;
  }
  // lipids: a row of heads on each side, each with two tails toward the middle
  // a head is about a third of its half of the membrane, so that a tail is longer than its head
  const looks = part.params.lipids ?? {};
  const head = looks.headMm !== undefined ? Math.min(looks.headMm, thickness / 2) : Math.max(0.5, Math.min(2.4, thickness * 0.17));
  /** From the middle of one lipid to the next. */
  const step = looks.gapMm !== undefined ? Math.max(head * 0.5, head + looks.gapMm) : head * 1.12;
  const r = head / 2;
  const at = thickness / 2 - r;
  const tail = Math.max(0, at - r - thickness * 0.04);
  const walked = walkLine(middle, 0.1);
  /** The lipids of each color: heads and tails. */
  const kinds = new Map<string, { heads: PathCommand[]; tails: PathCommand[] }>();
  const kindOf = (c: string): { heads: PathCommand[]; tails: PathCommand[] } => {
    const known = kinds.get(c);
    if (known) return known;
    const made = { heads: [], tails: [] };
    kinds.set(c, made);
    return made;
  };
  const bed: SceneNode[] = [];
  const between = part.params.between;
  if (between || ctx.look === 'soft') {
    // a pale band under the tails; with a color between the lipids, that color from head to head, which hides
    // what lies behind the membrane. Only where both rows of lipids stand
    const half = between ? at : at - r;
    const fill = between ? (ctx.look === 'line' ? ctx.paper : between) : lighter(color, 0.6);
    const open = (w: Walked[number]): boolean => {
      if (!covered) return true;
      return [0, at, -at].every((d) => !covered(...to([w.point[0] - w.along[1] * d, w.point[1] + w.along[0] * d]), d ? r + 0.15 : 0.2));
    };
    for (const run of runs(middle, 0.3, open)) {
      const side = (sign: number): Point[] => run.map((w) => to([w.point[0] - w.along[1] * half * sign, w.point[1] + w.along[0] * half * sign]));
      const [a, b] = [side(1), side(-1)];
      // a closed membrane that is whole is a ring, without a slit where its line begins
      const seam = between && !covered && middle.closed ? [a[0], b[0]] : [];
      bed.push(...pathNode([...polyline([...a, ...seam, ...b.reverse()]), { op: 'Z' }], { fill }, opacity));
    }
  }
  for (const sign of [1, -1]) {
    const own = sign === inner && looks.innerColor ? looks.innerColor : color;
    const second = looks.second && (!looks.second.side || (looks.second.side === 'inner') === (sign === inner)) ? looks.second : undefined;
    let count = 0;
    let since = step / 2;
    let before: Point | null = null;
    for (const w of walked) {
      const n: Point = [-w.along[1] * sign, w.along[0] * sign];
      const c: Point = [w.point[0] + n[0] * at, w.point[1] + n[1] * at];
      if (before) since += Math.hypot(c[0] - before[0], c[1] - before[1]);
      before = c;
      if (since < step) continue;
      since = 0;
      // the second kind is spread evenly; on the other side it begins half a turn later
      const phase = sign === 1 ? 0 : 50;
      const share = second?.percent ?? 0;
      const { heads, tails } = kindOf(second && Math.floor((++count * share + phase) / 100) > Math.floor(((count - 1) * share + phase) / 100) ? second.color : own);
      const inner: Point = [c[0] - n[0] * (r + tail), c[1] - n[1] * (r + tail)];
      const [pc, pi] = [to(c), to(inner)];
      if (covered && (covered(pc[0], pc[1], r + 0.15) || covered(pi[0], pi[1], 0.15))) continue;
      heads.push(...circleCommands(pc[0], pc[1], r));
      for (const off of [-0.24, 0.24]) {
        const a = to([c[0] - n[0] * r * 0.9 + w.along[0] * head * off, c[1] - n[1] * r * 0.9 + w.along[1] * head * off]);
        const b = to([inner[0] + w.along[0] * head * off, inner[1] + w.along[1] * head * off]);
        tails.push({ op: 'M', x: round3(a[0]), y: round3(a[1]) }, { op: 'L', x: round3(b[0]), y: round3(b[1]) });
      }
    }
  }
  return [
    ...bed,
    ...[...kinds].flatMap(([c, k]) => pathNode(k.tails, { stroke: looks.tailColor ?? lipidTailColor(c), weight: LEADER_LINE_PT }, opacity)),
    ...[...kinds].flatMap(([c, k]) => pathNode(k.heads, { fill: ctx.look === 'line' ? ctx.paper : c, stroke: part.style?.stroke ?? darker(c, 0.38), weight: LEADER_LINE_PT }, opacity)),
  ];
}

type Walked = ReturnType<typeof walkLine>;
/** The stretches of a line where `shown` holds, as walked points. */
function runs(line: Line, step: number, shown: (w: Walked[number]) => boolean): Walked[] {
  const out: Walked[] = [];
  let run: Walked = [];
  for (const w of walkLine(line, step)) {
    if (shown(w)) run.push(w);
    else {
      if (run.length > 1) out.push(run);
      run = [];
    }
  }
  if (run.length > 1) out.push(run);
  return out;
}
function polyline(points: readonly Readonly<Point>[]): PathCommand[] {
  return points.map(([x, y], i): PathCommand => ({ op: i ? 'L' : 'M', x: round3(x), y: round3(y) }));
}

/** Line of the chain of a topology diagram, points. */
export const TOPOLOGY_LINE_PT = 1;
/** Dark enough that a name on it is written in the color of the paper. */
const isDark = (hex: string): boolean => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  return 0.299 * r! + 0.587 * g! + 0.114 * b! < 0.45;
};
/** Which end of a text is at its place. In a diagram that is mirrored the texts stay readable and run the other way. */
const textEnd = (anchor: 'start' | 'middle' | 'end', place: PartPlace): 'start' | 'middle' | 'end' => (!place.flipped || anchor === 'middle' ? anchor : anchor === 'start' ? 'end' : 'start');
/** A text of a diagram, as it is set for it. `fill` when it has no color of its own. */
function diagramText(t: DiagramText, place: PartPlace, ctx: DrawPartContext, fill: string, opacity: number, keepsSide = false): SceneNode[] {
  const [x, y] = partToPage(place, t.at);
  const look = t.look ?? {};
  const family = look.fontFamily ?? ctx.fontFamily;
  const turn = (place.turnDeg ?? 0) + (t.turn ?? 0);
  const lines = t.text.split('\n');
  // a second line stands below the first, as the text is turned
  const row = (look.sizePt ?? LABEL_SIZE_PT) * PT_TO_MM * 1.08;
  const down = (turn * Math.PI) / 180;
  return lines.map((text, i) => ({
    kind: 'text',
    x: round3(x - Math.sin(down) * row * (i - (lines.length - 1) / 2)),
    y: round3(y + Math.cos(down) * row * (i - (lines.length - 1) / 2)),
    text,
    fontSizePt: look.sizePt ?? LABEL_SIZE_PT,
    ...(family ? { fontFamily: family } : {}),
    fill: look.color ?? fill,
    ...(look.bold ? { fontWeight: 'bold' as const } : {}),
    ...(look.italic ? { fontStyle: 'italic' as const } : {}),
    ...(look.underline ? { underline: true } : {}),
    textAnchor: keepsSide ? t.anchor : textEnd(t.anchor, place),
    dominantBaseline: 'central',
    ...(turn ? { rotateDeg: turn } : {}),
    ...(opacity < 1 ? { opacity: round3(opacity) } : {}),
  }));
}
function drawTopology(part: TopologyPart, place: PartPlace, ctx: DrawPartContext): SceneNode[] {
  const layout = layoutTopology(part.params);
  const to = (p: Readonly<Point>): Point => partToPage(place, p);
  const opacity = part.style?.opacity;
  const weight = part.style?.strokeWidthPt ?? TOPOLOGY_LINE_PT;
  const out: SceneNode[] = [];
  if (layout.membrane) {
    const m = layout.membrane;
    const sheet: MembranePart = { ...part, type: 'membrane', params: { form: 'sheet', points: [[m.x0, 0], [m.x1, 0]], thicknessMm: m.thicknessMm, draw: m.draw, ...(m.color ? { color: m.color } : {}), ...(m.between ? { between: m.between } : {}), ...(m.lipids ? { lipids: m.lipids } : {}) }, ...(opacity !== undefined ? { style: { opacity } } : { style: {} }) };
    out.push(...membraneBody(sheet, place, { ...ctx, covered: undefined }, part.params.outsideDown ? -1 : 1));
  }
  const curve = (c: TopologyCurve): PathCommand[] => {
    const [a, b, d, e] = c.map((p) => to(p).map(round3)) as [Point, Point, Point, Point];
    return [{ op: 'M', x: a[0], y: a[1] }, { op: 'C', x1: b[0], y1: b[1], x2: d[0], y2: d[1], x: e[0], y: e[1] }];
  };
  for (const l of layout.links) out.push(...pathNode(chainCurves(l).flatMap(curve), { stroke: l.color, weight }, opacity));
  // a domain that is a stretch of the chain: the chain itself, thick
  for (const s of layout.stretches) out.push(...pathNode(s.curves.flatMap(curve), { stroke: s.color, weight: Math.max(weight * 3, 3) }, opacity));
  for (const p of layout.pores) out.push(...pathNode(curve(p.curve), { stroke: p.color, weight }, opacity));
  for (const h of [...layout.helices, ...layout.domains]) {
    const { x0, y0, x1, y1 } = h.box;
    if ('shape' in h && h.shape === 'oval') {
      const [cx, cy, rx, ry] = [(x0 + x1) / 2, (y0 + y1) / 2, (x1 - x0) / 2, (y1 - y0) / 2];
      const k = 0.5523;
      const at = (u: number, v: number): Point => to([cx + u * rx, cy + v * ry]).map(round3) as Point;
      const bend = (a: Point, b: Point, c: Point): PathCommand => ({ op: 'C', x1: a[0], y1: a[1], x2: b[0], y2: b[1], x: c[0], y: c[1] });
      const begin = at(1, 0);
      const oval: PathCommand[] = [{ op: 'M', x: begin[0], y: begin[1] }, bend(at(1, k), at(k, 1), at(0, 1)), bend(at(-k, 1), at(-1, k), at(-1, 0)), bend(at(-1, -k), at(-k, -1), at(0, -1)), bend(at(k, -1), at(1, -k), at(1, 0)), { op: 'Z' }];
      out.push(...pathNode(oval, { fill: ctx.look === 'line' ? ctx.paper : h.color, stroke: darker(h.color, 0.42), weight: SHAPE_LINE_PT }, opacity));
      continue;
    }
    // a box with slightly rounded corners: never a tube with round caps
    const r = Math.min('shape' in h ? 0.9 : 0.55, (x1 - x0) / 4, (y1 - y0) / 4);
    const k = r * 0.448;
    const corner = (cx: number, cy: number, ex: number, ey: number, fromX: number, fromY: number): PathCommand => {
      const [c1, c2, e] = [to([fromX + (cx - fromX) * (1 - k / r), fromY + (cy - fromY) * (1 - k / r)]), to([ex + (cx - ex) * (1 - k / r), ey + (cy - ey) * (1 - k / r)]), to([ex, ey])];
      return { op: 'C', x1: round3(c1[0]), y1: round3(c1[1]), x2: round3(c2[0]), y2: round3(c2[1]), x: round3(e[0]), y: round3(e[1]) };
    };
    const line = (x: number, y: number, op: 'M' | 'L' = 'L'): PathCommand => {
      const p = to([x, y]);
      return { op, x: round3(p[0]), y: round3(p[1]) };
    };
    const box: PathCommand[] = [
      line(x0 + r, y0, 'M'),
      line(x1 - r, y0),
      corner(x1, y0, x1, y0 + r, x1 - r, y0),
      line(x1, y1 - r),
      corner(x1, y1, x1 - r, y1, x1, y1 - r),
      line(x0 + r, y1),
      corner(x0, y1, x0, y1 - r, x0 + r, y1),
      line(x0, y0 + r),
      corner(x0, y0, x0 + r, y0, x0, y0 + r),
      { op: 'Z' },
    ];
    out.push(...pathNode(box, { fill: ctx.look === 'line' ? ctx.paper : h.color, stroke: darker(h.color, 0.42), weight: SHAPE_LINE_PT }, opacity));
    if ('marks' in h && h.marks) {
      const cx = (x0 + x1) / 2;
      const s = Math.min(0.55, (x1 - x0) / 4);
      const signs: PathCommand[] = [];
      for (const f of [0.13, 0.3, 0.7, 0.87]) {
        const y = y0 + (y1 - y0) * f;
        signs.push(line(cx - s, y, 'M'), line(cx + s, y));
        if (h.marks === 'plus') signs.push(line(cx, y - s, 'M'), line(cx, y + s));
      }
      out.push(...pathNode(signs, { stroke: ctx.look === 'line' || !isDark(h.color) ? darker(h.color, 0.62) : ctx.paper, weight: 0.75 }, opacity));
    }
  }
  for (const points of layout.leaders) out.push(...pathNode(polyline(points.map(to)), { stroke: ctx.ink, weight: LEADER_LINE_PT }, opacity));
  for (const m of layout.markers) {
    const [x, y] = to(m.at);
    out.push(...drawMarker({ ...part, type: 'marker', params: { mark: m.mark, sizeMm: 1.7, color: m.color } }, { ...place, xMm: x, yMm: y }, ctx));
  }
  // the key of the classes of variants, each with its mark
  for (const k of layout.key) {
    const [x, y] = to(k.at);
    out.push(...drawMarker({ ...part, type: 'marker', params: { mark: k.mark, sizeMm: 1.7, color: k.color } }, { ...place, xMm: x, yMm: y }, ctx));
  }
  for (const t of layout.texts) {
    // what it is written on, for a color that can be read
    const under = t.moved ? undefined : t.role === 'helix' ? layout.helices.find((h) => h.id === t.on) : t.role === 'domain' && t.anchor === 'middle' ? layout.domains.find((d) => d.id === t.on && t.at[1] > d.box.y0 && t.at[1] < d.box.y1) : undefined;
    out.push(...diagramText(t, place, ctx, under && ctx.look !== 'line' && isDark(under.color) ? ctx.paper : ctx.ink, (opacity ?? 1) * (t.role === 'side' && !t.look?.color ? 0.6 : 1)));
  }
  return out;
}

/** A domain map: the thin bar of the chain, the domains on it, marks on stems, names and residue numbers. */
function drawDomainMap(part: DomainMapPart, place: PartPlace, ctx: DrawPartContext): SceneNode[] {
  const layout = layoutDomainMap(part.params);
  const to = (p: Readonly<Point>): Point => partToPage(place, p);
  const opacity = part.style?.opacity;
  const out: SceneNode[] = [];
  const at = (x: number, y: number): Point => to([x, y]).map(round3) as Point;
  const line = (x: number, y: number, op: 'M' | 'L' = 'L'): PathCommand => ({ op, x: at(x, y)[0], y: at(x, y)[1] });
  const bend = (x1: number, y1: number, x2: number, y2: number, x: number, y: number): PathCommand => {
    const [a, b, e] = [at(x1, y1), at(x2, y2), at(x, y)];
    return { op: 'C', x1: a[0], y1: a[1], x2: b[0], y2: b[1], x: e[0], y: e[1] };
  };
  /** A box with slightly rounded corners, or an oval. */
  const shape = ({ x0, y0, x1, y1 }: DomainMapBox, oval: boolean, corner: number): PathCommand[] => {
    const [rx, ry] = oval ? [(x1 - x0) / 2, (y1 - y0) / 2] : [Math.min(corner, (x1 - x0) / 4), Math.min(corner, (y1 - y0) / 4)];
    // how far a handle of the curve stands from its corner
    const [kx, ky] = [rx * 0.448, ry * 0.448];
    return [
      line(x0 + rx, y0, 'M'),
      line(x1 - rx, y0),
      bend(x1 - kx, y0, x1, y0 + ky, x1, y0 + ry),
      line(x1, y1 - ry),
      bend(x1, y1 - ky, x1 - kx, y1, x1 - rx, y1),
      line(x0 + rx, y1),
      bend(x0 + kx, y1, x0, y1 - ky, x0, y1 - ry),
      line(x0, y0 + ry),
      bend(x0, y0 + ky, x0 + kx, y0, x0 + rx, y0),
      { op: 'Z' },
    ];
  };
  const chain = part.params.color ?? DOMAIN_MAP_DEFAULTS.color;
  const filled = (color: string): { fill: string; stroke: string; weight: number } => ({ fill: ctx.look === 'line' ? ctx.paper : color, stroke: darker(color, 0.42), weight: SHAPE_LINE_PT });
  out.push(...pathNode(shape(layout.chain, false, 0.3), filled(chain), opacity));
  for (const d of layout.domains) out.push(...pathNode(shape(d.box, d.shape === 'oval', 0.55), filled(d.color), opacity));
  for (const points of layout.leaders) out.push(...pathNode(polyline(points.map(to)), { stroke: ctx.ink, weight: LEADER_LINE_PT }, opacity));
  for (const m of layout.markers) {
    const [x, y] = to(m.at);
    out.push(...drawMarker({ ...part, type: 'marker', params: { mark: m.mark, sizeMm: DOMAIN_MARK.sizeMm, color: m.color } }, { ...place, xMm: x, yMm: y }, ctx));
  }
  // the key of the classes of variants, each with its mark
  for (const k of layout.key) {
    const [x, y] = to(k.at);
    out.push(...drawMarker({ ...part, type: 'marker', params: { mark: k.mark, sizeMm: DOMAIN_MARK.sizeMm, color: k.color } }, { ...place, xMm: x, yMm: y }, ctx));
  }
  for (const t of layout.texts) {
    const on = t.on && t.role === 'domain' && !t.moved ? layout.domains.find((d) => d.id === t.on) : undefined;
    // a label that is written upright keeps that way when the map is mirrored
    out.push(...diagramText(t, place, ctx, on && ctx.look !== 'line' && isDark(on.color) ? ctx.paper : ctx.ink, (t.role === 'number' && !t.look?.color ? 0.7 : 1) * (opacity ?? 1), t.turn === -90));
  }
  return out;
}

/** How heavy the lines of a timeline are, pt. */
const TIMELINE_LINE_PT = { axis: 0.5, protocol: 0.9, family: 0.5, leader: LEADER_LINE_PT, event: 0.75, scale: 1.4 } as const;
/** A timeline: bars, marks and the lines of protocols in rows, over an axis of time or a scale bar. */
function drawTimeline(part: TimelinePart, place: PartPlace, ctx: DrawPartContext): SceneNode[] {
  const layout = layoutTimeline(part.params);
  const to = (p: Readonly<Point>): Point => partToPage(place, p);
  const opacity = part.style?.opacity;
  const out: SceneNode[] = [];
  const at = (x: number, y: number): Point => to([x, y]).map(round3) as Point;
  const line = (x: number, y: number, op: 'M' | 'L' = 'L'): PathCommand => ({ op, x: at(x, y)[0], y: at(x, y)[1] });
  const bend = (x1: number, y1: number, x2: number, y2: number, x: number, y: number): PathCommand => {
    const [a, b, e] = [at(x1, y1), at(x2, y2), at(x, y)];
    return { op: 'C', x1: a[0], y1: a[1], x2: b[0], y2: b[1], x: e[0], y: e[1] };
  };
  /** A bar with slightly rounded corners. */
  const bar = ({ x0, y0, x1, y1 }: TimelineBox): PathCommand[] => {
    const r = Math.min(0.5, (x1 - x0) / 4, (y1 - y0) / 4);
    const k = r * 0.448;
    return [line(x0 + r, y0, 'M'), line(x1 - r, y0), bend(x1 - k, y0, x1, y0 + k, x1, y0 + r), line(x1, y1 - r), bend(x1, y1 - k, x1 - k, y1, x1 - r, y1), line(x0 + r, y1), bend(x0 + k, y1, x0, y1 - k, x0, y1 - r), line(x0, y0 + r), bend(x0, y0 + k, x0 + k, y0, x0 + r, y0), { op: 'Z' }];
  };
  for (const b of layout.bars) out.push(...pathNode(bar(b.box), { fill: ctx.look === 'line' ? ctx.paper : b.color, stroke: darker(b.color, 0.42), weight: SHAPE_LINE_PT }, opacity));
  for (const l of layout.lines) {
    const faint = l.role === 'family' ? 0.55 : 1;
    const nodes = pathNode(polyline(l.points.map(to)), { stroke: l.color ? darker(l.color, 0.3) : ctx.ink, weight: TIMELINE_LINE_PT[l.role] }, faint * (opacity ?? 1) < 1 ? round3(faint * (opacity ?? 1)) : undefined);
    // the corners of a protocol are square, and a scale bar ends flat
    out.push(...(l.role === 'protocol' || l.role === 'family' || l.role === 'scale' ? nodes.map((n) => ({ ...n, strokeLinejoin: 'miter' as const, strokeLinecap: 'butt' as const })) : nodes));
  }
  // an event as an arrow that points at its time
  for (const a of layout.arrows) {
    const [from, tip] = [to(a.from), to(a.to)];
    const length = Math.hypot(tip[0] - from[0], tip[1] - from[1]) || 1;
    const along: Point = [(tip[0] - from[0]) / length, (tip[1] - from[1]) / length];
    const color = darker(a.color, 0.3);
    const head = Math.min((4.5 + 3 * ARROW_LINE_PT) * PT_TO_MM, length * 0.6);
    const neck: Point = [tip[0] - along[0] * head * 0.7, tip[1] - along[1] * head * 0.7];
    const [nx, ny] = [-along[1], along[0]];
    const back: Point = [tip[0] - along[0] * head, tip[1] - along[1] * head];
    out.push(...pathNode(polyline([from, neck]), { stroke: color, weight: ARROW_LINE_PT }, opacity));
    out.push(
      ...pathNode(
        [
          { op: 'M', x: round3(tip[0]), y: round3(tip[1]) },
          { op: 'L', x: round3(back[0] + nx * head * 0.42), y: round3(back[1] + ny * head * 0.42) },
          { op: 'L', x: round3(back[0] - nx * head * 0.42), y: round3(back[1] - ny * head * 0.42) },
          { op: 'Z' },
        ],
        { fill: color },
        opacity,
      ),
    );
  }
  for (const m of layout.marks) {
    const [x, y] = to(m.at);
    out.push(...drawMarker({ ...part, type: 'marker', params: { mark: m.mark, sizeMm: m.sizeMm, color: m.color } }, { ...place, xMm: x, yMm: y }, ctx));
  }
  const turn = place.turnDeg ?? 0;
  for (const t of layout.texts) {
    const [x, y] = to(t.at);
    const on = t.on ? layout.bars.find((b) => b.id === t.on) : undefined;
    const faint = t.role === 'number' || t.role === 'unit' ? 0.8 : 1;
    out.push({
      kind: 'text',
      x: round3(x),
      y: round3(y),
      text: t.text,
      fontSizePt: LABEL_SIZE_PT,
      ...(ctx.fontFamily ? { fontFamily: ctx.fontFamily } : {}),
      fill: on && ctx.look !== 'line' && isDark(on.color) ? ctx.paper : ctx.ink,
      textAnchor: t.anchor,
      dominantBaseline: 'central',
      ...(turn ? { rotateDeg: turn } : {}),
      ...(faint * (opacity ?? 1) < 1 ? { opacity: round3(faint * (opacity ?? 1)) } : {}),
    });
  }
  return out;
}

/** Art from a file at its width, turned and mirrored as its place says. Without its picture: an empty box that says so. */
function drawArtwork(part: ArtworkPart, place: PartPlace, ctx: DrawPartContext): SceneNode[] {
  const [w, h] = [part.params.widthMm, part.params.widthMm * part.art.ratio];
  const stored = ctx.picture?.(part.art.assetId) ?? null;
  if (!stored) {
    const corners = [[-w / 2, -h / 2], [w / 2, -h / 2], [w / 2, h / 2], [-w / 2, h / 2]].map((c) => partToPage(place, c as Point));
    const commands: PathCommand[] = [...corners.map((c, i): PathCommand => ({ op: i ? 'L' : 'M', x: round3(c[0]), y: round3(c[1]) })), { op: 'Z' }];
    return [
      { kind: 'path', commands, fill: '#F4F4F5', stroke: '#C9C9CE', strokeWidth: 0.2, strokeDasharray: [1, 0.8] },
      { kind: 'text', x: round3(place.xMm), y: round3(place.yMm), text: 'Picture missing', fontSizePt: 6, fill: '#8A8A93', textAnchor: 'middle', dominantBaseline: 'central', ...(ctx.fontFamily ? { fontFamily: ctx.fontFamily } : {}) },
    ];
  }
  const turned = turnedDrawing(stored, place.turnDeg, place.flipped);
  const s = w / stored.viewBox.width;
  const [tw, th] = [turned.viewBox.width * s, turned.viewBox.height * s];
  return [
    {
      kind: 'vector',
      x: round3(place.xMm - tw / 2),
      y: round3(place.yMm - th / 2),
      width: round3(tw),
      height: round3(th),
      drawing: turned,
      ...(part.style?.opacity !== undefined ? { opacity: part.style.opacity } : {}),
      assetId: part.art.assetId,
    },
  ];
}

/** One part as scene nodes on the page of its illustration (mm), at `place`. */
/** A strand along a line, an organelle or a protein shape: the pieces of its layout, put on the page. */
function drawBiology(part: StrandPart | OrganellePart | ProteinPart, place: PartPlace, ctx: DrawPartContext): SceneNode[] {
  const paint = { look: ctx.look, ink: ctx.ink, paper: ctx.paper };
  const pieces: BioPiece[] = part.type === 'strand' ? layoutStrand(part.params, paint) : part.type === 'protein' ? layoutProtein(part.params, paint) : layoutOrganelle(part.params, paint);
  return piecesOnPage(pieces, place, part.style?.opacity);
}

/**
 * A modification of a protein: its mark, turned with its part, and its letters, which stay upright. The name
 * of its site is written beyond its far end.
 */
function drawPtm(part: PtmPart, place: PartPlace, ctx: DrawPartContext): SceneNode[] {
  const layout = layoutPtm(part.params, { look: ctx.look, ink: ctx.ink, paper: ctx.paper });
  const opacity = part.style?.opacity;
  const out: SceneNode[] = [];
  const text = (at: Readonly<Point>, value: string, sizePt: number, fill: string, bold: boolean): SceneNode => ({
    kind: 'text',
    x: round3(at[0]),
    y: round3(at[1]),
    text: value,
    fontSizePt: sizePt,
    ...(ctx.fontFamily ? { fontFamily: ctx.fontFamily } : {}),
    ...(bold ? { fontWeight: 'bold' as const } : {}),
    fill,
    textAnchor: 'middle',
    dominantBaseline: 'central',
    ...(opacity !== undefined && opacity < 1 ? { opacity } : {}),
  });
  layout.pieces.forEach((piece, i) => {
    out.push(...piecesOnPage([piece], place, opacity));
    for (const l of layout.letters) if (l.on === i) out.push(text(partToPage(place, l.at), l.text, l.sizePt, l.color, true));
  });
  const site = ptmSiteText(part, place, layout.reachMm);
  if (site) out.push(text(site.at, site.text, LABEL_SIZE_PT, ctx.ink, false));
  return out;
}

/** Pieces in the frame of a part as nodes on the page. */
function piecesOnPage(pieces: readonly BioPiece[], place: PartPlace, opacity: number | undefined): SceneNode[] {
  const out: SceneNode[] = [];
  for (const piece of pieces) {
    const commands = piece.commands.map((c): PathCommand => {
      if (c.op === 'Z') return c;
      const [x, y] = partToPage(place, [c.x, c.y]);
      if (c.op === 'C') {
        const [a, b] = [partToPage(place, [c.x1, c.y1]), partToPage(place, [c.x2, c.y2])];
        return { op: 'C', x1: round3(a[0]), y1: round3(a[1]), x2: round3(b[0]), y2: round3(b[1]), x: round3(x), y: round3(y) };
      }
      if (c.op === 'Q') {
        const a = partToPage(place, [c.x1, c.y1]);
        return { op: 'Q', x1: round3(a[0]), y1: round3(a[1]), x: round3(x), y: round3(y) };
      }
      return { op: c.op, x: round3(x), y: round3(y) };
    });
    const line = (stroke: string, widthMm: number): ScenePathNode => ({
      kind: 'path',
      commands,
      fill: 'none',
      stroke,
      strokeWidth: round3(widthMm),
      strokeLinejoin: 'round',
      strokeLinecap: piece.butt ? 'butt' : 'round',
      ...(opacity !== undefined && opacity < 1 ? { opacity } : {}),
    });
    if (piece.widthMm !== undefined && piece.stroke) {
      if (piece.rim) out.push(line(piece.rim, piece.widthMm + 2 * mm(piece.rimPt ?? 0.35)));
      out.push(line(piece.stroke, piece.widthMm));
    } else out.push(...pathNode(commands, { fill: piece.fill ?? 'none', stroke: piece.stroke, weight: piece.pt }, opacity));
  }
  return out;
}

/** A number for what a part draws, apart from where it is: two that look different have different ones. */
function artMark(nodes: readonly SceneNode[], place: PartPlace): number {
  let h = 17;
  const take = (v: number): void => {
    h = (Math.imul(h, 31) + Math.round(v * 200)) | 0;
  };
  for (const n of nodes) {
    take(n.kind.length);
    if (n.kind === 'vector') for (const v of [n.x - place.xMm, n.y - place.yMm, n.width, n.height, n.drawing.items?.length ?? 0]) take(v);
    else if (n.kind === 'path') for (const c of n.commands) if (c.op !== 'Z') (take(c.x - place.xMm), take(c.y - place.yMm));
  }
  return h;
}

/** The outlines of whole parts that were asked for, each as it is with the part at (0, 0). A part that is only moved needs no new one. */
const outlines = new Map<string, PathCommand[]>();
/** The same for the steps of a drag, found on a coarser grid. */
const drafts = new Map<string, PathCommand[]>();
/**
 * The shadow and the glow of a part of many shapes (an organelle, art, a strand, a membrane, a diagram): they
 * are made from the outline of all the part draws. A shape has its own outline and is done where it is drawn;
 * a label has none. A membrane leaves room for what rides it, and art from a file is there only once its file is
 * read: for those the outline is kept under what is drawn, not under the settings alone.
 */
function partEffects(part: DrawnPart, place: PartPlace, ctx: DrawPartContext, art: SceneNode[]): SceneNode[] {
  const { shadow: _shadow, glow: _glow, opacity: _opacity, ...look } = part.style ?? {};
  const key = JSON.stringify([part.type, part.params, part.type === 'artwork' ? part.art : null, place.turnDeg ?? 0, place.flipped === true, ctx.look, look, ctx.covered || part.type === 'artwork' ? artMark(art, place) : 0]);
  let outline = outlines.get(key) ?? (ctx.draft ? drafts.get(key) : undefined);
  if (!outline) {
    outline = movedCommands(silhouetteOfNodes(art, ctx.draft), -place.xMm, -place.yMm);
    // the steps of a drag are kept apart: they must not push out the outlines of the parts at rest
    const kept = ctx.draft ? drafts : outlines;
    if (kept.size > 80) kept.clear();
    kept.set(key, outline);
  }
  return outline.length ? effectsBehind(movedCommands(outline, place.xMm, place.yMm), part.style, true, 0) : [];
}

/** The kinds of part that have a color of their own, which a fill can run from. */
export function hasOwnColor(part: Pick<DrawnPart, 'type'>): boolean {
  return part.type === 'protein' || part.type === 'organelle' || part.type === 'strand' || part.type === 'ptm' || part.type === 'ion' || part.type === 'marker' || part.type === 'membrane';
}
/** A part in another color of its own. Null for a kind that has none. */
function recolored(part: DrawnPart, color: string): DrawnPart | null {
  return hasOwnColor(part) ? ({ ...part, params: { ...part.params, color } } as DrawnPart) : null;
}
/** Several outlines with paints of more than one color, as one small drawing. */
function runningNode(items: VectorPathItem[]): SceneNode {
  const b = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
  let pad = 0.2;
  for (const item of items) {
    const c = commandBox(item.commands);
    [b.x0, b.y0, b.x1, b.y1] = [Math.min(b.x0, c.x0), Math.min(b.y0, c.y0), Math.max(b.x1, c.x1), Math.max(b.y1, c.y1)];
    pad = Math.max(pad, 0.2 + (item.stroke?.width ?? 0));
  }
  const drawing: VectorDrawing = { viewBox: { x: b.x0 - pad, y: b.y0 - pad, width: b.x1 - b.x0 + 2 * pad, height: b.y1 - b.y0 + 2 * pad }, warnings: [], items };
  return { kind: 'vector', x: round3(b.x0 - pad), y: round3(b.y0 - pad), width: round3(b.x1 - b.x0 + 2 * pad), height: round3(b.y1 - b.y0 + 2 * pad), drawing };
}
/**
 * A part with a color of its own whose fill runs to a second color or fades out. The part is drawn in each
 * color; where the pictures differ, piece by piece, the one runs into the other across the whole part, so
 * that every tone of the part takes part in the run. A small piece (a lipid, one ion of many) gets the one
 * color of its place instead of a run of its own. Null when the style asks for one color, or the kind has none.
 */
function runningPart(part: DrawnPart, place: PartPlace, ctx: DrawPartContext): DrawnPartNodes | null {
  if (ctx.look === 'line' || !hasOwnColor(part)) return null;
  const run = fillRunOf(part.style);
  if (!run) return null;
  const first = drawPartAlone(part, place, ctx);
  const second = run.to ? drawPartAlone(recolored(part, run.to)!, place, ctx).art : first.art;
  const third = run.via ? drawPartAlone(recolored(part, run.via)!, place, ctx).art : null;
  if (second.length !== first.art.length || (third && third.length !== first.art.length)) return null;
  const box = partBox(part);
  const corners = [partToPage(place, [box.x0, box.y0]), partToPage(place, [box.x1, box.y0]), partToPage(place, [box.x1, box.y1]), partToPage(place, [box.x0, box.y1])];
  const where = fillGeometry(part.style, corners.map(([x, y], i): PathCommand => ({ op: i ? 'L' : 'M', x, y })), { place, box });
  const small = 0.12 * Math.max(box.x1 - box.x0, box.y1 - box.y0);
  const on = (color: string | undefined): color is string => color !== undefined && color !== 'none';
  const art: SceneNode[] = [];
  let items: VectorPathItem[] = [];
  const flush = (): void => {
    if (items.length) art.push(runningNode(items));
    items = [];
  };
  first.art.forEach((n, i) => {
    const [m, v] = [second[i], third?.[i]];
    const outline = n.kind === 'path' ? (n.commands as PathCommand[]) : n.kind === 'circle' ? circleCommands(n.cx, n.cy, n.r) : null;
    if (!outline || (n.kind !== 'path' && n.kind !== 'circle') || m.kind !== n.kind || (v && v.kind !== n.kind)) {
      flush();
      return void art.push(n);
    }
    const [m2, v2] = [m as typeof n, v as typeof n | undefined];
    const stroked = on(n.stroke) && (n.strokeWidth ?? 0) > 0;
    const differs = (a: string | undefined, b: string | undefined, c: string | undefined): boolean => a !== b || (c !== undefined && c !== a);
    const changes = run.end < 1 || (on(n.fill) && differs(n.fill, m2.fill, v2?.fill)) || (stroked && differs(n.stroke, m2.stroke, v2?.stroke));
    if (!changes) {
      flush();
      return void art.push(n);
    }
    const stops = (a: string, b: string | undefined, c: string | undefined): VectorGradientStop[] => runStops(run, a, on(b) ? b : a, on(c) ? c : undefined);
    const fill = on(n.fill) ? stops(n.fill, m2.fill, v2?.fill) : null;
    const stroke = stroked ? stops(n.stroke!, m2.stroke, v2?.stroke) : null;
    const c = commandBox(outline);
    if (Math.max(c.x1 - c.x0, c.y1 - c.y0) <= small) {
      // one color for the whole piece: that of the place where its middle lies
      const t = where.at((c.x0 + c.x1) / 2, (c.y0 + c.y1) / 2);
      const [f, s] = [fill ? stopAt(fill, t) : null, stroke ? stopAt(stroke, t) : null];
      const opacity = (n.opacity ?? 1) * (f ?? s)!.opacity;
      flush();
      return void art.push({ ...n, ...(f ? { fill: f.color } : {}), ...(s ? { stroke: s.color } : {}), ...(opacity < 1 ? { opacity: round3(opacity) } : {}) });
    }
    items.push({
      type: 'path',
      commands: outline,
      fill: fill ? where.paint(fill) : null,
      stroke: stroke ? { paint: where.paint(stroke), width: n.strokeWidth!, lineJoin: n.strokeLinejoin ?? 'round', lineCap: n.strokeLinecap ?? 'round', ...(n.strokeDasharray ? { dash: [...n.strokeDasharray] } : {}) } : null,
      ...(n.opacity !== undefined && n.opacity < 1 ? { opacity: n.opacity } : {}),
    });
  });
  flush();
  return { art, top: first.top };
}

/** One part as scene nodes on the page of its illustration (mm), at `place`, with its shadow and its glow behind it. */
export function drawPart(part: DrawnPart, place: PartPlace, ctx: DrawPartContext): DrawnPartNodes {
  const drawn = runningPart(part, place, ctx) ?? drawPartAlone(part, place, ctx);
  if (part.type === 'shape' || part.type === 'label' || !(part.style?.shadow || part.style?.glow) || drawn.art.length === 0) return drawn;
  const behind = partEffects(part, place, ctx, drawn.art);
  return behind.length ? { art: [...behind, ...drawn.art], top: drawn.top } : drawn;
}

function drawPartAlone(part: DrawnPart, place: PartPlace, ctx: DrawPartContext): DrawnPartNodes {
  switch (part.type) {
    case 'strand':
    case 'organelle':
    case 'protein':
      return { art: drawBiology(part, place, ctx), top: [] };
    case 'ptm':
      return { art: drawPtm(part, place, ctx), top: [] };
    case 'shape':
      return { art: drawShape(part, place, ctx), top: [] };
    case 'arrow':
      return { art: drawArrow(part, place, ctx), top: [] };
    case 'ion':
      return { art: drawIon(part, place, ctx), top: [] };
    case 'marker':
      return { art: drawMarker(part, place, ctx), top: [] };
    case 'membrane':
      return { art: drawMembrane(part, place, ctx), top: [] };
    case 'topology':
      return { art: drawTopology(part, place, ctx), top: [] };
    case 'domains':
      return { art: drawDomainMap(part, place, ctx), top: [] };
    case 'timeline':
      return { art: drawTimeline(part, place, ctx), top: [] };
    case 'artwork':
      return { art: drawArtwork(part, place, ctx), top: [] };
    case 'label':
      return { art: [], top: drawLabel(part, place, ctx) };
  }
}

