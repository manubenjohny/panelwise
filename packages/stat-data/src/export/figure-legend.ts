/**
 * Figure legend writer: drafts the legend of a figure (`LayoutSpec`) from what the project
 * knows, panel by panel in letter order.
 *
 *   Figure 1. Sodium currents. (a) Peak current against step voltage. Mean ± SEM; n = 12 per
 *   point. Two-way ANOVA with Šídák's multiple comparisons test; *P ≤ 0.05, **P ≤ 0.01.
 *   2 values excluded as outliers (ROUT, Q = 1%). (b) …
 *
 * Graphs: what is plotted (axis titles, groups), what the marks and error bars show (the same
 * wording as the source data workbook), n (per group, per point, or values from N animals for
 * nested data), the linked tests and how P values are shown, and excluded values. Recordings:
 * what is shown (mean of N sweeps, superimposed sweeps), the stimulus, scale-bar values.
 * Pictures: file, channels, scale bar. Chemical structures: their names.
 *
 * Scale-bar values and significance labels are read from the built figure scene, so the
 * legend says what is drawn. Pure TypeScript (zero DOM, zero Node builtins).
 */

import {
  buildLayoutScene,
  channelColourName,
  describeIllustration,
  stateLabel,
  evaluateWorkspace,
  illustrationCredit,
  artCredit,
  topologyCredit,
  isLetteredPanel,
  isSplicedPicture,
  isStepEnabled,
  layoutPanelLetters,
  panelsInLetterOrder,
  pictureLevelsLinear,
  plotAnalysisIds,
  primaryTraceChannel,
  seriesOnGraph,
  plainTextDeep,
  tableOnGraph,
  TRACE_TIME_UNIT_LABEL,
  type SceneDocument,
} from '@sigcurve/stat-core';
import {
  type AnalysisResult,
  type CellExclusion,
  type DataTable,
  type ImagePanelContent,
  type LayoutPanel,
  type LayoutSpec,
  type MoleculePanelContent,
  type PlotSpec,
  type SigCurveWorkspace,
  type TraceSet,
  type TransformNode,
} from '@sigcurve/stat-core/schema';
import { scaleBarLabelsByPanel, significanceLabelsByPanel, panelsShowingStatistics } from './figure-scene-walk.js';
import { describeErrorBars, graphTypeLabel } from './source-data.js';

// ============================================================================
// Public API
// ============================================================================

export type FigureLegendPanelKind = 'graph' | 'recording' | 'picture' | 'diagram' | 'structure' | 'illustration' | 'text' | 'shape';

export interface FigureLegendPanel {
  panelId: string;
  /** Panel letter as drawn (`a`, `B`, …). */
  letter: string;
  kind: FigureLegendPanelKind;
  /** The panel's sentences (what follows "(a)"). */
  text: string;
  /** n as written, e.g. "n = 8 (Control) and 9 (TTX)"; absent when the project does not know n. */
  nText?: string;
  /** The panel shows significance brackets or a P value. */
  showsStatistics: boolean;
}

export interface FigureLegendDraft {
  /** The whole legend: "Figure 1. Title. (a) … (b) …". */
  text: string;
  /** e.g. "Figure 1". */
  heading: string;
  /** Figure title taken from its name ('' when the name is only "Figure 1"). */
  title: string;
  panels: FigureLegendPanel[];
}

export interface FigureLegendOptions {
  /** Built figure scene (read for scale-bar values and significance labels). Default: built here. */
  scene?: SceneDocument;
  /** Overrides the figure number taken from the name or the figure's place in the project. */
  figureNumber?: string | number;
}

/**
 * Draft the legend of a figure from the project.
 *
 * @throws Error when `layoutId` does not name a figure of the workspace.
 */
export function draftFigureLegend(
  workspace: SigCurveWorkspace,
  layoutId: string,
  options: FigureLegendOptions = {},
): FigureLegendDraft {
  const layoutIndex = workspace.layouts.findIndex((l) => l.id === layoutId);
  const layout = workspace.layouts[layoutIndex];
  if (!layout) throw new Error(`Figure "${layoutId}" was not found in the project.`);
  const ctx = createContext(workspace, layout, options.scene);

  const { number, title } = figureNumberAndTitle(layout.name, layoutIndex + 1);
  const heading = `Figure ${options.figureNumber ?? number}`;
  const letters = layoutPanelLetters(layout);
  const navLetters = layoutPanelLetters(layout, { forNavigation: true });

  const panels: FigureLegendPanel[] = [];
  for (const panel of panelsInLetterOrder(layout)) {
    if (panel.unplaced || !isLetteredPanel(panel)) continue;
    const letter = (letters.get(panel.id) || navLetters.get(panel.id) || '').trim();
    panels.push(describePanel(ctx, panel, letter));
  }

  const parts: string[] = [`${heading}.`];
  if (title) parts.push(sentence(title));
  for (const p of panels) {
    if (!p.text) continue;
    parts.push(p.letter ? `(${p.letter}) ${p.text}` : p.text);
  }
  return plainTextDeep({ text: parts.join(' '), heading, title, panels });
}

/** The figure's saved legend, or a fresh draft when none has been written. */
export function figureLegendText(workspace: SigCurveWorkspace, layoutId: string, options: FigureLegendOptions = {}): string {
  const saved = workspace.layouts.find((l) => l.id === layoutId)?.legend?.text?.trim();
  return saved || draftFigureLegend(workspace, layoutId, options).text;
}

/**
 * Figure number and title from a figure name: "Figure 2 — Sodium currents" → 2, "Sodium
 * currents"; "Sodium currents" → `fallback`, "Sodium currents"; "Untitled figure" → no title.
 */
export function figureNumberAndTitle(name: string, fallback: number): { number: string; title: string } {
  const trimmed = name.trim();
  const m = /^(?:supplementary\s+)?fig(?:ure)?\.?\s*(\d+[a-z]?|s\d+)(?!\w)\s*[—–:.|-]*\s*(.*)$/i.exec(trimmed);
  if (m) return { number: m[1]!, title: cleanTitle(m[2] ?? '') };
  if (/^(untitled|new)\s+figure\b/i.test(trimmed) || /^figure$/i.test(trimmed)) return { number: String(fallback), title: '' };
  return { number: String(fallback), title: cleanTitle(trimmed) };
}

