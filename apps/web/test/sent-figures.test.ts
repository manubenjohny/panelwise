/** Plots and values that an analysis program sends again update what the figure already has. */
import { describe, expect, it } from 'vitest';
import { addFigurePictures, createDefaultLayoutSpec, createEmptyWorkspace, resolveDiagramDrawing, SigCurveWorkspaceSchema, type SigCurveWorkspace } from '@sigcurve/stat-core';
import { importFigureFile } from '../src/store/figureAssets';
import { unusedPictures } from '../src/store/fluorescence';
import { applySentValues, findPlotUnder, findSamePicturePanels, findSentPanel, hasUnlinkedPlots, replaceSentPanels, sentValuesTable } from '../src/store/sentFigures';
import { bytesToBase64, encodeRgbPng } from '@sigcurve/stat-data';

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const tagged = (link: object, art: string, name = 'plot.svg', w = 90, h = 60) =>
  new File(
    [`<svg xmlns="http://www.w3.org/2000/svg" width="${w}mm" height="${h}mm" viewBox="0 0 ${w} ${h}">\n <metadata id="panelwise-link">${esc(JSON.stringify({ panelwise: 1, app: 'FlowFRET', ...link }))}</metadata>${art}</svg>`],
    name,
    { type: 'image/svg+xml' },
  );
const box = (x: number, y: number, w: number, h: number, fill = '#0b7285') => `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${fill}"/>`;
const plotOf = (key: string, art: string, name = 'NT EA.svg', more: object = {}) => tagged({ kind: 'plot', key, name: name.replace('.svg', ''), ...more }, art, name);
const valuesOf = (columns: Record<string, number[]>, more: object = {}) =>
  tagged({ kind: 'values', key: 'values/ka/x', name: 'Ka values', table: { title: 'Ka values', yTitle: '𝘒_{a} (1/a.u.)', log: true, columns: Object.entries(columns).map(([name, values]) => ({ name, values })), ...more } }, box(5, 5, 50, 30));

/** As a plotting library signs the drawings it writes. */
const MADE =
  '<metadata><rdf:RDF xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:cc="http://creativecommons.org/ns#" xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">' +
  '<cc:Work><dc:creator><cc:Agent><dc:title>Matplotlib v3.9.0, https://matplotlib.org/</dc:title></cc:Agent></dc:creator></cc:Work></rdf:RDF></metadata>';
const plain = (art: string, name: string) =>
  new File([`<svg xmlns="http://www.w3.org/2000/svg" width="90mm" height="60mm" viewBox="0 0 90 60">${art}</svg>`], name, { type: 'image/svg+xml' });

function emptyFigure(): SigCurveWorkspace {
  const ws = createEmptyWorkspace({ id: 'ws', name: 'Sent', now: '2026-01-01T00:00:00.000Z' });
  return { ...ws, layouts: [createDefaultLayoutSpec({ id: 'fig', name: 'Figure 1', journalPreset: 'double', widthMm: 174, heightMm: 120 })] };
}

async function add(ws: SigCurveWorkspace, file: File, id: string): Promise<SigCurveWorkspace> {
  const imported = await importFigureFile(file);
  const assets = [...(ws.assets ?? []), ...imported.assets];
  return { ...ws, assets, layouts: ws.layouts.map((l) => addFigurePictures(l, [{ id, content: imported.content, aspect: imported.aspect }], { assets })) };
}

