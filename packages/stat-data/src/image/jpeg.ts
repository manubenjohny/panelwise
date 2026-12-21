/**
 * Pure-TypeScript JPEG decoder.
 *
 * Supports Huffman-coded baseline (SOF0), extended sequential 8-bit (SOF1) and progressive (SOF2)
 * JPEGs: DC first/refine and AC first/refine scans with EOB runs, spectral selection and successive
 * approximation, restart intervals, arbitrary sampling factors (4:4:4, 4:2:2, 4:2:0, 4:1:1, odd sizes),
 * greyscale, YCbCr / RGB (Adobe APP14 transform 0, or 'R','G','B' component ids without JFIF) and
 * 4-channel CMYK / YCCK (Adobe-inverted when an APP14 marker is present). The IDCT is the float AAN
 * algorithm (libjpeg `jidctflt` equivalent); chroma is upsampled with a centred bilinear ("fancy")
 * filter. EXIF orientation is reported, not applied. Arithmetic coding, lossless, hierarchical and
 * 12-bit JPEGs throw a clear "unsupported" error.
 */
import { assertImageDimensions, readU16BE, type DecodedImage } from './common.js';

/** Zig-zag scan index → natural (row-major) coefficient index. */
const ZIGZAG = new Uint8Array([
  0, 1, 8, 16, 9, 2, 3, 10, 17, 24, 32, 25, 18, 11, 4, 5, 12, 19, 26, 33, 40, 48, 41, 34, 27, 20, 13, 6, 7, 14, 21,
  28, 35, 42, 49, 56, 57, 50, 43, 36, 29, 22, 15, 23, 30, 37, 44, 51, 58, 59, 52, 45, 38, 31, 39, 46, 53, 60, 61,
  54, 47, 55, 62, 63,
]);

/** AAN scale factors: cos(k·π/16)·√2 for k>0, 1 for k=0. */
const AAN_SCALE = [1.0, 1.387039845, 1.306562965, 1.175875602, 1.0, 0.785694958, 0.5411961, 0.275899379];

/** Maximum number of zero bytes synthesised past the end of entropy-coded data before giving up. */
const MAX_PADDING_BYTES = 2048;
/** Tolerated number of synthesised bits actually consumed by a scan / restart interval (libjpeg-style leniency). */
const MAX_CONSUMED_PADDING_BITS = 64;

export type JpegColorTransform = 'auto' | 'ycc' | 'none';

export interface JpegDecodeOptions {
  /** Abbreviated table-specification stream (TIFF JPEGTables): SOI, DQT/DHT segments, EOI. */
  tables?: Uint8Array;
  /**
   * Colour transform override. 'auto' (default) follows Adobe APP14 / JFIF / component ids;
   * 'ycc' forces YCbCr→RGB (and YCCK for 4 channels); 'none' keeps the components as RGB / CMYK.
   */
  colorTransform?: JpegColorTransform;
}

interface FrameComponent {
  id: number;
  h: number;
  v: number;
  tq: number;
  /** Blocks needed to cover the component (non-interleaved scans). */
  blocksPerLine: number;
  blocksPerColumn: number;
  /** Blocks padded to whole MCUs (interleaved scans, plane storage). */
  bplMcu: number;
  bpcMcu: number;
  /** Progressive coefficient storage (natural order, 64 per block). */
  coeffs: Int16Array | null;
  /** Decoded 8-bit samples, width = bplMcu·8. */
  plane: Uint8Array;
  /** AAN-scaled dequantisation table latched at the component's first scan. */
  quant: Float64Array | null;
  pred: number;
  dcTable: Uint16Array | null;
  acTable: Uint16Array | null;
}

interface Frame {
  progressive: boolean;
  width: number;
  height: number;
  hmax: number;
  vmax: number;
  mcusPerLine: number;
  mcusPerColumn: number;
  components: FrameComponent[];
}

// ---------------------------------------------------------------------------
// Huffman tables and the entropy-coded segment bit reader
// ---------------------------------------------------------------------------

/**
 * Build a 16-bit direct lookup table: lookup[next16bits] = (codeLength << 8) | symbol, 0 = invalid code.
 */
function buildHuffmanLookup(counts: Uint8Array, symbols: Uint8Array): Uint16Array {
  const lookup = new Uint16Array(65536);
  let code = 0;
  let k = 0;
  for (let len = 1; len <= 16; len++) {
    const n = counts[len - 1];
    for (let i = 0; i < n; i++) {
      if (code >= 1 << len) throw new Error('JPEG: invalid Huffman table (code space overflow)');
      const shift = 16 - len;
      lookup.fill((len << 8) | symbols[k++], code << shift, (code + 1) << shift);
      code++;
    }
    code <<= 1;
  }
  return lookup;
}

class BitReader {
  private buf = 0;
  private cnt = 0;
  private padding = 0;
  private padBits = 0;
  private markerHit = false;

  constructor(
    private readonly data: Uint8Array,
    public pos: number,
  ) {}

