/**
 * Model expressions and fit set-up shared by the R and Python script exporters.
 *
 * Every built-in nonlinear regression model has an entry in `MODEL_EXPRESSIONS`, written in a
 * small neutral expression language: the custom-equation syntax (`+ - * / ^`, parentheses and the
 * custom-equation functions) plus a few numerically stable helpers (`expm1`, `log1p`,
 * `log1pexp`, `log10expm1`, `bernoulli`, `dexpshape`). The exporters translate an entry into an
 * R function body and a NumPy function body, so each model is fitted with its own equation; a
 * custom equation is translated from the same syntax tree the app fits.
 *
 * `planNonlinearExport()` resolves everything else the generated fit needs from the analysis
 * spec and the app's results: which parameters are held constant (and at what value), the box
 * bounds of the free ones, per-series start values (the app's estimates, or the app's own initial
 * estimates when no results are stored), the series to fit, a penalized (ridge / LASSO) refit,
 * and plain-language notes on anything the script does differently from the app.
 */

import {
  createCustomEquation,
  getEquation,
  parseExpression,
  tokenizeExpression,
  type EquationDefinition,
  type Token,
} from '@sigcurve/stat-core';
import {
  getEffectiveCellValue,
  isCellExcluded,
  type AnalysisResult,
  type DataTable,
  type NonlinearRegressionResult,
  type NonlinearRegressionSpec,
  type NonlinearSeriesFitResult,
  type XYTable,
} from '@sigcurve/stat-core/schema';

// ============================================================================
// Expression language
// ============================================================================

/** Syntax tree; the custom-equation `AstNode` of stat-core is a structural subset of it. */
export type ExprNode =
  | { readonly type: 'number'; readonly value: number }
  | { readonly type: 'identifier'; readonly name: string }
  | { readonly type: 'unary'; readonly op: '+' | '-'; readonly arg: ExprNode }
  | {
      readonly type: 'binary';
      readonly op: '+' | '-' | '*' | '/' | '^';
      readonly left: ExprNode;
      readonly right: ExprNode;
    }
  | { readonly type: 'call'; readonly callee: string; readonly args: readonly ExprNode[] };

/** Helper functions that need a definition in the generated script. */
export type ModelHelperId = 'log1pexp' | 'log10expm1' | 'bernoulli' | 'dexpshape';

interface FunctionSpec {
  readonly minArgs: number;
  readonly maxArgs: number;
  readonly js: (args: readonly number[]) => number;
  readonly r: (args: readonly string[]) => string;
  readonly py: (args: readonly string[]) => string;
  readonly helper?: ModelHelperId;
  /** Only allowed in the built-in model table (not in custom equations). */
  readonly tableOnly?: boolean;
}

function jsLog1pExp(t: number): number {
  return Math.max(t, 0) + Math.log1p(Math.exp(-Math.abs(t)));
}

function jsLog10Expm1(t: number): number {
  return t > 35 ? t / Math.LN10 : Math.log10(Math.expm1(Math.min(t, 35)));
}

function jsBernoulli(u: number): number {
  if (Number.isNaN(u)) return Number.NaN;
  const em = Math.expm1(u);
  return Math.abs(u) < 1e-8 ? 1 - u / 2 : u / (em === 0 ? 1 : em);
}

function jsDexpShape(s: number, tauRise: number, tauDecay: number): number {
  if (!(tauRise > 0) || !(tauDecay > 0)) return Number.NaN;
  const a = 1 / tauRise;
  const b = 1 / tauDecay;
  const d = a - b;
  const h = (t: number): number => {
    const z = d * t;
    if (Math.abs(z) < 1e-2) {
      return Math.exp(-b * t) * t * (1 - z / 2 + (z * z) / 6 - (z * z * z) / 24 + (z * z * z * z) / 120);
    }
    return (Math.exp(-b * t) - Math.exp(-a * t)) / (d === 0 ? 1 : d);
  };
  const r = d / b;
  const tPeak = Math.abs(r) < 1e-6 ? (1 / b) * (1 - r / 2 + (r * r) / 3) : Math.log1p(r) / d;
  if (Number.isNaN(s)) return Number.NaN;
  return s <= 0 ? 0 : h(Math.max(s, 0)) / h(tPeak);
}

function fnUnary(rName: string, pyName: string, js: (v: number) => number, tableOnly = false): FunctionSpec {
  return {
    minArgs: 1,
    maxArgs: 1,
    js: ([a]) => js(a!),
    r: ([a]) => `${rName}(${a})`,
    py: ([a]) => `${pyName}(${a})`,
    ...(tableOnly ? { tableOnly } : {}),
  };
}

function jsMinMax(args: readonly number[], pickLess: boolean): number {
  let m = args[0]!;
  for (let i = 1; i < args.length; i++) {
    const v = args[i]!;
    if (Number.isNaN(v)) return Number.NaN;
    if (pickLess ? v < m : v > m) m = v;
  }
  return m;
}

function pyNested(fn: string, args: readonly string[]): string {
  let out = args[0]!;
  for (let i = 1; i < args.length; i++) out = `${fn}(${out}, ${args[i]})`;
  return out;
}

const FUNCTION_DEFS: Record<string, FunctionSpec> = {
  exp: fnUnary('exp', 'np.exp', Math.exp),
  ln: fnUnary('log', 'np.log', Math.log),
  log: fnUnary('log', 'np.log', Math.log),
  log10: fnUnary('log10', 'np.log10', Math.log10),
  log2: fnUnary('log2', 'np.log2', Math.log2),
  sqrt: fnUnary('sqrt', 'np.sqrt', Math.sqrt),
  abs: fnUnary('abs', 'np.abs', Math.abs),
  sin: fnUnary('sin', 'np.sin', Math.sin),
  cos: fnUnary('cos', 'np.cos', Math.cos),
  tan: fnUnary('tan', 'np.tan', Math.tan),
  asin: fnUnary('asin', 'np.arcsin', Math.asin),
  acos: fnUnary('acos', 'np.arccos', Math.acos),
  atan: fnUnary('atan', 'np.arctan', Math.atan),
  arcsin: fnUnary('asin', 'np.arcsin', Math.asin),
  arccos: fnUnary('acos', 'np.arccos', Math.acos),
  arctan: fnUnary('atan', 'np.arctan', Math.atan),
  sinh: fnUnary('sinh', 'np.sinh', Math.sinh),
  cosh: fnUnary('cosh', 'np.cosh', Math.cosh),
  tanh: fnUnary('tanh', 'np.tanh', Math.tanh),
  sign: fnUnary('sign', 'np.sign', Math.sign),
  floor: fnUnary('floor', 'np.floor', Math.floor),
  ceil: fnUnary('ceiling', 'np.ceil', Math.ceil),
  // JavaScript Math.round rounds halves up; R round() and np.round() round halves to even.
  round: {
    minArgs: 1,
    maxArgs: 1,
    js: ([a]) => Math.round(a!),
    r: ([a]) => `floor(${a} + 0.5)`,
    py: ([a]) => `np.floor(${a} + 0.5)`,
  },
  // pow(a, b) is rewritten to a ^ b before translation; this entry is for evaluation and arity.
  pow: {
    minArgs: 2,
    maxArgs: 2,
    js: ([a, b]) => Math.pow(a!, b!),
    r: ([a, b]) => `(${a})^(${b})`,
    py: ([a, b]) => `(${a}) ** (${b})`,
  },
  min: {
    minArgs: 1,
    maxArgs: 64,
    js: (args) => jsMinMax(args, true),
    r: (args) => (args.length === 1 ? args[0]! : `pmin(${args.join(', ')})`),
    py: (args) => pyNested('np.minimum', args),
  },
  max: {
    minArgs: 1,
    maxArgs: 64,
    js: (args) => jsMinMax(args, false),
    r: (args) => (args.length === 1 ? args[0]! : `pmax(${args.join(', ')})`),
    py: (args) => pyNested('np.maximum', args),
  },
  // exp() capped at exp(700), as the app's models do, so trial steps never overflow to Inf.
  sexp: {
    ...fnUnary('exp', 'np.exp', (t) => Math.exp(Math.min(t, 700)), true),
    r: ([a]) => `exp(pmin(${a}, 700))`,
    py: ([a]) => `np.exp(np.minimum(${a}, 700.0))`,
  },
  // pos(v): v where v > 0, else NaN; marks where the app's model is undefined (e.g. a time constant <= 0).
  pos: {
    ...fnUnary('pos', 'pos', (v) => (v > 0 ? v : Number.NaN), true),
    r: ([a]) => `ifelse(${a} > 0, ${a}, NaN)`,
    py: ([a]) => `np.where(${a} > 0, ${a}, np.nan)`,
  },
  expm1: fnUnary('expm1', 'np.expm1', Math.expm1, true),
  log1p: fnUnary('log1p', 'np.log1p', Math.log1p, true),
  log1pexp: { ...fnUnary('sc_log1pexp', 'sc_log1pexp', jsLog1pExp, true), helper: 'log1pexp' },
  log10expm1: { ...fnUnary('sc_log10expm1', 'sc_log10expm1', jsLog10Expm1, true), helper: 'log10expm1' },
  bernoulli: { ...fnUnary('sc_bernoulli', 'sc_bernoulli', jsBernoulli, true), helper: 'bernoulli' },
  dexpshape: {
    minArgs: 3,
    maxArgs: 3,
    js: ([s, tr, td]) => jsDexpShape(s!, tr!, td!),
    r: (args) => `sc_dexpshape(${args.join(', ')})`,
    py: (args) => `sc_dexpshape(${args.join(', ')})`,
    helper: 'dexpshape',
    tableOnly: true,
  },
};

