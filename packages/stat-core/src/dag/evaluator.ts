/**
 * Reactive Analysis DAG Evaluator (`evaluateWorkspace`).
 *
 * Resolves chained TransformNodes in topological order (with cycle detection
 * and incremental dirty-node cache reuse), extracts non-excluded effective data
 * across all 8 Prism table archetypes, dispatches statistical & nonlinear
 * regression analyses, computes contextual GuardrailDiagnostics, and generates
 * manuscript-ready Methods paragraphs.
 *
 * Pure TypeScript (zero DOM, zero Node builtins).
 */

import {
  evaluateGuardrails,
  generateWorkspaceMethodsSection,
  getMethodSignatureForAnalysis,
} from '../guardrails/index.js';
import { tQuantile } from '../math/index.js';
import { evaluateTraceMeasurementNode } from '../traces/measurement-tables.js';
import {
  compareModels,
  compileCustomEquation,
  computeProfileLikelihoodCIs,
  demingRegression,
  fitGlobalNonlinear,
  fitNonlinear,
  fitRegularizedNonlinear,
  interpolateUnknowns,
  interpolateYFromX,
  passingBablokRegression,
  resolveEquation,
  type EquationDefinition,
  type GlobalDatasetInput,
  type NlregParameterConstraint,
  type NlregWeightingMode,
  type NonlinearFitResult,
  type RegularizedFitResult,
} from '../nlreg/index.js';
import {
  getEffectiveCellValue,
  getEffectiveNumericValues,
  isCellExcluded,
  type AnalysisNode,
  type AnalysisResult,
  type ColumnTable,
  type ComputedWorkspaceSnapshot,
  type ContingencyAnalysisSpec,
  type ContingencyTable,
  type CorrelationAnalysisSpec,
  type DataTable,
  type FittedParameterResult,
  type GroupedTable,
  type NestedTable,
  type NonlinearRegressionResult,
  type NonlinearRegressionSpec,
  type NonlinearResidualPoint,
  type NonlinearSeriesFitResult,
  type OneSampleTestSpec,
  type OneWayAnovaSpec,
  type ParameterConstraint,
  type PcaAnalysisSpec,
  type RemlMixedSpec,
  type MultipleTTestsSpec,
  type RocAnalysisSpec,
  type SigCurveWorkspace,
  type SurvivalAnalysisSpec,
  type SurvivalTable,
  type TwoSampleTestSpec,
  type TwoWayAnovaSpec,
  type XYTable,
} from '../schema/index.js';
import {
  brownForsytheOneWayAnova,
  correlationMatrix,
  fitNestedModel,
  fitRemlOneWayRM,
  fitRemlTwoWayRM,
  friedmanTest,
  kruskalWallis,
  mannWhitneyU,
  oneWayAnova,
  residualDiagnostics,
  runMultipleTTests,
  type MultipleTTestsRowInput,
  pairedTTest,
  ratioPairedTTest,
  rmOneWayAnova,
  rmTwoWayBothAnova,
  rmTwoWayMixedAnova,
  runAssumptionsAnalysis,
  runContingencyAnalysis,
  runContingencyAnalysisExtended,
  runCorrelationAnalysis,
  runPcaAnalysisExtended,
  runSurvivalAnalysisExtended,
  type PcaAuxiliary,
  runDescriptiveAnalysis,
  runOneSampleTTests,
  runOneSampleWilcoxon,
  runOutliersAnalysis,
  runPcaAnalysis,
  runRocAnalysis,
  runSurvivalAnalysis,
  studentTTest,
  twoWayAnovaType3,
  welchOneWayAnova,
  welchTTest,
  wilcoxonSignedRank,
  type NamedNumericGroup,
  type NamedVariableColumn,
  type NestedGroupInput,
  type RemlOneWayObservation,
  type RemlTwoWayObservation,
  type SurvivalArmInput,
  type TwoWayObservation,
} from '../stats/index.js';
import { applyTransformNode } from './transforms.js';
import { PANELWISE_VERSION } from '../version.js';
import { isXyRowExcluded, xyTableAsGrouped } from './tableViews.js';
import { evaluateColumnAnalysis } from './columnAnalyses.js';
import { withClopperPearsonRocCis } from '../stats/rocExtra.js';
import {
  equalSdTests,
  fitNestedModelPrism,
  groupResiduals,
  kolmogorovSmirnovTest,
  linearTrendTest,
  linearTrendTestRm,
  mixedConditionalResiduals,
  rmPostHocWithoutSphericity,
  rmResiduals,
  twoSampleExtras,
  welchAndBrownForsythe,
} from '../stats/index.js';
import type { NestedModelSpec, OneWayAnovaResult, TwoSampleTestResult } from '../schema/index.js';
import { maxOfAll, minOfAll } from '../math/spread-safe.js';

export interface EvaluateWorkspaceOptions {
  /** Previous computed snapshot to reuse clean upstream results from. */
  readonly previousSnapshot?: ComputedWorkspaceSnapshot;
  /** Internal immutable callers may share raw tables and unchanged results. */
  readonly shareImmutableInputs?: boolean;
  /** IDs of tables, transforms, or analyses modified since `previousSnapshot`. */
  readonly dirtyNodeIds?: readonly string[];
  /** Software/engine version stamp written to `ComputedWorkspaceSnapshot`. */
  readonly engineVersion?: string;
  /** Optional deterministic ISO-8601 timestamp override. */
  readonly now?: string;
  /** Generate per-analysis Methods paragraphs (default: true). */
  readonly generateMethods?: boolean;
}

export interface WorkspaceEvaluationResult {
  readonly snapshot: ComputedWorkspaceSnapshot;
  /** Map containing every raw table AND every resolved derived transform table. */
  readonly resolvedTables: Record<string, DataTable>;
  readonly evaluatedTransformIds: readonly string[];
  readonly evaluatedAnalysisIds: readonly string[];
  readonly skippedAnalysisIds: readonly string[];
  readonly errors: Readonly<Record<string, string>>;
}

// ============================================================================
// Table Data Extractors (Strictly Respecting Non-Destructive Exclusions)
// ============================================================================

function extractNamedNumericGroups(
  table: DataTable,
  columnIds?: readonly string[],
): NamedNumericGroup[] {
  const filter = columnIds && columnIds.length > 0 ? new Set(columnIds) : null;

  switch (table.kind) {
    case 'column':
      return table.columns
        .filter((c) => !filter || filter.has(c.id))
        .map((c) => {
          let excluded = 0;
          let missing = 0;
          const values: number[] = [];
          for (let r = 0; r < c.values.length; r++) {
            const raw = c.values[r];
            if (isCellExcluded(table, { columnId: c.id, subcolumnIndex: 0, rowIndex: r })) {
              if (raw !== null && raw !== undefined) excluded++;
              continue;
            }
            if (typeof raw === 'number' && Number.isFinite(raw)) {
              values.push(raw);
            } else {
              missing++;
            }
          }
          return { id: c.id, name: c.name, values, excluded, missing };
        });

    case 'grouped': {
      const isSummary = table.subcolumnFormat !== 'replicates';
      return table.groups
        .filter((g) => !filter || filter.has(g.id))
        .map((g) => {
          const values: number[] = [];
          let excluded = 0;
          const maxSub = isSummary ? Math.min(1, g.subcolumns.length) : g.subcolumns.length;
          for (let sub = 0; sub < maxSub; sub++) {
            const sc = g.subcolumns[sub]!;
            for (let r = 0; r < sc.length; r++) {
              if (isCellExcluded(table, { columnId: g.id, subcolumnIndex: sub, rowIndex: r })) {
                if (sc[r] !== null && sc[r] !== undefined) excluded++;
                continue;
              }
              const v = sc[r];
              if (typeof v === 'number' && Number.isFinite(v)) values.push(v);
            }
          }
          return { id: g.id, name: g.name, values, excluded };
        });
    }

    case 'nested':
      return table.groups
        .filter((g) => !filter || filter.has(g.id))
        .map((g) => {
          const values: number[] = [];
          let excluded = 0;
          for (let repIdx = 0; repIdx < g.replicates.length; repIdx++) {
            const rep = g.replicates[repIdx]!;
            for (let r = 0; r < rep.values.length; r++) {
              const eff = getEffectiveCellValue(table, {
                columnId: g.id,
                subcolumnIndex: repIdx,
                rowIndex: r,
              });
              if (eff === null && rep.values[r] !== null && rep.values[r] !== undefined) {
                excluded++;
              } else if (typeof eff === 'number' && Number.isFinite(eff)) {
                values.push(eff);
              }
            }
          }
          return { id: g.id, name: g.name, values, excluded };
        });

    case 'xy': {
      const isSummary = table.subcolumnFormat !== 'replicates';
      return table.series
        .filter((s) => !filter || filter.has(s.id))
        .map((s) => {
          const values: number[] = [];
          let excluded = 0;
          const maxSub = isSummary ? Math.min(1, s.subcolumns.length) : s.subcolumns.length;
          for (let sub = 0; sub < maxSub; sub++) {
            const sc = s.subcolumns[sub]!;
            for (let r = 0; r < sc.length; r++) {
              const raw = sc[r];
              const xExcluded = isCellExcluded(table, {
                columnId: '__x__',
                subcolumnIndex: 0,
                rowIndex: r,
              });
              const yExcluded = isCellExcluded(table, {
                columnId: s.id,
                subcolumnIndex: sub,
                rowIndex: r,
              });
              if (xExcluded || yExcluded) {
                if (raw !== null && raw !== undefined) excluded++;
                continue;
              }
              if (typeof raw === 'number' && Number.isFinite(raw)) {
                values.push(raw);
              }
            }
          }
          return { id: s.id, name: s.name, values, excluded };
        });
    }

    case 'multiple_variables':
      return table.columns
        .filter((c) => c.kind === 'numeric' && (!filter || filter.has(c.id)))
        .map((c) => ({
          id: c.id,
          name: c.name,
          values: getEffectiveNumericValues(table, c.id, 0),
        }));

    default:
      return [];
  }
}

function extractAlignedRowMatrix(
  table: ColumnTable,
  columnIds?: readonly string[],
): {
  readonly matrix: (number | null)[][];
  readonly colIds: string[];
  readonly colNames: string[];
} {
  const cols =
    columnIds && columnIds.length > 0
      ? table.columns.filter((c) => columnIds.includes(c.id))
      : table.columns;
  const maxRows = maxOfAll(0, cols.map((c) => c.values.length));
  const matrix: (number | null)[][] = [];
  for (let r = 0; r < maxRows; r++) {
    const row: (number | null)[] = cols.map((c) => {
      const v = getEffectiveCellValue(table, { columnId: c.id, subcolumnIndex: 0, rowIndex: r });
      return typeof v === 'number' && Number.isFinite(v) ? v : null;
    });
    matrix.push(row);
  }
  return {
    matrix,
    colIds: cols.map((c) => c.id),
    colNames: cols.map((c) => c.name),
  };
}

interface ExtractedXYSeriesData {
  readonly id: string;
  readonly name: string;
  readonly x: number[];
  readonly y: number[];
  readonly sd?: number[];
  readonly nReplicates?: number[];
  readonly rowIndices: number[];
  readonly subcolumnIndices: number[];
  readonly nExcluded: number;
}

/** Sample SD of two or more values; exactly 0 when they are all the same. */
function sampleSdOf(values: readonly number[]): number {
  const n = values.length;
  if (n < 2) return Number.NaN;
  if (values.every((v) => v === values[0])) return 0;
  const mean = values.reduce((a, b) => a + b, 0) / n;
  return Math.sqrt(values.reduce((a, v) => a + (v - mean) * (v - mean), 0) / (n - 1));
}

/**
 * The X/Y points of each data set for curve fitting.
 *
 * `weighting` matters only for 1/SD²: each point then needs a real SD. On a replicates table every
 * replicate of a row gets the sample SD of that row's included replicates (so a row of n replicates
 * weighs n/SD², the same as a Mean/SD/N row), and a row that cannot give an SD is an error instead
 * of a silent weight of 1. A 95% CI half-width is always turned into an SD at 95%, whatever
 * confidence level the fit reports. On a summary table the weight of a mean is N/SD², and an SEM or
 * a 95% CI becomes an SD through N, so every used row also needs a whole N of 2 or more: a blank,
 * fractional or single N is an error that names the row, never a silent N of 1.
 */
