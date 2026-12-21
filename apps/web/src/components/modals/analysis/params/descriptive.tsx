import type { AnalysisSpec, DataTable, DescriptiveAnalysisSpec, DescriptiveSummary, SubcolumnMode, TableKind } from '@sigcurve/stat-core';
import type { DataSetRef, ParamsContext, ParamsFormDef, ParamsFormProps } from '../types';
import { Check, Field, Note, NumberInput, Question, Radio } from '../widgets';

/* Parameters: Descriptive Statistics — Prism's page of Basics, Advanced and Confidence-interval
 * choices, plus Subcolumns. The helpers in the first section are shared by the other column
 * analyses (normality, outliers, one sample t / Wilcoxon). */

// ---------------------------------------------------------------------------------------------
// Shared by the column-analysis dialogs
// ---------------------------------------------------------------------------------------------

/** Table formats whose data sets the column analyses read (each data set = one sample of numbers). */
export const COLUMN_ANALYSIS_KINDS: readonly TableKind[] = ['column', 'grouped', 'xy', 'nested', 'multiple_variables'];

/** Data sets the engine reads as numbers (on a Multiple-variables table only the numeric variables). */
export function numericDataSets(ctx: ParamsContext, among: readonly DataSetRef[] = ctx.dataSets): DataSetRef[] {
  const t = ctx.table;
  if (t.kind !== 'multiple_variables') return [...among];
  const numeric = new Set(t.columns.filter((c) => c.kind === 'numeric').map((c) => c.id));
  return among.filter((d) => numeric.has(d.id));
}

/**
 * columnIds for the stored spec: the data sets ticked in Analyze Data. When every data set is
 * ticked (as when an existing analysis is edited) the subset the analysis already used is kept.
 * Undefined means "all data sets".
 */
export function chosenColumnIds(ctx: ParamsContext, stored?: readonly string[]): string[] | undefined {
  const all = ctx.dataSets.length;
  if (ctx.chosen.length > 0 && ctx.chosen.length < all) return ctx.chosen.map((d) => d.id);
  if (stored && stored.length > 0) {
    const known = new Set(ctx.dataSets.map((d) => d.id));
    const kept = stored.filter((id) => known.has(id));
    if (kept.length > 0 && kept.length < all) return kept;
  }
  return undefined;
}

/** The data sets an analysis will actually read. */
export function analyzedDataSets(ctx: ParamsContext, stored?: readonly string[]): DataSetRef[] {
  const ids = chosenColumnIds(ctx, stored);
  const keep = ids ? new Set(ids) : null;
  return numericDataSets(ctx, keep ? ctx.dataSets.filter((d) => keep.has(d.id)) : ctx.dataSets);
}

/** "Control" / "each of 3 data sets (Control, Drug A, Drug B)". */
export function dataSetPhrase(sets: readonly DataSetRef[]): string {
  if (sets.length === 0) return 'no data sets';
  if (sets.length === 1) return sets[0]!.name;
  const names = sets.map((d) => d.name);
  const shown = names.length <= 4 ? names.join(', ') : `${names.slice(0, 4).join(', ')} and ${names.length - 4} more`;
  return `each of ${sets.length} data sets (${shown})`;
}

/** Why a column analysis cannot run on this table / selection, or null. */
export function columnTableProblem(ctx: ParamsContext, analysis: string, stored?: readonly string[]): string | null {
  if (!COLUMN_ANALYSIS_KINDS.includes(ctx.table.kind)) {
    return `${analysis} needs a Column, XY, Grouped, Nested or Multiple variables data table.`;
  }
  if (ctx.chosen.length === 0) return 'Choose at least one data set to analyze.';
  if (analyzedDataSets(ctx, stored).length === 0) return 'The chosen data sets hold no numeric values to analyze.';
  return null;
}

/** 0.95 → "95", 0.999 → "99.9". */
export function pctText(level: number): string {
  return String(Number((level * 100).toFixed(4)));
}

type SubcolumnLayout = 'none' | 'replicates' | 'summary' | 'nested';

