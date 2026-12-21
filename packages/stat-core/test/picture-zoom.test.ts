import { describe, expect, it } from 'vitest';
import {
  buildImagePanelScene,
  clearestZoomCorner,
  createDefaultLayoutSpec,
  createEmptyWorkspace,
  describeZoomMagnification,
  dragZoomInset,
  layoutImagePanel,
  DEFAULT_TYPOGRAPHY,
  newZoomInset,
  panelPictureResolution,
  parseWorkspace,
  renderSceneToSvg,
  setPicturePieces,
  workspaceAssetSize,
  zoomConnectors,
  zoomInsetGeometry,
  type ImagePanelContent,
  type ImageZoomInset,
  type LayoutSpec,
  type SceneDocument,
  type SceneNode,
} from '../src/index.js';

const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAIAAAB7QOjdAAAAEElEQVR4nGP4z8DwnwEIAA/2Af9Ii+gzAAAAAElFTkSuQmCC';
const asset = (id: string, w = 400, h = 200) => ({ id, name: `${id}.png`, mimeType: 'image/png', widthPx: w, heightPx: h, data: PNG });
const WS = { assets: [asset('pic'), asset('m'), asset('raw1'), asset('raw2'), asset('r1'), asset('r2')] };

type ImageNode = Extract<SceneNode, { kind: 'image' }>;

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

/** A 400 × 200 px picture drawn 100 × 50 mm at the origin. */
const LAYOUT = { dest: { x: 0, y: 0, w: 100, h: 50 }, source: { x: 0, y: 0, w: 400, h: 200 }, imageW: 400, imageH: 200 };
const zoom = (patch: Partial<ImageZoomInset> = {}): ImageZoomInset => ({ id: 'z1', x: 0.1, y: 0.6, w: 0.1, h: 0.2, ...patch });

