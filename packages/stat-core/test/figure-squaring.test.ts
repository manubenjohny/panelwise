import { describe, expect, it } from 'vitest';
import {
  DEFAULT_TYPOGRAPHY,
  buildImagePanelScene,
  createDefaultLayoutSpec,
  dragImageAnnotation,
  figurePanelContentRect,
  figureTypography,
  imageAnnotationHandles,
  imageArrowGeometry,
  layoutImagePanel,
  panelPictureShape,
  respaceAfterPictureChange,
  squareUpLayout,
  type ImageAnnotation,
  type LayoutPanel,
  type LayoutSpec,
  type SceneNode,
} from '../src/index.js';

const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAIAAAB7QOjdAAAAEElEQVR4nGP4z8DwnwEIAA/2Af9Ii+gzAAAAAElFTkSuQmCC';
// A 600×200 blot strip and a 400×400 micrograph.
const WS = {
  assets: [
    { id: 'blot', name: 'blot.png', mimeType: 'image/png', widthPx: 600, heightPx: 200, data: PNG },
    { id: 'cell', name: 'cell.png', mimeType: 'image/png', widthPx: 400, heightPx: 400, data: PNG },
  ],
};

const graph = (id: string, x: number, y: number, w: number, h: number): LayoutPanel => ({ id, plotId: `plot-${id}`, xMm: x, yMm: y, widthMm: w, heightMm: h });
const picture = (id: string, assetId: string, x: number, y: number, w: number, h: number, extra: object = {}): LayoutPanel => ({
  id,
  plotId: '',
  xMm: x,
  yMm: y,
  widthMm: w,
  heightMm: h,
  content: { kind: 'image', assetId, ...extra },
});

function figure(panels: LayoutPanel[], patch: Partial<LayoutSpec> = {}): LayoutSpec {
  return { ...createDefaultLayoutSpec({ id: 'L', name: 'Figure 1', widthMm: 174, heightMm: 150 }), panels, ...patch };
}

const byId = (l: LayoutSpec, id: string) => l.panels.find((p) => p.id === id)!;
const right = (p: LayoutPanel) => p.xMm + p.widthMm;
const bottom = (p: LayoutPanel) => p.yMm + p.heightMm;

/** How much white space the picture leaves in its panel (mm, width and height). */
function slack(l: LayoutSpec, id: string): { w: number; h: number } {
  const p = byId(l, id);
  const c = p.content as Extract<NonNullable<LayoutPanel['content']>, { kind: 'image' }>;
  const a = WS.assets.find((x) => x.id === c.assetId)!;
  const rect = figurePanelContentRect(l, p);
  const geo = layoutImagePanel(c, a.widthPx, a.heightPx, rect.w, rect.h, figureTypography(l))!;
  return { w: rect.w - geo.margins.left - geo.margins.right - geo.dest.w, h: rect.h - geo.margins.top - geo.margins.bottom - geo.dest.h };
}

