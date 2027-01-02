/**
 * Which analyses the exported R and Python scripts can repeat.
 *
 * A script never runs another test in place of one it has no code for, and never one that nobody
 * asked for: what it cannot repeat is left out and named, in the script itself and in the notes of
 * the package it is part of.
 */

import {
  isCellExcluded,
  type AnalysisNode,
  type AnalysisResult,
  type AnalysisSpec,
  type CorrelationAnalysisSpec,
  type DataTable,
  type NestedTable,
  type OneWayAnovaSpec,
  type PostHocMethod,
  type PostHocSpec,
} from '@sigcurve/stat-core/schema';
import { chooseNonlinearRoute, planNonlinearExport } from './eject-models.js';

export type ScriptLanguage = 'r' | 'python';

export interface ScriptAnalysis {
  /** The analysis as the script runs it. Absent: the script has no code for it. */
  node?: AnalysisNode;
  /** What is not in the script, each as a sentence. */
  missing: string[];
  /** Ids of the data sets it was run on, when not all of the table's. */
  onlyIds?: string[];
}

const TEST_NAMES: Readonly<Record<string, string>> = {
  descriptive: 'descriptive statistics',
  assumptions: 'tests of the assumptions (normality, equal variances)',
  outliers: 'outlier test',
  one_sample_test: 'one-sample test',
  two_sample_test: 'comparison of two groups',
  one_way_anova: 'one-way ANOVA',
  two_way_anova: 'two-way ANOVA',
  reml_mixed: 'mixed-effects model',
  multiple_t_tests: 'multiple t tests',
  nested_model: 'nested test',
  contingency: 'contingency test',
  survival: 'survival comparison',
  roc: 'ROC curve',
  correlation: 'correlation',
  pca: 'principal component analysis',
  nonlinear_regression: 'curve fit',
};

const POST_HOC_NAMES: Readonly<Record<PostHocMethod, string>> = {
  tukey: 'Tukey',
  dunnett: 'Dunnett',
  sidak: 'Šídák',
  holm_sidak: 'Holm–Šídák',
  bonferroni: 'Bonferroni',
  games_howell: 'Games–Howell',
  dunnett_t3: 'Dunnett T3',
  tamhane_t2: 'Tamhane T2',
  dunn: 'Dunn',
  bh_fdr: 'Benjamini–Hochberg',
  bky_fdr: 'Benjamini–Krieger–Yekutieli',
  by_fdr: 'Benjamini–Yekutieli',
  fisher_lsd: 'Fisher LSD',
};

/** The exact test in words: "Friedman test", "repeated-measures two-way ANOVA". */
function testName(spec: AnalysisSpec): string {
  switch (spec.kind) {
    case 'one_way_anova':
      return {
        ordinary: 'one-way ANOVA',
        welch: 'Welch ANOVA',
        brown_forsythe: 'Brown–Forsythe ANOVA',
        rm_one_way: 'repeated-measures one-way ANOVA',
        kruskal_wallis: 'Kruskal–Wallis test',
        friedman: 'Friedman test',
      }[spec.method];
    case 'two_way_anova':
      return spec.method === 'ordinary_type3' ? 'two-way ANOVA' : 'repeated-measures two-way ANOVA';
    case 'two_sample_test':
      return {
        student_t: 't test',
        welch_t: 'Welch t test',
        paired_t: 'paired t test',
        ratio_paired_t: 'ratio paired t test',
        mann_whitney: 'Mann–Whitney test',
        wilcoxon_signed_rank: 'Wilcoxon signed-rank test',
        kolmogorov_smirnov: 'Kolmogorov–Smirnov test',
      }[spec.method];
    case 'contingency':
      return { fisher_exact: 'Fisher exact test', chi_square: 'chi-square test', chi_square_trend: 'chi-square test for trend' }[spec.method];
    case 'outliers':
      return { rout: 'ROUT outlier test', grubbs: 'Grubbs outlier test', iterative_grubbs: 'iterative Grubbs outlier test' }[spec.method];
    default:
      return TEST_NAMES[spec.kind] ?? spec.kind;
  }
}

const quoted = (name: string) => `"${name.replace(/\s+/g, ' ').trim()}"`;

/** "the Friedman test "Dose effect"". */
function called(node: AnalysisNode): string {
  const test = testName(node.spec);
  return node.name.trim() && node.name.trim().toLowerCase() !== test.toLowerCase() ? `the ${test} ${quoted(node.name)}` : `the ${test}`;
}

