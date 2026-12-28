import { describe, expect, it } from 'vitest';
import {
  createDefaultLayoutSpec,
  createDefaultPlotSpec,
  createEmptyWorkspace,
  type ColumnTable,
  type GroupedTable,
  type NestedTable,
  type SigCurveWorkspace,
  type XYTable,
} from '@sigcurve/stat-core/schema';
import { readXlsxWorkbook, type XlsxCellValue, type XlsxSheet } from '../src/codecs/xlsx.js';
import { createMultiPanelShowcaseWorkspace } from '../src/fixtures/index.js';
import { buildFigureSourceData } from '../src/export/source-data.js';

const NOW = '2026-01-15T12:00:00.000Z';

function buildWorkspace(): SigCurveWorkspace {
  const ws = createEmptyWorkspace({ id: 'ws-src', name: 'Source data test', now: NOW });

  const columnTable: ColumnTable = {
    id: 'tbl-col',
    name: 'Viability',
    kind: 'column',
    yTitle: 'Viability',
    columns: [
      { id: 'c-ctrl', name: 'Control', values: [1, 2, 3, 4] },
      { id: 'c-drug', name: 'Drug', values: [5, 6, 7, 100] },
    ],
    exclusions: [
      {
        id: 'ex-1',
        cellRef: { columnId: 'c-drug', subcolumnIndex: 0, rowIndex: 3 },
        active: true,
        source: 'manual',
        reason: 'Pipetting error',
        timestamp: NOW,
      },
      {
        // Inactive exclusions are ignored.
        id: 'ex-2',
        cellRef: { columnId: 'c-ctrl', subcolumnIndex: 0, rowIndex: 0 },
        active: false,
        source: 'manual',
        reason: 'Toggled back on',
        timestamp: NOW,
      },
    ],
  };

  const groupedTable: GroupedTable = {
    id: 'tbl-grp',
    name: 'Expression',
    kind: 'grouped',
    rowFactorName: 'Day',
    rowLabels: ['Day 1', 'Day 2'],
    subcolumnFormat: 'replicates',
    subcolumnCount: 2,
    groups: [
      // subcolumns[replicate][row]
      { id: 'g-wt', name: 'WT', subcolumns: [[1, 3], [2, 4]] },
      { id: 'g-ko', name: 'KO', subcolumns: [[5, 7], [6, 9]] },
    ],
    exclusions: [],
  };

  const xyTable: XYTable = {
    id: 'tbl-xy',
    name: 'Dose response',
    kind: 'xy',
    xTitle: 'Dose',
    xUnits: 'µM',
    xFormat: 'numbers',
    xValues: [0, 1, 2],
    subcolumnFormat: 'replicates',
    subcolumnCount: 2,
    series: [
      { id: 's-resp', name: 'Response', subcolumns: [[1, 2, 3], [3, 6, 5]] },
      { id: 's-hidden', name: 'Hidden set', subcolumns: [[9, 9, 9], [9, 9, 9]] },
    ],
    exclusions: [],
  };

  ws.tables.push(columnTable, groupedTable, xyTable);

  ws.assets = [
    {
      id: 'asset-img',
      name: 'cortex_dapi.tif',
      mimeType: 'image/png',
      sourceMimeType: 'image/tiff',
      widthPx: 1024,
      heightPx: 768,
      data: '',
    },
  ];

  ws.plots.push(
    createDefaultPlotSpec({ id: 'plot-col', name: 'Viability graph', sourceId: 'tbl-col', kind: 'column' }),
    createDefaultPlotSpec({ id: 'plot-grp', name: 'Expression graph', sourceId: 'tbl-grp', kind: 'grouped' }),
    {
      ...createDefaultPlotSpec({ id: 'plot-xy', name: 'Dose graph', sourceId: 'tbl-xy', kind: 'xy', errorBar: 'sem' }),
      seriesStyles: [{ seriesId: 's-hidden', visible: false }],
    },
  );

  const layout = createDefaultLayoutSpec({ id: 'layout-1', name: 'Figure 1', journalPreset: 'nature-2col' });
  // The place on the page sets the letters (here also the order of the list); zIndex order deliberately differs.
  layout.panels.push(
    { id: 'p-col', plotId: 'plot-col', xMm: 0, yMm: 0, widthMm: 60, heightMm: 50, zIndex: 5 },
    {
      id: 'p-text',
      plotId: '',
      xMm: 0,
      yMm: 55,
      widthMm: 60,
      heightMm: 10,
      zIndex: 0,
      content: { kind: 'text', text: 'Treatment timeline' },
    },
    {
      id: 'p-img',
      plotId: '',
      xMm: 65,
      yMm: 0,
      widthMm: 60,
      heightMm: 50,
      zIndex: 1,
      content: {
        kind: 'image',
        assetId: 'asset-img',
        scaleBar: { visible: true, umPerPixel: 0.5, lengthUm: 50 },
      },
    },
    { id: 'p-grp', plotId: 'plot-grp', xMm: 130, yMm: 0, widthMm: 50, heightMm: 50, zIndex: 3 },
    { id: 'p-xy', plotId: 'plot-xy', xMm: 0, yMm: 70, widthMm: 60, heightMm: 50, zIndex: 2 },
  );
  ws.layouts.push(layout);
  return ws;
}

