import { describe, expect, it } from 'vitest';
import {
  DEFAULT_TYPOGRAPHY,
  buildImagePanelScene,
  buildLayoutScene,
  createDefaultLayoutSpec,
  createEmptyWorkspace,
  dragImageAnnotation,
  imageAnnotationHandles,
  imageUvToMm,
  layoutImagePanel,
  parseWorkspace,
  renderSceneToSvg,
  type ImageAnnotation,
  type ImagePanelContent,
  type SceneDocument,
  type SceneNode,
} from '../src/index.js';

// 2×1 PNG; the scene trusts widthPx/heightPx, so the asset can claim a 600×200 blot strip.
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAIAAAB7QOjdAAAAEElEQVR4nGP4z8DwnwEIAA/2Af9Ii+gzAAAAAElFTkSuQmCC';
const ASSET = { id: 'a1', name: 'blot.png', mimeType: 'image/png', widthPx: 600, heightPx: 200, data: PNG };
const WS = { assets: [ASSET] };
const typo = DEFAULT_TYPOGRAPHY;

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
const imageNode = (doc: SceneDocument) => nodes(doc).find((n) => n.kind === 'image') as Extract<SceneNode, { kind: 'image' }>;

function content(annotations: ImageAnnotation[], patch: Partial<ImagePanelContent> = {}): ImagePanelContent {
  return { kind: 'image', assetId: 'a1', annotations, ...patch };
}

const lanes: ImageAnnotation = {
  kind: 'lanes',
  id: 'ln',
  laneCount: 4,
  firstU: 0.125,
  lastU: 0.875,
  rows: [
    { labels: ['WT', 'WT', 'KO', 'KO'], merge: true },
    { labels: ['-', '+', '-', '+'], title: 'Drug' },
  ],
};
const markers: ImageAnnotation = {
  kind: 'markers',
  id: 'mk',
  side: 'left',
  unit: 'kDa',
  marks: [
    { v: 0.25, label: '100' },
    { v: 0.75, label: '50' },
  ],
};

