/**
 * Ratios of squares that do not depend on the unit of the data.
 *
 * A variance of values near 1e-90 is near 1e-180, and its square is below the smallest number a computer
 * holds: the ratio of two such squares becomes 0/0. The sums are divided by a power of two near their size
 * first. That division is exact, so values of ordinary size give the same result to the last digit.
 */

/** A power of two near a size, or 1 for 0 and for what is no number. */
export function binaryScale(size: number): number {
  if (!(size > 0) || !Number.isFinite(size)) return 1;
  return 2 ** Math.max(-1022, Math.min(1023, Math.floor(Math.log2(size))));
}

/**
 * Welch–Satterthwaite degrees of freedom of a difference of two means, from the squared standard error of each
 * mean (variance / n) and its degrees of freedom (n − 1). NaN when both are 0.
 */
export function welchSatterthwaiteDf(vA: number, dfA: number, vB: number, dfB: number): number {
  const scale = binaryScale(Math.max(vA, vB));
  const a = vA / scale;
  const b = vB / scale;
  const sum = a + b;
  return (sum * sum) / ((a * a) / dfA + (b * b) / dfB);
}

/** Pearson's r from the sums of products and of squares about the means (not held to −1 … 1). */
export function correlationFromSums(sxy: number, sxx: number, syy: number): number {
  const x = binaryScale(Math.sqrt(sxx));
  const y = binaryScale(Math.sqrt(syy));
  return sxy / x / y / Math.sqrt((sxx / x / x) * (syy / y / y));
}
