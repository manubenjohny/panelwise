import type { ReactNode } from 'react';
import type { PostHocMethod, PostHocSpec, ReportOptions, ResidualOptions } from '@sigcurve/stat-core';
import { Check, Field, Group, Note, Question, Radio, ResidualGraphCard, Select } from './widgets';

/* Tabs shared by the ANOVA-family parameter dialogs: Multiple Comparisons, Options and Residuals,
 * laid out as in Prism. */

export type CompareMode = 'all_pairs' | 'vs_control' | 'selected_pairs';
/** Which follow-up tests are valid: after ordinary ANOVA, Welch/Brown–Forsythe ANOVA, or a rank test. */
export type McContext = 'ordinary' | 'welch' | 'nonparametric';
type McApproach = 'hypothesis' | 'fdr' | 'none';

const LABEL: Record<PostHocMethod, string> = {
  tukey: 'Tukey',
  dunnett: 'Dunnett',
  sidak: 'Šídák',
  holm_sidak: 'Holm–Šídák',
  bonferroni: 'Bonferroni',
  games_howell: 'Games–Howell (large samples)',
  dunnett_t3: "Dunnett's T3 (n < 50 per group)",
  tamhane_t2: "Tamhane's T2",
  dunn: "Dunn's test",
  bh_fdr: 'Original FDR method of Benjamini and Hochberg',
  bky_fdr: 'Two-stage step-up method of Benjamini, Krieger and Yekutieli',
  by_fdr: 'Two-stage method of Benjamini and Yekutieli (any dependence)',
  fisher_lsd: "Fisher's LSD test",
};

/** Tests offered for each approach, recommended first (Prism's recommendations). */
export function testsFor(approach: McApproach, compare: CompareMode, context: McContext): PostHocMethod[] {
  // After Welch/Brown–Forsythe ANOVA the FDR and uncorrected choices use Welch t tests; after a
  // rank test they use uncorrected Dunn's P values — as in Prism.
  if (context === 'nonparametric' && approach === 'hypothesis') return ['dunn'];
  if (context === 'welch' && approach === 'hypothesis') return ['dunnett_t3', 'games_howell', 'tamhane_t2'];
  if (approach === 'fdr') return ['bky_fdr', 'bh_fdr', 'by_fdr'];
  if (approach === 'none') return ['fisher_lsd'];
  if (compare === 'all_pairs') return ['tukey', 'bonferroni', 'sidak', 'holm_sidak'];
  if (compare === 'vs_control') return ['dunnett', 'bonferroni', 'sidak', 'holm_sidak'];
  return ['sidak', 'bonferroni', 'holm_sidak'];
}

export function approachOf(method: PostHocMethod | undefined): McApproach {
  if (method === 'bh_fdr' || method === 'bky_fdr' || method === 'by_fdr') return 'fdr';
  if (method === 'fisher_lsd') return 'none';
  return 'hypothesis';
}

export function methodLabel(method: PostHocMethod, context: McContext = 'ordinary'): string {
  return labelIn(method, context).replace(/ \(.*\)$/, '');
}

/** A test's name where it is offered: "uncorrected" means Dunn's or Welch t, not Fisher's LSD. */
function labelIn(method: PostHocMethod, context: McContext): string {
  if (method === 'fisher_lsd' && context === 'nonparametric') return "Uncorrected Dunn's test";
  if (method === 'fisher_lsd' && context === 'welch') return "Unpaired t test with Welch's correction";
  return LABEL[method];
}

/** Keep the chosen test valid when the comparison kind or the test's context changes. */
export function coercePostHoc(ph: PostHocSpec, compare: CompareMode, context: McContext): PostHocSpec {
  let approach = approachOf(ph.method);
  if (testsFor(approach, compare, context).length === 0) approach = 'hypothesis';
  const allowed = testsFor(approach, compare, context);
  const method = allowed.includes(ph.method) ? ph.method : allowed[0]!;
  return { ...ph, method };
}

export interface ComparisonKind {
  /** Stored as postHoc.family; 'none' means no multiple comparisons. */
  value: string;
  label: string;
  /** Whether "How many comparisons?" applies (each vs every other / vs control / chosen pairs). */
  howMany: boolean;
}

