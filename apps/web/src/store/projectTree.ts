/**
 * Project → Figures → Panels → Source Data hierarchy.
 *
 * Panelwise stores a flat DAG (tables → transforms → analyses → plots → layouts).
 * The Prism-style project navigator presents that DAG as a document hierarchy:
 *
 *   Project (the workspace / .panelwise.json file)
 *     └─ Figure   (LayoutSpec)
 *          └─ Panel  (LayoutPanel → PlotSpec)
 *               ├─ Data     (root DataTable the panel's graph plots)
 *               ├─ Results  (analyses + transforms fed by that data)
 *               └─ Graph    (the PlotSpec itself)
 *
 * Everything here is derived (pure) so the canonical schema stays unchanged and
 * .panelwise.json / .pzfx round-trips are unaffected.
 */
import {
  computePanelGrid,
  findFreePanelRect,
  layoutPanelLetters,
  plotAnalysisIds,
  panelsInLetterOrder,
  type AnalysisNode,
  type DataTable,
  type LayoutPanel,
  type LayoutSpec,
  type PlotSpec,
  type SigCurveWorkspace,
  type TransformNode,
} from '@sigcurve/stat-core';

export type SheetKind = 'data' | 'results' | 'graph' | 'figure';

export interface PanelNode {
  layoutId: string;
  panel: LayoutPanel;
  index: number;
  /** Display letter, e.g. "A". */
  label: string;
  plot: PlotSpec | undefined;
  /** Root raw data table that ultimately feeds the panel's graph. */
  table: DataTable | undefined;
  /** Transform chain between the root table and the graph source (root-first). */
  transforms: TransformNode[];
  /** Analyses linked to the graph or computed from the panel's data. */
  analyses: AnalysisNode[];
}

export interface FigureNode {
  layout: LayoutSpec;
  panels: PanelNode[];
}

export interface ProjectTree {
  figures: FigureNode[];
  /** Sheets that are not reachable from any figure panel. */
  unfiled: {
    tables: DataTable[];
    transforms: TransformNode[];
    analyses: AnalysisNode[];
    plots: PlotSpec[];
  };
}

export interface PanelRef {
  layoutId: string;
  panelId: string;
}

/** Same lettering the figure composer renders (A, B, … Z, A1, …). */
export function panelLetter(index: number, layout?: Pick<LayoutSpec, 'panelLabelStyle'>): string {
  const ch = String.fromCharCode(65 + (index % 26));
  const suffix = index >= 26 ? String(Math.floor(index / 26)) : '';
  const raw = ch + suffix;
  const style = layout?.panelLabelStyle;
  return style === 'lowercase-bold' || style === 'lowercase-regular' ? raw.toLowerCase() : raw;
}

/**
 * The graph the user is working on: the open graph, the panel picked on the figure page, else
 * the panel last worked on (its data table or results may be what is open now).
 */
export function graphInContext(
  ws: SigCurveWorkspace,
  at: { section: string; activeId: string; panelContext?: PanelRef | null; selectedPanelId?: string },
): PlotSpec | undefined {
  if (at.section === 'graphs') return ws.plots.find((p) => p.id === at.activeId);
  const panelOf = (layoutId: string, panelId: string) => ws.layouts.find((l) => l.id === layoutId)?.panels.find((p) => p.id === panelId);
  const panel =
    (at.section === 'layouts' && at.selectedPanelId ? panelOf(at.activeId, at.selectedPanelId) : undefined) ??
    (at.panelContext ? panelOf(at.panelContext.layoutId, at.panelContext.panelId) : undefined);
  return panel?.plotId ? ws.plots.find((p) => p.id === panel.plotId) : undefined;
}

/**
 * What an export of code is about: the analysis, graph or table that is open, or the picked (else
 * the first) graph of the open figure. An open analysis comes with a graph that shows it, never
 * with whatever graph is first in the project.
 */
export function codeExportRequest(
  ws: SigCurveWorkspace,
  at: { section: string; activeId: string; panelContext?: PanelRef | null; selectedPanelId?: string },
): { plotId?: string; tableId?: string; analysisId?: string } {
  const graph = graphInContext(ws, at);
  if (at.section === 'analyses') {
    const analysis = ws.analyses.find((a) => a.id === at.activeId) ?? ws.analyses[0];
    if (!analysis) return {};
    const shows = graph !== undefined && plotAnalysisIds(graph, ws.analyses).includes(analysis.id);
    return { analysisId: analysis.id, ...(shows ? { plotId: graph.id } : {}) };
  }
  if (at.section === 'tables' || at.section === 'transforms') {
    const list = at.section === 'tables' ? ws.tables : ws.transforms;
    const source = list.find((t) => t.id === at.activeId) ?? list[0];
    if (!source) return {};
    return graph?.sourceId === source.id ? { plotId: graph.id } : { tableId: source.id };
  }
  if (graph) return { plotId: graph.id };
  const layout = at.section === 'layouts' ? ws.layouts.find((l) => l.id === at.activeId) : undefined;
  const first = layout?.panels.map((p) => ws.plots.find((g) => g.id === p.plotId)).find((g) => g && g.kind !== 'trace' && g.kind !== 'cytometry');
  return first ? { plotId: first.id } : {};
}

