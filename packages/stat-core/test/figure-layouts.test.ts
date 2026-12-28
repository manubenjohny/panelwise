import { describe, expect, it } from 'vitest';
import {
  FIGURE_LAYOUT_TEMPLATES,
  addPanelToLayout,
  findFreePanelRect,
  gridLayoutTemplate,
  LayoutSpecSchema,
  applyLayoutTemplate,
  clearLayoutTemplate,
  computeTemplateCellRects,
  createDefaultLayoutSpec,
  findLayoutTemplate,
  layoutPanelLetters,
  layoutTemplateCells,
  layoutTemplatesForCount,
  movePanelToCell,
  orderPanelsByPlace,
  panelsInLetterOrder,
  panelsInReadingOrder,
  placePanelInNextEmptyCell,
  placePanelInOrder,
  reflowLayoutTemplate,
  resizeLayoutWidth,
  setLayoutCellSpan,
  swapLayoutPanels,
  type LayoutPanel,
  type LayoutSpec,
} from '../src/index.js';

function figure(n: number, patch: Partial<LayoutSpec> = {}): LayoutSpec {
  const panels: LayoutPanel[] = Array.from({ length: n }, (_, i) => ({
    id: `p${i}`,
    plotId: `plot${i}`,
    xMm: 5 + i * 7,
    yMm: 5,
    widthMm: 40,
    heightMm: 30,
  }));
  return {
    ...createDefaultLayoutSpec({ id: 'L', name: 'Figure', journalPreset: 'nature-2col', widthMm: 183, heightMm: 120 }),
    panels,
    gapMm: 4,
    ...patch,
  };
}

const overlap = (a: { xMm: number; yMm: number; widthMm: number; heightMm: number }, b: typeof a) =>
  a.xMm < b.xMm + b.widthMm - 1e-6 && b.xMm < a.xMm + a.widthMm - 1e-6 && a.yMm < b.yMm + b.heightMm - 1e-6 && b.yMm < a.yMm + a.heightMm - 1e-6;

