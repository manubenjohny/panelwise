import { describe, expect, it } from 'vitest';
import {
  buildLayoutScene,
  buildMoleculePanelScene,
  createDefaultLayoutSpec,
  createEmptyWorkspace,
  figurePanelContentRect,
  moleculeBondLengthMm,
  moleculeFormula,
  moleculeNaturalSizeMm,
  moleculeStyle,
  orientedStructure,
  panelInsetBoxes,
  parseWorkspace,
  suggestPanelInsetPlace,
  sizeMoleculePanelsToBondLength,
  type LayoutSpec,
  type MoleculePanelContent,
  type SceneDocument,
  type SceneNode,
} from '../src/index.js';

const S3 = Math.sqrt(3) / 2;

/** Acetic acid, CH3–C(=O)–OH, bonds one unit long (y down). */
const ACETIC: MoleculePanelContent = {
  kind: 'molecule',
  input: 'CC(=O)O',
  format: 'smiles',
  structure: {
    atoms: [
      { el: 'C', x: -S3, y: 0.5, h: 3 },
      { el: 'C', x: 0, y: 0 },
      { el: 'O', x: 0, y: -1 },
      { el: 'O', x: S3, y: 0.5, h: 1 },
    ],
    bonds: [
      { a: 0, b: 1, order: 1 },
      { a: 1, b: 2, order: 2 },
      { a: 1, b: 3, order: 1 },
    ],
  },
};

/** Benzene drawn as a Kekulé hexagon. */
const BENZENE: MoleculePanelContent = {
  kind: 'molecule',
  input: 'c1ccccc1',
  format: 'smiles',
  structure: {
    atoms: Array.from({ length: 6 }, (_, k) => ({
      el: 'C',
      x: Math.cos(((30 + 60 * k) * Math.PI) / 180),
      y: Math.sin(((30 + 60 * k) * Math.PI) / 180),
      h: 1,
    })),
    bonds: Array.from({ length: 6 }, (_, k) => ({ a: k, b: (k + 1) % 6, order: (k % 2 === 0 ? 2 : 1) as 1 | 2 })),
  },
};

function nodes(doc: SceneDocument): SceneNode[] {
  return doc.layers.flatMap((l) => l.nodes);
}
const role = (n: SceneNode) => ('dataAttr' in n ? n.dataAttr?.role : undefined);
const texts = (doc: SceneDocument) => nodes(doc).filter((n): n is Extract<SceneNode, { kind: 'text' }> => n.kind === 'text');
const bondLines = (doc: SceneDocument) =>
  nodes(doc).filter((n): n is Extract<SceneNode, { kind: 'line' }> => n.kind === 'line' && role(n) === 'molecule-bond');