/** The letter a panel has in the figure, as the figure shows it ('' for a panel without one). */
export function panelLetterIn(layout: LayoutSpec, panelId: string): string {
  return layoutPanelLetters(layout, { forNavigation: true }).get(panelId) ?? '';
}

/**
 * Navigator label of a panel: the same letter the rendered figure shows (the order of the list,
 * text and shape panels unlettered), or a short name for unlettered and set-aside panels.
 * `index` is kept for callers; lettering no longer depends on it.
 */
export function panelDisplayLabel(layout: LayoutSpec, panel: LayoutPanel, index: number): string {
  void index;
  const letter = layoutPanelLetters(layout, { forNavigation: true }).get(panel.id);
  if (letter) return letter;
  const c = panel.content;
  const name =
    c?.kind === 'image'
      ? 'Picture'
      : c?.kind === 'diagram'
        ? 'Diagram'
        : c?.kind === 'text'
          ? 'Text'
          : c?.kind === 'molecule'
            ? 'Structure'
          : c?.kind === 'shape'
            ? c.shape === 'rect'
              ? 'Box'
              : c.shape[0].toUpperCase() + c.shape.slice(1)
            : 'Panel';
  return panel.unplaced ? `${name} (set aside)` : name;
}

/** Name shown for a picture, diagram, text or shape panel (undefined for graph panels). */
export function panelContentName(
  panel: LayoutPanel,
  assets?: ReadonlyArray<{ id: string; name: string }>,
): string | undefined {
  const c = panel.content;
  if (!c) return undefined;
  if (c.kind === 'image' || c.kind === 'diagram') {
    return assets?.find((a) => a.id === c.assetId)?.name ?? (c.kind === 'image' ? 'Picture' : 'Diagram');
  }
  if (c.kind === 'text') return c.text.split('\n')[0].trim().slice(0, 40) || 'Text';
  if (c.kind === 'molecule') return c.caption?.trim() || c.identifiers?.formula || 'Structure';
  if (c.kind === 'illustration') return 'Schematic';
  return c.shape === 'rect' ? 'Box' : c.shape[0].toUpperCase() + c.shape.slice(1);
}

/** Follow a sourceId through transforms back to its raw data table. */
export function resolveSourceChain(
  ws: SigCurveWorkspace,
  sourceId: string,
): { table: DataTable | undefined; transforms: TransformNode[] } {
  const chain: TransformNode[] = [];
  const seen = new Set<string>();
  let cur = sourceId;
  for (let guard = 0; guard < 64; guard++) {
    if (seen.has(cur)) break;
    seen.add(cur);
    const table = ws.tables.find((t) => t.id === cur);
    if (table) return { table, transforms: chain.reverse() };
    const tr = ws.transforms.find((t) => t.id === cur);
    if (!tr) break;
    chain.push(tr);
    cur = tr.sourceId;
  }
  return { table: undefined, transforms: chain.reverse() };
}

/** All node IDs (table + transforms) downstream of a table, for analysis lookup. */
function sourceIdsForTable(ws: SigCurveWorkspace, tableId: string): Set<string> {
  const ids = new Set<string>([tableId]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const tr of ws.transforms) {
      if (ids.has(tr.sourceId) && !ids.has(tr.id)) {
        ids.add(tr.id);
        grew = true;
      }
    }
  }
  return ids;
}

export function buildPanelNode(
  ws: SigCurveWorkspace,
  layout: LayoutSpec,
  panel: LayoutPanel,
  index: number,
): PanelNode {
  const plot = ws.plots.find((p) => p.id === panel.plotId);
  const { table, transforms } = plot
    ? resolveSourceChain(ws, plot.sourceId)
    : { table: undefined, transforms: [] as TransformNode[] };

  const analysisIds = new Set<string>(plot?.analysisIds ?? []);
  const fedBy = table ? sourceIdsForTable(ws, table.id) : new Set<string>();
  // A graph that keeps its own analyses lists those; any other lists every analysis of its data.
  const analyses = ws.analyses.filter((a) => analysisIds.has(a.id) || (!plot?.ownAnalyses && fedBy.has(a.sourceId)));

  // Include every transform of the table (not only the graph's chain) so the
  // panel's Results folder mirrors Prism's "results of this data table".
  const allTransforms = table
    ? ws.transforms.filter((tr) => fedBy.has(tr.id))
    : transforms;

  return {
    layoutId: layout.id,
    panel,
    index,
    label: panelDisplayLabel(layout, panel, index),
    plot,
    table,
    transforms: allTransforms,
    analyses,
  };
}

