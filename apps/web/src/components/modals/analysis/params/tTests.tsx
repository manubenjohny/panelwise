import {
  getEffectiveCellValue,
  type AnalysisSpec,
  type ColumnTable,
  type ReportOptions,
  type TailDirection,
  type TwoSampleTestSpec,
} from '@sigcurve/stat-core';
import type { ParamsContext, ParamsFormDef, ParamsFormProps } from '../types';
import { ResidualsTab } from '../sharedTabs';
import { Check, DataArrangement, Field, Group, Note, NumberInput, Question, Radio, Select } from '../widgets';

/* Parameters: t tests (and Nonparametric Tests) — Prism's three tabs: Experimental Design,
 * Residuals and Options. */

type Method = TwoSampleTestSpec['method'];
type Diff = 'b_minus_a' | 'a_minus_b';

/**
 * The dialog's draft. `dataSetA`/`dataSetB` are the two data sets in table order (Prism's A and B);
 * `diff` is how differences are reported. finalize() turns these into the engine's group order,
 * because the engine reports A − B for unpaired tests and B − A for paired ones.
 */
export type TTestDraft = TwoSampleTestSpec & {
  dataSetA?: string;
  dataSetB?: string;
  diff?: Diff;
};

type Draft = TTestDraft;

const PAIRED: ReadonlySet<Method> = new Set<Method>(['paired_t', 'ratio_paired_t', 'wilcoxon_signed_rank']);
const isPaired = (m: Method) => PAIRED.has(m);
const isParametric = (m: Method) => m !== 'mann_whitney' && m !== 'wilcoxon_signed_rank' && m !== 'kolmogorov_smirnov';
const isKs = (m: Method) => m === 'kolmogorov_smirnov';
type GraphKey = keyof NonNullable<TwoSampleTestSpec['graphs']>;

/** The graphs Prism offers for each test. */
function graphsFor(m: Method): GraphKey[] {
  switch (m) {
    case 'student_t':
    case 'welch_t':
      return ['estimationPlot'];
    case 'paired_t':
    case 'ratio_paired_t':
      return ['differences', 'correlation', 'estimationPlot'];
    case 'mann_whitney':
      return ['ranks'];
    case 'wilcoxon_signed_rank':
      return ['differences', 'ranks', 'correlation'];
    default:
      return [];
  }
}

/** What a residual is for each test (Prism's definitions). */
function residualDefinition(m: Method): string {
  switch (m) {
    case 'mann_whitney':
      return 'Residuals: value − median of its data set';
    case 'paired_t':
      return 'Residuals: paired difference − mean difference';
    case 'ratio_paired_t':
      return 'Residuals: log10 ratio − mean log10 ratio';
    case 'wilcoxon_signed_rank':
      return 'Residuals: paired difference − median difference';
    default:
      return 'Residuals: value − mean of its data set';
  }
}
/** Engine convention: the reported difference is groupB − groupA for paired tests, groupA − groupB otherwise. */
const engineReportsBMinusA = isPaired;

function methodFor(paired: boolean, parametric: boolean): Method {
  if (paired) return parametric ? 'paired_t' : 'wilcoxon_signed_rank';
  return parametric ? 'student_t' : 'mann_whitney';
}

function columnTable(ctx: ParamsContext): ColumnTable | null {
  return ctx.table.kind === 'column' ? (ctx.table as ColumnTable) : null;
}

function nameOf(ctx: ParamsContext, id: string | undefined, fallback = '?'): string {
  return ctx.dataSets.find((d) => d.id === id)?.name ?? fallback;
}

/** The data sets in the reported difference, minuend first: (X, Y) for "X − Y". */
function minuendFirst(d: Draft): [string | undefined, string | undefined] {
  return (d.diff ?? 'b_minus_a') === 'b_minus_a' ? [d.dataSetB, d.dataSetA] : [d.dataSetA, d.dataSetB];
}

