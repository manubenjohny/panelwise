import { describe, expect, it } from 'vitest';
import {
  evaluateWorkspace,
  getEquation,
  listEquations,
  type EquationDefinition,
  type NonlinearRegressionResult,
} from '@sigcurve/stat-core';
import {
  EquationIdSchema,
  createDefaultPlotSpec,
  createEmptyWorkspace,
  type EquationId,
  type NonlinearRegressionSpec,
  type SigCurveWorkspace,
  type XYTable,
} from '@sigcurve/stat-core/schema';
import {
  MODEL_EXPRESSIONS,
  chooseNonlinearRoute,
  evaluateModelEntry,
  parseModelExpression,
  renderCatalogExpression,
  sanitizeParameterIdentifier,
} from '../src/export/eject-models.js';
import { ejectToPythonScript } from '../src/export/eject-python.js';
import { ejectToRScript } from '../src/export/eject-r.js';

/** Equation ids the exporters handle without the model table (not nonlinear models, or custom). */
const NON_CATALOG_IDS = new Set(['deming', 'passing_bablok', 'custom']);

/** Deterministic pseudo-random numbers in [0, 1). */
function lcg(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function randomParams(eq: EquationDefinition, rnd: () => number, useDefaults: boolean): number[] {
  return eq.parameters.map((p) => {
    if (p.isConstantByDefault && p.defaultFixedValue !== undefined && useDefaults) return p.defaultFixedValue;
    const lo = p.defaultMin;
    const hi = p.defaultMax;
    if (lo !== undefined && hi !== undefined && lo > 0 && hi / lo > 100) {
      // Ranges spanning orders of magnitude (e.g. the 5PL asymmetry S) are sampled log-uniformly.
      return Math.exp(Math.log(lo) + (Math.log(hi) - Math.log(lo)) * (0.05 + 0.9 * rnd()));
    }
    if (lo !== undefined && hi !== undefined) return lo + (hi - lo) * (0.05 + 0.9 * rnd());
    if (hi !== undefined && lo === undefined) return hi - Math.exp(3 * rnd() - 1.5);
    if ((lo !== undefined && lo >= 0) || p.positive) return Math.max(lo ?? 0, 0) + Math.exp(3 * rnd() - 1.5);
    return 4 * rnd() - 2;
  });
}

const X_GRID = [-80, -30, -10, -3, -1, -0.5, -1e-3, 0, 1e-3, 0.2, 0.5, 1, 2, 3.3, 7, 15, 40];

describe('Nonlinear model expression table', () => {
  it('has an expression for every built-in model and every equation id', () => {
    const catalogIds = listEquations().map((e) => e.id);
    expect(catalogIds.length).toBeGreaterThanOrEqual(70);
    const missing = catalogIds.filter((id) => !Object.prototype.hasOwnProperty.call(MODEL_EXPRESSIONS, id));
    expect(missing, `models without an R/Python expression: ${missing.join(', ')}`).toEqual([]);

    const unresolved: string[] = [];
    for (const id of EquationIdSchema.options) {
      if (NON_CATALOG_IDS.has(id)) continue;
      const eq = getEquation(id);
      if (!eq || !Object.prototype.hasOwnProperty.call(MODEL_EXPRESSIONS, eq.id)) unresolved.push(id);
    }
    expect(unresolved, `equation ids without an expression: ${unresolved.join(', ')}`).toEqual([]);

    const stale = Object.keys(MODEL_EXPRESSIONS).filter((id) => !catalogIds.includes(id));
    expect(stale, `table entries for models that no longer exist: ${stale.join(', ')}`).toEqual([]);
  });

  it('uses only the model parameters, x and intermediate names that cannot collide with them', () => {
    for (const eq of listEquations()) {
      const entry = MODEL_EXPRESSIONS[eq.id]!;
      const paramNames = new Set(eq.parameters.map((p) => p.name));
      for (const [name, src] of entry.lets ?? []) {
        expect(name.endsWith('_'), `${eq.id}: intermediate "${name}" must end in "_"`).toBe(true);
        expect(paramNames.has(name), `${eq.id}: intermediate "${name}" collides with a parameter`).toBe(false);
        expect(() => parseModelExpression(src)).not.toThrow();
      }
      // Rendering resolves every identifier and throws on an unknown one.
      expect(() => renderCatalogExpression(eq.id, 'r')).not.toThrow();
      expect(() => renderCatalogExpression(eq.id, 'python')).not.toThrow();
      for (const p of eq.parameters) {
        expect(sanitizeParameterIdentifier(p.name), `${eq.id}: parameter ${p.name} needs renaming`).toBe(p.name);
      }
    }
  });

  it('matches the app model evaluate() for every built-in model', () => {
    for (const eq of listEquations()) {
      const rnd = lcg(0x5eed + eq.id.length * 7919);
      let compared = 0;
      for (let set = 0; set < 12; set++) {
        const pv = randomParams(eq, rnd, set % 2 === 0);
        const named = Object.fromEntries(eq.parameters.map((p, j) => [p.name, pv[j]!]));
        const appVals = X_GRID.map((x) => eq.evaluate(x, pv));
        const scale = Math.max(1e-300, ...appVals.filter(Number.isFinite).map(Math.abs));
        X_GRID.forEach((x, i) => {
          const app = appVals[i]!;
          if (!Number.isFinite(app)) return;
          const ours = evaluateModelEntry(eq.id, x, named);
          const tol = 1e-9 * Math.abs(app) + 1e-12 * scale;
          expect(
            Number.isFinite(ours) && Math.abs(ours - app) <= tol,
            `${eq.id} at x=${x}, params=${JSON.stringify(named)}: table=${ours}, app=${app}`,
          ).toBe(true);
          compared++;
        });
      }
      expect(compared, `${eq.id}: too few finite comparisons`).toBeGreaterThan(40);
    }
  });

  it('is undefined (NaN) exactly where the app model is, including for out-of-range parameters', () => {
    for (const eq of listEquations()) {
      const rnd = lcg(0xabc + eq.id.length * 31);
      for (let set = 0; set < 40; set++) {
        // Every fourth set flips the sign of every fitted parameter, to reach invalid regions.
        const pv = randomParams(eq, rnd, set % 2 === 0).map((v, j) =>
          set % 4 === 1 && !eq.parameters[j]!.isConstantByDefault ? -v : v,
        );
        const named = Object.fromEntries(eq.parameters.map((p, j) => [p.name, pv[j]!]));
        const appVals = X_GRID.map((x) => eq.evaluate(x, pv));
        const scale = Math.max(1e-300, ...appVals.filter(Number.isFinite).map(Math.abs));
        X_GRID.forEach((x, i) => {
          const app = appVals[i]!;
          const ours = evaluateModelEntry(eq.id, x, named);
          const ok = Number.isFinite(app)
            ? Number.isFinite(ours) && Math.abs(ours - app) <= 1e-9 * Math.abs(app) + 1e-12 * scale
            : !Number.isFinite(ours);
          expect(ok, `${eq.id} at x=${x}, params=${JSON.stringify(named)}: table=${ours}, app=${app}`).toBe(true);
        });
      }
    }
  });

  it('keeps the double-exponential synapse finite when rise and decay time constants are equal', () => {
    const eq = getEquation('synaptic_double_exponential')!;
    for (const tau of [0.5, 2, 3.7]) {
      const pv = [2.5, tau, tau, 0.3, -1];
      const named = Object.fromEntries(eq.parameters.map((p, j) => [p.name, pv[j]!]));
      for (const x of [0, 0.3, 0.31, 1, 4, 9]) {
        const app = eq.evaluate(x, pv);
        const ours = evaluateModelEntry(eq.id, x, named);
        expect(Math.abs(ours - app)).toBeLessThanOrEqual(1e-9 * Math.max(1, Math.abs(app)));
      }
    }
  });
});

// ============================================================================
// Generated R and Python scripts
// ============================================================================

const X_POINTS = [0.1, 0.3, 1, 3, 10, 30];

function xyWorkspace(spec: Omit<NonlinearRegressionSpec, 'kind'>, format: XYTable['subcolumnFormat'] = 'replicates'): SigCurveWorkspace {
  const ys = (k: number): number[] => X_POINTS.map((x, i) => 10 + k * 20 * (1 - Math.exp(-0.4 * x)) + (i % 2 ? 0.3 : -0.3));
  const table: XYTable = {
    id: 'tbl',
    name: 'Model export',
    kind: 'xy',
    xTitle: 'X',
    xFormat: 'numbers',
    xValues: X_POINTS,
    yTitle: 'Y',
    subcolumnFormat: format,
    subcolumnCount: format === 'replicates' ? 2 : 3,
    series:
      format === 'replicates'
        ? [
            { id: 's1', name: 'Control', subcolumns: [ys(1), ys(1).map((v) => v + 0.2)] },
            { id: 's2', name: 'Treated', subcolumns: [ys(0.6), ys(0.6).map((v) => v - 0.2)] },
          ]
        : [
            { id: 's1', name: 'Control', subcolumns: [ys(1), X_POINTS.map(() => 0.5), X_POINTS.map(() => 4)] },
            { id: 's2', name: 'Treated', subcolumns: [ys(0.6), X_POINTS.map(() => 0.7), X_POINTS.map(() => 3)] },
          ],
    exclusions: [],
  } as unknown as XYTable;
  const ws = createEmptyWorkspace({ id: 'ws-models', name: 'Model export', now: '2026-01-01T00:00:00.000Z' });
  ws.tables.push(table);
  ws.analyses.push({
    id: 'an',
    name: 'Fit',
    sourceId: 'tbl',
    enabled: true,
    spec: { kind: 'nonlinear_regression', ...spec } as NonlinearRegressionSpec,
  });
  ws.plots.push(createDefaultPlotSpec({ id: 'plot', name: 'Fit', sourceId: 'tbl', kind: 'xy', analysisIds: ['an'] }));
  return ws;
}

/** With its results, as in the app: the two scripts then read one fit. */
const evaluated = (ws: SigCurveWorkspace): SigCurveWorkspace => ({ ...ws, computedSnapshot: evaluateWorkspace(ws).snapshot });

function scripts(ws: SigCurveWorkspace): { r: string; py: string } {
  return { r: ejectToRScript(ws, { analysisId: 'an' }), py: ejectToPythonScript(ws, { analysisId: 'an' }) };
}

/** The script without its method-provenance header (which is written from stat-core's method signatures). */
function body(code: string): string {
  const start = code.indexOf('# Method Provenance & Parity');
  if (start < 0) return code;
  const end = code.indexOf('# -----------------------------------------------------------------------------', start);
  return code.slice(0, start) + code.slice(end);
}

const FULL_4PL_IDS = new Set(['log_agonist_4pl', 'log_inhibitor_4pl']);
const R_FULL_4PL = '(p[3] - x) * p[4] * log(10)';
const NONLINEAR_IDS = EquationIdSchema.options.filter((id) => id !== 'deming' && id !== 'passing_bablok');

function specFor(id: EquationId): Omit<NonlinearRegressionSpec, 'kind'> {
  return id === 'custom' ? { equationId: id, customExpression: 'Y = A * exp(-k * X) + C' } : { equationId: id };
}

/** The scripts of one model, written once for all the tests that read them. */
const written = new Map<EquationId, { r: string; py: string }>();
function scriptsOf(id: EquationId): { r: string; py: string } {
  const known = written.get(id) ?? scripts(evaluated(xyWorkspace(specFor(id))));
  written.set(id, known);
  return known;
}

function expectModelExpression(id: EquationId, r: string, py: string): void {
  if (id === 'custom') {
    expect(r).toContain('out_ <- A * exp(-k * x) + C');
    expect(py).toContain('return np.zeros_like(x) + (A * np.exp(-k * x) + C)');
    return;
  }
  const catalogId = getEquation(id)!.id;
  const rx = renderCatalogExpression(catalogId, 'r');
  const px = renderCatalogExpression(catalogId, 'python');
  expect(r, `${id}: R model expression`).toContain(`    out_ <- ${rx.expr}`);
  for (const l of rx.lets) expect(r, `${id}: R intermediate`).toContain(`    ${l}`);
  expect(py, `${id}: Python model expression`).toContain(`return np.zeros_like(x) + (${px.expr})`);
  for (const l of px.lets) expect(py, `${id}: Python intermediate`).toContain(`        ${l}`);
}

describe('R and Python export of every nonlinear regression model', () => {
  it('covers every equation id with its own model, never a stand-in 4PL', () => {
    const catalogCovered = new Set<string>();
    for (const id of NONLINEAR_IDS) {
      const { r, py } = scriptsOf(id);
      expect(r, id).toContain(`parity_summary <- list(analysisKind = "nonlinear_regression", equationId = "${id}"`);
      expect(py, id).toContain(`parity_summary = {"analysisKind": "nonlinear_regression", "equationId": "${id}"`);
      expect(r, id).not.toContain('stop(');
      expect(py, id).not.toContain('NotImplementedError');

      const route = chooseNonlinearRoute({ kind: 'nonlinear_regression', equationId: id });
      if (route === 'generic') {
        expectModelExpression(id, r, py);
      } else if (route === 'linear') {
        expect(r).toContain('fit_lm <- lm(y ~ x, data = sub, weights = w)');
        expect(py).toContain('Slope');
      } else if (route === 'hyperbola') {
        expect(r).toContain('model_fn <- function(x, p) (p[1] * x) / (p[2] + x)');
        expect(py).toContain('def model_hyperbola(');
      } else if (route === 'one_phase_decay') {
        expect(r).toContain('model_fn <- function(x, p) (p[1] - p[2]) * exp(-p[3] * x) + p[2]');
        expect(py).toContain('def model_decay(');
      } else {
        expect(route, id).toBe('sigmoid');
      }

      if (!FULL_4PL_IDS.has(id)) {
        expect(r, `${id}: R must not fit a 4PL`).not.toContain(R_FULL_4PL);
        expect(r, `${id}: R must not run a free 4PL drc reference fit`).not.toContain('drc::LL.4()');
        expect(py, `${id}: Python must not fit a 4PL`).not.toContain('def model_4pl(');
      }
      if (route !== 'sigmoid') expect(r, id).not.toContain('drc::drm');
      if (id !== 'custom') catalogCovered.add(getEquation(id)!.id);
    }
    expect(catalogCovered.size).toBe(listEquations().length);
  });

  it('fits every model through its own expression when a parameter is constrained', () => {
    for (const id of NONLINEAR_IDS) {
      const eq = id === 'custom' ? null : getEquation(id)!;
      const first = eq ? eq.parameters.find((p) => !p.isConstantByDefault)!.name : 'A';
      const ws = xyWorkspace({ ...specFor(id), constraints: { [first]: { mode: 'bounded', max: 1e9 } } });
      const { r, py } = scripts(evaluated(ws));
      expectModelExpression(id, r, py);
      expect(r, id).toContain('nls(nls_formula, data = fit_dat');
      expect(py, id).toContain('_fit_curve_multistart(model_fn, xv, yv, p0_list, bounds=(lb, ub), weights=w)');
      expect(r, id).toContain(`equationId = "${id}"`);
      expect(py, id).toContain(`"equationId": "${id}"`);
      if (!FULL_4PL_IDS.has(id)) {
        expect(r, id).not.toContain(R_FULL_4PL);
        expect(py, id).not.toContain('def model_4pl(');
      }
      expect(r, id).not.toContain('drc::drm');
    }
  });

  it('holds constant parameters at their values and passes bounds to the fitters', () => {
    const { r, py } = scripts(
      xyWorkspace({
        equationId: 'competitive_inhibition',
        constraints: { I: { mode: 'fixed', value: 2.5 }, Km: { mode: 'bounded', min: 0.01, max: 50 } },
      }),
    );
    expect(r).toContain('model_fn <- function(x, p) model_full(x, Vmax = p[[1]], Km = p[[2]], Ki = p[[3]], I = 2.5)');
    expect(r).toContain('nls_formula <- y ~ model_full(x, Vmax = Vmax, Km = Km, Ki = Ki, I = 2.5)');
    expect(r).toContain('lower_b <- c(Vmax = -Inf, Km = 0.01, Ki = 1e-15)');
    expect(r).toContain('upper_b <- c(Vmax = Inf, Km = 50, Ki = Inf)');
    expect(r).toContain('p_out[["I"]] <- list(value = 2.5, fixed = TRUE)');
    expect(py).toContain('def model_fn(x, Vmax, Km, Ki):');
    expect(py).toContain('    return model_full(x, Vmax, Km, Ki, 2.5)');
    expect(py).toContain('FIXED_PARAMS = {"I": 2.5}');
    expect(py).toContain('LOWER_B = [-np.inf, 0.01, 1e-15]');
    expect(py).toContain('UPPER_B = [np.inf, 50.0, np.inf]');

    // Constant-by-default parameters (TempC, z, ...) stay constant unless set free.
    const ghk = scripts(xyWorkspace({ equationId: 'ghk_current' }));
    expect(ghk.r).toContain('model_fn <- function(x, p) model_full(x, P = p[[1]], Ci = 0.0001, Co = 2, z = 2, TempC = 22)');
    const ghkFree = scripts(xyWorkspace({ equationId: 'ghk_current', constraints: { Co: { mode: 'free' } } }));
    expect(ghkFree.r).toContain('model_fn <- function(x, p) model_full(x, P = p[[1]], Ci = 0.0001, Co = p[[2]], z = 2, TempC = 22)');
  });

  it('starts from the estimates the app reported', () => {
    const ws = xyWorkspace({ equationId: 'one_phase_association', constraints: { Y0: { mode: 'bounded', min: -100 } } });
    const evaluated = evaluateWorkspace(ws).snapshot;
    const res = evaluated.results['an'] as NonlinearRegressionResult;
    const { r, py } = scripts({ ...ws, computedSnapshot: evaluated });
    for (const fit of res.fits) {
      for (const p of fit.parameters) {
        if (!Number.isFinite(p.value) || p.ciStatus === 'fixed') continue;
        expect(r).toContain(`${p.name} = ${String(p.value)}`);
        expect(py).toContain(String(p.value));
      }
    }
    expect(r).toContain('# Start values: the estimates Panelwise reported for each series.');
  });

  it('translates custom equations, including f(t) forms, functions and reserved names', () => {
    const t = scripts(xyWorkspace({ equationId: 'custom', customExpression: 'f(t) = Vmax*t^h/(K^h + t^h)' }));
    expect(t.r).toContain('out_ <- Vmax * x^h / (K^h + x^h)');
    expect(t.py).toContain('(Vmax * x ** h / (K ** h + x ** h))');

    const f = scripts(
      xyWorkspace({ equationId: 'custom', customExpression: 'Y = pow(X, n) + min(X, a, b) - round(X)/ln(2) + -X^2 + 2^-c' }),
    );
    expect(f.r).toContain('out_ <- x^n + pmin(x, a, b) - floor(x + 0.5) / log(2) + -x^2 + 2^-c');
    expect(f.py).toContain('(x ** n + np.minimum(np.minimum(x, a), b) - np.floor(x + 0.5) / np.log(2.0) + -x ** 2.0 + 2.0 ** -c)');

    const reserved = scripts(xyWorkspace({ equationId: 'custom', customExpression: 'f(t) = lambda*t + x' }));
    expect(reserved.r).toContain('model_full <- function(x, lambda_, x_)');
    expect(reserved.r).toContain('out_ <- lambda_ * x + x_');
    expect(reserved.py).toContain('def model_full(x, lambda_, x_):');
    // Records keep the names used in the app.
    expect(reserved.py).toContain('PARAM_NAMES = ["lambda", "x"]');
    expect(reserved.r).toContain('p_out[["lambda"]] <- free_param_out(1L)');
  });

  it('says what it leaves out instead of fitting another model when a model cannot be exported', () => {
    const { r, py } = scripts(xyWorkspace({ equationId: 'custom', customExpression: 'Y = A * gamma(X)' }));
    for (const code of [r, py]) {
      expect(code).toContain('# Analysis: none in this script');
      expect(code).toMatch(/# NOT INCLUDED: .*"Fit".*custom equation could not be read/);
      expect(code).not.toMatch(/nls\(|curve_fit/);
    }
    expect(r).not.toContain('model_fn <-');
    expect(py).not.toContain('def model_');
    expect(r).not.toContain('drc::drm');
  });

  it('exports ridge and LASSO penalties, or says plainly when the penalty is left out', () => {
    const ridge = scripts(
      xyWorkspace({
        equationId: 'one_phase_association',
        regularization: { kind: 'ridge', lambda: 0.5, terms: { K: { target: 0.3, scale: 0.1 } } },
      }),
    );
    expect(ridge.r).toContain('pen_kind <- "ridge"');
    expect(ridge.r).toContain('pen_idx <- c(3L)');
    expect(ridge.r).toContain('pen_lambda <- function(s) 0.5');
    expect(ridge.r).toContain('penalized_fit_r(model_fn, sub$x, sub$y, w, par_hat');
    expect(ridge.py).toContain('PEN_KIND = "ridge"');
    expect(ridge.py).toContain('PEN_IDX = [2]');
    expect(ridge.py).toContain('_penalized_fit(model_fn, xv, yv, w, popt, lb, ub, PEN_IDX, PEN_TARGET, PEN_SCALE, lam * sigma_ref ** 2, PEN_KIND)');
    expect(ridge.r).toContain('# NOTE: Penalized refit (ridge)');

    const lasso = scripts(
      xyWorkspace({
        equationId: 'one_phase_association',
        regularization: { kind: 'lasso', lambda: 2, terms: { K: { target: 0.3, scale: 0.1 } } },
      }),
    );
    expect(lasso.r).toContain('pen_kind <- "lasso"');
    expect(lasso.py).toContain('PEN_KIND = "lasso"');
    expect(lasso.r).toContain('local quadratic');

    // Cross-validated lambda with no stored result: worked out while the script is written.
    const auto = scripts(
      xyWorkspace({
        equationId: 'one_phase_association',
        regularization: { kind: 'ridge', autoLambda: true, terms: { K: { target: 0.3, scale: 0.1 } } },
      }),
    );
    expect(auto.r).toMatch(/pen_lambda <- function\(s\) (?!0\.5)/);
    expect(auto.r).toContain('penalized_fit_r(');
    expect(auto.py).toContain('_penalized_fit(');
    for (const code of [auto.r, auto.py]) expect(code).not.toContain('WITHOUT the penalty');

    // Cross-validated lambda with a stored result: the app's per-series lambda is used.
    const ws = xyWorkspace({
      equationId: 'one_phase_association',
      regularization: { kind: 'ridge', autoLambda: true, terms: { K: { target: 0.3, scale: 0.1 } } },
    });
    const snap = evaluateWorkspace(ws).snapshot;
    const res = snap.results['an'] as NonlinearRegressionResult;
    const lam = res.fits[0]!.regularization?.lambda;
    expect(lam).toBeDefined();
    const withLam = scripts({ ...ws, computedSnapshot: snap });
    expect(withLam.r).toContain(`pen_lambda_by_series <- list("Control" = ${String(lam)}`);
    expect(withLam.py).toContain(`"Control": ${Number.isInteger(lam) ? `${lam}.0` : String(lam)}`);
  });

  it('notes robust fitting and shared parameters that the script does not reproduce', () => {
    const robust = scripts(xyWorkspace({ equationId: 'one_phase_association', robustLoss: 'huber' }));
    expect(robust.r).toContain('robust huber fit');
    expect(robust.py).toContain('robust huber fit');
    const shared = scripts(xyWorkspace({ equationId: 'one_phase_association', constraints: { K: { mode: 'shared' } } }));
    expect(shared.r).toContain('shared by all series');
    expect(shared.py).toContain('shared by all series');
  });

  it('rebuilds 1/SD^2 weights from summary columns and fits only the selected series', () => {
    const sem = scripts(xyWorkspace({ equationId: 'gaussian_peak', weighting: '1/SD2', seriesIds: ['s2'] }, 'mean_sem_n'));
    expect(sem.r).toContain('sd_obs <- ifelse(n_obs > 1, sd_obs * sqrt(n_obs), sd_obs)  # SEM to SD');
    expect(sem.r).toContain('w <- n_obs / pmax(sd_obs, 1e-30)^2');
    expect(sem.py).toContain('w = n_obs / np.maximum(sd_obs, 1e-30) ** 2');
    expect(sem.r).toContain('fit_series <- c("Treated")');
    expect(sem.py).toContain('FIT_SERIES = ["Treated"]');
  });

  it('describes methods without naming other software in the generated analysis code', () => {
    for (const id of NONLINEAR_IDS) {
      const { r, py } = scriptsOf(id);
      expect(body(r), id).not.toMatch(/Prism|GraphPad/);
      expect(body(py), id).not.toMatch(/Prism|GraphPad/);
    }
  });
});
