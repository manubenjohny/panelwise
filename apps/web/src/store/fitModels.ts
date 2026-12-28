import {
  compileCustomEquation,
  EQUATION_CROSS_LISTINGS,
  EquationIdSchema,
  getEquation,
  listEquations,
  type DataTable,
  type EquationCategory,
  type EquationDefinition,
  type EquationId,
  type NonlinearRegressionResult,
  type NonlinearRegressionSpec,
  type ParameterConstraint,
} from '@sigcurve/stat-core';

/** Opens the Nonlinear Regression dialog: for a new fit on a table, or to edit an existing fit. */
export interface FitDialogTarget {
  sourceId?: string;
  analysisId?: string;
}

let pendingTarget: FitDialogTarget = {};

export function openNonlinearFitDialog(
  s: { setActiveModal: (id: 'nonlinear-fit') => void },
  target: FitDialogTarget = {},
): void {
  pendingTarget = target;
  s.setActiveModal('nonlinear-fit');
}

export function takeFitDialogTarget(): FitDialogTarget {
  const t = pendingTarget;
  pendingTarget = {};
  return t;
}

// ---------------------------------------------------------------------------
// Model catalog
// ---------------------------------------------------------------------------

/** Saved specs must use the short schema ids ('log_inhibitor_4pl'), not catalog ids. */
const CATALOG_TO_SCHEMA = (() => {
  const map = new Map<string, EquationId>();
  for (const id of EquationIdSchema.options) {
    const eq = getEquation(id);
    if (eq && !map.has(eq.id)) map.set(eq.id, id);
  }
  return map;
})();

/** Any equation id or alias → the id a saved spec must carry. */
export function toSchemaEquationId(id: string): EquationId {
  if ((EquationIdSchema.options as readonly string[]).includes(id) && !getEquation(id)) return id as EquationId;
  const catalogId = getEquation(id)?.id;
  return (catalogId ? CATALOG_TO_SCHEMA.get(catalogId) : undefined) ?? (id as EquationId);
}

export const CATEGORY_LABELS: Record<EquationCategory, string> = {
  dose_response: 'Dose–response',
  enzyme_kinetics: 'Enzyme kinetics',
  receptor_binding: 'Binding',
  exponential_growth: 'Exponential, decay & growth',
  peaks: 'Peaks',
  linear_polynomial: 'Lines & polynomials',
  voltage_dependence: 'Voltage dependence (X = membrane potential)',
  time_course: 'Time course (X = time)',
  concentration: 'Concentration dependence (X = concentration)',
  custom: 'User-defined',
};

export interface FitModelOption {
  id: EquationId;
  name: string;
  formula: string;
  category: EquationCategory | 'method_comparison';
  parameters: Array<{ name: string; description: string; constant?: number }>;
  /** Extra search terms (methods, preparations, common names). */
  keywords?: string[];
  /**
   * Set on a second listing of a model under another group (e.g. one-phase decay under Time
   * course): a unique key for the list, since `id` is shared with the main entry.
   */
  listKey?: string;
}

const METHOD_COMPARISON_MODELS: FitModelOption[] = [
  {
    id: 'deming',
    name: 'Deming regression (error in both X and Y)',
    formula: 'Y = Slope * X + YIntercept',
    category: 'method_comparison',
    parameters: [
      { name: 'Slope', description: 'Slope' },
      { name: 'YIntercept', description: 'Y value at X = 0' },
    ],
  },
  {
    id: 'passing_bablok',
    name: 'Passing–Bablok regression (nonparametric)',
    formula: 'Y = Slope * X + YIntercept',
    category: 'method_comparison',
    parameters: [
      { name: 'Slope', description: 'Median of pairwise slopes' },
      { name: 'YIntercept', description: 'Y value at X = 0' },
    ],
  },
];

function toOption(eq: EquationDefinition): FitModelOption {
  return {
    id: toSchemaEquationId(eq.id),
    name: eq.name,
    formula: eq.formula,
    category: eq.category,
    parameters: eq.parameters.map((p) => ({
      name: p.name,
      description: p.description,
      ...(p.isConstantByDefault && p.defaultFixedValue !== undefined ? { constant: p.defaultFixedValue } : {}),
    })),
    ...(eq.keywords?.length ? { keywords: [...eq.keywords] } : {}),
  };
}

