/**
 * Ready shapes: the plain shapes a drawing program offers beside the rectangle and the oval. Polygons, block
 * arrows, stars, callouts, flow-chart shapes, signs, brackets, and a few shapes that come with a gradient
 * (a fan that fades out, a wedge that runs from dark to pale).
 *
 * Each shape is designed here as plain geometry in a box of 1 by 1 (across, down) and stretched to the size
 * it is given. On the page it is an ordinary shape: straight-sided ones are a closed line, whose points can be
 * moved; rounded ones are a free outline. Every one takes a fill, a gradient, a line, a shadow and a glow, is
 * resized by its handles, and can be joined with or cut out of another shape.
 */

import type { PartPathCommand, PartPoint, PartStyle, ShapePart } from '../schema/illustration-types.js';
import { round3 } from '../structure/draw-paths.js';
import type { NewDrawnPart } from './drawing-page.js';

export type ReadyShapeGroup = 'basic' | 'arrows' | 'stars' | 'callouts' | 'flow' | 'signs' | 'gradients';
export const READY_SHAPE_GROUPS: { id: ReadyShapeGroup; name: string }[] = [
  { id: 'basic', name: 'Basic shapes' },
  { id: 'arrows', name: 'Block arrows' },
  { id: 'stars', name: 'Stars and banners' },
  { id: 'callouts', name: 'Callouts' },
  { id: 'flow', name: 'Flow chart' },
  { id: 'signs', name: 'Signs and brackets' },
  { id: 'gradients', name: 'Gradients and flow' },
];

/** A point of a design: across and down, 0 to 1. */
type U = [number, number];
type Step = { op: 'M' | 'L'; p: U } | { op: 'C'; a: U; b: U; p: U } | { op: 'Z' };
type Design =
  | { kind: 'rect'; /** Share of the shorter side. */ corner: number }
  | { kind: 'ellipse' }
  | { kind: 'poly'; points: U[]; open?: boolean }
  | { kind: 'path'; steps: Step[]; evenOdd?: boolean };

const rad = (deg: number): number => (deg * Math.PI) / 180;
/** A point of an oval about a middle, at an angle: clockwise on the page from "to the right". */
const on = (cx: number, cy: number, rx: number, ry: number, deg: number): U => [cx + rx * Math.cos(rad(deg)), cy + ry * Math.sin(rad(deg))];
const M = (p: U): Step => ({ op: 'M', p });
const L = (p: U): Step => ({ op: 'L', p });
const C = (a: U, b: U, p: U): Step => ({ op: 'C', a, b, p });
const Z: Step = { op: 'Z' };
/** An arc of an oval from one angle to another, as curves. It begins where the outline is at that moment. */
function arc(cx: number, cy: number, rx: number, ry: number, from: number, to: number): Step[] {
  const n = Math.max(1, Math.ceil(Math.abs(to - from) / 90));
  const step = (to - from) / n;
  const k = (4 / 3) * Math.tan(rad(step) / 4);
  const out: Step[] = [];
  for (let i = 0; i < n; i++) {
    const [a0, a1] = [from + i * step, from + (i + 1) * step];
    const [p0, p1] = [on(cx, cy, rx, ry, a0), on(cx, cy, rx, ry, a1)];
    const t = (deg: number): U => [-rx * Math.sin(rad(deg)), ry * Math.cos(rad(deg))];
    out.push(C([p0[0] + k * t(a0)[0], p0[1] + k * t(a0)[1]], [p1[0] - k * t(a1)[0], p1[1] - k * t(a1)[1]], p1));
  }
  return out;
}
const oval = (cx: number, cy: number, rx: number, ry: number): Step[] => [M(on(cx, cy, rx, ry, 0)), ...arc(cx, cy, rx, ry, 0, 360), Z];
const loop = (points: U[]): Step[] => [...points.map((p, i) => (i ? L(p) : M(p))), Z];
const moved = (steps: Step[], to: (p: U) => U): Step[] => steps.map((s): Step => (s.op === 'Z' ? s : s.op === 'C' ? C(to(s.a), to(s.b), to(s.p)) : { op: s.op, p: to(s.p) }));

const poly = (points: U[], open = false): Design => ({ kind: 'poly', points, ...(open ? { open } : {}) });
const path = (steps: Step[], evenOdd = false): Design => ({ kind: 'path', steps, ...(evenOdd ? { evenOdd } : {}) });
/** A polygon of equal sides, its first corner at an angle. */
const regular = (n: number, start: number): Design => poly(Array.from({ length: n }, (_, i) => on(0, 0, 1, 1, start + (360 * i) / n)));
/** A star of `n` points; `inner` is how far in its notches lie, 0 to 1. */
const star = (n: number, inner: number | number[], outer: number | number[] = 1): Design =>
  poly(
    Array.from({ length: 2 * n }, (_, i) => {
      const r = i % 2 ? (Array.isArray(inner) ? inner[(i - 1) / 2 % inner.length]! : inner) : Array.isArray(outer) ? outer[(i / 2) % outer.length]! : outer;
      return on(0, 0, r, r, -90 + (180 * i) / n);
    }),
  );