/** How the engine reads values entered in subcolumns. */
export function subcolumnLayout(t: DataTable): SubcolumnLayout {
  if (t.kind === 'grouped' || t.kind === 'xy') {
    if (t.subcolumnFormat !== 'replicates') return 'summary';
    return t.subcolumnCount >= 2 ? 'replicates' : 'none';
  }
  return t.kind === 'nested' ? 'nested' : 'none';
}

/** The Subcolumns choice that applies to this table (replicate subcolumns only; otherwise pooled). */
export function effectiveSubcolumns(t: DataTable, mode: SubcolumnMode | undefined): SubcolumnMode {
  return subcolumnLayout(t) === 'replicates' ? (mode ?? 'pool') : 'pool';
}

/** Summary-box line describing the subcolumn handling, or null when the table has no subcolumns. */
export function subcolumnSummary(t: DataTable, mode?: SubcolumnMode): string | null {
  switch (subcolumnLayout(t)) {
    case 'replicates':
      switch (mode ?? 'pool') {
        case 'each':
          return 'Subcolumns: each subcolumn (replicate) of each data set is analyzed separately';
        case 'average':
          return 'Subcolumns: the replicates in each row are averaged, and those row means are analyzed';
        default:
          return 'Subcolumns: all replicate values of each data set are pooled and analyzed as one sample';
      }
    case 'summary':
      return 'Computed from the entered means only (the SD/SEM/CI and N values are ignored)';
    case 'nested':
      return 'All values of each group (every subcolumn) are pooled and analyzed as one sample';
    default:
      return null;
  }
}

/** Prism's "Subcolumns" section (spec.subcolumns). */
export function SubcolumnsSection({
  table,
  what,
  value,
  onChange,
}: {
  table: DataTable;
  what: string;
  value: SubcolumnMode | undefined;
  onChange: (v: SubcolumnMode) => void;
}) {
  const layout = subcolumnLayout(table);
  if (layout === 'summary') {
    return (
      <>
        <Question>Subcolumns</Question>
        <Note>
          These data were entered as mean with SD, SEM or CI and N. Panelwise computes {what} for the means only, and
          ignores the SD, SEM or CI values you entered.
        </Note>
      </>
    );
  }
  if (layout === 'nested') {
    return (
      <>
        <Question>Subcolumns</Question>
        <p className="sc-ap-text muted">All values in each group, from every subcolumn, are analyzed together as one sample.</p>
      </>
    );
  }
  const on = layout === 'replicates';
  const current = on ? (value ?? 'pool') : undefined;
  return (
    <>
      <Question disabled={!on}>Subcolumns</Question>
      {!on && (
        <p className="sc-ap-text muted">
          These choices apply only to replicate values entered in subcolumns (XY or Grouped tables).
        </p>
      )}
      {on && (
        <div className="sc-ap-group">
          <Radio<SubcolumnMode>
            name="ap-subcols"
            value="each"
            current={current}
            onChange={onChange}
            label={`Compute ${what} for each subcolumn individually.`}
            testId="ap-subcols-each"
          />
          <Radio<SubcolumnMode>
            name="ap-subcols"
            value="average"
            current={current}
            onChange={onChange}
            label={`Average the subcolumns in each row, then compute ${what} for those means.`}
            hint="A row with some replicates missing is averaged over the values present."
            testId="ap-subcols-average"
          />
          <Radio<SubcolumnMode>
            name="ap-subcols"
            value="pool"
            current={current}
            onChange={onChange}
            label="Treat all the values in each data set as one sample (pool the subcolumns)."
            testId="ap-subcols-pool"
          />
        </div>
      )}
    </>
  );
}

// ---------------------------------------------------------------------------------------------
// Which statistics the results sheet lists
// ---------------------------------------------------------------------------------------------

export interface DescriptiveShowKey {
  /** Stored in DescriptiveAnalysisSpec.show. */
  key: string;
  /** The dialog's label for this choice. */
  label: string;
  /** DescriptiveSummary fields this choice lists. */
  fields: Array<keyof DescriptiveSummary & string>;
  /** Rows with no DescriptiveSummary field of their own, computed from other fields. */
  derived?: Array<{ label: string; value: (s: DescriptiveSummary) => number | null }>;
}

