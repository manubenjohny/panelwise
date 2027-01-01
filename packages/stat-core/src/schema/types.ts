/**
 * Canonical `.panelwise.json` v1.0.0 Schema Types
 *
 * Pure TypeScript (zero DOM, zero Node builtins).
 * Shared source of truth across `@sigcurve/stat-core`, `@sigcurve/stat-data`,
 * `@sigcurve/mcp-server`, `@sigcurve/cli`, and `@sigcurve/web`.
 */

import type {
  HeatmapColourMap,
  EventBarSpec,
  EventTickSpec,
  ShadedRegionSpec,
  TraceMeasurementNode,
  TracePlotOptions,
  TraceSet,
} from './trace-types.js';
import type { CytometryPlotOptions, CytometrySet } from './cytometry-types.js';
import type { Illustration, IllustrationPanelContent } from './illustration-types.js';

export const SIGCURVE_SCHEMA_VERSION = '1.0.0' as const;
/**
 * Written in place of 1.0.0 by a project that holds an illustration, so that programs that do not know
 * illustrations refuse it (see `schema-version.ts`).
 */
export const ILLUSTRATION_SCHEMA_VERSION = '1.1.0' as const;
export type SigCurveSchemaVersion = typeof SIGCURVE_SCHEMA_VERSION | typeof ILLUSTRATION_SCHEMA_VERSION;

export type MetadataValue = string | number | boolean | null;
export type MetadataMap = Record<string, MetadataValue>;

// ============================================================================
// 1. Non-Destructive Cell Exclusions & Audit Trail
// ============================================================================

export type ExclusionSource = 'manual' | 'rout' | 'grubbs';

export interface CellRef {
  /** Column / series / group / arm / slice ID (or '__x__' for XY X column). */
  columnId: string;
  /** 0-based subcolumn index (replicate index, bio-replicate index for nested, or 0). */
  subcolumnIndex: number;
  /** 0-based row index (or technical observation index for nested tables). */
  rowIndex: number;
}

export interface CellExclusion {
  id: string;
  cellRef: CellRef;
  /** Toggling flips live recomputation without deleting audit history. */
  active: boolean;
  source: ExclusionSource;
  /** Optional algorithmic diagnostic (e.g. "ROUT (Q = 1.0%, residual z = 4.82)"). */
  ruleDetail?: string;
  /** User or algorithm rationale recorded in provenance and Methods Paragraph. */
  reason: string;
  /** ISO-8601 timestamp. */
  timestamp: string;
  /**
   * The Identify Outliers analysis that excluded this value automatically. That analysis keeps
   * testing (and listing) the value; every other analysis leaves it out.
   */
  analysisId?: string;
}

// ============================================================================
// 2. The 8 Prism-Compatible Data Table Archetypes
// ============================================================================

export type TableKind =
  | 'xy'
  | 'column'
  | 'grouped'
  | 'nested'
  | 'contingency'
  | 'survival'
  | 'parts_of_whole'
  | 'multiple_variables';

export type CellValue = number | null;

export type SubcolumnFormat =
  | 'replicates'
  | 'mean_sd_n'
  | 'mean_sem_n'
  | 'mean_ci_n';

export type XColumnFormat = 'numbers' | 'mean_sd' | 'mean_sem' | 'mean_ci';

export interface BaseDataTable {
  id: string;
  name: string;
  kind: TableKind;
  notes?: string;
  sourceFile?: string;
  rowTitles?: string[];
  exclusions: CellExclusion[];
  metadata?: MetadataMap;
}

export interface XYSeriesColumn {
  id: string;
  name: string;
  /** Indexed as subcolumns[subcolumnIndex][rowIndex]. */
  subcolumns: CellValue[][];
  subcolumnLabels?: string[];
  color?: string;
}

export interface XYTable extends BaseDataTable {
  kind: 'xy';
  xTitle?: string;
  xUnits?: string;
  xFormat: XColumnFormat;
  xValues: CellValue[];
  /** Optional X error values (SD / SEM / lower CI error) for Deming or X error bars. */
  xError?: CellValue[];
  /** Optional asymmetric upper X error values. */
  xErrorUpper?: CellValue[];
  yTitle?: string;
  yUnits?: string;
  subcolumnFormat: SubcolumnFormat;
  subcolumnCount: number;
  series: XYSeriesColumn[];
}

export interface NumericDataColumn {
  id: string;
  name: string;
  values: CellValue[];
  color?: string;
}

export interface ColumnTable extends BaseDataTable {
  kind: 'column';
  yTitle?: string;
  yUnits?: string;
  /** True when rows represent matched subjects (paired t, 1-way RM ANOVA, Friedman). */
  matchedRows?: boolean;
  columns: NumericDataColumn[];
}

export interface GroupedDataColumn {
  id: string;
  name: string;
  /** Indexed as subcolumns[subcolumnIndex][rowIndex]. */
  subcolumns: CellValue[][];
  subcolumnLabels?: string[];
  color?: string;
}

export interface RepeatedMeasuresConfig {
  rowFactor?: boolean;
  columnFactor?: boolean;
  subjectIds?: string[];
}

export interface GroupedTable extends BaseDataTable {
  kind: 'grouped';
  rowFactorName?: string;
  columnFactorName?: string;
  yTitle?: string;
  yUnits?: string;
  rowLabels: string[];
  subcolumnFormat: SubcolumnFormat;
  subcolumnCount: number;
  repeatedMeasures?: RepeatedMeasuresConfig;
  groups: GroupedDataColumn[];
}

export interface NestedBioReplicate {
  id: string;
  name: string;
  /** Optional shared experiment/donor/batch ID for SuperPlot color matching across groups. */
  batchId?: string;
  /** Technical observations within this biological replicate. */
  values: CellValue[];
}

export interface NestedGroupColumn {
  id: string;
  name: string;
  color?: string;
  replicates: NestedBioReplicate[];
}

export interface NestedTable extends BaseDataTable {
  kind: 'nested';
  yTitle?: string;
  yUnits?: string;
  groupFactorName?: string;
  bioReplicateLabel?: string;
  groups: NestedGroupColumn[];
}

export interface ContingencyColumn {
  id: string;
  name: string;
  counts: CellValue[];
}

export interface ContingencyTable extends BaseDataTable {
  kind: 'contingency';
  rowFactorName?: string;
  columnFactorName?: string;
  rowLabels: string[];
  columns: ContingencyColumn[];
}

/** 1 = event occurred, 0 = right-censored, null = missing. */
export type SurvivalEventStatus = 0 | 1 | null;

export interface SurvivalArmColumn {
  id: string;
  name: string;
  times: CellValue[];
  status: SurvivalEventStatus[];
  color?: string;
}

export interface SurvivalTable extends BaseDataTable {
  kind: 'survival';
  timeTitle?: string;
  timeUnits?: string;
  arms: SurvivalArmColumn[];
}

export interface PartsSlice {
  id: string;
  label: string;
  value: CellValue;
  color?: string;
}

export interface PartsOfWholeTable extends BaseDataTable {
  kind: 'parts_of_whole';
  valueTitle?: string;
  valueUnits?: string;
  slices: PartsSlice[];
}

export type MultiVarColumnKind = 'numeric' | 'categorical' | 'ordinal' | 'id';

export interface MultiVarColumn {
  id: string;
  name: string;
  kind: MultiVarColumnKind;
  units?: string;
  values: (number | string | null)[];
  levels?: string[];
}

export interface MultipleVariablesTable extends BaseDataTable {
  kind: 'multiple_variables';
  columns: MultiVarColumn[];
}

export type DataTable =
  | XYTable
  | ColumnTable
  | GroupedTable
  | NestedTable
  | ContingencyTable
  | SurvivalTable
  | PartsOfWholeTable
  | MultipleVariablesTable;

// ============================================================================
// 3. Reactive Transform Pipeline
// ============================================================================

export type TransformTargetAxis = 'x' | 'y' | 'both' | 'columns';

export interface Log10TransformStep {
  id: string;
  kind: 'log10';
  target: TransformTargetAxis;
  columnIds?: string[];
  offset?: number;
  multiplier?: number;
}

export interface LnTransformStep {
  id: string;
  kind: 'ln';
  target: TransformTargetAxis;
  columnIds?: string[];
  offset?: number;
  multiplier?: number;
}

export interface Normalize0100TransformStep {
  id: string;
  kind: 'normalize_0_100';
  zeroDef: 'smallest_in_series' | 'smallest_overall' | 'first_row' | 'column_mean' | 'constant';
  zeroValue?: number;
  zeroColumnId?: string;
  hundredDef: 'largest_in_series' | 'largest_overall' | 'last_row' | 'column_mean' | 'constant';
  hundredValue?: number;
  hundredColumnId?: string;
  outputScale?: 'percent' | 'fraction';
  columnIds?: string[];
}

export interface BaselineSubtractTransformStep {
  id: string;
  kind: 'baseline_subtract';
  mode: 'subtract' | 'ratio' | 'percent_change';
  baselineSource: 'first_row' | 'row_index' | 'column_mean' | 'constant';
  baselineRowIndex?: number;
  baselineColumnId?: string;
  baselineValue?: number;
  columnIds?: string[];
}

export interface FoldChangeTransformStep {
  id: string;
  kind: 'fold_change';
  controlSource: 'first_column' | 'column_id' | 'first_row' | 'constant';
  controlColumnId?: string;
  controlValue?: number;
  log2Output?: boolean;
  columnIds?: string[];
}

export interface DdCtTransformStep {
  id: string;
  kind: 'ddCt';
  referenceGeneColumnId?: string;
  referenceGeneRowLabel?: string;
  calibratorColumnId?: string;
  calibratorGroupName?: string;
  efficiency?: number;
  outputMode?: 'fold_change' | 'log2_fold_change' | 'delta_ct' | 'delta_delta_ct';
}

export interface PruneRowsTransformStep {
  id: string;
  kind: 'prune_rows';
  mode: 'every_kth' | 'range' | 'drop_missing' | 'x_range';
  step?: number;
  startRow?: number;
  endRow?: number;
  minX?: number;
  maxX?: number;
}

export interface FormulaColTransformStep {
  id: string;
  kind: 'formula_col';
  targetColumnId?: string;
  outputColumnName: string;
  /** Safe recursive-descent AST expression (never evaluated via eval/Function). */
  expression: string;
  variables?: Record<string, string>;
}

/** Identify Outliers' table of cleaned data: the values its outlier test flags are left blank. */
export interface RemoveOutliersTransformStep {
  id: string;
  kind: 'remove_outliers';
  method: 'rout' | 'grubbs' | 'iterative_grubbs';
  qPercent?: number;
  alpha?: number;
  columnIds?: string[];
  subcolumns?: SubcolumnMode;
  /** The Identify Outliers analysis this step was created from (kept in step with it). */
  analysisId?: string;
}

export type TransformStep =
  | RemoveOutliersTransformStep
  | Log10TransformStep
  | LnTransformStep
  | Normalize0100TransformStep
  | BaselineSubtractTransformStep
  | FoldChangeTransformStep
  | DdCtTransformStep
  | PruneRowsTransformStep
  | FormulaColTransformStep;

export interface TransformNode {
  id: string;
  name: string;
  /** Upstream DataTable.id or TransformNode.id. */
  sourceId: string;
  steps: TransformStep[];
  enabled: boolean;
}

// ============================================================================
// 4. Statistical Analyses, Post-Hoc, REML, Nested, Survival, ROC, PCA & NLReg
// ============================================================================

export type SignificanceStars = 'ns' | '*' | '**' | '***' | '****';

export type PostHocMethod =
  | 'tukey'
  | 'dunnett'
  | 'sidak'
  | 'holm_sidak'
  | 'bonferroni'
  | 'games_howell'
  | 'dunnett_t3'
  | 'tamhane_t2'
  | 'dunn'
  | 'bh_fdr'
  | 'bky_fdr'
  /** Benjamini–Yekutieli FDR (valid under any dependence). */
  | 'by_fdr'
  /** Fisher's LSD: no correction for multiple comparisons; each comparison stands alone. */
  | 'fisher_lsd';

export type PostHocFamily =
  | 'all_pairs'
  | 'vs_control'
  | 'selected_pairs'
  | 'within_rows'
  | 'within_columns'
  /** Two-way: compare column means (main column effect). */
  | 'main_columns'
  /** Two-way: compare row means (main row effect). */
  | 'main_rows';

export interface PostHocSpec {
  method: PostHocMethod;
  family?: PostHocFamily;
  controlGroupId?: string;
  selectedPairs?: Array<[string, string]>;
  alpha?: number;
  fdrQ?: number;
  /** Report differences as (B − A) instead of (A − B). */
  swapDirection?: boolean;
  /** Within-rows/within-columns/main-effect comparisons: each vs every other, vs a control, or chosen pairs. */
  compare?: 'all_pairs' | 'vs_control' | 'selected_pairs';
}

/** How results are reported (Prism's Options tab). Display-only; does not change the statistics. */
export interface ReportOptions {
  /** Significant digits for everything except P values (default 4). */
  significantDigits?: number;
  /** P value style: GP 0.1234 (ns) / 0.0332 (*) …, APA .033, NEJM 0.03, or plain decimals. */
  pValueStyle?: 'gp' | 'apa' | 'nejm' | 'decimal';
  pValueDigits?: number;
  showMeans?: boolean;
  narrative?: boolean;
  graphCIs?: boolean;
  reportEffectSizes?: boolean;
  reportGoodnessOfFit?: boolean;
}

/** Residual checks after a linear-model analysis (Prism's Residuals tab). */
export interface ResidualOptions {
  residualPlot?: boolean;
  homoscedasticityPlot?: boolean;
  qqPlot?: boolean;
  /** Spearman rank correlation between |residual| and predicted value. */
  spearmanHeteroscedasticity?: boolean;
  /** D'Agostino–Pearson, Anderson–Darling, Shapiro–Wilk and Kolmogorov–Smirnov on the residuals. */
  normalityTests?: boolean;
}

export interface ResidualDiagnosticsResult {
  n: number;
  residuals: number[];
  predicted: number[];
  normality?: Array<{ test: string; statistic: number; pValue: number; passed: boolean }>;
  heteroscedasticity?: { rho: number; pValue: number; passed: boolean };
}

export interface PostHocComparison {
  id: string;
  groupAId: string;
  groupAName: string;
  groupBId: string;
  groupBName: string;
  sliceLabel?: string;
  meanDiff: number;
  se?: number;
  statistic: number;
  statisticName: 'q' | 't' | 'z' | 'D';
  df?: number;
  ciLower?: number;
  ciUpper?: number;
  rawPValue?: number;
  adjustedPValue: number;
  isQValue?: boolean;
  significant: boolean;
  stars: SignificanceStars;
}

