import type { AnalysisSpec, OutliersAnalysisSpec } from '@sigcurve/stat-core';
import type { ParamsContext, ParamsFormDef, ParamsFormProps } from '../types';
import { Check, Field, Group, Note, Question, Radio, Select } from '../widgets';
import {
  SubcolumnsSection,
  analyzedDataSets,
  chosenColumnIds,
  columnTableProblem,
  dataSetPhrase,
  effectiveSubcolumns,
  subcolumnSummary,
} from './descriptive';

/* Parameters: Identify Outliers — which method (ROUT / Grubbs' / iterative Grubbs'), how aggressive
 * (Q or alpha), subcolumns and output, as on Prism's page. */

type Draft = OutliersAnalysisSpec;
type Method = OutliersAnalysisSpec['method'];

const Q_CHOICES = [0.1, 0.5, 1, 5, 10];
const ALPHA_CHOICES = [0.0001, 0.001, 0.01, 0.05, 0.1];

/** Preset choices, plus the current value when it is not one of them (from a preset or an older analysis). */
function choices(list: number[], current: number, label: (v: number) => string) {
  const all = list.includes(current) ? list : [...list, current].sort((a, b) => a - b);
  return all.map((v) => ({ value: String(v), label: label(v) }));
}

const qOf = (d: Draft) => d.qPercent ?? 1;
const alphaOf = (d: Draft) => d.alpha ?? 0.05;

/** Exclusions live on data tables; a transform's results cannot carry them. */
function isRawTable(ctx: ParamsContext): boolean {
  return ctx.sourceIsDataTable !== false;
}

function Body({ spec, set, ctx }: ParamsFormProps<Draft>) {
  const rawSource = isRawTable(ctx);
  const rout = spec.method === 'rout';
  const grubbsAlpha = (
    <>
      <Field label="Alpha:" disabled={rout}>
        <Select
          value={String(alphaOf(spec))}
          onChange={(v) => set({ alpha: Number(v) })}
          disabled={rout}
          width={190}
          testId={`ap-out-alpha${spec.method === 'iterative_grubbs' ? '-iter' : ''}`}
          options={choices(ALPHA_CHOICES, alphaOf(spec), (v) => String(v))}
        />
      </Field>
      <div className="sc-ap-hint" style={{ marginLeft: 0 }}>
        The chance of flagging an outlier in a data set that has none.
      </div>
    </>
  );
  return (
    <div className="sc-ap-tab">
      <Question>Which method?</Question>
      <Group>
        <Radio<Method>
          name="ap-out-method"
          value="rout"
          current={spec.method}
          onChange={() => set({ method: 'rout' })}
          label="ROUT method. Recommended. Can identify one or more outliers."
          hint="Fits a robust (Lorentzian) model to each data set and flags values whose residuals are too large, controlling the false discovery rate (Motulsky & Brown, 2006)."
          testId="ap-out-rout"
        >
          <Field label="Q (maximum desired false discovery rate):" disabled={!rout}>
            <Select
              value={String(qOf(spec))}
              onChange={(v) => set({ qPercent: Number(v) })}
              disabled={!rout}
              width={190}
              testId="ap-out-q"
              options={choices(Q_CHOICES, qOf(spec), (v) => (v === 1 ? '1% (a good place to start)' : `${v}%`))}
            />
          </Field>
          <div className="sc-ap-hint" style={{ marginLeft: 0 }}>
            A higher Q is more aggressive: more power to detect outliers, but more values falsely flagged.
          </div>
        </Radio>
        <Radio<Method>
          name="ap-out-method"
          value="grubbs"
          current={spec.method}
          onChange={() => set({ method: 'grubbs' })}
          label="Grubbs' method. Can identify one outlier."
          hint="Tests whether the value furthest from the mean is an outlier (two-sided). Assumes the other values are sampled from a Gaussian distribution."
          testId="ap-out-grubbs"
        >
          {spec.method === 'grubbs' && grubbsAlpha}
        </Radio>
        <Radio<Method>
          name="ap-out-method"
          value="iterative_grubbs"
          current={spec.method}
          onChange={() => set({ method: 'iterative_grubbs' })}
          label="Iterative Grubbs'. Can identify one or more outliers."
          hint="Repeats Grubbs' test after removing each outlier, until no more are found. Not recommended: when there are two or more outliers, the first may go undetected (masking). Use ROUT instead."
          testId="ap-out-iterative"
        >
          {spec.method === 'iterative_grubbs' && grubbsAlpha}
        </Radio>
      </Group>

      <SubcolumnsSection
        table={ctx.table}
        what="the outlier test"
        value={spec.subcolumns}
        onChange={(v) => set({ subcolumns: v })}
      />

      <Question>Output</Question>
      <div className="sc-ap-group">
        <Check
          checked={!!spec.cleanedTable}
          onChange={(v) => set({ cleanedTable: v })}
          label="Create a new table of cleaned data (outliers removed)"
          hint="Adds a table of the same data with the outliers left blank. It follows the data and these settings; unticking this later keeps the table."
          testId="ap-out-cleaned"
        />
        <Check
          checked={!!spec.autoExclude}
          onChange={(v) => set({ autoExclude: v })}
          label="Exclude the outliers from the data table automatically"
          hint={
            rawSource
              ? 'The outliers stay on the data table (struck through) but every other analysis of it leaves them out. Done now and whenever you change these settings, not when you edit the data. Unticking restores them.'
              : 'Only possible when this analysis reads a data table directly (this one reads the results of a transform).'
          }
          disabled={!rawSource && !spec.autoExclude}
          testId="ap-out-autoexclude"
        />
      </div>
      <Note>
        The results sheet lists every value identified as an outlier, each with an Exclude button. An excluded value
        stays on the data table (struck through) but is left out of every analysis of that table; Restore brings it
        back. Before excluding a value, stop and think: an outlier may be a valid measurement.
      </Note>
    </div>
  );
}

