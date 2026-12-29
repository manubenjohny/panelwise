/**
 * The exported R and Python scripts must do what the app does with weights, with data sets that
 * share a name, and with a data set hidden on the graph.
 *
 * These tests read the generated script text and run everywhere. The scripts are run for real,
 * against the app's numbers, in eject-numerical-parity.test.ts (where Python and R are installed).
 *
 * All numbers and names are made up.
 */
import { describe, expect, it } from 'vitest';
import { evaluateWorkspace } from '@sigcurve/stat-core';
import {
  createDefaultPlotSpec,
  createEmptyWorkspace,
  type CellExclusion,
  type NonlinearRegressionSpec,
  type SigCurveWorkspace,
  type XYTable,
} from '@sigcurve/stat-core/schema';
import { ejectToPythonScript } from '../src/export/eject-python.js';
import { ejectToRScript } from '../src/export/eject-r.js';
import {
  hiddenSeriesNames,
  hideSeriesInPythonPlot,
  withUniqueSeriesNames,
} from '../src/export/eject-series.js';

const X = [1, 2, 3, 4, 5, 6, 7, 8];
const REPS = [
  [1, 2, 3, 4, 5, 6, 7, 8],
  [1.2, 1.8, 3.1, 4.2, 5.1, 6.1, 7.2, 8.1],
  [0.9, 2.1, 3, 4, 4.8, 6, 7, 80],
];

const exclude = (columnId: string, subcolumnIndex: number, rowIndex: number): CellExclusion => ({
  id: `ex-${columnId}-${subcolumnIndex}-${rowIndex}`,
  cellRef: { columnId, subcolumnIndex, rowIndex },
  active: true,
  source: 'manual',
  reason: 'test',
  timestamp: '2020-01-01T00:00:00.000Z',
});

type Series = XYTable['series'];

function workspace(
  table: Partial<XYTable> & { series: Series },
  spec: Partial<NonlinearRegressionSpec> = {},
  hiddenIds: string[] = [],
): SigCurveWorkspace {
  const tbl = {
    id: 'tbl',
    name: 'Made-up line',
    kind: 'xy',
    xTitle: 'X',
    xFormat: 'numbers',
    xValues: X,
    yTitle: 'Y',
    subcolumnFormat: 'replicates',
    subcolumnCount: table.series[0]!.subcolumns.length,
    exclusions: [],
    ...table,
  } as XYTable;
  const ws = createEmptyWorkspace({ id: 'ws', name: 'Script check', now: '2026-01-01T00:00:00.000Z' });
  ws.tables.push(tbl);
  ws.analyses.push({
    id: 'an',
    name: 'Line',
    sourceId: 'tbl',
    enabled: true,
    spec: { kind: 'nonlinear_regression', equationId: 'linear', ciMethod: 'asymptotic', ...spec } as NonlinearRegressionSpec,
  });
  const plot = createDefaultPlotSpec({ id: 'plot', name: 'Line', sourceId: 'tbl', kind: 'xy', analysisIds: ['an'] });
  if (hiddenIds.length > 0) {
    plot.seriesStyles = hiddenIds.map((seriesId) => ({ seriesId, visible: false }));
  }
  ws.plots.push(plot);
  return ws;
}

const scripts = (ws: SigCurveWorkspace): { py: string; r: string } => ({
  py: ejectToPythonScript(ws, { analysisId: 'an' }),
  r: ejectToRScript(ws, { analysisId: 'an' }),
});