describe('image annotations', () => {
  it('keeps room above the picture for lane labels and to its left for size markers', () => {
    const plain = buildImagePanelScene(WS, 'p', content([]), 60, 30, typo);
    const doc = buildImagePanelScene(WS, 'p', content([lanes, markers]), 60, 30, typo);
    const a = imageNode(plain);
    const b = imageNode(doc);
    expect(a.x).toBeCloseTo(0);
    expect(a.y).toBeCloseTo(0);
    expect(b.y).toBeGreaterThan(4); // two rows of 8 pt labels and a gap
    expect(b.x).toBeGreaterThan(3); // tick + "100" + "kDa"
    expect(b.width / b.height).toBeCloseTo(3, 5); // still the picture's own aspect
    // Nothing is drawn outside the panel.
    for (const n of nodes(doc)) {
      if (n.kind === 'text') {
        expect(n.x).toBeGreaterThanOrEqual(0);
        expect(n.y).toBeGreaterThanOrEqual(0);
      }
    }
  });

  it('places lane labels over evenly spaced lanes, merges repeats and draws a minus sign', () => {
    const doc = buildImagePanelScene(WS, 'p', content([lanes]), 60, 30, typo);
    const img = imageNode(doc);
    const labels = byRole(doc, 'image-lane-label') as Array<Extract<SceneNode, { kind: 'text' }>>;
    const names = labels.filter((n) => n.text === 'WT' || n.text === 'KO');
    const signs = labels.filter((n) => n.text === '\u2212' || n.text === '+').sort((a, b) => a.x - b.x);
    expect(names.map((n) => n.text).sort()).toEqual(['KO', 'WT']);
    expect(signs.map((n) => n.text)).toEqual(['\u2212', '+', '\u2212', '+']);
    // The +/− row sits on lane centres 1/8, 3/8, 5/8, 7/8 of the picture width.
    signs.forEach((n, i) => expect(n.x).toBeCloseTo(img.x + img.width * ((2 * i + 1) / 8), 5));
    // Merged "WT" is centred over lanes 1–2, with a line under it; the first row is on top.
    const wt = names.find((n) => n.text === 'WT')!;
    expect(wt.x).toBeCloseTo(img.x + img.width * 0.25, 5);
    expect(wt.y).toBeLessThan(signs[0].y);
    expect(byRole(doc, 'image-lane-group-line')).toHaveLength(2);
    const title = byRole(doc, 'image-lane-row-title')[0] as Extract<SceneNode, { kind: 'text' }>;
    expect(title.text).toBe('Drug');
    expect(title.x).toBeLessThan(img.x);
    expect(title.textAnchor).toBe('end');
  });

  it('size marker ticks stay on their band when the picture is cropped', () => {
    const full = buildImagePanelScene(WS, 'p', content([markers]), 60, 30, typo);
    const cropped = buildImagePanelScene(WS, 'p', content([markers], { crop: { left: 0, right: 0, top: 0.5, bottom: 0 } }), 60, 30, typo);
    const tickY = (doc: SceneDocument) =>
      (byRole(doc, 'image-size-mark') as Array<Extract<SceneNode, { kind: 'line' }>>).map((n) => n.y1);
    const fullImg = imageNode(full);
    expect(tickY(full)).toHaveLength(2);
    expect(tickY(full)[0]).toBeCloseTo(fullImg.y + fullImg.height * 0.25, 5);
    // Cropping the top half hides the 100 kDa mark; the 50 kDa mark follows its pixel row.
    const img = imageNode(cropped);
    const src = img.sourceRect!;
    expect(tickY(cropped)).toHaveLength(1);
    const expected = img.y + ((0.75 * 200 - src.y) / src.height) * img.height;
    expect(tickY(cropped)[0]).toBeCloseTo(expected, 5);
    const unit = byRole(full, 'image-size-mark-unit')[0] as Extract<SceneNode, { kind: 'text' }>;
    expect(unit.text).toBe('kDa');
    expect(unit.y).toBeLessThan(tickY(full)[0]);
  });

  it('draws arrows from their tip, and hides annotations whose spot is cropped away', () => {
    const arrow: ImageAnnotation = { kind: 'arrow', id: 'ar', u: 0.5, v: 0.5, angleDeg: 180, label: 'p-ERK' };
    const star: ImageAnnotation = { kind: 'text', id: 'st', u: 0.1, v: 0.5, text: '*' };
    const doc = buildImagePanelScene(WS, 'p', content([arrow, star]), 60, 30, typo);
    const l = layoutImagePanel(content([arrow, star]), 600, 200, 60, 30, typo)!;
    const head = byRole(doc, 'image-arrow-head')[0] as Extract<SceneNode, { kind: 'polygon' }>;
    const tip = imageUvToMm(l, 0.5, 0.5);
    expect(head.points[0][0]).toBeCloseTo(tip.x, 5);
    expect(head.points[0][1]).toBeCloseTo(tip.y, 5);
    // Pointing left: the shaft and its label are to the right of the tip.
    const shaft = byRole(doc, 'image-arrow')[0] as Extract<SceneNode, { kind: 'line' }>;
    expect(shaft.x1).toBeGreaterThan(tip.x);
    const label = byRole(doc, 'image-arrow-label')[0] as Extract<SceneNode, { kind: 'text' }>;
    expect(label.textAnchor).toBe('start');
    expect(byRole(doc, 'image-text')).toHaveLength(1);
    const cropped = buildImagePanelScene(WS, 'p', content([arrow, star], { crop: { left: 0.3, right: 0, top: 0, bottom: 0 } }), 60, 30, typo);
    expect(byRole(cropped, 'image-text')).toHaveLength(0);
    expect(byRole(cropped, 'image-arrow-head')).toHaveLength(1);
  });

  it('side labels sit in a margin beside the picture', () => {
    const side: ImageAnnotation = { kind: 'text', id: 'sd', u: 1, v: 0.5, text: 'GAPDH', outside: 'right' };
    const doc = buildImagePanelScene(WS, 'p', content([side]), 60, 30, typo);
    const img = imageNode(doc);
    const t = byRole(doc, 'image-text')[0] as Extract<SceneNode, { kind: 'text' }>;
    expect(t.x).toBeGreaterThan(img.x + img.width);
    expect(t.textAnchor).toBe('start');
    expect(img.x + img.width).toBeLessThan(60 - 8); // room kept for "GAPDH"
  });

  it('drags annotations in picture coordinates and keeps them on the picture', () => {
    const star: ImageAnnotation = { kind: 'text', id: 'st', u: 0.5, v: 0.5, text: '*' };
    const l = layoutImagePanel(content([star]), 600, 200, 60, 30, typo)!;
    const mmPerU = l.dest.w;
    const moved = dragImageAnnotation(star, 'move', l, mmPerU * 0.1, 0);
    expect(moved.kind === 'text' && moved.u).toBeCloseTo(0.6, 6);
    const far = dragImageAnnotation(star, 'move', l, 500, 500);
    expect(far.kind === 'text' && far.u).toBeCloseTo(1, 6);
    expect(far.kind === 'text' && far.v).toBeCloseTo(1, 6);
    const lanesMoved = dragImageAnnotation(lanes, 'lane-last', l, -mmPerU * 0.125, 0);
    expect(lanesMoved.kind === 'lanes' && lanesMoved.lastU).toBeCloseTo(0.75, 6);
    const marks = dragImageAnnotation(markers, 'mark-1', l, 0, l.dest.h * 0.1);
    expect(marks.kind === 'markers' && marks.marks[1].v).toBeCloseTo(0.85, 6);
    const handles = imageAnnotationHandles(content([lanes, markers, star]), l, typo);
    expect(handles.map((h) => h.part).sort()).toEqual(['lane-first', 'lane-last', 'mark-0', 'mark-1', 'move']);
  });

  it('survives a save round trip and exports as vector text in SVG', () => {
    const layout = {
      ...createDefaultLayoutSpec({ id: 'L', name: 'Figure 1', journalPreset: 'double', widthMm: 174, heightMm: 60 }),
      panels: [{ id: 'img', plotId: '', xMm: 4, yMm: 4, widthMm: 80, heightMm: 40, content: content([lanes, markers]) }],
    };
    const ws = { ...createEmptyWorkspace({ id: 'ws', name: 'WS' }), layouts: [layout], assets: [ASSET] };
    const parsed = parseWorkspace(ws);
    const c = parsed.layouts[0].panels[0].content as ImagePanelContent;
    expect(c.annotations).toEqual([lanes, markers]);
    const svg = renderSceneToSvg(buildLayoutScene(parsed.layouts[0], parsed));
    expect(svg).toContain('>WT<');
    expect(svg).toContain('>kDa<');
    expect(svg).toContain('>Drug<');
  });
});

