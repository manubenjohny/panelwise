/**
 * Base64 / data-URI helpers (no atob / btoa / Buffer dependency), fast enough for 50 MB payloads.
 * Newer browsers have their own, far faster way, which is used where it exists.
 */

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

/** char code → 6-bit value; -1 invalid, -2 whitespace (skipped), -3 padding '='. */
const DECODE = (() => {
  const t = new Int8Array(256).fill(-1);
  for (let i = 0; i < 64; i++) t[ALPHABET.charCodeAt(i)] = i;
  t[0x2d] = 62; // '-' (base64url)
  t[0x5f] = 63; // '_' (base64url)
  for (const c of [0x20, 0x09, 0x0a, 0x0d, 0x0c, 0x0b]) t[c] = -2;
  t[0x3d] = -3;
  return t;
})();

/** Two-character lookup: 12-bit value → char codes (hi << 8 | lo). */
const ENCODE_PAIRS = (() => {
  const t = new Uint16Array(4096);
  for (let i = 0; i < 4096; i++) t[i] = (ALPHABET.charCodeAt(i >> 6) << 8) | ALPHABET.charCodeAt(i & 63);
  return t;
})();

/**
 * Decode standard or URL-safe base64. Whitespace is ignored; padding is optional.
 * Throws on characters outside the base64 alphabet or data after padding.
 */
export function base64ToBytes(b64: string): Uint8Array {
  const own = Uint8Array as unknown as { fromBase64?: (text: string) => Uint8Array };
  if (typeof own.fromBase64 === 'function') {
    try {
      return own.fromBase64(b64);
    } catch {
      // URL-safe letters or a real mistake: decided below.
    }
  }
  const len = b64.length;
  const out = new Uint8Array(Math.floor((len * 3) / 4) + 3);
  let op = 0;
  let acc = 0;
  let nAcc = 0;
  let padded = false;
  for (let i = 0; i < len; i++) {
    const code = b64.charCodeAt(i);
    const v = code < 256 ? DECODE[code] : -1;
    if (v >= 0) {
      if (padded) throw new Error('base64: data after padding');
      acc = (acc << 6) | v;
      if (++nAcc === 4) {
        out[op++] = acc >> 16;
        out[op++] = (acc >> 8) & 255;
        out[op++] = acc & 255;
        acc = 0;
        nAcc = 0;
      }
    } else if (v === -2) {
      continue;
    } else if (v === -3) {
      padded = true;
    } else {
      throw new Error(`base64: invalid character ${JSON.stringify(b64[i])} at position ${i}`);
    }
  }
  if (nAcc === 1) throw new Error('base64: truncated input');
  if (nAcc === 2) {
    out[op++] = (acc >> 4) & 255;
  } else if (nAcc === 3) {
    out[op++] = (acc >> 10) & 255;
    out[op++] = (acc >> 2) & 255;
  }
  return out.slice(0, op);
}

/** Encode bytes as standard padded base64 (chunked; suitable for very large inputs). */
export function bytesToBase64(bytes: Uint8Array): string {
  const own = bytes as Uint8Array & { toBase64?: () => string };
  if (typeof own.toBase64 === 'function') return own.toBase64();
  const n = bytes.length;
  const parts: string[] = [];
  const CHUNK = 3 * 8190; // bytes per chunk → 32760 chars (safe for String.fromCharCode.apply)
  const codes = new Uint16Array((CHUNK / 3) * 4);
  for (let start = 0; start < n; start += CHUNK) {
    const end = Math.min(start + CHUNK, n);
    const whole = start + Math.floor((end - start) / 3) * 3;
    let o = 0;
    for (let i = start; i < whole; i += 3) {
      const v = (bytes[i] << 16) | (bytes[i + 1] << 8) | bytes[i + 2];
      const a = ENCODE_PAIRS[v >> 12];
      const b = ENCODE_PAIRS[v & 4095];
      codes[o++] = a >> 8;
      codes[o++] = a & 255;
      codes[o++] = b >> 8;
      codes[o++] = b & 255;
    }
    const rest = end - whole;
    if (rest === 1) {
      const v = bytes[whole] << 16;
      codes[o++] = ALPHABET.charCodeAt(v >> 18);
      codes[o++] = ALPHABET.charCodeAt((v >> 12) & 63);
      codes[o++] = 0x3d;
      codes[o++] = 0x3d;
    } else if (rest === 2) {
      const v = (bytes[whole] << 16) | (bytes[whole + 1] << 8);
      codes[o++] = ALPHABET.charCodeAt(v >> 18);
      codes[o++] = ALPHABET.charCodeAt((v >> 12) & 63);
      codes[o++] = ALPHABET.charCodeAt((v >> 6) & 63);
      codes[o++] = 0x3d;
    }
    parts.push(String.fromCharCode.apply(null, codes.subarray(0, o) as unknown as number[]));
  }
  return parts.join('');
}

