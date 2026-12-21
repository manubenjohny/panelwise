import { describe, expect, it } from 'vitest';
import { createTracePlotSpec, createTraceSet } from '@sigcurve/stat-core';
import {
  createDefaultLayoutSpec,
  createDefaultPlotSpec,
  createEmptyWorkspace,
  parseWorkspace,
  type ColumnTable,
  type SigCurveWorkspace,
} from '@sigcurve/stat-core/schema';
import { createMultiPanelShowcaseWorkspace, createRocDiagnosticWorkspace } from '../src/fixtures/index.js';
import { draftFigureLegend, figureLegendText, figureNumberAndTitle } from '../src/export/figure-legend.js';
import { buildFigureSourceData } from '../src/export/source-data.js';
import { readXlsxWorkbook } from '../src/codecs/xlsx.js';

const NOW = '2026-03-01T12:00:00.000Z';

/** Column graph with a t test (stars), a picture, a recording and a structure. */
function buildLabWorkspace(): SigCurveWorkspace {
  const ws = createEmptyWorkspace({ id: 'ws-legend', name: 'Legend test', now: NOW });
  const table: ColumnTable = {
    id: 'tbl-amp',
    name: 'EPSC amplitude',
    kind: 'column',
    yTitle: 'EPSC amplitude',
    yUnits: 'pA',
    columns: [
      { id: 'c-ctrl', name: 'Control', values: [50, 55, 60, 52, 58, 61, 57, 54] },
      { id: 'c-ttx', name: 'TTX', values: [20, 22, 25, 19, 23, 21, 24, 200, 18] },
    ],
    exclusions: [
      {
        id: 'ex-1',
        cellRef: { columnId: 'c-ttx', subcolumnIndex: 0, rowIndex: 7 },
        active: true,
        source: 'rout',
        ruleDetail: 'ROUT (Q = 1%, residual z = 6.1)',
        reason: 'Outlier',
        timestamp: NOW,
      },
    ],
  };
  ws.tables.push(table);
  ws.analyses.push({
    id: 'an-t',
    name: 'Control vs TTX',
    sourceId: table.id,
    spec: { kind: 'two_sample_test', method: 'welch_t', groupAId: 'c-ctrl', groupBId: 'c-ttx' },
    enabled: true,
  });
  const plot = createDefaultPlotSpec({
    id: 'plot-amp',
    name: 'Amplitude',
    sourceId: table.id,
    kind: 'column',
    representation: 'points_mean_sem',
    errorBar: 'sem',
    analysisIds: ['an-t'],
    yTitle: 'EPSC amplitude (pA)',
  });
  plot.defaultBracketLabelMode = 'stars';
  ws.plots.push(plot);

  const set = createTraceSet({
    id: 'tr-1',
    name: 'cell3.abf',
    cellId: 'cell 3',
    group: 'Control',
    samplingInterval: 0.1,
    timeUnit: 'ms',
    channels: [
      {
        name: 'Im',
        unit: 'pA',
        sweeps: Array.from({ length: 5 }, (_, s) => Array.from({ length: 400 }, (_, i) => -100 * Math.exp(-i / 50) * (1 + s * 0.05))),
      },
    ],
    processing: [{ id: 'avg', kind: 'average', error: 'sem' }],
  });
  ws.traceSets = [set];
  ws.plots.push(createTracePlotSpec(set, { id: 'plot-trace' }));

  const layout = createDefaultLayoutSpec({ id: 'fig-2', name: 'Figure 2: Synaptic block by TTX', journalPreset: 'double' });
  layout.panels.push(
    { id: 'p-trace', plotId: 'plot-trace', xMm: 4, yMm: 4, widthMm: 60, heightMm: 45 },
    { id: 'p-amp', plotId: 'plot-amp', xMm: 70, yMm: 4, widthMm: 50, heightMm: 45 },
    {
      id: 'p-pic',
      plotId: '',
      xMm: 124,
      yMm: 4,
      widthMm: 46,
      heightMm: 45,
      content: {
        kind: 'image',
        assetId: 'asset-merge',
        channels: [
          { id: 'ch1', assetId: 'asset-dapi', name: 'DAPI', color: '#0000FF', min: 0, max: 4095 },
          { id: 'ch2', assetId: 'asset-gfp', name: 'GFP', color: '#00FF00', min: 0, max: 4095 },
        ],
        scaleBar: { visible: true, umPerPixel: 0.5, lengthUm: 50 },
      },
    },
    {
      id: 'p-mol',
      plotId: '',
      xMm: 4,
      yMm: 55,
      widthMm: 40,
      heightMm: 30,
      content: {
        kind: 'molecule',
        input: 'CC(=O)Oc1ccccc1C(=O)O',
        format: 'smiles',
        caption: 'Aspirin',
        structure: { atoms: [{ el: 'C', x: 0, y: 0 }, { el: 'O', x: 1, y: 0 }], bonds: [{ a: 0, b: 1, order: 1 }] },
      },
    },
  );
  ws.layouts.push(layout);
  return ws;
}

