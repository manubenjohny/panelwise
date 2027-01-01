/**
 * Zod Runtime Validation Schemas for `.panelwise.json` v1.0.0
 *
 * Mirrors `types.ts` 1-to-1 with compile-time `satisfies z.ZodType<...>` checks.
 */

import { z } from 'zod';
import {
  ILLUSTRATION_SCHEMA_VERSION,
  SIGCURVE_SCHEMA_VERSION,
  type AnalysisNode,
  type AnalysisResult,
  type AnalysisSpec,
  type CellExclusion,
  type ComputedWorkspaceSnapshot,
  type DataTable,
  type GuardrailDiagnostic,
  type LayoutSpec,
  type MethodSignature,
  type ParityStatus,
  type PlotSpec,
  type PostHocResult,
  type PostHocSpec,
  type ProvenanceEntry,
  type SigCurveWorkspace,
  type TransformNode,
  type TransformStep,
} from './types.js';
import {
  EventBarSpecSchema,
  EventTickSpecSchema,
  ShadedRegionSpecSchema,
  TraceMeasurementNodeSchema,
  TracePlotOptionsSchema,
  HeatmapColourMapSchema,
  TraceSetSchema,
} from './trace-zod.js';
import { CytometryPlotOptionsSchema, CytometrySetSchema } from './cytometry-zod.js';
import { IllustrationPanelContentSchema, IllustrationSchema } from './illustration-zod.js';
import { withSchemaVersion } from './schema-version.js';

export const MetadataValueSchema = z.union([z.string(), z.number(), z.boolean(), z.null()]);
export const MetadataMapSchema = z.record(z.string(), MetadataValueSchema);

export const CellValueSchema = z.number().finite().nullable();

// ============================================================================
// 1. Non-Destructive Cell Exclusions
// ============================================================================

export const ExclusionSourceSchema = z.enum(['manual', 'rout', 'grubbs']);

export const CellRefSchema = z.object({
  columnId: z.string().min(1),
  subcolumnIndex: z.number().int().min(0),
  rowIndex: z.number().int().min(0),
});

export const CellExclusionSchema = z.object({
  id: z.string().min(1),
  cellRef: CellRefSchema,
  active: z.boolean(),
  source: ExclusionSourceSchema,
  ruleDetail: z.string().optional(),
  reason: z.string(),
  timestamp: z.string().min(1),
  analysisId: z.string().optional(),
}) satisfies z.ZodType<CellExclusion>;

// ============================================================================
// 2. All 8 Data Table Archetypes
// ============================================================================

export const TableKindSchema = z.enum([
  'xy',
  'column',
  'grouped',
  'nested',
  'contingency',
  'survival',
  'parts_of_whole',
  'multiple_variables',
]);

export const SubcolumnFormatSchema = z.enum([
  'replicates',
  'mean_sd_n',
  'mean_sem_n',
  'mean_ci_n',
]);

export const XColumnFormatSchema = z.enum(['numbers', 'mean_sd', 'mean_sem', 'mean_ci']);

const BaseDataTableShape = {
  id: z.string().min(1),
  name: z.string().min(1),
  notes: z.string().optional(),
  sourceFile: z.string().optional(),
  rowTitles: z.array(z.string()).optional(),
  exclusions: z.array(CellExclusionSchema),
  metadata: MetadataMapSchema.optional(),
};

export const XYSeriesColumnSchema = z.object({
  id: z.string().min(1),
  name: z.string(),
  subcolumns: z.array(z.array(CellValueSchema)),
  subcolumnLabels: z.array(z.string()).optional(),
  color: z.string().optional(),
});

export const XYTableSchema = z.object({
  ...BaseDataTableShape,
  kind: z.literal('xy'),
  xTitle: z.string().optional(),
  xUnits: z.string().optional(),
  xFormat: XColumnFormatSchema,
  xValues: z.array(CellValueSchema),
  xError: z.array(CellValueSchema).optional(),
  xErrorUpper: z.array(CellValueSchema).optional(),
  yTitle: z.string().optional(),
  yUnits: z.string().optional(),
  subcolumnFormat: SubcolumnFormatSchema,
  subcolumnCount: z.number().int().min(1),
  series: z.array(XYSeriesColumnSchema),
});

export const NumericDataColumnSchema = z.object({
  id: z.string().min(1),
  name: z.string(),
  values: z.array(CellValueSchema),
  color: z.string().optional(),
});

export const ColumnTableSchema = z.object({
  ...BaseDataTableShape,
  kind: z.literal('column'),
  yTitle: z.string().optional(),
  yUnits: z.string().optional(),
  matchedRows: z.boolean().optional(),
  columns: z.array(NumericDataColumnSchema),
});

export const GroupedDataColumnSchema = z.object({
  id: z.string().min(1),
  name: z.string(),
  subcolumns: z.array(z.array(CellValueSchema)),
  subcolumnLabels: z.array(z.string()).optional(),
  color: z.string().optional(),
});

export const RepeatedMeasuresConfigSchema = z.object({
  rowFactor: z.boolean().optional(),
  columnFactor: z.boolean().optional(),
  subjectIds: z.array(z.string()).optional(),
});

export const GroupedTableSchema = z.object({
  ...BaseDataTableShape,
  kind: z.literal('grouped'),
  rowFactorName: z.string().optional(),
  columnFactorName: z.string().optional(),
  yTitle: z.string().optional(),
  yUnits: z.string().optional(),
  rowLabels: z.array(z.string()),
  subcolumnFormat: SubcolumnFormatSchema,
  subcolumnCount: z.number().int().min(1),
  repeatedMeasures: RepeatedMeasuresConfigSchema.optional(),
  groups: z.array(GroupedDataColumnSchema),
});

export const NestedBioReplicateSchema = z.object({
  id: z.string().min(1),
  name: z.string(),
  batchId: z.string().optional(),
  values: z.array(CellValueSchema),
});

export const NestedGroupColumnSchema = z.object({
  id: z.string().min(1),
  name: z.string(),
  color: z.string().optional(),
  replicates: z.array(NestedBioReplicateSchema),
});

export const NestedTableSchema = z.object({
  ...BaseDataTableShape,
  kind: z.literal('nested'),
  yTitle: z.string().optional(),
  yUnits: z.string().optional(),
  groupFactorName: z.string().optional(),
  bioReplicateLabel: z.string().optional(),
  groups: z.array(NestedGroupColumnSchema),
});

export const ContingencyColumnSchema = z.object({
  id: z.string().min(1),
  name: z.string(),
  counts: z.array(CellValueSchema),
});

export const ContingencyTableSchema = z.object({
  ...BaseDataTableShape,
  kind: z.literal('contingency'),
  rowFactorName: z.string().optional(),
  columnFactorName: z.string().optional(),
  rowLabels: z.array(z.string()),
  columns: z.array(ContingencyColumnSchema),
});

export const SurvivalEventStatusSchema = z.union([z.literal(0), z.literal(1), z.null()]);

export const SurvivalArmColumnSchema = z.object({
  id: z.string().min(1),
  name: z.string(),
  times: z.array(CellValueSchema),
  status: z.array(SurvivalEventStatusSchema),
  color: z.string().optional(),
});

export const SurvivalTableSchema = z.object({
  ...BaseDataTableShape,
  kind: z.literal('survival'),
  timeTitle: z.string().optional(),
  timeUnits: z.string().optional(),
  arms: z.array(SurvivalArmColumnSchema),
});

export const PartsSliceSchema = z.object({
  id: z.string().min(1),
  label: z.string(),
  value: CellValueSchema,
  color: z.string().optional(),
});

export const PartsOfWholeTableSchema = z.object({
  ...BaseDataTableShape,
  kind: z.literal('parts_of_whole'),
  valueTitle: z.string().optional(),
  valueUnits: z.string().optional(),
  slices: z.array(PartsSliceSchema),
});

export const MultiVarColumnSchema = z.object({
  id: z.string().min(1),
  name: z.string(),
  kind: z.enum(['numeric', 'categorical', 'ordinal', 'id']),
  units: z.string().optional(),
  values: z.array(z.union([z.number().finite(), z.string(), z.null()])),
  levels: z.array(z.string()).optional(),
});

export const MultipleVariablesTableSchema = z.object({
  ...BaseDataTableShape,
  kind: z.literal('multiple_variables'),
  columns: z.array(MultiVarColumnSchema),
});

export const DataTableSchema = z.discriminatedUnion('kind', [
  XYTableSchema,
  ColumnTableSchema,
  GroupedTableSchema,
  NestedTableSchema,
  ContingencyTableSchema,
  SurvivalTableSchema,
  PartsOfWholeTableSchema,
  MultipleVariablesTableSchema,
]) satisfies z.ZodType<DataTable>;

// ============================================================================
// 3. Transform Pipeline
// ============================================================================

export const TransformTargetAxisSchema = z.enum(['x', 'y', 'both', 'columns']);

export const TransformStepSchema = z.discriminatedUnion('kind', [
  z.object({
    id: z.string().min(1),
    kind: z.literal('log10'),
    target: TransformTargetAxisSchema,
    columnIds: z.array(z.string()).optional(),
    offset: z.number().finite().optional(),
    multiplier: z.number().finite().optional(),
  }),
  z.object({
    id: z.string().min(1),
    kind: z.literal('ln'),
    target: TransformTargetAxisSchema,
    columnIds: z.array(z.string()).optional(),
    offset: z.number().finite().optional(),
    multiplier: z.number().finite().optional(),
  }),
  z.object({
    id: z.string().min(1),
    kind: z.literal('normalize_0_100'),
    zeroDef: z.enum([
      'smallest_in_series',
      'smallest_overall',
      'first_row',
      'column_mean',
      'constant',
    ]),
    zeroValue: z.number().finite().optional(),
    zeroColumnId: z.string().optional(),
    hundredDef: z.enum([
      'largest_in_series',
      'largest_overall',
      'last_row',
      'column_mean',
      'constant',
    ]),
    hundredValue: z.number().finite().optional(),
    hundredColumnId: z.string().optional(),
    outputScale: z.enum(['percent', 'fraction']).optional(),
    columnIds: z.array(z.string()).optional(),
  }),
  z.object({
    id: z.string().min(1),
    kind: z.literal('baseline_subtract'),
    mode: z.enum(['subtract', 'ratio', 'percent_change']),
    baselineSource: z.enum(['first_row', 'row_index', 'column_mean', 'constant']),
    baselineRowIndex: z.number().int().min(0).optional(),
    baselineColumnId: z.string().optional(),
    baselineValue: z.number().finite().optional(),
    columnIds: z.array(z.string()).optional(),
  }),
  z.object({
    id: z.string().min(1),
    kind: z.literal('fold_change'),
    controlSource: z.enum(['first_column', 'column_id', 'first_row', 'constant']),
    controlColumnId: z.string().optional(),
    controlValue: z.number().finite().optional(),
    log2Output: z.boolean().optional(),
    columnIds: z.array(z.string()).optional(),
  }),
  z.object({
    id: z.string().min(1),
    kind: z.literal('ddCt'),
    referenceGeneColumnId: z.string().optional(),
    referenceGeneRowLabel: z.string().optional(),
    calibratorColumnId: z.string().optional(),
    calibratorGroupName: z.string().optional(),
    efficiency: z.number().positive().optional(),
    outputMode: z.enum(['fold_change', 'log2_fold_change', 'delta_ct', 'delta_delta_ct']).optional(),
  }),
  z.object({
    id: z.string().min(1),
    kind: z.literal('remove_outliers'),
    method: z.enum(['rout', 'grubbs', 'iterative_grubbs']),
    qPercent: z.number().gt(0).lte(50).optional(),
    alpha: z.number().gt(0).lt(1).optional(),
    columnIds: z.array(z.string()).optional(),
    subcolumns: z.enum(['pool', 'each', 'average']).optional(),
    analysisId: z.string().optional(),
  }),
  z.object({
    id: z.string().min(1),
    kind: z.literal('prune_rows'),
    mode: z.enum(['every_kth', 'range', 'drop_missing', 'x_range']),
    step: z.number().int().min(1).optional(),
    startRow: z.number().int().min(0).optional(),
    endRow: z.number().int().min(0).optional(),
    minX: z.number().finite().optional(),
    maxX: z.number().finite().optional(),
  }),
  z.object({
    id: z.string().min(1),
    kind: z.literal('formula_col'),
    targetColumnId: z.string().optional(),
    outputColumnName: z.string().min(1),
    expression: z.string().min(1),
    variables: z.record(z.string(), z.string()).optional(),
  }),
]) satisfies z.ZodType<TransformStep>;

export const TransformNodeSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  sourceId: z.string().min(1),
  steps: z.array(TransformStepSchema),
  enabled: z.boolean(),
}) satisfies z.ZodType<TransformNode>;

// ============================================================================
// 4. Analyses (Specs & Results)
// ============================================================================

export const SignificanceStarsSchema = z.enum(['ns', '*', '**', '***', '****']);