const turned = (d: Design, to: (p: U) => U): Design => (d.kind === 'poly' ? { ...d, points: d.points.map(to) } : d.kind === 'path' ? { ...d, steps: moved(d.steps, to) } : d);

// ---- the designs ---------------------------------------------------------------------------------------------

const ARROW_RIGHT: U[] = [[0, 0.3], [0.6, 0.3], [0.6, 0], [1, 0.5], [0.6, 1], [0.6, 0.7], [0, 0.7]];
const ARROW_BOTH: U[] = [[0, 0.5], [0.25, 0], [0.25, 0.3], [0.75, 0.3], [0.75, 0], [1, 0.5], [0.75, 1], [0.75, 0.7], [0.25, 0.7], [0.25, 1]];
const PLUS = (arm: number): U[] => {
  const [a, b] = [0.5 - arm / 2, 0.5 + arm / 2];
  return [[a, 0], [b, 0], [b, a], [1, a], [1, b], [b, b], [b, 1], [a, 1], [a, b], [0, b], [0, a], [a, a]];
};
/** A stretch that swells outward between two points of an outline that runs clockwise; `by`: how far, as a share of its length. */
const bump = (p: U, q: U, by: number): Step => {
  const n: U = [(q[1] - p[1]) * by, -(q[0] - p[0]) * by];
  return C([p[0] + n[0], p[1] + n[1]], [q[0] + n[0], q[1] + n[1]], q);
};
/** A cloud: round bumps over a flatter base. */
function cloudSteps(): Step[] {
  const at: U[] = [[0.2, 0.8], [0.12, 0.48], [0.32, 0.26], [0.62, 0.2], [0.86, 0.42], [0.82, 0.8], [0.5, 0.84]];
  const by = [0.7, 0.7, 0.75, 0.7, 0.7, 0.3, 0.3];
  return [M(at[0]!), ...at.map((p, i) => bump(p, at[(i + 1) % at.length]!, by[i]!)), Z];
}
/** A circle with a bar across it: what is not allowed. */
function noSymbol(): Step[] {
  const [r, half] = [0.36, 0.075];
  const open = (Math.asin(half / r) * 180) / Math.PI;
  const side = (from: number): Step[] => [M(on(0.5, 0.5, r, r, from + open)), ...arc(0.5, 0.5, r, r, from + open, from + 180 - open), Z];
  return [...oval(0.5, 0.5, 0.5, 0.5), ...side(45), ...side(225)];
}
/** A sun: a disc with rays around it. */
function sunSteps(): Step[] {
  const rays = Array.from({ length: 8 }, (_, i) => loop([on(0.5, 0.5, 0.5, 0.5, i * 45), on(0.5, 0.5, 0.33, 0.33, i * 45 + 13), on(0.5, 0.5, 0.33, 0.33, i * 45 - 13)]));
  return [...oval(0.5, 0.5, 0.25, 0.25), ...rays.flat()];
}
const HALF_CIRCLE: Step[] = [M([0, 1]), ...arc(0.5, 1, 0.5, 1, 180, 360), Z];
/** A part of a circle about a point at the middle of its left edge, opening by `spread` degrees to the right. */
const fan = (spread: number): Step[] => {
  const half = spread / 2;
  // the box is as wide as the circle's radius and as high as the chord between the two ends of the arc
  const ry = 0.5 / Math.sin(rad(half));
  return [M([0, 0.5]), L(on(0, 0.5, 1, ry, -half)), ...arc(0, 0.5, 1, ry, -half, half), Z];
};

