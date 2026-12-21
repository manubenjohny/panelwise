/**
 * Column analyses (Prism "Column analyses": Descriptive statistics, Normality and Lognormality
 * Tests, Identify Outliers, One sample t and Wilcoxon test) on any table whose data sets are
 * samples of numbers, honouring Prism's Subcolumns choice for replicate subcolumns:
 * - 'pool'    treat all the values of a data set as one sample (the default)
 * - 'each'    analyze each subcolumn separately
 * - 'average' average each row's subcolumns, then analyze those means
 *
 * Also the "remove outliers" transform step behind Identify Outliers' table of cleaned data.
 *
 * Pure TypeScript (zero DOM, zero Node builtins).
 */

import { getEffectiveCellValue, isCellExcluded } from '../schema/index.js';
import type {
  AnalysisResult,
  AssumptionsAnalysisSpec,
  CellRef,
  CellValue,
  DataTable,
  DescriptiveAnalysisSpec,
  OneSampleTestSpec,
  OutliersAnalysisResult,
  OutliersAnalysisSpec,
  RemoveOutliersTransformStep,
  SubcolumnMode,
} from '../schema/types.js';
import { runPrismDescriptiveAnalysis } from '../stats/columnStatsExtra.js';
import type { NamedNumericGroup } from '../stats/descriptive.js';
import { runOneSampleWilcoxon } from '../stats/nonparametric.js';
import { runNormalityAnalysis } from '../stats/normalityExtra.js';
import { runOneSampleRatioTTests } from '../stats/oneSampleRatio.js';
import { runOutliersAnalysisExtended } from '../stats/outliersExtra.js';
import { runOneSampleTTests } from '../stats/ttest.js';
import { maxOfAll } from '../math/spread-safe.js';

export interface ColumnSample extends NamedNumericGroup {
  values: number[];
  /** The source cell(s) of each value: one cell, or every replicate of a row when averaged. */
  cells: CellRef[][];
}

const isFiniteNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const present = (v: CellValue | undefined) => v !== null && v !== undefined;

/** Whether the Subcolumns choice applies: XY or Grouped replicates with two or more subcolumns. */
export function hasReplicateSubcolumns(table: DataTable): boolean {
  return (table.kind === 'grouped' || table.kind === 'xy') && table.subcolumnFormat === 'replicates' && table.subcolumnCount >= 2;
}

/**
 * The samples a column analysis reads, with the cell behind every value. In 'pool' mode the values
 * (and their order) are exactly those the evaluator's other analyses read: excluded cells are
 * skipped and counted, blanks are counted as missing, Mean/SD/N tables contribute their means.
 */