export const PostHocMethodSchema = z.enum([
  'tukey',
  'dunnett',
  'sidak',
  'holm_sidak',
  'bonferroni',
  'games_howell',
  'dunnett_t3',
  'tamhane_t2',
  'dunn',
  'bh_fdr',
  'bky_fdr',
  'by_fdr',
  'fisher_lsd',
]);

export const PostHocFamilySchema = z.enum([
  'all_pairs',
  'vs_control',
  'selected_pairs',
  'within_rows',
  'within_columns',
  'main_columns',
  'main_rows',
]);

export const PostHocSpecSchema = z.object({
  method: PostHocMethodSchema,
  family: PostHocFamilySchema.optional(),
  controlGroupId: z.string().optional(),
  selectedPairs: z.array(z.tuple([z.string(), z.string()])).optional(),
  alpha: z.number().gt(0).lt(1).optional(),
  fdrQ: z.number().gt(0).lt(1).optional(),
  swapDirection: z.boolean().optional(),
  compare: z.enum(['all_pairs', 'vs_control', 'selected_pairs']).optional(),
}) satisfies z.ZodType<PostHocSpec>;

export const ResidualDiagnosticsResultSchema = z.object({
  n: z.number(),
  residuals: z.array(z.number()),
  predicted: z.array(z.number()),
  normality: z.array(z.object({ test: z.string(), statistic: z.number(), pValue: z.number(), passed: z.boolean() })).optional(),
  heteroscedasticity: z.object({ rho: z.number(), pValue: z.number(), passed: z.boolean() }).optional(),
});

export const ReportOptionsSchema = z.object({
  significantDigits: z.number().int().min(1).max(15).optional(),
  pValueStyle: z.enum(['gp', 'apa', 'nejm', 'decimal']).optional(),
  pValueDigits: z.number().int().min(1).max(15).optional(),
  showMeans: z.boolean().optional(),
  narrative: z.boolean().optional(),
  graphCIs: z.boolean().optional(),
  reportEffectSizes: z.boolean().optional(),
  reportGoodnessOfFit: z.boolean().optional(),
});

export const FamilyCorrectionSchema = z.enum(['none', 'bonferroni', 'sidak', 'holm_sidak', 'bh_fdr', 'by_fdr', 'bky_fdr']);

const PairwiseFamilySpecSchema = z.object({
  correction: FamilyCorrectionSchema,
  fdrQ: z.number().gt(0).lt(1).optional(),
});

export const ResidualOptionsSchema = z.object({
  residualPlot: z.boolean().optional(),
  homoscedasticityPlot: z.boolean().optional(),
  qqPlot: z.boolean().optional(),
  spearmanHeteroscedasticity: z.boolean().optional(),
  normalityTests: z.boolean().optional(),
});

export const PostHocComparisonSchema = z.object({
  id: z.string().min(1),
  groupAId: z.string(),
  groupAName: z.string(),
  groupBId: z.string(),
  groupBName: z.string(),
  sliceLabel: z.string().optional(),
  meanDiff: z.number(),
  se: z.number().optional(),
  statistic: z.number(),
  statisticName: z.enum(['q', 't', 'z', 'D']),
  df: z.number().optional(),
  ciLower: z.number().optional(),
  ciUpper: z.number().optional(),
  rawPValue: z.number().optional(),
  adjustedPValue: z.number(),
  isQValue: z.boolean().optional(),
  significant: z.boolean(),
  stars: SignificanceStarsSchema,
});

export const PostHocResultSchema = z.object({
  method: PostHocMethodSchema,
  family: PostHocFamilySchema,
  alpha: z.number(),
  comparisons: z.array(PostHocComparisonSchema),
  familyCount: z.number().int().nonnegative().optional(),
  comparisonsPerFamily: z.number().int().nonnegative().optional(),
}) satisfies z.ZodType<PostHocResult>;

export const SphericityCorrectionSchema = z.enum([
  'none',
  'geisser_greenhouse',
  'huynh_feldt',
]);

export const EquationIdSchema = z.enum([
  'log_agonist_4pl',
  'log_inhibitor_4pl',
  'log_agonist_3pl',
  'log_inhibitor_3pl',
  'log_agonist_4pl_norm',
  'log_inhibitor_4pl_norm',
  'log_agonist_3pl_norm',
  'log_inhibitor_3pl_norm',
  'agonist_4pl',
  'inhibitor_4pl',
  'asymmetric_5pl',
  'biphasic_dose_response',
  'bell_shaped_dose_response',
  'gaddum_schild',
  'michaelis_menten',
  'allosteric_sigmoidal',
  'competitive_inhibition',
  'noncompetitive_inhibition',
  'uncompetitive_inhibition',
  'mixed_inhibition',
  'substrate_inhibition',
  'kcat',
  'morrison_tight_binding',
  'one_site_specific',
  'one_site_total',
  'two_site_specific',
  'one_site_fit_ki',
  'two_site_fit_ki',
  'association_kinetics',
  'dissociation_kinetics',
  'one_phase_decay',
  'two_phase_decay',
  'one_phase_association',
  'two_phase_association',
  'plateau_then_decay',
  'plateau_then_association',
  'exponential_growth',
  'logistic_growth',
  'gompertz_growth',
  'richards_growth',
  'gaussian_peak',
  'lorentzian_peak',
  'linear',
  'quadratic',
  'cubic',
  'deming',
  'passing_bablok',
  'boltzmann_activation',
  'boltzmann_activation_normalized',
  'boltzmann_inactivation',
  'boltzmann_inactivation_normalized',
  'double_boltzmann_activation',
  'linear_iv_reversal',
  'boltzmann_iv',
  'ghk_current',
  'ghk_boltzmann_iv',
  'woodhull_block_fraction',
  'woodhull_block_iv',
  'three_phase_decay',
  'hodgkin_huxley_current',
  'recovery_from_inactivation',
  'synaptic_alpha',
  'synaptic_double_exponential',
  'calcium_transient',
  'bleach_corrected_decay',
  'frap_recovery',
  'frap_recovery_two_phase',
  'hill_calcium',
  'calcium_ratio_calibration',
  'calcium_single_wavelength_calibration',
  'ghk_permeability_ratio',
  'ghk_permeability_ratio_log',
  'custom',
]);

export const ParameterConstraintModeSchema = z.enum(['free', 'fixed', 'shared', 'bounded']);

export const ParameterConstraintSchema = z.object({
  mode: ParameterConstraintModeSchema,
  value: z.number().finite().optional(),
  min: z.number().finite().optional(),
  max: z.number().finite().optional(),
  initialGuess: z.number().finite().optional(),
});

export const WeightingModeSchema = z.enum(['none', '1/Y', '1/Y2', '1/X', '1/X2', '1/SD2']);
export const RobustLossModeSchema = z.enum(['none', 'lorentzian', 'huber', 'tukey']);
export const ConfidenceIntervalMethodSchema = z.enum(['profile_likelihood', 'asymptotic']);
export const TailDirectionSchema = z.enum(['two_sided', 'greater', 'less']);

