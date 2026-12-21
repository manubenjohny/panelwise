import { describe, expect, it } from 'vitest';
import {
  buildLayoutScene,
  createDefaultLayoutSpec,
  createEmptyWorkspace,
  type ImagePanelContent,
  type SceneDocument,
  type SceneNode,
  type SigCurveWorkspace,
} from '@sigcurve/stat-core';
import {
  autoStackRange,
  bytesToBase64,
  decodePng,
  decodePngSamples,
  encodeGreyPng,
  encodeRgbaToPng,
  encodeRgbPng,
  exportSceneToEps,
  exportSceneToPdf,
  exportSceneToPng,
  exportSceneToSvg,
  frameIntervalFromMetadata,
  frameStripRgba,
  readStackFrames,
  readStackInfo,
} from '../src/index.js';
import { buildFigureSourceData } from '../src/export/source-data.js';

// ---------------------------------------------------------------- a small TIFF writer (test side)

interface Page {
  width: number;
  height: number;
  bits: 8 | 16 | 32;
  float?: boolean;
  data: Uint8Array | Uint16Array | Float32Array;
}

/** Uncompressed little-endian multi-page greyscale TIFF; the description goes on the first page. */
function tiff(pages: Page[], description?: string, xResolution?: number): Uint8Array {
  const chunks: number[] = [];
  const buf = new Uint8Array(1 << 20);
  const dv = new DataView(buf.buffer);
  buf.set([0x49, 0x49]);
  dv.setUint16(2, 42, true);
  let pos = 8;
  let nextPtr = 4;
  pages.forEach((p, pi) => {
    const bytes = new Uint8Array(p.data.buffer, p.data.byteOffset, p.data.byteLength);
    const stripAt = pos;
    buf.set(bytes, pos);
    pos += bytes.length;
    if (pos & 1) pos++;
    const extra: Array<{ tag: number; type: number; count: number; write: (at: number) => void; size: number }> = [];
    const short = (tag: number, v: number) => ({ tag, type: 3, count: 1, size: 2, write: (at: number) => dv.setUint16(at, v, true) });
    const long = (tag: number, v: number) => ({ tag, type: 4, count: 1, size: 4, write: (at: number) => dv.setUint32(at, v, true) });
    extra.push(short(256, p.width), short(257, p.height), short(258, p.bits), short(259, 1), short(262, 1));
    if (pi === 0 && description) {
      const text = new TextEncoder().encode(description + '\0');
      extra.push({ tag: 270, type: 2, count: text.length, size: text.length, write: (at) => buf.set(text, at) });
    }
    extra.push(long(273, stripAt), short(277, 1), short(278, p.height), long(279, bytes.length));
    if (xResolution) {
      const rat = (tag: number) => ({
        tag,
        type: 5,
        count: 1,
        size: 8,
        write: (at: number) => {
          dv.setUint32(at, Math.round(xResolution * 1e6), true);
          dv.setUint32(at + 4, 1e6, true);
        },
      });
      extra.push(rat(282), rat(283), short(296, 3));
    }
    if (p.float) extra.push(short(339, 3));
    extra.sort((a, b) => a.tag - b.tag);
    const ifd = pos;
    dv.setUint32(nextPtr, ifd, true);
    dv.setUint16(ifd, extra.length, true);
    nextPtr = ifd + 2 + extra.length * 12;
    dv.setUint32(nextPtr, 0, true);
    pos = nextPtr + 4;
    extra.forEach((e, i) => {
      const ep = ifd + 2 + i * 12;
      dv.setUint16(ep, e.tag, true);
      dv.setUint16(ep + 2, e.type, true);
      dv.setUint32(ep + 4, e.count, true);
      if (e.size <= 4) e.write(ep + 8);
      else {
        if (pos & 1) pos++;
        dv.setUint32(ep + 8, pos, true);
        e.write(pos);
        pos += e.size;
      }
    });
  });
  void chunks;
  return buf.slice(0, pos);
}

/** Frame `t` of a 6 × 4 16-bit movie: every pixel 1000·t plus its position. */
const plane16 = (t: number) => Uint16Array.from({ length: 24 }, (_, i) => 1000 * t + i);

