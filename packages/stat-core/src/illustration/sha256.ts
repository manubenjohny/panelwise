/** SHA-256 (FIPS 180-4) in plain TypeScript: the browser's own is asynchronous and missing on some pages. */

const K = new Uint32Array(64);
const START = new Uint32Array(8);
{
  // the first 32 bits behind the point of the cube roots (and square roots) of the first primes
  const isPrime = (n: number): boolean => {
    for (let d = 2; d * d <= n; d++) if (n % d === 0) return false;
    return true;
  };
  const bits = (v: number): number => ((v - Math.floor(v)) * 2 ** 32) >>> 0;
  for (let n = 2, k = 0; k < 64; n++) {
    if (!isPrime(n)) continue;
    if (k < 8) START[k] = bits(Math.sqrt(n));
    K[k++] = bits(Math.cbrt(n));
  }
}

/** The hash of the bytes as 64 hex letters. */
export function sha256Hex(bytes: Uint8Array): string {
  const h = START.slice();
  const w = new Uint32Array(64);
  const block = (data: Uint8Array, at: number): void => {
    for (let i = 0; i < 16; i++, at += 4) w[i] = (data[at] << 24) | (data[at + 1] << 16) | (data[at + 2] << 8) | data[at + 3];
    for (let i = 16; i < 64; i++) {
      const [x, y] = [w[i - 15], w[i - 2]];
      const s0 = ((x >>> 7) | (x << 25)) ^ ((x >>> 18) | (x << 14)) ^ (x >>> 3);
      const s1 = ((y >>> 17) | (y << 15)) ^ ((y >>> 19) | (y << 13)) ^ (y >>> 10);
      w[i] = w[i - 16] + s0 + w[i - 7] + s1;
    }
    let [a, b, c, d, e, f, g, p] = h;
    for (let i = 0; i < 64; i++) {
      const s1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
      const t1 = (p + s1 + ((e & f) ^ (~e & g)) + K[i] + w[i]) | 0;
      const s0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
      const t2 = (s0 + ((a & b) ^ (a & c) ^ (b & c))) | 0;
      p = g;
      g = f;
      f = e;
      e = (d + t1) | 0;
      d = c;
      c = b;
      b = a;
      a = (t1 + t2) | 0;
    }
    h[0] += a;
    h[1] += b;
    h[2] += c;
    h[3] += d;
    h[4] += e;
    h[5] += f;
    h[6] += g;
    h[7] += p;
  };
  const whole = bytes.length - (bytes.length % 64);
  for (let at = 0; at < whole; at += 64) block(bytes, at);
  // the rest, a 1 bit, zeros, and the length in bits
  const rest = bytes.subarray(whole);
  const tail = new Uint8Array(rest.length < 56 ? 64 : 128);
  tail.set(rest);
  tail[rest.length] = 0x80;
  const length = new DataView(tail.buffer);
  length.setUint32(tail.length - 8, Math.floor(bytes.length / 2 ** 29));
  length.setUint32(tail.length - 4, (bytes.length * 8) >>> 0);
  for (let at = 0; at < tail.length; at += 64) block(tail, at);
  return Array.from(h, (v) => v.toString(16).padStart(8, '0')).join('');
}

/**
 * Plain data as text that does not depend on the order of the fields: names sorted, absent fields left out,
 * numbers as in a saved project. For hashing inputs, which must not change by saving and opening.
 */
export function canonicalText(value: unknown): string {
  return JSON.stringify(value, (_key, v: unknown) =>
    v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) : v,
  );
}