const FUNCTIONS: Readonly<Record<string, FunctionSpec>> = Object.freeze(
  Object.assign(Object.create(null) as Record<string, FunctionSpec>, FUNCTION_DEFS),
);

export class ModelExpressionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ModelExpressionError';
  }
}

/** Recursive-descent parser with the precedence rules of the custom-equation parser. */
class ExpressionParser {
  private pos = 0;

  constructor(
    private readonly tokens: readonly Token[],
    private readonly source: string,
  ) {}

  parse(): ExprNode {
    const node = this.additive();
    const tok = this.peek();
    if (tok.kind !== 'eof') throw this.error(`unexpected "${tok.text}"`);
    return node;
  }

  private peek(): Token {
    return this.tokens[Math.min(this.pos, this.tokens.length - 1)]!;
  }

  private next(): Token {
    const tok = this.peek();
    if (this.pos < this.tokens.length - 1) this.pos++;
    return tok;
  }

  private error(msg: string): ModelExpressionError {
    return new ModelExpressionError(`${msg} in "${this.source}"`);
  }

  private additive(): ExprNode {
    let left = this.multiplicative();
    while (this.peek().kind === 'plus' || this.peek().kind === 'minus') {
      const op = this.next().kind === 'plus' ? '+' : '-';
      left = { type: 'binary', op, left, right: this.multiplicative() };
    }
    return left;
  }

  private multiplicative(): ExprNode {
    let left = this.unary();
    while (this.peek().kind === 'star' || this.peek().kind === 'slash') {
      const op = this.next().kind === 'star' ? '*' : '/';
      left = { type: 'binary', op, left, right: this.unary() };
    }
    return left;
  }

  private unary(): ExprNode {
    const tok = this.peek();
    if (tok.kind === 'plus' || tok.kind === 'minus') {
      this.next();
      return { type: 'unary', op: tok.kind === 'plus' ? '+' : '-', arg: this.unary() };
    }
    return this.power();
  }

  private power(): ExprNode {
    const base = this.primary();
    if (this.peek().kind === 'caret') {
      this.next();
      return { type: 'binary', op: '^', left: base, right: this.unary() };
    }
    return base;
  }

  private primary(): ExprNode {
    const tok = this.next();
    if (tok.kind === 'number') return { type: 'number', value: tok.value! };
    if (tok.kind === 'lparen') {
      const inner = this.additive();
      if (this.next().kind !== 'rparen') throw this.error('missing ")"');
      return inner;
    }
    if (tok.kind === 'ident') {
      if (this.peek().kind !== 'lparen') return { type: 'identifier', name: tok.text };
      this.next();
      const callee = tok.text.toLowerCase();
      if (!Object.prototype.hasOwnProperty.call(FUNCTIONS, callee)) {
        throw this.error(`unknown function "${tok.text}"`);
      }
      const args: ExprNode[] = [];
      if (this.peek().kind !== 'rparen') {
        args.push(this.additive());
        while (this.peek().kind === 'comma') {
          this.next();
          args.push(this.additive());
        }
      }
      if (this.next().kind !== 'rparen') throw this.error(`missing ")" after arguments of ${tok.text}`);
      const spec = FUNCTIONS[callee]!;
      if (args.length < spec.minArgs || args.length > spec.maxArgs) {
        throw this.error(`${tok.text} takes ${spec.minArgs}..${spec.maxArgs} argument(s)`);
      }
      return { type: 'call', callee, args };
    }
    throw this.error(`unexpected "${tok.text || 'end of expression'}"`);
  }
}

/** Parse an expression of the model table (custom-equation syntax plus the helper functions). */
export function parseModelExpression(source: string): ExprNode {
  return new ExpressionParser(tokenizeExpression(source), source).parse();
}

/** Rewrite pow(a, b) as a ^ b so translation applies one set of precedence rules. */
function normalize(node: ExprNode): ExprNode {
  switch (node.type) {
    case 'number':
    case 'identifier':
      return node;
    case 'unary':
      return { type: 'unary', op: node.op, arg: normalize(node.arg) };
    case 'binary':
      return { type: 'binary', op: node.op, left: normalize(node.left), right: normalize(node.right) };
    case 'call': {
      const args = node.args.map(normalize);
      if (node.callee === 'pow' && args.length === 2) {
        return { type: 'binary', op: '^', left: args[0]!, right: args[1]! };
      }
      return { type: 'call', callee: node.callee, args };
    }
  }
}

/** Custom equations read `log(x)` as log10(x) (stat-core custom-ast); the model table uses `log` = ln. */
function customLogToLog10(node: ExprNode): ExprNode {
  switch (node.type) {
    case 'number':
    case 'identifier':
      return node;
    case 'unary':
      return { type: 'unary', op: node.op, arg: customLogToLog10(node.arg) };
    case 'binary':
      return { type: 'binary', op: node.op, left: customLogToLog10(node.left), right: customLogToLog10(node.right) };
    case 'call':
      return { type: 'call', callee: node.callee === 'log' ? 'log10' : node.callee, args: node.args.map(customLogToLog10) };
  }
}

type Lang = 'r' | 'py';

const PREC_ADD = 1;
const PREC_MUL = 2;
const PREC_UNARY = 3;
const PREC_POW = 4;
const PREC_ATOM = 5;

function formatLiteral(value: number, lang: Lang): string {
  const s = String(value);
  return lang === 'py' && /^\d+$/.test(s) ? `${s}.0` : s;
}

/**
 * Translate a syntax tree to R or Python source. `ident` maps an identifier to its source text
 * (parameter, intermediate quantity, independent variable or constant) and throws when unknown.
 */
function emit(node: ExprNode, lang: Lang, ident: (name: string) => string): { text: string; prec: number } {
  const wrap = (child: ExprNode, min: number): string => {
    const out = emit(child, lang, ident);
    return out.prec < min ? `(${out.text})` : out.text;
  };
  switch (node.type) {
    case 'number':
      return { text: formatLiteral(node.value, lang), prec: PREC_ATOM };
    case 'identifier':
      return { text: ident(node.name), prec: PREC_ATOM };
    case 'unary':
      return { text: `${node.op}${wrap(node.arg, PREC_UNARY)}`, prec: PREC_UNARY };
    case 'binary': {
      if (node.op === '^') {
        const op = lang === 'r' ? '^' : ' ** ';
        return { text: `${wrap(node.left, PREC_ATOM)}${op}${wrap(node.right, PREC_UNARY)}`, prec: PREC_POW };
      }
      const prec = node.op === '+' || node.op === '-' ? PREC_ADD : PREC_MUL;
      return {
        text: `${wrap(node.left, prec)} ${node.op} ${wrap(node.right, prec + 1)}`,
        prec,
      };
    }
    case 'call': {
      const spec = FUNCTIONS[node.callee];
      if (!spec) throw new ModelExpressionError(`unknown function "${node.callee}"`);
      const args = node.args.map((a) => emit(a, lang, ident).text);
      return { text: lang === 'r' ? spec.r(args) : spec.py(args), prec: PREC_ATOM };
    }
  }
}