function values(ctx: ParamsContext, id: string | undefined): Array<number | null> {
  const t = columnTable(ctx);
  const col = t?.columns.find((c) => c.id === id);
  if (!t || !col) return [];
  return col.values.map((_, r) => {
    const v = getEffectiveCellValue(t, { columnId: col.id, subcolumnIndex: 0, rowIndex: r });
    return typeof v === 'number' && Number.isFinite(v) ? v : null;
  });
}

function Body({ tab, spec, set, ctx }: ParamsFormProps<Draft>) {
  const paired = isPaired(spec.method);
  const parametric = isParametric(spec.method);
  const nameA = nameOf(ctx, spec.dataSetA, 'A');
  const nameB = nameOf(ctx, spec.dataSetB, 'B');
  const setMethod = (method: Method) => set({ method });

  if (tab === 'design') {
    return (
      <div className="sc-ap-tab">
        <Question>Data arrangement</Question>
        <DataArrangement
          kind="column"
          highlight={paired ? 'row' : 'subcolumn'}
          dataSetNames={spec.dataSetA && spec.dataSetB ? [nameA, nameB] : ctx.chosen.map((d) => d.name)}
        />

        <Question>Experimental design</Question>
        <Group>
          <Radio
            name="ap-t-design"
            value="unpaired"
            current={paired ? 'paired' : 'unpaired'}
            onChange={() => setMethod(methodFor(false, parametric))}
            label="Unpaired"
            testId="ap-t-unpaired"
          />
          <Radio
            name="ap-t-design"
            value="paired"
            current={paired ? 'paired' : 'unpaired'}
            onChange={() => setMethod(methodFor(true, parametric))}
            label="Paired"
            hint="Each row holds a matched pair (before/after, twins, an experiment run side by side)."
            testId="ap-t-paired"
          />
        </Group>

        <Question>Distribution of the values</Question>
        <Group>
          <Radio
            name="ap-t-gauss"
            value="yes"
            current={parametric ? 'yes' : 'no'}
            onChange={() => setMethod(methodFor(paired, true))}
            label="Normal (Gaussian): parametric test"
            testId="ap-t-gauss-yes"
          />
          <Radio
            name="ap-t-gauss"
            value="no"
            current={parametric ? 'yes' : 'no'}
            onChange={() => setMethod(methodFor(paired, false))}
            label="No assumption: rank-based test"
            testId="ap-t-gauss-no"
          />
        </Group>

        <Question>Choose test</Question>
        <Group>
          {!paired && parametric && (
            <>
              <Radio
                name="ap-t-test"
                value="student_t"
                current={spec.method}
                onChange={setMethod}
                label="Unpaired t test. Assume both populations have the same SD."
                testId="ap-t-student"
              />
              <Radio
                name="ap-t-test"
                value="welch_t"
                current={spec.method}
                onChange={setMethod}
                label="Unpaired t test with Welch's correction. Do not assume equal SDs."
                testId="ap-t-welch"
              />
            </>
          )}
          {paired && parametric && (
            <>
              <Radio
                name="ap-t-test"
                value="paired_t"
                current={spec.method}
                onChange={setMethod}
                label="Paired t test (differences between paired values are consistent)."
                testId="ap-t-pairedt"
              />
              <Radio
                name="ap-t-test"
                value="ratio_paired_t"
                current={spec.method}
                onChange={setMethod}
                label="Ratio paired t test (ratios of paired values are consistent)."
                hint="Analyzes the logarithms of the values; pairs with a zero or negative value are left out."
                testId="ap-t-ratio"
              />
            </>
          )}
          {!paired && !parametric && (
            <>
              <Radio
                name="ap-t-test"
                value="mann_whitney"
                current={spec.method}
                onChange={setMethod}
                label="Mann-Whitney test. Compare ranks."
                testId="ap-t-mw"
              />
              <Radio
                name="ap-t-test"
                value="kolmogorov_smirnov"
                current={spec.method}
                onChange={(method) => set({ method, tail: 'two_sided' })}
                label="Kolmogorov-Smirnov test. Compare cumulative distributions."
                testId="ap-t-ks"
              />
            </>
          )}
          {paired && !parametric && (
            <Radio
              name="ap-t-test"
              value="wilcoxon_signed_rank"
              current={spec.method}
              onChange={setMethod}
              label="Wilcoxon matched-pairs signed rank test."
              testId="ap-t-wilcoxon"
            />
          )}
        </Group>
      </div>
    );
  }

  if (tab === 'residuals') {
    return (
      <ResidualsTab
        residuals={spec.residuals}
        setResiduals={(r) => set({ residuals: r })}
        heteroscedasticity={false}
        unavailable={
          isKs(spec.method)
            ? 'The Kolmogorov-Smirnov test compares cumulative distributions and fits no model, so it has no residuals.'
            : undefined
        }
      />
    );
  }

  // Options
  const [x, y] = minuendFirst(spec);
  const nx = nameOf(ctx, x);
  const ny = nameOf(ctx, y);
  const ratio = spec.method === 'ratio_paired_t';
  const level = Math.round((1 - (spec.alpha ?? 0.05)) * 10000) / 100;
  const oneTailed = (spec.tail ?? 'two_sided') !== 'two_sided';
  const setDiff = (diff: Diff) =>
    set((s) => {
      if ((s.diff ?? 'b_minus_a') === diff) return s;
      // Keep the same predicted direction when the sign of the reported difference flips.
      const tail: TailDirection = s.tail === 'greater' ? 'less' : s.tail === 'less' ? 'greater' : (s.tail ?? 'two_sided');
      return { ...s, diff, tail };
    });
  const diffLabel = (d: Diff) => {
    const [p, q] = d === 'b_minus_a' ? [nameB, nameA] : [nameA, nameB];
    const letters = d === 'b_minus_a' ? 'B' : 'A';
    const other = d === 'b_minus_a' ? 'A' : 'B';
    return ratio ? `${p} / ${q}  (${letters} / ${other})` : `${p} − ${q}  (${letters} − ${other})`;
  };
  const rank = spec.method === 'mann_whitney' || spec.method === 'wilcoxon_signed_rank';
  const unpairedT = spec.method === 'student_t' || spec.method === 'welch_t';
  const ks = isKs(spec.method);
  const graphs = spec.graphs ?? {};
  const offered = graphsFor(spec.method);
  const setGraph = (k: GraphKey, on: boolean) => set((s) => ({ ...s, graphs: { ...(s.graphs ?? {}), [k]: on } }));
  const report: ReportOptions = spec.report ?? {};
  const setReport = (patch: Partial<ReportOptions>) => set((s) => ({ ...s, report: { ...(s.report ?? {}), ...patch } }));

  return (
    <div className="sc-ap-tab">
      <Question>Calculations</Question>
      <Group>
        <Radio
          name="ap-t-tail"
          value="one"
          current={oneTailed ? 'one' : 'two'}
          onChange={() => set({ tail: 'greater' })}
          disabled={ks}
          label="One-tailed P value"
          hint={ks ? 'The Kolmogorov-Smirnov test gives only a two-tailed P value.' : undefined}
          testId="ap-t-one-tailed"
        >
          {oneTailed && (
            <Field label="Predicted direction:">
              <Select<TailDirection>
                value={spec.tail}
                onChange={(v) => set({ tail: v })}
                width={320}
                testId="ap-t-direction"
                options={[
                  { value: 'greater', label: ratio ? `${nx} / ${ny} > 1 (${nx} larger)` : `${nx} − ${ny} > 0 (${nx} larger)` },
                  { value: 'less', label: ratio ? `${nx} / ${ny} < 1 (${nx} smaller)` : `${nx} − ${ny} < 0 (${nx} smaller)` },
                ]}
              />
            </Field>
          )}
        </Radio>
        <Radio
          name="ap-t-tail"
          value="two"
          current={oneTailed ? 'one' : 'two'}
          onChange={() => set({ tail: 'two_sided' })}
          label="Two-tailed P value (recommended)"
          testId="ap-t-two-tailed"
        />
      </Group>
      {!ks && (
        <Field label={ratio ? 'Report ratios as:' : 'Report differences as:'}>
          <Select<Diff>
            value={spec.diff ?? 'b_minus_a'}
            onChange={setDiff}
            width={320}
            testId="ap-t-diff"
            options={[
              { value: 'b_minus_a', label: diffLabel('b_minus_a') },
              { value: 'a_minus_b', label: diffLabel('a_minus_b') },
            ]}
          />
        </Field>
      )}
      <Field label="Confidence level (%):">
        <NumberInput
          value={level}
          min={50}
          max={99.99}
          step={1}
          width={80}
          testId="ap-t-conf"
          onChange={(v) => {
            if (v >= 50 && v < 100) set({ alpha: Math.round((1 - v / 100) * 1e6) / 1e6 });
          }}
        />
      </Field>
      <p className="sc-ap-text muted">P values below α = {Math.round((spec.alpha ?? 0.05) * 1e4) / 1e4} are flagged as statistically significant.</p>

      {spec.method === 'wilcoxon_signed_rank' && (
        <>
          <Question>Wilcoxon: rows where both values are identical</Question>
          <Group>
            <Radio
              name="ap-t-zero"
              value="wilcoxon"
              current={spec.zeroHandling ?? 'wilcoxon'}
              onChange={(v) => set({ zeroHandling: v })}
              label="Wilcoxon's original method: leave those rows out."
              testId="ap-t-zero-wilcoxon"
            />
            <Radio
              name="ap-t-zero"
              value="pratt"
              current={spec.zeroHandling ?? 'wilcoxon'}
              onChange={(v) => set({ zeroHandling: v })}
              label="Pratt method: include those rows when ranking."
              testId="ap-t-zero-pratt"
            />
          </Group>
        </>
      )}
      {rank && (
        <Check
          checked={spec.continuityCorrection ?? true}
          onChange={(v) => set({ continuityCorrection: v })}
          label="Use a continuity correction for the approximate (Gaussian) P value."
          hint="Applies only when the exact P value is not computed (larger samples or ties)."
          testId="ap-t-continuity"
        />
      )}

      <Question disabled={ks}>Graphing options</Question>
      <Group disabled={ks}>
        {paired && (
          <Check
            checked={Boolean(graphs.differences)}
            onChange={(v) => setGraph('differences', v)}
            label={ratio ? 'Graph ratios (paired).' : 'Graph differences (paired).'}
            hint={ratio ? 'Plotted as log10 ratios.' : undefined}
            testId="ap-t-graph-diff"
          />
        )}
        {rank && (
          <Check checked={Boolean(graphs.ranks)} onChange={(v) => setGraph('ranks', v)} label="Graph ranks (nonparametric)." testId="ap-t-graph-ranks" />
        )}
        {paired && (
          <Check
            checked={Boolean(graphs.correlation)}
            onChange={(v) => setGraph('correlation', v)}
            label="Graph correlation (paired)."
            testId="ap-t-graph-corr"
          />
        )}
        <Check
          checked={offered.includes('estimationPlot') && Boolean(graphs.estimationPlot)}
          onChange={(v) => setGraph('estimationPlot', v)}
          disabled={!offered.includes('estimationPlot')}
          label={ratio ? 'Graph CI of the ratio (estimation plot).' : 'Graph CI of difference between means (estimation plot).'}
          hint={!offered.includes('estimationPlot') ? 'For t tests only: nonparametric tests report no CI of a difference between means.' : undefined}
          testId="ap-t-graph-est"
        />
      </Group>
      {ks && <p className="sc-ap-hint">The Kolmogorov-Smirnov test produces no graphs.</p>}
      {!ks && <p className="sc-ap-hint">Graphs are drawn on the results sheet.</p>}

      <Question>Additional results</Question>
      <Group>
        <Check
          checked={Boolean(spec.descriptives)}
          onChange={(v) => set({ descriptives: v })}
          label="Descriptive statistics for each data set."
          testId="ap-t-descriptives"
        />
        {unpairedT && (
          <Check
            checked
            disabled
            onChange={() => undefined}
            label="F test to compare variances."
            hint="Computed with every unpaired t test."
          />
        )}
        {unpairedT && (
          <Check
            checked={spec.method === 'student_t' && Boolean(spec.compareAicc)}
            disabled={spec.method !== 'student_t'}
            onChange={(v) => set({ compareAicc: v })}
            label="Also compare models using AICc."
            hint={
              spec.method === 'student_t'
                ? 'One shared mean vs. two separate means, both with one SD.'
                : "The models share one SD, so this runs with the unpaired t test, not Welch's."
            }
            testId="ap-t-aicc"
          />
        )}
        {rank && (
          <Check
            checked
            disabled
            onChange={() => undefined}
            label={
              spec.method === 'mann_whitney'
                ? 'Compute the CI of the difference between medians.'
                : 'Compute the CI of the median of differences.'
            }
            hint="Always computed (Hodges-Lehmann estimate)."
          />
        )}
        {!ks && (
          <Check
            checked
            disabled
            onChange={() => undefined}
            label="Report effect size."
            hint={rank ? 'Always computed (rank-biserial correlation).' : "Always computed (Cohen's d and Hedges' g)."}
          />
        )}
      </Group>

      <Question>Output</Question>
      <Field label="Show this many significant digits (for everything except P values):">
        <input
          type="number"
          className="sc-input"
          style={{ width: 64 }}
          min={1}
          max={15}
          value={report.significantDigits ?? 4}
          data-testid="ap-t-digits"
          onChange={(e) => {
            const v = Math.round(Number(e.target.value));
            if (Number.isFinite(v) && v >= 1 && v <= 15) setReport({ significantDigits: v });
          }}
        />
      </Field>
      <Field label="P value style:">
        <Select
          value={report.pValueStyle ?? 'gp'}
          onChange={(v) => setReport({ pValueStyle: v })}
          testId="ap-t-pstyle"
          width={380}
          options={[
            { value: 'gp', label: 'GP: 0.1234 (ns), 0.0332 (*), 0.0021 (**), 0.0002 (***), <0.0001 (****)' },
            { value: 'apa', label: 'APA: .033 (*), .002 (**), <.001 (***)' },
            { value: 'nejm', label: 'NEJM: 0.03 (*), 0.002 (**), <0.001 (***)' },
            { value: 'decimal', label: 'Decimal: 0.0332 with N digits' },
          ]}
        />
      </Field>
      {report.pValueStyle === 'decimal' && (
        <Field label="N =">
          <input
            type="number"
            className="sc-input"
            style={{ width: 64 }}
            min={1}
            max={15}
            value={report.pValueDigits ?? 4}
            data-testid="ap-t-pdigits"
            onChange={(e) => {
              const v = Math.round(Number(e.target.value));
              if (Number.isFinite(v) && v >= 1 && v <= 15) setReport({ pValueDigits: v });
            }}
          />
        </Field>
      )}
      {!columnTable(ctx) && <Note tone="warn">t tests run on a Column data table.</Note>}
    </div>
  );
}

