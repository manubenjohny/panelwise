import { describe, expect, it } from 'vitest';
import {
  createDefaultLayoutSpec,
  createDefaultPlotSpec,
  createEmptyWorkspace,
  type ColumnTable,
  type MultipleVariablesTable,
  type PlotSpec,
  type SigCurveWorkspace,
  type XYTable,
} from '@sigcurve/stat-core/schema';
import { readXlsxWorkbook, type XlsxCellValue, type XlsxSheet } from '../src/codecs/xlsx.js';
import { buildFigureSourceData, describeErrorBars } from '../src/export/source-data.js';

const NOW = '2026-01-15T12:00:00.000Z';

const volcanoTable: MultipleVariablesTable = {
  id: 't-v',
  name: 'DE genes',
  kind: 'multiple_variables',
  exclusions: [
    { id: 'ex-v', cellRef: { columnId: 'p', subcolumnIndex: 0, rowIndex: 3 }, active: true, source: 'manual', reason: 'Low counts', timestamp: NOW },
  ],
  columns: [
    { id: 'gene', name: 'Gene', kind: 'id', values: ['Fos', 'Actb', 'Npas4', 'Bad', 'Gapdh'] },
    { id: 'fc', name: 'log2FoldChange', kind: 'numeric', values: [3, 0.1, -2, 5, null] },
    { id: 'p', name: 'pvalue', kind: 'numeric', values: [0.001, 0.8, 0, 1e-9, 0.5] },
  ],
};

const forestTable: MultipleVariablesTable = {
  id: 't-f',
  name: 'Effects',
  kind: 'multiple_variables',
  exclusions: [],
  columns: [
    { id: 'name', name: 'Study', kind: 'id', values: ['Slices', 'Mouse 1', 'Mouse 2'] },
    { id: 'or', name: 'Odds ratio', kind: 'numeric', values: [null, 1.5, 0.8] },
    { id: 'lo', name: 'Lower', kind: 'numeric', values: [null, 1.1, 0.6] },
    { id: 'hi', name: 'Upper', kind: 'numeric', values: [null, 2.0, 1.1] },
  ],
};

const spectrumTable: XYTable = {
  id: 't-s',
  name: 'MS',
  kind: 'xy',
  xTitle: 'm/z',
  xFormat: 'numbers',
  xValues: [100, 200, 300, 400],
  subcolumnFormat: 'replicates',
  subcolumnCount: 1,
  exclusions: [
    { id: 'ex-s', cellRef: { columnId: 's', subcolumnIndex: 0, rowIndex: 3 }, active: true, source: 'manual', timestamp: NOW },
  ],
  series: [{ id: 's', name: 'Intensity', subcolumns: [[50, 200, 20, 999]] }],
};

const rasterTable: ColumnTable = {
  id: 't-r',
  name: 'Spikes',
  kind: 'column',
  yTitle: 'Time',
  yUnits: 's',
  exclusions: [],
  columns: [
    { id: 'c1', name: 'Trial 1', values: [0.5, 0.1] },
    { id: 'c2', name: 'Trial 2', values: [0.05, 0.2, 0.3] },
  ],
};

const heatmapTable: MultipleVariablesTable = {
  id: 't-h',
  name: 'Cells',
  kind: 'multiple_variables',
  exclusions: [],
  columns: [
    { id: 'cell', name: 'Cell', kind: 'id', values: ['A', 'B', 'C', 'D'] },
    { id: 'x', name: 'X', kind: 'numeric', values: [10, 0, 11, 1] },
    { id: 'y', name: 'Y', kind: 'numeric', values: [0, 5, 1, 4] },
    { id: 'z', name: 'Z', kind: 'numeric', values: [10, 0, 10, 1] },
  ],
};

function plot(id: string, sourceId: string, kind: PlotSpec['kind'], patch: Partial<PlotSpec> = {}): PlotSpec {
  return { ...createDefaultPlotSpec({ id, name: `${kind} graph`, sourceId, kind }), ...patch };
}

function workspace(): SigCurveWorkspace {
  const ws = createEmptyWorkspace({ id: 'ws-fig', name: 'Figure graphs', now: NOW });
  ws.tables.push(volcanoTable, forestTable, spectrumTable, rasterTable, heatmapTable);
  ws.plots.push(
    plot('p-v', 't-v', 'volcano'),
    plot('p-f', 't-f', 'forest'),
    plot('p-s', 't-s', 'spectrum', { spectrum: { labelTop: 2 } }),
    plot('p-r', 't-r', 'raster', { raster: { sort: 'count', stimulus: { start: 0, end: 0.25, label: 'Light' } } }),
    plot('p-h', 't-h', 'heatmap', { heatmap: { values: 'table', cluster: 'both' } }),
  );
  const layout = createDefaultLayoutSpec({ id: 'layout-1', name: 'Figure 2' });
  ['p-v', 'p-f', 'p-s', 'p-r', 'p-h'].forEach((plotId, i) =>
    layout.panels.push({ id: `panel-${i}`, plotId, xMm: (i % 3) * 60, yMm: Math.floor(i / 3) * 55, widthMm: 58, heightMm: 50, zIndex: i }),
  );
  ws.layouts.push(layout);
  return ws;
}

