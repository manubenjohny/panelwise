import { getEffectiveCellValue, type AnalysisSpec, type NestedModelSpec, type NestedTable, type PostHocSpec } from '@sigcurve/stat-core';
import type { ParamsContext, ParamsFormDef, ParamsFormProps, ParamsTab } from '../types';
import { MultipleComparisonOptions, ResidualsTab } from '../sharedTabs';
import { Check, DataArrangement, Field, Group, Note, Question, Radio, Select } from '../widgets';
import { ColumnComparisonsTab, cleanPostHoc, compareOf, comparisonSummary } from './oneWayAnova';

/* Parameters: Nested t test / Nested one-way ANOVA. Both fit the same REML mixed-effects model
 * (group = fixed effect, subject = random effect); the catalog opens this form with
 * preset { method: 'nested_t' } or { method: 'nested_one_way_anova' }. */

type Draft = NestedModelSpec;
type DfMethod = NonNullable<NestedModelSpec['dfMethod']>;
type ZeroVariance = NonNullable<NestedModelSpec['zeroVariance']>;

function nestedTable(ctx: ParamsContext): NestedTable | null {
  return ctx.table.kind === 'nested' ? (ctx.table as NestedTable) : null;
}

/** The groups analyzed, in order: the stored data sets when editing, otherwise those chosen in Analyze Data. */
function levelsOf(d: Draft, ctx: ParamsContext): ParamsContext['chosen'] {
  if (d.columnIds && d.columnIds.length > 0) {
    const byId = new Map(ctx.dataSets.map((x) => [x.id, x]));
    return d.columnIds.map((id) => byId.get(id)).filter((x): x is ParamsContext['chosen'][number] => Boolean(x));
  }
  return ctx.chosen;
}

const DF_TEXT: Record<DfMethod, string> = {
  kenward_roger: 'Kenward-Roger',
  satterthwaite: 'Satterthwaite',
  legacy: 'Legacy (number of subcolumns − number of groups)',
};

const ZERO_TEXT: Record<ZeroVariance, string> = {
  restrict: 'subject variance restricted to ≥ 0 (the term is kept when it is zero)',
  remove: 'if the subject variance is estimated as zero, that term is removed and a simpler model is fit, with Legacy df',
  negative: 'subject variance allowed to be negative (unbounded REML)',
};

/** Per group: subjects (subcolumns) that hold at least one value. */
function subjectsWithData(ctx: ParamsContext, ids?: readonly string[]): Array<{ id: string; name: string; subjects: number; values: number }> {
  const t = nestedTable(ctx);
  if (!t) return [];
  const keep = ids ? new Set(ids) : null;
  return t.groups.flatMap((g, gi) => {
    if (keep && !keep.has(g.id)) return [];
    let subjects = 0;
    let values = 0;
    g.replicates.forEach((rep, ri) => {
      let n = 0;
      for (let r = 0; r < rep.values.length; r++) {
        const v = getEffectiveCellValue(t, { columnId: g.id, subcolumnIndex: ri, rowIndex: r });
        if (typeof v === 'number' && Number.isFinite(v)) n++;
      }
      if (n > 0) subjects++;
      values += n;
    });
    return [{ id: g.id, name: ctx.dataSets[gi]?.name ?? g.name, subjects, values }];
  });
}

const CONF_LEVELS = [
  { value: '0.1', label: '90%' },
  { value: '0.05', label: '95%' },
  { value: '0.01', label: '99%' },
];

