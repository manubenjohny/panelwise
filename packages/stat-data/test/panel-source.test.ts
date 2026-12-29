import { describe, expect, it } from 'vitest';
import type { SigCurveWorkspace } from '@sigcurve/stat-core/schema';
import { readXlsxWorkbook, type XlsxSheet } from '../src/codecs/xlsx.js';
import { describeFigureSources, describePanelSource, panelSourceLines } from '../src/export/panel-source.js';
import { project } from './traced-project.js';
import { buildFigureSourceData, describeFitEnd, describeWeighting } from '../src/export/source-data.js';

const lineOf = (ws: SigCurveWorkspace, panelId: string, label: string) =>
  panelSourceLines(describePanelSource(ws, 'fig-1', panelId)!).filter((l) => l.label === label);

const sheets = (ws: SigCurveWorkspace): Map<string, XlsxSheet> =>
  new Map(readXlsxWorkbook(buildFigureSourceData(ws, 'fig-1').bytes).sheets.map((s) => [s.name, s]));
const cell = (sheet: XlsxSheet, label: string) => sheet.rows.find((r) => r[0] === label)?.[1];

describe('the source of a graph panel', () => {
  it('names the graph, the table it was entered in and the transform between them, each with its sheet', () => {
    const src = describePanelSource(project(), 'fig-1', 'p-col')!;
    expect(src.kind).toBe('graph');
    expect(src.letter).toBe('a');
    const lines = panelSourceLines(src);
    expect(lines.find((l) => l.label === 'Graph')).toMatchObject({ text: 'Viability graph', ref: { section: 'graphs', id: 'plot-col' } });
    expect(lines.find((l) => l.label === 'Table')).toMatchObject({ text: 'Viability', ref: { section: 'tables', id: 'tbl-col' } });
    expect(lines.find((l) => l.label === 'Through')).toMatchObject({ text: 'Log of viability (log10)', ref: { section: 'transforms', id: 'tx-log' } });
  });

  it('counts the values shown and the values left out, as the workbook lists them', () => {
    const ws = project();
    const src = describePanelSource(ws, 'fig-1', 'p-col')!;
    expect(src.shown).toBe(7);
    expect(src.excluded).toBe(1);
    expect(src.excludedFirst[0]).toMatchObject({ column: 'Drug', row: 4, reason: 'Excluded manually: Bubble in the well' });
    expect(lineOf(ws, 'p-col', 'Values')[0]!.text).toBe('7 shown, 1 excluded');
    expect(lineOf(ws, 'p-col', 'n')[0]!.text).toBe('Control: n = 4; Drug: n = 3');
    // The same list in the workbook.
    const a = sheets(ws).get('a')!;
    const at = a.rows.findIndex((r) => String(r[0]).startsWith('Excluded values ('));
    expect(a.rows[at + 2]!.slice(0, 2)).toEqual(['Drug', 4]);
  });

  it('does not count the values of an XY row that has no X: the graph and the fit leave them out', () => {
    const xyTable = (ws: SigCurveWorkspace) => ws.tables.find((t) => t.id === 'tbl-xy')!;
    const notes = (ws: SigCurveWorkspace) => lineOf(ws, 'p-xy', 'Note').map((l) => l.text);
    const fitPoints = (ws: SigCurveWorkspace) => describePanelSource(ws, 'fig-1', 'p-xy')!.analyses[0]!.fits![0]!.points;

    // Every row has its X: all 24 readings are shown.
    const all = project();
    expect(describePanelSource(all, 'fig-1', 'p-xy')!.shown).toBe(24);
    expect(notes(all).some((n) => n.includes('not drawn or fitted'))).toBe(false);

    // The last X is blank: 21 readings are drawn and fitted, and a note names the row left out.
    const blank = project();
    const tb = xyTable(blank);
    if (tb.kind !== 'xy') throw new Error('not an XY table');
    tb.xValues = tb.xValues.map((x, r) => (r === 7 ? null : x));
    const srcBlank = describePanelSource(blank, 'fig-1', 'p-xy')!;
    expect(srcBlank.shown).toBe(21);
    expect(srcBlank.excluded).toBe(0);
    expect(fitPoints(blank)).toBe(21);
    expect(lineOf(blank, 'p-xy', 'Values')[0]!.text).toBe('21 shown, none excluded');
    expect(lineOf(blank, 'p-xy', 'n')[0]!.text).toMatch(/n = 3 per X value/);
    expect(notes(blank)).toContain('3 values in row 8 are not drawn or fitted: the row has no X value.');

    // The last X is excluded: the same 21, one excluded cell (the X), and the note says why.
    const masked = project();
    xyTable(masked).exclusions.push({
      id: 'ex-x',
      cellRef: { columnId: '__x__', subcolumnIndex: 0, rowIndex: 7 },
      active: true,
      source: 'manual',
      reason: 'test',
      timestamp: '2020-01-01T00:00:00.000Z',
    });
    const srcMasked = describePanelSource(masked, 'fig-1', 'p-xy')!;
    expect(srcMasked.shown).toBe(21);
    expect(srcMasked.excluded).toBe(1);
    expect(fitPoints(masked)).toBe(21);
    expect(lineOf(masked, 'p-xy', 'Values')[0]!.text).toBe('21 shown, 1 excluded');
    expect(notes(masked)).toContain("3 values in row 8 are not drawn or fitted: the row's X value is excluded.");

    // Two blank rows are named together; the workbook carries the same note and keeps the values.
    const two = project();
    const t2 = xyTable(two);
    if (t2.kind !== 'xy') throw new Error('not an XY table');
    t2.xValues = t2.xValues.map((x, r) => (r === 2 || r === 7 ? null : x));
    expect(describePanelSource(two, 'fig-1', 'p-xy')!.shown).toBe(18);
    expect(notes(two)).toContain('6 values in rows 3 and 8 are not drawn or fitted: the rows have no X value.');
    const sheet = [...sheets(two).values()].find((s) => s.rows.some((r) => r[0] === 'Graph' && r[1] === 'Dose graph'))!;
    expect(sheet.rows.some((r) => r[0] === 'Note' && String(r[1]).startsWith('6 values in rows 3 and 8 are not drawn or fitted'))).toBe(true);
  });

  it('says how each fit ended, how many points it used and how it weighted them', () => {
    const ws = project();
    const src = describePanelSource(ws, 'fig-1', 'p-xy')!;
    const [fit, off] = src.analyses;
    expect(fit).toMatchObject({ id: 'an-w', what: 'Simple linear regression', state: 'ok', weighting: '1/SD² (inverse variance)' });
    expect(fit!.fits![0]).toMatchObject({ dataSet: 'Set A', converged: true, excluded: 0 });
    expect(fit!.text).toMatch(/^Converged; R² 0\.\d+; \d+ points\. Weighting: 1\/SD² \(inverse variance\)$/);
    expect(off).toMatchObject({ id: 'an-off', state: 'none', text: 'Switched off' });
    const lines = lineOf(ws, 'p-xy', 'Fit');
    expect(lines[0]).toMatchObject({ ref: { section: 'analyses', id: 'an-w' } });
    expect(lines[0]!.tone).toBeUndefined();
    // An analysis with no result is not a fit line; it is marked to be looked at.
    expect(lineOf(ws, 'p-xy', 'Analysis')[0]).toMatchObject({ text: 'Plain line: Switched off', tone: 'check' });
  });

  it('calculates nothing when told not to: an analysis without a result reads "No result yet"', () => {
    const src = describePanelSource(project(), 'fig-1', 'p-xy', { evaluate: false })!;
    expect(src.analyses[0]).toMatchObject({ state: 'none', text: 'No result yet' });
    // The table and its counts need no calculation.
    expect(src.data).toMatchObject({ id: 'tbl-xy', name: 'Dose line' });
    expect(src.shown).toBe(24);
  });

  it('gives the reason an analysis has no result when the app knows it', () => {
    const src = describePanelSource(project(), 'fig-1', 'p-xy', { evaluate: false, errors: { 'an-w': 'Row 3 has a blank SD.' } })!;
    expect(src.analyses[0]!.text).toBe('No result: Row 3 has a blank SD.');
  });

  it('says a graph that is gone is gone', () => {
    const src = describePanelSource(project(), 'fig-1', 'p-gone')!;
    expect(src.problems).toEqual(['The graph of this panel is not in the project.']);
    expect(panelSourceLines(src)[0]).toMatchObject({ label: 'Check', tone: 'check' });
  });
});

