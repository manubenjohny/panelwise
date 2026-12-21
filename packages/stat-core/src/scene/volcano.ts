/**
 * Volcano plot (`PlotSpec.kind === 'volcano'`): fold change (x) against −log10 P (y), one small
 * point per row (gene, protein). Hits past both thresholds are coloured up / down, the rest grey;
 * dashed lines mark the thresholds; the most significant hits (and any named ones) are labelled,
 * the labels kept off each other and off the points.
 *
 * Pure TypeScript (zero DOM, zero Node builtins).
 */

import type { DataTable, PlotSpec, VolcanoPlotOptions } from '../schema/types.js';
import {
  axisMarginsMm,
  figureAxisSpec,
  figureMessage,
  figureTopMargin,
  figureTypography,
  nearestOnBox,
  placeLabelsMm,
  renderFigureAnnotations,
  startFigureScene,
  type BoxMm,
} from './figure-kit.js';
import {
  guessVolcanoColumns,
  looksAdjustedP,
  pColumnIsNegLog10,
  tableColumnsView,
  tableRowNames,
  type TableNumericColumn,
} from './graph-types.js';
import {
  createAxisMapper,
  estimateTextWidthMm,
  registerPlotClip,
  renderAxesToScene,
  renderPlotTitleToScene,
  type PlotBoxMm,
  type TypographySpec,
} from './layout.js';
import { renderSimpleReferenceLines } from './plot-overlays.js';
import { PT_TO_MM, getOrCreateLayer, type SceneDocument } from './types.js';
import { maxOfAll } from '../math/spread-safe.js';

export const VOLCANO_DEFAULT_COLOURS = { up: '#D55E00', down: '#0072B2', ns: '#C4C4CA' } as const;

export type VolcanoStatus = 'up' | 'down' | 'ns';

export interface VolcanoPoint {
  /** Row of the table (0-based). */
  row: number;
  name: string;
  foldChange: number;
  /** P as entered (null when the column holds −log10 P). */
  p: number | null;
  /** −log10 P (P = 0 is drawn at the highest finite value). */
  negLog10P: number;
  status: VolcanoStatus;
  /** P was 0: drawn at the top. */
  capped?: boolean;
}

export interface VolcanoData {
  points: VolcanoPoint[];
  foldChangeColumn: TableNumericColumn;
  pColumn: TableNumericColumn;
  labelColumnName?: string;
  pIsNegLog10: boolean;
  adjusted: boolean;
  foldChangeThreshold: number;
  pThreshold: number;
  negLog10Threshold: number;
  up: number;
  down: number;
  /** Indices into `points` to label, most important first. */
  labelled: number[];
}

/** The points of a volcano plot (null when the table has no fold-change and P columns). */
export function volcanoData(table: DataTable, opts: VolcanoPlotOptions = {}): VolcanoData | null {
  const view = tableColumnsView(table);
  if (!view || view.numeric.length < 2) return null;
  const guess = guessVolcanoColumns(view);
  const fcCol = view.numeric.find((c) => c.id === opts.foldChangeColumnId) ?? view.numeric.find((c) => c.id === guess.foldChangeId);
  const pCol = view.numeric.find((c) => c.id === opts.pValueColumnId) ?? view.numeric.find((c) => c.id === guess.pValueId);
  if (!fcCol || !pCol) return null;
  const pIsNegLog10 = opts.pIsNegLog10 ?? pColumnIsNegLog10(pCol);
  const { names, columnName } = tableRowNames(view, opts.labelColumnId);
  const fcThr = Math.abs(opts.foldChangeThreshold ?? 1);
  const pThr = opts.pThreshold && opts.pThreshold > 0 && opts.pThreshold <= 1 ? opts.pThreshold : 0.05;
  const nlpThr = -Math.log10(pThr);

  const raw: Array<{ row: number; fc: number; p: number | null; nlp: number }> = [];
  for (let i = 0; i < view.rowCount; i++) {
    const fc = fcCol.values[i]!;
    const pv = pCol.values[i]!;
    if (!Number.isFinite(fc) || !Number.isFinite(pv)) continue;
    if (pIsNegLog10) raw.push({ row: i, fc, p: null, nlp: pv });
    else if (pv >= 0 && pv <= 1) raw.push({ row: i, fc, p: pv, nlp: pv > 0 ? -Math.log10(pv) : Infinity });
  }
  const finiteMax = maxOfAll(0, raw.filter((r) => Number.isFinite(r.nlp)).map((r) => r.nlp));
  const points: VolcanoPoint[] = raw.map((r) => {
    const capped = !Number.isFinite(r.nlp);
    const nlp = capped ? Math.max(finiteMax, nlpThr) : r.nlp;
    const sig = r.p !== null ? r.p < pThr : nlp > nlpThr;
    const status: VolcanoStatus = sig && r.fc >= fcThr && r.fc > 0 ? 'up' : sig && r.fc <= -fcThr && r.fc < 0 ? 'down' : 'ns';
    return { row: r.row, name: names[r.row] ?? String(r.row + 1), foldChange: r.fc, p: r.p, negLog10P: nlp, status, ...(capped ? { capped: true } : {}) };
  });

  // Labels: named rows first (in the order given), then the most significant hits.
  const labelled: number[] = [];
  const taken = new Set<number>();
  const wanted = (opts.labelNames ?? []).map((n) => n.trim().toLowerCase()).filter(Boolean);
  for (const w of wanted) {
    const i = points.findIndex((p) => p.name.trim().toLowerCase() === w);
    if (i >= 0 && !taken.has(i)) {
      taken.add(i);
      labelled.push(i);
    }
  }
  const top = Math.max(0, Math.floor(opts.labelTop ?? 10));
  const hits = points
    .map((p, i) => ({ p, i }))
    .filter(({ p, i }) => p.status !== 'ns' && !taken.has(i))
    .sort((a, b) => b.p.negLog10P - a.p.negLog10P || Math.abs(b.p.foldChange) - Math.abs(a.p.foldChange) || a.p.row - b.p.row)
    .slice(0, top);
  for (const h of hits) labelled.push(h.i);

  return {
    points,
    foldChangeColumn: fcCol,
    pColumn: pCol,
    labelColumnName: columnName,
    pIsNegLog10,
    adjusted: looksAdjustedP(pCol.name),
    foldChangeThreshold: fcThr,
    pThreshold: pThr,
    negLog10Threshold: nlpThr,
    up: points.filter((p) => p.status === 'up').length,
    down: points.filter((p) => p.status === 'down').length,
    labelled,
  };
}

