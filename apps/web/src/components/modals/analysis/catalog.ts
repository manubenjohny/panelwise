import type { TableKind } from '@sigcurve/stat-core';
import type { CatalogCategory, CatalogEntry } from './types';

/* The Analyze Data list, grouped by the structure of the data: what kind of outcome was measured
 * and what it depends on. The group that matches the current table is listed first and opened.
 * Each entry names the method and notes the assumptions or design it covers. Entries that cannot
 * run yet stay listed (greyed, with the reason). */

const NOT_YET = (what: string): CatalogEntry['action'] => ({ type: 'unavailable', reason: `${what} is not available in Panelwise yet.` });

const ALL_DATA: TableKind[] = ['xy', 'column', 'grouped', 'nested', 'contingency', 'survival', 'parts_of_whole', 'multiple_variables'];
const NUMERIC: TableKind[] = ['xy', 'column', 'grouped', 'nested'];

export const ANALYSIS_CATALOG: CatalogCategory[] = [
  {
    id: 'regression',
    label: 'Continuous outcome vs. continuous predictor',
    note: 'XY table',
    tableKinds: ['xy'],
    entries: [
      {
        id: 'nlreg',
        label: 'Nonlinear regression',
        tags: 'least squares · any model',
        help: 'Fit a model to Y as a function of X by least squares: dose-response, binding, enzyme kinetics, exponentials, Boltzmann and other electrophysiology models, Gaussian, polynomial, or your own equation.',
        tableKinds: ['xy'],
        action: { type: 'curve-fit' },
        keywords: 'curve fit ic50 ec50 hill dose response nonlinear model equation boltzmann exponential',
      },
      {
        id: 'linreg',
        label: 'Linear regression',
        tags: 'least squares',
        help: 'Fit a straight line (Y = slope·X + intercept), with the slope, intercept and their confidence intervals.',
        tableKinds: ['xy'],
        action: { type: 'curve-fit', equationId: 'linear' },
        keywords: 'line slope intercept simple linear regression',
      },
      {
        id: 'xy_correlation',
        label: 'Correlation',
        tags: 'parametric or rank-based',
        help: 'How strongly X and Y vary together, without assuming either causes the other: Pearson, Spearman or Kendall coefficient with its confidence interval.',
        tableKinds: ['xy', 'column'],
        action: { type: 'params', formId: 'correlation' },
        keywords: 'pearson spearman kendall r',
      },
      { id: 'logistic', label: 'Logistic regression', tags: 'binary outcome', help: 'Model a yes/no outcome as a function of X.', tableKinds: [], action: NOT_YET('Logistic regression') },
      { id: 'spline', label: 'Spline or LOWESS curve', tags: 'no model', help: 'Draw a smooth curve through the data without a model.', tableKinds: [], action: NOT_YET('Spline and LOWESS fitting') },
      { id: 'smooth', label: 'Smooth, differentiate or integrate', help: 'Smooth a curve or compute its derivative or integral.', tableKinds: [], action: NOT_YET('Smoothing and differentiation') },
      { id: 'auc', label: 'Area under the curve', help: 'Area under the curve by the trapezoid rule, with peaks.', tableKinds: [], action: NOT_YET('Area under the curve') },
    ],
  },
  {
    id: 'one_factor',
    label: 'Continuous outcome, one categorical factor',
    note: 'Column table',
    tableKinds: ['column'],
    entries: [
      {
        id: 't_tests',
        label: 'Two groups',
        tags: 't test or rank test · paired or unpaired',
        help: "Compare two groups: unpaired or paired t test, Welch's t test, ratio t test, Mann–Whitney, Wilcoxon matched-pairs or Kolmogorov–Smirnov.",
        tableKinds: ['column'],
        action: { type: 'params', formId: 't_tests' },
        keywords: 't tests student welch mann whitney wilcoxon paired unpaired two groups kolmogorov',
      },
      {
        id: 'one_way',
        label: 'Three or more groups',
        tags: 'ANOVA or rank test · repeated measures',
        help: 'Compare three or more groups: ordinary, Welch or Brown–Forsythe ANOVA, repeated-measures ANOVA or mixed model, Kruskal–Wallis or Friedman test, with multiple comparisons.',
        tableKinds: ['column'],
        action: { type: 'params', formId: 'one_way_anova' },
        keywords: 'one-way anova kruskal wallis friedman tukey dunnett repeated measures',
      },
      {
        id: 'one_sample',
        label: 'Each group vs. a reference value',
        tags: 't test or rank test',
        help: 'Compare the mean (or median) of each group with a hypothetical value: one-sample t test or Wilcoxon signed-rank test.',
        tableKinds: ['column'],
        action: { type: 'params', formId: 'one_sample' },
        keywords: 'one sample t wilcoxon hypothetical',
      },
    ],
  },
  {
    id: 'two_factor',
    label: 'Continuous outcome, two categorical factors',
    note: 'Grouped table (or XY)',
    tableKinds: ['grouped', 'xy'],
    entries: [
      {
        id: 'two_way',
        label: 'Two-way ANOVA',
        tags: 'parametric · repeated measures or mixed model',
        help: 'How the outcome depends on two factors (rows and columns) and whether they interact, with multiple comparisons. On XY data, X is the row factor.',
        tableKinds: ['grouped', 'xy'],
        action: { type: 'params', formId: 'two_way_anova' },
        keywords: 'anova two factor interaction repeated measures mixed reml sidak tukey',
      },
      {
        id: 'multiple_t',
        label: 'Two groups at each level',
        tags: 't test or rank test · corrected for multiple comparisons',
        help: 'Compare two data sets at every row (every X value on XY data), then correct for the number of rows (false discovery rate or Holm–Šídák).',
        tableKinds: ['grouped', 'xy'],
        action: { type: 'params', formId: 'multiple_t_tests' },
        keywords: 'multiple t tests per row fdr holm sidak',
      },
      { id: 'three_way', label: 'Three-way ANOVA', tags: 'three factors', help: 'How the outcome depends on three factors.', tableKinds: [], action: NOT_YET('Three-way ANOVA') },
      { id: 'row_means', label: 'Row means with SD or SEM', help: 'Average across each row.', tableKinds: [], action: NOT_YET('Row means') },
    ],
  },
  {
    id: 'nested',
    label: 'Hierarchical (nested) data',
    note: 'Nested table',
    tableKinds: ['nested'],
    entries: [
      {
        id: 'nested_t',
        label: 'Two groups, nested',
        tags: 'mixed model',
        help: 'Compare two groups when each group has several subjects (e.g. animals or cells) with technical replicates, without pseudoreplication.',
        tableKinds: ['nested'],
        action: { type: 'params', formId: 'nested', preset: { method: 'nested_t' } },
        keywords: 'nested t test superplot pseudoreplication',
      },
      {
        id: 'nested_one_way',
        label: 'Three or more groups, nested',
        tags: 'mixed model',
        help: 'Compare three or more groups with subjects nested within groups.',
        tableKinds: ['nested'],
        action: { type: 'params', formId: 'nested', preset: { method: 'nested_one_way_anova' } },
        keywords: 'nested one-way anova superplot pseudoreplication',
      },
    ],
  },
  {
    id: 'multivariable',
    label: 'Several continuous variables per subject',
    note: 'Multiple-variables table',
    tableKinds: ['multiple_variables'],
    entries: [
      {
        id: 'corr_matrix',
        label: 'Correlation matrix',
        tags: 'parametric or rank-based',
        help: 'Correlation coefficient between every pair of variables, with P values.',
        tableKinds: ['multiple_variables', 'column'],
        action: { type: 'params', formId: 'correlation' },
        keywords: 'pearson spearman kendall',
      },
      {
        id: 'pca',
        label: 'Principal component analysis',
        help: 'Reduce many variables to a few components: eigenvalues, loadings and scores.',
        tableKinds: ['multiple_variables'],
        action: { type: 'params', formId: 'pca' },
        keywords: 'pca components loadings scores',
      },
      { id: 'mlr', label: 'Multiple linear regression', help: 'Y as a linear function of several variables.', tableKinds: [], action: NOT_YET('Multiple linear regression') },
    ],
  },
  {
    id: 'contingency',
    label: 'Counts in categories',
    note: 'Contingency table',
    tableKinds: ['contingency'],
    entries: [
      {
        id: 'contingency',
        label: 'Association between two categorical variables',
        tags: 'exact or chi-square',
        help: "Is the distribution of outcomes the same in every group? Fisher's exact test, chi-square, chi-square for trend, relative risk and odds ratio.",
        tableKinds: ['contingency'],
        action: { type: 'params', formId: 'contingency' },
        keywords: 'fisher chi square odds ratio relative risk contingency',
      },
    ],
  },
  {
    id: 'survival',
    label: 'Time to event',
    note: 'Survival table',
    tableKinds: ['survival'],
    entries: [
      {
        id: 'survival',
        label: 'Kaplan–Meier survival curves',
        tags: 'log-rank or Gehan–Breslow–Wilcoxon',
        help: 'Survival curves with confidence intervals, compared by the log-rank or Gehan–Breslow–Wilcoxon test, with hazard ratios.',
        tableKinds: ['survival'],
        action: { type: 'params', formId: 'survival' },
        keywords: 'kaplan meier log rank hazard survival',
      },
      { id: 'cox', label: 'Cox proportional hazards regression', help: 'Survival regression on several variables.', tableKinds: [], action: NOT_YET('Cox regression') },
    ],
  },
  {
    id: 'parts',
    label: 'Parts of a whole',
    note: 'Parts-of-whole table',
    tableKinds: ['parts_of_whole'],
    entries: [
      { id: 'parts_fraction', label: 'Fraction of total', help: 'Each value as a fraction of the total.', tableKinds: [], action: NOT_YET('Fraction of total') },
      { id: 'parts_chi', label: 'Observed vs. expected proportions', tags: 'goodness of fit', help: 'Chi-square goodness of fit.', tableKinds: [], action: NOT_YET('Goodness-of-fit testing') },
    ],
  },
  {
    id: 'distribution',
    label: 'Distribution of each data set',
    note: 'Any numeric table',
    tableKinds: ['column'],
    entries: [
      {
        id: 'descriptive',
        label: 'Descriptive statistics',
        help: 'Mean, SD, SEM, confidence interval, median, quartiles, range, CV, geometric mean and more for each data set.',
        tableKinds: ['column', 'xy', 'grouped', 'nested'],
        action: { type: 'params', formId: 'descriptive' },
        keywords: 'mean sd sem median summary column statistics',
      },
      {
        id: 'normality',
        label: 'Normality and lognormality tests',
        help: "Whether each data set is consistent with a Gaussian or lognormal distribution (D'Agostino–Pearson, Anderson–Darling, Shapiro–Wilk, Kolmogorov–Smirnov).",
        tableKinds: ['column', 'xy', 'grouped'],
        action: { type: 'params', formId: 'normality' },
        keywords: 'gaussian shapiro wilk anderson darling lognormal',
      },
      {
        id: 'outliers',
        label: 'Outliers',
        tags: 'ROUT or Grubbs',
        help: "Flag outliers in each data set with the ROUT method or Grubbs' test.",
        tableKinds: ['column', 'xy', 'grouped'],
        action: { type: 'params', formId: 'outliers' },
        keywords: 'rout grubbs identify outliers',
      },
      { id: 'frequency', label: 'Frequency distribution', tags: 'histogram', help: 'Counts in bins.', tableKinds: [], action: NOT_YET('Frequency distribution') },
    ],
  },
  {
    id: 'diagnostic',
    label: 'Diagnostic accuracy and agreement',
    note: 'Column, XY or multiple-variables',
    tableKinds: [],
    entries: [
      {
        id: 'roc',
        label: 'ROC curve',
        help: 'Sensitivity vs. 1 − specificity for every cutoff, with the area under the curve.',
        tableKinds: ['column', 'xy', 'multiple_variables'],
        action: { type: 'params', formId: 'roc' },
        keywords: 'auc sensitivity specificity receiver operating',
      },
      { id: 'bland_altman', label: 'Bland–Altman method comparison', help: 'Agreement between two methods.', tableKinds: [], action: NOT_YET('Bland–Altman') },
    ],
  },
  {
    id: 'transform',
    label: 'Transform and normalize',
    note: 'Creates a linked sheet',
    tableKinds: [],
    entries: [
      {
        id: 'transform',
        label: 'Transform',
        help: 'Apply a function to every value: logarithm, reciprocal, square root, and more. The results go on a new linked sheet that updates when the data change.',
        tableKinds: NUMERIC,
        action: { type: 'transform', transformKind: 'log10' },
        keywords: 'log ln logarithm',
      },
      {
        id: 'normalize',
        label: 'Normalize',
        help: 'Express each value as a percentage of the range of its data set (smallest = 0%, largest = 100%) or of values you choose.',
        tableKinds: NUMERIC,
        action: { type: 'transform', transformKind: 'normalize_0_100' },
        keywords: 'percent scale',
      },
      {
        id: 'baseline',
        label: 'Subtract baseline and column math',
        help: 'Subtract (or divide by) a baseline value or column from every value.',
        tableKinds: NUMERIC,
        action: { type: 'transform', transformKind: 'baseline_subtract' },
        keywords: 'subtract background remove baseline',
      },
      {
        id: 'fold_change',
        label: 'Fold change',
        help: 'Divide each value by a reference to express it as a fold change.',
        tableKinds: NUMERIC,
        action: { type: 'transform', transformKind: 'fold_change' },
        keywords: 'ratio relative',
      },
      {
        id: 'prune',
        label: 'Prune rows',
        help: 'Keep only some rows, for example every other row or a range of X values.',
        tableKinds: NUMERIC,
        action: { type: 'transform', transformKind: 'prune_rows' },
      },
      { id: 'transpose', label: 'Transpose X and Y', help: 'Swap rows and columns.', tableKinds: [], action: NOT_YET('Transposing') },
      { id: 'fraction', label: 'Fraction of total', help: 'Divide each value by its column or grand total.', tableKinds: [], action: NOT_YET('Fraction of total') },
    ],
  },
];