// ============================================================================
// Context
// ============================================================================

interface LegendContext {
  ws: SigCurveWorkspace;
  layout: LayoutSpec;
  results: () => Readonly<Record<string, AnalysisResult>>;
  resolved: () => Readonly<Record<string, DataTable>>;
  scaleBars: () => Map<string, { x: string[]; y: string[] }>;
  significance: () => Map<string, string[]>;
  statistics: () => Set<string>;
}

function createContext(ws: SigCurveWorkspace, layout: LayoutSpec, givenScene?: SceneDocument): LegendContext {
  let evaluated: ReturnType<typeof evaluateWorkspace> | null | undefined;
  const evaluation = () => {
    if (evaluated === undefined) {
      try {
        evaluated = evaluateWorkspace(ws, { generateMethods: false, now: ws.updatedAt });
      } catch {
        evaluated = null;
      }
    }
    return evaluated;
  };
  let scene: SceneDocument | null | undefined = givenScene;
  const getScene = (): SceneDocument | null => {
    if (scene === undefined) {
      try {
        const snapshot = ws.computedSnapshot ?? evaluation()?.snapshot;
        scene = buildLayoutScene(layout, {
          ...ws,
          ...(snapshot ? { computedSnapshot: snapshot } : {}),
          plots: ws.plots.map((p) => ({ ...p, cvdSimulation: 'none' as const })),
        });
      } catch {
        scene = null;
      }
    }
    return scene;
  };
  const memo = <T>(make: (doc: SceneDocument) => T, empty: () => T) => {
    let v: T | undefined;
    return () => {
      if (v === undefined) {
        const doc = getScene();
        v = doc ? make(doc) : empty();
      }
      return v;
    };
  };
  return {
    ws,
    layout,
    results: () => ws.computedSnapshot?.results ?? evaluation()?.snapshot.results ?? {},
    resolved: () => {
      const snap = ws.computedSnapshot?.derivedTables;
      const ev = snap ? null : evaluation();
      return { ...(ev?.resolvedTables ?? {}), ...(snap ?? {}) };
    },
    scaleBars: memo(scaleBarLabelsByPanel, () => new Map()),
    significance: memo(significanceLabelsByPanel, () => new Map()),
    statistics: memo(panelsShowingStatistics, () => new Set()),
  };
}

// ============================================================================
// Panels
// ============================================================================

function describePanel(ctx: LegendContext, panel: LayoutPanel, letter: string): FigureLegendPanel {
  const base = { panelId: panel.id, letter, showsStatistics: ctx.statistics().has(panel.id) };
  const c = panel.content;
  const insets = insetSentence(panel);
  const withInsets = (text: string) => [text, insets].filter(Boolean).join(' ');
  if (c?.kind === 'image') return { ...base, kind: 'picture', text: withInsets(describePicture(ctx, c)) };
  if (c?.kind === 'diagram') {
    const asset = ctx.ws.assets?.find((a) => a.id === c.assetId);
    return { ...base, kind: 'diagram', text: withInsets(asset ? `Schematic (${asset.name}).` : 'Schematic.') };
  }
  if (c?.kind === 'molecule') return { ...base, kind: 'structure', text: `Chemical structure of ${moleculeName(c)}.` };
  if (c?.kind === 'illustration') {
    const illustration = ctx.ws.illustrations?.find((d) => d.id === c.illustrationId);
    const origins = illustration ? describeIllustration(ctx.ws, illustration, c.stateId) : [];
    const names = joinList([...new Set(origins.map((o) => o.partName).filter(Boolean))]);
    const state = illustration ? stateLabel(illustration, c.stateId) : '';
    return { ...base, kind: 'illustration', text: withInsets([`Illustration${names ? ` of ${names}` : ''}${state ? ` (${state})` : ''}.`, illustrationCredit(origins), illustration ? topologyCredit(illustration, c.stateId) : '', illustration ? artCredit(illustration, c.stateId) : ''].filter(Boolean).join(' ')) };
  }
  if (c?.kind === 'text') return { ...base, kind: 'text', text: sentence(c.text.split('\n')[0] ?? '') };
  if (c?.kind === 'shape') return { ...base, kind: 'shape', text: c.label?.trim() ? sentence(c.label) : '' };

  const plot = ctx.ws.plots.find((p) => p.id === panel.plotId);
  if (!plot) return { ...base, kind: 'graph', text: 'Graph not found in the project.' };
  if (plot.kind === 'trace') {
    const set = ctx.ws.traceSets?.find((t) => t.id === plot.sourceId);
    return { ...base, kind: 'recording', text: withInsets(describeRecording(ctx, panel, plot, set)) };
  }
  const graph = describeGraph(ctx, panel, plot);
  return { ...base, kind: 'graph', text: withInsets(graph.text), ...(graph.nText ? { nText: graph.nText } : {}) };
}

// ----------------------------------------------------------------------------
// Graphs
// ----------------------------------------------------------------------------

interface ResolvedTable {
  table?: DataTable;
  root?: DataTable;
  chain: TransformNode[];
}

function resolveTable(ctx: LegendContext, sourceId: string): ResolvedTable {
  const ws = ctx.ws;
  const direct = ws.tables.find((t) => t.id === sourceId);
  if (direct) return { table: direct, root: direct, chain: [] };
  const chain: TransformNode[] = [];
  const seen = new Set<string>();
  let cur = sourceId;
  while (!seen.has(cur)) {
    seen.add(cur);
    const t = ws.transforms.find((x) => x.id === cur);
    if (!t) break;
    chain.unshift(t);
    cur = t.sourceId;
  }
  const root = ws.tables.find((t) => t.id === cur);
  const table = ctx.resolved()[sourceId] ?? root;
  return { table, root, chain };
}

