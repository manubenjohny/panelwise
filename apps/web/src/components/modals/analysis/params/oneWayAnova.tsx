import {
  getEffectiveCellValue,
  type AnalysisSpec,
  type ColumnTable,
  type OneWayAnovaSpec,
  type PostHocSpec,
  type RemlMixedSpec,
  maxOfAll,
  pushAll,
} from '@sigcurve/stat-core';
import type { ParamsContext, ParamsFormDef, ParamsFormProps } from '../types';
import {
  MultipleComparisonOptions,
  ReportOptionsSection,
  ResidualsTab,
  approachOf,
  coercePostHoc,
  methodLabel,
  testsFor,
  type CompareMode,
  type Level,
  type McContext,
} from '../sharedTabs';
import { Check, DataArrangement, Field, Group, Note, Question, Radio, Select } from '../widgets';

/* Parameters: One-Way ANOVA (and Nonparametric or Mixed) — Prism's five tabs: Experimental Design,
 * Repeated Measures, Multiple Comparisons, Options and Residuals. */

type RmMethod = 'glm' | 'mixed' | 'auto';
type UnequalSdTest = 'welch' | 'brown_forsythe';

/**
 * The dialog's draft: the engine spec plus answers the dialog remembers while the user flips
 * between choices (they are dropped by finalize).
 */
export type OneWayDraft = OneWayAnovaSpec & {
  /** Repeated measures: ANOVA (GLM), mixed-effects model (REML), or ANOVA unless values are missing. */
  rmMethod?: RmMethod;
  /** Answer to "Assume equal SDs?" (kept while matched/nonparametric designs are chosen). */
  equalSDs?: boolean;
  /** Which unequal-SD test is the headline result (both are reported). */
  unequalTest?: UnequalSdTest;
};

type Draft = OneWayDraft;

// ---------------------------------------------------------------------------------------------
// Design helpers
// ---------------------------------------------------------------------------------------------

const isMatched = (m: OneWayAnovaSpec['method']) => m === 'rm_one_way' || m === 'friedman';
const isGaussian = (m: OneWayAnovaSpec['method']) => m !== 'kruskal_wallis' && m !== 'friedman';

function methodFor(matched: boolean, gaussian: boolean, d: Draft): OneWayAnovaSpec['method'] {
  if (!gaussian) return matched ? 'friedman' : 'kruskal_wallis';
  if (matched) return 'rm_one_way';
  return d.equalSDs === false ? (d.unequalTest ?? 'welch') : 'ordinary';
}

/** Which follow-up tests are valid after this omnibus test. */
export function contextOf(m: OneWayAnovaSpec['method']): McContext {
  if (m === 'welch' || m === 'brown_forsythe') return 'welch';
  if (m === 'kruskal_wallis' || m === 'friedman') return 'nonparametric';
  return 'ordinary';
}

export function compareOf(ph: PostHocSpec | undefined): CompareMode {
  const f = ph?.family;
  return f === 'vs_control' || f === 'selected_pairs' ? f : 'all_pairs';
}

/** Switch the test and keep the multiple-comparisons test valid for it. */
function withMethod(d: Draft, method: OneWayAnovaSpec['method']): Draft {
  const postHoc = d.postHoc ? coercePostHoc(d.postHoc, compareOf(d.postHoc), contextOf(method)) : undefined;
  return { ...d, method, postHoc };
}

function columnTable(ctx: ParamsContext): ColumnTable | null {
  return ctx.table.kind === 'column' ? (ctx.table as ColumnTable) : null;
}

/** Values of the chosen columns, row by row (excluded and blank cells are null). */
function chosenRows(ctx: ParamsContext): Array<Array<number | null>> {
  const t = columnTable(ctx);
  if (!t) return [];
  const keep = new Set(ctx.chosen.map((d) => d.id));
  const cols = t.columns.filter((c) => keep.has(c.id));
  const nRows = maxOfAll(0, cols.map((c) => c.values.length));
  const rows: Array<Array<number | null>> = [];
  for (let r = 0; r < nRows; r++) {
    rows.push(
      cols.map((c) => {
        const v = getEffectiveCellValue(t, { columnId: c.id, subcolumnIndex: 0, rowIndex: r });
        return typeof v === 'number' && Number.isFinite(v) ? v : null;
      }),
    );
  }
  return rows;
}