interface Entry {
  id: string;
  name: string;
  group: ReadyShapeGroup;
  /** The usual size, mm. */
  w: number;
  h: number;
  design: Design;
  style?: PartStyle;
}
const ENTRIES: Entry[] = [
  // basic shapes
  { id: 'round-rect', name: 'Rounded rectangle', group: 'basic', w: 16, h: 10, design: { kind: 'rect', corner: 0.22 } },
  { id: 'capsule', name: 'Capsule', group: 'basic', w: 16, h: 7, design: { kind: 'rect', corner: 0.5 } },
  { id: 'triangle', name: 'Triangle', group: 'basic', w: 13, h: 11, design: poly([[0.5, 0], [1, 1], [0, 1]]) },
  { id: 'right-triangle', name: 'Right triangle', group: 'basic', w: 13, h: 10, design: poly([[0, 0], [1, 1], [0, 1]]) },
  { id: 'diamond', name: 'Diamond', group: 'basic', w: 12, h: 12, design: poly([[0.5, 0], [1, 0.5], [0.5, 1], [0, 0.5]]) },
  { id: 'parallelogram', name: 'Parallelogram', group: 'basic', w: 16, h: 9, design: poly([[0.25, 0], [1, 0], [0.75, 1], [0, 1]]) },
  { id: 'trapezoid', name: 'Trapezoid', group: 'basic', w: 16, h: 9, design: poly([[0.2, 0], [0.8, 0], [1, 1], [0, 1]]) },
  { id: 'pentagon', name: 'Pentagon', group: 'basic', w: 12, h: 11.4, design: regular(5, -90) },
  { id: 'hexagon', name: 'Hexagon', group: 'basic', w: 13, h: 11.3, design: poly([[0.25, 0], [0.75, 0], [1, 0.5], [0.75, 1], [0.25, 1], [0, 0.5]]) },
  { id: 'heptagon', name: 'Heptagon', group: 'basic', w: 12, h: 11.7, design: regular(7, -90) },
  { id: 'octagon', name: 'Octagon', group: 'basic', w: 12, h: 12, design: regular(8, 22.5) },
  { id: 'decagon', name: 'Decagon', group: 'basic', w: 12.6, h: 12, design: regular(10, 0) },
  { id: 'dodecagon', name: 'Dodecagon', group: 'basic', w: 12, h: 12, design: regular(12, 15) },
  { id: 'cross', name: 'Cross', group: 'basic', w: 12, h: 12, design: poly(PLUS(0.34)) },
  { id: 'l-shape', name: 'L shape', group: 'basic', w: 12, h: 12, design: poly([[0, 0], [0.4, 0], [0.4, 0.6], [1, 0.6], [1, 1], [0, 1]]) },
  { id: 'frame', name: 'Frame', group: 'basic', w: 14, h: 11, design: path([...loop([[0, 0], [1, 0], [1, 1], [0, 1]]), ...loop([[0.16, 0.2], [0.16, 0.8], [0.84, 0.8], [0.84, 0.2]])], true) },
  { id: 'ring', name: 'Ring', group: 'basic', w: 12, h: 12, design: path([...oval(0.5, 0.5, 0.5, 0.5), ...oval(0.5, 0.5, 0.28, 0.28)], true) },
  { id: 'half-circle', name: 'Half circle', group: 'basic', w: 14, h: 7, design: path(HALF_CIRCLE) },
  { id: 'quarter-circle', name: 'Quarter circle', group: 'basic', w: 10, h: 10, design: path([M([0, 1]), L([0, 0]), ...arc(0, 1, 1, 1, 270, 360), Z]) },
  { id: 'sector', name: 'Part of a circle', group: 'basic', w: 12, h: 12, design: path(fan(60)) },
  { id: 'pie', name: 'Pie: a circle with a quarter out', group: 'basic', w: 12, h: 12, design: path([M([0.5, 0.5]), L([1, 0.5]), ...arc(0.5, 0.5, 0.5, 0.5, 0, 270), Z]) },
  { id: 'chord', name: 'Chord: a circle cut straight', group: 'basic', w: 12, h: 10, design: path([M(on(0.5, 0.5, 0.5, 0.5, -30)), ...arc(0.5, 0.5, 0.5, 0.5, -30, 210), Z]) },
  { id: 'block-arc', name: 'Block arc', group: 'basic', w: 14, h: 7, design: path([M([0, 1]), ...arc(0.5, 1, 0.5, 1, 180, 360), L([0.75, 1]), ...arc(0.5, 1, 0.25, 0.5, 360, 180), Z]) },
  { id: 'arc', name: 'Arc', group: 'basic', w: 10, h: 10, design: path([M([0, 1]), ...arc(1, 1, 1, 1, 180, 270)]) },
  { id: 'teardrop', name: 'Teardrop', group: 'basic', w: 11, h: 12, design: path([M([0.45, 0.1]), C([0.7, 0.1], [0.9, 0.04], [1, 0]), C([0.97, 0.12], [0.9, 0.3], [0.9, 0.55]), ...arc(0.45, 0.55, 0.45, 0.45, 0, 270), Z]) },
  {
    id: 'heart',
    name: 'Heart',
    group: 'basic',
    w: 12,
    h: 11,
    design: path([M([0.5, 0.28]), C([0.5, 0.1], [0.36, 0], [0.25, 0]), C([0.1, 0], [0, 0.12], [0, 0.3]), C([0, 0.55], [0.3, 0.75], [0.5, 1]), C([0.7, 0.75], [1, 0.55], [1, 0.3]), C([1, 0.12], [0.9, 0], [0.75, 0]), C([0.64, 0], [0.5, 0.1], [0.5, 0.28]), Z]),
  },
  { id: 'crescent', name: 'Crescent', group: 'basic', w: 8, h: 12, design: path([M(on(0.7, 0.5, 0.7, 0.5, -64.6)), ...arc(0.7, 0.5, 0.7, 0.5, -64.6, -295.4), ...arc(1.05, 0.5, 0.6, 0.4536, 94.78, 265.22), Z]) },
  { id: 'cloud', name: 'Cloud', group: 'basic', w: 16, h: 11, design: path(cloudSteps()) },
  { id: 'sun', name: 'Sun', group: 'basic', w: 13, h: 13, design: path(sunSteps()) },
  { id: 'no-symbol', name: 'Not allowed', group: 'basic', w: 12, h: 12, design: path(noSymbol(), true) },
  { id: 'folded-corner', name: 'Folded corner', group: 'basic', w: 12, h: 13, design: path([...loop([[0, 0], [1, 0], [1, 0.76], [0.78, 1], [0, 1]]), M([0.78, 1]), L([0.82, 0.8]), L([1, 0.76])]) },
  {
    id: 'plaque',
    name: 'Plaque',
    group: 'basic',
    w: 15,
    h: 10,
    design: path([M([0.14, 0]), L([0.86, 0]), ...arc(1, 0, 0.14, 0.2, 180, 90), L([1, 0.8]), ...arc(1, 1, 0.14, 0.2, 270, 180), L([0.14, 1]), ...arc(0, 1, 0.14, 0.2, 360, 270), L([0, 0.2]), ...arc(0, 0, 0.14, 0.2, 90, 0), Z]),
  },
  { id: 'lightning', name: 'Lightning bolt', group: 'basic', w: 8, h: 13, design: poly([[0.6, 0], [0.15, 0.55], [0.45, 0.55], [0.3, 1], [0.85, 0.38], [0.55, 0.38], [0.8, 0]]) },
  {
    id: 'cylinder',
    name: 'Cylinder',
    group: 'basic',
    w: 10,
    h: 13,
    design: path([M([0, 0.15]), L([0, 0.85]), ...arc(0.5, 0.85, 0.5, 0.15, 180, 0), L([1, 0.15]), ...arc(0.5, 0.15, 0.5, 0.15, 0, -180), Z, M([0, 0.15]), ...arc(0.5, 0.15, 0.5, 0.15, 180, 0)]),
  },
  { id: 'cube', name: 'Cube', group: 'basic', w: 12, h: 12, design: path([...loop([[0, 0.25], [0.25, 0], [1, 0], [1, 0.75], [0.75, 1], [0, 1]]), M([0, 0.25]), L([0.75, 0.25]), L([0.75, 1]), M([0.75, 0.25]), L([1, 0])]) },
  // block arrows
  { id: 'arrow-right', name: 'Arrow to the right', group: 'arrows', w: 16, h: 9, design: poly(ARROW_RIGHT) },
  { id: 'arrow-left', name: 'Arrow to the left', group: 'arrows', w: 16, h: 9, design: poly(ARROW_RIGHT.map(([u, v]): U => [1 - u, v])) },
  { id: 'arrow-up', name: 'Arrow up', group: 'arrows', w: 9, h: 16, design: poly(ARROW_RIGHT.map(([u, v]): U => [v, 1 - u])) },
  { id: 'arrow-down', name: 'Arrow down', group: 'arrows', w: 9, h: 16, design: poly(ARROW_RIGHT.map(([u, v]): U => [1 - v, u])) },
  { id: 'arrow-both', name: 'Arrow left and right', group: 'arrows', w: 18, h: 9, design: poly(ARROW_BOTH) },
  { id: 'arrow-up-down', name: 'Arrow up and down', group: 'arrows', w: 9, h: 18, design: poly(ARROW_BOTH.map(([u, v]): U => [v, u])) },
  {
    id: 'arrow-four',
    name: 'Arrow four ways',
    group: 'arrows',
    w: 14,
    h: 14,
    design: poly([[0.5, 0], [0.68, 0.2], [0.58, 0.2], [0.58, 0.42], [0.8, 0.42], [0.8, 0.32], [1, 0.5], [0.8, 0.68], [0.8, 0.58], [0.58, 0.58], [0.58, 0.8], [0.68, 0.8], [0.5, 1], [0.32, 0.8], [0.42, 0.8], [0.42, 0.58], [0.2, 0.58], [0.2, 0.68], [0, 0.5], [0.2, 0.32], [0.2, 0.42], [0.42, 0.42], [0.42, 0.2], [0.32, 0.2]]),
  },
  { id: 'arrow-bent', name: 'Bent arrow', group: 'arrows', w: 14, h: 12, design: poly([[0, 1], [0, 0.3], [0.65, 0.3], [0.65, 0.1], [1, 0.45], [0.65, 0.8], [0.65, 0.6], [0.3, 0.6], [0.3, 1]]) },
  {
    id: 'arrow-u-turn',
    name: 'U-turn arrow',
    group: 'arrows',
    w: 13,
    h: 13,
    design: path([M([0, 1]), L([0, 0.4]), ...arc(0.4, 0.4, 0.4, 0.4, 180, 360), L([0.8, 0.62]), L([1, 0.62]), L([0.68, 1]), L([0.36, 0.62]), L([0.56, 0.62]), L([0.56, 0.4]), ...arc(0.4, 0.4, 0.16, 0.16, 360, 180), L([0.24, 1]), Z]),
  },
  {
    id: 'arrow-curved',
    name: 'Curved arrow',
    group: 'arrows',
    w: 15,
    h: 10,
    design: path([M(on(0.5, 0.95, 0.5, 0.8, 180)), ...arc(0.5, 0.95, 0.5, 0.8, 180, 290), L(on(0.5, 0.95, 0.62, 0.98, 290)), L(on(0.5, 0.95, 0.4, 0.65, 328)), L(on(0.5, 0.95, 0.18, 0.32, 290)), L(on(0.5, 0.95, 0.3, 0.5, 290)), ...arc(0.5, 0.95, 0.3, 0.5, 290, 180), Z]),
  },
  {
    id: 'arrow-circular',
    name: 'Circular arrow',
    group: 'arrows',
    w: 13,
    h: 13,
    design: path([M(on(0.5, 0.5, 0.5, 0.5, 40)), ...arc(0.5, 0.5, 0.5, 0.5, 40, 300), L(on(0.5, 0.5, 0.62, 0.62, 300)), L(on(0.5, 0.5, 0.4, 0.4, 338)), L(on(0.5, 0.5, 0.18, 0.18, 300)), L(on(0.5, 0.5, 0.3, 0.3, 300)), ...arc(0.5, 0.5, 0.3, 0.3, 300, 40), Z]),
  },
  { id: 'chevron', name: 'Chevron', group: 'arrows', w: 14, h: 9, design: poly([[0, 0], [0.7, 0], [1, 0.5], [0.7, 1], [0, 1], [0.3, 0.5]]) },
  { id: 'arrow-pentagon', name: 'Pentagon arrow', group: 'arrows', w: 14, h: 9, design: poly([[0, 0], [0.7, 0], [1, 0.5], [0.7, 1], [0, 1]]) },
  { id: 'arrow-notched', name: 'Notched arrow', group: 'arrows', w: 16, h: 9, design: poly([...ARROW_RIGHT, [0.15, 0.5]]) },
  // stars and banners
  { id: 'star-4', name: 'Star, 4 points', group: 'stars', w: 12, h: 12, design: star(4, 0.38) },
  { id: 'star-5', name: 'Star, 5 points', group: 'stars', w: 12.6, h: 12, design: star(5, 0.382) },
  { id: 'star-6', name: 'Star, 6 points', group: 'stars', w: 11, h: 12.6, design: star(6, 0.577) },
  { id: 'star-8', name: 'Star, 8 points', group: 'stars', w: 12, h: 12, design: star(8, 0.7) },
  { id: 'star-12', name: 'Star, 12 points', group: 'stars', w: 12, h: 12, design: star(12, 0.76) },
  { id: 'star-16', name: 'Star, 16 points', group: 'stars', w: 12, h: 12, design: star(16, 0.82) },
  { id: 'burst', name: 'Burst', group: 'stars', w: 14, h: 12, design: star(12, [0.55, 0.5, 0.58, 0.48, 0.56, 0.5, 0.6, 0.47, 0.55, 0.5, 0.58, 0.5], [1, 0.82, 0.95, 0.8, 1, 0.85, 0.92, 0.8, 1, 0.84, 0.96, 0.8]) },
  { id: 'banner', name: 'Banner', group: 'stars', w: 18, h: 7, design: poly([[0, 0], [1, 0], [0.9, 0.5], [1, 1], [0, 1], [0.1, 0.5]]) },
  {
    id: 'wave',
    name: 'Wave',
    group: 'stars',
    w: 16,
    h: 9,
    design: path([M([0, 0.2]), C([0.17, 0], [0.33, 0], [0.5, 0.2]), C([0.67, 0.4], [0.83, 0.4], [1, 0.2]), L([1, 0.8]), C([0.83, 1], [0.67, 1], [0.5, 0.8]), C([0.33, 0.6], [0.17, 0.6], [0, 0.8]), Z]),
  },
  // callouts
  { id: 'callout-rect', name: 'Callout, rectangle', group: 'callouts', w: 16, h: 12, design: poly([[0, 0], [1, 0], [1, 0.7], [0.45, 0.7], [0.18, 1], [0.25, 0.7], [0, 0.7]]) },
  {
    id: 'callout-round',
    name: 'Callout, rounded',
    group: 'callouts',
    w: 16,
    h: 12,
    design: path([M([0.1, 0]), L([0.9, 0]), ...arc(0.9, 0.14, 0.1, 0.14, 270, 360), L([1, 0.56]), ...arc(0.9, 0.56, 0.1, 0.14, 0, 90), L([0.45, 0.7]), L([0.18, 1]), L([0.25, 0.7]), L([0.1, 0.7]), ...arc(0.1, 0.56, 0.1, 0.14, 90, 180), L([0, 0.14]), ...arc(0.1, 0.14, 0.1, 0.14, 180, 270), Z]),
  },
  { id: 'callout-oval', name: 'Callout, oval', group: 'callouts', w: 16, h: 12, design: path([M(on(0.5, 0.4, 0.5, 0.4, 110)), L([0.15, 1]), L(on(0.5, 0.4, 0.5, 0.4, 135)), ...arc(0.5, 0.4, 0.5, 0.4, 135, 470), Z]) },
  {
    id: 'callout-cloud',
    name: 'Thought bubble',
    group: 'callouts',
    w: 16,
    h: 13,
    design: path([...moved(cloudSteps(), ([u, v]) => [u, v * 0.8 - 0.06]), ...oval(0.22, 0.84, 0.07, 0.055), ...oval(0.11, 0.955, 0.04, 0.032)]),
  },
  // flow chart
  { id: 'flow-document', name: 'Document', group: 'flow', w: 15, h: 10, design: path([M([0, 0]), L([1, 0]), L([1, 0.8]), C([0.75, 0.65], [0.6, 0.7], [0.5, 0.82]), C([0.38, 0.96], [0.2, 1], [0, 0.88]), Z]) },
  { id: 'flow-delay', name: 'Delay', group: 'flow', w: 14, h: 9, design: path([M([0, 0]), L([0.5, 0]), ...arc(0.5, 0.5, 0.5, 0.5, 270, 450), L([0, 1]), Z]) },
  { id: 'flow-manual-input', name: 'Manual input', group: 'flow', w: 15, h: 9, design: poly([[0, 0.25], [1, 0], [1, 1], [0, 1]]) },
  { id: 'flow-off-page', name: 'Off-page connector', group: 'flow', w: 11, h: 11, design: poly([[0, 0], [1, 0], [1, 0.65], [0.5, 1], [0, 0.65]]) },
  { id: 'flow-stored', name: 'Stored data', group: 'flow', w: 15, h: 9, design: path([M([0.15, 0]), L([1, 0]), ...arc(1, 0.5, 0.15, 0.5, 270, 90), L([0.15, 1]), ...arc(0.15, 0.5, 0.15, 0.5, 90, 270), Z]) },
  { id: 'flow-card', name: 'Card', group: 'flow', w: 14, h: 9, design: poly([[0.2, 0], [1, 0], [1, 1], [0, 1], [0, 0.25]]) },
  { id: 'flow-predefined', name: 'Predefined process', group: 'flow', w: 15, h: 9, design: path([...loop([[0, 0], [1, 0], [1, 1], [0, 1]]), M([0.12, 0]), L([0.12, 1]), M([0.88, 0]), L([0.88, 1])]) },
  { id: 'flow-display', name: 'Display', group: 'flow', w: 15, h: 9, design: path([M([0.18, 0]), L([0.85, 0]), ...arc(0.85, 0.5, 0.15, 0.5, 270, 450), L([0.18, 1]), L([0, 0.5]), Z]) },
  { id: 'flow-merge', name: 'Merge', group: 'flow', w: 12, h: 10, design: poly([[0, 0], [1, 0], [0.5, 1]]) },
  { id: 'flow-collate', name: 'Collate', group: 'flow', w: 9, h: 12, design: path([...loop([[0, 0], [1, 0], [0.5, 0.5]]), ...loop([[0.5, 0.5], [1, 1], [0, 1]])]) },
  { id: 'flow-or', name: 'Or', group: 'flow', w: 10, h: 10, design: path([...oval(0.5, 0.5, 0.5, 0.5), M([0.5, 0]), L([0.5, 1]), M([0, 0.5]), L([1, 0.5])]) },
  { id: 'flow-junction', name: 'Summing junction', group: 'flow', w: 10, h: 10, design: path([...oval(0.5, 0.5, 0.5, 0.5), M(on(0.5, 0.5, 0.5, 0.5, 225)), L(on(0.5, 0.5, 0.5, 0.5, 45)), M(on(0.5, 0.5, 0.5, 0.5, 135)), L(on(0.5, 0.5, 0.5, 0.5, 315))]) },
  // signs and brackets
  { id: 'sign-plus', name: 'Plus sign', group: 'signs', w: 10, h: 10, design: poly(PLUS(0.24)) },
  { id: 'sign-minus', name: 'Minus sign', group: 'signs', w: 10, h: 2.4, design: poly([[0, 0], [1, 0], [1, 1], [0, 1]]) },
  { id: 'sign-multiply', name: 'Multiplication sign', group: 'signs', w: 10, h: 10, design: poly(PLUS(0.24).map(([u, v]): U => [(u - 0.5) * Math.SQRT1_2 - (v - 0.5) * Math.SQRT1_2, (u - 0.5) * Math.SQRT1_2 + (v - 0.5) * Math.SQRT1_2])) },
  { id: 'sign-divide', name: 'Division sign', group: 'signs', w: 10, h: 10, design: path([...loop([[0, 0.39], [1, 0.39], [1, 0.61], [0, 0.61]]), ...oval(0.5, 0.13, 0.13, 0.13), ...oval(0.5, 0.87, 0.13, 0.13)]) },
  { id: 'sign-equal', name: 'Equal sign', group: 'signs', w: 10, h: 7, design: path([...loop([[0, 0], [1, 0], [1, 0.34], [0, 0.34]]), ...loop([[0, 0.66], [1, 0.66], [1, 1], [0, 1]])]) },
  { id: 'bracket-left', name: 'Left bracket', group: 'signs', w: 3, h: 14, design: poly([[1, 0], [0, 0], [0, 1], [1, 1]], true) },
  { id: 'bracket-right', name: 'Right bracket', group: 'signs', w: 3, h: 14, design: poly([[0, 0], [1, 0], [1, 1], [0, 1]], true) },
  {
    id: 'brace-left',
    name: 'Left brace',
    group: 'signs',
    w: 4,
    h: 14,
    design: path([M([1, 0]), C([0.55, 0], [0.5, 0.04], [0.5, 0.12]), L([0.5, 0.38]), C([0.5, 0.46], [0.35, 0.5], [0, 0.5]), C([0.35, 0.5], [0.5, 0.54], [0.5, 0.62]), L([0.5, 0.88]), C([0.5, 0.96], [0.55, 1], [1, 1])]),
  },
  {
    id: 'brace-right',
    name: 'Right brace',
    group: 'signs',
    w: 4,
    h: 14,
    design: path([M([0, 0]), C([0.45, 0], [0.5, 0.04], [0.5, 0.12]), L([0.5, 0.38]), C([0.5, 0.46], [0.65, 0.5], [1, 0.5]), C([0.65, 0.5], [0.5, 0.54], [0.5, 0.62]), L([0.5, 0.88]), C([0.5, 0.96], [0.45, 1], [0, 1])]),
  },
  // gradients and flow: shapes that come with a gradient, as a start
  { id: 'fan', name: 'Fan that fades out', group: 'gradients', w: 14, h: 14, design: path(fan(60)), style: { fill: '#e07b39', stroke: 'none', fillKind: 'radial', fillFrom: [0, 0.5], fillEndOpacity: 0 } },
  { id: 'fan-wide', name: 'Wide fan that fades out', group: 'gradients', w: 12, h: 20.785, design: path(fan(120)), style: { fill: '#e07b39', stroke: 'none', fillKind: 'radial', fillFrom: [0, 0.5], fillEndOpacity: 0 } },
  { id: 'half-glow', name: 'Half circle that fades out', group: 'gradients', w: 18, h: 9, design: path(HALF_CIRCLE), style: { fill: '#3d7dbf', stroke: 'none', fillKind: 'radial', fillFrom: [0.5, 1], fillEndOpacity: 0 } },
  { id: 'glow-spot', name: 'Spot that fades out', group: 'gradients', w: 14, h: 14, design: { kind: 'ellipse' }, style: { fill: '#f2c14e', stroke: 'none', fillKind: 'radial', fillEndOpacity: 0 } },
  { id: 'fading-bar', name: 'Bar that fades out', group: 'gradients', w: 20, h: 5, design: { kind: 'rect', corner: 0 }, style: { fill: '#3d7dbf', stroke: 'none', fillAngleDeg: 0, fillEndOpacity: 0 } },
  { id: 'gradient-bar', name: 'Bar of two colors', group: 'gradients', w: 20, h: 5, design: { kind: 'rect', corner: 0 }, style: { fill: '#3d7dbf', fillTo: '#d1495b', fillAngleDeg: 0 } },
  { id: 'gradient-wedge', name: 'Gradient wedge: more at one end, less at the other', group: 'gradients', w: 20, h: 4, design: poly([[0, 0], [1, 1], [0, 1]]), style: { fill: '#475569', fillTo: '#e2e8f0', fillAngleDeg: 0 } },
];