export const AnalysisSpecSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('descriptive'),
    alpha: z.number().gt(0).lt(1).optional(),
    ciLevel: z.number().gt(0).lt(1).optional(),
    columnIds: z.array(z.string()).optional(),
    show: z.array(z.string()).optional(),
    subcolumns: z.enum(['pool', 'each', 'average']).optional(),
  }),
  z.object({
    kind: z.literal('assumptions'),
    alpha: z.number().gt(0).lt(1).optional(),
    columnIds: z.array(z.string()).optional(),
    tests: z
      .array(
        z.enum([
          'shapiro_wilk',
          'dagostino_pearson',
          'anderson_darling',
          'kolmogorov_smirnov',
          'lognormality',
          'brown_forsythe',
          'levene',
          'bartlett',
        ]),
      )
      .optional(),
    distributions: z.array(z.enum(['normal', 'lognormal'])).optional(),
    qqPlot: z.boolean().optional(),
    subcolumns: z.enum(['pool', 'each', 'average']).optional(),
  }),
  z.object({
    kind: z.literal('outliers'),
    method: z.enum(['rout', 'grubbs', 'iterative_grubbs']),
    qPercent: z.number().gt(0).lte(50).optional(),
    alpha: z.number().gt(0).lt(1).optional(),
    columnIds: z.array(z.string()).optional(),
    autoExclude: z.boolean().optional(),
    cleanedTable: z.boolean().optional(),
    subcolumns: z.enum(['pool', 'each', 'average']).optional(),
  }),
  z.object({
    kind: z.literal('one_sample_test'),
    method: z.enum(['one_sample_t', 'one_sample_ratio_t', 'wilcoxon_signed_rank']),
    hypotheticalMean: z.number().finite(),
    alpha: z.number().gt(0).lt(1).optional(),
    tail: TailDirectionSchema.optional(),
    columnIds: z.array(z.string()).optional(),
    continuityCorrection: z.boolean().optional(),
    zeroHandling: z.enum(['wilcoxon', 'pratt']).optional(),
    subcolumns: z.enum(['pool', 'each', 'average']).optional(),
    report: ReportOptionsSchema.optional(),
  }),
  z.object({
    kind: z.literal('two_sample_test'),
    method: z.enum([
      'student_t',
      'welch_t',
      'paired_t',
      'ratio_paired_t',
      'mann_whitney',
      'wilcoxon_signed_rank',
      'kolmogorov_smirnov',
    ]),
    groupAId: z.string().optional(),
    groupBId: z.string().optional(),
    alpha: z.number().gt(0).lt(1).optional(),
    tail: TailDirectionSchema.optional(),
    continuityCorrection: z.boolean().optional(),
    zeroHandling: z.enum(['wilcoxon', 'pratt']).optional(),
    descriptives: z.boolean().optional(),
    compareAicc: z.boolean().optional(),
    graphs: z
      .object({
        estimationPlot: z.boolean().optional(),
        differences: z.boolean().optional(),
        ranks: z.boolean().optional(),
        correlation: z.boolean().optional(),
      })
      .optional(),
    report: ReportOptionsSchema.optional(),
    residuals: ResidualOptionsSchema.optional(),
  }),
  z.object({
    kind: z.literal('one_way_anova'),
    method: z.enum([
      'ordinary',
      'welch',
      'brown_forsythe',
      'rm_one_way',
      'kruskal_wallis',
      'friedman',
    ]),
    sphericityCorrection: SphericityCorrectionSchema.optional(),
    postHoc: PostHocSpecSchema.optional(),
    alpha: z.number().gt(0).lt(1).optional(),
    columnIds: z.array(z.string()).optional(),
    report: ReportOptionsSchema.optional(),
    residuals: ResidualOptionsSchema.optional(),
    linearTrend: z.boolean().optional(),
    equalSdTests: z.boolean().optional(),
  }),
  z.object({
    kind: z.literal('two_way_anova'),
    method: z.enum(['ordinary_type3', 'rm_row', 'rm_column', 'rm_both']),
    sphericityCorrection: SphericityCorrectionSchema.optional(),
    postHoc: PostHocSpecSchema.optional(),
    alpha: z.number().gt(0).lt(1).optional(),
    includeInteraction: z.boolean().optional(),
    rowFactorName: z.string().optional(),
    columnFactorName: z.string().optional(),
    subjectName: z.string().optional(),
    columnIds: z.array(z.string()).optional(),
    rmMethod: z.enum(['glm', 'mixed', 'auto']).optional(),
    report: ReportOptionsSchema.optional(),
    residuals: ResidualOptionsSchema.optional(),
  }),
  z.object({
    kind: z.literal('reml_mixed'),
    design: z.enum(['one_way_rm', 'two_way_rm_row', 'two_way_rm_column', 'two_way_rm_both']),
    dfMethod: z.enum(['satterthwaite', 'geisser_greenhouse']).optional(),
    postHoc: PostHocSpecSchema.optional(),
    alpha: z.number().gt(0).lt(1).optional(),
    columnIds: z.array(z.string()).optional(),
    rowFactorName: z.string().optional(),
    columnFactorName: z.string().optional(),
    report: ReportOptionsSchema.optional(),
    residuals: ResidualOptionsSchema.optional(),
  }),
  z.object({
    kind: z.literal('nested_model'),
    method: z.enum(['nested_t', 'nested_one_way_anova']),
    postHoc: PostHocSpecSchema.optional(),
    alpha: z.number().gt(0).lt(1).optional(),
    columnIds: z.array(z.string()).optional(),
    swapDirection: z.boolean().optional(),
    dfMethod: z.enum(['kenward_roger', 'satterthwaite', 'legacy']).optional(),
    zeroVariance: z.enum(['restrict', 'remove', 'negative']).optional(),
    report: ReportOptionsSchema.optional(),
    residuals: ResidualOptionsSchema.optional(),
    graphCi: z.boolean().optional(),
  }),
  z.object({
    kind: z.literal('contingency'),
    method: z.enum(['fisher_exact', 'chi_square', 'chi_square_trend']),
    yatesCorrection: z.boolean().optional(),
    ciMethod: z.enum(['baptista_pike', 'woolf']).optional(),
    alpha: z.number().gt(0).lt(1).optional(),
    tails: z.enum(['two', 'one']).optional(),
    rrCiMethod: z.enum(['katz', 'koopman']).optional(),
    diffCiMethod: z.enum(['newcombe_wilson', 'newcombe_wilson_cc', 'asymptotic']).optional(),
    propCiMethod: z.enum(['wilson', 'wilson_brown', 'clopper_pearson']).optional(),
    effects: z
      .object({
        relativeRisk: z.boolean().optional(),
        difference: z.boolean().optional(),
        nnt: z.boolean().optional(),
        oddsRatio: z.boolean().optional(),
        diagnostic: z.boolean().optional(),
        phi: z.boolean().optional(),
      })
      .optional(),
    pairwiseRows: PairwiseFamilySpecSchema.optional(),
    report: ReportOptionsSchema.optional(),
  }),
  z.object({
    kind: z.literal('survival'),
    comparisonTest: z.enum(['log_rank', 'gehan_breslow_wilcoxon', 'log_rank_trend']).optional(),
    ciType: z.enum(['log_log', 'asymptotic']).optional(),
    alpha: z.number().gt(0).lt(1).optional(),
    riskTableTimes: z.array(z.number().finite()).optional(),
    trendScores: z.array(z.number().finite()).optional(),
    reportBothTests: z.boolean().optional(),
    multiGroupPMethod: z.enum(['sas_spss', 'prism5']).optional(),
    pairwise: PairwiseFamilySpecSchema.optional(),
    display: z.object({ showDeaths: z.boolean().optional(), percent: z.boolean().optional() }).optional(),
    report: ReportOptionsSchema.optional(),
  }),
  z.object({
    kind: z.literal('roc'),
    controlColumnId: z.string().optional(),
    caseColumnId: z.string().optional(),
    curves: z
      .array(
        z.object({
          id: z.string().min(1),
          name: z.string(),
          controlColumnId: z.string().min(1),
          caseColumnId: z.string().min(1),
        }),
      )
      .optional(),
    seMethod: z.enum(['delong', 'hanley_mcneil']).optional(),
    direction: z.enum(['higher_is_positive', 'lower_is_positive', 'auto']).optional(),
    alpha: z.number().gt(0).lt(1).optional(),
    proportionCi: z.enum(['wilson', 'clopper_pearson']).optional(),
  }),
  z.object({
    kind: z.literal('correlation'),
    method: z.enum(['pearson', 'spearman', 'kendall']),
    columnIds: z.array(z.string()).optional(),
    fdrAdjust: z.boolean().optional(),
    alpha: z.number().gt(0).lt(1).optional(),
    tails: z.enum(['two', 'one']).optional(),
    controlId: z.string().optional(),
    missing: z.enum(['pairwise', 'listwise']).optional(),
    correction: FamilyCorrectionSchema.optional(),
    fdrQ: z.number().gt(0).lt(1).optional(),
    heatMap: z.enum(['r', 'r2']).optional(),
    report: ReportOptionsSchema.optional(),
  }),
  z.object({
    kind: z.literal('pca'),
    columnIds: z.array(z.string()).optional(),
    standardize: z.boolean().optional(),
    maxComponents: z.number().int().min(1).optional(),
    groupColumnId: z.string().optional(),
    selection: z
      .object({
        method: z.enum(['parallel', 'kaiser', 'eigenvalue', 'variance', 'first_k', 'all']),
        simulations: z.number().int().min(10).max(100000).optional(),
        percentile: z.number().gt(0).lt(100).optional(),
        seed: z.number().int().optional(),
        cutoff: z.number().finite().optional(),
        percent: z.number().gt(0).max(100).optional(),
        k: z.number().int().min(1).optional(),
      })
      .optional(),
    pcrResponseId: z.string().optional(),
    tables: z
      .object({
        data: z.boolean().optional(),
        eigenvectors: z.boolean().optional(),
        contributionVariables: z.boolean().optional(),
        correlationVariablesPcs: z.boolean().optional(),
        contributionCases: z.boolean().optional(),
        variableMatrix: z.boolean().optional(),
      })
      .optional(),
    colorColumnId: z.string().optional(),
    sizeColumnId: z.string().optional(),
    lineColumnId: z.string().optional(),
    graphs: z
      .object({
        scree: z.boolean().optional(),
        variance: z.boolean().optional(),
        scores: z.boolean().optional(),
        loadings: z.boolean().optional(),
        biplot: z.boolean().optional(),
      })
      .optional(),
    report: ReportOptionsSchema.optional(),
  }),
  z.object({
    kind: z.literal('nonlinear_regression'),
    equationId: EquationIdSchema,
    customExpression: z.string().optional(),
    seriesIds: z.array(z.string()).optional(),
    constraints: z.record(z.string(), ParameterConstraintSchema).optional(),
    weighting: WeightingModeSchema.optional(),
    robustLoss: RobustLossModeSchema.optional(),
    routQPercent: z.number().gt(0).lte(50).optional(),
    ciMethod: ConfidenceIntervalMethodSchema.optional(),
    alpha: z.number().gt(0).lt(1).optional(),
    compareWith: z
      .object({
        mode: z.enum(['null_equation', 'shared_parameters']),
        nullEquationId: EquationIdSchema.optional(),
        sharedParams: z.array(z.string()).optional(),
        method: z.enum(['extra_ss_f', 'aicc']).optional(),
      })
      .optional(),
    interpolateUnknowns: z
      .object({
        direction: z.enum(['x_from_y', 'y_from_x']),
        values: z.array(z.number().finite()),
      })
      .optional(),
    demingVarianceRatio: z.number().positive().optional(),
    regularization: z
      .object({
        kind: z.enum(['none', 'ridge', 'lasso']),
        lambda: z.number().finite().min(0).optional(),
        autoLambda: z.boolean().optional(),
        terms: z
          .record(z.string(), z.object({ target: z.number().finite(), scale: z.number().finite().positive() }))
          .optional(),
      })
      .optional(),
  }),
  z.object({
    kind: z.literal('multiple_t_tests'),
    columnIds: z.array(z.string()).optional(),
    paired: z.boolean().optional(),
    nonparametric: z.boolean().optional(),
    pooledSd: z.boolean().optional(),
    welch: z.boolean().optional(),
    correction: z.enum(['bky_fdr', 'bh_fdr', 'by_fdr', 'holm_sidak', 'sidak', 'bonferroni', 'none']).optional(),
    fdrQ: z.number().gt(0).lt(1).optional(),
    alpha: z.number().gt(0).lt(1).optional(),
    report: ReportOptionsSchema.optional(),
  }),
]) satisfies z.ZodType<AnalysisSpec>;

export const AnalysisNodeSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  sourceId: z.string().min(1),
  spec: AnalysisSpecSchema,
  enabled: z.boolean(),
}) satisfies z.ZodType<AnalysisNode>;

// --- AnalysisResult Schemas ---

export const DescriptiveSummarySchema = z.object({
  groupId: z.string(),
  groupName: z.string(),
  n: z.number().int().min(0),
  missing: z.number().int().min(0),
  excluded: z.number().int().min(0),
  mean: z.number(),
  sd: z.number(),
  sem: z.number(),
  median: z.number(),
  q1: z.number(),
  q3: z.number(),
  iqr: z.number(),
  min: z.number(),
  max: z.number(),
  ciLower: z.number(),
  ciUpper: z.number(),
  geometricMean: z.number().nullable().optional(),
  geometricSdFactor: z.number().nullable().optional(),
  cvPercent: z.number().nullable().optional(),
  skewness: z.number().nullable().optional(),
  kurtosis: z.number().nullable().optional(),
  p10: z.number().nullable().optional(),
  p90: z.number().nullable().optional(),
  geometricCiLower: z.number().nullable().optional(),
  geometricCiUpper: z.number().nullable().optional(),
  harmonicMean: z.number().nullable().optional(),
  harmonicCiLower: z.number().nullable().optional(),
  harmonicCiUpper: z.number().nullable().optional(),
  quadraticMean: z.number().nullable().optional(),
  quadraticCiLower: z.number().nullable().optional(),
  quadraticCiUpper: z.number().nullable().optional(),
  medianCiLower: z.number().nullable().optional(),
  medianCiUpper: z.number().nullable().optional(),
  medianCiLevel: z.number().nullable().optional(),
});

const KolmogorovSmirnovResultSchema = z.object({
  ks: z.number(),
  pValue: z.number(),
  pValueAbove10: z.boolean(),
  passed: z.boolean(),
});

const NormalityTestSetSchema = z.object({
  shapiroWilk: z.object({ w: z.number(), pValue: z.number(), passed: z.boolean() }).optional(),
  dagostinoPearson: z.object({ k2: z.number(), pValue: z.number(), passed: z.boolean() }).optional(),
  andersonDarling: z.object({ a2: z.number(), pValue: z.number(), passed: z.boolean() }).optional(),
  kolmogorovSmirnov: KolmogorovSmirnovResultSchema.optional(),
});

const AnovaTableRowSchema = z.object({
  source: z.string(),
  ss: z.number(),
  df: z.number(),
  ms: z.number(),
  f: z.number().optional(),
  pValue: z.number().optional(),
  correctedDf: z.number().optional(),
  correctedPValue: z.number().optional(),
});

const IntervalEstimateSchema = z.object({
  estimate: z.number(),
  ciLower: z.number(),
  ciUpper: z.number(),
  method: z.string().optional(),
});

export const ParityStatusSchema = z.enum([
  'exact',
  'documented_variant',
  'sigcurve_enhanced',
]) satisfies z.ZodType<ParityStatus>;

export const MethodSignatureSchema = z.object({
  algorithmId: z.string().min(1),
  displayName: z.string().min(1),
  variant: z.string().min(1),
  formulaSummary: z.string().min(1),
  citation: z.string().min(1),
  rEquivalent: z.string().min(1),
  pythonEquivalent: z.string().min(1),
  prismParityStatus: ParityStatusSchema,
  prismParityNote: z.string().min(1),
  knownDivergences: z.array(z.string()),
}) satisfies z.ZodType<MethodSignature>;

export const TwoSampleAiccSchema = z.object({
  n: z.number(),
  sumOfSquaresNull: z.number(),
  sumOfSquaresAlt: z.number(),
  parametersNull: z.number(),
  parametersAlt: z.number(),
  aiccNull: z.number(),
  aiccAlt: z.number(),
  difference: z.number(),
  probabilityNull: z.number(),
  probabilityAlt: z.number(),
  preferred: z.enum(['null', 'alternative']),
});

export const TwoSampleGraphDataSchema = z.object({
  paired: z.boolean(),
  valuesA: z.array(z.number()),
  valuesB: z.array(z.number()),
  differences: z.array(z.number()).optional(),
  differencesLabel: z.string().optional(),
  ranksA: z.array(z.number()).optional(),
  ranksB: z.array(z.number()).optional(),
  signedRanks: z.array(z.number()).optional(),
});

export const PairingEffectivenessSchema = z.object({
  method: z.enum(['pearson', 'spearman']),
  n: z.number(),
  r: z.number(),
  pValue: z.number(),
  significant: z.boolean(),
  stars: SignificanceStarsSchema,
});

export const OmnibusFTestSchema = z.object({
  statistic: z.number(),
  df1: z.number(),
  df2: z.number(),
  pValue: z.number(),
  significant: z.boolean(),
  stars: SignificanceStarsSchema,
});

const LinearTrendComponentSchema = z.object({
  ss: z.number(),
  df: z.number(),
  ms: z.number(),
  f: z.number(),
  dfDen: z.number(),
  pValue: z.number(),
  rSquared: z.number(),
  significant: z.boolean(),
  stars: SignificanceStarsSchema,
});

export const LinearTrendResultSchema = z.object({
  repeatedMeasures: z.boolean(),
  slope: z.number(),
  rSquared: z.number(),
  alertingRSquared: z.number(),
  linear: LinearTrendComponentSchema,
  nonlinear: LinearTrendComponentSchema.optional(),
  residual: z.object({ ss: z.number(), df: z.number(), ms: z.number() }),
  total: z.object({ ss: z.number(), df: z.number() }),
});