describe('chemical structure drawing', () => {
  it('writes heteroatoms with their hydrogens on the free side, and leaves carbons unlabelled', () => {
    const size = moleculeNaturalSizeMm(ACETIC);
    const doc = buildMoleculePanelScene('p', ACETIC, size.widthMm, size.heightMm);
    const t = texts(doc).filter((n) => role(n) === 'molecule-atom');
    expect(t.map((n) => n.text).sort()).toEqual(['H', 'O', 'O']);
    // The OH oxygen's bond comes from the left, so H goes on its right.
    const oh = t.find((n) => n.id === 'p-atom-3-0')!;
    const h = t.find((n) => n.id === 'p-atom-3-1')!;
    expect(h.text).toBe('H');
    expect(h.x).toBeGreaterThan(oh.x);
    expect(oh.textAnchor).toBe('middle');
    expect(oh.fontSizePt).toBe(8);
    // One line for each single bond, two for C=O (centred: the oxygen is terminal and written).
    const lines = bondLines(doc);
    expect(lines).toHaveLength(4);
    // Bonds stop short of the written atoms (only C–C runs vertex to vertex).
    const L = moleculeBondLengthMm(ACETIC, size.widthMm, size.heightMm);
    const lens = lines.map((l) => Math.hypot(l.x2 - l.x1, l.y2 - l.y1)).sort((a, b) => a - b);
    expect(lens[3]).toBeCloseTo(L, 6);
    expect(lens[2]).toBeLessThan(L * 0.9);
  });

  it('puts the second line of a ring double bond inside the ring', () => {
    const size = moleculeNaturalSizeMm(BENZENE);
    const doc = buildMoleculePanelScene('p', BENZENE, size.widthMm, size.heightMm);
    const lines = bondLines(doc);
    expect(lines).toHaveLength(9);
    const cx = lines.reduce((s, l) => s + l.x1 + l.x2, 0) / (2 * lines.length);
    const cy = lines.reduce((s, l) => s + l.y1 + l.y2, 0) / (2 * lines.length);
    const dist = (l: (typeof lines)[number]) => Math.hypot((l.x1 + l.x2) / 2 - cx, (l.y1 + l.y2) / 2 - cy);
    const ds = lines.map(dist).sort((a, b) => a - b);
    // Three inner lines, clearly nearer the centre than the six ring bonds.
    expect(ds[2]).toBeLessThan(ds[3] * 0.9);
    // Inner lines are shorter (trimmed where they meet the neighbouring bonds).
    const len = (l: (typeof lines)[number]) => Math.hypot(l.x2 - l.x1, l.y2 - l.y1);
    const inner = lines.filter((l) => dist(l) < ds[3] * 0.95);
    const outer = lines.filter((l) => dist(l) >= ds[3] * 0.95);
    expect(Math.max(...inner.map(len))).toBeLessThan(Math.min(...outer.map(len)));
  });

  it('keeps its bond length in a larger panel and shortens it only when the panel is too small', () => {
    const standard = moleculeStyle().bondLength;
    expect(standard).toBeCloseTo(1.44 * 8 * (25.4 / 72), 6); // ACS 14.4 pt at 10 pt, scaled to 8 pt
    const nat = moleculeNaturalSizeMm(ACETIC);
    expect(moleculeBondLengthMm(ACETIC, nat.widthMm, nat.heightMm)).toBeCloseTo(standard, 3);
    expect(moleculeBondLengthMm(ACETIC, nat.widthMm * 3, nat.heightMm * 3)).toBeCloseTo(standard, 6);
    expect(moleculeBondLengthMm(ACETIC, nat.widthMm * 0.6, nat.heightMm * 0.6)).toBeLessThan(standard * 0.7);
    const big = { ...ACETIC, bondLengthMm: 6 };
    const nb = moleculeNaturalSizeMm(big);
    expect(nb.widthMm).toBeGreaterThan(nat.widthMm);
    expect(moleculeBondLengthMm(big, nb.widthMm, nb.heightMm)).toBeCloseTo(6, 3);
  });

  it('turns and flips; a flip swaps wedges and hashes so it stays the same compound', () => {
    const wedged: MoleculePanelContent = {
      ...ACETIC,
      structure: { ...ACETIC.structure, bonds: [{ a: 1, b: 0, order: 1, stereo: 'wedge' }, ...ACETIC.structure.bonds.slice(1)] },
    };
    const flipped = orientedStructure({ ...wedged, flipped: true });
    expect(flipped.bonds[0].stereo).toBe('hash');
    const plain = orientedStructure(wedged);
    expect(flipped.atoms[0].x).toBeCloseTo(-plain.atoms[0].x, 9);
    expect(flipped.atoms[0].y).toBeCloseTo(plain.atoms[0].y, 9);
    const turned = orientedStructure({ ...wedged, rotateDeg: 90 });
    // Clockwise on screen: (x, y) → (−y, x).
    expect(turned.atoms[2].x).toBeCloseTo(-plain.atoms[2].y, 9);
    expect(turned.atoms[2].y).toBeCloseTo(plain.atoms[2].x, 9);
    const doc = buildMoleculePanelScene('p', wedged, 30, 20);
    expect(nodes(doc).some((n) => n.kind === 'polygon' && role(n) === 'molecule-wedge')).toBe(true);
    const hashed = buildMoleculePanelScene('p', { ...wedged, flipped: true }, 30, 20);
    expect(nodes(hashed).filter((n) => role(n) === 'molecule-hash').length).toBeGreaterThanOrEqual(3);
  });

  it('writes charges, isotopes and the name under the structure', () => {
    const ammonium: MoleculePanelContent = {
      kind: 'molecule',
      input: '[15NH4+]',
      format: 'smiles',
      structure: { atoms: [{ el: 'N', x: 0, y: 0, h: 4, charge: 1, isotope: 15 }], bonds: [] },
      caption: '1',
      captionBold: true,
    };
    const size = moleculeNaturalSizeMm(ammonium);
    const doc = buildMoleculePanelScene('p', ammonium, size.widthMm, size.heightMm);
    const t = texts(doc);
    expect(t.map((n) => n.text)).toEqual(expect.arrayContaining(['15', 'N', 'H', '4', '+', '1']));
    const n = t.find((x) => x.text === 'N')!;
    const sub = t.find((x) => x.text === '4')!;
    const sup = t.find((x) => x.text === '+')!;
    expect(sub.y).toBeGreaterThan(n.y); // subscript below the baseline
    expect(sup.y).toBeLessThan(n.y); // charge above it
    expect(sub.fontSizePt).toBeLessThan(8);
    const cap = t.find((x) => role(x) === 'molecule-caption')!;
    expect(cap.fontWeight).toBe('bold');
    expect(cap.y).toBeGreaterThan(n.y);
    expect(moleculeFormula(ammonium.structure)).toBe('H4N+');
  });

  it('gives a Hill formula', () => {
    expect(moleculeFormula(ACETIC.structure)).toBe('C2H4O2');
    expect(moleculeFormula(BENZENE.structure)).toBe('C6H6');
    expect(
      moleculeFormula({
        atoms: [
          { el: 'Cl', x: 0, y: 0 },
          { el: 'Na', x: 1, y: 0, charge: 1 },
          { el: 'O', x: 2, y: 0, h: 1, charge: -1 },
        ],
        bonds: [],
      }),
    ).toBe('ClHNaO'); // no carbon: every element in alphabetical order
  });
});

