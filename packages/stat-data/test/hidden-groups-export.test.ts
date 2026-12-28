/** Source data and figure legends of a graph with hidden or renamed groups say what it shows. */
import { describe, expect, it } from 'vitest';
import { createDefaultLayoutSpec, createEmptyWorkspace, type DataTable, type PlotSpec, type SigCurveWorkspace } from '@sigcurve/stat-core/schema';
import { evaluateWorkspace, graphSeries } from '@sigcurve/stat-core';
import { checkFigure } from '../src/export/figure-check.js';
import { draftFigureLegend } from '../src/export/figure-legend.js';
import { buildFigureSourceData } from '../src/export/source-data.js';
import { graphSamples } from '../../stat-core/test/support/graph-samples.js';

const samples = graphSamples();

function figureOf(plot: PlotSpec, table: DataTable): SigCurveWorkspace {
  const ws = createEmptyWorkspace({ id: 'ws', name: 'Hidden groups', now: '2026-01-01T00:00:00.000Z' });
  const layout = createDefaultLayoutSpec({ id: 'fig', name: 'Figure 1' });
  // The panel has a place and a size: a graph drawn into no size has nowhere to put its points.
  layout.panels = [{ id: 'panel', label: 'A', plotId: plot.id, row: 0, col: 0, rowSpan: 1, colSpan: 1, xMm: 10, yMm: 10, widthMm: 80, heightMm: 60 } as (typeof layout.panels)[number]];
  return { ...ws, tables: [table], plots: [plot], layouts: [layout] };
}
/** Everything written on the panel's sheet, one cell a line. */
const sheetOf = (ws: SigCurveWorkspace) => buildFigureSourceData(ws, 'fig').workbook.sheets[1]!.rows.flat().map((c) => (c && typeof c === 'object' && 'value' in c ? c.value : c)).join('\n');

describe('exports of a graph without all of its groups', () => {
  it.each(['contingency', 'grouped, bar_points_sd', 'ROC', 'Q–Q', 'pie'])('%s: the figure check names groups that look alike as the graph does', (name) => {
    const g = samples[name]!;
    const [a, b] = graphSeries(g.plot, g.table, g.results);
    // Red and green, which many readers cannot tell apart.
    const plot: PlotSpec = {
      ...g.plot,
      analysisIds: g.results.length ? ['an'] : [],
      seriesStyles: [{ seriesId: a!.id, color: '#b0452f' }, { seriesId: b!.id, color: '#6b7a1e', label: 'Renamed' }],
    };
    const ws = figureOf(plot, g.table);
    const snapshot = evaluateWorkspace(ws, { generateMethods: false, now: ws.updatedAt }).snapshot;
    const issues = checkFigure({ ...ws, computedSnapshot: { ...snapshot, results: g.results.length ? { an: g.results[0]! } : {} } }, 'fig');
    expect(issues.find((x) => x.code === 'colours_alike')?.detail).toContain(`${a!.name} and Renamed`);
  });

  it.each([
    ['column, bar_points_sd', 'a', 'Ga', 'b'],
    ['grouped, bar_points_sd', 'a', 'Ga', 'b'],
    ['nested', 'a', 'Ga', 'b'],
    ['survival', 'a', 'Arm a', 'b'],
    ['contingency', 'a', 'Ta', 'b'],
    ['XY', 'a', 'Sa', 'b'],
    ['columns of several variables', 'v1', 'V1', 'v2'],
  ])('%s: names the hidden group once, and not in the legend', (name, hiddenId, hiddenName, otherId) => {
    const g = samples[name]!;
    const word = new RegExp(`\\b${hiddenName}\\b`, 'g');
    const plot: PlotSpec = { ...g.plot, seriesStyles: [{ seriesId: hiddenId, visible: false }, { seriesId: otherId, label: 'Renamed' }] };
    const sheet = sheetOf(figureOf(plot, g.table));
    expect(sheet).toContain(`Hidden data sets (not plotted, not listed): ${hiddenName}`);
    expect(sheet.match(word)).toHaveLength(1);
    const legend = draftFigureLegend(figureOf(plot, g.table), 'fig').text;
    expect(legend).not.toMatch(word);
    if (/column,|grouped|nested|survival|XY/.test(name)) expect(legend).toContain('Renamed');
    expect(sheetOf(figureOf(g.plot, g.table))).not.toContain('Hidden data sets');
  });
});