export const AnalysisResultSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('descriptive'),
    alpha: z.number(),
    ciLevel: z.number(),
    groups: z.array(DescriptiveSummarySchema),
    methodSignature: MethodSignatureSchema.optional(),
  }),
  z.object({
    kind: z.literal('assumptions'),
    alpha: z.number(),
    perGroup: z.array(
      z.object({
        groupId: z.string(),
        groupName: z.string(),
        n: z.number().int().min(0),
        shapiroWilk: z.object({ w: z.number(), pValue: z.number(), passed: z.boolean() }).optional(),
        dagostinoPearson: z
          .object({ k2: z.number(), pValue: z.number(), passed: z.boolean() })
          .optional(),
        andersonDarling: z
          .object({ a2: z.number(), pValue: z.number(), passed: z.boolean() })
          .optional(),
        lognormality: z
          .object({
            aiccNormal: z.number(),
            aiccLognormal: z.number(),
            preferred: z.enum(['normal', 'lognormal', 'indeterminate']),
            relativeLikelihood: z.number(),
          })
          .optional(),
        kolmogorovSmirnov: KolmogorovSmirnovResultSchema.optional(),
        lognormal: NormalityTestSetSchema.extend({ notTested: z.string().optional() }).optional(),
        qqPoints: z.array(z.object({ theoretical: z.number(), observed: z.number() })),
      }),
    ),
    tests: z
      .array(
        z.enum([
          'shapiro_wilk',
          'dagostino_pearson',
          'anderson_darling',
          'kolmogorov_smirnov',
          'lognormality',
          'brown_forsythe',
          'levene',
          'bartlett',
        ]),
      )
      .optional(),
    distributions: z.array(z.enum(['normal', 'lognormal'])).optional(),
    qqPlot: z.boolean().optional(),
    homoscedasticity: z
      .object({
        brownForsythe: z
          .object({ f: z.number(), df1: z.number(), df2: z.number(), pValue: z.number(), passed: z.boolean() })
          .optional(),
        levene: z
          .object({ f: z.number(), df1: z.number(), df2: z.number(), pValue: z.number(), passed: z.boolean() })
          .optional(),
        bartlett: z
          .object({ chi2: z.number(), df: z.number(), pValue: z.number(), passed: z.boolean() })
          .optional(),
      })
      .optional(),
    methodSignature: MethodSignatureSchema.optional(),
  }),
  z.object({
    kind: z.literal('outliers'),
    method: z.enum(['rout', 'grubbs', 'iterative_grubbs']),
    qPercent: z.number().optional(),
    alpha: z.number().optional(),
    perGroup: z.array(
      z.object({
        groupId: z.string(),
        groupName: z.string(),
        n: z.number().int().min(0),
        robustMean: z.number().optional(),
        rsdr: z.number().optional(),
        detected: z.array(
          z.object({
            rowIndex: z.number().int().min(0),
            subcolumnIndex: z.number().int().min(0),
            value: z.number(),
            score: z.number(),
            pValue: z.number(),
            qValue: z.number().optional(),
            flagged: z.boolean(),
            cells: z.array(CellRefSchema).optional(),
          }),
        ),
      }),
    ),
    methodSignature: MethodSignatureSchema.optional(),
  }),
  z.object({
    kind: z.literal('one_sample_test'),
    method: z.enum(['one_sample_t', 'one_sample_ratio_t', 'wilcoxon_signed_rank']),
    alpha: z.number(),
    tail: TailDirectionSchema,
    results: z.array(
      z.object({
        groupId: z.string(),
        groupName: z.string(),
        n: z.number().int().min(0),
        hypotheticalMean: z.number(),
        sampleEstimate: z.number(),
        difference: z.number(),
        ciLower: z.number(),
        ciUpper: z.number(),
        statistic: z.number(),
        statisticName: z.enum(['t', 'W']),
        df: z.number().optional(),
        pValue: z.number(),
        exact: z.boolean().optional(),
        effectSize: z.object({
          cohensD: z.number().optional(),
          hedgesG: z.number().optional(),
          rankBiserialR: z.number().optional(),
        }),
        significant: z.boolean(),
        stars: SignificanceStarsSchema,
        geometricSdFactor: z.number().optional(),
        ratio: z.number().optional(),
        ratioCiLower: z.number().optional(),
        ratioCiUpper: z.number().optional(),
      }),
    ),
    methodSignature: MethodSignatureSchema.optional(),
  }),
  z.object({
    kind: z.literal('two_sample_test'),
    method: z.enum([
      'student_t',
      'welch_t',
      'paired_t',
      'ratio_paired_t',
      'mann_whitney',
      'wilcoxon_signed_rank',
      'kolmogorov_smirnov',
    ]),
    alpha: z.number(),
    tail: TailDirectionSchema,
    groupAId: z.string(),
    groupAName: z.string(),
    groupBId: z.string(),
    groupBName: z.string(),
    nA: z.number().int().min(0),
    nB: z.number().int().min(0),
    estimateA: z.number(),
    estimateB: z.number(),
    difference: z.number(),
    differenceLabel: z.string(),
    se: z.number().optional(),
    ciLower: z.number(),
    ciUpper: z.number(),
    statistic: z.number(),
    statisticName: z.enum(['t', 'U', 'W', 'D']),
    df: z.number().optional(),
    pValue: z.number(),
    exact: z.boolean().optional(),
    significant: z.boolean(),
    stars: SignificanceStarsSchema,
    descriptives: z.array(DescriptiveSummarySchema).optional(),
    aicc: TwoSampleAiccSchema.optional(),
    residualDiagnostics: ResidualDiagnosticsResultSchema.optional(),
    graphData: TwoSampleGraphDataSchema.optional(),
    pairingEffectiveness: PairingEffectivenessSchema.optional(),
    effectSize: z.object({
      cohensD: z.number().optional(),
      hedgesG: z.number().optional(),
      rankBiserialR: z.number().optional(),
      geometricMeanRatio: z.number().optional(),
      geometricCiLower: z.number().optional(),
      geometricCiUpper: z.number().optional(),
    }),
    fTestVariance: z
      .object({ f: z.number(), df1: z.number(), df2: z.number(), pValue: z.number() })
      .optional(),
    methodSignature: MethodSignatureSchema.optional(),
  }),
  z.object({
    kind: z.literal('one_way_anova'),
    method: z.enum([
      'ordinary',
      'welch',
      'brown_forsythe',
      'rm_one_way',
      'kruskal_wallis',
      'friedman',
    ]),
    alpha: z.number(),
    table: z.array(AnovaTableRowSchema),
    omnibus: z.object({
      statistic: z.number(),
      statisticName: z.enum(['F', 'W', 'H', 'Q']),
      df1: z.number(),
      df2: z.number().optional(),
      pValue: z.number(),
      significant: z.boolean(),
      stars: SignificanceStarsSchema,
    }),
    sphericity: z
      .object({
        epsilonGG: z.number(),
        epsilonHF: z.number(),
        appliedCorrection: SphericityCorrectionSchema,
      })
      .optional(),
    effectSize: z
      .object({
        etaSquared: z.number().optional(),
        partialEtaSquared: z.number().optional(),
        omegaSquared: z.number().optional(),
        epsilonSquared: z.number().optional(),
        kendallW: z.number().optional(),
      })
      .optional(),
    groupSummaries: z.array(DescriptiveSummarySchema),
    postHoc: PostHocResultSchema.optional(),
    methodSignature: MethodSignatureSchema.optional(),
    residualDiagnostics: ResidualDiagnosticsResultSchema.optional(),
    linearTrend: LinearTrendResultSchema.optional(),
    unequalVarianceTests: z
      .object({ welch: OmnibusFTestSchema, brownForsythe: OmnibusFTestSchema })
      .optional(),
    equalSdTests: z
      .object({
        brownForsythe: OmnibusFTestSchema,
        bartlett: z.object({
          statistic: z.number(),
          df: z.number(),
          pValue: z.number(),
          significant: z.boolean(),
          stars: SignificanceStarsSchema,
        }),
      })
      .optional(),
  }),
  z.object({
    kind: z.literal('two_way_anova'),
    method: z.enum(['ordinary_type3', 'rm_row', 'rm_column', 'rm_both']),
    alpha: z.number(),
    ssType: z.literal('III'),
    table: z.array(AnovaTableRowSchema),
    effects: z.array(
      z.object({
        source: z.enum(['row_factor', 'column_factor', 'interaction', 'subject', 'residual']),
        label: z.string(),
        ss: z.number(),
        df: z.number(),
        ms: z.number(),
        f: z.number().optional(),
        pValue: z.number().optional(),
        partialEtaSquared: z.number().optional(),
        epsilonGG: z.number().optional(),
        epsilonHF: z.number().optional(),
        significant: z.boolean().optional(),
        stars: SignificanceStarsSchema.optional(),
      }),
    ),
    cellSummaries: z.array(
      z.object({
        rowLabel: z.string(),
        groupId: z.string(),
        groupName: z.string(),
        summary: DescriptiveSummarySchema,
      }),
    ),
    postHoc: PostHocResultSchema.optional(),
    methodSignature: MethodSignatureSchema.optional(),
  }),
  z.object({
    kind: z.literal('reml_mixed'),
    design: z.enum(['one_way_rm', 'two_way_rm_row', 'two_way_rm_column', 'two_way_rm_both']),
    dfMethod: z.enum(['satterthwaite', 'geisser_greenhouse']),
    alpha: z.number(),
    converged: z.boolean(),
    singularBoundary: z.boolean(),
    iterations: z.number().int().min(0),
    remlLogLik: z.number(),
    aic: z.number(),
    bic: z.number(),
    varianceComponents: z.array(
      z.object({
        name: z.string(),
        variance: z.number(),
        sd: z.number(),
        percentOfTotal: z.number(),
        atBoundary: z.boolean(),
      }),
    ),
    fixedEffects: z.array(
      z.object({
        source: z.string(),
        f: z.number(),
        dfNum: z.number(),
        dfDen: z.number(),
        pValue: z.number(),
        significant: z.boolean(),
        stars: SignificanceStarsSchema,
      }),
    ),
    marginalMeans: z.array(
      z.object({
        id: z.string(),
        label: z.string(),
        estimate: z.number(),
        se: z.number(),
        df: z.number(),
        ciLower: z.number(),
        ciUpper: z.number(),
      }),
    ),
    postHoc: PostHocResultSchema.optional(),
    methodSignature: MethodSignatureSchema.optional(),
    residualDiagnostics: ResidualDiagnosticsResultSchema.optional(),
  }),
  z.object({
    kind: z.literal('nested_model'),
    method: z.enum(['nested_t', 'nested_one_way_anova']),
    alpha: z.number(),
    converged: z.boolean(),
    singularBoundary: z.boolean(),
    betweenBioVariance: z.number(),
    withinTechVariance: z.number(),
    icc: z.number(),
    fixedEffect: z.object({
      statistic: z.number(),
      statisticName: z.enum(['t', 'F']),
      dfNum: z.number(),
      dfDen: z.number(),
      pValue: z.number(),
      difference: z.number().optional(),
      se: z.number().optional(),
      ciLower: z.number().optional(),
      ciUpper: z.number().optional(),
      significant: z.boolean(),
      stars: SignificanceStarsSchema,
    }),
    groupSummaries: z.array(
      z.object({
        groupId: z.string(),
        groupName: z.string(),
        nBioReplicates: z.number().int().min(0),
        nTechTotal: z.number().int().min(0),
        bioMeans: z.array(
          z.object({
            replicateId: z.string(),
            replicateName: z.string(),
            batchId: z.string().optional(),
            mean: z.number(),
            sd: z.number(),
            n: z.number().int().min(0),
          }),
        ),
        grandMean: z.number(),
        se: z.number(),
        ciLower: z.number(),
        ciUpper: z.number(),
      }),
    ),
    postHoc: PostHocResultSchema.optional(),
    methodSignature: MethodSignatureSchema.optional(),
    prism: z
      .object({
        dfMethod: z.enum(['kenward_roger', 'satterthwaite', 'legacy']),
        zeroVariance: z.enum(['restrict', 'remove', 'negative']),
        randomTermRemoved: z.boolean(),
        negativeVariance: z.boolean(),
        differenceLabel: z.string().optional(),
        goodnessOfFit: z
          .object({
            remlLogLik: z.number(),
            remlCriterion: z.number(),
            aic: z.number(),
            bic: z.number(),
            parameters: z.number(),
          })
          .optional(),
        residualDiagnostics: ResidualDiagnosticsResultSchema.optional(),
        notes: z.array(z.string()),
      })
      .optional(),
  }),
  z.object({
    kind: z.literal('contingency'),
    method: z.enum(['fisher_exact', 'chi_square', 'chi_square_trend']),
    alpha: z.number(),
    rows: z.number().int().min(1),
    cols: z.number().int().min(1),
    totalN: z.number().int().min(0),
    statistic: z.number().optional(),
    df: z.number().optional(),
    pValue: z.number(),
    exact: z.boolean(),
    significant: z.boolean(),
    stars: SignificanceStarsSchema,
    expectedCounts: z.array(z.array(z.number())),
    effectSizes: z
      .object({
        oddsRatio: IntervalEstimateSchema.extend({
          method: z.enum(['baptista_pike', 'woolf']),
        }).optional(),
        relativeRisk: IntervalEstimateSchema.optional(),
        attributableRisk: IntervalEstimateSchema.optional(),
        sensitivity: IntervalEstimateSchema.optional(),
        specificity: IntervalEstimateSchema.optional(),
        nnt: IntervalEstimateSchema.optional(),
        positivePredictive: IntervalEstimateSchema.optional(),
        negativePredictive: IntervalEstimateSchema.optional(),
        likelihoodRatioPositive: IntervalEstimateSchema.optional(),
        likelihoodRatioNegative: IntervalEstimateSchema.optional(),
      })
      .optional(),
    tails: z.enum(['two', 'one']).optional(),
    pValueTwoSided: z.number().optional(),
    phi: z.number().optional(),
    cramersV: z.number().optional(),
    observed: z.array(z.array(z.number())).optional(),
    rowLabels: z.array(z.string()).optional(),
    colLabels: z.array(z.string()).optional(),
    pairwiseRows: z
      .object({
        test: z.enum(['fisher_exact', 'chi_square']),
        correction: FamilyCorrectionSchema,
        fdrQ: z.number().optional(),
        comparisons: z.array(
          z.object({
            rowA: z.number().int(),
            rowB: z.number().int(),
            pValue: z.number(),
            adjustedPValue: z.number(),
            significant: z.boolean(),
          }),
        ),
      })
      .optional(),
    warnings: z.array(z.string()).optional(),
    methodSignature: MethodSignatureSchema.optional(),
  }),
  z.object({
    kind: z.literal('survival'),
    alpha: z.number(),
    comparisonTest: z.enum(['log_rank', 'gehan_breslow_wilcoxon', 'log_rank_trend']),
    curves: z.array(
      z.object({
        armId: z.string(),
        armName: z.string(),
        nTotal: z.number().int().min(0),
        nEvents: z.number().int().min(0),
        nCensored: z.number().int().min(0),
        medianSurvival: z.number().nullable(),
        medianCiLower: z.number().nullable(),
        medianCiUpper: z.number().nullable(),
        points: z.array(
          z.object({
            time: z.number(),
            survival: z.number(),
            se: z.number(),
            ciLower: z.number(),
            ciUpper: z.number(),
            atRisk: z.number().int().min(0),
            events: z.number().int().min(0),
            censored: z.number().int().min(0),
          }),
        ),
      }),
    ),
    riskTable: z.object({
      times: z.array(z.number()),
      arms: z.array(
        z.object({
          armId: z.string(),
          armName: z.string(),
          atRisk: z.array(z.number().int().min(0)),
        }),
      ),
    }),
    comparison: z
      .object({
        test: z.enum(['log_rank', 'gehan_breslow_wilcoxon', 'log_rank_trend']),
        chi2: z.number(),
        df: z.number(),
        pValue: z.number(),
        significant: z.boolean(),
        stars: SignificanceStarsSchema,
      })
      .optional(),
    hazardRatio: z
      .object({
        armAId: z.string(),
        armBId: z.string(),
        mantelHaenszel: z.object({ hr: z.number(), ciLower: z.number(), ciUpper: z.number() }),
        logRank: z.object({ hr: z.number(), ciLower: z.number(), ciUpper: z.number() }),
      })
      .optional(),
    multiGroupPMethod: z.enum(['sas_spss', 'prism5']).optional(),
    observedExpected: z
      .array(z.object({ armId: z.string(), observed: z.number(), expected: z.number() }))
      .optional(),
    tests: z
      .array(
        z.object({
          test: z.enum(['log_rank', 'gehan_breslow_wilcoxon', 'log_rank_trend']),
          chi2: z.number(),
          df: z.number(),
          pValue: z.number(),
          significant: z.boolean(),
          stars: SignificanceStarsSchema,
        }),
      )
      .optional(),
    pairwise: z
      .object({
        test: z.enum(['log_rank', 'gehan_breslow_wilcoxon']),
        correction: FamilyCorrectionSchema,
        fdrQ: z.number().optional(),
        comparisons: z.array(
          z.object({
            armAId: z.string(),
            armBId: z.string(),
            chi2: z.number(),
            pValue: z.number(),
            adjustedPValue: z.number(),
            significant: z.boolean(),
          }),
        ),
      })
      .optional(),
    methodSignature: MethodSignatureSchema.optional(),
  }),
  z.object({
    kind: z.literal('roc'),
    alpha: z.number(),
    seMethod: z.enum(['delong', 'hanley_mcneil']),
    proportionCi: z.enum(['wilson', 'clopper_pearson']).optional(),
    curves: z.array(
      z.object({
        id: z.string(),
        name: z.string(),
        nControl: z.number().int().min(0),
        nCase: z.number().int().min(0),
        auc: z.number(),
        se: z.number(),
        ciLower: z.number(),
        ciUpper: z.number(),
        pValue: z.number(),
        optimalCutoff: z.object({
          threshold: z.number(),
          sensitivity: z.number(),
          specificity: z.number(),
          youdenJ: z.number(),
        }),
        points: z.array(
          z.object({
            threshold: z.number(),
            sensitivity: z.number(),
            specificity: z.number(),
            fpr: z.number(),
            sensCiLower: z.number(),
            sensCiUpper: z.number(),
            specCiLower: z.number(),
            specCiUpper: z.number(),
          }),
        ),
      }),
    ),
    comparison: z
      .object({
        curveAId: z.string(),
        curveBId: z.string(),
        aucDiff: z.number(),
        seDiff: z.number(),
        z: z.number(),
        pValue: z.number(),
        significant: z.boolean(),
        stars: SignificanceStarsSchema,
      })
      .optional(),
    methodSignature: MethodSignatureSchema.optional(),
  }),
  z.object({
    kind: z.literal('correlation'),
    method: z.enum(['pearson', 'spearman', 'kendall']),
    alpha: z.number(),
    variableIds: z.array(z.string()),
    variableNames: z.array(z.string()),
    rMatrix: z.array(z.array(z.number().nullable())),
    pMatrix: z.array(z.array(z.number().nullable())),
    qMatrix: z.array(z.array(z.number().nullable())).optional(),
    nMatrix: z.array(z.array(z.number().int().min(0))),
    pairs: z.array(
      z.object({
        varAId: z.string(),
        varBId: z.string(),
        varAName: z.string(),
        varBName: z.string(),
        n: z.number().int().min(0),
        r: z.number(),
        rSquared: z.number().optional(),
        pValue: z.number(),
        qValue: z.number().optional(),
        adjustedPValue: z.number().optional(),
        ciLower: z.number().optional(),
        ciUpper: z.number().optional(),
        significant: z.boolean(),
        stars: SignificanceStarsSchema,
      }),
    ),
    tails: z.enum(['two', 'one']).optional(),
    correction: FamilyCorrectionSchema.optional(),
    fdrQ: z.number().optional(),
    missing: z.enum(['pairwise', 'listwise']).optional(),
    nComplete: z.number().int().min(0).optional(),
    controlId: z.string().optional(),
    methodSignature: MethodSignatureSchema.optional(),
  }),
  z.object({
    kind: z.literal('pca'),
    standardize: z.boolean(),
    nSamples: z.number().int().min(0),
    nVariables: z.number().int().min(0),
    variableIds: z.array(z.string()),
    variableNames: z.array(z.string()),
    sampleLabels: z.array(z.string()),
    sampleGroups: z.array(z.string().nullable()).optional(),
    eigenvalues: z.array(z.number()),
    varianceExplained: z.array(z.number()),
    cumulativeVariance: z.array(z.number()),
    scores: z.array(z.array(z.number())),
    loadings: z.array(z.array(z.number())),
    selectedComponents: z.number().int().min(0).optional(),
    selection: z
      .object({
        method: z.enum(['parallel', 'kaiser', 'eigenvalue', 'variance', 'first_k', 'all']),
        simulations: z.number().optional(),
        percentile: z.number().optional(),
        seed: z.number().optional(),
        cutoff: z.number().optional(),
        percent: z.number().optional(),
        simulatedThresholds: z.array(z.number()).optional(),
      })
      .optional(),
    means: z.array(z.number()).optional(),
    sds: z.array(z.number()).optional(),
    tables: z
      .object({
        data: z.array(z.array(z.number())).optional(),
        eigenvectors: z.array(z.array(z.number())).optional(),
        contributionVariables: z.array(z.array(z.number())).optional(),
        correlationVariablesPcs: z.array(z.array(z.number())).optional(),
        contributionCases: z.array(z.array(z.number())).optional(),
        variableMatrix: z
          .object({ kind: z.enum(['correlation', 'covariance']), values: z.array(z.array(z.number())) })
          .optional(),
      })
      .optional(),
    graphVariables: z
      .object({
        color: z.object({ name: z.string(), values: z.array(z.number().nullable()) }).optional(),
        size: z.object({ name: z.string(), values: z.array(z.number().nullable()) }).optional(),
        line: z.object({ name: z.string(), values: z.array(z.string().nullable()) }).optional(),
      })
      .optional(),
    pcr: z
      .object({
        responseId: z.string(),
        responseName: z.string(),
        nRows: z.number().int().min(0),
        nSkipped: z.number().int().min(0),
        components: z.number().int().min(0),
        rSquared: z.number(),
        adjustedRSquared: z.number(),
        ssRegression: z.number(),
        ssResidual: z.number(),
        dfRegression: z.number(),
        dfResidual: z.number(),
        fStatistic: z.number(),
        pValue: z.number(),
        coefficients: z.array(
          z.object({
            name: z.string(),
            estimate: z.number(),
            se: z.number(),
            ciLower: z.number(),
            ciUpper: z.number(),
            t: z.number(),
            pValue: z.number(),
          }),
        ),
        pcCoefficients: z.array(
          z.object({ name: z.string(), estimate: z.number(), se: z.number(), t: z.number(), pValue: z.number() }),
        ),
      })
      .optional(),
    warnings: z.array(z.string()).optional(),
    methodSignature: MethodSignatureSchema.optional(),
  }),
  z.object({
    kind: z.literal('nonlinear_regression'),
    equationId: EquationIdSchema,
    equationName: z.string(),
    equationFormula: z.string(),
    weighting: WeightingModeSchema,
    robustLoss: RobustLossModeSchema,
    ciMethod: ConfidenceIntervalMethodSchema,
    alpha: z.number(),
    isGlobalFit: z.boolean(),
    fits: z.array(
      z.object({
        seriesId: z.string(),
        seriesName: z.string(),
        converged: z.boolean(),
        ambiguous: z.boolean(),
        iterations: z.number().int().min(0),
        stopReason: z.string().optional(),
        regularization: z
          .object({
            kind: z.enum(['ridge', 'lasso']),
            lambda: z.number(),
            lambdaChosenBy: z.enum(['user', 'cross_validation']),
            cv: z
              .object({
                folds: z.number().int(),
                grid: z.array(z.object({ lambda: z.number(), cvError: z.number().nullable() })),
              })
              .optional(),
            sigmaRef: z.number(),
            effectiveParameters: z.number(),
            penalty: z.number(),
            terms: z.array(
              z.object({
                name: z.string(),
                target: z.number(),
                scale: z.number(),
                estimate: z.number(),
                unpenalizedEstimate: z.number().nullable(),
                shrunkToTarget: z.boolean(),
              }),
            ),
          })
          .optional(),
        nPoints: z.number().int().min(0),
        nExcluded: z.number().int().min(0),
        df: z.number(),
        ssr: z.number(),
        syx: z.number(),
        rSquared: z.number(),
        adjustedRSquared: z.number(),
        aicc: z.number(),
        parameters: z.array(
          z.object({
            name: z.string(),
            value: z.number(),
            se: z.number().nullable(),
            ciLower: z.number().nullable(),
            ciUpper: z.number().nullable(),
            ciStatus: z.enum([
              'bounded',
              'lower_unbounded',
              'upper_unbounded',
              'unbounded',
              'fixed',
              'shrunk_to_target',
            ]),
            constraint: ParameterConstraintModeSchema,
            derived: z.boolean().optional(),
          }),
        ),
        derivedMetrics: z
          .record(
            z.string(),
            z.object({
              value: z.number(),
              ciLower: z.number().nullable().optional(),
              ciUpper: z.number().nullable().optional(),
              units: z.string().optional(),
            }),
          )
          .optional(),
        covarianceMatrix: z.array(z.array(z.number())).optional(),
        correlationMatrix: z.array(z.array(z.number())).optional(),
        maxOffDiagCorr: z.number().optional(),
        runsTest: z
          .object({
            nRuns: z.number().int(),
            expectedRuns: z.number(),
            pValue: z.number(),
            deviatesFromModel: z.boolean(),
          })
          .optional(),
        residuals: z.array(
          z.object({
            x: z.number(),
            yObserved: z.number(),
            yPredicted: z.number(),
            residual: z.number(),
            weight: z.number(),
            rowIndex: z.number().int().min(0),
            subcolumnIndex: z.number().int().min(0),
            outlierFlagged: z.boolean().optional(),
          }),
        ),
        curvePoints: z.array(
          z.object({
            x: z.number(),
            y: z.number(),
            ciLower: z.number().optional(),
            ciUpper: z.number().optional(),
          }),
        ),
        interpolated: z
          .array(
            z.object({
              input: z.number(),
              output: z.number().nullable(),
              ciLower: z.number().nullable().optional(),
              ciUpper: z.number().nullable().optional(),
            }),
          )
          .optional(),
      }),
    ),
    globalFit: z
      .object({
        converged: z.boolean(),
        ssr: z.number(),
        df: z.number(),
        rSquared: z.number(),
        aicc: z.number(),
        sharedParameters: z.array(z.string()),
      })
      .optional(),
    modelComparison: z
      .object({
        preferredModel: z.enum(['alternative', 'null']),
        method: z.enum(['extra_ss_f', 'aicc']),
        fStatistic: z.number().optional(),
        dfNum: z.number().optional(),
        dfDen: z.number().optional(),
        pValue: z.number().optional(),
        deltaAicc: z.number(),
        probabilityAlternative: z.number(),
        summary: z.string(),
      })
      .optional(),
    methodSignature: MethodSignatureSchema.optional(),
  }),
  z.object({
    kind: z.literal('multiple_t_tests'),
    groupAName: z.string(),
    groupBName: z.string(),
    paired: z.boolean(),
    nonparametric: z.boolean(),
    pooledSd: z.boolean(),
    welch: z.boolean(),
    correction: z.enum(['bky_fdr', 'bh_fdr', 'by_fdr', 'holm_sidak', 'sidak', 'bonferroni', 'none']),
    alpha: z.number(),
    fdrQ: z.number(),
    rows: z.array(
      z.object({
        rowLabel: z.string(),
        nA: z.number(),
        nB: z.number(),
        meanA: z.number(),
        meanB: z.number(),
        difference: z.number(),
        se: z.number(),
        ciLower: z.number().optional(),
        ciUpper: z.number().optional(),
        statistic: z.number(),
        statisticName: z.enum(['t', 'U', 'W']),
        df: z.number(),
        pValue: z.number(),
        adjustedPValue: z.number(),
        significant: z.boolean(),
      }),
    ),
    warnings: z.array(z.string()).optional(),
    methodSignature: MethodSignatureSchema.optional(),
  }),
]) satisfies z.ZodType<AnalysisResult>;