describe('squaring up a figure', () => {
  it('makes a picture and a graph side by side one height and the full width, with no white space by the picture', () => {
    const l = figure([picture('p', 'cell', 4, 4, 80, 50), graph('g', 88, 4, 60, 50)]);
    const out = squareUpLayout(l, WS)!;
    const p = byId(out, 'p');
    const g = byId(out, 'g');
    expect(p.yMm).toBe(4);
    expect(g.yMm).toBe(4);
    expect(p.heightMm).toBeCloseTo(g.heightMm, 1);
    expect(p.xMm).toBe(4);
    expect(g.xMm).toBeCloseTo(right(p) + 4, 1);
    expect(right(g)).toBeCloseTo(170, 1);
    expect(Math.abs(slack(out, 'p').w)).toBeLessThan(0.1);
    expect(Math.abs(slack(out, 'p').h)).toBeLessThan(0.1);
    expect(out.heightMm).toBeCloseTo(bottom(p) + 4, 0);
  });

  it('stacks rows with even gaps, keeps a row of graphs at its height and justifies a row of pictures', () => {
    const l = figure([
      graph('a', 4, 4, 60, 45),
      graph('b', 70, 4, 50, 45),
      picture('c', 'blot', 4, 60, 80, 40),
      picture('d', 'cell', 90, 60, 40, 40),
    ]);
    const out = squareUpLayout(l, WS)!;
    const [a, b, c, d] = ['a', 'b', 'c', 'd'].map((id) => byId(out, id));
    // Graph row: full width, same height as before, widths in proportion.
    expect(a.heightMm).toBeCloseTo(45, 1);
    expect(right(b)).toBeCloseTo(170, 1);
    expect(a.widthMm / b.widthMm).toBeCloseTo(60 / 50, 1);
    // Picture row: one height, full width, starts one gap below.
    expect(c.yMm).toBeCloseTo(bottom(a) + 4, 1);
    expect(c.heightMm).toBeCloseTo(d.heightMm, 1);
    expect(right(d)).toBeCloseTo(170, 1);
    for (const id of ['c', 'd']) {
      expect(Math.abs(slack(out, id).w)).toBeLessThan(0.1);
      expect(Math.abs(slack(out, id).h)).toBeLessThan(0.1);
    }
    expect(out.heightMm).toBeCloseTo(bottom(c) + 4, 0);
  });

  it('handles a tall panel beside two stacked ones', () => {
    const l = figure([picture('big', 'cell', 4, 4, 80, 80), graph('t', 88, 4, 82, 38), graph('u', 88, 46, 82, 38)]);
    const out = squareUpLayout(l, WS, { requireGrid: true })!;
    const [big, t, u] = ['big', 't', 'u'].map((id) => byId(out, id));
    expect(t.xMm).toBeCloseTo(right(big) + 4, 1);
    expect(u.yMm).toBeCloseTo(bottom(t) + 4, 1);
    expect(bottom(u)).toBeCloseTo(bottom(big), 1);
    expect(right(t)).toBeCloseTo(170, 1);
    expect(Math.abs(slack(out, 'big').h)).toBeLessThan(0.1);
  });

  it('moves a text panel with the picture it sits on, and clears the layout grid', () => {
    const l = figure(
      [
        graph('g', 4, 4, 80, 50),
        picture('p', 'blot', 4, 60, 120, 60),
        { id: 'txt', plotId: '', xMm: 10, yMm: 70, widthMm: 20, heightMm: 5, content: { kind: 'text', text: 'Note' } },
      ],
      { template: { id: 'grid-2x1', cols: [1], rows: [1, 1], cells: [] } },
    );
    const out = squareUpLayout(l, WS)!;
    const p = byId(out, 'p');
    const txt = byId(out, 'txt');
    expect(out.template).toBeUndefined();
    expect(txt.xMm).toBeGreaterThanOrEqual(p.xMm);
    expect(txt.yMm).toBeGreaterThanOrEqual(p.yMm);
    expect(bottom(txt)).toBeLessThanOrEqual(bottom(p));
  });

  it('gives up on overlapping panels when asked for clean rows and columns', () => {
    const l = figure([graph('a', 4, 4, 60, 60), graph('b', 30, 30, 60, 60)]);
    expect(squareUpLayout(l, WS, { requireGrid: true })).toBeNull();
    expect(squareUpLayout(l, WS)).not.toBeNull();
  });

  it('does not blow up a photo or graph alone in its row; it keeps its size at the left', () => {
    const l = figure([graph('a', 4, 4, 81, 50), graph('b', 89, 4, 81, 50), picture('c', 'cell', 30, 60, 60, 60), graph('d', 40, 126, 70, 40)]);
    const out = squareUpLayout(l, WS)!;
    const [c, d] = ['c', 'd'].map((id) => byId(out, id));
    expect(c.xMm).toBe(4);
    expect(c.heightMm).toBeCloseTo(60, 1);
    expect(Math.abs(slack(out, 'c').w)).toBeLessThan(0.1);
    expect(c.widthMm).toBeLessThan(80);
    expect(d.xMm).toBe(4);
    expect(d.widthMm).toBeCloseTo(70, 1);
    expect(d.yMm).toBeCloseTo(bottom(c) + 4, 1);
  });

  it('leaves an already square figure alone', () => {
    const once = squareUpLayout(figure([picture('p', 'cell', 4, 4, 80, 50), graph('g', 88, 4, 60, 50)]), WS)!;
    expect(squareUpLayout(once, WS)).toBe(once);
  });
});

