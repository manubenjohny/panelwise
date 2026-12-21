import type { AnalysisSpec, OneSampleTestSpec, TailDirection } from '@sigcurve/stat-core';
import type { ParamsFormDef, ParamsFormProps } from '../types';
import { ReportOptionsSection } from '../sharedTabs';
import { Check, Field, Group, NumberInput, Question, Radio } from '../widgets';
import {
  SubcolumnsSection,
  analyzedDataSets,
  chosenColumnIds,
  columnTableProblem,
  dataSetPhrase,
  effectiveSubcolumns,
  pctText,
  subcolumnSummary,
} from './descriptive';

/* Parameters: One Sample t and Wilcoxon Test — Design and Options tabs. */

type Draft = OneSampleTestSpec;
type TestChoice = OneSampleTestSpec['method'];

const alphaOf = (d: Draft) => d.alpha ?? 0.05;
const tailOf = (d: Draft): TailDirection => d.tail ?? 'two_sided';
const isWilcoxon = (d: Draft) => d.method === 'wilcoxon_signed_rank';
const isRatio = (d: Draft) => d.method === 'one_sample_ratio_t';
const estimateOf = (d: Draft) => (isWilcoxon(d) ? 'median' : isRatio(d) ? 'geometric mean' : 'mean');
const testName = (d: Draft) =>
  isWilcoxon(d) ? 'Wilcoxon signed rank test' : isRatio(d) ? 'One sample ratio t test' : 'One sample t test';
const fmt = (v: number) => String(Number(v.toPrecision(6)));
const PSTYLE = { gp: 'GP', apa: 'APA', nejm: 'NEJM', decimal: 'decimal' } as const;