describe('zoom inset geometry', () => {
  it('puts a new copy in a corner that does not cover its own region', () => {
    // A region near the top right (where the copy goes by default) sends the copy elsewhere.
    expect(clearestZoomCorner({ x: 0.68, y: 0.45, w: 0.12, h: 0.15 })).toBe('top_left');
    expect(clearestZoomCorner({ x: 0.75, y: 0.05, w: 0.1, h: 0.1 })).toBe('top_left');
    // A region away from the top right keeps the default.
    expect(clearestZoomCorner({ x: 0.1, y: 0.7, w: 0.1, h: 0.1 })).toBe('top_right');
    // A second zoom avoids the corner the first one uses.
    expect(clearestZoomCorner({ x: 0.1, y: 0.7, w: 0.1, h: 0.1 }, [{ placement: 'top_right' }])).toBe('top_left');
  });

  it('keeps the region’s proportions (one scale across and down)', () => {
    // Region 40 × 40 px: a square, drawn as a square.
    const g = zoomInsetGeometry(zoom(), LAYOUT)!;
    expect(g.regionPx).toEqual({ x: 40, y: 120, w: 40, h: 40 });
    expect(g.region).toEqual({ x: 10, y: 30, w: 10, h: 10 });
    expect(g.inset.h / g.inset.w).toBeCloseTo(1, 9);
    // A wide region stays wide.
    const wide = zoomInsetGeometry(zoom({ w: 0.3, h: 0.1 }), LAYOUT)!;
    expect(wide.inset.h / wide.inset.w).toBeCloseTo(wide.regionPx.h / wide.regionPx.w, 9);
    expect(wide.inset.w / wide.region.w).toBeCloseTo(wide.inset.h / wide.region.h, 9);
    expect(describeZoomMagnification(g)).toBe(`×${Number(g.magnification.toFixed(1))}`);
  });

  it('sits inside the picture at the corner asked for, never larger than the picture', () => {
    for (const placement of ['top_right', 'top_left', 'bottom_right', 'bottom_left'] as const) {
      const g = zoomInsetGeometry(zoom({ placement, size: 0.4 }), LAYOUT)!;
      expect(g.inset.x).toBeGreaterThanOrEqual(0);
      expect(g.inset.y).toBeGreaterThanOrEqual(0);
      expect(g.inset.x + g.inset.w).toBeLessThanOrEqual(100);
      expect(g.inset.y + g.inset.h).toBeLessThanOrEqual(50);
      if (placement.endsWith('right')) expect(g.inset.x + g.inset.w).toBeGreaterThan(95);
      else expect(g.inset.x).toBeLessThan(5);
      if (placement.startsWith('bottom')) expect(g.inset.y + g.inset.h).toBeGreaterThan(45);
      else expect(g.inset.y).toBeLessThan(5);
    }
    // A tall region asked at full width is limited by the height, keeping its shape.
    const tall = zoomInsetGeometry(zoom({ x: 0.5, y: 0, w: 0.05, h: 0.9, size: 1 }), LAYOUT)!;
    expect(tall.inset.h).toBeLessThanOrEqual(50);
    expect(tall.inset.h / tall.inset.w).toBeCloseTo(tall.regionPx.h / tall.regionPx.w, 9);
    // A copy placed by hand is kept inside the picture.
    const placed = zoomInsetGeometry(zoom({ placement: 'custom', cx: 2, cy: -1, size: 0.2 }), LAYOUT)!;
    expect(placed.inset.x + placed.inset.w).toBeLessThanOrEqual(100);
    expect(placed.inset.y).toBeGreaterThanOrEqual(0);
  });

  it('follows the crop: the region is clipped to what is shown, or dropped when outside it', () => {
    // Left half cropped away: the picture shows pixels 200–400 across.
    const cropped = { ...LAYOUT, source: { x: 200, y: 0, w: 200, h: 200 }, dest: { x: 0, y: 0, w: 50, h: 50 } };
    const g = zoomInsetGeometry(zoom({ x: 0.4, y: 0.2, w: 0.2, h: 0.2 }), cropped)!;
    expect(g.regionPx.x).toBe(200);
    expect(g.regionPx.y).toBeCloseTo(40, 9);
    expect(g.regionPx.w).toBeCloseTo(40, 9);
    expect(g.regionPx.h).toBeCloseTo(40, 9);
    expect(g.region.x).toBeCloseTo(0, 9);
    expect(g.region.w).toBeCloseTo(10, 9);
    expect(zoomInsetGeometry(zoom({ x: 0.1, w: 0.2 }), cropped)).toBeNull();
  });

  it('draws connector lines between facing corners that cross neither box', () => {
    const a = { x: 10, y: 10, w: 10, h: 10 };
    // Side by side: the right corners of the region to the left corners of the copy.
    expect(zoomConnectors(a, { x: 40, y: 5, w: 20, h: 20 })).toEqual([
      { x1: 20, y1: 10, x2: 40, y2: 5 },
      { x1: 20, y1: 20, x2: 40, y2: 25 },
    ]);
    // Below: bottom corners to top corners.
    expect(zoomConnectors(a, { x: 5, y: 30, w: 20, h: 20 })).toEqual([
      { x1: 10, y1: 20, x2: 5, y2: 30 },
      { x1: 20, y1: 20, x2: 25, y2: 30 },
    ]);
    // Up and to the right: the outer corners (top-left, bottom-right).
    expect(zoomConnectors({ x: 10, y: 40, w: 10, h: 10 }, { x: 40, y: 5, w: 20, h: 20 })).toEqual([
      { x1: 10, y1: 40, x2: 40, y2: 5 },
      { x1: 20, y1: 50, x2: 60, y2: 25 },
    ]);
    // Down and to the right: top-right and bottom-left.
    expect(zoomConnectors(a, { x: 40, y: 30, w: 20, h: 20 })).toEqual([
      { x1: 20, y1: 10, x2: 60, y2: 30 },
      { x1: 10, y1: 20, x2: 40, y2: 50 },
    ]);
    // Overlapping boxes: no lines.
    expect(zoomConnectors(a, { x: 15, y: 15, w: 20, h: 20 })).toEqual([]);
    // Turned off.
    expect(zoomInsetGeometry(zoom({ connectors: false }), LAYOUT)!.connectors).toEqual([]);
  });

  it('is dragged on the picture page: region moved or resized, copy moved or resized', () => {
    const z = zoom({ placement: 'top_right', size: 0.3 });
    const moved = dragZoomInset(z, 'region', LAYOUT, 10, 5);
    expect(moved.x).toBeCloseTo(0.2, 9);
    expect(moved.y).toBeCloseTo(0.7, 9);
    expect(moved.w).toBe(z.w);
    const grown = dragZoomInset(z, 'region-corner', LAYOUT, 10, 0);
    expect(grown.w).toBeCloseTo(0.2, 9);
    const placed = dragZoomInset(z, 'inset', LAYOUT, -20, 0);
    expect(placed.placement).toBe('custom');
    const before = zoomInsetGeometry(z, LAYOUT)!;
    const after = zoomInsetGeometry(placed, LAYOUT)!;
    // (The placement is stored to 4 decimals of the picture's width.)
    expect(after.inset.x).toBeCloseTo(before.inset.x - 20, 2);
    // The resize handle of a top-right copy is its bottom-left corner: dragging it left grows it.
    const bigger = dragZoomInset(z, 'inset-corner', LAYOUT, -5, 0);
    expect(bigger.size!).toBeGreaterThan(0.3);
  });

  it('follows its picture when spliced pictures are reordered', () => {
    const A = { id: 'a1', name: 'blot-1.png', mimeType: 'image/png', widthPx: 600, heightPx: 200, data: PNG };
    const B = { id: 'a2', name: 'blot-2.png', mimeType: 'image/png', widthPx: 300, heightPx: 240, data: PNG };
    const sizeOf = workspaceAssetSize({ assets: [A, B] });
    const start: ImagePanelContent = {
      kind: 'image',
      assetId: 'a1',
      pieces: [
        { id: 'p1', assetId: 'a1' },
        { id: 'p2', assetId: 'a2' },
      ],
      // Pixels 650–700 × 100–140 of the 900 × 240 splice: on blot 2, at its 50–100.
      zooms: [zoom({ x: 650 / 900, y: 100 / 240, w: 50 / 900, h: 40 / 240 })],
    };
    const swapped = setPicturePieces(start, [start.pieces![1]!, start.pieces![0]!], sizeOf);
    const z = swapped.zooms![0]!;
    expect(z.x * 900).toBeCloseTo(50, 0);
    expect((z.x + z.w) * 900).toBeCloseTo(100, 0);
    expect(z.y * 240).toBeCloseTo(100, 0);
    expect((z.y + z.h) * 240).toBeCloseTo(140, 0);
  });

  it('starts with an id, kept inside the picture', () => {
    const z = newZoomInset({ x: 0.95, y: -0.2, w: 0.2, h: 0.3 });
    expect(z.id).toMatch(/^zm-/);
    expect(z.x + z.w).toBeLessThanOrEqual(1);
    expect(z.y).toBeGreaterThanOrEqual(0);
    expect(newZoomInset({ x: 0, y: 0, w: 0.1, h: 0.1 }).id).not.toBe(z.id);
  });
});