export const outliersForm: ParamsFormDef<Draft> = {
  title: 'Outliers',
  tabs: [{ id: 'main', label: 'Outliers' }],
  defaults: () => ({ kind: 'outliers', method: 'rout', qPercent: 1, alpha: 0.05 }),
  fromSpec: (spec, ctx) => (spec.kind === 'outliers' ? { ...outliersForm.defaults(ctx), ...spec } : outliersForm.defaults(ctx)),
  Body,
  summary: (d, ctx) => {
    const sets = dataSetPhrase(analyzedDataSets(ctx, d.columnIds));
    const lines =
      d.method === 'rout'
        ? [`ROUT method with Q = ${qOf(d)}% (maximum false discovery rate) on ${sets}`]
        : d.method === 'iterative_grubbs'
          ? [
              `Iterative Grubbs' test (two-sided, alpha = ${alphaOf(d)}) on ${sets}: Grubbs' test is repeated after removing each outlier, until no more are found`,
            ]
          : [
              `Grubbs' test (two-sided, alpha = ${alphaOf(d)}) on ${sets}: is the value furthest from the mean an outlier?`,
              'Identifies at most one outlier per data set',
            ];
    lines.push('Data sets with fewer than 3 values are not tested');
    if (d.cleanedTable) lines.push(`Create a table "Cleaned data of …": ${ctx.table.name} with the outliers left blank`);
    if (d.autoExclude && isRawTable(ctx)) {
      lines.push(`Exclude the outliers from ${ctx.table.name} now (every other analysis of it then leaves them out)`);
    } else {
      lines.push('Outliers are listed on the results sheet; no value is excluded until you click Exclude');
    }
    const sub = subcolumnSummary(ctx.table, d.subcolumns);
    if (sub) lines.push(sub);
    if (effectiveSubcolumns(ctx.table, d.subcolumns) === 'average') {
      lines.push('An outlying row mean flags (and excludes or removes) every replicate in that row');
    }
    return lines;
  },
  validate: (d, ctx) => {
    const problem = columnTableProblem(ctx, 'Identifying outliers', d.columnIds);
    if (problem) return problem;
    if (d.method === 'rout' && !(qOf(d) > 0 && qOf(d) <= 50)) return 'Q must be more than 0% and at most 50%.';
    if (d.method !== 'rout' && !(alphaOf(d) > 0 && alphaOf(d) < 1)) return 'Alpha must be between 0 and 1.';
    return null;
  },
  name: (_d, ctx) => `Outliers of ${ctx.table.name}`,
  finalize: (d, ctx): AnalysisSpec => {
    const columnIds = chosenColumnIds(ctx, d.columnIds);
    const subcolumns = effectiveSubcolumns(ctx.table, d.subcolumns);
    const out: OutliersAnalysisSpec = {
      kind: 'outliers',
      method: d.method,
      ...(d.method === 'rout' ? { qPercent: qOf(d) } : { alpha: alphaOf(d) }),
      ...(columnIds ? { columnIds } : {}),
      ...(subcolumns !== 'pool' ? { subcolumns } : {}),
      ...(d.cleanedTable ? { cleanedTable: true } : {}),
      ...(d.autoExclude && isRawTable(ctx) ? { autoExclude: true } : {}),
    };
    return out;
  },
};