function extractXYSeriesData(
  table: XYTable,
  seriesIds?: readonly string[],
  weighting?: string,
): ExtractedXYSeriesData[] {
  const filter = seriesIds && seriesIds.length > 0 ? new Set(seriesIds) : null;
  const targetSeries = table.series.filter((s) => !filter || filter.has(s.id));
  const weightBySd = weighting === '1/SD2' || weighting === '1/SD^2';

  return targetSeries.map((s) => {
    const setName = `"${s.name?.trim() || `Data set ${table.series.indexOf(s) + 1}`}"`;
    const xs: number[] = [];
    const ys: number[] = [];
    const sds: number[] = [];
    const nReps: number[] = [];
    const rowIndices: number[] = [];
    const subcolumnIndices: number[] = [];
    let nExcluded = 0;

    const isSummary = table.subcolumnFormat !== 'replicates';

    for (let r = 0; r < table.xValues.length; r++) {
      const xEff = getEffectiveCellValue(table, { columnId: '__x__', subcolumnIndex: 0, rowIndex: r });
      if (typeof xEff !== 'number' || !Number.isFinite(xEff)) {
        if (table.xValues[r] !== null && isCellExcluded(table, { columnId: '__x__', subcolumnIndex: 0, rowIndex: r })) {
          nExcluded++;
        }
        continue;
      }

      if (isSummary) {
        const meanCol = s.subcolumns[0];
        const rawMean = meanCol?.[r];
        if (isCellExcluded(table, { columnId: s.id, subcolumnIndex: 0, rowIndex: r })) {
          if (rawMean !== null && rawMean !== undefined) nExcluded++;
          continue;
        }
        const meanVal = getEffectiveCellValue(table, { columnId: s.id, subcolumnIndex: 0, rowIndex: r });
        if (typeof meanVal !== 'number' || !Number.isFinite(meanVal)) continue;

        const errVal = getEffectiveCellValue(table, { columnId: s.id, subcolumnIndex: 1, rowIndex: r });
        const nVal = getEffectiveCellValue(table, { columnId: s.id, subcolumnIndex: 2, rowIndex: r });
        const nRep = typeof nVal === 'number' && nVal >= 1 ? nVal : 1;
        if (weightBySd && !(typeof errVal === 'number' && errVal > 0)) {
          const errName =
            table.subcolumnFormat === 'mean_sem_n' ? 'SEM' : table.subcolumnFormat === 'mean_ci_n' ? '95% CI' : 'SD';
          const article = errName === '95% CI' ? 'a' : 'an';
          throw new Error(
            `1/SD² weighting needs ${article} ${errName} above zero at every X. ${setName}, row ${r + 1} has ${
              typeof errVal === 'number' ? `${article} ${errName} of ${errVal}` : `no ${errName}`
            }. Enter it, exclude that row, or choose another weighting.`,
          );
        }
        if (weightBySd && !(typeof nVal === 'number' && Number.isInteger(nVal) && nVal >= 2)) {
          throw new Error(
            `1/SD² weighting needs a whole N of 2 or more at every X. ${setName}, row ${r + 1} has ${
              typeof nVal === 'number' ? `an N of ${nVal}` : 'no N'
            }. Enter it, exclude that row, or choose another weighting.`,
          );
        }
        let sd = typeof errVal === 'number' && errVal > 0 ? errVal : 1;
        if (table.subcolumnFormat === 'mean_sem_n' && nRep > 1) {
          sd = sd * Math.sqrt(nRep);
        } else if (table.subcolumnFormat === 'mean_ci_n' && nRep > 1) {
          // The table's half-widths are 95% intervals; the fit's own confidence level plays no part.
          const tCrit = tQuantile(0.975, nRep - 1);
          sd = (sd / Math.max(tCrit, 1e-6)) * Math.sqrt(nRep);
        }

        xs.push(xEff);
        ys.push(meanVal);
        sds.push(sd);
        nReps.push(nRep);
        rowIndices.push(r);
        subcolumnIndices.push(0);
      } else {
        const rowStart = ys.length;
        for (let sub = 0; sub < s.subcolumns.length; sub++) {
          const rawY = s.subcolumns[sub]?.[r];
          if (isCellExcluded(table, { columnId: s.id, subcolumnIndex: sub, rowIndex: r })) {
            if (rawY !== null && rawY !== undefined) nExcluded++;
            continue;
          }
          const yEff = getEffectiveCellValue(table, { columnId: s.id, subcolumnIndex: sub, rowIndex: r });
          if (typeof yEff === 'number' && Number.isFinite(yEff)) {
            xs.push(xEff);
            ys.push(yEff);
            rowIndices.push(r);
            subcolumnIndices.push(sub);
          }
        }
        const nRow = ys.length - rowStart;
        if (weightBySd && nRow > 0) {
          // 1/SD²: the SD of this row's included replicates, given to each of them.
          const rowSd = sampleSdOf(ys.slice(rowStart));
          if (!(rowSd > 0)) {
            throw new Error(
              `1/SD² weighting needs at least two different replicate values at every X. ${setName}, row ${r + 1} has ${
                nRow < 2 ? 'only one value' : 'replicates that are all the same (SD = 0)'
              }. Add replicates, exclude that row, or choose another weighting.`,
            );
          }
          for (let k = 0; k < nRow; k++) {
            sds.push(rowSd);
            nReps.push(1);
          }
        }
      }
    }

    return {
      id: s.id,
      name: s.name,
      x: xs,
      y: ys,
      ...(isSummary || weightBySd ? { sd: sds, nReplicates: nReps } : {}),
      rowIndices,
      subcolumnIndices,
      nExcluded,
    };
  });
}

// ============================================================================
// Nonlinear Regression Analysis Adapter (Single, Global, Profile CI, Deming, Compare)
// ============================================================================

function convertSchemaConstraints(
  schemaConstraints?: Readonly<Record<string, ParameterConstraint>>,
): {
  readonly nlregConstraints: Record<string, NlregParameterConstraint>;
  readonly initialValues: Record<string, number>;
  readonly sharedParameters: string[];
  readonly constraintModeMap: Record<string, ParameterConstraint['mode']>;
} {
  const nlregConstraints: Record<string, NlregParameterConstraint> = {};
  const initialValues: Record<string, number> = {};
  const sharedParameters: string[] = [];
  const constraintModeMap: Record<string, ParameterConstraint['mode']> = {};

  if (!schemaConstraints) {
    return { nlregConstraints, initialValues, sharedParameters, constraintModeMap };
  }

  for (const [name, c] of Object.entries(schemaConstraints)) {
    constraintModeMap[name] = c.mode;
    if (c.initialGuess !== undefined && Number.isFinite(c.initialGuess)) {
      initialValues[name] = c.initialGuess;
    }
    if (c.mode === 'fixed' && c.value !== undefined && Number.isFinite(c.value)) {
      nlregConstraints[name] = { fixed: c.value };
    } else if (c.mode === 'free') {
      // An explicit (empty) constraint marks the parameter as free, so a parameter that the
      // equation holds constant by default (temperature, concentrations, valence) can be fitted.
      nlregConstraints[name] = {};
    } else if (c.mode === 'bounded') {
      nlregConstraints[name] = {
        ...(c.min !== undefined ? { min: c.min } : {}),
        ...(c.max !== undefined ? { max: c.max } : {}),
      };
    } else if (c.mode === 'shared') {
      sharedParameters.push(name);
      if (c.min !== undefined || c.max !== undefined) {
        nlregConstraints[name] = {
          ...(c.min !== undefined ? { min: c.min } : {}),
          ...(c.max !== undefined ? { max: c.max } : {}),
        };
      }
    }
  }
  return { nlregConstraints, initialValues, sharedParameters, constraintModeMap };
}

/**
 * X values at which a fitted curve (and its bands) is evaluated for drawing.
 *
 * `nPoints` evenly spaced values from min(X) to max(X). The result does not know how a plot will
 * scale the X axis, so when every X is positive and X spans at least a decade (data that is
 * plotted on a log axis, e.g. molar concentrations), the same number of geometrically spaced
 * values is merged in: the curve is then smooth on a log axis (equal steps in log X) as well as on
 * a linear one. Data already entered as logarithms (e.g. log[agonist], negative X) keeps the
 * linear grid, which is evenly spaced in log concentration.
 */
function curveGridX(xs: readonly number[], nPoints = 120): number[] {
  if (xs.length === 0) return [];
  let xMin = Infinity;
  let xMax = -Infinity;
  for (const v of xs) {
    if (v < xMin) xMin = v;
    if (v > xMax) xMax = v;
  }
  const span = xMax - xMin;
  if (!(span > 0)) return Array.from({ length: nPoints }, () => xMin);
  const grid: number[] = [];
  for (let i = 0; i < nPoints; i++) grid.push(i === nPoints - 1 ? xMax : xMin + (span * i) / (nPoints - 1));
  if (xMin > 0 && xMax / xMin >= 10) {
    const lMin = Math.log10(xMin);
    const lSpan = Math.log10(xMax) - lMin;
    for (let i = 1; i < nPoints - 1; i++) grid.push(Math.pow(10, lMin + (lSpan * i) / (nPoints - 1)));
    grid.sort((a, b) => a - b);
    const merged: number[] = [];
    for (const v of grid) {
      const prev = merged[merged.length - 1];
      if (prev === undefined || v - prev > 1e-12 * Math.abs(v)) merged.push(v);
    }
    return merged;
  }
  return grid;
}

/**
 * Points a ROUT fit kept (true) vs removed as outliers (false), aligned with the series' X/Y.
 * Null when the fit removed nothing (or did not run ROUT): then every point was fitted.
 */
function routKeptMask(fit: NonlinearFitResult, nPoints: number): boolean[] | null {
  const removed = fit.routOutliers?.outlierIndices ?? [];
  if (removed.length === 0 || fit.n === nPoints) return null;
  const kept = new Array<boolean>(nPoints).fill(true);
  for (const i of removed) if (i >= 0 && i < nPoints) kept[i] = false;
  return kept;
}

function buildCurveGrid(
  xs: readonly number[],
  evalFn: (x: number) => number,
  nPoints = 120,
): Array<{ x: number; y: number }> {
  const pts: Array<{ x: number; y: number }> = [];
  for (const xv of curveGridX(xs, nPoints)) {
    const yv = evalFn(xv);
    if (Number.isFinite(yv)) {
      pts.push({ x: xv, y: yv });
    }
  }
  return pts;
}