export const ALL_ENTRIES: CatalogEntry[] = ANALYSIS_CATALOG.flatMap((c) => c.entries);

export function findEntry(id: string): CatalogEntry | undefined {
  return ALL_ENTRIES.find((e) => e.id === id);
}

/** Whether an entry can analyze a table of this kind, and if not, why. */
export function availability(entry: CatalogEntry, kind: TableKind | undefined): { ok: boolean; reason?: string } {
  if (entry.action.type === 'unavailable') return { ok: false, reason: entry.action.reason };
  if (!kind) return { ok: false, reason: 'Choose a data table first.' };
  if (entry.tableKinds.includes(kind)) return { ok: true };
  if (kind === 'xy' && (entry.id === 't_tests' || entry.id === 'one_way')) {
    return {
      ok: false,
      reason:
        'On XY data, X is a factor. To compare two data sets at each X use "Two groups at each level"; to test X, the data sets and their interaction use Two-way ANOVA (both under "Continuous outcome, two categorical factors").',
    };
  }
  const names: Record<TableKind, string> = {
    xy: 'XY',
    column: 'Column',
    grouped: 'Grouped',
    nested: 'Nested',
    contingency: 'Contingency',
    survival: 'Survival',
    parts_of_whole: 'Parts of whole',
    multiple_variables: 'Multiple variables',
  };
  const want = entry.tableKinds.map((k) => names[k]).join(' or ');
  return { ok: false, reason: `${entry.label} needs a ${want} table; this is a ${names[kind]} table.` };
}

export { ALL_DATA };
