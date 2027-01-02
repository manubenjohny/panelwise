/** The graph part of an exported Python script (matplotlib), written from its plan (`eject-graph.ts`). */

import type { MarkerShape } from '@sigcurve/stat-core';
import { GRID_COLOR, GRID_PT, MINOR_GRID_PT, type GraphPlan, type PlannedAxis } from './eject-graph.js';
import { pyBool, pyComment, pyLabelStr, pyStr } from './eject-text.js';

const MARKERS: Readonly<Record<MarkerShape, string>> = {
  circle: 'o',
  square: 's',
  triangle: '^',
  diamond: 'D',
  'triangle-down': 'v',
  plus: '+',
  cross: 'x',
};
/** A matplotlib marker of the same size in pt as the app's, whose squares and diamonds are smaller. */
const MARKER_SCALE: Readonly<Record<MarkerShape, number>> = { circle: 1, square: 0.88, triangle: 1.05, diamond: 0.83, 'triangle-down': 1.05, plus: 1, cross: 0.85 };
const LINES = { solid: '-', dashed: '--', dotted: ':' } as const;

const num = (v: number): string => String(Number(v.toPrecision(12)));
const pt = (v: number): string => String(Number(v.toFixed(3)));
const isLog = (a: PlannedAxis | null): boolean => a !== null && a.scale !== 'linear';