/** Default x-axis title from the fold-change column ("log₂ fold change"). */
function foldChangeTitle(name: string): string {
  if (/log\s*_?10/i.test(name)) return 'log₁₀ fold change';
  if (/\bln\b|natural/i.test(name)) return 'ln fold change';
  if (/log|lfc/i.test(name) || /fold|fc/i.test(name)) return 'log₂ fold change';
  return name;
}

export interface VolcanoRenderInput {
  table: DataTable;
  spec?: Partial<PlotSpec>;
  typography?: Partial<TypographySpec>;
}

export function buildVolcanoScene(input: VolcanoRenderInput): SceneDocument {
  const spec = input.spec;
  const opts: VolcanoPlotOptions = spec?.volcano ?? {};
  const typo = figureTypography(spec, input.typography);
  const doc = startFigureScene(spec, input.table.name, typo);
  const data = volcanoData(input.table, opts);
  if (!data) return figureMessage(doc, 'Needs a fold-change column and a P-value column', typo);
  if (data.points.length === 0) return figureMessage(doc, 'No rows with both a fold change and a P value', typo);

  const W = doc.widthMm;
  const H = doc.heightMm;
  const colours = {
    up: opts.upColor ?? VOLCANO_DEFAULT_COLOURS.up,
    down: opts.downColor ?? VOLCANO_DEFAULT_COLOURS.down,
    ns: opts.nsColor ?? VOLCANO_DEFAULT_COLOURS.ns,
  };
  const xLabel = foldChangeTitle(data.foldChangeColumn.name);
  const yLabel = data.adjusted ? '−log₁₀ adjusted P' : '−log₁₀ P';
  const xSpec = figureAxisSpec(spec?.xAxis, xLabel);
  const ySpec = figureAxisSpec(spec?.yAxis, yLabel);

  // Symmetric fold-change range; significance from 0.
  const maxAbs = maxOfAll(data.foldChangeThreshold * 1.5, data.points.map((p) => Math.abs(p.foldChange))) * 1.05 || 1;
  const maxY = maxOfAll(data.negLog10Threshold * 1.5, data.points.map((p) => p.negLog10P)) * 1.05 || 1;
  const yProbe = createAxisMapper(0, maxY, 100, 0, ySpec, 5);
  const top = figureTopMargin(spec, W, typo);
  const margins = axisMarginsMm(typo, yProbe.ticks.filter((t) => t.major).map((t) => t.label), Boolean(ySpec.label), Boolean(xSpec.label));
  const box: PlotBoxMm = {
    x: margins.left,
    y: top,
    width: Math.max(12, W - margins.left - 2.5),
    height: Math.max(10, H - top - margins.bottom),
  };
  const xAxis = createAxisMapper(-maxAbs, maxAbs, box.x, box.x + box.width, xSpec, 5);
  const yAxis = createAxisMapper(0, maxY, box.y + box.height, box.y, { ...ySpec, min: ySpec.min ?? 0 }, 5);
  doc.metadata = {
    ...doc.metadata,
    plotBoxMm: box,
    xDomain: { min: xAxis.domainMin, max: xAxis.domainMax, scale: 'linear' },
    yDomain: { min: yAxis.domainMin, max: yAxis.domainMax, scale: 'linear' },
  };
  renderAxesToScene(doc, box, xAxis, yAxis, xSpec, ySpec, typo);
  if (spec?.showTitle && spec.title) renderPlotTitleToScene(doc, spec.title, typo);
  const clipId = registerPlotClip(doc, `volcano-${spec?.id ?? input.table.id}`, box);

  // Threshold lines.
  const grid = getOrCreateLayer(doc, 'grid');
  const dash = { stroke: typo.mutedColor, strokeWidth: 0.5 * PT_TO_MM, strokeDasharray: [1.2, 1.0], clipId };
  if (data.foldChangeThreshold > 0) {
    for (const v of [-data.foldChangeThreshold, data.foldChangeThreshold]) {
      const x = xAxis.toMm(v);
      grid.nodes.push({ kind: 'line', x1: x, y1: box.y, x2: x, y2: box.y + box.height, ...dash, dataAttr: { role: 'volcano-threshold', axis: 'x' } });
    }
  }
  const yThr = yAxis.toMm(data.negLog10Threshold);
  grid.nodes.push({ kind: 'line', x1: box.x, y1: yThr, x2: box.x + box.width, y2: yThr, ...dash, dataAttr: { role: 'volcano-threshold', axis: 'y' } });

  // Points: grey first, hits on top.
  const r = ((opts.pointSizePt ?? 3) / 2) * PT_TO_MM;
  const layer = getOrCreateLayer(doc, 'data-points');
  const xy = data.points.map((p) => ({ x: xAxis.toMm(p.foldChange), y: yAxis.toMm(p.negLog10P), r }));
  for (const status of ['ns', 'down', 'up'] as const) {
    data.points.forEach((p, i) => {
      if (p.status !== status) return;
      layer.nodes.push({
        kind: 'circle',
        cx: xy[i]!.x,
        cy: xy[i]!.y,
        r,
        fill: colours[status],
        fillOpacity: status === 'ns' ? 0.8 : 0.9,
        stroke: 'none',
        clipId,
        dataAttr: { role: 'volcano-point', status, row: String(p.row) },
      });
    });
  }

  // Numbers of hits, top corners.
  const ann = getOrCreateLayer(doc, 'annotations');
  const pt = typo.annotationSizePt;
  const textH = pt * PT_TO_MM;
  const fixed: BoxMm[] = [];
  if (opts.showCounts !== false) {
    const downText = `${data.down} down`;
    const upText = `${data.up} up`;
    const y = box.y + 0.6 + textH * 0.8;
    ann.nodes.push({ kind: 'text', x: box.x + 1.0, y, text: downText, fontFamily: typo.fontFamily, fontSizePt: pt, fill: colours.down, textAnchor: 'start', dataAttr: { role: 'volcano-count', status: 'down' } });
    ann.nodes.push({ kind: 'text', x: box.x + box.width - 1.0, y, text: upText, fontFamily: typo.fontFamily, fontSizePt: pt, fill: colours.up, textAnchor: 'end', dataAttr: { role: 'volcano-count', status: 'up' } });
    fixed.push({ x: box.x + 1.0, y: y - textH, w: estimateTextWidthMm(downText, pt), h: textH * 1.2 });
    const upW = estimateTextWidthMm(upText, pt);
    fixed.push({ x: box.x + box.width - 1.0 - upW, y: y - textH, w: upW, h: textH * 1.2 });
  }

  // Labels of hits, kept off each other and the points.
  const labelPt = Math.max(5, pt - 1);
  const labelH = labelPt * PT_TO_MM;
  const inBox = (i: number) => xy[i]!.x >= box.x && xy[i]!.x <= box.x + box.width && xy[i]!.y >= box.y && xy[i]!.y <= box.y + box.height;
  const toLabel = data.labelled.filter(inBox);
  const placed = placeLabelsMm(
    toLabel.map((i) => ({ x: xy[i]!.x, y: xy[i]!.y, r, w: estimateTextWidthMm(data.points[i]!.name, labelPt), h: labelH * 1.05 })),
    xy,
    { x: box.x, y: box.y, w: box.width, h: box.height },
    fixed,
  );
  placed.forEach((b, k) => {
    const i = toLabel[k]!;
    const p = data.points[i]!;
    if (b.leader) {
      const end = nearestOnBox(b, xy[i]!.x, xy[i]!.y);
      const dx = end.x - xy[i]!.x;
      const dy = end.y - xy[i]!.y;
      const len = Math.hypot(dx, dy) || 1;
      ann.nodes.push({
        kind: 'line',
        x1: xy[i]!.x + (dx / len) * r,
        y1: xy[i]!.y + (dy / len) * r,
        x2: end.x,
        y2: end.y,
        stroke: typo.mutedColor,
        strokeWidth: 0.25 * PT_TO_MM,
        dataAttr: { role: 'volcano-leader' },
      });
    }
    ann.nodes.push({
      kind: 'text',
      x: b.x,
      y: b.y + b.h / 2,
      text: p.name,
      fontFamily: typo.fontFamily,
      fontSizePt: labelPt,
      fill: typo.inkColor,
      textAnchor: 'start',
      dominantBaseline: 'central',
      dataAttr: { role: 'volcano-label', row: String(p.row), status: p.status },
    });
  });

  const axes = { xToMm: xAxis.toMm, yToMm: yAxis.toMm };
  renderSimpleReferenceLines(doc, spec?.referenceLines, box, axes, typo);
  renderFigureAnnotations(doc, spec?.annotations, typo, { x: xAxis.toMm, y: yAxis.toMm });
  return doc;
}