export interface PostHocResult {
  method: PostHocMethod;
  family: PostHocFamily;
  alpha: number;
  comparisons: PostHocComparison[];
  /**
   * Number of families the multiplicity correction was applied over (Prism's "Number of
   * families"). Two-way within-row/column comparisons set it: Bonferroni, Šídák, Holm–Šídák, FDR and
   * LSD correct every slice together (1 family); Tukey-type tests correct each slice on its own.
   * When absent, each distinct `sliceLabel` is one family.
   */
  familyCount?: number;
  /** Comparisons in each family (Prism's "Number of comparisons per family"), when `familyCount` is set. */
  comparisonsPerFamily?: number;
}

export type SphericityCorrection = 'none' | 'geisser_greenhouse' | 'huynh_feldt';

export type EquationId =
  // Dose-Response
  | 'log_agonist_4pl'
  | 'log_inhibitor_4pl'
  | 'log_agonist_3pl'
  | 'log_inhibitor_3pl'
  | 'log_agonist_4pl_norm'
  | 'log_inhibitor_4pl_norm'
  | 'log_agonist_3pl_norm'
  | 'log_inhibitor_3pl_norm'
  | 'agonist_4pl'
  | 'inhibitor_4pl'
  | 'asymmetric_5pl'
  | 'biphasic_dose_response'
  | 'bell_shaped_dose_response'
  | 'gaddum_schild'
  // Enzyme Kinetics
  | 'michaelis_menten'
  | 'allosteric_sigmoidal'
  | 'competitive_inhibition'
  | 'noncompetitive_inhibition'
  | 'uncompetitive_inhibition'
  | 'mixed_inhibition'
  | 'substrate_inhibition'
  | 'kcat'
  | 'morrison_tight_binding'
  // Receptor Binding
  | 'one_site_specific'
  | 'one_site_total'
  | 'two_site_specific'
  | 'one_site_fit_ki'
  | 'two_site_fit_ki'
  | 'association_kinetics'
  | 'dissociation_kinetics'
  // Exponentials, Growth & Peaks
  | 'one_phase_decay'
  | 'two_phase_decay'
  | 'one_phase_association'
  | 'two_phase_association'
  | 'plateau_then_decay'
  | 'plateau_then_association'
  | 'exponential_growth'
  | 'logistic_growth'
  | 'gompertz_growth'
  | 'richards_growth'
  | 'gaussian_peak'
  | 'lorentzian_peak'
  // Linear, Polynomial & Method Comparison
  | 'linear'
  | 'quadratic'
  | 'cubic'
  | 'deming'
  | 'passing_bablok'
  // Voltage dependence (X = membrane potential, mV)
  | 'boltzmann_activation'
  | 'boltzmann_activation_normalized'
  | 'boltzmann_inactivation'
  | 'boltzmann_inactivation_normalized'
  | 'double_boltzmann_activation'
  | 'linear_iv_reversal'
  | 'boltzmann_iv'
  | 'ghk_current'
  | 'ghk_boltzmann_iv'
  | 'woodhull_block_fraction'
  | 'woodhull_block_iv'
  // Time course (X = time)
  | 'three_phase_decay'
  | 'hodgkin_huxley_current'
  | 'recovery_from_inactivation'
  | 'synaptic_alpha'
  | 'synaptic_double_exponential'
  | 'calcium_transient'
  | 'bleach_corrected_decay'
  | 'frap_recovery'
  | 'frap_recovery_two_phase'
  // Concentration (X = concentration)
  | 'hill_calcium'
  | 'calcium_ratio_calibration'
  | 'calcium_single_wavelength_calibration'
  | 'ghk_permeability_ratio'
  | 'ghk_permeability_ratio_log'
  // Safe Custom AST Equation
  | 'custom';

export type ParameterConstraintMode = 'free' | 'fixed' | 'shared' | 'bounded';

export interface ParameterConstraint {
  mode: ParameterConstraintMode;
  value?: number;
  min?: number;
  max?: number;
  initialGuess?: number;
}

export type WeightingMode = 'none' | '1/Y' | '1/Y2' | '1/X' | '1/X2' | '1/SD2';
export type RobustLossMode = 'none' | 'lorentzian' | 'huber' | 'tukey';
export type ConfidenceIntervalMethod = 'profile_likelihood' | 'asymptotic';

// --- AnalysisSpec Discriminated Union ---

export interface DescriptiveAnalysisSpec {
  kind: 'descriptive';
  alpha?: number;
  ciLevel?: number;
  columnIds?: string[];
  /** Which statistics the results sheet lists (display only; all are computed). All when omitted. */
  show?: string[];
  subcolumns?: SubcolumnMode;
}

/**
 * Prism's Subcolumns choice for column analyses of XY / Grouped replicates: pool all the values of
 * a data set (default), analyze each subcolumn separately, or average each row's subcolumns first.
 */
export type SubcolumnMode = 'pool' | 'each' | 'average';

export type AssumptionTestKind =
  | 'shapiro_wilk'
  | 'dagostino_pearson'
  | 'anderson_darling'
  | 'kolmogorov_smirnov'
  | 'lognormality'
  | 'brown_forsythe'
  | 'levene'
  | 'bartlett';

export interface AssumptionsAnalysisSpec {
  kind: 'assumptions';
  alpha?: number;
  columnIds?: string[];
  tests?: AssumptionTestKind[];
  /** Distributions the normality tests check: the values (normal) and/or their logs (lognormal). Default normal. */
  distributions?: Array<'normal' | 'lognormal'>;
  /** Show a QQ plot of each data set on the results sheet. */
  qqPlot?: boolean;
  subcolumns?: SubcolumnMode;
}

export interface OutliersAnalysisSpec {
  kind: 'outliers';
  method: 'rout' | 'grubbs' | 'iterative_grubbs';
  qPercent?: number;
  alpha?: number;
  columnIds?: string[];
  /** Exclude the identified outliers from the source table (applied once, when switched on). */
  autoExclude?: boolean;
  /** Also create a table of cleaned data (a transform with the outliers removed). */
  cleanedTable?: boolean;
  subcolumns?: SubcolumnMode;
}

export type TailDirection = 'two_sided' | 'greater' | 'less';

export interface OneSampleTestSpec {
  kind: 'one_sample_test';
  method: 'one_sample_t' | 'one_sample_ratio_t' | 'wilcoxon_signed_rank';
  hypotheticalMean: number;
  alpha?: number;
  tail?: TailDirection;
  columnIds?: string[];
  continuityCorrection?: boolean;
  zeroHandling?: 'wilcoxon' | 'pratt';
  subcolumns?: SubcolumnMode;
  report?: ReportOptions;
}

export interface TwoSampleTestSpec {
  kind: 'two_sample_test';
  method:
    | 'student_t'
    | 'welch_t'
    | 'paired_t'
    | 'ratio_paired_t'
    | 'mann_whitney'
    | 'wilcoxon_signed_rank'
    | 'kolmogorov_smirnov';
  groupAId?: string;
  groupBId?: string;
  alpha?: number;
  tail?: TailDirection;
  continuityCorrection?: boolean;
  zeroHandling?: 'wilcoxon' | 'pratt';
  /** Prism t test Options tab: descriptive statistics of each data set analyzed. */
  descriptives?: boolean;
  /** Unpaired t test: also compare the one-mean and two-means models with AICc. */
  compareAicc?: boolean;
  /** Graphs drawn on the results sheet (estimation plot, differences / log ratios, ranks, pairs). */
  graphs?: { estimationPlot?: boolean; differences?: boolean; ranks?: boolean; correlation?: boolean };
  report?: ReportOptions;
  residuals?: ResidualOptions;
}

export interface OneWayAnovaSpec {
  kind: 'one_way_anova';
  method:
    | 'ordinary'
    | 'welch'
    | 'brown_forsythe'
    | 'rm_one_way'
    | 'kruskal_wallis'
    | 'friedman';
  sphericityCorrection?: SphericityCorrection;
  postHoc?: PostHocSpec;
  alpha?: number;
  columnIds?: string[];
  report?: ReportOptions;
  residuals?: ResidualOptions;
  /** Test for linear trend between column mean and column order (ordinary or RM ANOVA). */
  linearTrend?: boolean;
  /** Brown-Forsythe and Bartlett tests for equal SDs (Residuals tab). */
  equalSdTests?: boolean;
}

export interface TwoWayAnovaSpec {
  kind: 'two_way_anova';
  method: 'ordinary_type3' | 'rm_row' | 'rm_column' | 'rm_both';
  sphericityCorrection?: SphericityCorrection;
  postHoc?: PostHocSpec;
  alpha?: number;
  /** Fit the column × row interaction (default true). False = main-effects-only model. */
  includeInteraction?: boolean;
  /** Override the table's factor names for this analysis. */
  rowFactorName?: string;
  columnFactorName?: string;
  subjectName?: string;
  /** Data sets (grouped-table columns) to analyze; all when omitted. */
  columnIds?: string[];
  /** Repeated measures: ANOVA (GLM), mixed-effects model (REML), or ANOVA unless values are missing. */
  rmMethod?: 'glm' | 'mixed' | 'auto';
  report?: ReportOptions;
  residuals?: ResidualOptions;
}

/**
 * Prism's "Multiple t tests (one per row)": compares two data sets at every row of a Grouped or XY
 * table, then corrects the P values for the number of rows.
 */
export interface MultipleTTestsSpec {
  kind: 'multiple_t_tests';
  /** The two data sets compared: [A, B]. The first two when omitted. */
  columnIds?: string[];
  /** Paired: replicate i of A is matched with replicate i of B in the same row. */
  paired?: boolean;
  /** Mann–Whitney (unpaired) or Wilcoxon matched-pairs (paired) instead of t tests. */
  nonparametric?: boolean;
  /** Assume the same scatter in every row: pool one SD over all rows (more degrees of freedom). */
  pooledSd?: boolean;
  /** Unpaired, scatter not pooled: Welch's t test (unequal SDs) in each row. */
  welch?: boolean;
  /** How P values are corrected for testing many rows. */
  correction?: 'bky_fdr' | 'bh_fdr' | 'by_fdr' | 'holm_sidak' | 'sidak' | 'bonferroni' | 'none';
  /** Desired false discovery rate for FDR corrections (Prism's default 1%). */
  fdrQ?: number;
  alpha?: number;
  report?: ReportOptions;
}

export interface RemlMixedSpec {
  kind: 'reml_mixed';
  design: 'one_way_rm' | 'two_way_rm_row' | 'two_way_rm_column' | 'two_way_rm_both';
  dfMethod?: 'satterthwaite' | 'geisser_greenhouse';
  postHoc?: PostHocSpec;
  alpha?: number;
  /** Data sets (grouped-table columns) to analyze; all when omitted. */
  columnIds?: string[];
  rowFactorName?: string;
  columnFactorName?: string;
  report?: ReportOptions;
  /** One-way design: conditional residuals (value - fixed mean - subject BLUP). */
  residuals?: ResidualOptions;
}

export interface NestedModelSpec {
  kind: 'nested_model';
  method: 'nested_t' | 'nested_one_way_anova';
  postHoc?: PostHocSpec;
  alpha?: number;
  /** Data sets (nested-table columns) to analyze; all when omitted. */
  columnIds?: string[];
  /** Nested t test: report the difference as A - B instead of B - A. */
  swapDirection?: boolean;
  /** Denominator df; Satterthwaite when omitted. */
  dfMethod?: 'kenward_roger' | 'satterthwaite' | 'legacy';
  /** Nested-factor variance estimated as zero: keep the term, remove it, or allow a negative estimate. */
  zeroVariance?: 'restrict' | 'remove' | 'negative';
  report?: ReportOptions;
  residuals?: ResidualOptions;
  /** Results sheet: graph the difference (nested t) or each group's mean (nested ANOVA) with its CI. */
  graphCi?: boolean;
}

/** Correction applied across a family of P values (pairs of rows, curves or variables). */
export type FamilyCorrection = 'none' | 'bonferroni' | 'sidak' | 'holm_sidak' | 'bh_fdr' | 'by_fdr' | 'bky_fdr';

export interface ContingencyAnalysisSpec {
  kind: 'contingency';
  method: 'fisher_exact' | 'chi_square' | 'chi_square_trend';
  yatesCorrection?: boolean;
  ciMethod?: 'baptista_pike' | 'woolf';
  alpha?: number;
  /** One-sided P value (2 × 2 tables): Fisher in the direction of the data, chi-square P / 2. */
  tails?: 'two' | 'one';
  /** CI of the relative risk. Default 'katz' (Prism recommends 'koopman'). */
  rrCiMethod?: 'katz' | 'koopman';
  /** CI of the difference between proportions. Default 'newcombe_wilson' (no continuity correction). */
  diffCiMethod?: 'newcombe_wilson' | 'newcombe_wilson_cc' | 'asymptotic';
  /** CI of sensitivity, specificity and predictive values. Default 'wilson'. */
  propCiMethod?: 'wilson' | 'wilson_brown' | 'clopper_pearson';
  /** 2 × 2 effect sizes to report. Undefined: relative risk, difference, odds ratio, sensitivity/specificity. */
  effects?: {
    relativeRisk?: boolean;
    difference?: boolean;
    nnt?: boolean;
    oddsRatio?: boolean;
    /** Sensitivity, specificity, predictive values and likelihood ratios. */
    diagnostic?: boolean;
    /** Phi (2 × 2) or Cramér's V (larger tables). */
    phi?: boolean;
  };
  /** Larger tables: test each pair of rows as its own 2-row table, correcting across pairs. */
  pairwiseRows?: { correction: FamilyCorrection; fdrQ?: number };
  report?: ReportOptions;
}

export interface SurvivalAnalysisSpec {
  kind: 'survival';
  comparisonTest?: 'log_rank' | 'gehan_breslow_wilcoxon' | 'log_rank_trend';
  ciType?: 'log_log' | 'asymptotic';
  alpha?: number;
  riskTableTimes?: number[];
  trendScores?: number[];
  /** Report the log-rank and Gehan-Breslow-Wilcoxon tests (and the trend test with 3+ groups) together. */
  reportBothTests?: boolean;
  /** P value with 3+ groups: full covariance matrix (SAS, SPSS, R survdiff) or Σ(O−E)²/E as Prism 5 did. */
  multiGroupPMethod?: 'sas_spss' | 'prism5';
  /** Compare each pair of curves with the chosen test, correcting across pairs. */
  pairwise?: { correction: FamilyCorrection; fdrQ?: number };
  /** Show survival (default) or deaths (1 − survival), as fractions (default) or percents, in the results tables. */
  display?: { showDeaths?: boolean; percent?: boolean };
  report?: ReportOptions;
}

export interface RocCurveTarget {
  id: string;
  name: string;
  controlColumnId: string;
  caseColumnId: string;
}