describe('reading a stack for a frame strip', () => {
  it('reads an ImageJ time-lapse: frames, the interval and the pixel size', () => {
    const bytes = tiff(
      Array.from({ length: 6 }, (_, t) => ({ width: 6, height: 4, bits: 16 as const, data: plane16(t + 1) })),
      'ImageJ=1.54f\nimages=6\nframes=6\nfinterval=0.5\nunit=micron\nloop=false\n',
      2, // 2 pixels per µm
    );
    const info = readStackInfo(bytes);
    expect(info.frames).toBe(6);
    expect(info.axis).toBe('time');
    expect(info.bitDepth).toBe(16);
    expect(info.channels).toBe(1);
    expect(info.frameInterval).toBe(0.5);
    expect(info.timeUnit).toBe('s');
    expect(info.umPerPixel).toBeCloseTo(0.5, 6);
    const read = readStackFrames(bytes, info, [2, 5]);
    expect(read.bitDepth).toBe(16);
    expect(Array.from(read.frames[0]!)).toEqual(Array.from(plane16(2)));
    expect(Array.from(read.frames[1]!)).toEqual(Array.from(plane16(5)));
    // Raw values survive the greyscale PNG they are stored in.
    const png = encodeGreyPng({ width: 6, height: 4, data: read.frames[1]!, bitDepth: 16 });
    expect(Array.from(decodePngSamples(png).channels[0]!)).toEqual(Array.from(plane16(5)));
    expect(() => readStackFrames(bytes, info, [7])).toThrow(/not in the stack/);
  });

  it('reads a z-stack, a plain multi-page TIFF and a two-channel movie', () => {
    const z = tiff(
      Array.from({ length: 4 }, (_, t) => ({ width: 6, height: 4, bits: 16 as const, data: plane16(t) })),
      'ImageJ=1.54f\nimages=4\nslices=4\nspacing=2\nunit=micron\n',
    );
    const zi = readStackInfo(z);
    expect(zi.frames).toBe(4);
    expect(zi.axis).toBe('z');
    expect(zi.zStepUm).toBe(2);
    expect(zi.frameInterval).toBeUndefined();

    const plain = tiff(Array.from({ length: 3 }, (_, t) => ({ width: 6, height: 4, bits: 8 as const, data: Uint8Array.from({ length: 24 }, () => t * 10) })));
    const pi = readStackInfo(plain);
    expect(pi.frames).toBe(3);
    expect(pi.axis).toBe('pages');
    expect(pi.bitDepth).toBe(8);
    expect(Array.from(readStackFrames(plain, pi, [3]).frames[0]!).every((v) => v === 20)).toBe(true);

    // Channels interleaved (C fastest): page = c + 2·t.
    const two = tiff(
      Array.from({ length: 6 }, (_, k) => ({ width: 6, height: 4, bits: 16 as const, data: plane16(10 * (k % 2) + Math.floor(k / 2)) })),
      'ImageJ=1.54f\nimages=6\nchannels=2\nframes=3\nhyperstack=true\nmode=composite\nfinterval=200\ntunit=ms\n',
    );
    const ti = readStackInfo(two);
    expect(ti.frames).toBe(3);
    expect(ti.channels).toBe(2);
    expect(ti.frameInterval).toBe(200);
    expect(ti.timeUnit).toBe('ms');
    expect(Array.from(readStackFrames(two, ti, [3], 2).frames[0]!)).toEqual(Array.from(plane16(12)));
    expect(Array.from(readStackFrames(two, ti, [3], 1).frames[0]!)).toEqual(Array.from(plane16(2)));
  });

  it('maps 32-bit frames onto 16 bits with one range for all chosen frames', () => {
    const f = (t: number) => Float32Array.from({ length: 24 }, (_, i) => t + i / 100);
    const bytes = tiff([1, 2, 3].map((t) => ({ width: 6, height: 4, bits: 32 as const, float: true, data: f(t) })));
    const info = readStackInfo(bytes);
    expect(info.wide).toBe(true);
    const read = readStackFrames(bytes, info, [1, 3]);
    expect(read.bitDepth).toBe(16);
    expect(read.rescaled!.min).toBeCloseTo(1, 5);
    expect(read.rescaled!.max).toBeCloseTo(3.23, 5);
    // The same value maps to the same level in every frame.
    expect(read.frames[0]![0]).toBe(0);
    expect(read.frames[1]![23]).toBe(65535);
    expect(read.frames[1]![0]! > read.frames[0]![23]!).toBe(true);
  });

  it('reads the frame interval from OME metadata', () => {
    const ome = '<OME xmlns="http://www.openmicroscopy.org/Schemas/OME/2016-06"><Image><Pixels DimensionOrder="XYCZT" TimeIncrement="250" TimeIncrementUnit="µs" PhysicalSizeZ="0.4"/></Image></OME>';
    expect(frameIntervalFromMetadata({ description: ome } as never)).toEqual({ frameInterval: 0.25, timeUnit: 'ms', zStepUm: 0.4 });
    expect(frameIntervalFromMetadata({ description: 'ImageJ=1.54f\nfps=20\n' } as never)).toEqual({ frameInterval: 0.05, timeUnit: 's' });
  });

  it('sets one display range over all frames and draws them in the strip’s colours', () => {
    const r = autoStackRange([plane16(1), plane16(3)]);
    expect(r.min).toBeGreaterThanOrEqual(1000);
    expect(r.max).toBeLessThanOrEqual(3023);
    const rgba = frameStripRgba(2, 1, Uint16Array.from([100, 300]), 100, 300, 'grey');
    expect(Array.from(rgba)).toEqual([0, 0, 0, 255, 255, 255, 255, 255]);
    const green = frameStripRgba(2, 1, Uint8Array.from([0, 255]), 0, 255, 'green');
    expect(Array.from(green)).toEqual([0, 0, 0, 255, 0, 255, 0, 255]);
    const fire = frameStripRgba(1, 1, Uint8Array.from([255]), 0, 255, 'fire');
    expect(fire[0]).toBeGreaterThan(200);
  });
});

