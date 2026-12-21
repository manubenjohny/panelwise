import { getEffectiveCellValue, type AnalysisSpec, type PcaAnalysisSpec, type PcaSelectionSpec, maxOfAll } from '@sigcurve/stat-core';
import type { ParamsContext, ParamsFormDef, ParamsFormProps } from '../types';
import { Check, Field, Group, Note, NumberInput, Question, Radio, Select } from '../widgets';
import { numericVariablesOf, type NumericVariable } from './correlation';

/* Parameters: Principal Component Analysis — Prism's Data, Options and Output tabs (Prism's Graphs
 * choices are listed at the end of Output). */

type Draft = PcaAnalysisSpec;
type Tables = NonNullable<Draft['tables']>;
type Graphs = NonNullable<Draft['graphs']>;

const X_ID = '__x__';

/** The variables the draft analyzes (all numeric ones when columnIds is empty), minus a PCR response. */
function selectedVars(d: Draft, ctx: ParamsContext): NumericVariable[] {
  const all = numericVariablesOf(ctx)?.vars ?? [];
  const sel = d.columnIds && d.columnIds.length > 0 ? new Set(d.columnIds) : null;
  return all.filter((v) => (!sel || sel.has(v.id)) && v.id !== d.pcrResponseId);
}

/** Rows as the engine aligns them, and how many have a value for every chosen variable. */
function rowCounts(ctx: ParamsContext, vars: NumericVariable[]): { rows: number; complete: number } {
  const t = ctx.table;
  let rows = 0;
  if (t.kind === 'multiple_variables') rows = maxOfAll(0, t.columns.map((c) => c.values.length));
  else if (t.kind === 'column') {
    const ids = new Set(vars.map((v) => v.id));
    rows = maxOfAll(0, t.columns.filter((c) => ids.has(c.id)).map((c) => c.values.length));
  } else if (t.kind === 'xy') rows = t.xValues.length;
  if (vars.length === 0) return { rows, complete: 0 };
  let complete = 0;
  for (let r = 0; r < rows; r++) {
    const ok = vars.every((v) => {
      const x = getEffectiveCellValue(t, { columnId: v.id, subcolumnIndex: 0, rowIndex: r });
      return typeof x === 'number' && Number.isFinite(x);
    });
    if (ok) complete++;
  }
  return { rows, complete };
}

/** Columns of a Multiple Variables table of the given kinds (for graphing variables and PCR). */
function columnsOf(ctx: ParamsContext, kinds: string[]): NumericVariable[] {
  const t = ctx.table;
  if (t.kind !== 'multiple_variables') return [];
  return t.columns
    .map((c, i) => ({ c, i }))
    .filter(({ c }) => kinds.includes(c.kind))
    .map(({ c, i }) => ({ id: c.id, name: c.name?.trim() || ctx.dataSets[i]?.name || `Variable ${i + 1}` }));
}

const groupingVars = (ctx: ParamsContext) => columnsOf(ctx, ['categorical', 'ordinal']);
const continuousVars = (ctx: ParamsContext) => columnsOf(ctx, ['numeric']);
const anyVars = (ctx: ParamsContext) => columnsOf(ctx, ['numeric', 'categorical', 'ordinal', 'id']);

/** Point labels: the engine labels each point with the table's ID variable, else row titles. */
function labelSource(ctx: ParamsContext): string {
  const t = ctx.table;
  if (t.kind === 'multiple_variables') {
    const id = t.columns.find((c) => c.kind === 'id');
    if (id) return `${id.name} (the table's ID variable)`;
  }
  return t.kind === 'xy' ? 'Row titles (Row 1, 2, … where blank)' : 'Row titles (Sample 1, 2, … where blank)';
}

const TABLE_LABEL: Record<keyof Tables, string> = {
  data: 'Standardized (or centered) data',
  eigenvectors: 'Eigenvectors',
  contributionVariables: 'Contribution matrix of variables',
  correlationVariablesPcs: 'Correlation matrix between variables and PCs',
  contributionCases: 'Contribution matrix of cases',
  variableMatrix: 'Correlation (or covariance) matrix of the variables',
};
const GRAPH_LABEL: Record<keyof Graphs, string> = {
  scree: 'Scree plot',
  variance: 'Proportion of variance plot',
  loadings: 'Loadings plot',
  scores: 'PC scores plot',
  biplot: 'Biplot',
};

