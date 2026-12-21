import type { AnalysisSpec, CorrelationAnalysisSpec, FamilyCorrection } from '@sigcurve/stat-core';
import type { ParamsContext, ParamsFormDef, ParamsFormProps } from '../types';
import { Check, ConfidenceLevel, confidencePercent, Field, Group, Note, Question, Radio, Select } from '../widgets';
import { cleanReport, correctionLine, FamilyCorrectionChooser, OutputOptions, outputLine } from './tableOptions';

/* Parameters: Correlation (XY and Column tables) and Correlation matrix (Multiple Variables
 * tables). The catalog may pass `preset: { pairing: 'matrix' }` for "Correlation matrix". */

/** Which pairs to correlate (dialog-only; stored as columnIds and controlId). */
type Pairing = 'matrix' | 'control' | 'two';

type Draft = CorrelationAnalysisSpec & {
  pairing?: Pairing;
  pairA?: string;
  pairB?: string;
};

type Method = Draft['method'];

const X_ID = '__x__';

export interface NumericVariable {
  id: string;
  name: string;
}

/**
 * The numeric variables the engine correlates (and runs PCA on), in its order: X then each Y data
 * set (first Y value of each row) for XY tables, every column of a Column table, and the numeric
 * variables of a Multiple Variables table. `skipped` lists variables that cannot be used.
 */
export function numericVariablesOf(ctx: ParamsContext): { vars: NumericVariable[]; skipped: string[] } | null {
  const t = ctx.table;
  const nameOf = (id: string, raw: string | undefined, i: number, fallback: string) =>
    raw?.trim() || ctx.dataSets.find((d) => d.id === id)?.name || `${fallback} ${i + 1}`;
  if (t.kind === 'multiple_variables') {
    const vars = t.columns
      .map((c, i) => ({ c, i }))
      .filter(({ c }) => c.kind === 'numeric')
      .map(({ c, i }) => ({ id: c.id, name: nameOf(c.id, c.name, i, 'Variable') }));
    const skipped = t.columns
      .map((c, i) => ({ c, i }))
      .filter(({ c }) => c.kind !== 'numeric')
      .map(({ c, i }) => nameOf(c.id, c.name, i, 'Variable'));
    return { vars, skipped };
  }
  if (t.kind === 'column') {
    return { vars: t.columns.map((c, i) => ({ id: c.id, name: nameOf(c.id, c.name, i, 'Column') })), skipped: [] };
  }
  if (t.kind === 'xy') {
    return {
      vars: [
        { id: X_ID, name: t.xTitle?.trim() || 'X' },
        ...t.series.map((s, i) => ({ id: s.id, name: nameOf(s.id, s.name, i, 'Data Set') })),
      ],
      skipped: [],
    };
  }
  return null;
}

function nounOf(ctx: ParamsContext): string {
  return ctx.table.kind === 'multiple_variables' ? 'variable' : ctx.table.kind === 'column' ? 'column' : 'data set';
}

interface Resolved {
  pairing: Pairing;
  /** Variables correlated (the control first in control mode). */
  vars: NumericVariable[];
  all: NumericVariable[];
  control?: NumericVariable;
}

/** What the draft will correlate, tolerating presets and stale ids. */
function resolve(d: Draft, ctx: ParamsContext): Resolved {
  const all = numericVariablesOf(ctx)?.vars ?? [];
  const byId = new Map(all.map((v) => [v.id, v]));
  if (d.pairing === 'two') {
    const a = (d.pairA && byId.get(d.pairA)) || all[0];
    const b = (d.pairB && byId.get(d.pairB)) || all.find((v) => v.id !== a?.id);
    return { pairing: 'two', vars: [a, b].filter((v): v is NumericVariable => Boolean(v)), all };
  }
  const sel = d.columnIds && d.columnIds.length > 0 ? new Set(d.columnIds) : null;
  const picked = all.filter((v) => !sel || sel.has(v.id));
  if (d.pairing === 'control') {
    const control = (d.controlId && byId.get(d.controlId)) || all[0];
    const others = picked.filter((v) => v.id !== control?.id);
    return { pairing: 'control', vars: control ? [control, ...others] : others, all, control };
  }
  return { pairing: 'matrix', vars: picked, all };
}