function evaluateNonlinearRegressionSpec(
  table: DataTable,
  spec: NonlinearRegressionSpec,
): NonlinearRegressionResult {
  if (table.kind !== 'xy') {
    throw new Error(`Nonlinear regression requires an XY data table (got "${table.kind}")`);
  }

  const alpha = spec.alpha ?? 0.05;
  const confidenceLevel = 1 - alpha;
  const weighting = spec.weighting ?? 'none';
  const robustLoss = spec.robustLoss ?? (spec.routQPercent !== undefined ? 'lorentzian' : 'none');
  const ciMethod = spec.ciMethod ?? 'profile_likelihood';

  // Deming and Passing-Bablok have a closed form and use no weighting, so they ask for no SDs.
  const closedForm = spec.equationId === 'deming' || spec.equationId === 'passing_bablok';
  const seriesData = extractXYSeriesData(table, spec.seriesIds, closedForm ? 'none' : weighting);
  if (seriesData.length === 0) {
    throw new Error('No XY series available for nonlinear regression');
  }

  // Method-comparison Deming Type II or Passing-Bablok regression
  if (spec.equationId === 'deming' || spec.equationId === 'passing_bablok') {
    const isDeming = spec.equationId === 'deming';
    const fits: NonlinearSeriesFitResult[] = seriesData.map((ds): NonlinearSeriesFitResult => {
      if (isDeming) {
        // spec.demingVarianceRatio is what the dialog asks for: σ²(X errors) / σ²(Y errors).
        // The engine's λ is the inverse, σ²(Y errors) / σ²(X errors).
        const dm = demingRegression(ds.x, ds.y, {
          varianceRatio: 1 / (spec.demingVarianceRatio ?? 1.0),
          confidenceLevel,
        });
        const params: FittedParameterResult[] = [
          {
            name: 'Slope',
            value: dm.slope,
            se: dm.slopeSE,
            ciLower: dm.slopeCI[0],
            ciUpper: dm.slopeCI[1],
            ciStatus: Number.isFinite(dm.slopeCI[0]) && Number.isFinite(dm.slopeCI[1]) ? 'bounded' : 'unbounded',
            constraint: 'free',
          },
          {
            name: 'YIntercept',
            value: dm.intercept,
            se: dm.interceptSE,
            ciLower: dm.interceptCI[0],
            ciUpper: dm.interceptCI[1],
            ciStatus: Number.isFinite(dm.interceptCI[0]) && Number.isFinite(dm.interceptCI[1]) ? 'bounded' : 'unbounded',
            constraint: 'free',
          },
        ];
        const residuals: NonlinearResidualPoint[] = ds.x.map((xv, i) => ({
          x: xv,
          yObserved: ds.y[i]!,
          yPredicted: dm.intercept + dm.slope * xv,
          residual: dm.residualsOrthogonal[i]!,
          weight: 1,
          rowIndex: ds.rowIndices[i]!,
          subcolumnIndex: ds.subcolumnIndices[i]!,
        }));
        const curvePoints = buildCurveGrid(ds.x, (xv) => dm.intercept + dm.slope * xv, 60);
        return {
          seriesId: ds.id,
          seriesName: ds.name,
          converged: true,
          ambiguous: false,
          iterations: 1,
          nPoints: dm.n,
          nExcluded: ds.nExcluded,
          df: dm.df,
          ssr: dm.ssWeighted,
          syx: dm.syx,
          rSquared: dm.r * dm.r,
          adjustedRSquared: dm.df > 0 ? 1 - ((1 - dm.r * dm.r) * (dm.n - 1)) / dm.df : Number.NaN,
          aicc: Number.NaN,
          parameters: params,
          derivedMetrics: {
            XIntercept: { value: dm.xIntercept },
            SigmaX: { value: dm.sigmaX },
            SigmaY: { value: dm.sigmaY },
          },
          residuals,
          curvePoints,
        };
      } else {
        const pb = passingBablokRegression(ds.x, ds.y, { confidenceLevel });
        const params: FittedParameterResult[] = [
          {
            name: 'Slope',
            value: pb.slope,
            se: null,
            ciLower: pb.slopeCI[0],
            ciUpper: pb.slopeCI[1],
            ciStatus:
              pb.slopeCI[0] !== null && pb.slopeCI[1] !== null
                ? 'bounded'
                : pb.slopeCI[0] === null && pb.slopeCI[1] === null
                  ? 'unbounded'
                  : pb.slopeCI[0] === null
                    ? 'lower_unbounded'
                    : 'upper_unbounded',
            constraint: 'free',
          },
          {
            name: 'YIntercept',
            value: pb.intercept,
            se: null,
            ciLower: pb.interceptCI[0],
            ciUpper: pb.interceptCI[1],
            ciStatus:
              pb.interceptCI[0] !== null && pb.interceptCI[1] !== null
                ? 'bounded'
                : pb.interceptCI[0] === null && pb.interceptCI[1] === null
                  ? 'unbounded'
                  : pb.interceptCI[0] === null
                    ? 'lower_unbounded'
                    : 'upper_unbounded',
            constraint: 'free',
          },
        ];
        const ssr = pb.residuals.reduce((a, r) => a + r * r, 0);
        const residuals: NonlinearResidualPoint[] = ds.x.map((xv, i) => ({
          x: xv,
          yObserved: ds.y[i]!,
          yPredicted: pb.fittedY[i]!,
          residual: pb.residuals[i]!,
          weight: 1,
          rowIndex: ds.rowIndices[i]!,
          subcolumnIndex: ds.subcolumnIndices[i]!,
        }));
        const curvePoints = buildCurveGrid(ds.x, (xv) => pb.intercept + pb.slope * xv, 60);
        return {
          seriesId: ds.id,
          seriesName: ds.name,
          converged: true,
          ambiguous: false,
          iterations: 1,
          nPoints: pb.n,
          nExcluded: ds.nExcluded,
          df: Math.max(pb.n - 2, 0),
          ssr,
          syx: pb.n > 2 ? Math.sqrt(ssr / (pb.n - 2)) : Number.NaN,
          rSquared: Number.NaN,
          adjustedRSquared: Number.NaN,
          aicc: Number.NaN,
          parameters: params,
          derivedMetrics: {
            CusumH: { value: pb.cusum.hStat },
            CusumPValue: { value: pb.cusum.pValue },
          },
          residuals,
          curvePoints,
        };
      }
    });

    return {
      kind: 'nonlinear_regression',
      equationId: spec.equationId,
      equationName: isDeming ? 'Deming Type II Linear Regression' : 'Passing-Bablok Regression',
      equationFormula: 'Y = Slope * X + YIntercept',
      weighting,
      robustLoss: 'none',
      ciMethod,
      alpha,
      isGlobalFit: false,
      fits,
    };
  }

  // Resolve standard or custom AST equation
  const eq: EquationDefinition =
    spec.equationId === 'custom'
      ? compileCustomEquation(spec.customExpression ?? '')
      : resolveEquation(spec.equationId);

  const { nlregConstraints, initialValues, sharedParameters, constraintModeMap } =
    convertSchemaConstraints(spec.constraints);
  // ROUT (robust fit → outliers flagged at FDR Q → least-squares fit of the remaining points) for
  // per-series fits: always with Lorentzian ("Robust (Lorentzian / ROUT)", Q = 1% unless set), and
  // with Huber / Tukey when a Q is given. Global shared-parameter fits use the robust loss itself.
  const routQFraction =
    robustLoss === 'none'
      ? undefined
      : spec.routQPercent !== undefined
        ? spec.routQPercent / 100
        : robustLoss === 'lorentzian'
          ? 0.01
          : undefined;

  // Regularized (penalized) fits: per-series only, ordinary least squares loss, Wald CIs.
  const regSpec = spec.regularization;
  const regTerms: Record<string, { target: number; scale: number }> = {};
  for (const [name, t] of Object.entries(regSpec?.terms ?? {})) {
    if (Number.isFinite(t.target) && Number.isFinite(t.scale) && t.scale > 0) regTerms[name] = t;
  }
  const regActive =
    regSpec !== undefined && regSpec.kind !== 'none' && Object.keys(regTerms).length > 0;

  const isGlobalFit = sharedParameters.length > 0 && seriesData.length >= 2 && !regActive;

  if (isGlobalFit) {
    const globalInputs: GlobalDatasetInput[] = seriesData.map((ds) => ({
      id: ds.id,
      name: ds.name,
      x: ds.x,
      y: ds.y,
      ...(ds.sd ? { sd: ds.sd } : {}),
      ...(ds.nReplicates ? { nReplicates: ds.nReplicates } : {}),
    }));

    const gFit = fitGlobalNonlinear(globalInputs, eq, {
      sharedParameters,
      constraints: nlregConstraints,
      initialValues,
      weighting: weighting as NlregWeightingMode,
      robustLoss,
      confidenceLevel,
    });

    const fits: NonlinearSeriesFitResult[] = gFit.datasets.map((dsFit, idx) => {
      const ds = seriesData[idx]!;
      const pVec = Float64Array.from(eq.parameters.map((p) => dsFit.parameters[p.name]!));
      const parameters: FittedParameterResult[] = dsFit.parameterList.map((p) => {
        const mode = constraintModeMap[p.name] ?? (p.fixed ? 'fixed' : 'free');
        const finiteCI = Number.isFinite(p.waldLower) && Number.isFinite(p.waldUpper);
        return {
          name: p.name,
          value: p.estimate,
          se: Number.isFinite(p.se) ? p.se : null,
          ciLower: p.fixed ? p.estimate : finiteCI ? p.waldLower : null,
          ciUpper: p.fixed ? p.estimate : finiteCI ? p.waldUpper : null,
          ciStatus: p.fixed ? 'fixed' : finiteCI ? 'bounded' : 'unbounded',
          constraint: mode,
        };
      });

      const derivedMetrics: NonlinearSeriesFitResult['derivedMetrics'] = {};
      for (const [k, v] of Object.entries(dsFit.derivedParameters)) {
        if (Number.isFinite(v)) derivedMetrics[k] = { value: v };
      }

      const residuals: NonlinearResidualPoint[] = ds.x.map((xv, i) => ({
        x: xv,
        yObserved: ds.y[i]!,
        yPredicted: dsFit.fittedY[i]!,
        residual: dsFit.residuals[i]!,
        weight: dsFit.weights[i] ?? 1,
        rowIndex: ds.rowIndices[i]!,
        subcolumnIndex: ds.subcolumnIndices[i]!,
      }));

      const curvePoints = buildCurveGrid(ds.x, (xv) => eq.evaluate(xv, pVec), 120);

      return {
        seriesId: ds.id,
        seriesName: ds.name,
        converged: gFit.converged,
        ambiguous: gFit.ambiguous,
        iterations: gFit.iterations,
        nPoints: ds.x.length,
        nExcluded: ds.nExcluded,
        df: gFit.df,
        ssr: dsFit.ssWeighted,
        syx: gFit.syx,
        rSquared: dsFit.rSquared,
        adjustedRSquared: dsFit.adjustedRSquared,
        aicc: gFit.aicc,
        parameters,
        derivedMetrics,
        maxOffDiagCorr: gFit.maxParameterCorrelation,
        runsTest: {
          nRuns: dsFit.runsTest.nRuns,
          expectedRuns: dsFit.runsTest.expectedRuns,
          pValue: dsFit.runsTest.pValue,
          deviatesFromModel: dsFit.runsTest.deviationFromModel,
        },
        residuals,
        curvePoints,
      };
    });

    // Optional model comparison against unconstrained separate fits
    let modelComparison: NonlinearRegressionResult['modelComparison'];
    if (spec.compareWith?.mode === 'shared_parameters') {
      const sepFits = seriesData.map((ds) =>
        fitNonlinear(ds.x, ds.y, eq, {
          constraints: nlregConstraints,
          initialValues,
          weighting: weighting as NlregWeightingMode,
          ...(ds.sd ? { sd: ds.sd } : {}),
          ...(ds.nReplicates ? { nReplicates: ds.nReplicates } : {}),
          robustLoss,
          confidenceLevel,
        }),
      );
      const ssAlt = sepFits.reduce((a, f) => a + f.ssWeighted, 0);
      const dfAlt = sepFits.reduce((a, f) => a + f.df, 0);
      const nFreeAlt = sepFits.reduce((a, f) => a + f.nFreeParams, 0);
      const cmp = compareModels({
        nullModel: {
          name: `Shared (${sharedParameters.join(', ')})`,
          n: gFit.totalN,
          nFreeParams: gFit.nFreeParams,
          ssWeighted: gFit.ssWeighted,
          df: gFit.df,
        },
        altModel: {
          name: 'Unconstrained separate curves',
          n: gFit.totalN,
          nFreeParams: nFreeAlt,
          ssWeighted: ssAlt,
          df: dfAlt,
        },
        method: spec.compareWith.method,
        alpha,
      });
      modelComparison = {
        preferredModel: cmp.preferredModel,
        method: cmp.method,
        ...(cmp.fTest
          ? {
              fStatistic: cmp.fTest.fStat,
              dfNum: cmp.fTest.dfNum,
              dfDen: cmp.fTest.dfDen,
              pValue: cmp.fTest.pValue,
            }
          : {}),
        deltaAicc: cmp.deltaAicc,
        probabilityAlternative: cmp.probabilityAlternative,
        summary: cmp.summary,
      };
    }

    return {
      kind: 'nonlinear_regression',
      equationId: spec.equationId,
      equationName: eq.name,
      equationFormula: eq.formula,
      weighting,
      robustLoss,
      ciMethod: 'asymptotic',
      alpha,
      isGlobalFit: true,
      fits,
      globalFit: {
        converged: gFit.converged,
        ssr: gFit.ssWeighted,
        df: gFit.df,
        rSquared: gFit.rSquared,
        aicc: gFit.aicc,
        sharedParameters,
      },
      ...(modelComparison ? { modelComparison } : {}),
    };
  }

  // Independent per-series fits (with exact Profile-Likelihood CIs by default)
  const rawFits = seriesData.map((ds) =>
    regActive
      ? fitRegularizedNonlinear(
          ds.x,
          ds.y,
          eq,
          {
            constraints: nlregConstraints,
            initialValues,
            weighting: weighting as NlregWeightingMode,
            ...(ds.sd ? { sd: ds.sd } : {}),
            ...(ds.nReplicates ? { nReplicates: ds.nReplicates } : {}),
            confidenceLevel,
          },
          {
            kind: regSpec!.kind as 'ridge' | 'lasso',
            lambda: regSpec!.autoLambda ? 'auto' : (regSpec!.lambda ?? 1),
            terms: regTerms,
          },
        )
      : fitNonlinear(ds.x, ds.y, eq, {
      constraints: nlregConstraints,
      initialValues,
      weighting: weighting as NlregWeightingMode,
      ...(ds.sd ? { sd: ds.sd } : {}),
      ...(ds.nReplicates ? { nReplicates: ds.nReplicates } : {}),
      robustLoss,
      ...(routQFraction !== undefined ? { routQ: routQFraction } : {}),
      confidenceLevel,
    }),
  );

  const fits: NonlinearSeriesFitResult[] = rawFits.map((fit, idx) => {
    const ds = seriesData[idx]!;
    const profileCIs =
      ciMethod === 'profile_likelihood' && !regActive
        ? computeProfileLikelihoodCIs(ds.x, ds.y, eq, fit, {
            confidenceLevel,
            constraints: nlregConstraints,
          })
        : null;

    const parameters: FittedParameterResult[] = fit.parameterList.map((p) => {
      if (p.shrunkToTarget) {
        // LASSO put the parameter exactly on its target: the user did not constrain it, and it has
        // no standard error or confidence interval.
        return {
          name: p.name,
          value: p.estimate,
          se: null,
          ciLower: null,
          ciUpper: null,
          ciStatus: 'shrunk_to_target',
          constraint: constraintModeMap[p.name] ?? 'free',
        };
      }
      const mode = constraintModeMap[p.name] ?? (p.fixed ? 'fixed' : 'free');
      if (profileCIs && profileCIs.parameters[p.name]) {
        const pc = profileCIs.parameters[p.name]!;
        return {
          name: p.name,
          value: p.estimate,
          se: Number.isFinite(p.se) ? p.se : null,
          ciLower: pc.lower,
          ciUpper: pc.upper,
          ciStatus: pc.status,
          constraint: mode,
        };
      }
      const finiteCI = Number.isFinite(p.waldLower) && Number.isFinite(p.waldUpper);
      return {
        name: p.name,
        value: p.estimate,
        se: Number.isFinite(p.se) ? p.se : null,
        ciLower: p.fixed ? p.estimate : finiteCI ? p.waldLower : null,
        ciUpper: p.fixed ? p.estimate : finiteCI ? p.waldUpper : null,
        ciStatus: p.fixed ? 'fixed' : finiteCI ? 'bounded' : 'unbounded',
        constraint: mode,
      };
    });

    // Derive EC50 / IC50 CIs monotonically from LogEC50 / LogIC50 profile CIs when available
    const paramByName = new Map(parameters.map((p) => [p.name, p]));
    const derivedMetrics: NonNullable<NonlinearSeriesFitResult['derivedMetrics']> = {};
    for (const [k, v] of Object.entries(fit.derivedParameters)) {
      if (!Number.isFinite(v)) continue;
      if (k === 'EC50' && paramByName.has('LogEC50')) {
        const lp = paramByName.get('LogEC50')!;
        derivedMetrics[k] = {
          value: v,
          ciLower: lp.ciLower !== null ? Math.pow(10, lp.ciLower) : null,
          ciUpper: lp.ciUpper !== null ? Math.pow(10, lp.ciUpper) : null,
        };
      } else if (k === 'IC50' && paramByName.has('LogIC50')) {
        const lp = paramByName.get('LogIC50')!;
        derivedMetrics[k] = {
          value: v,
          ciLower: lp.ciLower !== null ? Math.pow(10, lp.ciLower) : null,
          ciUpper: lp.ciUpper !== null ? Math.pow(10, lp.ciUpper) : null,
        };
      } else {
        derivedMetrics[k] = { value: v };
      }
    }

    const routSet = new Set(fit.routOutliers?.outlierIndices ?? []);
    const residuals: NonlinearResidualPoint[] = ds.x.map((xv, i) => ({
      x: xv,
      yObserved: ds.y[i]!,
      yPredicted: fit.fittedY[i]!,
      residual: fit.residuals[i]!,
      weight: fit.weights[i]!,
      rowIndex: ds.rowIndices[i]!,
      subcolumnIndex: ds.subcolumnIndices[i]!,
      ...(routSet.has(i) ? { outlierFlagged: true } : {}),
    }));

    // Smooth fitted curve with 95% delta-method confidence band (120 linear points, plus 120
    // log-spaced points when X is positive and spans ≥ 1 decade; see curveGridX)
    const xMin = minOfAll(ds.x);
    const xMax = maxOfAll(ds.x);
    const gridX = curveGridX(ds.x, 120);
    const bandPts = interpolateYFromX(gridX, eq, fit, [xMin, xMax], confidenceLevel);
    const curvePoints = bandPts
      .filter((pt) => Number.isFinite(pt.interpolated))
      .map((pt) => ({
        x: pt.input,
        y: pt.interpolated,
        ...(Number.isFinite(pt.ciLower) ? { ciLower: pt.ciLower } : {}),
        ...(Number.isFinite(pt.ciUpper) ? { ciUpper: pt.ciUpper } : {}),
      }));

    // Optional unknowns interpolation
    let interpolated: NonlinearSeriesFitResult['interpolated'];
    if (spec.interpolateUnknowns && spec.interpolateUnknowns.values.length > 0) {
      const interp = interpolateUnknowns({
        direction: spec.interpolateUnknowns.direction,
        values: spec.interpolateUnknowns.values,
        equation: eq,
        fit,
        dataXRange: [xMin, xMax],
        confidenceLevel,
      });
      interpolated = interp.map((pt) => ({
        input: pt.input,
        output: Number.isFinite(pt.interpolated) ? pt.interpolated : null,
        ciLower: Number.isFinite(pt.ciLower) ? pt.ciLower : null,
        ciUpper: Number.isFinite(pt.ciUpper) ? pt.ciUpper : null,
      }));
    }

    return {
      seriesId: ds.id,
      seriesName: ds.name,
      converged: fit.converged,
      ambiguous: fit.ambiguous || (profileCIs?.hasUnbounded ?? false),
      iterations: fit.iterations,
      ...(fit.stopReason ? { stopReason: fit.stopReason } : {}),
      ...(() => {
        const reg = (fit as Partial<RegularizedFitResult>).regularization;
        if (!reg) return {};
        return {
          regularization: {
            kind: reg.kind,
            lambda: reg.lambda,
            lambdaChosenBy: reg.lambdaChosenBy,
            sigmaRef: reg.sigmaRef,
            effectiveParameters: reg.effectiveParameters,
            penalty: reg.penalty,
            terms: reg.terms.map((t) => ({ ...t })),
            ...(reg.cv
              ? {
                  cv: {
                    folds: reg.cv.folds,
                    grid: reg.cv.grid.map((g) => ({
                      lambda: g.lambda,
                      cvError: Number.isFinite(g.cvError) ? g.cvError : null,
                    })),
                  },
                }
              : {}),
          },
        };
      })(),
      nPoints: fit.n,
      nExcluded: ds.nExcluded,
      df: fit.df,
      ssr: fit.ssWeighted,
      syx: fit.syx,
      rSquared: fit.rSquared,
      adjustedRSquared: fit.adjustedRSquared,
      aicc: fit.aicc,
      parameters,
      derivedMetrics,
      covarianceMatrix: fit.covarianceMatrix.map((row) => [...row]),
      correlationMatrix: fit.correlationMatrix.map((row) => [...row]),
      maxOffDiagCorr: fit.maxParameterCorrelation,
      runsTest: {
        nRuns: fit.runsTest.nRuns,
        expectedRuns: fit.runsTest.expectedRuns,
        pValue: fit.runsTest.pValue,
        deviatesFromModel: fit.runsTest.deviationFromModel,
      },
      residuals,
      curvePoints,
      ...(interpolated ? { interpolated } : {}),
    };
  });

  // Optional model comparison (null_equation OR shared_parameters)
  let modelComparison: NonlinearRegressionResult['modelComparison'];
  if (!regActive && spec.compareWith?.mode === 'null_equation' && spec.compareWith.nullEquationId && seriesData.length > 0) {
    const nullEq = resolveEquation(spec.compareWith.nullEquationId);
    const ds0 = seriesData[0]!;
    const nullParamNames = new Set(nullEq.parameters.map((p) => p.name));
    const compatConstraints: Record<string, NlregParameterConstraint> = {};
    for (const [k, v] of Object.entries(nlregConstraints)) {
      if (nullParamNames.has(k)) compatConstraints[k] = v;
    }
    const compatInitial: Record<string, number> = {};
    for (const [k, v] of Object.entries(initialValues)) {
      if (nullParamNames.has(k)) compatInitial[k] = v;
    }
    const altFit = rawFits[0]!;
    // With ROUT, both models are fitted by least squares to the same points: those the main fit kept.
    const kept0 = routQFraction !== undefined ? routKeptMask(altFit, ds0.x.length) : null;
    const pick0 = (a: readonly number[]) => (kept0 ? a.filter((_, i) => kept0[i]) : a);
    const nullFit = fitNonlinear(pick0(ds0.x), pick0(ds0.y), nullEq, {
      constraints: compatConstraints,
      initialValues: compatInitial,
      weighting: weighting as NlregWeightingMode,
      ...(ds0.sd ? { sd: pick0(ds0.sd) } : {}),
      ...(ds0.nReplicates ? { nReplicates: pick0(ds0.nReplicates) } : {}),
      robustLoss: kept0 ? 'none' : robustLoss,
      confidenceLevel,
    });
    const cmp = compareModels({
      nullModel: {
        name: nullEq.name,
        n: nullFit.n,
        nFreeParams: nullFit.nFreeParams,
        ssWeighted: nullFit.ssWeighted,
        df: nullFit.df,
      },
      altModel: {
        name: eq.name,
        n: altFit.n,
        nFreeParams: altFit.nFreeParams,
        ssWeighted: altFit.ssWeighted,
        df: altFit.df,
      },
      method: spec.compareWith.method,
      alpha,
    });
    modelComparison = {
      preferredModel: cmp.preferredModel,
      method: cmp.method,
      ...(cmp.fTest
        ? {
            fStatistic: cmp.fTest.fStat,
            dfNum: cmp.fTest.dfNum,
            dfDen: cmp.fTest.dfDen,
            pValue: cmp.fTest.pValue,
          }
        : {}),
      deltaAicc: cmp.deltaAicc,
      probabilityAlternative: cmp.probabilityAlternative,
      summary: cmp.summary,
    };
  } else if (
    !regActive &&
    spec.compareWith?.mode === 'shared_parameters' &&
    spec.compareWith.sharedParams &&
    spec.compareWith.sharedParams.length > 0 &&
    seriesData.length >= 2
  ) {
    // With ROUT, the shared fit uses least squares on the points each separate fit kept.
    const gInputs: GlobalDatasetInput[] = seriesData.map((ds, idx) => {
      const kept = routQFraction !== undefined ? routKeptMask(rawFits[idx]!, ds.x.length) : null;
      const pick = (a: readonly number[]) => (kept ? a.filter((_, i) => kept[i]) : a);
      return {
        id: ds.id,
        name: ds.name,
        x: pick(ds.x),
        y: pick(ds.y),
        ...(ds.sd ? { sd: pick(ds.sd) } : {}),
        ...(ds.nReplicates ? { nReplicates: pick(ds.nReplicates) } : {}),
      };
    });
    const nullGlobal = fitGlobalNonlinear(gInputs, eq, {
      sharedParameters: spec.compareWith.sharedParams,
      constraints: nlregConstraints,
      initialValues,
      weighting: weighting as NlregWeightingMode,
      robustLoss: routQFraction !== undefined ? 'none' : robustLoss,
      confidenceLevel,
    });
    const ssAlt = rawFits.reduce((a, f) => a + f.ssWeighted, 0);
    const dfAlt = rawFits.reduce((a, f) => a + f.df, 0);
    const nFreeAlt = rawFits.reduce((a, f) => a + f.nFreeParams, 0);
    const cmp = compareModels({
      nullModel: {
        name: `Shared (${spec.compareWith.sharedParams.join(', ')})`,
        n: nullGlobal.totalN,
        nFreeParams: nullGlobal.nFreeParams,
        ssWeighted: nullGlobal.ssWeighted,
        df: nullGlobal.df,
      },
      altModel: {
        name: 'Separate fits per curve',
        n: nullGlobal.totalN,
        nFreeParams: nFreeAlt,
        ssWeighted: ssAlt,
        df: dfAlt,
      },
      method: spec.compareWith.method,
      alpha,
    });
    modelComparison = {
      preferredModel: cmp.preferredModel,
      method: cmp.method,
      ...(cmp.fTest
        ? {
            fStatistic: cmp.fTest.fStat,
            dfNum: cmp.fTest.dfNum,
            dfDen: cmp.fTest.dfDen,
            pValue: cmp.fTest.pValue,
          }
        : {}),
      deltaAicc: cmp.deltaAicc,
      probabilityAlternative: cmp.probabilityAlternative,
      summary: cmp.summary,
    };
  }

  return {
    kind: 'nonlinear_regression',
    equationId: spec.equationId,
    equationName: eq.name,
    equationFormula: eq.formula,
    weighting,
    robustLoss: regActive ? 'none' : robustLoss,
    ciMethod: regActive ? 'asymptotic' : ciMethod,
    alpha,
    isGlobalFit: false,
    fits,
    ...(modelComparison ? { modelComparison } : {}),
  };
}

