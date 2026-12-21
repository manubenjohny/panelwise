import { describe, expect, it } from 'vitest';
import {
  DEFAULT_TYPOGRAPHY,
  brightnessContrastOf,
  buildImagePanelScene,
  layoutImagePanel,
  levelsFromBrightnessContrast,
  parseWorkspace,
  createEmptyWorkspace,
  createDefaultLayoutSpec,
  pictureComposite,
  pictureLevelsLinear,
  pictureLevelsLut,
  renderSceneToSvg,
  setPicturePieces,
  splicePicture,
  workspaceAssetSize,
  type ImageAnnotation,
  type ImagePanelContent,
  type SceneDocument,
  type SceneNode,
} from '../src/index.js';

const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAIAAAB7QOjdAAAAEElEQVR4nGP4z8DwnwEIAA/2Af9Ii+gzAAAAAElFTkSuQmCC';
// Two blots scanned at the same resolution: 600×200 and 300×240 px.
const A = { id: 'a1', name: 'blot-1.png', mimeType: 'image/png', widthPx: 600, heightPx: 200, data: PNG };
const B = { id: 'a2', name: 'blot-2.png', mimeType: 'image/png', widthPx: 300, heightPx: 240, data: PNG };
const WS = { assets: [A, B] };
const sizeOf = workspaceAssetSize(WS);

function nodes(doc: SceneDocument): SceneNode[] {
  const out: SceneNode[] = [];
  const walk = (n: SceneNode) => {
    out.push(n);
    if (n.kind === 'group') n.children.forEach(walk);
  };
  doc.layers.forEach((l) => l.nodes.forEach(walk));
  return out;
}
const images = (doc: SceneDocument) => nodes(doc).filter((n): n is Extract<SceneNode, { kind: 'image' }> => n.kind === 'image');

const arrow = (u: number, v: number): ImageAnnotation => ({ kind: 'arrow', id: 'ar', u, v, angleDeg: 180 });

describe('spliced pictures', () => {
  it('sets pieces side by side at one pixel scale, top-aligned', () => {
    const c: ImagePanelContent = {
      kind: 'image',
      assetId: 'a1',
      pieces: [
        { id: 'p1', assetId: 'a1', crop: { left: 0.5, top: 0, right: 0, bottom: 0 } },
        { id: 'p2', assetId: 'a2' },
      ],
    };
    const whole = pictureComposite(c, sizeOf)!;
    expect(whole.widthPx).toBe(600);
    expect(whole.heightPx).toBe(240);
    expect(whole.parts.map((p) => [p.ox, p.sx, p.sw, p.sh])).toEqual([
      [0, 300, 300, 200],
      [300, 0, 300, 240],
    ]);

    const doc = buildImagePanelScene(WS, 'pn', c, 60, 24);
    const [i1, i2] = images(doc);
    expect(images(doc)).toHaveLength(2);
    // Same mm per pixel for both pieces: nothing is resized to match the other.
    const s1 = i1.width / i1.sourceRect!.width;
    const s2 = i2.width / i2.sourceRect!.width;
    expect(s1).toBeCloseTo(s2, 9);
    expect(i1.height / i1.sourceRect!.height).toBeCloseTo(s1, 9);
    expect(i1.sourceRect).toEqual({ x: 300, y: 0, width: 300, height: 200 });
    expect(i1.y).toBeCloseTo(i2.y, 9);
    expect(i2.x).toBeCloseTo(i1.x + i1.width, 9);
    // A faint line at the cut.
    const cut = nodes(doc).filter((n) => n.dataAttr?.role === 'image-splice-line');
    expect(cut).toHaveLength(1);
    const line = cut[0] as Extract<SceneNode, { kind: 'line' }>;
    expect(line.x1).toBeCloseTo(i2.x, 9);
    expect(line.stroke).toBe('#808080');
    expect(line.strokeWidth).toBeCloseTo(0.3 * (25.4 / 72), 9);
  });

  it('turns a cropped picture into the first piece and keeps labels on their band', () => {
    const c: ImagePanelContent = {
      kind: 'image',
      assetId: 'a1',
      crop: { left: 0.25, top: 0.1, right: 0.25, bottom: 0 },
      levels: { black: 0.1, white: 0.9 },
      annotations: [arrow(0.5, 0.5)],
    };
    const next = splicePicture(c, 'a2', sizeOf);
    expect(next.crop).toBeUndefined();
    expect(next.levels).toBeUndefined();
    expect(next.pieces).toHaveLength(2);
    expect(next.pieces![0]).toMatchObject({ assetId: 'a1', crop: c.crop, levels: c.levels });
    expect(next.pieces![1].assetId).toBe('a2');
    // The arrow tip was on pixel (300, 100) of blot 1: still there in the spliced picture.
    const whole = pictureComposite(next, sizeOf)!;
    expect(whole.widthPx).toBe(600); // 300 kept of blot 1 + 300 of blot 2
    const a = next.annotations![0] as Extract<ImageAnnotation, { kind: 'arrow' }>;
    // (positions are stored to 1/10 000 of the picture)
    expect(a.u * whole.widthPx).toBeCloseTo(300 - 150, 0);
    expect(a.v * whole.heightPx).toBeCloseTo(100 - 20, 0);
  });

  it('labels follow their piece when pieces are reordered, and a single piece is a plain picture again', () => {
    const start: ImagePanelContent = {
      kind: 'image',
      assetId: 'a1',
      pieces: [
        { id: 'p1', assetId: 'a1' },
        { id: 'p2', assetId: 'a2' },
      ],
      // On blot 2, at its pixel (150, 120).
      annotations: [arrow((600 + 150) / 900, 120 / 240)],
    };
    const swapped = setPicturePieces(start, [start.pieces![1], start.pieces![0]], sizeOf);
    const a = swapped.annotations![0] as Extract<ImageAnnotation, { kind: 'arrow' }>;
    expect(a.u * 900).toBeCloseTo(150, 0);
    expect(a.v * 240).toBeCloseTo(120, 0);

    const alone = setPicturePieces(swapped, [{ id: 'p2', assetId: 'a2', crop: { left: 0.1, top: 0, right: 0, bottom: 0 } }], sizeOf);
    expect(alone.pieces).toBeUndefined();
    expect(alone.assetId).toBe('a2');
    expect(alone.crop).toEqual({ left: 0.1, top: 0, right: 0, bottom: 0 });
    const b = alone.annotations![0] as Extract<ImageAnnotation, { kind: 'arrow' }>;
    // A plain picture's labels are fractions of the whole file.
    expect(b.u * 300).toBeCloseTo(150, 0);
    expect(b.v * 240).toBeCloseTo(120, 0);
  });

  it('never stretches a picture, even with an old "stretch" fit', () => {
    const geo = layoutImagePanel({ fit: 'stretch' }, 600, 200, 40, 40, DEFAULT_TYPOGRAPHY)!;
    expect(geo.dest.w / geo.dest.h).toBeCloseTo(3, 9);
  });

  it('round-trips the new fields through the workspace schema', () => {
    const ws = createEmptyWorkspace({ id: 'ws', name: 'WS' });
    const content: ImagePanelContent = {
      kind: 'image',
      assetId: 'a1',
      pieces: [
        { id: 'p1', assetId: 'a1', levels: { black: 0.05, white: 0.8, invert: true } },
        { id: 'p2', assetId: 'a2', crop: { left: 0.1, top: 0, right: 0.2, bottom: 0 } },
      ],
      spliceLine: { color: '#000000', widthPt: 0.25 },
    };
    const parsed = parseWorkspace({
      ...ws,
      assets: [A, B],
      layouts: [
        {
          ...createDefaultLayoutSpec({ id: 'L', name: 'Figure 1', journalPreset: 'double', widthMm: 174, heightMm: 60 }),
          panels: [{ id: 'pn', plotId: '', xMm: 4, yMm: 4, widthMm: 80, heightMm: 30, content }],
        },
      ],
    });
    expect(parsed.layouts[0].panels[0].content).toEqual(content);
  });
});