/** Evaluate a syntax tree in JavaScript (used to check the table against the app's models). */
export function evaluateExpressionTree(node: ExprNode, env: Readonly<Record<string, number>>): number {
  switch (node.type) {
    case 'number':
      return node.value;
    case 'identifier': {
      if (Object.prototype.hasOwnProperty.call(env, node.name)) return env[node.name]!;
      if (node.name === 'pi' || node.name === 'PI') return Math.PI;
      if (node.name === 'e') return Math.E;
      return Number.NaN;
    }
    case 'unary': {
      const v = evaluateExpressionTree(node.arg, env);
      return node.op === '-' ? -v : v;
    }
    case 'binary':
      return applyBinary(node.op, evaluateExpressionTree(node.left, env), evaluateExpressionTree(node.right, env));
    case 'call': {
      const spec = FUNCTIONS[node.callee];
      if (!spec) return Number.NaN;
      return spec.js(node.args.map((a) => evaluateExpressionTree(a, env)));
    }
  }
}

function applyBinary(op: '+' | '-' | '*' | '/' | '^', l: number, r: number): number {
  switch (op) {
    case '+':
      return l + r;
    case '-':
      return l - r;
    case '*':
      return l * r;
    case '/':
      return l / r;
    case '^':
      return Math.pow(l, r);
  }
}

function collectHelpers(node: ExprNode, out: Set<ModelHelperId>): void {
  switch (node.type) {
    case 'unary':
      collectHelpers(node.arg, out);
      return;
    case 'binary':
      collectHelpers(node.left, out);
      collectHelpers(node.right, out);
      return;
    case 'call': {
      const helper = FUNCTIONS[node.callee]?.helper;
      if (helper) out.add(helper);
      for (const a of node.args) collectHelpers(a, out);
      return;
    }
    default:
      return;
  }
}

function collectIdentifiers(node: ExprNode, out: Set<string>): void {
  switch (node.type) {
    case 'identifier':
      out.add(node.name);
      return;
    case 'unary':
      collectIdentifiers(node.arg, out);
      return;
    case 'binary':
      collectIdentifiers(node.left, out);
      collectIdentifiers(node.right, out);
      return;
    case 'call':
      for (const a of node.args) collectIdentifiers(a, out);
      return;
    default:
      return;
  }
}

function hasTableOnlyCall(node: ExprNode): string | null {
  switch (node.type) {
    case 'unary':
      return hasTableOnlyCall(node.arg);
    case 'binary':
      return hasTableOnlyCall(node.left) ?? hasTableOnlyCall(node.right);
    case 'call': {
      if (FUNCTIONS[node.callee]?.tableOnly) return node.callee;
      for (const a of node.args) {
        const found = hasTableOnlyCall(a);
        if (found) return found;
      }
      return null;
    }
    default:
      return null;
  }
}

// ============================================================================
// Model table
// ============================================================================

export interface ModelExpressionEntry {
  /** Intermediate quantities (name ends in "_"), evaluated in order before `expr`. */
  readonly lets?: ReadonlyArray<readonly [string, string]>;
  /** Y as a function of `x` and the model's parameters (the app's parameter names). */
  readonly expr: string;
}

/** RT/F in mV at TempC (°C), with the CODATA 2018 gas and Faraday constants the app uses. */
const THERMAL_VOLTAGE_MV = '1000 * 8.314462618 * (TempC + 273.15) / 96485.33212';
const FARADAY = '96485.33212';

/**
 * Every built-in model, keyed by catalog id (`EquationDefinition.id`). The expressions follow the
 * app's `evaluate()` functions, including their numerically stable forms and the way each
 * handles X <= 0 or a time origin (`max(x - T0, 0)`).
 */
