/**
 * Marks of a drawing that let what is behind them show, in every kind of export. An outline with a fill and a
 * line of its own counts as one mark, as it does in the SVG: where the line lies over the fill, the fill does
 * not show through it. In an EPS file, which has no see-through paint, the color is worked out beforehand.
 */
import { describe, expect, it } from 'vitest';
import { addDrawnPart, addIllustration, buildIllustrationPanelScene, createEmptyWorkspace, defaultPart, type SceneDocument, type SceneNode } from '@sigcurve/stat-core';
import { exportSceneToEps, exportSceneToPdf, exportSceneToPng, rasterizeScene } from '../src/index.js';

const part = { role: 'illustration-part', partId: 'made-up' };
const doc = (nodes: SceneNode[]): SceneDocument => ({ widthMm: 40, heightMm: 30, backgroundColor: '#ffffff', defaultFontFamily: 'Arial', clips: [], layers: [{ id: 'data-points', nodes }] }) as unknown as SceneDocument;
/** A square of 16 mm with a line of 4 mm around it, in blue and red, at 40%. */
const square = { kind: 'path', commands: [{ op: 'M', x: 12, y: 7 }, { op: 'L', x: 28, y: 7 }, { op: 'L', x: 28, y: 23 }, { op: 'L', x: 12, y: 23 }, { op: 'Z' }], fill: '#0000ff', stroke: '#ff0000', strokeWidth: 4, opacity: 0.4, dataAttr: part } as unknown as SceneNode;
const band = { kind: 'rect', x: 0, y: 13, width: 40, height: 4, fill: '#008000', dataAttr: part } as unknown as SceneNode;

const at = (nodes: SceneNode[], x: number, y: number): [number, number, number] => {
  const image = rasterizeScene(doc(nodes), { dpi: 254 });
  const i = (Math.round(y * 10) * image.width + Math.round(x * 10)) * 4;
  return [image.rgba[i]!, image.rgba[i + 1]!, image.rgba[i + 2]!];
};
const near = (got: readonly number[], want: readonly number[]): void => got.forEach((v, i) => expect(Math.abs(v - want[i]!)).toBeLessThanOrEqual(2));

describe('a see-through mark with a fill and a line', () => {
  it('is one mark in a picture of pixels: the fill does not darken the line over it', () => {
    // the middle: blue at 40% over white
    near(at([square], 20, 15), [153, 153, 255]);
    // the line, its outer half over the paper and its inner half over the fill: the same color
    near(at([square], 11, 10), [255, 153, 153]);
    near(at([square], 13, 10), [255, 153, 153]);
  });

  it('lets a mark behind it show', () => {
    // blue at 40% over the green band
    near(at([band, square], 20, 15), [0, 77, 102]);
    near(at([band, square], 4, 15), [0, 128, 0]);
  });

  it('is one mark in a PDF: it is painted as a group', () => {
    const pdf = Buffer.from(exportSceneToPdf(doc([square]))).toString('latin1');
    expect(pdf).toMatch(/\/S\s*\/Transparency/);
    const solid = Buffer.from(exportSceneToPdf(doc([{ ...square, opacity: 1 } as SceneNode]))).toString('latin1');
    expect(solid).not.toMatch(/\/S\s*\/Transparency/);
  });

  it('has its worked-out color in an EPS over plain paper, as outlines', () => {
    const eps = exportSceneToEps(doc([square]));
    const colors = [...eps.matchAll(/^.*?([\d.]+) ([\d.]+) ([\d.]+) setrgbcolor/gm)].map((m) => m.slice(1, 4).map(Number));
    const has = (r: number, g: number, b: number) => colors.some((c) => Math.abs(c[0]! - r) < 0.01 && Math.abs(c[1]! - g) < 0.01 && Math.abs(c[2]! - b) < 0.01);
    expect(has(0.6, 0.6, 1)).toBe(true);
    expect(has(1, 0.6, 0.6)).toBe(true);
    expect(eps).not.toMatch(/ImageType/);
  });

  it('keeps what is behind it in an EPS: that place becomes a picture, the rest stays outlines', () => {
    const eps = exportSceneToEps(doc([band, square]));
    expect(eps).toMatch(/ImageType/);
    // what the picture covers is no larger than the see-through mark
    const placed = exportSceneToEps(doc([band, square, { kind: 'circle', cx: 5, cy: 5, r: 2, fill: '#123456', dataAttr: part } as unknown as SceneNode]));
    expect(placed.lastIndexOf('setrgbcolor')).toBeGreaterThan(placed.lastIndexOf('ImageType'));
  });

  it('gives the same bytes each time', () => {
    expect(Buffer.from(exportSceneToPng(doc([band, square]), { dpi: 100 })).equals(Buffer.from(exportSceneToPng(doc([band, square]), { dpi: 100 })))).toBe(true);
  });
});

describe('a soft shadow beside its part', () => {
  /** A rectangle with a shadow that falls 14 mm to its right, over plain paper or over another part. */
  const scene = (over: boolean) => {
    let ws = addIllustration(createEmptyWorkspace({ id: 'ws', name: 'Paper', now: '2026-01-01T00:00:00Z' }), { id: 'ill', name: 'Scheme', widthMm: 60, heightMm: 30 });
    if (over) ws = addDrawnPart(ws, 'ill', { ...defaultPart('rect', [36, 15]), style: { fill: '#2e8b57' } } as Parameters<typeof addDrawnPart>[2]).workspace;
    ws = addDrawnPart(ws, 'ill', { ...defaultPart('rect', [20, 15]), style: { shadow: { dxMm: 16, dyMm: 0, blurMm: 1.5, color: '#000000', strength: 0.5 } } } as Parameters<typeof addDrawnPart>[2]).workspace;
    return buildIllustrationPanelScene(ws, 'pan', { kind: 'illustration', illustrationId: 'ill' }, 60, 30);
  };
  const pixel = (over: boolean): number[] => {
    const image = rasterizeScene(scene(over), { dpi: 254 });
    const i = (150 * image.width + 360) * 4;
    return [...image.rgba.slice(i, i + 3)];
  };

  it('is half as dark as its color over paper, and as dark in an EPS, which keeps it as outlines', () => {
    const [r] = pixel(false);
    expect(Math.abs(r! - 127.5)).toBeLessThan(6);
    const eps = exportSceneToEps(scene(false));
    expect(eps).not.toMatch(/ImageType/);
    const grays = [...eps.matchAll(/([\d.]+) ([\d.]+) ([\d.]+) setrgbcolor/g)].filter((m) => m[1] === m[2] && m[2] === m[3]).map((m) => Number(m[1]));
    expect(grays.some((g) => Math.abs(g - r! / 255) < 0.015)).toBe(true);
  });

  it('lets the part under it show, in a picture of pixels and in an EPS', () => {
    const [r, g, b] = pixel(true);
    // sea green at half strength, not white with gray over it
    expect(g!).toBeGreaterThan(r! + 30);
    expect(g!).toBeGreaterThan(b! + 15);
    expect(g!).toBeLessThan(139);
    expect(exportSceneToEps(scene(true))).toMatch(/ImageType/);
  });
});
