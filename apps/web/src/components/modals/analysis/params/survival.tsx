import { useState } from 'react';
import { buildNumberAtRiskTable, getEffectiveCellValue, type AnalysisSpec, type SurvivalAnalysisSpec } from '@sigcurve/stat-core';
import type { ParamsContext, ParamsFormDef, ParamsFormProps } from '../types';
import { Check, ConfidenceLevel, confidencePercent, Field, Group, Note, NumberInput, Question, Radio } from '../widgets';
import { cleanReport, correctionLine, FamilyCorrectionChooser, OutputOptions, outputLine } from './tableOptions';

/* Parameters: Survival Curve — Prism's one-page dialog: Input, Curve comparison, Confidence
 * intervals, Number at risk, Output. (Prism's graph Style choices — censored ticks, number at risk
 * under the graph — belong to the survival graph in Panelwise, not to the analysis.) */

type Draft = SurvivalAnalysisSpec;
type Test = NonNullable<Draft['comparisonTest']>;

interface Arm {
  id: string;
  name: string;
  times: number[];
  status: (0 | 1)[];
  /** Rows with something entered but no usable time (≥ 0) and code (1 or 0). */
  skipped: number;
}

/** Each group exactly as the engine reads it (excluded rows left out, codes 1 = event, 0 = censored). */
function armsOf(ctx: ParamsContext): Arm[] | null {
  const t = ctx.table;
  if (t.kind !== 'survival') return null;
  return t.arms.map((arm, i) => {
    const times: number[] = [];
    const status: (0 | 1)[] = [];
    let skipped = 0;
    const both = Math.min(arm.times.length, arm.status.length);
    const len = Math.max(arm.times.length, arm.status.length);
    for (let r = 0; r < len; r++) {
      const tv = getEffectiveCellValue(t, { columnId: arm.id, subcolumnIndex: 0, rowIndex: r });
      const sv = getEffectiveCellValue(t, { columnId: arm.id, subcolumnIndex: 1, rowIndex: r });
      if (tv === null && sv === null) continue;
      if (r < both && typeof tv === 'number' && tv >= 0 && (sv === 0 || sv === 1)) {
        times.push(tv);
        status.push(sv);
      } else {
        skipped++;
      }
    }
    return { id: arm.id, name: arm.name?.trim() || ctx.dataSets[i]?.name || `Group ${i + 1}`, times, status, skipped };
  });
}

function fmtList(xs: readonly number[]): string {
  return xs.map((x) => String(Number(x.toPrecision(10)))).join(', ');
}

/** Times typed as "0, 12, 24": non-negative numbers, sorted, without repeats. */
function parseTimes(text: string): number[] {
  const xs = text
    .split(/[\s,;]+/)
    .filter((s) => s.length > 0)
    .map(Number)
    .filter((x) => Number.isFinite(x) && x >= 0);
  return [...new Set(xs)].sort((a, b) => a - b);
}

function TimesInput({ value, onChange, disabled }: { value: number[] | undefined; onChange: (v: number[]) => void; disabled?: boolean }) {
  const [text, setText] = useState(() => fmtList(value ?? []));
  return (
    <input
      className="sc-input"
      style={{ width: 260 }}
      value={text}
      disabled={disabled}
      placeholder="e.g. 0, 12, 24, 36"
      data-testid="ap-surv-risk-times"
      onChange={(e) => {
        setText(e.target.value);
        onChange(parseTimes(e.target.value));
      }}
    />
  );
}

const TEST_LABEL: Record<Test, string> = {
  log_rank: 'Log-rank (Mantel-Cox) test',
  gehan_breslow_wilcoxon: 'Gehan-Breslow-Wilcoxon test',
  log_rank_trend: 'Log-rank test for trend',
};