export interface Level {
  id: string;
  name: string;
}

/**
 * Multiple Comparisons tab. One-way ANOVA stores the "how many" choice in postHoc.family; two-way
 * ANOVA stores the slice (within rows, main column effect…) in family and the choice in compare.
 */
export function MultipleComparisonsTab({
  postHoc,
  setPostHoc,
  kinds,
  levelsFor,
  context,
  familyIsCompare,
  levelNoun,
}: {
  postHoc: PostHocSpec | undefined;
  setPostHoc: (ph: PostHocSpec | undefined) => void;
  kinds: ComparisonKind[];
  levelsFor: (family: string) => Level[];
  context: McContext;
  /** True for one-way designs: the comparison kind is itself the compare mode. */
  familyIsCompare: boolean;
  levelNoun: (family: string) => string;
}) {
  const family = postHoc ? (postHoc.family ?? (familyIsCompare ? 'all_pairs' : 'within_rows')) : 'none';
  const kind = kinds.find((k) => k.value === family) ?? kinds[0]!;
  const compare: CompareMode = familyIsCompare
    ? ((postHoc?.family as CompareMode | undefined) ?? 'all_pairs')
    : (postHoc?.compare ?? 'all_pairs');
  const levels = postHoc ? levelsFor(family) : [];
  const noun = levelNoun(family);

  const chooseKind = (value: string) => {
    if (value === 'none') {
      setPostHoc(undefined);
      return;
    }
    const base: PostHocSpec = postHoc ?? { method: 'tukey', alpha: 0.05 };
    const nextCompare: CompareMode = familyIsCompare ? (value as CompareMode) : (base.compare ?? 'all_pairs');
    const next: PostHocSpec = {
      ...base,
      family: value as PostHocSpec['family'],
      ...(familyIsCompare ? {} : { compare: nextCompare }),
      controlGroupId: undefined,
      selectedPairs: undefined,
    };
    // A new comparison kind starts from the recommended test for it.
    setPostHoc(coercePostHoc({ ...next, method: testsFor(approachOf(base.method), nextCompare, context)[0] ?? base.method }, nextCompare, context));
  };

  const chooseCompare = (c: CompareMode) => {
    if (!postHoc) return;
    const next: PostHocSpec = familyIsCompare
      ? { ...postHoc, family: c }
      : { ...postHoc, compare: c };
    const recommended = testsFor(approachOf(postHoc.method), c, context)[0];
    setPostHoc(coercePostHoc({ ...next, method: recommended ?? postHoc.method }, c, context));
  };

  const pairs: Array<[Level, Level]> = [];
  for (let i = 0; i < levels.length; i++) for (let j = i + 1; j < levels.length; j++) pairs.push([levels[i]!, levels[j]!]);
  const isSelected = (a: string, b: string) =>
    (postHoc?.selectedPairs ?? []).some(([x, y]) => (x === a && y === b) || (x === b && y === a));
  const togglePair = (a: string, b: string, on: boolean) => {
    if (!postHoc) return;
    const cur = (postHoc.selectedPairs ?? []).filter(([x, y]) => !((x === a && y === b) || (x === b && y === a)));
    setPostHoc({ ...postHoc, selectedPairs: on ? [...cur, [a, b]] : cur });
  };

  return (
    <div className="sc-ap-tab">
      <Question>What kind of comparison?</Question>
      <Select
        value={postHoc ? kind.value : 'none'}
        onChange={chooseKind}
        testId="ap-mc-kind"
        options={[{ value: 'none', label: 'No multiple comparisons' }, ...kinds.map((k) => ({ value: k.value, label: k.label }))]}
      />
      {postHoc && levels.length < 2 && (
        <Note tone="warn">There are fewer than two {noun}s with data to compare.</Note>
      )}

      <Question disabled={!postHoc || !kind.howMany}>How many comparisons?</Question>
      <Group disabled={!postHoc || !kind.howMany}>
        <Radio
          name="ap-howmany"
          value="all_pairs"
          current={postHoc ? compare : undefined}
          onChange={chooseCompare}
          label={`Compare each ${noun} mean with every other ${noun} mean.`}
          testId="ap-mc-all"
        />
        <Radio
          name="ap-howmany"
          value="vs_control"
          current={postHoc ? compare : undefined}
          onChange={chooseCompare}
          label={`Compare each ${noun} mean with the control ${noun} mean.`}
          testId="ap-mc-control"
        >
          <Field label={`Control ${noun}:`} disabled={compare !== 'vs_control'}>
            <Select
              value={postHoc?.controlGroupId ?? levels[0]?.id}
              disabled={!postHoc || compare !== 'vs_control'}
              onChange={(v) => postHoc && setPostHoc({ ...postHoc, controlGroupId: v })}
              options={levels.map((l) => ({ value: l.id, label: l.name }))}
              width={220}
              testId="ap-mc-control-select"
            />
          </Field>
        </Radio>
        <Radio
          name="ap-howmany"
          value="selected_pairs"
          current={postHoc ? compare : undefined}
          onChange={chooseCompare}
          label={`Compare the means of preselected pairs of ${noun}s.`}
          testId="ap-mc-pairs"
        >
          {postHoc && compare === 'selected_pairs' && (
            <div className="sc-ap-pairs">
              {pairs.map(([a, b]) => (
                <Check
                  key={`${a.id}|${b.id}`}
                  checked={isSelected(a.id, b.id)}
                  onChange={(on) => togglePair(a.id, b.id, on)}
                  label={`${a.name} vs. ${b.name}`}
                />
              ))}
              {(postHoc.selectedPairs ?? []).length === 0 && <span className="sc-ap-hint">Tick the pairs to compare.</span>}
            </div>
          )}
        </Radio>
      </Group>

      <Question>Which test?</Question>
      <p className="sc-ap-text">Use the choices on the Options tab to choose the test.</p>
    </div>
  );
}