describe('layout templates', () => {
  it('every template tiles its grid exactly once, inside the margins, with the gap between cells', () => {
    const margin = { top: 3, right: 5, bottom: 3, left: 5 };
    for (const t of FIGURE_LAYOUT_TEMPLATES) {
      const covered = new Set<string>();
      for (const c of t.cells) {
        for (let x = c.col; x < c.col + (c.colSpan ?? 1); x++) {
          for (let y = c.row; y < c.row + (c.rowSpan ?? 1); y++) {
            const k = `${x},${y}`;
            expect(covered.has(k), `${t.id} cell ${k} covered twice`).toBe(false);
            covered.add(k);
          }
        }
      }
      expect(covered.size, t.id).toBe(t.cols.length * t.rows.length);
      const rects = computeTemplateCellRects(t.cols, t.rows, t.cells, { widthMm: 183, heightMm: 140, marginMm: margin, gapMm: 4 });
      for (const r of rects) {
        expect(r.xMm).toBeGreaterThanOrEqual(margin.left - 0.01);
        expect(r.yMm).toBeGreaterThanOrEqual(margin.top - 0.01);
        expect(r.xMm + r.widthMm).toBeLessThanOrEqual(183 - margin.right + 0.02);
        expect(r.yMm + r.heightMm).toBeLessThanOrEqual(140 - margin.bottom + 0.02);
      }
      for (let i = 0; i < rects.length; i++) for (let j = i + 1; j < rects.length; j++) expect(overlap(rects[i], rects[j]), t.id).toBe(false);
    }
  });

  it('cell geometry: a 2 × 2 grid has the gap between columns and rows', () => {
    const t = findLayoutTemplate('grid-2x2')!;
    const r = computeTemplateCellRects(t.cols, t.rows, t.cells, {
      widthMm: 100,
      heightMm: 80,
      marginMm: { top: 2, right: 2, bottom: 2, left: 2 },
      gapMm: 6,
    });
    expect(r[0]).toEqual({ xMm: 2, yMm: 2, widthMm: 45, heightMm: 35 });
    expect(r[1].xMm - (r[0].xMm + r[0].widthMm)).toBeCloseTo(6);
    expect(r[2].yMm - (r[0].yMm + r[0].heightMm)).toBeCloseTo(6);
  });

  it('lists fitting templates first', () => {
    const list = layoutTemplatesForCount(3);
    expect(list[0].cells.length).toBe(3);
    const firstBigger = list.findIndex((t) => t.cells.length !== 3);
    expect(list[firstBigger].cells.length).toBe(4);
    expect(list[list.length - 1].cells.length).toBeLessThan(3);
  });

  it('applies to N panels in letter order and leaves spare cells empty', () => {
    const out = applyLayoutTemplate(figure(3), findLayoutTemplate('grid-2x2')!);
    expect(LayoutSpecSchema.safeParse(out).success).toBe(true);
    expect(out.template!.cells.map((c) => c.panelId)).toEqual(['p0', 'p1', 'p2', null]);
    const cells = layoutTemplateCells(out);
    expect(out.panels[0]).toMatchObject({ xMm: cells[0].rect.xMm, yMm: cells[0].rect.yMm, widthMm: cells[0].rect.widthMm });
    expect(out.heightMm).toBe(Math.round(183 * findLayoutTemplate('grid-2x2')!.aspect));
    expect(out.recentTemplates?.[0]).toBe('grid-2x2');
  });

  it('extra panels go to the set-aside tray, not deleted, and come back with a bigger layout', () => {
    const small = applyLayoutTemplate(figure(5), findLayoutTemplate('big-left-2')!);
    expect(small.panels.length).toBe(5);
    expect(small.panels.filter((p) => p.unplaced).map((p) => p.id)).toEqual(['p3', 'p4']);
    const letters = layoutPanelLetters(small);
    expect(letters.get('p3')).toBe('');
    expect(letters.get('p2')).toBe('c');
    const big = applyLayoutTemplate(small, findLayoutTemplate('grid-2x3')!);
    expect(big.panels.some((p) => p.unplaced)).toBe(false);
    expect(big.template!.cells.map((c) => c.panelId)).toEqual(['p0', 'p1', 'p2', 'p3', 'p4', null]);
  });

  it('text and shape panels are left where they are', () => {
    const base = figure(2);
    base.panels.push({ id: 'note', plotId: '', xMm: 150, yMm: 2, widthMm: 20, heightMm: 6, content: { kind: 'text', text: 'n = 5' } });
    const out = applyLayoutTemplate(base, findLayoutTemplate('grid-1x2')!);
    const note = out.panels.find((p) => p.id === 'note')!;
    expect(note).toMatchObject({ xMm: 150, yMm: 2 });
    expect(note.unplaced).toBeUndefined();
  });

  it('applying is a pure function: the original figure is untouched (undo restores it)', () => {
    const before = figure(4);
    const snapshot = JSON.stringify(before);
    applyLayoutTemplate(before, findLayoutTemplate('l-shape')!);
    expect(JSON.stringify(before)).toBe(snapshot);
  });

  it('swaps panels, moves a panel into an empty cell and fills the next empty cell', () => {
    let f = applyLayoutTemplate(figure(3), findLayoutTemplate('grid-2x2')!);
    f = swapLayoutPanels(f, 'p0', 'p2');
    expect(f.template!.cells.map((c) => c.panelId)).toEqual(['p2', 'p1', 'p0', null]);
    expect(f.panels.map((p) => p.id)).toEqual(['p2', 'p1', 'p0']);
    f = movePanelToCell(f, 'p1', 3);
    expect(f.template!.cells.map((c) => c.panelId)).toEqual(['p2', null, 'p0', 'p1']);
    const added = { ...f, panels: [...f.panels, { id: 'new', plotId: 'x', xMm: 0, yMm: 0, widthMm: 10, heightMm: 10 }] };
    const placed = placePanelInNextEmptyCell(added, 'new')!;
    expect(placed.template!.cells[1].panelId).toBe('new');
    expect(placePanelInNextEmptyCell(placed, 'new2')).toBeNull();
  });

  it('changes a cell span over empty cells only', () => {
    const f = applyLayoutTemplate(figure(3), findLayoutTemplate('grid-2x2')!);
    // p2 (bottom-left) may grow over the empty bottom-right cell.
    const grown = setLayoutCellSpan(f, 2, 2, 1)!;
    expect(grown.template!.cells.length).toBe(3);
    const p2 = grown.panels.find((p) => p.id === 'p2')!;
    const p0 = grown.panels.find((p) => p.id === 'p0')!;
    const p1 = grown.panels.find((p) => p.id === 'p1')!;
    expect(p2.widthMm).toBeCloseTo(p1.xMm + p1.widthMm - p0.xMm, 2);
    // p0 cannot grow over p1.
    expect(setLayoutCellSpan(f, 0, 2, 1)).toBeNull();
    // Shrinking back leaves an empty cell.
    const shrunk = setLayoutCellSpan(grown, grown.template!.cells.findIndex((c) => c.panelId === 'p2'), 1, 1)!;
    expect(shrunk.template!.cells.filter((c) => c.panelId === null).length).toBe(1);
  });

  it('re-flows into the template after the gap or margins change', () => {
    const f = applyLayoutTemplate(figure(2), findLayoutTemplate('grid-1x2')!);
    const wider = reflowLayoutTemplate({ ...f, gapMm: 10 });
    const [a, b] = wider.panels;
    expect(b.xMm - (a.xMm + a.widthMm)).toBeCloseTo(10, 2);
  });
});

