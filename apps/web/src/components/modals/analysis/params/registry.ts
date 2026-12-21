import type { AnalysisSpec } from '@sigcurve/stat-core';
import type { ParamsFormDef } from '../types';
import { contingencyForm } from './contingency';
import { correlationForm } from './correlation';
import { descriptiveForm } from './descriptive';
import { nestedForm } from './nested';
import { normalityForm } from './normality';
import { oneSampleForm } from './oneSample';
import { oneWayAnovaForm } from './oneWayAnova';
import { outliersForm } from './outliers';
import { pcaForm } from './pca';
import { rocForm } from './roc';
import { survivalForm } from './survival';
import { tTestsForm } from './tTests';
import { multipleTTestsForm } from './multipleTTests';
import { twoWayAnovaForm } from './twoWayAnova';

/** Every Prism-style parameters dialog, by form id. */
export const PARAMS_FORMS: Record<string, ParamsFormDef<any>> = {
  two_way_anova: twoWayAnovaForm,
  multiple_t_tests: multipleTTestsForm,
  one_way_anova: oneWayAnovaForm,
  t_tests: tTestsForm,
  nested: nestedForm,
  descriptive: descriptiveForm,
  normality: normalityForm,
  outliers: outliersForm,
  one_sample: oneSampleForm,
  roc: rocForm,
  contingency: contingencyForm,
  survival: survivalForm,
  correlation: correlationForm,
  pca: pcaForm,
};

/** Which parameters dialog edits an existing analysis. */
export function formIdForSpec(spec: AnalysisSpec): string | null {
  switch (spec.kind) {
    case 'two_way_anova':
      return 'two_way_anova';
    case 'reml_mixed':
      return spec.design === 'one_way_rm' ? 'one_way_anova' : 'two_way_anova';
    case 'one_way_anova':
      return 'one_way_anova';
    case 'multiple_t_tests':
      return 'multiple_t_tests';
    case 'two_sample_test':
      return 't_tests';
    case 'nested_model':
      return 'nested';
    case 'descriptive':
      return 'descriptive';
    case 'assumptions':
      return 'normality';
    case 'outliers':
      return 'outliers';
    case 'one_sample_test':
      return 'one_sample';
    case 'roc':
      return 'roc';
    case 'contingency':
      return 'contingency';
    case 'survival':
      return 'survival';
    case 'correlation':
      return 'correlation';
    case 'pca':
      return 'pca';
    default:
      return null;
  }
}