function describeGraph(ctx: LegendContext, panel: LayoutPanel, plot: PlotSpec): { text: string; nText?: string } {
  const { table, root, chain } = resolveTable(ctx, plot.sourceId);
  const sentences: string[] = [];
  if (plot.kind === 'roc') {
    const roc = describeRoc(ctx, plot);
    if (roc) {
      sentences.push(roc.text);
      const excluded = table ? exclusionsSentence(ctx, root ?? table, chain) : '';
      if (excluded) sentences.push(excluded);
      return { text: sentences.join(' '), ...(roc.nText ? { nText: roc.nText } : {}) };
    }
  }
  sentences.push(sentence(whatIsPlotted(plot, table)));
  if (!table) return { text: sentences.join(' ') };

  // What the marks show (same wording as the source data workbook).
  const shown = marksSentence(plot, table);
  const nText = describeN(table, plot);
  const first = [shown, nText].filter(Boolean).join('; ');
  if (first) sentences.push(sentence(first));

  const fits = linkedResults(ctx, plot).filter((r) => r.result.kind === 'nonlinear_regression');
  for (const f of fits) {
    if (f.result.kind !== 'nonlinear_regression') continue;
    sentences.push(`Line${f.result.fits.length > 1 ? 's' : ''}, ${lowerFirst(f.result.equationName)} fit.`);
  }

  const stats = statisticsSentence(ctx, panel, plot);
  if (stats) sentences.push(stats);

  const excluded = exclusionsSentence(ctx, root ?? table, chain);
  if (excluded) sentences.push(excluded);
  const overlays = overlaySentence(plot);
  if (overlays) sentences.push(overlays);
  const bars = scaleBarSentence(ctx, panel.id);
  if (bars) sentences.push(bars);
  return { text: sentences.join(' '), ...(nText ? { nText } : {}) };
}

/** "ROC curve, Disease against Control; AUC 0.93 (95% CI 0.86–1.00); n = 25 controls and 25 cases." */
function describeRoc(ctx: LegendContext, plot: PlotSpec): { text: string; nText?: string } | null {
  const linked = linkedResults(ctx, plot).find((r) => r.result.kind === 'roc');
  if (!linked || linked.result.kind !== 'roc' || linked.result.curves.length === 0) return null;
  const res = linked.result;
  const level = Math.round((1 - res.alpha) * 100);
  const drawn = seriesOnGraph(plot, res.curves);
  const curves = drawn.map(
    (c) => `${seriesName(plot, c.id, c.name)}, area under the curve ${c.auc.toFixed(2)} (${level}% CI ${c.ciLower.toFixed(2)}–${Math.min(1, c.ciUpper).toFixed(2)})`,
  );
  const ns = drawn.map((c) => `${c.nControl} controls and ${c.nCase} cases`);
  const nText = new Set(ns).size === 1 ? `n = ${ns[0]}` : undefined;
  const parts = [`ROC curve${curves.length > 1 ? 's' : ''}: ${curves.join('; ')}`];
  if (nText) parts.push(nText);
  let text = sentence(parts.join('; '));
  if (res.comparison && [res.comparison.curveAId, res.comparison.curveBId].every((id) => drawn.some((c) => c.id === id))) {
    text += ` Areas compared with the DeLong test; ${formatP(res.comparison.pValue)}.`;
  }
  return { text, ...(nText ? { nText } : {}) };
}

/** "Peak current against step voltage", "Peak amplitude for Control and TTX". */
function whatIsPlotted(plot: PlotSpec, source: DataTable | undefined): string {
  const table = source && tableOnGraph(plot, source);
  const y = stripUnits(plot.yAxis?.title) || stripUnits(tableYTitle(table));
  const x = stripUnits(plot.xAxis?.title) || stripUnits(table?.kind === 'xy' ? table.xTitle : undefined);
  const fallback = plot.title?.trim() || plot.name.trim() || (table ? graphTypeLabel(plot, table) : 'Graph');
  if (!table) return fallback;
  switch (table.kind) {
    case 'xy': {
      const visible = table.series.filter((s) => plot.seriesStyles?.find((st) => st.seriesId === s.id)?.visible !== false);
      const sets = visible.length > 1 ? ` for ${joinList(visible.map((s) => seriesName(plot, s.id, s.name)))}` : '';
      return y && x ? `${y} against ${lowerFirst(x)}${sets}` : `${fallback}${sets}`;
    }
    case 'column':
      return `${y || fallback} for ${joinList(table.columns.map((c) => seriesName(plot, c.id, c.name)))}`;
    case 'grouped': {
      const by = table.rowFactorName?.trim() || x;
      const groups = joinList(table.groups.map((g) => seriesName(plot, g.id, g.name)));
      return `${y || fallback}${by ? ` by ${lowerFirst(by)}` : ''} for ${groups}`;
    }
    case 'nested':
      return `${y || fallback} for ${joinList(table.groups.map((g) => seriesName(plot, g.id, g.name)))}`;
    case 'survival':
      return `${plot.kind === 'survival' ? 'Kaplan–Meier survival curves' : fallback} for ${joinList(table.arms.map((a) => seriesName(plot, a.id, a.name)))}`;
    default:
      return y && x && plot.kind === 'xy' ? `${y} against ${lowerFirst(x)}` : fallback;
  }
}

function tableYTitle(table: DataTable | undefined): string | undefined {
  if (!table) return undefined;
  if (table.kind === 'xy' || table.kind === 'column' || table.kind === 'grouped' || table.kind === 'nested') return table.yTitle;
  return undefined;
}

const POINT_REPRESENTATIONS = new Set([
  'points_mean_sd',
  'points_mean_sem',
  'points_median_iqr',
  'bar_points_sd',
  'bar_points_sem',
  'box_points',
  'violin_points',
  'raincloud',
]);

/** E.g. "Mean ± SEM, with individual values". Empty when the graph shows no summary. */
function marksSentence(plot: PlotSpec, table: DataTable): string {
  if (table.kind === 'nested' && (plot.kind === 'superplot' || plot.representation === 'superplot')) {
    const bio = (table.bioReplicateLabel?.trim() || 'biological replicate').toLowerCase();
    const err = describeErrorBars(plot, table).replace('biological-replicate means', `${bio} means`);
    return `Small symbols, individual values coloured by ${bio}; large symbols, ${bio} means; ${lowerFirst(err)}`;
  }
  let text = describeErrorBars(plot, table).trim();
  const none = /^None(?: \((.*)\))?$/.exec(text);
  if (none) {
    const inner = none[1]?.trim();
    if (!inner || /analysis results/.test(inner)) return '';
    text = upperFirst(inner);
  }
  const columnLike = table.kind === 'column' || (table.kind === 'grouped' && table.subcolumnFormat === 'replicates');
  if (columnLike && POINT_REPRESENTATIONS.has(plot.representation) && !/individual values|each replicate/i.test(text)) {
    text = `${text}, with individual values`;
  }
  return text;
}