  private fill(): void {
    const d = this.data;
    while (this.cnt <= 24) {
      let b = 0;
      if (!this.markerHit && this.pos < d.length) {
        b = d[this.pos];
        if (b === 0xff) {
          if (d[this.pos + 1] === 0x00) {
            this.pos += 2;
          } else {
            // A marker (or the end of the data): stop consuming and feed zero bits from here on.
            this.markerHit = true;
            b = 0;
            this.padBits += 8;
          }
        } else {
          this.pos++;
        }
      } else {
        if (++this.padding > MAX_PADDING_BYTES) {
          throw new Error('JPEG: entropy-coded data is truncated or corrupt');
        }
        this.padBits += 8;
      }
      this.buf = (this.buf << 8) | b;
      this.cnt += 8;
    }
  }

  decodeHuffman(table: Uint16Array): number {
    if (this.cnt < 16) this.fill();
    const v = table[(this.buf >>> (this.cnt - 16)) & 0xffff];
    if (v === 0) throw new Error('JPEG: invalid Huffman code (corrupt data)');
    this.cnt -= v >> 8;
    return v & 0xff;
  }

  receive(n: number): number {
    if (n === 0) return 0;
    if (this.cnt < n) this.fill();
    this.cnt -= n;
    return (this.buf >>> this.cnt) & ((1 << n) - 1);
  }

  receiveExtend(n: number): number {
    if (n === 0) return 0;
    if (n > 16) throw new Error('JPEG: invalid coefficient magnitude category (corrupt data)');
    const v = this.receive(n);
    return v < 1 << (n - 1) ? v - (1 << n) + 1 : v;
  }

  /** Throw if the decoder had to consume (rather than merely peek at) synthesised bits past the data. */
  checkUnderrun(): void {
    if (this.padBits - this.cnt > MAX_CONSUMED_PADDING_BITS) {
      throw new Error('JPEG: entropy-coded data is truncated or corrupt (premature end of data)');
    }
  }

  /** Discard buffered bits and consume the next RSTn marker (resynchronising past garbage if needed). */
  restart(): void {
    this.checkUnderrun();
    this.padBits = 0;
    this.buf = 0;
    this.cnt = 0;
    this.padding = 0;
    this.markerHit = false;
    const d = this.data;
    let p = this.pos;
    while (p + 1 < d.length && !(d[p] === 0xff && d[p + 1] !== 0x00 && d[p + 1] !== 0xff)) p++;
    if (p + 1 < d.length && d[p + 1] >= 0xd0 && d[p + 1] <= 0xd7) p += 2;
    this.pos = p;
  }
}

// ---------------------------------------------------------------------------
// IDCT (float AAN, libjpeg jidctflt.c)
// ---------------------------------------------------------------------------

function scaledQuantTable(q: Uint16Array): Float64Array {
  const out = new Float64Array(64);
  for (let row = 0; row < 8; row++) {
    for (let col = 0; col < 8; col++) {
      // The final 1/8 descale of the 2-D IDCT is folded into the table.
      out[row * 8 + col] = (q[row * 8 + col] * AAN_SCALE[row] * AAN_SCALE[col]) / 8;
    }
  }
  return out;
}

const idctWorkspace = new Float64Array(64);

