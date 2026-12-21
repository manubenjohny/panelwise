import { describe, expect, it } from 'vitest';
import {
  buildImagePanelScene,
  buildLayoutScene,
  createEmptyWorkspace,
  createDefaultLayoutSpec,
  describePictureResolution,
  figurePanelContentRect,
  maxWidthMmAt,
  panelPictureResolution,
  pictureResolutionsByPanel,
  PRINT_MIN_PPI,
  type ImagePanelContent,
  type LayoutSpec,
} from '../src/index.js';

const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAIAAAB7QOjdAAAAEElEQVR4nGP4z8DwnwEIAA/2Af9Ii+gzAAAAAElFTkSuQmCC';
const asset = (id: string, w: number, h: number) => ({ id, name: `${id}.png`, mimeType: 'image/png', widthPx: w, heightPx: h, data: PNG });
const WS = { assets: [asset('field', 400, 300), asset('big', 4000, 3000), asset('r1', 400, 300), asset('r2', 400, 300), asset('m', 400, 300)] };

function figure(content: ImagePanelContent, widthMm: number, heightMm: number): LayoutSpec {
  return {
    ...createDefaultLayoutSpec({ id: 'l', name: 'F', widthMm: widthMm + 8, heightMm: heightMm + 8 }),
    panels: [{ id: 'p', plotId: '', xMm: 4, yMm: 4, widthMm, heightMm, content }],
  };
}

describe('picture resolution in a figure', () => {
  it('is pixels per inch at the placed size', () => {
    const layout = figure({ kind: 'image', assetId: 'field', fit: 'contain' }, 81, 61);
    const r = panelPictureResolution(layout, layout.panels[0], WS)!;
    const rect = figurePanelContentRect(layout, layout.panels[0]);
    // A 4:3 picture fitted into the content box: its placed width is limited by the box.
    const placedW = Math.min(rect.w, (rect.h * 4) / 3);
    expect(r.ppi).toBeCloseTo(400 / (placedW / 25.4), 1);
    expect(r.ppi).toBeLessThan(PRINT_MIN_PPI);
    expect(r.pixelWidth).toBe(400);
    // At 300 ppi it may be at most 400 / 300 inches wide.
    expect(maxWidthMmAt(r)).toBeCloseTo((400 / 300) * 25.4, 6);
    expect(describePictureResolution(r)).toMatch(/^1\d\d ppi: 400 × 300 px over /);
  });

  it('counts only the cropped part', () => {
    const whole = figure({ kind: 'image', assetId: 'big', fit: 'contain' }, 40, 30);
    const half = figure({ kind: 'image', assetId: 'big', fit: 'contain', crop: { left: 0.25, top: 0.25, right: 0.25, bottom: 0.25 } }, 40, 30);
    const a = panelPictureResolution(whole, whole.panels[0], WS)!;
    const b = panelPictureResolution(half, half.panels[0], WS)!;
    expect(b.pixelWidth).toBe(2000);
    expect(b.ppi).toBeCloseTo(a.ppi / 2, 0);
    expect(a.ppi).toBeGreaterThan(PRINT_MIN_PPI);
  });

  it('reports the lowest tile of a split fluorescence view, per panel', () => {
    const content: ImagePanelContent = {
      kind: 'image',
      assetId: 'm',
      channels: [
        { id: 'c1', assetId: 'field', name: 'DAPI', color: '#0000FF', min: 0, max: 255, renderAssetId: 'r1' },
        { id: 'c2', assetId: 'field', name: 'GFP', color: '#00FF00', min: 0, max: 255, renderAssetId: 'r2' },
      ],
      channelView: { mode: 'split' },
    };
    const doc = buildImagePanelScene(WS, 'panel-a', content, 120, 32);
    const byPanel = pictureResolutionsByPanel(doc, ['panel-a', 'panel']);
    expect([...byPanel.keys()]).toEqual(['panel-a']);
    const r = byPanel.get('panel-a')!;
    // Three tiles side by side, each 400 px across about a third of 120 mm.
    expect(r.ppi).toBeGreaterThan(200);
    expect(r.ppi).toBeLessThan(300);
  });

  it('finds pictures in a whole figure, where each panel\'s node ids are prefixed', () => {
    const layout = figure({ kind: 'image', assetId: 'field', fit: 'contain' }, 81, 61);
    const scene = buildLayoutScene(layout, { ...createEmptyWorkspace('w'), assets: WS.assets } as never);
    const byPanel = pictureResolutionsByPanel(scene, ['p']);
    expect(byPanel.get('p')?.ppi).toBeCloseTo(panelPictureResolution(layout, layout.panels[0], WS)!.ppi, 3);
  });
});