describe('a plot dropped onto an older plot', () => {
  it('takes the panel of a plot without a link that the same library drew, and of nothing else', async () => {
    let ws = await add(emptyFigure(), plain(MADE + box(10, 10, 60, 40), 'Pasted drawing 1.svg'), 'p1');
    ws = await add(ws, plain(box(1, 1, 30, 30), 'cartoon.svg'), 'p2');
    const [p1, p2] = ws.layouts[0].panels;
    const mid = (p: typeof p1) => ({ x: p.xMm + p.widthMm / 2, y: p.yMm + p.heightMm / 2 });
    const fresh = await importFigureFile(plotOf('uid-1/ea', MADE + box(12, 14, 50, 30, '#c2255c')));
    expect(findPlotUnder(ws.layouts[0], ws.assets, mid(p1), fresh)?.id).toBe('p1');
    // A drawing of another kind, and the empty page.
    expect(findPlotUnder(ws.layouts[0], ws.assets, mid(p2), fresh)).toBeUndefined();
    expect(findPlotUnder(ws.layouts[0], ws.assets, { x: 173, y: 119 }, fresh)).toBeUndefined();
    expect(hasUnlinkedPlots(ws.layouts[0], ws.assets, fresh)).toBe(true);
    // A plot that does not say who drew it, a drawing without a link, and values replace nothing.
    expect(findPlotUnder(ws.layouts[0], ws.assets, mid(p1), await importFigureFile(plotOf('uid-2/ea', box(1, 1, 5, 5))))).toBeUndefined();
    expect(findPlotUnder(ws.layouts[0], ws.assets, mid(p1), await importFigureFile(plain(MADE + box(1, 1, 5, 5), 'saved.svg')))).toBeUndefined();
    expect(findPlotUnder(ws.layouts[0], ws.assets, mid(p1), await importFigureFile(valuesOf({ NT: [1] })))).toBeUndefined();

    const next = replaceSentPanels(ws, 'fig', new Map([['p1', fresh]]));
    expect(findSentPanel(next.layouts[0], next.assets, fresh.sent!)?.id).toBe('p1');
    expect(JSON.stringify(resolveDiagramDrawing(next, next.layouts[0].panels[0].content as never))).toContain('#c2255c');
    // Linked now: it belongs to its plot, and another plot dropped there is a new panel.
    expect(findPlotUnder(next.layouts[0], next.assets, mid(p1), await importFigureFile(plotOf('uid-3/ea', MADE + box(1, 1, 5, 5))))).toBeUndefined();
    expect(hasUnlinkedPlots(next.layouts[0], next.assets, fresh)).toBe(false);
  });
});