export const MODEL_EXPRESSIONS: Readonly<Record<string, ModelExpressionEntry>> = Object.freeze({
  // ---------- Dose-response ----------
  dose_response_4pl_log_agonist: { expr: 'Bottom + (Top - Bottom) / (1 + 10^((LogEC50 - x) * HillSlope))' },
  dose_response_4pl_log_inhibitor: { expr: 'Bottom + (Top - Bottom) / (1 + 10^((LogIC50 - x) * HillSlope))' },
  dose_response_3pl_log_agonist: { expr: 'Bottom + (Top - Bottom) / (1 + 10^(LogEC50 - x))' },
  dose_response_3pl_log_inhibitor: { expr: 'Bottom + (Top - Bottom) / (1 + 10^(x - LogIC50))' },
  dose_response_4pl_normalized_agonist: { expr: '100 / (1 + 10^((LogEC50 - x) * HillSlope))' },
  dose_response_4pl_normalized_inhibitor: { expr: '100 / (1 + 10^((LogIC50 - x) * HillSlope))' },
  dose_response_3pl_normalized_agonist: { expr: '100 / (1 + 10^(LogEC50 - x))' },
  dose_response_3pl_normalized_inhibitor: { expr: '100 / (1 + 10^(x - LogIC50))' },
  dose_response_4pl_linear_agonist: {
    lets: [['domain_', '0 * pos(EC50)']],
    expr: 'domain_ + Bottom + (Top - Bottom) / (1 + (EC50 / max(x, 0))^HillSlope)',
  },
  dose_response_4pl_linear_inhibitor: {
    lets: [['domain_', '0 * pos(IC50)']],
    expr: 'domain_ + Bottom + (Top - Bottom) / (1 + (max(x, 0) / IC50)^HillSlope)',
  },
  dose_response_5pl: {
    lets: [['log_xb_', 'LogEC50 + log10expm1(log(2) / S) / HillSlope']],
    expr: 'Bottom + (Top - Bottom) * exp(-S * log1pexp((log_xb_ - x) * HillSlope * log(10)))',
  },
  dose_response_biphasic: {
    expr: 'Bottom + (Top - Bottom) * (Frac / (1 + 10^((LogEC50_1 - x) * nH1)) + (1 - Frac) / (1 + 10^((LogEC50_2 - x) * nH2)))',
  },
  dose_response_bell_shaped: {
    // The app rejects crossed limbs (LogEC50_2 < LogEC50_1): sqrt() of a negative is NaN.
    lets: [['limb_order_', '0 * sqrt(LogEC50_2 - LogEC50_1)']],
    expr: 'limb_order_ + Dip + (Plateau1 - Dip) / (1 + 10^((LogEC50_1 - x) * nH1)) + (Plateau2 - Dip) / (1 + 10^((x - LogEC50_2) * nH2))',
  },
  gaddum_schild_ec50_shift: {
    lets: [['log_ec_', 'LogEC50 + log1pexp(SchildSlope * (log10(Antag) + pA2) * log(10)) / log(10)']],
    expr: 'Bottom + (Top - Bottom) / (1 + 10^((log_ec_ - x) * HillSlope))',
  },
  // ---------- Enzyme kinetics ----------
  michaelis_menten: { expr: 'Vmax * x / (Km + x)' },
  allosteric_sigmoidal: {
    lets: [['domain_', '0 * pos(Khalf) * pos(h)']],
    expr: 'domain_ + Vmax / (1 + (Khalf / max(x, 0))^h)',
  },
  competitive_inhibition: { expr: 'Vmax * x / (Km * (1 + I / Ki) + x)' },
  noncompetitive_inhibition: { expr: 'Vmax / (1 + I / Ki) * x / (Km + x)' },
  uncompetitive_inhibition: { expr: 'Vmax * x / (Km + x * (1 + I / AlphaKi))' },
  mixed_inhibition: {
    lets: [['den_alpha_', '1 + I / (Alpha * Ki)']],
    expr: 'Vmax / den_alpha_ * x / (Km * (1 + I / Ki) / den_alpha_ + x)',
  },
  substrate_inhibition: { expr: 'Vmax * x / (Km + x * (1 + x / Ki))' },
  kcat_enzyme: { expr: 'Et * kcat * x / (Km + x)' },
  morrison_tight_binding: {
    // The app's model is undefined (NaN) for X < 0, S < 0 or Et, Ki, Km <= 0.
    lets: [
      ['domain_', '0 * sqrt(x) * sqrt(S) * pos(Et) * pos(Ki) * pos(Km)'],
      ['ki_app_', 'Ki * (1 + S / Km)'],
      ['disc_', '(Et - x)^2 + ki_app_ * (2 * (Et + x) + ki_app_)'],
    ],
    expr: 'domain_ + V0 * (1 - 2 * x / (Et + x + ki_app_ + sqrt(max(disc_, 0))))',
  },
  // ---------- Receptor binding ----------
  binding_one_site_specific: { expr: 'Bmax * x / (Kd + x)' },
  binding_one_site_total: { expr: 'Bmax * x / (Kd + x) + NS * x + Background' },
  binding_two_site_specific: { expr: 'BmaxHi * x / (KdHi + x) + BmaxLo * x / (KdLo + x)' },
  binding_competitive_one_site_ki: {
    lets: [['log_ic50_', 'LogKi + log10(1 + HotNM / HotKdNM)']],
    expr: 'Bottom + (Top - Bottom) / (1 + 10^(x - log_ic50_))',
  },
  binding_competitive_two_site_ki: {
    lets: [['shift_', 'log10(1 + HotNM / HotKdNM)']],
    expr: 'Bottom + (Top - Bottom) * (FractionHi / (1 + 10^(x - (LogKiHi + shift_))) + (1 - FractionHi) / (1 + 10^(x - (LogKiLo + shift_))))',
  },
  binding_association_kinetics: {
    lets: [['kob_', 'kon * L + koff']],
    expr: 'Bmax * L / (L + koff / kon) * (1 - sexp(-kob_ * x))',
  },
  binding_dissociation_kinetics: { expr: '(Y0 - NS) * sexp(-koff * x) + NS' },
  // ---------- Exponentials and growth ----------
  one_phase_decay: { expr: '(Y0 - Plateau) * sexp(-K * x) + Plateau' },
  two_phase_decay: {
    expr: 'Plateau + (Y0 - Plateau) * (PercentFast * 0.01) * sexp(-KFast * x) + (Y0 - Plateau) * (1 - PercentFast * 0.01) * sexp(-KSlow * x)',
  },
  three_phase_decay: {
    expr: 'Plateau + SpanFast * sexp(-KFast * x) + SpanMedium * sexp(-KMedium * x) + SpanSlow * sexp(-KSlow * x)',
  },
  one_phase_association: { expr: 'Y0 + (Plateau - Y0) * (1 - sexp(-K * x))' },
  two_phase_association: { expr: 'Y0 + SpanFast * (1 - sexp(-KFast * x)) + SpanSlow * (1 - sexp(-KSlow * x))' },
  plateau_then_decay: { expr: 'Plateau + (Y0 - Plateau) * sexp(-K * max(x - X0, 0))' },
  plateau_then_association: { expr: 'Y0 + (Plateau - Y0) * (1 - sexp(-K * max(x - X0, 0)))' },
  exponential_growth: { expr: 'Y0 * sexp(k * x)' },
  logistic_growth: { expr: 'YM * Y0 / ((YM - Y0) * sexp(-k * x) + Y0)' },
  gompertz_growth: {
    lets: [['domain_', '0 * pos(YM) * pos(Y0)']],
    expr: 'domain_ + YM * sexp(log(Y0 / YM) * sexp(-k * x))',
  },
  richards_growth: {
    lets: [['domain_', '0 * pos(YM) * pos(nu)']],
    expr: 'domain_ + YM * sexp(-log1pexp(-k * (x - Xmid)) / nu)',
  },
  // ---------- Peaks ----------
  gaussian_peak: { expr: 'Amplitude * sexp(-0.5 * ((x - Mean) / SD)^2)' },
  lorentzian_peak: { expr: 'Amplitude / (1 + ((x - Center) / Width)^2)' },
  // ---------- Linear and polynomial ----------
  simple_linear: { expr: 'Slope * x + YIntercept' },
  polynomial_quadratic: { expr: 'B0 + B1 * x + B2 * x^2' },
  polynomial_cubic: { expr: 'B0 + B1 * x + B2 * x^2 + B3 * x^3' },
  // ---------- Voltage dependence (x = membrane potential, mV) ----------
  boltzmann_activation: { expr: 'Bottom + (Top - Bottom) / (1 + exp((Vhalf - x) / k))' },
  boltzmann_activation_normalized: { expr: 'Bottom + (Top - Bottom) / (1 + exp((Vhalf - x) / k))' },
  boltzmann_inactivation: { expr: 'Bottom + (Top - Bottom) / (1 + exp((x - Vhalf) / k))' },
  boltzmann_inactivation_normalized: { expr: 'Bottom + (Top - Bottom) / (1 + exp((x - Vhalf) / k))' },
  double_boltzmann_activation: {
    expr: 'Bottom + (Top - Bottom) * (Fraction1 / (1 + exp((Vhalf1 - x) / k1)) + (1 - Fraction1) / (1 + exp((Vhalf2 - x) / k2)))',
  },
  linear_iv_reversal: { expr: 'G * (x - Erev)' },
  boltzmann_iv: { expr: 'Gmax * (x - Erev) / (1 + exp((Vhalf - x) / k))' },
  // GHK current written with the Bernoulli function B(u) = u / (exp(u) - 1), finite at 0 mV.
  ghk_current: {
    lets: [
      ['vt_', THERMAL_VOLTAGE_MV],
      ['u_', 'z * x / vt_'],
    ],
    expr: `P * z * ${FARADAY} * (Ci * bernoulli(-u_) - Co * bernoulli(u_))`,
  },
  ghk_boltzmann_iv: {
    lets: [
      ['vt_', THERMAL_VOLTAGE_MV],
      ['u_', 'z * x / vt_'],
    ],
    expr: `Pmax / (1 + exp((Vhalf - x) / k)) * z * ${FARADAY} * (Ci * bernoulli(-u_) - Co * bernoulli(u_))`,
  },
  woodhull_block_fraction: {
    lets: [
      ['domain_', '0 * pos(Kd0) * sqrt(Blocker)'],
      ['vt_', THERMAL_VOLTAGE_MV],
    ],
    expr: 'domain_ + 1 / (1 + Blocker / Kd0 * exp(-Side * zDelta * x / vt_))',
  },
  woodhull_block_iv: {
    lets: [
      ['domain_', '0 * pos(Kd0) * sqrt(Blocker)'],
      ['vt_', THERMAL_VOLTAGE_MV],
    ],
    expr: 'domain_ + Gmax * (x - Erev) / (1 + Blocker / Kd0 * exp(-Side * zDelta * x / vt_))',
  },
  // ---------- Time course (x = time) ----------
  hodgkin_huxley_current: {
    lets: [
      ['domain_', '0 * pos(TauM) * pos(TauH)'],
      ['s_', 'max(x - T0, 0)'],
    ],
    expr: 'domain_ + Baseline + A * (1 - exp(-s_ / TauM))^N * exp(-s_ / TauH)',
  },
  recovery_from_inactivation: {
    lets: [['domain_', '0 * pos(Tau)']],
    expr: 'domain_ + Plateau - (Plateau - Y0) * sexp(-x / Tau)',
  },
  synaptic_alpha: {
    lets: [
      ['domain_', '0 * pos(Tau)'],
      ['s_', 'max(x - T0, 0) / Tau'],
    ],
    expr: 'domain_ + Baseline + A * s_ * exp(1 - s_)',
  },
  synaptic_double_exponential: { expr: 'Baseline + A * dexpshape(x - T0, TauRise, TauDecay)' },
  calcium_transient: {
    lets: [
      ['domain_', '0 * pos(TauRise) * pos(TauDecay)'],
      ['s_', 'max(x - T0, 0)'],
    ],
    expr: 'domain_ + Baseline + A * (1 - exp(-s_ / TauRise)) * exp(-s_ / TauDecay)',
  },
  bleach_corrected_decay: {
    lets: [['domain_', '0 * pos(Tau) * pos(TauBleach)']],
    expr: 'domain_ + A * sexp(-x / Tau) + B * sexp(-x / TauBleach) + C',
  },
  frap_recovery: {
    lets: [['domain_', '0 * pos(Tau)']],
    expr: 'domain_ + Ymax - (Ymax - Y0) * sexp(-x / Tau)',
  },
  frap_recovery_two_phase: {
    lets: [['domain_', '0 * pos(Tau1) * pos(Tau2)']],
    expr: 'domain_ + Y0 + (Ymax - Y0) * (Fraction1 * (1 - sexp(-x / Tau1)) + (1 - Fraction1) * (1 - sexp(-x / Tau2)))',
  },
  // ---------- Concentration (x = concentration) ----------
  hill_calcium: {
    lets: [['domain_', '0 * pos(Kd)']],
    expr: 'domain_ + Bottom + (Top - Bottom) / (1 + (Kd / max(x, 0))^n)',
  },
  calcium_ratio_calibration: {
    lets: [
      ['domain_', '0 * pos(Kd * Beta)'],
      ['c_', 'max(x, 0)'],
    ],
    expr: 'domain_ + Rmin + (Rmax - Rmin) * c_ / (c_ + Kd * Beta)',
  },
  calcium_single_wavelength_calibration: {
    lets: [
      ['domain_', '0 * pos(Kd)'],
      ['c_', 'max(x, 0)'],
    ],
    expr: 'domain_ + Fmin + (Fmax - Fmin) * c_ / (c_ + Kd)',
  },
  ghk_permeability_ratio: {
    lets: [
      ['vt_', THERMAL_VOLTAGE_MV],
      ['bo_eff_', 'max(Bo - Subst * x, 0)'],
    ],
    expr: 'vt_ / z * log(pos(x + PRatio * bo_eff_) / pos(Ai + PRatio * Bi))',
  },
  ghk_permeability_ratio_log: {
    lets: [
      ['vt_', THERMAL_VOLTAGE_MV],
      ['a_', '10^x'],
      ['bo_eff_', 'max(Bo - Subst * a_, 0)'],
    ],
    expr: 'vt_ / z * log(pos(a_ + PRatio * bo_eff_) / pos(Ai + PRatio * Bi))',
  },
} satisfies Record<string, ModelExpressionEntry>);