// ============================================================================
// Statistical Analysis Dispatchers
// ============================================================================

function evaluateOneSampleSpec(table: DataTable, spec: OneSampleTestSpec): AnalysisResult {
  const groups = extractNamedNumericGroups(table, spec.columnIds);
  if (spec.method === 'wilcoxon_signed_rank') {
    return runOneSampleWilcoxon(groups, spec.hypotheticalMean, {
      alpha: spec.alpha,
      tail: spec.tail,
      continuityCorrection: spec.continuityCorrection,
      zeroHandling: spec.zeroHandling,
    });
  }
  return runOneSampleTTests(groups, spec.hypotheticalMean, {
    alpha: spec.alpha,
    tail: spec.tail,
  });
}

/**
 * Two data sets as matched pairs for a paired test: entry i of `a` and entry i of `b` come from the
 * same row (and, on a replicates table, the same subcolumn). A blank or excluded value is null, so
 * the test drops that one pair. Tables that hold no matched pairs are an Error.
 */
function extractMatchedPairs(
  table: DataTable,
  idA: string,
  idB: string,
): { a: (number | null)[]; b: (number | null)[] } {
  const a: (number | null)[] = [];
  const b: (number | null)[] = [];
  const value = (columnId: string, subcolumnIndex: number, rowIndex: number): number | null => {
    const v = getEffectiveCellValue(table, { columnId, subcolumnIndex, rowIndex });
    return typeof v === 'number' && Number.isFinite(v) ? v : null;
  };
  if (table.kind === 'column' || table.kind === 'multiple_variables') {
    const lengths = table.columns.filter((c) => c.id === idA || c.id === idB).map((c) => c.values.length);
    const nRows = maxOfAll(0, lengths);
    for (let r = 0; r < nRows; r++) {
      a.push(value(idA, 0, r));
      b.push(value(idB, 0, r));
    }
    return { a, b };
  }
  if (table.kind === 'xy' || table.kind === 'grouped') {
    if (table.subcolumnFormat !== 'replicates') {
      throw new Error(
        'Paired tests need each pair of values. This table holds means with SD, SEM or CI and N; enter the replicate values, or choose an unpaired test.',
      );
    }
    const sets = (table.kind === 'xy' ? table.series : table.groups).filter((s) => s.id === idA || s.id === idB);
    const nSub = maxOfAll(0, sets.map((s) => s.subcolumns.length));
    const nRows = maxOfAll(0, sets.flatMap((s) => s.subcolumns.map((sc) => sc.length)));
    for (let r = 0; r < nRows; r++) {
      // A row whose X value is excluded is left out, as everywhere else.
      if (table.kind === 'xy' && isXyRowExcluded(table, r)) continue;
      for (let sub = 0; sub < nSub; sub++) {
        a.push(value(idA, sub, r));
        b.push(value(idB, sub, r));
      }
    }
    return { a, b };
  }
  throw new Error(
    `Paired tests need two data sets with matched values side by side in each row; a ${table.kind.replace(/_/g, ' ')} table has none. Use a Column table, or choose an unpaired test.`,
  );
}