// ============================================================================
// 5. PlotSpec & LayoutSpec
// ============================================================================

export const PlotKindSchema = z.enum([
  'xy',
  'column',
  'grouped',
  'superplot',
  'survival',
  'roc',
  'contingency',
  'parts_of_whole',
  'heatmap',
  'pca_biplot',
  'qq',
  'trace',
  'volcano',
  'forest',
  'spectrum',
  'raster',
  'cytometry',
]);

export const ColumnRepresentationSchema = z.enum([
  'points_mean_sd',
  'points_mean_sem',
  'points_median_iqr',
  'bar_points_sd',
  'bar_points_sem',
  'bar_only',
  'box_points',
  'violin_points',
  'raincloud',
  'superplot',
  'before_after',
]);

export const ErrorBarStyleSchema = z.enum(['sd', 'sem', 'ci95', 'iqr', 'range', 'none']);

export const PaletteIdSchema = z.enum([
  'okabe_ito',
  'viridis',
  'nature_npg',
  'science_aaas',
  'lancet',
  'prism_classic',
  'tol_bright',
  'grayscale',
  'custom',
]);

export const CvdSimulationModeSchema = z.enum([
  'none',
  'protanopia',
  'deuteranopia',
  'tritanopia',
  'achromatopsia',
]);

export const PlotMarkerShapeSchema = z.enum([
  'circle',
  'square',
  'triangle',
  'triangle-down',
  'diamond',
  'cross',
  'plus',
]);