// ---- from a design to a shape ---------------------------------------------------------------------------------

/** The box a design really fills, curves followed. */
function designBox(d: Design): { x0: number; y0: number; x1: number; y1: number } {
  const b = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
  const take = ([u, v]: U): void => {
    [b.x0, b.y0, b.x1, b.y1] = [Math.min(b.x0, u), Math.min(b.y0, v), Math.max(b.x1, u), Math.max(b.y1, v)];
  };
  if (d.kind === 'poly') d.points.forEach(take);
  else if (d.kind === 'path') {
    let at: U = [0, 0];
    for (const s of d.steps) {
      if (s.op === 'Z') continue;
      if (s.op === 'C') {
        for (let i = 1; i <= 16; i++) {
          const t = i / 16;
          const k = [(1 - t) ** 3, 3 * (1 - t) ** 2 * t, 3 * (1 - t) * t * t, t ** 3];
          take([k[0]! * at[0] + k[1]! * s.a[0] + k[2]! * s.b[0] + k[3]! * s.p[0], k[0]! * at[1] + k[1]! * s.a[1] + k[2]! * s.b[1] + k[3]! * s.p[1]]);
        }
      } else take(s.p);
      at = s.p;
    }
  }
  return Number.isFinite(b.x0) ? b : { x0: 0, y0: 0, x1: 1, y1: 1 };
}
/** A design made to fill its box of 1 by 1 exactly. */
function fitted(d: Design): Design {
  if (d.kind === 'rect' || d.kind === 'ellipse') return d;
  const b = designBox(d);
  const [w, h] = [b.x1 - b.x0, b.y1 - b.y0];
  return turned(d, ([u, v]) => [w > 1e-9 ? (u - b.x0) / w : 0.5, h > 1e-9 ? (v - b.y0) / h : 0.5]);
}
const DESIGNS = new Map(ENTRIES.map((e) => [e.id, { ...e, design: fitted(e.design) }]));