function sheets(mode?: 'mark'): Map<string, XlsxSheet> {
  const res = buildFigureSourceData(workspace(), 'layout-1', mode ? { exclusions: mode } : {});
  return new Map(readXlsxWorkbook(res.bytes).sheets.map((s) => [s.name, s]));
}
const header = (s: XlsxSheet, label: string) => s.rows.find((r) => r[0] === label)?.[1];
const notes = (s: XlsxSheet) => s.rows.filter((r) => r[0] === 'Note').map((r) => r[1]);
const block = (s: XlsxSheet, first: string) => {
  const i = s.rows.findIndex((r) => r[0] === first);
  const out: XlsxCellValue[][] = [];
  for (let k = i; k >= 0 && k < s.rows.length && s.rows[k]!.some((c) => c !== null); k++) {
    const r = [...s.rows[k]!];
    while (r.length && r[r.length - 1] === null) r.pop();
    out.push(r);
  }
  return out;
};

describe('source data of volcano, forest, spectrum and raster graphs', () => {
  it('volcano: every row with its −log10 P, status and label; excluded rows listed', () => {
    const a = sheets().get('a')!;
    expect(header(a, 'Graph type')).toBe('Volcano plot');
    expect(header(a, 'Error bars')).toBe('None (one point per row)');
    expect(block(a, 'Row')).toEqual([
      ['Row', 'Gene', 'log2FoldChange', 'pvalue', '−log10 P (drawn)', 'Status', 'Labelled'],
      [1, 'Fos', 3, 0.001, 3, 'Up', 'yes'],
      [2, 'Actb', 0.1, 0.8, 0.09691, 'Not significant'],
      [3, 'Npas4', -2, 0, 3, 'Down', 'yes'],
      [4, 'Bad', 5, null, null, 'Not drawn (excluded)'],
      [5, 'Gapdh', null, 0.5, null, 'Not drawn (missing or invalid value)'],
    ]);
    expect(notes(a)).toContain('Hits: P < 0.05 and |fold change| ≥ 1; 1 up, 1 down, 1 not significant.');
    expect(notes(a)).toContain('1 P value of 0 drawn at the highest finite −log10 P.');
    expect(block(a, 'Column')).toEqual([['Column', 'Row', 'Value', 'Reason'], ['pvalue', 4, 1e-9, 'Excluded manually: Low counts']]);
  });

  it('forest: rows top to bottom with the interval as printed', () => {
    const b = sheets().get('b')!;
    expect(header(b, 'Graph type')).toBe('Forest plot');
    expect(header(b, 'Error bars')).toBe('Estimate with interval from Lower to Upper');
    expect(block(b, 'Row (top to bottom)')).toEqual([
      ['Row (top to bottom)', 'Study', 'Odds ratio', 'Lower', 'Upper', 'Shown as'],
      [1, 'Slices', null, null, null, 'Heading'],
      [2, 'Mouse 1', 1.5, 1.1, 2, '1.50 [1.10, 2.00]'],
      [3, 'Mouse 2', 0.8, 0.6, 1.1, '0.80 [0.60, 1.10]'],
    ]);
    expect(notes(b)).toEqual(expect.arrayContaining(['Reference line at 1.', 'Estimates on a logarithmic axis.']));
  });

  it('spectrum: points by m/z, relative intensity and which peaks are labelled', () => {
    const c = sheets().get('c')!;
    expect(header(c, 'Graph type')).toBe('Mass spectrum');
    expect(block(c, 'Row')).toEqual([
      ['Row', 'm/z', 'Intensity', 'Relative intensity (%)', 'Labelled'],
      [1, 100, 50, 25, 'yes'],
      [2, 200, 200, 100, 'yes'],
      [3, 300, 20, 10],
    ]);
    expect(notes(c)).toContain('Base peak (100%): m/z 200, Intensity 200.');
    expect(block(c, 'Column')).toEqual([['Column', 'Row', 'Value', 'Reason'], ['Intensity', 4, 999, 'Excluded manually']]);
    // Marked in place when asked.
    const marked = sheets('mark').get('c')!;
    expect(block(marked, 'Row').at(-1)).toEqual([4, 400, '999 (excluded)']);
  });

  it('raster: rows in drawn order with their event times', () => {
    const d = sheets().get('d')!;
    expect(header(d, 'Graph type')).toBe('Event raster');
    expect(block(d, 'Row (top to bottom)')).toEqual([
      ['Row (top to bottom)', 'Column', 'Events drawn', 'Event times (s)'],
      [1, 'Trial 2', 3, 0.05, 0.2, 0.3],
      [2, 'Trial 1', 2, 0.1, 0.5],
    ]);
    expect(notes(d)).toEqual(expect.arrayContaining(['Rows sorted by number of events.', 'Shaded window: 0–0.25 s (Light).']));
  });

  it('clustered heatmap: lists the drawn order of rows and columns', () => {
    const e = sheets().get('e')!;
    const i = e.rows.findIndex((r) => typeof r[0] === 'string' && r[0].startsWith('Drawn order'));
    expect(e.rows[i]![0]).toBe('Drawn order: rows and columns clustered by average linkage, Euclidean distance');
    expect(block(e, 'Position')).toEqual([
      ['Position', 'Row (top to bottom)', 'Column (left to right)'],
      [1, 'A', 'X'],
      [2, 'C', 'Z'],
      [3, 'B', 'Y'],
      [4, 'D'],
    ]);
  });

  it('describes error bars for the figure legend', () => {
    expect(describeErrorBars(plot('x', 't-r', 'raster'), rasterTable)).toBe('None (one tick per event)');
    expect(describeErrorBars(plot('x', 't-s', 'spectrum'), spectrumTable)).toBe('None (one stick per m/z)');
  });
});