const TEST_NAME: Record<Method, string> = {
  student_t: 'Unpaired t test',
  welch_t: "Welch's t test",
  paired_t: 'Paired t test',
  ratio_paired_t: 'Ratio paired t test',
  mann_whitney: 'Mann-Whitney test',
  wilcoxon_signed_rank: 'Wilcoxon test',
  kolmogorov_smirnov: 'Kolmogorov-Smirnov test',
};

function testLine(d: Draft): string {
  switch (d.method) {
    case 'student_t':
      return 'Unpaired t test (assumes both populations have the same SD)';
    case 'welch_t':
      return "Unpaired t test with Welch's correction (does not assume equal SDs)";
    case 'paired_t':
      return 'Paired t test on the differences between paired values';
    case 'ratio_paired_t':
      return 'Ratio paired t test on the logarithms of the ratios of paired values (reports the geometric mean ratio)';
    case 'mann_whitney':
      return 'Mann-Whitney test (compares ranks), with the Hodges-Lehmann estimate of the difference';
    case 'wilcoxon_signed_rank':
      return 'Wilcoxon matched-pairs signed rank test, with the Hodges-Lehmann estimate of the median difference';
    case 'kolmogorov_smirnov':
      return 'Kolmogorov-Smirnov test (compares cumulative distributions; reports D and the P value)';
  }
}