// ----------------------------------------------------------------------------
// n
// ----------------------------------------------------------------------------

function isNumber(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}

function excludedAt(table: DataTable, columnId: string, sub: number, row: number): boolean {
  return table.exclusions.some(
    (e) => e.active && e.cellRef.columnId === columnId && e.cellRef.subcolumnIndex === sub && e.cellRef.rowIndex === row,
  );
}

function countValues(table: DataTable, columnId: string, sub: number, values: readonly unknown[]): number {
  let n = 0;
  values.forEach((v, r) => {
    if (isNumber(v) && !excludedAt(table, columnId, sub, r)) n += 1;
  });
  return n;
}

function rangeText(counts: readonly number[]): string {
  const nz = counts.filter((c) => c > 0);
  if (nz.length === 0) return '0';
  // Running min / max: one count per XY point can be far too many values to spread.
  const lo = nz.reduce((m, v) => Math.min(m, v), Infinity);
  const hi = nz.reduce((m, v) => Math.max(m, v), -Infinity);
  return lo === hi ? String(lo) : `${lo}–${hi}`;
}

/** "n = 8 per group", "n = 8 (Control) and 9 (TTX)", "n = 7–9 per group". */
function perGroupText(groups: ReadonlyArray<{ label: string; n: number }>): string | undefined {
  const used = groups.filter((g) => g.n > 0);
  if (used.length === 0) return undefined;
  if (used.length === 1) return `n = ${used[0]!.n}`;
  if (used.every((g) => g.n === used[0]!.n)) return `n = ${used[0]!.n} per group`;
  if (used.length <= 4) return `n = ${joinList(used.map((g) => `${g.n} (${g.label})`))}`;
  return `n = ${rangeText(used.map((g) => g.n))} per group`;
}

/** n as the legend writes it; undefined when it cannot be told from the table. */
function describeN(source: DataTable, plot: PlotSpec): string | undefined {
  const table = tableOnGraph(plot, source);
  switch (table.kind) {
    case 'column':
      return perGroupText(table.columns.map((c) => ({ label: seriesName(plot, c.id, c.name), n: countValues(table, c.id, 0, c.values) })));
    case 'multiple_variables': {
      const cols = table.columns.filter((c) => c.kind === 'numeric');
      return perGroupText(cols.map((c) => ({ label: seriesName(plot, c.id, c.name), n: countValues(table, c.id, 0, c.values) })));
    }
    case 'xy': {
      const visible = table.series.filter((s) => plot.seriesStyles?.find((st) => st.seriesId === s.id)?.visible !== false);
      if (table.subcolumnFormat !== 'replicates') {
        const ns: number[] = [];
        for (const s of visible) for (const v of s.subcolumns[2] ?? []) if (isNumber(v)) ns.push(v);
        return ns.length ? `n = ${rangeText(ns)} per point` : undefined;
      }
      if (!visible.some((s) => s.subcolumns.length > 1)) return undefined;
      const counts: number[] = [];
      for (const s of visible) {
        for (let r = 0; r < table.xValues.length; r++) {
          if (!isNumber(table.xValues[r])) continue;
          let n = 0;
          s.subcolumns.forEach((col, sc) => {
            if (isNumber(col[r]) && !excludedAt(table, s.id, sc, r)) n += 1;
          });
          counts.push(n);
        }
      }
      return counts.some((c) => c > 0) ? `n = ${rangeText(counts)} per point` : undefined;
    }
    case 'grouped': {
      if (table.subcolumnFormat !== 'replicates') {
        const ns: number[] = [];
        for (const g of table.groups) for (const v of g.subcolumns[2] ?? []) if (isNumber(v)) ns.push(v);
        return ns.length ? `n = ${rangeText(ns)} per condition` : undefined;
      }
      const counts: number[] = [];
      for (const g of table.groups) {
        for (let r = 0; r < table.rowLabels.length; r++) {
          let n = 0;
          g.subcolumns.forEach((col, sc) => {
            if (isNumber(col[r]) && !excludedAt(table, g.id, sc, r)) n += 1;
          });
          counts.push(n);
        }
      }
      return counts.some((c) => c > 0) ? `n = ${rangeText(counts)} per condition` : undefined;
    }
    case 'nested': {
      const bioNoun = (table.bioReplicateLabel?.trim() || 'biological replicate').toLowerCase();
      const groups = table.groups.map((g) => {
        let bio = 0;
        let tech = 0;
        g.replicates.forEach((rep, ri) => {
          let n = 0;
          rep.values.forEach((v, r) => {
            if (isNumber(v) && !excludedAt(table, g.id, ri, r) && !excludedAt(table, rep.id, 0, r)) n += 1;
          });
          if (n > 0) bio += 1;
          tech += n;
        });
        return { label: seriesName(plot, g.id, g.name), bio, tech };
      });
      const used = groups.filter((g) => g.tech > 0);
      if (used.length === 0) return undefined;
      if (used.every((g) => g.bio === used[0]!.bio)) {
        const b = used[0]!.bio;
        const per = used.length > 1 ? ' per group' : '';
        return `n = ${rangeText(used.map((g) => g.tech))} values from ${b} ${b === 1 ? bioNoun : plural(bioNoun)}${per}`;
      }
      return `n = ${joinList(used.map((g) => `${g.tech} values from ${g.bio} ${g.bio === 1 ? bioNoun : plural(bioNoun)} (${g.label})`))}`;
    }
    case 'survival': {
      const arms = table.arms.map((arm, ai) => {
        let n = 0;
        let events = 0;
        const len = Math.max(arm.times.length, arm.status.length);
        for (let r = 0; r < len; r++) {
          if (!isNumber(arm.times[r]) || excludedAt(table, arm.id, 0, r)) continue;
          n += 1;
          if (arm.status[r] === 1) events += 1;
        }
        return { label: seriesName(plot, arm.id, arm.name) || `Group ${ai + 1}`, n, events };
      });
      const used = arms.filter((a) => a.n > 0);
      if (used.length === 0) return undefined;
      return `n = ${joinList(used.map((a) => `${a.n} (${a.label}, ${a.events} event${a.events === 1 ? '' : 's'})`))}`;
    }
    case 'contingency': {
      let total = 0;
      for (const col of table.columns) {
        col.counts.forEach((v, r) => {
          if (isNumber(v) && !excludedAt(table, col.id, 0, r)) total += v;
        });
      }
      return total > 0 ? `N = ${total}` : undefined;
    }
    default:
      return undefined;
  }
}

