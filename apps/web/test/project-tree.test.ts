import { describe, expect, it } from 'vitest';
import { createDefaultLayoutSpec } from '@sigcurve/stat-core';
import { buildStudioFixture } from '../src/store/fixtures';
import {
  buildProjectTree,
  findSelectionContext,
  panelLetter,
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