const GRAPH_TEXT: Record<GraphKey, (m: Method) => string> = {
  estimationPlot: (m) => (m === 'ratio_paired_t' ? 'estimation plot (geometric mean ratio with its CI)' : 'estimation plot (difference with its CI)'),
  differences: (m) => (m === 'ratio_paired_t' ? 'log10 ratios of the pairs' : 'differences of the pairs'),
  ranks: (m) => (m === 'mann_whitney' ? 'ranks of the values' : 'signed ranks of the differences'),
  correlation: () => 'correlation of the pairs',
};

/** Spec fields from the Options and Residuals tabs that apply to this test (only those turned on). */
function extrasFor(d: Draft): Partial<TwoSampleTestSpec> {
  const out: Partial<TwoSampleTestSpec> = {};
  const offered = graphsFor(d.method);
  const graphs = Object.fromEntries(offered.filter((k) => d.graphs?.[k]).map((k) => [k, true]));
  if (Object.keys(graphs).length) out.graphs = graphs;
  if (d.descriptives) out.descriptives = true;
  if (d.method === 'student_t' && d.compareAicc) out.compareAicc = true;
  if (!isKs(d.method) && d.residuals && Object.values(d.residuals).some(Boolean)) out.residuals = d.residuals;
  if (d.report && (d.report.significantDigits !== undefined || d.report.pValueStyle !== undefined || d.report.pValueDigits !== undefined)) {
    out.report = {
      ...(d.report.significantDigits !== undefined ? { significantDigits: d.report.significantDigits } : {}),
      ...(d.report.pValueStyle !== undefined ? { pValueStyle: d.report.pValueStyle } : {}),
      ...(d.report.pValueStyle === 'decimal' && d.report.pValueDigits !== undefined ? { pValueDigits: d.report.pValueDigits } : {}),
    };
  }
  return out;
}