export const FIT_MODELS: FitModelOption[] = [...listEquations().map(toOption), ...METHOD_COMPARISON_MODELS];

/** Existing models listed a second time where they are also looked for (not separate models). */
function crossListed(category: EquationCategory): FitModelOption[] {
  const out: FitModelOption[] = [];
  for (const c of EQUATION_CROSS_LISTINGS) {
    if (c.category !== category) continue;
    const eq = getEquation(c.equationId);
    if (!eq) continue;
    const base = toOption(eq);
    out.push({
      ...base,
      name: c.name,
      category,
      keywords: [...(base.keywords ?? []), ...(c.keywords ?? []), eq.name],
      listKey: `${base.id}@${c.key}`,
    });
  }
  return out;
}

export const FIT_MODEL_GROUPS: Array<{ key: FitModelOption['category']; label: string; models: FitModelOption[] }> = [
  ...(Object.keys(CATEGORY_LABELS) as EquationCategory[])
    .filter((c) => c !== 'custom')
    .map((c) => ({
      key: c,
      label: CATEGORY_LABELS[c],
      models: [...FIT_MODELS.filter((m) => m.category === c), ...crossListed(c)],
    })),
  { key: 'method_comparison' as const, label: 'Method comparison', models: METHOD_COMPARISON_MODELS },
].filter((g) => g.models.length > 0);

export function findFitModel(id: string | null | undefined): FitModelOption | undefined {
  if (!id) return undefined;
  const schemaId = toSchemaEquationId(id);
  return FIT_MODELS.find((m) => m.id === schemaId);
}

/** Parameters of a chosen model, or of a user-defined expression ([] if it does not parse). */
export function modelParameters(
  equationId: string | null,
  customExpression: string,
): { params: FitModelOption['parameters']; error: string | null } {
  if (!equationId) return { params: [], error: null };
  if (equationId === 'custom') {
    if (!customExpression.trim()) return { params: [], error: null };
    try {
      const eq = compileCustomEquation(customExpression);
      return { params: eq.parameters.map((p) => ({ name: p.name, description: 'User-defined parameter' })), error: null };
    } catch (err) {
      return { params: [], error: err instanceof Error ? err.message : String(err) };
    }
  }
  return { params: findFitModel(equationId)?.parameters ?? [], error: null };
}

// ---------------------------------------------------------------------------
// Plain-language description of how a fit is done
// ---------------------------------------------------------------------------

export const WEIGHTING_LABELS: Record<string, string> = {
  none: 'No weighting: every point counts equally',
  '1/Y2': '1/Y²: relative distances (scatter grows with Y)',
  '1/Y': '1/Y: Poisson-like scatter',
  '1/X': '1/X',
  '1/X2': '1/X²',
  '1/SD2': '1/SD²: each X counts by its own SD (tighter replicates count more)',
};

export const ROBUST_LABELS: Record<string, string> = {
  none: 'Least squares',
  lorentzian: 'Robust (Lorentzian / ROUT)',
  huber: 'Robust (Huber)',
  tukey: 'Robust (Tukey biweight)',
};

const fmt = (v: number) => (Number.isFinite(v) ? Number(v.toPrecision(4)).toString() : String(v));

function describeConstraints(constraints: Record<string, ParameterConstraint> | undefined): string[] {
  const fixed: string[] = [];
  const bounded: string[] = [];
  const shared: string[] = [];
  const initial: string[] = [];
  for (const [name, c] of Object.entries(constraints ?? {})) {
    if (c.mode === 'fixed' && c.value !== undefined) fixed.push(`${name} = ${fmt(c.value)}`);
    if (c.mode === 'bounded' && (c.min !== undefined || c.max !== undefined)) {
      bounded.push(
        c.min !== undefined && c.max !== undefined
          ? `${fmt(c.min)} ≤ ${name} ≤ ${fmt(c.max)}`
          : c.min !== undefined
            ? `${name} ≥ ${fmt(c.min)}`
            : `${name} ≤ ${fmt(c.max!)}`,
      );
    }
    if (c.mode === 'shared') shared.push(name);
    if (c.initialGuess !== undefined && c.mode !== 'fixed') initial.push(`${name} = ${fmt(c.initialGuess)}`);
  }
  const out: string[] = [];
  if (fixed.length) out.push(`Held constant (not fitted): ${fixed.join(', ')}.`);
  if (bounded.length) out.push(`Kept within limits: ${bounded.join('; ')}.`);
  if (shared.length) out.push(`Shared by all data sets (one global fit): ${shared.join(', ')}.`);
  if (initial.length) out.push(`Your starting values: ${initial.join(', ')}; the rest come from the data.`);
  return out;
}