// ---------------------------------------------------------------- exports

/** 8 × 4 picture: left half red, right half blue. */
function picture(): string {
  const rgba = new Uint8Array(8 * 4 * 4);
  for (let i = 0; i < 32; i++) rgba.set((i % 8) < 4 ? [255, 0, 0, 255] : [0, 0, 255, 255], i * 4);
  return bytesToBase64(encodeRgbaToPng(8, 4, rgba));
}
const greyFrame = (v: number) => bytesToBase64(encodeRgbPng(8, 4, new Uint8Array(8 * 4 * 4).fill(v).map((x, i) => (i % 4 === 3 ? 255 : x))));

function workspace(): SigCurveWorkspace {
  const ws = createEmptyWorkspace({ id: 'ws', name: 'Paper' });
  const layout = createDefaultLayoutSpec({ id: 'L', name: 'Figure 1', widthMm: 183, heightMm: 80 });
  const zoomed: ImagePanelContent = {
    kind: 'image',
    assetId: 'pic',
    fit: 'contain',
    // The region straddles the red/blue edge: 2 px of each.
    zooms: [{ id: 'z1', x: 0.25, y: 0.25, w: 0.5, h: 0.5, placement: 'bottom_right', size: 0.4 }],
  };
  const strip: ImagePanelContent = {
    kind: 'image',
    assetId: 'r1',
    fit: 'contain',
    scaleBar: { visible: true, umPerPixel: 1, lengthUm: 2 },
    frameStrip: {
      frames: [
        { id: 'a', assetId: 'raw1', index: 1, renderAssetId: 'r1' },
        { id: 'b', assetId: 'raw2', index: 11, renderAssetId: 'r2' },
      ],
      min: 0,
      max: 255,
      gapMm: 1,
      frameInterval: 2,
      timeUnit: 's',
      colorBar: true,
      source: 'movie.tif',
      stackFrames: 40,
    },
  };
  layout.panels = [
    { id: 'img', plotId: '', xMm: 4, yMm: 4, widthMm: 80, heightMm: 40, content: zoomed },
    { id: 'strip', plotId: '', xMm: 90, yMm: 4, widthMm: 80, heightMm: 30, content: strip },
  ];
  const png = (id: string, data: string) => ({ id, name: `${id}.png`, mimeType: 'image/png', widthPx: 8, heightPx: 4, data });
  return {
    ...ws,
    layouts: [layout],
    assets: [
      png('pic', picture()),
      png('raw1', bytesToBase64(encodeGreyPng({ width: 8, height: 4, data: new Uint8Array(32).fill(40), bitDepth: 8 }))),
      png('raw2', bytesToBase64(encodeGreyPng({ width: 8, height: 4, data: new Uint8Array(32).fill(200), bitDepth: 8 }))),
      png('r1', greyFrame(40)),
      png('r2', greyFrame(200)),
    ],
  };
}