describe('re-spacing after a picture changes', () => {
  const start = () => squareUpLayout(figure([picture('p', 'blot', 4, 4, 100, 40), graph('g', 108, 4, 62, 40)]), WS)!;

  const withCrop = (l: LayoutSpec, crop: object | undefined): LayoutSpec => ({
    ...l,
    panels: l.panels.map((p) => (p.id === 'p' && p.content?.kind === 'image' ? { ...p, content: { ...p.content, crop: crop as never } } : p)),
  });
  /** How large the picture is drawn (mm per pixel). */
  const drawnAt = (l: LayoutSpec) => {
    const p = byId(l, 'p');
    const c = p.content as Extract<NonNullable<LayoutPanel['content']>, { kind: 'image' }>;
    const a = WS.assets.find((x) => x.id === c.assetId)!;
    const rect = figurePanelContentRect(l, p);
    return layoutImagePanel(c, a.widthPx, a.heightPx, rect.w, rect.h, figureTypography(l))!.dest.w / (a.widthPx * (1 - (c.crop?.left ?? 0) - (c.crop?.right ?? 0)));
  };

  it('a crop keeps the picture as large as it was: its panel shrinks and the others only move', () => {
    const before = start();
    const [p0, g0] = ['p', 'g'].map((id) => byId(before, id));
    const out = respaceAfterPictureChange(before, withCrop(before, { left: 0, top: 0, right: 0.5, bottom: 0 }), 'p', WS);
    const [p, g] = ['p', 'g'].map((id) => byId(out, id));
    expect(drawnAt(out)).toBeCloseTo(drawnAt(before), 4);
    expect(p.widthMm).toBeCloseTo(p0.widthMm / 2, 1);
    expect(p.heightMm).toBeCloseTo(p0.heightMm, 1);
    expect([g.widthMm, g.heightMm, g.yMm]).toEqual([g0.widthMm, g0.heightMm, g0.yMm]);
    // Beside it, the graph closes up with the gap it had.
    expect(g.xMm - right(p)).toBeCloseTo(g0.xMm - right(p0), 1);
    // Taking the crop off puts everything back.
    const back = respaceAfterPictureChange(out, withCrop(out, undefined), 'p', WS);
    for (const id of ['p', 'g']) {
      expect(byId(back, id).xMm).toBeCloseTo(byId(before, id).xMm, 1);
      expect(byId(back, id).widthMm).toBeCloseTo(byId(before, id).widthMm, 1);
      expect(byId(back, id).heightMm).toBeCloseTo(byId(before, id).heightMm, 1);
    }
  });

  it('a crop that makes the row shorter moves the rows below up, at their size', () => {
    const before = squareUpLayout(figure([picture('p', 'cell', 4, 4, 100, 100), graph('g', 4, 110, 100, 40), graph('h', 110, 110, 60, 40)]), WS)!;
    const out = respaceAfterPictureChange(before, withCrop(before, { left: 0, top: 0.2, right: 0, bottom: 0.2 }), 'p', WS);
    expect(drawnAt(out)).toBeCloseTo(drawnAt(before), 4);
    const up = byId(before, 'p').heightMm - byId(out, 'p').heightMm;
    expect(up).toBeGreaterThan(10);
    for (const id of ['g', 'h']) {
      expect(byId(out, id).yMm).toBeCloseTo(byId(before, id).yMm - up, 1);
      expect([byId(out, id).xMm, byId(out, id).widthMm, byId(out, id).heightMm]).toEqual([byId(before, id).xMm, byId(before, id).widthMm, byId(before, id).heightMm]);
    }
  });

  it('text on a cropped picture stays on the same part of it', () => {
    const base = start();
    const p0 = byId(base, 'p');
    const note: LayoutPanel = { id: 'n', plotId: '', xMm: p0.xMm + 0.75 * p0.widthMm - 3, yMm: p0.yMm + 15, widthMm: 6, heightMm: 4, content: { kind: 'text', text: 'x' } };
    const before = { ...base, panels: [...base.panels, note] };
    const out = respaceAfterPictureChange(before, withCrop(before, { left: 0.5, top: 0, right: 0, bottom: 0 }), 'p', WS);
    const [p, n] = ['p', 'n'].map((id) => byId(out, id));
    expect((n.xMm + n.widthMm / 2 - p.xMm) / p.widthMm).toBeCloseTo(0.5, 1);
  });

  it('a crop does the same when rows are not evened out', () => {
    const before = { ...start(), keepBoxy: false };
    const cropped = {
      ...before,
      panels: before.panels.map((p) => (p.id === 'p' && p.content?.kind === 'image' ? { ...p, content: { ...p.content, crop: { left: 0, top: 0, right: 0.5, bottom: 0 } } } : p)),
    };
    const out = respaceAfterPictureChange(before, cropped, 'p', WS);
    expect(drawnAt(out)).toBeCloseTo(drawnAt(before), 4);
    expect(byId(out, 'g').widthMm).toBe(byId(before, 'g').widthMm);
    expect(byId(out, 'g').heightMm).toBe(byId(before, 'g').heightMm);
  });

  it('counts the room labels need: adding lane labels makes the panel taller', () => {
    const before = start();
    const shape0 = panelPictureShape(before, byId(before, 'p'), WS)!;
    const lanes: ImageAnnotation = { kind: 'lanes', id: 'ln', laneCount: 2, firstU: 0.25, lastU: 0.75, rows: [{ labels: ['WT', 'KO'] }] };
    const labelled = {
      ...before,
      panels: before.panels.map((p) => (p.id === 'p' && p.content?.kind === 'image' ? { ...p, content: { ...p.content, annotations: [lanes] } } : p)),
    };
    expect(panelPictureShape(labelled, byId(labelled, 'p'), WS)!.c).toBeGreaterThan(shape0.c);
    const out = respaceAfterPictureChange(before, labelled, 'p', WS);
    expect(Math.abs(slack(out, 'p').h)).toBeLessThan(0.1);
  });

  it('leaves a layout grid that still has empty cells alone', () => {
    const base = start();
    const before = { ...base, template: { id: 'grid-2x2', cols: [1, 1], rows: [1, 1], cells: [{ col: 0, row: 0, colSpan: 1, rowSpan: 1, panelId: 'p' }, { col: 1, row: 0, colSpan: 1, rowSpan: 1, panelId: null }] } };
    const cropped = {
      ...before,
      panels: before.panels.map((p) => (p.id === 'p' && p.content?.kind === 'image' ? { ...p, content: { ...p.content, crop: { left: 0, top: 0, right: 0.5, bottom: 0 } } } : p)),
    };
    expect(respaceAfterPictureChange(before, cropped, 'p', WS)).toBe(cropped);
  });

  it('does nothing when the shape did not change (e.g. an arrow was added)', () => {
    const before = start();
    const arrow: ImageAnnotation = { kind: 'arrow', id: 'ar', u: 0.5, v: 0.5, angleDeg: 180 };
    const after = {
      ...before,
      panels: before.panels.map((p) => (p.id === 'p' && p.content?.kind === 'image' ? { ...p, content: { ...p.content, annotations: [arrow] } } : p)),
    };
    expect(respaceAfterPictureChange(before, after, 'p', WS)).toBe(after);
  });
});