describe('structures in a figure', () => {
  function figure(panels: LayoutSpec['panels']): LayoutSpec {
    return { ...createDefaultLayoutSpec({ id: 'l', name: 'F', widthMm: 174, heightMm: 80 }), panels };
  }

  it('is drawn in the figure, saved with the project, and listed with its letter', () => {
    const layout = figure([{ id: 'm', plotId: '', xMm: 4, yMm: 4, widthMm: 40, heightMm: 30, content: { ...ACETIC, caption: 'acetic acid' } }]);
    const ws = { ...createEmptyWorkspace({ id: 'w', name: 'W', now: '2026-01-01T00:00:00.000Z' }), layouts: [layout] };
    const parsed = parseWorkspace(ws);
    expect(parsed.layouts[0].panels[0].content).toEqual(layout.panels[0].content);
    const scene = buildLayoutScene(layout, ws as never);
    const all = scene.layers.flatMap((l) => l.nodes);
    const flat = (ns: SceneNode[]): SceneNode[] => ns.flatMap((n) => (n.kind === 'group' ? flat(n.children) : [n]));
    const drawn = flat(all);
    expect(drawn.some((n) => n.kind === 'text' && n.text === 'acetic acid')).toBe(true);
    expect(drawn.some((n) => n.kind === 'text' && n.text === 'a')).toBe(true); // panel letter
  });

  it('draws every structure at one bond length on request, sizing each panel to it', () => {
    const layout = figure([
      { id: 'a', plotId: '', xMm: 4, yMm: 4, widthMm: 60, heightMm: 40, content: ACETIC },
      { id: 'b', plotId: '', xMm: 70, yMm: 4, widthMm: 10, heightMm: 10, content: BENZENE },
    ]);
    const out = sizeMoleculePanelsToBondLength(layout, ['a', 'b'], 5);
    for (const p of out.panels) {
      expect(p.content?.kind).toBe('molecule');
      const c = p.content as MoleculePanelContent;
      expect(c.bondLengthMm).toBe(5);
      const r = figurePanelContentRect(out, p);
      expect(moleculeBondLengthMm(c, r.w, r.h)).toBeCloseTo(5, 2);
      expect(r.w).toBeCloseTo(moleculeNaturalSizeMm(c, undefined).widthMm, 0);
      expect(p.xMm).toBe(layout.panels.find((q) => q.id === p.id)!.xMm);
    }
    // Back to the standard length: the field is dropped again.
    const std = sizeMoleculePanelsToBondLength(out, ['a'], moleculeStyle().bondLength);
    expect((std.panels[0].content as MoleculePanelContent).bondLengthMm).toBeUndefined();
  });
});