interface ParsedEntry {
  readonly lets: ReadonlyArray<{ readonly name: string; readonly node: ExprNode }>;
  readonly body: ExprNode;
}

const parsedEntryCache = new Map<string, ParsedEntry>();

function parsedEntry(catalogId: string): ParsedEntry | undefined {
  const cached = parsedEntryCache.get(catalogId);
  if (cached) return cached;
  if (!Object.prototype.hasOwnProperty.call(MODEL_EXPRESSIONS, catalogId)) return undefined;
  const entry = MODEL_EXPRESSIONS[catalogId]!;
  const parsed: ParsedEntry = {
    lets: (entry.lets ?? []).map(([name, src]) => ({ name, node: normalize(parseModelExpression(src)) })),
    body: normalize(parseModelExpression(entry.expr)),
  };
  parsedEntryCache.set(catalogId, parsed);
  return parsed;
}

/**
 * Evaluate a table entry at one x with named parameter values (JavaScript; for checking the
 * table against the app's `evaluate()`).
 */
export function evaluateModelEntry(
  catalogId: string,
  x: number,
  params: Readonly<Record<string, number>>,
): number {
  const entry = parsedEntry(catalogId);
  if (!entry) throw new ModelExpressionError(`no expression for "${catalogId}"`);
  const env: Record<string, number> = { ...params, x };
  for (const l of entry.lets) env[l.name] = evaluateExpressionTree(l.node, env);
  return evaluateExpressionTree(entry.body, env);
}

// ============================================================================
// Identifiers
// ============================================================================

const R_RESERVED = [
  'if', 'else', 'repeat', 'while', 'function', 'for', 'next', 'break', 'TRUE', 'FALSE', 'NULL',
  'Inf', 'NaN', 'NA', 'NA_integer_', 'NA_real_', 'NA_character_', 'NA_complex_', 'in',
];
const PY_RESERVED = [
  'False', 'None', 'True', 'and', 'as', 'assert', 'async', 'await', 'break', 'class', 'continue',
  'def', 'del', 'elif', 'else', 'except', 'finally', 'for', 'from', 'global', 'if', 'import', 'in',
  'is', 'lambda', 'nonlocal', 'not', 'or', 'pass', 'raise', 'return', 'try', 'while', 'with', 'yield',
];
/** Names the generated model and fit code uses itself. */
const SCRIPT_NAMES = ['x', 'y', 'w', 'w_fit', 'p', 'np', 'out_', 'model_full', 'model_fn'];
const RESERVED_IDENTIFIERS: ReadonlySet<string> = new Set([...R_RESERVED, ...PY_RESERVED, ...SCRIPT_NAMES]);

/**
 * A parameter name as a valid R and Python identifier: unchanged when it already is one, else
 * with invalid characters replaced, a `p` prefix when it does not start with a letter, and a
 * trailing `_` when it is a reserved word or a name the generated code uses.
 */
export function sanitizeParameterIdentifier(name: string, taken: ReadonlySet<string> = new Set()): string {
  let id = name.replace(/[^A-Za-z0-9_]/g, '_');
  if (!/^[A-Za-z]/.test(id)) id = `p${id}`;
  while (RESERVED_IDENTIFIERS.has(id) || taken.has(id)) id = `${id}_`;
  return id;
}

/** The built-in model's expression in R or Python, with lets, as it appears in generated code. */
export function renderCatalogExpression(
  catalogId: string,
  lang: 'r' | 'python',
): { readonly lets: readonly string[]; readonly expr: string } {
  const eq = getEquation(catalogId);
  const entry = parsedEntry(catalogId);
  if (!eq || !entry) throw new ModelExpressionError(`no expression for "${catalogId}"`);
  const idents = buildIdentifierMap(eq.parameters.map((p) => p.name));
  const resolve = makeResolver(idents, entry.lets.map((l) => l.name), ['x'], lang === 'r' ? 'r' : 'py');
  const l: Lang = lang === 'r' ? 'r' : 'py';
  return {
    lets: entry.lets.map((e) => `${e.name} ${l === 'r' ? '<-' : '='} ${emit(e.node, l, resolve).text}`),
    expr: emit(entry.body, l, resolve).text,
  };
}

function buildIdentifierMap(names: readonly string[]): Map<string, string> {
  const out = new Map<string, string>();
  const taken = new Set<string>();
  for (const name of names) {
    const id = sanitizeParameterIdentifier(name, taken);
    taken.add(id);
    out.set(name, id);
  }
  return out;
}

function makeResolver(
  params: ReadonlyMap<string, string>,
  lets: readonly string[],
  independent: readonly string[],
  lang: Lang,
): (name: string) => string {
  const letSet = new Set(lets);
  const indepSet = new Set(independent);
  return (name: string): string => {
    const p = params.get(name);
    if (p !== undefined) return p;
    if (letSet.has(name)) return name;
    if (indepSet.has(name)) return 'x';
    if (name === 'pi' || name === 'PI') return lang === 'r' ? 'pi' : 'np.pi';
    if (name === 'e') return lang === 'r' ? 'exp(1)' : 'np.e';
    throw new ModelExpressionError(`unknown name "${name}"`);
  };
}

// ============================================================================
// Export plan
// ============================================================================

export interface ExportParameter {
  /** The app's parameter name (used for labels and in fit records). */
  readonly name: string;
  /** Valid R / Python identifier for the parameter. */
  readonly ident: string;
  /** Value it is held at, or null when it is fitted. */
  readonly fixed: number | null;
  readonly lower: number;
  readonly upper: number;
}

export interface ExportRegularization {
  readonly kind: 'ridge' | 'lasso';
  /** Penalized parameters, as indices into the free parameters. */
  readonly terms: ReadonlyArray<{ readonly freeIndex: number; readonly name: string; readonly target: number; readonly scale: number }>;
  /** λ for every series (user-set), or null when λ comes from the app per series. */
  readonly lambda: number | null;
  /** λ the app chose by cross-validation, per series name. */
  readonly lambdaBySeries: ReadonlyArray<{ readonly series: string; readonly lambda: number }>;
}