describe('cropping a picture on the figure', () => {
  it('drags edges, corners and the whole frame, keeping it on the picture', async () => {
    const { dragPictureCrop, isPictureCropEmpty } = await import('../src/index.js');
    const none = { left: 0, top: 0, right: 0, bottom: 0 };
    expect(dragPictureCrop(none, 'l', 0.2, 0)).toEqual({ left: 0.2, top: 0, right: 0, bottom: 0 });
    expect(dragPictureCrop(none, 'br', -0.1, -0.3)).toEqual({ left: 0, top: 0, right: 0.1, bottom: 0.3 });
    // An edge cannot pass the opposite edge: at least 5 % stays visible.
    const tight = dragPictureCrop({ left: 0.5, top: 0, right: 0, bottom: 0 }, 'r', -0.9, 0);
    expect(tight.right).toBeCloseTo(0.45, 6);
    // Edges cannot be dragged off the picture.
    expect(dragPictureCrop({ left: 0.1, top: 0, right: 0, bottom: 0 }, 'l', -0.5, 0).left).toBe(0);
    // Moving keeps the size and stops at the picture's edge.
    const moved = dragPictureCrop({ left: 0.2, top: 0.2, right: 0.2, bottom: 0.2 }, 'move', 0.5, -0.05);
    expect(moved.left).toBeCloseTo(0.4, 6);
    expect(moved.right).toBeCloseTo(0, 6);
    expect(moved.top).toBeCloseTo(0.15, 6);
    expect(moved.bottom).toBeCloseTo(0.25, 6);
    expect(isPictureCropEmpty(none)).toBe(true);
    expect(isPictureCropEmpty(moved)).toBe(false);
  });
});
