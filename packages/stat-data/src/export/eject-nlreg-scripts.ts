/**
 * Generic nonlinear-regression fit code for the R and Python script exporters.
 *
 * Used for every model without a dedicated exporter branch, and for any model whose parameters
 * are held, bounded or shared or whose fit is penalized (see `chooseNonlinearRoute`). The model
 * itself comes from `planNonlinearExport()` (built-in table or the custom equation's syntax tree);
 * this module writes the per-series fit loop around it in the style of the dedicated branches:
 * same data frame, weights, `fit_records` / `parity_summary` layout, profile-likelihood and Wald
 * intervals, and plotted curves.
 */

import type { XYTable } from '@sigcurve/stat-core/schema';
import {
  renderHelpersPython,
  renderHelpersR,
  wrapComment,
  type GenericNonlinearModel,
  type NonlinearExportPlan,
} from './eject-models.js';
import { pushAll } from '@sigcurve/stat-core';

export interface NonlinearScriptContext {
  readonly table: XYTable;
  readonly alpha: number;
  readonly weighting: string;
}

// ----------------------------------------------------------------------------
// Literals
// ----------------------------------------------------------------------------

function oneLine(s: string): string {
  return String(s).replace(/[\r\n\u2028\u2029\x00]+/g, ' ').trim();
}

function rStr(s: string): string {
  return `"${s.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\r\n|\r|\n/g, '\\n')}"`;
}

function rLit(v: number): string {
  if (v === Infinity) return 'Inf';
  if (v === -Infinity) return '-Inf';
  if (!Number.isFinite(v)) return 'NA_real_';
  return String(v);
}

function rNamedVec(names: readonly string[], values: readonly number[]): string {
  if (names.length === 0) return 'numeric(0)';
  return `c(${names.map((n, i) => `${n} = ${rLit(values[i]!)}`).join(', ')})`;
}

function pyStr(s: string): string {
  return JSON.stringify(s);
}

function pyLit(v: number): string {
  if (v === Infinity) return 'np.inf';
  if (v === -Infinity) return '-np.inf';
  if (!Number.isFinite(v)) return 'np.nan';
  const s = String(v);
  return /^-?\d+$/.test(s) ? `${s}.0` : s;
}

function pyList(values: readonly number[]): string {
  return `[${values.map(pyLit).join(', ')}]`;
}

// ----------------------------------------------------------------------------
// Shared description
// ----------------------------------------------------------------------------

function boundText(lower: number, upper: number, name: string): string | null {
  const lo = Number.isFinite(lower);
  const hi = Number.isFinite(upper);
  if (lo && hi) return `${lower} <= ${name} <= ${upper}`;
  if (lo) return `${name} >= ${lower}`;
  if (hi) return `${name} <= ${upper}`;
  return null;
}

function describeModel(model: GenericNonlinearModel, method: string, alpha: number): string[] {
  const out: string[] = [];
  const title = model.catalogId ? `${model.displayName} (${model.equationId})` : 'custom equation';
  out.push(`Nonlinear regression: ${oneLine(title)}`);
  out.push(`Model: ${oneLine(model.formula)}`);
  out.push(method);
  const held = model.params.filter((p) => p.fixed !== null);
  if (held.length > 0) {
    out.push(`Held constant (not fitted): ${held.map((p) => `${p.name} = ${p.fixed}`).join(', ')}.`);
  }
  const bounds = model.free
    .map((p) => boundText(p.lower, p.upper, p.name))
    .filter((b): b is string => b !== null);
  if (bounds.length > 0) out.push(`Bounds on fitted parameters: ${bounds.join('; ')}.`);
  if (model.free.length > 0) {
    out.push(
      model.startSource === 'app_estimates'
        ? 'Start values: the estimates Panelwise reported for each series.'
        : "Start values: Panelwise's initial estimates from each series' data (no stored results to start from).",
    );
  }
  if (!model.regularization && model.free.length > 0) {
    out.push(
      `Intervals: profile-likelihood (F threshold) and Wald (estimate +/- t * SE), ${Math.round((1 - alpha) * 1000) / 10}% confidence.`,
    );
  }
  return out;
}

function commentBlock(texts: readonly string[], prefix: string): string[] {
  return texts.flatMap((t) => wrapComment(t, prefix));
}

// ----------------------------------------------------------------------------
// R
// ----------------------------------------------------------------------------