function Body({ spec, set, ctx }: ParamsFormProps<Draft>) {
  const arms = armsOf(ctx);
  if (!arms) {
    return (
      <div className="sc-ap-tab">
        <Note tone="warn">Survival curves are computed from a Survival table. Choose a Survival table to analyze.</Note>
      </div>
    );
  }
  const k = arms.length;
  const test: Test = spec.comparisonTest ?? 'log_rank';
  const trend = test === 'log_rank_trend';
  const customScores = trend && spec.trendScores !== undefined;
  const customTimes = spec.riskTableTimes !== undefined;
  const skipped = arms.reduce((a, x) => a + x.skipped, 0);
  const units = ctx.table.kind === 'survival' ? ctx.table.timeUnits : undefined;
  const autoTimes = () =>
    buildNumberAtRiskTable(arms.map((a) => ({ id: a.id, name: a.name, times: a.times, status: a.status }))).times;
  const pMethod = spec.multiGroupPMethod ?? 'sas_spss';
  const pairs = (k * (k - 1)) / 2;
  const display = spec.display ?? {};

  return (
    <div className="sc-ap-tab">
      <Question>Input</Question>
      <Field label="Code for death or event (the endpoint):" disabled>
        <input className="sc-input" style={{ width: 60 }} value="1" disabled readOnly />
      </Field>
      <Field label="Code for a censored subject:" disabled>
        <input className="sc-input" style={{ width: 60 }} value="0" disabled readOnly />
      </Field>
      <p className="sc-ap-text muted">
        Other codes are not available in Panelwise: a survival table stores every subject as 1 (event) or 0 (censored), and
        the data sheet, file import and the survival graph all rely on that. Enter 1 for an event and 0 for a censored
        subject.
      </p>
      {skipped > 0 && (
        <Note tone="warn">
          {skipped} row{skipped === 1 ? '' : 's'} without a time (0 or more) and a code of 1 or 0 will be left out.
        </Note>
      )}
      {ctx.chosen.length > 0 && ctx.chosen.length < ctx.dataSets.length && (
        <Note tone="warn">
          Panelwise plots and compares every group on the table ({k}). To leave a group out, exclude its values on the data
          table.
        </Note>
      )}

      <Question disabled={k < 2}>Curve comparison</Question>
      <Group disabled={k < 2}>
        <Radio
          name="ap-surv-test"
          value="log_rank"
          current={k < 2 ? undefined : test}
          onChange={(v) => set({ comparisonTest: v })}
          label="Log-rank (Mantel-Cox) test. Recommended."
          hint="Gives equal weight to every time point. The more powerful test when the hazards are proportional."
          testId="ap-surv-logrank"
        />
        <Radio
          name="ap-surv-test"
          value="gehan_breslow_wilcoxon"
          current={k < 2 ? undefined : test}
          onChange={(v) => set({ comparisonTest: v })}
          label="Gehan-Breslow-Wilcoxon test."
          hint="Gives more weight to early deaths. Misleading when many subjects are censored early; choose it only with a strong reason."
          testId="ap-surv-gbw"
        />
        <Radio
          name="ap-surv-test"
          value="log_rank_trend"
          current={k < 2 ? undefined : test}
          onChange={(v) => set((s) => ({ ...s, comparisonTest: v }))}
          disabled={k < 3}
          label="Log-rank test for trend."
          hint={
            k < 3
              ? 'Needs three or more groups.'
              : 'Only when the groups have a natural order (e.g. dose or age group), entered left to right on the table.'
          }
          testId="ap-surv-trend"
        >
          {k >= 3 && (
            <>
              <Radio
                name="ap-surv-scores"
                value="equal"
                current={trend ? (customScores ? 'custom' : 'equal') : undefined}
                disabled={!trend}
                onChange={() =>
                  set((s) => {
                    const next = { ...s };
                    delete next.trendScores;
                    return next;
                  })
                }
                label="Equally spaced groups: scores 1, 2, 3, … in table order."
                testId="ap-surv-scores-equal"
              />
              <Radio
                name="ap-surv-scores"
                value="custom"
                current={trend ? (customScores ? 'custom' : 'equal') : undefined}
                disabled={!trend}
                onChange={() => set({ trendScores: arms.map((_, i) => i + 1) })}
                label="Use these scores (e.g. the dose of each group):"
                testId="ap-surv-scores-custom"
              >
                <div className="sc-ap-two">
                  {arms.map((a, i) => (
                    <Field key={a.id} label={`${a.name}:`} disabled={!customScores}>
                      <NumberInput
                        value={spec.trendScores?.[i] ?? i + 1}
                        disabled={!customScores}
                        width={80}
                        testId={`ap-surv-score-${i}`}
                        onChange={(v) =>
                          set((s) => {
                            const scores = arms.map((_, j) => s.trendScores?.[j] ?? j + 1);
                            scores[i] = v;
                            return { ...s, trendScores: scores };
                          })
                        }
                      />
                    </Field>
                  ))}
                </div>
              </Radio>
            </>
          )}
        </Radio>
        <Check
          checked={k >= 2 && Boolean(spec.reportBothTests)}
          onChange={(v) => set({ reportBothTests: v })}
          label={`Report both the log-rank and the Gehan-Breslow-Wilcoxon tests${k >= 3 ? ' (and the log-rank test for trend)' : ''}.`}
          hint="The test chosen above stays the main comparison."
          testId="ap-surv-both"
        />
      </Group>

      <Question disabled={k < 3}>P value calculations with three or more groups</Question>
      <Group disabled={k < 3}>
        <Radio
          name="ap-surv-pmethod"
          value="sas_spss"
          current={k < 3 ? undefined : pMethod}
          onChange={(v) => set({ multiGroupPMethod: v })}
          label="Match SPSS and SAS. Recommended."
          hint="Uses the full variance–covariance matrix of the observed − expected deaths (as R's survdiff)."
          testId="ap-surv-p-sas"
        />
        <Radio
          name="ap-surv-pmethod"
          value="prism5"
          current={k < 3 ? undefined : pMethod}
          onChange={(v) => set({ multiGroupPMethod: v })}
          label="Older conservative method."
          hint="Sums (O − E)² / E over the groups (the trend test uses the matching approximation), so the P value is too large. Applies to the log-rank tests; the Gehan-Breslow-Wilcoxon test always uses the full matrix."
          testId="ap-surv-p-prism5"
        />
      </Group>

      <Question disabled={k < 3}>Multiple comparisons</Question>
      <Group disabled={k < 3}>
        <Check
          checked={k >= 3 && Boolean(spec.pairwise)}
          onChange={(v) =>
            set((s) => {
              const next = { ...s };
              if (v) next.pairwise = { correction: 'holm_sidak' };
              else delete next.pairwise;
              return next;
            })
          }
          label={`Compare each pair of curves (${pairs} comparison${pairs === 1 ? '' : 's'}), correcting for multiple comparisons.`}
          hint={`Each pair is compared with the ${test === 'gehan_breslow_wilcoxon' ? 'Gehan-Breslow-Wilcoxon' : 'log-rank'} test.`}
          testId="ap-surv-pairwise"
        />
        {k >= 3 && spec.pairwise && (
          <FamilyCorrectionChooser
            name="ap-surv-mc"
            correction={spec.pairwise.correction}
            fdrQ={spec.pairwise.fdrQ}
            alpha={spec.alpha ?? 0.05}
            onChange={(next) => set({ pairwise: next })}
          />
        )}
      </Group>

      <Question>Confidence intervals of survival</Question>
      <Group>
        <Radio
          name="ap-surv-ci"
          value="log_log"
          current={spec.ciType ?? 'log_log'}
          onChange={(v) => set({ ciType: v })}
          label="Asymmetrical (log-log transform). Recommended."
          hint="Always stays between 0 and 100%; wider on the side of lower survival."
          testId="ap-surv-ci-loglog"
        />
        <Radio
          name="ap-surv-ci"
          value="asymptotic"
          current={spec.ciType ?? 'log_log'}
          onChange={(v) => set({ ciType: v })}
          label="Symmetrical (survival ± z × Greenwood standard error)."
          hint="Clipped to 0–100%. Kept for consistency with older analyses."
          testId="ap-surv-ci-sym"
        />
      </Group>
      <Field label="Confidence level:">
        <ConfidenceLevel alpha={spec.alpha} onChange={(a) => set({ alpha: a })} testId="ap-surv-conf" />
      </Field>
      <p className="sc-ap-text muted">
        Used for the survival bands, the CI of median survival and of the hazard ratio, and as the significance threshold of
        the curve comparison.
      </p>

      <Question>Number at risk</Question>
      <Group>
        <Radio
          name="ap-surv-risk"
          value="auto"
          current={customTimes ? 'custom' : 'auto'}
          onChange={() =>
            set((s) => {
              const next = { ...s };
              delete next.riskTableTimes;
              return next;
            })
          }
          label="At automatically chosen times (0, then about five evenly spaced times up to the last one)."
          testId="ap-surv-risk-auto"
        />
        <Radio
          name="ap-surv-risk"
          value="custom"
          current={customTimes ? 'custom' : 'auto'}
          onChange={() => set({ riskTableTimes: autoTimes() })}
          label={`At these times${units ? ` (${units})` : ''}:`}
          testId="ap-surv-risk-custom"
        >
          <TimesInput
            key={customTimes ? 'custom' : 'auto'}
            value={spec.riskTableTimes}
            disabled={!customTimes}
            onChange={(v) => set({ riskTableTimes: v })}
          />
        </Radio>
      </Group>

      <Question>Results tables</Question>
      <div className="sc-ap-two">
        <Group>
          <Radio
            name="ap-surv-show"
            value="survival"
            current={display.showDeaths ? 'deaths' : 'survival'}
            onChange={() => set((s) => ({ ...s, display: { ...s.display, showDeaths: false } }))}
            label="Show survival."
            testId="ap-surv-show-survival"
          />
          <Radio
            name="ap-surv-show"
            value="deaths"
            current={display.showDeaths ? 'deaths' : 'survival'}
            onChange={() => set((s) => ({ ...s, display: { ...s.display, showDeaths: true } }))}
            label="Show deaths (1 − survival)."
            testId="ap-surv-show-deaths"
          />
        </Group>
        <Group>
          <Radio
            name="ap-surv-units"
            value="fraction"
            current={display.percent ? 'percent' : 'fraction'}
            onChange={() => set((s) => ({ ...s, display: { ...s.display, percent: false } }))}
            label="As fractions."
            testId="ap-surv-fraction"
          />
          <Radio
            name="ap-surv-units"
            value="percent"
            current={display.percent ? 'percent' : 'fraction'}
            onChange={() => set((s) => ({ ...s, display: { ...s.display, percent: true } }))}
            label="As percents."
            testId="ap-surv-percent"
          />
        </Group>
      </div>
      <p className="sc-ap-text muted">
        These apply to the survival table in the results. The survival graph has its own style settings (fractions or
        percents, censored-subject ticks, confidence bands, number at risk under the graph).
      </p>

      <OutputOptions report={spec.report} setReport={(r) => set({ report: r })} prefix="ap-surv" />
    </div>
  );
}

