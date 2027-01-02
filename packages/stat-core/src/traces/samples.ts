/**
 * Compact sample storage for continuous recordings: base64 of little-endian Float32.
 *
 * Pure TypeScript (no Buffer / atob), so it runs identically in the browser, the web worker,
 * Node and the desktop sidecar.
 */

import type { TraceChannel, TraceSet, TraceTimeUnit } from '../schema/trace-types.js';

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const B64_LOOKUP = (() => {
  const t = new Int16Array(256).fill(-1);
  for (let i = 0; i < B64.length; i++) t[B64.charCodeAt(i)] = i;
  // URL-safe variants are accepted on decode.
  t['-'.charCodeAt(0)] = 62;
  t['_'.charCodeAt(0)] = 63;
  return t;
})();

const LITTLE_ENDIAN_HOST = new Uint8Array(new Uint16Array([1]).buffer)[0] === 1;

/**
 * A 32-bit sample with the fewest digits that read back as the same 32-bit number (at most nine). Seven digits,
 * the usual "precision" of such numbers, change many of them.
 */
export function float32Number(v: number): number {
  for (let digits = 6; digits < 9; digits++) {
    const short = Number(v.toPrecision(digits));
    if (Math.fround(short) === v) return short;
  }
  return Number(v.toPrecision(9));
}

/** Encode raw bytes as standard base64 (with padding). */
export function bytesToBase64(bytes: Uint8Array): string {
  // The browser's own way, where it has one: far faster for pictures.
  const own = bytes as Uint8Array & { toBase64?: () => string };
  if (typeof own.toBase64 === 'function') return own.toBase64();
  const parts: string[] = [];
  const CHUNK = 3 * 8192;
  for (let start = 0; start < bytes.length; start += CHUNK) {
    const end = Math.min(bytes.length, start + CHUNK);
    let s = '';
    let i = start;
    for (; i + 2 < end; i += 3) {
      const n = (bytes[i]! << 16) | (bytes[i + 1]! << 8) | bytes[i + 2]!;
      s += B64[(n >> 18) & 63]! + B64[(n >> 12) & 63]! + B64[(n >> 6) & 63]! + B64[n & 63]!;
    }
    const rem = end - i;
    if (rem === 1) {
      const n = bytes[i]! << 16;
      s += B64[(n >> 18) & 63]! + B64[(n >> 12) & 63]! + '==';
    } else if (rem === 2) {
      const n = (bytes[i]! << 16) | (bytes[i + 1]! << 8);
      s += B64[(n >> 18) & 63]! + B64[(n >> 12) & 63]! + B64[(n >> 6) & 63]! + '=';
    }
    parts.push(s);
  }
  return parts.join('');
}

/** Decode standard or URL-safe base64 (padding optional, whitespace ignored). */
export function base64ToBytes(text: string): Uint8Array {
  const own = Uint8Array as unknown as { fromBase64?: (text: string) => Uint8Array };
  if (typeof own.fromBase64 === 'function') {
    try {
      return own.fromBase64(text);
    } catch {
      // URL-safe letters or a real mistake: decided below.
    }
  }
  let len = text.length;
  while (len > 0 && (text[len - 1] === '=' || text.charCodeAt(len - 1) <= 32)) len--;
  const out = new Uint8Array(Math.floor((len * 3) / 4));
  let o = 0;
  let acc = 0;
  let bits = 0;
  for (let i = 0; i < len; i++) {
    const c = text.charCodeAt(i);
    const v = c < 256 ? B64_LOOKUP[c]! : -1;
    if (v < 0) {
      if (c <= 32) continue;
      throw new Error(`Invalid base64 character at position ${i}`);
    }
    acc = (acc << 6) | v;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out[o++] = (acc >> bits) & 0xff;
    }
  }
  return o === out.length ? out : out.slice(0, o);
}

/** Encode samples as base64 little-endian Float32. */
export function encodeSamples(values: ArrayLike<number>): string {
  const f = values instanceof Float32Array ? values : Float32Array.from(values as ArrayLike<number>);
  let bytes: Uint8Array;
  if (LITTLE_ENDIAN_HOST) {
    bytes = new Uint8Array(f.buffer, f.byteOffset, f.byteLength);
  } else {
    bytes = new Uint8Array(f.length * 4);
    const dv = new DataView(bytes.buffer);
    for (let i = 0; i < f.length; i++) dv.setFloat32(i * 4, f[i]!, true);
  }
  return bytesToBase64(bytes);
}