export interface RocAnalysisSpec {
  kind: 'roc';
  controlColumnId?: string;
  caseColumnId?: string;
  curves?: RocCurveTarget[];
  seMethod?: 'delong' | 'hanley_mcneil';
  direction?: 'higher_is_positive' | 'lower_is_positive' | 'auto';
  alpha?: number;
  /** CIs of sensitivity and specificity: Wilson score (default) or Clopper-Pearson exact. */
  proportionCi?: 'wilson' | 'clopper_pearson';
}

export interface CorrelationAnalysisSpec {
  kind: 'correlation';
  method: 'pearson' | 'spearman' | 'kendall';
  columnIds?: string[];
  /** Legacy switch for the Benjamini–Hochberg FDR (on when left out); `correction` takes precedence. */
  fdrAdjust?: boolean;
  alpha?: number;
  /** One-tailed P is half the two-tailed P (the sign must have been predicted). */
  tails?: 'two' | 'one';
  /** Correlate only this variable with each of the others (Prism: "each data set vs. a control", "X vs. each Y"). */
  controlId?: string;
  /** 'listwise': drop a row from every coefficient when any chosen variable is missing in it. */
  missing?: 'pairwise' | 'listwise';
  /** Correction across the pairs. Left out: BH FDR if fdrAdjust is not false, else none. */
  correction?: FamilyCorrection;
  /** Desired false discovery rate for the FDR corrections (defaults to alpha). */
  fdrQ?: number;
  /** Results: heat map of r² (or r) for a correlation matrix. */
  heatMap?: 'r' | 'r2';
  report?: ReportOptions;
}

export interface PcaSelectionSpec {
  method: 'parallel' | 'kaiser' | 'eigenvalue' | 'variance' | 'first_k' | 'all';
  /** Parallel analysis: number of simulated data sets (Prism default 1000). */
  simulations?: number;
  /** Parallel analysis: percentile of the simulated eigenvalues (Prism default 95). */
  percentile?: number;
  /** Parallel analysis: random seed, so the selection is reproducible. */
  seed?: number;
  /** 'eigenvalue': keep PCs whose eigenvalue exceeds this. */
  cutoff?: number;
  /** 'variance': keep the fewest PCs that together explain this percent of the variance. */
  percent?: number;
  /** 'first_k': keep this many PCs. */
  k?: number;
}

export interface PcaAnalysisSpec {
  kind: 'pca';
  columnIds?: string[];
  standardize?: boolean;
  /** Legacy: keep the first k PCs (also truncates the eigenvalue table). `selection` takes precedence. */
  maxComponents?: number;
  groupColumnId?: string;
  /** How the PCs to report are chosen; all eigenvalues are always reported. */
  selection?: PcaSelectionSpec;
  /** Principal component regression of this variable on the selected PCs (left out of the PCA). */
  pcrResponseId?: string;
  /** Optional result tables, as on Prism's Output tab. */
  tables?: {
    data?: boolean;
    eigenvectors?: boolean;
    contributionVariables?: boolean;
    correlationVariablesPcs?: boolean;
    contributionCases?: boolean;
    variableMatrix?: boolean;
  };
  /** Graphing: continuous variables mapped to symbol color and size. */
  colorColumnId?: string;
  sizeColumnId?: string;
  /** Graphing: points sharing a value of this variable are joined, in row order. */
  lineColumnId?: string;
  /** Graphs shown with the results. */
  graphs?: { scree?: boolean; variance?: boolean; scores?: boolean; loadings?: boolean; biplot?: boolean };
  report?: ReportOptions;
}

export interface NonlinearModelComparisonSpec {
  mode: 'null_equation' | 'shared_parameters';
  nullEquationId?: EquationId;
  sharedParams?: string[];
  method?: 'extra_ss_f' | 'aicc';
}

/**
 * Optional penalty on chosen parameters (regularized least squares). λ is unit-free: it is
 * scaled by the residual SD of the ordinary fit, so λ = 1 is the MAP estimate under a Gaussian
 * (ridge) or Laplace (LASSO) prior centred on `target` with width `scale`; λ = 0 is the
 * ordinary fit. `autoLambda` chooses λ by k-fold cross-validation instead.
 */
export interface NonlinearRegularizationSpec {
  kind: 'none' | 'ridge' | 'lasso';
  lambda?: number;
  autoLambda?: boolean;
  terms?: Record<string, { target: number; scale: number }>;
}

export interface NonlinearRegressionSpec {
  kind: 'nonlinear_regression';
  equationId: EquationId;
  customExpression?: string;
  seriesIds?: string[];
  constraints?: Record<string, ParameterConstraint>;
  weighting?: WeightingMode;
  robustLoss?: RobustLossMode;
  routQPercent?: number;
  ciMethod?: ConfidenceIntervalMethod;
  alpha?: number;
  compareWith?: NonlinearModelComparisonSpec;
  interpolateUnknowns?: {
    direction: 'x_from_y' | 'y_from_x';
    values: number[];
  };
  /** Deming only: variance of the X errors ÷ variance of the Y errors (σ²x/σ²y), as the dialog asks. Default 1. */
  demingVarianceRatio?: number;
  regularization?: NonlinearRegularizationSpec;
}

export type AnalysisSpec =
  | DescriptiveAnalysisSpec
  | AssumptionsAnalysisSpec
  | OutliersAnalysisSpec
  | OneSampleTestSpec
  | TwoSampleTestSpec
  | OneWayAnovaSpec
  | TwoWayAnovaSpec
  | RemlMixedSpec
  | MultipleTTestsSpec
  | NestedModelSpec
  | ContingencyAnalysisSpec
  | SurvivalAnalysisSpec
  | RocAnalysisSpec
  | CorrelationAnalysisSpec
  | PcaAnalysisSpec
  | NonlinearRegressionSpec;

export interface AnalysisNode {
  id: string;
  name: string;
  /** Upstream DataTable.id or TransformNode.id. */
  sourceId: string;
  spec: AnalysisSpec;
  enabled: boolean;
}

// --- Algorithm Provenance & Parity Signature ---

export type ParityStatus = 'exact' | 'documented_variant' | 'sigcurve_enhanced';

export interface MethodSignature {
  algorithmId: string;
  displayName: string;
  variant: string;
  formulaSummary: string;
  citation: string;
  rEquivalent: string;
  pythonEquivalent: string;
  prismParityStatus: ParityStatus;
  prismParityNote: string;
  knownDivergences: string[];
}

// --- AnalysisResult Discriminated Union ---

export interface DescriptiveSummary {
  groupId: string;
  groupName: string;
  n: number;
  missing: number;
  excluded: number;
  mean: number;
  sd: number;
  sem: number;
  median: number;
  q1: number;
  q3: number;
  iqr: number;
  min: number;
  max: number;
  ciLower: number;
  ciUpper: number;
  geometricMean?: number | null;
  geometricSdFactor?: number | null;
  cvPercent?: number | null;
  skewness?: number | null;
  kurtosis?: number | null;
  /** Descriptive Statistics analysis only (Prism's percentile method and extra statistics). */
  p10?: number | null;
  p90?: number | null;
  geometricCiLower?: number | null;
  geometricCiUpper?: number | null;
  harmonicMean?: number | null;
  harmonicCiLower?: number | null;
  harmonicCiUpper?: number | null;
  quadraticMean?: number | null;
  quadraticCiLower?: number | null;
  quadraticCiUpper?: number | null;
  medianCiLower?: number | null;
  medianCiUpper?: number | null;
  /** Confidence level the CI of the median actually achieves (rank-based). */
  medianCiLevel?: number | null;
}

export interface DescriptiveAnalysisResult {
  kind: 'descriptive';
  alpha: number;
  ciLevel: number;
  groups: DescriptiveSummary[];
  methodSignature?: MethodSignature;
}

export interface GroupAssumptionsResult {
  groupId: string;
  groupName: string;
  n: number;
  shapiroWilk?: { w: number; pValue: number; passed: boolean };
  dagostinoPearson?: { k2: number; pValue: number; passed: boolean };
  andersonDarling?: { a2: number; pValue: number; passed: boolean };
  lognormality?: {
    aiccNormal: number;
    aiccLognormal: number;
    preferred: 'normal' | 'lognormal' | 'indeterminate';
    relativeLikelihood: number;
  };
  kolmogorovSmirnov?: KolmogorovSmirnovResult;
  /** The normality tests run on the logarithms of the values (lognormality tests). */
  lognormal?: NormalityTestSet & { notTested?: string };
  qqPoints: Array<{ theoretical: number; observed: number }>;
}

/** Kolmogorov-Smirnov normality test with the Lilliefors P value (R nortest::lillie.test). */
export interface KolmogorovSmirnovResult {
  ks: number;
  pValue: number;
  /** Prism reports "P > 0.10" when the Dallal-Wilkinson approximation exceeds 0.10. */
  pValueAbove10: boolean;
  passed: boolean;
}

export interface NormalityTestSet {
  shapiroWilk?: { w: number; pValue: number; passed: boolean };
  dagostinoPearson?: { k2: number; pValue: number; passed: boolean };
  andersonDarling?: { a2: number; pValue: number; passed: boolean };
  kolmogorovSmirnov?: KolmogorovSmirnovResult;
}

export interface AssumptionsAnalysisResult {
  kind: 'assumptions';
  alpha: number;
  perGroup: GroupAssumptionsResult[];
  /** Echo of the spec: the tests asked for, the distributions tested, and whether to draw QQ plots. */
  tests?: AssumptionTestKind[];
  distributions?: Array<'normal' | 'lognormal'>;
  qqPlot?: boolean;
  homoscedasticity?: {
    brownForsythe?: { f: number; df1: number; df2: number; pValue: number; passed: boolean };
    levene?: { f: number; df1: number; df2: number; pValue: number; passed: boolean };
    bartlett?: { chi2: number; df: number; pValue: number; passed: boolean };
  };
  methodSignature?: MethodSignature;
}

export interface OutliersGroupResult {
  groupId: string;
  groupName: string;
  n: number;
  robustMean?: number;
  rsdr?: number;
  detected: Array<{
    rowIndex: number;
    subcolumnIndex: number;
    value: number;
    score: number;
    pValue: number;
    qValue?: number;
    flagged: boolean;
    /** The source cell(s) of the value: one cell, or every replicate of a row when averaged. */
    cells?: CellRef[];
  }>;
}

export interface OutliersAnalysisResult {
  kind: 'outliers';
  method: 'rout' | 'grubbs' | 'iterative_grubbs';
  qPercent?: number;
  alpha?: number;
  perGroup: OutliersGroupResult[];
  methodSignature?: MethodSignature;
}

export interface OneSampleGroupResult {
  groupId: string;
  groupName: string;
  n: number;
  hypotheticalMean: number;
  sampleEstimate: number;
  difference: number;
  ciLower: number;
  ciUpper: number;
  statistic: number;
  statisticName: 't' | 'W';
  df?: number;
  pValue: number;
  exact?: boolean;
  effectSize: {
    cohensD?: number;
    hedgesG?: number;
    rankBiserialR?: number;
  };
  significant: boolean;
  stars: SignificanceStars;
  /** Ratio t test: geometric SD factor, and the geometric mean / hypothetical value with its CI. */
  geometricSdFactor?: number;
  ratio?: number;
  ratioCiLower?: number;
  ratioCiUpper?: number;
}

export interface OneSampleTestResult {
  kind: 'one_sample_test';
  method: 'one_sample_t' | 'one_sample_ratio_t' | 'wilcoxon_signed_rank';
  alpha: number;
  tail: TailDirection;
  results: OneSampleGroupResult[];
  methodSignature?: MethodSignature;
}

/** Unpaired t test "compare models using AICc": one shared mean (null) vs two means (alternative). */
export interface TwoSampleAicc {
  n: number;
  sumOfSquaresNull: number;
  sumOfSquaresAlt: number;
  /** Parameters K = means fit + 1 (Prism's convention). */
  parametersNull: number;
  parametersAlt: number;
  aiccNull: number;
  aiccAlt: number;
  /** AICc(null) - AICc(alternative); positive favours two means. */
  difference: number;
  probabilityNull: number;
  probabilityAlt: number;
  preferred: 'null' | 'alternative';
}

/** Values behind the t test graphs (analysis order A / B; pairs only for paired tests). */
export interface TwoSampleGraphData {
  paired: boolean;
  valuesA: number[];
  valuesB: number[];
  /** Paired: B - A per pair. Ratio paired: log10(B / A) per pair. */
  differences?: number[];
  differencesLabel?: string;
  /** Mann-Whitney: midranks of the pooled values by group. */
  ranksA?: number[];
  ranksB?: number[];
  /** Wilcoxon: signed ranks of the differences. */
  signedRanks?: number[];
}

/** Paired tests: "How effective was the pairing?" (Pearson for paired t, Spearman for Wilcoxon). */
export interface PairingEffectiveness {
  method: 'pearson' | 'spearman';
  n: number;
  r: number;
  /** One-tailed P value for r > 0. */
  pValue: number;
  significant: boolean;
  stars: SignificanceStars;
}

export interface TwoSampleTestResult {
  kind: 'two_sample_test';
  method: TwoSampleTestSpec['method'];
  alpha: number;
  tail: TailDirection;
  groupAId: string;
  groupAName: string;
  groupBId: string;
  groupBName: string;
  nA: number;
  nB: number;
  estimateA: number;
  estimateB: number;
  difference: number;
  differenceLabel: string;
  se?: number;
  ciLower: number;
  ciUpper: number;
  statistic: number;
  statisticName: 't' | 'U' | 'W' | 'D';
  df?: number;
  pValue: number;
  exact?: boolean;
  significant: boolean;
  stars: SignificanceStars;
  descriptives?: DescriptiveSummary[];
  aicc?: TwoSampleAicc;
  residualDiagnostics?: ResidualDiagnosticsResult;
  graphData?: TwoSampleGraphData;
  pairingEffectiveness?: PairingEffectiveness;
  effectSize: {
    cohensD?: number;
    hedgesG?: number;
    rankBiserialR?: number;
    geometricMeanRatio?: number;
    geometricCiLower?: number;
    geometricCiUpper?: number;
  };
  fTestVariance?: {
    f: number;
    df1: number;
    df2: number;
    pValue: number;
  };
  methodSignature?: MethodSignature;
}

export interface AnovaTableRow {
  source: string;
  ss: number;
  df: number;
  ms: number;
  f?: number;
  pValue?: number;
  correctedDf?: number;
  correctedPValue?: number;
}