export function buildProjectTree(ws: SigCurveWorkspace): ProjectTree {
  const usedTables = new Set<string>();
  const usedPlots = new Set<string>();
  const usedAnalyses = new Set<string>();
  const usedTransforms = new Set<string>();

  const figures: FigureNode[] = ws.layouts.map((layout) => {
    // In letter order: the order panels were added, or the one the user gave them in this list.
    const panels = panelsInLetterOrder(layout).map((panel, index) => {
      const node = buildPanelNode(ws, layout, panel, index);
      if (node.table) usedTables.add(node.table.id);
      if (node.plot) usedPlots.add(node.plot.id);
      node.analyses.forEach((a) => usedAnalyses.add(a.id));
      node.transforms.forEach((t) => usedTransforms.add(t.id));
      return node;
    });
    return { layout, panels };
  });

  return {
    figures,
    unfiled: {
      tables: ws.tables.filter((t) => !usedTables.has(t.id)),
      transforms: ws.transforms.filter((t) => !usedTransforms.has(t.id)),
      analyses: ws.analyses.filter((a) => !usedAnalyses.has(a.id)),
      plots: ws.plots.filter((p) => !usedPlots.has(p.id)),
    },
  };
}

export type SelectionSection = 'tables' | 'transforms' | 'analyses' | 'graphs' | 'layouts' | 'traces';

function panelContains(node: PanelNode, section: SelectionSection, id: string): boolean {
  switch (section) {
    case 'traces':
      return false;
    case 'tables':
      return node.table?.id === id;
    case 'graphs':
      return node.plot?.id === id;
    case 'analyses':
      return node.analyses.some((a) => a.id === id);
    case 'transforms':
      return node.transforms.some((t) => t.id === id);
    case 'layouts':
      return false;
  }
}

/**
 * Resolve which figure / panel the current selection belongs to. A remembered
 * panel (the one the user last navigated through) wins when it still contains
 * the selection, so shared data tables keep the breadcrumb the user expects.
 */
export function findSelectionContext(
  tree: ProjectTree,
  section: SelectionSection,
  id: string,
  preferred?: PanelRef | null,
): { figure: FigureNode | undefined; panel: PanelNode | undefined } {
  if (section === 'layouts') {
    return { figure: tree.figures.find((f) => f.layout.id === id), panel: undefined };
  }
  if (preferred) {
    const fig = tree.figures.find((f) => f.layout.id === preferred.layoutId);
    const node = fig?.panels.find((p) => p.panel.id === preferred.panelId);
    if (fig && node && panelContains(node, section, id)) return { figure: fig, panel: node };
  }
  for (const fig of tree.figures) {
    for (const node of fig.panels) {
      if (panelContains(node, section, id)) return { figure: fig, panel: node };
    }
  }
  return { figure: undefined, panel: undefined };
}

export const FIGURE_MARGIN_MM = 4;
export const FIGURE_GUTTER_MM = 4;
const PANEL_CELL_HEIGHT_MM = 64;

/**
 * Next free grid slot for a new panel (2 columns on double-column artboards).
 * Existing panels are never moved; the artboard grows downward when needed.
 */
export function placeNextPanel(layout: LayoutSpec): {
  rect: { xMm: number; yMm: number; widthMm: number; heightMm: number };
  heightMm: number;
} {
  const cols = layout.widthMm >= 140 ? 2 : 1;
  const index = layout.panels.length;
  const rows = Math.floor(index / cols) + 1;
  const gap = layout.gapMm ?? FIGURE_GUTTER_MM;
  const neededHeight = 2 * FIGURE_MARGIN_MM + rows * PANEL_CELL_HEIGHT_MM + (rows - 1) * gap;
  const heightMm = Math.max(layout.panels.length === 0 ? 0 : layout.heightMm, neededHeight);
  const cells = computePanelGrid(layout.widthMm, neededHeight, cols, rows, {
    marginMm: FIGURE_MARGIN_MM,
    gapMm: gap,
  });
  const c = cells[index] ?? cells[cells.length - 1];
  const r1 = (v: number) => Math.round(v * 10) / 10;
  if (layout.panels.length > 0) {
    // Panels may have been moved or arranged by a layout: take the first free space of this
    // size rather than the grid slot, which may be covered.
    const free = findFreePanelRect(layout, c.widthMm, c.heightMm, gap);
    return {
      rect: { xMm: free.xMm, yMm: free.yMm, widthMm: free.widthMm, heightMm: free.heightMm },
      heightMm: free.artboardHeightMm,
    };
  }
  return {
    rect: { xMm: r1(c.xMm), yMm: r1(c.yMm), widthMm: r1(c.widthMm), heightMm: r1(c.heightMm) },
    heightMm: r1(heightMm),
  };
}

/** Human-readable label for a Prism table archetype. */
export const TABLE_KIND_LABEL: Record<DataTable['kind'], string> = {
  xy: 'XY',
  column: 'Column',
  grouped: 'Grouped',
  nested: 'Nested',
  contingency: 'Contingency',
  survival: 'Survival',
  parts_of_whole: 'Parts of whole',
  multiple_variables: 'Multiple variables',
};