function weightLinesR(ctx: NonlinearScriptContext): string[] {
  const mode = ctx.weighting;
  if (mode !== '1/SD2') return [`  w <- compute_weights_r(sub$x, sub$y, ${rStr(mode)})`];
  const fmt = ctx.table.subcolumnFormat;
  if (fmt === 'replicates') {
    return [
      "  # 1/SD^2 weights: each reading gets 1/SD^2 of its own table row (the sample SD of that row's",
      '  # included readings), as in the app. A row with one reading, or with identical readings, has no SD.',
      '  row_sd <- ave(sub$y, sub$row, FUN = function(v) if (length(v) > 1) stats::sd(v) else NA_real_)',
      '  bad <- !(is.finite(row_sd) & row_sd > 0)',
      '  if (any(bad)) {',
      '    stop(sprintf("1/SD^2 weighting needs at least two different replicate values at every X. %s, row %d has none: exclude that row or choose another weighting.", s, as.integer(sub$row[bad][1])), call. = FALSE)',
      '  }',
      '  w <- 1 / row_sd^2',
    ];
  }
  if (fmt === 'mean_ci_n' && ctx.table.series.some((s) => s.subcolumns.length >= 4)) {
    return [
      '  # 1/SD^2 weights cannot be rebuilt from asymmetric confidence-interval columns; equal weights are used.',
      '  w <- rep(1, nrow(sub))',
    ];
  }
  const lines = [
    '  # 1/SD^2 weights from the summary columns: w = n / SD^2, as in the app. Every row needs an',
    '  # error value above zero and a whole n of 2 or more.',
    '  bad <- !(is.finite(sub$err) & sub$err > 0 & is.finite(sub$n) & sub$n >= 2 & sub$n == floor(sub$n))',
    '  if (any(bad)) {',
    '    stop(sprintf("1/SD^2 weighting needs an error value above zero and a whole n of 2 or more at every X. %s, row %d does not have them: exclude that row or choose another weighting.", s, as.integer(sub$row[bad][1])), call. = FALSE)',
    '  }',
    '  sd_obs <- sub$err',
    '  n_obs <- sub$n',
  ];
  if (fmt === 'mean_sem_n') lines.push('  sd_obs <- ifelse(n_obs > 1, sd_obs * sqrt(n_obs), sd_obs)  # SEM to SD');
  if (fmt === 'mean_ci_n') {
    lines.push(
      '  # The table holds 95% intervals, whatever confidence level the fit reports.',
      '  sd_obs <- ifelse(n_obs > 1, sd_obs / pmax(qt(0.975, pmax(n_obs - 1, 1)), 1e-6) * sqrt(n_obs), sd_obs)  # 95% CI half-width to SD',
    );
  }
  lines.push('  w <- n_obs / pmax(sd_obs, 1e-30)^2');
  return lines;
}

const PENALIZED_FIT_R: readonly string[] = [
  '# Penalized least squares: SSR_w + penalty(theta), minimized with optim() (L-BFGS-B, then',
  '# Nelder-Mead polish). For LASSO, a penalized parameter within 0.1% of a scale unit of its',
  '# target is set to the target and held there while the others are refitted.',
  'penalized_fit_r <- function(model_fn, x, y, w, start, lower, upper, pen_idx, pen_target, pen_scale, coef, kind) {',
  '  penalty_of <- function(par) {',
  '    d <- (par[pen_idx] - pen_target) / pen_scale',
  '    if (kind == "ridge") coef * sum(d^2) else 2 * coef * sum(abs(d))',
  '  }',
  '  solve_held <- function(par0, held) {',
  '    move <- setdiff(seq_along(par0), held)',
  '    if (length(move) == 0L) return(par0)',
  '    obj <- function(q) {',
  '      par <- par0; par[move] <- q',
  '      pred <- model_fn(x, par)',
  '      if (any(!is.finite(pred))) return(1e300)',
  '      sum(w * (y - pred)^2) + penalty_of(par)',
  '    }',
  '    q0 <- pmin(pmax(par0[move], lower[move]), upper[move])',
  '    res <- tryCatch(',
  '      optim(q0, obj, method = "L-BFGS-B", lower = lower[move], upper = upper[move],',
  '            control = list(maxit = 5000, factr = 1e-12, pgtol = 1e-12, parscale = pmax(abs(q0), 0.1))),',
  '      error = function(e) NULL',
  '    )',
  '    best <- if (!is.null(res) && is.finite(res$value) && res$value <= obj(q0)) res$par else q0',
  '    res2 <- tryCatch(',
  '      suppressWarnings(optim(best, obj, method = "Nelder-Mead",',
  '                             control = list(maxit = 20000, reltol = 1e-14, parscale = pmax(abs(best), 0.1)))),',
  '      error = function(e) NULL',
  '    )',
  '    if (!is.null(res2) && is.finite(res2$value) && res2$value < obj(best) &&',
  '        all(res2$par >= lower[move] & res2$par <= upper[move])) best <- res2$par',
  '    par <- par0; par[move] <- best',
  '    par',
  '  }',
  '  par <- solve_held(start, integer(0))',
  '  held <- integer(0)',
  '  if (kind == "lasso") {',
  '    for (it in seq_along(pen_idx)) {',
  '      near <- pen_idx[abs(par[pen_idx] - pen_target) < 1e-3 * pen_scale & !(pen_idx %in% held)]',
  '      if (length(near) == 0L) break',
  '      held <- c(held, near)',
  '      par[near] <- pen_target[match(near, pen_idx)]',
  '      par <- solve_held(par, held)',
  '    }',
  '  }',
  '  list(par = par, penalty = penalty_of(par), held = held)',
  '}',
];

