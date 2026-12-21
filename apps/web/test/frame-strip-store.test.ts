import { describe, expect, it } from 'vitest';
import { decodePngSamples, base64ToBytes, readStackInfo } from '@sigcurve/stat-data';
import { createDefaultLayoutSpec, type LayoutSpec, type WorkspaceAsset } from '@sigcurve/stat-core';
import { buildFrameStripPicture, renderFrameStrip, type LoadedStack } from '../src/store/frameStrip';
import { assetIdsInUse } from '../src/store/fluorescence';

/** Uncompressed little-endian 16-bit multi-page TIFF with an ImageJ description and pixel size. */
function stackTiff(planes: Uint16Array[], w: number, h: number, description: string, pxPerUm: number): Uint8Array {
  const buf = new Uint8Array(1 << 18);
  const dv = new DataView(buf.buffer);
  buf.set([0x49, 0x49]);
  dv.setUint16(2, 42, true);
  let pos = 8;
  let nextPtr = 4;
  planes.forEach((p, pi) => {
    const bytes = new Uint8Array(p.buffer, p.byteOffset, p.byteLength);
    const strip = pos;
    buf.set(bytes, pos);
    pos += bytes.length;
    const desc = pi === 0 ? new TextEncoder().encode(description + '\0') : null;
    type E = { tag: number; type: number; count: number; size: number; write: (at: number) => void };
    const s = (tag: number, v: number): E => ({ tag, type: 3, count: 1, size: 2, write: (at) => dv.setUint16(at, v, true) });
    const l = (tag: number, v: number): E => ({ tag, type: 4, count: 1, size: 4, write: (at) => dv.setUint32(at, v, true) });
    const r = (tag: number): E => ({
      tag,
      type: 5,
      count: 1,
      size: 8,
      write: (at) => {
        dv.setUint32(at, Math.round(pxPerUm * 1e6), true);
        dv.setUint32(at + 4, 1e6, true);
      },
    });
    const entries: E[] = [s(256, w), s(257, h), s(258, 16), s(259, 1), s(262, 1), l(273, strip), s(277, 1), s(278, h), l(279, bytes.length), r(282), r(283), s(296, 3)];
    if (desc) entries.push({ tag: 270, type: 2, count: desc.length, size: desc.length, write: (at) => buf.set(desc, at) });
    entries.sort((a, b) => a.tag - b.tag);
    if (pos & 1) pos++;
    const ifd = pos;
    dv.setUint32(nextPtr, ifd, true);
    dv.setUint16(ifd, entries.length, true);
    nextPtr = ifd + 2 + entries.length * 12;
    dv.setUint32(nextPtr, 0, true);
    pos = nextPtr + 4;
    entries.forEach((e, i) => {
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
  return buf.slice(0, pos);
}

const W = 20;
const H = 10;
const plane = (t: number) => Uint16Array.from({ length: W * H }, (_, i) => 500 * t + (i % W) * 10);

function movie(): LoadedStack {
  const bytes = stackTiff(
    Array.from({ length: 8 }, (_, t) => plane(t + 1)),
    W,
    H,
    'ImageJ=1.54f\nimages=8\nframes=8\nfinterval=0.25\nunit=micron\n',
    4,
  );
  return { name: 'gcamp.tif', bytes, info: readStackInfo(bytes) };
}

const CHOICE = {
  frames: [1, 4, 7],
  channel: 1,
  lut: 'green' as const,
  layout: 'row' as const,
  gapMm: 1,
  frameInterval: 0.25,
  timeUnit: 's' as const,
  timeStamps: true,
  colorBar: true,
  colorBarLabel: 'F (a.u.)',
};

describe('frame strips in the project', () => {
  it('keeps the chosen frames with their raw values and makes them as drawn', () => {
    const stack = movie();
    const r = buildFrameStripPicture(stack, CHOICE);
    const strip = r.content.frameStrip!;
    expect(strip.frames.map((f) => f.index)).toEqual([1, 4, 7]);
    expect(strip.source).toBe('gcamp.tif');
    expect(strip.stackFrames).toBe(8);
    expect(strip.bitDepth).toBe(16);
    expect(strip.frameInterval).toBe(0.25);
    expect(strip.colorBar).toBe(true);
    expect(strip.colorBarLabel).toBe('F (a.u.)');
    // One display range over all chosen frames.
    expect(strip.min).toBeGreaterThanOrEqual(500);
    expect(strip.max).toBeLessThanOrEqual(3500 + 190);
    expect(strip.max).toBeGreaterThan(strip.min);
    const find = (id: string) => r.assets.find((a) => a.id === id)!;
    // Raw frames stored losslessly as 16-bit greyscale PNGs.
    strip.frames.forEach((f) => {
      const raw = decodePngSamples(base64ToBytes(find(f.assetId).data!));
      expect(raw.bitDepth).toBe(16);
      expect(Array.from(raw.channels[0]!)).toEqual(Array.from(plane(f.index)));
      expect(f.renderAssetId).toBeTruthy();
      expect(find(f.renderAssetId!).widthPx).toBe(W);
    });
    // The panel shows the first frame's render; the scale bar comes from the pixel size.
    expect(r.content.assetId).toBe(strip.frames[0]!.renderAssetId);
    expect(r.content.scaleBar?.visible).toBe(true);
    expect(r.content.scaleBar?.umPerPixel).toBeCloseTo(0.25, 6);
    // Green: no red or blue in the frames as drawn.
    const shown = decodePngSamples(base64ToBytes(find(strip.frames[2]!.renderAssetId!).data!));
    expect(Math.max(...shown.channels[0]!)).toBe(0);
    expect(Math.max(...shown.channels[1]!)).toBe(255);
    expect(r.aspect).toBeCloseTo(0.5 / 3, 6);
  });

  it('re-makes the frames when the range changes, and only then', () => {
    const r = buildFrameStripPicture(movie(), CHOICE);
    const same = renderFrameStrip(r.assets, r.content);
    expect(same.add).toHaveLength(0);
    expect(same.drop).toHaveLength(0);
    const changed = renderFrameStrip(r.assets, { ...r.content, frameStrip: { ...r.content.frameStrip!, min: 0, max: 10000 } });
    expect(changed.add).toHaveLength(3);
    expect(changed.drop).toEqual(expect.arrayContaining(r.content.frameStrip!.frames.map((f) => f.renderAssetId!)));
    expect(changed.content.assetId).toBe(changed.content.frameStrip!.frames[0]!.renderAssetId);
  });

  it('keeps the frame files when unused pictures are cleared', () => {
    const r = buildFrameStripPicture(movie(), CHOICE);
    const layout: LayoutSpec = {
      ...createDefaultLayoutSpec({ id: 'l', name: 'F', widthMm: 120, heightMm: 40 }),
      panels: [{ id: 'p', plotId: '', xMm: 4, yMm: 4, widthMm: 100, heightMm: 30, content: r.content }],
    };
    const used = assetIdsInUse({ layouts: [layout] });
    for (const a of r.assets as WorkspaceAsset[]) expect(used.has(a.id)).toBe(true);
  });

  it('refuses frames outside the stack', () => {
    expect(() => buildFrameStripPicture(movie(), { ...CHOICE, frames: [2, 9] })).toThrow(/not in the stack/);
    expect(() => buildFrameStripPicture(movie(), { ...CHOICE, frames: [] })).toThrow(/at least one frame/);
  });
});