/** Dequantise + inverse-DCT one block (natural order at coef[cOff]) into out[outOff] with `stride`. */
function idctBlock(
  coef: Int16Array,
  cOff: number,
  qt: Float64Array,
  out: Uint8Array,
  outOff: number,
  stride: number,
): void {
  const ws = idctWorkspace;
  // Pass 1: columns.
  for (let c = 0; c < 8; c++) {
    const i = cOff + c;
    if (
      coef[i + 8] === 0 &&
      coef[i + 16] === 0 &&
      coef[i + 24] === 0 &&
      coef[i + 32] === 0 &&
      coef[i + 40] === 0 &&
      coef[i + 48] === 0 &&
      coef[i + 56] === 0
    ) {
      const dc = coef[i] * qt[c];
      ws[c] = dc;
      ws[c + 8] = dc;
      ws[c + 16] = dc;
      ws[c + 24] = dc;
      ws[c + 32] = dc;
      ws[c + 40] = dc;
      ws[c + 48] = dc;
      ws[c + 56] = dc;
      continue;
    }
    // Even part.
    let tmp0 = coef[i] * qt[c];
    let tmp1 = coef[i + 16] * qt[c + 16];
    let tmp2 = coef[i + 32] * qt[c + 32];
    let tmp3 = coef[i + 48] * qt[c + 48];
    let tmp10 = tmp0 + tmp2;
    let tmp11 = tmp0 - tmp2;
    let tmp13 = tmp1 + tmp3;
    let tmp12 = (tmp1 - tmp3) * 1.414213562 - tmp13;
    tmp0 = tmp10 + tmp13;
    tmp3 = tmp10 - tmp13;
    tmp1 = tmp11 + tmp12;
    tmp2 = tmp11 - tmp12;
    // Odd part.
    let tmp4 = coef[i + 8] * qt[c + 8];
    let tmp5 = coef[i + 24] * qt[c + 24];
    let tmp6 = coef[i + 40] * qt[c + 40];
    let tmp7 = coef[i + 56] * qt[c + 56];
    const z13 = tmp6 + tmp5;
    const z10 = tmp6 - tmp5;
    const z11 = tmp4 + tmp7;
    const z12 = tmp4 - tmp7;
    tmp7 = z11 + z13;
    tmp11 = (z11 - z13) * 1.414213562;
    const z5 = (z10 + z12) * 1.847759065;
    tmp10 = 1.0823922 * z12 - z5;
    tmp12 = -2.61312593 * z10 + z5;
    tmp6 = tmp12 - tmp7;
    tmp5 = tmp11 - tmp6;
    tmp4 = tmp10 + tmp5;
    ws[c] = tmp0 + tmp7;
    ws[c + 56] = tmp0 - tmp7;
    ws[c + 8] = tmp1 + tmp6;
    ws[c + 48] = tmp1 - tmp6;
    ws[c + 16] = tmp2 + tmp5;
    ws[c + 40] = tmp2 - tmp5;
    ws[c + 32] = tmp3 + tmp4;
    ws[c + 24] = tmp3 - tmp4;
  }
  // Pass 2: rows.
  for (let r = 0; r < 64; r += 8, outOff += stride) {
    const tmp10e = ws[r] + ws[r + 4];
    const tmp11e = ws[r] - ws[r + 4];
    const tmp13e = ws[r + 2] + ws[r + 6];
    const tmp12e = (ws[r + 2] - ws[r + 6]) * 1.414213562 - tmp13e;
    const tmp0 = tmp10e + tmp13e;
    const tmp3 = tmp10e - tmp13e;
    const tmp1 = tmp11e + tmp12e;
    const tmp2 = tmp11e - tmp12e;
    const z13 = ws[r + 5] + ws[r + 3];
    const z10 = ws[r + 5] - ws[r + 3];
    const z11 = ws[r + 1] + ws[r + 7];
    const z12 = ws[r + 1] - ws[r + 7];
    const tmp7 = z11 + z13;
    const tmp11 = (z11 - z13) * 1.414213562;
    const z5 = (z10 + z12) * 1.847759065;
    const tmp10 = 1.0823922 * z12 - z5;
    const tmp12 = -2.61312593 * z10 + z5;
    const tmp6 = tmp12 - tmp7;
    const tmp5 = tmp11 - tmp6;
    const tmp4 = tmp10 + tmp5;
    out[outOff] = clampSample(tmp0 + tmp7);
    out[outOff + 7] = clampSample(tmp0 - tmp7);
    out[outOff + 1] = clampSample(tmp1 + tmp6);
    out[outOff + 6] = clampSample(tmp1 - tmp6);
    out[outOff + 2] = clampSample(tmp2 + tmp5);
    out[outOff + 5] = clampSample(tmp2 - tmp5);
    out[outOff + 4] = clampSample(tmp3 + tmp4);
    out[outOff + 3] = clampSample(tmp3 - tmp4);
  }
}

function clampSample(v: number): number {
  return v <= -128 ? 0 : v >= 127 ? 255 : (v + 128.5) | 0;
}

// ---------------------------------------------------------------------------
// Decoder state / marker parser
// ---------------------------------------------------------------------------

class JpegState {
  quant: Array<Uint16Array | null> = [null, null, null, null];
  dcTables: Array<Uint16Array | null> = [null, null, null, null];
  acTables: Array<Uint16Array | null> = [null, null, null, null];
  restartInterval = 0;
  frame: Frame | null = null;
  adobeTransform = -1;
  jfif = false;
  orientation: number | undefined;
  scans = 0;

  /** Parse one JPEG stream (a full image, or a tables-only stream when `tablesOnly`). */
  parse(data: Uint8Array, tablesOnly: boolean): void {
    if (data.length < 2 || data[0] !== 0xff || data[1] !== 0xd8) {
      throw new Error('JPEG: not a JPEG file (missing SOI marker)');
    }
    let pos = 2;
    while (pos < data.length) {
      if (data[pos] !== 0xff) {
        pos++; // tolerate garbage between segments
        continue;
      }
      if (pos + 1 >= data.length) break;
      const marker = data[pos + 1];
      if (marker === 0xff) {
        pos++; // fill byte
        continue;
      }
      pos += 2;
      if (marker === 0x00 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) continue; // stray / RSTn / TEM
      if (marker === 0xd8) continue; // stray SOI
      if (marker === 0xd9) return; // EOI
      if (pos + 2 > data.length) throw new Error('JPEG: file is truncated (segment header)');
      const length = readU16BE(data, pos);
      if (length < 2 || pos + length > data.length) {
        throw new Error(`JPEG: file is truncated (marker 0x${marker.toString(16).toUpperCase()} segment)`);
      }
      const seg = data.subarray(pos + 2, pos + length);
      pos += length;

      switch (marker) {
        case 0xdb:
          this.readDqt(seg);
          break;
        case 0xc4:
          this.readDht(seg);
          break;
        case 0xdd:
          if (seg.length < 2) throw new Error('JPEG: invalid DRI segment');
          this.restartInterval = readU16BE(seg, 0);
          break;
        case 0xc0:
        case 0xc1:
        case 0xc2:
          if (tablesOnly) throw new Error('JPEG: unexpected frame header in a tables-only stream');
          if (this.frame) return; // a second frame (e.g. hierarchical) — keep the first one
          this.readSof(seg, marker === 0xc2, data.length);
          break;
        case 0xc3:
          throw new Error('JPEG: lossless JPEG (SOF3) is not supported');
        case 0xc5:
        case 0xc6:
        case 0xc7:
          throw new Error('JPEG: hierarchical JPEG is not supported');
        case 0xc9:
        case 0xca:
        case 0xcb:
        case 0xcd:
        case 0xce:
        case 0xcf:
          throw new Error('JPEG: arithmetic-coded JPEG is not supported — re-save it as a standard (Huffman) JPEG');
        case 0xf7:
          throw new Error('JPEG: JPEG-LS is not supported');
        case 0xda:
          if (!this.frame) throw new Error('JPEG: scan before frame header (corrupt file)');
          pos = this.readScan(data, seg, pos);
          break;
        case 0xdc:
          // DNL: only meaningful when the frame height was 0, which we reject up front.
          break;
        case 0xe0:
          if (seg.length >= 5 && seg[0] === 0x4a && seg[1] === 0x46 && seg[2] === 0x49 && seg[3] === 0x46 && seg[4] === 0) {
            this.jfif = true;
          }
          break;
        case 0xe1:
          if (
            this.orientation === undefined &&
            seg.length >= 6 &&
            seg[0] === 0x45 &&
            seg[1] === 0x78 &&
            seg[2] === 0x69 &&
            seg[3] === 0x66 &&
            seg[4] === 0 &&
            seg[5] === 0
          ) {
            this.orientation = parseExifOrientation(seg.subarray(6));
          }
          break;
        case 0xee:
          if (seg.length >= 12 && seg[0] === 0x41 && seg[1] === 0x64 && seg[2] === 0x6f && seg[3] === 0x62 && seg[4] === 0x65) {
            this.adobeTransform = seg[11];
          }
          break;
        default:
          break; // APPn, COM, DAC, JPGn, ... — skipped
      }
    }
  }