/** R code fitting a model through the generic path (after `emitProfileLikelihoodHelpersR()`). */
export function buildGenericNonlinearR(model: GenericNonlinearModel, ctx: NonlinearScriptContext): string[] {
  const free = model.free;
  const nFree = free.length;
  const reg = model.regularization;
  const callArgs = (freeArg: (k: number) => string): string =>
    model.params
      .map((p) => {
        const k = free.indexOf(p);
        return `${p.ident} = ${k >= 0 ? freeArg(k) : rLit(p.fixed!)}`;
      })
      .join(', ');

  const lines: string[] = [
    ...commentBlock(
      describeModel(
        model,
        nFree > 0
          ? 'Weighted least squares with nls() (port algorithm, box bounds); when nls() does not converge, a multistart L-BFGS-B search with optim() is used instead.'
          : 'Every parameter is held constant, so nothing is fitted: the curve is evaluated as given.',
        ctx.alpha,
      ),
      '# ',
    ),
    ...model.notes.flatMap((n) => wrapComment(`NOTE: ${n}`, '# ')),
    ...renderHelpersR(model.helpers),
    ...model.modelFunctionR,
    `free_names <- c(${free.map((p) => rStr(p.ident)).join(', ')})`,
    `n_free <- ${nFree}L`,
    `lower_b <- ${rNamedVec(free.map((p) => p.ident), free.map((p) => p.lower))}`,
    `upper_b <- ${rNamedVec(free.map((p) => p.ident), free.map((p) => p.upper))}`,
    ...(model.startBySeries.length > 0
      ? [
          'start_by_series <- list(',
          ...model.startBySeries.map(
            (s, i) =>
              `  ${rStr(s.series)} = ${rNamedVec(free.map((p) => p.ident), s.values)}${i < model.startBySeries.length - 1 ? ',' : ''}`,
          ),
          ')',
        ]
      : ['start_by_series <- list()']),
    `start_default <- ${rNamedVec(free.map((p) => p.ident), model.startDefault)}`,
    `fit_series <- ${model.fitSeries ? `c(${model.fitSeries.map(rStr).join(', ')})` : 'levels(df$series)'}`,
    `model_fn <- function(x, p) model_full(x, ${callArgs((k) => `p[[${k + 1}]]`)})`,
    ...(nFree > 0 ? [`nls_formula <- y ~ model_full(x, ${callArgs((k) => free[k]!.ident)})`] : []),
  ];

  if (reg) {
    pushAll(lines, PENALIZED_FIT_R, [`pen_kind <- ${rStr(reg.kind)}`], [`pen_idx <- c(${reg.terms.map((t) => `${t.freeIndex + 1}L`).join(', ')})`], [`pen_target <- c(${reg.terms.map((t) => rLit(t.target)).join(', ')})`], [`pen_scale <- c(${reg.terms.map((t) => rLit(t.scale)).join(', ')})`], (reg.lambda !== null
        ? [`pen_lambda <- function(s) ${rLit(reg.lambda)}`]
        : [
            '# Penalty strength chosen by cross-validation in the app, per series:',
            `pen_lambda_by_series <- list(${reg.lambdaBySeries.map((l) => `${rStr(l.series)} = ${rLit(l.lambda)}`).join(', ')})`,
            'pen_lambda <- function(s) if (s %in% names(pen_lambda_by_series)) pen_lambda_by_series[[s]] else NULL',
          ]));
  }

  const paramOut = model.params.map((p) => {
    const k = free.indexOf(p);
    return k >= 0
      ? `  p_out[[${rStr(p.name)}]] <- free_param_out(${k + 1}L)`
      : `  p_out[[${rStr(p.name)}]] <- list(value = ${rLit(p.fixed!)}, fixed = TRUE)`;
  });

  pushAll(lines, ['fit_records <- list()'], ['pred_list <- lapply(levels(df$series), function(s) {'], ['  empty_pred <- data.frame(x = numeric(0), y_fit = numeric(0), series = factor(character(0), levels = levels(df$series)))'], ['  if (!(s %in% fit_series)) return(empty_pred)'], ['  sub <- df[df$series == s & is.finite(df$x) & is.finite(df$y), , drop = FALSE]'], ['  if (nrow(sub) == 0L) return(empty_pred)'], ['  if (nrow(sub) < n_free) {'], ['    message(sprintf("Series %s: %d points are too few to fit %d parameters; skipped.", s, nrow(sub), n_free))'], ['    return(empty_pred)'], ['  }'], ['  x_seq <- seq(min(sub$x), max(sub$x), length.out = 160)'], weightLinesR(ctx), ['  st <- if (s %in% names(start_by_series)) start_by_series[[s]] else start_default'], ['  par_hat <- NULL'], ['  fit_method <- NA_character_'], ['  if (n_free == 0L) {'], ['    par_hat <- numeric(0)'], ['    fit_method <- "none (every parameter held constant)"'], ['  } else {'], ['    fit_dat <- data.frame(x = sub$x, y = sub$y, w_fit = w)'], ['    fit_nls <- tryCatch('], ['      nls(nls_formula, data = fit_dat, start = as.list(st), weights = w_fit, algorithm = "port",'], ['          lower = unname(lower_b), upper = unname(upper_b), control = nls.control(maxiter = 1000)),'], ['      error = function(e) NULL'], ['    )'], ['    if (!is.null(fit_nls)) {'], ['      par_hat <- unname(coef(fit_nls)[free_names])'], ['      fit_method <- "nls (port)"'], ['    } else {'], ['      starts <- lapply(list(st, st * 0.8, st * 1.25), function(v) unname(pmin(pmax(v, lower_b), upper_b)))'], ['      fit_s <- fit_nl_multistart_r(model_fn, sub$x, sub$y, starts, unname(lower_b), unname(upper_b), w)'], ['      if (!is.null(fit_s)) {'], ['        par_hat <- unname(fit_s$par)'], ['        fit_method <- "optim (L-BFGS-B, multistart)"'], ['      }'], ['    }'], ['  }'], ['  if (is.null(par_hat)) {'], ['    message(sprintf("Series %s: the fit did not converge; no curve is drawn.", s))'], ['    return(empty_pred)'], ['  }'], ['  ssr <- sum(w * (sub$y - model_fn(sub$x, par_hat))^2)'], ['  df_res <- nrow(sub) - n_free'], ['  se_s <- if (n_free > 0L) wald_se_r(model_fn, sub$x, sub$y, par_hat, w) else numeric(0)']);

  if (reg) {
    lines.push(
      '  reg_out <- NULL',
      '  unpen_par <- par_hat',
      '  reg_held <- integer(0)',
      '  lambda_s <- pen_lambda(s)',
      '  if (is.null(lambda_s)) {',
      '    message(sprintf("Series %s: no penalty strength stored for this series; reporting the unpenalized fit.", s))',
      '  } else {',
      '    # Reference residual SD from the ordinary fit makes lambda unit-free (as in the app).',
      '    sigma_ref <- if (df_res > 0 && is.finite(ssr) && ssr > 0) sqrt(ssr / df_res) else NA_real_',
      '    if (!is.finite(sigma_ref)) {',
      '      sigma_ref <- if (nrow(sub) > 1) sd(sub$y) else NA_real_',
      '      if (!is.finite(sigma_ref) || sigma_ref <= 0) sigma_ref <- 1',
      '    }',
      '    pen <- penalized_fit_r(model_fn, sub$x, sub$y, w, par_hat, unname(lower_b), unname(upper_b),',
      '                           pen_idx, pen_target, pen_scale, lambda_s * sigma_ref^2, pen_kind)',
      '    par_hat <- pen$par',
      '    reg_held <- pen$held',
      '    ssr <- sum(w * (sub$y - model_fn(sub$x, par_hat))^2)',
      '    reg_out <- list(kind = pen_kind, lambda = lambda_s, sigmaRef = sigma_ref, penalty = pen$penalty)',
      '    fit_method <- paste0(fit_method, " + ", pen_kind, " penalty")',
      '  }',
    );
  }

  pushAll(lines, ['  y_bar_w <- sum(w * sub$y) / sum(w)'], ['  sst <- sum(w * (sub$y - y_bar_w)^2)'], ['  r2 <- if (sst > 0) 1 - ssr / sst else if (ssr == 0) 1 else 0'], ['  free_param_out <- function(j) {'], (reg
      ? [
          '    if (!is.null(reg_out)) {',
          '      return(list(value = par_hat[[j]], unpenalizedValue = unpen_par[[j]], penalized = j %in% pen_idx, shrunkToTarget = j %in% reg_held))',
          '    }',
        ]
      : []), [`    ci <- profile_ci_r(model_fn, sub$x, sub$y, par_hat, se_s, j, unname(lower_b), unname(upper_b), alpha = ${ctx.alpha}, w = w)`], ['    list(value = par_hat[[j]], se = se_s[j], profileCiLower = ci$lower, profileCiUpper = ci$upper, waldCiLower = ci$waldLower, waldCiUpper = ci$waldUpper)'], ['  }'], ['  p_out <- list()'], paramOut, [`  rec <- list(series = s, rSquared = r2, ssr = ssr, df = df_res, fitMethod = fit_method, parameters = p_out)`], (reg ? ['  if (!is.null(reg_out)) rec$regularization <- reg_out'] : []), ['  fit_records[[length(fit_records) + 1]] <<- rec'], ['  vals <- vapply(p_out, function(e) as.numeric(e$value), numeric(1))'], ['  cat(sprintf("Series %s fit (%s): %s, R2 = %.5f\\n", s, fit_method, paste(sprintf("%s = %.6g", names(vals), vals), collapse = ", "), r2))'], ['  data.frame(x = x_seq, y_fit = model_fn(x_seq, par_hat), series = factor(s, levels = levels(df$series)))'], ['})'], ['pred_grid <- do.call(rbind, pred_list)'], [`parity_summary <- list(analysisKind = "nonlinear_regression", equationId = ${rStr(model.equationId)}, fits = fit_records)`]);
  return lines;
}

