import { useMemo, useState } from 'react';
import type {
  DataTable,
  EquationId,
  NonlinearRegressionSpec,
  ParameterConstraint,
  RobustLossMode,
  WeightingMode,
  XYTable,
} from '@sigcurve/stat-core';
import { useStudio } from '../../store/workspaceStore';
import {
  explainFit,
  FIT_MODEL_GROUPS,
  findFitModel,
  modelParameters,
  ROBUST_LABELS,
  takeFitDialogTarget,
  toSchemaEquationId,
  WEIGHTING_LABELS,
  type FitModelOption,
} from '../../store/fitModels';
import { Modal } from '../UI';

type TabId = 'model' | 'method' | 'params' | 'compare' | 'data';
type ParamMode = 'free' | 'fixed' | 'bounded' | 'shared';

interface ParamDraft {
  mode: ParamMode;
  value: string;
  min: string;
  max: string;
  initial: string;
}

interface PenaltyDraft {
  on: boolean;
  target: string;
  scale: string;
}

interface FitDraft {
  equationId: EquationId | null;
  customExpression: string;
  loss: RobustLossMode;
  weighting: WeightingMode;
  regKind: 'none' | 'ridge' | 'lasso';
  lambda: string;
  autoLambda: boolean;
  penalties: Record<string, PenaltyDraft>;
  params: Record<string, ParamDraft>;
  compareMode: 'none' | 'null_equation' | 'shared_parameters';
  compareModel: EquationId | null;
  compareParams: string[];
  compareMethod: 'extra_ss_f' | 'aicc';
  seriesIds: string[];
  ciMethod: 'profile_likelihood' | 'asymptotic';
  level: number;
  demingRatio: string;
  name: string;
}

const TABS: Array<{ id: TabId; label: string }> = [
  { id: 'model', label: 'Model' },
  { id: 'method', label: 'Method' },
  { id: 'params', label: 'Parameters' },
  { id: 'compare', label: 'Compare' },
  { id: 'data', label: 'Data & output' },
];

const num = (v: number | undefined) => (v === undefined || !Number.isFinite(v) ? '' : String(v));
const parseNum = (s: string): number | undefined => {
  if (s.trim() === '') return undefined;
  const v = Number(s);
  return Number.isFinite(v) ? v : Number.NaN;
};

/** True for model parameters the engine holds constant unless the spec frees them (temperature, concentrations). */
function heldConstantByDefault(equationId: string | null, name: string): boolean {
  if (!equationId || equationId === 'custom') return false;
  return findFitModel(equationId)?.parameters.some((p) => p.name === name && p.constant !== undefined) ?? false;
}

function defaultParam(p: FitModelOption['parameters'][number]): ParamDraft {
  return p.constant !== undefined
    ? { mode: 'fixed', value: String(p.constant), min: '', max: '', initial: '' }
    : { mode: 'free', value: '', min: '', max: '', initial: '' };
}

function draftFromSpec(spec: NonlinearRegressionSpec | undefined, table: XYTable | undefined, name: string): FitDraft {
  const seriesIds = table?.series.map((s) => s.id) ?? [];
  const equationId = spec ? toSchemaEquationId(spec.equationId) : null;
  const { params: modelParams } = modelParameters(equationId, spec?.customExpression ?? '');
  const params: Record<string, ParamDraft> = {};
  for (const p of modelParams) {
    const c = spec?.constraints?.[p.name];
    params[p.name] = c
      ? {
          mode: c.mode,
          value: num(c.value),
          min: num(c.min),
          max: num(c.max),
          initial: num(c.initialGuess),
        }
      : defaultParam(p);
  }
  const penalties: Record<string, PenaltyDraft> = {};
  for (const [n, t] of Object.entries(spec?.regularization?.terms ?? {})) {
    penalties[n] = { on: true, target: String(t.target), scale: String(t.scale) };
  }
  return {
    equationId,
    customExpression: spec?.customExpression ?? '',
    loss: spec?.robustLoss ?? (spec?.routQPercent !== undefined ? 'lorentzian' : 'none'),
    weighting: (spec?.weighting as WeightingMode | undefined) ?? 'none',
    regKind: spec?.regularization?.kind ?? 'none',
    lambda: num(spec?.regularization?.lambda) || '1',
    autoLambda: spec?.regularization?.autoLambda ?? false,
    penalties,
    params,
    compareMode: spec?.compareWith?.mode ?? 'none',
    compareModel: spec?.compareWith?.nullEquationId ? toSchemaEquationId(spec.compareWith.nullEquationId) : null,
    compareParams: spec?.compareWith?.sharedParams ?? [],
    compareMethod: spec?.compareWith?.method ?? 'extra_ss_f',
    seriesIds: spec?.seriesIds?.length ? spec.seriesIds.filter((id) => seriesIds.includes(id)) : seriesIds,
    ciMethod: spec?.ciMethod ?? 'profile_likelihood',
    level: 1 - (spec?.alpha ?? 0.05),
    demingRatio: num(spec?.demingVarianceRatio) || '1',
    name,
  };
}