/** "Multiple comparisons test" and "Multiple comparisons options" at the top of the Options tab. */
export function MultipleComparisonOptions({
  postHoc,
  setPostHoc,
  compare,
  context,
}: {
  postHoc: PostHocSpec | undefined;
  setPostHoc: (ph: PostHocSpec) => void;
  compare: CompareMode;
  context: McContext;
}) {
  const disabled = !postHoc;
  const approach = approachOf(postHoc?.method);
  const choose = (a: McApproach) => {
    if (!postHoc) return;
    const m = testsFor(a, compare, context)[0];
    if (m) setPostHoc({ ...postHoc, method: m });
  };
  const testSelect = (a: McApproach) => {
    const opts = testsFor(a, compare, context);
    return (
      <Field label="Test:" disabled={disabled || approach !== a}>
        <Select
          value={approach === a ? postHoc?.method : opts[0]}
          disabled={disabled || approach !== a || opts.length < 2}
          onChange={(m) => postHoc && setPostHoc({ ...postHoc, method: m })}
          options={opts.map((m, i) => ({ value: m, label: `${labelIn(m, context)}${i === 0 && opts.length > 1 ? ' (recommended)' : ''}` }))}
          width={420}
          testId={`ap-mc-test-${a}`}
        />
      </Field>
    );
  };
  const noFdr = testsFor('fdr', compare, context).length === 0;
  const noLsd = testsFor('none', compare, context).length === 0;
  const alpha = postHoc?.alpha ?? 0.05;

  return (
    <>
      <Question disabled={disabled}>Multiple comparisons test</Question>
      {disabled && <p className="sc-ap-text muted">Choose a comparison on the Comparisons tab to enable these options.</p>}
      <Group disabled={disabled}>
        <Radio
          name="ap-mc-approach"
          value="hypothesis"
          current={disabled ? undefined : approach}
          onChange={choose}
          label="Correct for multiple comparisons using statistical hypothesis testing. Recommended."
          testId="ap-mc-hypothesis"
        >
          {testSelect('hypothesis')}
        </Radio>
        <Radio
          name="ap-mc-approach"
          value="fdr"
          current={disabled ? undefined : approach}
          onChange={choose}
          disabled={noFdr}
          label="Correct for multiple comparisons by controlling the False Discovery Rate."
          hint={noFdr ? (context === 'welch' ? 'Not available after Welch or Brown–Forsythe ANOVA.' : "Not available after a rank-based test; use Dunn's test.") : undefined}
          testId="ap-mc-fdr"
        >
          {!noFdr && testSelect('fdr')}
        </Radio>
        <Radio
          name="ap-mc-approach"
          value="none"
          current={disabled ? undefined : approach}
          onChange={choose}
          disabled={noLsd}
          label="Don't correct for multiple comparisons. Each comparison stands alone."
          testId="ap-mc-none"
        >
          {!noLsd && testSelect('none')}
        </Radio>
      </Group>

      <Question disabled={disabled}>Multiple comparisons options</Question>
      <Group disabled={disabled}>
        <Check
          checked={Boolean(postHoc?.swapDirection)}
          onChange={(v) => postHoc && setPostHoc({ ...postHoc, swapDirection: v })}
          label="Swap direction of comparisons (A−B) vs. (B−A)."
          testId="ap-mc-swap"
        />
        <Check
          checked
          disabled
          onChange={() => undefined}
          label="Report multiplicity adjusted P value for each comparison."
          hint="Each P value is adjusted to account for multiple comparisons. The unadjusted P value is reported alongside it."
        />
        {approach === 'fdr' ? (
          <Field label="Desired false discovery rate (Q):">
            <Select
              value={String(postHoc?.fdrQ ?? 0.05)}
              disabled={disabled}
              onChange={(v) => postHoc && setPostHoc({ ...postHoc, fdrQ: Number(v) })}
              options={['0.01', '0.05', '0.1'].map((v) => ({ value: v, label: `${Number(v) * 100}%` }))}
              width={120}
            />
          </Field>
        ) : (
          <Field label="Family-wise alpha threshold and confidence level:">
            <Select
              value={String(alpha)}
              disabled={disabled}
              onChange={(v) => postHoc && setPostHoc({ ...postHoc, alpha: Number(v) })}
              options={[
                { value: '0.05', label: '0.05 (95% confidence interval)' },
                { value: '0.01', label: '0.01 (99% confidence interval)' },
                { value: '0.1', label: '0.10 (90% confidence interval)' },
              ]}
              width={260}
              testId="ap-mc-alpha"
            />
          </Field>
        )}
      </Group>
    </>
  );
}