// ----------------------------------------------------------------------------
// Statistics
// ----------------------------------------------------------------------------

interface LinkedResult {
  id: string;
  name: string;
  result: AnalysisResult;
}

function linkedResults(ctx: LegendContext, plot: PlotSpec): LinkedResult[] {
  const ids = plotAnalysisIds(plot, ctx.ws.analyses);
  const results = ctx.results();
  const out: LinkedResult[] = [];
  for (const id of ids) {
    const node = ctx.ws.analyses.find((a) => a.id === id);
    if (node && node.enabled === false) continue;
    const result = results[id];
    if (result) out.push({ id, name: node?.name ?? id, result });
  }
  return out;
}

const POST_HOC_SHORT: Readonly<Record<string, string>> = {
  tukey: "Tukey's multiple comparisons test",
  dunnett: "Dunnett's multiple comparisons test",
  sidak: "Šídák's multiple comparisons test",
  holm_sidak: "Holm–Šídák's multiple comparisons test",
  bonferroni: "Bonferroni's multiple comparisons test",
  games_howell: "Games–Howell's multiple comparisons test",
  dunnett_t3: "Dunnett's T3 multiple comparisons test",
  tamhane_t2: "Tamhane's T2 multiple comparisons test",
  dunn: "Dunn's multiple comparisons test",
  bh_fdr: 'the Benjamini–Hochberg false discovery rate correction',
  bky_fdr: 'the two-stage Benjamini–Krieger–Yekutieli false discovery rate correction',
  by_fdr: 'the Benjamini–Yekutieli false discovery rate correction',
  fisher_lsd: "uncorrected Fisher's LSD",
};

function postHocClause(result: AnalysisResult): string {
  if (!('postHoc' in result) || !result.postHoc) return '';
  const m = result.postHoc.method as string;
  return ` with ${POST_HOC_SHORT[m] ?? humanize(m)}`;
}

function tailNote(tail: string | undefined): string {
  return tail && tail !== 'two_sided' ? ' (one-tailed)' : '';
}

const TWO_SAMPLE: Readonly<Record<string, string>> = {
  student_t: 'Unpaired t test',
  welch_t: "Welch's t test",
  paired_t: 'Paired t test',
  ratio_paired_t: 'Ratio paired t test',
  mann_whitney: 'Mann–Whitney test',
  wilcoxon_signed_rank: 'Wilcoxon matched-pairs signed-rank test',
  kolmogorov_smirnov: 'Kolmogorov–Smirnov test',
};

const ONE_WAY: Readonly<Record<string, string>> = {
  ordinary: 'One-way ANOVA',
  welch: "Welch's ANOVA",
  brown_forsythe: 'Brown–Forsythe ANOVA',
  rm_one_way: 'Repeated-measures one-way ANOVA',
  kruskal_wallis: 'Kruskal–Wallis test',
  friedman: 'Friedman test',
};

const TWO_WAY: Readonly<Record<string, string>> = {
  ordinary_type3: 'Two-way ANOVA',
  rm_row: 'Two-way repeated-measures ANOVA',
  rm_column: 'Two-way repeated-measures ANOVA',
  rm_both: 'Two-way repeated-measures ANOVA (both factors)',
};

/** The test a result comes from, as a legend names it; null for results that are not tests. */
export function describeTestForLegend(result: AnalysisResult): string | null {
  switch (result.kind) {
    case 'two_sample_test':
      return `${TWO_SAMPLE[result.method] ?? humanize(result.method)}${tailNote(result.tail)}`;
    case 'one_sample_test': {
      const name =
        result.method === 'wilcoxon_signed_rank'
          ? 'Wilcoxon signed-rank test'
          : result.method === 'one_sample_ratio_t'
            ? 'One-sample ratio t test'
            : 'One-sample t test';
      return `${name}${tailNote(result.tail)}`;
    }
    case 'one_way_anova':
      return `${ONE_WAY[result.method] ?? humanize(result.method)}${postHocClause(result)}`;
    case 'two_way_anova':
      return `${TWO_WAY[result.method] ?? 'Two-way ANOVA'}${postHocClause(result)}`;
    case 'reml_mixed':
      return `Mixed-effects model (REML)${postHocClause(result)}`;
    case 'nested_model':
      return `${result.method === 'nested_t' ? 'Nested t test' : 'Nested one-way ANOVA'}${postHocClause(result)}`;
    case 'multiple_t_tests': {
      const test = result.nonparametric
        ? result.paired
          ? 'Wilcoxon matched-pairs signed-rank tests'
          : 'Mann–Whitney tests'
        : result.paired
          ? 'Paired t tests'
          : result.welch
            ? "Welch's t tests"
            : 'Unpaired t tests';
      const corr: Record<string, string> = {
        bky_fdr: 'the two-stage Benjamini–Krieger–Yekutieli false discovery rate correction',
        bh_fdr: 'the Benjamini–Hochberg false discovery rate correction',
        by_fdr: 'the Benjamini–Yekutieli false discovery rate correction',
        holm_sidak: 'Holm–Šídák correction',
        sidak: 'Šídák correction',
        bonferroni: 'Bonferroni correction',
        none: 'no correction for multiple comparisons',
      };
      return `${test} at each row, with ${corr[result.correction] ?? humanize(result.correction)}`;
    }
    case 'contingency':
      return result.method === 'fisher_exact'
        ? "Fisher's exact test"
        : result.method === 'chi_square_trend'
          ? 'Chi-square test for trend'
          : 'Chi-square test';
    case 'survival':
      if (!result.comparison) return null;
      return result.comparisonTest === 'gehan_breslow_wilcoxon'
        ? 'Gehan–Breslow–Wilcoxon test'
        : result.comparisonTest === 'log_rank_trend'
          ? 'Log-rank test for trend'
          : 'Log-rank (Mantel–Cox) test';
    case 'correlation':
      return result.method === 'pearson'
        ? 'Pearson correlation'
        : result.method === 'spearman'
          ? 'Spearman correlation'
          : "Kendall's tau correlation";
    case 'roc':
      return result.comparison ? 'ROC analysis; areas compared with the DeLong test' : null;
    default:
      return null;
  }
}