/** Turns the dialog state into a saved spec, collecting what still needs fixing. */
function specFromDraft(
  d: FitDraft,
  paramNames: string[],
  allSeriesIds: string[],
): { spec: NonlinearRegressionSpec | null; errors: string[]; preview: Partial<NonlinearRegressionSpec> } {
  const errors: string[] = [];
  if (!d.equationId) errors.push('Choose a model on the Model tab.');
  if (d.equationId === 'custom' && paramNames.length === 0) errors.push('Write an equation with at least one parameter.');
  if (d.seriesIds.length === 0) errors.push('Pick at least one data set to fit.');

  const isMethodComparison = d.equationId === 'deming' || d.equationId === 'passing_bablok';
  const penaltyOn = d.regKind !== 'none' && !isMethodComparison;
  const constraints: Record<string, ParameterConstraint> = {};
  if (!isMethodComparison) {
    for (const name of paramNames) {
      const p = d.params[name];
      if (!p) continue;
      const initial = parseNum(p.initial);
      if (Number.isNaN(initial)) errors.push(`Starting value for ${name} is not a number.`);
      const initialPart = initial !== undefined && !Number.isNaN(initial) ? { initialGuess: initial } : {};
      if (p.mode === 'fixed') {
        const v = parseNum(p.value);
        if (v === undefined || Number.isNaN(v)) errors.push(`Enter the constant value for ${name}.`);
        else constraints[name] = { mode: 'fixed', value: v };
      } else if (p.mode === 'bounded') {
        const lo = parseNum(p.min);
        const hi = parseNum(p.max);
        if (Number.isNaN(lo) || Number.isNaN(hi)) errors.push(`Limits for ${name} must be numbers.`);
        else if (lo === undefined && hi === undefined) errors.push(`Enter a lower or upper limit for ${name}.`);
        else if (lo !== undefined && hi !== undefined && lo > hi) errors.push(`Lower limit for ${name} is above its upper limit.`);
        else constraints[name] = { mode: 'bounded', ...(lo !== undefined ? { min: lo } : {}), ...(hi !== undefined ? { max: hi } : {}), ...initialPart };
      } else if (p.mode === 'shared') {
        if (penaltyOn) errors.push(`${name} cannot be shared while a penalty is on.`);
        else if (d.seriesIds.length < 2) errors.push(`Sharing ${name} needs at least two data sets.`);
        else constraints[name] = { mode: 'shared', ...initialPart };
      } else if (initial !== undefined && !Number.isNaN(initial)) {
        constraints[name] = { mode: 'free', initialGuess: initial };
      } else if (heldConstantByDefault(d.equationId, name)) {
        // The model holds this one constant unless told otherwise: say explicitly that it is fitted.
        constraints[name] = { mode: 'free' };
      }
    }
  }

  let regularization: NonlinearRegressionSpec['regularization'];
  if (penaltyOn) {
    const terms: Record<string, { target: number; scale: number }> = {};
    for (const name of paramNames) {
      const t = d.penalties[name];
      if (!t?.on || d.params[name]?.mode === 'fixed') continue;
      const target = parseNum(t.target);
      const scale = parseNum(t.scale);
      if (target === undefined || Number.isNaN(target)) errors.push(`Enter a target for the penalty on ${name}.`);
      else if (scale === undefined || Number.isNaN(scale) || scale <= 0) errors.push(`The penalty scale for ${name} must be above 0.`);
      else terms[name] = { target, scale };
    }
    if (Object.keys(terms).length === 0 && !errors.some((e) => e.includes('penalty'))) {
      errors.push('Tick at least one parameter to penalize (Method tab), or set the penalty to None.');
    }
    const lambda = parseNum(d.lambda);
    if (!d.autoLambda && (lambda === undefined || Number.isNaN(lambda) || lambda < 0)) {
      errors.push('Penalty strength λ must be 0 or more.');
    }
    regularization = {
      kind: d.regKind,
      ...(d.autoLambda ? { autoLambda: true } : { lambda: lambda !== undefined && lambda >= 0 ? lambda : 1 }),
      terms,
    };
  }

  let compareWith: NonlinearRegressionSpec['compareWith'];
  if (!penaltyOn && !isMethodComparison && d.compareMode === 'null_equation') {
    if (!d.compareModel) errors.push('Choose the model to compare with (Compare tab).');
    else if (d.compareModel === d.equationId) errors.push('Compare with a different model.');
    else compareWith = { mode: 'null_equation', nullEquationId: d.compareModel, method: d.compareMethod };
  } else if (!penaltyOn && !isMethodComparison && d.compareMode === 'shared_parameters') {
    if (d.seriesIds.length < 2) errors.push('Testing a parameter between data sets needs at least two data sets.');
    else if (d.compareParams.length === 0) errors.push('Tick the parameter(s) to test (Compare tab).');
    else compareWith = { mode: 'shared_parameters', sharedParams: d.compareParams, method: d.compareMethod };
  }

  const demingRatio = parseNum(d.demingRatio);
  const preview: Partial<NonlinearRegressionSpec> = {
    kind: 'nonlinear_regression',
    ...(d.equationId ? { equationId: d.equationId } : {}),
    ...(d.equationId === 'custom' ? { customExpression: d.customExpression } : {}),
    ...(d.seriesIds.length < allSeriesIds.length ? { seriesIds: d.seriesIds } : {}),
    ...(Object.keys(constraints).length ? { constraints } : {}),
    weighting: d.weighting,
    robustLoss: penaltyOn ? 'none' : d.loss,
    ...(d.loss === 'lorentzian' && !penaltyOn ? { routQPercent: 1 } : {}),
    ciMethod: penaltyOn ? 'asymptotic' : d.ciMethod,
    alpha: Number((1 - d.level).toFixed(4)),
    ...(compareWith ? { compareWith } : {}),
    ...(regularization ? { regularization } : {}),
    ...(d.equationId === 'deming' && demingRatio !== undefined && demingRatio > 0 ? { demingVarianceRatio: demingRatio } : {}),
  };
  if (errors.length > 0 || !d.equationId) return { spec: null, errors, preview };
  return { spec: preview as NonlinearRegressionSpec, errors, preview };
}