export interface FitExplanation {
  heading: string;
  text: string;
}

/** Explains, in order, what the fit will do (or did) with these settings. */
export function explainFit(
  spec: Partial<NonlinearRegressionSpec> & { equationId?: EquationId | null },
  table: DataTable | undefined,
): FitExplanation[] {
  const out: FitExplanation[] = [];
  const model = spec.equationId === 'custom' ? undefined : findFitModel(spec.equationId);
  if (!spec.equationId) {
    out.push({ heading: 'Model', text: 'None chosen yet. Panelwise does not pick a model for you: choose one under Model.' });
  } else if (spec.equationId === 'custom') {
    out.push({ heading: 'Model', text: `Your equation: ${spec.customExpression?.trim() || '(not written yet)'}` });
  } else if (model) {
    out.push({ heading: 'Model', text: `${model.name}: ${model.formula}` });
  }

  if (spec.equationId === 'deming') {
    out.push({
      heading: 'Fitting',
      text: `Deming regression: minimizes distances in both X and Y, with the ratio of X to Y error variance set to ${fmt(spec.demingVarianceRatio ?? 1)}. Closed-form; no iterations or starting values.`,
    });
    return out;
  }
  if (spec.equationId === 'passing_bablok') {
    out.push({
      heading: 'Fitting',
      text: 'Passing–Bablok: the slope is the shifted median of all pairwise slopes; no distribution assumed, no iterations.',
    });
    return out;
  }

  const reg = spec.regularization;
  const regTerms = Object.entries(reg?.terms ?? {});
  const penalized = reg && reg.kind !== 'none' && regTerms.length > 0;
  const robust = !penalized && spec.robustLoss && spec.robustLoss !== 'none';
  const weighting = spec.weighting ?? 'none';
  // Per-series fits: Lorentzian always runs ROUT (Q = 1% unless set); Huber / Tukey run it when a
  // Q is set. A global fit with shared parameters uses the robust loss itself.
  const sharedFit = Object.values(spec.constraints ?? {}).some((c) => c.mode === 'shared');
  const rout = robust && !sharedFit && (spec.robustLoss === 'lorentzian' || spec.routQPercent !== undefined);
  const lossText = robust && !rout
    ? `minimizes a robust ${ROBUST_LABELS[spec.robustLoss!]!.replace('Robust ', '').replace(/[()]/g, '')} loss by iteratively reweighted least squares, so points far from the curve pull on it less`
    : 'minimizes the sum of squared vertical distances between the points and the curve';
  out.push({
    heading: 'Fitting',
    text: `Nonlinear least squares by the Levenberg–Marquardt algorithm: it ${lossText}${
      weighting !== 'none' ? `, each point weighted by ${weighting.replace('2', '²')}` : ''
    }.`,
  });
  if (rout) {
    out.push({
      heading: 'Outliers',
      text: `ROUT (Q = ${fmt(spec.routQPercent ?? 1)}%): a robust ${spec.robustLoss === 'lorentzian' ? 'Lorentzian' : spec.robustLoss} fit finds points too far from the curve (false discovery rate Q), those points are removed, and the remaining points are fitted by least squares. The results (best-fit values, SE, CI, n, df) describe that final fit; removed points are listed as outliers.`,
    });
  }
  out.push({
    heading: 'Starting values',
    text: 'Estimated from your data by rules specific to the model (e.g. plateaus from the extreme Y values). The fit is then restarted from a fixed grid of other starting points and the best result kept, so it does not depend on one lucky guess.',
  });

  const constraintLines = describeConstraints(spec.constraints);
  if (model?.parameters.some((p) => p.constant !== undefined)) {
    const consts = model.parameters
      .filter((p) => p.constant !== undefined && spec.constraints?.[p.name] === undefined)
      .map((p) => `${p.name} = ${fmt(p.constant!)}`);
    if (consts.length) constraintLines.push(`Experimental constants (enter your values): ${consts.join(', ')}.`);
  }
  out.push({
    heading: 'Parameters',
    text: constraintLines.length ? constraintLines.join(' ') : 'All parameters are fitted freely (no constraints).',
  });

  if (penalized) {
    const kindText = reg!.kind === 'ridge' ? 'Ridge (L2)' : 'LASSO (L1)';
    const terms = regTerms.map(([n, t]) => `${n} → ${fmt(t.target)} (scale ${fmt(t.scale)})`).join(', ');
    const strength = reg!.autoLambda
      ? 'strength λ chosen by 5-fold cross-validation (the value that best predicts left-out points)'
      : `strength λ = ${fmt(reg!.lambda ?? 1)}`;
    out.push({
      heading: 'Penalty',
      text: `${kindText} penalty pulls ${terms}, with ${strength}. λ = 0 is the ordinary fit; λ = 1 matches a ${
        reg!.kind === 'ridge' ? 'Gaussian' : 'Laplace'
      } prior of that scale around the target.${reg!.kind === 'lasso' ? ' LASSO can set a parameter exactly to its target.' : ''}`,
    });
  }

  const level = Math.round((1 - (spec.alpha ?? 0.05)) * 100);
  out.push({
    heading: 'Uncertainty',
    text: penalized
      ? `${level}% Wald intervals from a sandwich covariance, with degrees of freedom reduced by the effective number of parameters. Approximate: penalized estimates are pulled toward their targets on purpose.`
      : spec.ciMethod === 'asymptotic' || constraintLines.some((l) => l.startsWith('Shared'))
        ? `${level}% asymptotic (Wald) intervals: estimate ± t × standard error from the covariance matrix. Always symmetric.`
        : `${level}% profile-likelihood intervals: each parameter is moved away from its best value and the others re-fitted until the fit is significantly worse. Can be asymmetric, and reports when an interval has no finite end.`,
  });

  const series = table?.kind === 'xy' ? table.series : [];
  const chosen = spec.seriesIds?.length ? series.filter((s) => spec.seriesIds!.includes(s.id)) : series;
  if (chosen.length > 1) {
    out.push({
      heading: 'Data sets',
      text: constraintLines.some((l) => l.startsWith('Shared'))
        ? `${chosen.length} data sets fitted together, sharing the parameters listed above.`
        : `${chosen.length} data sets, each fitted separately with the same model and settings.`,
    });
  }

  if (!penalized && spec.compareWith) {
    const method = spec.compareWith.method === 'aicc' ? "Akaike's criterion (AICc)" : 'the extra sum-of-squares F test';
    if (spec.compareWith.mode === 'null_equation' && spec.compareWith.nullEquationId) {
      out.push({
        heading: 'Comparison',
        text: `Also fits ${findFitModel(spec.compareWith.nullEquationId)?.name ?? spec.compareWith.nullEquationId} to the first data set and compares the two models by ${method}.`,
      });
    } else if (spec.compareWith.mode === 'shared_parameters' && spec.compareWith.sharedParams?.length) {
      out.push({
        heading: 'Comparison',
        text: `Tests whether ${spec.compareWith.sharedParams.join(', ')} differs between data sets: one shared value vs separate values, by ${method}.`,
      });
    }
  }

  out.push({
    heading: 'Stops when',
    text: 'the relative change in the parameters or in the sum of squares is below 10⁻¹², or after 1000 iterations. The results report whether each data set converged.',
  });
  return out;
}

/** Per-data-set convergence lines for a finished fit. */
export function describeConvergence(result: NonlinearRegressionResult): string[] {
  return result.fits.map((f) => {
    const status = f.converged ? 'converged' : 'did not converge';
    const reason = f.stopReason ? ` (${f.stopReason.charAt(0).toLowerCase()}${f.stopReason.slice(1)})` : '';
    const ambiguous = f.ambiguous ? '; ambiguous: some parameters are poorly determined by the data' : '';
    return `${f.seriesName}: ${status} after ${f.iterations} iteration${f.iterations === 1 ? '' : 's'}${reason}${ambiguous}.`;
  });
}
