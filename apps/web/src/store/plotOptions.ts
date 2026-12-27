/**
 * Which graph options make sense for a graph's data, so the Inspector and canvas toolbar only
 * offer choices that will actually draw (as Prism does: an XY graph never offers "Violin").
 */
import { columnErrorMode, isTableFigureKind, maxOfAll } from '@sigcurve/stat-core';
import type {
  ColumnRepresentation,
  DataTable,
  ErrorBarStyle,
  PlotSpec,
  SubcolumnFormat,
  XyPlotOptions,
  XyPointDisplay,
} from '@sigcurve/stat-core';

export interface PlotChoice<T extends string> {
  id: T;
  label: string;
  title: string;
  enabled: boolean;
  /** Why a choice is unavailable for this data (shown as its tooltip). */
  reason?: string;
}

export type PlotOptionProfile =
  | {
      family: 'xy';
      format: SubcolumnFormat;
      /** Replicate subcolumns per data set (1 = single Y value). */
      replicates: number;
      show: XyPointDisplay;
      connect: boolean;
      showChoices: PlotChoice<XyPointDisplay>[];
      errorChoices: PlotChoice<ErrorBarStyle>[];
      /** One-line explanation under the options. */
      note: string;
      /** Error bars that cannot be drawn as chosen for some points (shown under Error Bars). */
      errorWarning?: string;
    }
  | {
      family: 'column';
      repChoices: PlotChoice<ColumnRepresentation>[];
      errorChoices: PlotChoice<ErrorBarStyle>[];
      note?: string;
      errorWarning?: string;
    }
  | { family: 'other' };

const COLUMN_REPS: Array<{ id: ColumnRepresentation; label: string; title: string; needsRaw?: boolean }> = [
  { id: 'points_mean_sd', label: 'Points + mean', title: 'Each value, with the mean and the chosen error bar' },
  { id: 'superplot', label: 'SuperPlot', title: 'Technical replicates colored by experiment, with experiment means' },
  { id: 'bar_points_sd', label: 'Bar + Points', title: 'Bar at the mean, with each value and the chosen error bar' },
  { id: 'bar_only', label: 'Bar Only', title: 'Bar at the mean with an error bar' },
  { id: 'box_points', label: 'Box + Points', title: 'Median, quartiles and whiskers, with each value', needsRaw: true },
  { id: 'violin_points', label: 'Violin', title: 'Distribution shape, with each value', needsRaw: true },
  { id: 'raincloud', label: 'Raincloud', title: 'Half-violin, box and each value', needsRaw: true },
  { id: 'points_mean_sem', label: 'Points + mean', title: 'Each value, with the mean and the chosen error bar' },
];

export const COLUMN_REP_LABELS: Record<string, string> = Object.fromEntries(
  COLUMN_REPS.map((r) => [r.id, r.label]),
);

/** Graphs without a choice of bars, boxes or points, by what they are. */
export const ANALYSIS_GRAPH_NAMES: Partial<Record<PlotSpec['kind'], string>> = {
  survival: 'Survival curve',
  roc: 'ROC curve',
  qq: 'Q–Q plot',
  pca_biplot: 'PCA biplot',
  contingency: 'Counts',
  parts_of_whole: 'Pie',
};

const ERROR_NAMES: Record<ErrorBarStyle, string> = { sd: 'SD', sem: 'SEM', ci95: '95% CI', iqr: 'IQR', range: 'Range', none: 'None' };

/**
 * Mean / error / N tables: an error bar other than the one entered is calculated with N, so a
 * point whose N is missing (or below 2) is drawn without one — never with the entered error under
 * another name. Says how many points that affects, or undefined when none.
 */