function Body({ tab, spec, set, ctx }: ParamsFormProps<Draft>) {
  const isT = spec.method === 'nested_t';
  const groups = levelsOf(spec, ctx);
  const names = groups.map((g) => g.name);
  const setPostHoc = (ph: PostHocSpec | undefined) => set((s) => ({ ...s, postHoc: ph }));
  const level = Math.round((1 - (spec.alpha ?? 0.05)) * 10000) / 100;

  if (tab === 'design') {
    return (
      <div className="sc-ap-tab">
        <Question>Data arrangement</Question>
        <DataArrangement kind="nested" highlight="subcolumn" dataSetNames={names} />
        <p className="sc-ap-text">
          Each column is a group. Each subcolumn is one subject (for example an animal, donor or culture) in that
          group, and the values stacked in a subcolumn are that subject&apos;s replicate measurements. Subjects in
          different groups are different individuals (unpaired).
        </p>

        <Question>Which test?</Question>
        <Group>
          <Radio
            name="ap-nested-test"
            value="nested_t"
            current={spec.method}
            onChange={() => set({ method: 'nested_t', postHoc: undefined })}
            label="Nested t test"
            hint="Compare two groups."
            testId="ap-nested-t"
          />
          <Radio
            name="ap-nested-test"
            value="nested_one_way_anova"
            current={spec.method}
            onChange={() => set({ method: 'nested_one_way_anova' })}
            label="Nested one-way ANOVA"
            hint="Compare three or more groups."
            testId="ap-nested-anova"
          />
        </Group>
        <Note>
          Panelwise fits a mixed-effects model by restricted maximum likelihood (REML): the group is a fixed effect and
          the subject is a random effect, so replicate values are not treated as independent (no pseudoreplication).
          The data are assumed to be sampled from Gaussian distributions.
        </Note>
        {isT && groups.length !== 2 && (
          <Note tone="warn">You chose {groups.length} groups; a nested t test compares exactly two. Choose nested one-way ANOVA.</Note>
        )}
      </div>
    );
  }

  if (tab === 'mc') {
    return (
      <ColumnComparisonsTab
        postHoc={spec.postHoc}
        setPostHoc={setPostHoc}
        levels={groups}
        context="ordinary"
        showTrend={false}
      />
    );
  }

  if (tab === 'residuals') {
    return (
      <ResidualsTab residuals={spec.residuals} setResiduals={(r) => set({ residuals: r })} />
    );
  }

  // Options
  const a = groups[0]?.name ?? 'A';
  const b = groups[1]?.name ?? 'B';
  const zero = spec.zeroVariance ?? 'restrict';
  const df = spec.dfMethod ?? 'satterthwaite';
  return (
    <div className="sc-ap-tab">
      {!isT && (
        <MultipleComparisonOptions postHoc={spec.postHoc} setPostHoc={setPostHoc} compare={compareOf(spec.postHoc)} context="ordinary" />
      )}

      <Question>Calculations</Question>
      {isT && (
        <Field label="Report difference as:">
          <Select
            value={spec.swapDirection ? 'a_minus_b' : 'b_minus_a'}
            onChange={(v) => set({ swapDirection: v === 'a_minus_b' || undefined })}
            width={300}
            testId="ap-nested-diff"
            options={[
              { value: 'b_minus_a', label: `${b} − ${a}  (B − A)` },
              { value: 'a_minus_b', label: `${a} − ${b}  (A − B)` },
            ]}
          />
        </Field>
      )}
      <Field label="Confidence level:">
        <Select
          value={String(spec.alpha ?? 0.05)}
          onChange={(v) => set({ alpha: Number(v) })}
          width={120}
          testId="ap-nested-conf"
          options={
            CONF_LEVELS.some((c) => Number(c.value) === (spec.alpha ?? 0.05))
              ? CONF_LEVELS
              : [...CONF_LEVELS, { value: String(spec.alpha), label: `${level}%` }]
          }
        />
      </Field>
      <p className="sc-ap-text muted">
        P values below α = {spec.alpha ?? 0.05} are flagged as statistically significant. P values are two-tailed.
      </p>

      <Question>What to do if the variance of a random effect is zero (or negative)?</Question>
      <Group>
        <Radio<ZeroVariance>
          name="ap-nested-zero"
          value="restrict"
          current={zero}
          onChange={(v) => set({ zeroVariance: v })}
          label="Restrict the variance to zero and keep the term."
          testId="ap-nested-zero-restrict"
        />
        <Radio<ZeroVariance>
          name="ap-nested-zero"
          value="remove"
          current={zero}
          onChange={(v) => set({ zeroVariance: v })}
          label="Remove the term and fit a simpler model."
          hint="With the term removed, Legacy degrees of freedom are used."
          testId="ap-nested-zero-remove"
        />
        <Radio<ZeroVariance>
          name="ap-nested-zero"
          value="negative"
          current={zero}
          onChange={(v) => set({ zeroVariance: v })}
          label="Allow a negative variance estimate and fit the full model."
          testId="ap-nested-zero-negative"
        />
      </Group>

      <Question>Define denominator degrees of freedom (mixed-effects model)</Question>
      <Group>
        <Radio<DfMethod>
          name="ap-nested-df"
          value="kenward_roger"
          current={df}
          onChange={(v) => set({ dfMethod: v })}
          label="Kenward-Roger"
          hint="The default."
          testId="ap-nested-df-kr"
        />
        <Radio<DfMethod>
          name="ap-nested-df"
          value="satterthwaite"
          current={df}
          onChange={(v) => set({ dfMethod: v })}
          label="Satterthwaite"
          testId="ap-nested-df-satt"
        />
        <Radio<DfMethod>
          name="ap-nested-df"
          value="legacy"
          current={df}
          onChange={(v) => set({ dfMethod: v })}
          label="Legacy"
          hint="Number of subcolumns minus the number of groups."
          testId="ap-nested-df-legacy"
        />
      </Group>

      <Question>Graphing options</Question>
      <Group>
        <Check
          checked={Boolean(spec.graphCi)}
          onChange={(v) => set({ graphCi: v || undefined })}
          label={isT ? 'Graph the difference between means and its confidence interval.' : 'Graph the grand mean of each group with its confidence interval.'}
          testId="ap-nested-graph"
        />
      </Group>
      <p className="sc-ap-hint">Drawn on the results sheet.</p>

      <Question>Additional results</Question>
      <Group>
        <Check
          checked={Boolean(spec.report?.reportGoodnessOfFit)}
          onChange={(v) => set({ report: { ...(spec.report ?? {}), reportGoodnessOfFit: v } })}
          label="Report goodness of fit."
          hint="REML log-likelihood, AIC and BIC of the fitted model."
          testId="ap-nested-gof"
        />
      </Group>
    </div>
  );
}