/** The main P value of a simple test (used when the graph draws no brackets). */
function mainPValue(result: AnalysisResult): number | null {
  switch (result.kind) {
    case 'two_sample_test':
      return result.pValue;
    case 'one_way_anova':
      return result.omnibus.pValue;
    case 'nested_model':
      return result.fixedEffect.pValue;
    case 'contingency':
      return result.pValue;
    case 'survival':
      return result.comparison?.pValue ?? null;
    default:
      return null;
  }
}

function formatP(p: number): string {
  if (!Number.isFinite(p)) return 'P not available';
  if (p < 0.0001) return 'P < 0.0001';
  return `P = ${Number(p.toPrecision(2))}`;
}

/** The graph's asterisks (GraphPad summary convention, scene/layout.ts formatPValueLabel). */
const STAR_KEY: ReadonlyArray<[string, string]> = [
  ['*', '*P ≤ 0.05'],
  ['**', '**P ≤ 0.01'],
  ['***', '***P ≤ 0.001'],
  ['****', '****P ≤ 0.0001'],
];

/** Test names and how P values are shown, e.g. "One-way ANOVA with Tukey's …; *P ≤ 0.05, ns, not significant." */
function statisticsSentence(ctx: LegendContext, panel: LayoutPanel, plot: PlotSpec): string {
  const linked = linkedResults(ctx, plot);
  const tests: string[] = [];
  for (const r of linked) {
    const t = describeTestForLegend(r.result);
    if (t && !tests.includes(t)) tests.push(t);
  }
  const labels = ctx.significance().get(panel.id) ?? [];
  const parts: string[] = [];
  if (labels.length > 0) {
    const stars = new Set<string>();
    let ns = false;
    let exact = false;
    let exactQ = false;
    for (const l of labels) {
      const m = /^(\*+)/.exec(l);
      if (m) stars.add(m[1]!);
      if (/^ns\b/i.test(l)) ns = true;
      if (/\bp\s*[=<]/i.test(l)) exact = true;
      if (/\bq\s*[=<]/i.test(l)) exactQ = true;
    }
    // Brackets of a false-discovery-rate post-test carry q values (and their stars follow q).
    const qBrackets =
      exactQ ||
      (!exact &&
        linked.some((r) => 'postHoc' in r.result && r.result.postHoc?.comparisons.some((c) => c.isQValue)));
    const key = STAR_KEY.filter(([s]) => stars.has(s)).map(([, k]) => (qBrackets ? k.replace('P ≤', 'q ≤') : k));
    if (ns) key.push('ns, not significant');
    if (key.length > 0) parts.push(key.join(', '));
    if (exact) parts.push(key.length > 0 ? 'exact P values shown' : 'P values as shown');
    if (exactQ) parts.push(key.length > 0 ? 'exact q values (false discovery rate) shown' : 'q values (false discovery rate) as shown');
  } else if (tests.length > 0 && linked.length === 1) {
    const p = mainPValue(linked[0]!.result);
    if (p !== null) parts.push(formatP(p));
  }
  const head = tests.join('; ');
  if (!head && parts.length === 0) return '';
  return sentence([head, ...parts].filter(Boolean).join('; '));
}

// ----------------------------------------------------------------------------
// Exclusions, overlays, scale bars
// ----------------------------------------------------------------------------

function exclusionsSentence(ctx: LegendContext, table: DataTable | undefined, chain: readonly TransformNode[]): string {
  const out: string[] = [];
  if (table) {
    const active = table.exclusions.filter((e) => e.active);
    const bySource = new Map<string, CellExclusion[]>();
    for (const e of active) {
      const key = e.source === 'rout' || e.source === 'grubbs' ? e.source : 'manual';
      bySource.set(key, [...(bySource.get(key) ?? []), e]);
    }
    const count = (n: number) => `${n} value${n === 1 ? '' : 's'}`;
    const rout = bySource.get('rout');
    const asOutliers = (n: number) => (n === 1 ? 'as an outlier' : 'as outliers');
    if (rout?.length) out.push(`${count(rout.length)} excluded ${asOutliers(rout.length)} (ROUT${qText(ctx, rout)})`);
    const grubbs = bySource.get('grubbs');
    if (grubbs?.length) out.push(`${count(grubbs.length)} excluded ${asOutliers(grubbs.length)} (Grubbs' test${alphaText(ctx, grubbs)})`);
    const manual = bySource.get('manual');
    if (manual?.length) {
      const reasons = [...new Set(manual.map((e) => e.reason?.trim()).filter((r): r is string => Boolean(r)))];
      out.push(`${count(manual.length)} excluded${reasons.length === 1 ? ` (${lowerFirst(reasons[0]!)})` : ''}`);
    }
  }
  for (const t of chain) {
    if (!t.enabled) continue;
    for (const step of t.steps) {
      if (step.kind !== 'remove_outliers') continue;
      const how =
        step.method === 'rout'
          ? `ROUT, Q = ${fmtNum(step.qPercent ?? 1)}%`
          : `${step.method === 'iterative_grubbs' ? "iterative Grubbs' test" : "Grubbs' test"}, α = ${fmtNum(step.alpha ?? 0.05)}`;
      out.push(`outliers removed before plotting (${how})`);
    }
  }
  if (out.length === 0) return '';
  return sentence(out.join('; '));
}

function outlierSpecOf(ctx: LegendContext, exclusions: readonly CellExclusion[]) {
  for (const e of exclusions) {
    const node = e.analysisId ? ctx.ws.analyses.find((a) => a.id === e.analysisId) : undefined;
    if (node?.spec.kind === 'outliers') return node.spec;
  }
  return undefined;
}

function qText(ctx: LegendContext, exclusions: readonly CellExclusion[]): string {
  const spec = outlierSpecOf(ctx, exclusions);
  if (spec?.qPercent !== undefined) return `, Q = ${fmtNum(spec.qPercent)}%`;
  for (const e of exclusions) {
    const m = /Q\s*=\s*([\d.]+)\s*%/.exec(`${e.ruleDetail ?? ''} ${e.reason ?? ''}`);
    if (m) return `, Q = ${fmtNum(Number(m[1]))}%`;
  }
  return '';
}

