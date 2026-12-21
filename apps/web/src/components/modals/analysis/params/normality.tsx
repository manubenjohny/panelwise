import type { AnalysisSpec, AssumptionTestKind, AssumptionsAnalysisSpec } from '@sigcurve/stat-core';
import type { ParamsFormDef, ParamsFormProps } from '../types';
import { Check, Field, Group, NumberInput, Question } from '../widgets';
import {
  SubcolumnsSection,
  analyzedDataSets,
  chosenColumnIds,
  columnTableProblem,
  dataSetPhrase,
  effectiveSubcolumns,
  subcolumnSummary,
} from './descriptive';

/* Parameters: Normality and Lognormality Tests — which distribution(s), which methods, alpha,
 * subcolumns and graphing, as on Prism's page. */

type Draft = AssumptionsAnalysisSpec;
type Distribution = 'normal' | 'lognormal';

const METHODS: Array<{ kind: AssumptionTestKind; label: string; hint: string; summary: string }> = [
  {
    kind: 'dagostino_pearson',
    label: "D'Agostino-Pearson omnibus normality test (recommended)",
    hint: 'Combines skewness and kurtosis. Needs at least 8 values.',
    summary: "D'Agostino-Pearson omnibus K2 (n ≥ 8)",
  },
  { kind: 'anderson_darling', label: 'Anderson-Darling test', hint: 'Needs at least 3 values.', summary: 'Anderson-Darling A2* (n ≥ 3)' },
  { kind: 'shapiro_wilk', label: 'Shapiro-Wilk normality test', hint: 'Needs 3 to 5000 values.', summary: 'Shapiro-Wilk W (n from 3 to 5000)' },
  {
    kind: 'kolmogorov_smirnov',
    label: 'Kolmogorov-Smirnov normality test, with the Dallal-Wilkinson-Lilliefors P value',
    hint: 'Needs at least 5 values. A P value above 0.10 is reported only as "> 0.10". Not recommended: the other tests are more powerful.',
    summary: 'Kolmogorov-Smirnov distance with the Dallal-Wilkinson-Lilliefors P value (n ≥ 5; P above 0.10 reported as > 0.10)',
  },
];

const VARIANCE: Array<{ kind: AssumptionTestKind; label: string; summary: string }> = [
  { kind: 'brown_forsythe', label: 'Brown-Forsythe test (deviations from the medians)', summary: 'Brown-Forsythe' },
  { kind: 'levene', label: "Levene's test (deviations from the means)", summary: 'Levene' },
  { kind: 'bartlett', label: "Bartlett's test", summary: 'Bartlett' },
];

const METHOD_KINDS = METHODS.map((m) => m.kind);
const ALL_TESTS: AssumptionTestKind[] = [...METHOD_KINDS, 'lognormality', ...VARIANCE.map((v) => v.kind)];
/** What the engine runs for a spec saved without a `tests` list (every test but Kolmogorov-Smirnov). */
const LEGACY_TESTS = ALL_TESTS.filter((k) => k !== 'kolmogorov_smirnov');
const DEFAULT_TESTS: AssumptionTestKind[] = ['dagostino_pearson', 'anderson_darling', 'shapiro_wilk'];

const isMethod = (k: AssumptionTestKind) => METHOD_KINDS.includes(k);
const isVariance = (k: AssumptionTestKind) => VARIANCE.some((v) => v.kind === k);

/** Tests as the engine reads them. */
function testsOf(d: Draft): AssumptionTestKind[] {
  return d.tests ?? LEGACY_TESTS;
}

/** The distributions ticked (a spec saved without them tests the normal distribution when it has a method). */
function distributionsOf(d: Draft): Distribution[] {
  return d.distributions ?? (testsOf(d).some(isMethod) ? ['normal'] : []);
}

/** The tests that will run: the methods only while a distribution is ticked. */
function effectiveTests(d: Draft): AssumptionTestKind[] {
  const anyDist = distributionsOf(d).length > 0;
  const on = new Set(testsOf(d).filter((k) => anyDist || !isMethod(k)));
  return ALL_TESTS.filter((k) => on.has(k));
}