  private readDqt(seg: Uint8Array): void {
    let p = 0;
    while (p < seg.length) {
      const pq = seg[p] >> 4;
      const tq = seg[p] & 15;
      p++;
      if (tq > 3 || pq > 1) throw new Error('JPEG: invalid quantisation table');
      const size = pq ? 128 : 64;
      if (p + size > seg.length) throw new Error('JPEG: truncated quantisation table');
      const q = new Uint16Array(64);
      for (let k = 0; k < 64; k++) {
        q[ZIGZAG[k]] = pq ? readU16BE(seg, p + 2 * k) : seg[p + k];
      }
      this.quant[tq] = q;
      p += size;
    }
  }

  private readDht(seg: Uint8Array): void {
    let p = 0;
    while (p < seg.length) {
      if (p + 17 > seg.length) throw new Error('JPEG: truncated Huffman table');
      const tc = seg[p] >> 4;
      const th = seg[p] & 15;
      if (tc > 1 || th > 3) throw new Error('JPEG: invalid Huffman table class/destination');
      const counts = seg.subarray(p + 1, p + 17);
      let total = 0;
      for (let i = 0; i < 16; i++) total += counts[i];
      p += 17;
      if (total > 256 || p + total > seg.length) throw new Error('JPEG: truncated Huffman table');
      const lookup = buildHuffmanLookup(counts, seg.subarray(p, p + total));
      p += total;
      if (tc === 0) this.dcTables[th] = lookup;
      else this.acTables[th] = lookup;
    }
  }

  private readSof(seg: Uint8Array, progressive: boolean, streamLength: number): void {
    if (seg.length < 6) throw new Error('JPEG: truncated frame header');
    const precision = seg[0];
    if (precision !== 8) throw new Error(`JPEG: ${precision}-bit JPEG is not supported (only 8-bit)`);
    const height = readU16BE(seg, 1);
    const width = readU16BE(seg, 3);
    const nc = seg[5];
    if (height === 0) throw new Error('JPEG: images with a deferred height (DNL marker) are not supported');
    assertImageDimensions('JPEG', width, height);
    if (nc !== 1 && nc !== 3 && nc !== 4) throw new Error(`JPEG: ${nc}-component images are not supported`);
    if (seg.length < 6 + nc * 3) throw new Error('JPEG: truncated frame header');
    const comps: FrameComponent[] = [];
    let hmax = 1;
    let vmax = 1;
    for (let i = 0; i < nc; i++) {
      const o = 6 + i * 3;
      const h = seg[o + 1] >> 4;
      const v = seg[o + 1] & 15;
      const tq = seg[o + 2];
      if (h < 1 || h > 4 || v < 1 || v > 4) throw new Error('JPEG: invalid sampling factors');
      if (tq > 3) throw new Error('JPEG: invalid quantisation table selector');
      hmax = Math.max(hmax, h);
      vmax = Math.max(vmax, v);
      comps.push({
        id: seg[o],
        h,
        v,
        tq,
        blocksPerLine: 0,
        blocksPerColumn: 0,
        bplMcu: 0,
        bpcMcu: 0,
        coeffs: null,
        plane: new Uint8Array(0),
        quant: null,
        pred: 0,
        dcTable: null,
        acTable: null,
      });
    }
    const mcusPerLine = Math.ceil(width / (8 * hmax));
    const mcusPerColumn = Math.ceil(height / (8 * vmax));
    // Every MCU costs at least one bit of entropy-coded data: reject impossible sizes before allocating.
    if (mcusPerLine * mcusPerColumn > streamLength * 8 + 64) {
      throw new Error(`JPEG: file is truncated (${streamLength} bytes cannot hold a ${width}×${height} image)`);
    }
    for (const c of comps) {
      c.blocksPerLine = Math.ceil(Math.ceil((width * c.h) / hmax) / 8);
      c.blocksPerColumn = Math.ceil(Math.ceil((height * c.v) / vmax) / 8);
      c.bplMcu = mcusPerLine * c.h;
      c.bpcMcu = mcusPerColumn * c.v;
      c.plane = new Uint8Array(c.bplMcu * 8 * c.bpcMcu * 8);
      if (progressive) c.coeffs = new Int16Array(c.bplMcu * c.bpcMcu * 64);
    }
    this.frame = { progressive, width, height, hmax, vmax, mcusPerLine, mcusPerColumn, components: comps };
  }