function alphaText(ctx: LegendContext, exclusions: readonly CellExclusion[]): string {
  const spec = outlierSpecOf(ctx, exclusions);
  return spec?.alpha !== undefined ? `, α = ${fmtNum(spec.alpha)}` : '';
}

/** Event bars and shaded windows, e.g. "Bars mark 10 µM TTX." */
function overlaySentence(plot: PlotSpec): string {
  const parts: string[] = [];
  const bars = (plot.eventBars ?? []).map((b) => b.label?.trim()).filter((l): l is string => Boolean(l));
  if (bars.length) parts.push(`Bar${bars.length > 1 ? 's' : ''} above the data mark ${joinList(bars)}`);
  const shaded = (plot.shadedRegions ?? []).map((r) => r.label?.trim()).filter((l): l is string => Boolean(l));
  if (shaded.length) parts.push(`shading marks ${joinList(shaded)}`);
  return parts.length ? sentence(parts.join('; ')) : '';
}

function scaleBarSentence(ctx: LegendContext, panelId: string): string {
  const bars = ctx.scaleBars().get(panelId);
  if (!bars) return '';
  const all = [...bars.y, ...bars.x];
  if (all.length === 0) return '';
  return `Scale bar${all.length > 1 ? 's' : ''}, ${joinList(all)}.`;
}

// ----------------------------------------------------------------------------
// Recordings
// ----------------------------------------------------------------------------

const TRACE_ERROR: Readonly<Record<string, string>> = { sd: 'SD', sem: 'SEM', ci95: '95% CI' };

function describeRecording(ctx: LegendContext, panel: LayoutPanel, plot: PlotSpec, set: TraceSet | undefined): string {
  if (!set) return 'Recording not found in the project.';
  const imaging = set.modality === 'imaging';
  const unitNoun = imaging ? 'ROI' : 'sweep';
  const steps = set.processing.filter(isStepEnabled);
  const select = steps.find((s) => s.kind === 'select_sweeps');
  const n =
    select && select.kind === 'select_sweeps' ? set.sweeps.filter((s) => select.sweepIds.includes(s.id)).length : set.sweeps.length;
  const nWord = `${n} ${n === 1 ? unitNoun : `${unitNoun}s`}`;
  const opts = plot.trace;
  const display = opts?.display ?? 'mean_and_sweeps';
  const avg = steps.filter((s) => s.kind === 'average').pop();
  const errKind = opts?.error && opts.error !== 'auto' ? opts.error : avg && avg.kind === 'average' ? avg.error : 'none';
  const err = TRACE_ERROR[errKind] ? ` ± ${TRACE_ERROR[errKind]} (shaded)` : '';
  const channel = primaryTraceChannel(set, opts?.channelId);
  const signal = channel ? `${channel.name}${channel.unit ? ` (${channel.unit})` : ''}` : '';

  const who = set.cellId?.trim() || set.name.trim();
  const head = `${imaging ? 'Fluorescence traces' : 'Recording'} from ${who}${set.group?.trim() ? `, ${set.group.trim()}` : ''}`;
  // Sweeps chosen to be shown ("Show only"): drawn on their own, without the mean of the rest.
  const included = select && select.kind === 'select_sweeps' ? set.sweeps.filter((s) => select.sweepIds.includes(s.id)) : set.sweeps;
  const chosen = opts?.sweepIds?.length ? included.filter((s) => opts.sweepIds!.includes(s.id)) : [];
  const subset = chosen.length > 0 && chosen.length < n;
  let shown: string;
  if (subset && display !== 'heatmap') {
    const k = chosen.length;
    const which = k === 1 ? `one of ${nWord} (${chosen[0]!.label})` : `${k} of ${nWord}`;
    shown =
      display === 'stacked'
        ? `${which}, offset vertically`
        : display === 'colour_by_sweep'
          ? `${which}, coloured by ${set.sweepValueName?.trim() ? lowerFirst(set.sweepValueName.trim()) : `${unitNoun} order`}`
          : k === 1
            ? which
            : `${which} superimposed`;
  } else switch (display) {
    case 'overlay':
      shown = n > 1 ? `${nWord} superimposed` : `one ${unitNoun}`;
      break;
    case 'stacked':
      shown = `${nWord}, offset vertically`;
      break;
    case 'mean':
      shown = n > 1 ? `mean of ${nWord}${err}` : `one ${unitNoun}`;
      break;
    case 'colour_by_sweep':
      shown = `${nWord}, coloured by ${set.sweepValueName?.trim() ? lowerFirst(set.sweepValueName.trim()) : `${unitNoun} order`}`;
      break;
    case 'heatmap':
      shown = `${signal || 'signal'} of ${nWord} as a heat map, one row per ${unitNoun}`;
      break;
    case 'mean_and_sweeps':
    default:
      shown = n > 1 ? `mean of ${nWord}${err} over the individual ${unitNoun}s (grey)` : `one ${unitNoun}`;
      break;
  }
  const sentences = [sentence(`${head}: ${shown}`)];
  const stim = stimulusSentence(set, plot);
  if (stim) sentences.push(stim);
  const overlays = overlaySentence(plot);
  if (overlays) sentences.push(overlays);
  const bars = scaleBarSentence(ctx, panel.id);
  if (bars) sentences.push(bars);
  return sentences.join(' ');
}

function stimulusSentence(set: TraceSet, plot: PlotSpec): string {
  const protocol = set.protocol;
  const shownWhere = plot.trace?.showProtocol
    ? plot.trace.protocolPosition === 'above'
      ? 'shown above'
      : plot.trace.protocolPosition === 'inset'
        ? 'shown as an inset'
        : 'shown below'
    : '';
  if (!protocol) return '';
  const unit = protocol.unit ? ` ${protocol.unit}` : '';
  const tu = TRACE_TIME_UNIT_LABEL[set.timeUnit] ?? set.timeUnit;
  const design = protocol.design;
  const parts: string[] = [];
  if (design) {
    const sweeps = Math.max(1, set.sweeps.length);
    for (const ep of design.epochs) {
      const delta = ep.levelDelta ?? 0;
      const dur = `${fmtNum(ep.duration)} ${tu}`;
      if (ep.type === 'train') {
        parts.push(`${ep.pulses ?? 5} pulses to ${fmtNum(ep.level)}${unit} over ${dur}`);
      } else if (delta !== 0 && sweeps > 1) {
        const last = ep.level + delta * (sweeps - 1);
        parts.push(
          `${ep.type === 'ramp' ? 'ramps' : 'steps'} from ${fmtNum(ep.level)} to ${fmtNum(last)}${unit} in ${fmtNum(Math.abs(delta))}${unit} increments (${dur})`,
        );
      } else if (ep.level !== design.holding) {
        parts.push(`${ep.type === 'ramp' ? 'ramp' : 'step'} to ${fmtNum(ep.level)}${unit} (${dur})`);
      }
    }
    const holding = `holding at ${fmtNum(design.holding)}${unit}`;
    const body = parts.length ? `${holding}; ${parts.join(', then ')}` : holding;
    return sentence(`Stimulus${shownWhere ? ` (${shownWhere})` : ''}: ${body}`);
  }
  return shownWhere ? sentence(`Stimulus protocol (${protocol.name}) ${shownWhere}`) : '';
}