function Body({ spec, set, ctx }: ParamsFormProps<Draft>) {
  const tests = new Set(testsOf(spec));
  const dists = distributionsOf(spec);
  const anyDist = dists.length > 0;
  const toggle = (kind: AssumptionTestKind, on: boolean) =>
    set((s) => {
      const cur = new Set(testsOf(s));
      if (on) cur.add(kind);
      else cur.delete(kind);
      return { ...s, tests: ALL_TESTS.filter((k) => cur.has(k)) };
    });
  const setDist = (dist: Distribution, on: boolean) =>
    set((s) => {
      const cur = new Set(distributionsOf(s));
      if (on) cur.add(dist);
      else cur.delete(dist);
      const cur2 = testsOf(s);
      // Ticking a distribution with no method remembered starts from the recommended test.
      const tests = on && !cur2.some(isMethod) ? ALL_TESTS.filter((k) => k === 'dagostino_pearson' || cur2.includes(k)) : [...cur2];
      return { ...s, distributions: (['normal', 'lognormal'] as const).filter((x) => cur.has(x)), tests };
    });
  return (
    <div className="sc-ap-tab">
      <Question>Which distribution(s) to test?</Question>
      <div className="sc-ap-group">
        <Check
          checked={dists.includes('normal')}
          onChange={(v) => setDist('normal', v)}
          label="Normal (Gaussian) distribution"
          testId="ap-norm-normal"
        />
        <Check
          checked={dists.includes('lognormal')}
          onChange={(v) => setDist('lognormal', v)}
          label="Lognormal distribution"
          hint="Runs the chosen tests on the logarithms of the values. Not possible when a data set has a zero or negative value."
          testId="ap-norm-lognormal"
        />
        <Check
          checked={tests.has('lognormality')}
          onChange={(v) => toggle('lognormality', v)}
          label="Compute the relative likelihood of sampling from a Gaussian vs. a lognormal distribution"
          hint="Fits both distributions by maximum likelihood and compares them with AICc. Needs at least 4 values, all positive."
          testId="ap-norm-likelihood"
        />
      </div>

      <Question disabled={!anyDist}>Methods to test distribution</Question>
      <Group disabled={!anyDist}>
        {METHODS.map((m) => (
          <Check
            key={m.kind}
            checked={tests.has(m.kind)}
            onChange={(v) => toggle(m.kind, v)}
            label={m.label}
            hint={m.hint}
            testId={`ap-norm-${m.kind === 'kolmogorov_smirnov' ? 'ks' : m.kind}`}
          />
        ))}
      </Group>

      <Question>Calculations</Question>
      <Field label="Alpha (a data set fails a normality test when P < alpha):">
        <NumberInput
          value={spec.alpha ?? 0.05}
          onChange={(v) => set({ alpha: v })}
          min={0.0001}
          max={0.5}
          step={0.01}
          width={80}
          testId="ap-norm-alpha"
        />
      </Field>

      <SubcolumnsSection table={ctx.table} what="the tests" value={spec.subcolumns} onChange={(v) => set({ subcolumns: v })} />

      <Question>Graphing options</Question>
      <Check
        checked={!!spec.qqPlot}
        onChange={(v) => set({ qqPlot: v })}
        label="Create a QQ plot"
        hint="Plots each value against the value predicted from a Gaussian distribution with the same mean and SD."
        testId="ap-norm-qq"
      />

      <Question>Also compare the variances of the data sets</Question>
      <p className="sc-ap-text muted">
        Also reported with one-way ANOVA. Needs two or more data sets.
      </p>
      <div className="sc-ap-group">
        {VARIANCE.map((v) => (
          <Check
            key={v.kind}
            checked={tests.has(v.kind)}
            onChange={(on) => toggle(v.kind, on)}
            label={v.label}
            testId={`ap-norm-${v.kind}`}
          />
        ))}
      </div>
    </div>
  );
}