/** Data counts that decide what can run: columns with data, complete rows, rows with a gap. */
function dataShape(ctx: ParamsContext): { columnsWithData: number; completeRows: number; partialRows: number } {
  const rows = chosenRows(ctx);
  const k = ctx.chosen.length;
  let completeRows = 0;
  let partialRows = 0;
  const hasData = new Array<boolean>(k).fill(false);
  for (const row of rows) {
    const filled = row.filter((v) => v !== null).length;
    row.forEach((v, j) => {
      if (v !== null) hasData[j] = true;
    });
    if (filled === k && k > 0) completeRows++;
    else if (filled > 0) partialRows++;
  }
  return { columnsWithData: hasData.filter(Boolean).length, completeRows, partialRows };
}

/** Repeated measures run as a mixed-effects model when chosen, or for "It depends" when a value is missing. */
function usesMixedModel(d: Draft, ctx: ParamsContext): boolean {
  if (d.method !== 'rm_one_way') return false;
  const how = d.rmMethod ?? 'auto';
  return how === 'mixed' || (how === 'auto' && dataShape(ctx).partialRows > 0);
}

/** Why the test for linear trend cannot run with these choices (undefined when it can). */
function trendUnavailable(d: Draft, ctx: ParamsContext): string | undefined {
  if (d.method === 'welch' || d.method === 'brown_forsythe')
    return 'The test for linear trend uses the pooled ANOVA error, so it runs with ordinary or repeated measures ANOVA, not with Welch or Brown-Forsythe ANOVA.';
  if (usesMixedModel(d, ctx)) return 'Panelwise computes the test for linear trend with repeated measures ANOVA, not with the mixed-effects model.';
  if (ctx.chosen.length < 3) return 'Needs at least three columns.';
  return undefined;
}

/** The test for linear trend is chosen and can run (it replaces multiple comparisons). */
function trendActive(d: Draft, ctx: ParamsContext): boolean {
  return Boolean(d.linearTrend) && isGaussian(d.method) && !trendUnavailable(d, ctx);
}

/** Post-hoc settings as the engine should receive them (control and pairs limited to the chosen columns). */
export function cleanPostHoc(ph: PostHocSpec | undefined, levels: Level[], context: McContext): PostHocSpec | undefined {
  if (!ph) return undefined;
  const compare = compareOf(ph);
  const ids = new Set(levels.map((l) => l.id));
  const out: PostHocSpec = { ...coercePostHoc(ph, compare, context), family: compare };
  delete out.compare;
  if (compare === 'vs_control') {
    out.controlGroupId = ph.controlGroupId && ids.has(ph.controlGroupId) ? ph.controlGroupId : levels[0]?.id;
  } else {
    delete out.controlGroupId;
  }
  if (compare === 'selected_pairs') {
    out.selectedPairs = (ph.selectedPairs ?? []).filter(([a, b]) => ids.has(a) && ids.has(b) && a !== b);
  } else {
    delete out.selectedPairs;
  }
  if (approachOf(out.method) !== 'fdr') delete out.fdrQ;
  if (!out.swapDirection) delete out.swapDirection;
  return out;
}

/** One summary line for the follow-up tests, e.g. "Compare the mean of each column with … every other column: Tukey test (family-wise α = 0.05)". */
export function comparisonSummary(ph: PostHocSpec, levels: Level[], rankBased: boolean, context: McContext = rankBased ? 'nonparametric' : 'ordinary'): string {
  const compare = compareOf(ph);
  const what = rankBased ? 'mean rank' : 'mean';
  const goal =
    compare === 'vs_control'
      ? `Compare the ${what} of each column with the control column (${
          levels.find((l) => l.id === ph.controlGroupId)?.name ?? levels[0]?.name ?? 'first column'
        })`
      : compare === 'selected_pairs'
        ? `Compare the ${what}s of ${ph.selectedPairs?.length ?? 0} preselected pair(s) of columns`
        : `Compare the ${what} of each column with the ${what} of every other column`;
  const label = methodLabel(ph.method, context);
  const test = /test$/i.test(label) || approachOf(ph.method) === 'fdr' ? label : `${label} test`;
  const approach = approachOf(ph.method);
  const level =
    approach === 'fdr'
      ? `controls the false discovery rate at Q = ${Math.round((ph.fdrQ ?? 0.05) * 1000) / 10}%`
      : approach === 'none'
        ? `no correction for multiple comparisons, α = ${ph.alpha ?? 0.05} for each comparison`
        : `family-wise α = ${ph.alpha ?? 0.05}`;
  const swap = ph.swapDirection ? '; differences reported with the direction swapped' : '';
  return `${goal}: ${test} (${level}${swap})`;
}