/** Every node, images moved to page coordinates (group offsets added). */
function nodes(doc: SceneDocument): SceneNode[] {
  const out: SceneNode[] = [];
  const walk = (n: SceneNode, dx: number, dy: number) => {
    out.push(n.kind === 'image' ? { ...n, x: n.x + dx, y: n.y + dy } : n);
    if (n.kind === 'group') n.children.forEach((c) => walk(c, dx + (n.translateX ?? 0), dy + (n.translateY ?? 0)));
  };
  doc.layers.forEach((l) => l.nodes.forEach((n) => walk(n, 0, 0)));
  return out;
}

describe('zoom insets and frame strips in exported figures', () => {
  const ws = workspace();
  const doc = buildLayoutScene(ws.layouts[0]!, ws);
  const zoomNode = nodes(doc).find((n) => n.dataAttr?.role === 'image-zoom') as Extract<SceneNode, { kind: 'image' }>;

  it('the enlarged copy points at the same embedded picture, cropped by a source rectangle', () => {
    expect(zoomNode).toBeDefined();
    expect(zoomNode.sourceRect).toEqual({ x: 2, y: 1, width: 4, height: 2 });
    const main = nodes(doc).find((n) => n.kind === 'image' && n.assetId === 'pic' && n.dataAttr?.role === 'panel-image') as Extract<SceneNode, { kind: 'image' }>;
    expect(zoomNode.href).toBe(main.href);
  });

  it('PDF writes each picture file once (the zoom re-uses it) and draws the strip frames', () => {
    const text = Buffer.from(exportSceneToPdf(doc)).toString('latin1');
    // Pictures: the source picture (shared by the zoom), two frames, the colour bar.
    const masks = new Set([...text.matchAll(/\/SMask (\d+) 0 R/g)].map((m) => m[1]));
    const images = [...text.matchAll(/(\d+) 0 obj\s*<<[^]*?\/Subtype \/Image/g)].map((m) => m[1]).filter((id) => !masks.has(id));
    expect(images.length).toBe(4);
  });

  it('SVG, EPS and PNG exports draw the enlarged copy from the original pixels', () => {
    const svg = exportSceneToSvg(doc);
    expect(svg).toContain('data-role="image-zoom"');
    expect(svg).toContain('data-role="frame-strip-colourbar"');
    expect(exportSceneToEps(doc)).toContain('image');
    // Rasterise and look inside the enlarged copy: red on its left half, blue on its right.
    const png = decodePng(exportSceneToPng(doc, { dpi: 300 }));
    const pxPerMm = png.width / doc.widthMm;
    const at = (xMm: number, yMm: number) => {
      const i = (Math.round(yMm * pxPerMm) * png.width + Math.round(xMm * pxPerMm)) * 4;
      return [png.rgba[i]!, png.rgba[i + 1]!, png.rgba[i + 2]!];
    };
    const midY = zoomNode.y + zoomNode.height / 2;
    const left = at(zoomNode.x + zoomNode.width * 0.2, midY);
    const right = at(zoomNode.x + zoomNode.width * 0.8, midY);
    expect(left[0]).toBeGreaterThan(200);
    expect(left[2]).toBeLessThan(60);
    expect(right[2]).toBeGreaterThan(200);
    expect(right[0]).toBeLessThan(60);
    // The two frames, side by side at their own grey levels.
    const frames = nodes(doc).filter((n) => n.kind === 'image' && n.dataAttr?.frame) as Array<Extract<SceneNode, { kind: 'image' }>>;
    expect(frames).toHaveLength(2);
    const g1 = at(frames[0]!.x + frames[0]!.width / 2, frames[0]!.y + frames[0]!.height * 0.75);
    const g2 = at(frames[1]!.x + frames[1]!.width / 4, frames[1]!.y + frames[1]!.height * 0.75);
    expect(Math.abs(g1[0] - 40)).toBeLessThan(6);
    expect(Math.abs(g2[0] - 200)).toBeLessThan(6);
  });

  it('Source Data lists the zoom regions and how the frames were shown', () => {
    const src = buildFigureSourceData(ws, 'L');
    const flat = src.workbook.sheets.map((s) => s.rows.map((r) => r.join('|')).join('\n')).join('\n');
    expect(flat).toContain('Zoom inset 1|region left 0.25, top 0.25, width 0.5, height 0.5');
    expect(flat).toContain('Frame strip|2 frames of movie.tif, stored with their raw values');
    expect(flat).toContain('Frames 1, 11 of 40; one linear display range (0–255) for all frames, grey; 2 s between frames.');
  });
});