function comparisonLine(d: Draft, arms: Arm[]): string {
  const k = arms.length;
  const test: Test = d.comparisonTest ?? 'log_rank';
  const sig = `P < ${d.alpha ?? 0.05} is called significant`;
  const prism5 = k >= 3 && d.multiGroupPMethod === 'prism5' && test !== 'gehan_breslow_wilcoxon';
  const how = prism5 ? 'P value by the older conservative method' : 'P value as SPSS and SAS compute it';
  if (test === 'log_rank_trend') {
    const scores = d.trendScores ?? arms.map((_, i) => i + 1);
    return `Log-rank test for trend across the ${k} groups in table order (scores ${fmtList(scores)}; ${how}); ${sig}`;
  }
  if (k === 2) return `${TEST_LABEL[test]} comparing the two curves; ${sig}`;
  return `${TEST_LABEL[test]} comparing all ${k} curves (${test === 'gehan_breslow_wilcoxon' ? 'full covariance matrix' : how}); ${sig}`;
}

export const survivalForm: ParamsFormDef<Draft> = {
  title: 'Kaplan–Meier survival curves',
  tabs: [{ id: 'main', label: 'Survival curves' }],
  defaults: () => ({ kind: 'survival', comparisonTest: 'log_rank', ciType: 'log_log', alpha: 0.05, multiGroupPMethod: 'sas_spss' }),
  fromSpec: (spec, ctx) =>
    spec.kind === 'survival' ? { ...survivalForm.defaults(ctx), ...spec } : survivalForm.defaults(ctx),
  Body,
  summary: (d, ctx) => {
    const arms = armsOf(ctx);
    if (!arms) return ['Nothing: choose a Survival table.'];
    const k = arms.length;
    const ci = confidencePercent(d.alpha);
    const lines = [
      `Kaplan–Meier survival curves for ${k} group${k === 1 ? '' : 's'}${k ? `: ${arms.map((a) => a.name).join(', ')}` : ''} (1 = death/event, 0 = censored)`,
    ];
    lines.push(
      (d.ciType ?? 'log_log') === 'asymptotic'
        ? `${ci} confidence intervals of survival: symmetrical (Greenwood standard error)`
        : `${ci} confidence intervals of survival: asymmetrical (log-log transform)`,
    );
    lines.push(`Median survival with its ${ci} CI (Brookmeyer–Crowley)`);
    if (k >= 2) {
      lines.push(comparisonLine(d, arms));
      if (d.reportBothTests) {
        lines.push(
          `Also reported: the log-rank and Gehan-Breslow-Wilcoxon tests${k >= 3 ? ' and the log-rank test for trend' : ''}`,
        );
      }
      lines.push('Observed and expected events in each group');
    } else lines.push('No curve comparison (only one group)');
    if (k >= 3 && d.pairwise) {
      const t = (d.comparisonTest ?? 'log_rank') === 'gehan_breslow_wilcoxon' ? 'Gehan-Breslow-Wilcoxon' : 'log-rank';
      lines.push(`Each pair of curves compared with the ${t} test`);
      lines.push(correctionLine(d.pairwise.correction, d.alpha ?? 0.05, d.pairwise.fdrQ ?? d.alpha ?? 0.05, (k * (k - 1)) / 2, 'pairs of curves'));
    }
    if (k === 2) lines.push(`Hazard ratio by the Mantel-Haenszel and the log-rank methods, with ${ci} CI`);
    lines.push(
      d.riskTableTimes && d.riskTableTimes.length > 0
        ? `Number at risk at times ${fmtList(d.riskTableTimes)}`
        : 'Number at risk at automatically chosen times',
    );
    lines.push(
      `Survival table shows ${d.display?.showDeaths ? 'deaths (1 − survival)' : 'survival'} as ${d.display?.percent ? 'percents' : 'fractions'}`,
    );
    lines.push(outputLine(d.report));
    return lines;
  },
  validate: (d, ctx) => {
    const arms = armsOf(ctx);
    if (!arms) return 'Survival curves need a Survival table.';
    if (arms.length === 0) return 'The table has no groups to analyze.';
    if (d.comparisonTest === 'log_rank_trend') {
      if (arms.length < 3) return 'The log-rank test for trend needs three or more groups.';
      if (d.trendScores) {
        if (d.trendScores.length !== arms.length || d.trendScores.some((x) => !Number.isFinite(x)))
          return 'Enter a score for every group.';
        if (new Set(d.trendScores).size < 2) return 'The trend scores must not all be equal.';
      }
    }
    if (d.riskTableTimes !== undefined && d.riskTableTimes.length === 0)
      return 'Enter at least one time for the number at risk (or choose automatic times).';
    const a = d.alpha ?? 0.05;
    if (!(a > 0 && a < 1)) return 'Choose a confidence level between 0 and 100%.';
    return null;
  },
  name: (_d, ctx) => `Survival of ${ctx.table.name}`,
  finalize: (d, ctx): AnalysisSpec => {
    const k = armsOf(ctx)?.length ?? 0;
    const out: SurvivalAnalysisSpec = {
      kind: 'survival',
      comparisonTest: d.comparisonTest ?? 'log_rank',
      ciType: d.ciType ?? 'log_log',
      alpha: d.alpha ?? 0.05,
    };
    if (out.comparisonTest === 'log_rank_trend' && d.trendScores) out.trendScores = [...d.trendScores];
    if (d.riskTableTimes && d.riskTableTimes.length > 0) out.riskTableTimes = [...d.riskTableTimes];
    if (d.reportBothTests && k >= 2) out.reportBothTests = true;
    if (k >= 3 && d.multiGroupPMethod === 'prism5') out.multiGroupPMethod = 'prism5';
    if (k >= 3 && d.pairwise) out.pairwise = { ...d.pairwise };
    if (d.display?.showDeaths || d.display?.percent) {
      out.display = { ...(d.display.showDeaths ? { showDeaths: true } : {}), ...(d.display.percent ? { percent: true } : {}) };
    }
    const report = cleanReport(d.report);
    if (report) out.report = report;
    return out;
  },
};