// ---------------------------------------------------------------------------------------------
// Multiple Comparisons tab (Prism's one-way layout: a single list of follow-up tests)
// ---------------------------------------------------------------------------------------------

/** A follow-up choice on the one-way Multiple Comparisons tab. */
type Goal = 'none' | CompareMode | 'trend';

/**
 * Prism's one-way Multiple Comparisons tab: None / each vs every other / each vs a control /
 * preselected pairs / linear trend. Local to the one-way family (the shared tab uses the two-way
 * "kind of comparison + how many" layout). Also used by nested one-way ANOVA.
 */
export function ColumnComparisonsTab({
  postHoc,
  setPostHoc,
  levels,
  context,
  rankBased = false,
  showTrend = true,
  trend = false,
  setTrend,
  trendUnavailable,
}: {
  postHoc: PostHocSpec | undefined;
  setPostHoc: (ph: PostHocSpec | undefined) => void;
  levels: Level[];
  context: McContext;
  /** Nonparametric wording ("mean rank"). */
  rankBased?: boolean;
  /** List Prism's "Test for linear trend". */
  showTrend?: boolean;
  /** The test for linear trend is chosen (instead of multiple comparisons). */
  trend?: boolean;
  /** Choose or clear the test for linear trend; without it the choice is shown disabled. */
  setTrend?: (on: boolean) => void;
  /** Why the test for linear trend cannot run with the current choices. */
  trendUnavailable?: string;
}) {
  const current: Goal = trend ? 'trend' : postHoc ? compareOf(postHoc) : 'none';
  const what = rankBased ? 'mean rank' : 'mean';
  const trendOff = !setTrend || Boolean(trendUnavailable);

  const choose = (v: Goal) => {
    if (v === 'trend') {
      if (trendOff) return;
      setPostHoc(undefined);
      setTrend!(true);
      return;
    }
    if (trend) setTrend?.(false);
    if (v === 'none') {
      setPostHoc(undefined);
      return;
    }
    const base: PostHocSpec = postHoc ?? { method: 'tukey', alpha: 0.05 };
    const next: PostHocSpec = {
      ...base,
      family: v,
      controlGroupId: v === 'vs_control' ? (base.controlGroupId ?? levels[0]?.id) : undefined,
      selectedPairs: v === 'selected_pairs' ? base.selectedPairs : undefined,
    };
    // A new goal starts from Prism's recommended test for it (same approach).
    const recommended = testsFor(approachOf(base.method), v, context)[0];
    setPostHoc(coercePostHoc({ ...next, method: recommended ?? base.method }, v, context));
  };

  const pairs: Array<[Level, Level]> = [];
  for (let i = 0; i < levels.length; i++) for (let j = i + 1; j < levels.length; j++) pairs.push([levels[i]!, levels[j]!]);
  const isSelected = (a: string, b: string) =>
    (postHoc?.selectedPairs ?? []).some(([x, y]) => (x === a && y === b) || (x === b && y === a));
  const togglePair = (a: string, b: string, on: boolean) => {
    if (!postHoc) return;
    const cur = (postHoc.selectedPairs ?? []).filter(([x, y]) => !((x === a && y === b) || (x === b && y === a)));
    setPostHoc({ ...postHoc, selectedPairs: on ? [...cur, [a, b]] : cur });
  };

  return (
    <div className="sc-ap-tab">
      <Question>Follow-up tests</Question>
      <Group>
        <Radio name="ap-1w-mc" value="none" current={current} onChange={choose} label="No multiple comparisons" testId="ap-mc-none-goal" />
        <Radio
          name="ap-1w-mc"
          value="all_pairs"
          current={current}
          onChange={choose}
          label={`Compare the ${what} of each column with the ${what} of every other column`}
          testId="ap-mc-all"
        />
        <Radio
          name="ap-1w-mc"
          value="vs_control"
          current={current}
          onChange={choose}
          label={`Compare the ${what} of each column with the ${what} of a control column`}
          testId="ap-mc-control"
        >
          <Field label="Control column:" disabled={current !== 'vs_control'}>
            <Select
              value={postHoc?.controlGroupId ?? levels[0]?.id}
              disabled={current !== 'vs_control'}
              onChange={(v) => postHoc && setPostHoc({ ...postHoc, controlGroupId: v })}
              options={levels.map((l) => ({ value: l.id, label: l.name }))}
              width={220}
              testId="ap-mc-control-select"
            />
          </Field>
        </Radio>
        <Radio
          name="ap-1w-mc"
          value="selected_pairs"
          current={current}
          onChange={choose}
          label={`Compare the ${what}s of preselected pairs of columns`}
          testId="ap-mc-pairs"
        >
          {postHoc && current === 'selected_pairs' && (
            <div className="sc-ap-pairs">
              {pairs.map(([a, b]) => (
                <Check
                  key={`${a.id}|${b.id}`}
                  checked={isSelected(a.id, b.id)}
                  onChange={(on) => togglePair(a.id, b.id, on)}
                  label={`${a.name} vs. ${b.name}`}
                />
              ))}
              {(postHoc.selectedPairs ?? []).length === 0 && <span className="sc-ap-hint">Tick the pairs to compare.</span>}
            </div>
          )}
        </Radio>
        {showTrend && (
          <Radio
            name="ap-1w-mc"
            value="trend"
            current={current}
            onChange={choose}
            disabled={trendOff}
            label="Test for linear trend between column mean and left-to-right order of columns"
            hint={trendUnavailable ?? (setTrend ? undefined : 'Not available for this analysis.')}
            testId="ap-mc-trend"
          />
        )}
      </Group>
      {postHoc && levels.length < 2 && <Note tone="warn">There are fewer than two columns to compare.</Note>}
      <Question>Which test?</Question>
      <p className="sc-ap-text">
        {trend
          ? 'The column means are regressed on the column order (1, 2, 3, …); the results also test whether the remaining variation among columns is nonlinear.'
          : 'Use the choices on the Options tab to choose the test.'}
      </p>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// Body
// ---------------------------------------------------------------------------------------------

function Body({ tab, spec, set, ctx }: ParamsFormProps<Draft>) {
  const matched = isMatched(spec.method);
  const gaussian = isGaussian(spec.method);
  const context = contextOf(spec.method);
  const names = ctx.chosen.map((d) => d.name);
  const setPostHoc = (ph: PostHocSpec | undefined) => set((s) => ({ ...s, postHoc: ph }));
  const setDesign = (m: boolean, g: boolean) => set((s) => withMethod(s, methodFor(m, g, s)));
  const shape = dataShape(ctx);
  const mixed = usesMixedModel(spec, ctx);

  if (tab === 'design') {
    const unequal = !matched && gaussian && spec.equalSDs === false;
    const sph = spec.sphericityCorrection ?? 'geisser_greenhouse';
    return (
      <div className="sc-ap-tab">
        <Question>Data arrangement</Question>
        <DataArrangement kind="column" highlight={matched ? 'row' : 'subcolumn'} dataSetNames={names} />

        <Question>Experimental design</Question>
        <Group>
          <Radio
            name="ap-1w-design"
            value="unmatched"
            current={matched ? 'matched' : 'unmatched'}
            onChange={() => setDesign(false, gaussian)}
            label="No matching or pairing"
            testId="ap-1w-unmatched"
          />
          <Radio
            name="ap-1w-design"
            value="matched"
            current={matched ? 'matched' : 'unmatched'}
            onChange={() => setDesign(true, gaussian)}
            label="Each row represents matched, or repeated measures, data"
            testId="ap-1w-matched"
          />
        </Group>

        <Question>Distribution of the residuals</Question>
        <Group>
          <Radio
            name="ap-1w-gauss"
            value="yes"
            current={gaussian ? 'yes' : 'no'}
            onChange={() => setDesign(matched, true)}
            label="Normal (Gaussian): ANOVA"
            testId="ap-1w-gauss-yes"
          />
          <Radio
            name="ap-1w-gauss"
            value="no"
            current={gaussian ? 'yes' : 'no'}
            onChange={() => setDesign(matched, false)}
            label="No assumption: rank-based test"
            hint={!gaussian ? (matched ? 'Friedman test (ranks within each row).' : 'Kruskal–Wallis test (compares mean ranks).') : undefined}
            testId="ap-1w-gauss-no"
          />
        </Group>

        <Question disabled={matched || !gaussian}>If no matching: Assume equal SDs?</Question>
        <Group disabled={matched || !gaussian}>
          <Radio
            name="ap-1w-sd"
            value="yes"
            current={matched || !gaussian ? undefined : unequal ? 'no' : 'yes'}
            onChange={() => set((s) => withMethod({ ...s, equalSDs: true }, 'ordinary'))}
            label="Yes. Use ordinary ANOVA test"
            testId="ap-1w-sd-yes"
          />
          <Radio
            name="ap-1w-sd"
            value="no"
            current={matched || !gaussian ? undefined : unequal ? 'no' : 'yes'}
            onChange={() => set((s) => withMethod({ ...s, equalSDs: false }, s.unequalTest ?? 'welch'))}
            label="No. Use Brown-Forsythe and Welch ANOVA tests"
            testId="ap-1w-sd-no"
          >
          </Radio>
        </Group>

        <Question disabled={!matched || !gaussian}>If repeated measures: Assume sphericity (equal variability of differences)?</Question>
        <Group disabled={!matched || !gaussian}>
          <Radio
            name="ap-1w-sph"
            value="geisser_greenhouse"
            current={matched && gaussian ? sph : undefined}
            onChange={() => set({ sphericityCorrection: 'geisser_greenhouse' })}
            label="No. Use the Geisser-Greenhouse correction. Recommended."
            testId="ap-1w-gg"
          />
          <Radio
            name="ap-1w-sph"
            value="none"
            current={matched && gaussian ? sph : undefined}
            onChange={() => set({ sphericityCorrection: 'none' })}
            label="Yes. No correction."
            testId="ap-1w-sph-none"
          />
        </Group>
        {matched && gaussian && sph === 'huynh_feldt' && (
          <Note>This analysis currently uses the Huynh–Feldt correction. Choose one of the options above to change it.</Note>
        )}
      </div>
    );
  }

  if (tab === 'rm') {
    const rm = spec.method === 'rm_one_way';
    const how = spec.rmMethod ?? 'auto';
    return (
      <div className="sc-ap-tab">
        <Note>
          Analyses of repeated-measures data can be reported in two ways.
          <br />– ANOVA (partition sum-of-squares). This is the same as the general linear model (GLM).
          <br />– Mixed-effects model. This uses the restricted maximum likelihood method (REML).
          <br />
          <br />
          If there are no missing values, the two approaches give the same main results (F and P values). But the
          methods are very different, so the other reported results differ.
        </Note>
        <Question disabled={!rm}>Analyze using which method</Question>
        <Group disabled={!rm}>
          <Radio
            name="ap-1w-rmm"
            value="glm"
            current={rm ? how : undefined}
            onChange={(v) => set({ rmMethod: v })}
            label="Repeated measures ANOVA (based on GLM)."
            hint="Requires balanced data (no missing values)."
            testId="ap-1w-rm-glm"
          />
          <Radio
            name="ap-1w-rmm"
            value="mixed"
            current={rm ? how : undefined}
            onChange={(v) => set({ rmMethod: v })}
            label="Mixed-effects model."
            hint="Results are presented in a format different than ANOVA. Works fine with missing values."
            testId="ap-1w-rm-mixed"
          />
          <Radio
            name="ap-1w-rmm"
            value="auto"
            current={rm ? how : undefined}
            onChange={(v) => set({ rmMethod: v })}
            label="It depends."
            hint="Use ANOVA if there are no missing values. Use the mixed-effects model if there are missing values."
            testId="ap-1w-rm-auto"
          />
        </Group>
        {!rm && (
          <Note>
            These choices are available only when you choose a repeated-measures design (each row represents matched
            data) and assume a Gaussian distribution on the Design tab.
          </Note>
        )}
        {rm && !mixed && shape.partialRows > 0 && (
          <Note tone="warn">
            {shape.partialRows} row(s) have a missing value. Repeated measures ANOVA omits those rows entirely; the
            mixed-effects model uses every value.
          </Note>
        )}
      </div>
    );
  }

  if (tab === 'mc') {
    return (
      <ColumnComparisonsTab
        postHoc={spec.postHoc}
        setPostHoc={setPostHoc}
        levels={ctx.chosen}
        context={context}
        rankBased={!gaussian}
        showTrend={gaussian}
        trend={trendActive(spec, ctx)}
        setTrend={(on) => set((s) => ({ ...s, linearTrend: on || undefined, ...(on ? { postHoc: undefined } : {}) }))}
        trendUnavailable={trendUnavailable(spec, ctx)}
      />
    );
  }

  if (tab === 'options') {
    return (
      <div className="sc-ap-tab">
        <MultipleComparisonOptions
          postHoc={spec.postHoc}
          setPostHoc={setPostHoc}
          compare={compareOf(spec.postHoc)}
          context={context}
        />
        <ReportOptionsSection
          report={spec.report}
          setReport={(r) => set({ report: r })}
          meansLabel="Descriptive statistics for each data set."
          goodnessOfFit={gaussian}
        />
      </div>
    );
  }

  return (
    <ResidualsTab
      residuals={spec.residuals}
      setResiduals={(r) => set({ residuals: r })}
      diagnostics={
        sdTestsApply(spec.method) && (
          <Check
            checked={Boolean(spec.equalSdTests)}
            onChange={(v) => set({ equalSdTests: v || undefined })}
            label="Are the SDs equal? Brown-Forsythe and Bartlett's tests."
            hint="Brown-Forsythe: ANOVA of the absolute deviations from each column median. Bartlett: chi-square test of the variances."
            testId="ap-1w-sd-tests"
          />
        )
      }
    />
  );
}

/** Brown-Forsythe and Bartlett's equal-SD tests apply to unmatched Gaussian designs. */
const sdTestsApply = (m: OneWayAnovaSpec['method']) => m === 'ordinary' || m === 'welch' || m === 'brown_forsythe';

// ---------------------------------------------------------------------------------------------
// Form
// ---------------------------------------------------------------------------------------------

function testLines(d: Draft, ctx: ParamsContext): string[] {
  const shape = dataShape(ctx);
  switch (d.method) {
    case 'ordinary':
      return ['Ordinary one-way ANOVA (assumes Gaussian residuals and equal SDs): F test'];
    case 'welch':
      return ["Welch's ANOVA test (W) and Brown-Forsythe ANOVA test (F*); neither assumes equal SDs"];
    case 'brown_forsythe':
      return ["Brown-Forsythe ANOVA test (F*) and Welch's ANOVA test (W); neither assumes equal SDs"];
    case 'rm_one_way': {
      if (usesMixedModel(d, ctx)) {
        const why = (d.rmMethod ?? 'auto') === 'mixed' ? '' : ' (some values are missing)';
        return [
          `Mixed-effects model (REML) for one-way repeated measures, each row a subject${why}`,
          d.sphericityCorrection === 'none'
            ? 'Satterthwaite denominator degrees of freedom; sphericity assumed (no correction)'
            : 'Geisser-Greenhouse correction for lack of sphericity',
        ];
      }
      const lines = [
        'Repeated measures one-way ANOVA (each row a subject)',
        d.sphericityCorrection === 'none'
          ? 'Sphericity assumed (no correction)'
          : d.sphericityCorrection === 'huynh_feldt'
            ? 'Huynh-Feldt correction for lack of sphericity'
            : 'Geisser-Greenhouse correction for lack of sphericity (epsilon reported)',
      ];
      if (shape.partialRows > 0) lines.push(`${shape.partialRows} row(s) with a missing value are omitted`);
      return lines;
    }
    case 'kruskal_wallis':
      return ['Kruskal-Wallis test (nonparametric; compares mean ranks)'];
    case 'friedman': {
      const lines = ['Friedman test (nonparametric, matched; ranks the values within each row)'];
      if (shape.partialRows > 0) lines.push(`${shape.partialRows} row(s) with a missing value are omitted`);
      return lines;
    }
  }
}

/** What a residual is in each design. */
function residualDefinition(d: Draft, ctx: ParamsContext): string {
  if (usesMixedModel(d, ctx)) return "Residuals: value − fitted value of the mixed model (column mean + the subject's predicted random effect)";
  switch (d.method) {
    case 'kruskal_wallis':
      return 'Residuals: value − column median';
    case 'rm_one_way':
      return 'Residuals: value − (column mean + row mean − grand mean), complete rows only';
    case 'friedman':
      return 'Residuals: value − (column median + row median − grand median), complete rows only';
    default:
      return 'Residuals: value − column mean';
  }
}

function residualLines(r: OneWayAnovaSpec['residuals']): string[] {
  if (!r) return [];
  const out: string[] = [];
  const g = [r.residualPlot && 'residual plot', r.homoscedasticityPlot && 'homoscedasticity plot', r.qqPlot && 'QQ plot'].filter(Boolean);
  if (g.length) out.push(`Residual graphs: ${g.join(', ')}`);
  if (r.normalityTests) out.push("Normality tests of the residuals (D'Agostino-Pearson, Anderson-Darling, Shapiro-Wilk)");
  if (r.spearmanHeteroscedasticity) out.push("Spearman's rank correlation test for heteroscedasticity");
  return out;
}

const PRISM_NAMES: Record<OneWayAnovaSpec['method'], string> = {
  ordinary: 'One-way ANOVA',
  welch: "Welch's ANOVA",
  brown_forsythe: 'Brown-Forsythe ANOVA',
  rm_one_way: 'RM one-way ANOVA',
  kruskal_wallis: 'Kruskal-Wallis',
  friedman: 'Friedman test',
};

export const oneWayAnovaForm: ParamsFormDef<Draft> = {
  title: 'Three or more groups',
  tabs: [
    { id: 'design', label: 'Design' },
    { id: 'rm', label: 'Repeated measures' },
    { id: 'mc', label: 'Comparisons' },
    { id: 'options', label: 'Options' },
    { id: 'residuals', label: 'Model checks' },
  ],
  defaults: (ctx) => {
    const matched = columnTable(ctx)?.matchedRows === true;
    return {
      kind: 'one_way_anova',
      method: matched ? 'rm_one_way' : 'ordinary',
      sphericityCorrection: 'geisser_greenhouse',
      rmMethod: 'auto',
      equalSDs: true,
      unequalTest: 'welch',
      alpha: 0.05,
    };
  },
  fromSpec: (spec, ctx) => {
    const base = oneWayAnovaForm.defaults(ctx);
    if (spec.kind === 'one_way_anova') {
      return {
        ...base,
        ...spec,
        sphericityCorrection: spec.sphericityCorrection ?? 'geisser_greenhouse',
        // A stored RM ANOVA on data with gaps can only come from choosing GLM explicitly.
        rmMethod: spec.method === 'rm_one_way' && dataShape(ctx).partialRows > 0 ? 'glm' : 'auto',
        equalSDs: !(spec.method === 'welch' || spec.method === 'brown_forsythe'),
        unequalTest: spec.method === 'brown_forsythe' ? 'brown_forsythe' : 'welch',
      };
    }
    if (spec.kind === 'reml_mixed' && spec.design === 'one_way_rm') {
      return {
        ...base,
        method: 'rm_one_way',
        rmMethod: 'mixed',
        sphericityCorrection: spec.dfMethod === 'geisser_greenhouse' ? 'geisser_greenhouse' : 'none',
        alpha: spec.alpha ?? 0.05,
        ...(spec.postHoc ? { postHoc: spec.postHoc } : {}),
        ...(spec.report ? { report: spec.report } : {}),
        ...(spec.residuals ? { residuals: spec.residuals } : {}),
        ...(spec.columnIds ? { columnIds: spec.columnIds } : {}),
      };
    }
    return base;
  },
  Body,
  summary: (d, ctx) => {
    const lines = testLines(d, ctx);
    if (trendActive(d, ctx)) {
      lines.push(
        `Test for linear trend between column mean and column order (1, 2, 3, …) and test for nonlinear variation${
          d.method === 'rm_one_way' ? ', both against the repeated-measures residual' : ''
        }`,
      );
    } else if (d.postHoc) {
      lines.push(comparisonSummary(cleanPostHoc(d.postHoc, ctx.chosen, contextOf(d.method))!, ctx.chosen, !isGaussian(d.method), contextOf(d.method)));
      if (d.method === 'rm_one_way' && !usesMixedModel(d, ctx) && (d.sphericityCorrection ?? 'geisser_greenhouse') !== 'none')
        lines.push('Sphericity not assumed: each comparison uses only the two columns compared (paired differences, df = rows − 1)');
    } else lines.push('No multiple comparisons');
    if (sdTestsApply(d.method) && d.equalSdTests) lines.push("Brown-Forsythe and Bartlett's tests of equal SDs");
    const res = residualLines(d.residuals);
    if (res.length) pushAll(lines, [residualDefinition(d, ctx)], res);
    return lines;
  },
  validate: (d, ctx) => {
    if (ctx.table.kind !== 'column') return 'One-way ANOVA needs a Column data table.';
    if (ctx.chosen.length < 2) return 'Choose at least two data sets (columns) to compare.';
    const shape = dataShape(ctx);
    if (shape.columnsWithData < 2) return 'Enter values in at least two of the chosen columns.';
    if (isMatched(d.method) && !usesMixedModel(d, ctx) && shape.completeRows < 2) {
      return 'Repeated measures need at least two rows with a value in every chosen column.';
    }
    if (d.postHoc && !trendActive(d, ctx) && compareOf(d.postHoc) === 'selected_pairs') {
      const ids = new Set(ctx.chosen.map((c) => c.id));
      if (!(d.postHoc.selectedPairs ?? []).some(([a, b]) => ids.has(a) && ids.has(b)))
        return 'Tick at least one pair to compare on the Comparisons tab.';
    }
    return null;
  },
  name: (d, ctx) =>
    `${usesMixedModel(d, ctx) ? 'Mixed-effects analysis' : PRISM_NAMES[d.method]} of ${ctx.table.name}`,
  finalize: (d, ctx): AnalysisSpec => {
    const all = ctx.chosen.length === ctx.dataSets.length;
    const columnIds = all ? undefined : ctx.chosen.map((x) => x.id);
    const trend = trendActive(d, ctx);
    const postHoc = trend ? undefined : cleanPostHoc(d.postHoc, ctx.chosen, contextOf(d.method));
    const alpha = d.alpha ?? 0.05;
    const residuals = d.residuals && Object.values(d.residuals).some(Boolean) ? d.residuals : undefined;
    if (usesMixedModel(d, ctx)) {
      const reml: RemlMixedSpec = {
        kind: 'reml_mixed',
        design: 'one_way_rm',
        dfMethod: d.sphericityCorrection === 'none' ? 'satterthwaite' : 'geisser_greenhouse',
        alpha,
        ...(postHoc ? { postHoc } : {}),
        ...(d.report ? { report: d.report } : {}),
        ...(residuals ? { residuals } : {}),
        ...(columnIds ? { columnIds } : {}),
      };
      return reml;
    }
    const out: OneWayAnovaSpec = {
      kind: 'one_way_anova',
      method: d.method,
      alpha,
      ...(d.method === 'rm_one_way' ? { sphericityCorrection: d.sphericityCorrection ?? 'geisser_greenhouse' } : {}),
      ...(postHoc ? { postHoc } : {}),
      ...(columnIds ? { columnIds } : {}),
      ...(d.report ? { report: d.report } : {}),
      ...(trend ? { linearTrend: true } : {}),
      ...(sdTestsApply(d.method) && d.equalSdTests ? { equalSdTests: true } : {}),
      ...(residuals ? { residuals } : {}),
    };
    return out;
  },
};