export const normalityForm: ParamsFormDef<Draft> = {
  title: 'Normality tests',
  tabs: [{ id: 'main', label: 'Normality tests' }],
  defaults: () => ({ kind: 'assumptions', alpha: 0.05, tests: [...DEFAULT_TESTS], distributions: ['normal'] }),
  fromSpec: (spec, ctx) => {
    if (spec.kind !== 'assumptions') return normalityForm.defaults(ctx);
    return { ...spec, alpha: spec.alpha ?? 0.05, tests: testsOf(spec), distributions: distributionsOf(spec) };
  },
  Body,
  summary: (d, ctx) => {
    const tests = effectiveTests(d);
    const dists = distributionsOf(d);
    const sets = analyzedDataSets(ctx, d.columnIds);
    const lines: string[] = [];
    const methods = METHODS.filter((m) => tests.includes(m.kind)).map((m) => m.summary);
    if (methods.length) {
      const what = dists.length === 2 ? 'a normal (Gaussian) and a lognormal distribution' : dists[0] === 'lognormal' ? 'a lognormal distribution' : 'a normal (Gaussian) distribution';
      lines.push(`Test ${dataSetPhrase(sets)} for ${what}: ${methods.join(', ')}`);
      if (dists.includes('lognormal')) {
        lines.push('Lognormality: the same tests run on the natural logarithms of the values (not run when a value is zero or negative)');
      }
      lines.push(`A data set passes a test when P ≥ alpha (${d.alpha ?? 0.05})`);
    }
    if (tests.includes('lognormality')) {
      lines.push(
        `${methods.length ? 'Also compute' : `For ${dataSetPhrase(sets)}, compute`} the relative likelihood of a Gaussian vs. a lognormal distribution (maximum-likelihood fits compared by AICc; needs n ≥ 4, all values positive)`,
      );
    }
    const variance = VARIANCE.filter((v) => tests.includes(v.kind)).map((v) => v.summary);
    if (variance.length) {
      lines.push(
        `Equal variances across the data sets: ${variance.join(', ')} test${variance.length > 1 ? 's' : ''}${sets.length < 2 ? ' (skipped: needs two or more data sets)' : ''}`,
      );
    }
    if (d.qqPlot) lines.push('QQ plot of each data set: actual values vs. values predicted from a Gaussian distribution');
    const sub = subcolumnSummary(ctx.table, d.subcolumns);
    if (sub) lines.push(sub);
    return lines;
  },
  validate: (d, ctx) => {
    const problem = columnTableProblem(ctx, 'Normality tests', d.columnIds);
    if (problem) return problem;
    const dists = distributionsOf(d);
    if (dists.length > 0 && !testsOf(d).some(isMethod)) {
      return `Choose at least one method to test for a ${dists.includes('normal') ? 'normal' : 'lognormal'} distribution.`;
    }
    const tests = effectiveTests(d);
    if (tests.length === 0) return 'Choose a distribution to test.';
    if (tests.every(isVariance) && analyzedDataSets(ctx, d.columnIds).length < 2)
      return 'Comparing variances needs two or more data sets.';
    const alpha = d.alpha ?? 0.05;
    if (!(alpha > 0 && alpha < 1)) return 'Alpha must be between 0 and 1.';
    return null;
  },
  name: (_d, ctx) => `Normality tests of ${ctx.table.name}`,
  finalize: (d, ctx): AnalysisSpec => {
    const columnIds = chosenColumnIds(ctx, d.columnIds);
    const tests = effectiveTests(d);
    const dists = distributionsOf(d);
    const subcolumns = effectiveSubcolumns(ctx.table, d.subcolumns);
    const out: AssumptionsAnalysisSpec = {
      kind: 'assumptions',
      alpha: d.alpha ?? 0.05,
      tests,
      ...(tests.some(isMethod) && dists.includes('lognormal') ? { distributions: dists } : {}),
      ...(d.qqPlot ? { qqPlot: true } : {}),
      ...(columnIds ? { columnIds } : {}),
      ...(subcolumns !== 'pool' ? { subcolumns } : {}),
    };
    return out;
  },
};