describe('linear levels', () => {
  it('maps black and white points with a straight line, and inverts', () => {
    expect(pictureLevelsLinear(undefined)).toBeNull();
    expect(pictureLevelsLinear({ black: 0, white: 1 })).toBeNull();
    const lut = pictureLevelsLut({ black: 0.25, white: 0.75 })!;
    expect(lut[0]).toBe(0);
    expect(lut[64]).toBe(0);
    expect(lut[128]).toBe(129);
    expect(lut[180]).toBe(233);
    expect(lut[255]).toBe(255);
    const inv = pictureLevelsLut({ black: 0, white: 1, invert: true })!;
    expect([inv[0], inv[100], inv[255]]).toEqual([255, 155, 0]);
  });

  it('brightness and contrast sliders give levels and back', () => {
    expect(levelsFromBrightnessContrast(0, 0)).toBeUndefined();
    const l = levelsFromBrightnessContrast(0.2, 0.5)!;
    const bc = brightnessContrastOf(l);
    expect(bc.brightness).toBeCloseTo(0.2, 3);
    expect(bc.contrast).toBeCloseTo(0.5, 3);
    // Brighter means a lower middle level.
    expect((l.black + l.white) / 2).toBeLessThan(0.5);
  });

  it('puts the levels on the picture and the preview draws them with an sRGB filter', () => {
    const c: ImagePanelContent = { kind: 'image', assetId: 'a1', levels: { black: 0.2, white: 0.8 } };
    const doc = buildImagePanelScene(WS, 'pn', c, 60, 20);
    expect(images(doc)[0].levels).toEqual({ black: 0.2, white: 0.8 });
    const svg = renderSceneToSvg(doc);
    expect(svg).toMatch(/<filter [^>]*color-interpolation-filters="sRGB"/);
    expect(svg).toMatch(/<feFuncR type="linear" slope="1\.6+7?" intercept="-0\.33+"/);
    expect(svg).toMatch(/<image [^>]*filter="url\(#/);
  });
});
