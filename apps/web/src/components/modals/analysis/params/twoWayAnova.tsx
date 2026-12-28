import { xyTableAsGrouped, type AnalysisSpec, type GroupedTable, type PostHocSpec, type RemlMixedSpec, type TwoWayAnovaSpec, maxOfAll } from '@sigcurve/stat-core';
import type { ParamsContext, ParamsFormDef, ParamsFormProps } from '../types';
import {
  MultipleComparisonOptions,
  MultipleComparisonsTab,
  ReportOptionsSection,
  ResidualsTab,
  methodLabel,
  type CompareMode,
  type ComparisonKind,
  type Level,
} from '../sharedTabs';
import { Check, DataArrangement, Field, Group, Note, Question, Radio } from '../widgets';
import { uniqueNames } from '../dataSets';

/* Parameters: Two-Way ANOVA (or Mixed Model) — Prism's six tabs. */

type Draft = TwoWayAnovaSpec;

const KINDS: ComparisonKind[] = [
  { value: 'main_columns', label: 'Compare column means (main column effect)', howMany: true },
  { value: 'main_rows', label: 'Compare row means (main row effect)', howMany: true },
  { value: 'all_pairs', label: 'Compare cell means regardless of rows and columns', howMany: false },
  { value: 'within_rows', label: 'Within each row, compare columns (simple effects within rows)', howMany: true },
  { value: 'within_columns', label: 'Within each column, compare rows (simple effects within columns)', howMany: true },
];

/** The table as rows × data sets; on XY data each X value is a row, as in Prism. */
export function grouped(ctx: ParamsContext): GroupedTable | null {
  if (ctx.table.kind === 'grouped') return ctx.table as GroupedTable;
  if (ctx.table.kind === 'xy') return xyTableAsGrouped(ctx.table);
  return null;
}

/** Row and column levels exactly as the engine names them (blank → "Row 3", repeats → "Dose (2)"). */
function levels(ctx: ParamsContext): { rows: Level[]; cols: Level[] } {
  const t = grouped(ctx);
  if (!t) return { rows: [], cols: [] };
  const chosen = new Set(ctx.chosen.map((d) => d.id));
  const groups = t.groups.filter((g) => chosen.has(g.id));
  const nRows = maxOfAll(t.rowLabels.length, groups.flatMap((g) => g.subcolumns.map((sc) => sc.length)), 0);
  const rowNames = uniqueNames(Array.from({ length: nRows }, (_, r) => t.rowLabels[r]), 'Row');
  const hasData = (r: number) =>
    groups.some((g) => g.subcolumns.some((sc) => typeof sc[r] === 'number' && Number.isFinite(sc[r] as number)));
  const rows = rowNames.map((n, r) => ({ id: n, name: n, r })).filter((x) => hasData(x.r)).map(({ id, name }) => ({ id, name }));
  const cols = uniqueNames(groups.map((g) => g.name), 'Data set').map((n) => ({ id: n, name: n }));
  return { rows, cols };
}

/** Whether any cell holds two or more values (or N ≥ 2 for Mean/SD/N data). */
function hasReplicates(ctx: ParamsContext): boolean {
  const t = grouped(ctx);
  if (!t) return false;
  const chosen = new Set(ctx.chosen.map((d) => d.id));
  const groups = t.groups.filter((g) => chosen.has(g.id));
  if (t.subcolumnFormat !== 'replicates') {
    return groups.some((g) => (g.subcolumns[2] ?? []).some((n) => typeof n === 'number' && n >= 2));
  }
  const nRows = maxOfAll(0, groups.flatMap((g) => g.subcolumns.map((sc) => sc.length)));
  for (const g of groups) {
    for (let r = 0; r < nRows; r++) {
      let n = 0;
      for (const sc of g.subcolumns) if (typeof sc[r] === 'number' && Number.isFinite(sc[r] as number)) n++;
      if (n >= 2) return true;
    }
  }
  return false;
}

