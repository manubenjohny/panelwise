/**
 * Figures that arrive with a link from an analysis program (stat-core `scene/sent-figure.ts`):
 * the panel a plot replaces, and the table and graph that sent values fill.
 */
import {
  addPanelToLayout,
  drawingAreaShown,
  drawingArtworkCrop,
  hasSentGroups,
  isSentSource,
  isSentTable,
  mergeSentColumns,
  resolveDiagramDrawing,
  sentTableMetadata,
  type ColumnTable,
  type LayoutPanel,
  type LayoutPanelContent,
  type LayoutSpec,
  type PlotSpec,
  type SentFigureLink,
  type SigCurveWorkspace,
  type WorkspaceAsset,
} from '@sigcurve/stat-core';
import { base64ToBytes } from '@sigcurve/stat-data';
import type { ImportedFigureAsset } from './figureAssets';
import { applyRenderedAssets } from './fluorescence';
import { createStarterPlotForTable } from './importers';
import { placeNextPanel } from './projectTree';

type DiagramContent = Extract<LayoutPanelContent, { kind: 'diagram' }>;

/** The panel of a figure that shows the plot of this link. */
export function findSentPanel(
  layout: LayoutSpec,
  assets: readonly WorkspaceAsset[] | undefined,
  link: SentFigureLink,
): LayoutPanel | undefined {
  const byId = new Map((assets ?? []).map((a) => [a.id, a]));
  return layout.panels.find((p) => p.content?.kind === 'diagram' && isSentSource(byId.get(p.content.assetId)?.source, link));
}

/** The pictures an SVG holds, as written. A plot's picture of its data tells it from every other plot. */
function picturesOf(svgText: string): string {
  const found = svgText.match(/href="data:image\/[a-z]+;base64,[^"]{2000,}"/g);
  return found ? found.join('\n') : '';
}

function textOf(asset: WorkspaceAsset): string {
  try {
    return new TextDecoder('utf-8').decode(base64ToBytes(asset.data));
  } catch {
    return '';
  }
}

/**
 * Panels with a drawing the program sent before it wrote links (or that was saved from it as a
 * file): the drawing holds the very same picture of the data as a plot that now arrives with a
 * link. Such a panel takes the new drawing, and is linked from then on. Returns panel id per item.
 */
export function findSamePicturePanels<T extends { imported: ImportedFigureAsset }>(
  layout: LayoutSpec,
  assets: readonly WorkspaceAsset[] | undefined,
  items: readonly T[],
): Map<string, T> {
  const out = new Map<string, T>();
  const wanted = new Map<string, T>();
  for (const item of items) {
    const original = item.imported.assets[0];
    if (!item.imported.sent || item.imported.content.kind !== 'diagram' || original?.mimeType !== 'image/svg+xml') continue;
    const pictures = picturesOf(textOf(original));
    if (pictures && !wanted.has(pictures)) wanted.set(pictures, item);
  }
  if (wanted.size === 0) return out;
  const byId = new Map((assets ?? []).map((a) => [a.id, a]));
  for (const p of layout.panels) {
    if (p.content?.kind !== 'diagram') continue;
    const asset = byId.get(p.content.assetId);
    if (!asset || asset.source || asset.mimeType !== 'image/svg+xml' || !asset.data) continue;
    const pictures = picturesOf(textOf(asset));
    const item = pictures ? wanted.get(pictures) : undefined;
    if (!item) continue;
    out.set(p.id, item);
    wanted.delete(pictures);
    if (wanted.size === 0) break;
  }
  return out;
}

/** The crop for the new drawing: the user's own stays; a panel that showed just the artwork does so again. */
function cropForNew(content: DiagramContent, imported: ImportedFigureAsset, assets: SigCurveWorkspace['assets']): DiagramContent['crop'] {
  if (imported.content.kind !== 'diagram') return content.crop;
  const old = resolveDiagramDrawing({ assets }, content);
  const now = resolveDiagramDrawing({ assets: imported.assets }, imported.content);
  if (!old || !now) return imported.content.crop;
  // Another page size: fractions of the old page mean nothing on the new one.
  const near = (a: number, b: number) => Math.abs(a - b) <= 0.01 * Math.max(Math.abs(a), Math.abs(b), 1e-9);
  if (!near(old.viewBox.width, now.viewBox.width) || !near(old.viewBox.height, now.viewBox.height)) return imported.content.crop;
  const shown = drawingAreaShown(old, content.crop);
  return shown === 'artwork' || (shown === 'page' && !drawingArtworkCrop(old)) ? imported.content.crop : content.crop;
}

/**
 * Put newly sent plots into the panels that show them. Place, size, letter, title, fit and
 * border stay; the drawings they replace leave the project when nothing else uses them.
 */
export function replaceSentPanels(
  ws: SigCurveWorkspace,
  layoutId: string,
  byPanel: ReadonlyMap<string, ImportedFigureAsset>,
): SigCurveWorkspace {
  const dropped: string[] = [];
  const added: WorkspaceAsset[] = [];
  const layouts = ws.layouts.map((l) =>
    l.id !== layoutId
      ? l
      : {
          ...l,
          panels: l.panels.map((p) => {
            const imported = byPanel.get(p.id);
            if (!imported || p.content?.kind !== 'diagram' || imported.content.kind !== 'diagram') return p;
            dropped.push(p.content.assetId, ...(p.content.drawingAssetId ? [p.content.drawingAssetId] : []));
            added.push(...imported.assets);
            const content: DiagramContent = {
              ...p.content,
              assetId: imported.content.assetId,
              drawingAssetId: imported.content.drawingAssetId,
              crop: cropForNew(p.content, imported, ws.assets),
            };
            return { ...p, content };
          }),
        },
  );
  if (added.length === 0) return ws;
  return { ...ws, layouts, assets: applyRenderedAssets(ws, layouts, added, dropped) };
}

