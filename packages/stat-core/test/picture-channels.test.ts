import { describe, expect, it } from 'vitest';
import {
  DEFAULT_TYPOGRAPHY,
  applyChannelColourSet,
  buildImagePanelScene,
  channelViewTiles,
  createDefaultLayoutSpec,
  describeChannelDisplay,
  guessChannelColours,
  panelPictureShape,
  parseWorkspace,
  createEmptyWorkspace,
  renderSceneToSvg,
  splitViewShape,
  type ImageAnnotation,
  type ImageChannel,
  type ImagePanelContent,
  type SceneDocument,
  type SceneNode,
} from '../src/index.js';

const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAIAAAB7QOjdAAAAEElEQVR4nGP4z8DwnwEIAA/2Af9Ii+gzAAAAAElFTkSuQmCC';
const asset = (id: string) => ({ id, name: `${id}.png`, mimeType: 'image/png', widthPx: 400, heightPx: 200, data: PNG });
const WS = { assets: ['merge', 'raw1', 'raw2', 'raw3', 'r1', 'r2', 'r3'].map(asset) };

function nodes(doc: SceneDocument): SceneNode[] {
  const out: SceneNode[] = [];
  const walk = (n: SceneNode) => {
    out.push(n);
    if (n.kind === 'group') n.children.forEach(walk);
  };
  doc.layers.forEach((l) => l.nodes.forEach(walk));
  return out;
}

const CHANNELS: ImageChannel[] = [
  { id: 'c1', assetId: 'raw1', name: 'DAPI', color: '#0000FF', min: 100, max: 3000, renderAssetId: 'r1' },
  { id: 'c2', assetId: 'raw2', name: 'GFP', color: '#00FF00', min: 50, max: 4000, renderAssetId: 'r2' },
  { id: 'c3', assetId: 'raw3', name: 'mCherry', color: '#FF00FF', min: 0, max: 900, renderAssetId: 'r3', visible: false },
];

describe('channel colours', () => {
  it('guesses colours from fluorophore names, red dyes as magenta', () => {
    expect(guessChannelColours(['DAPI', 'GFP', 'mCherry'])).toEqual(['#0000FF', '#00FF00', '#FF00FF']);
    expect(guessChannelColours(['Hoechst', 'Alexa 488', 'Cy3', 'Cy5'])).toEqual(['#0000FF', '#00FF00', '#FF00FF', '#FFFFFF']);
    expect(guessChannelColours(['GCaMP'])).toEqual(['#FFFFFF']);
    expect(guessChannelColours(['C1', 'C2'])).toEqual(['#FF00FF', '#00FF00']);
    // Two green dyes: the second gets another colour.
    expect(new Set(guessChannelColours(['GFP', 'FITC'])).size).toBe(2);
  });

  it('recolours by role, not by order', () => {
    const classic = applyChannelColourSet(CHANNELS, 'classic').map((c) => c.color);
    expect(classic).toEqual(['#0000FF', '#00FF00', '#FF0000']);
    const gm = applyChannelColourSet(
      CHANNELS.map((c) => ({ ...c, color: '#FFFFFF' })),
      'green_magenta',
    ).map((c) => c.color);
    expect(gm).toEqual(['#0000FF', '#00FF00', '#FF00FF']);
    expect(applyChannelColourSet(CHANNELS, 'cmy').map((c) => c.color)).toEqual(['#00FFFF', '#FFFF00', '#FF00FF']);
  });

  it('describes the display for Methods', () => {
    expect(describeChannelDisplay({ channels: CHANNELS })).toBe(
      'DAPI blue, display 100–3000; GFP green, display 50–4000 (1 channel hidden). Linear display ranges, no gamma; channels added.',
    );
  });
});