/** R code for a model that cannot be exported: says why and stops. */
export function buildUnsupportedNonlinearR(plan: Extract<NonlinearExportPlan, { kind: 'unsupported' }>): string[] {
  const reason = oneLine(plan.reason);
  return [
    ...wrapComment(`Nonlinear regression (${plan.equationId}) cannot be exported to R: ${reason}.`, '# '),
    '# The script stops here rather than fit a different model in its place.',
    `stop(${rStr(`The nonlinear regression model "${plan.equationId}" could not be exported to R: ${reason}`)}, call. = FALSE)`,
  ];
}

// ----------------------------------------------------------------------------
// Python
// ----------------------------------------------------------------------------

function weightLinesPython(ctx: NonlinearScriptContext): string[] {
  const mode = ctx.weighting;
  if (mode !== '1/SD2') return [`    w = _compute_weights(xv, yv, ${pyStr(mode)})`];
  const fmt = ctx.table.subcolumnFormat;
  if (fmt === 'replicates') {
    return [
      "    # 1/SD^2 weights: each reading gets 1/SD^2 of its own table row (the sample SD of that row's",
      '    # included readings), as in the app. A row with one reading, or with identical readings, has no SD.',
      '    row_sd = sub.groupby("row")["y"].transform("std").to_numpy(dtype=float)',
      '    bad = ~(np.isfinite(row_sd) & (row_sd > 0))',
      '    if bad.any():',
      '        raise SystemExit(f"1/SD^2 weighting needs at least two different replicate values at every X. {name}, row {int(sub[\'row\'].to_numpy()[bad][0])} has none: exclude that row or choose another weighting.")',
      '    w = 1.0 / row_sd ** 2',
    ];
  }
  if (fmt === 'mean_ci_n' && ctx.table.series.some((s) => s.subcolumns.length >= 4)) {
    return [
      '    # 1/SD^2 weights cannot be rebuilt from asymmetric confidence-interval columns; equal weights are used.',
      '    w = np.ones_like(yv)',
    ];
  }
  const lines = [
    '    # 1/SD^2 weights from the summary columns: w = n / SD^2, as in the app. Every row needs an',
    '    # error value above zero and a whole n of 2 or more.',
    '    err_v = sub["err"].to_numpy(dtype=float)',
    '    n_v = sub["n"].to_numpy(dtype=float)',
    '    bad = ~(np.isfinite(err_v) & (err_v > 0) & np.isfinite(n_v) & (n_v >= 2) & (n_v == np.floor(n_v)))',
    '    if bad.any():',
    '        raise SystemExit(f"1/SD^2 weighting needs an error value above zero and a whole n of 2 or more at every X. {name}, row {int(sub[\'row\'].to_numpy()[bad][0])} does not have them: exclude that row or choose another weighting.")',
    '    sd_obs, n_obs = err_v, n_v',
  ];
  if (fmt === 'mean_sem_n') lines.push('    sd_obs = np.where(n_obs > 1, sd_obs * np.sqrt(n_obs), sd_obs)  # SEM to SD');
  if (fmt === 'mean_ci_n') {
    lines.push(
      '    # The table holds 95% intervals, whatever confidence level the fit reports.',
      '    t_crit = stats.t.ppf(0.975, np.maximum(n_obs - 1.0, 1.0))',
      '    sd_obs = np.where(n_obs > 1, sd_obs / np.maximum(t_crit, 1e-6) * np.sqrt(n_obs), sd_obs)  # 95% CI half-width to SD',
    );
  }
  lines.push('    w = n_obs / np.maximum(sd_obs, 1e-30) ** 2');
  return lines;
}