function evaluateTwoSampleSpec(table: DataTable, spec: TwoSampleTestSpec): AnalysisResult {
  const groups = extractNamedNumericGroups(table);
  const gA = spec.groupAId ? groups.find((g) => g.id === spec.groupAId) : groups[0];
  const gB = spec.groupBId
    ? groups.find((g) => g.id === spec.groupBId)
    : groups.find((g) => g.id !== gA?.id);
  if (!gA || !gB) {
    throw new Error('Two-sample test requires at least two groups');
  }

  // Paired tests keep the values lined up by row (and replicate), so a blank or excluded value drops
  // its own pair instead of shifting every later pair.
  let valsA: ArrayLike<number | null | undefined> = gA.values;
  let valsB: ArrayLike<number | null | undefined> = gB.values;
  const isPaired =
    spec.method === 'paired_t' ||
    spec.method === 'ratio_paired_t' ||
    spec.method === 'wilcoxon_signed_rank';
  if (isPaired) {
    const pairs = extractMatchedPairs(table, gA.id, gB.id);
    valsA = pairs.a;
    valsB = pairs.b;
  }

  const opts = {
    alpha: spec.alpha,
    tail: spec.tail,
    groupAId: gA.id,
    groupAName: gA.name,
    groupBId: gB.id,
    groupBName: gB.name,
  };

  const core = ((): TwoSampleTestResult => {
    switch (spec.method) {
      case 'student_t':
        return studentTTest(valsA as number[], valsB as number[], opts);
      case 'welch_t':
        return welchTTest(valsA as number[], valsB as number[], opts);
      case 'paired_t':
        return pairedTTest(valsA as number[], valsB as number[], opts);
      case 'ratio_paired_t':
        return ratioPairedTTest(valsA as number[], valsB as number[], opts);
      case 'mann_whitney':
        return mannWhitneyU(valsA as number[], valsB as number[], {
          ...opts,
          continuityCorrection: spec.continuityCorrection,
        });
      case 'wilcoxon_signed_rank':
        return wilcoxonSignedRank(valsA as number[], valsB as number[], {
          ...opts,
          continuityCorrection: spec.continuityCorrection,
          zeroHandling: spec.zeroHandling,
        });
      case 'kolmogorov_smirnov':
        return kolmogorovSmirnovTest(valsA, valsB, opts);
    }
  })();
  // Options / Residuals tab extras (descriptives, AICc, residuals, graph data, pairing).
  return {
    ...core,
    ...twoSampleExtras(valsA, valsB, {
      method: spec.method,
      alpha: spec.alpha,
      zeroHandling: spec.zeroHandling,
      descriptives: spec.descriptives,
      compareAicc: spec.compareAicc,
      residuals: spec.residuals,
      graphs: !!spec.graphs && Object.values(spec.graphs).some(Boolean),
      groupAId: gA.id,
      groupAName: gA.name,
      groupBId: gB.id,
      groupBName: gB.name,
    }),
  };
}

/**
 * Prism one-way extras: test for linear trend, both unequal-SD ANOVAs, equal-SD tests, residuals for
 * every design, and RM comparisons without assuming sphericity (each uses only its two columns).
 */
function withOneWayExtras(table: DataTable, spec: OneWayAnovaSpec, base: AnalysisResult): AnalysisResult {
  if (base.kind !== 'one_way_anova') return base;
  const res: OneWayAnovaResult = { ...base };
  const alpha = spec.alpha ?? 0.05;
  const residualOpts = spec.residuals && Object.values(spec.residuals).some(Boolean) ? spec.residuals : undefined;
  if (spec.method === 'rm_one_way' || spec.method === 'friedman') {
    if (table.kind !== 'column') return res;
    const { matrix, colIds, colNames } = extractAlignedRowMatrix(table, spec.columnIds);
    if (spec.method === 'rm_one_way') {
      if (spec.linearTrend) res.linearTrend = linearTrendTestRm(matrix, alpha);
      if (spec.postHoc && (spec.sphericityCorrection ?? 'geisser_greenhouse') !== 'none') {
        res.postHoc = rmPostHocWithoutSphericity(matrix, colIds, colNames, spec.postHoc, alpha);
      }
    }
    if (residualOpts) {
      const { y, r } = rmResiduals(matrix, spec.method === 'friedman' ? 'median' : 'mean');
      res.residualDiagnostics = residualDiagnostics(y, r, residualOpts, alpha);
    }
    return res;
  }
  const groups = extractNamedNumericGroups(table, spec.columnIds);
  const values = groups.map((g) => g.values);
  if (spec.method === 'ordinary' && spec.linearTrend) res.linearTrend = linearTrendTest(values, alpha);
  if (spec.method === 'welch' || spec.method === 'brown_forsythe') {
    res.unequalVarianceTests = welchAndBrownForsythe(groups, alpha);
  }
  if (spec.equalSdTests && spec.method !== 'kruskal_wallis') res.equalSdTests = equalSdTests(values, alpha);
  if (residualOpts && spec.method !== 'ordinary') {
    const { y, r } = groupResiduals(values, spec.method === 'kruskal_wallis' ? 'median' : 'mean');
    res.residualDiagnostics = residualDiagnostics(y, r, residualOpts, alpha);
  }
  return res;
}

function evaluateOneWayAnovaSpec(table: DataTable, spec: OneWayAnovaSpec): AnalysisResult {
  if (spec.method === 'rm_one_way' || spec.method === 'friedman') {
    if (table.kind !== 'column') {
      throw new Error(`1-way RM / Friedman requires a Column table (got "${table.kind}")`);
    }
    const { matrix, colIds, colNames } = extractAlignedRowMatrix(table, spec.columnIds);
    if (spec.method === 'friedman') {
      return friedmanTest(matrix, {
        alpha: spec.alpha,
        conditionIds: colIds,
        conditionNames: colNames,
        postHoc: spec.postHoc,
      });
    }
    return rmOneWayAnova(matrix, {
      alpha: spec.alpha,
      sphericityCorrection: spec.sphericityCorrection,
      conditionIds: colIds,
      conditionNames: colNames,
      postHoc: spec.postHoc,
    });
  }

  const groups = extractNamedNumericGroups(table, spec.columnIds);
  const opts = { alpha: spec.alpha, postHoc: spec.postHoc };
  switch (spec.method) {
    case 'ordinary': {
      const res = oneWayAnova(groups, opts);
      if (!spec.residuals || !Object.values(spec.residuals).some(Boolean)) return res;
      // Residual = value − its group mean (the ordinary one-way ANOVA model).
      const y: number[] = [];
      const r: number[] = [];
      for (const g of groups) {
        const vals = Array.from(g.values as ArrayLike<number | null | undefined>).filter(
          (v): v is number => typeof v === 'number' && Number.isFinite(v),
        );
        if (vals.length === 0) continue;
        const m = vals.reduce((a, b) => a + b, 0) / vals.length;
        for (const v of vals) {
          y.push(v);
          r.push(v - m);
        }
      }
      return { ...res, residualDiagnostics: residualDiagnostics(y, r, spec.residuals, spec.alpha ?? 0.05) };
    }
    case 'welch':
      return welchOneWayAnova(groups, opts);
    case 'brown_forsythe':
      return brownForsytheOneWayAnova(groups, opts);
    case 'kruskal_wallis':
      return kruskalWallis(groups, opts);
  }
}

/** SD of a cell entered as Mean with SD, SEM or 95% CI half-width, and N. */
function summarySd(format: GroupedTable['subcolumnFormat'], err: number, n: number): number {
  if (!Number.isFinite(err) || err < 0) return Number.NaN;
  if (format === 'mean_sem_n') return err * Math.sqrt(n);
  if (format === 'mean_ci_n') return n >= 2 ? (err / tQuantile(0.975, n - 1)) * Math.sqrt(n) : Number.NaN;
  return err;
}

/**
 * One Mean / error / N cell of a summary table, read through the exclusions (a masked value is never
 * used, whatever is typed behind the mask).
 *
 * Null when the cell is left out: its mean is blank or excluded, or its error value or its N is
 * excluded (an exclusion on any of the three leaves the whole cell out). A cell that is used must
 * hold a whole N of 1 or more and, when N is 2 or more, an error value of 0 or more; anything else
 * is an Error that names the cell (`where`) instead of a guess.
 */
function readSummaryCell(
  t: GroupedTable,
  columnId: string,
  rowIndex: number,
  where: string,
): { mean: number; sd: number; n: number } | null {
  const ref = (subcolumnIndex: number) => ({ columnId, subcolumnIndex, rowIndex });
  const mean = getEffectiveCellValue(t, ref(0));
  if (typeof mean !== 'number' || !Number.isFinite(mean)) return null;
  if (isCellExcluded(t, ref(1)) || isCellExcluded(t, ref(2))) return null;
  const found = (v: number | string | null) => (v === null || v === '' ? 'nothing' : String(v));
  const n = getEffectiveCellValue(t, ref(2));
  if (typeof n !== 'number' || !Number.isInteger(n) || n < 1) {
    throw new Error(`${where}: N must be a whole number of 1 or more (found ${found(n)}).`);
  }
  // One value has no spread, so its error value is not needed.
  if (n === 1) return { mean, sd: 0, n };
  const err = getEffectiveCellValue(t, ref(1));
  if (typeof err !== 'number' || !Number.isFinite(err) || err < 0) {
    const errName =
      t.subcolumnFormat === 'mean_sem_n' ? 'SEM' : t.subcolumnFormat === 'mean_ci_n' ? '95% CI' : 'SD';
    throw new Error(`${where}: the ${errName} must be a number of 0 or more (found ${found(err)}).`);
  }
  return { mean, sd: summarySd(t.subcolumnFormat, err, n), n };
}

/**
 * n values with exactly the given mean and sample SD. Any linear-model ANOVA depends on a cell only
 * through its n, mean and SD, so analysing these reproduces the ANOVA of the original raw data.
 */
function pseudoValuesFromSummary(mean: number, sd: number, n: number): number[] {
  const k = Math.round(n);
  if (!(k >= 1) || !Number.isFinite(mean)) return [];
  if (k === 1 || !(sd > 0)) return new Array<number>(k).fill(mean);
  const z = Array.from({ length: k }, (_, i) => i - (k - 1) / 2);
  const sz = Math.sqrt(z.reduce((a, v) => a + v * v, 0) / (k - 1));
  return z.map((v) => mean + (sd * v) / sz);
}

/** Names as levels: blank → "<fallback> N", repeats → "name (2)", so rows never merge. */
function uniqueLevelNames(labels: ReadonlyArray<string | undefined>, fallback: string): string[] {
  const seen = new Map<string, number>();
  return labels.map((raw, i) => {
    const base = (raw ?? '').trim() || `${fallback} ${i + 1}`;
    const count = seen.get(base) ?? 0;
    seen.set(base, count + 1);
    return count === 0 ? base : `${base} (${count + 1})`;
  });
}