export const JournalPresetIdSchema = z.enum([
  'single',
  'narrow',
  'one-and-half',
  'double',
  'full-page',
  'nature-1col',
  'nature-1.5col',
  'nature-2col',
  'cell-1col',
  'cell-2col',
  'science-1col',
  'science-2col',
  'pnas-1col',
  'pnas-2col',
  'elife-1col',
  'elife-2col',
  'presentation-16x9',
  'custom',
]);

/** Direction and look of the numbers or the title of an axis. */
export const AxisTextStyleSchema = z.object({
  direction: z.enum(['auto', 'horizontal', 'up', 'down', 'angle']).optional(),
  angleDeg: z.number().min(-90).max(90).finite().optional(),
  bold: z.boolean().optional(),
  italic: z.boolean().optional(),
  underline: z.boolean().optional(),
});

export const AxisSpecSchema = z.object({
  title: z.string(),
  scale: z.enum(['linear', 'log10', 'log2', 'ln']),
  min: z.number().finite().nullable().optional(),
  max: z.number().finite().nullable().optional(),
  tickStep: z.number().positive().nullable().optional(),
  tickFormat: z.enum(['auto', 'scientific', 'power10', 'integer', 'percent']).optional(),
  showMinorTicks: z.boolean().optional(),
  axisBreak: z
    .object({
      start: z.number().finite(),
      end: z.number().finite(),
      gapMm: z.number().positive().optional(),
    })
    .optional(),
  showGrid: z.boolean().optional(),
  showMinorGrid: z.boolean().optional(),
  reverse: z.boolean().optional(),
  style: z.enum(['axis', 'scale_bar', 'hidden']).optional(),
  scaleBar: z
    .object({
      length: z.number().positive().finite().nullable().optional(),
      unit: z.string().optional(),
      label: z.string().optional(),
      position: z.enum(['bottom_right', 'bottom_left', 'trace_end']).optional(),
      offsetMm: z.object({ x: z.number().finite(), y: z.number().finite() }).optional(),
    })
    .optional(),
  offsetMm: z.number().min(0).max(20).finite().optional(),
  trimToTicks: z.boolean().optional(),
  crossesAt: z.number().finite().nullable().optional(),
  side: z.enum(['bottom', 'top', 'left', 'right']).optional(),
  numbersSide: z.enum(['auto', 'below', 'above', 'left', 'right']).optional(),
  titlePlacement: z
    .object({
      side: z.enum(['auto', 'below', 'above', 'left', 'right']).optional(),
      align: z.enum(['start', 'center', 'end']).optional(),
      offsetMm: z.object({ x: z.number().finite(), y: z.number().finite() }).optional(),
    })
    .optional(),
  numbersText: AxisTextStyleSchema.optional(),
  titleText: AxisTextStyleSchema.optional(),
});

export const SignificanceBracketOverrideSchema = z.object({
  id: z.string().min(1),
  sourceAnalysisId: z.string().optional(),
  comparisonId: z.string().optional(),
  groupAId: z.string(),
  groupBId: z.string(),
  sliceLabel: z.string().optional(),
  labelMode: z.enum(['stars', 'exact_p', 'both', 'custom']),
  customLabel: z.string().optional(),
  pValue: z.number().optional(),
  visible: z.boolean(),
  yMmOffset: z.number().finite().optional(),
  yData: z.number().finite().optional(),
  xShiftMm: z.number().finite().optional(),
  tipHeightMm: z.number().positive().optional(),
});

export const LegendSpecSchema = z.object({
  visible: z.boolean(),
  position: z.enum([
    'top_right',
    'top_left',
    'bottom_right',
    'bottom_left',
    'outside_right',
    'outside_top',
    'custom',
  ]),
  offsetMm: z.object({ x: z.number().finite(), y: z.number().finite() }).optional(),
  fontSizePt: z.number().positive().optional(),
  frame: z.boolean().optional(),
  frameOff: z.boolean().optional(),
  cornerChosen: z.boolean().optional(),
});

export const PlotAnnotationSchema = z.object({
  id: z.string().min(1),
  kind: z.enum(['text', 'callout', 'arrow', 'curve_params']),
  text: z.string(),
  xMm: z.number().finite(),
  yMm: z.number().finite(),
  anchorSpace: z.enum(['mm', 'data']).optional(),
  xData: z.number().finite().optional(),
  yData: z.number().finite().optional(),
  targetXMm: z.number().finite().optional(),
  targetYMm: z.number().finite().optional(),
  sourceAnalysisId: z.string().optional(),
  fontSizePt: z.number().positive().optional(),
  bold: z.boolean().optional(),
  color: z.string().optional(),
  boxFill: z.string().optional(),
  boxStroke: z.string().optional(),
});

export const ReferenceLineSpecSchema = z.object({
  id: z.string().min(1),
  axis: z.enum(['x', 'y']),
  value: z.number().finite(),
  label: z.string().optional(),
  color: z.string().optional(),
  lineStyle: z.enum(['solid', 'dashed', 'dotted']).optional(),
  dashArray: z.string().optional(),
  strokeWidthPt: z.number().positive().optional(),
});

export const InsetZoomSpecSchema = z.object({
  id: z.string().min(1),
  xRange: z.tuple([z.number().finite(), z.number().finite()]),
  yRange: z.tuple([z.number().finite(), z.number().finite()]),
  boxMm: z.object({
    x: z.number().finite(),
    y: z.number().finite(),
    width: z.number().positive(),
    height: z.number().positive(),
  }),
  showConnectors: z.boolean().optional(),
});

export const SeriesStyleOverrideSchema = z.object({
  seriesId: z.string().min(1),
  label: z.string().optional(),
  color: z.string().optional(),
  fillOpacity: z.number().min(0).max(1).optional(),
  symbol: PlotMarkerShapeSchema.optional(),
  symbolSizePt: z.number().positive().optional(),
  symbolFill: z.enum(['filled', 'open']).optional(),
  symbolFillColor: z.string().max(64).optional(),
  symbolEdgeColor: z.string().max(64).optional(),
  symbolEdgeWidthPt: z.number().min(0).max(20).optional(),
  barFill: z.enum(['filled', 'open']).optional(),
  barFillColor: z.string().max(64).optional(),
  barFillOpacity: z.number().min(0).max(1).optional(),
  barEdgeColor: z.string().max(64).optional(),
  barEdgeWidthPt: z.number().min(0).max(20).optional(),
  errorBarColor: z.string().max(64).optional(),
  lineColor: z.string().max(64).optional(),
  lineStyle: z.enum(['solid', 'dashed', 'dotted', 'none']).optional(),
  lineWidthPt: z.number().min(0).optional(),
  visible: z.boolean().optional(),
});

export const VolcanoPlotOptionsSchema = z.object({
  labelColumnId: z.string().optional(),
  foldChangeColumnId: z.string().optional(),
  pValueColumnId: z.string().optional(),
  pIsNegLog10: z.boolean().optional(),
  foldChangeThreshold: z.number().finite().min(0).optional(),
  pThreshold: z.number().finite().positive().max(1).optional(),
  upColor: z.string().max(64).optional(),
  downColor: z.string().max(64).optional(),
  nsColor: z.string().max(64).optional(),
  labelTop: z.number().int().min(0).max(500).optional(),
  labelNames: z.array(z.string().max(200)).max(500).optional(),
  showCounts: z.boolean().optional(),
  pointSizePt: z.number().finite().positive().max(20).optional(),
});

export const ForestPlotOptionsSchema = z.object({
  labelColumnId: z.string().optional(),
  estimateColumnId: z.string().optional(),
  lowerColumnId: z.string().optional(),
  upperColumnId: z.string().optional(),
  weightColumnId: z.string().optional(),
  reference: z.enum(['auto', 'zero', 'one', 'none']).optional(),
  logScale: z.boolean().optional(),
  showValues: z.boolean().optional(),
  decimals: z.number().int().min(0).max(6).optional(),
  markerSizePt: z.number().finite().positive().max(20).optional(),
  color: z.string().max(64).optional(),
});

export const SpectrumPlotOptionsSchema = z.object({
  seriesId: z.string().optional(),
  intensity: z.enum(['relative', 'raw']).optional(),
  style: z.enum(['sticks', 'profile']).optional(),
  labelTop: z.number().int().min(0).max(200).optional(),
  decimals: z.number().int().min(0).max(6).optional(),
  labelGapMm: z.number().finite().min(0).max(20).optional(),
  labelMz: z.array(z.number().finite()).max(200).optional(),
  color: z.string().max(64).optional(),
  lineWidthPt: z.number().finite().positive().max(10).optional(),
});

export const RasterPlotOptionsSchema = z.object({
  tickHeight: z.number().finite().positive().max(1).optional(),
  tickWidthPt: z.number().finite().positive().max(10).optional(),
  color: z.string().max(64).optional(),
  sort: z.enum(['none', 'first_event', 'count']).optional(),
  stimulus: z
    .object({ start: z.number().finite(), end: z.number().finite(), label: z.string().max(200).optional() })
    .nullable()
    .optional(),
  rowLabels: z.enum(['auto', 'names', 'numbers', 'none']).optional(),
});

