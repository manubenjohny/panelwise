/** The graph part of an exported R script (ggplot2), written from its plan (`eject-graph.ts`). */

import type { MarkerShape } from '@sigcurve/stat-core';
import { GRID_COLOR, GRID_PT, MINOR_GRID_PT, type GraphPlan, type PlannedAxis } from './eject-graph.js';
import { hasRaised, rBool, rComment, rPlotmath, rSafeLabel, rStr, rVecNum, rVecStr } from './eject-text.js';

const SHAPES: Readonly<Record<MarkerShape, number>> = { circle: 21, square: 22, triangle: 24, diamond: 23, 'triangle-down': 25, plus: 3, cross: 4 };
/** A symbol of R covers as much as the app's of the same size in pt when its size is scaled by this. */
const SHAPE_SCALE: Readonly<Record<MarkerShape, number>> = { circle: 1, square: 0.99, triangle: 0.84, diamond: 0.94, 'triangle-down': 0.84, plus: 0.71, cross: 0.85 };

const num = (v: number): string => String(Number(v.toPrecision(12)));
const pt = (v: number): number => Number(v.toFixed(3));
const isLog = (a: PlannedAxis | null): boolean => a !== null && a.scale !== 'linear';
/** Labels; those with raised or lowered characters as an expression, which draws them so. */
const label = (s: string): string => (hasRaised(s) ? `expression(${rPlotmath(s)})` : rStr(rSafeLabel(s)));
const labels = (arr: readonly string[]): string => (arr.some(hasRaised) ? `expression(${arr.map(rPlotmath).join(', ')})` : rVecStr(arr.map(rSafeLabel)));
/** Labels of the data sets as the drawing uses them. */
const seriesLabels = (plan: GraphPlan): string => (plan.series.some((s) => hasRaised(s.label)) ? 'LABELS' : 'SERIES$label');
const colors = (arr: readonly string[]): string => rVecStr(arr.map((c) => (c === 'none' ? 'transparent' : c)));