  private readScan(data: Uint8Array, seg: Uint8Array, dataPos: number): number {
    const frame = this.frame!;
    const ns = seg[0];
    if (ns < 1 || ns > 4 || seg.length < 1 + ns * 2 + 3) throw new Error('JPEG: invalid scan header');
    const comps: FrameComponent[] = [];
    for (let i = 0; i < ns; i++) {
      const id = seg[1 + i * 2];
      const tables = seg[2 + i * 2];
      const c = frame.components.find((fc) => fc.id === id) ?? (ns === frame.components.length ? frame.components[i] : undefined);
      if (!c) throw new Error(`JPEG: scan references unknown component ${id}`);
      c.dcTable = this.dcTables[tables >> 4] ?? null;
      c.acTable = this.acTables[tables & 15] ?? null;
      comps.push(c);
    }
    const o = 1 + ns * 2;
    const ss = seg[o];
    const se = seg[o + 1];
    const ah = seg[o + 2] >> 4;
    const al = seg[o + 2] & 15;

    const progressive = frame.progressive;
    if (progressive) {
      if (ss > se || se > 63 || (ss === 0 && se !== 0) || (ss > 0 && ns !== 1) || al > 13) {
        throw new Error('JPEG: invalid progressive scan parameters (corrupt file)');
      }
    }
    const needDc = !progressive || ss === 0;
    const needAc = !progressive || ss > 0;
    for (const c of comps) {
      if (needDc && !(progressive && ah > 0) && !c.dcTable) throw new Error('JPEG: scan uses an undefined DC Huffman table');
      if (needAc && !c.acTable) throw new Error('JPEG: scan uses an undefined AC Huffman table');
      // Sequential scans use the current table; progressive components latch it at their first scan.
      if (!progressive || !c.quant) {
        const q = this.quant[c.tq];
        if (!q) throw new Error('JPEG: component uses an undefined quantisation table');
        c.quant = scaledQuantTable(q);
      }
    }

    const reader = new BitReader(data, dataPos);
    decodeScan(frame, comps, reader, this.restartInterval, ss, se, ah, al);
    this.scans++;
    return reader.pos;
  }
}

function parseExifOrientation(t: Uint8Array): number | undefined {
  if (t.length < 8) return undefined;
  const le = t[0] === 0x49 && t[1] === 0x49;
  const be = t[0] === 0x4d && t[1] === 0x4d;
  if (!le && !be) return undefined;
  const u16 = (o: number) => (le ? t[o] | (t[o + 1] << 8) : (t[o] << 8) | t[o + 1]);
  const u32 = (o: number) =>
    (le ? t[o] | (t[o + 1] << 8) | (t[o + 2] << 16) | (t[o + 3] << 24) : (t[o] << 24) | (t[o + 1] << 16) | (t[o + 2] << 8) | t[o + 3]) >>> 0;
  if (u16(2) !== 42) return undefined;
  const ifd = u32(4);
  if (ifd + 2 > t.length) return undefined;
  const n = u16(ifd);
  for (let i = 0; i < n; i++) {
    const e = ifd + 2 + i * 12;
    if (e + 12 > t.length) break;
    if (u16(e) === 0x0112) {
      const v = u16(e + 8);
      return v >= 1 && v <= 8 ? v : undefined;
    }
  }
  return undefined;
}

// ---------------------------------------------------------------------------
// Scan decoding
// ---------------------------------------------------------------------------