/**
 * Every statistic the dialog can list, by `show` key. 'n' (Number of values) is always listed, as in
 * Prism, and finalize always writes it into `show`.
 */
export const DESCRIPTIVE_SHOW_KEYS: DescriptiveShowKey[] = [
  { key: 'n', label: 'Number of values', fields: ['n'] },
  { key: 'min_max', label: 'Minimum and maximum', fields: ['min', 'max'] },
  { key: 'quartiles', label: 'Quartiles (median, 25th and 75th percentiles)', fields: ['q1', 'median', 'q3'] },
  { key: 'range', label: 'Range', fields: [], derived: [{ label: 'Range', value: (s) => s.max - s.min }] },
  { key: 'percentiles_10_90', label: '10th and 90th percentiles', fields: ['p10', 'p90'] },
  { key: 'mean_sd_sem', label: 'Mean, SD, SEM', fields: ['mean', 'sd', 'sem'] },
  { key: 'cv', label: 'Coefficient of variation', fields: ['cvPercent'] },
  { key: 'geometric', label: 'Geometric mean and geometric SD factor', fields: ['geometricMean', 'geometricSdFactor'] },
  { key: 'skew_kurt', label: 'Skewness and kurtosis', fields: ['skewness', 'kurtosis'] },
  { key: 'harmonic', label: 'Harmonic mean', fields: ['harmonicMean'] },
  { key: 'quadratic', label: 'Quadratic mean (root mean square)', fields: ['quadraticMean'] },
  { key: 'ci_mean', label: 'CI of mean', fields: ['ciLower', 'ciUpper'] },
  { key: 'ci_geomean', label: 'CI of geometric mean', fields: ['geometricCiLower', 'geometricCiUpper'] },
  { key: 'ci_harmonic', label: 'CI of harmonic mean', fields: ['harmonicCiLower', 'harmonicCiUpper'] },
  { key: 'ci_quadratic', label: 'CI of quadratic mean', fields: ['quadraticCiLower', 'quadraticCiUpper'] },
  { key: 'ci_median', label: 'CI of median', fields: ['medianCiLower', 'medianCiUpper', 'medianCiLevel'] },
];

const SHOW_ORDER = DESCRIPTIVE_SHOW_KEYS.map((k) => k.key);
const KNOWN = new Set(SHOW_ORDER);
/** What an analysis saved without a `show` list has always listed. */
const LEGACY_SHOW = ['n', 'min_max', 'quartiles', 'range', 'mean_sd_sem', 'cv', 'geometric', 'skew_kurt', 'ci_mean'];

export interface DescriptiveRow {
  /** DescriptiveSummary field, or 'range'. */
  id: string;
  /** The `show` key that lists this row. */
  showKey: string;
  /** Prism's row title, e.g. "25% Percentile", "Lower 95% CI of mean". */
  label: string;
  value: (s: DescriptiveSummary) => number | null | undefined;
  /** Display as a percentage (coefficient of variation). */
  percent?: boolean;
}