function Body({ tab, spec, set, ctx }: ParamsFormProps<Draft>) {
  const wilcoxon = isWilcoxon(spec);
  const estimate = estimateOf(spec);

  if (tab === 'design') {
    return (
      <div className="sc-ap-tab">
        <Question>Choose test</Question>
        <Group>
          <Radio<TestChoice>
            name="ap-1s-test"
            value="one_sample_t"
            current={spec.method}
            onChange={() => set({ method: 'one_sample_t' })}
            label="One sample t test. Compare the mean with a hypothetical value."
            hint="Assumes the values are sampled from a Gaussian distribution."
            testId="ap-1s-t"
          />
          <Radio<TestChoice>
            name="ap-1s-test"
            value="one_sample_ratio_t"
            current={spec.method}
            onChange={() => set({ method: 'one_sample_ratio_t' })}
            label="One sample ratio t test. Compare the geometric mean with a hypothetical value."
            hint="Assumes a lognormal distribution: runs a one sample t test on the logarithms of the values. All values, and the hypothetical value, must be positive."

            testId="ap-1s-ratio"
          />
          <Radio<TestChoice>
            name="ap-1s-test"
            value="wilcoxon_signed_rank"
            current={spec.method}
            onChange={() => set({ method: 'wilcoxon_signed_rank' })}
            label="Wilcoxon signed rank test. Compare the median with a hypothetical value."
            hint="Nonparametric: does not assume a Gaussian distribution. (Not the same as the Wilcoxon matched-pairs test.)"
            testId="ap-1s-wilcoxon"
          />
        </Group>

        <Question>Hypothetical value</Question>
        <Field label={`Compare the ${estimate} of each data set with:`}>
          <NumberInput
            value={spec.hypotheticalMean}
            onChange={(v) => set({ hypotheticalMean: v })}
            step={1}
            width={110}
            testId="ap-1s-hyp"
          />
        </Field>
        <p className="sc-ap-text muted">Often 0, 100 (when values are percentages) or 1.0 (when values are ratios).</p>

        <Question disabled={!wilcoxon}>Wilcoxon test: values that exactly equal the hypothetical value</Question>
        <Group disabled={!wilcoxon}>
          <Radio<'wilcoxon' | 'pratt'>
            name="ap-1s-zeros"
            value="wilcoxon"
            current={wilcoxon ? (spec.zeroHandling ?? 'wilcoxon') : undefined}
            onChange={(v) => set({ zeroHandling: v })}
            label="Wilcoxon's original method: ignore those values."
            hint="They are dropped before the remaining values are ranked."
            testId="ap-1s-zero-wilcoxon"
          />
          <Radio<'wilcoxon' | 'pratt'>
            name="ap-1s-zeros"
            value="pratt"
            current={wilcoxon ? (spec.zeroHandling ?? 'wilcoxon') : undefined}
            onChange={(v) => set({ zeroHandling: v })}
            label="Pratt's method: include those values when ranking."
            hint="Accounts for the tied values, so the P value can differ from Wilcoxon's method."
            testId="ap-1s-zero-pratt"
          />
          <Check
            checked={wilcoxon && spec.continuityCorrection !== false}
            onChange={(v) => set({ continuityCorrection: v })}
            label="Apply a continuity correction to the normal approximation."
            hint="Panelwise computes an exact P value when there are 20 or fewer values, none tied and none equal to the hypothetical value (Wilcoxon's method only). Otherwise it uses the normal approximation."
            testId="ap-1s-cc"
          />
        </Group>
      </div>
    );
  }

  const tail = tailOf(spec);
  const alpha = alphaOf(spec);
  const hyp = fmt(spec.hypotheticalMean);
  return (
    <div className="sc-ap-tab">
      <Question>Calculations</Question>
      <div className="sc-ap-text">P value:</div>
      <Group>
        <Radio<'one' | 'two'>
          name="ap-1s-tail"
          value="one"
          current={tail === 'two_sided' ? 'two' : 'one'}
          onChange={() => set((s) => ({ ...s, tail: tailOf(s) === 'two_sided' ? 'greater' : tailOf(s) }))}
          label="One-tailed"
          hint="Only when you predicted the direction of the difference before collecting the data."
          testId="ap-1s-one-tailed"
        >
          <Radio<TailDirection>
            name="ap-1s-direction"
            value="greater"
            current={tail === 'two_sided' ? undefined : tail}
            onChange={(v) => set({ tail: v })}
            disabled={tail === 'two_sided'}
            label={`Predicted: the ${estimate} is greater than ${hyp}`}
            testId="ap-1s-greater"
          />
          <Radio<TailDirection>
            name="ap-1s-direction"
            value="less"
            current={tail === 'two_sided' ? undefined : tail}
            onChange={(v) => set({ tail: v })}
            disabled={tail === 'two_sided'}
            label={`Predicted: the ${estimate} is less than ${hyp}`}
            testId="ap-1s-less"
          />
        </Radio>
        <Radio<'one' | 'two'>
          name="ap-1s-tail"
          value="two"
          current={tail === 'two_sided' ? 'two' : 'one'}
          onChange={() => set({ tail: 'two_sided' })}
          label="Two-tailed (recommended)"
          testId="ap-1s-two-tailed"
        />
      </Group>
      <Field label="Confidence level:">
        <NumberInput
          value={Number(pctText(1 - alpha))}
          onChange={(v) => set({ alpha: Number((1 - v / 100).toFixed(6)) })}
          min={1}
          max={99.99}
          step={1}
          width={70}
          testId="ap-1s-cilevel"
        />
        <span>%</span>
      </Field>
      <Field label="Definition of statistical significance: P <">
        <NumberInput value={alpha} onChange={(v) => set({ alpha: v })} min={0.0001} max={0.5} step={0.01} width={80} testId="ap-1s-alpha" />
      </Field>
      <p className="sc-ap-text muted">
        Panelwise ties these together: the confidence level is 100 × (1 − alpha). With a one-tailed P value the
        confidence interval is one-sided.
      </p>

      <SubcolumnsSection table={ctx.table} what="the test" value={spec.subcolumns} onChange={(v) => set({ subcolumns: v })} />

      <ReportOptionsSection
        report={spec.report}
        setReport={(r) => set({ report: r })}
        meansLabel="Descriptive statistics for each data set."
        goodnessOfFit={false}
      />
    </div>
  );
}