function decodeScan(
  frame: Frame,
  comps: FrameComponent[],
  r: BitReader,
  restartInterval: number,
  ss: number,
  se: number,
  ah: number,
  al: number,
): void {
  const progressive = frame.progressive;
  const scratch = new Int16Array(64);
  let eobrun = 0;

  type BlockDecoder = (c: FrameComponent, blk: Int16Array, off: number) => void;

  const decodeBaseline: BlockDecoder = (c, blk, off) => {
    const t = r.decodeHuffman(c.dcTable!);
    c.pred += t === 0 ? 0 : r.receiveExtend(t);
    blk[off] = c.pred;
    const ac = c.acTable!;
    let k = 1;
    while (k < 64) {
      const rs = r.decodeHuffman(ac);
      const s = rs & 15;
      const run = rs >> 4;
      if (s === 0) {
        if (run < 15) break;
        k += 16;
        continue;
      }
      k += run;
      if (k > 63) throw new Error('JPEG: coefficient index out of range (corrupt data)');
      blk[off + ZIGZAG[k]] = r.receiveExtend(s);
      k++;
    }
  };

  const decodeDcFirst: BlockDecoder = (c, blk, off) => {
    const t = r.decodeHuffman(c.dcTable!);
    c.pred += t === 0 ? 0 : r.receiveExtend(t);
    blk[off] = c.pred * (1 << al);
  };

  const decodeDcRefine: BlockDecoder = (_c, blk, off) => {
    if (r.receive(1)) blk[off] |= 1 << al;
  };

  const decodeAcFirst: BlockDecoder = (c, blk, off) => {
    if (eobrun > 0) {
      eobrun--;
      return;
    }
    const ac = c.acTable!;
    let k = ss;
    while (k <= se) {
      const rs = r.decodeHuffman(ac);
      const s = rs & 15;
      const run = rs >> 4;
      if (s === 0) {
        if (run < 15) {
          eobrun = r.receive(run) + (1 << run) - 1;
          break;
        }
        k += 16;
        continue;
      }
      k += run;
      if (k > 63) throw new Error('JPEG: coefficient index out of range (corrupt data)');
      blk[off + ZIGZAG[k]] = r.receiveExtend(s) * (1 << al);
      k++;
    }
  };

  const p1 = 1 << al;
  const m1 = -p1;
  const decodeAcRefine: BlockDecoder = (c, blk, off) => {
    let k = ss;
    if (eobrun === 0) {
      const ac = c.acTable!;
      for (; k <= se; k++) {
        const rs = r.decodeHuffman(ac);
        let run = rs >> 4;
        const s = rs & 15;
        let val = 0;
        if (s !== 0) {
          val = r.receive(1) ? p1 : m1;
        } else if (run !== 15) {
          eobrun = 1 << run;
          if (run) eobrun += r.receive(run);
          break;
        }
        while (k <= se) {
          const z = off + ZIGZAG[k];
          const coef = blk[z];
          if (coef !== 0) {
            if (r.receive(1) && (coef & p1) === 0) blk[z] = coef >= 0 ? coef + p1 : coef + m1;
          } else {
            if (run === 0) break;
            run--;
          }
          k++;
        }
        if (val !== 0 && k <= se) blk[off + ZIGZAG[k]] = val;
      }
    }
    if (eobrun > 0) {
      for (; k <= se; k++) {
        const z = off + ZIGZAG[k];
        const coef = blk[z];
        if (coef !== 0 && r.receive(1) && (coef & p1) === 0) blk[z] = coef >= 0 ? coef + p1 : coef + m1;
      }
      eobrun--;
    }
  };

  let decodeBlock: BlockDecoder;
  if (!progressive) decodeBlock = decodeBaseline;
  else if (ss === 0) decodeBlock = ah === 0 ? decodeDcFirst : decodeDcRefine;
  else decodeBlock = ah === 0 ? decodeAcFirst : decodeAcRefine;

  const processBlock = (c: FrameComponent, row: number, col: number): void => {
    if (progressive) {
      decodeBlock(c, c.coeffs!, (row * c.bplMcu + col) * 64);
    } else {
      scratch.fill(0);
      decodeBlock(c, scratch, 0);
      const stride = c.bplMcu * 8;
      idctBlock(scratch, 0, c.quant!, c.plane, row * 8 * stride + col * 8, stride);
    }
  };

  const single = comps.length === 1;
  const c0 = comps[0];
  const mcusPerLine = single ? c0.blocksPerLine : frame.mcusPerLine;
  const totalMcus = single ? c0.blocksPerLine * c0.blocksPerColumn : frame.mcusPerLine * frame.mcusPerColumn;

  let mcu = 0;
  while (mcu < totalMcus) {
    for (const c of comps) c.pred = 0;
    eobrun = 0;
    const n = restartInterval > 0 ? Math.min(restartInterval, totalMcus - mcu) : totalMcus;
    for (let i = 0; i < n; i++, mcu++) {
      const mcuRow = (mcu / mcusPerLine) | 0;
      const mcuCol = mcu - mcuRow * mcusPerLine;
      if (single) {
        processBlock(c0, mcuRow, mcuCol);
      } else {
        for (const c of comps) {
          for (let y = 0; y < c.v; y++) {
            for (let x = 0; x < c.h; x++) processBlock(c, mcuRow * c.v + y, mcuCol * c.h + x);
          }
        }
      }
    }
    if (restartInterval > 0 && mcu < totalMcus) r.restart();
  }
  r.checkUnderrun();
}

// ---------------------------------------------------------------------------
// Output: IDCT (progressive), upsampling and colour conversion
// ---------------------------------------------------------------------------

let yccTables: { crR: Int32Array; cbB: Int32Array; crG: Int32Array; cbG: Int32Array } | null = null;

function getYccTables() {
  if (!yccTables) {
    const crR = new Int32Array(256);
    const cbB = new Int32Array(256);
    const crG = new Int32Array(256);
    const cbG = new Int32Array(256);
    for (let i = 0; i < 256; i++) {
      const x = i - 128;
      crR[i] = Math.round(1.402 * x);
      cbB[i] = Math.round(1.772 * x);
      crG[i] = Math.round(-0.714136286 * x * 65536);
      cbG[i] = Math.round(-0.344136286 * x * 65536) + 32768;
    }
    yccTables = { crR, cbB, crG, cbG };
  }
  return yccTables;
}