export interface OneWayAnovaResult {
  kind: 'one_way_anova';
  method: OneWayAnovaSpec['method'];
  alpha: number;
  table: AnovaTableRow[];
  omnibus: {
    statistic: number;
    statisticName: 'F' | 'W' | 'H' | 'Q';
    df1: number;
    df2?: number;
    pValue: number;
    significant: boolean;
    stars: SignificanceStars;
  };
  sphericity?: {
    epsilonGG: number;
    epsilonHF: number;
    appliedCorrection: SphericityCorrection;
  };
  effectSize?: {
    etaSquared?: number;
    partialEtaSquared?: number;
    omegaSquared?: number;
    epsilonSquared?: number;
    kendallW?: number;
  };
  groupSummaries: DescriptiveSummary[];
  postHoc?: PostHocResult;
  methodSignature?: MethodSignature;
  residualDiagnostics?: ResidualDiagnosticsResult;
  linearTrend?: LinearTrendResult;
  /** Welch and Brown-Forsythe ANOVAs, both reported when SDs are not assumed equal. */
  unequalVarianceTests?: { welch: OmnibusFTest; brownForsythe: OmnibusFTest };
  equalSdTests?: {
    brownForsythe: OmnibusFTest;
    bartlett: { statistic: number; df: number; pValue: number; significant: boolean; stars: SignificanceStars };
  };
}

export interface OmnibusFTest {
  statistic: number;
  df1: number;
  df2: number;
  pValue: number;
  significant: boolean;
  stars: SignificanceStars;
}

export interface LinearTrendComponent {
  ss: number;
  df: number;
  ms: number;
  f: number;
  dfDen: number;
  pValue: number;
  /** SS of this component / total SS. */
  rSquared: number;
  significant: boolean;
  stars: SignificanceStars;
}

/** One-way ANOVA test for linear trend between column mean and column order (1, 2, 3, ...). */
export interface LinearTrendResult {
  repeatedMeasures: boolean;
  /** Unweighted regression slope of column mean on column number. */
  slope: number;
  /** SS_linear / SS_total. */
  rSquared: number;
  /** SS_linear / SS_between columns. */
  alertingRSquared: number;
  linear: LinearTrendComponent;
  nonlinear?: LinearTrendComponent;
  residual: { ss: number; df: number; ms: number };
  total: { ss: number; df: number };
}

export interface TwoWayAnovaEffect {
  source: 'row_factor' | 'column_factor' | 'interaction' | 'subject' | 'residual';
  label: string;
  ss: number;
  df: number;
  ms: number;
  f?: number;
  pValue?: number;
  partialEtaSquared?: number;
  epsilonGG?: number;
  epsilonHF?: number;
  significant?: boolean;
  stars?: SignificanceStars;
}

export interface TwoWayAnovaResult {
  kind: 'two_way_anova';
  method: TwoWayAnovaSpec['method'];
  alpha: number;
  ssType: 'III';
  table: AnovaTableRow[];
  effects: TwoWayAnovaEffect[];
  cellSummaries: Array<{
    rowLabel: string;
    groupId: string;
    groupName: string;
    summary: DescriptiveSummary;
  }>;
  postHoc?: PostHocResult;
  methodSignature?: MethodSignature;
  warnings?: string[];
  residualDiagnostics?: ResidualDiagnosticsResult;
}

export interface RemlMixedResult {
  kind: 'reml_mixed';
  design: RemlMixedSpec['design'];
  dfMethod: 'satterthwaite' | 'geisser_greenhouse';
  alpha: number;
  converged: boolean;
  singularBoundary: boolean;
  iterations: number;
  remlLogLik: number;
  aic: number;
  bic: number;
  varianceComponents: Array<{
    name: string;
    variance: number;
    sd: number;
    percentOfTotal: number;
    atBoundary: boolean;
  }>;
  fixedEffects: Array<{
    source: string;
    f: number;
    dfNum: number;
    dfDen: number;
    pValue: number;
    significant: boolean;
    stars: SignificanceStars;
  }>;
  marginalMeans: Array<{
    id: string;
    label: string;
    estimate: number;
    se: number;
    df: number;
    ciLower: number;
    ciUpper: number;
  }>;
  postHoc?: PostHocResult;
  methodSignature?: MethodSignature;
  residualDiagnostics?: ResidualDiagnosticsResult;
}

/** Prism nested-analysis options as applied (see NestedModelSpec). */
export interface NestedPrismExtras {
  dfMethod: 'kenward_roger' | 'satterthwaite' | 'legacy';
  zeroVariance: 'restrict' | 'remove' | 'negative';
  /** The nested factor's variance was zero and its term was removed (Legacy df used). */
  randomTermRemoved: boolean;
  /** Negative variance estimate (unbounded REML). */
  negativeVariance: boolean;
  differenceLabel?: string;
  goodnessOfFit?: { remlLogLik: number; remlCriterion: number; aic: number; bic: number; parameters: number };
  residualDiagnostics?: ResidualDiagnosticsResult;
  notes: string[];
}

export interface NestedModelResult {
  kind: 'nested_model';
  method: NestedModelSpec['method'];
  alpha: number;
  converged: boolean;
  singularBoundary: boolean;
  betweenBioVariance: number;
  withinTechVariance: number;
  icc: number;
  fixedEffect: {
    statistic: number;
    statisticName: 't' | 'F';
    dfNum: number;
    dfDen: number;
    pValue: number;
    difference?: number;
    se?: number;
    ciLower?: number;
    ciUpper?: number;
    significant: boolean;
    stars: SignificanceStars;
  };
  groupSummaries: Array<{
    groupId: string;
    groupName: string;
    nBioReplicates: number;
    nTechTotal: number;
    bioMeans: Array<{
      replicateId: string;
      replicateName: string;
      batchId?: string;
      mean: number;
      sd: number;
      n: number;
    }>;
    grandMean: number;
    se: number;
    ciLower: number;
    ciUpper: number;
  }>;
  postHoc?: PostHocResult;
  methodSignature?: MethodSignature;
  prism?: NestedPrismExtras;
}

export interface IntervalEstimate {
  estimate: number;
  ciLower: number;
  ciUpper: number;
  method?: string;
}

export interface ContingencyAnalysisResult {
  kind: 'contingency';
  method: ContingencyAnalysisSpec['method'];
  alpha: number;
  rows: number;
  cols: number;
  totalN: number;
  statistic?: number;
  df?: number;
  pValue: number;
  exact: boolean;
  significant: boolean;
  stars: SignificanceStars;
  expectedCounts: number[][];
  effectSizes?: {
    oddsRatio?: IntervalEstimate & { method: 'baptista_pike' | 'woolf' };
    relativeRisk?: IntervalEstimate;
    attributableRisk?: IntervalEstimate;
    sensitivity?: IntervalEstimate;
    specificity?: IntervalEstimate;
    /** Number needed to treat (1 / difference); CI = reciprocals of the difference's limits. */
    nnt?: IntervalEstimate;
    positivePredictive?: IntervalEstimate;
    negativePredictive?: IntervalEstimate;
    likelihoodRatioPositive?: IntervalEstimate;
    likelihoodRatioNegative?: IntervalEstimate;
  };
  /** Which side a one-sided P value is on ('two' when two-sided). */
  tails?: 'two' | 'one';
  /** The two-sided P value when `pValue` is one-sided. */
  pValueTwoSided?: number;
  /** Phi (2 × 2, 0 to 1) or Cramér's V (larger tables), from the uncorrected Pearson chi-square. */
  phi?: number;
  cramersV?: number;
  /** The analyzed counts and their labels. */
  observed?: number[][];
  rowLabels?: string[];
  colLabels?: string[];
  pairwiseRows?: {
    test: 'fisher_exact' | 'chi_square';
    correction: FamilyCorrection;
    fdrQ?: number;
    comparisons: Array<{
      rowA: number;
      rowB: number;
      pValue: number;
      adjustedPValue: number;
      significant: boolean;
    }>;
  };
  warnings?: string[];
  methodSignature?: MethodSignature;
}

export interface SurvivalCurvePoint {
  time: number;
  survival: number;
  se: number;
  ciLower: number;
  ciUpper: number;
  atRisk: number;
  events: number;
  censored: number;
}

export interface SurvivalCurveResult {
  armId: string;
  armName: string;
  nTotal: number;
  nEvents: number;
  nCensored: number;
  medianSurvival: number | null;
  medianCiLower: number | null;
  medianCiUpper: number | null;
  points: SurvivalCurvePoint[];
}

export interface SurvivalAnalysisResult {
  kind: 'survival';
  alpha: number;
  comparisonTest: 'log_rank' | 'gehan_breslow_wilcoxon' | 'log_rank_trend';
  curves: SurvivalCurveResult[];
  riskTable: {
    times: number[];
    arms: Array<{
      armId: string;
      armName: string;
      atRisk: number[];
    }>;
  };
  comparison?: {
    test: 'log_rank' | 'gehan_breslow_wilcoxon' | 'log_rank_trend';
    chi2: number;
    df: number;
    pValue: number;
    significant: boolean;
    stars: SignificanceStars;
  };
  hazardRatio?: {
    armAId: string;
    armBId: string;
    mantelHaenszel: { hr: number; ciLower: number; ciUpper: number };
    logRank: { hr: number; ciLower: number; ciUpper: number };
  };
  /** How the P value of a 3+ group comparison was computed. */
  multiGroupPMethod?: 'sas_spss' | 'prism5';
  /** Observed and expected events per group (log-rank). */
  observedExpected?: Array<{ armId: string; observed: number; expected: number }>;
  /** Every test computed, when "report both" is chosen. */
  tests?: Array<{
    test: 'log_rank' | 'gehan_breslow_wilcoxon' | 'log_rank_trend';
    chi2: number;
    df: number;
    pValue: number;
    significant: boolean;
    stars: SignificanceStars;
  }>;
  pairwise?: {
    test: 'log_rank' | 'gehan_breslow_wilcoxon';
    correction: FamilyCorrection;
    fdrQ?: number;
    comparisons: Array<{
      armAId: string;
      armBId: string;
      chi2: number;
      pValue: number;
      adjustedPValue: number;
      significant: boolean;
    }>;
  };
  methodSignature?: MethodSignature;
}

export interface RocCurvePoint {
  threshold: number;
  sensitivity: number;
  specificity: number;
  fpr: number;
  sensCiLower: number;
  sensCiUpper: number;
  specCiLower: number;
  specCiUpper: number;
}

export interface RocCurveResult {
  id: string;
  name: string;
  nControl: number;
  nCase: number;
  auc: number;
  se: number;
  ciLower: number;
  ciUpper: number;
  pValue: number;
  optimalCutoff: {
    threshold: number;
    sensitivity: number;
    specificity: number;
    youdenJ: number;
  };
  points: RocCurvePoint[];
}

export interface RocAnalysisResult {
  kind: 'roc';
  alpha: number;
  seMethod: 'delong' | 'hanley_mcneil';
  /** Method of the sensitivity / specificity CIs (Wilson score when omitted). */
  proportionCi?: 'wilson' | 'clopper_pearson';
  curves: RocCurveResult[];
  comparison?: {
    curveAId: string;
    curveBId: string;
    aucDiff: number;
    seDiff: number;
    z: number;
    pValue: number;
    significant: boolean;
    stars: SignificanceStars;
  };
  methodSignature?: MethodSignature;
}

export interface CorrelationPairResult {
  varAId: string;
  varBId: string;
  varAName: string;
  varBName: string;
  n: number;
  r: number;
  rSquared?: number;
  pValue: number;
  qValue?: number;
  /** Multiplicity-adjusted P (q value for the FDR corrections). */
  adjustedPValue?: number;
  ciLower?: number;
  ciUpper?: number;
  significant: boolean;
  stars: SignificanceStars;
}

export interface CorrelationAnalysisResult {
  kind: 'correlation';
  method: 'pearson' | 'spearman' | 'kendall';
  alpha: number;
  variableIds: string[];
  variableNames: string[];
  rMatrix: (number | null)[][];
  pMatrix: (number | null)[][];
  qMatrix?: (number | null)[][];
  nMatrix: number[][];
  pairs: CorrelationPairResult[];
  tails?: 'two' | 'one';
  correction?: FamilyCorrection;
  fdrQ?: number;
  missing?: 'pairwise' | 'listwise';
  /** Rows used by every coefficient (listwise deletion). */
  nComplete?: number;
  controlId?: string;
  methodSignature?: MethodSignature;
}

export interface PcaAnalysisResult {
  kind: 'pca';
  standardize: boolean;
  nSamples: number;
  nVariables: number;
  variableIds: string[];
  variableNames: string[];
  sampleLabels: string[];
  sampleGroups?: (string | null)[];
  eigenvalues: number[];
  varianceExplained: number[];
  cumulativeVariance: number[];
  scores: number[][];
  loadings: number[][];
  /** Number of PCs selected (scores and loadings have this many columns); all eigenvalues are listed. */
  selectedComponents?: number;
  selection?: {
    method: PcaSelectionSpec['method'];
    simulations?: number;
    percentile?: number;
    seed?: number;
    cutoff?: number;
    percent?: number;
    /** Parallel analysis: the chosen percentile of the simulated eigenvalues, one per PC. */
    simulatedThresholds?: number[];
  };
  /** Mean and SD of each variable over the rows analyzed. */
  means?: number[];
  sds?: number[];
  /** Optional tables (selected PCs only, except data and variableMatrix). */
  tables?: {
    data?: number[][];
    eigenvectors?: number[][];
    contributionVariables?: number[][];
    correlationVariablesPcs?: number[][];
    contributionCases?: number[][];
    variableMatrix?: { kind: 'correlation' | 'covariance'; values: number[][] };
  };
  /** Values aligned with the scores rows for graphing. */
  graphVariables?: {
    color?: { name: string; values: (number | null)[] };
    size?: { name: string; values: (number | null)[] };
    line?: { name: string; values: (string | null)[] };
  };
  pcr?: {
    responseId: string;
    responseName: string;
    nRows: number;
    nSkipped: number;
    components: number;
    rSquared: number;
    adjustedRSquared: number;
    ssRegression: number;
    ssResidual: number;
    dfRegression: number;
    dfResidual: number;
    fStatistic: number;
    pValue: number;
    /** Intercept, then one per original variable (back-transformed from the PC coefficients). */
    coefficients: Array<{
      name: string;
      estimate: number;
      se: number;
      ciLower: number;
      ciUpper: number;
      t: number;
      pValue: number;
    }>;
    pcCoefficients: Array<{ name: string; estimate: number; se: number; t: number; pValue: number }>;
  };
  warnings?: string[];
  methodSignature?: MethodSignature;
}

export type ParameterCiStatus =
  | 'bounded'
  | 'lower_unbounded'
  | 'upper_unbounded'
  | 'unbounded'
  | 'fixed'
  /** LASSO penalty set the parameter exactly to its target: not a user constraint; no SE or CI. */
  | 'shrunk_to_target';

export interface FittedParameterResult {
  name: string;
  value: number;
  se: number | null;
  ciLower: number | null;
  ciUpper: number | null;
  ciStatus: ParameterCiStatus;
  constraint: ParameterConstraintMode;
  derived?: boolean;
}

export interface NonlinearResidualPoint {
  x: number;
  yObserved: number;
  yPredicted: number;
  residual: number;
  weight: number;
  rowIndex: number;
  subcolumnIndex: number;
  outlierFlagged?: boolean;
}