/** Comparisons after an ANOVA that the script's code works out. */
function postHocFits(spec: OneWayAnovaSpec, ph: PostHocSpec, language: ScriptLanguage): boolean {
  const family = ph.family ?? (ph.method === 'dunnett' ? 'vs_control' : 'all_pairs');
  const pairs = family === 'all_pairs' || family === 'vs_control';
  switch (spec.method) {
    case 'ordinary':
      if (ph.method === 'tukey' || ph.method === 'games_howell') return family === 'all_pairs';
      if (ph.method === 'dunnett') return family === 'vs_control';
      return pairs && ['bonferroni', 'sidak', 'holm_sidak', 'bh_fdr', 'bky_fdr'].includes(ph.method);
    case 'rm_one_way':
      if (language === 'python') return false;
      if (ph.method === 'tukey') return family === 'all_pairs';
      if (ph.method === 'dunnett') return family === 'vs_control';
      return pairs && ['bonferroni', 'sidak', 'holm_sidak', 'bh_fdr', 'bky_fdr'].includes(ph.method);
    case 'kruskal_wallis':
      return ph.method === 'dunn' && family === 'all_pairs';
    default:
      return false;
  }
}

/** The correlation as the scripts can run it: without an adjustment they do not know. */
function correlationForScript(spec: CorrelationAnalysisSpec): { spec: CorrelationAnalysisSpec; lost: boolean } {
  const wanted = spec.correction ?? ((spec.fdrAdjust ?? true) ? 'bh_fdr' : 'none');
  return { spec: { ...spec, fdrAdjust: wanted === 'bh_fdr' }, lost: wanted !== 'bh_fdr' && wanted !== 'none' };
}

/**
 * Whether the means of the experiments say all there is about a nested table: every experiment has
 * the same number of values, and the experiments vary more than their values alone would make them.
 */
function nestedDesign(table: NestedTable, onlyIds: readonly string[] | undefined): 'equal' | 'unequal' | 'no_spread' {
  const counts = new Set<number>();
  let between = 0;
  let dfBetween = 0;
  let within = 0;
  let dfWithin = 0;
  for (const g of table.groups) {
    if (onlyIds && !onlyIds.includes(g.id)) continue;
    const means: number[] = [];
    g.replicates.forEach((rep, ri) => {
      const values = rep.values.filter((v, r): v is number => typeof v === 'number' && Number.isFinite(v) && !isCellExcluded(table, { columnId: g.id, subcolumnIndex: ri, rowIndex: r }));
      if (values.length === 0) return;
      counts.add(values.length);
      const mean = values.reduce((a, b) => a + b, 0) / values.length;
      means.push(mean);
      within += values.reduce((a, v) => a + (v - mean) ** 2, 0);
      dfWithin += values.length - 1;
    });
    if (means.length === 0) continue;
    const middle = means.reduce((a, b) => a + b, 0) / means.length;
    between += means.reduce((a, m) => a + (m - middle) ** 2, 0);
    dfBetween += means.length - 1;
  }
  if (counts.size > 1) return 'unequal';
  const n = [...counts][0] ?? 1;
  return dfWithin > 0 && dfBetween > 0 && (n * between) / dfBetween <= within / dfWithin ? 'no_spread' : 'equal';
}

const chosen = (ids: readonly string[] | undefined): string[] | undefined => (ids && ids.length > 0 ? [...ids] : undefined);

