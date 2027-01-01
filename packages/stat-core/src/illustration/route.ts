/**
 * A way for a line from one point to another that goes around boxes: with right angles (`elbowRoute`) or the
 * shortest way at any angle (`aroundRoute`). An arrow that finds its own way (`route` in its settings) is laid
 * out with these every time something on the page moves (`withRoutes`, called when attachments are settled).
 *
 *     elbowRoute([0, 10], [40, 10], [{ x0: 15, y0: 0, x1: 25, y1: 20 }]);
 *     // from the first point, around the box by its nearer side, to the last point, with right angles only
 *
 * Both keep `clearMm` away from every box. A box that holds an end of the line (a cell around both parts, the
 * part an end is attached inside) does not count. When there is no way around, the line goes straight through.
 */
import type { ArrowPart, Illustration, IllustrationPart } from '../schema/illustration-types.js';
import { round3 } from '../structure/draw-paths.js';
import { arrowEndMm, partPageBox, partToPage, withPartPoints } from './part-geometry.js';

type P = [number, number];
export interface RouteBox {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}
/** The side of a point a line leaves it by, or comes to it from. */
export type RouteSide = 'left' | 'right' | 'up' | 'down';
export interface RouteOptions {
  /** Kept clear around every box, mm. Default 1.5. */
  clearMm?: number;
  /** How long the first and the last straight stretch are at least, mm: room for what is drawn at an end. Default: `clearMm`. */
  leaveMm?: number;
  arriveMm?: number;
  /** The way stays inside this box (the page), where it can. */
  within?: RouteBox;
  /** The side the line leaves its first point by. Absent: toward the other end. */
  leave?: RouteSide;
  /** The side of the last point the line comes from. Absent: toward the other end. */
  arrive?: RouteSide;
}

const STEP: Record<RouteSide, P> = { right: [1, 0], left: [-1, 0], down: [0, 1], up: [0, -1] };
const SIDES: readonly RouteSide[] = ['right', 'down', 'left', 'up'];
const EPS = 1e-6;
const toward = (from: Readonly<P>, to: Readonly<P>): RouteSide => (Math.abs(to[0] - from[0]) >= Math.abs(to[1] - from[1]) ? (to[0] >= from[0] ? 'right' : 'left') : to[1] >= from[1] ? 'down' : 'up');
const inside = (b: RouteBox, p: Readonly<P>): boolean => p[0] > b.x0 + EPS && p[0] < b.x1 - EPS && p[1] > b.y0 + EPS && p[1] < b.y1 - EPS;
const grown = (b: RouteBox, by: number): RouteBox => ({ x0: b.x0 - by, y0: b.y0 - by, x1: b.x1 + by, y1: b.y1 + by });
const sorted = (values: readonly number[]): number[] => {
  const out: number[] = [];
  for (const v of [...values].sort((a, b) => a - b)) if (!out.length || v - out[out.length - 1]! > 1e-4) out.push(v);
  return out;
};

/** Whether the open stretch from a to b passes through the inside of a box. */
function crosses(b: RouteBox, a: Readonly<P>, c: Readonly<P>): boolean {
  // Liang–Barsky against the box made a hair smaller, so that a line along its edge passes
  const [x0, y0, x1, y1] = [b.x0 + EPS, b.y0 + EPS, b.x1 - EPS, b.y1 - EPS];
  if (x1 <= x0 || y1 <= y0) return false;
  const [dx, dy] = [c[0] - a[0], c[1] - a[1]];
  let [t0, t1] = [0, 1];
  for (const [p, q] of [
    [-dx, a[0] - x0],
    [dx, x1 - a[0]],
    [-dy, a[1] - y0],
    [dy, y1 - a[1]],
  ] as const) {
    if (Math.abs(p) < 1e-12) {
      if (q < 0) return false;
      continue;
    }
    const r = q / p;
    if (p < 0) t0 = Math.max(t0, r);
    else t1 = Math.min(t1, r);
    if (t0 > t1) return false;
  }
  return t1 - t0 > 1e-9;
}