// Small decode cache: decoding the same multi-megabyte string repeatedly (every evaluation)
// is wasteful. Keys are the strings themselves (V8 caches string hashes).
const DECODE_CACHE = new Map<string, Float32Array>();
const DECODE_CACHE_MAX_BYTES = 64 * 1024 * 1024;
let decodeCacheBytes = 0;

/** Decode base64 little-endian Float32 samples. The returned array must not be mutated. */
export function decodeSamples(text: string): Float32Array {
  if (!text) return new Float32Array(0);
  const hit = DECODE_CACHE.get(text);
  if (hit) {
    // refresh LRU position
    DECODE_CACHE.delete(text);
    DECODE_CACHE.set(text, hit);
    return hit;
  }
  const bytes = base64ToBytes(text);
  const n = Math.floor(bytes.length / 4);
  let out: Float32Array;
  if (LITTLE_ENDIAN_HOST && bytes.byteOffset % 4 === 0) {
    out = new Float32Array(bytes.buffer, bytes.byteOffset, n);
  } else {
    out = new Float32Array(n);
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    for (let i = 0; i < n; i++) out[i] = dv.getFloat32(i * 4, true);
  }
  if (text.length > 64) {
    DECODE_CACHE.set(text, out);
    decodeCacheBytes += out.byteLength;
    while (decodeCacheBytes > DECODE_CACHE_MAX_BYTES && DECODE_CACHE.size > 1) {
      const firstKey = DECODE_CACHE.keys().next().value as string;
      decodeCacheBytes -= DECODE_CACHE.get(firstKey)!.byteLength;
      DECODE_CACHE.delete(firstKey);
    }
  }
  return out;
}

/** Number of samples in an encoded string without decoding it. */
export function encodedSampleCount(text: string): number {
  let len = text.length;
  while (len > 0 && text[len - 1] === '=') len--;
  return Math.floor(Math.floor((len * 3) / 4) / 4);
}

// ---------------------------------------------------------------------------
// Time units
// ---------------------------------------------------------------------------

export const TRACE_TIME_UNIT_SECONDS: Readonly<Record<TraceTimeUnit, number>> = {
  s: 1,
  ms: 1e-3,
  us: 1e-6,
};

export const TRACE_TIME_UNIT_LABEL: Readonly<Record<TraceTimeUnit, string>> = {
  s: 's',
  ms: 'ms',
  us: 'µs',
};

/** Sampling rate in Hz of a trace set. */
export function traceSampleRateHz(set: Pick<TraceSet, 'samplingInterval' | 'timeUnit'>): number {
  return 1 / (set.samplingInterval * TRACE_TIME_UNIT_SECONDS[set.timeUnit]);
}

/** Convert a duration between time units. */
export function convertTraceTime(value: number, from: TraceTimeUnit, to: TraceTimeUnit): number {
  return (value * TRACE_TIME_UNIT_SECONDS[from]) / TRACE_TIME_UNIT_SECONDS[to];
}

/** The channel drawn / measured by default. */
export function primaryTraceChannel(set: TraceSet, channelId?: string): TraceChannel | undefined {
  if (channelId) {
    const ch = set.channels.find((c) => c.id === channelId);
    if (ch) return ch;
  }
  if (set.primaryChannelId) {
    const ch = set.channels.find((c) => c.id === set.primaryChannelId);
    if (ch) return ch;
  }
  return set.channels.find((c) => (c.role ?? 'signal') === 'signal') ?? set.channels[0];
}

/** Longest sweep length (samples) of a channel. */
export function traceChannelLength(ch: TraceChannel): number {
  let n = 0;
  for (const d of ch.data) n = Math.max(n, encodedSampleCount(d));
  return n;
}

/** Duration of a trace set in its time unit. */
export function traceSetDuration(set: TraceSet): number {
  const ch = primaryTraceChannel(set);
  const n = ch ? traceChannelLength(ch) : 0;
  return Math.max(0, n - 1) * set.samplingInterval;
}