const ROWS: Array<Omit<DescriptiveRow, 'label'> & { label: (ci: string) => string }> = [
  { id: 'n', showKey: 'n', label: () => 'Number of values', value: (s) => s.n },
  { id: 'min', showKey: 'min_max', label: () => 'Minimum', value: (s) => s.min },
  { id: 'p10', showKey: 'percentiles_10_90', label: () => '10% Percentile', value: (s) => s.p10 },
  { id: 'q1', showKey: 'quartiles', label: () => '25% Percentile', value: (s) => s.q1 },
  { id: 'median', showKey: 'quartiles', label: () => 'Median', value: (s) => s.median },
  { id: 'q3', showKey: 'quartiles', label: () => '75% Percentile', value: (s) => s.q3 },
  { id: 'p90', showKey: 'percentiles_10_90', label: () => '90% Percentile', value: (s) => s.p90 },
  { id: 'max', showKey: 'min_max', label: () => 'Maximum', value: (s) => s.max },
  { id: 'range', showKey: 'range', label: () => 'Range', value: (s) => s.max - s.min },
  { id: 'mean', showKey: 'mean_sd_sem', label: () => 'Mean', value: (s) => s.mean },
  { id: 'sd', showKey: 'mean_sd_sem', label: () => 'Std. Deviation', value: (s) => s.sd },
  { id: 'sem', showKey: 'mean_sd_sem', label: () => 'Std. Error of Mean', value: (s) => s.sem },
  { id: 'ciLower', showKey: 'ci_mean', label: (ci) => `Lower ${ci}% CI of mean`, value: (s) => s.ciLower },
  { id: 'ciUpper', showKey: 'ci_mean', label: (ci) => `Upper ${ci}% CI of mean`, value: (s) => s.ciUpper },
  { id: 'medianCiLower', showKey: 'ci_median', label: () => 'Lower confidence limit of median', value: (s) => s.medianCiLower },
  { id: 'medianCiUpper', showKey: 'ci_median', label: () => 'Upper confidence limit of median', value: (s) => s.medianCiUpper },
  {
    id: 'medianCiLevel',
    showKey: 'ci_median',
    label: () => 'Actual confidence level of median CI',
    value: (s) => (typeof s.medianCiLevel === 'number' ? s.medianCiLevel * 100 : s.medianCiLevel),
    percent: true,
  },
  { id: 'cvPercent', showKey: 'cv', label: () => 'Coefficient of variation', value: (s) => s.cvPercent, percent: true },
  { id: 'geometricMean', showKey: 'geometric', label: () => 'Geometric mean', value: (s) => s.geometricMean },
  { id: 'geometricSdFactor', showKey: 'geometric', label: () => 'Geometric SD factor', value: (s) => s.geometricSdFactor },
  { id: 'geometricCiLower', showKey: 'ci_geomean', label: (ci) => `Lower ${ci}% CI of geo. mean`, value: (s) => s.geometricCiLower },
  { id: 'geometricCiUpper', showKey: 'ci_geomean', label: (ci) => `Upper ${ci}% CI of geo. mean`, value: (s) => s.geometricCiUpper },
  { id: 'harmonicMean', showKey: 'harmonic', label: () => 'Harmonic mean', value: (s) => s.harmonicMean },
  { id: 'harmonicCiLower', showKey: 'ci_harmonic', label: (ci) => `Lower ${ci}% CI of harm. mean`, value: (s) => s.harmonicCiLower },
  { id: 'harmonicCiUpper', showKey: 'ci_harmonic', label: (ci) => `Upper ${ci}% CI of harm. mean`, value: (s) => s.harmonicCiUpper },
  { id: 'quadraticMean', showKey: 'quadratic', label: () => 'Quadratic mean', value: (s) => s.quadraticMean },
  { id: 'quadraticCiLower', showKey: 'ci_quadratic', label: (ci) => `Lower ${ci}% CI of quad. mean`, value: (s) => s.quadraticCiLower },
  { id: 'quadraticCiUpper', showKey: 'ci_quadratic', label: (ci) => `Upper ${ci}% CI of quad. mean`, value: (s) => s.quadraticCiUpper },
  { id: 'skewness', showKey: 'skew_kurt', label: () => 'Skewness', value: (s) => s.skewness },
  { id: 'kurtosis', showKey: 'skew_kurt', label: () => 'Kurtosis', value: (s) => s.kurtosis },
];

/**
 * The results-sheet rows for a `show` list, in Prism's order. An analysis saved without a `show`
 * list keeps the rows it has always listed.
 */
export function descriptiveRows(show: readonly string[] | undefined, ciLevel = 0.95): DescriptiveRow[] {
  const on = new Set(show ?? LEGACY_SHOW);
  on.add('n');
  const ci = pctText(ciLevel);
  return ROWS.filter((r) => on.has(r.showKey)).map((r) => ({ ...r, label: r.label(ci) }));
}

// ---------------------------------------------------------------------------------------------
// The dialog
// ---------------------------------------------------------------------------------------------

type Draft = DescriptiveAnalysisSpec;

interface Item {
  key: string;
  label: string;
  hint?: string;
}

const POSITIVE_ONLY = 'Only for data sets whose values are all positive.';

