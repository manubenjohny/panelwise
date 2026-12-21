import { describe, expect, it } from 'vitest';
import {
  DEFAULT_TYPOGRAPHY,
  buildImagePanelScene,
  createDefaultLayoutSpec,
  createEmptyWorkspace,
  describeFrameList,
  describeFrameStrip,
  everyNthFrame,
  frameStripLutRgb,
  frameStripShape,
  frameTimeLabel,
  isFrameStrip,
  panelPictureResolution,
  panelPictureShape,
  parseFrameList,
  parseWorkspace,
  renderSceneToSvg,
  type ImageFrameStrip,
  type ImagePanelContent,
  type LayoutSpec,
  type SceneDocument,
  type SceneNode,
} from '../src/index.js';

const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAIAAAB7QOjdAAAAEElEQVR4nGP4z8DwnwEIAA/2Af9Ii+gzAAAAAElFTkSuQmCC';
const asset = (id: string) => ({ id, name: `${id}.png`, mimeType: 'image/png', widthPx: 400, heightPx: 200, data: PNG });
const WS = { assets: ['raw1', 'raw2', 'raw3', 'r1', 'r2', 'r3'].map(asset) };

type ImageNode = Extract<SceneNode, { kind: 'image' }>;
type TextNode = Extract<SceneNode, { kind: 'text' }>;

function nodes(doc: SceneDocument): SceneNode[] {
  const out: SceneNode[] = [];
  const walk = (n: SceneNode) => {
    out.push(n);
    if (n.kind === 'group') n.children.forEach(walk);
  };
  doc.layers.forEach((l) => l.nodes.forEach(walk));
  return out;
}
const byRole = (doc: SceneDocument, role: string) => nodes(doc).filter((n) => n.dataAttr?.role === role);

const STRIP: ImageFrameStrip = {
  frames: [
    { id: 'f1', assetId: 'raw1', index: 1, renderAssetId: 'r1' },
    { id: 'f2', assetId: 'raw2', index: 11, renderAssetId: 'r2' },
    { id: 'f3', assetId: 'raw3', index: 21, renderAssetId: 'r3' },
  ],
  min: 100,
  max: 2400,
  lut: 'grey',
  layout: 'row',
  gapMm: 1,
  frameInterval: 0.5,
  timeUnit: 's',
  source: 'movie.tif',
  stackFrames: 120,
  bitDepth: 16,
};
const CONTENT: ImagePanelContent = {
  kind: 'image',
  assetId: 'r1',
  fit: 'contain',
  frameStrip: STRIP,
  scaleBar: { visible: true, umPerPixel: 0.5, lengthUm: 20 },
};

describe('choosing frames', () => {
  it('takes every Nth frame, from a start, at most a limit', () => {
    expect(everyNthFrame(100, 10)).toEqual([1, 11, 21, 31, 41, 51, 61, 71, 81, 91]);
    expect(everyNthFrame(100, 10, 5, 30)).toEqual([5, 15, 25]);
    expect(everyNthFrame(10, 1, 1, 10, 4)).toEqual([1, 2, 3, 4]);
    expect(everyNthFrame(10, 0)).toHaveLength(10);
  });

  it('reads a typed list: numbers, ranges and ranges with a step', () => {
    expect(parseFrameList('1, 10, 20', 30)).toEqual({ frames: [1, 10, 20], error: null });
    expect(parseFrameList('5-8', 30).frames).toEqual([5, 6, 7, 8]);
    expect(parseFrameList('1–100/10', 100).frames).toEqual([1, 11, 21, 31, 41, 51, 61, 71, 81, 91]);
    // Repeats dropped, typed order kept.
    expect(parseFrameList('20 1 20', 30).frames).toEqual([20, 1]);
    expect(parseFrameList('1, x', 30)).toEqual({ frames: [1], error: 'Not a frame number: x' });
    expect(parseFrameList('1, 50', 30).error).toBe('The stack has frames 1–30; 50 left out');
    expect(parseFrameList('1-100', 100, 8)).toEqual({ frames: [1, 2, 3, 4, 5, 6, 7, 8], error: 'At most 8 frames' });
  });

  it('describes the frames compactly', () => {
    expect(describeFrameList([1, 11, 21, 31])).toBe('1–31 every 10');
    expect(describeFrameList([3, 4, 5])).toBe('3–5');
    expect(describeFrameList([1, 10, 20])).toBe('1, 10, 20');
  });
});