export const tTestsForm: ParamsFormDef<Draft> = {
  title: 'Two groups',
  tabs: [
    { id: 'design', label: 'Design' },
    { id: 'residuals', label: 'Model checks' },
    { id: 'options', label: 'Options' },
  ],
  defaults: (ctx) => {
    const two = ctx.chosen.length === 2;
    const matched = columnTable(ctx)?.matchedRows === true;
    return {
      kind: 'two_sample_test',
      method: matched ? 'paired_t' : 'student_t',
      alpha: 0.05,
      tail: 'two_sided',
      diff: 'b_minus_a',
      continuityCorrection: true,
      zeroHandling: 'wilcoxon',
      ...(two ? { dataSetA: ctx.chosen[0]!.id, dataSetB: ctx.chosen[1]!.id } : {}),
    };
  },
  fromSpec: (spec, ctx) => {
    const base = tTestsForm.defaults(ctx);
    if (spec.kind !== 'two_sample_test') return base;
    // Without stored ids the engine compares the table's first two data sets.
    const g1 = spec.groupAId ?? ctx.dataSets[0]?.id;
    const g2 = spec.groupBId ?? ctx.dataSets.find((d) => d.id !== g1)?.id;
    const [x, y] = engineReportsBMinusA(spec.method) ? [g2, g1] : [g1, g2];
    const order = (id: string | undefined) => ctx.dataSets.findIndex((d) => d.id === id);
    const xFirst = order(x) <= order(y);
    const draft: Draft = {
      ...base,
      method: spec.method,
      alpha: spec.alpha ?? 0.05,
      tail: spec.tail ?? 'two_sided',
      continuityCorrection: spec.continuityCorrection ?? true,
      zeroHandling: spec.zeroHandling ?? 'wilcoxon',
      dataSetA: xFirst ? x : y,
      dataSetB: xFirst ? y : x,
      diff: xFirst ? 'a_minus_b' : 'b_minus_a',
      ...(spec.descriptives ? { descriptives: true } : {}),
      ...(spec.compareAicc ? { compareAicc: true } : {}),
      ...(spec.graphs ? { graphs: spec.graphs } : {}),
      ...(spec.residuals ? { residuals: spec.residuals } : {}),
      ...(spec.report ? { report: spec.report } : {}),
    };
    return draft;
  },
  Body,
  summary: (d, ctx) => {
    if (!d.dataSetA || !d.dataSetB) return [testLine(d), 'Choose exactly two data sets to compare'];
    const [x, y] = minuendFirst(d);
    const nx = nameOf(ctx, x);
    const ny = nameOf(ctx, y);
    const ratio = d.method === 'ratio_paired_t';
    const rank = d.method === 'mann_whitney' || d.method === 'wilcoxon_signed_rank';
    const level = Math.round((1 - (d.alpha ?? 0.05)) * 10000) / 100;
    const lines = [testLine(d)];
    const ks = isKs(d.method);
    if (ks) {
      lines.push(`${nx} vs. ${ny}: the largest difference between the two cumulative distributions (D)`);
    } else {
      lines.push(
        ratio
          ? `Ratios reported as ${nx} / ${ny}, with the ${level}% confidence interval`
          : `Differences reported as ${nx} − ${ny}${rank ? ' (Hodges-Lehmann)' : ''}, with the ${level}% confidence interval`,
      );
    }
    const tail = ks ? 'two_sided' : (d.tail ?? 'two_sided');
    lines.push(
      tail === 'two_sided'
        ? `Two-tailed P value; significant when P < ${d.alpha ?? 0.05}`
        : `One-tailed P value, predicting ${nx} ${tail === 'greater' ? 'larger' : 'smaller'} than ${ny}; significant when P < ${d.alpha ?? 0.05}`,
    );
    if (d.method === 'wilcoxon_signed_rank')
      lines.push(
        (d.zeroHandling ?? 'wilcoxon') === 'pratt'
          ? 'Rows where both values are identical are included in the ranking (Pratt)'
          : "Rows where both values are identical are left out (Wilcoxon's method)",
      );
    if (rank) lines.push(`Exact P value for small samples without ties; otherwise Gaussian approximation${(d.continuityCorrection ?? true) ? ' with continuity correction' : ''}`);
    if (ks)
      lines.push('Exact P value when there are fewer than 60,000 ways to split the values into the two groups; otherwise the approximation of Press et al.');
    if (d.method === 'student_t' || d.method === 'welch_t') lines.push('F test to compare variances');
    if (d.method === 'paired_t') lines.push('Effectiveness of the pairing: Pearson correlation of the pairs, one-tailed P value');
    if (d.method === 'wilcoxon_signed_rank') lines.push('Effectiveness of the pairing: Spearman correlation of the pairs, one-tailed P value');
    if (!ks) lines.push(rank ? 'Effect size: rank-biserial correlation' : "Effect size: Cohen's d and Hedges' g");
    const ex = extrasFor(d);
    if (ex.descriptives) lines.push('Descriptive statistics for each data set');
    if (ex.compareAicc) lines.push('Models compared by AICc: one mean for both data sets vs. a separate mean for each');
    if (ex.graphs) lines.push(`Graphs on the results sheet: ${graphsFor(d.method).filter((k) => ex.graphs![k]).map((k) => GRAPH_TEXT[k](d.method)).join(', ')}`);
    if (ex.residuals) {
      lines.push(residualDefinition(d.method));
      const r = ex.residuals;
      const g = [r.residualPlot && 'residual plot', r.homoscedasticityPlot && 'homoscedasticity plot', r.qqPlot && 'QQ plot'].filter(Boolean);
      if (g.length) lines.push(`Residual graphs: ${g.join(', ')}`);
      if (r.normalityTests) lines.push("Normality tests of the residuals (D'Agostino-Pearson, Anderson-Darling, Shapiro-Wilk)");
    }
    if (ex.report) {
      const style = { gp: 'GP', apa: 'APA', nejm: 'NEJM', decimal: `decimal (${ex.report.pValueDigits ?? 4} digits)` }[ex.report.pValueStyle ?? 'gp'];
      lines.push(`${ex.report.significantDigits ?? 4} significant digits; P values in ${style} style`);
    }
    return lines;
  },
  validate: (d, ctx) => {
    if (ctx.table.kind !== 'column') return 't tests need a Column data table.';
    if (!d.dataSetA || !d.dataSetB || d.dataSetA === d.dataSetB) {
      return `A t test compares exactly two data sets; you chose ${ctx.chosen.length}. Go back to Analyze Data and tick two.`;
    }
    const a = values(ctx, d.dataSetA);
    const b = values(ctx, d.dataSetB);
    if (isPaired(d.method)) {
      const n = Math.max(a.length, b.length);
      let pairs = 0;
      for (let r = 0; r < n; r++) {
        const va = a[r] ?? null;
        const vb = b[r] ?? null;
        if (va === null || vb === null) continue;
        if (d.method === 'ratio_paired_t' && !(va > 0 && vb > 0)) continue;
        pairs++;
      }
      if (pairs < 2)
        return d.method === 'ratio_paired_t'
          ? 'The ratio paired t test needs at least two rows where both values are positive.'
          : 'A paired test needs at least two rows with a value in both data sets.';
      return null;
    }
    const need = d.method === 'mann_whitney' || d.method === 'kolmogorov_smirnov' ? 1 : 2;
    const na = a.filter((v) => v !== null).length;
    const nb = b.filter((v) => v !== null).length;
    if (na < need || nb < need)
      return need === 1 ? 'Each data set needs at least one value.' : 'Each data set needs at least two values for a t test.';
    return null;
  },
  name: (d, ctx) => `${TEST_NAME[d.method]} of ${ctx.table.name}`,
  finalize: (d): AnalysisSpec => {
    const [x, y] = minuendFirst(d);
    const [groupAId, groupBId] = engineReportsBMinusA(d.method) ? [y, x] : [x, y];
    const rank = d.method === 'mann_whitney' || d.method === 'wilcoxon_signed_rank';
    const out: TwoSampleTestSpec = {
      kind: 'two_sample_test',
      method: d.method,
      alpha: d.alpha ?? 0.05,
      tail: isKs(d.method) ? 'two_sided' : (d.tail ?? 'two_sided'),
      ...(groupAId ? { groupAId } : {}),
      ...(groupBId ? { groupBId } : {}),
      ...(rank ? { continuityCorrection: d.continuityCorrection ?? true } : {}),
      ...(d.method === 'wilcoxon_signed_rank' ? { zeroHandling: d.zeroHandling ?? 'wilcoxon' } : {}),
      ...extrasFor(d),
    };
    return out;
  },
};