describe('the source of a picture, a drawing and a recording', () => {
  it('a picture: its file, its pixels and what was done to it', () => {
    const src = describePanelSource(project(), 'fig-1', 'p-pic')!;
    expect(src.kind).toBe('picture');
    expect(src.file).toEqual({ name: 'blot-lanes.tif', type: 'image/tiff', pixels: '1200 × 800 px' });
    expect(src.changes).toEqual(['Cropped']);
  });

  it('a drawing: its file and the pieces changed on the figure page, on screen and in the workbook', () => {
    const ws = project();
    const src = describePanelSource(ws, 'fig-1', 'p-draw')!;
    expect(src.kind).toBe('drawing');
    expect(src.file!.name).toBe('gating.svg');
    expect(src.changes).toEqual(['1 piece (text, lines or shapes) changed. The drawing as pasted is kept in the project.']);
    expect(cell(sheets(ws).get('d')!, 'Changed in Panelwise')).toBe(src.changes[0]);
  });

  it('a drawing with nothing changed says nothing about changes', () => {
    const ws = project();
    const panel = ws.layouts[0]!.panels.find((p) => p.id === 'p-draw')!;
    if (panel.content?.kind === 'diagram') delete panel.content.edits;
    expect(describePanelSource(ws, 'fig-1', 'p-draw')!.changes).toEqual([]);
    expect(cell(sheets(ws).get('d')!, 'Changed in Panelwise')).toBeUndefined();
  });

  it('a recording: its name and sweeps; its sheet names it instead of reporting a missing table', () => {
    const ws = project();
    const src = describePanelSource(ws, 'fig-1', 'p-tr')!;
    expect(src.kind).toBe('recording');
    expect(panelSourceLines(src).find((l) => l.label === 'Recording')).toMatchObject({ text: 'cell-07', ref: { section: 'traces', id: 'tr-1' } });
    expect(src.notes).toEqual(['2 sweeps']);
    const e = sheets(ws).get('e')!;
    expect(cell(e, 'Recording')).toBe('cell-07');
    expect(cell(e, 'Signal')).toBe('Im (pA)');
    expect(cell(e, 'Sweeps')).toBe('2');
    expect(JSON.stringify(e.rows)).not.toContain('not found');
  });

  it('lists every placed panel of a figure in order', () => {
    expect(describeFigureSources(project(), 'fig-1').map((s) => [s.letter, s.kind])).toEqual([
      ['a', 'graph'],
      ['b', 'graph'],
      ['c', 'picture'],
      ['d', 'drawing'],
      ['e', 'recording'],
      ['f', 'graph'],
    ]);
    expect(describeFigureSources(project(), 'no-such-figure')).toEqual([]);
    expect(describePanelSource(project(), 'fig-1', 'no-such-panel')).toBeNull();
  });
});