const PENALIZED_FIT_PY: readonly string[] = [
  '',
  'def _penalized_fit(model_fn, x, y, w, start, lb, ub, pen_idx, pen_target, pen_scale, coef, kind):',
  '    """Penalized least squares: SSR_w + penalty(theta), minimized with L-BFGS-B then Powell.',
  '    For LASSO, a penalized parameter within 0.1% of a scale unit of its target is set to the',
  '    target and held there while the others are refitted."""',
  '    lb, ub = np.asarray(lb, dtype=float), np.asarray(ub, dtype=float)',
  '    pen_idx = np.asarray(pen_idx, dtype=int)',
  '    pen_target, pen_scale = np.asarray(pen_target, dtype=float), np.asarray(pen_scale, dtype=float)',
  '',
  '    def penalty_of(par):',
  '        d = (par[pen_idx] - pen_target) / pen_scale',
  '        return coef * float(np.sum(d ** 2)) if kind == "ridge" else 2.0 * coef * float(np.sum(np.abs(d)))',
  '',
  '    def solve_held(par0, held):',
  '        move = np.array([i for i in range(len(par0)) if i not in held], dtype=int)',
  '        if len(move) == 0:',
  '            return par0.copy()',
  '',
  '        def obj(q):',
  '            par = par0.copy()',
  '            par[move] = q',
  '            ss = float(np.sum(w * (y - model_fn(x, *par)) ** 2))',
  '            return ss + penalty_of(par) if np.isfinite(ss) else 1e300',
  '',
  '        best_q = np.clip(par0[move], lb[move], ub[move])',
  '        best_v = obj(best_q)',
  '        bnds = list(zip(lb[move], ub[move]))',
  '        for method in ("L-BFGS-B", "Powell"):',
  '            try:',
  '                res = optimize.minimize(obj, best_q, method=method, bounds=bnds, options={"maxiter": 20000})',
  '                if np.isfinite(res.fun) and res.fun < best_v:',
  '                    best_q, best_v = np.clip(res.x, lb[move], ub[move]), float(res.fun)',
  '            except Exception:',
  '                continue',
  '        par = par0.copy()',
  '        par[move] = best_q',
  '        return par',
  '',
  '    par = solve_held(np.asarray(start, dtype=float), [])',
  '    held = []',
  '    if kind == "lasso":',
  '        for _ in range(len(pen_idx)):',
  '            near = [int(i) for k, i in enumerate(pen_idx) if i not in held and abs(par[i] - pen_target[k]) < 1e-3 * pen_scale[k]]',
  '            if not near:',
  '                break',
  '            for i in near:',
  '                par[i] = pen_target[list(pen_idx).index(i)]',
  '            held.extend(near)',
  '            par = solve_held(par, held)',
  '    return par, penalty_of(par), held',
];