/** Points in a row without the ones that say nothing: a point twice, or a point on the straight way between its neighbors. */
export function tidyRoute(points: readonly Readonly<P>[]): P[] {
  const out: P[] = [];
  for (const p of points) {
    const last = out[out.length - 1];
    if (last && Math.hypot(p[0] - last[0], p[1] - last[1]) < 1e-4) continue;
    out.push([p[0], p[1]]);
  }
  for (let i = out.length - 2; i > 0; i--) {
    const [a, b, c] = [out[i - 1]!, out[i]!, out[i + 1]!];
    const cross = (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]);
    const dot = (b[0] - a[0]) * (c[0] - b[0]) + (b[1] - a[1]) * (c[1] - b[1]);
    if (Math.abs(cross) < 1e-6 && dot > 0) out.splice(i, 1);
  }
  return out.map(([x, y]): P => [round3(x), round3(y)]);
}

interface Laid {
  s: P;
  t: P;
  leave: RouteSide;
  arrive: RouteSide;
  live: RouteBox[];
  bounds: RouteBox;
}
/** The two ends a little way out, the boxes that count, and the region the way stays in. */
function laid(a: Readonly<P>, b: Readonly<P>, boxes: readonly RouteBox[], options: RouteOptions): Laid {
  const clear = options.clearMm ?? 1.5;
  const leave = options.leave ?? toward(a, b);
  const arrive = options.arrive ?? toward(b, a);
  const [out, back] = [Math.max(clear, options.leaveMm ?? 0), Math.max(clear, options.arriveMm ?? 0)];
  const s: P = [a[0] + STEP[leave][0] * out, a[1] + STEP[leave][1] * out];
  const t: P = [b[0] + STEP[arrive][0] * back, b[1] + STEP[arrive][1] * back];
  const live = boxes.map((box) => grown(box, clear)).filter((box) => !inside(box, s) && !inside(box, t));
  const reach = [s, t, a, b];
  const w = options.within;
  const all = w ? [w] : live;
  const bounds = {
    x0: Math.min(...reach.map((p) => p[0]), ...all.map((x) => x.x0)) - (w ? 0 : clear),
    y0: Math.min(...reach.map((p) => p[1]), ...all.map((x) => x.y0)) - (w ? 0 : clear),
    x1: Math.max(...reach.map((p) => p[0]), ...all.map((x) => x.x1)) + (w ? 0 : clear),
    y1: Math.max(...reach.map((p) => p[1]), ...all.map((x) => x.y1)) + (w ? 0 : clear),
  };
  return { s, t, leave, arrive, live, bounds };
}

/** A small heap of numbers with a cost each: the cheapest comes out first. */
class Cheapest {
  private items: number[] = [];
  private costs: number[] = [];
  get size(): number {
    return this.items.length;
  }
  push(item: number, cost: number): void {
    let i = this.items.length;
    this.items.push(item);
    this.costs.push(cost);
    while (i > 0) {
      const up = (i - 1) >> 1;
      if (this.costs[up]! <= this.costs[i]!) break;
      this.swap(i, up);
      i = up;
    }
  }
  pop(): [number, number] {
    const top: [number, number] = [this.items[0]!, this.costs[0]!];
    const [item, cost] = [this.items.pop()!, this.costs.pop()!];
    if (this.items.length) {
      this.items[0] = item;
      this.costs[0] = cost;
      let i = 0;
      for (;;) {
        const [l, r] = [2 * i + 1, 2 * i + 2];
        let least = i;
        if (l < this.items.length && this.costs[l]! < this.costs[least]!) least = l;
        if (r < this.items.length && this.costs[r]! < this.costs[least]!) least = r;
        if (least === i) break;
        this.swap(i, least);
        i = least;
      }
    }
    return top;
  }
  private swap(i: number, j: number): void {
    [this.items[i], this.items[j]] = [this.items[j]!, this.items[i]!];
    [this.costs[i], this.costs[j]] = [this.costs[j]!, this.costs[i]!];
  }
}

/** What a turn costs, in mm of way: a way with fewer corners is taken over one that is a little shorter. */
const TURN_MM = 6;