describe('a plot sent again', () => {
  it('carries its link on the picture, and a pasted one takes the name it was sent with', async () => {
    const a = await importFigureFile(plotOf('uid-1/ea', box(10, 10, 60, 40), 'Pasted drawing 3.svg', { name: 'NT EA', alt: 'Day 1|NT EA' }));
    expect(a.sent?.key).toBe('uid-1/ea');
    expect(a.assets[0]).toMatchObject({ name: 'NT EA.svg', note: 'Sent from FlowFRET', source: { app: 'FlowFRET', key: 'uid-1/ea', alt: 'Day 1|NT EA' } });
    expect((await importFigureFile(new File(['<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 9 9"><rect width="5" height="5"/></svg>'], 'own.svg'))).sent).toBeUndefined();
  });

  it('replaces the drawing in its panel and leaves the panel as it was', async () => {
    let ws = await add(emptyFigure(), plotOf('uid-1/ea', box(10, 10, 60, 40)), 'p1');
    ws = await add(ws, plotOf('uid-2/ea', box(10, 10, 60, 40), 'CT EA.svg'), 'p2');
    // The user's own crop, border and title.
    const own = { left: 0.05, top: 0.1, right: 0.2, bottom: 0.15 };
    ws = { ...ws, layouts: ws.layouts.map((l) => ({ ...l, panels: l.panels.map((p) => (p.id === 'p1' && p.content?.kind === 'diagram' ? { ...p, title: { text: 'NT' }, content: { ...p.content, crop: own, border: true } } : p)) })) };
    const before = ws.layouts[0].panels;

    const again = await importFigureFile(plotOf('uid-1/ea', box(12, 14, 50, 30, '#c2255c')));
    const panel = findSentPanel(ws.layouts[0], ws.assets, again.sent!);
    expect(panel?.id).toBe('p1');
    const next = replaceSentPanels(ws, 'fig', new Map([['p1', again]]));
    const [p1, p2] = next.layouts[0].panels;
    expect(p2).toBe(before[1]);
    expect({ ...p1, content: undefined }).toEqual({ ...before[0], content: undefined });
    expect(p1.content).toMatchObject({ kind: 'diagram', assetId: again.assets[0].id, drawingAssetId: again.assets[1].id, crop: own, border: true });
    expect(JSON.stringify(resolveDiagramDrawing(next, p1.content as never))).toContain('#c2255c');
    // The old drawing is gone, not left behind as an unused picture.
    expect(next.assets).toHaveLength(4);
    expect(unusedPictures(next).ids.size).toBe(0);
    const checked = SigCurveWorkspaceSchema.safeParse(next);
    expect(checked.success ? [] : checked.error.issues.slice(0, 3)).toEqual([]);
    expect(SigCurveWorkspaceSchema.parse(next).assets?.find((a) => a.id === again.assets[0].id)?.source?.key).toBe('uid-1/ea');
  });

  it('follows the artwork when the panel showed just the artwork, and when the page changed size', async () => {
    const ws = await add(emptyFigure(), plotOf('uid-1/ea', box(10, 10, 60, 40)), 'p1');
    const moved = await importFigureFile(plotOf('uid-1/ea', box(20, 5, 60, 40)));
    const a = replaceSentPanels(ws, 'fig', new Map([['p1', moved]])).layouts[0].panels[0].content;
    expect(a).toMatchObject({ crop: (moved.content as { crop?: object }).crop });
    const own = { left: 0.3, top: 0.3, right: 0.3, bottom: 0.3 };
    const cropped = { ...ws, layouts: ws.layouts.map((l) => ({ ...l, panels: l.panels.map((p) => (p.content?.kind === 'diagram' ? { ...p, content: { ...p.content, crop: own } } : p)) })) };
    const larger = await importFigureFile(tagged({ kind: 'plot', key: 'uid-1/ea' }, box(10, 10, 100, 60), 'NT EA.svg', 140, 90));
    const b = replaceSentPanels(cropped, 'fig', new Map([['p1', larger]])).layouts[0].panels[0].content;
    expect(b).toMatchObject({ crop: (larger.content as { crop?: object }).crop });
  });

  it('is found again by its other name after the files were loaded anew, and only in its own figure', async () => {
    const ws = await add(emptyFigure(), plotOf('uid-1/ea', box(10, 10, 60, 40), 'NT EA.svg', { alt: 'Day 1|NT EA' }), 'p1');
    const reloaded = await importFigureFile(plotOf('uid-9/ea', box(10, 10, 60, 40), 'NT EA.svg', { alt: 'Day 1|NT EA' }));
    expect(findSentPanel(ws.layouts[0], ws.assets, reloaded.sent!)?.id).toBe('p1');
    const other = await importFigureFile(plotOf('uid-9/ed', box(10, 10, 60, 40), 'NT ED.svg', { alt: 'Day 1|NT ED' }));
    expect(findSentPanel(ws.layouts[0], ws.assets, other.sent!)).toBeUndefined();
    // A drawing kept in another figure too stays in the project.
    const second = { ...ws.layouts[0], id: 'fig2' };
    const both = { ...ws, layouts: [...ws.layouts, second] };
    const next = replaceSentPanels(both, 'fig', new Map([['p1', reloaded]]));
    expect(next.assets).toHaveLength(4);
    expect(next.layouts[1]).toBe(second);
  });
});