/** A row with data but an empty subcolumn somewhere: repeated-measures ANOVA would drop subjects. */
function hasMissing(ctx: ParamsContext): boolean {
  const t = grouped(ctx);
  if (!t) return false;
  const chosen = new Set(ctx.chosen.map((d) => d.id));
  const groups = t.groups.filter((g) => chosen.has(g.id));
  const nRows = maxOfAll(0, groups.flatMap((g) => g.subcolumns.map((sc) => sc.length)));
  for (let r = 0; r < nRows; r++) {
    const cells = groups.flatMap((g) => g.subcolumns.map((sc) => sc[r]));
    const filled = cells.filter((v) => typeof v === 'number' && Number.isFinite(v as number)).length;
    if (filled > 0 && filled < cells.length) return true;
  }
  return false;
}

const isRm = (d: Draft) => d.method !== 'ordinary_type3';

/** A table of means with SD, SEM or CI and N: it has no individual values, so no residuals. */
function isSummaryTable(ctx: ParamsContext): boolean {
  const t = grouped(ctx);
  return Boolean(t && t.subcolumnFormat !== 'replicates');
}

/** Repeated measures run as a mixed-effects model when chosen, when values are missing ("It
 * depends"), or when multiple comparisons are wanted (they come from the mixed model). */
function usesMixedModel(d: Draft, ctx: ParamsContext): boolean {
  if (!isRm(d)) return false;
  const how = d.rmMethod ?? 'auto';
  return how === 'mixed' || (how === 'auto' && hasMissing(ctx)) || Boolean(d.postHoc);
}

function compareOf(d: Draft): CompareMode {
  return d.postHoc?.compare ?? 'all_pairs';
}