function elbowOver(a: Readonly<P>, b: Readonly<P>, lay: Laid): P[] | null {
  const { s, t, live, bounds } = lay;
  const within = (v: number, lo: number, hi: number): boolean => v >= lo - EPS && v <= hi + EPS;
  const xs = sorted([s[0], t[0], (s[0] + t[0]) / 2, bounds.x0, bounds.x1, ...live.flatMap((x) => [x.x0, x.x1])].filter((v) => within(v, bounds.x0, bounds.x1)));
  const ys = sorted([s[1], t[1], (s[1] + t[1]) / 2, bounds.y0, bounds.y1, ...live.flatMap((x) => [x.y0, x.y1])].filter((v) => within(v, bounds.y0, bounds.y1)));
  const [nx, ny] = [xs.length, ys.length];
  const at = (values: readonly number[], v: number): number => values.findIndex((x) => Math.abs(x - v) < 1e-4);
  const [si, sj, ti, tj] = [at(xs, s[0]), at(ys, s[1]), at(xs, t[0]), at(ys, t[1])];
  if (si < 0 || sj < 0 || ti < 0 || tj < 0) return null;
  const free = (p: Readonly<P>): boolean => !live.some((box) => inside(box, p));
  // a step from one line of the grid to the next is free when its middle is: the grid has every edge of every box
  const stepFree = (i: number, j: number, side: number): boolean => {
    const [dx, dy] = STEP[SIDES[side]!];
    const [i2, j2] = [i + dx, j + dy];
    if (i2 < 0 || j2 < 0 || i2 >= nx || j2 >= ny) return false;
    return free([(xs[i]! + xs[i2]!) / 2, (ys[j]! + ys[j2]!) / 2]) && free([xs[i2]!, ys[j2]!]);
  };
  const key = (i: number, j: number, side: number): number => (j * nx + i) * 4 + side;
  const cost = new Float64Array(nx * ny * 4).fill(Infinity);
  const from = new Int32Array(nx * ny * 4).fill(-1);
  const start = key(si, sj, SIDES.indexOf(lay.leave));
  // the last stretch runs against the side it comes from
  const last = (SIDES.indexOf(lay.arrive) + 2) % 4;
  // of ways that are as short with as few corners, the one that turns nearest the middle
  const mid: P = [(s[0] + t[0]) / 2, (s[1] + t[1]) / 2];
  cost[start] = 0;
  const open = new Cheapest();
  open.push(start, 0);
  let found = -1;
  while (open.size) {
    const [k, c] = open.pop();
    if (c > cost[k]! + 1e-9) continue;
    const side = k % 4;
    const cell = (k - side) / 4;
    const [i, j] = [cell % nx, Math.floor(cell / nx)];
    if (i === ti && j === tj) {
      found = k;
      break;
    }
    for (let next = 0; next < 4; next++) {
      // never straight back
      if (next === (side + 2) % 4 || !stepFree(i, j, next)) continue;
      const [dx, dy] = STEP[SIDES[next]!];
      const [i2, j2] = [i + dx, j + dy];
      const far = Math.abs(xs[i2]! - xs[i]!) + Math.abs(ys[j2]! - ys[j]!);
      const corner = (x: number, y: number): number => TURN_MM + 0.002 * (Math.abs(x - mid[0]) + Math.abs(y - mid[1]));
      const arriving = i2 === ti && j2 === tj && next !== last ? corner(xs[i2]!, ys[j2]!) : 0;
      const turn = next === side ? 0 : corner(xs[i]!, ys[j]!);
      const c2 = c + far + turn + arriving;
      const k2 = key(i2, j2, next);
      if (c2 < cost[k2]! - 1e-9) {
        cost[k2] = c2;
        from[k2] = k;
        open.push(k2, c2);
      }
    }
  }
  if (found < 0) return null;
  const way: P[] = [];
  for (let k = found; k >= 0; k = from[k]!) {
    const cell = (k - (k % 4)) / 4;
    way.push([xs[cell % nx]!, ys[Math.floor(cell / nx)]!]);
  }
  return tidyRoute([a, ...way.reverse(), b]);
}