/** A plot's picture of its data: noise, so that no two are alike. */
function dataPicture(seed: number): string {
  const rgba = new Uint8Array(40 * 30 * 4);
  let r = seed;
  for (let i = 0; i < rgba.length; i++) rgba[i] = i % 4 === 3 ? 255 : (r = (r * 16807) % 2147483647) & 255;
  return `<image x="8" y="6" width="40" height="30" xlink:href="data:image/png;base64,${bytesToBase64(encodeRgbPng(40, 30, rgba))}"/>`;
}
const withPicture = (seed: number, name: string, link?: object) => {
  const meta = link ? `<metadata id="panelwise-link">${esc(JSON.stringify({ panelwise: 1, app: 'FlowFRET', kind: 'plot', ...link }))}</metadata>` : '';
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="60mm" height="40mm" viewBox="0 0 60 40">${meta}${dataPicture(seed)}<path d="M8 36L48 6" stroke="#111" fill="none"/></svg>`;
  return new File([svg], name, { type: 'image/svg+xml' });
};

describe('a plot that was here before the program wrote links', () => {
  it('is known by its picture of the data, once, and is linked from then on', async () => {
    let ws = await add(emptyFigure(), withPicture(11, 'Pasted drawing 1.svg'), 'p1');
    ws = await add(ws, withPicture(22, 'Pasted drawing 2.svg'), 'p2');
    ws = await add(ws, withPicture(11, 'Pasted drawing 3.svg'), 'p3');
    const same = { imported: await importFigureFile(withPicture(22, 'NT EA.svg', { key: 'uid-2/ea', name: 'NT EA' })) };
    const other = { imported: await importFigureFile(withPicture(33, 'CT EA.svg', { key: 'uid-3/ea', name: 'CT EA' })) };
    const twice = { imported: await importFigureFile(withPicture(11, 'IQ EA.svg', { key: 'uid-1/ea', name: 'IQ EA' })) };
    const noLink = { imported: await importFigureFile(withPicture(22, 'plain.svg')) };
    const found = findSamePicturePanels(ws.layouts[0], ws.assets, [same, other, twice, noLink]);
    // One panel per plot: of two panels with the same picture, the first.
    expect([...found].map(([id, item]) => [id, item.imported.sent?.key])).toEqual([['p1', 'uid-1/ea'], ['p2', 'uid-2/ea']]);

    const next = replaceSentPanels(ws, 'fig', new Map([...found].map(([id, item]) => [id, item.imported])));
    expect(next.layouts[0].panels.map((p) => [p.xMm, p.yMm, p.widthMm, p.heightMm])).toEqual(ws.layouts[0].panels.map((p) => [p.xMm, p.yMm, p.widthMm, p.heightMm]));
    expect(findSentPanel(next.layouts[0], next.assets, same.imported.sent!)?.id).toBe('p2');
    // Linked panels are found by their link the next time, and no longer by their picture.
    expect(findSentPanel(next.layouts[0], next.assets, twice.imported.sent!)?.id).toBe('p1');
    expect(findSamePicturePanels(next.layouts[0], next.assets, [same]).size).toBe(0);
    expect(findSamePicturePanels(next.layouts[0], next.assets, [{ imported: await importFigureFile(withPicture(11, 'x.svg', { key: 'uid-9/ea' })) }]).get('p3')).toBeDefined();
  });

  it('is not guessed at: drawings without a picture, or with another one, are left alone', async () => {
    let ws = await add(emptyFigure(), new File([`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 60 40">${box(5, 5, 40, 20)}</svg>`], 'scheme.svg'), 'p1');
    ws = await add(ws, withPicture(5, 'Pasted drawing 1.svg'), 'p2');
    const vector = { imported: await importFigureFile(plotOf('uid-1/ea', box(5, 5, 40, 20))) };
    const changed = { imported: await importFigureFile(withPicture(6, 'NT EA.svg', { key: 'uid-2/ea' })) };
    expect(findSamePicturePanels(ws.layouts[0], ws.assets, [vector, changed]).size).toBe(0);
  });
});