export interface GenericNonlinearModel {
  /** The analysis spec's equation id (written to parity_summary). */
  readonly equationId: string;
  /** Catalog id of the built-in model, or null for a custom equation. */
  readonly catalogId: string | null;
  readonly displayName: string;
  readonly formula: string;
  readonly params: readonly ExportParameter[];
  readonly free: readonly ExportParameter[];
  readonly helpers: readonly ModelHelperId[];
  /** R and Python source of `model_full(x, <all parameters>)`. */
  readonly modelFunctionR: readonly string[];
  readonly modelFunctionPython: readonly string[];
  /** Start values for the free parameters, per series and as a fallback. */
  readonly startBySeries: ReadonlyArray<{ readonly series: string; readonly values: readonly number[] }>;
  readonly startDefault: readonly number[];
  /** Where the start values come from, for the generated comment. */
  readonly startSource: 'app_estimates' | 'app_initial_estimates';
  /** Series names to fit, or null for all series. */
  readonly fitSeries: readonly string[] | null;
  readonly regularization: ExportRegularization | null;
  /** Plain-language notes on what the script does differently from the app. */
  readonly notes: readonly string[];
}

export type NonlinearExportPlan =
  | { readonly kind: 'generic'; readonly model: GenericNonlinearModel }
  | { readonly kind: 'unsupported'; readonly equationId: string; readonly reason: string };

/** Equation ids that keep a dedicated (hand-written) exporter branch when nothing is constrained. */
const SIGMOID_ROUTE_IDS: ReadonlySet<string> = new Set([
  'log_agonist_4pl',
  'log_inhibitor_4pl',
  'log_agonist_3pl',
  'log_inhibitor_3pl',
  'log_agonist_4pl_norm',
  'log_inhibitor_4pl_norm',
  'asymmetric_5pl',
]);

export type NonlinearExportRoute =
  | 'linear'
  | 'deming'
  | 'passing_bablok'
  | 'hyperbola'
  | 'one_phase_decay'
  | 'sigmoid'
  | 'generic';

function regularizationTerms(spec: NonlinearRegressionSpec): Array<[string, { target: number; scale: number }]> {
  return Object.entries(spec.regularization?.terms ?? {}).filter(
    ([, t]) => Number.isFinite(t.target) && Number.isFinite(t.scale) && t.scale > 0,
  );
}

function isRegularizationActive(spec: NonlinearRegressionSpec): boolean {
  const reg = spec.regularization;
  return reg !== undefined && reg.kind !== 'none' && regularizationTerms(spec).length > 0;
}

/** True when a constraint changes the fit: a held value, bounds, or a parameter shared across series. */
function hasActiveConstraints(spec: NonlinearRegressionSpec): boolean {
  return Object.values(spec.constraints ?? {}).some(
    (c) =>
      (c.mode === 'fixed' && c.value !== undefined && Number.isFinite(c.value)) ||
      (c.mode === 'bounded' && (c.min !== undefined || c.max !== undefined)) ||
      c.mode === 'shared',
  );
}

/**
 * Which exporter branch fits an XY nonlinear-regression analysis. The dedicated branches (simple
 * linear regression, Deming, Passing–Bablok, the hyperbola, one-phase decay and the log-dose
 * sigmoid family) are used only when no parameter is held, bounded or shared, no penalty is set
 * and the weights are not 1/SD^2 (which the dedicated branches do not rebuild); everything else
 * goes through the generic model fit.
 */
export function chooseNonlinearRoute(spec: NonlinearRegressionSpec | undefined): NonlinearExportRoute {
  if (!spec) return 'sigmoid';
  const id = spec.equationId;
  if (id === 'deming') return 'deming';
  if (id === 'passing_bablok') return 'passing_bablok';
  if (hasActiveConstraints(spec) || isRegularizationActive(spec) || spec.weighting === '1/SD2') return 'generic';
  if (id === 'linear') return 'linear';
  if (id === 'michaelis_menten' || id === 'one_site_specific') return 'hyperbola';
  if (id === 'one_phase_decay') return 'one_phase_decay';
  if (SIGMOID_ROUTE_IDS.has(id)) return 'sigmoid';
  return 'generic';
}

interface SeriesXY {
  readonly id: string;
  readonly name: string;
  readonly x: number[];
  readonly y: number[];
}

/** Finite (x, y) pairs of each series, with exclusions applied as the app does. */
function extractSeries(table: XYTable): SeriesXY[] {
  const isSummary = table.subcolumnFormat !== 'replicates';
  return table.series.map((s) => {
    const xs: number[] = [];
    const ys: number[] = [];
    for (let r = 0; r < table.xValues.length; r++) {
      const xv = getEffectiveCellValue(table, { columnId: '__x__', subcolumnIndex: 0, rowIndex: r });
      if (typeof xv !== 'number' || !Number.isFinite(xv)) continue;
      const nSub = isSummary ? 1 : s.subcolumns.length;
      for (let sc = 0; sc < nSub; sc++) {
        if (isCellExcluded(table, { columnId: s.id, subcolumnIndex: sc, rowIndex: r })) continue;
        const yv = getEffectiveCellValue(table, { columnId: s.id, subcolumnIndex: sc, rowIndex: r });
        if (typeof yv === 'number' && Number.isFinite(yv)) {
          xs.push(xv);
          ys.push(yv);
        }
      }
    }
    return { id: s.id, name: s.name, x: xs, y: ys };
  });
}

interface ParameterSetup {
  readonly params: Array<{ name: string; fixed: number | null; lower: number; upper: number }>;
  readonly initialValues: Record<string, number>;
  readonly shared: string[];
}

/** Held values and bounds, resolved exactly as the app's fitter does. */
function resolveParameters(eq: EquationDefinition, spec: NonlinearRegressionSpec): ParameterSetup {
  const nl: Record<string, { fixed?: number; min?: number; max?: number }> = {};
  const initialValues: Record<string, number> = {};
  const shared: string[] = [];
  for (const [name, c] of Object.entries(spec.constraints ?? {})) {
    if (c.initialGuess !== undefined && Number.isFinite(c.initialGuess)) initialValues[name] = c.initialGuess;
    if (c.mode === 'fixed' && c.value !== undefined && Number.isFinite(c.value)) {
      nl[name] = { fixed: c.value };
    } else if (c.mode === 'free') {
      nl[name] = {};
    } else if (c.mode === 'bounded') {
      nl[name] = {
        ...(c.min !== undefined ? { min: c.min } : {}),
        ...(c.max !== undefined ? { max: c.max } : {}),
      };
    } else if (c.mode === 'shared') {
      shared.push(name);
      if (c.min !== undefined || c.max !== undefined) {
        nl[name] = {
          ...(c.min !== undefined ? { min: c.min } : {}),
          ...(c.max !== undefined ? { max: c.max } : {}),
        };
      }
    }
  }
  const params = eq.parameters.map((p) => {
    const c = Object.prototype.hasOwnProperty.call(nl, p.name) ? nl[p.name] : undefined;
    if (c?.fixed !== undefined && Number.isFinite(c.fixed)) {
      return { name: p.name, fixed: c.fixed, lower: -Infinity, upper: Infinity };
    }
    if (c === undefined && p.isConstantByDefault && p.defaultFixedValue !== undefined) {
      const init = Object.prototype.hasOwnProperty.call(initialValues, p.name) ? initialValues[p.name] : undefined;
      return { name: p.name, fixed: init ?? p.defaultFixedValue, lower: -Infinity, upper: Infinity };
    }
    return {
      name: p.name,
      fixed: null,
      lower: c?.min !== undefined ? c.min : (p.defaultMin ?? -Infinity),
      upper: c?.max !== undefined ? c.max : (p.defaultMax ?? Infinity),
    };
  });
  return { params, initialValues, shared };
}

function fallbackStart(lower: number, upper: number): number {
  if (Number.isFinite(lower) && Number.isFinite(upper)) return 0.5 * (lower + upper);
  if (Number.isFinite(lower) && lower >= 1) return lower + 1;
  if (Number.isFinite(upper) && upper <= 1) return upper - 1;
  return 1;
}

function clampStart(v: number, lower: number, upper: number): number {
  if (!Number.isFinite(v)) return fallbackStart(lower, upper);
  return Math.min(Math.max(v, lower), upper);
}

function initialGuessFor(
  eq: EquationDefinition,
  x: readonly number[],
  y: readonly number[],
  overrides: Readonly<Record<string, number>>,
): number[] | null {
  try {
    const g = eq.initialGuess(x, y, overrides);
    return g.length === eq.parameters.length ? g : null;
  } catch {
    return null;
  }
}

function formatName(spec: NonlinearRegressionSpec, eq: EquationDefinition | undefined): string {
  return eq?.name ?? spec.equationId;
}

function listNames(names: readonly string[]): string {
  return names.join(', ');
}

