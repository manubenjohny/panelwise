import type { AnalysisSpec, RocAnalysisSpec } from '@sigcurve/stat-core';
import type { DataSetRef, ParamsContext, ParamsFormDef, ParamsFormProps } from '../types';
import { Field, Group, Note, NumberInput, Question, Radio, Select } from '../widgets';
import { COLUMN_ANALYSIS_KINDS, numericDataSets, pctText } from './descriptive';

/* Parameters: ROC Curve — which data sets hold the controls and the patients, the direction, and
 * how the area and the confidence intervals are computed. */

type Draft = RocAnalysisSpec;
type Direction = NonNullable<RocAnalysisSpec['direction']>;
type SeMethod = NonNullable<RocAnalysisSpec['seMethod']>;
type PropCi = NonNullable<RocAnalysisSpec['proportionCi']>;

/** Data sets offered as controls / patients: those ticked in Analyze Data (all, if fewer than two). */
function candidates(ctx: ParamsContext): DataSetRef[] {
  const chosen = numericDataSets(ctx, ctx.chosen);
  return chosen.length >= 2 ? chosen : numericDataSets(ctx);
}

const nameOf = (ctx: ParamsContext, id: string | undefined) =>
  ctx.dataSets.find((d) => d.id === id)?.name ?? '(none)';

const alphaOf = (d: Draft) => d.alpha ?? 0.05;
const directionOf = (d: Draft): Direction => d.direction ?? 'auto';
const seOf = (d: Draft): SeMethod => d.seMethod ?? 'delong';
const propCiOf = (d: Draft): PropCi => d.proportionCi ?? 'wilson';

function Body({ spec, set, ctx }: ParamsFormProps<Draft>) {
  const sets = candidates(ctx);
  const options = sets.map((d) => ({ value: d.id, label: `${d.letter}: ${d.name}` }));
  const extra = numericDataSets(ctx, ctx.chosen).length > 2;
  return (
    <div className="sc-ap-tab">
      <Question>Which data sets?</Question>
      <Field label="Control (healthy) values are in:">
        <Select value={spec.controlColumnId} onChange={(v) => set({ controlColumnId: v })} options={options} width={240} testId="ap-roc-control" />
      </Field>
      <Field label="Patient values are in:">
        <Select value={spec.caseColumnId} onChange={(v) => set({ caseColumnId: v })} options={options} width={240} testId="ap-roc-patient" />
      </Field>
      <p className="sc-ap-text muted">
        Enter the test results of subjects known not to have the disease in one data set, and of patients known to have
        it in another.
      </p>
      {extra && (
        <Note>
          You chose more than two data sets. Only the control and patient data sets above are analyzed; repeat the
          analysis to make another ROC curve.
        </Note>
      )}

      <Question>Direction</Question>
      <Group>
        <Radio<Direction>
          name="ap-roc-dir"
          value="auto"
          current={directionOf(spec)}
          onChange={(v) => set({ direction: v })}
          label="Decide automatically from the data."
          hint="If the patients' results tend to be lower than the controls', the curve is computed for “smaller results indicate disease”, so the area is at least 0.5."
          testId="ap-roc-auto"
        />
        <Radio<Direction>
          name="ap-roc-dir"
          value="higher_is_positive"
          current={directionOf(spec)}
          onChange={(v) => set({ direction: v })}
          label="Larger results indicate disease."
          testId="ap-roc-higher"
        />
        <Radio<Direction>
          name="ap-roc-dir"
          value="lower_is_positive"
          current={directionOf(spec)}
          onChange={(v) => set({ direction: v })}
          label="Smaller results indicate disease."
          testId="ap-roc-lower"
        />
      </Group>

      <Question>Calculations</Question>
      <Field label="Confidence level:">
        <NumberInput
          value={Number(pctText(1 - alphaOf(spec)))}
          onChange={(v) => set({ alpha: Number((1 - v / 100).toFixed(6)) })}
          min={1}
          max={99.99}
          step={1}
          width={70}
          testId="ap-roc-cilevel"
        />
        <span>%</span>
      </Field>
      <div className="sc-ap-text">Standard error and confidence interval of the area under the curve:</div>
      <Group>
        <Radio<SeMethod>
          name="ap-roc-se"
          value="delong"
          current={seOf(spec)}
          onChange={(v) => set({ seMethod: v })}
          label="DeLong et al. (1988), nonparametric. Recommended."
          testId="ap-roc-delong"
        />
        <Radio<SeMethod>
          name="ap-roc-se"
          value="hanley_mcneil"
          current={seOf(spec)}
          onChange={(v) => set({ seMethod: v })}
          label="Hanley and McNeil (1982)."
          testId="ap-roc-hanley"
        />
      </Group>
      <div className="sc-ap-text">Confidence intervals of sensitivity and specificity:</div>
      <Group>
        <Radio<PropCi>
          name="ap-roc-propci"
          value="wilson"
          current={propCiOf(spec)}
          onChange={(v) => set({ proportionCi: v })}
          label="Wilson score method."
          hint="Recommended: its coverage is close to the confidence level you ask for."
          testId="ap-roc-wilson"
        />
        <Radio<PropCi>
          name="ap-roc-propci"
          value="clopper_pearson"
          current={propCiOf(spec)}
          onChange={(v) => set({ proportionCi: v })}
          label="Clopper-Pearson (exact) method."
          hint="Based on the binomial distribution; never narrower than it must be, so the intervals are wider (conservative)."
          testId="ap-roc-clopper"
        />
      </Group>
    </div>
  );
}