/** What is offered, in the order of the list. */
export interface ReadyShape {
  id: string;
  name: string;
  group: ReadyShapeGroup;
  /** The usual size, mm. */
  widthMm: number;
  heightMm: number;
  /** The look it comes with. Absent: the usual fill and line of a shape. */
  style?: PartStyle;
  /** It is a line without an inside: a bracket, a brace, an arc. */
  open?: boolean;
}
export const READY_SHAPES: readonly ReadyShape[] = ENTRIES.map((e) => ({
  id: e.id,
  name: e.name,
  group: e.group,
  widthMm: e.w,
  heightMm: e.h,
  ...(e.style ? { style: e.style } : {}),
  ...((e.design.kind === 'poly' && e.design.open) || (e.design.kind === 'path' && !e.design.steps.some((s) => s.op === 'Z')) ? { open: true } : {}),
}));

/**
 * The line of a ready shape that is a free outline. A free outline has no line unless one is set (it may be
 * the result of joining shapes, or art from a file), so a ready shape is given the usual ink of a figure.
 */
const READY_LINE = '#111114';

function known(id: string): Entry {
  const e = DESIGNS.get(id);
  if (!e) throw new Error('This shape is not known');
  return e;
}
/** A ready shape at a size, mm, as the settings of a shape. Without a size: its usual one. */
export function readyShapeParams(id: string, widthMm?: number, heightMm?: number): ShapePart['params'] {
  const e = known(id);
  const [w, h] = [Math.max(0.1, widthMm ?? e.w), Math.max(0.1, heightMm ?? e.h)];
  const to = ([u, v]: U): PartPoint => [round3((u - 0.5) * w), round3((v - 0.5) * h)];
  const d = e.design;
  if (d.kind === 'rect') return { shape: 'rect', widthMm: round3(w), heightMm: round3(h), ...(d.corner > 0 ? { cornerMm: round3(d.corner * Math.min(w, h)) } : {}) };
  if (d.kind === 'ellipse') return { shape: 'ellipse', widthMm: round3(w), heightMm: round3(h) };
  if (d.kind === 'poly') return { shape: 'line', points: d.points.map(to), ...(d.open ? {} : { closed: true }) };
  const commands = d.steps.map((s): PartPathCommand => {
    if (s.op === 'Z') return { op: 'Z' };
    const [x, y] = to(s.p);
    if (s.op === 'C') return { op: 'C', x1: to(s.a)[0], y1: to(s.a)[1], x2: to(s.b)[0], y2: to(s.b)[1], x, y };
    return { op: s.op, x, y };
  });
  return { shape: 'path', commands, ...(d.evenOdd ? { evenOdd: true } : {}) };
}