export const PlotSpecSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  title: z.string().optional(),
  showTitle: z.boolean().optional(),
  subtitle: z.string().optional(),
  kind: PlotKindSchema,
  sourceId: z.string().min(1),
  analysisIds: z.array(z.string()),
  ownAnalyses: z.boolean().optional(),
  representation: ColumnRepresentationSchema,
  errorBar: ErrorBarStyleSchema,
  palette: PaletteIdSchema,
  customColors: z.array(z.string()).optional(),
  cvdSimulation: CvdSimulationModeSchema.optional(),
  widthMm: z.number().positive(),
  heightMm: z.number().positive(),
  journalPreset: JournalPresetIdSchema.optional(),
  fontFamily: z.string().optional(),
  fontSizePt: z.number().positive().optional(),
  fontOwn: z.boolean().optional(),
  fontSizeOwn: z.boolean().optional(),
  tickLabelSizePt: z.number().positive().finite().optional(),
  axisTitleSizePt: z.number().positive().finite().optional(),
  titleSizePt: z.number().positive().finite().optional(),
  symbolSizePt: z.number().positive().finite().optional(),
  barWidthPct: z.number().min(1).max(100).optional(),
  errorBarWidthPt: z.number().positive().max(20).optional(),
  errorCapWidthPt: z.number().min(0).max(200).optional(),
  errorBarDirection: z.enum(['both', 'up']).optional(),
  pieHolePct: z.number().min(0).max(95).optional(),
  xAxis: AxisSpecSchema,
  yAxis: AxisSpecSchema,
  showExcludedPoints: z.boolean().optional(),
  showConfidenceBands: z.boolean().optional(),
  autoBrackets: z.boolean().optional(),
  defaultBracketLabelMode: z.enum(['stars', 'exact_p', 'both']).optional(),
  seriesStyles: z.array(SeriesStyleOverrideSchema),
  seriesOrder: z.array(z.string()).optional(),
  brackets: z.array(SignificanceBracketOverrideSchema),
  legend: LegendSpecSchema,
  annotations: z.array(PlotAnnotationSchema),
  referenceLines: z.array(ReferenceLineSpecSchema),
  insets: z.array(InsetZoomSpecSchema),
  superplot: z
    .object({
      showTechDots: z.boolean(),
      techDotOpacity: z.number().min(0).max(1),
      techDotSizePt: z.number().positive(),
      bioMeanSizePt: z.number().positive(),
      colorBy: z.enum(['batch', 'group']),
      showConnectingLines: z.boolean().optional(),
    })
    .optional(),
  survival: z
    .object({
      showCensorTicks: z.boolean(),
      showConfidenceBand: z.boolean(),
      showRiskTable: z.boolean(),
      showMedianLines: z.boolean(),
      showLogRankP: z.boolean(),
      showHazardRatio: z.boolean(),
    })
    .optional(),
  roc: z
    .object({
      showCutoff: z.boolean().optional(),
      showAuc: z.boolean().optional(),
      showChanceLine: z.boolean().optional(),
    })
    .optional(),
  xy: z
    .object({
      points: z.enum(['mean', 'each', 'mean_and_each']),
      connect: z.boolean(),
    })
    .optional(),
  axisStyle: z.enum(['axes', 'scale_bars', 'none']).optional(),
  scaleBars: z
    .object({
      xLength: z.number().positive().finite().nullable().optional(),
      xUnit: z.string().optional(),
      xLabel: z.string().optional(),
      yLength: z.number().positive().finite().nullable().optional(),
      yUnit: z.string().optional(),
      yLabel: z.string().optional(),
      showX: z.boolean().optional(),
      showY: z.boolean().optional(),
      position: z.enum(['bottom_right', 'bottom_left', 'trace_end']).optional(),
      offsetMm: z.object({ x: z.number().finite(), y: z.number().finite() }).optional(),
      style: z.enum(['l_shape', 'separate']).optional(),
    })
    .optional(),
  baseline: z
    .object({
      visible: z.boolean(),
      value: z.number().finite().optional(),
      dashed: z.boolean().optional(),
    })
    .optional(),
  trace: TracePlotOptionsSchema.optional(),
  heatmap: z
    .object({
      values: z.enum(['table', 'correlation']).optional(),
      colourMap: HeatmapColourMapSchema.optional(),
      min: z.number().finite().nullable().optional(),
      max: z.number().finite().nullable().optional(),
      scale: z.enum(['none', 'rows', 'columns']).optional(),
      showValues: z.boolean().optional(),
      decimals: z.number().int().min(0).max(6).optional(),
      transpose: z.boolean().optional(),
      label: z.string().optional(),
      rowTitle: z.string().optional(),
      columnTitle: z.string().optional(),
      cluster: z.enum(['none', 'rows', 'columns', 'both']).optional(),
      distance: z.enum(['euclidean', 'correlation']).optional(),
    })
    .optional(),
  volcano: VolcanoPlotOptionsSchema.optional(),
  forest: ForestPlotOptionsSchema.optional(),
  spectrum: SpectrumPlotOptionsSchema.optional(),
  raster: RasterPlotOptionsSchema.optional(),
  cytometry: CytometryPlotOptionsSchema.optional(),
  shadedRegions: z.array(ShadedRegionSpecSchema).optional(),
  eventBars: z.array(EventBarSpecSchema).optional(),
  eventTicks: z.array(EventTickSpecSchema).optional(),
}) satisfies z.ZodType<PlotSpec>;

export const WorkspaceAssetSchema = z.object({
  id: z.string().min(1),
  name: z.string(),
  mimeType: z.string().min(1),
  sourceMimeType: z.string().optional(),
  widthPx: z.number().int().nonnegative().optional(),
  heightPx: z.number().int().nonnegative().optional(),
  data: z.string(),
  byteLength: z.number().int().nonnegative().optional(),
  contentHash: z.string().optional(),
  note: z.string().optional(),
  source: z.object({ app: z.string().min(1).max(64), key: z.string().min(1).max(300), alt: z.string().max(400).optional() }).optional(),
});

const PanelFractionSchema = z.number().min(0).max(1);

/** Picture coordinate: 0–1 across the picture, with room to sit just outside it. */
const ImageCoordSchema = z.number().min(-1).max(2);
const AnnotationColorSchema = z.string().max(64).optional();
const AnnotationFontSchema = z.number().positive().max(72).optional();

const ImageAnnotationSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('lanes'),
    id: z.string().min(1),
    laneCount: z.number().int().min(1).max(200),
    firstU: ImageCoordSchema,
    lastU: ImageCoordSchema,
    rows: z.array(
      z.object({
        labels: z.array(z.string()),
        title: z.string().optional(),
        angleDeg: z.number().min(-90).max(90).optional(),
        merge: z.boolean().optional(),
      }),
    ),
    position: z.enum(['top', 'bottom']).optional(),
    fontSizePt: AnnotationFontSchema,
    color: AnnotationColorSchema,
  }),
  z.object({
    kind: z.literal('markers'),
    id: z.string().min(1),
    side: z.enum(['left', 'right']),
    marks: z.array(z.object({ v: ImageCoordSchema, label: z.string() })),
    unit: z.string().optional(),
    fontSizePt: AnnotationFontSchema,
    color: AnnotationColorSchema,
  }),
  z.object({
    kind: z.literal('arrow'),
    id: z.string().min(1),
    u: ImageCoordSchema,
    v: ImageCoordSchema,
    angleDeg: z.number().finite(),
    lengthMm: z.number().min(0).max(100).optional(),
    headOnly: z.boolean().optional(),
    label: z.string().optional(),
    fontSizePt: AnnotationFontSchema,
    color: AnnotationColorSchema,
  }),
  z.object({
    kind: z.literal('text'),
    id: z.string().min(1),
    u: ImageCoordSchema,
    v: ImageCoordSchema,
    text: z.string(),
    outside: z.enum(['left', 'right']).optional(),
    fontSizePt: AnnotationFontSchema,
    bold: z.boolean().optional(),
    italic: z.boolean().optional(),
    angleDeg: z.number().min(-360).max(360).optional(),
    align: z.enum(['left', 'center', 'right']).optional(),
    color: AnnotationColorSchema,
  }),
  z.object({
    kind: z.literal('box'),
    id: z.string().min(1),
    u0: ImageCoordSchema,
    v0: ImageCoordSchema,
    u1: ImageCoordSchema,
    v1: ImageCoordSchema,
    dashed: z.boolean().optional(),
    strokeWidthPt: z.number().positive().max(10).optional(),
    color: AnnotationColorSchema,
  }),
  z.object({
    kind: z.literal('line'),
    id: z.string().min(1),
    u0: ImageCoordSchema,
    v0: ImageCoordSchema,
    u1: ImageCoordSchema,
    v1: ImageCoordSchema,
    dashed: z.boolean().optional(),
    strokeWidthPt: z.number().positive().max(10).optional(),
    color: AnnotationColorSchema,
  }),
]);

const PanelCropSchema = z.object({
  left: PanelFractionSchema,
  top: PanelFractionSchema,
  right: PanelFractionSchema,
  bottom: PanelFractionSchema,
});

const PictureLevelsSchema = z
  .object({
    black: z.number().min(-8).max(1).finite(),
    white: z.number().min(0).max(9).finite(),
    invert: z.boolean().optional(),
  })
  .refine((l) => l.white - l.black > 1e-4, { message: 'white must be above black' });

export const MoleculePanelContentSchema = z.object({
  kind: z.literal('molecule'),
  input: z.string(),
  format: z.enum(['smiles', 'molfile']),
  fileName: z.string().optional(),
  structure: z.object({
    atoms: z.array(
      z.object({
        el: z.string().min(1).max(3),
        x: z.number().finite(),
        y: z.number().finite(),
        h: z.number().int().min(0).max(8).optional(),
        charge: z.number().int().min(-8).max(8).optional(),
        isotope: z.number().int().positive().optional(),
        radicals: z.number().int().min(0).max(4).optional(),
      }),
    ),
    bonds: z.array(
      z.object({
        a: z.number().int().nonnegative(),
        b: z.number().int().nonnegative(),
        order: z.union([z.literal(1), z.literal(2), z.literal(3)]),
        stereo: z.enum(['wedge', 'hash', 'wavy']).optional(),
      }),
    ),
    rings: z.array(z.array(z.number().int().nonnegative())).optional(),
  }),
  identifiers: z
    .object({
      smiles: z.string().optional(),
      inchi: z.string().optional(),
      inchiKey: z.string().optional(),
      formula: z.string().optional(),
      molecularWeight: z.number().finite().optional(),
      exactMass: z.number().finite().optional(),
    })
    .optional(),
  caption: z.string().optional(),
  captionBold: z.boolean().optional(),
  rotateDeg: z.number().finite().optional(),
  flipped: z.boolean().optional(),
  carbonLabels: z.enum(['none', 'all']).optional(),
  atomColors: z.boolean().optional(),
  bondLengthMm: z.number().positive().finite().optional(),
  toolkit: z.string().optional(),
});