export const oneSampleForm: ParamsFormDef<Draft> = {
  title: 'Each group vs. a reference value',
  tabs: [
    { id: 'design', label: 'Design' },
    { id: 'options', label: 'Options' },
  ],
  defaults: () => ({
    kind: 'one_sample_test',
    method: 'one_sample_t',
    hypotheticalMean: 0,
    alpha: 0.05,
    tail: 'two_sided',
    zeroHandling: 'wilcoxon',
    continuityCorrection: true,
  }),
  fromSpec: (spec, ctx) =>
    spec.kind === 'one_sample_test' ? { ...oneSampleForm.defaults(ctx), ...spec } : oneSampleForm.defaults(ctx),
  Body,
  summary: (d, ctx) => {
    const sets = dataSetPhrase(analyzedDataSets(ctx, d.columnIds));
    const wilcoxon = isWilcoxon(d);
    const estimate = estimateOf(d);
    const hyp = fmt(d.hypotheticalMean);
    const tail = tailOf(d);
    const question =
      tail === 'two_sided' ? `different from ${hyp}` : tail === 'greater' ? `greater than ${hyp}` : `less than ${hyp}`;
    const ci = pctText(1 - alphaOf(d));
    const lines = [`${testName(d)} of ${sets}: is the ${estimate} ${question}?`];
    lines.push(
      `${tail === 'two_sided' ? 'Two-tailed' : 'One-tailed'} P value; significant when P < ${alphaOf(d)}`,
    );
    if (wilcoxon) {
      lines.push(
        d.zeroHandling === 'pratt'
          ? `Values equal to ${hyp} are included when ranking (Pratt's method)`
          : `Values equal to ${hyp} are ignored (Wilcoxon's original method)`,
      );
      const approx = `normal approximation${d.continuityCorrection === false ? '' : ' with continuity correction'}`;
      lines.push(
        d.zeroHandling === 'pratt'
          ? `P value from the ${approx}`
          : `Exact P value with 20 or fewer values and no ties or values equal to ${hyp}; otherwise the ${approx}`,
      );
      lines.push(`Hodges-Lehmann estimate of the median with its ${ci}% confidence interval${tail === 'two_sided' ? '' : ' (one-sided)'}`);
    } else if (isRatio(d)) {
      lines.push('t test on the natural logarithms of the values against ln of the hypothetical value (df = n − 1)');
      lines.push(
        `Geometric mean and the ratio geometric mean / ${hyp}, each with its ${ci}% confidence interval${tail === 'two_sided' ? '' : ' (one-sided)'}`,
      );
      lines.push('Data sets with a value of zero or less are not tested');
    } else {
      lines.push(`Discrepancy (mean − ${hyp}) with its ${ci}% confidence interval${tail === 'two_sided' ? '' : ' (one-sided)'}`);
    }
    const r = d.report ?? {};
    const extras: string[] = [];
    if (r.showMeans) extras.push('descriptive statistics for each data set');
    if (r.reportEffectSizes) {
      extras.push(wilcoxon ? 'effect size (rank-biserial r)' : "effect sizes (R squared, Cohen's d" + (isRatio(d) ? ' of the logarithms)' : " and Hedges' g)"));
    }
    if (r.narrative) extras.push('a narrative summary');
    if (extras.length) lines.push(`Also report ${extras.join(', ')}`);
    lines.push(`Numbers to ${r.significantDigits ?? 4} significant digits; P values in ${PSTYLE[r.pValueStyle ?? 'gp']} style`);
    const sub = subcolumnSummary(ctx.table, d.subcolumns);
    if (sub) lines.push(sub);
    return lines;
  },
  validate: (d, ctx) => {
    const problem = columnTableProblem(ctx, 'A one sample test', d.columnIds);
    if (problem) return problem;
    if (!Number.isFinite(d.hypotheticalMean)) return 'Enter the hypothetical value.';
    if (isRatio(d) && !(d.hypotheticalMean > 0)) return 'The ratio t test needs a hypothetical value greater than 0.';
    const alpha = alphaOf(d);
    if (!(alpha > 0 && alpha < 1)) return 'Alpha must be between 0 and 1 (confidence level between 0% and 100%).';
    return null;
  },
  name: (d, ctx) => `${testName(d)} of ${ctx.table.name}`,
  finalize: (d, ctx): AnalysisSpec => {
    const columnIds = chosenColumnIds(ctx, d.columnIds);
    const subcolumns = effectiveSubcolumns(ctx.table, d.subcolumns);
    const out: OneSampleTestSpec = {
      kind: 'one_sample_test',
      method: d.method,
      hypotheticalMean: d.hypotheticalMean,
      alpha: alphaOf(d),
      tail: tailOf(d),
      ...(isWilcoxon(d) ? { zeroHandling: d.zeroHandling ?? 'wilcoxon', continuityCorrection: d.continuityCorrection !== false } : {}),
      ...(columnIds ? { columnIds } : {}),
      ...(subcolumns !== 'pool' ? { subcolumns } : {}),
      ...(d.report && Object.keys(d.report).length > 0 ? { report: d.report } : {}),
    };
    return out;
  },
};