/** Settings of the graph, at the top of the script where they are easy to change. */
export function graphSettingsR(plan: GraphPlan): string[] {
  const out: string[] = [
    '',
    '# --- The graph ---------------------------------------------------------------',
    `WIDTH_MM <- ${num(plan.widthMm)}`,
    `HEIGHT_MM <- ${num(plan.heightMm)}`,
  ];
  if (plan.kind === 'none') return out;
  if (plan.kind === 'result') return [...out, `PALETTE <- ${rVecStr(plan.palette)}`];

  const s = plan.series;
  const points = plan.kind === 'xy' || ((plan.kind === 'column' || plan.kind === 'grouped') && plan.style !== 'bar_only');
  const areas = plan.kind === 'counts' || plan.kind === 'pie' || ((plan.kind === 'column' || plan.kind === 'grouped') && /^bar|^box|^violin|^rain/.test(plan.style));
  const chosen = (plan.kind === 'survival' || plan.kind === 'nested') && s.some((one) => one.symbolChosen);
  const all = (key: string, value: string) => out.push(`  ${key} = ${value},`);
  out.push('# What it shows, in this order, with the colors and symbols it has in the project.', 'SERIES <- data.frame(');
  all('name', rVecStr(s.map((one) => one.key)));
  all('label', rVecStr(s.map((one) => rSafeLabel(one.label))));
  all('color', colors(s.map((one) => one.color)));
  if (points || chosen) {
    const own = (one: (typeof s)[number]) => points || one.symbolChosen;
    all('shape', rVecNum(s.map((one) => (own(one) ? SHAPES[one.symbol] : null))));
    all('size', rVecNum(s.map((one) => (own(one) ? pt(one.symbolSizePt * SHAPE_SCALE[one.symbol]) : null))));
  }
  if (points) {
    all('face', colors(s.map((one) => one.symbolFill)));
    all('edge', colors(s.map((one) => one.symbolEdge)));
    all('edge_width', rVecNum(s.map((one) => pt(one.symbolEdgePt))));
    all('opacity', rVecNum(s.map((one) => pt(one.symbolOpacity))));
  }
  if (areas) {
    all('fill', colors(s.map((one) => one.fill)));
    all('fill_opacity', rVecNum(s.map((one) => pt(one.fillOpacity))));
    all('outline', colors(s.map((one) => one.edge)));
    all('outline_width', rVecNum(s.map((one) => pt(one.edgePt))));
  }
  if (plan.kind === 'xy' || plan.kind === 'survival') {
    all('line_color', colors(s.map((one) => one.lineColor)));
    all('line', rVecStr(s.map((one) => one.lineStyle)));
    all('line_width', rVecNum(s.map((one) => pt(one.lineWidthPt))));
  }
  if (plan.kind === 'xy') {
    all('connected', `c(${s.map((one) => rBool(one.connected)).join(', ')})`);
    all('curve', `c(${s.map((one) => rBool(one.curve)).join(', ')})`);
  }
  if (plan.kind !== 'survival' && plan.kind !== 'counts' && plan.kind !== 'pie') all('error_color', colors(s.map((one) => one.errorColor)));
  out.push('  stringsAsFactors = FALSE', ')');
  if (seriesLabels(plan) === 'LABELS' && plan.kind !== 'pie') out.push(`LABELS <- ${labels(s.map((one) => one.label))}  # as drawn`);
  if (plan.rows.length > 0) {
    out.push(`ROWS <- ${rVecStr(plan.rows.map((r) => r.key))}`, `ROW_LABELS <- ${labels(plan.rows.map((r) => r.label))}`);
  }
  if (plan.kind === 'nested') {
    const e = plan.experiments;
    out.push(
      'EXPERIMENTS <- data.frame(',
      `  name = ${rVecStr(e.map((one) => one.key))},`,
      `  label = ${rVecStr(e.map((one) => rSafeLabel(one.label)))},`,
      `  color = ${colors(e.map((one) => one.color))},`,
      `  shape = ${rVecNum(e.map((one) => SHAPES[one.symbol]))},`,
      `  scale = ${rVecNum(e.map((one) => SHAPE_SCALE[one.symbol]))},`,
      '  stringsAsFactors = FALSE',
      ')',
    );
  }
  const axis = (name: string, a: PlannedAxis | null) => a && out.push(`${name} <- c(${num(a.low)}, ${num(a.high)})${isLog(a) ? `  # ${a.scale === 'ln' ? 'natural log' : a.scale} axis` : ''}`);
  if (plan.kind === 'xy' || plan.kind === 'survival') axis('X_RANGE', plan.x);
  else if (plan.kind !== 'pie') out.push(`X_RANGE <- c(0.5, ${plan.kind === 'grouped' || plan.kind === 'counts' ? 'length(ROWS)' : 'nrow(SERIES)'} + 0.5)`);
  if (plan.kind !== 'pie') axis('Y_RANGE', plan.y);
  if (plan.kind === 'xy' || plan.kind === 'column' || plan.kind === 'grouped' || plan.kind === 'nested') {
    out.push(
      `ERROR_BAR <- ${rStr(plan.errorBar)}  # sd, sem, ci95, iqr, range or none`,
      `ERROR_LINE <- ${pt(plan.errorLinePt)}  # line width in points`,
      `ERROR_CAP <- ${pt(plan.errorCapPt)}  # cap width in points`,
    );
  }
  return out;
}

/** What the analysis part of the script needs before the graph is drawn: where fitted curves go. */
export function curveHelpersR(plan: GraphPlan): string[] {
  const log = isLog(plan.x);
  return [
    '',
    'CURVES <- list()  # fitted curves, drawn with the graph',
    '',
    'curve_x <- function(x) {',
    `  # X values along a fitted curve, evenly spaced on the ${log ? 'log ' : ''}axis of the graph.`,
    ...(log ? ['  x <- x[x > 0]', '  if (length(x) > 0) exp(seq(log(min(x)), log(max(x)), length.out = 200)) else numeric(0)'] : ['  seq(min(x), max(x), length.out = 200)']),
    '}',
    '',
    'keep_curve <- function(name, x, y, low = NA_real_, high = NA_real_) {',
    '  CURVES[[name]] <<- if (length(x) > 0) data.frame(x = x, y = y, low = low, high = high)',
    '}',
    '',
  ];
}

const SIZES_R: readonly string[] = [
  '',
  '# Sizes are in points; ggplot2 measures lines and symbols in units of its own.',
  'line_width <- function(points) points / 0.75 / .pt',
  'symbol_size <- function(points, edge = 0) pmax(0.1, points - edge) / 0.75 / .pt',
  'symbol_edge <- function(points) points / 0.75 * 2 / .stroke',
  'see_through <- function(color, opacity) ifelse(color == "transparent", color, alpha(color, opacity))',
];

const LAYERS_R: readonly string[] = [
  '',
  'LAYERS <- list()',
  'draw <- function(level, layer) {',
  '  # Layers are kept with their level and drawn from the lowest to the highest.',
  '  LAYERS[[length(LAYERS) + 1]] <<- list(level = level, layer = layer)',
  '}',
];

const ON_AXIS_R: readonly string[] = [
  '',
  'on_axis <- function(v, axis_range) {',
  '  # Which values have a place on the axis.',
  '  slack <- 1e-9 * diff(axis_range)',
  '  is.finite(v) & v >= axis_range[1] - slack & v <= axis_range[2] + slack',
  '}',
];

const ERROR_BAR_R: readonly string[] = [
  '',
  'error_bar <- function(values, kind) {',
  '  # Middle of some values and the two ends of their error bar. Fewer than two values have no bar.',
  '  v <- values[is.finite(values)]',
  '  if (length(v) == 0) return(c(NA_real_, NA_real_, NA_real_))',
  '  middle <- if (kind == "iqr") median(v) else mean(v)',
  '  if (length(v) < 2 || kind == "none") return(c(middle, NA_real_, NA_real_))',
  '  if (kind == "iqr") return(c(middle, quantile(v, c(0.25, 0.75), type = 6, names = FALSE)))',
  '  if (kind == "range") return(c(middle, min(v), max(v)))',
  '  half <- sd(v)',
  '  if (kind != "sd") half <- half / sqrt(length(v))',
  '  if (kind == "ci95") half <- half * qt(0.975, length(v) - 1)',
  '  c(middle, middle - half, middle + half)',
  '}',
];

function enteredErrorBarR(entered: 'sd' | 'sem' | 'ci95'): string[] {
  const sem = entered === 'sd' ? 'err / sqrt(n)' : entered === 'sem' ? 'err' : 'err / qt(0.975, n - 1)';
  return [
    '',
    'entered_error_bar <- function(middle, err, n, kind) {',
    `  # The same for means entered with their error (${entered === 'ci95' ? '95% CI, half its width' : entered.toUpperCase()}) and N.`,
    '  # A bar that cannot be worked out from them (no N, or quartiles) is not drawn.',
    `  if (kind == ${rStr(entered)}) {`,
    '    half <- err',
    '  } else if (kind %in% c("sd", "sem", "ci95")) {',
    '    n <- ifelse(is.finite(n) & n >= 2 & n == round(n), n, NA)',
    `    sem <- ${sem}`,
    '    half <- switch(kind, sd = sem * sqrt(n), sem = sem, ci95 = sem * qt(0.975, n - 1))',
    '  } else {',
    '    half <- rep(NA_real_, length(middle))',
    '  }',
    '  half[!is.finite(half) | half <= 0] <- NA',
    '  data.frame(middle = middle, low = middle - half, high = middle + half)',
    '}',
  ];
}

/** Moves a place along an axis by some points. */
const shiftR = (name: string, v: string, range: string, log: boolean, lengthMm: number): string =>
  log
    ? `${name} <- function(${v}, points) ${v} * (${range}[2] / ${range}[1])^(points / ${pt(lengthMm * (72 / 25.4))})`
    : `${name} <- function(${v}, points) ${v} + points / ${pt(lengthMm * (72 / 25.4))} * diff(${range})`;

const DRAW_POINTS_R: readonly string[] = [
  '',
  'draw_points <- function(x, y, s, scale = 1, opacity = s$opacity, edge = s$edge, level = 4) {',
  '  # Symbols of one data set; values beyond the axis are left out, as on the graph.',
  '  d <- data.frame(x = rep_len(x, length(y)), y = y)',
  '  d <- d[on_axis(d$x, X_RANGE) & on_axis(d$y, Y_RANGE), ]',
  '  draw(level, geom_point(data = d, aes(x, y), shape = s$shape, size = symbol_size(s$size * scale, s$edge_width),',
  '                         stroke = symbol_edge(s$edge_width), fill = see_through(s$face, opacity), colour = edge))',
  '}',
];

const DRAW_ERRORS_R: readonly string[] = [
  '',
  'draw_errors <- function(x, start, end, color) {',
  '  # Error bars from start to end, each with a cap unless it runs past the axis.',
  '  d <- data.frame(x = x, start = start, end = end)',
  '  d <- d[is.finite(d$start) & is.finite(d$end), ]',
  '  d$from <- pmin(pmax(d$start, Y_RANGE[1]), Y_RANGE[2])',
  '  d$to <- pmin(pmax(d$end, Y_RANGE[1]), Y_RANGE[2])',
  '  draw(3, geom_segment(data = d, aes(x = x, xend = x, y = from, yend = to), colour = color, linewidth = line_width(ERROR_LINE)))',
  '  caps <- d[on_axis(d$end, Y_RANGE), ]',
  '  caps$left <- beside(caps$x, -ERROR_CAP / 2)',
  '  caps$right <- beside(caps$x, ERROR_CAP / 2)',
  '  if (ERROR_CAP > 0) draw(3, geom_segment(data = caps, aes(x = left, xend = right, y = end, yend = end), colour = color, linewidth = line_width(ERROR_LINE)))',
  '}',
];

const DRAW_LINE_R: readonly string[] = [
  '',
  'CUT <- FALSE  # a line that runs out of the axes is cut there',
  'draw_line <- function(x, y, s) {',
  '  d <- data.frame(x = x, y = y)',
  '  if (!all(on_axis(d$x, X_RANGE) & on_axis(d$y, Y_RANGE))) CUT <<- TRUE',
  '  draw(2, geom_path(data = d, aes(x, y), colour = s$line_color, linetype = s$line, linewidth = line_width(s$line_width)))',
  '}',
];

/** Values that were excluded, as gray crosses. */
const crossesR = (indent: string, data: string, x: string, y: string, size: string): string[] => [
  `${indent}draw(4, geom_point(data = ${data}, aes(${x}, ${y}), shape = 4, size = symbol_size(${size}), stroke = symbol_edge(0.6), colour = alpha("#62626B", 0.7)))`,
];

/** A legend inside the axes: a point of the plot area and the corner of the legend that goes there. */
const inside = (x: number, y: number, jx: number, jy: number): string[] => [
  'legend_place <- if (packageVersion("ggplot2") >= "3.5.0") {',
  `  theme(legend.position = "inside", legend.position.inside = c(${x}, ${y}), legend.justification.inside = c(${jx}, ${jy}))`,
  '} else {',
  `  theme(legend.position = c(${x}, ${y}), legend.justification = c(${jx}, ${jy}))`,
  '}',
];

function legendThemeR(plan: GraphPlan): string[] {
  const l = plan.legend;
  if (!l) return [];
  switch (l.at) {
    case 'moved':
      return inside(l.x, l.y, 0, 1);
    case 'top-right':
      return inside(1, 1, 1, 1);
    case 'top-left':
      return inside(0, 1, 0, 1);
    case 'bottom-right':
      return inside(1, 0, 1, 0);
    case 'bottom-left':
      return inside(0, 0, 0, 0);
    case 'right':
      return [`legend_place <- theme(legend.position = "right"${plan.kind === 'pie' ? '' : ', legend.justification = "top"'})`];
    case 'top':
      return ['legend_place <- theme(legend.position = "top")'];
  }
}

/** An entry of the legend looks like what it names: `grobs` draw data set `s` in its box. */
function legendR(plan: GraphPlan, grobs: readonly string[], items = 'SERIES'): string[] {
  if (!plan.legend) return [];
  return [
    '',
    `legend_items <- ${items}`,
    'legend_entry <- function(data, params, size) {',
    '  # An entry is drawn like what it names; its number comes in place of an opacity.',
    '  s <- legend_items[data$alpha, ]',
    '  grid::grobTree(',
    ...grobs.map((g, i) => `    ${g}${i < grobs.length - 1 ? ',' : ''}`),
    '  )',
    '}',
    'legend_data <- data.frame(x = NA_real_, y = NA_real_, name = factor(legend_items$name, levels = legend_items$name))',
    'draw(9, geom_point(data = legend_data, aes(x, y, alpha = name), key_glyph = legend_entry, na.rm = TRUE, show.legend = TRUE))',
    `draw(9, scale_alpha_manual(values = seq_len(nrow(legend_items)), breaks = legend_items$name, labels = ${items === 'SERIES' ? seriesLabels(plan) : 'legend_items$label'}, name = NULL))`,
    ...legendThemeR(plan),
  ];
}

const SYMBOL_GROB =
  'grid::pointsGrob(0.5, 0.5, pch = s$shape, gp = grid::gpar(col = s$edge, fill = s$face, fontsize = s$size / 0.75, lwd = s$edge_width / 0.75))';
const SWATCH_GROB =
  'grid::rectGrob(width = grid::unit(7, "pt"), height = grid::unit(7, "pt"), gp = grid::gpar(fill = s$fill, col = s$outline, lwd = s$outline_width / 0.75))';
const lineGrob = (color: string, lty: string): string =>
  `grid::segmentsGrob(0, 0.5, 1, 0.5, gp = grid::gpar(col = ${color}, lty = ${lty}, lwd = s$line_width / 0.75))`;

function drawXyR(plan: GraphPlan, asymmetric: boolean): string[] {
  const out: string[] = [];
  const logX = isLog(plan.x);
  const logY = isLog(plan.y);
  const connects = plan.series.some((s) => s.connected);
  const curves = plan.series.some((s) => s.curve);
  const each = !plan.entered && plan.points === 'each';
  const middles = [
    '  rows <- split(sub, sub$row)',
    '  middles <- data.frame(',
    '    row = as.numeric(names(rows)),',
    '    x = vapply(rows, function(g) g$x[1], 0),',
    `    t(vapply(rows, function(g) ${each ? 'c(mean(g$y), NA, NA)' : 'error_bar(g$y, ERROR_BAR)'}, c(middle = 0, low = 0, high = 0)))`,
    '  )',
  ];
  out.push('for (i in seq_len(nrow(SERIES))) {', '  s <- SERIES[i, ]', '  sub <- df[df$series == s$name, ]');
  if (plan.entered) {
    out.push(
      asymmetric
        ? `  middles <- data.frame(row = sub$row, x = sub$x, middle = sub$y, low = ${plan.errorBar === 'ci95' ? 'sub$ci_lower' : 'rep(NA_real_, nrow(sub))'}, high = ${plan.errorBar === 'ci95' ? 'sub$ci_upper' : 'rep(NA_real_, nrow(sub))'})`
        : '  middles <- data.frame(row = sub$row, x = sub$x, entered_error_bar(sub$y, sub$err, sub$n, ERROR_BAR))',
    );
  } else if (each) {
    if (connects) out.push(...middles);
    out.push('  draw_points(sub$x, sub$y, s)');
  } else {
    out.push('  # Rows with several values show their middle and error bar, a single value is a point of its own.', ...middles);
    if (plan.points === 'mean_and_each') {
      out.push(
        '  several <- sub[ave(sub$y, sub$row, FUN = length) > 1, ]',
        '  draw_points(several$x, several$y, s, scale = 0.7, opacity = 0.35, edge = if (s$shape > 20) "transparent" else s$edge, level = 3)',
      );
    }
  }
  if (!each) {
    out.push('  shown <- middles[on_axis(middles$x, X_RANGE) & on_axis(middles$middle, Y_RANGE), ]');
    if (plan.errorBar !== 'none') {
      out.push('  draw_errors(shown$x, shown$middle, shown$high, s$error_color)', ...(plan.errorUpOnly ? [] : ['  draw_errors(shown$x, shown$middle, shown$low, s$error_color)']));
    }
    out.push('  draw_points(shown$x, shown$middle, s)');
  }
  if (plan.xErrors.length > 0) {
    out.push(
      `  across <- merge(${each ? 'data.frame(row = sub$row, x = sub$x, middle = sub$y)' : 'middles'}, X_ERRORS, by = "row")`,
      '  across <- across[on_axis(across$x, X_RANGE) & on_axis(across$middle, Y_RANGE), ]',
      '  for (way in c(-1, 1)) {',
      '    across$end <- across$x + way * (if (way < 0) across$x_low else across$x_high)',
      '    across$to <- pmin(pmax(across$end, X_RANGE[1]), X_RANGE[2])',
      '    draw(3, geom_segment(data = across, aes(x = x, xend = to, y = middle, yend = middle), colour = s$error_color, linewidth = line_width(ERROR_LINE)))',
      '    caps <- across[on_axis(across$end, X_RANGE), ]',
      '    caps$below <- above(caps$middle, -ERROR_CAP / 2)',
      '    caps$over <- above(caps$middle, ERROR_CAP / 2)',
      '    if (ERROR_CAP > 0) draw(3, geom_segment(data = caps, aes(x = end, xend = end, y = below, yend = over), colour = s$error_color, linewidth = line_width(ERROR_LINE)))',
      '  }',
    );
  }
  if (connects) {
    const keep = [logX ? 'middles$x > 0' : '', logY ? 'middles$middle > 0' : ''].filter(Boolean).join(' & ');
    out.push(
      '  if (s$connected) {',
      ...(keep ? [`    middles <- middles[${keep}, ]`] : []),
      '    path <- middles[order(middles$x), ]',
      '    draw_line(path$x, path$middle, s)',
      '  }',
    );
  }
  if (curves) {
    out.push(
      '  curve <- CURVES[[s$name]]',
      '  if (s$curve && !is.null(curve)) {',
      ...(plan.bands
        ? [
            '    band <- curve[is.finite(curve$low) & is.finite(curve$high), ]',
            '    if (!all(on_axis(c(band$low, band$high), Y_RANGE))) CUT <- TRUE',
            '    draw(1, geom_ribbon(data = band, aes(x = x, ymin = low, ymax = high), fill = s$line_color, alpha = 0.14))',
          ]
        : []),
      '    draw_line(curve$x, curve$y, s)',
      '  }',
    );
  }
  if (plan.showExcluded && !plan.entered) {
    out.push(
      `  left_out <- df_raw[df_raw$series == s$name & df_raw$excluded${plan.excludedRows.length > 0 ? ` & !(df_raw$row %in% ${rVecNum(plan.excludedRows)})` : ''}, ]`,
      '  left_out <- left_out[on_axis(left_out$x, X_RANGE) & on_axis(left_out$y, Y_RANGE), ]',
      ...crossesR('  ', 'left_out', 'x', 'y', 's$size * 0.95'),
    );
  }
  out.push(
    '}',
    ...legendR(plan, [...(connects || curves ? [lineGrob('s$line_color', 'if (s$connected || s$curve) s$line else "blank"')] : []), SYMBOL_GROB]),
  );
  return out;
}

/** One group of values (a column, or a cell of a grouped table) in the style of the graph. */
function drawGroupR(plan: GraphPlan): string[] {
  const { style, widths: w } = plan;
  const logY = isLog(plan.y);
  const bars = style.startsWith('bar');
  const violin = style === 'violin_points' || style === 'raincloud';
  const box = style === 'box_points' || style === 'raincloud';
  const middleLine = style.startsWith('points') || style === 'violin_points';
  const points = style !== 'bar_only';
  const byMedian = style === 'points_median_iqr' || style === 'violin_points';
  // The small box of a raincloud is outlined in the color of its error bars, the violin in that of the data.
  const boxEdge = style === 'raincloud' ? 's$error_color' : 's$outline';
  const boxLine = style === 'raincloud' ? String(pt(plan.errorLinePt)) : 's$outline_width';
  const y = plan.y!;
  const out: string[] = [
    '',
    'limit <- function(v) pmin(pmax(v, Y_RANGE[1]), Y_RANGE[2])',
  ];
  if (bars || box) {
    out.push(
      '',
      'draw_box <- function(level, x, width, from, to, s, edge, edge_width) {',
      '  d <- data.frame(left = x - width / 2, right = x + width / 2, from = limit(from), to = limit(to))',
      '  draw(level, geom_rect(data = d, aes(xmin = left, xmax = right, ymin = from, ymax = to), fill = see_through(s$fill, s$fill_opacity),',
      '                        colour = edge, linewidth = line_width(edge_width)))',
      '}',
    );
  }
  if (violin) {
    out.push(
      '',
      'outline <- function(values) {',
      `  # Outline of a violin: a smooth density of the values${logY ? ' (of their logarithms, for a log axis)' : ''}, widest at 1.`,
      `  v <- ${logY ? 'log(values[values > 0])' : 'values'}`,
      '  if (length(v) < 2) return(data.frame(y = numeric(0), density = numeric(0)))',
      '  spread <- sd(v)',
      '  if (spread <= 1e-12) spread <- max(1e-6, diff(range(v)) * 0.25)',
      '  middle_half <- diff(quantile(v, c(0.25, 0.75), names = FALSE)) / 1.34',
      '  width <- max(1e-6, 0.9 * min(spread, if (middle_half > 1e-12) middle_half else spread) * length(v)^-0.2)',
      '  at <- seq(min(v) - 1.4 * width, max(v) + 1.4 * width, length.out = 100)',
      '  density <- vapply(at, function(a) sum(exp(-0.5 * ((a - v) / width)^2)), 0)',
      `  data.frame(y = ${logY ? 'exp(at)' : 'at'}, density = density / max(density))`,
      '}',
    );
  }
  if (points) {
    out.push(
      '',
      'side_by_side <- function(values, size) {',
      '  # Places beside the middle for values at nearly the same height, so that each one can be seen.',
      '  if (length(values) == 0) return(numeric(0))',
      `  ends <- ${logY ? 'log(Y_RANGE)' : 'Y_RANGE'}`,
      `  level <- round((${logY ? 'log(values)' : 'values'} - ends[1]) / diff(ends) * ${pt(plan.frame.height * (72 / 25.4))} / size)`,
      '  n <- ave(level, level, FUN = length)',
      '  k <- ave(level, level, FUN = seq_along)',
      `  (k - (n + 1) / 2) * pmin(${w.step}, ${w.spread} / pmax(1, n - 1))`,
      '}',
    );
  }
  out.push(
    '',
    'draw_group <- function(x, place, values, bar, left_out, s) {',
    '  # One group, centered at x in a place of the given width; bar holds its middle and the ends of its error bar.',
    '  middle <- bar[1]; low <- bar[2]; high <- bar[3]',
    '  if (!is.finite(middle)) values <- numeric(0)',
  );
  if (bars) {
    const base = y.low <= 0 && y.high >= 0 ? 0 : y.low;
    out.push(
      `  if (is.finite(middle)${logY ? ' && middle > 0' : ''}) {`,
      `    draw_box(1, x, place * ${w.bar}, ${num(base)}, middle, s, s$outline, s$outline_width)`,
      ...(plan.errorUpOnly
        ? base > y.low
          ? [`    draw_errors(x, middle, if (middle < ${num(base)}) low else high, s$error_color)`]
          : ['    draw_errors(x, middle, high, s$error_color)']
        : ['    draw_errors(x, middle, high, s$error_color)', '    draw_errors(x, middle, low, s$error_color)']),
      '  }',
    );
  }
  if (violin) {
    out.push(
      '  v <- outline(values)',
      ...(style === 'raincloud'
        ? [`  shape <- data.frame(x = c(x - place * (0.02 + v$density * ${w.violin} / 2), rep(x - place * 0.02, nrow(v))), y = limit(c(v$y, rev(v$y))))`]
        : [`  shape <- data.frame(x = x + place * ${w.violin} / 2 * c(-v$density, rev(v$density)), y = limit(c(v$y, rev(v$y))))`]),
      '  draw(1, geom_polygon(data = shape, aes(x, y), fill = see_through(s$fill, s$fill_opacity), colour = s$outline, linewidth = line_width(s$outline_width)))',
    );
  }
  if (box) {
    out.push(
      '  if (length(values) > 0) {',
      '    q <- quantile(values, c(0.25, 0.5, 0.75), type = 6, names = FALSE)',
      '    reach <- 1.5 * (q[3] - q[1])',
      '    draw_errors(x, q[3], max(values[values <= q[3] + reach]), s$error_color)',
      '    draw_errors(x, q[1], min(values[values >= q[1] - reach]), s$error_color)',
      `    draw_box(3, x, place * ${w.box}, q[1], q[3], s, ${boxEdge}, ${boxLine})`,
      `    draw(3, annotate("segment", x = x - place * ${w.box} / 2, xend = x + place * ${w.box} / 2, y = q[2], yend = q[2], colour = ${boxEdge}, linewidth = line_width(1.15)))`,
      '  }',
    );
  }
  if (middleLine) {
    out.push(
      ...(byMedian ? ['  center <- if (length(values) > 0) median(values) else NA_real_'] : ['  center <- middle']),
      '  if (on_axis(center, Y_RANGE)) {',
      `    draw(3, annotate("segment", x = x - place * ${w.meanLine} / 2, xend = x + place * ${w.meanLine} / 2, y = center, yend = center, colour = s$error_color, linewidth = line_width(${pt(plan.errorLinePt / 0.75)})))`,
      ...(style === 'violin_points' ? [] : ['    draw_errors(x, center, high, s$error_color)', ...(plan.errorUpOnly ? [] : ['    draw_errors(x, center, low, s$error_color)'])]),
      '  }',
    );
  }
  if (points) {
    out.push(
      '  values <- values[on_axis(values, Y_RANGE)]',
      style === 'before_after'
        ? '  draw_points(x, values, s)'
        : `  draw_points(x + place * (${style === 'raincloud' ? `${w.side} + ` : ''}side_by_side(values, s$size)), values, s)`,
    );
  }
  if (plan.showExcluded) {
    out.push(
      '  left_out <- left_out[on_axis(left_out, Y_RANGE)]',
      '  left_out <- data.frame(x = rep(x, length(left_out)), y = left_out)',
      ...crossesR('  ', 'left_out', 'x', 'y', points ? 's$size * 0.9' : '3.6'),
    );
  }
  out.push('}');
  return out;
}

const groupLegendR = (plan: GraphPlan): string[] => legendR(plan, [plan.style.startsWith('bar') ? SWATCH_GROB : SYMBOL_GROB]);

function drawColumnR(plan: GraphPlan, wide: boolean): string[] {
  const out: string[] = ['for (i in seq_len(nrow(SERIES))) {', '  s <- SERIES[i, ]'];
  if (wide) {
    out.push('  values <- suppressWarnings(as.numeric(df[[s$name]]))', '  values <- values[is.finite(values)]', '  left_out <- numeric(0)');
  } else {
    out.push('  values <- df$value[df$group == s$name]', '  left_out <- df_raw$value[df_raw$group == s$name & df_raw$excluded]');
  }
  out.push('  draw_group(i, 1, values, error_bar(values, ERROR_BAR), left_out, s)', '}');
  if (plan.pairedLines) {
    out.push(
      '',
      '# A line joins the values of the same table row.',
      'pairs <- data.frame(x = match(df$group, SERIES$name), y = df$value, subject = df$subject)',
      `pairs <- pairs[is.finite(pairs$x)${isLog(plan.y) ? ' & pairs$y > 0' : ''}, ]`,
      'pairs <- pairs[pairs$subject %in% pairs$subject[duplicated(pairs$subject)], ]',
      'draw(2, geom_line(data = pairs, aes(x, y, group = subject), colour = alpha("#62626B", 0.55), linewidth = line_width(0.5)))',
    );
  }
  out.push(...groupLegendR(plan));
  return out;
}

function drawGroupedR(plan: GraphPlan): string[] {
  return [
    'place <- 0.78 / nrow(SERIES)',
    'for (r in seq_along(ROWS)) {',
    '  for (i in seq_len(nrow(SERIES))) {',
    '    s <- SERIES[i, ]',
    '    cell <- df_raw[df_raw$row_factor == ROWS[r] & df_raw$col_factor == s$name, ]',
    '    used <- cell[!cell$excluded, ]',
    ...(plan.entered
      ? ['    bar <- if (nrow(used) > 0) unlist(entered_error_bar(used$value[1], used$err[1], used$n[1], ERROR_BAR)) else rep(NA_real_, 3)']
      : ['    bar <- error_bar(used$value, ERROR_BAR)']),
    '    draw_group(r + (i - (nrow(SERIES) + 1) / 2) * place, place, used$value, bar, cell$value[cell$excluded], s)',
    '  }',
    '}',
    ...groupLegendR(plan),
  ];
}

function drawNestedR(plan: GraphPlan): string[] {
  const n = plan.nested;
  const chosen = plan.series.some((s) => s.symbolChosen);
  const color = n.byCondition ? 's$color' : 'e$color';
  return [
    'set.seed(1)  # single values are spread at random beside the middle',
    'places <- data.frame(experiment = character(0), x = numeric(0), y = numeric(0))',
    'for (i in seq_len(nrow(SERIES))) {',
    '  s <- SERIES[i, ]',
    '  sub <- df[df$condition == s$name, ]',
    '  here <- EXPERIMENTS[EXPERIMENTS$name %in% sub$bio_replicate, ]',
    ...(n.showValues
      ? [
          '  for (k in seq_len(nrow(here))) {',
          '    e <- here[k, ]',
          '    values <- sub$value[sub$bio_replicate == e$name]',
          '    values <- values[on_axis(values, Y_RANGE)]',
          `    d <- data.frame(x = i + runif(length(values), -0.5, 0.5) * ${plan.widths.spread}, y = values)`,
          `    draw(2, geom_point(data = d, aes(x, y), shape = 21, size = symbol_size(${pt(n.valueSizePt)}), stroke = 0, fill = alpha(${color}, ${pt(n.valueOpacity)}), colour = "transparent"))`,
          '  }',
        ]
      : []),
    ...(plan.showExcluded
      ? [
          '  left_out <- df_raw[df_raw$condition == s$name & df_raw$excluded, ]',
          '  left_out <- left_out[on_axis(left_out$value, Y_RANGE), ]',
          '  left_out$x <- rep(i, nrow(left_out))',
          ...crossesR('  ', 'left_out', 'x', 'value', String(pt(n.valueSizePt))),
        ]
      : []),
    '  if (nrow(here) == 0) next',
    '  # Mean and error bar of the means of the experiments, not of all values.',
    '  means <- vapply(here$name, function(name) mean(sub$value[sub$bio_replicate == name]), 0)',
    '  bar <- error_bar(means, ERROR_BAR)',
    `  draw(3, annotate("segment", x = i - ${plan.widths.meanLine} / 2, xend = i + ${plan.widths.meanLine} / 2, y = bar[1], yend = bar[1], colour = s$error_color, linewidth = line_width(1.9)))`,
    '  draw_errors(i, bar[1], bar[3], s$error_color)',
    ...(plan.errorUpOnly ? [] : ['  draw_errors(i, bar[1], bar[2], s$error_color)']),
    `  at <- i + (if (length(means) > 1) seq(-1, 1, length.out = length(means)) * ${plan.widths.side} else 0)`,
    '  places <- rbind(places, data.frame(experiment = here$name, x = at, y = means))',
    '  for (k in seq_len(nrow(here))) {',
    '    e <- here[k, ]',
    ...(chosen
      ? [`    shape <- if (is.na(s$shape)) e$shape else s$shape`, `    size <- if (is.na(s$size)) ${pt(n.meanSizePt)} * e$scale else s$size`]
      : ['    shape <- e$shape', `    size <- ${pt(n.meanSizePt)} * e$scale`]),
    '    draw(5, annotate("point", x = at[k], y = means[k], shape = shape, size = symbol_size(size, 0.75), stroke = symbol_edge(0.75),',
    `                     fill = ${color}, colour = if (shape > 20) "#FFFFFF" else ${color}))`,
    '  }',
    `  draw(6, annotate("text", x = i, y = ${plan.y?.reverse ? 'Inf' : '-Inf'}, label = sprintf("n=%d (%d)", nrow(here), nrow(sub)), vjust = -0.5, colour = "#62626B", size = ${pt(Math.max(5.5, plan.textPt.numbers - 1))} / .pt))`,
    '}',
    ...(n.connect
      ? [
          '# A line joins the means of the same experiment.',
          'places <- places[places$experiment %in% places$experiment[duplicated(places$experiment)], ]',
          `draw(2, geom_path(data = places, aes(x, y, group = experiment), colour = alpha(${n.byCondition ? '"#62626B"' : 'EXPERIMENTS$color[match(places$experiment, EXPERIMENTS$name)]'}, 0.6), linewidth = line_width(0.85), linetype = "dashed"))`,
        ]
      : []),
    ...legendR(
      plan,
      [
        `grid::pointsGrob(0.5, 0.5, pch = s$shape, gp = grid::gpar(col = NA, fill = ${n.byCondition ? '"#62626B"' : 's$color'}, fontsize = ${pt(plan.textPt.legend * 0.6)} * s$scale / 0.75))`,
      ],
      'EXPERIMENTS',
    ),
  ];
}

function survivalHelperR(plan: GraphPlan): string[] {
  return [
    '',
    'survival_curve <- function(time, status) {',
    '  # Kaplan-Meier estimate: each time, the fraction still without the event, its interval and how many were censored then.',
    '  left <- length(time); alive <- 1; spread <- 0',
    '  steps <- data.frame(time = 0, alive = 1, low = 1, high = 1, censored = 0)',
    '  for (t in sort(unique(time))) {',
    '    events <- sum(time == t & status == 1)',
    '    censored <- sum(time == t & status == 0)',
    '    if (events > 0) {',
    '      alive <- alive * (1 - events / left)',
    '      spread <- spread + if (left > events) events / (left * (left - events)) else Inf',
    '    }',
    ...(plan.bands
      ? [
          '    if (alive == 1 || !is.finite(spread) || alive <= 0) {',
          '      low <- high <- if (alive == 1) 1 else 0',
          '    } else {',
          `      z <- qnorm(1 - ${plan.survival.alpha} / 2)`,
          ...(plan.survival.logLog
            ? ['      e <- z * sqrt(spread) / abs(log(alive))', '      low <- alive^exp(e); high <- alive^exp(-e)']
            : ['      e <- z * alive * sqrt(spread)', '      low <- max(0, alive - e); high <- min(1, alive + e)']),
          '    }',
        ]
      : ['    low <- high <- alive']),
    '    steps <- rbind(steps, data.frame(time = t, alive = alive, low = low, high = high, censored = censored))',
    '    left <- left - events - censored',
    '  }',
    '  steps',
    '}',
  ];
}

function drawSurvivalR(plan: GraphPlan): string[] {
  const chosen = plan.series.some((s) => s.symbolChosen);
  const tick = (data: string): string[] => [
    `draw(3, geom_segment(data = transform(${data}, below = above(alive, -3), over = above(alive, 3)), aes(x = time, xend = time, y = below, yend = over), colour = s$color, linewidth = line_width(0.8)))`,
  ];
  return [
    'for (i in seq_len(nrow(SERIES))) {',
    '  s <- SERIES[i, ]',
    '  sub <- df[df$arm == s$name, ]',
    '  curve <- survival_curve(sub$time, sub$status)',
    ...(plan.survival.percent ? ['  curve[c("alive", "low", "high")] <- 100 * curve[c("alive", "low", "high")]'] : []),
    '  if (!all(on_axis(curve$time, X_RANGE) & on_axis(curve$alive, Y_RANGE))) CUT <- TRUE',
    ...(plan.bands
      ? [
          '  # The band goes along the steps.',
          '  k <- rep(seq_len(nrow(curve)), each = 2)',
          '  along <- data.frame(x = curve$time[k][-1], low = head(curve$low[k], -1), high = head(curve$high[k], -1))',
          '  band <- data.frame(x = c(along$x, rev(along$x)), y = c(along$low, rev(along$high)))',
          '  draw(1, geom_polygon(data = band, aes(x, y), fill = s$color, alpha = 0.14))',
        ]
      : []),
    '  draw(2, geom_step(data = curve, aes(time, alive), colour = s$color, linetype = s$line, linewidth = line_width(s$line_width)))',
    ...(plan.survival.censorTicks
      ? [
          '  marks <- curve[curve$censored > 0 & on_axis(curve$time, X_RANGE) & on_axis(curve$alive, Y_RANGE), ]',
          ...(chosen
            ? [
                '  if (is.na(s$shape)) {',
                ...tick('marks').map((l) => `    ${l}`),
                '  } else {',
                '    draw(3, geom_point(data = marks, aes(time, alive), shape = s$shape, size = symbol_size(s$size, 0.8), stroke = symbol_edge(0.8), fill = s$color, colour = s$color))',
                '  }',
              ]
            : tick('marks').map((l) => `  ${l}`)),
        ]
      : []),
    ...(plan.survival.medianLines
      ? [
          `  half <- curve$time[curve$alive <= ${plan.survival.percent ? 50 : 0.5}]`,
          `  if (length(half) > 0) draw(1, annotate("segment", x = half[1], xend = half[1], y = Y_RANGE[1], yend = ${plan.survival.percent ? 50 : 0.5}, colour = s$color, linewidth = line_width(0.6), linetype = "dashed"))`,
        ]
      : []),
    '}',
    ...legendR(plan, [lineGrob('s$color', 's$line')]),
  ];
}

function drawCountsR(plan: GraphPlan): string[] {
  const logY = isLog(plan.y);
  return [
    `width <- ${plan.widths.bar}`,
    'for (r in seq_along(ROWS)) {',
    '  for (i in seq_len(nrow(SERIES))) {',
    '    s <- SERIES[i, ]',
    '    count <- sum(df$count[df$outcome == ROWS[r] & df$group == s$name])',
    ...(logY ? ['    if (count <= 0) next'] : []),
    '    at <- r + (i - (nrow(SERIES) + 1) / 2) * width',
    `    draw(1, annotate("rect", xmin = at - width * 0.47, xmax = at + width * 0.47, ymin = ${logY ? 'Y_RANGE[1]' : '0'}, ymax = count,`,
    '                     fill = see_through(s$fill, s$fill_opacity), colour = s$outline, linewidth = line_width(s$outline_width)))',
    '  }',
    '}',
    ...legendR(plan, [SWATCH_GROB]),
  ];
}

function drawPieR(plan: GraphPlan): string[] {
  const t = plan.textPt;
  return [
    'used <- df[!df$excluded & df$value > 0, ]',
    'slices <- merge(SERIES, data.frame(name = as.character(used$slice), value = used$value), by = "name")',
    'slices <- slices[match(intersect(SERIES$name, slices$name), slices$name), ]',
    'slices$share <- slices$value / sum(slices$value)',
    'slices$to <- cumsum(slices$share)',
    'slices$from <- slices$to - slices$share',
    'for (i in seq_len(nrow(slices))) {',
    '  s <- slices[i, ]',
    '  # Corners of the slice, clockwise from the top.',
    '  angle <- 2 * pi * seq(s$from, s$to, length.out = max(2, ceiling(360 * s$share)))',
    `  d <- data.frame(x = c(sin(angle), ${num(plan.pieHole)} * sin(rev(angle))), y = c(cos(angle), ${num(plan.pieHole)} * cos(rev(angle))))`,
    '  draw(1, geom_polygon(data = d, aes(x, y), fill = see_through(s$fill, s$fill_opacity), colour = s$outline, linewidth = line_width(s$outline_width)))',
    '}',
    ...(plan.legend
      ? [
          'left_out <- SERIES[SERIES$name %in% df$slice[df$excluded], ]',
          'slices$label <- sprintf("%s (%.1f%%)", slices$label, 100 * slices$share)',
          'left_out$label <- if (nrow(left_out) > 0) paste(left_out$label, "(excluded)") else character(0)',
          ...legendR(
            plan,
            [
              'if (s$used) grid::rectGrob(width = grid::unit(7, "pt"), height = grid::unit(7, "pt"), gp = grid::gpar(fill = s$fill, col = NA))',
              'else grid::pointsGrob(0.5, 0.5, pch = 4, gp = grid::gpar(col = "#62626B", fontsize = 4 / 0.75))',
            ],
            'rbind(transform(slices[names(SERIES)], used = rep(TRUE, nrow(slices))), transform(left_out[names(SERIES)], used = rep(FALSE, nrow(left_out))))',
          ).map((l) => l.replace('col = NA)),', 'col = NA))')),
        ]
      : []),
    '',
    'p <- ggplot() +',
    '  lapply(LAYERS[order(vapply(LAYERS, `[[`, 0, "level"))], `[[`, "layer") +',
    '  coord_fixed(xlim = c(-1, 1), ylim = c(-1, 1), clip = "off") +',
    `  theme_void(base_size = ${pt(t.numbers)}, base_family = "sans") +`,
    `  theme(legend.text = element_text(size = ${pt(t.legend)}, margin = margin(l = 3)), legend.key.size = unit(${pt(t.legend * 1.4)}, "pt"), plot.margin = margin(4, 4, 4, 4, "pt"),`,
    `        plot.title = element_text(size = ${pt(t.title)}, face = "bold", hjust = 0.5))${plan.legend ? ' +' : ''}`,
    ...(plan.legend ? ['  legend_place'] : []),
  ];
}

/** An axis with numbers: its scale, its numbers where the graph has them. */
function scaleR(which: 'x' | 'y', a: PlannedAxis): { before: string[]; call: string } {
  const args: string[] = [];
  if (a.ticks.length > 0) args.push(`breaks = c(${a.ticks.map((t) => num(t.value)).join(', ')})`, `labels = ${labels(a.ticks.map((t) => t.label))}`);
  if (a.scale === 'log10' && !a.reverse) {
    args.push('guide = if (packageVersion("ggplot2") >= "3.5.0") "axis_logticks" else "axis"');
    return { before: [], call: `scale_${which}_log10(${args.join(', ')})` };
  }
  if (a.scale === 'linear') return { before: [], call: `scale_${which}_${a.reverse ? 'reverse' : 'continuous'}(${args.join(', ')})` };
  const [to, back] =
    a.scale === 'log10' ? ['log10(v)', '10^v'] : a.scale === 'log2' ? ['log2(v)', '2^v'] : ['log(v)', 'exp(v)'];
  const name = `${which}_scale`;
  const turned = a.reverse ? back.replace('v)', '-v)').replace('^v', '^(-v)') : back;
  return {
    before: [
      `${name} <- scales::trans_new(${rStr(`${a.reverse ? 'reversed ' : ''}${a.scale}`)}, function(v) ${a.reverse ? '-' : ''}${to}, function(v) ${turned}, domain = c(1e-300, Inf))`,
    ],
    call: `do.call(scale_${which}_continuous, c(list(${args.join(', ')}), setNames(list(${name}), if (packageVersion("ggplot2") >= "3.5.0") "transform" else "trans")))`,
  };
}

/** Puts the layers together with the axes, the text and the legend. */
function assembleR(plan: GraphPlan, lines: boolean): string[] {
  const t = plan.textPt;
  const numbersOnX = plan.kind === 'xy' || plan.kind === 'survival';
  const x = numbersOnX && plan.x ? scaleR('x', plan.x) : null;
  const y = plan.y ? scaleR('y', plan.y) : null;
  const names = plan.kind === 'grouped' || plan.kind === 'counts' ? 'ROW_LABELS' : seriesLabels(plan);
  const hidden = (['x', 'y'] as const).filter((w) => plan[w]?.hidden);
  const title = (a: PlannedAxis | null) => (a?.title ? label(a.title) : 'NULL');
  const turn = plan.nameTurnDeg > 0;
  const out: string[] = [];
  for (const [a, at] of [[plan.y, 'h'], [plan.x, 'v']] as const) {
    for (const [values, width] of [[a?.grid ?? [], GRID_PT], [a?.minorGrid ?? [], MINOR_GRID_PT]] as const) {
      if (values.length > 0) out.push(`draw(-2, geom_${at}line(${at === 'h' ? 'y' : 'x'}intercept = c(${values.map(num).join(', ')}), colour = ${rStr(GRID_COLOR)}, linewidth = line_width(${width})))`);
    }
  }
  for (const l of plan.lines) {
    const at = l.axis === 'y' ? 'yintercept' : 'xintercept';
    out.push(`draw(0, geom_${l.axis === 'y' ? 'h' : 'v'}line(${at} = ${num(l.value)}, colour = ${rStr(l.color)}, linewidth = line_width(${pt(l.widthPt)}), linetype = ${rStr(l.style)}))`);
    if (l.label) {
      out.push(
        `draw(0, annotate("text", ${l.axis === 'y' ? `x = Inf, y = ${num(l.value)}, hjust = 1, vjust = -0.4` : `x = ${num(l.value)}, y = Inf, hjust = -0.1, vjust = 1.2`}, label = ${label(l.label)}, colour = ${rStr(l.color)}, size = ${pt(t.numbers)} / .pt))`,
      );
    }
  }
  if (x) out.push(...x.before);
  if (y) out.push(...y.before);
  out.push(
    '',
    'p <- ggplot() +',
    '  lapply(LAYERS[order(vapply(LAYERS, `[[`, 0, "level"))], `[[`, "layer") +',
    `  ${x ? x.call : `scale_x_continuous(breaks = seq_along(${names}), labels = ${names})`} +`,
    ...(y ? [`  ${y.call} +`] : []),
    `  coord_cartesian(xlim = X_RANGE, ylim = Y_RANGE, expand = FALSE, clip = ${lines ? 'if (CUT) "on" else "off"' : '"off"'}) +`,
    `  labs(x = ${title(plan.x)}, y = ${title(plan.y)}) +`,
    `  theme_classic(base_size = ${pt(t.numbers)}, base_family = "sans") +`,
    '  theme(',
    '    axis.line = element_line(linewidth = line_width(0.5), lineend = "round"),',
    '    axis.ticks = element_line(linewidth = line_width(0.5), colour = "black"),',
    `    axis.text = element_text(size = ${pt(t.numbers)}, colour = "black"),`,
    `    axis.title = element_text(size = ${pt(t.axisTitles)}),`,
    `    plot.title = element_text(size = ${pt(t.title)}, face = "bold", hjust = 0.5),`,
    ...(turn ? [`    axis.text.x = element_text(angle = ${Math.round(plan.nameTurnDeg)}, hjust = 1, vjust = 1),`] : []),
    ...hidden.flatMap((w) => [`    axis.line.${w} = element_blank(), axis.ticks.${w} = element_blank(), axis.text.${w} = element_blank(),`]),
    `    legend.text = element_text(size = ${pt(t.legend)}, margin = margin(l = 3)),`,
    `    legend.key.height = unit(${pt(t.legend * 1.4)}, "pt"), legend.key.width = unit(${plan.kind === 'xy' || plan.kind === 'survival' ? 16 : 9}, "pt"),`,
    '    legend.key = element_blank(), plot.margin = margin(6, 10, 4, 4, "pt"),',
    `    legend.background = ${plan.legendFrame ? 'element_rect(fill = alpha("white", 0.85), colour = "#D1D5DB", linewidth = line_width(0.5))' : 'element_blank()'}`,
    `  )${plan.legend ? ' +' : ''}`,
    ...(plan.legend ? ['  legend_place'] : []),
  );
  return out;
}

const RESULT_THEME_R = (plan: GraphPlan): string[] => [
  'graph_theme <- theme_classic(base_size = ' + pt(plan.textPt.numbers) + ', base_family = "sans") +',
  '  theme(axis.line = element_line(linewidth = line_width(0.5), lineend = "round"),',
  '        axis.ticks = element_line(linewidth = line_width(0.5)),',
  '        legend.key = element_blank(), legend.background = element_blank(), plot.margin = margin(6, 10, 4, 4, "pt"),',
  '        axis.text = element_text(colour = "black"),',
  `        axis.title = element_text(size = ${pt(plan.textPt.axisTitles)}),`,
  `        plot.title = element_text(size = ${pt(plan.textPt.title)}, face = "bold", hjust = 0.5))`,
  'expand_palette <- function(pal, n) {',
  '  n <- max(1L, as.integer(n))',
  '  if (n <= length(pal)) pal[seq_len(n)] else grDevices::colorRampPalette(pal)(n)',
  '}',
];

/** A graph that is the result of an analysis the script has just run. */
function drawResultR(plan: GraphPlan): string[] {
  if (plan.result === 'correlation') {
    return [
      'hm_df <- expand.grid(var1 = corr_vars, var2 = rev(corr_vars), stringsAsFactors = FALSE)',
      'hm_df$r <- mapply(function(a, b) r_mat[a, b], hm_df$var1, hm_df$var2)',
      'hm_df$var1 <- factor(hm_df$var1, levels = corr_vars)',
      'hm_df$var2 <- factor(hm_df$var2, levels = rev(corr_vars))',
      'hm_df$label <- ifelse(is.finite(hm_df$r), sprintf("%.2f", hm_df$r), "")',
      'p <- ggplot(hm_df, aes(x = var1, y = var2, fill = r)) +',
      '  geom_tile(color = "#FFFFFF", linewidth = 0.5) +',
      '  geom_text(aes(label = label), size = 2.4, color = "#111114") +',
      '  scale_fill_gradient2(low = "#2563EB", mid = "#FFFFFF", high = "#DC2626", midpoint = 0, limits = c(-1, 1), na.value = "#E5E7EB", name = "r") +',
      '  coord_fixed() +',
      '  labs(x = NULL, y = NULL) +',
      '  graph_theme + theme(axis.text.x = element_text(angle = 35, hjust = 1))',
    ];
  }
  if (plan.result === 'roc') {
    return [
      ...inside(1, 0, 1, 0),
      'p <- ggplot(roc_plot_df, aes(x = fpr, y = tpr, color = curve)) +',
      '  geom_abline(slope = 1, intercept = 0, linetype = "dashed", color = "#9CA3AF", linewidth = 0.4) +',
      '  geom_path(linewidth = 0.75) +',
      '  scale_color_manual(values = expand_palette(PALETTE, length(unique(roc_plot_df$curve)))) +',
      '  coord_cartesian(xlim = c(0, 1), ylim = c(0, 1), expand = FALSE, clip = "off") +',
      `  labs(x = ${plan.x?.title ? label(plan.x.title) : '"1 - Specificity (FPR)"'}, y = ${plan.y?.title ? label(plan.y.title) : '"Sensitivity (TPR)"'}, color = NULL) +`,
      '  graph_theme + legend_place',
    ];
  }
  return [
    ...inside(0, 1, 0, 1),
    'p <- ggplot(pca_score_df, aes(x = PC1, y = PC2)) +',
    '  geom_hline(yintercept = 0, linetype = "dashed", color = "#D1D5DB", linewidth = 0.35) +',
    '  geom_vline(xintercept = 0, linetype = "dashed", color = "#D1D5DB", linewidth = 0.35) +',
    '  labs(x = sprintf("PC1 (%.1f%%)", pca_var_exp[1L] * 100), y = sprintf("PC2 (%.1f%%)", pca_var_exp[2L] * 100), color = NULL) +',
    '  graph_theme + legend_place',
    'if (".group" %in% names(pca_score_df)) {',
    '  p <- p + geom_point(aes(color = .group), size = 1.8, alpha = 0.85) +',
    '    scale_color_manual(values = expand_palette(PALETTE, length(levels(pca_score_df$.group))))',
    '} else {',
    '  p <- p + geom_point(color = PALETTE[1L], size = 1.8, alpha = 0.85)',
    '}',
    'if (nrow(pca_load_df) > 0L && nrow(pca_load_df) <= 12L) {',
    '  sc_rad <- max(abs(c(pca_score_df$PC1, pca_score_df$PC2)), na.rm = TRUE)',
    '  ld_rad <- max(sqrt(pca_load_df$PC1^2 + pca_load_df$PC2^2), na.rm = TRUE)',
    '  if (is.finite(sc_rad) && is.finite(ld_rad) && ld_rad > 0) {',
    '    arr_s <- 0.72 * sc_rad / ld_rad',
    '    pca_load_df$xend <- pca_load_df$PC1 * arr_s',
    '    pca_load_df$yend <- pca_load_df$PC2 * arr_s',
    '    p <- p + geom_segment(data = pca_load_df, aes(x = 0, y = 0, xend = xend, yend = yend), inherit.aes = FALSE, color = "#374151", linewidth = 0.4, arrow = grid::arrow(length = grid::unit(1.5, "mm"))) +',
    '      geom_text(data = pca_load_df, aes(x = xend * 1.08, y = yend * 1.08, label = variable), inherit.aes = FALSE, size = 2.1, color = "#111114")',
    '  }',
    '}',
  ];
}

export interface DrawingOptions {
  /** A summary table with a lower and an upper limit instead of one error. */
  asymmetric?: boolean;
  /** The data are a table of variables side by side. */
  wide?: boolean;
}

/** The drawing itself, as a ggplot named `p`. */
export function drawGraphR(plan: GraphPlan, options: DrawingOptions = {}): string[] {
  if (plan.kind === 'none') {
    return ['', `# ${rComment(plan.why ?? '')}`, `cat(${rStr(`No figure: ${plan.why ?? ''}`)}, "\\n")`];
  }
  const out: string[] = ['', '# --- Drawing -----------------------------------------------------------------'];
  if (plan.omitted.length > 0) out.push(`# ${rComment(`On the graph in the project and not drawn here: ${plan.omitted.join('; ')}.`)}`);
  out.push('library(ggplot2)', ...SIZES_R);
  const title = plan.title ? [`p <- p + labs(title = ${label(plan.title)})`] : [];
  if (plan.kind === 'result') return [...out, '', ...RESULT_THEME_R(plan), '', ...drawResultR(plan), ...title];

  const groups = plan.kind === 'column' || plan.kind === 'grouped';
  const points = plan.kind === 'xy' || (groups && plan.style !== 'bar_only');
  const errors = plan.kind === 'xy' || groups || plan.kind === 'nested';
  const lines = plan.kind === 'xy' || plan.kind === 'survival';
  if (plan.xErrors.length > 0) {
    out.push('', '# Error of X, by table row.', `X_ERRORS <- data.frame(row = ${rVecNum(plan.xErrors.map((e) => e.row))}, x_low = ${rVecNum(plan.xErrors.map((e) => e.low))}, x_high = ${rVecNum(plan.xErrors.map((e) => e.high))})`);
  }
  out.push(...LAYERS_R);
  if (errors || plan.kind === 'survival') out.push(...ON_AXIS_R);
  if (errors) {
    out.push('', shiftR('beside', 'x', 'X_RANGE', plan.kind === 'xy' && isLog(plan.x), plan.frame.width));
    if (!plan.entered) out.push(...ERROR_BAR_R);
    else if (!options.asymmetric) out.push(...enteredErrorBarR(plan.entered));
  }
  if (plan.xErrors.length > 0 || (plan.kind === 'survival' && plan.survival.censorTicks)) out.push('', shiftR('above', 'y', 'Y_RANGE', isLog(plan.y), plan.frame.height));
  if (plan.kind === 'survival') out.push(...survivalHelperR(plan), '', 'CUT <- FALSE  # a curve that runs out of the axes is cut there');
  if (points) out.push(...DRAW_POINTS_R);
  if (errors) out.push(...DRAW_ERRORS_R);
  if (plan.kind === 'xy') out.push(...DRAW_LINE_R);
  if (groups) out.push(...drawGroupR(plan));
  out.push('');
  switch (plan.kind) {
    case 'xy':
      out.push(...drawXyR(plan, Boolean(options.asymmetric)));
      break;
    case 'column':
      out.push(...drawColumnR(plan, Boolean(options.wide)));
      break;
    case 'grouped':
      out.push(...drawGroupedR(plan));
      break;
    case 'nested':
      out.push(...drawNestedR(plan));
      break;
    case 'survival':
      out.push(...drawSurvivalR(plan));
      break;
    case 'counts':
      out.push(...drawCountsR(plan));
      break;
    case 'pie':
      out.push(...drawPieR(plan));
      break;
  }
  if (plan.kind !== 'pie') out.push(...assembleR(plan, lines));
  out.push(...title);
  return out;
}