/** The selection a draft uses; older analyses stored only maxComponents (or nothing: all PCs). */
function selectionOf(d: Draft): PcaSelectionSpec {
  if (d.selection) return d.selection;
  if (d.maxComponents !== undefined) return { method: 'first_k', k: d.maxComponents };
  return { method: 'all' };
}

function Body({ tab, spec, set, ctx }: ParamsFormProps<Draft>) {
  const found = numericVariablesOf(ctx);
  if (!found) {
    return (
      <div className="sc-ap-tab">
        <Note tone="warn">Principal component analysis needs a Multiple Variables table. Choose one to analyze.</Note>
      </div>
    );
  }
  const vars = selectedVars(spec, ctx);
  const chosen = new Set(vars.map((v) => v.id));
  const mv = ctx.table.kind === 'multiple_variables';

  if (tab === 'options') {
    const sel = selectionOf(spec);
    const setSel = (patch: Partial<PcaSelectionSpec>) =>
      set((s) => {
        const next: Draft = { ...s, selection: { ...selectionOf(s), ...patch } };
        delete next.maxComponents;
        return next;
      });
    const eigenMode = sel.method === 'kaiser' || sel.method === 'eigenvalue' || sel.method === 'first_k';
    const top = eigenMode ? 'eigen' : sel.method;
    const centered = spec.standardize === false;
    const defaultK = Math.min(2, Math.max(1, vars.length));
    return (
      <div className="sc-ap-tab">
        <Note>
          These two choices can change the results and conclusions a lot. Unless you have a reason not to, standardize the
          data and select PCs by parallel analysis.
        </Note>
        <Question>Method</Question>
        <Group>
          <Radio
            name="ap-pca-method"
            value="standardize"
            current={centered ? 'center' : 'standardize'}
            onChange={() => set({ standardize: true })}
            label="Standardize: center and scale each variable to mean 0 and SD 1. Recommended."
            hint="PCA on the correlation matrix. Use when the variables have different units or very different spreads."
            testId="ap-pca-standardize"
          />
          <Radio
            name="ap-pca-method"
            value="center"
            current={centered ? 'center' : 'standardize'}
            onChange={() => set({ standardize: false })}
            label="Center: subtract the mean of each variable, keeping its SD."
            hint="PCA on the covariance matrix. Variables with larger SDs dominate the components, so this is rarely the right choice."
            testId="ap-pca-center"
          />
        </Group>

        <Question>Method for selecting principal components (PCs)</Question>
        <Group>
          <Radio
            name="ap-pca-select"
            value="parallel"
            current={top}
            onChange={() => setSel({ method: 'parallel' })}
            label="Parallel analysis. Recommended."
            hint="Keeps the leading PCs whose eigenvalue is above the chosen percentile of the eigenvalues of random data sets with the same size and SDs (normal, mean 0)."
            testId="ap-pca-parallel"
          >
            <Field label="Number of simulated data sets:" disabled={sel.method !== 'parallel'}>
              <NumberInput
                value={sel.simulations ?? 1000}
                onChange={(v) => setSel({ simulations: Math.max(10, Math.min(100000, Math.round(v))) })}
                min={10}
                max={100000}
                step={100}
                disabled={sel.method !== 'parallel'}
                width={90}
                testId="ap-pca-sims"
              />
            </Field>
            <Field label="Percentile of simulated eigenvalues:" disabled={sel.method !== 'parallel'}>
              <NumberInput
                value={sel.percentile ?? 95}
                onChange={(v) => setSel({ percentile: Math.max(1, Math.min(99.9, v)) })}
                min={1}
                max={99.9}
                disabled={sel.method !== 'parallel'}
                width={70}
                testId="ap-pca-percentile"
              />
            </Field>
            <Field label="Random seed:" disabled={sel.method !== 'parallel'}>
              <input
                className="sc-input"
                style={{ width: 110 }}
                value={sel.seed ?? ''}
                placeholder="Random"
                disabled={sel.method !== 'parallel'}
                data-testid="ap-pca-seed"
                onChange={(e) => {
                  const raw = e.target.value.trim();
                  const v = Math.round(Number(raw));
                  set((s) => {
                    const cur = { ...selectionOf(s) };
                    if (raw === '' || !Number.isFinite(v)) delete cur.seed;
                    else cur.seed = v;
                    const next: Draft = { ...s, selection: cur };
                    delete next.maxComponents;
                    return next;
                  });
                }}
              />
            </Field>
          </Radio>
          <Radio
            name="ap-pca-select"
            value="eigen"
            current={top}
            onChange={() => setSel({ method: centered ? 'first_k' : 'kaiser' })}
            label="Select PCs based on eigenvalues:"
            testId="ap-pca-eigen"
          >
            <Radio
              name="ap-pca-eigen"
              value="kaiser"
              current={eigenMode ? sel.method : undefined}
              onChange={() => setSel({ method: 'kaiser' })}
              disabled={!eigenMode || centered}
              label="Kaiser rule: eigenvalue greater than 1."
              hint={centered ? 'Only meaningful for standardized data.' : 'Even random data give PCs with eigenvalues above 1.'}
              testId="ap-pca-kaiser"
            />
            <Radio
              name="ap-pca-eigen"
              value="eigenvalue"
              current={eigenMode ? sel.method : undefined}
              onChange={() => setSel({ method: 'eigenvalue', cutoff: sel.cutoff ?? 1 })}
              disabled={!eigenMode}
              label="Eigenvalue greater than:"
              testId="ap-pca-cutoff-mode"
            >
              <NumberInput
                value={sel.cutoff ?? 1}
                onChange={(v) => setSel({ method: 'eigenvalue', cutoff: v })}
                disabled={sel.method !== 'eigenvalue'}
                step={0.1}
                width={80}
                testId="ap-pca-cutoff"
              />
            </Radio>
            <Radio
              name="ap-pca-eigen"
              value="first_k"
              current={eigenMode ? sel.method : undefined}
              onChange={() => setSel({ method: 'first_k', k: sel.k ?? defaultK })}
              disabled={!eigenMode}
              label="The first PCs with the largest eigenvalues. Number of PCs:"
              testId="ap-pca-first"
            >
              <NumberInput
                value={sel.k ?? defaultK}
                onChange={(v) => setSel({ method: 'first_k', k: Math.max(1, Math.round(v)) })}
                min={1}
                max={Math.max(1, vars.length)}
                step={1}
                disabled={sel.method !== 'first_k'}
                width={70}
                testId="ap-pca-k"
              />
            </Radio>
          </Radio>
          <Radio
            name="ap-pca-select"
            value="variance"
            current={top}
            onChange={() => setSel({ method: 'variance', percent: sel.percent ?? 75 })}
            label="Select PCs based on percent of total explained variance:"
            hint="The fewest PCs that together explain at least this share of the variance (75% or 80% are common)."
            testId="ap-pca-variance"
          >
            <Field label="Percent:" disabled={sel.method !== 'variance'}>
              <NumberInput
                value={sel.percent ?? 75}
                onChange={(v) => setSel({ method: 'variance', percent: Math.max(1, Math.min(100, v)) })}
                min={1}
                max={100}
                disabled={sel.method !== 'variance'}
                width={70}
                testId="ap-pca-percent"
              />
            </Field>
          </Radio>
          <Radio
            name="ap-pca-select"
            value="all"
            current={top}
            onChange={() => setSel({ method: 'all' })}
            label="Select all PCs."
            hint="One PC per variable (fewer when there are fewer rows than variables). Rarely useful."
            testId="ap-pca-all"
          />
        </Group>
        <p className="sc-ap-text muted">
          The eigenvalues of every PC are always reported; scores, loadings and the optional tables cover the selected PCs.
        </p>
      </div>
    );
  }

  if (tab === 'output') {
    const groups = groupingVars(ctx);
    const continuous = continuousVars(ctx);
    const tables = spec.tables ?? {};
    const graphs = spec.graphs ?? {};
    const colorValue = spec.groupColumnId ? `g:${spec.groupColumnId}` : spec.colorColumnId ? `c:${spec.colorColumnId}` : '';
    return (
      <div className="sc-ap-tab">
        <Question>Results</Question>
        <p className="sc-ap-text muted">
          Always reported: eigenvalues with the proportion and cumulative proportion of variance of each PC, the loadings
          (eigenvector × √eigenvalue) and the PC scores of the selected PCs.
        </p>

        <Question>Additionally report</Question>
        <Group>
          {(Object.keys(TABLE_LABEL) as Array<keyof Tables>).map((key) => (
            <Check
              key={key}
              checked={Boolean(tables[key])}
              onChange={(v) => set((s) => ({ ...s, tables: { ...s.tables, [key]: v } }))}
              label={`${TABLE_LABEL[key]}.`}
              testId={`ap-pca-table-${key}`}
            />
          ))}
        </Group>

        <Question disabled={!mv}>Additional variables for graphing</Question>
        <Field label="Labels:">
          <span className="sc-ap-text">{labelSource(ctx)}</span>
        </Field>
        <Field label="Symbol fill color:" disabled={!mv}>
          <Select
            value={colorValue}
            onChange={(v) =>
              set((s) => {
                const next = { ...s };
                delete next.groupColumnId;
                delete next.colorColumnId;
                if (v.startsWith('g:')) next.groupColumnId = v.slice(2);
                if (v.startsWith('c:')) next.colorColumnId = v.slice(2);
                return next;
              })
            }
            options={[
              { value: '', label: 'None' },
              ...groups.map((g) => ({ value: `g:${g.id}`, label: `${g.name} (groups)` })),
              ...continuous.map((g) => ({ value: `c:${g.id}`, label: `${g.name} (continuous scale)` })),
            ]}
            disabled={!mv}
            width={260}
            testId="ap-pca-color"
          />
        </Field>
        <Field label="Symbol size:" disabled={!mv}>
          <Select
            value={spec.sizeColumnId ?? ''}
            onChange={(v) =>
              set((s) => {
                const next = { ...s };
                if (v) next.sizeColumnId = v;
                else delete next.sizeColumnId;
                return next;
              })
            }
            options={[{ value: '', label: 'None' }, ...continuous.map((g) => ({ value: g.id, label: g.name }))]}
            disabled={!mv}
            width={260}
            testId="ap-pca-size"
          />
        </Field>
        <Field label="Connecting lines:" disabled={!mv}>
          <Select
            value={spec.lineColumnId ?? ''}
            onChange={(v) =>
              set((s) => {
                const next = { ...s };
                if (v) next.lineColumnId = v;
                else delete next.lineColumnId;
                return next;
              })
            }
            options={[{ value: '', label: 'None' }, ...anyVars(ctx).map((g) => ({ value: g.id, label: g.name }))]}
            disabled={!mv}
            width={260}
            testId="ap-pca-lines"
          />
        </Field>
        <p className="sc-ap-text muted">
          {mv
            ? 'Used by the PC scores plot and biplot shown with the results. Connecting lines join points that share a value of the chosen variable, in row order.'
            : 'Graphing variables need a Multiple Variables table.'}
        </p>

        <Question>Graphs</Question>
        <Group>
          {(Object.keys(GRAPH_LABEL) as Array<keyof Graphs>).map((key) => (
            <Check
              key={key}
              checked={Boolean(graphs[key])}
              onChange={(v) => set((s) => ({ ...s, graphs: { ...s.graphs, [key]: v } }))}
              label={`${GRAPH_LABEL[key]}.`}
              testId={`ap-pca-graph-${key}`}
            />
          ))}
        </Group>
        <p className="sc-ap-text muted">Shown with the results. The scree plot also shows the parallel-analysis thresholds.</p>
      </div>
    );
  }

  const { rows, complete } = rowCounts(ctx, vars);
  const responses = continuousVars(ctx);
  const toggle = (id: string, on: boolean) =>
    set({ columnIds: found.vars.filter((v) => (v.id === id ? on : chosen.has(v.id))).map((v) => v.id) });
  return (
    <div className="sc-ap-tab">
      <Question>Variables for analysis</Question>
      <p className="sc-ap-text muted">
        Choose at least two continuous variables. PCA has no response (Y) variable: every chosen variable is treated alike.
      </p>
      <div className="sc-ap-pairs" data-testid="ap-pca-vars">
        {found.vars.map((v) => (
          <Check
            key={v.id}
            checked={chosen.has(v.id)}
            disabled={v.id === spec.pcrResponseId}
            onChange={(on) => toggle(v.id, on)}
            label={v.id === X_ID ? `${v.name} (X)` : v.id === spec.pcrResponseId ? `${v.name} (PCR response)` : v.name}
            testId={`ap-pca-var-${v.id}`}
          />
        ))}
      </div>
      {found.skipped.length > 0 && (
        <p className="sc-ap-text muted">Not continuous, so not offered: {found.skipped.join(', ')}.</p>
      )}
      <p className="sc-ap-text muted" data-testid="ap-pca-rows">
        {complete} of {rows} row{rows === 1 ? '' : 's'} have a value for every chosen variable. Rows with a missing value are
        left out.
      </p>
      {vars.length >= 2 && complete < 3 && (
        <Note tone="warn">PCA needs at least three rows with a value for every chosen variable.</Note>
      )}

      <Question disabled={!mv}>Principal Component Regression</Question>
      <Check
        checked={Boolean(spec.pcrResponseId)}
        disabled={!mv || responses.length < 3}
        onChange={(v) =>
          set((s) => {
            const next = { ...s };
            if (v) next.pcrResponseId = responses[responses.length - 1]?.id;
            else delete next.pcrResponseId;
            return next;
          })
        }
        label="Perform Principal Component Regression (PCR)."
        hint={
          mv
            ? 'Fits a multiple linear regression of a dependent variable on the selected PC scores, and reports the coefficients for the original variables. The dependent variable is left out of the PCA.'
            : 'Needs a Multiple Variables table.'
        }
        testId="ap-pca-pcr"
      />
      {spec.pcrResponseId && (
        <Field label="Dependent (Y) variable:">
          <Select
            value={spec.pcrResponseId}
            onChange={(v) => set({ pcrResponseId: v })}
            options={responses.map((g) => ({ value: g.id, label: g.name }))}
            width={220}
            testId="ap-pca-pcr-y"
          />
        </Field>
      )}
    </div>
  );
}