function Body({ tab, spec, set, ctx }: ParamsFormProps<Draft>) {
  const t = grouped(ctx);
  const replicateLayout = Boolean(t && t.subcolumnFormat === 'replicates' && t.subcolumnCount >= 2);
  const reps = hasReplicates(ctx);
  const rm = isRm(spec);
  const rowsMatched = spec.method === 'rm_row' || spec.method === 'rm_both';
  const colsMatched = spec.method === 'rm_column' || spec.method === 'rm_both';
  const setMatching = (rows: boolean, cols: boolean) =>
    set({ method: rows && cols ? 'rm_both' : rows ? 'rm_row' : cols ? 'rm_column' : 'ordinary_type3' });
  const setPostHoc = (ph: PostHocSpec | undefined) => set((s) => ({ ...s, postHoc: ph }));
  const names = ctx.chosen.map((d) => d.name);
  const lv = levels(ctx);

  if (tab === 'model') {
    return (
      <div className="sc-ap-tab">
        <Question>Data arrangement</Question>
        <DataArrangement kind={ctx.table.kind === 'xy' ? 'xy' : 'grouped'} subcolumns={t?.subcolumnCount ?? 2} dataSetNames={names} />
        {ctx.table.kind === 'xy' && (
          <Note>On this XY table each X value is a row: X is the row factor ({t?.rowFactorName}) and the data sets are the columns.</Note>
        )}
        <Question disabled={!replicateLayout}>Matching by which factor(s)?</Question>
        <Group disabled={!replicateLayout}>
          <Check
            checked={colsMatched}
            onChange={(v) => setMatching(rowsMatched, v)}
            label="Each column represents a different time point, so matched values are spread across a row."
            testId="ap-2w-match-cols"
          />
          <Check
            checked={rowsMatched}
            onChange={(v) => setMatching(v, colsMatched)}
            label="Each row represents a different time point, so matched values are stacked into a subcolumn."
            testId="ap-2w-match-rows"
          />
        </Group>
        {!replicateLayout && (
          <p className="sc-ap-text muted">
            Matching needs each subject's values entered as replicates in subcolumns (not Mean/SD/N).
          </p>
        )}
        <Question>Include interaction term?</Question>
        <Group>
          <Radio
            name="ap-2w-inter"
            value="no"
            current={spec.includeInteraction === false || !reps ? 'no' : 'yes'}
            onChange={() => set({ includeInteraction: false })}
            label="No. Fit a main effects only model (column effect and row effect only)."
            testId="ap-2w-inter-no"
          />
          <Radio
            name="ap-2w-inter"
            value="yes"
            current={spec.includeInteraction === false || !reps ? 'no' : 'yes'}
            onChange={() => set({ includeInteraction: true })}
            disabled={!reps}
            label="Yes. Fit a full model (column effect, row effect, and column/row interaction effect)."
            hint={!reps ? 'Each cell has only one value, so the interaction cannot be separated from random scatter.' : undefined}
            testId="ap-2w-inter-yes"
          />
        </Group>
        <Question disabled={!rm}>Assume sphericity (equal variability of differences)?</Question>
        <Group disabled={!rm}>
          <Radio
            name="ap-2w-sph"
            value="geisser_greenhouse"
            current={rm ? (spec.sphericityCorrection === 'none' ? 'none' : 'geisser_greenhouse') : undefined}
            onChange={() => set({ sphericityCorrection: 'geisser_greenhouse' })}
            label="No. Use the Geisser–Greenhouse correction. Recommended."
            testId="ap-2w-gg"
          />
          <Radio
            name="ap-2w-sph"
            value="none"
            current={rm ? (spec.sphericityCorrection === 'none' ? 'none' : 'geisser_greenhouse') : undefined}
            onChange={() => set({ sphericityCorrection: 'none' })}
            label="Yes. No correction."
          />
        </Group>
      </div>
    );
  }

  if (tab === 'rm') {
    return (
      <div className="sc-ap-tab">
        <Note>
          Analyses of repeated-measures data can be reported in two ways.
          <br />– ANOVA (partition sum-of-squares). This is the same as the general linear model (GLM).
          <br />– Mixed-effects model. This uses the restricted maximum likelihood method (REML).
          <br />
          <br />
          If there are no missing values, the two approaches give the same main results (F and P values). But
          the methods are very different, so the other reported results differ.
        </Note>
        <Question disabled={!rm}>Analyze using which method</Question>
        <Group disabled={!rm}>
          <Radio
            name="ap-2w-rmm"
            value="glm"
            current={rm ? (spec.rmMethod ?? 'auto') : undefined}
            onChange={(v) => set({ rmMethod: v })}
            label="Repeated measures ANOVA (based on GLM)."
            hint="Requires balanced data (no missing values)."
            testId="ap-2w-rm-glm"
          />
          <Radio
            name="ap-2w-rmm"
            value="mixed"
            current={rm ? (spec.rmMethod ?? 'auto') : undefined}
            onChange={(v) => set({ rmMethod: v })}
            label="Mixed-effects model."
            hint="Results are presented in a format different than ANOVA. Works fine with missing values."
            testId="ap-2w-rm-mixed"
          />
          <Radio
            name="ap-2w-rmm"
            value="auto"
            current={rm ? (spec.rmMethod ?? 'auto') : undefined}
            onChange={(v) => set({ rmMethod: v })}
            label="It depends."
            hint="Use ANOVA if there are no missing values. Use the mixed-effects model if there are missing values."
            testId="ap-2w-rm-auto"
          />
        </Group>
        {!rm && (
          <Note>
            These choices are available only when you entered replicate data into subcolumns, and choose a
            repeated-measures design on the first (Model) tab.
          </Note>
        )}
        {rm && spec.postHoc && (spec.rmMethod ?? 'auto') === 'glm' && (
          <Note tone="warn">
            Multiple comparisons after repeated measures are computed from the mixed-effects model, so the mixed
            model will be fit. With no missing values its F and P values match the ANOVA.
          </Note>
        )}
      </div>
    );
  }

  if (tab === 'names') {
    return (
      <div className="sc-ap-tab">
        <Question>Data arrangement</Question>
        <DataArrangement kind="grouped" subcolumns={t?.subcolumnCount ?? 2} dataSetNames={names} />
        <Question>Factor names</Question>
        <Field label="Name the factor that defines the columns:">
          <input
            className="sc-input"
            style={{ width: 240 }}
            value={spec.columnFactorName ?? ''}
            placeholder="Column Factor"
            data-testid="ap-2w-colname"
            onChange={(e) => set({ columnFactorName: e.target.value })}
          />
        </Field>
        <Field label="Name the factor that defines the rows:">
          <input
            className="sc-input"
            style={{ width: 240 }}
            value={spec.rowFactorName ?? ''}
            placeholder="Row Factor"
            data-testid="ap-2w-rowname"
            onChange={(e) => set({ rowFactorName: e.target.value })}
          />
        </Field>
        <Field label="Name of matched set (i.e. person or block):" disabled={!rm}>
          <input
            className="sc-input"
            style={{ width: 240 }}
            value={spec.subjectName ?? ''}
            placeholder="Subject"
            disabled={!rm}
            onChange={(e) => set({ subjectName: e.target.value })}
          />
        </Field>
      </div>
    );
  }

  if (tab === 'mc') {
    return (
      <MultipleComparisonsTab
        postHoc={spec.postHoc}
        setPostHoc={setPostHoc}
        kinds={KINDS}
        context="ordinary"
        familyIsCompare={false}
        levelsFor={(f) => (f === 'main_rows' || f === 'within_columns' ? lv.rows : f === 'all_pairs' ? [...lv.rows, ...lv.cols] : lv.cols)}
        levelNoun={(f) => (f === 'main_rows' || f === 'within_columns' ? 'row' : f === 'all_pairs' ? 'cell' : 'column')}
      />
    );
  }

  if (tab === 'options') {
    return (
      <div className="sc-ap-tab">
        <MultipleComparisonOptions
          postHoc={spec.postHoc}
          setPostHoc={setPostHoc}
          compare={spec.postHoc?.family === 'all_pairs' ? 'all_pairs' : compareOf(spec)}
          context="ordinary"
        />
        <ReportOptionsSection
          report={spec.report}
          setReport={(r) => set({ report: r })}
          meansLabel="Show cell/row/column/grand means."
        />
      </div>
    );
  }

  return (
    <ResidualsTab
      residuals={spec.residuals}
      setResiduals={(r) => set({ residuals: r })}
      unavailable={
        rm
          ? 'Residual diagnostics are available for ordinary (not repeated-measures) two-way ANOVA.'
          : isSummaryTable(ctx)
            ? 'Residual checks need the individual values. This table holds means with SD, SEM or CI and N, so they cannot be run.'
            : undefined
      }
    />
  );
}

