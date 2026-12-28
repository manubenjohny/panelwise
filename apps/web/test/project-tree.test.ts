import { describe, expect, it } from 'vitest';
import { createDefaultLayoutSpec, placePanelInOrder } from '@sigcurve/stat-core';
import { buildStudioFixture } from '../src/store/fixtures';
import {
  buildProjectTree,
  findSelectionContext,
  graphInContext,
  panelLetter,
  panelLetterIn,
  placeNextPanel,
} from '../src/store/projectTree';

describe('Project › Figures › Panels tree', () => {
  it('derives each figure panel’s source data, results and graph from the workspace DAG', () => {
    const ws = buildStudioFixture('showcase-multipanel');
    const tree = buildProjectTree(ws);

    expect(tree.figures).toHaveLength(ws.layouts.length);
    const fig = tree.figures[0]!;
    expect(fig.panels.length).toBe(fig.layout.panels.length);

    for (const node of fig.panels) {
      expect(node.plot?.id).toBe(node.panel.plotId);
      expect(node.table).toBeDefined();
      // every analysis listed under a panel is fed by that panel's data or linked to its graph
      for (const an of node.analyses) {
        const linked = node.plot?.analysisIds.includes(an.id);
        const fed = an.sourceId === node.table!.id || node.transforms.some((t) => t.id === an.sourceId);
        expect(linked || fed).toBe(true);
      }
    }

    // nothing filed in a figure is reported as unfiled
    const filedTables = new Set(fig.panels.map((p) => p.table!.id));
    expect(tree.unfiled.tables.some((t) => filedTables.has(t.id))).toBe(false);
  });

  it('reports sheets outside any figure as unfiled', () => {
    const ws = buildStudioFixture('showcase-multipanel');
    const tree = buildProjectTree({ ...ws, layouts: [] });
    expect(tree.figures).toHaveLength(0);
    expect(tree.unfiled.tables).toHaveLength(ws.tables.length);
    expect(tree.unfiled.plots).toHaveLength(ws.plots.length);
  });

  it('resolves the breadcrumb context, preferring the panel the user navigated through', () => {
    const ws = buildStudioFixture('showcase-multipanel');
    const layout = ws.layouts[0]!;
    // Two panels showing the same graph → same data table in both.
    const dup = { ...layout, panels: [...layout.panels, { ...layout.panels[0]!, id: 'panel-dup' }] };
    const tree = buildProjectTree({ ...ws, layouts: [dup] });
    const tableId = tree.figures[0]!.panels[0]!.table!.id;

    const first = findSelectionContext(tree, 'tables', tableId, null);
    expect(first.panel?.panel.id).toBe(layout.panels[0]!.id);

    const preferred = findSelectionContext(tree, 'tables', tableId, { layoutId: dup.id, panelId: 'panel-dup' });
    expect(preferred.panel?.panel.id).toBe('panel-dup');
    expect(preferred.figure?.layout.id).toBe(dup.id);

    const figOnly = findSelectionContext(tree, 'layouts', dup.id, null);
    expect(figOnly.figure?.layout.id).toBe(dup.id);
    expect(figOnly.panel).toBeUndefined();
  });

  it('places new panels in the next grid slot and grows the artboard without moving existing panels', () => {
    const layout = createDefaultLayoutSpec({ id: 'l1', name: 'Figure 1', journalPreset: 'nature-2col', widthMm: 183, heightMm: 72 });
    const a = placeNextPanel(layout);
    expect(a.rect.xMm).toBeCloseTo(4, 5);
    expect(a.heightMm).toBeCloseTo(72, 5);

    const withA = { ...layout, panels: [{ id: 'a', plotId: 'p1', ...a.rect }] };
    const b = placeNextPanel(withA);
    expect(b.rect.xMm).toBeGreaterThan(a.rect.xMm + a.rect.widthMm);
    expect(b.rect.yMm).toBeCloseTo(a.rect.yMm, 5);

    const withB = { ...withA, panels: [...withA.panels, { id: 'b', plotId: 'p2', ...b.rect }] };
    const c = placeNextPanel(withB);
    expect(c.rect.yMm).toBeGreaterThan(a.rect.yMm + a.rect.heightMm);
    expect(c.heightMm).toBeGreaterThan(72);
  });

  it('letters panels like the figure composer (lowercase for Nature-style labels)', () => {
    expect(panelLetter(0)).toBe('A');
    expect(panelLetter(2)).toBe('C');
    expect(panelLetter(1, { panelLabelStyle: 'lowercase-bold' })).toBe('b');
    expect(panelLetter(26)).toBe('A1');
  });
});