export function extractColumnSamples(
  table: DataTable,
  columnIds?: readonly string[],
  mode: SubcolumnMode = 'pool',
): ColumnSample[] {
  const filter = columnIds && columnIds.length > 0 ? new Set(columnIds) : null;
  const keep = (id: string) => !filter || filter.has(id);

  switch (table.kind) {
    case 'column':
      return table.columns.filter((c) => keep(c.id)).map((c) => {
        const out: ColumnSample = { id: c.id, name: c.name, values: [], cells: [], excluded: 0, missing: 0 };
        c.values.forEach((raw, r) => {
          const ref: CellRef = { columnId: c.id, subcolumnIndex: 0, rowIndex: r };
          if (isCellExcluded(table, ref)) {
            if (present(raw)) out.excluded! += 1;
          } else if (isFiniteNumber(raw)) {
            out.values.push(raw);
            out.cells.push([ref]);
          } else {
            out.missing! += 1;
          }
        });
        return out;
      });

    case 'grouped':
    case 'xy': {
      const sets = table.kind === 'grouped' ? table.groups : table.series;
      const isSummary = table.subcolumnFormat !== 'replicates';
      const xExcluded = (r: number) =>
        table.kind === 'xy' && isCellExcluded(table, { columnId: '__x__', subcolumnIndex: 0, rowIndex: r });
      const effectiveMode: SubcolumnMode = hasReplicateSubcolumns(table) ? mode : 'pool';
      const read = (setId: string, sub: number, r: number, raw: CellValue | undefined, into: { excluded?: number }) => {
        const ref: CellRef = { columnId: setId, subcolumnIndex: sub, rowIndex: r };
        if (xExcluded(r) || isCellExcluded(table, ref)) {
          if (present(raw)) into.excluded = (into.excluded ?? 0) + 1;
          return null;
        }
        return isFiniteNumber(raw) ? { value: raw, ref } : null;
      };
      return sets.filter((s) => keep(s.id)).flatMap((s): ColumnSample[] => {
        const subs = isSummary ? s.subcolumns.slice(0, Math.min(1, s.subcolumns.length)) : s.subcolumns;
        if (effectiveMode === 'each') {
          return subs.map((sc, sub) => {
            const out: ColumnSample = {
              id: `${s.id}:Y${sub + 1}`,
              name: `${s.name}: ${s.subcolumnLabels?.[sub]?.trim() || `Y${sub + 1}`}`,
              values: [],
              cells: [],
              excluded: 0,
            };
            sc.forEach((raw, r) => {
              const hit = read(s.id, sub, r, raw, out);
              if (hit) {
                out.values.push(hit.value);
                out.cells.push([hit.ref]);
              }
            });
            return out;
          });
        }
        const out: ColumnSample = { id: s.id, name: s.name, values: [], cells: [], excluded: 0 };
        if (effectiveMode === 'average') {
          const nRows = maxOfAll(0, subs.map((sc) => sc.length));
          for (let r = 0; r < nRows; r++) {
            let sum = 0;
            const refs: CellRef[] = [];
            subs.forEach((sc, sub) => {
              const hit = read(s.id, sub, r, sc[r], out);
              if (hit) {
                sum += hit.value;
                refs.push(hit.ref);
              }
            });
            if (refs.length > 0) {
              out.values.push(sum / refs.length);
              out.cells.push(refs);
            }
          }
          return [out];
        }
        subs.forEach((sc, sub) =>
          sc.forEach((raw, r) => {
            const hit = read(s.id, sub, r, raw, out);
            if (hit) {
              out.values.push(hit.value);
              out.cells.push([hit.ref]);
            }
          }),
        );
        return [out];
      });
    }

    case 'nested':
      return table.groups.filter((g) => keep(g.id)).map((g) => {
        const out: ColumnSample = { id: g.id, name: g.name, values: [], cells: [], excluded: 0 };
        g.replicates.forEach((rep, repIdx) =>
          rep.values.forEach((raw, r) => {
            const ref: CellRef = { columnId: g.id, subcolumnIndex: repIdx, rowIndex: r };
            const eff = getEffectiveCellValue(table, ref);
            if (eff === null && present(raw)) out.excluded! += 1;
            else if (isFiniteNumber(eff)) {
              out.values.push(eff);
              out.cells.push([ref]);
            }
          }),
        );
        return out;
      });

    case 'multiple_variables':
      return table.columns
        .filter((c) => c.kind === 'numeric' && keep(c.id))
        .map((c) => {
          const out: ColumnSample = { id: c.id, name: c.name, values: [], cells: [] };
          c.values.forEach((_raw, r) => {
            const ref: CellRef = { columnId: c.id, subcolumnIndex: 0, rowIndex: r };
            const eff = getEffectiveCellValue(table, ref);
            if (isFiniteNumber(eff)) {
              out.values.push(eff);
              out.cells.push([ref]);
            }
          });
          return out;
        });

    default:
      return [];
  }
}

/** Attach the source cells to every value an outlier test reports. */
function withCells(result: OutliersAnalysisResult, samples: readonly ColumnSample[]): OutliersAnalysisResult {
  return {
    ...result,
    perGroup: result.perGroup.map((g, i) => ({
      ...g,
      detected: g.detected.map((d) => {
        const cells = samples[i]?.cells[d.rowIndex];
        return cells ? { ...d, subcolumnIndex: cells[0]!.subcolumnIndex, cells } : d;
      }),
    })),
  };
}

/** Outlier detection on a table, with each result value mapped to its source cells. */
export function detectColumnOutliers(
  table: DataTable,
  spec: Pick<OutliersAnalysisSpec, 'method' | 'qPercent' | 'alpha' | 'columnIds' | 'subcolumns'>,
): OutliersAnalysisResult {
  const samples = extractColumnSamples(table, spec.columnIds, spec.subcolumns);
  return withCells(
    runOutliersAnalysisExtended(samples, { method: spec.method, qPercent: spec.qPercent, alpha: spec.alpha }),
    samples,
  );
}

export type ColumnAnalysisSpec = DescriptiveAnalysisSpec | AssumptionsAnalysisSpec | OutliersAnalysisSpec | OneSampleTestSpec;

/**
 * Evaluate a column analysis. `analysisId` lets Identify Outliers keep seeing the values it
 * excluded automatically (exclusions tagged with its id), so its results still list them.
 */