describe('1/SD² weighting on raw replicates is rebuilt in the scripts', () => {
  const ws = workspace({ series: [{ id: 's', name: 'Condition', subcolumns: REPS }] }, { weighting: '1/SD2' });
  const { py, r } = scripts(ws);

  it('gives every reading 1/SD² of its own table row instead of a weight of 1', () => {
    expect(py).toContain('row_sd = sub.groupby("row")["y"].transform("std").to_numpy(dtype=float)');
    expect(py).toContain('w = 1.0 / row_sd ** 2');
    expect(r).toContain('row_sd <- ave(sub$y, sub$row, FUN = function(v) if (length(v) > 1) stats::sd(v) else NA_real_)');
    expect(r).toContain('w <- 1 / row_sd^2');
    for (const code of [py, r]) {
      expect(code).not.toContain('every point gets weight 1');
      expect(code).not.toMatch(/w = np\.ones_like\(yv\)|w <- rep\(1, nrow\(sub\)\)/);
    }
  });

  it('carries the table row of every reading, so repeated X values stay apart', () => {
    expect(py).toContain('{"x": 8, "y": 80, "series": "Condition", "replicate": 3, "row": 8, "excluded": False},');
    expect(py).toContain('columns=["x", "y", "series", "replicate", "row", "excluded"]');
    expect(r).toMatch(/\n {2}row = c\(1, 2, 3, 4, 5, 6, 7, 8, 1, 2, [0-9, ]+\),\n {2}excluded = /);
  });

  it('stops, as the app does, at a row that cannot give an SD', () => {
    expect(py).toContain('raise SystemExit(f"1/SD^2 weighting needs at least two different replicate values at every X.');
    expect(r).toContain('stop(sprintf("1/SD^2 weighting needs at least two different replicate values at every X.');
  });

  it('leaves other weightings as they were', () => {
    const other = scripts(workspace({ series: [{ id: 's', name: 'Condition', subcolumns: REPS }] }, { weighting: '1/Y2' }));
    expect(other.py).not.toContain('row_sd');
    expect(other.r).not.toContain('row_sd');
  });
});