describe('values sent for a bar graph', () => {
  const link = async (columns: Record<string, number[]>, more: object = {}) => (await importFigureFile(valuesOf(columns, more))).sent!;

  it('become a table, a bar graph with a log axis and a panel', async () => {
    const got = applySentValues(emptyFigure(), 'fig', await link({ NT: [6e-5, 5e-5], 'L-1': [1e-6], CT: [] }, { leftOut: 1 }), { stamp: 's1' })!;
    const { tables, plots, layouts } = got.workspace;
    expect(tables[0]).toMatchObject({ id: 'tbl-column-s1', name: 'Ka values', kind: 'column', yTitle: '𝘒_{a} (1/a.u.)', metadata: { sentFromApp: 'FlowFRET', sentFromKey: 'values/ka/x', sentFromPart: false } });
    expect(tables[0].kind === 'column' && tables[0].columns.map((c) => [c.id, c.name, c.values])).toEqual([['col-1', 'NT', [6e-5, 5e-5]], ['col-2', 'L-1', [1e-6]], ['col-3', 'CT', []]]);
    expect(plots[0]).toMatchObject({ sourceId: 'tbl-column-s1', kind: 'column', representation: 'bar_points_sem', errorBar: 'sem', yAxis: { scale: 'log10', title: '𝘒_{a} (1/a.u.)' } });
    expect(layouts[0].panels).toHaveLength(1);
    expect(layouts[0].panels[0]).toMatchObject({ id: got.panelId, plotId: plots[0].id });
    expect(got.message).toBe('Added bar graph "Ka values" from FlowFRET: 3 values in 3 groups, 1 without a value left out');
    expect(SigCurveWorkspaceSchema.safeParse(got.workspace).success).toBe(true);
    // No log axis for values it cannot show.
    const zero = applySentValues(emptyFigure(), 'fig', await link({ NT: [0, 5e-5] }), { stamp: 's2' })!;
    expect(zero.workspace.plots[0].yAxis.scale).toBe('linear');
  });

  it('fill the same table when sent again, and its graph keeps its look', async () => {
    let ws = applySentValues(emptyFigure(), 'fig', await link({ NT: [6e-5, 5e-5], 'L-1': [1e-6], CT: [3e-5] }), { stamp: 's1' })!.workspace;
    // The user's own styling and axis title.
    ws = { ...ws, plots: ws.plots.map((p) => ({ ...p, yAxis: { ...p.yAxis, title: 'K_{a,EFF}' }, seriesStyles: [{ seriesId: 'col-3', barFillColor: '#bcbcff' }] })) };
    const got = applySentValues(ws, 'fig', await link({ NT: [7e-5], CT: [2e-5, 4e-5], 'L-3': [4e-6] }), { stamp: 's2' })!;
    expect(got.panelId).toBeUndefined();
    expect(got.workspace.tables).toHaveLength(1);
    expect(got.workspace.plots).toEqual(ws.plots);
    expect(got.workspace.layouts).toEqual(ws.layouts);
    const table = got.workspace.tables[0];
    expect(table.kind === 'column' && table.columns.map((c) => [c.id, c.name, c.values])).toEqual([['col-1', 'NT', [7e-5]], ['col-3', 'CT', [2e-5, 4e-5]], ['col-4', 'L-3', [4e-6]]]);
    expect(got.message).toBe('Updated "Ka values" from FlowFRET: 4 values in 3 groups (1 new, 1 no longer sent)');
  });

  it('keep the names and looks the user gave the bars of a graph made by hand, however often the values arrive', async () => {
    // A graph made by hand from copied values; two groups carry the user's own names, one another spelling.
    const hand = applySentValues(emptyFigure(), 'fig', { app: 'Hand', kind: 'values', key: 'k', table: { title: 'Data 2', columns: ['L-1', 'L-2', 'A', 'B', 'C', 'EndFull'].map((name) => ({ name, values: [1] })) } }, { stamp: 'h' })!;
    let ws: SigCurveWorkspace = { ...hand.workspace, tables: hand.workspace.tables.map((t) => ({ ...t, metadata: undefined })) };
    ws = { ...ws, plots: ws.plots.map((p) => ({ ...p, seriesOrder: ['col-6', 'col-1', 'col-2', 'col-3', 'col-4', 'col-5'], seriesStyles: [{ seriesId: 'col-1', barFillColor: '#fffa70' }, { seriesId: 'col-4', visible: false }] })) };
    const panel = ws.layouts[0].panels[0];
    const got = applySentValues(ws, 'fig', await link({ '12': [2, 3], '23': [4], A: [5], B: [6], C: [7], Endfull: [8] }), { stamp: 's1', atMm: { x: panel.xMm + 5, y: panel.yMm + 5 } })!;
    const table = got.workspace.tables[0];
    expect(table.kind === 'column' && table.columns.map((c) => [c.id, c.name, c.values])).toEqual([
      ['col-1', 'L-1', [2, 3]],
      ['col-2', 'L-2', [4]],
      ['col-3', 'A', [5]],
      ['col-4', 'B', [6]],
      ['col-5', 'C', [7]],
      ['col-6', 'EndFull', [8]],
    ]);
    expect(got.workspace.plots).toEqual(ws.plots);
    expect(got.workspace.layouts).toEqual(ws.layouts);
    expect(got.message).toBe('Updated "Data 2" from FlowFRET: 7 values in 6 groups. Your names stay, by their place in the table: "L-1" for 12, "L-2" for 23');
    // Sent again in another order, with a group more and without dropping them on the graph: the names stay.
    const again = applySentValues(got.workspace, 'fig', await link({ Endfull: [9], '23': [1], '12': [1], A: [1], B: [1], C: [1], '34': [1] }), { stamp: 's2' })!;
    expect(again.tableId).toBe(table.id);
    const next = again.workspace.tables[0];
    // (An object lists number-like names first: 12, 23, 34, then the others as written.)
    expect(next.kind === 'column' && next.columns.map((c) => [c.id, c.name])).toEqual([
      ['col-1', 'L-1'],
      ['col-2', 'L-2'],
      ['col-7', '34'],
      ['col-6', 'EndFull'],
      ['col-3', 'A'],
      ['col-4', 'B'],
      ['col-5', 'C'],
    ]);
    expect(again.workspace.plots).toEqual(ws.plots);
    expect(again.message).toBe('Updated "Data 2" from FlowFRET: 7 values in 7 groups (1 new)');
    expect(SigCurveWorkspaceSchema.safeParse(again.workspace).success).toBe(true);
  });

  it('keep a selection apart from all values: the same groups fill its graph, other groups make a new one', async () => {
    let ws = applySentValues(emptyFigure(), 'fig', await link({ NT: [1], CT: [2], IQ: [3] }), { stamp: 'all' })!.workspace;
    const some = applySentValues(ws, 'fig', await link({ NT: [1], CT: [2] }, { part: true, title: 'Ka values, selected' }), { stamp: 'sel' })!;
    expect(some.panelId).toBe('panel-sel');
    ws = some.workspace;
    expect(ws.tables.map((t) => t.name)).toEqual(['Ka values', 'Ka values, selected']);
    const same = applySentValues(ws, 'fig', await link({ CT: [5], NT: [4] }, { part: true }), { stamp: 'sel2' })!;
    expect(same.tableId).toBe('tbl-column-sel');
    const others = applySentValues(ws, 'fig', await link({ NT: [1], IQ: [2] }, { part: true, title: 'Ka values, selected' }), { stamp: 'sel3' })!;
    expect(others.workspace.tables.map((t) => t.name)).toEqual(['Ka values', 'Ka values, selected', 'Ka values, selected 2']);
    // All values still go to their own table, whatever groups they hold now.
    expect(applySentValues(ws, 'fig', await link({ NT: [9] }), { stamp: 'x' })!.tableId).toBe('tbl-column-all');
  });

  it('fill the graph they are dropped on, when it holds such values', async () => {
    let ws = applySentValues(emptyFigure(), 'fig', await link({ NT: [1], CT: [2] }, { part: true }), { stamp: 'a' })!.workspace;
    // A graph the user made by hand from copied values, and one of something else.
    const byHand = applySentValues(ws, 'fig', { app: 'Hand', kind: 'values', key: 'k', table: { title: 'Typed', columns: [{ name: 'NT', values: [1] }, { name: 'IQ', values: [2] }] } }, { stamp: 'b' })!;
    ws = { ...byHand.workspace, tables: byHand.workspace.tables.map((t) => (t.id === 'tbl-column-b' ? { ...t, metadata: undefined } : t)) };
    const other = applySentValues(ws, 'fig', { app: 'Hand', kind: 'values', key: 'k2', table: { title: 'Weights', columns: [{ name: 'Mouse', values: [20] }] } }, { stamp: 'c' })!;
    ws = { ...other.workspace, tables: other.workspace.tables.map((t) => (t.id === 'tbl-column-c' ? { ...t, metadata: undefined } : t)) };
    const [pa, pb, pc] = ws.layouts[0].panels;
    const on = (p: typeof pa) => ({ x: p.xMm + p.widthMm / 2, y: p.yMm + p.heightMm / 2 });
    const sent = await link({ NT: [8], IQ: [9], CT: [7] }, { part: true });
    expect(sentValuesTable(ws, ws.layouts[0], sent, on(pa))?.id).toBe('tbl-column-a');
    expect(sentValuesTable(ws, ws.layouts[0], sent, on(pb))?.id).toBe('tbl-column-b');
    expect(sentValuesTable(ws, ws.layouts[0], sent, on(pc))).toBeUndefined();
    expect(sentValuesTable(ws, ws.layouts[0], sent)).toBeUndefined();
    const filled = applySentValues(ws, 'fig', sent, { stamp: 'd', atMm: on(pb) })!;
    expect(filled.workspace.tables.find((t) => t.id === 'tbl-column-b')).toMatchObject({ metadata: { sentFromApp: 'FlowFRET', sentFromPart: true } });
    expect(filled.workspace.layouts[0].panels).toHaveLength(3);
  });
});
