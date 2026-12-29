/** A made-up project whose figure has every kind of panel a source can be traced for. */
import { createTraceSet } from '@sigcurve/stat-core';
import {
  createDefaultLayoutSpec,
  createDefaultPlotSpec,
  createEmptyWorkspace,
  type ColumnTable,
  type SigCurveWorkspace,
  type WorkspaceAsset,
  type XYTable,
} from '@sigcurve/stat-core/schema';

const NOW = '2026-01-15T12:00:00.000Z';
const b64 = (s: string) => Buffer.from(s, 'utf8').toString('base64');

/** A made-up drawing: two lines and two words. */
const DRAWING = {
  viewBox: { x: 0, y: 0, width: 40, height: 30 },
  intrinsicWidthMm: 40,
  intrinsicHeightMm: 30,
  items: [
    { type: 'path', stroke: { paint: { type: 'solid', color: '#000000' }, width: 0.3 }, commands: [{ op: 'M', x: 5, y: 5 }, { op: 'L', x: 5, y: 25 }] },
    { type: 'path', stroke: { paint: { type: 'solid', color: '#000000' }, width: 0.3 }, commands: [{ op: 'M', x: 5, y: 25 }, { op: 'L', x: 35, y: 25 }] },
    { type: 'text', x: 20, y: 29, text: 'Time (s)', fontSize: 3, anchor: 'middle', fill: { type: 'solid', color: '#000000' } },
    { type: 'text', x: 20, y: 4, text: 'Open probability', fontSize: 3, anchor: 'middle', fill: { type: 'solid', color: '#000000' } },
  ],
};

export function project(): SigCurveWorkspace {
  const ws = createEmptyWorkspace({ id: 'ws-src', name: 'Bench check', now: NOW });
  const viability: ColumnTable = {
    id: 'tbl-col',
    name: 'Viability',
    kind: 'column',
    yTitle: 'Viability',
    columns: [
      { id: 'c-ctrl', name: 'Control', values: [1, 2, 3, 4] },
      { id: 'c-drug', name: 'Drug', values: [5, 6, 7, 100] },
    ],
    exclusions: [
      { id: 'ex-1', cellRef: { columnId: 'c-drug', subcolumnIndex: 0, rowIndex: 3 }, active: true, source: 'manual', reason: 'Bubble in the well', timestamp: NOW },
    ],
  };
  // Three readings at each dose; the last dose is noisy, so 1/SD² gives it little weight.
  const dose: XYTable = {
    id: 'tbl-xy',
    name: 'Dose line',
    kind: 'xy',
    xTitle: 'Dose',
    xFormat: 'numbers',
    xValues: [1, 2, 3, 4, 5, 6, 7, 8],
    subcolumnFormat: 'replicates',
    subcolumnCount: 3,
    series: [
      {
        id: 's-a',
        name: 'Set A',
        subcolumns: [
          [5.1, 8.2, 10.9, 14.3, 16.8, 20.1, 23.2, 20.0],
          [4.8, 7.9, 11.2, 13.8, 17.3, 19.7, 22.6, 38.0],
          [5.3, 8.0, 11.0, 14.0, 17.1, 20.4, 23.1, 62.0],
        ],
      },
    ],
    exclusions: [],
  };
  ws.tables.push(viability, dose);
  ws.transforms.push({ id: 'tx-log', name: 'Log of viability', sourceId: 'tbl-col', enabled: true, steps: [{ id: 'st-1', kind: 'log10', target: 'y' }] });
  ws.analyses.push(
    { id: 'an-w', name: 'Weighted line', sourceId: 'tbl-xy', enabled: true, spec: { kind: 'nonlinear_regression', equationId: 'linear', ciMethod: 'asymptotic', weighting: '1/SD2' } },
    { id: 'an-off', name: 'Plain line', sourceId: 'tbl-xy', enabled: false, spec: { kind: 'nonlinear_regression', equationId: 'linear', ciMethod: 'asymptotic' } },
  );
  ws.assets = [
    { id: 'pic', name: 'blot-lanes.tif', mimeType: 'image/png', sourceMimeType: 'image/tiff', widthPx: 1200, heightPx: 800, data: '' },
    { id: 'svg', name: 'gating.svg', mimeType: 'image/svg+xml', data: b64('<svg/>') } as WorkspaceAsset,
    { id: 'vec', name: 'gating.svg', mimeType: 'application/vnd.sigcurve.vector+json', data: b64(JSON.stringify(DRAWING)) } as WorkspaceAsset,
  ];
  ws.traceSets = [
    createTraceSet({ id: 'tr-1', name: 'cell-07', samplingInterval: 0.5, timeUnit: 'ms', channels: [{ name: 'Im', unit: 'pA', sweeps: [[1, 2, 3], [4, 5, 6]] }] }),
  ];
  ws.plots.push(
    createDefaultPlotSpec({ id: 'plot-col', name: 'Viability graph', sourceId: 'tx-log', kind: 'column' }),
    { ...createDefaultPlotSpec({ id: 'plot-xy', name: 'Dose graph', sourceId: 'tbl-xy', kind: 'xy' }), analysisIds: ['an-w', 'an-off'] },
    createDefaultPlotSpec({ id: 'plot-tr', name: 'Current trace', sourceId: 'tr-1', kind: 'trace' }),
  );
  const layout = createDefaultLayoutSpec({ id: 'fig-1', name: 'Figure 1', journalPreset: 'nature-2col' });
  layout.panels.push(
    { id: 'p-col', plotId: 'plot-col', xMm: 0, yMm: 0, widthMm: 50, heightMm: 40 },
    { id: 'p-xy', plotId: 'plot-xy', xMm: 55, yMm: 0, widthMm: 50, heightMm: 40 },
    { id: 'p-pic', plotId: '', xMm: 110, yMm: 0, widthMm: 50, heightMm: 40, content: { kind: 'image', assetId: 'pic', crop: { left: 0.1, top: 0, right: 0.1, bottom: 0 } } },
    {
      id: 'p-draw',
      plotId: '',
      xMm: 0,
      yMm: 45,
      widthMm: 40,
      heightMm: 30,
      content: { kind: 'diagram', assetId: 'svg', drawingAssetId: 'vec', fit: 'contain', edits: [{ piece: '3', was: 't:Open probability', text: 'Open probability (Po)' }] },
    },
    { id: 'p-tr', plotId: 'plot-tr', xMm: 45, yMm: 45, widthMm: 50, heightMm: 30 },
    { id: 'p-gone', plotId: 'plot-missing', xMm: 100, yMm: 45, widthMm: 50, heightMm: 30 },
  );
  ws.layouts.push(layout);
  return ws;
}