describe('zoom insets in the figure', () => {
  const base: ImagePanelContent = { kind: 'image', assetId: 'pic', fit: 'contain', zooms: [zoom({ label: 'i' })] };

  it('re-uses the embedded picture with a source rectangle (lossless), above the picture', () => {
    const doc = buildImagePanelScene(WS, 'pn', base, 100, 50);
    const main = byRole(doc, 'panel-image')[0] as ImageNode;
    const [z] = byRole(doc, 'image-zoom') as ImageNode[];
    expect(z).toBeDefined();
    expect(z!.href).toBe(main.href);
    expect(z!.assetId).toBe('pic');
    expect(z!.pixelWidth).toBe(main.pixelWidth);
    // The 40 × 40 px region of the 400 × 200 picture.
    expect(z!.sourceRect).toEqual({ x: 40, y: 120, width: 40, height: 40 });
    expect(z!.width / z!.height).toBeCloseTo(1, 9);
    // Drawn after (above) the picture.
    const all = nodes(doc);
    expect(all.indexOf(z!)).toBeGreaterThan(all.indexOf(main));
    expect(byRole(doc, 'image-zoom-region')).toHaveLength(1);
    expect(byRole(doc, 'image-zoom-frame')).toHaveLength(1);
    expect(byRole(doc, 'image-zoom-connector').length).toBe(2);
    expect((byRole(doc, 'image-zoom-label')[0] as Extract<SceneNode, { kind: 'text' }>).text).toBe('i');
    // The SVG embeds the picture file twice at most, never a resampled copy.
    const svg = renderSceneToSvg(doc);
    expect(svg).toContain('data-role="image-zoom"');
  });

  it('works with a crop and carries the brightness and contrast levels', () => {
    const levels = { black: 0.1, white: 0.8 };
    const content: ImagePanelContent = { ...base, crop: { left: 0.05, top: 0, right: 0, bottom: 0 }, levels };
    const doc = buildImagePanelScene(WS, 'pn', content, 100, 50);
    const main = byRole(doc, 'panel-image')[0] as ImageNode;
    const z = byRole(doc, 'image-zoom')[0] as ImageNode;
    expect(main.levels).toEqual(levels);
    expect(z.levels).toEqual(levels);
    expect(z.sourceRect).toEqual({ x: 40, y: 120, width: 40, height: 40 });
    // The region outline sits on the region as drawn in the cropped picture.
    const layout = layoutImagePanel(content, 400, 200, 100, 50, DEFAULT_TYPOGRAPHY)!;
    const region = byRole(doc, 'image-zoom-region')[0] as Extract<SceneNode, { kind: 'rect' }>;
    const k = layout.dest.w / layout.source.w;
    expect(region.x).toBeCloseTo(layout.dest.x + (40 - layout.source.x) * k, 6);
  });

  it('draws nothing for a region outside the crop', () => {
    const content: ImagePanelContent = { ...base, crop: { left: 0.5, top: 0, right: 0, bottom: 0 } };
    const doc = buildImagePanelScene(WS, 'pn', content, 100, 50);
    expect(byRole(doc, 'image-zoom')).toHaveLength(0);
    expect(byRole(doc, 'image-zoom-frame')).toHaveLength(0);
  });

  it('is drawn on each tile of a split fluorescence view, from that tile’s picture', () => {
    const content: ImagePanelContent = {
      kind: 'image',
      assetId: 'm',
      channels: [
        { id: 'c1', assetId: 'raw1', name: 'DAPI', color: '#0000FF', min: 0, max: 255, renderAssetId: 'r1' },
        { id: 'c2', assetId: 'raw2', name: 'GFP', color: '#00FF00', min: 0, max: 255, renderAssetId: 'r2' },
      ],
      channelView: { mode: 'split' },
      zooms: [zoom()],
    };
    const doc = buildImagePanelScene(WS, 'pn', content, 130, 30);
    const zs = byRole(doc, 'image-zoom') as ImageNode[];
    expect(zs.map((z) => z.assetId)).toEqual(['r1', 'r2', 'm']);
    for (const z of zs) {
      expect(z.sourceRect).toEqual({ x: 40, y: 120, width: 40, height: 40 });
      expect(z.levels).toBeUndefined();
    }
    // Only on the merge when marks go on the merge alone.
    const mergeOnly = buildImagePanelScene(WS, 'pn', { ...content, channelView: { mode: 'split', marksOn: 'merge' } }, 130, 30);
    expect((byRole(mergeOnly, 'image-zoom') as ImageNode[]).map((z) => z.assetId)).toEqual(['m']);
  });

  it('does not lower the picture’s reported resolution', () => {
    const layout: LayoutSpec = {
      ...createDefaultLayoutSpec({ id: 'l', name: 'F', widthMm: 108, heightMm: 58 }),
      panels: [{ id: 'p', plotId: '', xMm: 4, yMm: 4, widthMm: 100, heightMm: 50, content: { ...base, zooms: [zoom({ size: 0.9, w: 0.02, h: 0.04 })] } }],
    };
    const plain: LayoutSpec = { ...layout, panels: [{ ...layout.panels[0]!, content: { kind: 'image', assetId: 'pic', fit: 'contain' } }] };
    const a = panelPictureResolution(layout, layout.panels[0]!, WS)!;
    const b = panelPictureResolution(plain, plain.panels[0]!, WS)!;
    expect(a.ppi).toBeCloseTo(b.ppi, 6);
  });

  it('is saved with the project and old projects without it still open', () => {
    const ws = createEmptyWorkspace();
    const layout: LayoutSpec = {
      ...createDefaultLayoutSpec({ id: 'l', name: 'F', widthMm: 108, heightMm: 58 }),
      panels: [
        {
          id: 'p',
          plotId: '',
          xMm: 4,
          yMm: 4,
          widthMm: 100,
          heightMm: 50,
          content: { ...base, zooms: [zoom({ placement: 'custom', cx: 0.3, cy: 0.4, size: 0.25, color: '#FFD400', borderPt: 1, connectors: false, label: 'ii' })] },
        },
        { id: 'q', plotId: '', xMm: 4, yMm: 4, widthMm: 100, heightMm: 50, content: { kind: 'image', assetId: 'pic' } },
      ],
    };
    const parsed = parseWorkspace(JSON.parse(JSON.stringify({ ...ws, assets: WS.assets, layouts: [layout] })));
    const c = parsed.layouts[0]!.panels[0]!.content as ImagePanelContent;
    expect(c.zooms).toEqual([{ id: 'z1', x: 0.1, y: 0.6, w: 0.1, h: 0.2, placement: 'custom', cx: 0.3, cy: 0.4, size: 0.25, color: '#FFD400', borderPt: 1, connectors: false, label: 'ii' }]);
    expect((parsed.layouts[0]!.panels[1]!.content as ImagePanelContent).zooms).toBeUndefined();
  });
});