describe('adding panels', () => {
  const newPanel = (id: string): LayoutPanel => ({ id, plotId: id, xMm: 0, yMm: 0, widthMm: 85, heightMm: 64 });

  it('a full layout: the new panel goes below, the page grows, nothing is covered', () => {
    const t = findLayoutTemplate('big-left-2')!;
    const full = applyLayoutTemplate(figure(3), t);
    const out = addPanelToLayout(full, newPanel('extra'));
    expect(out.placed).toBe('free');
    expect(out.layoutWasFull).toBe(true);
    const added = out.layout.panels.find((p) => p.id === 'extra')!;
    for (const p of out.layout.panels) if (p.id !== 'extra') expect(overlap(p, added)).toBe(false);
    expect(added.yMm + added.heightMm).toBeLessThanOrEqual(out.layout.heightMm);
    expect(out.layout.heightMm).toBeGreaterThan(full.heightMm);
  });

  it('a layout with an empty cell: the new panel takes the cell', () => {
    const t = gridLayoutTemplate(2, 2);
    const withRoom = applyLayoutTemplate(figure(3), t);
    const out = addPanelToLayout(withRoom, newPanel('extra'));
    expect(out.placed).toBe('cell');
    expect(out.layout.template?.cells.some((c) => c.panelId === 'extra')).toBe(true);
  });

  it('a free arrangement: the first gap that fits, else a new row', () => {
    // Two 40 × 30 panels at the top left of a 183 × 120 page: room to their right.
    const two: LayoutSpec = { ...figure(0), panels: [
      { id: 'a', plotId: 'a', xMm: 4, yMm: 4, widthMm: 40, heightMm: 30 },
      { id: 'b', plotId: 'b', xMm: 48, yMm: 4, widthMm: 40, heightMm: 30 },
    ] };
    const r = findFreePanelRect(two, 40, 30);
    expect(r.yMm).toBe(4);
    expect(r.xMm).toBe(92);
    expect(r.artboardHeightMm).toBe(120);
    // A page with no room left grows.
    const tight: LayoutSpec = { ...two, heightMm: 38 };
    const g = findFreePanelRect(tight, 100, 30);
    expect(g.yMm).toBe(38);
    expect(g.artboardHeightMm).toBe(72);
    // Text and shapes do not block.
    const withText: LayoutSpec = { ...two, panels: [...two.panels, { id: 't', plotId: '', content: { kind: 'text', text: 'x' }, xMm: 92, yMm: 4, widthMm: 40, heightMm: 30 }] };
    expect(findFreePanelRect(withText, 40, 30).xMm).toBe(92);
  });
});

describe('changing the page width', () => {
  it('a figure with a layout re-flows into the new width; a free one scales; nothing leaves the page', () => {
    const t = gridLayoutTemplate(2, 2);
    const laid = applyLayoutTemplate(figure(4, { widthMm: 183 }), t);
    for (const resized of [resizeLayoutWidth(laid, 174), resizeLayoutWidth({ ...laid, template: undefined }, 174)]) {
      expect(resized.widthMm).toBe(174);
      for (const p of resized.panels) {
        expect(p.xMm).toBeGreaterThanOrEqual(resized.marginMm.left - 0.05);
        expect(p.xMm + p.widthMm).toBeLessThanOrEqual(174 - resized.marginMm.right + 0.05);
      }
      const [a, b] = resized.panels.filter((p) => p.yMm === resized.panels[0]!.yMm);
      expect(overlap(a!, b!)).toBe(false);
    }
  });
});