/** "Additional results" and "Output" on the Options tab. */
export function ReportOptionsSection({
  report,
  setReport,
  meansLabel,
  effectSizes = true,
  goodnessOfFit = true,
}: {
  report: ReportOptions | undefined;
  setReport: (r: ReportOptions) => void;
  meansLabel?: string;
  effectSizes?: boolean;
  goodnessOfFit?: boolean;
}) {
  const r = report ?? {};
  const set = (patch: Partial<ReportOptions>) => setReport({ ...r, ...patch });
  return (
    <>
      <Question>Additional results</Question>
      <div className="sc-ap-two">
        <Check checked={Boolean(r.narrative)} onChange={(v) => set({ narrative: v })} label="Narrative results." testId="ap-opt-narrative" />
        {goodnessOfFit && (
          <Check checked={Boolean(r.reportGoodnessOfFit)} onChange={(v) => set({ reportGoodnessOfFit: v })} label="Report goodness of fit." testId="ap-opt-gof" />
        )}
        {meansLabel && <Check checked={Boolean(r.showMeans)} onChange={(v) => set({ showMeans: v })} label={meansLabel} testId="ap-opt-means" />}
        {effectSizes && (
          <Check checked={Boolean(r.reportEffectSizes)} onChange={(v) => set({ reportEffectSizes: v })} label="Report effect sizes." testId="ap-opt-effect" />
        )}
      </div>
      <Question>Output</Question>
      <Field label="Show this many significant digits (for everything except P values):">
        <input
          type="number"
          className="sc-input"
          style={{ width: 64 }}
          min={2}
          max={15}
          value={r.significantDigits ?? 4}
          data-testid="ap-opt-digits"
          onChange={(e) => {
            const v = Math.round(Number(e.target.value));
            if (Number.isFinite(v) && v >= 1 && v <= 15) set({ significantDigits: v });
          }}
        />
      </Field>
      <Field label="P value style:">
        <Select
          value={r.pValueStyle ?? 'gp'}
          onChange={(v) => set({ pValueStyle: v })}
          testId="ap-opt-pstyle"
          width={380}
          options={[
            { value: 'gp', label: 'GP: 0.1234 (ns), 0.0332 (*), 0.0021 (**), 0.0002 (***), <0.0001 (****)' },
            { value: 'apa', label: 'APA: .033 (*), .002 (**), <.001 (***)' },
            { value: 'nejm', label: 'NEJM: 0.03 (*), 0.002 (**), <0.001 (***)' },
            { value: 'decimal', label: 'Decimal: 0.0332 with N digits' },
          ]}
        />
      </Field>
      {r.pValueStyle === 'decimal' && (
        <Field label="N =">
          <input
            type="number"
            className="sc-input"
            style={{ width: 64 }}
            min={1}
            max={15}
            value={r.pValueDigits ?? 4}
            onChange={(e) => {
              const v = Math.round(Number(e.target.value));
              if (Number.isFinite(v) && v >= 1 && v <= 15) set({ pValueDigits: v });
            }}
          />
        </Field>
      )}
    </>
  );
}