export const LayoutPanelContentSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('image'),
    assetId: z.string().min(1),
    fit: z.enum(['contain', 'cover', 'stretch']).optional(),
    crop: PanelCropSchema.optional(),
    levels: PictureLevelsSchema.optional(),
    pieces: z
      .array(
        z.object({
          id: z.string().min(1),
          assetId: z.string().min(1),
          crop: PanelCropSchema.optional(),
          levels: PictureLevelsSchema.optional(),
        }),
      )
      .max(24)
      .optional(),
    spliceLine: z
      .object({
        color: z.string().optional(),
        widthPt: z.number().min(0).max(4).finite().optional(),
      })
      .optional(),
    channels: z
      .array(
        z.object({
          id: z.string().min(1),
          assetId: z.string().min(1),
          name: z.string(),
          color: z.string(),
          min: z.number().finite(),
          max: z.number().finite(),
          visible: z.boolean().optional(),
          renderAssetId: z.string().optional(),
        }),
      )
      .max(16)
      .optional(),
    channelView: z
      .object({
        mode: z.enum(['merge', 'split']).optional(),
        layout: z.enum(['row', 'column', 'grid']).optional(),
        single: z.enum(['grey', 'colour', 'inverted']).optional(),
        showMerge: z.boolean().optional(),
        labels: z.enum(['inside', 'above', 'none']).optional(),
        mergeLabel: z.string().optional(),
        gapMm: z.number().min(0).max(20).finite().optional(),
        marksOn: z.enum(['all', 'merge']).optional(),
      })
      .optional(),
    scaleBar: z
      .object({
        visible: z.boolean(),
        // 0 means "not set yet" (the editor stores it until both are typed); a bar is drawn only when both are > 0.
        umPerPixel: z.number().min(0).finite(),
        lengthUm: z.number().min(0).finite(),
        position: z.enum(['bottom_right', 'bottom_left', 'top_right', 'top_left']).optional(),
        color: z.string().optional(),
        showLabel: z.boolean().optional(),
        thicknessPt: z.number().positive().finite().optional(),
      })
      .optional(),
    border: z.boolean().optional(),
    annotations: z.array(ImageAnnotationSchema).optional(),
    zooms: z
      .array(
        z.object({
          id: z.string().min(1),
          x: z.number().finite(),
          y: z.number().finite(),
          w: z.number().finite(),
          h: z.number().finite(),
          placement: z.enum(['top_right', 'top_left', 'bottom_right', 'bottom_left', 'custom']).optional(),
          cx: z.number().finite().optional(),
          cy: z.number().finite().optional(),
          size: z.number().finite().optional(),
          color: z.string().optional(),
          borderPt: z.number().min(0).max(10).finite().optional(),
          connectors: z.boolean().optional(),
          label: z.string().optional(),
        }),
      )
      .max(24)
      .optional(),
    frameStrip: z
      .object({
        frames: z
          .array(
            z.object({
              id: z.string().min(1),
              assetId: z.string().min(1),
              index: z.number().int().min(1),
              renderAssetId: z.string().optional(),
            }),
          )
          .max(64),
        min: z.number().finite(),
        max: z.number().finite(),
        lut: z.enum(['grey', 'green', 'magenta', 'fire']).optional(),
        layout: z.enum(['row', 'column', 'grid']).optional(),
        columns: z.number().int().min(1).max(64).optional(),
        gapMm: z.number().min(0).max(20).finite().optional(),
        frameInterval: z.number().positive().finite().optional(),
        timeUnit: z.enum(['s', 'ms', 'min']).optional(),
        timeStamps: z.boolean().optional(),
        zeroFrame: z.number().int().optional(),
        colorBar: z.boolean().optional(),
        colorBarLabel: z.string().optional(),
        source: z.string().optional(),
        stackFrames: z.number().int().min(1).optional(),
        channel: z.number().int().min(1).optional(),
        bitDepth: z.union([z.literal(8), z.literal(16)]).optional(),
      })
      .optional(),
  }),
  z.object({
    kind: z.literal('text'),
    text: z.string(),
    fontSizePt: z.number().positive().finite().optional(),
    fontFamily: z.string().max(200).optional(),
    align: z.enum(['left', 'center', 'right']).optional(),
    bold: z.boolean().optional(),
    italic: z.boolean().optional(),
  }),
  z.object({
    kind: z.literal('diagram'),
    assetId: z.string().min(1),
    drawingAssetId: z.string().min(1).optional(),
    fit: z.enum(['contain', 'cover', 'stretch']).optional(),
    crop: z
      .object({
        left: PanelFractionSchema,
        top: PanelFractionSchema,
        right: PanelFractionSchema,
        bottom: PanelFractionSchema,
      })
      .optional(),
    border: z.boolean().optional(),
    keepSizes: z.object({ scale: z.number().positive().finite(), symbols: z.boolean().optional() }).optional(),
    oneTextSize: z.boolean().optional(),
    figureFont: z.boolean().optional(),
    edits: z
      .array(
        z.object({
          piece: z.string().regex(/^\d+(\.\d+)*$/).max(400),
          was: z.string().max(4000).optional(),
          hidden: z.boolean().optional(),
          dx: z.number().finite().optional(),
          dy: z.number().finite().optional(),
          text: z.string().max(4000).optional(),
          fontSize: z.number().positive().finite().optional(),
          fontFamily: z.string().max(200).optional(),
          bold: z.boolean().optional(),
          italic: z.boolean().optional(),
          fill: z.string().max(20).optional(),
          stroke: z.string().max(20).optional(),
          strokeWidth: z.number().positive().finite().optional(),
          dash: z.enum(['solid', 'dashed', 'dotted']).optional(),
        }),
      )
      .max(20000)
      .optional(),
  }),
  z.object({
    kind: z.literal('shape'),
    shape: z.enum(['arrow', 'line', 'rect', 'bracket']),
    orientation: z.enum(['horizontal', 'vertical', 'diagonal_down', 'diagonal_up']).optional(),
    arrowHeads: z.enum(['end', 'start', 'both']).optional(),
    side: z.enum(['top', 'bottom', 'left', 'right']).optional(),
    strokeWidthPt: z.number().positive().finite().optional(),
    color: z.string().optional(),
    dashed: z.boolean().optional(),
    label: z.string().optional(),
  }),
  MoleculePanelContentSchema,
  IllustrationPanelContentSchema,
]);

export const PanelLabelStyleSchema = z.enum([
  'lowercase-bold',
  'uppercase-bold',
  'uppercase-regular',
  'lowercase-regular',
  'none',
]);

export const LayoutPanelSchema = z
  .object({
    id: z.string().min(1),
    // Empty for image / text / diagram / shape panels (see `content`).
    plotId: z.string(),
    label: z.string().optional(),
    xMm: z.number().finite(),
    yMm: z.number().finite(),
    widthMm: z.number().positive(),
    heightMm: z.number().positive(),
    zIndex: z.number().int().optional(),
    content: LayoutPanelContentSchema.optional(),
    plotSizeGroup: z.string().optional(),
    showLabel: z.boolean().optional(),
    unplaced: z.boolean().optional(),
    insets: z
      .array(
        z.object({
          id: z.string().min(1),
          content: MoleculePanelContentSchema,
          cx: z.number().finite(),
          cy: z.number().finite(),
          background: z.boolean().optional(),
        }),
      )
      .optional(),
    title: z
      .object({
        text: z.string(),
        fill: z.string().optional(),
        color: z.string().optional(),
        fontSizePt: z.number().positive().finite().optional(),
        fontFamily: z.string().max(200).optional(),
        bold: z.boolean().optional(),
        italic: z.boolean().optional(),
        align: z.enum(['left', 'center', 'right']).optional(),
      })
      .optional(),
  })
  .refine((p) => p.plotId.length > 0 || p.content !== undefined, {
    message: 'A figure panel needs a graph (plotId) or other content',
    path: ['plotId'],
  });

export const LayoutSpecSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  journalPreset: JournalPresetIdSchema,
  widthMm: z.number().positive(),
  heightMm: z.number().positive(),
  marginMm: z.object({
    top: z.number().min(0),
    right: z.number().min(0),
    bottom: z.number().min(0),
    left: z.number().min(0),
  }),
  panelLabelStyle: PanelLabelStyleSchema,
  fontFamily: z.string().max(200).optional(),
  fontSizePt: z.number().positive().finite().max(72).optional(),
  panelLabelFontSizePt: z.number().positive(),
  backgroundColor: z.string().optional(),
  panels: z.array(LayoutPanelSchema),
  sharedAnnotations: z.array(PlotAnnotationSchema).optional(),
  gapMm: z.number().min(0).finite().optional(),
  alignAxes: z.boolean().optional(),
  reserveLabelSpace: z.boolean().optional(),
  labelPaddingMm: z.number().finite().min(0).max(20).optional(),
  template: z
    .object({
      id: z.string().min(1),
      cols: z.array(z.number().positive().finite()).min(1).max(24),
      rows: z.array(z.number().positive().finite()).min(1).max(24),
      cells: z.array(
        z.object({
          col: z.number().int().min(0),
          row: z.number().int().min(0),
          colSpan: z.number().int().min(1),
          rowSpan: z.number().int().min(1),
          panelId: z.string().nullable(),
        }),
      ),
    })
    .optional(),
  recentTemplates: z.array(z.string()).optional(),
  letterOrder: z.array(z.string()).optional(),
  keepBoxy: z.boolean().optional(),
  legend: z.object({ text: z.string(), edited: z.boolean().optional() }).optional(),
}) satisfies z.ZodType<LayoutSpec>;

// ============================================================================
// 6. Guardrails, Provenance & Workspace Root
// ============================================================================

export const GuardrailDiagnosticSchema = z.object({
  id: z.string().min(1),
  code: z.enum([
    'small_n_bar_hides_points',
    'suspected_pseudoreplication',
    'normality_violation',
    'homoscedasticity_violation',
    'unbounded_profile_ci',
    'collinear_parameters',
    'singular_reml_boundary',
    'rout_outliers_detected',
    'exclusions_active',
    'sem_vs_sd_caution',
    'low_sample_size',
    'ambiguous_fit',
  ]),
  severity: z.enum(['info', 'warning', 'critical']),
  targetType: z.enum(['table', 'analysis', 'plot', 'layout', 'workspace']),
  targetId: z.string().min(1),
  title: z.string(),
  message: z.string(),
  citation: z.string().optional(),
  quickFix: z
    .object({
      id: z.string().min(1),
      label: z.string(),
      actionType: z.enum([
        'set_plot_style',
        'convert_to_nested_superplot',
        'switch_analysis_method',
        'constrain_parameter',
        'switch_equation',
        'apply_rout_exclusions',
        'switch_error_bars',
      ]),
      payload: z.record(z.string(), z.unknown()),
    })
    .optional(),
}) satisfies z.ZodType<GuardrailDiagnostic>;

export const ProvenanceEntrySchema = z.object({
  id: z.string().min(1),
  timestamp: z.string().min(1),
  actor: z.enum(['user', 'agent', 'system', 'importer']),
  action: z.string().min(1),
  targetId: z.string().optional(),
  summary: z.string(),
  details: z.record(z.string(), z.unknown()).optional(),
}) satisfies z.ZodType<ProvenanceEntry>;

export const WorkspaceNoteSchema = z.object({
  id: z.string().min(1),
  title: z.string(),
  body: z.string(),
  constants: z.record(z.string(), z.string()).optional(),
});

export const ComputedWorkspaceSnapshotSchema = z.object({
  evaluatedAt: z.string().min(1),
  engineVersion: z.string().min(1),
  derivedTables: z.record(z.string(), DataTableSchema),
  results: z.record(z.string(), AnalysisResultSchema),
  diagnostics: z.array(GuardrailDiagnosticSchema),
  methodsParagraphs: z.record(z.string(), z.string()).optional(),
}) satisfies z.ZodType<ComputedWorkspaceSnapshot>;

/** `log(` as a function call (not log10, ln or a longer name), any case. */
const NATURAL_LOG_CALL = /\blog(?=\s*\()/gi;

/**
 * Projects saved before `log()` meant base 10 used the natural log: rewrite their `log(` as
 * `ln(` in custom equations and formula columns, then mark the project as using base 10.
 */
function keepNaturalLogMeaning<W extends { expressionLog?: 'log10'; analyses: unknown[]; transforms: unknown[] }>(w: W): W {
  if (w.expressionLog === 'log10') return w;
  const ln = (s: string) => s.replace(NATURAL_LOG_CALL, 'ln');
  const analyses = w.analyses.map((a) => {
    const spec = (a as { spec?: { kind?: string; customExpression?: string } }).spec;
    if (spec?.kind !== 'nonlinear_regression' || typeof spec.customExpression !== 'string') return a;
    return { ...(a as object), spec: { ...spec, customExpression: ln(spec.customExpression) } };
  });
  const transforms = w.transforms.map((t) => {
    const node = t as { steps?: Array<{ kind?: string; expression?: string }> };
    if (!Array.isArray(node.steps)) return t;
    return {
      ...(t as object),
      steps: node.steps.map((step) => (step.kind === 'formula_col' && typeof step.expression === 'string' ? { ...step, expression: ln(step.expression) } : step)),
    };
  });
  return { ...w, analyses, transforms, expressionLog: 'log10' } as W;
}

export const SigCurveWorkspaceSchema = z.object({
  schemaVersion: z.enum([SIGCURVE_SCHEMA_VERSION, ILLUSTRATION_SCHEMA_VERSION]),
  id: z.string().min(1),
  name: z.string().min(1),
  description: z.string().optional(),
  createdAt: z.string().min(1),
  updatedAt: z.string().min(1),
  metadata: MetadataMapSchema.optional(),
  notes: z.array(WorkspaceNoteSchema).optional(),
  tables: z.array(DataTableSchema),
  transforms: z.array(TransformNodeSchema),
  analyses: z.array(AnalysisNodeSchema),
  plots: z.array(PlotSpecSchema),
  layouts: z.array(LayoutSpecSchema),
  assets: z.array(WorkspaceAssetSchema).optional(),
  illustrations: z.array(IllustrationSchema).optional(),
  traceSets: z.array(TraceSetSchema).optional(),
  cytometrySets: z.array(CytometrySetSchema).optional(),
  traceMeasurements: z.array(TraceMeasurementNodeSchema).optional(),
  provenance: z.array(ProvenanceEntrySchema),
  computedSnapshot: ComputedWorkspaceSnapshotSchema.optional(),
  deposition: z
    .object({
      title: z.string().optional(),
      authors: z
        .array(
          z.object({
            name: z.string(),
            affiliation: z.string().optional(),
            orcid: z.string().optional(),
          }),
        )
        .optional(),
      description: z.string().optional(),
      keywords: z.array(z.string()).optional(),
      license: z.string().optional(),
      relatedDoi: z.string().optional(),
    })
    .optional(),
  expressionLog: z.literal('log10').optional(),
}).transform((w) => withSchemaVersion(keepNaturalLogMeaning(w))) satisfies z.ZodType<SigCurveWorkspace>;