describe('changing the page width of a figure whose panels already spill over', () => {
  it('pulls them back inside the page', () => {
    const spilled = { ...figure(2, { widthMm: 120 }), template: undefined };
    spilled.panels = spilled.panels.map((p, i) => ({ ...p, xMm: 4 + i * 89.5, yMm: 4, widthMm: 85.5, heightMm: 60 }));
    const fixed = resizeLayoutWidth(spilled, 174);
    for (const p of fixed.panels) expect(p.xMm + p.widthMm).toBeLessThanOrEqual(174 - fixed.marginMm.right + 0.05);
  });
});

describe('panel letters follow the order of the list, which the user sets', () => {
  const at = (id: string, xMm: number, yMm: number, heightMm = 30, more: Partial<LayoutPanel> = {}): LayoutPanel => ({
    id,
    plotId: id,
    xMm,
    yMm,
    widthMm: 40,
    heightMm,
    ...more,
  });
  const lettersOf = (l: LayoutSpec) => panelsInLetterOrder(l).map((p) => `${layoutPanelLetters(l).get(p.id)}:${p.id}`);
  // Added in this order: top left, top right, then a row below filled from the right, then top middle.
  const byHand = () => figure(0, { panels: [at('tl', 5, 5), at('tr', 95, 5), at('br', 50, 40.1), at('bl', 5, 40), at('tm', 50, 5)] });

  it('a figure arranged by hand is lettered in the order panels were added, wherever they sit', () => {
    expect(lettersOf(byHand())).toEqual(['a:tl', 'b:tr', 'c:br', 'd:bl', 'e:tm']);
    // Moving a panel on the page changes no letter.
    const moved = { ...byHand(), panels: byHand().panels.map((p) => (p.id === 'tl' ? { ...p, xMm: 130, yMm: 90 } : p)) };
    expect(lettersOf(moved)).toEqual(lettersOf(byHand()));
  });

  it('a panel given another place in the list changes the letters, and nothing else', () => {
    const l = byHand();
    // The last panel to the second place.
    const next = placePanelInOrder(l, 'tm', 1);
    expect(lettersOf(next)).toEqual(['a:tl', 'b:tm', 'c:tr', 'd:br', 'e:bl']);
    // Nothing moved on the page, and what lies on top stays on top.
    expect(next.panels).toEqual(l.panels);
    expect(next.letterOrder).toEqual(['tl', 'tm', 'tr', 'br', 'bl']);
    // To the top, past the end, and to where it is already.
    expect(lettersOf(placePanelInOrder(next, 'bl', 0))[0]).toBe('a:bl');
    expect(lettersOf(placePanelInOrder(next, 'tl', 99)).at(-1)).toBe('e:tl');
    expect(placePanelInOrder(next, 'tm', 1)).toBe(next);
    expect(placePanelInOrder(next, 'nobody', 0)).toBe(next);
    // Back in the order the panels were added: no note of an order is kept.
    expect(placePanelInOrder(next, 'tm', 4).letterOrder).toBeUndefined();
  });

  it('a panel added after a reorder comes last; a removed panel leaves no gap', () => {
    const next = placePanelInOrder(byHand(), 'tm', 1);
    const added = { ...next, panels: [...next.panels, at('new', 5, 5)] };
    expect(lettersOf(added)).toEqual(['a:tl', 'b:tm', 'c:tr', 'd:br', 'e:bl', 'f:new']);
    const removed = { ...added, panels: added.panels.filter((p) => p.id !== 'tr') };
    expect(lettersOf(removed)).toEqual(['a:tl', 'b:tm', 'c:br', 'd:bl', 'e:new']);
    expect(LayoutSpecSchema.parse(added).letterOrder).toEqual(next.letterOrder);
  });

  it('on request the panels are lettered by their place: rows from the top, left to right', () => {
    const placed = orderPanelsByPlace(byHand());
    expect(lettersOf(placed)).toEqual(['a:tl', 'b:tm', 'c:tr', 'd:bl', 'e:br']);
    expect(placed.panels).toEqual(byHand().panels);
    // Already so: nothing to change. The user can still reorder afterwards.
    expect(orderPanelsByPlace(placed)).toBe(placed);
    expect(lettersOf(placePanelInOrder(placed, 'br', 0))[0]).toBe('a:br');
    // A tall panel beside two rows reads first, then each row; set-aside panels come last.
    const tall = figure(0, { panels: [at('aside', 5, 5, 30, { unplaced: true }), at('r2b', 95, 40), at('r1a', 50, 5), at('tall', 5, 5, 65), at('r2a', 50, 40), at('r1b', 95, 5)] });
    expect(panelsInLetterOrder(orderPanelsByPlace(tall)).map((p) => p.id).join(' ')).toBe('tall r1a r1b r2a r2b aside');
  });

  it('reading order: panels a little out of line are one row; a panel a good way down starts the next row', () => {
    expect(panelsInReadingOrder([at('b', 50, 6.5), at('a', 5, 5), at('c', 95, 5.2)]).map((p) => p.id)).toEqual(['a', 'b', 'c']);
    // 12 mm down with 30 mm panels: no longer the same row, although it is further left.
    expect(panelsInReadingOrder([at('a', 50, 5), at('b', 5, 17)]).map((p) => p.id)).toEqual(['a', 'b']);
    // Panels at the same place keep their order.
    expect(panelsInReadingOrder([at('x', 5, 5), at('y', 5, 5), at('z', 5, 5)]).map((p) => p.id)).toEqual(['x', 'y', 'z']);
  });

  it('text, shapes and set-aside panels take no letter and do not shift the others', () => {
    const l = figure(0, {
      panels: [
        at('aside', 5, 5, 30, { unplaced: true }),
        at('note', 0, 0, 5, { content: { kind: 'text', text: 'n = 4' } }),
        at('right', 95, 5),
        at('left', 5, 5),
      ],
    });
    const letters = layoutPanelLetters(placePanelInOrder(l, 'left', 0));
    expect([letters.get('left'), letters.get('right'), letters.get('note'), letters.get('aside')]).toEqual(['a', 'b', '', '']);
  });

  it('a layout grid letters its cells in order: there a reorder moves the panels through the cells', () => {
    const grid = applyLayoutTemplate(figure(4), findLayoutTemplate('grid-2x2')!);
    const places = grid.panels.map((p) => [p.xMm, p.yMm]);
    const next = placePanelInOrder(grid, 'p3', 0);
    expect(next.panels.map((p) => p.id)).toEqual(['p3', 'p0', 'p1', 'p2']);
    expect(next.template!.cells.map((c) => c.panelId)).toEqual(['p3', 'p0', 'p1', 'p2']);
    // The cells stay where they are; the panels moved into them.
    expect(next.panels.map((p) => [p.xMm, p.yMm])).toEqual(places);
    expect(layoutPanelLetters(next).get('p3')).toBe('a');
    expect(next.letterOrder).toBeUndefined();
    // By place does nothing to a grid, and an order kept from before is not used.
    expect(orderPanelsByPlace(next)).toBe(next);
    expect(panelsInLetterOrder({ ...next, letterOrder: ['p2', 'p1'] }).map((p) => p.id)).toEqual(['p3', 'p0', 'p1', 'p2']);
    const swapped = swapLayoutPanels(grid, 'p0', 'p3');
    expect(layoutPanelLetters(swapped).get('p3')).toBe('a');
  });

  it('a figure reordered by hand keeps its letters when it takes a layout, and when the layout is dropped', () => {
    const reordered = placePanelInOrder(placePanelInOrder(figure(4), 'p3', 0), 'p1', 3);
    expect(panelsInLetterOrder(reordered).map((p) => p.id)).toEqual(['p3', 'p0', 'p2', 'p1']);
    const grid = applyLayoutTemplate(reordered, findLayoutTemplate('grid-2x2')!);
    expect(grid.panels.map((p) => p.id)).toEqual(['p3', 'p0', 'p2', 'p1']);
    expect(grid.letterOrder).toBeUndefined();
    const free = clearLayoutTemplate(grid);
    expect(panelsInLetterOrder(free).map((p) => p.id)).toEqual(['p3', 'p0', 'p2', 'p1']);
    for (const t of FIGURE_LAYOUT_TEMPLATES) {
      const g = applyLayoutTemplate(figure(t.cells.length), t);
      expect(panelsInLetterOrder(clearLayoutTemplate(g)).map((p) => p.id), t.id).toEqual(g.panels.map((p) => p.id));
    }
  });
});