function selectionLine(sel: PcaSelectionSpec, maxK: number, standardize: boolean, seedLater: boolean): string {
  switch (sel.method) {
    case 'parallel':
      return `PCs selected by parallel analysis: ${sel.simulations ?? 1000} simulated normal data sets, keeping the leading PCs whose eigenvalue exceeds the ${sel.percentile ?? 95}th percentile of the simulated eigenvalues (${sel.seed !== undefined ? `random seed ${sel.seed}` : seedLater ? 'random seed chosen and stored when you click OK' : 'random seed 1'})`;
    case 'kaiser':
      return `PCs with an eigenvalue greater than 1 (Kaiser rule${standardize ? '' : '; the data are only centered'})`;
    case 'eigenvalue':
      return `PCs with an eigenvalue greater than ${sel.cutoff ?? 1}`;
    case 'variance':
      return `The fewest PCs that together explain at least ${sel.percent ?? 75}% of the variance`;
    case 'first_k': {
      const k = Math.max(1, Math.min(sel.k ?? 2, maxK || (sel.k ?? 2)));
      return `The first ${k} principal component${k === 1 ? '' : 's'} (largest eigenvalues)`;
    }
    default:
      return `All principal components${maxK ? ` (${maxK})` : ''}`;
  }
}

export const pcaForm: ParamsFormDef<Draft> = {
  title: 'Principal component analysis',
  tabs: [
    { id: 'data', label: 'Data' },
    { id: 'options', label: 'Options' },
    { id: 'output', label: 'Output' },
  ],
  defaults: (ctx) => {
    const all = numericVariablesOf(ctx)?.vars ?? [];
    const chosen = new Set(ctx.chosen.map((d) => d.id));
    const picked = all.filter((v) => v.id === X_ID || chosen.has(v.id)).map((v) => v.id);
    return {
      kind: 'pca',
      columnIds: picked,
      standardize: true,
      // Prism's recommended selection.
      selection: { method: 'parallel', simulations: 1000, percentile: 95 },
      graphs: { scree: true, scores: true },
    };
  },
  fromSpec: (spec, ctx) => {
    if (spec.kind !== 'pca') return pcaForm.defaults(ctx);
    const all = numericVariablesOf(ctx)?.vars ?? [];
    const known = new Set(all.map((v) => v.id));
    const ids = (spec.columnIds ?? []).filter((id) => known.has(id));
    const out: Draft = {
      ...spec,
      kind: 'pca',
      columnIds: ids.length > 0 ? ids : all.filter((v) => v.id !== spec.pcrResponseId).map((v) => v.id),
      selection: selectionOf(spec),
    };
    delete out.maxComponents;
    if (out.standardize === undefined) out.standardize = true;
    return out;
  },
  Body,
  summary: (d, ctx) => {
    if (!numericVariablesOf(ctx)) return ['Nothing: choose a Multiple Variables table.'];
    const vars = selectedVars(d, ctx);
    const { complete } = rowCounts(ctx, vars);
    const maxK = Math.min(complete, vars.length);
    const standardize = d.standardize !== false;
    const lines = [
      `Principal component analysis (singular value decomposition) of ${vars.length} variable${vars.length === 1 ? '' : 's'}${vars.length ? ` (${vars.map((v) => v.name).join(', ')})` : ''}, using the ${complete} row${complete === 1 ? '' : 's'} with no missing value`,
    ];
    lines.push(
      standardize
        ? 'Standardized data: each variable centered and scaled to SD 1 (PCA on the correlation matrix)'
        : 'Centered data: each variable minus its mean, SD unchanged (PCA on the covariance matrix)',
    );
    lines.push(selectionLine(selectionOf(d), maxK, standardize, true));
    lines.push('Eigenvalues and proportion of variance of every PC; loadings and PC scores of the selected PCs');
    const t = d.tables ?? {};
    const extra = (Object.keys(TABLE_LABEL) as Array<keyof Tables>).filter((k) => t[k]).map((k) => TABLE_LABEL[k].toLowerCase());
    if (extra.length) lines.push(`Also: ${extra.join('; ')}`);
    const y = d.pcrResponseId ? continuousVars(ctx).find((v) => v.id === d.pcrResponseId) : undefined;
    if (y) {
      lines.push(
        `Principal component regression of ${y.name} on the selected PC scores (rows missing ${y.name} skipped), with coefficients, SE, 95% CI and P for the intercept and each original variable, R² and the ANOVA F test`,
      );
    }
    const g = (Object.keys(GRAPH_LABEL) as Array<keyof Graphs>).filter((k) => d.graphs?.[k]).map((k) => GRAPH_LABEL[k].toLowerCase());
    if (g.length) lines.push(`Graphs: ${g.join(', ')}`);
    const group = d.groupColumnId ? groupingVars(ctx).find((x) => x.id === d.groupColumnId) : undefined;
    const color = d.colorColumnId ? continuousVars(ctx).find((x) => x.id === d.colorColumnId) : undefined;
    const size = d.sizeColumnId ? continuousVars(ctx).find((x) => x.id === d.sizeColumnId) : undefined;
    const line = d.lineColumnId ? anyVars(ctx).find((x) => x.id === d.lineColumnId) : undefined;
    if (group) lines.push(`Points colored by the groups of ${group.name}`);
    if (color) lines.push(`Points shaded by ${color.name}`);
    if (size) lines.push(`Symbol size proportional to ${size.name}`);
    if (line) lines.push(`Points with the same ${line.name} joined in row order`);
    return lines;
  },
  validate: (d, ctx) => {
    if (!numericVariablesOf(ctx)) return 'Principal component analysis needs a Multiple Variables table.';
    if (selectedVars(d, ctx).length < 2) return 'Choose at least two continuous variables.';
    const sel = selectionOf(d);
    if (sel.method === 'first_k' && !(Number.isInteger(sel.k) && (sel.k ?? 0) >= 1))
      return 'Enter a whole number of principal components (1 or more).';
    if (sel.method === 'parallel' && !((sel.percentile ?? 95) > 0 && (sel.percentile ?? 95) < 100))
      return 'Enter a percentile between 0 and 100.';
    return null;
  },
  name: (_d, ctx) => `PCA of ${ctx.table.name}`,
  finalize: (d, ctx): AnalysisSpec => {
    const all = numericVariablesOf(ctx)?.vars ?? [];
    const vars = selectedVars(d, ctx);
    const out: PcaAnalysisSpec = { kind: 'pca', standardize: d.standardize !== false };
    if (vars.length !== all.length) out.columnIds = vars.map((v) => v.id);
    const sel = { ...selectionOf(d) };
    // A stored seed makes the parallel analysis reproducible every time the workspace is recomputed.
    if (sel.method === 'parallel' && sel.seed === undefined) sel.seed = Math.floor(Math.random() * 2147483647);
    out.selection = sel;
    if (d.groupColumnId && groupingVars(ctx).some((g) => g.id === d.groupColumnId)) out.groupColumnId = d.groupColumnId;
    const cont = new Set(continuousVars(ctx).map((v) => v.id));
    if (d.colorColumnId && cont.has(d.colorColumnId)) out.colorColumnId = d.colorColumnId;
    if (d.sizeColumnId && cont.has(d.sizeColumnId)) out.sizeColumnId = d.sizeColumnId;
    if (d.lineColumnId && anyVars(ctx).some((v) => v.id === d.lineColumnId)) out.lineColumnId = d.lineColumnId;
    if (d.pcrResponseId && cont.has(d.pcrResponseId)) {
      out.pcrResponseId = d.pcrResponseId;
      if (!out.columnIds) out.columnIds = vars.map((v) => v.id);
    }
    const tables = Object.fromEntries(Object.entries(d.tables ?? {}).filter(([, v]) => v));
    if (Object.keys(tables).length) out.tables = tables;
    const graphs = Object.fromEntries(Object.entries(d.graphs ?? {}).filter(([, v]) => v));
    if (Object.keys(graphs).length) out.graphs = graphs;
    return out;
  },
};