function comparisonLine(ph: PostHocSpec): string {
  const kind = KINDS.find((k) => k.value === ph.family)?.label ?? 'Multiple comparisons';
  const how =
    ph.family === 'all_pairs'
      ? ''
      : ph.compare === 'vs_control'
        ? ', each vs. a control'
        : ph.compare === 'selected_pairs'
          ? `, ${ph.selectedPairs?.length ?? 0} chosen pair(s)`
          : '';
  return `${kind}${how}: ${methodLabel(ph.method)} test${ph.swapDirection ? ' (direction swapped)' : ''}`;
}

export const twoWayAnovaForm: ParamsFormDef<Draft> = {
  title: 'Two-way ANOVA',
  tabs: [
    { id: 'model', label: 'Model' },
    { id: 'rm', label: 'Repeated measures' },
    { id: 'names', label: 'Factor names' },
    { id: 'mc', label: 'Comparisons' },
    { id: 'options', label: 'Options' },
    { id: 'residuals', label: 'Model checks' },
  ],
  defaults: (ctx) => {
    const t = grouped(ctx);
    return {
      kind: 'two_way_anova',
      method: 'ordinary_type3',
      includeInteraction: true,
      sphericityCorrection: 'geisser_greenhouse',
      rmMethod: 'auto',
      alpha: 0.05,
      columnFactorName: ctx.table.kind === 'xy' ? '' : (t?.columnFactorName ?? ''),
      rowFactorName: ctx.table.kind === 'xy' ? '' : (t?.rowFactorName ?? ''),
    };
  },
  fromSpec: (spec, ctx) => {
    if (spec.kind === 'two_way_anova') return { ...spec };
    if (spec.kind === 'reml_mixed') {
      const method =
        spec.design === 'two_way_rm_row' ? 'rm_row' : spec.design === 'two_way_rm_column' ? 'rm_column' : 'rm_both';
      return {
        ...twoWayAnovaForm.defaults(ctx),
        method,
        rmMethod: 'mixed',
        sphericityCorrection: spec.dfMethod === 'geisser_greenhouse' ? 'geisser_greenhouse' : 'none',
        postHoc: spec.postHoc,
        alpha: spec.alpha,
        columnIds: spec.columnIds,
        rowFactorName: spec.rowFactorName,
        columnFactorName: spec.columnFactorName,
        report: spec.report,
      };
    }
    return twoWayAnovaForm.defaults(ctx);
  },
  Body,
  summary: (d, ctx) => {
    const lines: string[] = [];
    const reps = hasReplicates(ctx);
    const mainOnly = d.includeInteraction === false || !reps;
    if (!isRm(d)) {
      lines.push(mainOnly ? 'Ordinary two-way ANOVA, main effects only (no interaction term)' : 'Ordinary two-way ANOVA');
    } else {
      const which =
        d.method === 'rm_row'
          ? 'matched values stacked in subcolumns (row factor repeated)'
          : d.method === 'rm_column'
            ? 'matched values spread across rows (column factor repeated)'
            : 'both factors repeated';
      if (usesMixedModel(d, ctx)) {
        const why =
          (d.rmMethod ?? 'auto') === 'mixed'
            ? ''
            : d.postHoc && !hasMissing(ctx)
              ? ' (fit so multiple comparisons can be made)'
              : ' (some values are missing)';
        lines.push(`Two-way mixed-effects model (REML), ${which}${why}`);
      } else {
        lines.push(`Two-way repeated-measures ANOVA, ${which}`);
      }
      lines.push(
        d.sphericityCorrection === 'none'
          ? 'Sphericity assumed (no correction)'
          : 'Geisser–Greenhouse correction for lack of sphericity',
      );
    }
    if (d.postHoc) lines.push(comparisonLine(d.postHoc));
    const res = d.residuals;
    if (!isRm(d) && !isSummaryTable(ctx) && res) {
      const g = [res.residualPlot && 'residual plot', res.homoscedasticityPlot && 'homoscedasticity plot', res.qqPlot && 'QQ plot'].filter(Boolean);
      if (g.length) lines.push(`Graphs: ${g.join(', ')}`);
      if (res.normalityTests) lines.push('Normality tests of the residuals');
      if (res.spearmanHeteroscedasticity) lines.push("Spearman's test for heteroscedasticity");
    }
    return lines;
  },
  validate: (d, ctx) => {
    if (!grouped(ctx)) return 'Two-way ANOVA needs a Grouped or XY data table.';
    const lv = levels(ctx);
    if (lv.cols.length < 2) return 'Choose at least two data sets (columns) to analyze.';
    if (lv.rows.length < 2) return 'Enter values in at least two rows.';
    if (d.postHoc?.family !== undefined && d.postHoc.compare === 'selected_pairs' && d.postHoc.family !== 'all_pairs' && !(d.postHoc.selectedPairs?.length))
      return 'Tick at least one pair to compare on the Comparisons tab.';
    return null;
  },
  name: (_d, ctx) => `Two-way ANOVA of ${ctx.table.name}`,
  finalize: (d, ctx): AnalysisSpec => {
    const all = ctx.chosen.length === ctx.dataSets.length;
    const columnIds = all ? undefined : ctx.chosen.map((x) => x.id);
    const rowFactorName = d.rowFactorName?.trim() || undefined;
    const columnFactorName = d.columnFactorName?.trim() || undefined;
    if (usesMixedModel(d, ctx)) {
      const reml: RemlMixedSpec = {
        kind: 'reml_mixed',
        design: d.method === 'rm_row' ? 'two_way_rm_row' : d.method === 'rm_column' ? 'two_way_rm_column' : 'two_way_rm_both',
        dfMethod: d.sphericityCorrection === 'none' ? 'satterthwaite' : 'geisser_greenhouse',
        alpha: d.alpha ?? 0.05,
        ...(d.postHoc ? { postHoc: d.postHoc } : {}),
        ...(columnIds ? { columnIds } : {}),
        ...(rowFactorName ? { rowFactorName } : {}),
        ...(columnFactorName ? { columnFactorName } : {}),
        ...(d.report ? { report: d.report } : {}),
      };
      return reml;
    }
    const out: TwoWayAnovaSpec = {
      ...d,
      includeInteraction: d.includeInteraction === false || !hasReplicates(ctx) ? false : true,
      columnIds,
      rowFactorName,
      columnFactorName,
    };
    if (isRm(out) || isSummaryTable(ctx)) delete out.residuals;
    if (!columnIds) delete out.columnIds;
    if (!rowFactorName) delete out.rowFactorName;
    if (!columnFactorName) delete out.columnFactorName;
    return out;
  },
};