/** Settings of the graph, at the top of the script where they are easy to change. */
export function graphSettingsPython(plan: GraphPlan): string[] {
  const out: string[] = [
    '',
    '# --- The graph ---------------------------------------------------------------',
    `WIDTH_MM = ${num(plan.widthMm)}`,
    `HEIGHT_MM = ${num(plan.heightMm)}`,
  ];
  if (plan.kind === 'none') return out;
  if (plan.kind === 'result') return [...out, `PALETTE = [${plan.palette.map(pyStr).join(', ')}]`];

  const points = plan.kind === 'xy' || ((plan.kind === 'column' || plan.kind === 'grouped') && plan.style !== 'bar_only');
  const areas = plan.kind === 'counts' || plan.kind === 'pie' || ((plan.kind === 'column' || plan.kind === 'grouped') && /^bar|^box|^violin|^rain/.test(plan.style));
  out.push('# What it shows, in this order, with the colors and symbols it has in the project.', 'SERIES = [');
  for (const s of plan.series) {
    const f: string[] = [`"name": ${pyStr(s.key)}`, `"label": ${pyLabelStr(s.label)}`, `"color": ${pyStr(s.color)}`];
    if (points || (plan.kind === 'survival' && s.symbolChosen) || (plan.kind === 'nested' && s.symbolChosen)) {
      f.push(`"marker": ${pyStr(MARKERS[s.symbol])}`, `"size": ${pt(s.symbolSizePt * MARKER_SCALE[s.symbol])}`);
    }
    if (points) f.push(`"face": ${pyStr(s.symbolFill)}`, `"edge": ${pyStr(s.symbolEdge)}`, `"edge_width": ${pt(s.symbolEdgePt)}`, `"opacity": ${pt(s.symbolOpacity)}`);
    if (areas) f.push(`"fill": ${pyStr(s.fill)}`, `"fill_opacity": ${pt(s.fillOpacity)}`, `"outline": ${pyStr(s.edge)}`, `"outline_width": ${pt(s.edgePt)}`);
    if (plan.kind === 'xy' || plan.kind === 'survival') f.push(`"line_color": ${pyStr(s.lineColor)}`, `"line": ${pyStr(LINES[s.lineStyle])}`, `"line_width": ${pt(s.lineWidthPt)}`);
    if (plan.kind === 'xy') f.push(`"connected": ${pyBool(s.connected)}`, `"curve": ${pyBool(s.curve)}`);
    if (plan.kind !== 'survival' && plan.kind !== 'counts' && plan.kind !== 'pie') f.push(`"error_color": ${pyStr(s.errorColor)}`);
    out.push(`    {${f.join(', ')}},`);
  }
  out.push(']');
  if (plan.rows.length > 0) {
    out.push(`ROWS = [${plan.rows.map((r) => pyStr(r.key)).join(', ')}]`, `ROW_LABELS = [${plan.rows.map((r) => pyLabelStr(r.label)).join(', ')}]`);
  }
  if (plan.kind === 'nested') {
    out.push('EXPERIMENTS = [', ...plan.experiments.map((e) => `    {"name": ${pyStr(e.key)}, "label": ${pyLabelStr(e.label)}, "color": ${pyStr(e.color)}, "marker": ${pyStr(MARKERS[e.symbol])}},`), ']');
  }
  const axis = (name: string, a: PlannedAxis | null) => a && out.push(`${name} = (${num(a.low)}, ${num(a.high)})${isLog(a) ? `  # ${a.scale === 'ln' ? 'natural log' : a.scale} axis` : ''}`);
  if (plan.kind === 'xy' || plan.kind === 'survival') axis('X_RANGE', plan.x);
  if (plan.kind !== 'pie') axis('Y_RANGE', plan.y);
  if (plan.kind === 'xy' || plan.kind === 'column' || plan.kind === 'grouped' || plan.kind === 'nested') {
    out.push(
      `ERROR_BAR = ${pyStr(plan.errorBar)}  # sd, sem, ci95, iqr, range or none`,
      `ERROR_LINE = ${pt(plan.errorLinePt)}  # line width in points`,
      `ERROR_CAP = ${pt(plan.errorCapPt)}  # cap width in points`,
    );
  }
  return out;
}

const ERROR_BAR_PY: readonly string[] = [
  '',
  'def error_bar(values, kind):',
  '    """Middle of some values and the two ends of their error bar. Fewer than two values have no bar."""',
  '    v = np.asarray(values, dtype=float)',
  '    v = v[np.isfinite(v)]',
  '    if len(v) == 0:',
  '        return np.nan, np.nan, np.nan',
  '    middle = float(np.median(v) if kind == "iqr" else np.mean(v))',
  '    if len(v) < 2 or kind == "none":',
  '        return middle, np.nan, np.nan',
  '    if kind == "iqr":',
  '        low, high = np.percentile(v, [25, 75], method="weibull")',
  '    elif kind == "range":',
  '        low, high = np.min(v), np.max(v)',
  '    else:',
  '        half = np.std(v, ddof=1)',
  '        if kind != "sd":',
  '            half = half / np.sqrt(len(v))',
  '        if kind == "ci95":',
  '            half = half * stats.t.ppf(0.975, len(v) - 1)',
  '        low, high = middle - half, middle + half',
  '    return middle, float(low), float(high)',
  '',
];

function enteredErrorBarPy(entered: 'sd' | 'sem' | 'ci95'): string[] {
  const sem = entered === 'sd' ? 'err / np.sqrt(n)' : entered === 'sem' ? 'err' : 'err / stats.t.ppf(0.975, n - 1)';
  return [
    '',
    'def entered_error_bar(middle, err, n, kind):',
    `    """The same for a mean entered with its error (${entered === 'ci95' ? '95% CI, half its width' : entered.toUpperCase()}) and N.`,
    '    A bar that cannot be worked out from them (no N, or quartiles) is not drawn."""',
    `    if kind == ${pyStr(entered)}:`,
    '        half = err',
    '    elif kind in ("sd", "sem", "ci95") and np.isfinite(n) and n >= 2 and n == int(n):',
    `        sem = ${sem}`,
    '        half = {"sd": sem * np.sqrt(n), "sem": sem, "ci95": sem * stats.t.ppf(0.975, n - 1)}[kind]',
    '    else:',
    '        half = np.nan',
    '    if not (np.isfinite(half) and half > 0):',
    '        return middle, np.nan, np.nan',
    '    return middle, middle - half, middle + half',
    '',
  ];
}

const ON_AXIS_PY: readonly string[] = [
  '',
  'def on_axis(v, axis_range):',
  '    """Which values have a place on the axis."""',
  '    v = np.asarray(v, dtype=float)',
  '    slack = 1e-9 * (axis_range[1] - axis_range[0])',
  '    return np.isfinite(v) & (v >= axis_range[0] - slack) & (v <= axis_range[1] + slack)',
  '',
];

/** What the analysis part of the script needs before the graph is drawn: where fitted curves go. */
export function curveHelpersPython(plan: GraphPlan): string[] {
  const log = isLog(plan.x);
  return [
    '',
    'CURVES = {}  # fitted curves, drawn with the graph',
    '',
    'def curve_x(x):',
    `    """X values along a fitted curve, evenly spaced on the ${log ? 'log ' : ''}axis of the graph."""`,
    ...(log
      ? ['    x = np.asarray(x, dtype=float)', '    x = x[x > 0]', '    return np.geomspace(x.min(), x.max(), 200) if len(x) else np.array([])']
      : ['    return np.linspace(np.min(x), np.max(x), 200)']),
    '',
    'def keep_curve(name, x, y, low=None, high=None):',
    '    CURVES[name] = {"x": x, "y": y, "low": low, "high": high}',
    '',
  ];
}

const DRAW_POINTS_PY: readonly string[] = [
  '',
  'def draw_points(x, y, s, scale=1.0, opacity=None, order=4):',
  '    """Symbols of one data set; values beyond the axis are left out, as on the graph."""',
  '    x, y = np.broadcast_arrays(np.asarray(x, dtype=float), np.asarray(y, dtype=float))',
  '    keep = KEEP',
  '    ax.plot(x[keep], y[keep], linestyle="none", marker=s["marker"], markersize=s["size"] * scale,',
  '            markerfacecolor=to_rgba(s["face"], s["opacity"] if opacity is None else opacity),',
  '            markeredgecolor="none" if opacity and s["marker"] not in "+x" else s["edge"],',
  '            markeredgewidth=s["edge_width"], clip_on=False, zorder=order)',
  '',
];

const DRAW_ERRORS_PY: readonly string[] = [
  '',
  'def draw_errors(x, start, end, color):',
  '    """Error bars from start to end, each with a cap unless it runs past the axis."""',
  '    x, start, end = (np.atleast_1d(np.asarray(v, dtype=float)) for v in (x, start, end))',
  '    keep = np.isfinite(start) & np.isfinite(end)',
  '    x, start, end = x[keep], start[keep], end[keep]',
  '    ax.vlines(x, np.clip(start, *Y_RANGE), np.clip(end, *Y_RANGE), color=color, linewidth=ERROR_LINE, zorder=3, clip_on=False)',
  '    caps = on_axis(end, Y_RANGE)',
  '    if ERROR_CAP > 0:',
  '        ax.plot(x[caps], end[caps], linestyle="none", marker="_", markersize=ERROR_CAP, markeredgewidth=ERROR_LINE,',
  '                markeredgecolor=color, clip_on=False, zorder=3)',
  '',
];

/** Values that were excluded, as gray crosses. */
const crossesPy = (indent: string, x: string, y: string, size: string): string[] => [
  `${indent}ax.plot(${x}, ${y}, linestyle="none", marker="x", markersize=${size}, markeredgewidth=0.6, color="#62626B", alpha=0.7, clip_on=False, zorder=4)`,
];

function axisLinesPy(plan: GraphPlan): string[] {
  const out: string[] = [];
  const one = (which: 'x' | 'y', a: PlannedAxis | null, numbers: boolean) => {
    if (!a) return;
    if (numbers) {
      if (a.scale === 'log10') out.push(`ax.set_${which}scale("log")`);
      else if (a.scale === 'log2') out.push(`ax.set_${which}scale("log", base=2)`);
      else if (a.scale === 'ln') out.push(`ax.set_${which}scale("function", functions=(lambda v: np.log(np.maximum(v, 1e-300)), np.exp))`);
      out.push(`ax.set_${which}lim(*${which.toUpperCase()}_RANGE${a.reverse ? '[::-1]' : ''})`);
      if (a.ticks.length > 0) out.push(`ax.set_${which}ticks([${a.ticks.map((t) => num(t.value)).join(', ')}], [${a.ticks.map((t) => pyLabelStr(t.label)).join(', ')}])`);
      if (a.scale !== 'linear') out.push(`ax.${which}axis.set_minor_formatter(matplotlib.ticker.NullFormatter())`);
    }
    if (a.title) out.push(`ax.set_${which}label(${pyLabelStr(a.title)})`);
    if (a.hidden) out.push(`ax.${which}axis.set_visible(False)`, `ax.spines[${which === 'x' ? '"bottom"' : '"left"'}].set_visible(False)`);
  };
  one('x', plan.x, plan.kind === 'xy' || plan.kind === 'survival');
  one('y', plan.y, true);
  for (const [a, at] of [[plan.y, 'h'], [plan.x, 'v']] as const) {
    for (const [values, width] of [[a?.grid ?? [], GRID_PT], [a?.minorGrid ?? [], MINOR_GRID_PT]] as const) {
      if (values.length > 0) out.push(`for v in [${values.map(num).join(', ')}]: ax.ax${at}line(v, color=${pyStr(GRID_COLOR)}, linewidth=${width}, zorder=-2)`);
    }
  }
  for (const l of plan.lines) {
    const at = l.axis === 'y' ? 'h' : 'v';
    out.push(`ax.ax${at}line(${num(l.value)}, color=${pyStr(l.color)}, linewidth=${pt(l.widthPt)}, linestyle=${pyStr(LINES[l.style])}, zorder=0)`);
    if (l.label) {
      out.push(
        l.axis === 'y'
          ? `ax.annotate(${pyLabelStr(l.label)}, (1, ${num(l.value)}), xycoords=("axes fraction", "data"), xytext=(-2, 2), textcoords="offset points", ha="right", color=${pyStr(l.color)})`
          : `ax.annotate(${pyLabelStr(l.label)}, (${num(l.value)}, 1), xycoords=("data", "axes fraction"), xytext=(2, -2), textcoords="offset points", va="top", color=${pyStr(l.color)})`,
      );
    }
  }
  return out;
}

const namesPy = (plan: GraphPlan, count: string, labels: string): string[] => [
  `ax.set_xlim(-0.5, ${count} - 0.5)`,
  `ax.set_xticks(range(${count}))`,
  plan.nameTurnDeg > 0
    ? `ax.set_xticklabels(${labels}, rotation=${Math.round(plan.nameTurnDeg)}, ha="right", rotation_mode="anchor")`
    : `ax.set_xticklabels(${labels})`,
];

function legendPy(plan: GraphPlan, handles: readonly string[]): string[] {
  if (!plan.legend) return [];
  const swatches = handles.some((h) => h.includes('plt.Rectangle'));
  const frame = `frameon=${pyBool(plan.legendFrame)}${swatches ? ', handlelength=1, handleheight=1' : ''}`;
  const at = plan.legend.at;
  const call =
    plan.legend.at === 'moved'
      ? `ax.legend(handles=handles, loc="upper left", bbox_to_anchor=(${plan.legend.x}, ${plan.legend.y}), borderaxespad=0, ${frame})`
      : at === 'right'
        ? `fig.legend(handles=handles, loc="outside right ${plan.kind === 'pie' ? 'center' : 'upper'}", ${frame})`
        : at === 'top'
          ? `fig.legend(handles=handles, loc="outside upper center", ncols=min(4, len(handles)), ${frame})`
          : `ax.legend(handles=handles, loc=${pyStr(at === 'top-right' ? 'upper right' : at === 'top-left' ? 'upper left' : at === 'bottom-right' ? 'lower right' : 'lower left')}, ${frame})`;
  return ['', ...handles, call.replace('"outside right center"', '"outside right"')];
}

const symbolHandlesPy = (line: string): string[] => [
  'handles = [',
  '    plt.Line2D([], [], color=s["line_color"], linewidth=s["line_width"], linestyle=' + line + ',',
  '               marker=s["marker"], markersize=s["size"], markerfacecolor=s["face"], markeredgecolor=s["edge"],',
  '               markeredgewidth=s["edge_width"], label=s["label"])',
  '    for s in SERIES',
  ']',
];

function drawXyPy(plan: GraphPlan, asymmetric: boolean): string[] {
  const out: string[] = [];
  const logX = isLog(plan.x);
  const logY = isLog(plan.y);
  const up = plan.errorUpOnly;
  const both = (indent: string, t: string): string[] => [
    `${indent}draw_errors(${t}["x"], ${t}["middle"], ${t}["high"], s["error_color"])`,
    ...(up ? [] : [`${indent}draw_errors(${t}["x"], ${t}["middle"], ${t}["low"], s["error_color"])`]),
  ];
  const connects = plan.series.some((s) => s.connected);
  const curves = plan.series.some((s) => s.curve);
  out.push('for s in SERIES:', '    sub = df[df["series"] == s["name"]]');
  if (plan.entered) {
    out.push(
      `    bars = [${
        asymmetric
          ? plan.errorBar === 'ci95'
            ? '(r.y, r.ci_lower, r.ci_upper)'
            : '(r.y, np.nan, np.nan)'
          : 'entered_error_bar(r.y, r.err, r.n, ERROR_BAR)'
      } for r in sub.itertuples()]`,
      '    middles = pd.DataFrame(bars, columns=["middle", "low", "high"], dtype=float)',
      '    middles["x"], middles["row"] = sub["x"].to_numpy(dtype=float), sub["row"].to_numpy()',
    );
  } else if (plan.points === 'each') {
    if (connects) {
      out.push(
        '    middles = sub.groupby("row").agg(x=("x", "first"), middle=("y", "mean")).reset_index()',
      );
    }
    out.push('    draw_points(sub["x"], sub["y"], s)');
  } else {
    out.push(
      '    # Rows with several values show their middle and error bar, a single value is a point of its own.',
      '    several = sub.groupby("row")["y"].transform("size") > 1',
      '    middles = pd.DataFrame(',
      '        [(row, g["x"].iloc[0], *error_bar(g["y"], ERROR_BAR)) for row, g in sub[several].groupby("row")]',
      '        + [(r.row, r.x, r.y, np.nan, np.nan) for r in sub[~several].itertuples()],',
      '        columns=["row", "x", "middle", "low", "high"], dtype=float)',
    );
    if (plan.points === 'mean_and_each') out.push('    draw_points(sub[several]["x"], sub[several]["y"], s, scale=0.7, opacity=0.35, order=3)');
  }
  if (plan.entered || plan.points !== 'each') {
    out.push('    shown = middles[on_axis(middles["x"], X_RANGE) & on_axis(middles["middle"], Y_RANGE)]');
    if (plan.errorBar !== 'none') out.push(...both('    ', 'shown'));
    out.push('    draw_points(shown["x"], shown["middle"], s)');
  }
  if (plan.xErrors.length > 0) {
    const each = !plan.entered && plan.points === 'each';
    out.push(
      `    across = ${each ? 'sub.rename(columns={"y": "middle"})' : 'middles'}.merge(X_ERRORS, on="row")`,
      '    across = across[on_axis(across["x"], X_RANGE) & on_axis(across["middle"], Y_RANGE)]',
      '    ax.errorbar(across["x"], across["middle"], xerr=[across["x_low"], across["x_high"]], fmt="none",',
      '                ecolor=s["error_color"], elinewidth=ERROR_LINE, capsize=ERROR_CAP / 2, capthick=ERROR_LINE, zorder=3)',
    );
  }
  if (connects) {
    out.push(
      '    if s["connected"]:',
      `        path = middles${logX || logY ? `[${[logX ? '(middles["x"] > 0)' : '', logY ? '(middles["middle"] > 0)' : ''].filter(Boolean).join(' & ')}]` : ''}.sort_values("x", kind="stable")`,
      '        ax.plot(path["x"], path["middle"], color=s["line_color"], linestyle=s["line"], linewidth=s["line_width"], zorder=2)',
    );
  }
  if (curves) {
    out.push(
      '    curve = CURVES.get(s["name"])',
      '    if s["curve"] and curve is not None:',
      ...(plan.bands
        ? ['        if curve["low"] is not None:', '            ax.fill_between(curve["x"], curve["low"], curve["high"], color=s["line_color"], alpha=0.14, linewidth=0, zorder=1)']
        : []),
      '        ax.plot(curve["x"], curve["y"], color=s["line_color"], linestyle=s["line"], linewidth=s["line_width"], zorder=2)',
    );
  }
  if (plan.showExcluded && !plan.entered) {
    out.push(
      `    left_out = df_raw[(df_raw["series"] == s["name"]) & df_raw["excluded"]${plan.excludedRows.length > 0 ? ` & ~df_raw["row"].isin([${plan.excludedRows.join(', ')}])` : ''}]`,
      '    left_out = left_out[on_axis(left_out["x"], X_RANGE) & on_axis(left_out["y"], Y_RANGE)]',
      ...crossesPy('    ', 'left_out["x"]', 'left_out["y"]', 's["size"] * 0.95'),
    );
  }
  out.push('', ...axisLinesPy(plan), ...legendPy(plan, symbolHandlesPy('s["line"] if s["connected"] or s["curve"] else "none"')));
  return out;
}

/** One group of values (a column, or a cell of a grouped table) in the style of the graph. */
function drawGroupPy(plan: GraphPlan): string[] {
  const { style, widths: w } = plan;
  const logY = isLog(plan.y);
  const bars = style.startsWith('bar');
  const violin = style === 'violin_points' || style === 'raincloud';
  const box = style === 'box_points' || style === 'raincloud';
  const middleLine = style.startsWith('points') || style === 'violin_points';
  const points = style !== 'bar_only';
  const byMedian = style === 'points_median_iqr' || style === 'violin_points';
  // The small box of a raincloud is outlined in the color of its error bars, the violin in that of the data.
  const boxEdge = style === 'raincloud' ? 's["error_color"]' : 's["outline"]';
  const out: string[] = [];
  const y = plan.y!;
  if (violin) {
    out.push(
      '',
      'def outline(values):',
      `    """Outline of a violin: a smooth density of the values${logY ? ' (of their logarithms, for a log axis)' : ''}, widest at 1."""`,
      `    v = np.asarray(values, dtype=float)`,
      ...(logY ? ['    v = np.log(v[v > 0])'] : []),
      '    if len(v) < 2:',
      '        return np.array([]), np.array([])',
      '    sd = np.std(v, ddof=1)',
      '    sd = sd if sd > 1e-12 else max(1e-6, (v.max() - v.min()) * 0.25)',
      '    spread = (np.percentile(v, 75) - np.percentile(v, 25)) / 1.34',
      '    width = max(1e-6, 0.9 * min(sd, spread if spread > 1e-12 else sd) * len(v) ** -0.2)',
      '    at = np.linspace(v.min() - 1.4 * width, v.max() + 1.4 * width, 100)',
      '    density = np.exp(-0.5 * ((at[:, None] - v[None, :]) / width) ** 2).sum(axis=1)',
      `    return ${logY ? 'np.exp(at)' : 'at'}, density / density.max()`,
      '',
    );
  }
  if (points) {
    out.push(
      '',
      'def side_by_side(values, size):',
      '    """Places beside the middle for values at nearly the same height, so that each one can be seen."""',
      `    ends = ${logY ? 'np.log(Y_RANGE)' : 'Y_RANGE'}`,
      `    height = (${logY ? 'np.log(values)' : 'values'} - ends[0]) / (ends[1] - ends[0]) * ${pt(plan.frame.height * (72 / 25.4))} / size`,
      '    level = np.round(height)',
      '    shift = np.zeros(len(values))',
      '    for one in np.unique(level):',
      '        at = np.flatnonzero(level == one)',
      `        step = min(${w.step}, ${w.spread} / max(1, len(at) - 1))`,
      '        shift[at] = (np.arange(len(at)) - (len(at) - 1) / 2) * step',
      '    return shift',
      '',
    );
  }
  out.push(
    '',
    'def draw_group(x, place, values, bar, left_out, s):',
    '    """One group, centered at x in a place of the given width; bar holds its middle and the ends of its error bar."""',
    '    middle, low, high = bar',
    '    if not np.isfinite(middle):',
    '        values = np.array([])',
  );
  if (bars) {
    const base = y.low <= 0 && y.high >= 0 ? 0 : y.low;
    out.push(
      `    if np.isfinite(middle)${logY ? ' and middle > 0' : ''}:`,
      `        base = ${num(base)}`,
      `        ax.bar(x, np.clip(middle, *Y_RANGE) - base, bottom=base, width=place * ${w.bar}, zorder=1,`,
      '               facecolor=to_rgba(s["fill"], s["fill_opacity"]), edgecolor=s["outline"], linewidth=s["outline_width"])',
      ...(plan.errorUpOnly
        ? base > y.low
          ? ['        draw_errors(x, middle, low if middle < base else high, s["error_color"])']
          : ['        draw_errors(x, middle, high, s["error_color"])']
        : ['        draw_errors(x, middle, high, s["error_color"])', '        draw_errors(x, middle, low, s["error_color"])']),
    );
  }
  if (violin) {
    out.push(
      '    y, density = outline(values)',
      '    y = np.clip(y, *Y_RANGE)',
      ...(style === 'raincloud'
        ? [`    ax.fill_betweenx(y, x - place * (0.02 + density * ${w.violin} / 2), x - place * 0.02, zorder=1,`]
        : [`    ax.fill_betweenx(y, x - place * density * ${w.violin} / 2, x + place * density * ${w.violin} / 2, zorder=1,`]),
      '                     facecolor=to_rgba(s["fill"], s["fill_opacity"]), edgecolor=s["outline"], linewidth=s["outline_width"])',
    );
  }
  if (box) {
    out.push(
      '    if len(values) > 0:',
      '        q1, median, q3 = np.percentile(values, [25, 50, 75], method="weibull")',
      '        reach = 1.5 * (q3 - q1)',
      '        draw_errors(x, q3, np.max(values[values <= q3 + reach]), s["error_color"])',
      '        draw_errors(x, q1, np.min(values[values >= q1 - reach]), s["error_color"])',
      `        ax.bar(x, q3 - q1, bottom=q1, width=place * ${w.box}, zorder=3, facecolor=to_rgba(s["fill"], s["fill_opacity"]),`,
      `               edgecolor=${boxEdge}, linewidth=${style === 'raincloud' ? pt(plan.errorLinePt) : 's["outline_width"]'})`,
      `        ax.hlines(median, x - place * ${w.box} / 2, x + place * ${w.box} / 2, color=${boxEdge}, linewidth=1.15, zorder=3)`,
    );
  }
  if (middleLine) {
    out.push(
      ...(byMedian ? ['    center = float(np.median(values)) if len(values) > 0 else np.nan'] : ['    center = middle']),
      '    if on_axis(center, Y_RANGE):',
      `        ax.hlines(center, x - place * ${w.meanLine} / 2, x + place * ${w.meanLine} / 2, color=s["error_color"], linewidth=${pt(plan.errorLinePt / 0.75)}, zorder=3)`,
      ...(style === 'violin_points' ? [] : ['        draw_errors(x, center, high, s["error_color"])', ...(plan.errorUpOnly ? [] : ['        draw_errors(x, center, low, s["error_color"])'])]),
    );
  }
  if (points) {
    out.push(
      '    values = values[on_axis(values, Y_RANGE)]',
      style === 'before_after'
        ? '    draw_points(x, values, s)'
        : `    draw_points(x + place * (${style === 'raincloud' ? `${w.side} + ` : ''}side_by_side(values, s["size"])), values, s)`,
    );
  }
  if (plan.showExcluded) {
    out.push('    left_out = left_out[on_axis(left_out, Y_RANGE)]', ...crossesPy('    ', 'np.full(len(left_out), x)', 'left_out', points ? 's["size"] * 0.9' : '3.6'));
  }
  out.push('');
  return out;
}

const groupHandlesPy = (plan: GraphPlan): string[] =>
  plan.style.startsWith('bar')
    ? ['handles = [plt.Rectangle((0, 0), 1, 1, facecolor=s["fill"], edgecolor=s["outline"], linewidth=s["outline_width"], label=s["label"]) for s in SERIES]']
    : [
        'handles = [',
        '    plt.Line2D([], [], linestyle="none", marker=s["marker"], markersize=s["size"], markerfacecolor=s["face"],',
        '               markeredgecolor=s["edge"], markeredgewidth=s["edge_width"], label=s["label"])',
        '    for s in SERIES',
        ']',
      ];

function drawColumnPy(plan: GraphPlan, wide: boolean): string[] {
  const out: string[] = ['for i, s in enumerate(SERIES):'];
  if (wide) {
    out.push('    values = pd.to_numeric(df[s["name"]], errors="coerce").dropna().to_numpy(dtype=float)', '    left_out = np.array([])');
  } else {
    out.push(
      '    values = df[df["group"] == s["name"]]["value"].to_numpy(dtype=float)',
      '    left_out = df_raw[(df_raw["group"] == s["name"]) & df_raw["excluded"]]["value"].to_numpy(dtype=float)',
    );
  }
  out.push('    draw_group(i, 1.0, values, error_bar(values, ERROR_BAR), left_out, s)');
  if (plan.pairedLines) {
    out.push(
      '',
      '# A line joins the values of the same table row.',
      'for row, pair in df.groupby("subject"):',
      '    place = {s["name"]: i for i, s in enumerate(SERIES)}',
      `    pair = pair[pair["group"].isin(place)${isLog(plan.y) ? ' & (pair["value"] > 0)' : ''}]`,
      '    pair = pair.assign(x=pair["group"].map(place)).sort_values("x")',
      '    ax.plot(pair["x"], pair["value"], color="#62626B", linewidth=0.5, alpha=0.55, zorder=2)',
    );
  }
  out.push('', ...namesPy(plan, 'len(SERIES)', '[s["label"] for s in SERIES]'), ...axisLinesPy(plan), ...legendPy(plan, groupHandlesPy(plan)));
  return out;
}

function drawGroupedPy(plan: GraphPlan): string[] {
  return [
    'place = 0.78 / len(SERIES)',
    'for r, row_name in enumerate(ROWS):',
    '    for i, s in enumerate(SERIES):',
    '        cell = df_raw[(df_raw["row_factor"] == row_name) & (df_raw["col_factor"] == s["name"])]',
    '        used = cell[~cell["excluded"]]',
    '        values = used["value"].to_numpy(dtype=float)',
    '        left_out = cell[cell["excluded"]]["value"].to_numpy(dtype=float)',
    ...(plan.entered
      ? ['        bar = entered_error_bar(*used[["value", "err", "n"]].iloc[0], ERROR_BAR) if len(used) > 0 else (np.nan, np.nan, np.nan)']
      : ['        bar = error_bar(values, ERROR_BAR)']),
    '        draw_group(r + (i - (len(SERIES) - 1) / 2) * place, place, values, bar, left_out, s)',
    '',
    ...namesPy(plan, 'len(ROWS)', 'ROW_LABELS'),
    ...axisLinesPy(plan),
    ...legendPy(plan, groupHandlesPy(plan)),
  ];
}

function drawNestedPy(plan: GraphPlan): string[] {
  const n = plan.nested;
  const chosen = plan.series.some((s) => s.symbolChosen);
  const color = n.byCondition ? 's["color"]' : 'e["color"]';
  const marker = chosen ? 's.get("marker", e["marker"])' : 'e["marker"]';
  const size = chosen ? `s.get("size", ${pt(n.meanSizePt)})` : pt(n.meanSizePt);
  return [
    'rng = np.random.default_rng(1)  # single values are spread at random beside the middle',
    'places = {e["name"]: [] for e in EXPERIMENTS}',
    'for i, s in enumerate(SERIES):',
    '    sub = df[df["condition"] == s["name"]]',
    '    means = []',
    '    for e in EXPERIMENTS:',
    '        values = sub[sub["bio_replicate"] == e["name"]]["value"].to_numpy(dtype=float)',
    '        if len(values) == 0:',
    '            continue',
    '        means.append((e, float(np.mean(values))))',
    ...(n.showValues
      ? [
          '        values = values[on_axis(values, Y_RANGE)]',
          `        ax.plot(i + rng.uniform(-0.5, 0.5, len(values)) * ${plan.widths.spread}, values, linestyle="none", marker="o",`,
          `                markersize=${pt(n.valueSizePt)}, color=${color}, alpha=${pt(n.valueOpacity)}, markeredgewidth=0, clip_on=False, zorder=2)`,
        ]
      : []),
    ...(plan.showExcluded
      ? [
          '    left_out = df_raw[(df_raw["condition"] == s["name"]) & df_raw["excluded"]]["value"].to_numpy(dtype=float)',
          '    left_out = left_out[on_axis(left_out, Y_RANGE)]',
          ...crossesPy('    ', 'np.full(len(left_out), i)', 'left_out', pt(n.valueSizePt)),
        ]
      : []),
    '    if not means:',
    '        continue',
    '    # Mean and error bar of the means of the experiments, not of all values.',
    '    middle, low, high = error_bar([m for _, m in means], ERROR_BAR)',
    `    ax.hlines(middle, i - ${plan.widths.meanLine} / 2, i + ${plan.widths.meanLine} / 2, color=s["error_color"], linewidth=1.9, zorder=3)`,
    '    draw_errors(i, middle, high, s["error_color"])',
    ...(plan.errorUpOnly ? [] : ['    draw_errors(i, middle, low, s["error_color"])']),
    `    beside = np.linspace(-1, 1, len(means)) * ${plan.widths.side} if len(means) > 1 else [0]`,
    '    for (e, m), dx in zip(means, beside):',
    '        places[e["name"]].append((i + dx, m))',
    `        ax.plot(i + dx, m, linestyle="none", marker=${marker}, markersize=${size}, markerfacecolor=${color}, markeredgecolor="#FFFFFF",`,
    '                markeredgewidth=0.75, clip_on=False, zorder=5)',
    '    ax.annotate(f"n={len(means)} ({len(sub)})", (i, 0), xycoords=("data", "axes fraction"), xytext=(0, 2), textcoords="offset points",',
    `                ha="center", color="#62626B", fontsize=${pt(Math.max(5.5, plan.textPt.numbers - 1))})`,
    ...(n.connect
      ? [
          '# A line joins the means of the same experiment.',
          'for e in EXPERIMENTS:',
          '    if len(places[e["name"]]) > 1:',
          `        ax.plot(*zip(*places[e["name"]]), color=${n.byCondition ? '"#62626B"' : 'e["color"]'}, linewidth=0.85, linestyle="--", alpha=0.6, zorder=2)`,
        ]
      : []),
    '',
    ...namesPy(plan, 'len(SERIES)', '[s["label"] for s in SERIES]'),
    ...axisLinesPy(plan),
    ...legendPy(plan, [
      'handles = [',
      `    plt.Line2D([], [], linestyle="none", marker=e["marker"], markersize=${pt(plan.textPt.legend * 0.6)}, color=${n.byCondition ? '"#62626B"' : 'e["color"]'}, label=e["label"])`,
      '    for e in EXPERIMENTS',
      ']',
    ]),
  ];
}

function survivalHelperPy(plan: GraphPlan): string[] {
  const ci = plan.bands;
  return [
    '',
    'def survival_curve(time, status):',
    '    """Kaplan-Meier estimate: each time, the fraction still without the event, its interval and who was censored then."""',
    '    left, alive, spread = len(time), 1.0, 0.0',
    '    steps = [(0.0, 1.0, 1.0, 1.0, 0)]',
    '    for t in np.unique(time):',
    '        events = int(np.sum((time == t) & (status == 1)))',
    '        censored = int(np.sum((time == t) & (status == 0)))',
    '        if events > 0:',
    '            alive *= 1 - events / left',
    '            spread += events / (left * (left - events)) if left > events else np.inf',
    ...(ci
      ? [
          '        if alive == 1 or not np.isfinite(spread) or alive <= 0:',
          '            low = high = 1.0 if alive == 1 else 0.0',
          '        else:',
          `            z = stats.norm.ppf(1 - ${plan.survival.alpha} / 2)`,
          ...(plan.survival.logLog
            ? ['            e = z * np.sqrt(spread) / abs(np.log(alive))', '            low, high = alive ** np.exp(e), alive ** np.exp(-e)']
            : ['            e = z * alive * np.sqrt(spread)', '            low, high = max(0.0, alive - e), min(1.0, alive + e)']),
        ]
      : ['        low = high = alive']),
    '        steps.append((float(t), alive, low, high, censored))',
    '        left -= events + censored',
    '    return pd.DataFrame(steps, columns=["time", "alive", "low", "high", "censored"])',
    '',
  ];
}

function drawSurvivalPy(plan: GraphPlan): string[] {
  const times = plan.survival.percent ? ' * 100' : '';
  const chosen = plan.series.some((s) => s.symbolChosen);
  return [
    'for s in SERIES:',
    '    sub = df[df["arm"] == s["name"]]',
    '    curve = survival_curve(sub["time"].to_numpy(dtype=float), sub["status"].to_numpy(dtype=float))',
    ...(plan.bands ? [`    ax.fill_between(curve["time"], curve["low"]${times}, curve["high"]${times}, step="post", color=s["color"], alpha=0.14, linewidth=0, zorder=1)`] : []),
    `    ax.step(curve["time"], curve["alive"]${times}, where="post", color=s["color"], linestyle=s["line"], linewidth=s["line_width"], zorder=2)`,
    ...(plan.survival.censorTicks
      ? [
          '    marks = curve[curve["censored"] > 0]',
          `    ax.plot(marks["time"], marks["alive"]${times}, linestyle="none", marker=${chosen ? 's.get("marker", "|")' : '"|"'}, markersize=${chosen ? 's.get("size", 6)' : '6'}, markeredgewidth=0.8, color=s["color"], clip_on=False, zorder=3)`,
        ]
      : []),
    ...(plan.survival.medianLines
      ? [
          '    half = curve[curve["alive"] <= 0.5]',
          '    if len(half) > 0:',
          `        ax.vlines(half["time"].iloc[0], Y_RANGE[0], 0.5${times}, color=s["color"], linewidth=0.6, linestyle="--", zorder=1)`,
        ]
      : []),
    '',
    ...axisLinesPy(plan),
    ...legendPy(plan, ['handles = [plt.Line2D([], [], color=s["color"], linewidth=s["line_width"], linestyle=s["line"], label=s["label"]) for s in SERIES]']),
  ];
}

function drawCountsPy(plan: GraphPlan): string[] {
  const logY = isLog(plan.y);
  const base = logY ? num(plan.y!.low) : '0';
  return [
    `width = ${plan.widths.bar}`,
    'for r, row_name in enumerate(ROWS):',
    '    for i, s in enumerate(SERIES):',
    '        cell = df[(df["outcome"] == row_name) & (df["group"] == s["name"])]["count"]',
    '        count = float(cell.iloc[0]) if len(cell) > 0 else 0.0',
    ...(logY ? ['        if count <= 0:', '            continue'] : []),
    `        ax.bar(r + (i - (len(SERIES) - 1) / 2) * width, count - ${base}, bottom=${base}, width=width * 0.94,`,
    '               facecolor=to_rgba(s["fill"], s["fill_opacity"]), edgecolor=s["outline"], linewidth=s["outline_width"])',
    '',
    ...namesPy(plan, 'len(ROWS)', 'ROW_LABELS'),
    ...axisLinesPy(plan),
    ...legendPy(plan, ['handles = [plt.Rectangle((0, 0), 1, 1, facecolor=s["fill"], edgecolor=s["outline"], linewidth=s["outline_width"], label=s["label"]) for s in SERIES]']),
  ];
}

function drawPiePy(plan: GraphPlan): string[] {
  return [
    'used = df[~df["excluded"] & (df["value"] > 0)].set_index("slice")["value"]',
    'slices = [(s, float(used[s["name"]])) for s in SERIES if s["name"] in used.index]',
    'total = sum(v for _, v in slices)',
    'if total > 0:',
    '    wedges, _ = ax.pie([v for _, v in slices], startangle=90, counterclock=False,',
    `                       wedgeprops={"width": ${num(1 - plan.pieHole)}})`,
    '    for wedge, (s, _) in zip(wedges, slices):',
    '        wedge.set(facecolor=to_rgba(s["fill"], s["fill_opacity"]), edgecolor=s["outline"], linewidth=s["outline_width"])',
    ...legendPy(plan, ['handles = [plt.Rectangle((0, 0), 1, 1, facecolor=s["fill"], label=f\'{s["label"]} ({v / total * 100:.1f}%)\') for s, v in slices]',
      'left_out = df[df["excluded"]]["slice"].tolist()',
      'handles += [plt.Line2D([], [], linestyle="none", marker="x", markersize=4, color="#62626B", label=s["label"] + " (excluded)") for s in SERIES if s["name"] in left_out]']),
  ];
}

/** Canvas of the figure: its size, text sizes and axis lines. */
export function canvasPython(plan: GraphPlan): string[] {
  const t = plan.textPt;
  return [
    '',
    'plt.rcParams.update({',
    '    "font.family": "sans-serif",',
    '    "font.sans-serif": ["Arial", "Helvetica", "DejaVu Sans"],',
    '    "mathtext.fontset": "custom", "mathtext.default": "regular",  # small and italic characters in the same font',
    '    "mathtext.rm": "sans", "mathtext.it": "sans:italic", "mathtext.bf": "sans:bold",',
    `    "font.size": ${pt(t.numbers)},`,
    `    "axes.titlesize": ${pt(t.title)},`,
    `    "axes.labelsize": ${pt(t.axisTitles)},`,
    `    "xtick.labelsize": ${pt(t.numbers)},`,
    `    "ytick.labelsize": ${pt(t.numbers)},`,
    `    "legend.fontsize": ${pt(t.legend)},`,
    '    "axes.linewidth": 0.5,',
    '    "xtick.major.width": 0.5,',
    '    "ytick.major.width": 0.5,',
    '    "axes.spines.top": False,',
    '    "axes.spines.right": False,',
    '})',
    'fig, ax = plt.subplots(figsize=(WIDTH_MM / 25.4, HEIGHT_MM / 25.4), dpi=300, layout="constrained")',
  ];
}

export interface DrawingOptions {
  /** A summary table with a lower and an upper limit instead of one error. */
  asymmetric?: boolean;
  /** The data are a table of variables side by side. */
  wide?: boolean;
}

/** The drawing itself; empty for a graph that is an analysis result, which draws itself. */
export function drawGraphPython(plan: GraphPlan, options: DrawingOptions = {}): string[] {
  const out: string[] = ['', '# --- Drawing -----------------------------------------------------------------'];
  for (const o of plan.omitted.length > 0 ? [`On the graph in the project and not drawn here: ${plan.omitted.join('; ')}.`] : []) out.push(`# ${pyComment(o)}`);
  if (plan.kind === 'none') {
    return ['', `# ${pyComment(plan.why ?? '')}`, `print(${pyStr(`No figure: ${plan.why ?? ''}`)})`];
  }
  const title = plan.title ? [`ax.set_title(${pyLabelStr(plan.title)}, fontweight="bold")`] : [];
  if (plan.kind === 'result') return [...(plan.omitted.length > 0 ? out : []), ...title];

  const groups = plan.kind === 'column' || plan.kind === 'grouped';
  const points = plan.kind === 'xy' || (groups && plan.style !== 'bar_only');
  const errors = plan.kind === 'xy' || groups || plan.kind === 'nested';
  if (plan.xErrors.length > 0) {
    out.push('# Error of X, by table row.', `X_ERRORS = pd.DataFrame([${plan.xErrors.map((e) => `(${e.row}, ${num(e.low)}, ${num(e.high)})`).join(', ')}], columns=["row", "x_low", "x_high"])`);
  }
  if (errors) {
    out.push(...ON_AXIS_PY);
    if (!plan.entered) out.push(...ERROR_BAR_PY);
    else if (!options.asymmetric) out.push(...enteredErrorBarPy(plan.entered));
  }
  if (plan.kind === 'survival') out.push(...survivalHelperPy(plan));
  if (points) out.push(...DRAW_POINTS_PY.map((l) => l.replace('KEEP', plan.kind === 'xy' ? 'on_axis(x, X_RANGE) & on_axis(y, Y_RANGE)' : 'on_axis(y, Y_RANGE)')));
  if (errors) out.push(...DRAW_ERRORS_PY);
  if (groups) out.push(...drawGroupPy(plan));
  out.push(...canvasPython(plan), '');
  switch (plan.kind) {
    case 'xy':
      out.push(...drawXyPy(plan, Boolean(options.asymmetric)));
      break;
    case 'column':
      out.push(...drawColumnPy(plan, Boolean(options.wide)));
      break;
    case 'grouped':
      out.push(...drawGroupedPy(plan));
      break;
    case 'nested':
      out.push(...drawNestedPy(plan));
      break;
    case 'survival':
      out.push(...drawSurvivalPy(plan));
      break;
    case 'counts':
      out.push(...drawCountsPy(plan));
      break;
    case 'pie':
      out.push(...drawPiePy(plan));
      break;
  }
  out.push(...title);
  return out;
}