// ----------------------------------------------------------------------------
// Pictures and structures
// ----------------------------------------------------------------------------

function describePicture(ctx: LegendContext, c: ImagePanelContent): string {
  const asset = ctx.ws.assets?.find((a) => a.id === c.assetId);
  const markers = (c.annotations ?? []).find((a) => a.kind === 'markers');
  const lanes = (c.annotations ?? []).some((a) => a.kind === 'lanes');
  const unit = markers && markers.kind === 'markers' ? markers.unit?.trim().toLowerCase() : undefined;
  const shownChannels = (c.channels ?? []).filter((ch) => ch.visible !== false);
  const kind = shownChannels.length
    ? 'Fluorescence image'
    : unit === 'kda'
      ? 'Immunoblot'
      : unit === 'bp' || unit === 'kb'
        ? 'Gel'
        : lanes
          ? 'Blot'
          : 'Image';
  const sentences: string[] = [];
  const file = asset && !shownChannels.length ? ` (${asset.name})` : '';
  if (shownChannels.length) {
    const list = shownChannels.map((ch) => `${ch.name || 'channel'} (${channelColourName(ch.color).toLowerCase()})`);
    const view = c.channelView ?? {};
    const split = view.mode === 'split';
    const merge = split ? (view.showMerge !== false ? '; each channel and the merge' : '; each channel') : shownChannels.length > 1 ? '; merge' : '';
    sentences.push(sentence(`${kind}: ${joinList(list)}${merge}`));
  } else {
    sentences.push(sentence(`${kind}${file}`));
  }
  if (isSplicedPicture(c)) {
    sentences.push(`Assembled from ${c.pieces!.length} images at one scale; lines mark the joins.`);
  } else if (pictureLevelsLinear(c.levels)) {
    sentences.push('Brightness and contrast adjusted linearly over the whole image.');
  }
  const bar = c.scaleBar;
  if (bar?.visible && bar.lengthUm > 0) sentences.push(`Scale bar, ${fmtNum(bar.lengthUm)} µm.`);
  return sentences.join(' ');
}

function moleculeName(c: MoleculePanelContent): string {
  return c.caption?.trim() || c.identifiers?.formula || (c.fileName ? c.fileName.replace(/\.[^.]+$/, '') : '') || 'the compound';
}

function insetSentence(panel: LayoutPanel): string {
  const insets = panel.insets ?? [];
  if (insets.length === 0) return '';
  const names = insets.map((i) => moleculeName(i.content));
  return `Inset${insets.length > 1 ? 's' : ''}, chemical structure${insets.length > 1 ? 's' : ''} of ${joinList(names)}.`;
}

// ============================================================================
// Words
// ============================================================================

function cleanTitle(s: string): string {
  return s.trim().replace(/[\s.]+$/, '');
}

/** Capitalised, ending with one full stop. */
function sentence(s: string): string {
  const t = s.trim().replace(/[\s;,]+$/, '');
  if (!t) return '';
  // The symbol n stays lower case ("n = 8 per group").
  const capped = /^n = /.test(t) ? t : upperFirst(t);
  return /[.!?]$/.test(capped) ? capped : `${capped}.`;
}

function upperFirst(s: string): string {
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : s;
}

/** Names that keep their capital in running text (models, tests, people). */
const PROPER_NAMES =
  /^(Michaelis|Hill|Boltzmann|Gauss|Gaussian|Lorentz|Lorentzian|Gompertz|Weibull|Hodgkin|Huxley|Cheng|Prusoff|Morrison|Lineweaver|Eadie|Hofstee|Scatchard|Arrhenius|Henderson|Monod|Langmuir|Freundlich|Kaplan|Bliss|Loewe|Lowess|Savitzky|Bessel|Butterworth|Fourier|Poisson|Schild|Gaddum|Emax)\b/;

/** Lower-case the first letter unless the word looks like an acronym, symbol or name ("EC50", "ΔF/F", "Hill"). */
function lowerFirst(s: string): string {
  if (s.length < 2) return s.toLowerCase();
  if (PROPER_NAMES.test(s)) return s;
  const second = s.charAt(1);
  return second !== second.toUpperCase() || /\s/.test(second) ? s.charAt(0).toLowerCase() + s.slice(1) : s;
}

/** "Peak current (pA)" → "Peak current". */
function stripUnits(title: string | undefined): string {
  return (title ?? '').trim().replace(/\s*[([][^()[\]]*[)\]]\s*$/, '').trim();
}

function seriesName(plot: PlotSpec, id: string, name: string): string {
  return plot.seriesStyles?.find((s) => s.seriesId === id)?.label?.trim() || name;
}

function joinList(items: readonly string[]): string {
  const list = items.filter(Boolean);
  if (list.length <= 1) return list[0] ?? '';
  if (list.length === 2) return `${list[0]} and ${list[1]}`;
  return `${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}`;
}

function plural(noun: string): string {
  const n = noun.trim();
  if (/mouse$/i.test(n)) return n.replace(/ouse$/i, 'ice');
  if (/(s|x|ch|sh)$/i.test(n)) return `${n}es`;
  if (/[^aeiou]y$/i.test(n)) return `${n.slice(0, -1)}ies`;
  return `${n}s`;
}

function humanize(id: string): string {
  const s = id.replace(/_/g, ' ');
  return s.charAt(0).toUpperCase() + s.slice(1);
}

function fmtNum(v: number): string {
  return Number.isFinite(v) ? String(Number(v.toPrecision(4))) : String(v);
}