const BASICS: Item[] = [
  { key: 'min_max', label: 'Minimum and maximum' },
  { key: 'quartiles', label: 'Quartiles (median, 25th and 75th percentiles)' },
  { key: 'range', label: 'Range' },
  { key: 'percentiles_10_90', label: '10th and 90th percentiles' },
  { key: 'mean_sd_sem', label: 'Mean, SD, SEM' },
];

const ADVANCED: Item[] = [
  { key: 'cv', label: 'Coefficient of variation' },
  { key: 'geometric', label: 'Geometric mean and geometric SD factor', hint: POSITIVE_ONLY },
  { key: 'skew_kurt', label: 'Skewness and kurtosis', hint: 'Skewness needs 3 or more values, kurtosis 4 or more.' },
  { key: 'harmonic', label: 'Harmonic mean', hint: POSITIVE_ONLY },
  { key: 'quadratic', label: 'Quadratic mean (root mean square)' },
];

const CIS: Item[] = [
  { key: 'ci_mean', label: 'CI of mean' },
  { key: 'ci_geomean', label: 'CI of geometric mean', hint: POSITIVE_ONLY },
  { key: 'ci_harmonic', label: 'CI of harmonic mean', hint: POSITIVE_ONLY },
  { key: 'ci_quadratic', label: 'CI of quadratic mean' },
  {
    key: 'ci_median',
    label: 'CI of median',
    hint: 'The limits are two of the values, so the interval rarely has exactly the confidence level you ask for; the results list the actual level.',
  },
];

const CI_KEYS = CIS.map((i) => i.key);

/** Prism's initial choices. */
const DEFAULT_SHOW = ['n', 'min_max', 'quartiles', 'range', 'mean_sd_sem', 'ci_mean'];

function showOf(d: Draft): string[] {
  return d.show ? d.show.filter((k) => KNOWN.has(k)) : LEGACY_SHOW;
}

function ordered(keys: Iterable<string>): string[] {
  const on = new Set(keys);
  on.add('n');
  return SHOW_ORDER.filter((k) => on.has(k));
}

function ciLevelOf(d: Draft): number {
  if (typeof d.ciLevel === 'number') return d.ciLevel;
  return typeof d.alpha === 'number' ? 1 - d.alpha : 0.95;
}

function Body({ spec, set, ctx }: ParamsFormProps<Draft>) {
  const shown = new Set(showOf(spec));
  const toggle = (key: string, on: boolean) =>
    set((s) => {
      const cur = new Set(showOf(s));
      if (on) cur.add(key);
      else cur.delete(key);
      return { ...s, show: ordered(cur) };
    });
  const item = (it: Item) => (
    <Check
      key={it.key}
      checked={shown.has(it.key)}
      onChange={(v) => toggle(it.key, v)}
      label={it.label}
      hint={it.hint}
      testId={`ap-desc-${it.key}`}
    />
  );
  const anyCi = CI_KEYS.some((k) => shown.has(k));
  return (
    <div className="sc-ap-tab">
      <div className="sc-ap-two">
        <div className="sc-ap-group">
          <Question>Basics</Question>
          {BASICS.map(item)}
        </div>
        <div className="sc-ap-group">
          <Question>Advanced</Question>
          {ADVANCED.map(item)}
        </div>
      </div>
      <Question>Confidence intervals</Question>
      <div className="sc-ap-group">{CIS.map(item)}</div>
      <Field label="Confidence level:" disabled={!anyCi}>
        <NumberInput
          value={Number(pctText(ciLevelOf(spec)))}
          onChange={(v) => set({ ciLevel: v / 100 })}
          min={1}
          max={99.99}
          step={1}
          width={70}
          disabled={!anyCi}
          testId="ap-desc-cilevel"
        />
        <span>%</span>
      </Field>
      <SubcolumnsSection
        table={ctx.table}
        what="column statistics"
        value={spec.subcolumns}
        onChange={(v) => set({ subcolumns: v })}
      />
    </div>
  );
}

function joinAnd(items: string[]): string {
  if (items.length <= 1) return items.join('');
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}