describe('structures placed on another panel', () => {
  const flat = (ns: SceneNode[]): SceneNode[] => ns.flatMap((n) => (n.kind === 'group' ? flat(n.children) : [n]));
  function figureWithInset(xMm: number, background = false): LayoutSpec {
    return {
      ...createDefaultLayoutSpec({ id: 'l', name: 'F', widthMm: 174, heightMm: 80 }),
      panels: [
        {
          id: 'host',
          plotId: '',
          xMm,
          yMm: 4,
          widthMm: 70,
          heightMm: 50,
          content: { kind: 'text', text: '' },
          insets: [{ id: 's1', content: { ...ACETIC, caption: 'acetic acid' }, cx: 0.75, cy: 0.25, background }],
        },
      ],
    };
  }

  it('sits where it was put at its own bond length, and moves with its panel', () => {
    const layout = figureWithInset(4);
    const [box] = panelInsetBoxes(layout, layout.panels[0]);
    const nat = moleculeNaturalSizeMm(ACETIC);
    const capNat = moleculeNaturalSizeMm({ ...ACETIC, caption: 'acetic acid' });
    expect(box.w).toBeCloseTo(capNat.widthMm, 5);
    expect(box.h).toBeGreaterThan(nat.heightMm); // room for the name
    const r = figurePanelContentRect(layout, layout.panels[0]);
    expect(box.x + box.w / 2).toBeCloseTo(r.x + 0.75 * r.w, 5);
    expect(box.y + box.h / 2).toBeCloseTo(r.y + 0.25 * r.h, 5);
    const moved = figureWithInset(64);
    const [box2] = panelInsetBoxes(moved, moved.panels[0]);
    expect(box2.x - box.x).toBeCloseTo(60, 5);
    expect(box2.y).toBeCloseTo(box.y, 5);
  });

  it('goes where it covers least of the plotted data, top right when that is free', () => {
    const layout = figureWithInset(4);
    const host = { ...layout.panels[0], insets: undefined };
    const plotBox = { x: 14, y: 8, width: 56, height: 40 };
    const docWith = (children: SceneNode[]): SceneDocument => ({
      widthMm: 174,
      heightMm: 80,
      layers: [{ id: 'data-points', nodes: [{ kind: 'group', translateX: 0, translateY: 0, dataAttr: { panelId: 'host' }, children }] }],
      metadata: { panels: [{ panelId: 'host', label: 'a', xMm: 4, yMm: 4, widthMm: 70, heightMm: 50, plotBoxMm: plotBox }] },
    });
    const r = figurePanelContentRect(layout, host);
    const nat = moleculeNaturalSizeMm(ACETIC);
    const centre = (p: { cx: number; cy: number }) => ({ x: r.x + p.cx * r.w, y: r.y + p.cy * r.h });
    // Nothing plotted: the top-right corner of the plot area.
    const free = centre(suggestPanelInsetPlace(docWith([]), layout, host, ACETIC));
    expect(free.x + nat.widthMm / 2).toBeGreaterThan(plotBox.x + plotBox.width - 2);
    expect(free.y - nat.heightMm / 2).toBeLessThan(plotBox.y + 2);
    // A rising curve fills the top right: it goes where it covers none of the points.
    const rising: SceneNode[] = Array.from({ length: 12 }, (_, i) => ({ kind: 'circle', cx: 40 + i * 2.5, cy: 46 - i * 3.4, r: 1, fill: '#000' }) as SceneNode);
    rising.push({ kind: 'polyline', points: [[14, 47], [40, 46], [70, 8]], stroke: '#000', strokeWidth: 0.25 } as SceneNode);
    const placed = centre(suggestPanelInsetPlace(docWith(rising), layout, host, ACETIC));
    const box = { x0: placed.x - nat.widthMm / 2, x1: placed.x + nat.widthMm / 2, y0: placed.y - nat.heightMm / 2, y1: placed.y + nat.heightMm / 2 };
    const covered = rising.filter((n) => n.kind === 'circle' && n.cx + n.r > box.x0 && n.cx - n.r < box.x1 && n.cy + n.r > box.y0 && n.cy - n.r < box.y1);
    expect(covered).toHaveLength(0);
    expect(box.x0).toBeGreaterThanOrEqual(plotBox.x);
    expect(box.y1).toBeLessThanOrEqual(plotBox.y + plotBox.height);
  });

  it('stays inside the panel when put at its edge', () => {
    const layout = figureWithInset(4);
    layout.panels[0].insets![0] = { ...layout.panels[0].insets![0], cx: 1, cy: 0 };
    const [box] = panelInsetBoxes(layout, layout.panels[0]);
    const r = figurePanelContentRect(layout, layout.panels[0]);
    expect(box.x + box.w).toBeCloseTo(r.x + r.w, 5);
    expect(box.y).toBeCloseTo(r.y, 5);
  });

  it('is drawn on top of the panel, with an optional white box, and saved with the project', () => {
    const layout = figureWithInset(4, true);
    const ws = { ...createEmptyWorkspace({ id: 'w', name: 'W', now: '2026-01-01T00:00:00.000Z' }), layouts: [layout] };
    expect(parseWorkspace(ws).layouts[0].panels[0].insets).toEqual(layout.panels[0].insets);
    const scene = buildLayoutScene(layout, ws as never);
    const ann = scene.layers.find((l) => l.id === 'annotations')!;
    const drawn = flat(ann.nodes);
    expect(drawn.some((n) => n.kind === 'text' && n.text === 'acetic acid')).toBe(true);
    const bonds = drawn.filter((n) => n.kind === 'line' && role(n) === 'molecule-bond');
    expect(bonds.length).toBeGreaterThan(0);
    expect(drawn.some((n) => n.kind === 'rect' && n.fill === '#FFFFFF')).toBe(true);
    // Without the box: no rect behind it.
    const plain = buildLayoutScene(figureWithInset(4), ws as never);
    const plainAnn = flat(plain.layers.find((l) => l.id === 'annotations')!.nodes);
    expect(plainAnn.some((n) => n.kind === 'rect' && n.fill === '#FFFFFF')).toBe(false);
  });
});