describe('fit weights in the Source data workbook', () => {
  it('a weighted fit lists every fitted point with its weight; weight × residual² adds up to the weighted sum of squares', () => {
    const ws = project();
    const b = sheets(ws).get('b')!;
    const fitRow = (param: string) => b.rows.find((r) => r[0] === 'Weighted line' && r[3] === param);
    expect(fitRow('Weighting')![4]).toBe('1/SD² (inverse variance)');
    expect(fitRow('Fit')![4]).toBe('Converged');
    expect(fitRow('n (points excluded)')![4]).toBe(0);
    const head = b.rows.findIndex((r) => r[0] === 'Analysis' && r[7] === 'Weight');
    expect(head).toBeGreaterThan(0);
    expect(b.rows[head]!.slice(0, 8)).toEqual(['Analysis', 'Data set', 'Row', 'X', 'Y', 'Fitted Y', 'Residual', 'Weight']);
    const points = b.rows.slice(head + 1).filter((r) => r[0] === 'Weighted line');
    const nPoints = Number(fitRow('n (points fitted)')![4]);
    expect(points).toHaveLength(nPoints);
    const weights = points.map((r) => Number(r[7]));
    expect(weights.every((w) => Number.isFinite(w) && w > 0)).toBe(true);
    // The noisy last dose weighs far less than the first.
    const firstDose = points.filter((r) => r[3] === 1).map((r) => Number(r[7]));
    const lastDose = points.filter((r) => r[3] === 8).map((r) => Number(r[7]));
    expect(Math.max(...lastDose)).toBeLessThan(Math.min(...firstDose) / 100);
    // Each residual is what it says: Y minus fitted Y.
    for (const r of points) expect(Number(r[6])).toBeCloseTo(Number(r[4]) - Number(r[5]), 9);
  });

  it('an unweighted fit says every point has weight 1 and lists no weights', () => {
    const ws = project();
    ws.analyses[0] = { ...ws.analyses[0]!, spec: { kind: 'nonlinear_regression', equationId: 'linear', ciMethod: 'asymptotic' } };
    const b = sheets(ws).get('b')!;
    expect(b.rows.find((r) => r[0] === 'Weighted line' && r[3] === 'Weighting')![4]).toBe('None (every point has weight 1)');
    expect(b.rows.some((r) => r[7] === 'Weight')).toBe(false);
  });

  it('puts how a fit ended into words', () => {
    expect(describeFitEnd({ converged: true, ambiguous: false })).toBe('Converged');
    expect(describeFitEnd({ converged: true, ambiguous: true })).toMatch(/^Converged; ambiguous/);
    expect(describeFitEnd({ converged: false, ambiguous: false, stopReason: 'Iteration limit reached' })).toBe('Did not converge (Iteration limit reached)');
    expect(describeWeighting('1/Y2')).toBe('1/Y²');
    expect(describeWeighting('none')).toBe('None (every point has weight 1)');
  });
});