export const descriptiveForm: ParamsFormDef<Draft> = {
  title: 'Descriptive statistics',
  tabs: [{ id: 'main', label: 'Descriptive statistics' }],
  defaults: () => ({ kind: 'descriptive', ciLevel: 0.95, show: [...DEFAULT_SHOW] }),
  fromSpec: (spec, ctx) => {
    if (spec.kind !== 'descriptive') return descriptiveForm.defaults(ctx);
    const out: Draft = { ...spec, ciLevel: ciLevelOf(spec), show: ordered(showOf(spec)) };
    delete out.alpha;
    return out;
  },
  Body,
  summary: (d, ctx) => {
    const shown = new Set(showOf(d));
    const lines = [`Descriptive statistics of ${dataSetPhrase(analyzedDataSets(ctx, d.columnIds))}`];
    const basics = ['number of values'];
    if (shown.has('min_max')) basics.push('minimum and maximum');
    if (shown.has('quartiles')) basics.push('median and quartiles');
    if (shown.has('range')) basics.push('range');
    if (shown.has('percentiles_10_90')) basics.push('10th and 90th percentiles');
    if (shown.has('mean_sd_sem')) basics.push('mean, SD and SEM');
    lines.push(basics.join('; ').replace(/^./, (c) => c.toUpperCase()));
    if (shown.has('quartiles') || shown.has('percentiles_10_90')) {
      lines.push('Percentiles (Weibull method, type 6): the value at rank p(n + 1), interpolated between neighbouring values');
    }
    const adv: string[] = [];
    if (shown.has('cv')) adv.push('coefficient of variation (%)');
    if (shown.has('geometric')) adv.push('geometric mean and geometric SD factor');
    if (shown.has('skew_kurt')) adv.push('skewness and kurtosis (excess kurtosis: 0 for a Gaussian distribution)');
    if (shown.has('harmonic')) adv.push('harmonic mean');
    if (shown.has('quadratic')) adv.push('quadratic mean');
    if (adv.length) lines.push(`Advanced: ${adv.join('; ')}`);
    if (shown.has('geometric') || shown.has('harmonic') || shown.has('ci_geomean') || shown.has('ci_harmonic')) {
      lines.push('Geometric and harmonic means are computed only for data sets whose values are all positive');
    }
    const level = pctText(ciLevelOf(d));
    const tCis: string[] = [];
    if (shown.has('ci_mean')) tCis.push('the mean');
    if (shown.has('ci_geomean')) tCis.push('the geometric mean (from the logarithms)');
    if (shown.has('ci_harmonic')) tCis.push('the harmonic mean (from the reciprocals)');
    if (shown.has('ci_quadratic')) tCis.push('the quadratic mean (from the squares)');
    if (tCis.length) lines.push(`${level}% confidence intervals (t distribution) of ${joinAnd(tCis)}`);
    if (shown.has('ci_median')) {
      lines.push(`Confidence interval of the median: the two values whose ranks give at least ${level}% confidence (binomial method), with the actual confidence level`);
    }
    const sub = subcolumnSummary(ctx.table, d.subcolumns);
    if (sub) lines.push(sub);
    return lines;
  },
  validate: (d, ctx) => {
    const problem = columnTableProblem(ctx, 'Descriptive statistics', d.columnIds);
    if (problem) return problem;
    if (!showOf(d).some((k) => k !== 'n')) return 'Choose at least one statistic to report.';
    const level = ciLevelOf(d);
    if (!(level > 0 && level < 1)) return 'Enter a confidence level between 0% and 100%.';
    return null;
  },
  name: (_d, ctx) => `Descriptive statistics of ${ctx.table.name}`,
  finalize: (d, ctx): AnalysisSpec => {
    const columnIds = chosenColumnIds(ctx, d.columnIds);
    const subcolumns = effectiveSubcolumns(ctx.table, d.subcolumns);
    const out: DescriptiveAnalysisSpec = {
      kind: 'descriptive',
      ciLevel: ciLevelOf(d),
      show: ordered(showOf(d)),
      ...(columnIds ? { columnIds } : {}),
      ...(subcolumns !== 'pool' ? { subcolumns } : {}),
    };
    return out;
  },
};