function evaluateMultipleTTestsSpec(table: DataTable, spec: MultipleTTestsSpec): AnalysisResult {
  if (table.kind !== 'grouped' && table.kind !== 'xy') {
    throw new Error(`Multiple t tests need a Grouped or XY table (got "${table.kind}")`);
  }
  const t = table.kind === 'xy' ? xyTableAsGrouped(table) : (table as GroupedTable);
  const picked =
    spec.columnIds && spec.columnIds.length > 0
      ? spec.columnIds.map((id) => t.groups.find((g) => g.id === id)).filter((g): g is GroupedTable['groups'][number] => Boolean(g))
      : t.groups;
  if (picked.length < 2) throw new Error('Multiple t tests compare two data sets: choose two data sets (columns).');
  const [gA, gB] = [picked[0]!, picked[1]!];
  const summary = t.subcolumnFormat !== 'replicates';
  if (summary && (spec.paired || spec.nonparametric)) {
    throw new Error('Paired and nonparametric tests need each replicate value; this table holds means with SD/SEM and N.');
  }
  const nRows = maxOfAll(t.rowLabels.length, t.groups.flatMap((g) => g.subcolumns.map((sc) => sc.length)), 0);
  const labels = uniqueLevelNames(Array.from({ length: nRows }, (_, r) => t.rowLabels[r]), 'Row');
  const cell = (g: typeof gA, sub: number, r: number) => {
    const v = getEffectiveCellValue(t, { columnId: g.id, subcolumnIndex: sub, rowIndex: r });
    return typeof v === 'number' && Number.isFinite(v) ? v : Number.NaN;
  };
  const rows: MultipleTTestsRowInput[] = [];
  for (let r = 0; r < nRows; r++) {
    if (summary) {
      const read = (g: typeof gA) => {
        const m = cell(g, 0, r);
        const n = Number.isFinite(cell(g, 2, r)) ? cell(g, 2, r) : Number.NaN;
        // A blank N leaves the row without a test; a typed N that is not a count is a mistake.
        if (Number.isFinite(m) && Number.isFinite(n) && !(Number.isInteger(n) && n >= 1)) {
          throw new Error(`"${labels[r]!}", "${g.name}": N must be a whole number of 1 or more (found ${n}).`);
        }
        const sd = summarySd(t.subcolumnFormat, cell(g, 1, r), n);
        return { mean: m, sd, n };
      };
      const a = read(gA);
      const b = read(gB);
      if (!Number.isFinite(a.mean) && !Number.isFinite(b.mean)) continue;
      rows.push({ label: labels[r]!, a: [], b: [], summaryA: a, summaryB: b });
    } else {
      const a = gA.subcolumns.map((_, k) => cell(gA, k, r));
      const b = gB.subcolumns.map((_, k) => cell(gB, k, r));
      if (!a.some(Number.isFinite) && !b.some(Number.isFinite)) continue;
      rows.push({ label: labels[r]!, a, b });
    }
  }
  if (rows.length === 0) throw new Error('Multiple t tests need values in at least one row of both data sets.');
  return runMultipleTTests(rows, spec, { a: gA.name || 'A', b: gB.name || 'B' });
}

function evaluateTwoWayAnovaSpec(table: DataTable, spec: TwoWayAnovaSpec): AnalysisResult {
  if (table.kind !== 'grouped' && table.kind !== 'xy') {
    throw new Error(`2-way ANOVA needs a Grouped or XY table (got "${table.kind}")`);
  }
  // Analyze only the chosen data sets, under this analysis's factor names when given. On XY data
  // each X value is a row (the row factor), as in Prism.
  const fullTable = table.kind === 'xy' ? xyTableAsGrouped(table) : (table as GroupedTable);
  const chosen = spec.columnIds && spec.columnIds.length > 0 ? new Set(spec.columnIds) : null;
  const grpTable: GroupedTable = {
    ...fullTable,
    groups: chosen ? fullTable.groups.filter((g) => chosen.has(g.id)) : fullTable.groups,
    rowFactorName: spec.rowFactorName?.trim() || fullTable.rowFactorName,
    columnFactorName: spec.columnFactorName?.trim() || fullTable.columnFactorName,
  };
  // Every row with data, including rows typed below the last row title, with unique non-empty
  // names: blank or repeated titles must not merge separate rows (or data sets) into one level.
  const nRows = maxOfAll(grpTable.rowLabels.length, grpTable.groups.flatMap((g) => g.subcolumns.map((sc) => sc.length)), 0);
  const uniqueNames = (labels: ReadonlyArray<string | undefined>, fallback: string): string[] => {
    const seen = new Map<string, number>();
    return labels.map((raw, i) => {
      const base = (raw ?? '').trim() || `${fallback} ${i + 1}`;
      const count = seen.get(base) ?? 0;
      seen.set(base, count + 1);
      return count === 0 ? base : `${base} (${count + 1})`;
    });
  };
  const rowLabels = uniqueNames(
    Array.from({ length: nRows }, (_, r) => grpTable.rowLabels[r]),
    'Row',
  );
  const colNames = uniqueNames(grpTable.groups.map((g) => g.name), 'Data set');
  // On XY data a row whose X value is excluded is left out altogether, as if it had been deleted.
  const usedRows = Array.from({ length: nRows }, (_, r) => r).filter(
    (r) => !(table.kind === 'xy' && isXyRowExcluded(table, r)),
  );
  const usedRowLabels = usedRows.map((r) => rowLabels[r]!);

  const isSummary = grpTable.subcolumnFormat !== 'replicates';
  if (isSummary && spec.method !== 'ordinary_type3') {
    throw new Error(
      'Repeated-measures two-way ANOVA needs each subject\u2019s values. This table holds Mean, error and N; choose ordinary two-way ANOVA, or enter the replicate values.',
    );
  }

  if (spec.method === 'ordinary_type3') {
    const obs: TwoWayObservation[] = [];
    for (const r of usedRows) {
      for (const [gi, g] of grpTable.groups.entries()) {
        if (isSummary) {
          const cell = readSummaryCell(grpTable, g.id, r, `"${rowLabels[r]!}", "${colNames[gi]!}"`);
          if (!cell) continue;
          for (const y of pseudoValuesFromSummary(cell.mean, cell.sd, cell.n)) {
            obs.push({ y, row: rowLabels[r]!, col: colNames[gi]! });
          }
          continue;
        }
        for (let sub = 0; sub < g.subcolumns.length; sub++) {
          const v = getEffectiveCellValue(grpTable, {
            columnId: g.id,
            subcolumnIndex: sub,
            rowIndex: r,
          });
          if (typeof v === 'number' && Number.isFinite(v)) {
            obs.push({ y: v, row: rowLabels[r]!, col: colNames[gi]! });
          }
        }
      }
    }
    const res = twoWayAnovaType3(obs, {
      alpha: spec.alpha,
      rowFactorName: grpTable.rowFactorName,
      colFactorName: grpTable.columnFactorName,
      rowLevels: rowLabels.filter((l) => obs.some((o) => o.row === l)),
      colLevels: colNames.filter((c) => obs.some((o) => o.col === c)),
      postHoc: spec.postHoc,
      ...(spec.includeInteraction !== undefined ? { includeInteraction: spec.includeInteraction } : {}),
      // Residuals of a summary table would be those of the stand-in values, not of real data.
      ...(spec.residuals && !isSummary ? { residuals: spec.residuals } : {}),
    });
    if (res.table.length === 0) {
      const rowsWithData = new Set(obs.map((o) => o.row)).size;
      const setsWithData = new Set(obs.map((o) => o.col)).size;
      throw new Error(
        rowsWithData < 2 || setsWithData < 2
          ? `Two-way ANOVA needs values in at least 2 rows and 2 data sets (found ${rowsWithData} row${rowsWithData === 1 ? '' : 's'} and ${setsWithData} data set${setsWithData === 1 ? '' : 's'} with values).`
          : (res as { warnings?: string[] }).warnings?.[0] ?? 'Not enough values to fit the two-way ANOVA model.',
      );
    }
    if (isSummary && spec.residuals && Object.values(spec.residuals).some(Boolean)) {
      return {
        ...res,
        warnings: [
          ...(res.warnings ?? []),
          'Residual checks need the individual values; this table holds means, so they were not run.',
        ],
      };
    }
    return res;
  }

  if (spec.method === 'rm_row') {
    // Each subcolumn within each group is a subject measured repeatedly across all rows
    const subjects: Array<{ subjectId: string; betweenGroup: string; withinValues: number[] }> = [];
    for (const g of grpTable.groups) {
      for (let sub = 0; sub < g.subcolumns.length; sub++) {
        const vals: number[] = [];
        let ok = true;
        for (const r of usedRows) {
          const v = getEffectiveCellValue(grpTable, {
            columnId: g.id,
            subcolumnIndex: sub,
            rowIndex: r,
          });
          if (typeof v !== 'number' || !Number.isFinite(v)) {
            ok = false;
            break;
          }
          vals.push(v);
        }
        if (ok) {
          subjects.push({
            subjectId: `${g.id}::S${sub + 1}`,
            betweenGroup: colNames[grpTable.groups.indexOf(g)]!,
            withinValues: vals,
          });
        }
      }
    }
    return rmTwoWayMixedAnova({
      subjects,
      betweenLevels: colNames,
      withinLevels: usedRowLabels,
      method: 'rm_row',
      betweenFactorName: grpTable.columnFactorName,
      withinFactorName: grpTable.rowFactorName,
      sphericityCorrection: spec.sphericityCorrection,
      alpha: spec.alpha,
    });
  }

  if (spec.method === 'rm_column') {
    // Each subcolumn within each row is a subject measured repeatedly across all columns
    const maxSub = maxOfAll(0, grpTable.groups.map((g) => g.subcolumns.length));
    const subjects: Array<{ subjectId: string; betweenGroup: string; withinValues: number[] }> = [];
    for (const r of usedRows) {
      for (let sub = 0; sub < maxSub; sub++) {
        const vals: number[] = [];
        let ok = true;
        for (const g of grpTable.groups) {
          const v = getEffectiveCellValue(grpTable, {
            columnId: g.id,
            subcolumnIndex: sub,
            rowIndex: r,
          });
          if (typeof v !== 'number' || !Number.isFinite(v)) {
            ok = false;
            break;
          }
          vals.push(v);
        }
        if (ok) {
          subjects.push({
            subjectId: `${rowLabels[r]!}::S${sub + 1}`,
            betweenGroup: rowLabels[r]!,
            withinValues: vals,
          });
        }
      }
    }
    return rmTwoWayMixedAnova({
      subjects,
      betweenLevels: usedRowLabels,
      withinLevels: colNames,
      method: 'rm_column',
      betweenFactorName: grpTable.rowFactorName,
      withinFactorName: grpTable.columnFactorName,
      sphericityCorrection: spec.sphericityCorrection,
      alpha: spec.alpha,
    });
  }

  // Doubly RM ('rm_both'): each subcolumn index is a subject across every (row, col) cell
  const maxSub = maxOfAll(0, grpTable.groups.map((g) => g.subcolumns.length));
  const subjects: number[][][] = [];
  for (let sub = 0; sub < maxSub; sub++) {
    const tensor: number[][] = [];
    let ok = true;
    for (const r of usedRows) {
      const rowVals: number[] = [];
      for (const g of grpTable.groups) {
        const v = getEffectiveCellValue(grpTable, {
          columnId: g.id,
          subcolumnIndex: sub,
          rowIndex: r,
        });
        if (typeof v !== 'number' || !Number.isFinite(v)) {
          ok = false;
          break;
        }
        rowVals.push(v);
      }
      if (!ok) break;
      tensor.push(rowVals);
    }
    if (ok) subjects.push(tensor);
  }
  return rmTwoWayBothAnova({
    subjects,
    rowLevels: usedRowLabels,
    colLevels: colNames,
    rowFactorName: grpTable.rowFactorName,
    colFactorName: grpTable.columnFactorName,
    sphericityCorrection: spec.sphericityCorrection,
    alpha: spec.alpha,
  });
}