export interface NonlinearFitRegularizationResult {
  kind: 'ridge' | 'lasso';
  lambda: number;
  lambdaChosenBy: 'user' | 'cross_validation';
  cv?: { folds: number; grid: Array<{ lambda: number; cvError: number | null }> };
  sigmaRef: number;
  effectiveParameters: number;
  penalty: number;
  terms: Array<{
    name: string;
    target: number;
    scale: number;
    estimate: number;
    unpenalizedEstimate: number | null;
    shrunkToTarget: boolean;
  }>;
}

export interface NonlinearSeriesFitResult {
  seriesId: string;
  seriesName: string;
  converged: boolean;
  ambiguous: boolean;
  iterations: number;
  /** Why the Levenberg–Marquardt iterations stopped (e.g. "Relative SSR change converged"). */
  stopReason?: string;
  /** Present when the fit was penalized (ridge / LASSO). */
  regularization?: NonlinearFitRegularizationResult;
  nPoints: number;
  nExcluded: number;
  df: number;
  ssr: number;
  syx: number;
  rSquared: number;
  adjustedRSquared: number;
  aicc: number;
  parameters: FittedParameterResult[];
  derivedMetrics?: Record<
    string,
    { value: number; ciLower?: number | null; ciUpper?: number | null; units?: string }
  >;
  covarianceMatrix?: number[][];
  correlationMatrix?: number[][];
  maxOffDiagCorr?: number;
  runsTest?: {
    nRuns: number;
    expectedRuns: number;
    pValue: number;
    deviatesFromModel: boolean;
  };
  residuals: NonlinearResidualPoint[];
  curvePoints: Array<{ x: number; y: number; ciLower?: number; ciUpper?: number }>;
  interpolated?: Array<{
    input: number;
    output: number | null;
    ciLower?: number | null;
    ciUpper?: number | null;
  }>;
}

export interface NonlinearRegressionResult {
  kind: 'nonlinear_regression';
  equationId: EquationId;
  equationName: string;
  equationFormula: string;
  weighting: WeightingMode;
  robustLoss: RobustLossMode;
  ciMethod: ConfidenceIntervalMethod;
  alpha: number;
  isGlobalFit: boolean;
  fits: NonlinearSeriesFitResult[];
  globalFit?: {
    converged: boolean;
    ssr: number;
    df: number;
    rSquared: number;
    aicc: number;
    sharedParameters: string[];
  };
  modelComparison?: {
    preferredModel: 'alternative' | 'null';
    method: 'extra_ss_f' | 'aicc';
    fStatistic?: number;
    dfNum?: number;
    dfDen?: number;
    pValue?: number;
    deltaAicc: number;
    probabilityAlternative: number;
    summary: string;
  };
  methodSignature?: MethodSignature;
}

export interface MultipleTTestsRow {
  rowLabel: string;
  nA: number;
  nB: number;
  meanA: number;
  meanB: number;
  /** Mean of A − mean of B (paired: mean of the differences; rank tests: Hodges–Lehmann-type estimate). */
  difference: number;
  se: number;
  ciLower?: number;
  ciUpper?: number;
  statistic: number;
  statisticName: 't' | 'U' | 'W';
  df: number;
  pValue: number;
  /** q value for FDR corrections, multiplicity-adjusted P otherwise (unadjusted for 'none'). */
  adjustedPValue: number;
  /** Discovery (FDR) or significant (other corrections). */
  significant: boolean;
}

export interface MultipleTTestsResult {
  kind: 'multiple_t_tests';
  groupAName: string;
  groupBName: string;
  paired: boolean;
  nonparametric: boolean;
  pooledSd: boolean;
  welch: boolean;
  correction: NonNullable<MultipleTTestsSpec['correction']>;
  alpha: number;
  fdrQ: number;
  rows: MultipleTTestsRow[];
  warnings?: string[];
  methodSignature?: MethodSignature;
}

export type AnalysisResult =
  | DescriptiveAnalysisResult
  | AssumptionsAnalysisResult
  | OutliersAnalysisResult
  | OneSampleTestResult
  | TwoSampleTestResult
  | OneWayAnovaResult
  | TwoWayAnovaResult
  | RemlMixedResult
  | MultipleTTestsResult
  | NestedModelResult
  | ContingencyAnalysisResult
  | SurvivalAnalysisResult
  | RocAnalysisResult
  | CorrelationAnalysisResult
  | PcaAnalysisResult
  | NonlinearRegressionResult;

// ============================================================================
// 5. PlotSpec (Default Column/Grouped Style = `points_mean_sd` + Direct Manipulation)
// ============================================================================

export type PlotKind =
  | 'xy'
  | 'column'
  | 'grouped'
  | 'superplot'
  | 'survival'
  | 'roc'
  | 'contingency'
  | 'parts_of_whole'
  | 'heatmap'
  | 'pca_biplot'
  | 'qq'
  /** Continuous recordings (`sourceId` is a `TraceSet` id). */
  | 'trace'
  /** Fold change against significance, one point per protein / gene, hits labelled. */
  | 'volcano'
  /** Effect sizes with confidence intervals, one row per condition or experiment. */
  | 'forest'
  /** Mass spectrum: one stick per m/z, peaks labelled. */
  | 'spectrum'
  /** Event times as ticks, one row per trial or cell. */
  | 'raster'
  /** Flow cytometry events (`sourceId` is a `CytometrySet` id): dot / density plot or histogram. */
  | 'cytometry';

/**
 * Column/Grouped visual representations.
 * Default MUST be `'points_mean_sd'` (individual data points overlaid on Mean ± SD).
 */
export type ColumnRepresentation =
  | 'points_mean_sd'
  | 'points_mean_sem'
  | 'points_median_iqr'
  | 'bar_points_sd'
  | 'bar_points_sem'
  | 'bar_only'
  | 'box_points'
  | 'violin_points'
  | 'raincloud'
  | 'superplot'
  | 'before_after';

export const DEFAULT_COLUMN_REPRESENTATION: ColumnRepresentation = 'points_mean_sd';

export type ErrorBarStyle = 'sd' | 'sem' | 'ci95' | 'iqr' | 'range' | 'none';

/** A heatmap of a data table: one cell per value (replicates averaged). */
export interface TableHeatmapOptions {
  /** `table` (default): the table's values; `correlation`: the linked correlation matrix. */
  values?: 'table' | 'correlation';
  /** Default `viridis` (`blue_white_red` once values are z-scores). */
  colourMap?: HeatmapColourMap;
  /** Colour limits. Null / absent: the 1st–99th percentile (around zero for a diverging map). */
  min?: number | null;
  max?: number | null;
  /** Show each row or column as z-scores (its mean 0, SD 1), to compare patterns. Default `none`. */
  scale?: 'none' | 'rows' | 'columns';
  /** Write the values in the cells. Default: when the cells are large enough. */
  showValues?: boolean;
  /** Decimals for the values written. Default: automatic. */
  decimals?: number;
  /** Swap rows and columns. */
  transpose?: boolean;
  /** Colour-bar title. Default: the table's quantity, or "z-score". */
  label?: string;
  /** What the rows / columns drawn are. Default: from the table; '' writes nothing. */
  rowTitle?: string;
  columnTitle?: string;
  /**
   * Reorder rows and / or columns by hierarchical clustering (average linkage, UPGMA) of the
   * values shown, with the dendrogram drawn left of the rows / above the columns. Default `none`.
   */
  cluster?: 'none' | 'rows' | 'columns' | 'both';
  /** Distance used for clustering: Euclidean (default) or 1 − Pearson r. */
  distance?: 'euclidean' | 'correlation';
}

/** Volcano plot (`kind: 'volcano'`): fold change against −log10 P, one point per row. */
export interface VolcanoPlotOptions {
  /** Column naming each row (gene, protein). Default: the first name column, else the row titles. */
  labelColumnId?: string;
  /** Fold-change column (usually log2). Default: guessed from the column names. */
  foldChangeColumnId?: string;
  /** P-value column: raw or adjusted P, or −log10 P. Default: guessed from the column names. */
  pValueColumnId?: string;
  /** The P column already holds −log10 P. Default: guessed from its name and values. */
  pIsNegLog10?: boolean;
  /** A hit changes by at least ± this fold change (in the column's units). Default 1. */
  foldChangeThreshold?: number;
  /** A hit has P below this. Default 0.05. */
  pThreshold?: number;
  upColor?: string;
  downColor?: string;
  /** Points that are not hits. Default muted grey. */
  nsColor?: string;
  /** Label the N most significant hits. Default 10. */
  labelTop?: number;
  /** Always label these rows (by name, case ignored). */
  labelNames?: string[];
  /** Write the number of hits up and down. Default true. */
  showCounts?: boolean;
  /** Point diameter in pt. Default 3. */
  pointSizePt?: number;
}

/** Forest plot (`kind: 'forest'`): an estimate with its confidence interval per row, in table order. */
export interface ForestPlotOptions {
  /** Column naming each row. Default: the first name column, else the row titles. */
  labelColumnId?: string;
  /** Default: guessed from the column names, else the first numeric column. */
  estimateColumnId?: string;
  lowerColumnId?: string;
  upperColumnId?: string;
  /** Marker area in proportion to this column (e.g. weight or n). */
  weightColumnId?: string;
  /** Line of no effect: `auto` (1 for ratios, else 0), at 0, at 1, or none. Default `auto`. */
  reference?: 'auto' | 'zero' | 'one' | 'none';
  /** Log axis. Default: on for ratios. */
  logScale?: boolean;
  /** Write "estimate [lower, upper]" right of the plot. Default true. */
  showValues?: boolean;
  /** Decimals of the values written. Default 2. */
  decimals?: number;
  /** Marker size in pt. Default 5. */
  markerSizePt?: number;
  color?: string;
}

/** Mass spectrum (`kind: 'spectrum'`) of an XY table: x = m/z, y = intensity. The x range is `xAxis.min / max`. */
export interface SpectrumPlotOptions {
  /** XY data set drawn. Default: the first. */
  seriesId?: string;
  /** Intensity as % of the tallest peak shown (default) or as measured. */
  intensity?: 'relative' | 'raw';
  /** `sticks` (default): a line from the baseline per m/z; `profile`: one continuous line. */
  style?: 'sticks' | 'profile';
  /** Label the N tallest peaks with their m/z. Default 5. */
  labelTop?: number;
  /** Decimals of the m/z labels. Default 2. */
  decimals?: number;
  /** Least gap between two labels in mm; a peak whose label would come closer is not labelled. Default 1. */
  labelGapMm?: number;
  /** Also label the peaks nearest these m/z values. */
  labelMz?: number[];
  color?: string;
  /** Stick / line width in pt. Default 0.75. */
  lineWidthPt?: number;
}

/** Event raster (`kind: 'raster'`): each column is a trial or cell, its values event times. The time range is `xAxis.min / max`. */
export interface RasterPlotOptions {
  /** Tick height as a fraction of the row. Default 0.8. */
  tickHeight?: number;
  /** Tick width in pt. Default 0.75. */
  tickWidthPt?: number;
  color?: string;
  /** Row order: as entered (default), by first event, or by number of events (most first). */
  sort?: 'none' | 'first_event' | 'count';
  /** Shaded stimulus window, in the units of the event times. */
  stimulus?: { start: number; end: number; label?: string } | null;
  /** Row names, numbers or nothing. Default: names when they fit, else numbers. */
  rowLabels?: 'auto' | 'names' | 'numbers' | 'none';
}

export type PaletteId =
  | 'okabe_ito'
  | 'viridis'
  | 'nature_npg'
  | 'science_aaas'
  | 'lancet'
  | 'prism_classic'
  | 'tol_bright'
  | 'grayscale'
  | 'custom';

export type CvdSimulationMode =
  | 'none'
  | 'protanopia'
  | 'deuteranopia'
  | 'tritanopia'
  | 'achromatopsia';

export type PlotMarkerShape =
  | 'circle'
  | 'square'
  | 'triangle'
  | 'triangle-down'
  | 'diamond'
  | 'cross'
  | 'plus';

export type JournalPresetId =
  | 'single'
  | 'narrow'
  | 'one-and-half'
  | 'double'
  | 'full-page'
  | 'nature-1col'
  | 'nature-1.5col'
  | 'nature-2col'
  | 'cell-1col'
  | 'cell-2col'
  | 'science-1col'
  | 'science-2col'
  | 'pnas-1col'
  | 'pnas-2col'
  | 'elife-1col'
  | 'elife-2col'
  | 'presentation-16x9'
  | 'custom';

export interface AxisBreakSpec {
  start: number;
  end: number;
  gapMm?: number;
}

export interface AxisSpec {
  title: string;
  scale: 'linear' | 'log10' | 'log2' | 'ln';
  min?: number | null;
  max?: number | null;
  tickStep?: number | null;
  /**
   * Tick label format. 'percent' reads values as fractions (0.25 → "25%"; survival curves, already
   * on a 0–100 scale, keep their numbers); 'integer' places ticks on whole numbers only;
   * 'scientific' keeps the digits that tell ticks apart (1.025×10⁵).
   */
  tickFormat?: 'auto' | 'scientific' | 'power10' | 'integer' | 'percent';
  showMinorTicks?: boolean;
  axisBreak?: AxisBreakSpec;
  /** Gridlines at the major ticks. */
  showGrid?: boolean;
  /** Thinner gridlines where the minor ticks are (or would be), with or without the major ones. */
  showMinorGrid?: boolean;
  reverse?: boolean;
  /**
   * `'axis'` (default): line, ticks, tick labels and title. `'scale_bar'`: a calibrated bar
   * instead (electrophysiology / imaging traces). `'hidden'`: nothing. When absent, the
   * graph-wide `PlotSpec.axisStyle` (older files) decides.
   */
  style?: AxisDisplayStyle;
  /** Scale-bar settings for this axis (used when `style` is `'scale_bar'`). */
  scaleBar?: AxisScaleBarSpec;
  /** Offset ("exploded") axis: gap in mm between the plot area and this axis line (0–5). */
  offsetMm?: number;
  /** Draw the axis line only from the first to the last tick. */
  trimToTicks?: boolean;
  /**
   * Where this axis crosses the other one, in the other axis' units: on the X axis a Y value
   * (e.g. 0 puts the X axis through y = 0), on the Y axis an X value. Absent / null: at the edge
   * of the plot area (bottom for X, left for Y). Values outside the axis range sit at its edge.
   */
  crossesAt?: number | null;
  /**
   * Which edge of the plot the axis runs along when it does not cross at a value: the X axis at
   * the 'bottom' (default) or 'top', the Y axis on the 'left' (default) or 'right'. The room for
   * its numbers and title moves with it.
   */
  side?: AxisSide;
  /**
   * Which side of the axis line the numbers and ticks go. 'auto' (default): outside the plot (an
   * axis crossing inside the plot: below for X, left for Y). X axis: 'below' | 'above';
   * Y axis: 'left' | 'right'.
   */
  numbersSide?: AxisLabelSide;
  /** Where the axis title goes; every part is optional and unset means automatic. */
  titlePlacement?: AxisTitlePlacement;
  /** How the numbers (tick labels, names of groups) are written: direction, bold, italic, underlined. */
  numbersText?: AxisTextStyle;
  /** How the axis title is written. */
  titleText?: AxisTextStyle;
}