/** Produces full-resolution rows of one component (centred bilinear upsampling when subsampled). */
class ComponentRows {
  data: Uint8Array;
  offset = 0;
  private readonly direct: boolean;
  private readonly planeW: number;
  private readonly compH: number;
  private readonly x0: Int32Array | null = null;
  private readonly x1: Int32Array | null = null;
  private readonly wx: Int32Array | null = null;
  private readonly row: Uint8Array | null = null;

  constructor(
    private readonly c: FrameComponent,
    private readonly frame: Frame,
  ) {
    const { width, height, hmax, vmax } = frame;
    this.planeW = c.bplMcu * 8;
    this.compH = Math.ceil((height * c.v) / vmax);
    this.direct = c.h === hmax && c.v === vmax;
    this.data = c.plane;
    if (!this.direct) {
      const compW = Math.ceil((width * c.h) / hmax);
      const x0 = new Int32Array(width);
      const x1 = new Int32Array(width);
      const wx = new Int32Array(width);
      for (let x = 0; x < width; x++) {
        let fx = c.h === hmax ? x : ((x + 0.5) * c.h) / hmax - 0.5;
        if (fx < 0) fx = 0;
        let i0 = Math.floor(fx);
        if (i0 > compW - 1) i0 = compW - 1;
        x0[x] = i0;
        x1[x] = Math.min(i0 + 1, compW - 1);
        wx[x] = Math.round((fx - i0) * 256);
      }
      this.x0 = x0;
      this.x1 = x1;
      this.wx = wx;
      this.row = new Uint8Array(width);
      this.data = this.row;
    }
  }

  load(y: number): void {
    const c = this.c;
    if (this.direct) {
      this.offset = y * this.planeW;
      return;
    }
    const { vmax, width } = this.frame;
    let fy = c.v === vmax ? y : ((y + 0.5) * c.v) / vmax - 0.5;
    if (fy < 0) fy = 0;
    let y0 = Math.floor(fy);
    if (y0 > this.compH - 1) y0 = this.compH - 1;
    const y1 = Math.min(y0 + 1, this.compH - 1);
    const wy = Math.round((fy - y0) * 256);
    const p = c.plane;
    const a = y0 * this.planeW;
    const b = y1 * this.planeW;
    const x0 = this.x0!;
    const x1 = this.x1!;
    const wx = this.wx!;
    const row = this.row!;
    if (wy === 0) {
      for (let x = 0; x < width; x++) {
        const w = wx[x];
        row[x] = (p[a + x0[x]] * (256 - w) + p[a + x1[x]] * w + 128) >> 8;
      }
    } else {
      const iwy = 256 - wy;
      for (let x = 0; x < width; x++) {
        const w = wx[x];
        const iw = 256 - w;
        const top = p[a + x0[x]] * iw + p[a + x1[x]] * w;
        const bot = p[b + x0[x]] * iw + p[b + x1[x]] * w;
        row[x] = (top * iwy + bot * wy + 32768) >> 16;
      }
    }
    this.offset = 0;
  }
}