export function summaryMissingNWarning(
  format: SubcolumnFormat,
  columns: ReadonlyArray<{ subcolumns: ReadonlyArray<ReadonlyArray<unknown>> }>,
  rowCount: number,
  drawn: ErrorBarStyle,
): string | undefined {
  if (format === 'replicates' || drawn === 'none') return undefined;
  const entered: ErrorBarStyle = format === 'mean_sem_n' ? 'sem' : format === 'mean_ci_n' ? 'ci95' : 'sd';
  if (drawn === entered) return undefined;
  const ok = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
  let affected = 0;
  let fractional = 0;
  for (const col of columns) {
    for (let r = 0; r < rowCount; r++) {
      const mean = col.subcolumns[0]?.[r];
      const err = col.subcolumns[1]?.[r];
      const n = col.subcolumns[2]?.[r];
      if (!ok(mean) || !ok(err) || err <= 0) continue;
      if (drawn === 'iqr' || drawn === 'range') affected++;
      else if (ok(n) && !Number.isInteger(n)) {
        // A sample size is a whole number: 1.6 is not rounded (summaryErrorHalfWidth).
        affected++;
        fractional++;
      } else if (!ok(n) || n < 2) affected++;
    }
  }
  if (affected === 0) return undefined;
  const pts = affected === 1 ? '1 point' : `${affected} points`;
  if (drawn === 'iqr' || drawn === 'range') {
    return `${ERROR_NAMES[drawn]} needs the individual values, so ${pts} ${affected === 1 ? 'is' : 'are'} drawn without an error bar.`;
  }
  const one = affected === 1;
  const what =
    fractional === affected
      ? `${one ? 'has an N that is' : 'have an N that is'} not a whole number`
      : fractional > 0
        ? `${one ? 'has' : 'have'} no usable N (missing, below 2 or not a whole number)`
        : `${one ? 'has' : 'have'} no N (or N below 2)`;
  const fix = fractional > 0 ? 'check N' : 'add N';
  return `${ERROR_NAMES[drawn]} is calculated from ${ERROR_NAMES[entered]} and N. ${pts} ${what}, so ${one ? 'it is' : 'they are'} drawn without an error bar: ${fix}, or show ${ERROR_NAMES[entered]}.`;
}

/** Replicate subcolumns in an XY table (at least 1). */
function xyReplicateCount(table: Extract<DataTable, { kind: 'xy' }>): number {
  if (table.subcolumnFormat !== 'replicates') return 1;
  return maxOfAll(1, table.series.map((s) => s.subcolumns.length));
}

/** Effective XY options for a graph, including the legacy "error bars None = each replicate". */
export function effectiveXyOptions(plot: PlotSpec): XyPlotOptions {
  return {
    points: plot.xy?.points ?? (plot.errorBar === 'none' ? 'each' : 'mean'),
    connect: plot.xy?.connect ?? false,
  };
}

/** Graphs of an analysis made from a table of groups: the table's bar, box and point styles are not theirs. */
const ANALYSIS_KINDS: ReadonlySet<PlotSpec['kind']> = new Set<PlotSpec['kind']>(['roc', 'qq', 'pca_biplot']);