function readBack(bytes: Uint8Array): Map<string, XlsxSheet> {
  const wb = readXlsxWorkbook(bytes);
  return new Map(wb.sheets.map((s) => [s.name, s]));
}

/** Index of the first row whose first cell equals `label`. */
function rowIndex(sheet: XlsxSheet, label: string): number {
  return sheet.rows.findIndex((r) => r[0] === label);
}

/** Second cell of the header row `label` (key / value header block). */
function headerValue(sheet: XlsxSheet, label: string): XlsxCellValue | undefined {
  return sheet.rows.find((r) => r[0] === label)?.[1];
}

function trimRow(row: readonly XlsxCellValue[] | undefined): XlsxCellValue[] {
  const out = [...(row ?? [])];
  while (out.length > 0 && out[out.length - 1] === null) out.pop();
  return out;
}

describe('buildFigureSourceData', () => {
  it('writes one sheet per lettered panel in panel-letter (array) order, skipping text panels', () => {
    const res = buildFigureSourceData(buildWorkspace(), 'layout-1');
    expect(res.filename).toBe('figure-1-source-data.xlsx');
    expect(res.sheetNames).toEqual(['Figure', 'a', 'b', 'c', 'd']);

    const wb = readXlsxWorkbook(res.bytes);
    expect(wb.sheets.map((s) => s.name)).toEqual(['Figure', 'a', 'b', 'c', 'd']);

    const overview = wb.sheets[0]!;
    expect(headerValue(overview, 'Source data')).toBe('Figure 1');
    const hdr = rowIndex(overview, 'Panel');
    expect(trimRow(overview.rows[hdr])).toEqual(['Panel', 'Content', 'Graph or file', 'Data table', 'Sheet']);
    const listed = overview.rows.slice(hdr + 1).map((r) => [r[0], r[2], r[3], r[4]]);
    expect(listed).toEqual([
      ['a', 'Viability graph', 'Viability', 'a'],
      ['b', 'cortex_dapi.tif', null, 'b'],
      ['c', 'Expression graph', 'Expression', 'c'],
      ['d', 'Dose graph', 'Dose response', 'd'],
    ]);
    expect(String(overview.rows[hdr + 1]![1])).toMatch(/^Column graph/);
    expect(overview.rows[hdr + 2]![1]).toBe('Image');
  });

  it('column graph: header block, raw values, excluded value blank + listed, summary from non-excluded values', () => {
    const sheets = readBack(buildFigureSourceData(buildWorkspace(), 'layout-1').bytes);
    const a = sheets.get('a')!;
    expect(headerValue(a, 'Figure')).toBe('Figure 1');
    expect(headerValue(a, 'Panel')).toBe('a');
    expect(headerValue(a, 'Graph')).toBe('Viability graph');
    expect(headerValue(a, 'Data table')).toBe('Viability');
    expect(headerValue(a, 'Error bars')).toBe('Mean ± SD');
    expect(headerValue(a, 'n per group')).toBe('Control: n = 4; Drug: n = 3');
    expect(headerValue(a, 'Excluded values')).toBe('omitted and listed below');

    const dataHeader = rowIndex(a, 'Row');
    expect(a.rows[dataHeader - 1]!.every((c) => c === null)).toBe(true); // blank row before data
    expect(trimRow(a.rows[dataHeader])).toEqual(['Row', 'Control', 'Drug']);
    expect(trimRow(a.rows[dataHeader + 1])).toEqual([1, 1, 5]);
    expect(trimRow(a.rows[dataHeader + 3])).toEqual([3, 3, 7]);
    // Excluded Drug value (row 4) is blank.
    expect(trimRow(a.rows[dataHeader + 4])).toEqual([4, 4]);
    expect(a.rows[dataHeader + 4]![2] ?? null).toBeNull();

    const sum = rowIndex(a, 'Summary (non-excluded values)');
    expect(sum).toBeGreaterThan(dataHeader);
    expect(trimRow(a.rows[sum + 1])).toEqual(['Statistic', 'Control', 'Drug']);
    const mean = a.rows[rowIndex(a, 'Mean')]!;
    expect(mean[1]).toBeCloseTo(2.5, 12);
    expect(mean[2]).toBeCloseTo(6, 12);
    const sd = a.rows[rowIndex(a, 'SD')]!;
    expect(sd[1]).toBeCloseTo(Math.sqrt(5 / 3), 12);
    expect(sd[2]).toBeCloseTo(1, 12);
    const sem = a.rows[rowIndex(a, 'SEM')]!;
    expect(sem[2]).toBeCloseTo(1 / Math.sqrt(3), 12);
    expect(trimRow(a.rows[rowIndex(a, 'n')])).toEqual(['n', 4, 3]);

    const exTitle = a.rows.findIndex((r) => typeof r[0] === 'string' && r[0].startsWith('Excluded values ('));
    expect(exTitle).toBeGreaterThan(sum);
    expect(a.rows[exTitle]![0]).toBe('Excluded values (drawn as excluded points; not used in summaries)');
    expect(trimRow(a.rows[exTitle + 1])).toEqual(['Column', 'Row', 'Value', 'Reason']);
    expect(trimRow(a.rows[exTitle + 2])).toEqual(['Drug', 4, 100, 'Excluded manually: Pipetting error']);
    expect(a.rows.length).toBe(exTitle + 3); // only the active exclusion is listed
  });

  it("titles the exclusion list 'not plotted' when the graph hides excluded points", () => {
    const ws = buildWorkspace();
    ws.plots[0]!.showExcludedPoints = false;
    const a = readBack(buildFigureSourceData(ws, 'layout-1').bytes).get('a')!;
    expect(rowIndex(a, 'Excluded values (not plotted)')).toBeGreaterThan(0);
  });

  it("'mark' mode keeps excluded values in place as text; summaries still exclude them", () => {
    const res = buildFigureSourceData(buildWorkspace(), 'layout-1', { exclusions: 'mark' });
    const a = readBack(res.bytes).get('a')!;
    expect(headerValue(a, 'Excluded values')).toBe('marked "(excluded)" in place and listed below');
    const dataHeader = rowIndex(a, 'Row');
    expect(trimRow(a.rows[dataHeader + 4])).toEqual([4, 4, '100 (excluded)']);
    expect(a.rows[rowIndex(a, 'Mean')]![2]).toBeCloseTo(6, 12);
    expect(trimRow(a.rows[rowIndex(a, 'n')])).toEqual(['n', 4, 3]);
    const overview = readBack(res.bytes).get('Figure')!;
    expect(String(headerValue(overview, 'Excluded values'))).toMatch(/marked "\(excluded\)"/);
  });

  it('image panel: file name, original type, pixel size, µm per pixel, scale bar', () => {
    const b = readBack(buildFigureSourceData(buildWorkspace(), 'layout-1').bytes).get('b')!;
    expect(headerValue(b, 'Panel')).toBe('b');
    expect(headerValue(b, 'Content')).toBe('Image');
    expect(headerValue(b, 'File name')).toBe('cortex_dapi.tif');
    expect(headerValue(b, 'Original file type')).toBe('image/tiff');
    expect(headerValue(b, 'Stored as')).toBe('image/png');
    expect(headerValue(b, 'Image size (pixels)')).toBe('1024 × 768');
    expect(headerValue(b, 'Pixel size (µm per pixel)')).toBe(0.5);
    expect(headerValue(b, 'Field of view (µm)')).toBe('512 × 384');
    expect(headerValue(b, 'Scale bar length (µm)')).toBe(50);
    expect(headerValue(b, 'Note')).toBe('Image data is not tabular; the image file is stored in the project.');
  });

  it('grouped graph: row labels + replicate subcolumns, per-row summary', () => {
    const c = readBack(buildFigureSourceData(buildWorkspace(), 'layout-1').bytes).get('c')!;
    expect(headerValue(c, 'Graph')).toBe('Expression graph');
    expect(headerValue(c, 'Excluded values')).toBe('none');
    expect(headerValue(c, 'n per group')).toBe('WT: n = 2 per row; KO: n = 2 per row');
    const dataHeader = rowIndex(c, 'Day');
    expect(trimRow(c.rows[dataHeader])).toEqual(['Day', 'WT: Rep 1', 'WT: Rep 2', 'KO: Rep 1', 'KO: Rep 2']);
    expect(trimRow(c.rows[dataHeader + 1])).toEqual(['Day 1', 1, 2, 5, 6]);
    expect(trimRow(c.rows[dataHeader + 2])).toEqual(['Day 2', 3, 4, 7, 9]);

    const sum = rowIndex(c, 'Summary (non-excluded values)');
    expect(trimRow(c.rows[sum + 1])).toEqual(['Day', 'WT: Mean', 'WT: SD', 'WT: SEM', 'WT: n', 'KO: Mean', 'KO: SD', 'KO: SEM', 'KO: n']);
    const day2 = c.rows[sum + 3]!;
    expect(day2[0]).toBe('Day 2');
    expect(day2[1]).toBeCloseTo(3.5, 12);
    expect(day2[2]).toBeCloseTo(Math.SQRT1_2, 12);
    expect(day2[4]).toBe(2);
    expect(day2[5]).toBeCloseTo(8, 12);
    expect(day2[6]).toBeCloseTo(Math.SQRT2, 12);
    expect(day2[8]).toBe(2);
    expect(rowIndex(c, 'Excluded values (not plotted)')).toBe(-1);
  });

  it('XY graph: X column + replicate subcolumns of visible data sets, per-X summary with SEM', () => {
    const d = readBack(buildFigureSourceData(buildWorkspace(), 'layout-1').bytes).get('d')!;
    expect(headerValue(d, 'Error bars')).toBe('Mean ± SEM');
    expect(String(headerValue(d, 'Note'))).toMatch(/Hidden set/);
    const dataHeader = rowIndex(d, 'Dose (µM)');
    expect(trimRow(d.rows[dataHeader])).toEqual(['Dose (µM)', 'Response: Rep 1', 'Response: Rep 2']);
    expect(trimRow(d.rows[dataHeader + 1])).toEqual([0, 1, 3]);
    expect(trimRow(d.rows[dataHeader + 3])).toEqual([2, 3, 5]);

    const sum = rowIndex(d, 'Summary (non-excluded values)');
    expect(trimRow(d.rows[sum + 1])).toEqual(['Dose (µM)', 'Response: Mean', 'Response: SD', 'Response: SEM', 'Response: n']);
    const x1 = d.rows[sum + 3]!;
    expect(x1[0]).toBe(1);
    expect(x1[1]).toBeCloseTo(4, 12);
    expect(x1[2]).toBeCloseTo(Math.sqrt(8), 12);
    expect(x1[3]).toBeCloseTo(2, 12);
    expect(x1[4]).toBe(2);
  });

  it('XY graph with row titles: a Row column leads the values and the per-X summary', () => {
    const ws = buildWorkspace();
    const t = ws.tables.find((x) => x.id === 'tbl-xy')!;
    t.rowTitles = ['cell 1', '', 'cell 3'];
    const d = readBack(buildFigureSourceData(ws, 'layout-1').bytes).get('d')!;
    const dataHeader = rowIndex(d, 'Row');
    expect(trimRow(d.rows[dataHeader])).toEqual(['Row', 'Dose (µM)', 'Response: Rep 1', 'Response: Rep 2']);
    expect(trimRow(d.rows[dataHeader + 1])).toEqual(['cell 1', 0, 1, 3]);
    // An untitled row is numbered, so every row can still be found.
    expect(trimRow(d.rows[dataHeader + 2])).toEqual([2, 1, 2, 6]);
    expect(trimRow(d.rows[dataHeader + 3])).toEqual(['cell 3', 2, 3, 5]);
    const sum = rowIndex(d, 'Summary (non-excluded values)');
    expect(trimRow(d.rows[sum + 1]).slice(0, 2)).toEqual(['Row', 'Dose (µM)']);
    expect(d.rows[sum + 2]!.slice(0, 2)).toEqual(['cell 1', 0]);
  });

  it('uses derived (transformed) values when the graph plots a transform, and names the chain', () => {
    const ws = buildWorkspace();
    ws.transforms.push({
      id: 'tx-log',
      name: 'Log of viability',
      sourceId: 'tbl-col',
      enabled: true,
      steps: [{ id: 'st-1', kind: 'log10', target: 'y' }],
    });
    ws.plots[0]!.sourceId = 'tx-log';
    const a = readBack(buildFigureSourceData(ws, 'layout-1').bytes).get('a')!;
    expect(headerValue(a, 'Data table')).toBe('Viability');
    expect(String(headerValue(a, 'Transforms'))).toMatch(/^Log of viability \(log10\)/);
    const dataHeader = rowIndex(a, 'Row');
    expect(a.rows[dataHeader + 2]![1]).toBeCloseTo(Math.log10(2), 10);
    expect(a.rows[dataHeader + 1]![2]).toBeCloseTo(Math.log10(5), 10);
  });

  it('nested table: group + replicate header rows and SuperPlot replicate means', () => {
    const ws = buildWorkspace();
    const nested: NestedTable = {
      id: 'tbl-nested',
      name: 'Migration',
      kind: 'nested',
      groups: [
        {
          id: 'n-ctrl',
          name: 'Control',
          replicates: [
            { id: 'r1', name: 'Donor 1', values: [1, 3] },
            { id: 'r2', name: 'Donor 2', values: [5, 7] },
          ],
        },
      ],
      exclusions: [],
    };
    ws.tables.push(nested);
    ws.plots.push(createDefaultPlotSpec({ id: 'plot-sp', name: 'SuperPlot', sourceId: 'tbl-nested', kind: 'superplot' }));
    // Below the other panels, so it is read last and takes the last letter.
    ws.layouts[0]!.panels.push({ id: 'p-sp', plotId: 'plot-sp', xMm: 0, yMm: 130, widthMm: 40, heightMm: 40 });
    const res = buildFigureSourceData(ws, 'layout-1');
    expect(res.sheetNames.at(-1)).toBe('e');
    const e = readBack(res.bytes).get('e')!;
    const g = rowIndex(e, 'Group');
    expect(trimRow(e.rows[g])).toEqual(['Group', 'Control', 'Control']);
    expect(trimRow(e.rows[g + 1])).toEqual(['Replicate', 'Donor 1', 'Donor 2']);
    expect(trimRow(e.rows[g + 2])).toEqual([1, 1, 5]);
    const groupSummary = rowIndex(e, 'Control');
    expect(groupSummary).toBeGreaterThan(g);
    const grand = e.rows.find((r) => r[0] === 'Control' && typeof r[1] === 'number' && r.length >= 5 && r[4] === 2)!;
    expect(grand[1]).toBeCloseTo(4, 12); // mean of donor means 2 and 6
  });

  it('adds best-fit parameters and P values of linked analyses (evaluated when no snapshot is cached)', () => {
    const res = buildFigureSourceData(createMultiPanelShowcaseWorkspace(), 'layout-fig1');
    expect(res.sheetNames).toEqual(['Figure', 'a', 'b']);
    const sheets = readBack(res.bytes);
    const a = sheets.get('a')!;
    const fits = rowIndex(a, 'Curve fits (linked analyses)');
    expect(fits).toBeGreaterThan(0);
    const logIc50 = a.rows.slice(fits).find((r) => r[3] === 'LogIC50')!;
    expect(typeof logIc50[4]).toBe('number');
    expect(logIc50[8]).toBe('95%');
    const b = sheets.get('b')!;
    const stats = rowIndex(b, 'Statistics (linked analyses)');
    expect(stats).toBeGreaterThan(0);
    expect(trimRow(b.rows[stats + 1])).toEqual(['Analysis', 'Comparison', 'Test', 'Statistic', 'Value', 'df', 'P value', 'Summary']);
    const p = b.rows[stats + 2]![6];
    expect(typeof p).toBe('number');
    expect(p as number).toBeGreaterThan(0);
    expect(p as number).toBeLessThanOrEqual(1);
  });

  it('makes sheet names unique and valid; notes missing graphs; rejects unknown figures', () => {
    const ws = buildWorkspace();
    const layout = createDefaultLayoutSpec({ id: 'layout-2', name: 'Fig. S2: [extra]' });
    layout.panels.push(
      { id: 'q1', plotId: 'plot-col', label: 'A', xMm: 0, yMm: 0, widthMm: 10, heightMm: 10 },
      { id: 'q2', plotId: 'plot-grp', label: 'a', xMm: 0, yMm: 0, widthMm: 10, heightMm: 10 },
      { id: 'q3', plotId: 'plot-missing', label: 'b/c', xMm: 0, yMm: 0, widthMm: 10, heightMm: 10 },
    );
    ws.layouts.push(layout);
    const res = buildFigureSourceData(ws, 'layout-2');
    expect(res.filename).toBe('fig-s2-extra-source-data.xlsx');
    expect(res.sheetNames).toEqual(['Figure', 'A', 'a (2)', 'b_c']);
    expect(readXlsxWorkbook(res.bytes).sheets.map((s) => s.name)).toEqual(res.sheetNames);
    const missing = readBack(res.bytes).get('b_c')!;
    expect(headerValue(missing, 'Note')).toBe('The graph shown in this panel was not found in the project.');

    expect(() => buildFigureSourceData(ws, 'nope')).toThrow(/not found/);
  });
});