describe('split view', () => {
  const base: ImagePanelContent = { kind: 'image', assetId: 'merge', channels: CHANNELS, channelView: { mode: 'split' } };

  it('draws each visible channel and the merge, same size, in a row', () => {
    expect(channelViewTiles(base).map((t) => t.key)).toEqual(['c1', 'c2', 'merge']);
    const doc = buildImagePanelScene(WS, 'pn', base, 92, 30);
    const imgs = nodes(doc).filter((n): n is Extract<SceneNode, { kind: 'image' }> => n.kind === 'image');
    expect(imgs.map((i) => i.assetId)).toEqual(['r1', 'r2', 'merge']);
    // 3 tiles of 2:1 with 1 mm gaps fill 92 mm: each 30 mm wide, 15 mm high.
    for (const i of imgs) {
      expect(i.width).toBeCloseTo(30, 6);
      expect(i.height).toBeCloseTo(15, 6);
    }
    expect(imgs[1].x - imgs[0].x).toBeCloseTo(31, 6);
    const labels = nodes(doc).filter((n) => n.kind === 'text' && n.dataAttr?.role === 'channel-label');
    expect(labels.map((n) => (n as { text: string }).text)).toEqual(['DAPI', 'GFP', 'Merge']);
    // Pure blue is lightened to stay readable on black.
    expect(labels.map((n) => (n as { fill: string }).fill)).toEqual(['#5757FF', '#00FF00', '#FFFFFF']);
  });

  it('keeps the crop, puts the scale bar on the merge and repeats marks', () => {
    const arrow: ImageAnnotation = { kind: 'arrow', id: 'ar', u: 0.5, v: 0.5, angleDeg: 180 };
    const c: ImagePanelContent = {
      ...base,
      crop: { left: 0.25, top: 0, right: 0.25, bottom: 0 },
      channelView: { mode: 'split', layout: 'grid', labels: 'above' },
      scaleBar: { visible: true, umPerPixel: 0.5, lengthUm: 20 },
      annotations: [arrow],
    };
    const doc = buildImagePanelScene(WS, 'pn', c, 60, 70);
    const imgs = nodes(doc).filter((n): n is Extract<SceneNode, { kind: 'image' }> => n.kind === 'image');
    expect(imgs).toHaveLength(3);
    for (const i of imgs) expect(i.sourceRect).toEqual({ x: 100, y: 0, width: 200, height: 200 });
    // 2 × 2 grid: square tiles.
    expect(imgs[0].width).toBeCloseTo(imgs[0].height, 6);
    expect(imgs[2].y).toBeGreaterThan(imgs[0].y + imgs[0].height);
    const bar = nodes(doc).find((n) => n.id === 'pn-scalebar') as { x: number; width: number };
    const merge = imgs[2];
    expect(bar.x).toBeGreaterThan(merge.x);
    expect(bar.x + bar.width).toBeLessThanOrEqual(merge.x + merge.width + 1e-6);
    // 20 µm = 40 px of a 200 px wide view.
    expect(bar.width).toBeCloseTo((40 / 200) * merge.width, 6);
    expect(renderSceneToSvg(doc)).toContain('<svg');
    // One arrow head per tile.
    expect(nodes(doc).filter((n) => n.kind === 'polygon').length).toBe(3);
    const mergeOnly = buildImagePanelScene(WS, 'pn', { ...c, channelView: { ...c.channelView, marksOn: 'merge' } }, 60, 70);
    expect(nodes(mergeOnly).filter((n) => n.kind === 'polygon').length).toBe(1);
  });

  it('sizes the panel to the tiles so the figure stays boxy', () => {
    const shape = splitViewShape(base, 400, 200, DEFAULT_TYPOGRAPHY)!;
    // h = k·w + c with 3 tiles of 2:1 in a row and two 1 mm gaps.
    expect(shape.k).toBeCloseTo(1 / 6, 9);
    expect(shape.k * 92 + shape.c).toBeCloseTo(15, 6);
    const layout = { ...createDefaultLayoutSpec({ id: 'l', name: 'Fig' }), panels: [{ id: 'pn', plotId: '', xMm: 0, yMm: 0, widthMm: 92, heightMm: 30, content: base }] };
    const ps = panelPictureShape(layout, layout.panels[0], WS)!;
    const merged = panelPictureShape(layout, { ...layout.panels[0], content: { ...base, channelView: { mode: 'merge' } } }, WS)!;
    expect(ps.k).toBeCloseTo(1 / 6, 9);
    expect(merged.k).toBeCloseTo(0.5, 9);
  });

  it('survives a save and reload', () => {
    const ws = createEmptyWorkspace();
    const layout = { ...createDefaultLayoutSpec({ id: 'l', name: 'Fig' }), panels: [{ id: 'pn', plotId: '', xMm: 0, yMm: 0, widthMm: 92, heightMm: 30, content: { ...base, channelView: { mode: 'split' as const, layout: 'grid' as const, single: 'inverted' as const, labels: 'none' as const, gapMm: 2, marksOn: 'merge' as const, showMerge: false, mergeLabel: 'All' } } }] };
    const back = parseWorkspace(JSON.parse(JSON.stringify({ ...ws, assets: WS.assets, layouts: [layout] })));
    const c = back.layouts[0].panels[0].content as ImagePanelContent;
    expect(c.channels).toEqual(CHANNELS);
    expect(c.channelView).toEqual(layout.panels[0].content.channelView);
  });
});

describe('changing the channel view', () => {
  it('keeps each tile the same size when a lone picture goes from a row to a grid', async () => {
    const { respaceChannelViewChange, figurePanelContentRect, layoutSplitView, figureTypography } = await import('../src/index.js');
    const base: ImagePanelContent = { kind: 'image', assetId: 'merge', channels: CHANNELS.map((c) => ({ ...c, visible: true })), channelView: { mode: 'split' } };
    const layout = { ...createDefaultLayoutSpec({ id: 'l', name: 'F', widthMm: 174, heightMm: 52 }), panels: [{ id: 'p', plotId: '', xMm: 4, yMm: 4, widthMm: 166, heightMm: 44, content: base }] };
    const tileW = (l: typeof layout) => {
      const p = l.panels[0];
      const r = figurePanelContentRect(l, p);
      return layoutSplitView(p.content as ImagePanelContent, 400, 200, { x: 0, y: 0, w: r.w, h: r.h }, figureTypography(l))[0].layout.dest.w;
    };
    const before = tileW(layout);
    const grid = { ...base, channelView: { mode: 'split' as const, layout: 'grid' as const } };
    const placed = { ...layout, panels: [{ ...layout.panels[0], content: grid }] };
    const out = respaceChannelViewChange(placed, 'p', base, WS);
    expect(tileW(out)).toBeCloseTo(before, 1);
    // The figure fits the panel (no empty band at the bottom).
    const p = out.panels[0];
    expect(out.heightMm).toBeCloseTo(p.yMm + p.heightMm + out.marginMm.bottom, 1);
  });
});