export function plotOptionProfile(plot: PlotSpec, table: DataTable | undefined): PlotOptionProfile {
  if (!table || plot.kind === 'heatmap' || isTableFigureKind(plot.kind) || ANALYSIS_KINDS.has(plot.kind)) return { family: 'other' };

  if (table.kind === 'xy') {
    const format = table.subcolumnFormat;
    const replicates = xyReplicateCount(table);
    const summary = format !== 'replicates';
    const multi = !summary && replicates >= 2;
    const { points, connect } = effectiveXyOptions(plot);
    const show: XyPointDisplay = summary ? 'mean' : multi ? points : 'each';
    const needsReps = 'Needs 2 or more replicates (Y1, Y2, …) per data set';
    const noRaw = 'This table holds means, not the individual replicates';

    const showChoices: PlotChoice<XyPointDisplay>[] = [
      {
        id: 'mean',
        label: 'Mean ± error',
        title: 'One point per X at the mean, with an error bar',
        enabled: summary || multi,
        reason: summary || multi ? undefined : needsReps,
      },
      {
        id: 'each',
        label: 'Each replicate',
        title: 'Plot every replicate value',
        enabled: !summary,
        reason: summary ? noRaw : undefined,
      },
      {
        id: 'mean_and_each',
        label: 'Mean + replicates',
        title: 'Mean ± error with the individual replicates shown faintly behind',
        enabled: multi,
        reason: summary ? noRaw : multi ? undefined : needsReps,
      },
    ];

    const barsDrawn = summary || (multi && show !== 'each');
    const offReason = summary || multi ? 'Error bars are off while plotting each replicate' : needsReps;
    const fromN = format === 'mean_sd_n' ? 'from SD and N' : format === 'mean_sem_n' ? 'from SEM and N' : 'from the CI and N';
    const baseErrorChoices: PlotChoice<ErrorBarStyle>[] = [
      { id: 'sd', label: 'SD', title: 'Standard deviation: spread of the replicates', enabled: barsDrawn },
      { id: 'sem', label: 'SEM', title: summary ? `Standard error of the mean (calculated ${fromN})` : 'Standard error of the mean', enabled: barsDrawn },
      { id: 'ci95', label: '95% CI', title: summary ? `95% confidence interval of the mean (calculated ${fromN})` : '95% confidence interval of the mean', enabled: barsDrawn },
      {
        id: 'range',
        label: 'Range',
        title: 'Smallest to largest replicate',
        enabled: barsDrawn && !summary,
        reason: summary ? 'Needs the individual replicates' : undefined,
      },
      { id: 'none', label: 'None', title: 'No error bars', enabled: barsDrawn },
    ];
    const errorChoices = baseErrorChoices.map((c) => (c.enabled || c.reason ? c : { ...c, reason: offReason }));

    const note = summary
      ? `Mean/${format === 'mean_sem_n' ? 'SEM' : format === 'mean_ci_n' ? 'CI' : 'SD'}/N table: SD, SEM and 95% CI are calculated using N.`
      : multi
        ? `${replicates} replicates per X: choose what to show and which error bar.`
        : 'One Y value per X: points only. Add replicates (+ Rep) for error bars.';

    const errorWarning = barsDrawn
      ? summaryMissingNWarning(format, table.series, table.xValues.length, plot.errorBar)
      : undefined;
    return { family: 'xy', format, replicates, show, connect, showChoices, errorChoices, note, errorWarning };
  }

  if (table.kind === 'column' || table.kind === 'multiple_variables' || table.kind === 'grouped' || table.kind === 'nested') {
    const nested = table.kind === 'nested';
    const summaryGrouped = table.kind === 'grouped' && table.subcolumnFormat !== 'replicates';
    const repChoices: PlotChoice<ColumnRepresentation>[] = COLUMN_REPS.map((r) => {
      if (r.id === 'superplot') {
        return nested
          ? { ...r, enabled: true }
          : { ...r, enabled: false, reason: 'Needs a Nested table (replicates within experiments)' };
      }
      if (nested) return { ...r, enabled: false, reason: 'Nested tables are drawn as a SuperPlot' };
      if (summaryGrouped && r.needsRaw) {
        return { ...r, enabled: false, reason: 'Needs the individual values, not Mean/SD/N' };
      }
      return { ...r, enabled: true };
    });
    const errorChoices: PlotChoice<ErrorBarStyle>[] = [
      { id: 'sd', label: 'SD', title: 'Standard deviation (spread of the data · recommended)', enabled: true },
      { id: 'sem', label: 'SEM', title: 'Standard error of the mean (precision of the mean)', enabled: true },
      { id: 'ci95', label: '95% CI', title: '95% confidence interval of the mean', enabled: true },
      {
        id: 'iqr',
        label: 'IQR',
        title: 'Median, with a bar from the first to the third quartile',
        enabled: !summaryGrouped && !nested,
        reason: summaryGrouped ? 'Needs the individual values' : nested ? 'A SuperPlot shows SD, SEM or 95% CI of the experiment means' : undefined,
      },
      { id: 'none', label: 'None', title: 'Hide error bars', enabled: true },
    ];
    return {
      family: 'column',
      repChoices,
      errorChoices,
      note: nested ? 'Nested data: SuperPlot shows each experiment and its replicates.' : undefined,
      errorWarning:
        table.kind === 'grouped' && summaryGrouped
          ? summaryMissingNWarning(
              table.subcolumnFormat,
              table.groups,
              table.rowLabels.length,
              columnErrorMode(plot.representation, plot.errorBar),
            )
          : undefined,
    };
  }

  return { family: 'other' };
}

/** Switch what an XY graph shows at each X. "Mean ± error" needs an XY error bar (IQR / None → SD). */
export function withXyShow(p: PlotSpec, points: XyPointDisplay): PlotSpec {
  const keepsBar = p.errorBar === 'sd' || p.errorBar === 'sem' || p.errorBar === 'ci95' || p.errorBar === 'range';
  return {
    ...p,
    xy: { ...effectiveXyOptions(p), points },
    errorBar: points !== 'each' && !keepsBar ? 'sd' : p.errorBar,
  };
}

/** Turn the XY connecting line on or off. */
export function withXyConnect(p: PlotSpec, connect: boolean): PlotSpec {
  return { ...p, xy: { ...effectiveXyOptions(p), connect } };
}
