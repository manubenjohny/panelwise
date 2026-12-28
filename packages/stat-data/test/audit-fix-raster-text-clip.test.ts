/**
 * PNG, TIFF and JPEG export: text drawn under a clip (the text of a cropped imported drawing, or
 * of any clipped group) was painted past the clip, because the text case alone did not pass the
 * clip on. Every other kind of mark did.
 */
import { afterEach, describe, expect, it } from 'vitest';
import type { SceneDocument, SceneNode, SceneVectorNode } from '@sigcurve/stat-core';
import { rasterizeScene, setRasterTextPainter } from '../src/export/raster.js';

// 40 × 20 mm at 254 dpi and no supersampling: exactly 10 pixels per millimetre.
const WIDTH = 400;
const HEIGHT = 200;
const CLIP_RIGHT = 200; // the clip is the left half of the page

function render(nodes: SceneNode[], clips: SceneDocument['clips'] = []): Uint8Array {
  const img = rasterizeScene(
    { widthMm: 40, heightMm: 20, backgroundColor: '#ffffff', clips, layers: [{ id: 'annotations', nodes }] },
    { dpi: 254, supersample: 1 },
  );
  expect([img.width, img.height]).toEqual([WIDTH, HEIGHT]);
  return img.rgba;
}

/** How many pixels are not white in the columns from `x0` up to (not including) `x1`. */
function inked(rgba: Uint8Array, x0: number, x1: number): number {
  let n = 0;
  for (let y = 0; y < HEIGHT; y++) {
    for (let x = x0; x < x1; x++) {
      const o = (y * WIDTH + x) * 4;
      if (rgba[o] !== 255 || rgba[o + 1] !== 255 || rgba[o + 2] !== 255) n++;
    }
  }
  return n;
}

// A line of text that starts at 2 mm and runs well past the middle of the page.
const LONG = 'MMMMMMMMMMMMMMMMMMMMMMMM';
const label: SceneNode = { kind: 'text', x: 2, y: 12, text: LONG, fontSizePt: 12, fill: '#000000' };
const leftHalf = [{ id: 'left', x: 0, y: 0, width: 20, height: 20 }];

afterEach(() => setRasterTextPainter(null));

describe('raster export keeps text inside its clip', () => {
  it('the text really crosses the middle when nothing clips it', () => {
    const rgba = render([label]);
    expect(inked(rgba, 0, CLIP_RIGHT)).toBeGreaterThan(200);
    expect(inked(rgba, CLIP_RIGHT, WIDTH)).toBeGreaterThan(200);
  });

  it('text in a clipped group is drawn inside the clip and nowhere else', () => {
    const rgba = render([{ kind: 'group', clipId: 'left', children: [label] }], leftHalf);
    expect(inked(rgba, 0, CLIP_RIGHT)).toBeGreaterThan(200);
    expect(inked(rgba, CLIP_RIGHT, WIDTH)).toBe(0);
  });

  it('the pixels inside the clip are the same as without it', () => {
    const free = render([label]);
    const clipped = render([{ kind: 'group', clipId: 'left', children: [label] }], leftHalf);
    for (let y = 0; y < HEIGHT; y++) {
      for (let x = 0; x < CLIP_RIGHT; x++) {
        const o = (y * WIDTH + x) * 4;
        if (clipped[o] !== free[o]) throw new Error(`pixel ${x},${y} differs inside the clip`);
      }
    }
  });

  it('turned text, small characters and dots (i, full stop) keep to the clip too', () => {
    const turned: SceneNode = { kind: 'text', x: 14, y: 3, text: 'i.i.i.K_{d}^{2+} iiii....', fontSizePt: 14, fill: '#000000', rotateDeg: 12, fontWeight: 'bold' };
    expect(inked(render([turned]), CLIP_RIGHT, WIDTH)).toBeGreaterThan(50);
    const rgba = render([{ kind: 'group', clipId: 'left', children: [{ kind: 'group', children: [turned] }] }], leftHalf);
    expect(inked(rgba, 0, CLIP_RIGHT)).toBeGreaterThan(50);
    expect(inked(rgba, CLIP_RIGHT, WIDTH)).toBe(0);
  });

  it('the text of a cropped imported drawing stops at the crop', () => {
    // The drawing's frame is the left half of the page; its text runs on to the right.
    const drawing: SceneVectorNode = {
      kind: 'vector',
      x: 0,
      y: 0,
      width: 20,
      height: 20,
      drawing: {
        viewBox: { x: 0, y: 0, width: 20, height: 20 },
        warnings: [],
        items: [{ type: 'text', x: 2, y: 12, text: LONG, fontSize: 4, fill: { type: 'solid', color: '#000000' } }],
      },
    };
    const rgba = render([drawing]);
    expect(inked(rgba, 0, CLIP_RIGHT)).toBeGreaterThan(200);
    expect(inked(rgba, CLIP_RIGHT, WIDTH)).toBe(0);
  });

  it('text painted with real fonts (the app) keeps to the clip as well', () => {
    // A stand-in for the app's painter: a solid block 60 px wide across the clip's edge.
    setRasterTextPainter(() => ({ x: 170, y: 80, width: 60, height: 30, coverage: new Uint8Array(60 * 30).fill(255) }));
    const free = render([label]);
    expect(inked(free, 170, CLIP_RIGHT)).toBe(30 * 30);
    expect(inked(free, CLIP_RIGHT, 230)).toBe(30 * 30);

    const rgba = render([{ kind: 'group', clipId: 'left', children: [label] }], leftHalf);
    expect(inked(rgba, 170, CLIP_RIGHT)).toBe(30 * 30);
    expect(inked(rgba, CLIP_RIGHT, WIDTH)).toBe(0);
  });
});