describe('source data for a chemical structure', () => {
  it('lists the structure as given and its identifiers (SMILES, formula, weights, InChI)', () => {
    const ws = createEmptyWorkspace({ id: 'ws-chem', name: 'Chem', now: NOW });
    ws.layouts = [
      {
        ...createDefaultLayoutSpec({ id: 'layout-chem', name: 'Figure 1', widthMm: 85, heightMm: 40 }),
        panels: [
          {
            id: 'mol',
            plotId: '',
            xMm: 4,
            yMm: 4,
            widthMm: 30,
            heightMm: 20,
            content: {
              kind: 'molecule',
              input: 'CCO',
              format: 'smiles',
              structure: {
                atoms: [
                  { el: 'C', x: 0, y: 0, h: 3 },
                  { el: 'C', x: 0.87, y: -0.5, h: 2 },
                  { el: 'O', x: 1.73, y: 0, h: 1 },
                ],
                bonds: [
                  { a: 0, b: 1, order: 1 },
                  { a: 1, b: 2, order: 1 },
                ],
              },
              identifiers: {
                smiles: 'CCO',
                formula: 'C2H6O',
                molecularWeight: 46.069,
                exactMass: 46.0419,
                inchi: 'InChI=1S/C2H6O/c1-2-3/h3H,2H2,1H3',
                inchiKey: 'LFQSCWFLJHTTHZ-UHFFFAOYSA-N',
              },
              caption: 'ethanol',
              toolkit: 'RDKit 2026.09.3',
            },
          },
        ],
      },
    ];
    const a = readBack(buildFigureSourceData(ws, 'layout-chem').bytes).get('a')!;
    expect(headerValue(a, 'Content')).toBe('Chemical structure');
    expect(headerValue(a, 'Name')).toBe('ethanol');
    expect(headerValue(a, 'Drawn from')).toBe('SMILES');
    expect(headerValue(a, 'SMILES as given')).toBe('CCO');
    expect(headerValue(a, 'Formula')).toBe('C2H6O');
    expect(headerValue(a, 'Molecular weight (g/mol)')).toBe(46.069);
    expect(headerValue(a, 'Monoisotopic mass (Da)')).toBe(46.0419);
    expect(headerValue(a, 'InChIKey')).toBe('LFQSCWFLJHTTHZ-UHFFFAOYSA-N');
    expect(headerValue(a, 'Drawn with')).toBe('RDKit 2026.09.3');
  });

  it('lists structures placed on a panel under that panel', () => {
    const ws = createEmptyWorkspace({ id: 'ws-chem2', name: 'Chem', now: NOW });
    ws.layouts = [
      {
        ...createDefaultLayoutSpec({ id: 'layout-chem2', name: 'Figure 1', widthMm: 85, heightMm: 40 }),
        panels: [
          {
            id: 'pic',
            plotId: '',
            xMm: 4,
            yMm: 4,
            widthMm: 60,
            heightMm: 30,
            content: { kind: 'text', text: 'Reaction scheme' },
            showLabel: true,
            insets: [
              {
                id: 's1',
                cx: 0.5,
                cy: 0.5,
                content: {
                  kind: 'molecule',
                  input: 'CCO',
                  format: 'smiles',
                  structure: { atoms: [{ el: 'C', x: 0, y: 0, h: 3 }, { el: 'O', x: 1, y: 0, h: 1 }], bonds: [{ a: 0, b: 1, order: 1 }] },
                  identifiers: { formula: 'C2H6O', inchiKey: 'LFQSCWFLJHTTHZ-UHFFFAOYSA-N' },
                  caption: 'ethanol',
                },
              },
            ],
          },
        ],
      },
    ];
    const a = readBack(buildFigureSourceData(ws, 'layout-chem2').bytes).get('a')!;
    expect(headerValue(a, 'Chemical structures on this panel')).toBe(1);
    expect(headerValue(a, 'Structure 1')).toBe('ethanol');
    expect(headerValue(a, 'SMILES as given')).toBe('CCO');
    expect(headerValue(a, 'InChIKey')).toBe('LFQSCWFLJHTTHZ-UHFFFAOYSA-N');
  });
});