export const rocForm: ParamsFormDef<Draft> = {
  title: 'ROC curve',
  tabs: [{ id: 'main', label: 'ROC curve' }],
  defaults: (ctx) => {
    const sets = candidates(ctx);
    return {
      kind: 'roc',
      ...(sets[0] ? { controlColumnId: sets[0].id } : {}),
      ...(sets[1] ? { caseColumnId: sets[1].id } : {}),
      seMethod: 'delong',
      direction: 'auto',
      alpha: 0.05,
    };
  },
  fromSpec: (spec, ctx) => {
    if (spec.kind !== 'roc') return rocForm.defaults(ctx);
    const base = rocForm.defaults(ctx);
    // A stored spec may name its pair in `curves` (the first curve is edited here), or leave the pair
    // out (the engine then uses the table's first data set as controls and the next as patients).
    const first = spec.curves?.[0];
    const all = numericDataSets(ctx);
    const controlColumnId = first?.controlColumnId ?? spec.controlColumnId ?? all[0]?.id;
    const caseColumnId = first?.caseColumnId ?? spec.caseColumnId ?? all.find((d) => d.id !== controlColumnId)?.id;
    const out: Draft = { ...base, ...spec, controlColumnId, caseColumnId };
    delete out.curves;
    return out;
  },
  Body,
  summary: (d, ctx) => {
    const ci = pctText(1 - alphaOf(d));
    const dir = directionOf(d);
    return [
      `ROC curve: ${nameOf(ctx, d.caseColumnId)} (patients) vs. ${nameOf(ctx, d.controlColumnId)} (controls)`,
      dir === 'auto'
        ? 'Direction decided from the data (patients higher or lower than controls)'
        : dir === 'higher_is_positive'
          ? 'Larger results indicate disease'
          : 'Smaller results indicate disease',
      `Area under the curve with its ${seOf(d) === 'delong' ? 'DeLong' : 'Hanley-McNeil'} standard error and ${ci}% confidence interval; P value tests area = 0.5`,
      `Sensitivity and specificity at every cutoff, with ${ci}% ${propCiOf(d) === 'clopper_pearson' ? 'Clopper-Pearson (exact)' : 'Wilson'} confidence intervals; best cutoff by Youden's index`,
    ];
  },
  validate: (d, ctx) => {
    if (!COLUMN_ANALYSIS_KINDS.includes(ctx.table.kind))
      return 'ROC curves need a Column, XY, Grouped, Nested or Multiple variables data table.';
    const ids = new Set(candidates(ctx).map((s) => s.id));
    if (ids.size < 2) return 'ROC needs two data sets: one of controls and one of patients.';
    if (!d.controlColumnId || !ids.has(d.controlColumnId)) return 'Choose the data set of control values.';
    if (!d.caseColumnId || !ids.has(d.caseColumnId)) return 'Choose the data set of patient values.';
    if (d.controlColumnId === d.caseColumnId) return 'Controls and patients must be different data sets.';
    const alpha = alphaOf(d);
    if (!(alpha > 0 && alpha < 1)) return 'Enter a confidence level between 0% and 100%.';
    return null;
  },
  name: (_d, ctx) => `ROC curve of ${ctx.table.name}`,
  finalize: (d): AnalysisSpec => {
    const out: RocAnalysisSpec = {
      kind: 'roc',
      ...(d.controlColumnId ? { controlColumnId: d.controlColumnId } : {}),
      ...(d.caseColumnId ? { caseColumnId: d.caseColumnId } : {}),
      seMethod: seOf(d),
      direction: directionOf(d),
      alpha: alphaOf(d),
      ...(propCiOf(d) === 'clopper_pearson' ? { proportionCi: 'clopper_pearson' as const } : {}),
    };
    return out;
  },
};