/**
 * Resolve everything the generic fit needs for an XY nonlinear-regression analysis, or say why
 * the model cannot be exported.
 */
export function planNonlinearExport(
  table: DataTable,
  spec: NonlinearRegressionSpec,
  result?: AnalysisResult,
): NonlinearExportPlan {
  const equationId = spec.equationId;
  const unsupported = (reason: string): NonlinearExportPlan => ({ kind: 'unsupported', equationId, reason });

  // 1. The model: its parameters and syntax tree.
  let eq: EquationDefinition;
  let lets: ReadonlyArray<{ name: string; node: ExprNode }> = [];
  let body: ExprNode;
  let independent: string[] = ['x'];
  let catalogId: string | null = null;
  if (equationId === 'custom') {
    const source = spec.customExpression ?? '';
    try {
      eq = createCustomEquation({ expression: source });
      const parsed = parseExpression(source);
      const lhsArg = parsed.lhs ? /^[A-Za-z_][A-Za-z0-9_]*\(([A-Za-z_][A-Za-z0-9_]*)\)$/.exec(parsed.lhs)?.[1] : undefined;
      const indep = lhsArg ?? 'x';
      independent = indep === 'x' || indep === 'X' ? ['x', 'X'] : [indep];
      // In custom equations `log` is base 10 (as in Prism and Excel); in the model table below it
      // is the natural log, so rename it before translating.
      body = customLogToLog10(normalize(parsed.ast as ExprNode));
    } catch (err) {
      return unsupported(`the custom equation could not be read (${err instanceof Error ? err.message : String(err)})`);
    }
    const tableOnly = hasTableOnlyCall(body);
    if (tableOnly) return unsupported(`the custom equation uses "${tableOnly}", which custom equations do not support`);
  } else {
    const found = getEquation(equationId);
    if (!found) return unsupported(`"${equationId}" is not a model in this version's catalog`);
    eq = found;
    catalogId = found.id;
    const entry = parsedEntry(found.id);
    if (!entry) return unsupported(`no R or Python expression is defined for the model "${found.id}"`);
    lets = entry.lets;
    body = entry.body;
  }

  // 2. Parameters: held values, bounds, identifiers.
  const setup = resolveParameters(eq, spec);
  const identMap = buildIdentifierMap(setup.params.map((p) => p.name));
  const params: ExportParameter[] = setup.params.map((p) => ({ ...p, ident: identMap.get(p.name)! }));
  const free = params.filter((p) => p.fixed === null);

  let modelFunctionR: string[];
  let modelFunctionPython: string[];
  const helperSet = new Set<ModelHelperId>();
  try {
    const letNames = lets.map((l) => l.name);
    const used = new Set<string>();
    for (const l of lets) collectIdentifiers(l.node, used);
    collectIdentifiers(body, used);
    const rResolve = makeResolver(identMap, letNames, independent, 'r');
    const pyResolve = makeResolver(identMap, letNames, independent, 'py');
    for (const name of used) rResolve(name);
    for (const l of lets) collectHelpers(l.node, helperSet);
    collectHelpers(body, helperSet);

    const args = ['x', ...params.map((p) => p.ident)].join(', ');
    modelFunctionR = [
      `model_full <- function(${args}) {`,
      '  suppressWarnings({',
      ...lets.map((l) => `    ${l.name} <- ${emit(l.node, 'r', rResolve).text}`),
      `    out_ <- ${emit(body, 'r', rResolve).text}`,
      '  })',
      '  rep_len(as.numeric(out_), length(x))',
      '}',
    ];
    modelFunctionPython = [
      `def model_full(${args}):`,
      '    x = np.asarray(x, dtype=float)',
      ...params.map((p) => `    ${p.ident} = np.asarray(${p.ident}, dtype=float)`),
      '    with np.errstate(all="ignore"):',
      ...lets.map((l) => `        ${l.name} = ${emit(l.node, 'py', pyResolve).text}`),
      `        return np.zeros_like(x) + (${emit(body, 'py', pyResolve).text})`,
    ];
  } catch (err) {
    return unsupported(err instanceof Error ? err.message : String(err));
  }

  // 3. Series to fit and start values.
  const xyTable = table.kind === 'xy' ? table : undefined;
  const allSeries = xyTable ? extractSeries(xyTable) : [];
  const filterIds = spec.seriesIds && spec.seriesIds.length > 0 ? new Set(spec.seriesIds) : null;
  const fitted = filterIds ? allSeries.filter((s) => filterIds.has(s.id)) : allSeries;
  const fitSeries = filterIds ? fitted.map((s) => s.name) : null;

  const nlResult: NonlinearRegressionResult | undefined =
    result?.kind === 'nonlinear_regression' && result.equationId === equationId ? result : undefined;
  const fitFor = (s: SeriesXY): NonlinearSeriesFitResult | undefined =>
    nlResult?.fits.find((f) => f.seriesId === s.id) ?? nlResult?.fits.find((f) => f.seriesName === s.name);

  const overrides: Record<string, number> = { ...setup.initialValues };
  for (const p of params) if (p.fixed !== null) overrides[p.name] = p.fixed;

  const guessValues = (x: readonly number[], y: readonly number[]): number[] => {
    const g = initialGuessFor(eq, x, y, overrides);
    return free.map((p) => {
      const j = params.indexOf(p);
      return clampStart(g ? g[j]! : Number.NaN, p.lower, p.upper);
    });
  };

  let usedAppEstimates = 0;
  const startBySeries = fitted.map((s) => {
    const fit = fitFor(s);
    const guess = guessValues(s.x, s.y);
    const values = free.map((p, k) => {
      const v = fit?.parameters.find((fp) => fp.name === p.name)?.value;
      if (v !== undefined && Number.isFinite(v)) {
        usedAppEstimates++;
        return clampStart(v, p.lower, p.upper);
      }
      return guess[k]!;
    });
    return { series: s.name, values };
  });
  const pooledX = fitted.flatMap((s) => s.x);
  const pooledY = fitted.flatMap((s) => s.y);
  const startDefault = guessValues(pooledX, pooledY);

  // 4. Penalized refit and notes.
  const notes: string[] = [];
  const regActive = isRegularizationActive(spec);
  let regularization: ExportRegularization | null = null;
  if (regActive) {
    const reg = spec.regularization!;
    const kind = reg.kind === 'lasso' ? 'lasso' : 'ridge';
    const terms = regularizationTerms(spec)
      .map(([name, t]) => ({ freeIndex: free.findIndex((p) => p.name === name), name, target: t.target, scale: t.scale }))
      .filter((t) => t.freeIndex >= 0);
    const lambdaBySeries: Array<{ series: string; lambda: number }> = [];
    for (const s of fitted) {
      const lam = fitFor(s)?.regularization?.lambda;
      if (lam !== undefined && Number.isFinite(lam)) lambdaBySeries.push({ series: s.name, lambda: lam });
    }
    const label = kind === 'ridge' ? 'ridge (L2)' : 'LASSO (L1)';
    if (terms.length === 0) {
      notes.push(
        `The ${label} penalty in the app names only parameters that are held constant, so it has no effect; the script fits without it.`,
      );
    } else if (reg.autoLambda && lambdaBySeries.length === 0) {
      notes.push(
        `The app chose the ${label} penalty strength by cross-validation, and no stored result gives the value it chose, so this script fits WITHOUT the penalty: its estimates are the ordinary least-squares estimates, not pulled toward the targets (${listNames(terms.map((t) => t.name))}), and will differ from the app's. Re-run the analysis in the app and export again to include the penalty.`,
      );
    } else {
      regularization = {
        kind,
        terms,
        lambda: reg.autoLambda ? null : (reg.lambda ?? 1),
        lambdaBySeries: reg.autoLambda ? lambdaBySeries : [],
      };
      notes.push(
        kind === 'ridge'
          ? 'Penalized refit (ridge): minimizes SSR_w + lambda * sigma^2 * sum(((theta - target) / scale)^2), with sigma the residual SD of the ordinary fit, as the app does.'
          : 'Penalized refit (LASSO): minimizes SSR_w + 2 * lambda * sigma^2 * sum(|theta - target| / scale), with sigma the residual SD of the ordinary fit. The app solves this by local quadratic approximation; this script minimizes it directly (L-BFGS-B) and then holds at its target any parameter within 0.1% of a scale unit of it, as the app does, so estimates can differ in the last digits.',
        'Penalized estimates are reported without intervals: the app reports approximate sandwich Wald intervals with effective degrees of freedom, which this script does not compute.',
      );
      if (reg.autoLambda) {
        notes.push(
          'Penalty strength: the app chose lambda by cross-validation; the script uses the lambda the app chose for each series and does not repeat the cross-validation.',
        );
      }
    }
  }

  if (!regActive) {
    const isGlobal = setup.shared.length > 0 && fitted.length >= 2;
    const robust = spec.robustLoss ?? (spec.routQPercent !== undefined ? 'lorentzian' : 'none');
    if (robust !== 'none') {
      // The app's per-series fit runs ROUT with every Lorentzian fit, and with other losses when Q is set.
      const rout = !isGlobal && (spec.routQPercent !== undefined || robust === 'lorentzian');
      // ROUT removes the flagged points and refits the rest by least squares (the app's reported fit).
      notes.push(
        rout
          ? `The app used ROUT (robust ${robust} fit, Q = ${spec.routQPercent ?? 1}%) to find outliers, removed them, and fitted the remaining points by least squares. This script fits ordinary (weighted) least squares to every point, so estimates differ when the app removed outliers.`
          : `The app used a robust ${robust} fit. This script fits ordinary (weighted) least squares to every point, so estimates differ when the data contain outliers.`,
      );
    }
    if (isGlobal) {
      notes.push(
        `The app fitted ${listNames(setup.shared)} as shared by all series (one global fit). This script fits each series on its own, so each series gets its own estimate of ${listNames(setup.shared)}, and intervals are per series.`,
      );
    }
  }
  if (spec.compareWith) {
    notes.push('The model comparison set up in the app is not repeated by this script.');
  }
  if (spec.interpolateUnknowns && spec.interpolateUnknowns.values.length > 0) {
    notes.push('Interpolated unknowns are not computed by this script; evaluate model_fn() with the fitted parameters instead.');
  }
  if (
    spec.weighting === '1/SD2' &&
    xyTable?.subcolumnFormat === 'mean_ci_n' &&
    xyTable.series.some((s) => s.subcolumns.length >= 4)
  ) {
    notes.push(
      '1/SD^2 weights cannot be rebuilt from asymmetric confidence-interval columns, so the script fits with equal weights and its estimates can differ from the app.',
    );
  }

  const helperOrder: ModelHelperId[] = ['log1pexp', 'log10expm1', 'bernoulli', 'dexpshape'];
  return {
    kind: 'generic',
    model: {
      equationId,
      catalogId,
      displayName: formatName(spec, equationId === 'custom' ? undefined : eq),
      formula: eq.formula,
      params,
      free,
      helpers: helperOrder.filter((h) => helperSet.has(h)),
      modelFunctionR,
      modelFunctionPython,
      startBySeries,
      startDefault,
      startSource: usedAppEstimates > 0 ? 'app_estimates' : 'app_initial_estimates',
      fitSeries,
      regularization,
      notes,
    },
  };
}