describe('draftFigureLegend', () => {
  it('drafts the showcase fixture legend panel by panel', () => {
    const ws = createMultiPanelShowcaseWorkspace();
    const d = draftFigureLegend(ws, 'layout-fig1');
    expect(d.heading).toBe('Figure 1');
    expect(d.title).toBe('Pharmacology & Cell Migration');
    expect(d.text.startsWith('Figure 1. Pharmacology & Cell Migration. (a) ')).toBe(true);
    expect(d.panels.map((p) => p.letter)).toEqual(['a', 'b']);

    const [a, b] = d.panels;
    // XY graph: axes, error bars, n per point, the fitted curve, the ROUT exclusion.
    expect(a!.text).toContain('against log₁₀ [Inhibitor]');
    expect(a!.text).toContain('Mean ± SD; n = 2–3 per point.');
    expect(a!.text).toMatch(/Lines, .*4PL.* fit\./);
    expect(a!.text).toContain('1 value excluded as an outlier (ROUT, Q = 1%).');
    // Nested SuperPlot: values from N donors, the nested test with its post hoc test.
    expect(b!.text).toContain('n = 30 values from 3 donors per group');
    expect(b!.text).toContain("Nested one-way ANOVA with Tukey's multiple comparisons test");
    expect(b!.showsStatistics).toBe(true);
    expect(b!.nText).toBeDefined();
    expect(d.text.indexOf('(a)')).toBeLessThan(d.text.indexOf('(b)'));
  });

  it('describes graphs, recordings, pictures and structures in letter order', () => {
    const ws = buildLabWorkspace();
    const d = draftFigureLegend(ws, 'fig-2');
    expect(d.heading).toBe('Figure 2');
    expect(d.title).toBe('Synaptic block by TTX');
    expect(d.panels.map((p) => [p.letter, p.kind])).toEqual([
      ['a', 'recording'],
      ['b', 'graph'],
      ['c', 'picture'],
      ['d', 'structure'],
    ]);
    const [trace, graph, pic, mol] = d.panels;
    expect(trace!.text).toContain('Recording from cell 3, Control: mean of 5 sweeps ± SEM (shaded).');
    expect(trace!.text).toMatch(/Scale bars, [\d.]+ pA and [\d.]+ ms\./);

    expect(graph!.text).toContain('EPSC amplitude for Control and TTX.');
    expect(graph!.text).toContain('Mean ± SEM, with individual values; n = 8 per group.');
    expect(graph!.text).toContain("Welch's t test");
    // Star key in GraphPad's convention (P ≤ threshold), matching the drawn stars.
    expect(graph!.text).toMatch(/\*+P ≤ 0\.0+1/);
    expect(graph!.text).toContain('1 value excluded as an outlier (ROUT, Q = 1%).');
    expect(graph!.showsStatistics).toBe(true);

    expect(pic!.text).toBe('Fluorescence image: DAPI (blue) and GFP (green); merge. Scale bar, 50 µm.');
    expect(mol!.text).toBe('Chemical structure of Aspirin.');
    expect(d.text).toContain('(c) Fluorescence image');
  });

  it('names the one sweep a recording panel shows', () => {
    const ws = buildLabWorkspace();
    const plot = ws.plots.find((p) => p.id === 'plot-trace')!;
    const set = ws.traceSets![0]!;
    plot.trace = { ...plot.trace!, sweepIds: [set.sweeps[2]!.id] };
    const trace = draftFigureLegend(ws, 'fig-2').panels[0]!;
    expect(trace.text).toContain(`Recording from cell 3, Control: one of 5 sweeps (${set.sweeps[2]!.label}).`);
    expect(trace.text).not.toContain('mean of');
  });

  it('keeps an edited legend and puts it in the source data workbook', () => {
    const ws = buildLabWorkspace();
    ws.layouts[0]!.legend = { text: 'Figure 2. My own words.', edited: true };
    // The field survives the schema check (zod strips unknown fields).
    const parsed = parseWorkspace(JSON.parse(JSON.stringify(ws)));
    expect(parsed.layouts[0]!.legend).toEqual({ text: 'Figure 2. My own words.', edited: true });

    expect(figureLegendText(parsed, 'fig-2')).toBe('Figure 2. My own words.');
    const out = buildFigureSourceData(parsed, 'fig-2');
    const wb = readXlsxWorkbook(out.bytes);
    const legendRow = wb.sheets[0]!.rows.find((r) => r[0] === 'Legend');
    expect(legendRow?.[1]).toBe('Figure 2. My own words.');
  });

  it('describes an ROC curve with its area and n', () => {
    const ws = createRocDiagnosticWorkspace();
    const layout = createDefaultLayoutSpec({ id: 'fig-roc', name: 'Figure 5', journalPreset: 'single' });
    layout.panels.push({ id: 'p', plotId: 'plot-roc', xMm: 2, yMm: 2, widthMm: 80, heightMm: 70 });
    ws.layouts.push(layout);
    const d = draftFigureLegend(ws, 'fig-roc');
    expect(d.text).toMatch(/^Figure 5\. \(a\) ROC curve: .*, area under the curve 0\.\d\d \(95% CI 0\.\d\d–[01]\.\d\d\); n = 25 controls and 25 cases\.$/);
    expect(d.panels[0]!.nText).toBe('n = 25 controls and 25 cases');
  });

  it('reads the figure number and title from the name', () => {
    expect(figureNumberAndTitle('Figure 3 — Sodium currents', 1)).toEqual({ number: '3', title: 'Sodium currents' });
    expect(figureNumberAndTitle('Fig. 4b: Ca imaging', 1)).toEqual({ number: '4b', title: 'Ca imaging' });
    expect(figureNumberAndTitle('Supplementary Figure S2', 1)).toEqual({ number: 'S2', title: '' });
    expect(figureNumberAndTitle('Sodium currents', 5)).toEqual({ number: '5', title: 'Sodium currents' });
    expect(figureNumberAndTitle('Untitled figure', 2)).toEqual({ number: '2', title: '' });
    expect(figureNumberAndTitle('Figures of merit', 6)).toEqual({ number: '6', title: 'Figures of merit' });
  });
});