function tabsFor(spec: Draft): ParamsTab[] {
  return spec.method === 'nested_t'
    ? [
        { id: 'design', label: 'Design' },
        { id: 'options', label: 'Options' },
        { id: 'residuals', label: 'Model checks' },
      ]
    : [
        { id: 'design', label: 'Design' },
        { id: 'mc', label: 'Comparisons' },
        { id: 'options', label: 'Options' },
        { id: 'residuals', label: 'Model checks' },
      ];
}

export const nestedForm: ParamsFormDef<Draft> = {
  title: (spec) => (spec.method === 'nested_t' ? 'Two groups, nested' : 'Three or more groups, nested'),
  tabs: (spec) => tabsFor(spec),
  defaults: (ctx) => ({
    kind: 'nested_model',
    method: ctx.chosen.length === 2 ? 'nested_t' : 'nested_one_way_anova',
    alpha: 0.05,
    dfMethod: 'kenward_roger',
  }),
  // A stored analysis without a df choice ran with Satterthwaite df (the engine's default).
  fromSpec: (spec, ctx) =>
    spec.kind === 'nested_model' ? { ...spec, dfMethod: spec.dfMethod ?? 'satterthwaite' } : nestedForm.defaults(ctx),
  Body,
  summary: (d, ctx) => {
    const level = Math.round((1 - (d.alpha ?? 0.05)) * 10000) / 100;
    const levels = levelsOf(d, ctx);
    const df = d.dfMethod ?? 'satterthwaite';
    const model = `mixed-effects model fit by REML (group = fixed effect, subject = random effect; ${ZERO_TEXT[d.zeroVariance ?? 'restrict']})`;
    const extras: string[] = ['Also reports the variance between subjects, the residual variance and the intraclass correlation'];
    if (d.report?.reportGoodnessOfFit) extras.push('Goodness of fit: REML log-likelihood, AIC and BIC');
    if (d.graphCi)
      extras.push(d.method === 'nested_t' ? 'Graph of the difference between means with its CI' : 'Graph of the mean of each group with its CI');
    if (d.residuals && Object.values(d.residuals).some(Boolean)) {
      extras.push("Residuals: value − fitted value (group mean + the subject's predicted random effect)");
      const r = d.residuals;
      const g = [r.residualPlot && 'residual plot', r.homoscedasticityPlot && 'homoscedasticity plot', r.qqPlot && 'QQ plot'].filter(Boolean);
      if (g.length) extras.push(`Residual graphs: ${g.join(', ')}`);
      if (r.normalityTests) extras.push("Normality tests of the residuals (D'Agostino-Pearson, Anderson-Darling, Shapiro-Wilk)");
      if (r.spearmanHeteroscedasticity) extras.push("Spearman's rank correlation test for heteroscedasticity");
    }
    if (d.method === 'nested_t') {
      const a = levels[0]?.name ?? 'A';
      const b = levels[1]?.name ?? 'B';
      return [
        `Nested t test: ${model}`,
        d.swapDirection
          ? `Difference between means reported as ${a} − ${b}, with its ${level}% confidence interval`
          : `Difference between means reported as ${b} − ${a}, with its ${level}% confidence interval`,
        `t test with ${DF_TEXT[df]} degrees of freedom; two-tailed P value, significant when P < ${d.alpha ?? 0.05}`,
        ...extras,
      ];
    }
    const lines = [
      `Nested one-way ANOVA: ${model}`,
      `F test of the group effect with ${DF_TEXT[df]} denominator degrees of freedom; significant when P < ${d.alpha ?? 0.05}`,
      ...extras,
    ];
    lines.push(d.postHoc ? comparisonSummary(cleanPostHoc(d.postHoc, levels, 'ordinary')!, levels, false) : 'No multiple comparisons');
    return lines;
  },
  validate: (d, ctx) => {
    if (!nestedTable(ctx)) return 'Nested analyses need a Nested data table.';
    const levels = levelsOf(d, ctx);
    const groups = subjectsWithData(ctx, levels.map((l) => l.id));
    if (d.method === 'nested_t' && groups.length !== 2)
      return `A nested t test compares exactly two groups; you chose ${groups.length}. Choose nested one-way ANOVA.`;
    if (groups.length < 2) return 'Nested one-way ANOVA needs at least two groups.';
    const empty = groups.find((g) => g.values === 0);
    if (empty) return `Group "${empty.name}" has no values.`;
    const total = groups.reduce((s, g) => s + g.values, 0);
    if (total <= groups.length) return 'Enter more values: there must be more values than groups.';
    if (d.method === 'nested_one_way_anova' && d.postHoc && compareOf(d.postHoc) === 'selected_pairs' && !(d.postHoc.selectedPairs?.length))
      return 'Tick at least one pair to compare on the Comparisons tab.';
    return null;
  },
  name: (d, ctx) => `${d.method === 'nested_t' ? 'Nested t test' : 'Nested one-way ANOVA'} of ${ctx.table.name}`,
  finalize: (d, ctx): AnalysisSpec => {
    const levels = levelsOf(d, ctx);
    const all = levels.length === ctx.dataSets.length && levels.every((l, i) => l.id === ctx.dataSets[i]?.id);
    const postHoc = d.method === 'nested_one_way_anova' ? cleanPostHoc(d.postHoc, levels, 'ordinary') : undefined;
    const residuals = d.residuals && Object.values(d.residuals).some(Boolean) ? d.residuals : undefined;
    const out: NestedModelSpec = {
      kind: 'nested_model',
      method: d.method,
      alpha: d.alpha ?? 0.05,
      ...(postHoc ? { postHoc } : {}),
      ...(all ? {} : { columnIds: levels.map((l) => l.id) }),
      // Satterthwaite df and "restrict to zero" are the engine's defaults, so they are left out.
      ...(d.dfMethod && d.dfMethod !== 'satterthwaite' ? { dfMethod: d.dfMethod } : {}),
      ...(d.zeroVariance && d.zeroVariance !== 'restrict' ? { zeroVariance: d.zeroVariance } : {}),
      ...(d.method === 'nested_t' && d.swapDirection ? { swapDirection: true } : {}),
      ...(d.report?.reportGoodnessOfFit ? { report: { reportGoodnessOfFit: true } } : {}),
      ...(residuals ? { residuals } : {}),
      ...(d.graphCi ? { graphCi: true } : {}),
    };
    return out;
  },
};