/**
 * How one kind of text of an axis is written. Every part is optional, and unset means as Panelwise sets it
 * (numbers level, or leaning where names of groups are long; the X title level; the Y title bottom to top).
 */
export interface AxisTextStyle {
  /**
   * The way the text reads: 'horizontal' left to right, 'up' bottom to top, 'down' top to bottom, 'angle' at
   * `angleDeg`. 'auto' or unset: the usual direction.
   */
  direction?: 'auto' | 'horizontal' | 'up' | 'down' | 'angle';
  /** For 'angle': degrees counterclockwise from level, -90 to 90 (45 rises to the right). */
  angleDeg?: number;
  bold?: boolean;
  italic?: boolean;
  /** A line under the whole text. */
  underline?: boolean;
}

/** The plot edge an axis runs along: 'bottom' / 'top' for X, 'left' / 'right' for Y. */
export type AxisSide = 'bottom' | 'top' | 'left' | 'right';

/** A side of the axis line: 'below' / 'above' for X, 'left' / 'right' for Y; 'auto' decides. */
export type AxisLabelSide = 'auto' | 'below' | 'above' | 'left' | 'right';

export interface AxisTitlePlacement {
  /** Side of the axis line. 'auto' (default): beyond the numbers. */
  side?: AxisLabelSide;
  /** Along the axis: 'start' (left / bottom end), 'center' (default) or 'end' (right / top end). */
  align?: 'start' | 'center' | 'end';
  /** Fine adjustment set by dragging the title on the graph, in mm (+x right, +y down). */
  offsetMm?: { x: number; y: number };
}

export type AxisDisplayStyle = 'axis' | 'scale_bar' | 'hidden';

export interface AxisScaleBarSpec {
  /** Bar length in data units. Absent / null: automatic (1, 2 or 5 × 10ⁿ). */
  length?: number | null;
  /** Unit appended to the length, e.g. `ms`, `pA`, `ΔF/F`. */
  unit?: string;
  /** Full custom label; overrides `length + unit`. */
  label?: string;
  /** Corner of the plot area the bar sits at. Default `'bottom_right'`. */
  position?: 'bottom_right' | 'bottom_left' | 'trace_end';
  /** Manual nudge in mm (positive x right, positive y down). */
  offsetMm?: { x: number; y: number };
}

export interface SignificanceBracketOverride {
  id: string;
  sourceAnalysisId?: string;
  comparisonId?: string;
  groupAId: string;
  groupBId: string;
  sliceLabel?: string;
  labelMode: 'stars' | 'exact_p' | 'both' | 'custom';
  customLabel?: string;
  /**
   * Typed P for a manual bracket (no `comparisonId`). A bracket linked to a comparison always shows
   * that comparison's current P (never a stored copy) and is hidden when the comparison is gone.
   */
  pValue?: number;
  visible: boolean;
  /** Manual vertical drag offset in mm (auto-stacked when undefined). */
  yMmOffset?: number;
  /** Optional explicit data-space y anchor. */
  yData?: number;
  xShiftMm?: number;
  tipHeightMm?: number;
}

export interface LegendSpec {
  visible: boolean;
  position:
    | 'top_right'
    | 'top_left'
    | 'bottom_right'
    | 'bottom_left'
    | 'outside_right'
    | 'outside_top'
    | 'custom';
  /** Direct-manipulation drag offset in mm. */
  offsetMm?: { x: number; y: number };
  fontSizePt?: number;
  frame?: boolean;
  /**
   * The corner was chosen. Without it, ROC, Q–Q and PCA graphs move a `top_right` legend to a corner
   * their curves or points leave free.
   */
  cornerChosen?: boolean;
  /** The frame was turned off on a graph that draws one by itself (survival and nested graphs). */
  frameOff?: boolean;
}

export interface PlotAnnotation {
  id: string;
  kind: 'text' | 'callout' | 'arrow' | 'curve_params';
  text: string;
  xMm: number;
  yMm: number;
  anchorSpace?: 'mm' | 'data';
  xData?: number;
  yData?: number;
  targetXMm?: number;
  targetYMm?: number;
  sourceAnalysisId?: string;
  fontSizePt?: number;
  bold?: boolean;
  color?: string;
  boxFill?: string;
  boxStroke?: string;
}

export interface ReferenceLineSpec {
  id: string;
  axis: 'x' | 'y';
  value: number;
  label?: string;
  /** Default grey. */
  color?: string;
  /**
   * Solid, dashed or dotted. Wins over `dashArray`. Absent: `dashArray` decides (an empty
   * string is solid); with neither, the line is dashed.
   */
  lineStyle?: 'solid' | 'dashed' | 'dotted';
  /** Custom dash pattern in mm, e.g. `"1.2 1"`. */
  dashArray?: string;
  strokeWidthPt?: number;
}

export interface InsetZoomSpec {
  id: string;
  xRange: [number, number];
  yRange: [number, number];
  boxMm: { x: number; y: number; width: number; height: number };
  showConnectors?: boolean;
}

export interface SeriesStyleOverride {
  seriesId: string;
  label?: string;
  color?: string;
  fillOpacity?: number;
  symbol?: PlotMarkerShape;
  symbolSizePt?: number;
  /**
   * Filled (the default) or open symbols. An open symbol is hollow: no fill, its edge drawn in
   * the data set's colour (or `symbolEdgeColor`).
   */
  symbolFill?: 'filled' | 'open';
  /** Fill colour of filled symbols. Absent: the data set's colour. */
  symbolFillColor?: string;
  /**
   * Edge (outline) colour of the symbols. Absent: filled symbols keep their thin white edge,
   * open symbols take the data set's colour.
   */
  symbolEdgeColor?: string;
  /**
   * Edge width in pt; 0 draws no edge. Absent: 0.75 pt on open symbols, 0.5 pt on filled
   * symbols given an edge colour, otherwise the thin default edge.
   */
  symbolEdgeWidthPt?: number;
  /** Filled (the default) or open bars, boxes and violins; an open one is only its outline. */
  barFill?: 'filled' | 'open';
  /** Fill colour of the bar, box or violin. Absent: the data set's colour. */
  barFillColor?: string;
  /** Strength of that fill, 0 (none) to 1 (solid). Absent: pale behind data points, strong without them. */
  barFillOpacity?: number;
  /** Outline colour. Absent: the data set's colour (bars, violins) or the ink colour (boxes). */
  barEdgeColor?: string;
  /** Outline width in pt; 0 draws none. Absent: 0.75 pt. */
  barEdgeWidthPt?: number;
  /** Colour of the error bar (and mean line, or whiskers). Absent: ink, or on XY graphs the data set's colour. */
  errorBarColor?: string;
  /** Colour of the line or fitted curve on XY graphs. Absent: the data set's colour. */
  lineColor?: string;
  lineStyle?: 'solid' | 'dashed' | 'dotted' | 'none';
  lineWidthPt?: number;
  /** False leaves the data set off this graph; its data and analyses stay as they are. */
  visible?: boolean;
}

/** XY graphs: what to draw at each X value (Prism's "Show" choices). */
export type XyPointDisplay = 'mean' | 'each' | 'mean_and_each';

export interface XyPlotOptions {
  /** 'mean' = mean ± error bar · 'each' = every replicate · 'mean_and_each' = both. */
  points: XyPointDisplay;
  /** Connect the means (or single values) of each data set with a line, in X order. */
  connect: boolean;
}

export interface SuperPlotOptions {
  /** Show the individual values behind the experiment means. */
  showTechDots: boolean;
  techDotOpacity: number;
  techDotSizePt: number;
  bioMeanSizePt: number;
  /** Colour the symbols by experiment (the same one in every group) or by group. */
  colorBy: 'batch' | 'group';
  showConnectingLines?: boolean;
}

/** What a ROC graph shows beside its curves; everything is shown when absent. */
export interface RocPlotOptions {
  /** The best cutoff (highest Youden index) as a ring on each curve. */
  showCutoff?: boolean;
  /** Area under the curve and its interval in the legend. */
  showAuc?: boolean;
  /** The diagonal of a test no better than chance. */
  showChanceLine?: boolean;
}

export interface SurvivalPlotOptions {
  showCensorTicks: boolean;
  showConfidenceBand: boolean;
  showRiskTable: boolean;
  showMedianLines: boolean;
  showLogRankP: boolean;
  showHazardRatio: boolean;
}

export interface PlotSpec {
  id: string;
  name: string;
  title?: string;
  /** Draw `title` above the graph. Off by default: published panels rarely carry a title. */
  showTitle?: boolean;
  subtitle?: string;
  kind: PlotKind;
  /** Upstream DataTable.id or TransformNode.id. */
  sourceId: string;
  /** Linked AnalysisNode IDs (curve fits, post-hoc brackets, survival, ROC, PCA). */
  analysisIds: string[];
  /**
   * The graph draws only the analyses in `analysisIds`, also when that is none. Set on a graph
   * and its duplicate, so two graphs of one table (each showing some of its groups) keep their
   * own statistics. Absent: a graph without links draws every analysis of its data.
   */
  ownAnalyses?: boolean;
  /** Column / Grouped visual representation; defaults to `'points_mean_sd'`. */
  representation: ColumnRepresentation;
  errorBar: ErrorBarStyle;
  palette: PaletteId;
  customColors?: string[];
  cvdSimulation?: CvdSimulationMode;
  widthMm: number;
  heightMm: number;
  journalPreset?: JournalPresetId;
  /** The font of the graph. Absent: Arial. In a figure that has a font of its own, that of the figure unless `fontOwn`. */
  fontFamily?: string;
  /** The text size of the graph in points. Absent: 8. In a figure that has a text size of its own, that of the figure unless `fontSizeOwn`. */
  fontSizePt?: number;
  /**
   * True: the font is this graph's own. Every graph is made with a font and a size set (Arial, 8 pt), so those
   * alone do not say that they were chosen; see `plotInFigure`.
   */
  fontOwn?: boolean;
  /** True: the text size is this graph's own. */
  fontSizeOwn?: boolean;
  /** Sizes of their own for the numbers along the axes, the axis titles and the title of the graph, in points. Absent: `fontSizePt` (the title 1 pt larger). */
  tickLabelSizePt?: number;
  axisTitleSizePt?: number;
  titleSizePt?: number;
  /** Symbol (marker) diameter in pt for every data set; a data set's own size overrides it. Default 4. */
  symbolSizePt?: number;
  /** Width of bars, boxes and violins in % of the room each group has (100: they touch). Absent: automatic. */
  barWidthPct?: number;
  /** Line width of the error bars in pt. Absent: 0.75 pt. */
  errorBarWidthPt?: number;
  /** Full width of the error bars' caps in pt; 0 draws none. Absent: automatic. */
  errorCapWidthPt?: number;
  /** `up` draws only the half of each error bar above the mean. Absent: both halves (bars without points: up). */
  errorBarDirection?: 'both' | 'up';
  /** Hole of a parts-of-whole graph in % of its diameter; 0 is a full pie. Absent: 48. */
  pieHolePct?: number;
  xAxis: AxisSpec;
  yAxis: AxisSpec;
  showExcludedPoints?: boolean;
  showConfidenceBands?: boolean;
  autoBrackets?: boolean;
  defaultBracketLabelMode?: 'stars' | 'exact_p' | 'both';
  seriesStyles: SeriesStyleOverride[];
  /**
   * Data set ids in the order the graph draws them (left to right, and in the legend). Absent: the
   * order of the data table. The table itself and its analyses are not changed by it.
   */
  seriesOrder?: string[];
  brackets: SignificanceBracketOverride[];
  legend: LegendSpec;
  annotations: PlotAnnotation[];
  referenceLines: ReferenceLineSpec[];
  insets: InsetZoomSpec[];
  superplot?: SuperPlotOptions;
  survival?: SurvivalPlotOptions;
  roc?: RocPlotOptions;
  /** XY graphs only. Absent: means ± error bars (or every replicate when error bars are 'none'). */
  xy?: XyPlotOptions;
  /**
   * How the data frame is drawn. `'axes'` (default) draws axis lines, ticks and titles;
   * `'scale_bars'` replaces them with calibrated scale bars (electrophysiology traces);
   * `'none'` hides the axes without drawing bars.
   */
  axisStyle?: PlotAxisStyle;
  /** Scale-bar settings used when `axisStyle` is `'scale_bars'`. */
  scaleBars?: ScaleBarSpec;
  /** Optional horizontal baseline (zero line) drawn across the plot area. */
  baseline?: BaselineSpec;
  /** Trace graphs only (`kind: 'trace'`). */
  trace?: TracePlotOptions;
  /** Heatmaps (`kind: 'heatmap'`): of the table's values, or of a linked correlation matrix. */
  heatmap?: TableHeatmapOptions;
  /** Volcano plots (`kind: 'volcano'`). */
  volcano?: VolcanoPlotOptions;
  /** Forest plots (`kind: 'forest'`). */
  forest?: ForestPlotOptions;
  /** Mass spectra (`kind: 'spectrum'`). */
  spectrum?: SpectrumPlotOptions;
  /** Event rasters (`kind: 'raster'`). */
  raster?: RasterPlotOptions;
  /** Flow cytometry graphs (`kind: 'cytometry'`): mode, channels, scales and gates. */
  cytometry?: CytometryPlotOptions;
  /** Shaded x- or y-ranges, e.g. a drug application window (any graph kind). */
  shadedRegions?: ShadedRegionSpec[];
  /** Labelled horizontal bars above the data spanning an x window (any graph kind). */
  eventBars?: EventBarSpec[];
  /** Short tick marks at given x values, e.g. stimulus times (any graph kind). */
  eventTicks?: EventTickSpec[];
}

export type PlotAxisStyle = 'axes' | 'scale_bars' | 'none';

export interface ScaleBarSpec {
  /** Horizontal bar length in x data units. Absent / null: automatic (1, 2 or 5 × 10ⁿ, about 20% of the x range). */
  xLength?: number | null;
  /** Unit appended to the x length, e.g. `ms`. */
  xUnit?: string;
  /** Full custom x label; overrides `length + unit`. */
  xLabel?: string;
  /** Vertical bar length in y data units. Absent / null: automatic. */
  yLength?: number | null;
  yUnit?: string;
  yLabel?: string;
  /** Draw the horizontal bar. Default true. */
  showX?: boolean;
  /** Draw the vertical bar. Default true. */
  showY?: boolean;
  /** Anchor of the bars. Default `'bottom_right'`. */
  position?: 'bottom_right' | 'bottom_left' | 'trace_end';
  /** Manual nudge in mm (positive x right, positive y down). */
  offsetMm?: { x: number; y: number };
  /** `'l_shape'` (default) joins the bars at the corner; `'separate'` draws two bars with a gap. */
  style?: 'l_shape' | 'separate';
}