describe('frame times', () => {
  it('writes each frame’s time from the interval, with enough decimals', () => {
    const s = { frameInterval: 0.5, timeUnit: 's' as const };
    expect(frameTimeLabel(s, 1)).toBe('0 s');
    expect(frameTimeLabel(s, 4)).toBe('1.5 s');
    expect(frameTimeLabel({ ...s, zeroFrame: 5 }, 1)).toBe('−2 s');
    expect(frameTimeLabel({ frameInterval: 33, timeUnit: 'ms' }, 3)).toBe('66 ms');
    expect(frameTimeLabel({ frameInterval: 2, timeUnit: 'min' }, 11)).toBe('20 min');
    expect(frameTimeLabel({ timeUnit: 's' }, 3)).toBeNull();
  });
});

describe('frame strip in the figure', () => {
  it('draws the chosen frames at one size with the gap between them, keeping their shape', () => {
    expect(isFrameStrip(CONTENT)).toBe(true);
    expect(isFrameStrip({ kind: 'image', assetId: 'r1' } as ImagePanelContent)).toBe(false);
    const doc = buildImagePanelScene(WS, 'pn', CONTENT, 100, 40);
    const imgs = byRole(doc, 'panel-image') as ImageNode[];
    expect(imgs.map((i) => i.assetId)).toEqual(['r1', 'r2', 'r3']);
    expect(imgs.map((i) => i.dataAttr?.frame)).toEqual(['1', '11', '21']);
    // Three 2:1 frames with two 1 mm gaps across 100 mm: each (100 − 2) / 3 wide.
    for (const i of imgs) {
      expect(i.width).toBeCloseTo(98 / 3, 6);
      expect(i.height).toBeCloseTo(i.width / 2, 6);
      // The whole frame file, embedded as is.
      expect(i.sourceRect).toEqual({ x: 0, y: 0, width: 400, height: 200 });
    }
    expect(imgs[1]!.x - (imgs[0]!.x + imgs[0]!.width)).toBeCloseTo(1, 6);
  });

  it('writes the time on each frame and puts the scale bar on the last frame only', () => {
    const doc = buildImagePanelScene(WS, 'pn', CONTENT, 100, 40);
    expect((byRole(doc, 'frame-time') as TextNode[]).map((t) => t.text)).toEqual(['0 s', '5 s', '10 s']);
    const bars = byRole(doc, 'image-scale-bar') as Extract<SceneNode, { kind: 'rect' }>[];
    expect(bars).toHaveLength(1);
    const last = (byRole(doc, 'panel-image') as ImageNode[])[2]!;
    expect(bars[0]!.x).toBeGreaterThan(last.x);
    expect(bars[0]!.x + bars[0]!.width).toBeLessThanOrEqual(last.x + last.width);
    // 20 µm at 0.5 µm per pixel = 40 px of a 400 px frame.
    expect(bars[0]!.width).toBeCloseTo((last.width * 40) / 400, 6);
    const off = buildImagePanelScene(WS, 'pn', { ...CONTENT, frameStrip: { ...STRIP, timeStamps: false } }, 100, 40);
    expect(byRole(off, 'frame-time')).toHaveLength(0);
  });

  it('arranges frames in a column or a grid', () => {
    const grid = buildImagePanelScene(WS, 'pn', { ...CONTENT, frameStrip: { ...STRIP, layout: 'grid', columns: 2 } }, 60, 40);
    const imgs = byRole(grid, 'panel-image') as ImageNode[];
    expect(imgs[0]!.y).toBeCloseTo(imgs[1]!.y, 6);
    expect(imgs[2]!.y).toBeGreaterThan(imgs[0]!.y + imgs[0]!.height);
    expect(imgs[2]!.x).toBeCloseTo(imgs[0]!.x, 6);
    const col = buildImagePanelScene(WS, 'pn', { ...CONTENT, frameStrip: { ...STRIP, layout: 'column' } }, 40, 70);
    const c = byRole(col, 'panel-image') as ImageNode[];
    expect(new Set(c.map((i) => i.x.toFixed(6))).size).toBe(1);
  });

  it('adds a colour bar for the display range, with both values and a title', () => {
    const content = { ...CONTENT, frameStrip: { ...STRIP, lut: 'fire' as const, colorBar: true, colorBarLabel: 'F (a.u.)' } };
    const doc = buildImagePanelScene(WS, 'pn', content, 110, 40);
    const bar = byRole(doc, 'frame-strip-colourbar') as ImageNode[];
    expect(bar).toHaveLength(1);
    expect(bar[0]!.pixelHeight).toBe(256);
    const last = (byRole(doc, 'panel-image') as ImageNode[])[2]!;
    expect(bar[0]!.x).toBeGreaterThan(last.x + last.width);
    expect((byRole(doc, 'frame-strip-colourbar-tick') as TextNode[]).map((t) => t.text)).toEqual(['2400', '100']);
    expect((byRole(doc, 'frame-strip-colourbar-label') as TextNode[])[0]!.text).toBe('F (a.u.)');
    // Fire runs from black to pale yellow.
    expect(frameStripLutRgb('fire', 0)).toEqual([0, 0, 4]);
    expect(frameStripLutRgb('green', 1)).toEqual([0, 255, 0]);
    expect(frameStripLutRgb('magenta', 1)).toEqual([255, 0, 255]);
    expect(renderSceneToSvg(doc)).toContain('data-role="frame-strip-colourbar"');
  });

  it('shows a placeholder for a frame that is not made yet', () => {
    const content = { ...CONTENT, frameStrip: { ...STRIP, frames: STRIP.frames.map((f, i) => (i === 1 ? { ...f, renderAssetId: undefined } : f)) } };
    const doc = buildImagePanelScene(WS, 'pn', content, 100, 40);
    expect(byRole(doc, 'panel-image')).toHaveLength(2);
    expect(byRole(doc, 'panel-placeholder').filter((n) => n.kind === 'rect')).toHaveLength(1);
  });

  it('gives the panel the strip’s shape, so the figure stays boxy', () => {
    const shape = frameStripShape(CONTENT, 400, 200, DEFAULT_TYPOGRAPHY)!;
    // Height = k · width + c: three 2:1 frames in a row, two 1 mm gaps.
    expect(shape.k).toBeCloseTo(0.5 / 3, 9);
    expect(shape.c).toBeCloseTo(-(0.5 / 3) * 2, 9);
    const layout: LayoutSpec = {
      ...createDefaultLayoutSpec({ id: 'l', name: 'F', widthMm: 120, heightMm: 60 }),
      panels: [{ id: 'p', plotId: '', xMm: 4, yMm: 4, widthMm: 100, heightMm: 40, content: CONTENT }],
    };
    const panelShape = panelPictureShape(layout, layout.panels[0]!, WS);
    expect(panelShape).not.toBeNull();
  });

  it('reports the frames’ resolution, not the colour bar’s', () => {
    const at = (content: ImagePanelContent): LayoutSpec => ({
      ...createDefaultLayoutSpec({ id: 'l', name: 'F', widthMm: 120, heightMm: 60 }),
      panels: [{ id: 'p', plotId: '', xMm: 4, yMm: 4, widthMm: 100, heightMm: 40, content }],
    });
    const plain = at(CONTENT);
    const withBar = at({ ...CONTENT, frameStrip: { ...STRIP, colorBar: true } });
    const a = panelPictureResolution(plain, plain.panels[0]!, WS)!;
    const b = panelPictureResolution(withBar, withBar.panels[0]!, WS)!;
    expect(a.pixelWidth).toBe(400);
    // The bar takes some width, so the frames are a little smaller (higher ppi), never ~10 ppi.
    expect(b.ppi).toBeGreaterThanOrEqual(a.ppi);
  });

  it('describes how the frames were shown, for Methods', () => {
    expect(describeFrameStrip(STRIP)).toBe('Frames 1–21 every 10 of 120; one linear display range (100–2400) for all frames, grey; 0.5 s between frames.');
  });

  it('is saved with the project', () => {
    const ws = createEmptyWorkspace();
    const strip: ImageFrameStrip = { ...STRIP, layout: 'grid', columns: 2, zeroFrame: 3, colorBar: true, colorBarLabel: 'ΔF/F', channel: 2, timeStamps: false };
    const layout: LayoutSpec = {
      ...createDefaultLayoutSpec({ id: 'l', name: 'F', widthMm: 120, heightMm: 60 }),
      panels: [{ id: 'p', plotId: '', xMm: 4, yMm: 4, widthMm: 100, heightMm: 40, content: { ...CONTENT, frameStrip: strip } }],
    };
    const parsed = parseWorkspace(JSON.parse(JSON.stringify({ ...ws, assets: WS.assets, layouts: [layout] })));
    expect((parsed.layouts[0]!.panels[0]!.content as ImagePanelContent).frameStrip).toEqual(strip);
  });
});