export function evaluateColumnAnalysis(analysisId: string, spec: ColumnAnalysisSpec, table: DataTable): AnalysisResult {
  switch (spec.kind) {
    case 'descriptive':
      return runPrismDescriptiveAnalysis(extractColumnSamples(table, spec.columnIds, spec.subcolumns), {
        alpha: spec.alpha,
        ciLevel: spec.ciLevel,
      });
    case 'assumptions':
      return runNormalityAnalysis(extractColumnSamples(table, spec.columnIds, spec.subcolumns), {
        alpha: spec.alpha,
        tests: spec.tests,
        distributions: spec.distributions,
        qqPlot: spec.qqPlot,
      });
    case 'outliers': {
      const own = table.exclusions.some((e) => e.analysisId === analysisId)
        ? { ...table, exclusions: table.exclusions.filter((e) => e.analysisId !== analysisId) }
        : table;
      return detectColumnOutliers(own, spec);
    }
    case 'one_sample_test': {
      const groups = extractColumnSamples(table, spec.columnIds, spec.subcolumns);
      if (spec.method === 'wilcoxon_signed_rank') {
        return runOneSampleWilcoxon(groups, spec.hypotheticalMean, {
          alpha: spec.alpha,
          tail: spec.tail,
          continuityCorrection: spec.continuityCorrection,
          zeroHandling: spec.zeroHandling,
        });
      }
      if (spec.method === 'one_sample_ratio_t') {
        return runOneSampleRatioTTests(groups, spec.hypotheticalMean, { alpha: spec.alpha, tail: spec.tail });
      }
      return runOneSampleTTests(groups, spec.hypotheticalMean, { alpha: spec.alpha, tail: spec.tail });
    }
  }
}

function blankCell(table: DataTable, ref: CellRef): void {
  const r = ref.rowIndex;
  switch (table.kind) {
    case 'column': {
      const col = table.columns.find((c) => c.id === ref.columnId);
      if (col && r < col.values.length) col.values[r] = null;
      return;
    }
    case 'grouped':
    case 'xy': {
      const sets = table.kind === 'grouped' ? table.groups : table.series;
      const sc = sets.find((s) => s.id === ref.columnId)?.subcolumns[ref.subcolumnIndex];
      if (sc && r < sc.length) sc[r] = null;
      return;
    }
    case 'nested': {
      const rep = table.groups.find((g) => g.id === ref.columnId)?.replicates[ref.subcolumnIndex];
      if (rep && r < rep.values.length) rep.values[r] = null;
      return;
    }
    case 'multiple_variables': {
      const col = table.columns.find((c) => c.id === ref.columnId);
      if (col && r < col.values.length) col.values[r] = null;
      return;
    }
    default:
      return;
  }
}

/** Copy of the value arrays a cleaned table may blank (the rest is shared, as it is not changed). */
function copyValues(table: DataTable): DataTable {
  switch (table.kind) {
    case 'column':
      return { ...table, columns: table.columns.map((c) => ({ ...c, values: [...c.values] })) };
    case 'grouped':
      return { ...table, groups: table.groups.map((g) => ({ ...g, subcolumns: g.subcolumns.map((sc) => [...sc]) })) };
    case 'xy':
      return { ...table, series: table.series.map((s) => ({ ...s, subcolumns: s.subcolumns.map((sc) => [...sc]) })) };
    case 'nested':
      return {
        ...table,
        groups: table.groups.map((g) => ({ ...g, replicates: g.replicates.map((rep) => ({ ...rep, values: [...rep.values] })) })),
      };
    case 'multiple_variables':
      return { ...table, columns: table.columns.map((c) => ({ ...c, values: [...c.values] })) };
    default:
      return table;
  }
}

/**
 * The "cleaned data" table of Identify Outliers: the same table with every value identified as an
 * outlier removed (left blank). Recomputed live from the source, like Prism's results table.
 */
export function applyRemoveOutliersStep(table: DataTable, step: RemoveOutliersTransformStep): DataTable {
  // Values its own analysis excluded automatically are still tested (and so removed), as there.
  const tested =
    step.analysisId && table.exclusions.some((e) => e.analysisId === step.analysisId)
      ? { ...table, exclusions: table.exclusions.filter((e) => e.analysisId !== step.analysisId) }
      : table;
  const result = detectColumnOutliers(tested, step);
  const out = copyValues(table);
  for (const g of result.perGroup) {
    for (const d of g.detected) {
      if (!d.flagged) continue;
      for (const ref of d.cells ?? []) blankCell(out, ref);
    }
  }
  return out;
}