export interface BaselineSpec {
  visible: boolean;
  /** Y value of the line. Default 0. */
  value?: number;
  dashed?: boolean;
}

// ============================================================================
// 6. Multi-Panel Figure Composer (`LayoutSpec`)
// ============================================================================

/**
 * A binary file kept inside the project (microscopy image, blot, schematic SVG).
 * `data` holds the file bytes as base64. In a `.sigcurve` package the bytes live in
 * `assets/<id>.<ext>` and are restored into `data` on load.
 */
export interface WorkspaceAsset {
  id: string;
  /** Original file name, e.g. `cortex_dapi.tif`. */
  name: string;
  /** Stored encoding: `image/png`, `image/jpeg` or `image/svg+xml`. */
  mimeType: string;
  /** Type of the file the user added when it was converted on import (e.g. `image/tiff` → PNG). */
  sourceMimeType?: string;
  widthPx?: number;
  heightPx?: number;
  /** Base64 file bytes. Empty while the bytes are held elsewhere (e.g. browser autosave store). */
  data: string;
  byteLength?: number;
  /** SHA-256 of the file bytes, hex. Set on the assets of illustrations, where equal bytes are stored once. */
  contentHash?: string;
  /** Free-text provenance note (e.g. conversion details). */
  note?: string;
  /**
   * The link a figure arrived with from an analysis program: the same plot sent again
   * replaces this one in its panel (see `scene/sent-figure.ts`).
   */
  source?: { app: string; key: string; alt?: string };
}

export type PanelImageFit = 'contain' | 'cover' | 'stretch';