function evaluateRemlMixedSpec(table: DataTable, spec: RemlMixedSpec): AnalysisResult {
  if (spec.design === 'one_way_rm') {
    if (table.kind !== 'column') {
      throw new Error(`1-way RM REML requires a Column table (got "${table.kind}")`);
    }
    const colTable = table as ColumnTable;
    // Data sets chosen in the dialog (all columns when omitted).
    const chosenCols =
      spec.columnIds && spec.columnIds.length > 0
        ? spec.columnIds
            .map((id) => colTable.columns.find((c) => c.id === id))
            .filter((c): c is ColumnTable['columns'][number] => !!c)
        : colTable.columns;
    const obs: RemlOneWayObservation[] = [];
    const maxRows = maxOfAll(0, chosenCols.map((c) => c.values.length));
    for (let r = 0; r < maxRows; r++) {
      // Each row is one subject. Its title is only a label: rows may share one (e.g. M/F), and
      // keying subjects by title would merge them.
      const subjId = `Subj-${r + 1}`;
      for (const c of chosenCols) {
        const v = getEffectiveCellValue(colTable, { columnId: c.id, subcolumnIndex: 0, rowIndex: r });
        if (typeof v === 'number' && Number.isFinite(v)) {
          obs.push({ y: v, subject: subjId, condition: c.id });
        }
      }
    }
    const fitted = fitRemlOneWayRM(obs, {
      conditionLevels: chosenCols.map((c) => c.id),
      conditionNames: chosenCols.map((c) => c.name),
      dfMethod: spec.dfMethod,
      alpha: spec.alpha,
      postHoc: spec.postHoc,
    });
    if (!spec.residuals || !Object.values(spec.residuals).some(Boolean) || !fitted.converged) return fitted;
    // Conditional residuals: value - (condition mean + subject BLUP).
    const { y, r } = mixedConditionalResiduals(
      obs,
      new Map(fitted.marginalMeans.map((m) => [m.id, m.estimate])),
      fitted.varianceComponents[0]?.variance ?? 0,
      fitted.varianceComponents[1]?.variance ?? NaN,
    );
    return { ...fitted, residualDiagnostics: residualDiagnostics(y, r, spec.residuals, spec.alpha ?? 0.05) };
  }

  if (table.kind !== 'grouped' && table.kind !== 'xy') {
    throw new Error(`2-way mixed-effects model needs a Grouped or XY table (got "${table.kind}")`);
  }
  const fullGrp = table.kind === 'xy' ? xyTableAsGrouped(table) : (table as GroupedTable);
  const chosenSets = spec.columnIds && spec.columnIds.length > 0 ? new Set(spec.columnIds) : null;
  const grpTable: GroupedTable = {
    ...fullGrp,
    groups: chosenSets ? fullGrp.groups.filter((g) => chosenSets.has(g.id)) : fullGrp.groups,
    rowFactorName: spec.rowFactorName?.trim() || fullGrp.rowFactorName,
    columnFactorName: spec.columnFactorName?.trim() || fullGrp.columnFactorName,
  };
  // Every row with data, including rows typed below the last row title, and every chosen data set,
  // as levels with unique non-empty names (the names the ordinary two-way ANOVA and the dialog use):
  // blank or repeated titles must not merge rows or data sets, and untitled rows must not be dropped.
  const nRows = maxOfAll(grpTable.rowLabels.length, grpTable.groups.flatMap((g) => g.subcolumns.map((sc) => sc.length)), 0);
  const rowNames = uniqueLevelNames(Array.from({ length: nRows }, (_, r) => grpTable.rowLabels[r]), 'Row');
  const colNames = uniqueLevelNames(grpTable.groups.map((g) => g.name), 'Data set');
  const obs: RemlTwoWayObservation[] = [];
  for (let r = 0; r < nRows; r++) {
    const rowLabel = rowNames[r]!;
    for (const [gi, g] of grpTable.groups.entries()) {
      for (let sub = 0; sub < g.subcolumns.length; sub++) {
        const v = getEffectiveCellValue(grpTable, {
          columnId: g.id,
          subcolumnIndex: sub,
          rowIndex: r,
        });
        if (typeof v === 'number' && Number.isFinite(v)) {
          const subject =
            spec.design === 'two_way_rm_row'
              ? `${g.id}::S${sub + 1}`
              : spec.design === 'two_way_rm_column'
                ? `R${r + 1}::S${sub + 1}`
                : `S${sub + 1}`;
          obs.push({ y: v, subject, row: rowLabel, col: colNames[gi]! });
        }
      }
    }
  }
  return fitRemlTwoWayRM(obs, {
    design: spec.design,
    rowLevels: rowNames.filter((l) => obs.some((o) => o.row === l)),
    colLevels: colNames.filter((c) => obs.some((o) => o.col === c)),
    rowFactorName: grpTable.rowFactorName,
    colFactorName: grpTable.columnFactorName,
    dfMethod: spec.dfMethod,
    alpha: spec.alpha,
    postHoc: spec.postHoc,
  });
}

function evaluateNestedSpec(table: DataTable, spec: NestedModelSpec): AnalysisResult {
  if (table.kind !== 'nested') {
    throw new Error(`Nested model requires a Nested table (got "${table.kind}")`);
  }
  const nst = table as NestedTable;
  const { method, alpha, postHoc } = spec;
  // Data sets chosen in the dialog, in the order given (all when omitted).
  const chosen =
    spec.columnIds && spec.columnIds.length > 0
      ? spec.columnIds
          .map((id) => nst.groups.find((g) => g.id === id))
          .filter((g): g is NestedTable['groups'][number] => !!g)
      : nst.groups;
  const groups: NestedGroupInput[] = chosen.map((g) => ({
    id: g.id,
    name: g.name,
    replicates: g.replicates.map((rep, repIdx) => ({
      id: rep.id,
      name: rep.name,
      batchId: rep.batchId,
      values: rep.values.map((_, rowIdx) => {
        const v = getEffectiveCellValue(nst, {
          columnId: g.id,
          subcolumnIndex: repIdx,
          rowIndex: rowIdx,
        });
        return typeof v === 'number' && Number.isFinite(v) ? v : null;
      }),
    })),
  }));
  const prismOptions =
    spec.dfMethod !== undefined ||
    spec.zeroVariance !== undefined ||
    spec.swapDirection ||
    spec.report?.reportGoodnessOfFit ||
    (spec.residuals && Object.values(spec.residuals).some(Boolean));
  if (!prismOptions) return fitNestedModel(groups, method, { alpha, postHoc });
  return fitNestedModelPrism(groups, method, {
    alpha,
    postHoc,
    dfMethod: spec.dfMethod,
    zeroVariance: spec.zeroVariance,
    swapDirection: spec.swapDirection,
    goodnessOfFit: spec.report?.reportGoodnessOfFit,
    residuals: spec.residuals,
  });
}

function evaluateContingencySpec(table: DataTable, spec: ContingencyAnalysisSpec): AnalysisResult {
  if (table.kind !== 'contingency') {
    throw new Error(`Contingency analysis requires a Contingency table (got "${table.kind}")`);
  }
  const ct = table as ContingencyTable;
  const nRows = maxOfAll(ct.rowLabels.length, ct.columns.map((c) => c.counts.length));
  type Col = ContingencyTable['columns'][number];
  const ref = (c: Col, r: number) => ({ columnId: c.id, subcolumnIndex: 0, rowIndex: r });
  const count = (c: Col, r: number) => getEffectiveCellValue(ct, ref(c, r));
  // A row with no usable count (every cell blank, or every cell excluded) is a category that is left
  // out, and so is such a column. Any other blank, excluded or impossible count is an Error: read as
  // 0 it would quietly change the test.
  const rows = Array.from({ length: nRows }, (_, r) => r).filter((r) => ct.columns.some((c) => count(c, r) !== null));
  const cols = ct.columns.filter((c) => rows.some((r) => count(c, r) !== null));
  if (rows.length < 2 || cols.length < 2) {
    throw new Error(
      `A contingency test needs counts in at least 2 rows and 2 columns (found ${rows.length} row${rows.length === 1 ? '' : 's'} and ${cols.length} column${cols.length === 1 ? '' : 's'} with counts).`,
    );
  }
  const rowNames = rows.map((r) => String(ct.rowLabels[r] ?? '').trim() || `Row ${r + 1}`);
  const colNames = cols.map((c) => (c.name ?? '').trim() || `Column ${ct.columns.indexOf(c) + 1}`);
  const matrix: number[][] = rows.map((r, i) =>
    cols.map((c, j) => {
      const where = `"${rowNames[i]!}", "${colNames[j]!}"`;
      if (isCellExcluded(ct, ref(c, r))) {
        throw new Error(
          `${where} is excluded; a contingency test needs every count, so exclude the whole row or column instead.`,
        );
      }
      const v = count(c, r);
      if (v === null) throw new Error(`${where} has no count.`);
      if (typeof v !== 'number' || !Number.isInteger(v) || v < 0) {
        throw new Error(`${where} must be a whole number of 0 or more (found ${v}).`);
      }
      return v;
    }),
  );
  const { kind: _ck, ...contingencyOptions } = spec;
  // Untitled rows and columns keep the name of their place in the table ("Row 3"), also when an
  // earlier row was left out.
  return runContingencyAnalysisExtended(matrix, contingencyOptions, { rows: rowNames, cols: colNames });
}

function evaluateSurvivalSpec(table: DataTable, spec: SurvivalAnalysisSpec): AnalysisResult {
  if (table.kind !== 'survival') {
    throw new Error(`Survival analysis requires a Survival table (got "${table.kind}")`);
  }
  const st = table as SurvivalTable;
  const arms: SurvivalArmInput[] = st.arms.map((arm) => {
    const times: number[] = [];
    const status: (0 | 1)[] = [];
    const len = Math.min(arm.times.length, arm.status.length);
    for (let r = 0; r < len; r++) {
      const tEff = getEffectiveCellValue(st, { columnId: arm.id, subcolumnIndex: 0, rowIndex: r });
      const sEff = getEffectiveCellValue(st, { columnId: arm.id, subcolumnIndex: 1, rowIndex: r });
      if (typeof tEff === 'number' && Number.isFinite(tEff) && (sEff === 0 || sEff === 1)) {
        times.push(tEff);
        status.push(sEff);
      }
    }
    return { id: arm.id, name: arm.name, times, status };
  });
  const { kind: _sk, ...survivalOptions } = spec;
  return runSurvivalAnalysisExtended(arms, survivalOptions);
}

function evaluateRocSpec(table: DataTable, spec: RocAnalysisSpec): AnalysisResult {
  const groups = extractNamedNumericGroups(table);
  const byId = new Map(groups.map((g) => [g.id, g]));

  const curveInputs: Array<{ id: string; name: string; controls: number[]; cases: number[] }> = [];
  if (spec.curves && spec.curves.length > 0) {
    for (const target of spec.curves) {
      const ctrl = byId.get(target.controlColumnId);
      const cas = byId.get(target.caseColumnId);
      if (ctrl && cas) {
        curveInputs.push({
          id: target.id,
          name: target.name,
          controls: Array.from(ctrl.values as ArrayLike<number>),
          cases: Array.from(cas.values as ArrayLike<number>),
        });
      }
    }
  } else {
    const ctrl = spec.controlColumnId ? byId.get(spec.controlColumnId) : groups[0];
    const cas = spec.caseColumnId
      ? byId.get(spec.caseColumnId)
      : groups.find((g) => g.id !== ctrl?.id);
    if (ctrl && cas) {
      curveInputs.push({
        id: `${ctrl.id}_vs_${cas.id}`,
        name: `${cas.name} vs ${ctrl.name}`,
        controls: Array.from(ctrl.values as ArrayLike<number>),
        cases: Array.from(cas.values as ArrayLike<number>),
      });
    }
  }

  if (curveInputs.length === 0) {
    throw new Error('ROC analysis requires at least one control and case column pair');
  }

  const roc = runRocAnalysis(curveInputs, {
    seMethod: spec.seMethod,
    direction: spec.direction,
    alpha: spec.alpha,
  });
  return spec.proportionCi === 'clopper_pearson' ? withClopperPearsonRocCis(roc) : roc;
}

function extractAlignedNumericVariables(
  table: DataTable,
  columnIds?: readonly string[],
): {
  readonly variables: NamedVariableColumn[];
  readonly sampleLabels: string[];
  readonly sampleGroups?: (string | null)[];
} {
  const filter = columnIds && columnIds.length > 0 ? new Set(columnIds) : null;

  if (table.kind === 'multiple_variables') {
    const numCols = table.columns.filter(
      (c) => c.kind === 'numeric' && (!filter || filter.has(c.id)),
    );
    const nRows = maxOfAll(0, table.columns.map((c) => c.values.length));
    const variables: NamedVariableColumn[] = numCols.map((c) => {
      const values: (number | null)[] = [];
      for (let r = 0; r < nRows; r++) {
        const v = getEffectiveCellValue(table, { columnId: c.id, subcolumnIndex: 0, rowIndex: r });
        values.push(typeof v === 'number' && Number.isFinite(v) ? v : null);
      }
      return { id: c.id, name: c.name, values };
    });
    const idCol = table.columns.find((c) => c.kind === 'id');
    const sampleLabels = Array.from({ length: nRows }, (_, r) => {
      const raw = idCol?.values[r] ?? table.rowTitles?.[r];
      return raw !== null && raw !== undefined && String(raw).length > 0
        ? String(raw)
        : `Sample ${r + 1}`;
    });
    return { variables, sampleLabels };
  }

  if (table.kind === 'column') {
    const cols = table.columns.filter((c) => !filter || filter.has(c.id));
    const nRows = maxOfAll(0, cols.map((c) => c.values.length));
    const variables: NamedVariableColumn[] = cols.map((c) => {
      const values: (number | null)[] = [];
      for (let r = 0; r < nRows; r++) {
        const v = getEffectiveCellValue(table, { columnId: c.id, subcolumnIndex: 0, rowIndex: r });
        values.push(typeof v === 'number' && Number.isFinite(v) ? v : null);
      }
      return { id: c.id, name: c.name, values };
    });
    const sampleLabels = Array.from(
      { length: nRows },
      (_, r) => table.rowTitles?.[r] || `Sample ${r + 1}`,
    );
    return { variables, sampleLabels };
  }

  if (table.kind === 'xy') {
    const nRows = table.xValues.length;
    const variables: NamedVariableColumn[] = [];
    if (!filter || filter.has('__x__')) {
      variables.push({
        id: '__x__',
        name: table.xTitle || 'X',
        values: Array.from({ length: nRows }, (_, r) => {
          const v = getEffectiveCellValue(table, { columnId: '__x__', subcolumnIndex: 0, rowIndex: r });
          return typeof v === 'number' && Number.isFinite(v) ? v : null;
        }),
      });
    }
    for (const s of table.series) {
      if (filter && !filter.has(s.id)) continue;
      variables.push({
        id: s.id,
        name: s.name,
        values: Array.from({ length: nRows }, (_, r) => {
          const v = getEffectiveCellValue(table, { columnId: s.id, subcolumnIndex: 0, rowIndex: r });
          return typeof v === 'number' && Number.isFinite(v) ? v : null;
        }),
      });
    }
    const sampleLabels = Array.from(
      { length: nRows },
      (_, r) => table.rowTitles?.[r] || `Row ${r + 1}`,
    );
    return { variables, sampleLabels };
  }

  const fallback = extractNamedNumericGroups(table, columnIds);
  const maxLen = maxOfAll(0, fallback.map((g) => g.values.length));
  return {
    variables: fallback.map((g) => ({ id: g.id, name: g.name, values: g.values })),
    sampleLabels: Array.from({ length: maxLen }, (_, r) => `Sample ${r + 1}`),
  };
}

