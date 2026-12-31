/**
 * Bending a line through points into an arc of a circle: a membrane that curves between its two ends. The bend
 * is told in degrees of the circle: 0 is straight, 180 a half circle; above zero the middle goes to the left of
 * the way from the first point to the last, which is up on the page for a line drawn from left to right.
 */
type P = [number, number];
const round3 = (v: number): number => Math.round(v * 1000) / 1000;

/** The widest bend that is made: beyond it the two ends would nearly meet. */
export const MOST_BEND_DEG = 330;

/** The left of the way from `a` to `b`, as a unit vector, and the length of that way. */
function across(a: Readonly<P>, b: Readonly<P>): { n: P; c: number } {
  const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
  const c = Math.hypot(dx, dy);
  return { n: c > 1e-9 ? [dy / c, -dx / c] : [0, -1], c };
}

/** How far the middle of an arc of `bendDeg` between two points `c` apart stands off the straight way, and back. */
export const sagOfBend = (bendDeg: number, c: number): number => (c / 2) * Math.tan((bendDeg * Math.PI) / 720);
export const bendOfSag = (sagMm: number, c: number): number => (c > 1e-9 ? (Math.atan((2 * sagMm) / c) * 720) / Math.PI : 0);

/** Points from `a` to `b` on an arc of a circle of `bendDeg` degrees: three in a straight line for no bend, more the further it bends. */
export function arcThrough(a: Readonly<P>, b: Readonly<P>, bendDeg: number): P[] {
  const bend = Math.max(-MOST_BEND_DEG, Math.min(MOST_BEND_DEG, bendDeg));
  const { n, c } = across(a, b);
  const mid: P = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  if (Math.abs(bend) < 0.5 || c < 1e-6) return [[round3(a[0]), round3(a[1])], [round3(mid[0]), round3(mid[1])], [round3(b[0]), round3(b[1])]];
  const theta = (Math.abs(bend) * Math.PI) / 180;
  const side = bend > 0 ? 1 : -1;
  const radius = c / (2 * Math.sin(theta / 2));
  // the middle of the circle: on the other side of the straight way for a bend under a half circle
  const k = -side * radius * Math.cos(theta / 2);
  const center: P = [mid[0] + n[0] * k, mid[1] + n[1] * k];
  const from = Math.atan2(a[1] - center[1], a[0] - center[0]);
  const count = Math.abs(bend) > 240 ? 9 : Math.abs(bend) > 110 ? 7 : 5;
  const apex: P = [mid[0] + n[0] * (k + side * radius), mid[1] + n[1] * (k + side * radius)];
  const along = (turn: number): P[] => Array.from({ length: count }, (_, i): P => [center[0] + radius * Math.cos(from + (turn * theta * i) / (count - 1)), center[1] + radius * Math.sin(from + (turn * theta * i) / (count - 1))]);
  const off = (points: P[]): number => Math.hypot(points[(count - 1) / 2]![0] - apex[0], points[(count - 1) / 2]![1] - apex[1]);
  const [one, other] = [along(1), along(-1)];
  const points = off(one) <= off(other) ? one : other;
  // the two ends stay exactly where they are
  points[0] = [a[0], a[1]];
  points[count - 1] = [b[0], b[1]];
  return points.map(([x, y]): P => [round3(x), round3(y)]);
}

/**
 * The bend of a line through points, in degrees, when its points lie on an arc of a circle between its ends
 * (or in a straight line: 0). Null for a line of another shape, one that was drawn by hand.
 */
export function bendOf(points: readonly Readonly<P>[]): number | null {
  if (points.length < 2) return null;
  const [a, b] = [points[0]!, points[points.length - 1]!];
  const { n, c } = across(a, b);
  if (c < 1e-6) return null;
  const mid: P = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  // every point by how far along the straight way it is, and how far off it
  const uv = points.map((p): P => [((p[0] - mid[0]) * (b[0] - a[0]) + (p[1] - mid[1]) * (b[1] - a[1])) / c, (p[0] - mid[0]) * n[0] + (p[1] - mid[1]) * n[1]]);
  const far = uv.reduce((best, p) => (Math.abs(p[1]) > Math.abs(best[1]) ? p : best), [0, 0] as P);
  const slack = 0.03 * c + 0.05;
  if (Math.abs(far[1]) < slack / 2) return uv.every((p) => Math.abs(p[1]) < slack) ? 0 : null;
  // the circle through the two ends and the point that is furthest off
  const k = (far[0] * far[0] + far[1] * far[1] - (c * c) / 4) / (2 * far[1]);
  const radius = Math.hypot(c / 2, k);
  if (!uv.every((p) => Math.abs(Math.hypot(p[0], p[1] - k) - radius) < slack)) return null;
  const bend = bendOfSag(k + Math.sign(far[1]) * radius, c);
  return Math.abs(bend) > MOST_BEND_DEG + 1 ? null : Math.round(bend * 10) / 10;
}