const same = (a: string) => a.trim().toLowerCase();

/** The table that sent values go into, or undefined when they make a new graph. */
export function sentValuesTable(
  ws: SigCurveWorkspace,
  layout: LayoutSpec,
  link: SentFigureLink,
  atMm?: { x: number; y: number },
): ColumnTable | undefined {
  const sent = link.table;
  if (!sent) return undefined;
  if (atMm) {
    // Dropped onto a graph of such values: that one, whatever groups it holds now.
    const under = [...layout.panels]
      .reverse()
      .find((p) => !p.unplaced && p.plotId && atMm.x >= p.xMm && atMm.x <= p.xMm + p.widthMm && atMm.y >= p.yMm && atMm.y <= p.yMm + p.heightMm);
    const sourceId = under ? ws.plots.find((pl) => pl.id === under.plotId)?.sourceId : undefined;
    const table = ws.tables.find((t) => t.id === sourceId);
    if (table?.kind === 'column') {
      const linked = typeof table.metadata?.sentFromApp === 'string';
      const fits = linked
        ? table.metadata?.sentFromApp === link.app && table.metadata?.sentFromKey === link.key
        : table.columns.some((c) => sent.columns.some((n) => same(n.name) === same(c.name)));
      if (fits) return table;
    }
  }
  return ws.tables.find(
    (t): t is ColumnTable => t.kind === 'column' && isSentTable(t, link) && (!sent.part || hasSentGroups(t.columns, sent)),
  );
}

export interface SentValuesResult {
  workspace: SigCurveWorkspace;
  tableId: string;
  /** The panel of the new graph; undefined when a table was filled again. */
  panelId?: string;
  summary: string;
  message: string;
}

const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/**
 * Take sent values into the project: fill the table they filled before (its graphs keep their
 * look), or make a table, a bar graph and a panel for them. `stamp` makes the new ids.
 */
export function applySentValues(
  ws: SigCurveWorkspace,
  layoutId: string,
  link: SentFigureLink,
  options: { stamp: string; atMm?: { x: number; y: number }; place?: (layout: LayoutSpec, panel: LayoutPanel) => LayoutSpec },
): SentValuesResult | null {
  const sent = link.table;
  const layout = ws.layouts.find((l) => l.id === layoutId);
  if (!sent || !layout) return null;
  const values = sent.columns.reduce((n, c) => n + c.values.length, 0);
  const left = sent.leftOut ? `, ${sent.leftOut} without a value left out` : '';
  const table = sentValuesTable(ws, layout, link, options.atMm);

  if (table) {
    const columns = mergeSentColumns(table.columns, sent);
    const was = new Set(table.columns.map((c) => c.id));
    const added = columns.filter((c) => !was.has(c.id)).length;
    const gone = table.columns.length - (columns.length - added);
    const next: ColumnTable = { ...table, columns, metadata: { ...(table.metadata ?? {}), ...sentTableMetadata(link) } };
    const change = [added ? `${added} new` : '', gone ? `${gone} no longer sent` : ''].filter(Boolean).join(', ');
    return {
      workspace: { ...ws, tables: ws.tables.map((t) => (t.id === table.id ? next : t)) },
      tableId: table.id,
      summary: `Updated "${table.name}" from ${link.app}`,
      message: `Updated "${table.name}" from ${link.app}: ${count(values, 'value')} in ${count(columns.length, 'group')}${change ? ` (${change})` : ''}${left}`,
    };
  }

  const names = new Set(ws.tables.map((t) => t.name));
  let name = sent.title;
  for (let n = 2; names.has(name); n += 1) name = `${sent.title} ${n}`;
  const made: ColumnTable = {
    id: `tbl-column-${options.stamp}`,
    name,
    kind: 'column',
    exclusions: [],
    ...(sent.yTitle ? { yTitle: sent.yTitle } : {}),
    columns: mergeSentColumns([], sent),
    metadata: sentTableMetadata(link),
  };
  const starter = createStarterPlotForTable(made, ws.plots.length);
  // A log axis has no place for zero or less.
  const log = sent.log === true && sent.columns.every((c) => c.values.every((v) => v > 0));
  const plot: PlotSpec = {
    ...starter,
    name,
    representation: 'bar_points_sem',
    errorBar: 'sem',
    yAxis: { ...starter.yAxis, ...(log ? { scale: 'log10' as const } : {}) },
  };
  const panel: LayoutPanel = { id: `panel-${options.stamp}`, plotId: plot.id, ...placeNextPanel(layout).rect };
  const place = options.place ?? ((l: LayoutSpec, p: LayoutPanel) => addPanelToLayout(l, p).layout);
  return {
    workspace: {
      ...ws,
      tables: [...ws.tables, made],
      plots: [...ws.plots, plot],
      layouts: ws.layouts.map((l) => (l.id === layoutId ? place(l, panel) : l)),
    },
    tableId: made.id,
    panelId: panel.id,
    summary: `Added bar graph "${name}" from ${link.app}`,
    message: `Added bar graph "${name}" from ${link.app}: ${count(values, 'value')} in ${count(made.columns.length, 'group')}${left}`,
  };
}