describe('summary tables: weights need a real error value and a whole N, and a 95% CI stays 95%', () => {
  const means = [1, 2, 3, 4, 5, 6, 7, 25];
  const errs = [1, 1, 1, 1, 1, 1, 1, 1];
  const ns = [8, 8, 8, 8, 8, 8, 8, 2];
  const summary = (subcolumnFormat: XYTable['subcolumnFormat'], alpha: number, exclusions: CellExclusion[] = []) =>
    scripts(
      workspace(
        { subcolumnFormat, subcolumnCount: 3, series: [{ id: 's', name: 'Condition', subcolumns: [means, errs, ns] }], exclusions },
        { weighting: '1/SD2', alpha },
      ),
    );

  it('turns a 95% CI half-width into an SD at 95% whatever confidence the fit reports', () => {
    for (const alpha of [0.1, 0.05, 0.01]) {
      const { py, r } = summary('mean_ci_n', alpha);
      expect(py, `alpha ${alpha}`).toContain('t_crit = stats.t.ppf(0.975, np.maximum(n_obs - 1.0, 1.0))');
      expect(r, `alpha ${alpha}`).toContain('qt(0.975, pmax(n_obs - 1, 1))');
      expect(py).not.toMatch(/t_crit = stats\.t\.ppf\(0\.9(5|95),/);
      expect(r).not.toMatch(/sd_obs \/ pmax\(qt\(0\.9(5|95),/);
    }
  });

  it('stops at a row without an error value above zero or without a whole N of 2 or more', () => {
    for (const fmt of ['mean_sd_n', 'mean_sem_n', 'mean_ci_n'] as const) {
      const { py, r } = summary(fmt, 0.05);
      expect(py).toContain('bad = ~(np.isfinite(err_v) & (err_v > 0) & np.isfinite(n_v) & (n_v >= 2) & (n_v == np.floor(n_v)))');
      expect(py).toContain('raise SystemExit(f"1/SD^2 weighting needs an error value above zero and a whole n of 2 or more at every X.');
      expect(r).toContain('bad <- !(is.finite(sub$err) & sub$err > 0 & is.finite(sub$n) & sub$n >= 2 & sub$n == floor(sub$n))');
      for (const code of [py, r]) expect(code).not.toContain('SD = 1 and n = 1 where missing');
    }
  });

  it('writes an excluded error value or N as missing, never as a number to use', () => {
    const { py, r } = summary('mean_sd_n', 0.05, [exclude('s', 1, 0), exclude('s', 2, 1)]);
    expect(py).toContain('{"x": 1, "y": 1, "err": np.nan, "n": 8, "series": "Condition", "row": 1, "excluded": False},');
    expect(py).toContain('{"x": 2, "y": 2, "err": 1, "n": np.nan, "series": "Condition", "row": 2, "excluded": False},');
    expect(r).toContain('  err = c(NA_real_, 1, 1, 1, 1, 1, 1, 1),');
    expect(r).toContain('  n = c(8, NA_real_, 8, 8, 8, 8, 8, 2),');
  });
});

describe('two data sets with the same name are analyzed one by one', () => {
  const line = (slope: number) => [X.map((x) => slope * x), X.map((x) => slope * x + 0.2), X.map((x) => slope * x - 0.2)];
  const ws = workspace({
    series: [
      { id: 'series0', name: 'Dose', subcolumns: line(1) },
      { id: 'series1', name: 'Dose', subcolumns: line(4) },
    ],
  });

  it('the app fits each of them', () => {
    const res = evaluateWorkspace(ws).snapshot.results['an'] as { fits: Array<{ seriesId: string }> };
    expect(res.fits.map((f) => f.seriesId)).toEqual(['series0', 'series1']);
  });

  it('the scripts give the second its own name and say so', () => {
    const { py, r } = scripts(ws);
    expect(py).toContain('series_order = ["Dose", "Dose (2)"]');
    expect(py.match(/"series": "Dose \(2\)"/g)).toHaveLength(24);
    expect(py.match(/"series": "Dose",/g)).toHaveLength(24);
    expect(r).toContain('levels = unique(c("Dose", "Dose (2)"))');
    for (const code of [py, r]) {
      expect(code).toContain(
        '# NOTE: more than one data set is named "Dose" in the project; one of them is called "Dose (2)" here so that each is analyzed on its own.',
      );
    }
  });

  it('keeps the start values of each with its own data set', () => {
    const snap = evaluateWorkspace(ws).snapshot;
    const { py, r } = scripts({ ...ws, computedSnapshot: snap });
    expect(py).toContain('series_order = ["Dose", "Dose (2)"]');
    expect(r).toContain('levels = unique(c("Dose", "Dose (2)"))');
  });

  it('does not rename anything when the names differ, and never makes a new clash', () => {
    const plain = scripts(workspace({ series: [{ id: 'a', name: 'Dose', subcolumns: line(1) }, { id: 'b', name: 'Other', subcolumns: line(4) }] }));
    expect(plain.py).toContain('series_order = ["Dose", "Other"]');
    expect(plain.py).not.toContain('NOTE: more than one data set');

    const tricky = withUniqueSeriesNames({
      ...ws.tables[0]!,
      series: [
        { id: 'a', name: 'Dose', subcolumns: line(1) },
        { id: 'b', name: 'Dose (2)', subcolumns: line(2) },
        { id: 'c', name: 'Dose', subcolumns: line(3) },
        { id: 'd', name: 'Dose', subcolumns: line(4) },
      ],
    } as XYTable);
    expect(tricky.table.series.map((s) => s.name)).toEqual(['Dose', 'Dose (2)', 'Dose (3)', 'Dose (4)']);
    expect(tricky.renamed).toEqual([
      { from: 'Dose', to: 'Dose (3)' },
      { from: 'Dose', to: 'Dose (4)' },
    ]);
    expect(tricky.table.series.map((s) => s.id)).toEqual(['a', 'b', 'c', 'd']);
  });

  it('also tells apart the columns of a column table and the groups of a grouped table', () => {
    const column = withUniqueSeriesNames({
      id: 'c',
      name: 'Columns',
      kind: 'column',
      columns: [
        { id: 'c1', name: 'Control', values: [1, 2, 3] },
        { id: 'c2', name: 'Control', values: [4, 5, 6] },
      ],
      exclusions: [],
    });
    expect(column.table.columns.map((c) => c.name)).toEqual(['Control', 'Control (2)']);
  });
});

describe('a data set hidden on the graph is fitted but not drawn', () => {
  const line = (slope: number) => [X.map((x) => slope * x), X.map((x) => slope * x + 0.2), X.map((x) => slope * x - 0.2)];
  const series: Series = [
    { id: 'series0', name: 'Dose', subcolumns: line(1) },
    { id: 'series1', name: 'Other', subcolumns: line(4) },
  ];

  it('Python: its drawing calls go to a stand-in, in every loop over the data sets', () => {
    for (const spec of [{}, { equationId: 'one_phase_association' }, { weighting: '1/SD2' }] as Partial<NonlinearRegressionSpec>[]) {
      const py = ejectToPythonScript(workspace({ series }, spec, ['series1']), { analysisId: 'an' });
      const lines = py.split('\n');
      expect(py).toContain('HIDDEN_SERIES = ["Other"]');
      expect(py).toContain('_shown_ax, _hidden_ax = ax, _NoDraw()');
      const loops = lines.flatMap((l, i) => (l === 'for idx, name in enumerate(series_order):' ? [i] : []));
      expect(loops.length).toBeGreaterThan(0);
      for (const i of loops) {
        expect(lines[i + 1]).toBe('    ax = _hidden_ax if name in HIDDEN_SERIES else _shown_ax');
        // The real axes are back before the first statement after the loop.
        const after = lines.findIndex((l, j) => j > i + 1 && l !== '' && !l.startsWith(' '));
        expect(lines[after]).toBe('ax = _shown_ax');
      }
      // Still fitted: both data sets stay in the data and in the loop.
      expect(py).toContain('series_order = ["Dose", "Other"]');
    }
  });

  it('R: the plot is drawn from the shown data sets, with the colors tied to the names', () => {
    const r = ejectToRScript(workspace({ series }, {}, ['series1']), { analysisId: 'an' });
    expect(r).toContain('hidden_series <- c("Other")');
    expect(r).toContain('df_shown <- df[!(df$series %in% hidden_series), , drop = FALSE]');
    expect(r).toContain('pred_shown <- pred_grid[!(pred_grid$series %in% hidden_series), , drop = FALSE]');
    expect(r).toContain('p <- ggplot(df_shown, aes(x = x, y = y, color = series)) +');
    expect(r).toContain('geom_line(data = pred_shown, aes(x = x, y = y_fit, color = series), linewidth = 0.7) +');
    expect(r).toContain('scale_color_manual(values = setNames(expand_palette(palette_hex, length(levels(df$series))), levels(df$series))) +');
    // Still fitted: the fit loop runs over every data set.
    expect(r).toContain('pred_list <- lapply(levels(df$series), function(s) {');
  });

  it('changes nothing when no data set is hidden', () => {
    const { py, r } = scripts(workspace({ series }));
    expect(py).not.toMatch(/HIDDEN_SERIES|_NoDraw|_shown_ax/);
    expect(r).not.toMatch(/hidden_series|df_shown|pred_shown|setNames/);
    expect(r).toContain('p <- ggplot(df, aes(x = x, y = y, color = series)) +');
  });

  it('names the hidden data sets by the names the script uses', () => {
    const ws = workspace({ series: [series[0]!, { ...series[1]!, name: 'Dose' }] }, {}, ['series1']);
    const { table } = withUniqueSeriesNames(ws.tables[0]!);
    expect(hiddenSeriesNames(table, ws.plots[0])).toEqual(['Dose (2)']);
    expect(ejectToPythonScript(ws, { analysisId: 'an' })).toContain('HIDDEN_SERIES = ["Dose (2)"]');
  });

  it('the Python helper leaves a script without hidden data sets alone', () => {
    const lines = ['fig, ax = plt.subplots(figsize=(WIDTH_MM / 25.4, HEIGHT_MM / 25.4), dpi=300)', 'for idx, name in enumerate(series_order):', '    ax.plot([0], [0])'];
    expect(hideSeriesInPythonPlot(lines, [])).toEqual(lines);
    expect(hideSeriesInPythonPlot(lines, ['"B"']).at(-1)).toBe('ax = _shown_ax');
  });
});