/** Fractions (0–1) trimmed from each edge of the source image. */
export interface PanelImageCrop {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface ImageScaleBarSpec {
  visible: boolean;
  /** Physical size of one image pixel, in µm. */
  umPerPixel: number;
  /** Bar length, in µm. */
  lengthUm: number;
  position?: 'bottom_right' | 'bottom_left' | 'top_right' | 'top_left';
  /** Bar and label colour. Default white. */
  color?: string;
  /** Draw `"<length> µm"` next to the bar. Default true. */
  showLabel?: boolean;
  /** Bar thickness in pt. Default 2. */
  thicknessPt?: number;
}

/*
 * Annotations drawn on (or beside) a picture. Positions are fractions (0–1) of the full,
 * uncropped picture (`u` across, `v` down), so they stay on the same bands and cells when
 * the panel is moved, resized or cropped.
 */

/** One row of lane labels, e.g. sample names or a +/− treatment row. */
export interface ImageLaneRow {
  /** One label per lane, left to right; '' leaves a lane blank. A lone "-" is drawn as a minus sign. */
  labels: string[];
  /** Row name drawn to the left of the lanes, e.g. "siRNA". */
  title?: string;
  /** Text angle: 0 (default), 45 or 90 degrees. */
  angleDeg?: number;
  /** Draw a run of identical neighbouring labels once, centred over its lanes, with a line under it. */
  merge?: boolean;
}

/** Labels over (or under) the lanes of a blot or gel. */
export interface ImageLaneLabels {
  kind: 'lanes';
  id: string;
  laneCount: number;
  /** Centres of the first and last lane; the lanes between are evenly spaced. */
  firstU: number;
  lastU: number;
  /** Rows in reading order, top to bottom. */
  rows: ImageLaneRow[];
  /** Default 'top'. */
  position?: 'top' | 'bottom';
  fontSizePt?: number;
  color?: string;
}

/** One size-marker tick: its height on the picture and its label, e.g. "100". */
export interface ImageSizeMark {
  v: number;
  label: string;
}

/** Molecular-weight or size ladder: ticks with labels along one edge of the picture. */
export interface ImageSizeMarkers {
  kind: 'markers';
  id: string;
  side: 'left' | 'right';
  marks: ImageSizeMark[];
  /** Heading above the labels, e.g. "kDa" or "bp". */
  unit?: string;
  fontSizePt?: number;
  color?: string;
}

/** Arrow pointing at a feature (a band, a cell). */
export interface ImageArrowAnnotation {
  kind: 'arrow';
  id: string;
  /** Tip of the arrow. */
  u: number;
  v: number;
  /** Direction the arrow points, in degrees clockwise from pointing right (0 → , 90 ↓, 180 ←). */
  angleDeg: number;
  /** Shaft length in mm. Default 3. */
  lengthMm?: number;
  /** Draw only a filled arrowhead (▶), no shaft. */
  headOnly?: boolean;
  /** Text at the tail end, e.g. "pS473". */
  label?: string;
  fontSizePt?: number;
  color?: string;
}

/** Text placed on the picture, or beside it (`outside`) at height `v`. */
export interface ImageTextAnnotation {
  kind: 'text';
  id: string;
  u: number;
  v: number;
  text: string;
  /** Draw in the margin beside the picture instead of on it (e.g. the protein name of a blot strip). */
  outside?: 'left' | 'right';
  fontSizePt?: number;
  bold?: boolean;
  italic?: boolean;
  /** Rotation in degrees, counter-clockwise. */
  angleDeg?: number;
  align?: 'left' | 'center' | 'right';
  color?: string;
}

/** Rectangle marking a region, e.g. the area shown enlarged in an inset. */
export interface ImageBoxAnnotation {
  kind: 'box';
  id: string;
  u0: number;
  v0: number;
  u1: number;
  v1: number;
  dashed?: boolean;
  strokeWidthPt?: number;
  color?: string;
}

/** Straight line, e.g. a bracket over lanes or a line marking an edge. */
export interface ImageLineAnnotation {
  kind: 'line';
  id: string;
  u0: number;
  v0: number;
  u1: number;
  v1: number;
  dashed?: boolean;
  strokeWidthPt?: number;
  color?: string;
}

export type ImageAnnotation =
  | ImageLaneLabels
  | ImageSizeMarkers
  | ImageArrowAnnotation
  | ImageTextAnnotation
  | ImageBoxAnnotation
  | ImageLineAnnotation;

/**
 * A linear change of brightness and contrast, applied the same way to every pixel and channel
 * of a picture (what journals allow): input level `black` becomes black, `white` becomes white,
 * levels between are spread evenly and levels outside clip. Levels run 0–1 (0–255 in 8 bits);
 * `black` may go below 0 and `white` above 1 to lower the contrast. `invert` swaps dark and light.
 */
export interface PictureLevels {
  black: number;
  white: number;
  invert?: boolean;
}

/** One picture in a spliced panel: which file, which part of it, and its own linear levels. */
export interface ImagePiece {
  id: string;
  assetId: string;
  crop?: PanelImageCrop;
  levels?: PictureLevels;
}

/** The thin line drawn at each cut of a spliced picture. */
export interface ImageSpliceLine {
  /** Default mid grey. */
  color?: string;
  /** Default 0.3 pt. */
  widthPt?: number;
}

/**
 * One fluorescence channel: a greyscale picture (kept at its own bit depth) shown in a
 * pseudocolour, from black at `min` to `color` at `max`, linearly. Channels are added
 * together for the merge, as in ImageJ's composite view.
 */
export interface ImageChannel {
  id: string;
  /** Raw data: an 8- or 16-bit greyscale PNG asset (lossless). */
  assetId: string;
  /** e.g. `DAPI`, `GFP`. Written above the channel's tile in the split view. */
  name: string;
  /** Pseudocolour (colour of the brightest value), e.g. `#00FF00`. */
  color: string;
  /** Display range in raw values: `min` and below is black, `max` and above full colour. */
  min: number;
  max: number;
  /** Hidden channels are left out of the merge and the split view. Default true. */
  visible?: boolean;
  /** The channel drawn alone (split view tile): an 8-bit RGB PNG made from the channel. */
  renderAssetId?: string;
}

/** How a fluorescence picture is shown. */
export interface ImageChannelView {
  /** `merge` (default): the channels added together. `split`: each channel next to the merge. */
  mode?: 'merge' | 'split';
  /** Split view arrangement. Default `row`. */
  layout?: 'row' | 'column' | 'grid';
  /** Single channels in grey (default), in their own colour, or as dark on white. */
  single?: 'grey' | 'colour' | 'inverted';
  /** Include the merge as the last tile. Default true. */
  showMerge?: boolean;
  /** Channel names: inside each tile's top-left corner in the channel's colour (default), above the tiles, or none. */
  labels?: 'inside' | 'above' | 'none';
  /** Name of the merge tile. Default `Merge`. */
  mergeLabel?: string;
  /** Gap between tiles in mm. Default 1. */
  gapMm?: number;
  /** Arrows, boxes, lines and text on every tile (default) or on the merge only. */
  marksOn?: 'all' | 'merge';
}

/**
 * A zoom inset: a region of the picture shown enlarged elsewhere on it, with a thin frame, the
 * region outlined and, optionally, lines joining the two. The region is in fractions (0–1) of
 * the whole, uncropped picture, like the labels. The enlarged copy is the same picture drawn
 * again with a crop (no resampling) and keeps the region's proportions (never stretched).
 */
export interface ImageZoomInset {
  id: string;
  /** Region shown enlarged: left, top, width and height, as fractions of the whole picture. */
  x: number;
  y: number;
  w: number;
  h: number;
  /** Where the enlarged copy goes: a corner of the picture (default `top_right`) or at (cx, cy). */
  placement?: 'top_right' | 'top_left' | 'bottom_right' | 'bottom_left' | 'custom';
  /** Centre of the enlarged copy (`custom`), as fractions of the picture shown. */
  cx?: number;
  cy?: number;
  /** Width of the enlarged copy as a fraction of the picture shown. Default 0.4. */
  size?: number;
  /** Frame, outline and connector colour. Default white. */
  color?: string;
  /** Frame and outline width in pt. Default 0.75. */
  borderPt?: number;
  /** Lines from the region to the enlarged copy. Default true. */
  connectors?: boolean;
  /** Text in the enlarged copy's top-left corner, e.g. "i". */
  label?: string;
}

/** One frame of a stack shown in a frame strip. */
export interface ImageStripFrame {
  id: string;
  /** Raw frame: an 8- or 16-bit greyscale PNG asset (values as recorded). */
  assetId: string;
  /** Position in the stack, counting from 1. */
  index: number;
  /** The frame as drawn: an 8-bit RGB PNG made with the strip's display range and colours. */
  renderAssetId?: string;
}

/**
 * Chosen frames of a time-lapse, calcium-imaging movie or z-stack, side by side at one display
 * range. The panel's `assetId` is the first frame's render, so crop, marks and exports work as
 * for any picture; the crop applies to every frame.
 */
export interface ImageFrameStrip {
  frames: ImageStripFrame[];
  /** Display range in raw values, shared by every frame: `min` and below black, `max` and above full. */
  min: number;
  max: number;
  /** Colours. Default `grey`. */
  lut?: 'grey' | 'green' | 'magenta' | 'fire';
  /** Frames in a row (default), a column, or a grid of `columns`. */
  layout?: 'row' | 'column' | 'grid';
  columns?: number;
  /** Gap between frames in mm. Default 1. */
  gapMm?: number;
  /** Time between frames of the stack, in `timeUnit` (needed for time stamps). */
  frameInterval?: number;
  /** Default `s`. */
  timeUnit?: 's' | 'ms' | 'min';
  /** Write the time on each frame. Default true when the interval is known. */
  timeStamps?: boolean;
  /** Frame shown as time 0. Default 1 (the first frame of the stack). */
  zeroFrame?: number;
  /** Colour bar for the display range beside the frames. */
  colorBar?: boolean;
  /** Colour-bar title, e.g. "F (a.u.)". */
  colorBarLabel?: string;
  /** Stack the frames came from: its file name, frame count, channel and bit depth (for the record). */
  source?: string;
  stackFrames?: number;
  channel?: number;
  bitDepth?: 8 | 16;
}

export interface ImagePanelContent {
  kind: 'image';
  /** The picture's file (the first piece's when spliced). */
  assetId: string;
  /**
   * How the picture fills the panel. Default `'contain'` (whole image, aspect kept). Pictures
   * are never distorted: `'stretch'` from older files is drawn as `'contain'`.
   */
  fit?: PanelImageFit;
  crop?: PanelImageCrop;
  /** Linear brightness / contrast of the picture (each piece has its own when spliced). */
  levels?: PictureLevels;
  /**
   * Two or more pictures spliced side by side, left to right, all at one pixel scale (none is
   * resized to match another), with a thin line at each cut. Each piece has its own crop and levels.
   */
  pieces?: ImagePiece[];
  spliceLine?: ImageSpliceLine;
  /**
   * Fluorescence channels. When present, `assetId` is the rendered merge (an 8-bit RGB PNG made
   * from the channels and refreshed whenever they change), so crop, marks and exports work as
   * for any picture. Channel pictures are never spliced and use the channel ranges, not `levels`.
   */
  channels?: ImageChannel[];
  channelView?: ImageChannelView;
  scaleBar?: ImageScaleBarSpec;
  /** Thin frame around the picture. */
  border?: boolean;
  /** Lane labels, size markers, arrows, text and boxes that stay attached to the picture. */
  annotations?: ImageAnnotation[];
  /** Regions shown enlarged on the picture. */
  zooms?: ImageZoomInset[];
  /** Chosen frames of a stack shown side by side (time-lapse, calcium imaging, z-stack). */
  frameStrip?: ImageFrameStrip;
}

export interface TextPanelContent {
  kind: 'text';
  text: string;
  /** Absent: the text size of the figure (8 pt). */
  fontSizePt?: number;
  /** Absent: the font of the figure. */
  fontFamily?: string;
  align?: 'left' | 'center' | 'right';
  bold?: boolean;
  italic?: boolean;
}

/**
 * A change made on the figure page to one piece of an imported drawing. The drawing itself is
 * untouched: the panel's edits are worked in each time it is drawn or exported.
 */
export interface DrawingPieceEdit {
  /** The piece: its place in the drawing, counted from 0 at each level of its groups ("4.0.12"). */
  piece: string;
  /** What the piece was when it was changed; an edit is left out when the drawing has something else there. */
  was?: string;
  /** Taken out of the drawing. */
  hidden?: boolean;
  /** Moved by this much. One unit is the drawing's own unit at the size its text is drawn. */
  dx?: number;
  dy?: number;
  /** A text's wording, and its size in the piece's own units. */
  text?: string;
  fontSize?: number;
  fontFamily?: string;
  bold?: boolean;
  italic?: boolean;
  /** A text's color or a shape's fill (`#rrggbb`; `'none'` for a shape without fill). */
  fill?: string;
  /** A line's or outline's color (`#rrggbb`; `'none'` for no line) and thickness in the piece's own units. */
  stroke?: string;
  strokeWidth?: number;
  dash?: 'solid' | 'dashed' | 'dotted';
}

export interface DiagramPanelContent {
  kind: 'diagram';
  /** Asset holding the original file (SVG, PDF or EPS) exactly as imported. */
  assetId: string;
  /**
   * Asset holding the converted vector drawing (`application/vnd.sigcurve.vector+json`,
   * a JSON `VectorDrawing`). This is what is drawn and exported.
   */
  drawingAssetId?: string;
  /** Default `'contain'` (aspect kept). */
  fit?: PanelImageFit;
  crop?: PanelImageCrop;
  border?: boolean;
  /**
   * Text, line widths, dashes, ticks and symbols keep one size when the panel is resized; the
   * plot scales between them. `scale` is that size in mm per drawing unit. Absent: everything
   * scales together. Not used with `fit: 'cover'`.
   */
  keepSizes?: { scale: number; symbols?: boolean };
  /**
   * All the drawing's writing at the size of its main text. A line's subscripts and
   * superscripts keep their proportion to it. Absent: the sizes of the file.
   */
  oneTextSize?: boolean;
  /** The drawing's text in the figure's font. Absent: the fonts of the file. */
  figureFont?: boolean;
  /** Changes to single pieces of the drawing, made on the figure page. Absent: as the file has it. */
  edits?: DrawingPieceEdit[];
}

/** A title above a panel, on a coloured bar when `fill` is set. */
export interface PanelTitle {
  text: string;
  /** Colour of the bar (`#rrggbb`). Absent: no shading. */
  fill?: string;
  /** Text colour. Absent: black or white, whichever reads better on the bar. */
  color?: string;
  /** Absent: the text size of the figure (8 pt). */
  fontSizePt?: number;
  /** Absent: the font of the figure. */
  fontFamily?: string;
  /** On unless false. */
  bold?: boolean;
  italic?: boolean;
  /** Default `'center'`. */
  align?: 'left' | 'center' | 'right';
}

export interface ShapePanelContent {
  kind: 'shape';
  shape: 'arrow' | 'line' | 'rect' | 'bracket';
  /** Lines and arrows: which way they run inside the panel box. Default `'horizontal'`. */
  orientation?: 'horizontal' | 'vertical' | 'diagonal_down' | 'diagonal_up';
  /** Arrows: where the heads go. Default `'end'`. */
  arrowHeads?: 'end' | 'start' | 'both';
  /** Brackets: which edge of the box the bracket spans. Default `'top'`. */
  side?: 'top' | 'bottom' | 'left' | 'right';
  strokeWidthPt?: number;
  color?: string;
  dashed?: boolean;
  /** Optional text next to the shape (brackets: centred beyond the bracket). */
  label?: string;
}

/** One atom of a 2-D structure drawing. Coordinates are in bond lengths, y pointing down. */
export interface MoleculeAtom {
  /** Element symbol ("C", "N", "Cl"); "*" for an attachment point. */
  el: string;
  x: number;
  y: number;
  /** Hydrogens written with the atom (implicit ones). */
  h?: number;
  charge?: number;
  isotope?: number;
  /** Unpaired electrons. */
  radicals?: number;
}

export interface MoleculeBond {
  /** Atom indices; a wedge or hash starts narrow at `a`. */
  a: number;
  b: number;
  order: 1 | 2 | 3;
  stereo?: 'wedge' | 'hash' | 'wavy';
}

/** A 2-D structure drawing, worked out (with RDKit) when the structure was read. */
export interface MoleculeStructure {
  atoms: MoleculeAtom[];
  bonds: MoleculeBond[];
  /** Rings as atom indices, so ring double bonds are drawn on the inside. */
  rings?: number[][];
}

/** Standard identifiers worked out when the structure was read (for source data and Methods). */
export interface MoleculeIdentifiers {
  /** Canonical SMILES. */
  smiles?: string;
  inchi?: string;
  inchiKey?: string;
  /** Hill formula, e.g. "C9H8O4". */
  formula?: string;
  /** Average molecular weight (g/mol). */
  molecularWeight?: number;
  /** Monoisotopic mass (Da). */
  exactMass?: number;
}

/** A chemical structure drawn from a SMILES string or a MOL file. */
export interface MoleculePanelContent {
  kind: 'molecule';
  /** What was typed or opened, kept as given. */
  input: string;
  format: 'smiles' | 'molfile';
  /** The MOL / SDF file it came from. */
  fileName?: string;
  structure: MoleculeStructure;
  identifiers?: MoleculeIdentifiers;
  /** Name or compound number written under the structure. */
  caption?: string;
  captionBold?: boolean;
  /** Turned in the plane (degrees, clockwise). */
  rotateDeg?: number;
  /** Turned over left-right; wedges and hashes swap so the stereochemistry is kept. */
  flipped?: boolean;
  /** Carbons unlabelled (skeletal, default) or all written out. */
  carbonLabels?: 'none' | 'all';
  /** Colour the heteroatoms (N blue, O red, ...); default black. */
  atomColors?: boolean;
  /**
   * Bond length (mm). Default: ACS proportions at the figure's text size (4.06 mm at 8 pt).
   * Never enlarged to fill the panel; shortened only when the panel is too small.
   */
  bondLengthMm?: number;
  /** Toolkit that read it, e.g. "RDKit 2026.09.3". */
  toolkit?: string;
}

export type LayoutPanelContent =
  | ImagePanelContent
  | TextPanelContent
  | DiagramPanelContent
  | ShapePanelContent
  | MoleculePanelContent
  | IllustrationPanelContent;

export type PanelLabelStyle =
  | 'lowercase-bold'
  | 'uppercase-bold'
  | 'uppercase-regular'
  | 'lowercase-regular'
  | 'none';

export interface LayoutPanel {
  id: string;
  /** Graph shown in the panel. Empty string for image, text, diagram and shape panels. */
  plotId: string;
  /** Auto-assigned (`a, b, c` or `A, B, C`) when omitted. */
  label?: string;
  xMm: number;
  yMm: number;
  widthMm: number;
  heightMm: number;
  zIndex?: number;
  /** Non-graph content. Absent: a graph panel showing `plotId`. */
  content?: LayoutPanelContent;
  /** Graph panels sharing this id get plot areas of the same size (with `alignAxes`). */
  plotSizeGroup?: string;
  /** Text and shape panels carry no panel letter unless this is true; others unless false. */
  showLabel?: boolean;
  /** Set aside (no cell in the current layout): kept in the project but not drawn or lettered. */
  unplaced?: boolean;
  /** Chemical structures drawn on top of the panel (a graph, picture, trace...), moving with it. */
  insets?: PanelInset[];
  /** Title above the panel's content (graphs, pictures, diagrams and structures). */
  title?: PanelTitle;
}

/** A chemical structure placed on another panel, at its own bond length. */
export interface PanelInset {
  id: string;
  content: MoleculePanelContent;
  /** Its centre, as fractions of the panel's drawing area (0 = left / top, 1 = right / bottom). */
  cx: number;
  cy: number;
  /** A white box behind it (so it reads over a picture or data). */
  background?: boolean;
}

/** One cell of a figure layout grid (track indices are 0-based). */
export interface LayoutTemplateCell {
  col: number;
  row: number;
  colSpan: number;
  rowSpan: number;
  /** Panel shown in the cell; null leaves the cell empty. */
  panelId: string | null;
}

/** The layout (template) a figure was arranged with, so it keeps its structure. */
export interface LayoutTemplateState {
  /** Gallery template id, e.g. `grid-2x2` or `big-left-2`. */
  id: string;
  /** Relative column widths. */
  cols: number[];
  /** Relative row heights. */
  rows: number[];
  cells: LayoutTemplateCell[];
}

export interface LayoutSpec {
  id: string;
  name: string;
  journalPreset: JournalPresetId;
  widthMm: number;
  heightMm: number;
  marginMm: {
    top: number;
    right: number;
    bottom: number;
    left: number;
  };
  panelLabelStyle: PanelLabelStyle;
  panelLabelFontSizePt: number;
  /**
   * The font of the figure's text: titles of panels, labels on pictures and in drawings, text panels, and
   * graphs that have no font of their own. One of `FIGURE_FONTS`. Absent: that of the journal style (Arial).
   */
  fontFamily?: string;
  /** The text size of the figure in points, for the same texts where they have no size of their own. Absent: 8. */
  fontSizePt?: number;
  backgroundColor?: string;
  panels: LayoutPanel[];
  sharedAnnotations?: PlotAnnotation[];
  /** Space between panels used by grid arrangement and snapping, in mm. Default 4. */
  gapMm?: number;
  /**
   * Line up the axes of graph panels: panels in a column share the y-axis position,
   * panels in a row share the x-axis position, and plot-area edges match. Off for
   * figures saved before this option existed.
   */
  alignAxes?: boolean;
  /** Keep a strip above each lettered panel for its letter instead of drawing over the content. */
  reserveLabelSpace?: boolean;
  /**
   * Extra space (mm) under a panel's letter and title before its content starts, wherever a
   * panel keeps room for them (pictures and drawings always, graphs with `reserveLabelSpace`
   * or a title). The panels keep their place and size; the content gives up the space.
   */
  labelPaddingMm?: number;
  /** Layout grid the panels were arranged with (absent: free arrangement). */
  template?: LayoutTemplateState;
  /** Recently applied layout template ids, most recent first. */
  recentTemplates?: string[];
  /**
   * A figure arranged by hand (no layout grid): panel ids in the order of their letters, as the
   * user put them in the list. Panels not named follow, in the order they were added. Without
   * it the letters follow the order panels were added. The order of `panels` is the order they
   * are drawn in (what lies on top), which reordering the letters never changes.
   */
  letterOrder?: string[];
  /**
   * Re-space the figure when a picture is added or labels are put around it, so rows stay full
   * width and panels in a row share one height. On unless false. Cropping never does this: it
   * keeps every panel's size.
   */
  keepBoxy?: boolean;
  /** Figure legend text, drafted from the project and then edited by hand (`edited`). */
  legend?: FigureLegend;
}

/** The written legend of a figure. */
export interface FigureLegend {
  text: string;
  /** True once the user has changed the drafted text (so redrafting asks first). */
  edited?: boolean;
}

// ============================================================================
// 7. Methodological Guardrails, Provenance & Canonical Workspace
// ============================================================================

export type GuardrailSeverity = 'info' | 'warning' | 'critical';

export type GuardrailCode =
  | 'small_n_bar_hides_points'
  | 'suspected_pseudoreplication'
  | 'normality_violation'
  | 'homoscedasticity_violation'
  | 'unbounded_profile_ci'
  | 'collinear_parameters'
  | 'singular_reml_boundary'
  | 'rout_outliers_detected'
  | 'exclusions_active'
  | 'sem_vs_sd_caution'
  | 'low_sample_size'
  | 'ambiguous_fit';

export type GuardrailQuickFixAction =
  | 'set_plot_style'
  | 'convert_to_nested_superplot'
  | 'switch_analysis_method'
  | 'constrain_parameter'
  | 'switch_equation'
  | 'apply_rout_exclusions'
  | 'switch_error_bars';

export interface GuardrailQuickFix {
  id: string;
  label: string;
  actionType: GuardrailQuickFixAction;
  payload: Record<string, unknown>;
}

export interface GuardrailDiagnostic {
  id: string;
  code: GuardrailCode;
  severity: GuardrailSeverity;
  targetType: 'table' | 'analysis' | 'plot' | 'layout' | 'workspace';
  targetId: string;
  title: string;
  message: string;
  citation?: string;
  quickFix?: GuardrailQuickFix;
}

export type ProvenanceActor = 'user' | 'agent' | 'system' | 'importer';

export interface ProvenanceEntry {
  id: string;
  /** ISO-8601 timestamp. */
  timestamp: string;
  actor: ProvenanceActor;
  action: string;
  targetId?: string;
  summary: string;
  details?: Record<string, unknown>;
}

export interface WorkspaceNote {
  id: string;
  title: string;
  body: string;
  constants?: Record<string, string>;
}

export interface ComputedWorkspaceSnapshot {
  /** Transient UI flag. These results belong to a prior revision and must not be exported. */
  pending?: boolean;
  evaluatedAt: string;
  engineVersion: string;
  derivedTables: Record<string, DataTable>;
  results: Record<string, AnalysisResult>;
  diagnostics: GuardrailDiagnostic[];
  methodsParagraphs?: Record<string, string>;
}

export interface SigCurveWorkspace {
  schemaVersion: SigCurveSchemaVersion;
  id: string;
  name: string;
  description?: string;
  createdAt: string;
  updatedAt: string;
  metadata?: MetadataMap;
  notes?: WorkspaceNote[];
  tables: DataTable[];
  transforms: TransformNode[];
  analyses: AnalysisNode[];
  plots: PlotSpec[];
  layouts: LayoutSpec[];
  /** Images and diagrams placed on figures (stored inside the project file). */
  assets?: WorkspaceAsset[];
  /** Drawings made of parts, shown by illustration panels. Absent when there are none. */
  illustrations?: Illustration[];
  /** Continuous recordings (ephys sweeps, imaging ΔF/F traces). */
  traceSets?: TraceSet[];
  /** Flow cytometry events read from FCS files (`PlotSpec.kind === 'cytometry'` draws them). */
  cytometrySets?: CytometrySet[];
  /** Live-linked tables measured from trace sets (evaluated by the DAG like transforms). */
  traceMeasurements?: TraceMeasurementNode[];
  provenance: ProvenanceEntry[];
  /** Optional cached DAG output kept strictly separate from raw data for clean Git diffs. */
  computedSnapshot?: ComputedWorkspaceSnapshot;
  /** Details for a data deposition package (title, authors, licence), remembered between exports. */
  deposition?: DepositionMetadata;
  /**
   * What `log()` means in this project's custom equations and formula columns: base 10 (as in
   * Excel and GraphPad Prism). Projects saved before this field existed used the natural log; on
   * opening, their `log(` is rewritten as `ln(` so every equation keeps its meaning.
   */
  expressionLog?: 'log10';
}

/** One author of a data deposition. */
export interface DepositionAuthor {
  name: string;
  affiliation?: string;
  /** ORCID iD, e.g. `0000-0002-1825-0097`. */
  orcid?: string;
}

/** What a data deposition package says about the data set. */
export interface DepositionMetadata {
  title?: string;
  authors?: DepositionAuthor[];
  description?: string;
  keywords?: string[];
  /** SPDX licence id. Default `CC-BY-4.0`. */
  license?: string;
  /** DOI of the paper the data belong to, e.g. `10.1234/abcd`. */
  relatedDoi?: string;
}