function evaluateCorrelationSpec(table: DataTable, spec: CorrelationAnalysisSpec): AnalysisResult {
  const { variables } = extractAlignedNumericVariables(table, spec.columnIds);
  const { kind: _rk, columnIds: _rc, ...correlationOptions } = spec;
  return runCorrelationAnalysis(variables, correlationOptions);
}

/** Effective values of one Multiple Variables column, by row (for PCA graphing and regression). */
function multipleVariablesColumnValues(table: DataTable, columnId: string | undefined): { name: string; values: (number | string | null)[] } | null {
  if (!columnId || table.kind !== 'multiple_variables') return null;
  const col = table.columns.find((c) => c.id === columnId);
  if (!col) return null;
  const nRows = maxOfAll(0, table.columns.map((c) => c.values.length));
  const values = Array.from({ length: nRows }, (_, r) => {
    const v = getEffectiveCellValue(table, { columnId: col.id, subcolumnIndex: 0, rowIndex: r });
    return v === null || v === undefined || v === '' ? null : (v as number | string);
  });
  return { name: col.name, values };
}

function evaluatePcaSpec(table: DataTable, spec: PcaAnalysisSpec): AnalysisResult {
  const { variables, sampleLabels } = extractAlignedNumericVariables(table, spec.columnIds);
  let sampleGroups: (string | null)[] | undefined;
  if (spec.groupColumnId && table.kind === 'multiple_variables') {
    const grpCol = table.columns.find((c) => c.id === spec.groupColumnId);
    if (grpCol) {
      sampleGroups = grpCol.values.map((_, r) => {
        const eff = getEffectiveCellValue(table, {
          columnId: grpCol.id,
          subcolumnIndex: 0,
          rowIndex: r,
        });
        return eff === null ? null : String(eff);
      });
    }
  }
  const numeric = (v: number | string | null) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
  const aux: PcaAuxiliary = { sampleLabels, ...(sampleGroups ? { sampleGroups } : {}) };
  const color = multipleVariablesColumnValues(table, spec.colorColumnId);
  if (color) aux.color = { name: color.name, values: color.values.map(numeric) };
  const size = multipleVariablesColumnValues(table, spec.sizeColumnId);
  if (size) aux.size = { name: size.name, values: size.values.map(numeric) };
  const line = multipleVariablesColumnValues(table, spec.lineColumnId);
  if (line) aux.line = { name: line.name, values: line.values.map((v) => (v === null ? null : String(v))) };
  const response = multipleVariablesColumnValues(table, spec.pcrResponseId);
  if (response && spec.pcrResponseId) {
    aux.response = { id: spec.pcrResponseId, name: response.name, values: response.values.map(numeric) };
  }
  // The response of a principal component regression is not one of the PCA variables.
  const pcaVariables = spec.pcrResponseId ? variables.filter((v) => v.id !== spec.pcrResponseId) : variables;
  const { kind: _pk, columnIds: _pc, ...pcaOptions } = spec;
  return runPcaAnalysisExtended(pcaVariables, pcaOptions, aux);
}

/**
 * Evaluate a single AnalysisNode against its resolved source DataTable,
 * automatically attaching a verified `MethodSignature` provenance record.
 */
export function evaluateAnalysisNode(
  node: AnalysisNode,
  sourceTable: DataTable,
): AnalysisResult {
  const spec = node.spec;
  let result: AnalysisResult;
  switch (spec.kind) {
    // Column analyses (Prism-style statistics, Subcolumns choice, outlier cells): see columnAnalyses.ts
    case 'descriptive':
    case 'assumptions':
    case 'outliers':
    case 'one_sample_test':
      result = evaluateColumnAnalysis(node.id, spec, sourceTable);
      break;

    case 'two_sample_test':
      result = evaluateTwoSampleSpec(sourceTable, spec);
      break;

    case 'one_way_anova':
      result = withOneWayExtras(sourceTable, spec, evaluateOneWayAnovaSpec(sourceTable, spec));
      break;

    case 'two_way_anova':
      result = evaluateTwoWayAnovaSpec(sourceTable, spec);
      break;

    case 'reml_mixed':
      result = evaluateRemlMixedSpec(sourceTable, spec);
      break;

    case 'multiple_t_tests':
      result = evaluateMultipleTTestsSpec(sourceTable, spec);
      break;

    case 'nested_model':
      result = evaluateNestedSpec(sourceTable, spec);
      break;

    case 'contingency':
      result = evaluateContingencySpec(sourceTable, spec);
      break;

    case 'survival':
      result = evaluateSurvivalSpec(sourceTable, spec);
      break;

    case 'roc':
      result = evaluateRocSpec(sourceTable, spec);
      break;

    case 'correlation':
      result = evaluateCorrelationSpec(sourceTable, spec);
      break;

    case 'pca':
      result = evaluatePcaSpec(sourceTable, spec);
      break;

    case 'nonlinear_regression':
      result = evaluateNonlinearRegressionSpec(sourceTable, spec);
      break;
  }

  return {
    ...result,
    methodSignature: getMethodSignatureForAnalysis(spec, result),
  };
}

// ============================================================================
// Topological Transform Ordering & Dirty-Node Propagation
// ============================================================================

function topologicallySortTransforms(
  transforms: readonly SigCurveWorkspace['transforms'][number][],
): SigCurveWorkspace['transforms'][number][] {
  const byId = new Map(transforms.map((t) => [t.id, t]));
  const state = new Map<string, 0 | 1 | 2>(); // 0=unvisited, 1=visiting, 2=done
  const ordered: SigCurveWorkspace['transforms'][number][] = [];

  const visit = (id: string): void => {
    const st = state.get(id) ?? 0;
    if (st === 2) return;
    if (st === 1) {
      throw new Error(`Circular dependency detected in TransformNode "${id}"`);
    }
    state.set(id, 1);
    const node = byId.get(id);
    if (node) {
      if (byId.has(node.sourceId)) {
        visit(node.sourceId);
      }
      ordered.push(node);
    }
    state.set(id, 2);
  };

  for (const t of transforms) {
    visit(t.id);
  }
  return ordered;
}

function computeDirtyClosure(
  workspace: SigCurveWorkspace,
  initialDirtyIds: readonly string[],
): Set<string> {
  const dirty = new Set<string>(initialDirtyIds);
  const children = new Map<string, string[]>();

  const addEdge = (parent: string, child: string) => {
    let list = children.get(parent);
    if (!list) {
      list = [];
      children.set(parent, list);
    }
    list.push(child);
  };

  for (const m of workspace.traceMeasurements ?? []) {
    for (const traceSetId of m.traceSetIds) addEdge(traceSetId, m.id);
  }
  for (const t of workspace.transforms) {
    addEdge(t.sourceId, t.id);
  }
  for (const a of workspace.analyses) {
    addEdge(a.sourceId, a.id);
  }

  const queue = [...initialDirtyIds];
  while (queue.length > 0) {
    const cur = queue.shift()!;
    const nexts = children.get(cur);
    if (!nexts) continue;
    for (const nxt of nexts) {
      if (!dirty.has(nxt)) {
        dirty.add(nxt);
        queue.push(nxt);
      }
    }
  }
  return dirty;
}

/**
 * Evaluate the complete reactive DAG of a SigCurveWorkspace.
 *
 * When `options.previousSnapshot` and `options.dirtyNodeIds` are supplied, clean
 * upstream transform tables and downstream analysis results are reused without
 * recomputation; otherwise a full deterministic pass executes.
 */
export function evaluateWorkspace(
  workspace: SigCurveWorkspace,
  options: EvaluateWorkspaceOptions = {},
): WorkspaceEvaluationResult {
  const hasIncrementalCache =
    options.previousSnapshot !== undefined && options.dirtyNodeIds !== undefined;
  const dirtySet = hasIncrementalCache
    ? computeDirtyClosure(workspace, options.dirtyNodeIds!)
    : null;

  const resolvedTables: Record<string, DataTable> = {};
  for (const table of workspace.tables) {
    resolvedTables[table.id] = options.shareImmutableInputs ? table : structuredClone(table);
  }

  const derivedTables: Record<string, DataTable> = {};
  const evaluatedTransformIds: string[] = [];
  const errors: Record<string, string> = {};

  // 0. Trace measurement tables (live-linked to trace sets; usable as transform/analysis sources)
  for (const mNode of workspace.traceMeasurements ?? []) {
    if (mNode.enabled === false) continue;
    const cachedMeasure = options.previousSnapshot?.derivedTables[mNode.id];
    if (dirtySet && !dirtySet.has(mNode.id) && cachedMeasure) {
      const cached = options.shareImmutableInputs ? cachedMeasure : structuredClone(cachedMeasure);
      derivedTables[mNode.id] = cached;
      resolvedTables[mNode.id] = cached;
      continue;
    }
    try {
      const derived = evaluateTraceMeasurementNode(mNode, workspace.traceSets ?? []);
      derivedTables[mNode.id] = derived;
      resolvedTables[mNode.id] = derived;
    } catch (err) {
      errors[mNode.id] = err instanceof Error ? err.message : String(err);
    }
  }

  // 1. Evaluate transforms in topological order
  const orderedTransforms = topologicallySortTransforms(workspace.transforms);
  for (const tNode of orderedTransforms) {
    if (
      dirtySet &&
      !dirtySet.has(tNode.id) &&
      options.previousSnapshot?.derivedTables[tNode.id]
    ) {
      const prior = options.previousSnapshot.derivedTables[tNode.id]!;
      const cached = options.shareImmutableInputs ? prior : structuredClone(prior);
      derivedTables[tNode.id] = cached;
      resolvedTables[tNode.id] = cached;
      continue;
    }

    const upstream = resolvedTables[tNode.sourceId];
    if (!upstream) {
      errors[tNode.id] = `Missing upstream source "${tNode.sourceId}" for transform "${tNode.name}"`;
      continue;
    }
    try {
      const derived = applyTransformNode(upstream, tNode);
      derivedTables[tNode.id] = derived;
      resolvedTables[tNode.id] = derived;
      evaluatedTransformIds.push(tNode.id);
    } catch (err) {
      errors[tNode.id] = err instanceof Error ? err.message : String(err);
    }
  }

  // 2. Evaluate enabled analyses
  const results: Record<string, AnalysisResult> = {};
  const evaluatedAnalysisIds: string[] = [];
  const skippedAnalysisIds: string[] = [];

  for (const aNode of workspace.analyses) {
    if (!aNode.enabled) continue;

    if (
      dirtySet &&
      !dirtySet.has(aNode.id) &&
      options.previousSnapshot?.results[aNode.id]
    ) {
      const prior = options.previousSnapshot.results[aNode.id]!;
      const cached = options.shareImmutableInputs && prior.methodSignature ? prior : structuredClone(prior);
      if (!cached.methodSignature) {
        cached.methodSignature = getMethodSignatureForAnalysis(aNode.spec, cached);
      }
      results[aNode.id] = cached;
      skippedAnalysisIds.push(aNode.id);
      continue;
    }

    const sourceTable = resolvedTables[aNode.sourceId];
    if (!sourceTable) {
      errors[aNode.id] = `Missing upstream source "${aNode.sourceId}" for analysis "${aNode.name}"`;
      continue;
    }

    try {
      results[aNode.id] = evaluateAnalysisNode(aNode, sourceTable);
      evaluatedAnalysisIds.push(aNode.id);
    } catch (err) {
      errors[aNode.id] = err instanceof Error ? err.message : String(err);
    }
  }

  // 3. Evaluate contextual methodological guardrails
  const diagnostics = evaluateGuardrails({
    workspace,
    resolvedTables,
    results,
  });

  // 4. Generate publication-ready Methods paragraphs
  const methodsParagraphs =
    options.generateMethods !== false
      ? generateWorkspaceMethodsSection(workspace, results, resolvedTables, {
          softwareVersion: options.engineVersion ?? PANELWISE_VERSION,
        }).perAnalysis
      : undefined;

  const snapshot: ComputedWorkspaceSnapshot = {
    evaluatedAt: options.now ?? new Date().toISOString(),
    engineVersion: options.engineVersion ?? PANELWISE_VERSION,
    derivedTables,
    results,
    diagnostics,
    ...(methodsParagraphs ? { methodsParagraphs } : {}),
  };

  return {
    snapshot,
    resolvedTables,
    evaluatedTransformIds,
    evaluatedAnalysisIds,
    skippedAnalysisIds,
    errors,
  };
}