// ============================================================================
// Helper function definitions for generated scripts
// ============================================================================

const HELPER_R: Readonly<Record<ModelHelperId, readonly string[]>> = {
  log1pexp: ['sc_log1pexp <- function(t) pmax(t, 0) + log1p(exp(-abs(t)))  # log(1 + exp(t)) without overflow'],
  log10expm1: [
    '# log10(exp(t) - 1), linear in t once exp(t) would overflow',
    'sc_log10expm1 <- function(t) ifelse(t > 35, t / log(10), log10(expm1(pmin(t, 35))))',
  ],
  bernoulli: [
    '# Bernoulli function B(u) = u / (exp(u) - 1), with its limit B(0) = 1',
    'sc_bernoulli <- function(u) {',
    '  em <- expm1(u)',
    '  ifelse(abs(u) < 1e-8, 1 - u / 2, u / ifelse(em == 0, 1, em))',
    '}',
  ],
  dexpshape: [
    '# Peak-normalized difference of exponentials (0 at onset, 1 at the peak); series expansions',
    '# keep it finite when the rise and decay time constants are close or equal.',
    'sc_dexpshape <- function(s, tau_rise, tau_decay) {',
    '  if (!isTRUE(tau_rise > 0) || !isTRUE(tau_decay > 0)) return(rep(NaN, length(s)))',
    '  a <- 1 / tau_rise; b <- 1 / tau_decay; d <- a - b',
    '  h <- function(t) {',
    '    z <- d * t',
    '    ifelse(abs(z) < 1e-2,',
    '           exp(-b * t) * t * (1 - z / 2 + z^2 / 6 - z^3 / 24 + z^4 / 120),',
    '           (exp(-b * t) - exp(-a * t)) / ifelse(d == 0, 1, d))',
    '  }',
    '  r <- d / b',
    '  t_peak <- if (abs(r) < 1e-6) (1 / b) * (1 - r / 2 + r^2 / 3) else log1p(r) / d',
    '  ifelse(s <= 0, 0, h(pmax(s, 0)) / h(t_peak))',
    '}',
  ],
};

const HELPER_PY: Readonly<Record<ModelHelperId, readonly string[]>> = {
  log1pexp: ['def sc_log1pexp(t):', '    """log(1 + exp(t)) without overflow."""', '    return np.logaddexp(0.0, t)'],
  log10expm1: [
    'def sc_log10expm1(t):',
    '    """log10(exp(t) - 1), linear in t once exp(t) would overflow."""',
    '    t = np.asarray(t, dtype=float)',
    '    return np.where(t > 35.0, t / np.log(10.0), np.log10(np.expm1(np.minimum(t, 35.0))))',
  ],
  bernoulli: [
    'def sc_bernoulli(u):',
    '    """Bernoulli function B(u) = u / (exp(u) - 1), with its limit B(0) = 1."""',
    '    u = np.asarray(u, dtype=float)',
    '    em = np.expm1(u)',
    '    return np.where(np.abs(u) < 1e-8, 1.0 - u / 2.0, u / np.where(em == 0.0, 1.0, em))',
  ],
  dexpshape: [
    'def sc_dexpshape(s, tau_rise, tau_decay):',
    '    """Peak-normalized difference of exponentials (0 at onset, 1 at the peak); series',
    '    expansions keep it finite when the rise and decay time constants are close or equal."""',
    '    s = np.asarray(s, dtype=float)',
    '    if not (tau_rise > 0 and tau_decay > 0):',
    '        return np.full_like(s, np.nan)',
    '    a, b = 1.0 / tau_rise, 1.0 / tau_decay',
    '    d = a - b',
    '',
    '    def h(t):',
    '        z = d * t',
    '        series = np.exp(-b * t) * t * (1.0 - z / 2.0 + z ** 2 / 6.0 - z ** 3 / 24.0 + z ** 4 / 120.0)',
    '        exact = (np.exp(-b * t) - np.exp(-a * t)) / (d if d != 0 else 1.0)',
    '        return np.where(np.abs(z) < 1e-2, series, exact)',
    '',
    '    r = d / b',
    '    t_peak = (1.0 / b) * (1.0 - r / 2.0 + r ** 2 / 3.0) if abs(r) < 1e-6 else np.log1p(r) / d',
    '    return np.where(s <= 0, 0.0, h(np.maximum(s, 0.0)) / h(t_peak))',
  ],
};

export function renderHelpersR(helpers: readonly ModelHelperId[]): string[] {
  return helpers.flatMap((h) => [...HELPER_R[h]]);
}

export function renderHelpersPython(helpers: readonly ModelHelperId[]): string[] {
  return helpers.flatMap((h) => ['', ...HELPER_PY[h]]);
}

/** Wrap a note into comment lines of at most ~100 characters. */
export function wrapComment(text: string, prefix: string, width = 100): string[] {
  const clean = String(text).replace(/[\r\n\u2028\u2029\x00]+/g, ' ').trim();
  const words = clean.split(/\s+/);
  const lines: string[] = [];
  let cur = '';
  for (const word of words) {
    if (cur && prefix.length + cur.length + 1 + word.length > width) {
      lines.push(`${prefix}${cur}`);
      cur = word;
    } else {
      cur = cur ? `${cur} ${word}` : word;
    }
  }
  if (cur) lines.push(`${prefix}${cur}`);
  return lines;
}