/** Residuals tab: diagnostic graphs and tests on the fitted model's residuals. */
export function ResidualsTab({
  residuals,
  setResiduals,
  unavailable,
  heteroscedasticity = true,
  diagnostics,
}: {
  residuals: ResidualOptions | undefined;
  setResiduals: (r: ResidualOptions) => void;
  /** Why residuals cannot be computed for the current choices (e.g. a rank-based test). */
  unavailable?: string;
  /** Offer Spearman's test for heteroscedasticity (not offered by Prism for t tests). */
  heteroscedasticity?: boolean;
  /** Extra diagnostics listed after the residual tests (e.g. one-way ANOVA's equal-SD tests). */
  diagnostics?: ReactNode;
}) {
  const r = residuals ?? {};
  const set = (patch: Partial<ResidualOptions>) => setResiduals({ ...r, ...patch });
  return (
    <div className="sc-ap-tab">
      {unavailable && <Note tone="warn">{unavailable}</Note>}
      <Question disabled={Boolean(unavailable)}>What graphs to create?</Question>
      <fieldset className="sc-ap-graphs" disabled={Boolean(unavailable)}>
        <ResidualGraphCard title="Residual plot" question="Correct model?" kind="residual" checked={Boolean(r.residualPlot)} onChange={(v) => set({ residualPlot: v })} testId="ap-res-plot" />
        <ResidualGraphCard title="Homoscedasticity plot" question="Equal variance?" kind="homoscedasticity" checked={Boolean(r.homoscedasticityPlot)} onChange={(v) => set({ homoscedasticityPlot: v })} testId="ap-res-homo" />
        <ResidualGraphCard title="QQ plot" question="Normality?" kind="qq" checked={Boolean(r.qqPlot)} onChange={(v) => set({ qqPlot: v })} testId="ap-res-qq" />
      </fieldset>
      <Question disabled={Boolean(unavailable)}>Diagnostics for residuals</Question>
      <Group disabled={Boolean(unavailable)}>
        {heteroscedasticity && (
          <Check
            checked={Boolean(r.spearmanHeteroscedasticity)}
            onChange={(v) => set({ spearmanHeteroscedasticity: v })}
            label="Spearman's rank correlation test for heteroscedasticity."
            hint="Tests whether cells with larger predicted values tend to have larger |residuals|."
            testId="ap-res-spearman"
          />
        )}
        <Check
          checked={Boolean(r.normalityTests)}
          onChange={(v) => set({ normalityTests: v })}
          label="Are the residuals Gaussian?"
          hint="Normality tests of D'Agostino–Pearson, Anderson–Darling and Shapiro–Wilk."
          testId="ap-res-normality"
        />
        {diagnostics}
      </Group>
    </div>
  );
}