/**
 * From `a` to `b` with right angles only, around the boxes. The line leaves `a` and comes to `b` square to the
 * side it is asked to; of the ways there are it takes a short one with few corners. No way around: straight
 * through, still with right angles.
 */
export function elbowRoute(a: Readonly<P>, b: Readonly<P>, boxes: readonly RouteBox[], options: RouteOptions = {}): P[] {
  const once = (o: RouteOptions): { way: P[]; counted: number } => {
    const lay = laid(a, b, boxes, o);
    return { way: elbowOver(a, b, lay) ?? elbowOver(a, b, { ...lay, live: [] }) ?? tidyRoute([a, [b[0], a[1]], b]), counted: lay.live.length };
  };
  const { leaveMm, arriveMm, ...rest } = options;
  const plain = once(rest);
  if (!leaveMm && !arriveMm) return plain.way;
  // with room at its ends, as long as that costs no corner and no box is passed over for it
  const roomy = once(options);
  return roomy.counted === plain.counted && roomy.way.length <= plain.way.length ? roomy.way : plain.way;
}

/**
 * From `a` to `b` by the shortest way around the boxes, at any angle: straight where nothing is in the way, past
 * the corners of what is. No way around: straight through.
 */
export function aroundRoute(a: Readonly<P>, b: Readonly<P>, boxes: readonly RouteBox[], options: RouteOptions = {}): P[] {
  const { s, t, live, bounds } = laid(a, b, boxes, options);
  const clear = options.clearMm ?? 1.5;
  const clearWay = (p: Readonly<P>, q: Readonly<P>): boolean => !live.some((box) => crosses(box, p, q));
  // from an end itself: the part the end is on is kept clear of only by its body, not by the room around it
  const clearFromEnd = (p: Readonly<P>, q: Readonly<P>): boolean => !live.some((box) => crosses(inside(box, p) || inside(box, q) ? grown(box, -clear) : box, p, q));
  if (clearFromEnd(a, b)) return tidyRoute([a, b]);
  const inBounds = (p: Readonly<P>): boolean => p[0] >= bounds.x0 - EPS && p[0] <= bounds.x1 + EPS && p[1] >= bounds.y0 - EPS && p[1] <= bounds.y1 + EPS;
  const corners = live
    .flatMap((box): P[] => [
      [box.x0, box.y0],
      [box.x1, box.y0],
      [box.x1, box.y1],
      [box.x0, box.y1],
    ])
    .filter((p) => inBounds(p) && !live.some((box) => inside(box, p)));
  const nodes: P[] = [s, t, ...corners];
  const n = nodes.length;
  const cost = new Array<number>(n).fill(Infinity);
  const from = new Array<number>(n).fill(-1);
  const done = new Array<boolean>(n).fill(false);
  cost[0] = 0;
  for (;;) {
    let u = -1;
    for (let i = 0; i < n; i++) if (!done[i] && cost[i]! < Infinity && (u < 0 || cost[i]! < cost[u]!)) u = i;
    if (u < 0 || u === 1) break;
    done[u] = true;
    for (let v = 0; v < n; v++) {
      if (done[v]) continue;
      const far = Math.hypot(nodes[v]![0] - nodes[u]![0], nodes[v]![1] - nodes[u]![1]);
      if (cost[u]! + far >= cost[v]! || !clearWay(nodes[u]!, nodes[v]!)) continue;
      cost[v] = cost[u]! + far;
      from[v] = u;
    }
  }
  if (cost[1] === Infinity) return tidyRoute([a, b]);
  const way: P[] = [];
  for (let k = 1; k >= 0; k = from[k]!) way.push(nodes[k]!);
  way.reverse();
  // the two short stretches at the ends are only there to get clear of the parts the ends are on
  const first = way.length > 1 && clearFromEnd(a, way[1]!) ? way.slice(1) : way;
  const both = first.length > 1 && clearFromEnd(first[first.length - 2]!, b) ? first.slice(0, -1) : first;
  return tidyRoute([a, ...both, b]);
}

// ---- arrows that find their own way --------------------------------------------------------------------