function defaultFitName(d: FitDraft): string {
  const model = d.equationId === 'custom' ? 'User-defined equation' : (findFitModel(d.equationId)?.name ?? 'Curve fit');
  const prefix = d.regKind === 'ridge' ? 'Ridge fit' : d.regKind === 'lasso' ? 'LASSO fit' : 'Nonlinear fit';
  return `${prefix}: ${model}`;
}

export function NonlinearFitDialog({ close }: { close: () => void }) {
  const s = useStudio();
  const [target] = useState(takeFitDialogTarget);
  const editing = target.analysisId ? s.workspace.analyses.find((a) => a.id === target.analysisId) : undefined;
  const editingSpec = editing?.spec.kind === 'nonlinear_regression' ? editing.spec : undefined;

  const xyTables = useMemo(
    () =>
      [
        ...s.workspace.tables.map((t) => ({ id: t.id, label: t.name })),
        ...s.workspace.transforms.map((t) => ({ id: t.id, label: `Transform: ${t.name}` })),
      ].filter((o) => (s.resolvedTables[o.id] ?? s.workspace.tables.find((t) => t.id === o.id))?.kind === 'xy'),
    [s.workspace.tables, s.workspace.transforms, s.resolvedTables],
  );
  const initialSource =
    editing?.sourceId ??
    (target.sourceId && xyTables.some((t) => t.id === target.sourceId) ? target.sourceId : undefined) ??
    (s.activeTable?.kind === 'xy' ? s.activeTable.id : undefined) ??
    (s.activePlot && xyTables.some((t) => t.id === s.activePlot!.sourceId) ? s.activePlot.sourceId : undefined) ??
    xyTables[0]?.id ??
    '';
  const [sourceId, setSourceId] = useState(initialSource);
  const tableOf = (id: string): XYTable | undefined => {
    const t: DataTable | undefined = s.resolvedTables[id] ?? s.workspace.tables.find((x) => x.id === id);
    return t?.kind === 'xy' ? t : undefined;
  };
  const table = tableOf(sourceId);

  const [draft, setDraft] = useState<FitDraft>(() => draftFromSpec(editingSpec, tableOf(initialSource), editing?.name ?? ''));
  const [nameTouched, setNameTouched] = useState(Boolean(editing));
  const [tab, setTab] = useState<TabId>('model');
  const [search, setSearch] = useState('');

  const patch = (p: Partial<FitDraft>) => setDraft((d) => ({ ...d, ...p }));
  const { params: modelParams, error: customError } = modelParameters(draft.equationId, draft.customExpression);
  const paramNames = modelParams.map((p) => p.name);
  const allSeriesIds = table?.series.map((x) => x.id) ?? [];
  const { spec, errors, preview } = specFromDraft(draft, paramNames, allSeriesIds);
  const explanation = explainFit(preview, table);
  const isMethodComparison = draft.equationId === 'deming' || draft.equationId === 'passing_bablok';
  const penaltyOn = draft.regKind !== 'none' && !isMethodComparison;
  const multiSeries = draft.seriesIds.length >= 2;
  const name = nameTouched ? draft.name : defaultFitName(draft);
  const hasReplicates =
    table !== undefined &&
    (table.subcolumnFormat !== 'replicates' || table.series.some((x) => x.subcolumns.length > 1));

  const chooseModel = (id: EquationId) => {
    setDraft((d) => {
      const { params } = modelParameters(id, d.customExpression);
      const next: Record<string, ParamDraft> = {};
      for (const p of params) next[p.name] = d.params[p.name] ?? defaultParam(p);
      return { ...d, equationId: id, params: next };
    });
  };

  const setParam = (pname: string, p: Partial<ParamDraft>) =>
    setDraft((d) => ({
      ...d,
      params: { ...d.params, [pname]: { ...(d.params[pname] ?? defaultParam({ name: pname, description: '' })), ...p } },
    }));
  const setPenalty = (pname: string, p: Partial<PenaltyDraft>) =>
    setDraft((d) => ({
      ...d,
      penalties: { ...d.penalties, [pname]: { ...(d.penalties[pname] ?? { on: false, target: '0', scale: '1' }), ...p } },
    }));

  const changeSource = (id: string) => {
    setSourceId(id);
    patch({ seriesIds: tableOf(id)?.series.map((x) => x.id) ?? [] });
  };

  const run = () => {
    if (!spec || !sourceId) return;
    if (editing) {
      s.updateAnalysis(editing.id, (a) => ({ ...a, name, sourceId, spec }), `Changed curve fit "${name}"`);
      s.notify(`Updated "${name}"`);
    } else {
      const node = s.addAnalysis(sourceId, name, spec);
      // Draw the new curve on graphs of this table that list their curves explicitly.
      for (const p of s.workspace.plots) {
        if (p.sourceId === sourceId && p.kind === 'xy' && !p.ownAnalyses && p.analysisIds.length > 0 && !p.analysisIds.includes(node.id)) {
          s.updatePlot(p.id, (pl) => ({ ...pl, analysisIds: [...pl.analysisIds, node.id] }));
        }
      }
    }
    close();
  };

  const q = search.trim().toLowerCase();
  const groups = FIT_MODEL_GROUPS.map((g) => ({
    ...g,
    models: q
      ? g.models.filter((m) =>
          `${m.name} ${m.formula} ${g.label} ${m.parameters.map((p) => p.name).join(' ')} ${(m.keywords ?? []).join(' ')}`
            .toLowerCase()
            .includes(q),
        )
      : g.models,
  })).filter((g) => g.models.length > 0);
  const selectedModel = draft.equationId && draft.equationId !== 'custom' ? findFitModel(draft.equationId) : undefined;

  const tabProblems = (id: TabId) => {
    const map: Record<TabId, RegExp> = {
      model: /model on the Model|equation/i,
      method: /penal|λ/i,
      params: /constant value|Limits|limit|Starting value|shared|Sharing/i,
      compare: /Compare|compare|test/i,
      data: /data set to fit/i,
    };
    return errors.some((e) => map[id].test(e));
  };

  return (
    <Modal
      id="nonlinear-fit-dialog"
      title={editing ? 'Edit nonlinear regression' : 'Nonlinear regression (curve fit)'}
      wide
      close={close}
      footer={
        <>
          <span className="sc-nlf-foot-msg" data-testid="nlf-problem">
            {errors[0] ?? ''}
          </span>
          <button type="button" className="sc-btn" onClick={close}>
            Cancel
          </button>
          <button
            type="button"
            className="sc-btn sc-btn-primary"
            data-testid="nlf-run"
            disabled={!spec || !sourceId}
            title={errors[0] ?? (editing ? 'Re-fit with these settings' : 'Fit the model')}
            onClick={run}
          >
            {editing ? 'Update fit' : 'Fit'}
          </button>
        </>
      }
    >
      {xyTables.length === 0 ? (
        <p className="sc-nlf-empty">Curve fitting needs an XY data table. Create one with Insert ▸ New Data Table (not in a figure)… and choose XY.</p>
      ) : (
        <>
          <div className="sc-nlf-top">
            <label className="sc-nlf-inline">
              <span>Data</span>
              <select
                className="sc-select"
                value={sourceId}
                data-testid="nlf-source"
                onChange={(e) => changeSource(e.target.value)}
              >
                {xyTables.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.label}
                  </option>
                ))}
              </select>
            </label>
            <div className="sc-nlf-tabs" role="tablist" aria-label="Fit settings">
              {TABS.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  role="tab"
                  aria-selected={tab === t.id}
                  className={`sc-nlf-tab ${tab === t.id ? 'active' : ''} ${tabProblems(t.id) ? 'needs' : ''}`}
                  data-testid={`nlf-tab-${t.id}`}
                  onClick={() => setTab(t.id)}
                >
                  {t.label}
                </button>
              ))}
            </div>
          </div>

          <div className="sc-nlf-body">
            <div className="sc-nlf-main">
              {tab === 'model' && (
                <div className="sc-nlf-models">
                  <div className="sc-nlf-model-list">
                    <input
                      className="sc-input sc-nlf-search"
                      placeholder="Search models (e.g. decay, Hill, Boltzmann, FRAP, patch clamp)"
                      value={search}
                      data-testid="nlf-search"
                      onChange={(e) => setSearch(e.target.value)}
                    />
                    <div className="sc-nlf-model-scroll" role="listbox" aria-label="Models">
                      <button
                        type="button"
                        role="option"
                        aria-selected={draft.equationId === 'custom'}
                        className={`sc-nlf-model ${draft.equationId === 'custom' ? 'active' : ''}`}
                        data-testid="nlf-model-custom"
                        onClick={() => chooseModel('custom')}
                      >
                        <span className="sc-nlf-model-name">✎ Write your own equation</span>
                      </button>
                      {groups.map((g) => (
                        <div key={g.key} className="sc-nlf-group">
                          <div className="sc-nlf-group-label">{g.label}</div>
                          {g.models.map((m) => (
                            <button
                              key={m.listKey ?? m.id}
                              type="button"
                              role="option"
                              aria-selected={draft.equationId === m.id}
                              className={`sc-nlf-model ${draft.equationId === m.id ? 'active' : ''}`}
                              data-testid={`nlf-model-${m.listKey ?? m.id}`}
                              title={m.formula}
                              onClick={() => chooseModel(m.id)}
                            >
                              <span className="sc-nlf-model-name">{m.name}</span>
                            </button>
                          ))}
                        </div>
                      ))}
                      {groups.length === 0 && <p className="sc-nlf-muted">No model matches “{search}”.</p>}
                    </div>
                  </div>
                  <div className="sc-nlf-model-detail" data-testid="nlf-model-detail">
                    {!draft.equationId && (
                      <p className="sc-nlf-muted">
                        Pick the model that describes your experiment. Panelwise does not choose one for you, and every
                        model is fitted the same way (see “How this fit works”).
                      </p>
                    )}
                    {draft.equationId === 'custom' && (
                      <>
                        <h4>User-defined equation</h4>
                        <p className="sc-nlf-muted">
                          Write Y as a function of X. Any other name becomes a parameter to fit. Functions: exp, ln
                          (natural log), log or log10 (base-10 log, as in Prism and Excel), sqrt, abs, pow, min, max, sin, cos.
                        </p>
                        <textarea
                          className="sc-input sc-mono sc-nlf-expr"
                          rows={3}
                          placeholder="Y = Plateau * (1 - exp(-K * X))"
                          value={draft.customExpression}
                          data-testid="nlf-custom-expr"
                          onChange={(e) => {
                            const expr = e.target.value;
                            setDraft((d) => {
                              const { params } = modelParameters('custom', expr);
                              const next: Record<string, ParamDraft> = {};
                              for (const p of params) next[p.name] = d.params[p.name] ?? defaultParam(p);
                              return { ...d, customExpression: expr, params: next };
                            });
                          }}
                        />
                        {customError && <p className="sc-nlf-error">{customError}</p>}
                        {modelParams.length > 0 && (
                          <p className="sc-nlf-muted">Parameters found: {paramNames.join(', ')}</p>
                        )}
                      </>
                    )}
                    {selectedModel && (
                      <>
                        <h4>{selectedModel.name}</h4>
                        <code className="sc-nlf-formula">{selectedModel.formula}</code>
                        <table className="sc-nlf-table">
                          <tbody>
                            {selectedModel.parameters.map((p) => (
                              <tr key={p.name}>
                                <td className="sc-mono">{p.name}</td>
                                <td>
                                  {p.description}
                                  {p.constant !== undefined && (
                                    <span className="sc-nlf-flag">constant you supply (Parameters tab)</span>
                                  )}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                        {isMethodComparison && (
                          <p className="sc-nlf-muted">
                            Method-comparison regressions have a closed form: weighting, constraints, penalties and
                            starting values do not apply.
                          </p>
                        )}
                      </>
                    )}
                  </div>
                </div>
              )}

              {tab === 'method' && (
                <div className="sc-nlf-sections">
                  {isMethodComparison ? (
                    draft.equationId === 'deming' ? (
                      <section>
                        <h4>Error ratio</h4>
                        <label className="sc-nlf-inline">
                          <span>Variance of X errors ÷ variance of Y errors</span>
                          <input
                            className="sc-input"
                            value={draft.demingRatio}
                            onChange={(e) => patch({ demingRatio: e.target.value })}
                            style={{ width: 90 }}
                          />
                        </label>
                      </section>
                    ) : (
                      <p className="sc-nlf-muted">Passing–Bablok has no method options.</p>
                    )
                  ) : (
                    <>
                      <section>
                        <h4>How distance from the curve is scored</h4>
                        <div className="sc-nlf-radios" role="radiogroup" aria-label="Fitting method">
                          {(['none', 'lorentzian', 'huber', 'tukey'] as RobustLossMode[]).map((m) => (
                            <label key={m} className={penaltyOn && m !== 'none' ? 'disabled' : ''}>
                              <input
                                type="radio"
                                name="nlf-loss"
                                checked={(penaltyOn ? 'none' : draft.loss) === m}
                                disabled={penaltyOn && m !== 'none'}
                                data-testid={`nlf-loss-${m}`}
                                onChange={() => patch({ loss: m })}
                              />
                              <span>
                                {ROBUST_LABELS[m]}
                                <small>
                                  {m === 'none'
                                    ? 'Sum of squared distances. Standard; assumes Gaussian scatter.'
                                    : m === 'lorentzian'
                                      ? 'Finds outliers by ROUT (Q = 1%), removes them, and fits the remaining points by least squares.'
                                      : m === 'huber'
                                        ? 'Squares small distances, grows linearly for large ones.'
                                        : 'Ignores points that are very far from the curve.'}
                                </small>
                              </span>
                            </label>
                          ))}
                        </div>
                        {penaltyOn && <p className="sc-nlf-note">Robust fitting is off while a penalty is on.</p>}
                      </section>

                      <section>
                        <h4>Weighting</h4>
                        <select
                          className="sc-select"
                          value={draft.weighting}
                          data-testid="nlf-weighting"
                          onChange={(e) => patch({ weighting: e.target.value as WeightingMode })}
                        >
                          {(['none', '1/Y2', '1/Y', '1/X', '1/X2', '1/SD2'] as WeightingMode[]).map((w) => (
                            <option key={w} value={w} disabled={w === '1/SD2' && !hasReplicates}>
                              {WEIGHTING_LABELS[w]}
                              {w === '1/SD2' && !hasReplicates ? ' (needs replicates)' : ''}
                            </option>
                          ))}
                        </select>
                      </section>

                      <section>
                        <h4>Regularization</h4>
                        <div className="sc-nlf-seg" role="radiogroup" aria-label="Penalty">
                          {(
                            [
                              ['none', 'None'],
                              ['ridge', 'Ridge (L2)'],
                              ['lasso', 'LASSO (L1)'],
                            ] as const
                          ).map(([k, label]) => (
                            <button
                              key={k}
                              type="button"
                              role="radio"
                              aria-checked={draft.regKind === k}
                              className={draft.regKind === k ? 'active' : ''}
                              data-testid={`nlf-reg-${k}`}
                              onClick={() => patch({ regKind: k })}
                            >
                              {label}
                            </button>
                          ))}
                        </div>
                        <p className="sc-nlf-muted">
                          {draft.regKind === 'none'
                            ? 'A penalty pulls chosen parameters toward a target value. Use it when the data cannot pin a parameter down (e.g. no top plateau), instead of fixing it outright.'
                            : draft.regKind === 'ridge'
                              ? 'Ridge adds λ·σ²·((parameter − target) / scale)² to the sum of squares: a smooth pull toward the target, never all the way.'
                              : 'LASSO adds 2·λ·σ²·|parameter − target| / scale: it can put a parameter exactly on its target when the data do not need it.'}
                        </p>
                        {penaltyOn && (
                          <>
                            <div className="sc-nlf-row">
                              <label className="sc-nlf-inline">
                                <span>Strength λ</span>
                                <input
                                  className="sc-input"
                                  value={draft.lambda}
                                  disabled={draft.autoLambda}
                                  data-testid="nlf-lambda"
                                  onChange={(e) => patch({ lambda: e.target.value })}
                                  style={{ width: 80 }}
                                />
                              </label>
                              <label className="sc-nlf-check">
                                <input
                                  type="checkbox"
                                  checked={draft.autoLambda}
                                  data-testid="nlf-auto-lambda"
                                  onChange={(e) => patch({ autoLambda: e.target.checked })}
                                />
                                <span>Choose λ by 5-fold cross-validation</span>
                              </label>
                            </div>
                            <p className="sc-nlf-muted">
                              λ = 0 is the ordinary fit; λ = 1 is like a prior of width “scale” around the target;
                              larger λ pulls harder. σ is the residual SD of the ordinary fit, so λ has no units.
                            </p>
                            <table className="sc-nlf-table">
                              <thead>
                                <tr>
                                  <th>Penalize</th>
                                  <th>Target</th>
                                  <th>Scale</th>
                                </tr>
                              </thead>
                              <tbody>
                                {modelParams
                                  .filter((p) => draft.params[p.name]?.mode !== 'fixed')
                                  .map((p) => {
                                    const t = draft.penalties[p.name] ?? { on: false, target: '0', scale: '1' };
                                    return (
                                      <tr key={p.name}>
                                        <td>
                                          <label className="sc-nlf-check">
                                            <input
                                              type="checkbox"
                                              checked={t.on}
                                              data-testid={`nlf-pen-${p.name}`}
                                              onChange={(e) => setPenalty(p.name, { on: e.target.checked })}
                                            />
                                            <span className="sc-mono">{p.name}</span>
                                          </label>
                                        </td>
                                        <td>
                                          <input
                                            className="sc-input"
                                            value={t.target}
                                            disabled={!t.on}
                                            aria-label={`${p.name} target`}
                                            onChange={(e) => setPenalty(p.name, { target: e.target.value })}
                                          />
                                        </td>
                                        <td>
                                          <input
                                            className="sc-input"
                                            value={t.scale}
                                            disabled={!t.on}
                                            aria-label={`${p.name} scale`}
                                            onChange={(e) => setPenalty(p.name, { scale: e.target.value })}
                                          />
                                        </td>
                                      </tr>
                                    );
                                  })}
                              </tbody>
                            </table>
                            {modelParams.length === 0 && <p className="sc-nlf-muted">Choose a model first.</p>}
                          </>
                        )}
                      </section>
                    </>
                  )}
                </div>
              )}

              {tab === 'params' && (
                <div className="sc-nlf-sections">
                  {modelParams.length === 0 ? (
                    <p className="sc-nlf-muted">Choose a model first.</p>
                  ) : isMethodComparison ? (
                    <p className="sc-nlf-muted">This regression has no parameter options.</p>
                  ) : (
                    <>
                      <p className="sc-nlf-muted">
                        Each parameter can be fitted freely, held constant, kept within limits, or (with several data
                        sets) shared by all of them. Starting values are optional: leave them blank to estimate them
                        from the data.
                      </p>
                      <table className="sc-nlf-table sc-nlf-params">
                        <thead>
                          <tr>
                            <th>Parameter</th>
                            <th>Constraint</th>
                            <th>Value / limits</th>
                            <th>Starting value</th>
                          </tr>
                        </thead>
                        <tbody>
                          {modelParams.map((p) => {
                            const pd = draft.params[p.name] ?? defaultParam(p);
                            return (
                              <tr key={p.name} data-testid={`nlf-param-${p.name}`}>
                                <td>
                                  <span className="sc-mono">{p.name}</span>
                                  <small>{p.description}</small>
                                  {p.constant !== undefined && <span className="sc-nlf-flag">experimental constant</span>}
                                </td>
                                <td>
                                  <select
                                    className="sc-select"
                                    value={pd.mode}
                                    aria-label={`${p.name} constraint`}
                                    onChange={(e) => setParam(p.name, { mode: e.target.value as ParamMode })}
                                  >
                                    <option value="free">Fit freely</option>
                                    <option value="fixed">Constant (don’t fit)</option>
                                    <option value="bounded">Fit within limits</option>
                                    <option value="shared" disabled={!multiSeries || penaltyOn}>
                                      Shared by all data sets
                                    </option>
                                  </select>
                                </td>
                                <td>
                                  {pd.mode === 'fixed' ? (
                                    <input
                                      className="sc-input"
                                      value={pd.value}
                                      aria-label={`${p.name} value`}
                                      placeholder="Value"
                                      onChange={(e) => setParam(p.name, { value: e.target.value })}
                                    />
                                  ) : pd.mode === 'bounded' ? (
                                    <span className="sc-nlf-pair">
                                      <input
                                        className="sc-input"
                                        value={pd.min}
                                        placeholder="Min"
                                        aria-label={`${p.name} lower limit`}
                                        onChange={(e) => setParam(p.name, { min: e.target.value })}
                                      />
                                      <input
                                        className="sc-input"
                                        value={pd.max}
                                        placeholder="Max"
                                        aria-label={`${p.name} upper limit`}
                                        onChange={(e) => setParam(p.name, { max: e.target.value })}
                                      />
                                    </span>
                                  ) : (
                                    <span className="sc-nlf-muted">—</span>
                                  )}
                                </td>
                                <td>
                                  {pd.mode === 'fixed' ? (
                                    <span className="sc-nlf-muted">—</span>
                                  ) : (
                                    <input
                                      className="sc-input"
                                      value={pd.initial}
                                      placeholder="Auto (from data)"
                                      aria-label={`${p.name} starting value`}
                                      onChange={(e) => setParam(p.name, { initial: e.target.value })}
                                    />
                                  )}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </>
                  )}
                </div>
              )}

              {tab === 'compare' && (
                <div className="sc-nlf-sections">
                  {penaltyOn || isMethodComparison ? (
                    <p className="sc-nlf-muted">
                      {penaltyOn
                        ? 'Model comparison assumes ordinary least squares, so it is off while a penalty is on.'
                        : 'Comparison is not available for method-comparison regressions.'}
                    </p>
                  ) : (
                    <>
                      <div className="sc-nlf-radios" role="radiogroup" aria-label="Comparison">
                        <label>
                          <input
                            type="radio"
                            name="nlf-cmp"
                            checked={draft.compareMode === 'none'}
                            onChange={() => patch({ compareMode: 'none' })}
                          />
                          <span>No comparison</span>
                        </label>
                        <label>
                          <input
                            type="radio"
                            name="nlf-cmp"
                            checked={draft.compareMode === 'null_equation'}
                            data-testid="nlf-cmp-model"
                            onChange={() => patch({ compareMode: 'null_equation' })}
                          />
                          <span>
                            Is another model better?
                            <small>Fits a second model to the first data set and asks which the data support.</small>
                          </span>
                        </label>
                        <label className={multiSeries ? '' : 'disabled'}>
                          <input
                            type="radio"
                            name="nlf-cmp"
                            disabled={!multiSeries}
                            checked={draft.compareMode === 'shared_parameters'}
                            onChange={() => patch({ compareMode: 'shared_parameters' })}
                          />
                          <span>
                            Does a parameter differ between data sets?
                            <small>
                              {multiSeries
                                ? 'Compares one shared value against separate values per data set.'
                                : 'Needs at least two data sets.'}
                            </small>
                          </span>
                        </label>
                      </div>
                      {draft.compareMode === 'null_equation' && (
                        <label className="sc-nlf-inline">
                          <span>Other model</span>
                          <select
                            className="sc-select"
                            value={draft.compareModel ?? ''}
                            onChange={(e) => patch({ compareModel: (e.target.value || null) as EquationId | null })}
                          >
                            <option value="">Choose…</option>
                            {FIT_MODEL_GROUPS.filter((g) => g.key !== 'method_comparison').map((g) => (
                              <optgroup key={g.key} label={g.label}>
                                {g.models.map((m) => (
                                  <option key={m.listKey ?? m.id} value={m.id} disabled={m.id === draft.equationId}>
                                    {m.name}
                                  </option>
                                ))}
                              </optgroup>
                            ))}
                          </select>
                        </label>
                      )}
                      {draft.compareMode === 'shared_parameters' && (
                        <div className="sc-nlf-checks">
                          {paramNames.map((pn) => (
                            <label key={pn} className="sc-nlf-check">
                              <input
                                type="checkbox"
                                checked={draft.compareParams.includes(pn)}
                                onChange={(e) =>
                                  patch({
                                    compareParams: e.target.checked
                                      ? [...draft.compareParams, pn]
                                      : draft.compareParams.filter((x) => x !== pn),
                                  })
                                }
                              />
                              <span className="sc-mono">{pn}</span>
                            </label>
                          ))}
                        </div>
                      )}
                      {draft.compareMode !== 'none' && (
                        <label className="sc-nlf-inline">
                          <span>Decide by</span>
                          <select
                            className="sc-select"
                            value={draft.compareMethod}
                            onChange={(e) => patch({ compareMethod: e.target.value as FitDraft['compareMethod'] })}
                          >
                            <option value="extra_ss_f">Extra sum-of-squares F test (nested models)</option>
                            <option value="aicc">Akaike’s criterion, AICc (any two models)</option>
                          </select>
                        </label>
                      )}
                    </>
                  )}
                </div>
              )}

              {tab === 'data' && (
                <div className="sc-nlf-sections">
                  <section>
                    <h4>Data sets to fit</h4>
                    <div className="sc-nlf-checks">
                      {table?.series.map((x) => (
                        <label key={x.id} className="sc-nlf-check">
                          <input
                            type="checkbox"
                            checked={draft.seriesIds.includes(x.id)}
                            data-testid={`nlf-series-${x.id}`}
                            onChange={(e) =>
                              patch({
                                seriesIds: e.target.checked
                                  ? allSeriesIds.filter((id) => id === x.id || draft.seriesIds.includes(id))
                                  : draft.seriesIds.filter((id) => id !== x.id),
                              })
                            }
                          />
                          <span>{x.name || x.id}</span>
                        </label>
                      ))}
                    </div>
                  </section>
                  {!isMethodComparison && (
                    <section>
                      <h4>Confidence intervals</h4>
                      <div className="sc-nlf-radios" role="radiogroup" aria-label="Confidence interval method">
                        {(
                          [
                            ['profile_likelihood', 'Profile likelihood', 'Re-fits along each parameter; can be asymmetric. Recommended.'],
                            ['asymptotic', 'Asymptotic (Wald)', 'Estimate ± t × SE from the covariance matrix; symmetric and fast.'],
                          ] as const
                        ).map(([k, label, hint]) => (
                          <label key={k} className={penaltyOn && k === 'profile_likelihood' ? 'disabled' : ''}>
                            <input
                              type="radio"
                              name="nlf-ci"
                              disabled={penaltyOn && k === 'profile_likelihood'}
                              checked={(penaltyOn ? 'asymptotic' : draft.ciMethod) === k}
                              onChange={() => patch({ ciMethod: k })}
                            />
                            <span>
                              {label}
                              <small>{hint}</small>
                            </span>
                          </label>
                        ))}
                      </div>
                      <label className="sc-nlf-inline">
                        <span>Level</span>
                        <select
                          className="sc-select"
                          value={String(draft.level)}
                          onChange={(e) => patch({ level: Number(e.target.value) })}
                        >
                          <option value="0.9">90%</option>
                          <option value="0.95">95%</option>
                          <option value="0.99">99%</option>
                        </select>
                      </label>
                    </section>
                  )}
                  <section>
                    <h4>Name</h4>
                    <input
                      className="sc-input"
                      value={name}
                      data-testid="nlf-name"
                      onChange={(e) => {
                        setNameTouched(true);
                        patch({ name: e.target.value });
                      }}
                    />
                  </section>
                </div>
              )}
            </div>

            <aside className="sc-nlf-explain" data-testid="nlf-explain" aria-label="How this fit works">
              <h4>How this fit works</h4>
              <dl>
                {explanation.map((e) => (
                  <div key={e.heading}>
                    <dt>{e.heading}</dt>
                    <dd>{e.text}</dd>
                  </div>
                ))}
              </dl>
            </aside>
          </div>
        </>
      )}
    </Modal>
  );
}