describe('lines and arrow tails on pictures', () => {
  const geo = layoutImagePanel({}, 600, 200, 60, 20, DEFAULT_TYPOGRAPHY)!;

  it('draws a line clipped to the picture, with knobs on its ends', () => {
    const line: ImageAnnotation = { kind: 'line', id: 'li', u0: 0.1, v0: 0.5, u1: 1.4, v1: 0.5, dashed: true };
    const doc = buildImagePanelScene(WS, 'P', { kind: 'image', assetId: 'blot', annotations: [line] }, 60, 20);
    const lines = doc.layers.flatMap((l) => l.nodes).filter((n: SceneNode) => n.dataAttr?.role === 'image-line') as Array<Extract<SceneNode, { kind: 'line' }>>;
    expect(lines).toHaveLength(1);
    expect(lines[0].x1).toBeCloseTo(6, 1);
    expect(lines[0].x2).toBeCloseTo(60, 1);
    expect(lines[0].strokeDasharray).toBeTruthy();
    const handles = imageAnnotationHandles({ annotations: [line] }, geo, DEFAULT_TYPOGRAPHY);
    expect(handles.map((h) => h.part).sort()).toEqual(['end0', 'move']);
    expect(handles.find((h) => h.part === 'move')!.segment).toBeTruthy();
  });

  it('drags a line end and moves the whole line on the picture', () => {
    const line: ImageAnnotation = { kind: 'line', id: 'li', u0: 0.2, v0: 0.2, u1: 0.4, v1: 0.2 };
    const end = dragImageAnnotation(line, 'end1', geo, 6, 5) as Extract<ImageAnnotation, { kind: 'line' }>;
    expect(end.u1).toBeCloseTo(0.5, 3);
    expect(end.v1).toBeCloseTo(0.45, 3);
    expect(end.u0).toBe(0.2);
    const moved = dragImageAnnotation(line, 'move', geo, 100, 0) as Extract<ImageAnnotation, { kind: 'line' }>;
    expect(moved.u1).toBeCloseTo(1, 5);
    expect(moved.u1 - moved.u0).toBeCloseTo(0.2, 5);
  });

  it('swinging an arrow tail changes its direction and length, snapping to 45°', () => {
    const arrow: ImageAnnotation = { kind: 'arrow', id: 'ar', u: 0.5, v: 0.5, angleDeg: 180, lengthMm: 3 };
    const handles = imageAnnotationHandles({ annotations: [arrow] }, geo, DEFAULT_TYPOGRAPHY);
    expect(handles.some((h) => h.part === 'tail')).toBe(true);
    // Tail starts 3 mm right of the tip; drag it to 4 mm above the tip.
    const out = dragImageAnnotation(arrow, 'tail', geo, -3.1, -4) as Extract<ImageAnnotation, { kind: 'arrow' }>;
    expect(out.angleDeg).toBe(90);
    expect(out.lengthMm).toBeCloseTo(4, 0);
    const g = imageArrowGeometry(out, geo);
    expect(g.tail.y).toBeLessThan(g.tip.y);
  });
});