function pairCount(r: Resolved): number {
  const n = r.vars.length;
  if (r.pairing === 'two') return n === 2 && r.vars[0]!.id !== r.vars[1]!.id ? 1 : 0;
  if (r.pairing === 'control') return Math.max(0, n - 1);
  return (n * (n - 1)) / 2;
}

const COEF: Record<Method, string> = {
  pearson: 'Pearson correlation coefficient (r)',
  spearman: 'Spearman nonparametric correlation coefficient (rs)',
  kendall: "Kendall's tau-b (τb)",
};

/** For XY tables: which Y value of each row is used. */
function xyNote(ctx: ParamsContext): string | null {
  const t = ctx.table;
  if (t.kind !== 'xy' || t.subcolumnCount <= 1) return null;
  return t.subcolumnFormat === 'replicates'
    ? 'Only the first Y replicate of each row is used.'
    : 'The mean in each row is used (not the SD/SEM/CI or N).';
}

/** The correction a stored spec asks for (older specs: fdrAdjust, on unless false). */
function correctionOf(d: CorrelationAnalysisSpec): FamilyCorrection {
  return d.correction ?? (d.fdrAdjust === false ? 'none' : 'bh_fdr');
}

function Body({ tab, spec, set, ctx }: ParamsFormProps<Draft>) {
  const found = numericVariablesOf(ctx);
  if (!found) {
    return (
      <div className="sc-ap-tab">
        <Note tone="warn">Correlation analyzes an XY, Column or Multiple Variables table. Choose one of those tables to analyze.</Note>
      </div>
    );
  }
  const r = resolve(spec, ctx);
  const noun = nounOf(ctx);
  const isXy = ctx.table.kind === 'xy';
  const pairs = pairCount(r);
  const alpha = spec.alpha ?? 0.05;

  if (tab === 'options') {
    const multi = pairs > 1;
    const correction = correctionOf(spec);
    return (
      <div className="sc-ap-tab">
        <Question>P value</Question>
        <Group>
          <Radio
            name="ap-corr-tails"
            value="two"
            current={spec.tails ?? 'two'}
            onChange={() => set({ tails: 'two' })}
            label="Two-tailed. Recommended."
            testId="ap-corr-two-tailed"
          />
          <Radio
            name="ap-corr-tails"
            value="one"
            current={spec.tails ?? 'two'}
            onChange={() => set({ tails: 'one' })}
            label="One-tailed."
            hint="Half the two-tailed P. Only appropriate if you predicted the sign of the correlation before collecting the data."
            testId="ap-corr-one-tailed"
          />
        </Group>

        <Question disabled={!multi}>Multiple comparisons</Question>
        <p className="sc-ap-text muted">
          {multi
            ? `${pairs} pairs are tested, so some P values will be small by chance alone.`
            : 'Only one pair is correlated, so there is nothing to correct for.'}
        </p>
        <FamilyCorrectionChooser
          name="ap-corr-mc"
          correction={multi ? correction : 'none'}
          fdrQ={spec.fdrQ ?? alpha}
          alpha={alpha}
          disabled={!multi}
          onChange={(next) =>
            set((s) => {
              const out: Draft = { ...s, correction: next.correction };
              if (next.fdrQ !== undefined) out.fdrQ = next.fdrQ;
              else delete out.fdrQ;
              return out;
            })
          }
        />

        <Question>Confidence level</Question>
        <Field label="Confidence level:">
          <ConfidenceLevel alpha={spec.alpha} onChange={(a) => set({ alpha: a })} testId="ap-corr-conf" />
        </Field>
        <p className="sc-ap-text muted">
          For the confidence interval of each correlation coefficient, and the significance threshold α ={' '}
          {Number(alpha.toFixed(4))}.
        </p>

        <Question disabled={r.vars.length < 3}>Graph</Question>
        <Check
          checked={r.vars.length >= 3 && Boolean(spec.heatMap)}
          disabled={r.vars.length < 3}
          onChange={(v) =>
            set((s) => {
              const next = { ...s };
              if (v) next.heatMap = 'r2';
              else delete next.heatMap;
              return next;
            })
          }
          label="Create a heat map of the correlation matrix."
          hint={r.vars.length < 3 ? 'Needs three or more variables.' : 'Shown with the results.'}
          testId="ap-corr-heatmap"
        />
        {spec.heatMap && r.vars.length >= 3 && (
          <Field label="Show:">
            <Select
              value={spec.heatMap}
              onChange={(v) => set({ heatMap: v })}
              options={[
                { value: 'r2', label: 'r² (strength, 0 to 1)' },
                { value: 'r', label: 'r (with its sign, −1 to 1)' },
              ]}
              width={220}
              testId="ap-corr-heatmap-value"
            />
          </Field>
        )}

        <OutputOptions report={spec.report} setReport={(rep) => set({ report: rep })} prefix="ap-corr" />
      </div>
    );
  }

  const selected = new Set(r.pairing === 'two' ? [] : r.vars.map((v) => v.id));
  const toggle = (id: string, on: boolean) => {
    const next = r.all.filter((v) => (v.id === id ? on : selected.has(v.id))).map((v) => v.id);
    set({ columnIds: next });
  };
  const choosePairing = (p: Pairing) => {
    if (p === 'two') {
      const [a, b] = r.vars.length >= 2 ? r.vars : r.all;
      set({ pairing: 'two', pairA: spec.pairA ?? a?.id, pairB: spec.pairB ?? b?.id });
    } else if (p === 'control') {
      set({ pairing: 'control', controlId: spec.controlId ?? (isXy ? X_ID : r.all[0]?.id) });
    } else {
      set({ pairing: 'matrix' });
    }
  };
  const label = (v: NumericVariable) => (v.id === X_ID ? `${v.name} (X)` : v.name);
  const varOptions = r.all.map((v) => ({ value: v.id, label: label(v) }));
  const twoOn = r.pairing === 'two';

  return (
    <div className="sc-ap-tab">
      <Question>Which pairs of {noun}s to correlate?</Question>
      <Group>
        <Radio
          name="ap-corr-pairs"
          value="matrix"
          current={r.pairing}
          onChange={choosePairing}
          label={`Correlate each ${noun} with every other ${noun} (correlation matrix).`}
          hint={isXy ? 'X counts as one of the data sets: with one Y data set this is the correlation of X with Y.' : undefined}
          testId="ap-corr-matrix"
        />
        <Radio
          name="ap-corr-pairs"
          value="control"
          current={r.pairing}
          onChange={choosePairing}
          label={isXy ? 'Compute r between X (or a control data set) and each other data set.' : `Compute r between a control ${noun} and each other ${noun}.`}
          testId="ap-corr-control"
        >
          <Field label={`Control ${noun}:`} disabled={r.pairing !== 'control'}>
            <Select
              value={r.pairing === 'control' ? r.control?.id : undefined}
              onChange={(v) => set({ pairing: 'control', controlId: v })}
              options={varOptions}
              disabled={r.pairing !== 'control'}
              width={220}
              testId="ap-corr-control-select"
            />
          </Field>
        </Radio>
        <Radio
          name="ap-corr-pairs"
          value="two"
          current={r.pairing}
          onChange={choosePairing}
          label={`Compute r between two specific ${noun}s:`}
          testId="ap-corr-two"
        >
          <div className="sc-row" style={{ gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            <Select
              value={twoOn ? r.vars[0]?.id : undefined}
              onChange={(v) => set({ pairing: 'two', pairA: v, pairB: r.vars[1]?.id })}
              options={varOptions}
              disabled={!twoOn}
              width={200}
              testId="ap-corr-pair-a"
            />
            <span className="sc-ap-text">and</span>
            <Select
              value={twoOn ? r.vars[1]?.id : undefined}
              onChange={(v) => set({ pairing: 'two', pairA: r.vars[0]?.id, pairB: v })}
              options={varOptions}
              disabled={!twoOn}
              width={200}
              testId="ap-corr-pair-b"
            />
          </div>
        </Radio>
      </Group>
      <p className="sc-ap-text">{r.pairing === 'control' ? `${noun[0]!.toUpperCase()}${noun.slice(1)}s to correlate with the control:` : `${noun[0]!.toUpperCase()}${noun.slice(1)}s in the matrix:`}</p>
      <div className="sc-ap-pairs" data-testid="ap-corr-vars">
        {r.all.map((v) => (
          <Check
            key={v.id}
            checked={selected.has(v.id) || (r.pairing === 'control' && r.control?.id === v.id)}
            disabled={twoOn || (r.pairing === 'control' && r.control?.id === v.id)}
            onChange={(on) => toggle(v.id, on)}
            label={label(v)}
            testId={`ap-corr-var-${v.id}`}
          />
        ))}
      </div>
      {found.skipped.length > 0 && (
        <p className="sc-ap-text muted">Not numeric, so not correlated: {found.skipped.join(', ')}.</p>
      )}
      {xyNote(ctx) && <p className="sc-ap-text muted">{xyNote(ctx)}</p>}

      <Question>Coefficient</Question>
      <Group>
        <Radio
          name="ap-corr-method"
          value="pearson"
          current={spec.method}
          onChange={(v) => set({ method: v })}
          label="Pearson r (values from Gaussian populations)"
          hint="Assumes both variables are sampled from (approximately) Gaussian populations. Also reports r²."
          testId="ap-corr-pearson"
        />
        <Radio
          name="ap-corr-method"
          value="spearman"
          current={spec.method}
          onChange={(v) => set({ method: v })}
          label="Spearman r (rank-based, no distribution assumed)"
          hint="Based on ranks; makes no assumption about the distribution."
          testId="ap-corr-spearman"
        />
        <Radio
          name="ap-corr-method"
          value="kendall"
          current={spec.method}
          onChange={(v) => set({ method: v })}
          label="No. Compute nonparametric Kendall's tau-b."
          hint="Also rank-based; handles many tied values well."
          testId="ap-corr-kendall"
        />
      </Group>

      <Question disabled={r.vars.length < 3}>Missing values</Question>
      <Group disabled={r.vars.length < 3}>
        <Radio
          name="ap-corr-missing"
          value="pairwise"
          current={spec.missing ?? 'pairwise'}
          onChange={() => set({ missing: 'pairwise' })}
          label="Compute each r from every row that has values for both of its variables."
          testId="ap-corr-pairwise"
        />
        <Radio
          name="ap-corr-missing"
          value="listwise"
          current={spec.missing ?? 'pairwise'}
          onChange={() => set({ missing: 'listwise' })}
          label="Exclude the entire row if any value is missing, so every r uses the same rows."
          hint={r.vars.length < 3 ? 'With two variables both choices use the same rows.' : undefined}
          testId="ap-corr-listwise"
        />
      </Group>
    </div>
  );
}

export const correlationForm: ParamsFormDef<Draft> = {
  title: 'Correlation',
  tabs: [
    { id: 'main', label: 'Correlation' },
    { id: 'options', label: 'Options' },
  ],
  defaults: (ctx) => {
    const all = numericVariablesOf(ctx)?.vars ?? [];
    const chosen = new Set(ctx.chosen.map((d) => d.id));
    // XY: X is always offered (it is not a data set in Analyze Data), so by default X vs. each Y.
    const columnIds = all.filter((v) => v.id === X_ID || chosen.has(v.id)).map((v) => v.id);
    return { kind: 'correlation', method: 'pearson', correction: 'none', alpha: 0.05, tails: 'two', missing: 'pairwise', pairing: 'matrix', columnIds };
  },
  fromSpec: (spec, ctx) => {
    if (spec.kind !== 'correlation') return correlationForm.defaults(ctx);
    const all = numericVariablesOf(ctx)?.vars ?? [];
    const known = new Set(all.map((v) => v.id));
    const ids = (spec.columnIds ?? []).filter((id) => known.has(id));
    const control = spec.controlId && known.has(spec.controlId) ? spec.controlId : undefined;
    const two = !control && ids.length === 2 && all.length > 2;
    const { fdrAdjust: _f, ...rest } = spec;
    return {
      ...rest,
      kind: 'correlation',
      method: spec.method,
      correction: correctionOf(spec),
      alpha: spec.alpha ?? 0.05,
      pairing: control ? 'control' : two ? 'two' : 'matrix',
      ...(two ? { pairA: ids[0], pairB: ids[1] } : { columnIds: ids.length > 0 ? ids : all.map((v) => v.id) }),
    };
  },
  Body,
  summary: (d, ctx) => {
    if (!numericVariablesOf(ctx)) return ['Nothing: choose an XY, Column or Multiple Variables table.'];
    const r = resolve(d, ctx);
    const noun = nounOf(ctx);
    const k = pairCount(r);
    const coef = COEF[d.method] ?? COEF.pearson;
    const alpha = d.alpha ?? 0.05;
    const lines: string[] = [];
    if (r.vars.length < 2) {
      lines.push(`${coef}: choose at least two ${noun}s`);
    } else if (r.pairing === 'control') {
      lines.push(`${coef} between ${r.vars[0]!.name} and each of ${r.vars.slice(1).map((v) => v.name).join(', ')}`);
    } else if (r.pairing === 'two' || r.vars.length === 2) {
      lines.push(`${coef} between ${r.vars[0]!.name} and ${r.vars[1]!.name}`);
    } else {
      lines.push(`${coef} for each of the ${k} pairs of ${r.vars.length} ${noun}s: ${r.vars.map((v) => v.name).join(', ')}`);
    }
    lines.push(
      `For each coefficient: ${d.tails === 'one' ? 'one-tailed P value (half the two-tailed P)' : 'two-tailed P value'}, ${confidencePercent(alpha)} confidence interval${d.method === 'pearson' ? ', r²' : ''} and the number of pairs of values`,
    );
    lines.push(
      (d.missing ?? 'pairwise') === 'listwise' && r.vars.length >= 3
        ? 'Missing values: a row is left out of every coefficient if any chosen variable is missing in it'
        : 'Missing values: each coefficient uses every row with values for both variables',
    );
    const xy = xyNote(ctx);
    if (xy) lines.push(xy);
    if (k > 1) {
      lines.push(correctionLine(correctionOf(d), alpha, d.fdrQ ?? alpha, k, 'pairs'));
    } else {
      lines.push(`P < ${alpha} is called significant`);
    }
    if (d.heatMap && r.vars.length >= 3) lines.push(`Heat map of ${d.heatMap === 'r2' ? 'r²' : 'r'} for the matrix`);
    lines.push(outputLine(d.report));
    return lines;
  },
  validate: (d, ctx) => {
    if (!numericVariablesOf(ctx)) return 'Correlation needs an XY, Column or Multiple Variables table.';
    const r = resolve(d, ctx);
    const noun = nounOf(ctx);
    if (r.pairing === 'two') {
      if (r.vars.length < 2 || r.vars[0]!.id === r.vars[1]!.id) return `Choose two different ${noun}s to correlate.`;
    } else if (r.pairing === 'control') {
      if (r.vars.length < 2) return `Choose at least one ${noun} to correlate with the control.`;
    } else if (r.vars.length < 2) {
      return `Choose at least two ${noun}s to correlate.`;
    }
    const a = d.alpha ?? 0.05;
    if (!(a > 0 && a < 1)) return 'Choose a confidence level between 0 and 100%.';
    return null;
  },
  name: (d, ctx) => {
    const r = resolve(d, ctx);
    return r.pairing === 'matrix' && r.vars.length > 2 ? `Correlation matrix of ${ctx.table.name}` : `Correlation of ${ctx.table.name}`;
  },
  finalize: (d, ctx): AnalysisSpec => {
    const r = resolve(d, ctx);
    const k = pairCount(r);
    const correction = k > 1 ? correctionOf(d) : 'none';
    const out: CorrelationAnalysisSpec = {
      kind: 'correlation',
      method: d.method ?? 'pearson',
      // fdrAdjust stays in step with the correction, for older readers of the spec.
      fdrAdjust: correction !== 'none',
      correction,
      alpha: d.alpha ?? 0.05,
    };
    if (correction === 'bh_fdr' || correction === 'by_fdr' || correction === 'bky_fdr') out.fdrQ = d.fdrQ ?? out.alpha;
    if (d.tails === 'one') out.tails = 'one';
    if (d.missing === 'listwise' && r.vars.length >= 3) out.missing = 'listwise';
    if (r.pairing === 'control' && r.control) out.controlId = r.control.id;
    const everything = r.pairing === 'matrix' && r.vars.length === r.all.length;
    if (!everything) out.columnIds = r.vars.map((v) => v.id);
    if (d.heatMap && r.vars.length >= 3) out.heatMap = d.heatMap;
    const report = cleanReport(d.report);
    if (report) out.report = report;
    return out;
  },
};
