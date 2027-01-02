/**
 * Where a line crosses the X axis. NaN for a level line: one with a slope of 0, or with the trace of a slope
 * that rounding leaves (it would cross further out than data reach). A small slope alone is no level line: a
 * current in amperes against a voltage in millivolts has one of 1e-15 and less.
 */
export function lineCrossing(slope: number, intercept: number): number {
  if (slope === 0) return Number.NaN;
  const x = -intercept / slope;
  return Math.abs(slope) > 1e-15 || Math.abs(x) < 1e12 ? x : Number.NaN;
}