/** The analysis as a script in this language repeats it, and what it leaves out. */
export function analysisForScript(table: DataTable, node: AnalysisNode, language: ScriptLanguage, result?: AnalysisResult): ScriptAnalysis {
  const spec = node.spec;
  const none = (why?: string): ScriptAnalysis => ({
    missing: [`This script does not run ${called(node)}${why ? `: ${why}` : ''}. Its results are in the project; nothing else is run in its place.`],
  });
  const part = (what: string): string => `This script does not work out ${what} of ${called(node)}.`;
  const missing: string[] = [];
  const asSubset = (ids: readonly string[] | undefined, all: readonly { id: string }[]): string[] | undefined => {
    const only = chosen(ids);
    return only && all.some((c) => !only.includes(c.id)) ? only : undefined;
  };

  switch (table.kind) {
    case 'xy': {
      if (spec.kind !== 'nonlinear_regression') return none();
      if (chooseNonlinearRoute(spec) === 'generic') {
        const plan = planNonlinearExport(table, spec, result);
        if (plan.kind === 'unsupported') return none(plan.reason);
      }
      if (spec.weighting === '1/SD2' && table.subcolumnFormat === 'mean_ci_n' && table.series.some((s) => s.subcolumns.length >= 4)) {
        return none('its weights cannot be worked out from a lower and an upper confidence limit');
      }
      return { node, missing, onlyIds: asSubset(spec.seriesIds, table.series) };
    }

    case 'column': {
      const onlyIds = 'columnIds' in spec ? asSubset(spec.columnIds, table.columns) : undefined;
      switch (spec.kind) {
        case 'two_sample_test':
          return spec.method === 'kolmogorov_smirnov' ? none() : { node, missing };
        case 'one_way_anova': {
          if (spec.method === 'friedman' || spec.method === 'brown_forsythe') return none();
          const ph = spec.postHoc;
          if (!ph || postHocFits(spec, ph, language)) return { node, missing, onlyIds };
          missing.push(part(`the multiple comparisons (${POST_HOC_NAMES[ph.method] ?? ph.method})`));
          return { node: { ...node, spec: { ...spec, postHoc: undefined } }, missing, onlyIds };
        }
        case 'outliers':
          return spec.method === 'iterative_grubbs' ? none() : { node, missing, onlyIds };
        case 'reml_mixed':
          if (spec.design !== 'one_way_rm') return none();
          if (spec.postHoc) missing.push(part('the multiple comparisons'));
          return { node, missing, onlyIds };
        case 'roc':
          return { node, missing };
        default:
          return none();
      }
    }

    case 'grouped': {
      if (spec.kind !== 'two_way_anova' && spec.kind !== 'reml_mixed') return none();
      if (table.subcolumnFormat && table.subcolumnFormat !== 'replicates') {
        return none('the table holds means and errors, and the script needs every value');
      }
      if (spec.kind === 'two_way_anova') {
        if (spec.method !== 'ordinary_type3') return none();
        if (spec.includeInteraction === false) return none('it was run without the interaction');
      } else if (spec.design === 'one_way_rm') {
        return none();
      }
      if (spec.postHoc) missing.push(part('the multiple comparisons'));
      return { node, missing, onlyIds: asSubset(spec.columnIds, table.groups) };
    }

    case 'nested': {
      if (spec.kind !== 'nested_model') return none();
      if (spec.postHoc) missing.push(part('the multiple comparisons'));
      const onlyIds = asSubset(spec.columnIds, table.groups);
      const design = nestedDesign(table, onlyIds);
      if (language === 'python') {
        // The means of the experiments give the F and P of the full model in such data, and only there.
        if (design === 'unequal') return none('the experiments have different numbers of values, and it has no code for the full model');
        if (design === 'no_spread') return none('the experiments vary no more than their values do, and it has no code for the full model');
      } else if (design !== 'equal') {
        missing.push(`The degrees of freedom of ${called(node)} are those of the R package nlme here, so its P value can differ a little from the project's.`);
      }
      return { node, missing, onlyIds };
    }

    case 'contingency':
      if (spec.kind !== 'contingency' || spec.method === 'chi_square_trend') return none();
      if (spec.tails === 'one') return none('it was run one-tailed');
      if (spec.pairwiseRows) missing.push(part('the comparisons of pairs of rows'));
      return { node, missing };

    case 'survival': {
      if (spec.kind !== 'survival') return none();
      if (spec.comparisonTest === 'log_rank_trend') return none('it is the log-rank test for trend');
      if (spec.multiGroupPMethod === 'prism5' && spec.comparisonTest !== 'gehan_breslow_wilcoxon' && table.arms.length > 2) {
        return none('its P value for more than two groups was worked out by the older method');
      }
      if (spec.pairwise) missing.push(part('the comparisons of pairs of groups'));
      if (spec.reportBothTests) {
        missing.push(part(spec.comparisonTest === 'gehan_breslow_wilcoxon' ? 'the log-rank test' : 'the Gehan–Breslow–Wilcoxon test'));
      }
      if (spec.ciType === 'asymptotic' && language === 'python') {
        missing.push(`The intervals of the median survival it prints for ${called(node)} are log-log ones, not the asymptotic ones of the project.`);
      }
      return { node, missing };
    }

    case 'multiple_variables':
      switch (spec.kind) {
        case 'correlation': {
          if (spec.controlId) return none('it is a partial correlation');
          if (spec.tails === 'one') return none('it was run one-tailed');
          if (spec.missing === 'listwise') return none('it left out every row with a missing value');
          const c = correlationForScript(spec);
          if (c.lost) missing.push(part('the P values adjusted for multiple comparisons'));
          return { node: { ...node, spec: c.spec }, missing };
        }
        case 'pca':
          if (spec.pcrResponseId) missing.push(part('the regression on the components'));
          return { node, missing };
        case 'outliers':
          return spec.method === 'iterative_grubbs' || language === 'r' ? none() : { node, missing };
        default:
          return none();
      }

    default:
      return none();
  }
}