/** The side of a box a point on it (or near it) looks out of. Null for a point well inside. */
export function sideOfBox(box: RouteBox, p: Readonly<P>): RouteSide | null {
  const d: [RouteSide, number][] = [
    ['left', p[0] - box.x0],
    ['right', box.x1 - p[0]],
    ['up', p[1] - box.y0],
    ['down', box.y1 - p[1]],
  ];
  const nearest = d.reduce((best, x) => (x[1] < best[1] ? x : best));
  const least = Math.min(box.x1 - box.x0, box.y1 - box.y0);
  return nearest[1] > Math.max(1, least * 0.3) ? null : nearest[0];
}

const THIN = new Set(['line', 'curve']);
/** What an arrow goes around: every part that is shown and has a body. Lines, other arrows, clouds of ions and what rides on the arrow itself do not count. */
export function routeObstacles(illustration: Illustration, arrow: ArrowPart, hidden: (part: IllustrationPart) => boolean = (p) => p.hidden === true): RouteBox[] {
  const out: RouteBox[] = [];
  for (const p of illustration.parts) {
    if (p.id === arrow.id || hidden(p) || p.type === 'arrow' || p.attach?.to === arrow.id) continue;
    if (p.type === 'shape' && THIN.has(p.params.shape)) continue;
    if (p.type === 'ion' && (p.params.count ?? 1) > 1) continue;
    out.push(partPageBox(p));
  }
  return out;
}

/** An arrow with `route` laid out between its two ends as they are now. The same object when it lies so already, and for an arrow that keeps the way it was drawn. */
export function routedArrow(illustration: Illustration, arrow: ArrowPart, hidden?: (part: IllustrationPart) => boolean): ArrowPart {
  const how = arrow.params.route;
  if (!how) return arrow;
  const page = arrow.params.points.map((p) => partToPage(arrow.place, p));
  if (page.length < 2) return arrow;
  const [a, b] = [page[0]!, page[page.length - 1]!];
  const boxOf = (id: string | undefined): RouteBox | null => {
    const host = id ? illustration.parts.find((p) => p.id === id) : undefined;
    return host ? partPageBox(host) : null;
  };
  const [hostA, hostB] = [boxOf(arrow.attach?.to), boxOf(arrow.attachEnd?.to)];
  // with right angles, the stretch at an end is long enough for what is drawn there and the rounded corner after it
  const weight = arrow.style?.strokeWidthPt ?? 0.75;
  const room = (end: string | undefined): number => (end && end !== 'none' ? arrowEndMm(weight, arrow.params.endScale) + 1.2 : 0);
  const options: RouteOptions = {
    within: { x0: 0, y0: 0, x1: illustration.widthMm, y1: illustration.heightMm },
    ...(how === 'elbow' ? { leaveMm: room(arrow.params.pair ? arrow.params.head : arrow.params.tail), arriveMm: room(arrow.params.head) } : {}),
    ...(hostA && sideOfBox(hostA, a) ? { leave: sideOfBox(hostA, a)! } : {}),
    ...(hostB && sideOfBox(hostB, b) ? { arrive: sideOfBox(hostB, b)! } : {}),
  };
  const boxes = routeObstacles(illustration, arrow, hidden);
  const way = how === 'elbow' ? elbowRoute(a, b, boxes, options) : aroundRoute(a, b, boxes, options);
  if (way.length === page.length && way.every((p, i) => Math.abs(p[0] - page[i]![0]) < 2e-3 && Math.abs(p[1] - page[i]![1]) < 2e-3)) return arrow;
  const { turnDeg: _turn, flipped: _flip, ...flat } = arrow.place;
  return withPartPoints({ ...arrow, place: { ...flat, xMm: 0, yMm: 0 } }, way) as ArrowPart;
}

/** Every arrow that finds its own way, laid out for the drawing as it is now. The same object when nothing changed. */
export function withRoutes(illustration: Illustration, hidden?: (part: IllustrationPart) => boolean): Illustration {
  let changed = false;
  const parts = illustration.parts.map((p) => {
    if (p.type !== 'arrow' || !p.params.route) return p;
    const next = routedArrow(illustration, p, hidden);
    if (next !== p) changed = true;
    return next;
  });
  return changed ? { ...illustration, parts } : illustration;
}