/**
 * Parse a `data:` URI (base64 or percent-encoded). Returns null when the string is not a well-formed
 * data URI. The MIME type is lower-cased without parameters; it defaults to `text/plain`.
 */
export function parseDataUri(uri: string): { mimeType: string; bytes: Uint8Array } | null {
  const s = uri.trim();
  if (s.length < 5 || s.slice(0, 5).toLowerCase() !== 'data:') return null;
  const comma = s.indexOf(',');
  if (comma < 0) return null;
  const params = s.slice(5, comma).split(';');
  const mimeType = (params[0] ?? '').trim().toLowerCase() || 'text/plain';
  const isBase64 = params.slice(1).some((p) => p.trim().toLowerCase() === 'base64');
  const payload = s.slice(comma + 1);
  try {
    if (isBase64) {
      const text = payload.includes('%') ? latin1FromBytes(percentDecode(payload)) : payload;
      return { mimeType, bytes: base64ToBytes(text) };
    }
    return { mimeType, bytes: percentDecode(payload) };
  } catch {
    return null;
  }
}

/** Build a base64 `data:` URI. */
export function toDataUri(mimeType: string, bytes: Uint8Array): string {
  return `data:${mimeType};base64,${bytesToBase64(bytes)}`;
}

function hexValue(c: number): number {
  if (c >= 0x30 && c <= 0x39) return c - 0x30;
  if (c >= 0x41 && c <= 0x46) return c - 0x37;
  if (c >= 0x61 && c <= 0x66) return c - 0x57;
  return -1;
}

/** Percent-decode to bytes; non-ASCII characters are UTF-8 encoded; malformed escapes are kept literally. */
function percentDecode(s: string): Uint8Array {
  const out = new Uint8Array(s.length * 3);
  let o = 0;
  for (let i = 0; i < s.length; i++) {
    let c = s.charCodeAt(i);
    if (c === 0x25 && i + 2 < s.length) {
      const h = hexValue(s.charCodeAt(i + 1));
      const l = hexValue(s.charCodeAt(i + 2));
      if (h >= 0 && l >= 0) {
        out[o++] = (h << 4) | l;
        i += 2;
        continue;
      }
    }
    if (c < 0x80) {
      out[o++] = c;
    } else if (c < 0x800) {
      out[o++] = 0xc0 | (c >> 6);
      out[o++] = 0x80 | (c & 63);
    } else {
      if (c >= 0xd800 && c <= 0xdbff && i + 1 < s.length) {
        const d = s.charCodeAt(i + 1);
        if (d >= 0xdc00 && d <= 0xdfff) {
          c = 0x10000 + ((c - 0xd800) << 10) + (d - 0xdc00);
          i++;
          out[o++] = 0xf0 | (c >> 18);
          out[o++] = 0x80 | ((c >> 12) & 63);
          out[o++] = 0x80 | ((c >> 6) & 63);
          out[o++] = 0x80 | (c & 63);
          continue;
        }
      }
      out[o++] = 0xe0 | (c >> 12);
      out[o++] = 0x80 | ((c >> 6) & 63);
      out[o++] = 0x80 | (c & 63);
    }
  }
  return out.slice(0, o);
}

function latin1FromBytes(b: Uint8Array): string {
  const parts: string[] = [];
  for (let i = 0; i < b.length; i += 32768) {
    parts.push(String.fromCharCode.apply(null, b.subarray(i, i + 32768) as unknown as number[]));
  }
  return parts.join('');
}