/**
 * A ready shape as a new part. At a point: its usual size, its middle there. From one point to another (a box
 * dragged on the page): that box; with `keepShape` the box keeps the usual proportions of the shape.
 */
export function readyShapePart(id: string, at: Readonly<[number, number]>, to?: Readonly<[number, number]>, keepShape = false): NewDrawnPart {
  const e = known(id);
  let [w, h] = [e.w, e.h];
  let middle: [number, number] = [at[0], at[1]];
  if (to) {
    [w, h] = [Math.max(0.5, Math.abs(to[0] - at[0])), Math.max(0.5, Math.abs(to[1] - at[1]))];
    if (keepShape) {
      const k = Math.max(w / e.w, h / e.h);
      [w, h] = [e.w * k, e.h * k];
    }
    middle = [at[0] + (Math.sign(to[0] - at[0]) || 1) * (w / 2), at[1] + (Math.sign(to[1] - at[1]) || 1) * (h / 2)];
  }
  const params = readyShapeParams(id, w, h);
  const style: PartStyle | undefined = params.shape === 'path' && e.style?.stroke === undefined ? { stroke: READY_LINE, ...e.style } : e.style ? { ...e.style } : undefined;
  return { type: 'shape', name: e.name.split(':')[0]!, place: { xMm: round3(middle[0]), yMm: round3(middle[1]) }, params, ...(style ? { style } : {}) };
}