/**
 * Python code fitting a model through the generic path (after the profile-likelihood helpers),
 * plotting each series and its curve on `ax`.
 */
export function buildGenericNonlinearPython(
  model: GenericNonlinearModel,
  ctx: NonlinearScriptContext,
  plotPointLines: readonly string[],
): string[] {
  const free = model.free;
  const nFree = free.length;
  const reg = model.regularization;
  const held = model.params.filter((p) => p.fixed !== null);
  const fullArgs = model.params
    .map((p) => (free.includes(p) ? p.ident : pyLit(p.fixed!)))
    .join(', ');

  const lines: string[] = [
    '',
    ...commentBlock(
      describeModel(
        model,
        nFree > 0
          ? 'Weighted least squares with scipy.optimize.curve_fit (box bounds via the trust-region reflective method), started from the values below and two perturbations of them.'
          : 'Every parameter is held constant, so nothing is fitted: the curve is evaluated as given.',
        ctx.alpha,
      ),
      '# ',
    ),
    ...model.notes.flatMap((n) => wrapComment(`NOTE: ${n}`, '# ')),
    ...renderHelpersPython(model.helpers),
    '',
    ...model.modelFunctionPython,
    '',
    '',
    `def model_fn(x${free.map((p) => `, ${p.ident}`).join('')}):`,
    `    return model_full(x, ${fullArgs})`,
    '',
    '',
    `PARAM_NAMES = [${model.params.map((p) => pyStr(p.name)).join(', ')}]`,
    `FREE_NAMES = [${free.map((p) => pyStr(p.name)).join(', ')}]`,
    `FIXED_PARAMS = {${held.map((p) => `${pyStr(p.name)}: ${pyLit(p.fixed!)}`).join(', ')}}`,
    `LOWER_B = ${pyList(free.map((p) => p.lower))}`,
    `UPPER_B = ${pyList(free.map((p) => p.upper))}`,
    'START_BY_SERIES = {',
    ...model.startBySeries.map((s) => `    ${pyStr(s.series)}: ${pyList(s.values)},`),
    '}',
    `START_DEFAULT = ${pyList(model.startDefault)}`,
    `FIT_SERIES = ${model.fitSeries ? `[${model.fitSeries.map(pyStr).join(', ')}]` : 'None'}`,
  ];

  if (reg) {
    pushAll(lines, PENALIZED_FIT_PY, [''], [`PEN_KIND = ${pyStr(reg.kind)}`], [`PEN_IDX = [${reg.terms.map((t) => t.freeIndex).join(', ')}]`], [`PEN_TARGET = ${pyList(reg.terms.map((t) => t.target))}`], [`PEN_SCALE = ${pyList(reg.terms.map((t) => t.scale))}`], [reg.lambda !== null
        ? `PEN_LAMBDA = {name: ${pyLit(reg.lambda)} for name in series_order}`
        : `PEN_LAMBDA = {${reg.lambdaBySeries.map((l) => `${pyStr(l.series)}: ${pyLit(l.lambda)}`).join(', ')}}  # chosen by cross-validation in the app`]);
  }

  pushAll(lines, [''], ['fit_records = []'], ['for idx, name in enumerate(series_order):'], ['    sub = df[df["series"] == name]'], ['    if len(sub) == 0:'], ['        continue'], ['    color = PALETTE[idx % len(PALETTE)]'], plotPointLines, ['    if FIT_SERIES is not None and name not in FIT_SERIES:'], ['        continue'], ['    sub = sub[np.isfinite(sub["x"].to_numpy(dtype=float)) & np.isfinite(sub["y"].to_numpy(dtype=float))]'], ['    xv = sub["x"].to_numpy(dtype=float)'], ['    yv = sub["y"].to_numpy(dtype=float)'], ['    n_free = len(FREE_NAMES)'], ['    if len(xv) == 0 or len(xv) < n_free:'], ['        print(f"{name}: {len(xv)} points are too few to fit {n_free} parameters; skipped.")'], ['        continue'], weightLinesPython(ctx), ['    lb, ub = np.asarray(LOWER_B, dtype=float), np.asarray(UPPER_B, dtype=float)'], ['    p0 = np.clip(np.asarray(START_BY_SERIES.get(name, START_DEFAULT), dtype=float), lb, ub)'], ['    if n_free > 0:'], ['        p0_list = [p0, np.clip(p0 * 0.8, lb, ub), np.clip(p0 * 1.25, lb, ub)]'], ['        try:'], ['            popt, pcov = _fit_curve_multistart(model_fn, xv, yv, p0_list, bounds=(lb, ub), weights=w)'], ['        except RuntimeError as err:'], ['            print(f"{name}: the fit did not converge ({err}); no curve is drawn.")'], ['            continue'], ['        fit_method = "scipy.optimize.curve_fit"'], ['    else:'], ['        popt, pcov = np.zeros(0), np.zeros((0, 0))'], ['        fit_method = "none (every parameter held constant)"'], ['    ssr = float(np.sum(w * (yv - model_fn(xv, *popt)) ** 2))'], ['    df_res = int(len(xv) - n_free)']);

  if (reg) {
    lines.push(
      '    reg_out, unpen = None, np.array(popt, dtype=float)',
      '    pen_held = []',
      '    lam = PEN_LAMBDA.get(name)',
      '    if n_free > 0 and lam is None:',
      '        print(f"{name}: no penalty strength stored for this series; reporting the unpenalized fit.")',
      '    elif n_free > 0:',
      '        # Reference residual SD from the ordinary fit makes lambda unit-free (as in the app).',
      '        sigma_ref = float(np.sqrt(ssr / df_res)) if (df_res > 0 and np.isfinite(ssr) and ssr > 0) else np.nan',
      '        if not np.isfinite(sigma_ref):',
      '            sigma_ref = float(np.std(yv, ddof=1)) if len(yv) > 1 else np.nan',
      '            if not np.isfinite(sigma_ref) or sigma_ref <= 0:',
      '                sigma_ref = 1.0',
      '        popt, penalty, pen_held = _penalized_fit(model_fn, xv, yv, w, popt, lb, ub, PEN_IDX, PEN_TARGET, PEN_SCALE, lam * sigma_ref ** 2, PEN_KIND)',
      '        ssr = float(np.sum(w * (yv - model_fn(xv, *popt)) ** 2))',
      '        reg_out = {"kind": PEN_KIND, "lambda": lam, "sigmaRef": sigma_ref, "penalty": penalty}',
      '        fit_method += " + " + PEN_KIND + " penalty"',
    );
  }

  pushAll(lines, ['    y_bar_w = float(np.sum(w * yv) / np.sum(w))'], ['    sst = float(np.sum(w * (yv - y_bar_w) ** 2))'], ['    r2 = 1.0 - ssr / sst if sst > 0 else (1.0 if ssr == 0 else 0.0)'], ['    params_out = {}'], ['    for j, pname in enumerate(FREE_NAMES):'], (reg
      ? [
          '        if reg_out is not None:',
          '            params_out[pname] = {"value": float(popt[j]), "unpenalizedValue": float(unpen[j]), "penalized": j in PEN_IDX, "shrunkToTarget": j in pen_held}',
          '            continue',
        ]
      : []), [`        plo, phi, wald = _profile_likelihood_ci(model_fn, xv, yv, popt, pcov, j, alpha=${ctx.alpha}, bounds=(lb, ub), weights=w)`], ['        var_j = pcov[j, j] if pcov is not None else np.nan'], ['        se_j = float(np.sqrt(var_j)) if (np.isfinite(var_j) and var_j >= 0) else None'], ['        params_out[pname] = {"value": float(popt[j]), "se": se_j, "profileCiLower": plo, "profileCiUpper": phi, "waldCiLower": wald[0], "waldCiUpper": wald[1]}'], ['    for pname, value in FIXED_PARAMS.items():'], ['        params_out[pname] = {"value": value, "fixed": True}'], ['    params_out = {k: params_out[k] for k in PARAM_NAMES}'], ['    record = {"series": name, "rSquared": r2, "ssr": ssr, "df": df_res, "fitMethod": fit_method, "parameters": params_out}'], (reg ? ['    if reg_out is not None:', '        record["regularization"] = reg_out'] : []), ['    fit_records.append(record)'], ['    print(f"{name} ({fit_method}): " + ", ".join(f"{k}={v[\'value\']:.6g}" for k, v in params_out.items()) + f", R2={r2:.5f}")'], ['    x_fit = np.linspace(xv.min(), xv.max(), 200)'], ['    ax.plot(x_fit, model_fn(x_fit, *popt), color=color, linewidth=1.5)'], [`parity_summary = {"analysisKind": "nonlinear_regression", "equationId": ${pyStr(model.equationId)}, "fits": fit_records}`]);
  return lines;
}

/** Python code for a model that cannot be exported: says why and raises. */
export function buildUnsupportedNonlinearPython(
  plan: Extract<NonlinearExportPlan, { kind: 'unsupported' }>,
): string[] {
  const reason = oneLine(plan.reason);
  return [
    '',
    ...wrapComment(`Nonlinear regression (${plan.equationId}) cannot be exported to Python: ${reason}.`, '# '),
    '# The script stops here rather than fit a different model in its place.',
    `raise NotImplementedError(${pyStr(`The nonlinear regression model "${plan.equationId}" could not be exported to Python: ${reason}`)})`,
  ];
}