describe('a figure arranged by hand: the list is in the order the user gives it', () => {
  const panel = (id: string, xMm: number, yMm: number) => ({ id, plotId: '', xMm, yMm, widthMm: 40, heightMm: 30 });

  it('lists and letters panels in the order they were added, then in the order they are put in', () => {
    const ws = buildStudioFixture('showcase-multipanel');
    const layout = { ...createDefaultLayoutSpec({ id: 'L', name: 'By hand', journalPreset: 'nature-2col' }), panels: [panel('right', 90, 5), panel('below', 5, 40), panel('left', 5, 5)] };
    const list = (l: typeof layout) => buildProjectTree({ ...ws, layouts: [l] }).figures[0]!.panels.map((n) => `${n.label}:${n.panel.id}`);
    // Where a panel sits plays no part.
    expect(list(layout)).toEqual(['a:right', 'b:below', 'c:left']);
    const reordered = placePanelInOrder(layout, 'left', 0);
    expect(list(reordered)).toEqual(['a:left', 'b:right', 'c:below']);
    expect(panelLetterIn(reordered, 'below')).toBe('c');
    expect(reordered.panels).toEqual(layout.panels);
  });
});

describe('the graph the user is working on', () => {
  const ws = buildStudioFixture('showcase-multipanel');
  const layout = ws.layouts[0]!;
  const [first, second] = layout.panels.filter((p) => p.plotId);

  it('is the open graph', () => {
    expect(graphInContext(ws, { section: 'graphs', activeId: second!.plotId })?.id).toBe(second!.plotId);
  });

  it('is the panel picked on the figure page, before the panel last worked on', () => {
    const at = { section: 'layouts', activeId: layout.id, panelContext: { layoutId: layout.id, panelId: first!.id } };
    expect(graphInContext(ws, { ...at, selectedPanelId: second!.id })?.id).toBe(second!.plotId);
    expect(graphInContext(ws, at)?.id).toBe(first!.plotId);
  });

  it('is the graph of the panel whose data table or results are open', () => {
    expect(graphInContext(ws, { section: 'tables', activeId: 'any', panelContext: { layoutId: layout.id, panelId: first!.id } })?.id).toBe(first!.plotId);
    expect(graphInContext(ws, { section: 'tables', activeId: 'any', panelContext: null })).toBeUndefined();
  });

  it('a graph that keeps its own analyses lists only those under its panel', () => {
    const plot = ws.plots.find((p) => p.id === first!.plotId)!;
    const table = buildProjectTree(ws).figures[0]!.panels.find((n) => n.panel.id === first!.id)!.table!;
    const extra = { id: 'an-extra', name: 'Extra', sourceId: table.id, enabled: true, spec: { kind: 'descriptive' } as never };
    const own = { ...ws, analyses: [...ws.analyses, extra], plots: ws.plots.map((p) => (p.id === plot.id ? { ...p, analysisIds: [], ownAnalyses: true } : p)) };
    const node = buildProjectTree(own).figures[0]!.panels.find((n) => n.panel.id === first!.id)!;
    expect(node.analyses).toEqual([]);
    const open = buildProjectTree({ ...own, plots: ws.plots.map((p) => (p.id === plot.id ? { ...p, analysisIds: [] } : p)) });
    expect(open.figures[0]!.panels.find((n) => n.panel.id === first!.id)!.analyses.map((a) => a.id)).toContain('an-extra');
  });
});