function renderFrame(state: JpegState, colorTransform: JpegColorTransform): Uint8Array {
  const frame = state.frame!;
  const { width, height, components } = frame;

  if (frame.progressive) {
    for (const c of components) {
      if (!c.quant) {
        const q = state.quant[c.tq];
        if (!q) throw new Error('JPEG: component uses an undefined quantisation table');
        c.quant = scaledQuantTable(q);
      }
      const coeffs = c.coeffs!;
      const stride = c.bplMcu * 8;
      for (let row = 0; row < c.bpcMcu; row++) {
        for (let col = 0; col < c.bplMcu; col++) {
          idctBlock(coeffs, (row * c.bplMcu + col) * 64, c.quant, c.plane, row * 8 * stride + col * 8, stride);
        }
      }
      c.coeffs = null;
    }
  }

  const rgba = new Uint8Array(width * height * 4);
  const out = new Uint8ClampedArray(rgba.buffer, rgba.byteOffset, rgba.length);
  const rows = components.map((c) => new ComponentRows(c, frame));
  const nc = components.length;

  if (nc === 1) {
    const r0 = rows[0];
    for (let y = 0, o = 0; y < height; y++) {
      r0.load(y);
      const d = r0.data;
      const off = r0.offset;
      for (let x = 0; x < width; x++, o += 4) {
        const g = d[off + x];
        rgba[o] = g;
        rgba[o + 1] = g;
        rgba[o + 2] = g;
        rgba[o + 3] = 255;
      }
    }
    return rgba;
  }

  if (nc === 3) {
    let transform: boolean;
    if (colorTransform === 'ycc') transform = true;
    else if (colorTransform === 'none') transform = false;
    else if (state.adobeTransform >= 0) transform = state.adobeTransform !== 0;
    else if (state.jfif) transform = true;
    else transform = !(components[0].id === 0x52 && components[1].id === 0x47 && components[2].id === 0x42);
    const [rA, rB, rC] = rows;
    const { crR, cbB, crG, cbG } = getYccTables();
    for (let y = 0, o = 0; y < height; y++) {
      rA.load(y);
      rB.load(y);
      rC.load(y);
      const dA = rA.data;
      const dB = rB.data;
      const dC = rC.data;
      const oA = rA.offset;
      const oB = rB.offset;
      const oC = rC.offset;
      if (transform) {
        for (let x = 0; x < width; x++, o += 4) {
          const Y = dA[oA + x];
          const cb = dB[oB + x];
          const cr = dC[oC + x];
          out[o] = Y + crR[cr];
          out[o + 1] = Y + ((cbG[cb] + crG[cr]) >> 16);
          out[o + 2] = Y + cbB[cb];
          rgba[o + 3] = 255;
        }
      } else {
        for (let x = 0; x < width; x++, o += 4) {
          rgba[o] = dA[oA + x];
          rgba[o + 1] = dB[oB + x];
          rgba[o + 2] = dC[oC + x];
          rgba[o + 3] = 255;
        }
      }
    }
    return rgba;
  }

  // 4 components: CMYK or YCCK.
  const adobe = state.adobeTransform >= 0;
  const ycck = colorTransform === 'ycc' || (colorTransform === 'auto' && state.adobeTransform === 2);
  const inverted = colorTransform === 'auto' ? adobe : false;
  const { crR, cbB, crG, cbG } = getYccTables();
  const [rA, rB, rC, rD] = rows;
  for (let y = 0, o = 0; y < height; y++) {
    rA.load(y);
    rB.load(y);
    rC.load(y);
    rD.load(y);
    const dA = rA.data;
    const dB = rB.data;
    const dC = rC.data;
    const dD = rD.data;
    for (let x = 0; x < width; x++, o += 4) {
      let c0 = dA[rA.offset + x];
      let c1 = dB[rB.offset + x];
      let c2 = dC[rC.offset + x];
      let k = dD[rD.offset + x];
      if (ycck) {
        // YCC encodes 255 − (stored C/M/Y); convert back to the stored representation.
        const Y = c0;
        const cb = c1;
        const cr = c2;
        c0 = 255 - clamp255(Y + crR[cr]);
        c1 = 255 - clamp255(Y + ((cbG[cb] + crG[cr]) >> 16));
        c2 = 255 - clamp255(Y + cbB[cb]);
      }
      if (!inverted) {
        // Plain CMYK ink amounts → Adobe-style "inverted" representation (255 = no ink).
        c0 = 255 - c0;
        c1 = 255 - c1;
        c2 = 255 - c2;
        k = 255 - k;
      }
      out[o] = (c0 * k) / 255;
      out[o + 1] = (c1 * k) / 255;
      out[o + 2] = (c2 * k) / 255;
      rgba[o + 3] = 255;
    }
  }
  return rgba;
}

function clamp255(v: number): number {
  return v < 0 ? 0 : v > 255 ? 255 : v;
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/** Decode a JPEG with optional abbreviated tables / colour-transform override (used by JPEG-in-TIFF). */
export function decodeJpegWithOptions(
  bytes: Uint8Array,
  options: JpegDecodeOptions = {},
): DecodedImage & { orientation?: number } {
  const state = new JpegState();
  if (options.tables && options.tables.length > 4) state.parse(options.tables, true);
  state.parse(bytes, false);
  if (!state.frame) throw new Error('JPEG: no frame header (SOF) found');
  if (state.scans === 0) throw new Error('JPEG: no image data (missing SOS scan)');
  const rgba = renderFrame(state, options.colorTransform ?? 'auto');
  const result: DecodedImage & { orientation?: number } = {
    width: state.frame.width,
    height: state.frame.height,
    rgba,
  };
  if (state.orientation !== undefined) result.orientation = state.orientation;
  return result;
}

/**
 * Decode a baseline / extended / progressive Huffman JPEG to 8-bit RGBA.
 * `orientation` carries the EXIF orientation tag (1–8) when present; the pixels are NOT rotated.
 */
export function decodeJpeg(bytes: Uint8Array): DecodedImage & { orientation?: number } {
  return decodeJpegWithOptions(bytes);
}

export function isJpeg(bytes: Uint8Array): boolean {
  return bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
}

/** Header-only JPEG dimensions (first SOFn marker), or null if none is found. */
export function readJpegSize(bytes: Uint8Array): { width: number; height: number } | null {
  if (!isJpeg(bytes)) return null;
  let pos = 2;
  while (pos + 4 <= bytes.length) {
    if (bytes[pos] !== 0xff) {
      pos++;
      continue;
    }
    const marker = bytes[pos + 1];
    if (marker === 0xff) {
      pos++;
      continue;
    }
    pos += 2;
    if (marker === 0xd8 || marker === 0x01 || marker === 0x00 || (marker >= 0xd0 && marker <= 0xd7)) continue;
    if (marker === 0xd9 || marker === 0xda) return null;
    const length = readU16BE(bytes, pos);
    if (length < 2) return null;
    const isSof = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
    if (isSof) {
      if (pos + 7 > bytes.length) return null;
      return { width: readU16BE(bytes, pos + 5), height: readU16BE(bytes, pos + 3) };
    }
    pos += length;
  }
  return null;
}