// ---- drawn by hand -----------------------------------------------------------------------------------------------

/**
 * A line or a closed shape through points of the page, as a new part: its place is the middle of the box of
 * its points. `smooth`: a curve through the points; otherwise straight pieces.
 */
export function shapeThrough(points: readonly Readonly<[number, number]>[], how: { smooth?: boolean; closed?: boolean } = {}): NewDrawnPart {
  if (points.length < 2) throw new Error('A line needs two points or more');
  const xs = points.map((p) => p[0]);
  const ys = points.map((p) => p[1]);
  const [mx, my] = [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2];
  const closed = how.closed === true && points.length >= 3;
  return {
    type: 'shape',
    name: closed ? (how.smooth ? 'Curved shape' : 'Freeform shape') : how.smooth ? 'Curve' : 'Freeform line',
    place: { xMm: round3(mx), yMm: round3(my) },
    params: { shape: how.smooth ? 'curve' : 'line', points: points.map((p): PartPoint => [round3(p[0] - mx), round3(p[1] - my)]), ...(closed ? { closed: true } : {}) },
  };
}

/**
 * Fewer points for a line that was drawn by hand: those that matter for its course, so that no point is
 * farther than `toleranceMm` from the line through the ones that are kept.
 */
export function simplifyTrail(points: readonly Readonly<[number, number]>[], toleranceMm = 0.35): [number, number][] {
  if (points.length <= 2) return points.map((p): [number, number] => [p[0], p[1]]);
  const keep = new Array<boolean>(points.length).fill(false);
  keep[0] = keep[points.length - 1] = true;
  const stack: [number, number][] = [[0, points.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop()!;
    const [p, q] = [points[a]!, points[b]!];
    const long = Math.hypot(q[0] - p[0], q[1] - p[1]);
    let [far, at] = [0, -1];
    for (let i = a + 1; i < b; i++) {
      const r = points[i]!;
      const d = long > 1e-9 ? Math.abs((q[0] - p[0]) * (p[1] - r[1]) - (p[0] - r[0]) * (q[1] - p[1])) / long : Math.hypot(r[0] - p[0], r[1] - p[1]);
      if (d > far) [far, at] = [d, i];
    }
    if (at >= 0 && far > toleranceMm) {
      keep[at] = true;
      stack.push([a, at], [at, b]);
    }
  }
  return points.filter((_, i) => keep[i]).map((p): [number, number] => [p[0], p[1]]);
}
