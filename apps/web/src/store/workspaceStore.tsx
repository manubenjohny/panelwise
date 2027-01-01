import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  addPanelToLayout,
  auditStudyIntegrity,
  autoAnalyzeTable,
  buildPlotScene,
  createDefaultLayoutSpec,
  createDefaultPlotSpec,
  evaluateWorkspace,
  proposeFigureCritique,
  type AnalysisNode,
  type AnalysisResult,
  type AnalysisSpec,
  type CellExclusion,
  type CellRef,
  type ColumnRepresentation,
  type ComputedWorkspaceSnapshot,
  type CvdSimulationMode,
  type DataTable,
  type EquationId,
  type ErrorBarStyle,
  type GuardrailDiagnostic,
  type LayoutPanel,
  type LayoutSpec,
  type NestedTable,
  type PlotSpec,
  type ProvenanceEntry,
  type SigCurveWorkspace,
  type StudyIntegrityAudit,
  type SubcolumnFormat,
  type TableKind,
  type TransformNode,
  type TransformStep,
  duplicatePlot,
  linkAnalysisToPlot,
  orderPanelsByPlace,
  panelsInLetterOrder,
  placePanelInOrder,
  plotAnalysisIds,
  unlinkAnalysesOfOtherData,
  plotResults,
  maxOfAll,
  minOfAll,
  appendProvenance,
} from '@sigcurve/stat-core';
import { GRAPH_LOOK_FIELDS, seriesStylesByPlace, withGraphType, withSeriesStylesByPlace, type TableGraphType } from '@sigcurve/stat-core';
import { copyIllustration, followRecordings, withoutUnshownIllustrations } from '@sigcurve/stat-core';
import {
  applyAiPatchToWorkspace,
  BIOSUITE_BROADCAST_CHANNEL,
  decodeSuiteHandoffHash,
  detectInstrumentFile,
  getWorkspaceHandoffMeta,
  importInstrumentToWorkspace,
  importSuiteHandoffToWorkspace,
  readXlsxWorkbook,
  safeDeserializeWorkspaceWithRepair,
  describeWorkspaceRepairs,
  safeReadProjectBytesAsync,
  type SafeReadProjectResult,
  workspaceWithoutAssetData,
  safeParseAiPatchResponse,
  serializeWorkspace,
  SuiteHandoffPayloadSchema,
  type ImportSuiteHandoffResult,
  type InstrumentImportResult,
  type SuiteHandoffPayload,
  type WorkspaceHandoffMeta,
  type XlsxWorkbook,
} from '@sigcurve/stat-data';
import { EvaluationQueue } from './evaluationQueue';
import { computeClient } from '../workers/computeClient';
import {
  broadcastWsBridge,
  getStrictOffline,
  isDesktopRuntime,
  readOpenedDesktopFile,
  setStrictOffline as setDesktopStrictOffline,
  watchDesktopOpenedFiles,
} from './desktopBridge';
import { buildStudioFixture, STUDIO_FIXTURES } from './fixtures';
import {
  buildWorkspaceFromPreview,
  createStarterPlotForTable,
  previewImportFile,
  tryParseSuiteHandoffJson,
  type DryRunImportPreview,
} from './importers';
import { graphInContext, panelDisplayLabel, panelLetter, panelLetterIn, placeNextPanel, type PanelRef } from './projectTree';
import { renameColumnIn } from './tableClipboard';
import { askBeforeReplacing, isProjectFileName, projectDisplayName, setProjectOrigin, type ProjectOrigin } from './projectFile';
import { buildEmptyProject, projectIsOpen, UNTITLED_PROJECT, type FirstFigureWidth } from './projectStart';
import { openNonlinearFitDialog } from './fitModels';
import { applyOutlierOutputs, outlierOutputsMayChange } from './outlierActions';
import { isTraceImportFile, openTraceImport } from './traceUi';
import { isCytometryImportFile, requestCytometryImport } from './cytometryUi';
import { backupBeforeRisk, noteAutosaveResult, saveRawBackup } from './backupStore';
import { loadAssetData, persistAssetData } from './assetStore';
import { fillProjectData, missingProjectDataIds, persistCytometryData } from './assetStore';
import {
  DEFAULT_WS_BRIDGE_URL,
  SigCurveWsSyncClient,
  workspaceSyncMessage,
  type WsSyncLogEntry,
  type WsSyncState,
} from './wsSync';

export type StudioSection = 'tables' | 'transforms' | 'analyses' | 'graphs' | 'layouts' | 'traces';
export type ThemeMode = 'light' | 'dark';
export type FontPreset = 'native' | 'plex' | 'source' | 'publication';
/** How the interface is coloured: each kind of sheet in its own colour, or ink and grey only. */
export type InterfaceLook = 'colour' | 'plain';

export type InspectorSectionId =
  | 'representation'
  | 'data_sets'
  | 'error_bars'
  | 'palette'
  | 'x_axis'
  | 'y_axis'
  | 'curve'
  | 'brackets'
  | 'legend'
  | 'annotations'
  | 'title'
  | 'export'
  | 'layout'
  | 'table_meta'
  | 'exclusions'
  | 'analysis_params';

/** A transform step before it is given an id (distributes over the step kinds). */
export type NewTransformStep = TransformStep extends infer T ? (T extends { id: string } ? Omit<T, 'id'> : never) : never;

export type ModalId =
  | null
  | 'analyze'
  | 'nonlinear-fit'
  | 'analysis-params'
  | 'verify-math'
  | 'code-eject'
  | 'methods'
  | 'import-wizard'
  | 'notion'
  | 'agent-hub'
  | 'audit-log'
  | 'new-table'
  | 'help-guide'
  | 'licenses';

export interface CloneFamilyResult {
  tableId: string;
  transformIds: string[];
  analysisIds: string[];
  plotIds: string[];
}

export interface CreateTableOptions {
  prefillSampleData?: boolean;
  replicateCount?: number;
  subcolumnFormat?: Exclude<SubcolumnFormat, 'mean_ci_n'>;
}

/** A new panel: one data table and its linked graph, placed in a figure. */
export interface NewPanelSpec {
  kind: TableKind;
  tableName?: string;
  tableOptions?: CreateTableOptions;
}

/** A new project. Without a `kind` it is empty: one figure, no panel, no data table. */
export type NewProjectSpec = Partial<NewPanelSpec> & { projectName?: string; figureWidth?: FirstFigureWidth };

/** A spreadsheet waiting in the Import Excel dialog: a workbook already read, or a file to read. */
export interface ExcelImportSession {
  fileName: string;
  workbook?: XlsxWorkbook;
  /** Not read yet: the dialog reads it away from the window's own thread and says that it is reading. */
  file?: File;
}

export interface ImportExcelTablesInput {
  tables: DataTable[];
  fileName: string;
  recipeName?: string;
  /** Place every table as a panel of a new figure with this name; omit to add the tables unfiled. */
  figureName?: string;
}

export interface TableMetadataPatch {
  xTitle?: string;
  xUnits?: string;
  yTitle?: string;
  yUnits?: string;
  timeTitle?: string;
  timeUnits?: string;
  valueTitle?: string;
  valueUnits?: string;
}

export interface ApplyAiPatchOutcome {
  ok: boolean;
  summary: string;
  appliedActions: string[];
  error?: string;
}

export type AssistantTab = 'auto-analyze' | 'reviewer' | 'activity';

export interface AgentFeedEntry {
  id: string;
  tool: string;
  summary: string;
  timestamp: string;
}

export interface SelectedCanvasElement {
  kind:
    | 'bracket'
    | 'legend'
    | 'annotation'
    | 'refline'
    | 'inset'
    | 'curve'
    | 'axis_x'
    | 'axis_y'
    | 'title'
    | 'series'
    | 'error_bar'
    | 'panel';
  id?: string;
}

const STORAGE_WS_KEY = 'sigcurve:workspace:v1';
/** The saved project exactly as it was, kept whenever opening it had to reset something. */
const STORAGE_WS_BEFORE_REPAIR_KEY = 'sigcurve:workspace:v1:as-saved';
const STORAGE_PROJECT_FILE_KEY = 'sigcurve:project-file-name:v1';
const STORAGE_THEME_KEY = 'sigcurve:theme';
const STORAGE_FONT_KEY = 'sigcurve:font-preset';
const STORAGE_LOOK_KEY = 'panelwise:interface-look';
const STORAGE_INSPECTOR_KEY = 'sigcurve:inspector-open:v1';
const STORAGE_SPLIT_VIEW_KEY = 'sigcurve:split-view:v1';
const STORAGE_SPLIT_RATIO_KEY = 'sigcurve:split-ratio:v1';
const MAX_UNDO_HISTORY = 80;

/**
 * What a step from one state of the project to another needs worked out again, for an edit as
 * for Undo and Redo. A panel moved or resized on a figure touches no result, check or Methods
 * text: nothing. Graph styling, names and notes can change the checks and Methods, never a
 * scientific input: the checks only. Data, transforms, analyses, recordings: everything.
 */
export function recalculationNeed(prev: SigCurveWorkspace, next: SigCurveWorkspace): 'none' | 'checks' | 'all' {
  const sameInputs =
    prev.tables === next.tables &&
    prev.transforms === next.transforms &&
    prev.analyses === next.analyses &&
    prev.traceMeasurements === next.traceMeasurements &&
    prev.traceSets === next.traceSets &&
    prev.cytometrySets === next.cytometrySets;
  if (!sameInputs) return 'all';
  return prev.layouts !== next.layouts && prev.plots === next.plots ? 'none' : 'checks';
}
const MAX_AGENT_FEED = 25;

export const SPLIT_RATIO_MIN = 0.28;
export const SPLIT_RATIO_MAX = 0.68;
export const SPLIT_RATIO_DEFAULT = 0.44;

export function clampSplitRatio(ratio: number): number {
  if (!Number.isFinite(ratio)) return SPLIT_RATIO_DEFAULT;
  return Math.max(SPLIT_RATIO_MIN, Math.min(SPLIT_RATIO_MAX, Math.round(ratio * 1000) / 1000));
}

function getInitialSplitView(): boolean {
  if (isNotionEmbedMode()) return false;
  return readStorage(STORAGE_SPLIT_VIEW_KEY) === 'true';
}

function getInitialSplitRatio(): number {
  const saved = readStorage(STORAGE_SPLIT_RATIO_KEY);
  if (!saved) return SPLIT_RATIO_DEFAULT;
  const num = Number(saved);
  return Number.isFinite(num) ? clampSplitRatio(num) : SPLIT_RATIO_DEFAULT;
}

function resolveRootTableForSource(ws: SigCurveWorkspace, sourceId: string): DataTable | undefined {
  const direct = ws.tables.find((t) => t.id === sourceId);
  if (direct) return direct;
  let curId = sourceId;
  for (let i = 0; i < 6; i++) {
    const tr = ws.transforms.find((t) => t.id === curId);
    if (!tr) break;
    const tbl = ws.tables.find((t) => t.id === tr.sourceId);
    if (tbl) return tbl;
    curId = tr.sourceId;
  }
  return undefined;
}

function findLinkedPlotForTable(ws: SigCurveWorkspace, tableId: string): PlotSpec | undefined {
  const direct = ws.plots.find((p) => p.sourceId === tableId);
  if (direct) return direct;
  const trIds = new Set(ws.transforms.filter((t) => t.sourceId === tableId).map((t) => t.id));
  const viaTransform = ws.plots.find((p) => trIds.has(p.sourceId));
  return viaTransform ?? ws.plots[0];
}

// ============================================================================
// Style Copy (Format Copy / Apply Style), Clone Family & Linked Family Helpers
// ============================================================================

/** The style of a graph as Style Copy gives it to others. With its table, its data sets' looks go by their place in it. */
export function extractPlotStyle(plot: PlotSpec, table?: DataTable, results?: readonly AnalysisResult[]): Partial<PlotSpec> {
  const style: Partial<PlotSpec> = {
    representation: plot.representation,
    errorBar: plot.errorBar,
    palette: plot.palette,
    widthMm: plot.widthMm,
    heightMm: plot.heightMm,
    journalPreset: plot.journalPreset,
    fontFamily: plot.fontFamily,
    fontSizePt: plot.fontSizePt,
    fontOwn: plot.fontOwn === true,
    fontSizeOwn: plot.fontSizeOwn === true,
    showExcludedPoints: plot.showExcludedPoints,
    showConfidenceBands: plot.showConfidenceBands,
    autoBrackets: plot.autoBrackets,
    legend: {
      visible: plot.legend.visible,
      position: plot.legend.position,
      frame: plot.legend.frame,
      frameOff: plot.legend.frameOff,
      cornerChosen: plot.legend.cornerChosen,
      fontSizePt: plot.legend.fontSizePt,
      ...(plot.legend.position === 'custom' && plot.legend.offsetMm
        ? { offsetMm: { ...plot.legend.offsetMm } }
        : {}),
    },
    xAxis: {
      title: plot.xAxis.title,
      scale: plot.xAxis.scale,
      showGrid: plot.xAxis.showGrid,
      showMinorGrid: plot.xAxis.showMinorGrid,
      showMinorTicks: plot.xAxis.showMinorTicks,
      tickFormat: plot.xAxis.tickFormat,
    },
    yAxis: {
      title: plot.yAxis.title,
      scale: plot.yAxis.scale,
      showGrid: plot.yAxis.showGrid,
      showMinorGrid: plot.yAxis.showMinorGrid,
      showMinorTicks: plot.yAxis.showMinorTicks,
      tickFormat: plot.yAxis.tickFormat,
    },
  };
  if (plot.customColors && plot.customColors.length > 0) {
    style.customColors = [...plot.customColors];
  }
  for (const f of GRAPH_LOOK_FIELDS) if (plot[f] !== undefined) Object.assign(style, { [f]: plot[f] });
  const byPlace = seriesStylesByPlace(plot, table, results);
  if (byPlace.length > 0) {
    style.seriesStyles = byPlace;
  } else if (plot.seriesStyles.length > 0) {
    style.seriesStyles = plot.seriesStyles.map((ss) => ({ ...ss }));
  }
  if (plot.brackets.length > 0) {
    style.brackets = plot.brackets.map((b) => ({ ...b }));
  }
  if (plot.superplot) {
    style.superplot = { ...plot.superplot };
  }
  if (plot.survival) {
    style.survival = { ...plot.survival };
  }
  return style;
}

export function applyPlotStylePatch(
  plot: PlotSpec,
  style: Partial<PlotSpec>,
  table?: DataTable,
  results?: readonly AnalysisResult[],
): PlotSpec {
  const nextRep =
    style.representation !== undefined
      ? plot.kind === 'superplot' && style.representation !== 'superplot'
        ? plot.representation
        : style.representation === 'superplot' && plot.kind !== 'superplot'
          ? plot.representation
          : style.representation
      : plot.representation;

  const templateBracket = style.brackets?.[0];
  const nextBrackets = templateBracket
    ? plot.brackets.map((b) => ({
        ...b,
        labelMode: templateBracket.labelMode,
        tipHeightMm: templateBracket.tipHeightMm ?? b.tipHeightMm,
      }))
    : plot.brackets;

  return {
    ...withSeriesStylesByPlace(plot, table, style.seriesStyles ?? [], { color: true, results }),
    ...Object.fromEntries(GRAPH_LOOK_FIELDS.filter((f) => style[f] !== undefined).map((f) => [f, style[f]])),
    representation: nextRep,
    errorBar: style.errorBar ?? plot.errorBar,
    palette: style.palette ?? plot.palette,
    customColors: style.customColors ? [...style.customColors] : plot.customColors,
    widthMm: style.widthMm ?? plot.widthMm,
    heightMm: style.heightMm ?? plot.heightMm,
    journalPreset: style.journalPreset ?? plot.journalPreset,
    fontFamily: style.fontFamily ?? plot.fontFamily,
    fontSizePt: style.fontSizePt ?? plot.fontSizePt,
    // whether the font and the size are the graph's own goes with them
    ...((style.fontOwn ?? plot.fontOwn) ? { fontOwn: true } : { fontOwn: undefined }),
    ...((style.fontSizeOwn ?? plot.fontSizeOwn) ? { fontSizeOwn: true } : { fontSizeOwn: undefined }),
    showExcludedPoints: style.showExcludedPoints ?? plot.showExcludedPoints,
    showConfidenceBands: style.showConfidenceBands ?? plot.showConfidenceBands,
    autoBrackets: style.autoBrackets ?? plot.autoBrackets,
    legend: style.legend
      ? {
          ...plot.legend,
          visible: style.legend.visible,
          position: style.legend.position,
          frame: style.legend.frame,
          frameOff: style.legend.frameOff,
          cornerChosen: style.legend.cornerChosen,
          fontSizePt: style.legend.fontSizePt ?? plot.legend.fontSizePt,
          ...(style.legend.position === 'custom' && style.legend.offsetMm
            ? { offsetMm: { ...style.legend.offsetMm } }
            : {}),
        }
      : plot.legend,
    xAxis: style.xAxis
      ? {
          ...plot.xAxis,
          scale: style.xAxis.scale ?? plot.xAxis.scale,
          showGrid: style.xAxis.showGrid ?? plot.xAxis.showGrid,
          showMinorGrid: style.xAxis.showMinorGrid ?? plot.xAxis.showMinorGrid,
          showMinorTicks: style.xAxis.showMinorTicks ?? plot.xAxis.showMinorTicks,
          tickFormat: style.xAxis.tickFormat ?? plot.xAxis.tickFormat,
        }
      : plot.xAxis,
    yAxis: style.yAxis
      ? {
          ...plot.yAxis,
          scale: style.yAxis.scale ?? plot.yAxis.scale,
          showGrid: style.yAxis.showGrid ?? plot.yAxis.showGrid,
          showMinorGrid: style.yAxis.showMinorGrid ?? plot.yAxis.showMinorGrid,
          showMinorTicks: style.yAxis.showMinorTicks ?? plot.yAxis.showMinorTicks,
          tickFormat: style.yAxis.tickFormat ?? plot.yAxis.tickFormat,
        }
      : plot.yAxis,
    brackets: nextBrackets,
    superplot:
      plot.kind === 'superplot' && style.superplot ? { ...style.superplot } : plot.superplot,
    survival:
      plot.kind === 'survival' && style.survival ? { ...style.survival } : plot.survival,
  };
}

export function computeLinkedFamilyIds(
  workspace: SigCurveWorkspace,
  entityId: string | null,
): ReadonlySet<string> {
  if (!entityId) return new Set<string>();

  const tableIds = new Set(workspace.tables.map((t) => t.id));
  const transformById = new Map(workspace.transforms.map((t) => [t.id, t]));
  const analysisById = new Map(workspace.analyses.map((a) => [a.id, a]));
  const plotById = new Map(workspace.plots.map((p) => [p.id, p]));
  const layoutById = new Map(workspace.layouts.map((l) => [l.id, l]));

  const traceRootTables = (startSourceId: string, out: Set<string>) => {
    let cur = startSourceId;
    for (let depth = 0; depth < 8; depth += 1) {
      if (tableIds.has(cur)) {
        out.add(cur);
        return;
      }
      const tr = transformById.get(cur);
      if (!tr) return;
      cur = tr.sourceId;
    }
  };

  // Layout hover: highlight layout + every panel plot and each plot's upstream family
  const hoveredLayout = layoutById.get(entityId);
  if (hoveredLayout) {
    const family = new Set<string>([hoveredLayout.id]);
    const rootTables = new Set<string>();
    for (const panel of hoveredLayout.panels) {
      family.add(panel.plotId);
      const plot = plotById.get(panel.plotId);
      if (plot) {
        traceRootTables(plot.sourceId, rootTables);
        let cur = plot.sourceId;
        for (let depth = 0; depth < 8; depth += 1) {
          family.add(cur);
          const tr = transformById.get(cur);
          if (!tr) break;
          cur = tr.sourceId;
        }
        for (const anId of plot.analysisIds) {
          family.add(anId);
          const an = analysisById.get(anId);
          if (an) traceRootTables(an.sourceId, rootTables);
        }
      }
    }
    for (const rootId of rootTables) family.add(rootId);
    return family;
  }

  // Table / Transform / Analysis / Plot hover: resolve root table(s), then walk downstream
  const rootTables = new Set<string>();
  const seedIds = new Set<string>([entityId]);

  if (tableIds.has(entityId)) {
    rootTables.add(entityId);
  } else if (transformById.has(entityId)) {
    traceRootTables(entityId, rootTables);
  } else if (analysisById.has(entityId)) {
    const an = analysisById.get(entityId)!;
    traceRootTables(an.sourceId, rootTables);
  } else if (plotById.has(entityId)) {
    const pl = plotById.get(entityId)!;
    traceRootTables(pl.sourceId, rootTables);
    for (const anId of pl.analysisIds) {
      seedIds.add(anId);
      const an = analysisById.get(anId);
      if (an) traceRootTables(an.sourceId, rootTables);
    }
  } else {
    return new Set<string>();
  }

  const family = new Set<string>([...seedIds, ...rootTables]);

  // Iteratively gather downstream transforms
  let changed = true;
  while (changed) {
    changed = false;
    for (const tr of workspace.transforms) {
      if (family.has(tr.sourceId) && !family.has(tr.id)) {
        family.add(tr.id);
        changed = true;
      }
    }
  }

  // Downstream analyses
  for (const an of workspace.analyses) {
    if (family.has(an.sourceId)) {
      family.add(an.id);
    }
  }

  // Downstream plots
  const familyPlotIds = new Set<string>();
  for (const pl of workspace.plots) {
    if (family.has(pl.sourceId) || pl.analysisIds.some((id) => family.has(id))) {
      family.add(pl.id);
      familyPlotIds.add(pl.id);
    }
  }

  // Downstream layouts containing any family plot (do NOT walk back into unrelated sibling plots)
  for (const lay of workspace.layouts) {
    if (lay.panels.some((panel) => familyPlotIds.has(panel.plotId))) {
      family.add(lay.id);
    }
  }

  return family;
}

/** The letter a panel has once it is added to a figure. */
function letterWhenAdded(layout: LayoutSpec, panel: LayoutPanel): string {
  return panelLetterIn(addPanelToLayout(layout, panel).layout, panel.id) || panelLetter(layout.panels.length, layout);
}

function deepCloneJson<T>(obj: T): T {
  return JSON.parse(JSON.stringify(obj)) as T;
}

function clearTableYData(table: DataTable): DataTable {
  switch (table.kind) {
    case 'xy':
      return {
        ...table,
        series: table.series.map((ser) => ({
          ...ser,
          subcolumns: ser.subcolumns.map((sc) => sc.map(() => null)),
        })),
      };
    case 'column':
      return {
        ...table,
        columns: table.columns.map((c) => ({ ...c, values: c.values.map(() => null) })),
      };
    case 'grouped':
      return {
        ...table,
        groups: table.groups.map((g) => ({
          ...g,
          subcolumns: g.subcolumns.map((sc) => sc.map(() => null)),
        })),
      };
    case 'nested':
      return {
        ...table,
        groups: table.groups.map((g) => ({
          ...g,
          replicates: g.replicates.map((r) => ({ ...r, values: r.values.map(() => null) })),
        })),
      };
    case 'contingency':
      return {
        ...table,
        columns: table.columns.map((c) => ({ ...c, counts: c.counts.map(() => null) })),
      };
    case 'survival':
      return {
        ...table,
        arms: table.arms.map((a) => ({
          ...a,
          times: a.times.map(() => null),
          status: a.status.map(() => null),
        })),
      };
    case 'parts_of_whole':
      return {
        ...table,
        slices: table.slices.map((sl) => ({ ...sl, value: null })),
      };
    case 'multiple_variables':
      return {
        ...table,
        columns: table.columns.map((c) =>
          c.kind === 'numeric' ? { ...c, values: c.values.map(() => null) } : c,
        ),
      };
  }
}

export function cloneFamilyTemplateInWorkspace(
  workspace: SigCurveWorkspace,
  tableId: string,
  options: { clearYData?: boolean } = {},
): { workspace: SigCurveWorkspace; result: CloneFamilyResult; sourceTableName: string } | null {
  const srcTable = workspace.tables.find((t) => t.id === tableId);
  if (!srcTable) return null;

  const clearY = Boolean(options.clearYData);
  const labelTag = clearY ? 'Template' : 'Copy';
  const suffix = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`;
  const idMap = new Map<string, string>();

  const newTableId = `${srcTable.id}-clone-${suffix}`;
  idMap.set(srcTable.id, newTableId);

  const rawClonedTable: DataTable = {
    ...deepCloneJson(srcTable),
    id: newTableId,
    name: `${srcTable.name} (${labelTag})`,
    exclusions: [],
  };
  const clonedTable: DataTable = clearY ? clearTableYData(rawClonedTable) : rawClonedTable;

  // Linked transforms (direct and chained)
  const linkedTransforms: TransformNode[] = [];
  const sourceSet = new Set<string>([srcTable.id]);
  let added = true;
  while (added) {
    added = false;
    for (const tr of workspace.transforms) {
      if (sourceSet.has(tr.sourceId) && !sourceSet.has(tr.id)) {
        sourceSet.add(tr.id);
        linkedTransforms.push(tr);
        added = true;
      }
    }
  }

  const clonedTransforms: TransformNode[] = linkedTransforms.map((tr, idx) => {
    const nextId = `${tr.id}-clone-${suffix}-${idx + 1}`;
    idMap.set(tr.id, nextId);
    return {
      ...deepCloneJson(tr),
      id: nextId,
      name: `${tr.name} (Copy)`,
      sourceId: idMap.get(tr.sourceId) ?? newTableId,
    };
  });

  // Linked analyses
  const linkedAnalyses = workspace.analyses.filter((a) => sourceSet.has(a.sourceId));
  const clonedAnalyses: AnalysisNode[] = linkedAnalyses.map((an, idx) => {
    const nextId = `${an.id}-clone-${suffix}-${idx + 1}`;
    idMap.set(an.id, nextId);
    return {
      ...deepCloneJson(an),
      id: nextId,
      name: `${an.name} (Copy)`,
      sourceId: idMap.get(an.sourceId) ?? newTableId,
    };
  });

  // Linked plots
  const linkedPlots = workspace.plots.filter((p) => sourceSet.has(p.sourceId));
  const clonedPlots: PlotSpec[] = linkedPlots.map((pl, idx) => {
    const nextId = `${pl.id}-clone-${suffix}-${idx + 1}`;
    idMap.set(pl.id, nextId);
    const cloned = deepCloneJson(pl);
    return {
      ...cloned,
      id: nextId,
      name: `${pl.name} (Copy)`,
      title: pl.title ? `${pl.title} (Copy)` : undefined,
      sourceId: idMap.get(pl.sourceId) ?? newTableId,
      analysisIds: pl.analysisIds.map((aid) => idMap.get(aid) ?? aid),
      brackets: cloned.brackets.map((b) => ({
        ...b,
        id: `${b.id}-c${idx + 1}`,
        sourceAnalysisId: b.sourceAnalysisId ? (idMap.get(b.sourceAnalysisId) ?? b.sourceAnalysisId) : undefined,
      })),
      annotations: cloned.annotations.map((ann) => ({
        ...ann,
        id: `${ann.id}-c${idx + 1}`,
        sourceAnalysisId: ann.sourceAnalysisId
          ? (idMap.get(ann.sourceAnalysisId) ?? ann.sourceAnalysisId)
          : undefined,
      })),
    };
  });

  const nextWorkspace: SigCurveWorkspace = {
    ...workspace,
    tables: [...workspace.tables, clonedTable],
    transforms: [...workspace.transforms, ...clonedTransforms],
    analyses: [...workspace.analyses, ...clonedAnalyses],
    plots: [...workspace.plots, ...clonedPlots],
  };

  return {
    workspace: nextWorkspace,
    sourceTableName: srcTable.name,
    result: {
      tableId: newTableId,
      transformIds: clonedTransforms.map((t) => t.id),
      analysisIds: clonedAnalyses.map((a) => a.id),
      plotIds: clonedPlots.map((p) => p.id),
    },
  };
}

function readStorage(key: string): string | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage.getItem(key) : null;
  } catch {
    return null;
  }
}

/** Write to localStorage; false when it could not be written (full, or privacy mode). */
function writeStorage(key: string, value: string): boolean {
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(key, value);
    return true;
  } catch {
    // Ignore quota or privacy-mode storage errors
    return false;
  }
}

export function getInitialTheme(): ThemeMode {
  if (typeof window !== 'undefined') {
    const params = new URLSearchParams(window.location.search);
    const paramTheme = params.get('theme');
    if (paramTheme === 'dark' || paramTheme === 'light') return paramTheme;
  }
  const saved = readStorage(STORAGE_THEME_KEY);
  return saved === 'dark' ? 'dark' : 'light';
}

export function getInitialLook(): InterfaceLook {
  if (typeof window !== 'undefined') {
    const asked = new URLSearchParams(window.location.search).get('look');
    if (asked === 'plain' || asked === 'colour') return asked;
  }
  return readStorage(STORAGE_LOOK_KEY) === 'plain' ? 'plain' : 'colour';
}

export function getInitialFontPreset(): FontPreset {
  const saved = readStorage(STORAGE_FONT_KEY);
  if (saved === 'plex' || saved === 'source' || saved === 'publication' || saved === 'native') {
    return saved;
  }
  return 'native';
}

export type SuiteHandoffChannel = 'ws' | 'broadcast' | 'url-hash' | 'file';

export interface ExtractedUrlHandoff {
  raw: string;
  source: 'hash' | 'search';
  cleanedRelativeUrl: string;
}

/**
 * Inspect a browser Location-like object (`pathname`, `search`, `hash`) for a
 * `#handoff=z1....` or `?handoff=z1....` live handoff parameter and compute the
 * clean replacement URL with the handoff token stripped.
 */
export function extractSuiteHandoffFromLocation(loc: {
  pathname?: string;
  search?: string;
  hash?: string;
}): ExtractedUrlHandoff | null {
  const pathname = loc.pathname || '/';
  const search = loc.search || '';
  const hash = loc.hash || '';

  const rawHash = hash.replace(/^#/, '');
  if (rawHash) {
    const hashParams = new URLSearchParams(rawHash);
    if (hashParams.has('handoff') && (hashParams.get('handoff') ?? '').trim().length > 0) {
      return {
        raw: hash,
        source: 'hash',
        cleanedRelativeUrl: `${pathname}${search}`,
      };
    }
  }

  if (search) {
    const searchParams = new URLSearchParams(search);
    const paramVal = searchParams.get('handoff');
    if (paramVal && paramVal.trim().length > 0) {
      searchParams.delete('handoff');
      const nextSearch = searchParams.toString();
      return {
        raw: search,
        source: 'search',
        cleanedRelativeUrl: `${pathname}${nextSearch ? `?${nextSearch}` : ''}${hash}`,
      };
    }
  }

  return null;
}

export function formatSuiteHandoffToast(result: ImportSuiteHandoffResult): string {
  if (result.mode === 'updated') {
    return `Synced live from ${result.sourceApp} (plot styles preserved)`;
  }
  return `Received live handoff from ${result.sourceApp} — ${result.tablesCount} table${result.tablesCount === 1 ? '' : 's'} plotted`;
}

export function isNotionEmbedMode(): boolean {
  if (typeof window === 'undefined') return false;
  return new URLSearchParams(window.location.search).get('embed') === 'notion';
}

export function createBlankTable(
  kind: TableKind,
  name: string,
  options: CreateTableOptions = {},
): DataTable {
  const id = `tbl-${kind}-${Date.now().toString(36)}`;
  const prefill = Boolean(options.prefillSampleData);
  const repCount = Math.max(1, Math.min(6, Math.round(options.replicateCount ?? 3)));
  const subFmt: Exclude<SubcolumnFormat, 'mean_ci_n'> = options.subcolumnFormat ?? 'replicates';
  const isSummary = subFmt !== 'replicates';
  const effectiveSubCount = isSummary ? 3 : repCount;
  const subLabels =
    subFmt === 'mean_sd_n'
      ? ['Mean', 'SD', 'N']
      : subFmt === 'mean_sem_n'
        ? ['Mean', 'SEM', 'N']
        : Array.from({ length: repCount }, (_, i) => `Rep ${i + 1}`);

  switch (kind) {
    case 'xy': {
      if (prefill) {
        const sampleX = [-9, -8, -7, -6, -5, -4];
        const sampleSubs = isSummary
          ? [
              [5, 12.7, 48.3, 86, 97, 99],
              [1.0, 2.1, 3.5, 2.0, 1.0, 1.0],
              [3, 3, 3, 3, 3, 3],
            ]
          : Array.from({ length: repCount }, (_, idx) => {
              const offsets = [0, 1.5, -1.2, 0.8, -0.7, 1.1];
              const delta = offsets[idx % offsets.length];
              return [5, 12, 48, 86, 97, 99].map((v) => Math.round((v + delta) * 10) / 10);
            });
        return {
          id,
          name,
          kind: 'xy',
          xTitle: 'Log₁₀ [Dose]',
          xUnits: 'M',
          xFormat: 'numbers',
          xValues: sampleX,
          yTitle: 'Response',
          yUnits: '%',
          subcolumnFormat: subFmt,
          subcolumnCount: effectiveSubCount,
          series: [
            {
              id: 'series-1',
              name: 'Compound A',
              subcolumns: sampleSubs,
              subcolumnLabels: subLabels,
            },
          ],
          exclusions: [],
        };
      }
      return {
        id,
        name,
        kind: 'xy',
        xTitle: 'X',
        xFormat: 'numbers',
        xValues: Array.from({ length: 6 }, () => null),
        yTitle: 'Y',
        subcolumnFormat: subFmt,
        subcolumnCount: effectiveSubCount,
        series: [
          {
            id: 'series-1',
            name: 'Group A',
            subcolumns: Array.from({ length: effectiveSubCount }, () =>
              Array.from({ length: 6 }, () => null),
            ),
            subcolumnLabels: subLabels,
          },
          {
            id: 'series-2',
            name: 'Group B',
            subcolumns: Array.from({ length: effectiveSubCount }, () =>
              Array.from({ length: 6 }, () => null),
            ),
            subcolumnLabels: subLabels,
          },
        ],
        exclusions: [],
      };
    }

    case 'column':
      return {
        id,
        name,
        kind: 'column',
        yTitle: prefill ? 'Response' : 'Y',
        columns: prefill
          ? [
              { id: 'col-ctrl', name: 'Control', values: [10.2, 11.4, 9.8, 10.6, 11.1] },
              { id: 'col-treat', name: 'Treated', values: [16.4, 15.9, 17.2, 16.1, 15.6] },
            ]
          : [
              { id: 'col-1', name: 'Group A', values: Array.from({ length: 6 }, () => null) },
              { id: 'col-2', name: 'Group B', values: Array.from({ length: 6 }, () => null) },
            ],
        exclusions: [],
      };

    case 'grouped': {
      if (prefill) {
        const vehSubs = isSummary
          ? [
              [1.0, 1.1, 1.2],
              [0.1, 0.1, 0.1],
              [3, 3, 3],
            ]
          : Array.from({ length: repCount }, (_, i) => [
              Math.round((1.0 + (i - 1) * 0.08) * 100) / 100,
              Math.round((1.1 + (i - 1) * 0.08) * 100) / 100,
              Math.round((1.2 + (i - 1) * 0.08) * 100) / 100,
            ]);
        const drugSubs = isSummary
          ? [
              [1.0, 2.4, 3.8],
              [0.1, 0.2, 0.25],
              [3, 3, 3],
            ]
          : Array.from({ length: repCount }, (_, i) => [
              Math.round((1.0 + (i - 1) * 0.08) * 100) / 100,
              Math.round((2.4 + (i - 1) * 0.15) * 100) / 100,
              Math.round((3.8 + (i - 1) * 0.2) * 100) / 100,
            ]);
        return {
          id,
          name,
          kind: 'grouped',
          rowFactorName: 'Timepoint',
          columnFactorName: 'Treatment',
          yTitle: 'Signal',
          rowLabels: ['Baseline', '24 h', '48 h'],
          subcolumnFormat: subFmt,
          subcolumnCount: effectiveSubCount,
          groups: [
            { id: 'grp-veh', name: 'Vehicle', subcolumns: vehSubs, subcolumnLabels: subLabels },
            { id: 'grp-drug', name: 'Drug', subcolumns: drugSubs, subcolumnLabels: subLabels },
          ],
          exclusions: [],
        };
      }
      return {
        id,
        name,
        kind: 'grouped',
        rowFactorName: 'Row Factor',
        columnFactorName: 'Column Factor',
        yTitle: 'Y',
        rowLabels: ['Row 1', 'Row 2', 'Row 3'],
        subcolumnFormat: subFmt,
        subcolumnCount: effectiveSubCount,
        groups: [
          {
            id: 'grp-1',
            name: 'Group A',
            subcolumns: Array.from({ length: effectiveSubCount }, () => [null, null, null]),
            subcolumnLabels: subLabels,
          },
          {
            id: 'grp-2',
            name: 'Group B',
            subcolumns: Array.from({ length: effectiveSubCount }, () => [null, null, null]),
            subcolumnLabels: subLabels,
          },
        ],
        exclusions: [],
      };
    }

    case 'nested': {
      if (prefill) {
        return {
          id,
          name,
          kind: 'nested',
          yTitle: 'Measurement',
          groupFactorName: 'Condition',
          bioReplicateLabel: 'Donor',
          groups: [
            {
              id: 'ng-ctrl',
              name: 'Control',
              replicates: Array.from({ length: repCount }, (_, i) => ({
                id: `r-c${i + 1}`,
                name: `Donor ${i + 1}`,
                batchId: `Donor ${i + 1}`,
                values: [12.1 + i * 1.1, 13.4 + i * 0.9, 11.8 + i * 1.0, 12.9 + i * 0.8].map(
                  (v) => Math.round(v * 10) / 10,
                ),
              })),
            },
            {
              id: 'ng-treat',
              name: 'Treated',
              replicates: Array.from({ length: repCount }, (_, i) => ({
                id: `r-t${i + 1}`,
                name: `Donor ${i + 1}`,
                batchId: `Donor ${i + 1}`,
                values: [21.4 + i * 1.2, 22.8 + i * 1.0, 20.9 + i * 1.1, 21.7 + i * 0.9].map(
                  (v) => Math.round(v * 10) / 10,
                ),
              })),
            },
          ],
          exclusions: [],
        };
      }
      return {
        id,
        name,
        kind: 'nested',
        yTitle: 'Y',
        groupFactorName: 'Condition',
        bioReplicateLabel: 'Donor',
        groups: [
          {
            id: 'ng-1',
            name: 'Group A',
            replicates: Array.from({ length: repCount }, (_, i) => ({
              id: `r-a${i + 1}`,
              name: `Donor ${i + 1}`,
              batchId: `Donor ${i + 1}`,
              values: [null, null, null, null],
            })),
          },
          {
            id: 'ng-2',
            name: 'Group B',
            replicates: Array.from({ length: repCount }, (_, i) => ({
              id: `r-b${i + 1}`,
              name: `Donor ${i + 1}`,
              batchId: `Donor ${i + 1}`,
              values: [null, null, null, null],
            })),
          },
        ],
        exclusions: [],
      };
    }

    case 'contingency':
      return {
        id,
        name,
        kind: 'contingency',
        rowFactorName: prefill ? 'Treatment' : 'Row',
        columnFactorName: prefill ? 'Outcome' : 'Column',
        rowLabels: prefill ? ['Control', 'Treated'] : ['Row 1', 'Row 2'],
        columns: prefill
          ? [
              { id: 'c-pos', name: 'Responder', counts: [8, 22] },
              { id: 'c-neg', name: 'Non-Responder', counts: [24, 10] },
            ]
          : [
              { id: 'c-1', name: 'Col A', counts: [null, null] },
              { id: 'c-2', name: 'Col B', counts: [null, null] },
            ],
        exclusions: [],
      };

    case 'survival':
      return {
        id,
        name,
        kind: 'survival',
        timeTitle: 'Time',
        timeUnits: prefill ? 'days' : undefined,
        arms: prefill
          ? [
              { id: 'arm-ctrl', name: 'Control', times: [12, 18, 21, 25, 30, 34], status: [1, 1, 0, 1, 1, 1] },
              { id: 'arm-tx', name: 'Therapy', times: [24, 32, 40, 48, 55, 60], status: [1, 0, 1, 0, 1, 0] },
            ]
          : [
              { id: 'arm-1', name: 'Group A', times: Array.from({ length: 6 }, () => null), status: Array.from({ length: 6 }, () => null) },
              { id: 'arm-2', name: 'Group B', times: Array.from({ length: 6 }, () => null), status: Array.from({ length: 6 }, () => null) },
            ],
        exclusions: [],
      };

    case 'parts_of_whole':
      return {
        id,
        name,
        kind: 'parts_of_whole',
        valueTitle: prefill ? 'Fraction' : 'Value',
        valueUnits: prefill ? '%' : undefined,
        slices: prefill
          ? [
              { id: 'sl-1', label: 'T cells', value: 48 },
              { id: 'sl-2', label: 'B cells', value: 22 },
              { id: 'sl-3', label: 'NK cells', value: 14 },
              { id: 'sl-4', label: 'Monocytes', value: 16 },
            ]
          : [
              { id: 'sl-1', label: '', value: null },
              { id: 'sl-2', label: '', value: null },
              { id: 'sl-3', label: '', value: null },
              { id: 'sl-4', label: '', value: null },
            ],
        exclusions: [],
      };

    case 'multiple_variables':
      return {
        id,
        name,
        kind: 'multiple_variables',
        columns: prefill
          ? [
              { id: 'mv-id', name: 'Sample', kind: 'id', values: ['S1', 'S2', 'S3', 'S4', 'S5', 'S6'] },
              {
                id: 'mv-grp',
                name: 'Group',
                kind: 'categorical',
                values: ['Ctrl', 'Ctrl', 'Ctrl', 'Tx', 'Tx', 'Tx'],
              },
              { id: 'mv-x1', name: 'IL-6', kind: 'numeric', units: 'pg/mL', values: [4.2, 5.1, 4.8, 18.4, 21.2, 19.7] },
              { id: 'mv-x2', name: 'TNF-α', kind: 'numeric', units: 'pg/mL', values: [2.1, 2.5, 2.3, 9.8, 11.4, 10.2] },
              { id: 'mv-x3', name: 'IFN-γ', kind: 'numeric', units: 'pg/mL', values: [6.0, 5.4, 6.3, 14.5, 16.1, 15.2] },
            ]
          : [
              { id: 'mv-id', name: 'Sample', kind: 'id', values: Array.from({ length: 6 }, () => null) },
              { id: 'mv-grp', name: 'Group', kind: 'categorical', values: Array.from({ length: 6 }, () => null) },
              { id: 'mv-x1', name: 'Var 1', kind: 'numeric', values: Array.from({ length: 6 }, () => null) },
              { id: 'mv-x2', name: 'Var 2', kind: 'numeric', values: Array.from({ length: 6 }, () => null) },
            ],
        exclusions: [],
      };
  }
}

export function applyGuardrailFixToWorkspace(
  workspace: SigCurveWorkspace,
  resolvedTables: Record<string, DataTable>,
  diagnostic: GuardrailDiagnostic,
): { workspace: SigCurveWorkspace; focus?: { section: StudioSection; id: string }; message: string } {
  const fix = diagnostic.quickFix;
  if (!fix) return { workspace, message: 'No automated quick-fix available' };
  const now = new Date().toISOString();
  const payload = fix.payload ?? {};

  const withProv = (next: SigCurveWorkspace, summary: string, targetId?: string): SigCurveWorkspace => ({
    ...next,
    updatedAt: now,
    provenance: [
      ...next.provenance,
      {
        id: `prov-${Date.now().toString(36)}`,
        timestamp: now,
        actor: 'user',
        action: `guardrail:${fix.actionType}`,
        targetId: targetId ?? diagnostic.targetId,
        summary,
      },
    ],
  });

  switch (fix.actionType) {
    case 'set_plot_style': {
      const targetPlotId = String(payload.plotId ?? diagnostic.targetId);
      const rep = (payload.representation as ColumnRepresentation) ?? 'points_mean_sd';
      const nextPlots = workspace.plots.map((p) =>
        p.id === targetPlotId
          ? {
              ...p,
              representation: rep,
              errorBar: (payload.errorBar as ErrorBarStyle | undefined) ?? p.errorBar,
            }
          : p,
      );
      return {
        workspace: withProv({ ...workspace, plots: nextPlots }, `Applied ${rep} plot overlay`, targetPlotId),
        focus: { section: 'graphs', id: targetPlotId },
        message: `Updated plot to ${rep.replaceAll('_', ' ')}`,
      };
    }

    case 'switch_error_bars': {
      const targetPlotId = String(payload.plotId ?? diagnostic.targetId);
      const eb = (payload.errorBar as ErrorBarStyle) ?? 'sd';
      const nextPlots = workspace.plots.map((p) =>
        p.id === targetPlotId
          ? {
              ...p,
              errorBar: eb,
              representation:
                p.representation === 'points_mean_sem'
                  ? 'points_mean_sd'
                  : p.representation === 'bar_points_sem'
                    ? 'bar_points_sd'
                    : p.representation,
            }
          : p,
      );
      return {
        workspace: withProv({ ...workspace, plots: nextPlots }, `Switched error bars to ${eb.toUpperCase()}`, targetPlotId),
        focus: { section: 'graphs', id: targetPlotId },
        message: `Switched error bars to ${eb.toUpperCase()}`,
      };
    }

    case 'convert_to_nested_superplot': {
      const srcTable =
        workspace.tables.find((t) => t.id === diagnostic.targetId) ??
        resolvedTables[diagnostic.targetId];
      if (!srcTable || srcTable.kind !== 'column') {
        return { workspace, message: 'Source table is not a flat Column table' };
      }
      const nBio = Math.max(2, Number(payload.bioReplicates ?? 3));
      const nestedId = `${srcTable.id}-nested`;
      const nested: NestedTable = {
        id: nestedId,
        name: `${srcTable.name} (Nested)`,
        kind: 'nested',
        yTitle: srcTable.yTitle,
        yUnits: srcTable.yUnits,
        groupFactorName: 'Condition',
        bioReplicateLabel: 'Biological Replicate',
        exclusions: [],
        groups: srcTable.columns.map((col) => {
          const vals = col.values.filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
          const chunkSize = Math.max(1, Math.ceil(vals.length / nBio));
          const replicates = Array.from({ length: nBio }, (_, b) => ({
            id: `${col.id}-bio-${b + 1}`,
            name: `Replicate ${b + 1}`,
            batchId: `Replicate ${b + 1}`,
            values: vals.slice(b * chunkSize, (b + 1) * chunkSize),
          })).filter((r) => r.values.length > 0);
          return { id: col.id, name: col.name, color: col.color, replicates };
        }),
      };
      const anId = `an-nested-${Date.now().toString(36)}`;
      const plotId = `plot-super-${Date.now().toString(36)}`;
      const nestedAn: AnalysisNode = {
        id: anId,
        name: `Nested ${nested.groups.length <= 2 ? 't-test' : '1-Way ANOVA'}`,
        sourceId: nestedId,
        spec: {
          kind: 'nested_model',
          method: nested.groups.length <= 2 ? 'nested_t' : 'nested_one_way_anova',
          postHoc: nested.groups.length > 2 ? { method: 'tukey', family: 'all_pairs', alpha: 0.05 } : undefined,
          alpha: 0.05,
        },
        enabled: true,
      };
      const superPlot = createDefaultPlotSpec({
        id: plotId,
        name: `${srcTable.name} SuperPlot`,
        title: `${srcTable.name} (SuperPlot)`,
        sourceId: nestedId,
        kind: 'superplot',
        representation: 'superplot',
        analysisIds: [anId],
        yTitle: srcTable.yTitle,
      });
      return {
        workspace: withProv(
          {
            ...workspace,
            tables: [...workspace.tables, nested],
            analyses: [...workspace.analyses, nestedAn],
            plots: [...workspace.plots, superPlot],
          },
          `Converted "${srcTable.name}" to Nested table (${nBio} bio replicates) + SuperPlot`,
          plotId,
        ),
        focus: { section: 'graphs', id: plotId },
        message: 'Created Nested table, Nested ANOVA & SuperPlot',
      };
    }

    case 'switch_analysis_method': {
      const targetId = String(payload.analysisId ?? diagnostic.targetId);
      const nextMethod = String(payload.method ?? '');
      const nextAnalyses = workspace.analyses.map((a) => {
        if (a.id !== targetId) return a;
        if (a.spec.kind === 'two_sample_test' && nextMethod) {
          return {
            ...a,
            spec: { ...a.spec, method: nextMethod as typeof a.spec.method },
          };
        }
        if (a.spec.kind === 'one_way_anova' && nextMethod) {
          return {
            ...a,
            spec: {
              ...a.spec,
              method: nextMethod as typeof a.spec.method,
              postHoc:
                nextMethod === 'kruskal_wallis'
                  ? { method: 'dunn' as const, family: 'all_pairs' as const, alpha: a.spec.alpha ?? 0.05 }
                  : nextMethod === 'welch'
                    ? { method: 'games_howell' as const, family: 'all_pairs' as const, alpha: a.spec.alpha ?? 0.05 }
                    : a.spec.postHoc,
            },
          };
        }
        return a;
      });
      return {
        workspace: withProv({ ...workspace, analyses: nextAnalyses }, `Switched analysis to ${nextMethod}`, targetId),
        focus: { section: 'analyses', id: targetId },
        message: `Switched test method to ${nextMethod.replaceAll('_', ' ')}`,
      };
    }

    case 'constrain_parameter': {
      const targetId = String(payload.analysisId ?? diagnostic.targetId);
      const paramName = String(payload.parameter ?? 'Bottom');
      const val = Number(payload.value ?? 0);
      const nextAnalyses = workspace.analyses.map((a) => {
        if (a.id !== targetId || a.spec.kind !== 'nonlinear_regression') return a;
        return {
          ...a,
          spec: {
            ...a.spec,
            constraints: {
              ...(a.spec.constraints ?? {}),
              [paramName]: { mode: 'fixed' as const, value: val },
            },
          },
        };
      });
      return {
        workspace: withProv(
          { ...workspace, analyses: nextAnalyses },
          `Constrained ${paramName} = ${val}`,
          targetId,
        ),
        focus: { section: 'analyses', id: targetId },
        message: `Constrained ${paramName} = ${val}`,
      };
    }

    case 'switch_equation': {
      const targetId = String(payload.analysisId ?? diagnostic.targetId);
      const eq = (payload.equationId as EquationId) ?? 'log_inhibitor_4pl';
      const nextAnalyses = workspace.analyses.map((a) =>
        a.id === targetId && a.spec.kind === 'nonlinear_regression'
          ? { ...a, spec: { ...a.spec, equationId: eq } }
          : a,
      );
      return {
        workspace: withProv({ ...workspace, analyses: nextAnalyses }, `Switched curve model to ${eq}`, targetId),
        focus: { section: 'analyses', id: targetId },
        message: `Switched curve equation to ${eq}`,
      };
    }

    case 'apply_rout_exclusions': {
      const tableId = String(payload.tableId ?? '');
      const refs = (payload.cellRefs as CellRef[] | undefined) ?? [];
      if (!tableId || refs.length === 0) {
        return { workspace, message: 'No ROUT outlier cell references to exclude' };
      }
      const nextTables = workspace.tables.map((t) => {
        if (t.id !== tableId) return t;
        const newEx: CellExclusion[] = refs.map((cellRef, idx) => ({
          id: `ex-rout-${Date.now().toString(36)}-${idx}`,
          cellRef,
          active: true,
          source: 'rout',
          ruleDetail: 'ROUT outlier discovery',
          reason: 'Flagged by ROUT outlier detection',
          timestamp: now,
        }));
        return { ...t, exclusions: [...t.exclusions, ...newEx] };
      });
      return {
        workspace: withProv(
          { ...workspace, tables: nextTables },
          `Applied ${refs.length} non-destructive ROUT exclusion(s)`,
          tableId,
        ),
        message: `Excluded ${refs.length} ROUT outlier(s) non-destructively`,
      };
    }
  }
}

export interface StudioContextValue {
  // Core state
  workspace: SigCurveWorkspace;
  snapshot: ComputedWorkspaceSnapshot;
  resolvedTables: Record<string, DataTable>;
  /** Why an analysis has no result (its evaluation threw), by analysis id. */
  analysisErrors: Readonly<Record<string, string>>;
  computing: boolean;
  /** The last calculation failed: results on screen belong to earlier data. */
  evaluationFailed: boolean;
  /** Calculate every result again from the project as it is (after a failed calculation). */
  recalculate: () => void;
  computeMs: number;
  activeFixtureId: string;

  // Navigation & selection
  section: StudioSection;
  activeId: string;
  setSelection: (section: StudioSection, id: string) => void;
  selectedElement: SelectedCanvasElement | null;
  setSelectedElement: (el: SelectedCanvasElement | null) => void;
  focusInspectorSection: (sec: InspectorSectionId) => void;
  focusedInspectorSection: InspectorSectionId | null;
  inspectorOpenMap: Record<string, boolean>;
  toggleInspectorSection: (key: string) => void;

  // Appearance & local preferences
  theme: ThemeMode;
  setTheme: (mode: ThemeMode) => void;
  fontPreset: FontPreset;
  setFontPreset: (preset: FontPreset) => void;
  look: InterfaceLook;
  setLook: (look: InterfaceLook) => void;
  cvdPreview: CvdSimulationMode;
  setCvdPreview: (mode: CvdSimulationMode) => void;
  dismissedGuardrails: ReadonlySet<string>;
  dismissGuardrail: (id: string) => void;

  // Modals, drawers, split view, assistant & toasts
  activeModal: ModalId;
  setActiveModal: (m: ModalId) => void;
  pendingImportPreview: DryRunImportPreview | null;
  setPendingImportPreview: (p: DryRunImportPreview | null) => void;
  openDrawer: 'none' | 'navigator' | 'inspector';
  setOpenDrawer: (d: 'none' | 'navigator' | 'inspector') => void;
  splitView: boolean;
  splitRatio: number;
  setSplitView: (next: boolean) => void;
  toggleSplitView: () => void;
  setSplitRatio: (ratio: number) => void;
  splitTable: DataTable | undefined;
  splitPlot: PlotSpec | undefined;
  assistantOpen: boolean;
  assistantTab: AssistantTab;
  openAssistant: (tab?: AssistantTab) => void;
  closeAssistant: () => void;
  toggleAssistant: () => void;
  agentFeed: readonly AgentFeedEntry[];
  agentPulseActive: boolean;
  lastReactiveEditAt: number;
  /**
   * The study check (integrity score and issues), computed on request from the results already
   * evaluated, and kept until the project changes. Not computed on every edit: it reads every value
   * of every table, which takes seconds on large tables.
   */
  getIntegrityAudit: () => StudyIntegrityAudit;
  toast: string | null;
  /** What could not be reopened exactly as saved at start-up (shown until dismissed). */
  startupNotice: string | null;
  dismissStartupNotice: () => void;
  notify: (msg: string) => void;

  // Undo / Redo
  canUndo: boolean;
  canRedo: boolean;
  undoCount: number;
  redoCount: number;
  undo: () => void;
  redo: () => void;
  /** The project as it is now and the ones Undo and Redo lead to, read at the moment it is called. */
  steps: () => { now: SigCurveWorkspace; past: readonly SigCurveWorkspace[]; future: readonly SigCurveWorkspace[] };

  // Desktop & Live WS Sync
  isDesktop: boolean;
  strictOffline: boolean;
  toggleStrictOffline: (next: boolean) => Promise<void>;
  wsStatus: WsSyncState;
  wsLogs: readonly WsSyncLogEntry[];
  reconnectWs: () => void;
  syncWorkspaceToWs: () => boolean;
  handoffMeta: WorkspaceHandoffMeta | null;
  receiveSuiteHandoff: (
    payload: SuiteHandoffPayload,
    channel?: SuiteHandoffChannel,
  ) => ImportSuiteHandoffResult;

  // Workspace mutations
  loadFixture: (fixtureId: string) => void;
  replaceWorkspace: (
    next: SigCurveWorkspace,
    summary?: string,
    options?: {
      openSplitView?: boolean;
      focusSection?: StudioSection;
      focusId?: string;
    },
  ) => void;
  openInstrumentImport: (result: InstrumentImportResult) => void;
  renameWorkspace: (name: string) => void;
  commitWorkspace: (
    updater: (prev: SigCurveWorkspace) => SigCurveWorkspace,
    provenance?: { action: string; summary: string; targetId?: string },
    dirtyNodeIds?: string[],
    options?: { coalesceKey?: string },
  ) => void;

  // Domain helpers
  activeTable: DataTable | undefined;
  activeTransform: TransformNode | undefined;
  activeAnalysis: AnalysisNode | undefined;
  activePlot: PlotSpec | undefined;
  activeLayout: LayoutSpec | undefined;

  createTable: (kind: TableKind, name?: string, options?: CreateTableOptions) => void;
  updateTable: (tableId: string, updater: (t: DataTable) => DataTable, summary?: string) => void;
  updateTableMetadata: (tableId: string, patch: TableMetadataPatch) => void;
  renameTableColumn: (
    tableId: string,
    target: { columnId: string; subcolumnIndex?: number; level: 'group' | 'sub' },
    newName: string,
  ) => void;
  deleteTable: (tableId: string) => void;
  toggleCellExclusion: (tableId: string, cellRef: CellRef, reason: string, source?: CellExclusion['source'], ruleDetail?: string) => void;
  /** New transform sheet on a table; `firstStep` picks the operation (default: normalize 0–100%). */
  addTransform: (sourceId: string, firstStep?: NewTransformStep, name?: string) => void;
  updateTransform: (transformId: string, updater: (t: TransformNode) => TransformNode) => void;
  deleteTransform: (transformId: string) => void;
  addAnalysis: (sourceId: string, name: string, spec: AnalysisSpec) => AnalysisNode;
  updateAnalysis: (analysisId: string, updater: (a: AnalysisNode) => AnalysisNode, summary?: string) => void;
  updateAnalysisSpec: (
    analysisId: string,
    updater: (spec: AnalysisSpec) => AnalysisSpec,
    summary?: string,
  ) => void;
  deleteAnalysis: (analysisId: string) => void;
  /** `graphType`: draw the new graph as a heatmap, volcano, forest, spectrum or raster. */
  addPlot: (sourceId: string, options?: { analysisId?: string; name?: string; graphType?: TableGraphType }) => PlotSpec;
  updatePlot: (plotId: string, updater: (p: PlotSpec) => PlotSpec, summary?: string) => void;
  deletePlot: (plotId: string) => void;
  addLayout: (name?: string) => LayoutSpec;
  updateLayout: (layoutId: string, updater: (l: LayoutSpec) => LayoutSpec, summary?: string) => void;
  deleteLayout: (layoutId: string) => void;
  renameEntity: (section: StudioSection, id: string, newName: string) => void;
  duplicateEntity: (section: StudioSection, id: string) => void;
  /** Copy a panel into its figure. A graph is copied with it: same data and look, its own shown groups and analyses. */
  duplicatePanel: (layoutId: string, panelId: string, options?: { open?: 'graph' | 'figure' }) => void;
  applyGuardrailFix: (diag: GuardrailDiagnostic) => void;
  runAutoAnalyze: (tableId?: string) => void;
  critiqueAndFixActivePlot: () => void;
  handleDropFiles: (files: FileList | File[]) => Promise<void>;

  // Style Copy (Format Copy/Apply), Clone Family, Linked Family Highlight & AI Subscription Patch
  copiedPlotStyle: Partial<PlotSpec> | null;
  copyPlotStyle: (plotId?: string) => void;
  applyCopiedPlotStyle: (target: string | 'all') => void;
  /** The style of a graph as Style Copy would take it, without copying it (a lab template saves it). */
  plotStyleOf: (plotId: string) => Partial<PlotSpec> | null;
  /** Make a style the one that Paste style applies (a lab template brings one). */
  setCopiedPlotStyle: (style: Partial<PlotSpec> | null) => void;
  cloneFamilyTemplate: (tableId: string, options?: { clearYData?: boolean }) => CloneFamilyResult | null;
  hoveredFamilyIds: ReadonlySet<string>;
  setHoveredEntity: (id: string | null) => void;
  applyAiPatchText: (rawText: string) => ApplyAiPatchOutcome;

  // Project → Figures → Panels → Source data
  panelContext: PanelRef | null;
  setPanelContext: (ref: PanelRef | null) => void;
  newProject: (spec?: NewProjectSpec) => void;
  /** File ▸ Close Project: an empty project takes the open one's place (Undo brings it back). */
  closeProject: () => void;
  addFigure: (name?: string) => LayoutSpec;
  addPanel: (layoutId: string | null, spec: NewPanelSpec) => void;
  addPlotToFigure: (layoutId: string, plotId: string) => void;
  /** Draw an analysis (e.g. a curve fit) on the graph of its data that sits in a figure, or make that graph and place it. */
  showAnalysisInFigure: (analysisId: string) => void;
  removePanel: (layoutId: string, panelId: string) => void;
  /**
   * Reorder the panels of a figure, as its list shows them: one step (`movePanel`) or to a place
   * among the other panels (`placePanel`). The letters follow; in a figure arranged by hand
   * nothing moves on the page.
   */
  movePanel: (layoutId: string, panelId: string, delta: -1 | 1) => void;
  placePanel: (layoutId: string, panelId: string, to: number) => void;
  /** Letter a hand-arranged figure by where its panels sit: rows from the top, left to right. */
  letterPanelsByPlace: (layoutId: string) => void;

  // Project file (File ▸ Open / Save)
  projectFileName: string | null;
  /** How many times files were opened from outside (Explorer, Finder) since the start. */
  outsideOpens: number;
  isDirty: boolean;
  markProjectSaved: (fileName: string | null, saved: SigCurveWorkspace) => void;
  /** Resolves true when the file opened as a Panelwise project (false → routed to import). */
  /**
   * Opens a project file in place of the open project. `origin` is the file it lives in, so
   * Save can write back to it; `ask` offers to save unsaved changes first. Resolves to true
   * when the file is a project (with `ask` the answer may still be pending).
   */
  openProjectFile: (file: File, from?: { origin?: ProjectOrigin | null; ask?: boolean }) => Promise<boolean>;

  // Import Excel (rule-based, sheet by sheet)
  excelImport: ExcelImportSession | null;
  openExcelImport: (file: File) => Promise<void>;
  closeExcelImport: () => void;
  importExcelTables: (input: ImportExcelTablesInput) => void;
}

const StudioContext = createContext<StudioContextValue | null>(null);

function pickInitialSelection(ws: SigCurveWorkspace): { section: StudioSection; id: string } {
  if (typeof window !== 'undefined') {
    const params = new URLSearchParams(window.location.search);
    const layoutParam = params.get('layout');
    if (layoutParam && ws.layouts.some((l) => l.id === layoutParam)) {
      return { section: 'layouts', id: layoutParam };
    }
    const plotParam = params.get('plot');
    if (plotParam && ws.plots.some((p) => p.id === plotParam)) {
      return { section: 'graphs', id: plotParam };
    }
    if (params.get('embed') === 'notion') {
      if (ws.layouts[0]) return { section: 'layouts', id: ws.layouts[0].id };
      if (ws.plots[0]) return { section: 'graphs', id: ws.plots[0].id };
    }
  }
  if (ws.plots[0]) return { section: 'graphs', id: ws.plots[0].id };
  if (ws.tables[0]) return { section: 'tables', id: ws.tables[0].id };
  if (ws.analyses[0]) return { section: 'analyses', id: ws.analyses[0].id };
  if (ws.layouts[0]) return { section: 'layouts', id: ws.layouts[0].id };
  return { section: 'tables', id: '' };
}

function formatInstrumentImportToast(result: InstrumentImportResult): string {
  if (result.autoExcludedCount <= 0) {
    return `Imported ${result.displayName} → Instant Plot`;
  }
  const activeDetails = result.workspace.tables.flatMap((t) =>
    t.exclusions.filter((ex) => ex.active).map((ex) => `${ex.ruleDetail ?? ''} ${ex.reason}`),
  );
  const joined = activeDetails.join(' | ');
  let flagKind = `QC flag${result.autoExcludedCount === 1 ? '' : 's'}`;
  if (/out of range|too low|too high/i.test(joined)) {
    flagKind = 'Out-of-Range';
  } else if (/ovrflw|\bover\b|overflow|saturation|\*{4,}/i.test(joined)) {
    flagKind = 'overflow';
  } else if (/undetermined|\bn\/a\b|nan/i.test(joined)) {
    flagKind = 'Undetermined';
  } else if (/out of focus/i.test(joined)) {
    flagKind = 'Out-of-Focus';
  } else if (/alert|degraded|rin/i.test(joined)) {
    flagKind = 'QC alert';
  }
  return `Imported ${result.displayName} → Instant Plot (${result.autoExcludedCount} ${flagKind} excluded)`;
}

function isExplicitWorkspaceOrPrismFile(fileName: string): boolean {
  const lower = fileName.toLowerCase();
  return (
    lower.endsWith('.panelwise.json') ||
    lower.endsWith('.panelwise') ||
    lower.endsWith('.sigcurve.json') ||
    lower.endsWith('.sigcurve') ||
    lower.endsWith('.json') ||
    lower.endsWith('.pzfx') ||
    lower.endsWith('.prism')
  );
}

interface InitialWorkspaceLoad {
  workspace: SigCurveWorkspace;
  fixtureId: string;
  bootHandoff?: {
    result: ImportSuiteHandoffResult;
    cleanedRelativeUrl: string;
  };
  bootHandoffError?: {
    message: string;
    cleanedRelativeUrl: string;
  };
  /** Said once at start-up when the saved project could not be opened exactly as saved. */
  notice?: string;
  /** The last session's project came back (and with it the name of its file). */
  restored?: boolean;
}

/** A start with no project to reopen: an empty one, and the welcome window over it (see projectUi). */
function startWithNoProject(name?: string): InitialWorkspaceLoad {
  return { workspace: buildEmptyProject(name), fixtureId: 'custom' };
}

function loadInitialWorkspace(): InitialWorkspaceLoad {
  if (typeof window !== 'undefined') {
    const params = new URLSearchParams(window.location.search);
    const isEmbed = params.get('embed') === 'notion';

    // Channel 3: One-click Web New-Tab `#handoff=z1.<base64url>` or `?handoff=z1.<base64url>`
    if (!isEmbed) {
      const extracted = extractSuiteHandoffFromLocation(window.location);
      if (extracted) {
        try {
          const payload = decodeSuiteHandoffHash(extracted.raw);
          const imported = importSuiteHandoffToWorkspace(payload);
          return {
            workspace: imported.workspace,
            fixtureId: 'custom',
            bootHandoff: {
              result: imported,
              cleanedRelativeUrl: extracted.cleanedRelativeUrl,
            },
          };
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          const fallback = loadInitialWorkspaceWithoutHandoff(params, isEmbed);
          return {
            ...fallback,
            bootHandoffError: {
              message: msg,
              cleanedRelativeUrl: extracted.cleanedRelativeUrl,
            },
          };
        }
      }
    }

    return loadInitialWorkspaceWithoutHandoff(params, isEmbed);
  }
  return { workspace: buildStudioFixture('showcase-multipanel'), fixtureId: 'showcase-multipanel' };
}

function loadInitialWorkspaceWithoutHandoff(
  params: URLSearchParams,
  isEmbed: boolean,
): InitialWorkspaceLoad {
  const fixtureParam = params.get('fixture');
  if (fixtureParam && STUDIO_FIXTURES.some((f) => f.id === fixtureParam)) {
    return { workspace: buildStudioFixture(fixtureParam), fixtureId: fixtureParam };
  }
  if (!isEmbed) {
    const saved = readStorage(STORAGE_WS_KEY);
    if (saved) {
      // Never swap the person's project for the example because one setting fails a check:
      // reset only what cannot be read, keep the project as saved, and say what changed.
      const parsed = safeDeserializeWorkspaceWithRepair(saved);
      if (parsed.success && projectIsOpen(parsed.data, readStorage(STORAGE_PROJECT_FILE_KEY))) {
        if (parsed.repairs.length === 0) return { workspace: parsed.data, fixtureId: 'custom', restored: true };
        writeStorage(STORAGE_WS_BEFORE_REPAIR_KEY, saved);
        void saveRawBackup(saved, 'Before: start-up repair');
        return {
          workspace: parsed.data,
          fixtureId: 'custom',
          restored: true,
          notice: `Your project reopened, but ${describeWorkspaceRepairs(parsed.repairs).replace(/^./, (c) => c.toLowerCase())} A copy of the project as saved was kept.`,
        };
      }
      if (!parsed.success) {
        writeStorage(STORAGE_WS_BEFORE_REPAIR_KEY, saved);
        void saveRawBackup(saved, 'Before: start-up (the project could not be read)');
        return {
          ...startWithNoProject(),
          notice: 'Your saved project could not be read, so an empty project is open. A copy of it as saved was kept.',
        };
      }
      // Nothing in it and no file: no project is open. An empty project keeps the name it was given.
      if (parsed.repairs.length === 0 && parsed.data.layouts.length > 0) return { workspace: parsed.data, fixtureId: 'custom' };
      return startWithNoProject(parsed.data.name);
    }
  }
  // A first run, or a start in an embedded view with no example asked for.
  return isEmbed ? { workspace: buildStudioFixture('showcase-multipanel'), fixtureId: 'showcase-multipanel' } : startWithNoProject();
}

export function StudioProvider({
  children,
  initialWorkspace,
}: {
  children: ReactNode;
  initialWorkspace?: SigCurveWorkspace;
}) {
  const initial = useMemo<InitialWorkspaceLoad>(() => {
    if (initialWorkspace) return { workspace: initialWorkspace, fixtureId: 'custom' };
    return loadInitialWorkspace();
  }, [initialWorkspace]);

  const initialEval = useMemo(
    () => evaluateWorkspace(initial.workspace, { generateMethods: true }),
    [initial.workspace],
  );

  // (A timeline row that follows a recording is put in step with it, and in the unit of its timeline, as the
  // project is opened: an earlier version left the times of the recording unconverted.)
  const [workspace, setWorkspace] = useState<SigCurveWorkspace>(() => followRecordings(initial.workspace));
  const [activeFixtureId, setActiveFixtureId] = useState<string>(initial.fixtureId);
  const [acceptedSnapshot, setSnapshot] = useState<ComputedWorkspaceSnapshot>(initialEval.snapshot);
  const [resolvedTables, setResolvedTables] = useState<Record<string, DataTable>>(initialEval.resolvedTables);
  const [analysisErrors, setAnalysisErrors] = useState<Readonly<Record<string, string>>>(initialEval.errors);
  const [computing, setComputing] = useState(false);
  const [evaluationFailed, setEvaluationFailed] = useState(false);
  const snapshot = useMemo(
    () => computing || evaluationFailed ? { ...acceptedSnapshot, pending: true } : acceptedSnapshot,
    [acceptedSnapshot, computing, evaluationFailed],
  );
  const [computeMs, setComputeMs] = useState(0);

  const initSel = useMemo(() => pickInitialSelection(initial.workspace), [initial.workspace]);
  const [section, setSection] = useState<StudioSection>(initSel.section);
  const [activeId, setActiveId] = useState<string>(initSel.id);
  const [selectedElement, setSelectedElement] = useState<SelectedCanvasElement | null>(null);
  const [panelContext, setPanelContext] = useState<PanelRef | null>(null);
  const [outsideOpens, setOutsideOpens] = useState(0);
  const [projectFileName, setProjectFileName] = useState<string | null>(() =>
    // Stored as '' while the project has no file yet. The name belongs to the project that came
    // back (or, as before, to what a handoff link opened in its place), never to an empty start.
    !initialWorkspace && (initial.restored || initial.bootHandoff) ? readStorage(STORAGE_PROJECT_FILE_KEY) || null : null,
  );
  const [savedWorkspace, setSavedWorkspace] = useState<SigCurveWorkspace>(initial.workspace);
  const [focusedInspectorSection, setFocusedInspectorSection] = useState<InspectorSectionId | null>(null);

  const [past, setPast] = useState<SigCurveWorkspace[]>([]);
  const [future, setFuture] = useState<SigCurveWorkspace[]>([]);

  const [theme, setThemeState] = useState<ThemeMode>(() => getInitialTheme());
  const [fontPreset, setFontPresetState] = useState<FontPreset>(() => getInitialFontPreset());
  const [look, setLookState] = useState<InterfaceLook>(() => getInitialLook());
  const [cvdPreview, setCvdPreview] = useState<CvdSimulationMode>('none');
  const [dismissedGuardrails, setDismissedGuardrails] = useState<Set<string>>(() => new Set());

  const [inspectorOpenMap, setInspectorOpenMap] = useState<Record<string, boolean>>((): Record<string, boolean> => {
    try {
      const raw = readStorage(STORAGE_INSPECTOR_KEY);
      // Sections added since the last visit start open.
      if (raw) return { 'plot:data_sets': true, ...(JSON.parse(raw) as Record<string, boolean>) };
    } catch {
      // ignore
    }
    return {
      'plot:representation': true,
      'plot:data_sets': true,
      'plot:error_bars': true,
      'plot:palette': true,
      'plot:x_axis': false,
      'plot:y_axis': false,
      'plot:curve': true,
      'plot:brackets': false,
      'plot:legend': false,
      'plot:annotations': false,
      'plot:title': false,
      'plot:export': true,
      'layout:layout': true,
      'layout:export': true,
      'table:table_meta': true,
      'table:exclusions': true,
      'analysis:analysis_params': true,
    };
  });

  const [activeModal, setActiveModal] = useState<ModalId>(null);
  const [pendingImportPreview, setPendingImportPreview] = useState<DryRunImportPreview | null>(null);
  const [excelImport, setExcelImport] = useState<ExcelImportSession | null>(null);
  const [openDrawer, setOpenDrawer] = useState<'none' | 'navigator' | 'inspector'>('none');
  const [splitView, setSplitViewState] = useState<boolean>(() =>
    initial.bootHandoff ? true : getInitialSplitView(),
  );
  const [splitRatio, setSplitRatioState] = useState<number>(() => getInitialSplitRatio());
  const [assistantOpen, setAssistantOpen] = useState<boolean>(false);
  const [assistantTab, setAssistantTab] = useState<AssistantTab>('auto-analyze');
  const [agentFeed, setAgentFeed] = useState<AgentFeedEntry[]>([]);
  const [agentPulseActive, setAgentPulseActive] = useState<boolean>(false);
  const [lastReactiveEditAt, setLastReactiveEditAt] = useState<number>(0);
  const [copiedPlotStyle, setCopiedPlotStyle] = useState<Partial<PlotSpec> | null>(null);
  const [hoveredEntityId, setHoveredEntity] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [startupNotice, setStartupNotice] = useState<string | null>(initial.notice ?? null);
  const dismissStartupNotice = useCallback(() => setStartupNotice(null), []);
  const toastTimerRef = useRef<number | null>(null);
  const agentPulseTimerRef = useRef<number | null>(null);
  const agentFeedSeqRef = useRef<number>(0);

  const isDesktop = isDesktopRuntime();
  const [strictOffline, setStrictOfflineState] = useState<boolean>(true);
  const [wsStatus, setWsStatus] = useState<WsSyncState>('disconnected');
  const [wsLogs, setWsLogs] = useState<WsSyncLogEntry[]>([]);
  const wsClientRef = useRef<SigCurveWsSyncClient | null>(null);
  const lastUndoCoalesceRef = useRef<{ key: string; at: number } | null>(null);
  const workspaceRef = useRef(workspace);
  workspaceRef.current = workspace;
  /** Each project that gave way to another one (a file opened, an example, an import), and the one that took its place. */
  const replacedByRef = useRef(new WeakMap<SigCurveWorkspace, SigCurveWorkspace>());
  const snapshotRef = useRef(snapshot);
  snapshotRef.current = snapshot;
  const receiveSuiteHandoffRef = useRef<
    (payload: SuiteHandoffPayload, channel?: SuiteHandoffChannel) => ImportSuiteHandoffResult
  >(() => {
    throw new Error('receiveSuiteHandoff called before initialization');
  });

  const pushAgentFeed = useCallback((tool: string, summary: string, timestamp?: string) => {
    const entry: AgentFeedEntry = {
      id: `agent-${Date.now()}-${agentFeedSeqRef.current++}`,
      tool,
      summary,
      timestamp: timestamp ?? new Date().toISOString(),
    };
    setAgentFeed((prev) => [entry, ...prev].slice(0, MAX_AGENT_FEED));
    setAgentPulseActive(true);
    if (typeof window !== 'undefined') {
      if (agentPulseTimerRef.current !== null) window.clearTimeout(agentPulseTimerRef.current);
      agentPulseTimerRef.current = window.setTimeout(() => {
        setAgentPulseActive(false);
        agentPulseTimerRef.current = null;
      }, 3400);
    }
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
      if (agentPulseTimerRef.current !== null) window.clearTimeout(agentPulseTimerRef.current);
    };
  }, []);

  const notify = useCallback((msg: string) => {
    setToast(msg);
    if (typeof window !== 'undefined') {
      if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
      toastTimerRef.current = window.setTimeout(() => setToast(null), 3200);
    }
  }, []);

  const setTheme = useCallback((mode: ThemeMode) => {
    setThemeState(mode);
    writeStorage(STORAGE_THEME_KEY, mode);
    if (typeof document !== 'undefined') {
      document.documentElement.style.background = mode === 'dark' ? '#0c0c0e' : '#f4f4f2';
    }
  }, []);

  const setLook = useCallback((next: InterfaceLook) => {
    setLookState(next);
    writeStorage(STORAGE_LOOK_KEY, next);
  }, []);

  const setFontPreset = useCallback((preset: FontPreset) => {
    setFontPresetState(preset);
    writeStorage(STORAGE_FONT_KEY, preset);
    if (typeof document !== 'undefined') {
      document.documentElement.setAttribute('data-font-preset', preset);
    }
  }, []);

  useEffect(() => {
    if (typeof document !== 'undefined') {
      document.documentElement.setAttribute('data-font-preset', fontPreset);
      document.documentElement.style.background = theme === 'dark' ? '#0c0c0e' : '#f4f4f2';
    }
  }, [fontPreset, theme]);

  const [evaluationQueue] = useState(() => new EvaluationQueue(
    computeClient,
    initialEval.snapshot,
    (res, evaluatedWs) => {
      setSnapshot(res.snapshot);
      // Raw tables stay the project's own objects, whichever engine answered.
      // One rule for what an id means, here and in the calculation: a table as the project holds
      // it, and under an id that a transform also uses, the transform's output.
      setResolvedTables({
        ...res.resolvedTables,
        ...Object.fromEntries(evaluatedWs.tables.map((t) => [t.id, t])),
        ...(res.snapshot.derivedTables ?? {}),
      });
      setAnalysisErrors((prev) => {
        // Keep errors of analyses and transforms this (incremental) run did not touch, that still
        // exist and still have no result.
        const evaluated = new Set([...res.evaluatedAnalysisIds, ...res.evaluatedTransformIds]);
        const exists = new Set([
          ...evaluatedWs.analyses.map((n) => n.id),
          ...evaluatedWs.transforms.map((n) => n.id),
          ...(evaluatedWs.traceMeasurements ?? []).map((n) => n.id),
        ]);
        const next: Record<string, string> = {};
        for (const [id, msg] of Object.entries(prev)) {
          if (evaluated.has(id) || !exists.has(id)) continue;
          if (res.snapshot.results[id] || res.snapshot.derivedTables?.[id]) continue;
          next[id] = msg;
        }
        return { ...next, ...res.errors };
      });
      setComputeMs(res.elapsedMs);
      setEvaluationFailed(false);
      setComputing(false);
    },
    (err) => {
      setEvaluationFailed(true);
      setComputing(false);
      notify(`Compute error: ${err instanceof Error ? err.message : String(err)}`);
    },
  ));
  const runEvaluation = useCallback(
    (nextWs: SigCurveWorkspace, dirtyNodeIds?: string[]) => {
      setComputing(true);
      evaluationQueue.schedule(nextWs, dirtyNodeIds);
    },
    [evaluationQueue],
  );
  const evaluationFailedRef = useRef(evaluationFailed);
  evaluationFailedRef.current = evaluationFailed;
  const recalculate = useCallback(() => {
    runEvaluation(workspaceRef.current);
  }, [runEvaluation]);

  const receiveSuiteHandoff = useCallback(
    (
      payload: SuiteHandoffPayload,
      channel: SuiteHandoffChannel = 'file',
    ): ImportSuiteHandoffResult => {
      const validated = SuiteHandoffPayloadSchema.parse(payload);
      const prevWs = workspaceRef.current;
      const result = importSuiteHandoffToWorkspace(validated, prevWs);

      lastUndoCoalesceRef.current = null;
      setPast((p) => [...p.slice(-(MAX_UNDO_HISTORY - 1)), prevWs]);
      setFuture([]);
      workspaceRef.current = result.workspace;
      setWorkspace(result.workspace);
      setActiveFixtureId('custom');

      const toastMessage = formatSuiteHandoffToast(result);

      if (result.mode === 'created') {
        setDismissedGuardrails(new Set());
        setResolvedTables(Object.fromEntries(result.workspace.tables.map((t) => [t.id, t])));
        const firstPlot = result.workspace.plots[0];
        const firstTable = result.workspace.tables[0];
        setSection(firstPlot ? 'graphs' : 'tables');
        setActiveId(firstPlot?.id ?? firstTable?.id ?? '');
        setSelectedElement(null);
        setPendingImportPreview(null);
        setActiveModal(null);
        if (result.workspace.tables.length > 0) {
          setSplitViewState(true);
          writeStorage(STORAGE_SPLIT_VIEW_KEY, 'true');
        }
        runEvaluation(result.workspace);
        pushAgentFeed(`handoff:${channel}`, toastMessage, validated.sentAt);
        notify(toastMessage);
      } else {
        setLastReactiveEditAt((n) => n + 1);
        runEvaluation(result.workspace);
        pushAgentFeed(
          `handoff:${channel}`,
          `Synced live update from ${result.sourceApp}`,
          validated.sentAt,
        );
        notify(toastMessage);
      }

      return result;
    },
    [notify, pushAgentFeed, runEvaluation],
  );
  receiveSuiteHandoffRef.current = receiveSuiteHandoff;
  const openProjectFileRef = useRef<
    (file: File, from?: { origin?: ProjectOrigin | null; ask?: boolean }) => Promise<boolean>
  >(async () => false);
  const replaceWorkspaceRef = useRef<(next: SigCurveWorkspace, summary?: string) => void>(() => {});
  const openInstrumentImportRef = useRef<(result: InstrumentImportResult) => void>(() => {});

  // Channel 3 post-boot cleanup: strip `#handoff=...` / `?handoff=...` so refreshes never overwrite edits,
  // persist Live Split View, notify the user, and listen for live `hashchange` handoffs.
  useEffect(() => {
    if (typeof window === 'undefined' || isNotionEmbedMode()) return;

    if (initial.bootHandoff) {
      const { result, cleanedRelativeUrl } = initial.bootHandoff;
      writeStorage(STORAGE_SPLIT_VIEW_KEY, 'true');
      try {
        window.history.replaceState(null, '', cleanedRelativeUrl);
      } catch {
        // Ignore SecurityError in sandboxed contexts
      }
      const msg = formatSuiteHandoffToast(result);
      pushAgentFeed('handoff:url-hash', msg);
      notify(msg);
    } else if (initial.bootHandoffError) {
      try {
        window.history.replaceState(null, '', initial.bootHandoffError.cleanedRelativeUrl);
      } catch {
        // Ignore
      }
      notify(`Handoff link invalid: ${initial.bootHandoffError.message}`);
    }

    const onHashChange = () => {
      const extracted = extractSuiteHandoffFromLocation(window.location);
      if (!extracted) return;
      try {
        const payload = decodeSuiteHandoffHash(extracted.raw);
        receiveSuiteHandoffRef.current(payload, 'url-hash');
      } catch (err) {
        notify(`Handoff link invalid: ${err instanceof Error ? err.message : String(err)}`);
      } finally {
        try {
          window.history.replaceState(null, '', extracted.cleanedRelativeUrl);
        } catch {
          // Ignore
        }
      }
    };

    window.addEventListener('hashchange', onHashChange);
    return () => {
      window.removeEventListener('hashchange', onHashChange);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Channel 2: Same-Origin Web-to-Web BroadcastChannel('biosuite-handoff-v1') live receiver + ACK
  useEffect(() => {
    if (
      typeof window === 'undefined' ||
      isNotionEmbedMode() ||
      typeof BroadcastChannel === 'undefined'
    ) {
      return;
    }
    let channel: BroadcastChannel;
    try {
      channel = new BroadcastChannel(BIOSUITE_BROADCAST_CHANNEL);
    } catch {
      return;
    }
    channel.onmessage = (event: MessageEvent) => {
      const data = event.data;
      if (!data || typeof data !== 'object') return;
      const msg = data as Record<string, unknown>;
      if (msg.type !== 'suite_handoff') return;
      const parsed = SuiteHandoffPayloadSchema.safeParse(msg.payload);
      if (!parsed.success) return;
      try {
        receiveSuiteHandoffRef.current(parsed.data, 'broadcast');
        channel.postMessage({
          type: 'suite_handoff_ack',
          handoffId: parsed.data.handoffId,
          ok: true,
        });
      } catch (err) {
        channel.postMessage({
          type: 'suite_handoff_ack',
          handoffId: parsed.data.handoffId,
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    };
    return () => {
      channel.close();
    };
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined' || isNotionEmbedMode()) return;
    writeStorage(STORAGE_PROJECT_FILE_KEY, projectFileName ?? '');
  }, [projectFileName]);

  // Persist workspace to localStorage (debounced 400ms, skipped in Notion embed mode)
  useEffect(() => {
    if (typeof window === 'undefined' || isNotionEmbedMode()) return;
    const id = window.setTimeout(() => {
      try {
        // Image/diagram bytes go to IndexedDB; localStorage keeps only their metadata.
        const autosaved = writeStorage(
          STORAGE_WS_KEY,
          serializeWorkspace(workspaceWithoutAssetData(workspace), { stripComputedSnapshot: true, pretty: false }),
        );
        void persistAssetData(workspace.assets);
        // Flow cytometry events, like picture bytes, are kept out of the text and stored here.
        void persistCytometryData(workspace);
        // Too large for localStorage: the newest copy goes to Earlier versions instead.
        noteAutosaveResult(workspace, autosaved);
      } catch {
        // Ignore storage errors
      }
    }, 400);
    return () => window.clearTimeout(id);
  }, [workspace]);

  // Recovered autosave: fill asset bytes back in from IndexedDB.
  useEffect(() => {
    const missing = missingProjectDataIds(initial.workspace);
    if (missing.length === 0) return;
    let cancelled = false;
    void loadAssetData(missing).then((found) => {
      if (cancelled || found.size === 0) return;
      // Same input → same output object, so an unchanged project stays "saved".
      const memo = new Map<SigCurveWorkspace, SigCurveWorkspace>();
      const fill = (ws: SigCurveWorkspace) => {
        let out = memo.get(ws);
        if (!out) {
          out = fillProjectData(ws, found);
          memo.set(ws, out);
        }
        return out;
      };
      setWorkspace(fill);
      setSavedWorkspace(fill);
    });
    return () => {
      cancelled = true;
    };
  }, [initial.workspace]);

  // Desktop strict-offline & opened-files watcher
  useEffect(() => {
    if (!isDesktop) return;
    void getStrictOffline()
      .then((val) => setStrictOfflineState(val))
      .catch(() => {});

    return watchDesktopOpenedFiles(
      (entries) => {
        setOutsideOpens((n) => n + 1);
        void (async () => {
          for (const entry of entries) {
            const { name, bytes } = await readOpenedDesktopFile(entry);
            const handoffPayload = tryParseSuiteHandoffJson(bytes);
            if (handoffPayload) {
              receiveSuiteHandoffRef.current(handoffPayload, 'file');
              continue;
            }
            // A Panelwise project opened from Explorer: open it as the project (not as an
            // import). It offers to save the open project first, and only once the new one is
            // on screen does File ▸ Save write to its path.
            if (isProjectFileName(name) || /\.zip$/i.test(name)) {
              await openProjectFileRef.current(new File([new Uint8Array(bytes)], name), {
                origin: { desktopPath: entry.path },
                ask: true,
              });
              continue;
            }
            if (!isExplicitWorkspaceOrPrismFile(name)) {
              const detected = detectInstrumentFile(bytes, name);
              if (detected && detected.matched && detected.confidence >= 0.7) {
                const imported = importInstrumentToWorkspace(bytes, name, detected.instrumentId);
                askBeforeReplacing(() => openInstrumentImportRef.current(imported));
                continue;
              }
            }
            // Excel workbooks go through the Import Excel dialog (pick sheets & columns).
            if (/\.(xlsx|xlsm)$/i.test(name)) {
              setExcelImport({ fileName: name, workbook: readXlsxWorkbook(bytes) });
              continue;
            }
            const preview = previewImportFile(name, bytes);
            const ws = buildWorkspaceFromPreview(preview);
            // The file's tables become a new project with no file of its own: Save asks where.
            askBeforeReplacing(() => replaceWorkspaceRef.current(ws, `Opened ${name}`));
          }
        })().catch((e) => notify(`Failed to open file: ${String(e)}`));
      },
      (warn) => notify(warn),
    );
  }, [isDesktop, notify]);

  // Live localhost :47841 WS canvas sync client (disabled in frameless Notion embed).
  // Auto-connect ONLY inside Tauri Desktop runtime; in standalone browser mode, stay silent
  // until the user explicitly clicks Connect (eliminating console ERR_CONNECTION_REFUSED spam).
  useEffect(() => {
    if (typeof window === 'undefined' || isNotionEmbedMode()) return;
    const isLocalHost =
      isDesktop ||
      window.location.hostname === 'localhost' ||
      window.location.hostname === '127.0.0.1' ||
      window.location.hostname === 'tauri.localhost';
    if (!isLocalHost) return;

    const client = new SigCurveWsSyncClient(
      DEFAULT_WS_BRIDGE_URL,
      {
        onStatusChange: (st) => setWsStatus(st),
        onWorkspaceReceived: (incoming, source) => {
          lastUndoCoalesceRef.current = null;
          const outgoing = workspaceRef.current;
          if (incoming.id !== outgoing.id) {
            // Another project, not a newer state of the open one: it must not inherit the open
            // project's file. Save asks where to put it, and Undo back to the project that was
            // open does not bring the file back either (the same as opening a file).
            replacedByRef.current.set(outgoing, incoming);
            setProjectOrigin(null);
            setProjectFileName(null);
          }
          setPast((p) => [...p.slice(-(MAX_UNDO_HISTORY - 1)), outgoing]);
          setFuture([]);
          setWorkspace(incoming);
          setActiveFixtureId('custom');
          runEvaluation(incoming);
          const latestProv = incoming.provenance[incoming.provenance.length - 1];
          const toolLabel = latestProv?.action || source || 'mcp_sync';
          const feedSummary = latestProv?.summary || `Synced workspace "${incoming.name}" from ${source}`;
          pushAgentFeed(toolLabel, feedSummary, latestProv?.timestamp);
          notify(`Live sync received from ${source}`);
        },
        onSuiteHandoff: (payload) => {
          receiveSuiteHandoffRef.current(payload, 'ws');
        },
        onSelectNode: ({ section: sec, id }) => {
          if (
            sec &&
            (sec === 'tables' || sec === 'transforms' || sec === 'analyses' || sec === 'graphs' || sec === 'layouts') &&
            id
          ) {
            setSection(sec);
            setActiveId(id);
            pushAgentFeed('focus_node', `Focused ${sec} · ${id}`);
          }
        },
        onLog: (entry) => {
          setWsLogs((prev) => [entry, ...prev].slice(0, 60));
          if (
            entry.direction === 'in' &&
            entry.eventType !== 'workspace_sync' &&
            entry.eventType !== 'workspace' &&
            entry.eventType !== 'suite_handoff' &&
            entry.eventType !== 'select' &&
            entry.eventType !== 'select_node'
          ) {
            pushAgentFeed(entry.eventType, entry.summary, entry.timestamp);
          }
        },
      },
      { autoReconnect: isDesktop },
    );
    wsClientRef.current = client;
    if (isDesktop) {
      client.connect();
    }
    return () => {
      client.dispose();
      wsClientRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isDesktop]);

  const setSelection = useCallback((nextSection: StudioSection, id: string) => {
    setSection(nextSection);
    setActiveId(id);
    setSelectedElement(null);
    setOpenDrawer('none');
  }, []);

  const toggleInspectorSection = useCallback((key: string) => {
    setInspectorOpenMap((prev) => {
      const next = { ...prev, [key]: !prev[key] };
      writeStorage(STORAGE_INSPECTOR_KEY, JSON.stringify(next));
      return next;
    });
  }, []);

  const focusInspectorSection = useCallback(
    (sec: InspectorSectionId) => {
      const prefix =
        section === 'graphs'
          ? 'plot'
          : section === 'layouts'
            ? 'layout'
            : section === 'analyses'
              ? 'analysis'
              : 'table';
      const key = `${prefix}:${sec}`;
      setInspectorOpenMap((prev) => {
        const next = { ...prev, [key]: true };
        writeStorage(STORAGE_INSPECTOR_KEY, JSON.stringify(next));
        return next;
      });
      setFocusedInspectorSection(sec);
      // On narrow viewports, slide open the inspector drawer when double-clicking a plot element
      if (typeof window !== 'undefined' && window.innerWidth <= 1100) {
        setOpenDrawer('inspector');
      }
    },
    [section],
  );

  const commitWorkspace = useCallback(
    (
      updater: (prev: SigCurveWorkspace) => SigCurveWorkspace,
      provenance?: { action: string; summary: string; targetId?: string },
      dirtyNodeIds?: string[],
      options?: { coalesceKey?: string },
    ) => {
      setWorkspace((prev) => {
        const nowMs = Date.now();
        const now = new Date(nowMs).toISOString();
        let next = updater(prev);
        if (next === prev) return prev;
        // An illustration is reached through its panel: when the last panel that shows it goes, it goes with
        // its structure and picture (undo brings all of it back).
        next = withoutUnshownIllustrations(next);
        // A timeline row that follows the protocol of a recording changes with the recording, in the same step.
        if (next.traceSets !== prev.traceSets) next = followRecordings(next);
        // Results a project arrived with (an import, Auto-Analyze) describe its data before this
        // edit. The store keeps results in its snapshot, so drop them from the project itself.
        if (next.computedSnapshot) {
          const { computedSnapshot: _earlierResults, ...rest } = next;
          next = rest;
        }
        if (provenance) {
          const entry: ProvenanceEntry = {
            id: `prov-${nowMs.toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
            timestamp: now,
            actor: 'user',
            action: provenance.action,
            targetId: provenance.targetId,
            summary: provenance.summary,
          };
          // A run of look-only edits (a slider or colour drag, a panel being moved) is one line of the log.
          next = { ...next, updatedAt: now, provenance: appendProvenance(next.provenance, entry) };
        } else {
          next = { ...next, updatedAt: now };
        }
        const coalesceKey = options?.coalesceKey;
        const shouldCoalesce = Boolean(
          coalesceKey &&
            lastUndoCoalesceRef.current &&
            lastUndoCoalesceRef.current.key === coalesceKey &&
            nowMs - lastUndoCoalesceRef.current.at <= 600,
        );
        if (shouldCoalesce && coalesceKey) {
          lastUndoCoalesceRef.current = { key: coalesceKey, at: nowMs };
        } else {
          setPast((p) => [...p.slice(-(MAX_UNDO_HISTORY - 1)), prev]);
          lastUndoCoalesceRef.current = coalesceKey ? { key: coalesceKey, at: nowMs } : null;
        }
        setFuture([]);
        // Figure-only edits need no calculation, unless the last one failed: any edit retries it.
        // Other presentation edits (graph styling, names, notes) only refresh checks and Methods.
        const need = evaluationFailedRef.current ? 'all' : recalculationNeed(prev, next);
        if (need === 'all') runEvaluation(next, evaluationFailedRef.current ? undefined : dirtyNodeIds);
        else if (need === 'checks') runEvaluation(next, []);
        return next;
      });
    },
    [runEvaluation],
  );

  const pastRef = useRef(past);
  pastRef.current = past;
  const futureRef = useRef(future);
  futureRef.current = future;

  /** Undo and Redo: the project steps to its neighbour in the history, and the one on screen takes its place there. */
  const stepHistory = useCallback(
    (direction: 'undo' | 'redo') => {
      const from = workspaceRef.current;
      const target = direction === 'undo' ? pastRef.current[pastRef.current.length - 1] : futureRef.current[0];
      if (!target) return;
      lastUndoCoalesceRef.current = null;
      const nextPast =
        direction === 'undo' ? pastRef.current.slice(0, -1) : [...pastRef.current.slice(-(MAX_UNDO_HISTORY - 1)), from];
      const nextFuture =
        direction === 'undo' ? [from, ...futureRef.current.slice(0, MAX_UNDO_HISTORY - 1)] : futureRef.current.slice(1);
      // Kept current here too, so a second step in the same moment starts from this one.
      pastRef.current = nextPast;
      futureRef.current = nextFuture;
      workspaceRef.current = target;
      setPast(nextPast);
      setFuture(nextFuture);
      setWorkspace(target);
      // A step across the opening of another project: the file on record is the other project's,
      // so Save asks where to write instead of putting this project into that file.
      const [earlier, later] = direction === 'undo' ? [target, from] : [from, target];
      if (replacedByRef.current.get(earlier) === later) {
        setProjectOrigin(null);
        setProjectFileName(null);
      }
      // The same rule as for an edit: a step that only moved a panel recalculates nothing.
      const need = evaluationFailedRef.current ? 'all' : recalculationNeed(from, target);
      if (need === 'all') runEvaluation(target);
      else if (need === 'checks') runEvaluation(target, []);
      notify(direction === 'undo' ? 'Undid last change' : 'Redid change');
    },
    [runEvaluation, notify],
  );
  const undo = useCallback(() => stepHistory('undo'), [stepHistory]);
  const redo = useCallback(() => stepHistory('redo'), [stepHistory]);
  const steps = useCallback(() => ({ now: workspaceRef.current, past: pastRef.current, future: futureRef.current }), []);

  const setSplitRatio = useCallback((ratio: number) => {
    const clamped = clampSplitRatio(ratio);
    setSplitRatioState(clamped);
    writeStorage(STORAGE_SPLIT_RATIO_KEY, String(clamped));
  }, []);

  const setSplitView = useCallback(
    (next: boolean) => {
      if (next) {
        const ws = workspaceRef.current;
        if (ws.tables.length === 0) {
          notify('Create or import a data table to open Split View');
          return;
        }
        // Auto-create a linked starter plot if workspace has a table but no plot yet
        if (ws.plots.length === 0) {
          const tbl = ws.tables[0];
          const starter = createStarterPlotForTable(tbl, 0);
          commitWorkspace(
            (prev) => ({ ...prev, plots: [...prev.plots, starter] }),
            { action: 'create_plot', targetId: starter.id, summary: `Created linked plot "${starter.name}" for Split View` },
          );
          setSection('graphs');
          setActiveId(starter.id);
        } else if (section !== 'tables' && section !== 'graphs') {
          setSection('graphs');
          setActiveId(ws.plots[0].id);
        }
      }
      setSplitViewState(next);
      writeStorage(STORAGE_SPLIT_VIEW_KEY, next ? 'true' : 'false');
    },
    [commitWorkspace, notify, section],
  );

  const toggleSplitView = useCallback(() => {
    setSplitView(!splitView);
    notify(!splitView ? 'Live Split View enabled (⌘\\)' : 'Closed Split View');
  }, [notify, setSplitView, splitView]);

  const openAssistant = useCallback((tab?: AssistantTab) => {
    if (tab) setAssistantTab(tab);
    setAssistantOpen(true);
    setOpenDrawer('none');
  }, []);

  const closeAssistant = useCallback(() => {
    setAssistantOpen(false);
  }, []);

  const toggleAssistant = useCallback(() => {
    setAssistantOpen((prev) => {
      const next = !prev;
      if (next) setOpenDrawer('none');
      return next;
    });
  }, []);

  // Global keyboard shortcuts: Cmd/Ctrl+Z, Cmd/Ctrl+Shift+Z, Cmd/Ctrl+1..5, Cmd/Ctrl+\, Shift+Cmd/Ctrl+A, Cmd/Ctrl+E, Escape
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inEditable =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);

      if (e.key === 'Escape') {
        if (activeModal) {
          setActiveModal(null);
          return;
        }
        if (assistantOpen) {
          setAssistantOpen(false);
          return;
        }
        if (openDrawer !== 'none') {
          setOpenDrawer('none');
          return;
        }
      }

      if (
        e.key === '?' &&
        !inEditable &&
        !e.defaultPrevented &&
        !target?.closest('[data-testid="data-grid"]') &&
        !e.metaKey &&
        !e.ctrlKey &&
        !e.altKey
      ) {
        e.preventDefault();
        setActiveModal((prev) => (prev === 'help-guide' ? null : 'help-guide'));
        return;
      }

      const mod = e.metaKey || e.ctrlKey;
      if (!mod) return;

      // Cmd/Ctrl + \ -> Toggle Live Side-by-Side Split View
      if ((e.key === '\\' || e.code === 'Backslash') && !e.shiftKey && !e.altKey) {
        if (!activeModal) {
          e.preventDefault();
          toggleSplitView();
        }
        return;
      }

      // Shift + Cmd/Ctrl + A -> Toggle AI Science Assistant / Reviewer #2 Drawer
      if (e.shiftKey && !e.altKey && e.key.toLowerCase() === 'a') {
        e.preventDefault();
        toggleAssistant();
        return;
      }

      // Shift + Cmd/Ctrl + E -> Open Multi-ELN Hub (frees Cmd/Ctrl + E for Prism-style cell exclude in DataGrid)
      if (!inEditable && e.shiftKey && !e.altKey && e.key.toLowerCase() === 'e') {
        e.preventDefault();
        setActiveModal((prev) => (prev === 'notion' ? null : 'notion'));
        return;
      }

      if (!inEditable && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
        return;
      }
      if (!inEditable && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        redo();
        return;
      }

      if (!inEditable && e.key >= '1' && e.key <= '5') {
        e.preventDefault();
        const idx = Number(e.key) - 1;
        const map: Array<{ sec: StudioSection; id: string | undefined }> = [
          { sec: 'tables', id: workspace.tables[0]?.id },
          { sec: 'transforms', id: workspace.transforms[0]?.id },
          { sec: 'analyses', id: workspace.analyses[0]?.id },
          { sec: 'graphs', id: workspace.plots[0]?.id },
          { sec: 'layouts', id: workspace.layouts[0]?.id },
        ];
        const chosen = map[idx];
        if (chosen) {
          setSection(chosen.sec);
          if (chosen.id) setActiveId(chosen.id);
        }
      }
    };
    const onToggleSplitEvent = () => toggleSplitView();
    const onOpenAssistantEvent = (ev: Event) => {
      const detail = (ev as CustomEvent<{ tab?: AssistantTab }>).detail;
      openAssistant(detail?.tab);
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('sigcurve:toggle-split-view', onToggleSplitEvent);
    window.addEventListener('sigcurve:open-assistant', onOpenAssistantEvent);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('sigcurve:toggle-split-view', onToggleSplitEvent);
      window.removeEventListener('sigcurve:open-assistant', onOpenAssistantEvent);
    };
  }, [activeModal, assistantOpen, openDrawer, undo, redo, workspace, toggleSplitView, toggleAssistant, openAssistant]);

  const loadFixture = useCallback(
    (fixtureId: string) => {
      lastUndoCoalesceRef.current = null;
      const next = buildStudioFixture(fixtureId);
      backupBeforeRisk(workspace, 'opened an example', projectFileName);
      setProjectOrigin(null);
      replacedByRef.current.set(workspace, next);
      setPast((p) => [...p.slice(-(MAX_UNDO_HISTORY - 1)), workspace]);
      setFuture([]);
      setWorkspace(next);
      setSavedWorkspace(next);
      setProjectFileName(null);
      setPanelContext(null);
      setActiveFixtureId(fixtureId);
      setDismissedGuardrails(new Set());
      const sel = pickInitialSelection(next);
      setSection(sel.section);
      setActiveId(sel.id);
      setSelectedElement(null);
      runEvaluation(next);
      notify(`Loaded "${next.name}"`);
    },
    [workspace, projectFileName, runEvaluation, notify],
  );

  const replaceWorkspace = useCallback(
    (
      opened: SigCurveWorkspace,
      summary?: string,
      options?: {
        openSplitView?: boolean;
        focusSection?: StudioSection;
        focusId?: string;
      },
    ) => {
      lastUndoCoalesceRef.current = null;
      // a timeline row that follows a recording: in step with it, and in the unit of its timeline
      const next = followRecordings(opened);
      backupBeforeRisk(workspace, summary ?? 'another project was opened', projectFileName);
      // Another project is on screen now: the file the last one was opened from is not its
      // file, so Save must not write there. Whoever opened it from a file says so afterwards.
      setProjectOrigin(null);
      replacedByRef.current.set(workspace, next);
      setPast((p) => [...p.slice(-(MAX_UNDO_HISTORY - 1)), workspace]);
      setFuture([]);
      setWorkspace(next);
      setProjectFileName(null);
      setPanelContext(null);
      setActiveFixtureId('custom');
      setDismissedGuardrails(new Set());
      if (next.computedSnapshot) {
        setSnapshot(next.computedSnapshot);
      }
      setResolvedTables(Object.fromEntries(next.tables.map((t) => [t.id, t])));
      const sel =
        options?.focusSection && options?.focusId
          ? { section: options.focusSection, id: options.focusId }
          : pickInitialSelection(next);
      setSection(sel.section);
      setActiveId(sel.id);
      setSelectedElement(null);
      if (options?.openSplitView && next.tables.length > 0) {
        setSplitViewState(true);
        writeStorage(STORAGE_SPLIT_VIEW_KEY, 'true');
      }
      runEvaluation(next);
      if (summary) notify(summary);
    },
    [workspace, projectFileName, runEvaluation, notify],
  );

  const openInstrumentImport = useCallback(
    (result: InstrumentImportResult) => {
      const targetPlotId = result.primaryPlotId || result.workspace.plots[0]?.id;
      const targetTableId = result.primaryTableId || result.workspace.tables[0]?.id;
      setPendingImportPreview(null);
      setActiveModal(null);
      replaceWorkspace(result.workspace, formatInstrumentImportToast(result), {
        openSplitView: true,
        focusSection: targetPlotId ? 'graphs' : 'tables',
        focusId: targetPlotId ?? targetTableId ?? '',
      });
    },
    [replaceWorkspace],
  );

  const renameWorkspace = useCallback(
    (name: string) => {
      const trimmed = name.trim();
      if (!trimmed) return;
      commitWorkspace(
        (prev) => ({ ...prev, name: trimmed }),
        {
          action: 'rename_workspace',
          summary: `Renamed workspace to "${trimmed}"`,
        },
        undefined,
        { coalesceKey: 'workspace:name' },
      );
    },
    [commitWorkspace],
  );

  const createTable = useCallback(
    (kind: TableKind, name?: string, options?: CreateTableOptions) => {
      const label = name?.trim() || `${kind.replaceAll('_', ' ').toUpperCase()} Table ${workspace.tables.length + 1}`;
      const tbl = createBlankTable(kind, label, options);
      commitWorkspace(
        (prev) => ({ ...prev, tables: [...prev.tables, tbl] }),
        { action: 'create_table', targetId: tbl.id, summary: `Created ${kind} table "${tbl.name}"` },
        [tbl.id],
      );
      setSelection('tables', tbl.id);
      notify(`Created table "${tbl.name}"`);
    },
    [workspace.tables.length, commitWorkspace, setSelection, notify],
  );

  const updateTable = useCallback(
    (tableId: string, updater: (t: DataTable) => DataTable, summary?: string) => {
      setLastReactiveEditAt((n) => n + 1);
      commitWorkspace(
        (prev) => ({
          ...prev,
          tables: prev.tables.map((t) => (t.id === tableId ? updater(t) : t)),
        }),
        summary ? { action: 'edit_table', targetId: tableId, summary } : undefined,
        [tableId],
        summary ? undefined : { coalesceKey: `table:${tableId}` },
      );
    },
    [commitWorkspace],
  );

  const updateTableMetadata = useCallback(
    (tableId: string, patch: TableMetadataPatch) => {
      const norm = (val: string | undefined): string | undefined =>
        val === undefined ? undefined : val.trim() || undefined;
      setLastReactiveEditAt((n) => n + 1);
      commitWorkspace(
        (prev) => ({
          ...prev,
          tables: prev.tables.map((t) => {
            if (t.id !== tableId) return t;
            switch (t.kind) {
              case 'xy':
                return {
                  ...t,
                  ...(patch.xTitle !== undefined ? { xTitle: norm(patch.xTitle) } : {}),
                  ...(patch.xUnits !== undefined ? { xUnits: norm(patch.xUnits) } : {}),
                  ...(patch.yTitle !== undefined ? { yTitle: norm(patch.yTitle) } : {}),
                  ...(patch.yUnits !== undefined ? { yUnits: norm(patch.yUnits) } : {}),
                };
              case 'column':
              case 'grouped':
              case 'nested':
                return {
                  ...t,
                  ...(patch.yTitle !== undefined ? { yTitle: norm(patch.yTitle) } : {}),
                  ...(patch.yUnits !== undefined ? { yUnits: norm(patch.yUnits) } : {}),
                };
              case 'survival':
                return {
                  ...t,
                  ...(patch.timeTitle !== undefined
                    ? { timeTitle: norm(patch.timeTitle) }
                    : patch.xTitle !== undefined
                      ? { timeTitle: norm(patch.xTitle) }
                      : {}),
                  ...(patch.timeUnits !== undefined
                    ? { timeUnits: norm(patch.timeUnits) }
                    : patch.xUnits !== undefined
                      ? { timeUnits: norm(patch.xUnits) }
                      : {}),
                };
              case 'parts_of_whole':
                return {
                  ...t,
                  ...(patch.valueTitle !== undefined
                    ? { valueTitle: norm(patch.valueTitle) }
                    : patch.yTitle !== undefined
                      ? { valueTitle: norm(patch.yTitle) }
                      : {}),
                  ...(patch.valueUnits !== undefined
                    ? { valueUnits: norm(patch.valueUnits) }
                    : patch.yUnits !== undefined
                      ? { valueUnits: norm(patch.yUnits) }
                      : {}),
                };
              default:
                return t;
            }
          }),
        }),
        undefined,
        [tableId],
        { coalesceKey: `table-meta:${tableId}` },
      );
    },
    [commitWorkspace],
  );

  const renameTableColumn = useCallback(
    (
      tableId: string,
      target: { columnId: string; subcolumnIndex?: number; level: 'group' | 'sub' },
      newName: string,
    ) => {
      const trimmed = newName.trim();
      if (!trimmed) return;
      setLastReactiveEditAt((n) => n + 1);
      commitWorkspace(
        (prev) => ({
          ...prev,
          tables: prev.tables.map((t) => (t.id === tableId ? renameColumnIn(t, target, trimmed) : t)),
        }),
        {
          action: 'rename_table_column',
          targetId: tableId,
          summary: `Renamed column header to "${trimmed}"`,
        },
        [tableId],
      );
    },
    [commitWorkspace],
  );

  const deleteTable = useCallback(
    (tableId: string) => {
      const ws = workspaceRef.current;
      const target = ws.tables.find((t) => t.id === tableId);
      if (!target) return;

      // Cascade downstream transforms, analyses, plots & layout panels sourcing this table
      const removedSources = new Set<string>([tableId]);
      let grew = true;
      while (grew) {
        grew = false;
        for (const tr of ws.transforms) {
          if (removedSources.has(tr.sourceId) && !removedSources.has(tr.id)) {
            removedSources.add(tr.id);
            grew = true;
          }
        }
      }
      const removedAnalysisIds = new Set(
        ws.analyses.filter((a) => removedSources.has(a.sourceId)).map((a) => a.id),
      );
      const removedPlotIds = new Set(
        ws.plots.filter((p) => removedSources.has(p.sourceId)).map((p) => p.id),
      );
      const linkedCount =
        removedSources.size - 1 + removedAnalysisIds.size + removedPlotIds.size;

      commitWorkspace(
        (prev) => ({
          ...prev,
          tables: prev.tables.filter((t) => t.id !== tableId),
          transforms: prev.transforms.filter((tr) => !removedSources.has(tr.id)),
          analyses: prev.analyses.filter((a) => !removedAnalysisIds.has(a.id)),
          plots: prev.plots
            .filter((p) => !removedPlotIds.has(p.id))
            .map((p) => ({
              ...p,
              analysisIds: p.analysisIds.filter((aid) => !removedAnalysisIds.has(aid)),
            })),
          layouts: prev.layouts.map((l) => ({
            ...l,
            panels: l.panels.filter((panel) => !removedPlotIds.has(panel.plotId)),
          })),
        }),
        {
          action: 'delete_table',
          targetId: tableId,
          summary:
            linkedCount > 0
              ? `Deleted table "${target.name}" (+${linkedCount} linked item${linkedCount === 1 ? '' : 's'})`
              : `Deleted table "${target.name}"`,
        },
      );

      if (
        (section === 'tables' && activeId === tableId) ||
        (section === 'transforms' && removedSources.has(activeId)) ||
        (section === 'analyses' && removedAnalysisIds.has(activeId)) ||
        (section === 'graphs' && removedPlotIds.has(activeId))
      ) {
        const nextTable = ws.tables.find((t) => t.id !== tableId);
        if (nextTable) {
          setSelection('tables', nextTable.id);
        } else {
          setSection('tables');
          setActiveId('');
        }
      }
      notify(
        linkedCount > 0
          ? `Deleted "${target.name}" (+${linkedCount} linked) — ⌘Z to undo`
          : `Deleted "${target.name}" — ⌘Z to undo`,
      );
    },
    [section, activeId, commitWorkspace, setSelection, notify],
  );

  const toggleCellExclusion = useCallback(
    (
      tableId: string,
      cellRef: CellRef,
      reason: string,
      source: CellExclusion['source'] = 'manual',
      ruleDetail?: string,
    ) => {
      const now = new Date().toISOString();
      setLastReactiveEditAt((n) => n + 1);
      commitWorkspace(
        (prev) => ({
          ...prev,
          tables: prev.tables.map((t) => {
            if (t.id !== tableId) return t;
            const existingIdx = t.exclusions.findIndex(
              (ex) =>
                ex.cellRef.columnId === cellRef.columnId &&
                ex.cellRef.subcolumnIndex === cellRef.subcolumnIndex &&
                ex.cellRef.rowIndex === cellRef.rowIndex,
            );
            if (existingIdx >= 0) {
              const nextEx = t.exclusions.map((ex, i) =>
                i === existingIdx
                  ? {
                      ...ex,
                      active: !ex.active,
                      reason: reason || ex.reason,
                      timestamp: now,
                    }
                  : ex,
              );
              return { ...t, exclusions: nextEx };
            }
            const created: CellExclusion = {
              id: `ex-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
              cellRef,
              active: true,
              source,
              ruleDetail,
              reason: reason || 'Excluded by researcher',
              timestamp: now,
            };
            return { ...t, exclusions: [...t.exclusions, created] };
          }),
        }),
        {
          action: 'toggle_exclusion',
          targetId: tableId,
          summary: `Toggled non-destructive exclusion (${cellRef.columnId}[${cellRef.subcolumnIndex},${cellRef.rowIndex}]): ${reason}`,
        },
        [tableId],
      );
    },
    [commitWorkspace],
  );

  const addTransform = useCallback(
    (sourceId: string, firstStep?: NewTransformStep, name?: string) => {
      const id = `tr-${Date.now().toString(36)}`;
      const stepId = `step-${Date.now().toString(36)}`;
      const step = (firstStep
        ? { ...firstStep, id: stepId }
        : { id: stepId, kind: 'normalize_0_100', zeroDef: 'smallest_in_series', hundredDef: 'largest_in_series', outputScale: 'percent' }) as TransformStep;
      const node: TransformNode = {
        id,
        name: name ?? `Transform ${workspace.transforms.length + 1}`,
        sourceId,
        enabled: true,
        steps: [step],
      };
      commitWorkspace(
        (prev) => ({ ...prev, transforms: [...prev.transforms, node] }),
        { action: 'create_transform', targetId: id, summary: `Created transform pipeline "${node.name}"` },
        [id],
      );
      setSelection('transforms', id);
      notify(`Created transform "${node.name}"`);
    },
    [workspace.transforms.length, commitWorkspace, setSelection, notify],
  );

  const updateTransform = useCallback(
    (transformId: string, updater: (t: TransformNode) => TransformNode) => {
      commitWorkspace(
        (prev) => ({
          ...prev,
          transforms: prev.transforms.map((t) => (t.id === transformId ? updater(t) : t)),
        }),
        { action: 'edit_transform', targetId: transformId, summary: `Updated transform ${transformId}` },
        [transformId],
      );
    },
    [commitWorkspace],
  );

  const deleteTransform = useCallback(
    (transformId: string) => {
      const ws = workspaceRef.current;
      const target = ws.transforms.find((t) => t.id === transformId);
      if (!target) return;
      const removedIds = new Set<string>([transformId]);
      let grew = true;
      while (grew) {
        grew = false;
        for (const tr of ws.transforms) {
          if (removedIds.has(tr.sourceId) && !removedIds.has(tr.id)) {
            removedIds.add(tr.id);
            grew = true;
          }
        }
      }
      const removedAnalysisIds = new Set(
        ws.analyses.filter((a) => removedIds.has(a.sourceId)).map((a) => a.id),
      );
      const removedPlotIds = new Set(
        ws.plots.filter((p) => removedIds.has(p.sourceId)).map((p) => p.id),
      );

      commitWorkspace(
        (prev) => ({
          ...prev,
          transforms: prev.transforms.filter((tr) => !removedIds.has(tr.id)),
          analyses: prev.analyses.filter((a) => !removedAnalysisIds.has(a.id)),
          plots: prev.plots
            .filter((p) => !removedPlotIds.has(p.id))
            .map((p) => ({
              ...p,
              analysisIds: p.analysisIds.filter((aid) => !removedAnalysisIds.has(aid)),
            })),
          layouts: prev.layouts.map((l) => ({
            ...l,
            panels: l.panels.filter((panel) => !removedPlotIds.has(panel.plotId)),
          })),
        }),
        {
          action: 'delete_transform',
          targetId: transformId,
          summary: `Deleted transform "${target.name}"`,
        },
      );
      if (section === 'transforms' && removedIds.has(activeId)) {
        const nextTr = ws.transforms.find((tr) => !removedIds.has(tr.id));
        if (nextTr) setSelection('transforms', nextTr.id);
        else if (ws.tables[0]) setSelection('tables', ws.tables[0].id);
        else setActiveId('');
      }
      notify(`Deleted transform "${target.name}" — ⌘Z to undo`);
    },
    [section, activeId, commitWorkspace, setSelection, notify],
  );

  const addAnalysis = useCallback(
    (sourceId: string, name: string, spec: AnalysisSpec): AnalysisNode => {
      const node: AnalysisNode = {
        id: `an-${Date.now().toString(36)}`,
        name,
        sourceId,
        spec,
        enabled: true,
      };
      // A graph that keeps its own analyses (a duplicate, or the graph it was copied from) draws
      // this one only when it was started from that graph.
      const from = graphInContext(workspaceRef.current, {
        section,
        activeId,
        panelContext,
        selectedPanelId: selectedElement?.kind === 'panel' ? selectedElement.id : undefined,
      });
      const ownGraphId = from?.ownAnalyses && from.sourceId === sourceId ? from.id : undefined;
      commitWorkspace(
        // Identify Outliers' Output options (auto-exclude, cleaned-data table) apply in the same commit.
        (prev) =>
          applyOutlierOutputs(
            {
              ...prev,
              analyses: [...prev.analyses, node],
              plots: ownGraphId
                ? prev.plots.map((p) => (p.id === ownGraphId ? { ...p, analysisIds: [...p.analysisIds, node.id] } : p))
                : prev.plots,
            },
            undefined,
            node,
          ),
        { action: 'create_analysis', targetId: node.id, summary: `Added analysis "${name}" (${spec.kind})` },
        outlierOutputsMayChange(undefined, node) ? undefined : [node.id],
      );
      setSelection('analyses', node.id);
      notify(`Ran "${name}"`);
      return node;
    },
    [commitWorkspace, setSelection, notify, section, activeId, panelContext, selectedElement],
  );

  const updateAnalysis = useCallback(
    (analysisId: string, updater: (a: AnalysisNode) => AnalysisNode, summary?: string) => {
      const ws = workspaceRef.current;
      const current = ws.analyses.find((a) => a.id === analysisId);
      const proposed = current ? updater(current) : undefined;
      const sideEffects = current && proposed ? outlierOutputsMayChange(current, proposed) : false;
      commitWorkspace(
        (prev) => {
          const before = prev.analyses.find((a) => a.id === analysisId);
          const after = before ? updater(before) : undefined;
          let next = { ...prev, analyses: prev.analyses.map((a) => (a.id === analysisId && after ? after : a)) };
          // Pointed at other data: in the same step, the graphs of the earlier data let go of it,
          // or they would go on drawing its curve, now fitted to another table, over their points.
          if (before && after && before.sourceId !== after.sourceId) next = unlinkAnalysesOfOtherData(next).workspace;
          return applyOutlierOutputs(next, before, after);
        },
        summary ? { action: 'edit_analysis', targetId: analysisId, summary } : undefined,
        sideEffects ? undefined : [analysisId],
        summary ? undefined : { coalesceKey: `analysis:${analysisId}` },
      );
      if (current && proposed && current.sourceId !== proposed.sourceId) {
        const left = unlinkAnalysesOfOtherData({
          plots: ws.plots,
          analyses: ws.analyses.map((a) => (a.id === analysisId ? proposed : a)),
        }).unlinked.filter((u) => u.analysisId === analysisId);
        if (left.length > 0) {
          const names = left.map((u) => `"${ws.plots.find((p) => p.id === u.plotId)?.name ?? u.plotId}"`);
          notify(
            `"${proposed.name}" reads other data now, so it was taken off ${names.length === 1 ? `graph ${names[0]}` : `${names.length} graphs of the earlier data`}`,
          );
        }
      }
    },
    [commitWorkspace, notify],
  );

  const updateAnalysisSpec = useCallback(
    (analysisId: string, updater: (spec: AnalysisSpec) => AnalysisSpec, summary?: string) => {
      updateAnalysis(
        analysisId,
        (a) => ({ ...a, spec: updater(a.spec) }),
        summary,
      );
    },
    [updateAnalysis],
  );

  const deleteAnalysis = useCallback(
    (analysisId: string) => {
      const ws = workspaceRef.current;
      const target = ws.analyses.find((a) => a.id === analysisId);
      if (!target) return;
      commitWorkspace(
        (prev) => ({
          ...prev,
          analyses: prev.analyses.filter((a) => a.id !== analysisId),
          plots: prev.plots.map((p) => ({
            ...p,
            analysisIds: p.analysisIds.filter((aid) => aid !== analysisId),
            brackets: p.brackets.map((b) =>
              b.sourceAnalysisId === analysisId ? { ...b, sourceAnalysisId: undefined } : b,
            ),
            annotations: p.annotations.map((ann) =>
              ann.sourceAnalysisId === analysisId ? { ...ann, sourceAnalysisId: undefined } : ann,
            ),
          })),
        }),
        {
          action: 'delete_analysis',
          targetId: analysisId,
          summary: `Deleted analysis "${target.name}"`,
        },
      );
      if (section === 'analyses' && activeId === analysisId) {
        const nextAn = ws.analyses.find((a) => a.id !== analysisId);
        if (nextAn) setSelection('analyses', nextAn.id);
        else if (ws.tables[0]) setSelection('tables', ws.tables[0].id);
        else setActiveId('');
      }
      notify(`Deleted analysis "${target.name}" — ⌘Z to undo`);
    },
    [section, activeId, commitWorkspace, setSelection, notify],
  );

  const addPlot = useCallback(
    (sourceId: string, options: { analysisId?: string; name?: string; graphType?: TableGraphType } = {}): PlotSpec => {
      const tbl = resolvedTables[sourceId] ?? workspace.tables.find((t) => t.id === sourceId);
      const base = tbl
        ? createStarterPlotForTable(tbl, workspace.plots.length)
        : createDefaultPlotSpec({
            id: `plot-${Date.now().toString(36)}`,
            name: `Graph ${workspace.plots.length + 1}`,
            sourceId,
            kind: 'column',
            representation: 'points_mean_sd',
          });
      const starter: PlotSpec = {
        ...base,
        id: `plot-${Date.now().toString(36)}`,
        name: options.name ?? base.name,
        analysisIds: options.analysisId ? [options.analysisId] : base.analysisIds,
      };
      const plot = options.graphType && options.graphType !== 'graph' ? withGraphType(starter, tbl, options.graphType) : starter;
      commitWorkspace(
        (prev) => ({ ...prev, plots: [...prev.plots, plot] }),
        { action: 'create_plot', targetId: plot.id, summary: `Created graph "${plot.name}"` },
      );
      setSelection('graphs', plot.id);
      notify(`Created graph "${plot.name}"`);
      return plot;
    },
    [resolvedTables, workspace.tables, workspace.plots.length, commitWorkspace, setSelection, notify],
  );

  const updatePlot = useCallback(
    (plotId: string, updater: (p: PlotSpec) => PlotSpec, summary?: string) => {
      commitWorkspace(
        (prev) => ({
          ...prev,
          plots: prev.plots.map((p) => (p.id === plotId ? updater(p) : p)),
        }),
        summary ? { action: 'edit_plot', targetId: plotId, summary } : undefined,
        undefined,
        summary ? undefined : { coalesceKey: `plot:${plotId}` },
      );
    },
    [commitWorkspace],
  );

  const deletePlot = useCallback(
    (plotId: string) => {
      const ws = workspaceRef.current;
      const target = ws.plots.find((p) => p.id === plotId);
      if (!target) return;
      commitWorkspace(
        (prev) => ({
          ...prev,
          plots: prev.plots.filter((p) => p.id !== plotId),
          layouts: prev.layouts.map((l) => ({
            ...l,
            panels: l.panels.filter((panel) => panel.plotId !== plotId),
          })),
          // Flow cytometry events have no list of their own: they go with their last graph (Undo brings both back).
          ...(target.kind === 'cytometry' && prev.cytometrySets
            ? {
                cytometrySets: prev.cytometrySets.filter(
                  (c) => c.id !== target.sourceId || prev.plots.some((p) => p.id !== plotId && p.kind === 'cytometry' && p.sourceId === c.id),
                ),
              }
            : {}),
        }),
        {
          action: 'delete_plot',
          targetId: plotId,
          summary: `Deleted graph "${target.name}"`,
        },
      );
      if (section === 'graphs' && activeId === plotId) {
        const nextPlot = ws.plots.find((p) => p.id !== plotId);
        if (nextPlot) setSelection('graphs', nextPlot.id);
        else if (ws.tables[0]) setSelection('tables', ws.tables[0].id);
        else setActiveId('');
      }
      notify(`Deleted graph "${target.name}" — ⌘Z to undo`);
    },
    [section, activeId, commitWorkspace, setSelection, notify],
  );

  const addLayout = useCallback(
    (name?: string): LayoutSpec => {
      const id = `layout-${Date.now().toString(36)}`;
      const layout = createDefaultLayoutSpec({
        id,
        name: name ?? `Figure ${workspace.layouts.length + 1}`,
        journalPreset: 'double',
        widthMm: 174,
        heightMm: 120,
      });
      // Auto-populate up to 2 existing plots side by side
      const plots = workspace.plots.slice(0, 2);
      plots.forEach((pl, idx) => {
        layout.panels.push({
          id: `panel-${idx + 1}`,
          plotId: pl.id,
          xMm: 4 + idx * 89,
          yMm: 5,
          widthMm: 86,
          heightMm: 65,
        });
      });
      commitWorkspace(
        (prev) => ({ ...prev, layouts: [...prev.layouts, layout] }),
        { action: 'create_layout', targetId: id, summary: `Created multi-panel layout "${layout.name}"` },
      );
      setSelection('layouts', id);
      notify(`Created "${layout.name}"`);
      return layout;
    },
    [workspace.layouts.length, workspace.plots, commitWorkspace, setSelection, notify],
  );

  const updateLayout = useCallback(
    (layoutId: string, updater: (l: LayoutSpec) => LayoutSpec, summary?: string) => {
      commitWorkspace(
        (prev) => ({
          ...prev,
          layouts: prev.layouts.map((l) => (l.id === layoutId ? updater(l) : l)),
        }),
        summary ? { action: 'edit_layout', targetId: layoutId, summary } : undefined,
        undefined,
        summary ? undefined : { coalesceKey: `layout:${layoutId}` },
      );
    },
    [commitWorkspace],
  );

  const deleteLayout = useCallback(
    (layoutId: string) => {
      const ws = workspaceRef.current;
      const target = ws.layouts.find((l) => l.id === layoutId);
      if (!target) return;
      commitWorkspace(
        (prev) => ({
          ...prev,
          layouts: prev.layouts.filter((l) => l.id !== layoutId),
        }),
        {
          action: 'delete_layout',
          targetId: layoutId,
          summary: `Deleted layout "${target.name}"`,
        },
      );
      if (section === 'layouts' && activeId === layoutId) {
        const nextLay = ws.layouts.find((l) => l.id !== layoutId);
        if (nextLay) setSelection('layouts', nextLay.id);
        else if (ws.plots[0]) setSelection('graphs', ws.plots[0].id);
        else if (ws.tables[0]) setSelection('tables', ws.tables[0].id);
        else setActiveId('');
      }
      notify(`Deleted layout "${target.name}" — ⌘Z to undo`);
    },
    [section, activeId, commitWorkspace, setSelection, notify],
  );

  // --------------------------------------------------------------------------
  // Project → Figures → Panels
  // --------------------------------------------------------------------------

  const newProject = useCallback(
    (spec: NewProjectSpec = {}) => {
      const stamp = Date.now().toString(36);
      const projectName = spec.projectName?.trim() || UNTITLED_PROJECT;
      const ws = buildEmptyProject(projectName, stamp, spec.figureWidth);
      const layout = ws.layouts[0];
      if (!spec.kind) {
        // An empty project: its one figure is on screen, ready for the first panel.
        replaceWorkspace(ws, `New project "${projectName}"`, { focusSection: 'layouts', focusId: layout.id });
        setSavedWorkspace(ws);
        return;
      }
      const tbl = createBlankTable(spec.kind, spec.tableName?.trim() || 'Data 1', spec.tableOptions);
      const plot: PlotSpec = { ...createStarterPlotForTable(tbl, 0), name: tbl.name };
      const placed = placeNextPanel(layout);
      const panel: LayoutPanel = { id: `panel-${stamp}`, plotId: plot.id, ...placed.rect };
      const next: SigCurveWorkspace = {
        ...ws,
        tables: [tbl],
        plots: [plot],
        layouts: [{ ...layout, heightMm: placed.heightMm, panels: [panel] }],
      };
      replaceWorkspace(next, `New project "${projectName}"`, { focusSection: 'tables', focusId: tbl.id });
      setSavedWorkspace(next);
      setPanelContext({ layoutId: layout.id, panelId: panel.id });
    },
    [replaceWorkspace],
  );

  const closeProject = useCallback(() => {
    const ws = buildEmptyProject();
    const closed = projectDisplayName(projectFileName, workspaceRef.current);
    replaceWorkspace(ws, `Closed "${closed}"`, { focusSection: 'layouts', focusId: ws.layouts[0].id });
    setSavedWorkspace(ws);
  }, [replaceWorkspace, projectFileName]);

  const addFigure = useCallback(
    (name?: string): LayoutSpec => {
      const id = `layout-${Date.now().toString(36)}`;
      const layout = createDefaultLayoutSpec({
        id,
        name: name?.trim() || `Figure ${workspaceRef.current.layouts.length + 1}`,
        journalPreset: 'double',
        widthMm: 174,
        heightMm: 72,
      });
      commitWorkspace(
        (prev) => ({ ...prev, layouts: [...prev.layouts, layout] }),
        { action: 'create_layout', targetId: id, summary: `Created figure "${layout.name}"` },
      );
      setSelection('layouts', id);
      notify(`Created "${layout.name}"`);
      return layout;
    },
    [commitWorkspace, setSelection, notify],
  );

  const addPanel = useCallback(
    (layoutId: string | null, spec: NewPanelSpec) => {
      const ws = workspaceRef.current;
      const stamp = Date.now().toString(36);
      const existing = layoutId ? ws.layouts.find((l) => l.id === layoutId) : undefined;
      const layout =
        existing ??
        createDefaultLayoutSpec({
          id: `layout-${stamp}`,
          name: `Figure ${ws.layouts.length + 1}`,
          journalPreset: 'double',
          widthMm: 174,
          heightMm: 72,
        });
      const tbl = createBlankTable(
        spec.kind,
        spec.tableName?.trim() || `Data ${ws.tables.length + 1}`,
        spec.tableOptions,
      );
      const plot: PlotSpec = { ...createStarterPlotForTable(tbl, ws.plots.length), name: tbl.name };
      const placed = placeNextPanel(layout);
      const panel: LayoutPanel = { id: `panel-${stamp}`, plotId: plot.id, ...placed.rect };
      const letter = letterWhenAdded(layout, panel);
      commitWorkspace(
        (prev) => ({
          ...prev,
          tables: [...prev.tables, tbl],
          plots: [...prev.plots, plot],
          layouts: existing
            ? prev.layouts.map((l) =>
                l.id === layout.id
                  ? addPanelToLayout(l, panel).layout
                  : l,
              )
            : [...prev.layouts, { ...layout, heightMm: placed.heightMm, panels: [panel] }],
        }),
        {
          action: 'create_panel',
          targetId: panel.id,
          summary: `Added panel ${letter} (${spec.kind} data "${tbl.name}") to "${layout.name}"`,
        },
        [tbl.id],
      );
      setPanelContext({ layoutId: layout.id, panelId: panel.id });
      setSelection('tables', tbl.id);
      notify(`Added panel ${letter} to "${layout.name}"`);
    },
    [commitWorkspace, setSelection, notify],
  );

  const addPlotToFigure = useCallback(
    (layoutId: string, plotId: string) => {
      const ws = workspaceRef.current;
      const layout = ws.layouts.find((l) => l.id === layoutId);
      const plot = ws.plots.find((p) => p.id === plotId);
      if (!layout || !plot) return;
      const placed = placeNextPanel(layout);
      const panel: LayoutPanel = {
        id: `panel-${Date.now().toString(36)}`,
        plotId,
        ...placed.rect,
      };
      const letter = letterWhenAdded(layout, panel);
      commitWorkspace(
        (prev) => ({
          ...prev,
          layouts: prev.layouts.map((l) =>
            l.id === layoutId
              ? addPanelToLayout(l, panel).layout
              : l,
          ),
        }),
        {
          action: 'edit_layout',
          targetId: layoutId,
          summary: `Placed graph "${plot.name}" as panel ${letter} of "${layout.name}"`,
        },
      );
      setPanelContext({ layoutId, panelId: panel.id });
      notify(`Placed "${plot.name}" as panel ${letter} of "${layout.name}"`);
    },
    [commitWorkspace, notify],
  );

  const showAnalysisInFigure = useCallback(
    (analysisId: string) => {
      const ws = workspaceRef.current;
      const analysis = ws.analyses.find((a) => a.id === analysisId);
      if (!analysis) return;
      const placedIn = (plotId: string) => {
        for (const l of ws.layouts) {
          const idx = l.panels.findIndex((p) => p.plotId === plotId);
          if (idx >= 0) return { layout: l, panel: l.panels[idx]!, letter: panelDisplayLabel(l, l.panels[idx]!, idx) };
        }
        return undefined;
      };
      const candidates = ws.plots.filter((p) => p.sourceId === analysis.sourceId);
      // The graph of the panel being worked on, then any graph of this data already in a figure, then any.
      const ctxPlotId = panelContext
        ? ws.layouts.find((l) => l.id === panelContext.layoutId)?.panels.find((p) => p.id === panelContext.panelId)?.plotId
        : undefined;
      const target =
        candidates.find((p) => p.id === ctxPlotId) ?? candidates.find((p) => placedIn(p.id)) ?? candidates[0];

      if (target) {
        const ids = linkAnalysisToPlot(target, ws.analyses, analysisId);
        const alreadyShown = plotAnalysisIds(target, ws.analyses).includes(analysisId);
        const where = placedIn(target.id);
        const layout = where ? undefined : (ws.layouts.find((l) => l.id === panelContext?.layoutId) ?? ws.layouts[0]);
        const placed = layout ? placeNextPanel(layout) : undefined;
        const newPanel: LayoutPanel | undefined =
          layout && placed ? { id: `panel-${Date.now().toString(36)}`, plotId: target.id, ...placed.rect } : undefined;
        if (!alreadyShown || newPanel) {
          commitWorkspace(
            (prev) => ({
              ...prev,
              plots: prev.plots.map((p) => (p.id === target.id ? { ...p, analysisIds: ids } : p)),
              layouts:
                layout && placed && newPanel
                  ? prev.layouts.map((l) =>
                      l.id === layout.id
                        ? addPanelToLayout(l, newPanel).layout
                        : l,
                    )
                  : prev.layouts,
            }),
            {
              action: 'edit_plot',
              targetId: target.id,
              summary: `Showed "${analysis.name}" on graph "${target.name}"`,
            },
          );
        }
        setSelection('graphs', target.id);
        if (where) {
          setPanelContext({ layoutId: where.layout.id, panelId: where.panel.id });
          notify(`"${analysis.name}" is drawn on panel ${where.letter} of "${where.layout.name}"`);
        } else if (layout && newPanel) {
          setPanelContext({ layoutId: layout.id, panelId: newPanel.id });
          notify(`Placed "${target.name}" as panel ${letterWhenAdded(layout, newPanel)} of "${layout.name}"`);
        } else {
          notify(`"${analysis.name}" is drawn on graph "${target.name}"`);
        }
        return;
      }

      // No graph of this data yet: make one, linked to the analysis, and place it in the figure.
      const tbl = resolvedTables[analysis.sourceId] ?? ws.tables.find((t) => t.id === analysis.sourceId);
      if (!tbl) return;
      const base = createStarterPlotForTable(tbl, ws.plots.length);
      const plot: PlotSpec = { ...base, id: `plot-${Date.now().toString(36)}`, analysisIds: [analysisId] };
      const layout = ws.layouts.find((l) => l.id === panelContext?.layoutId) ?? ws.layouts[0];
      const placed = layout ? placeNextPanel(layout) : undefined;
      const panel: LayoutPanel | undefined =
        layout && placed ? { id: `panel-${Date.now().toString(36)}`, plotId: plot.id, ...placed.rect } : undefined;
      commitWorkspace(
        (prev) => ({
          ...prev,
          plots: [...prev.plots, plot],
          layouts:
            layout && placed && panel
              ? prev.layouts.map((l) =>
                  l.id === layout.id
                    ? addPanelToLayout(l, panel).layout
                    : l,
                )
              : prev.layouts,
        }),
        { action: 'create_plot', targetId: plot.id, summary: `Created graph "${plot.name}" for "${analysis.name}"` },
      );
      setSelection('graphs', plot.id);
      if (layout && panel) {
        setPanelContext({ layoutId: layout.id, panelId: panel.id });
        notify(`Placed "${plot.name}" as panel ${letterWhenAdded(layout, panel)} of "${layout.name}"`);
      } else {
        notify(`Created graph "${plot.name}"`);
      }
    },
    [commitWorkspace, notify, panelContext, resolvedTables, setSelection],
  );

  const removePanel = useCallback(
    (layoutId: string, panelId: string) => {
      const layout = workspaceRef.current.layouts.find((l) => l.id === layoutId);
      if (!layout) return;
      commitWorkspace(
        (prev) => ({
          ...prev,
          layouts: prev.layouts.map((l) =>
            l.id === layoutId ? { ...l, panels: l.panels.filter((p) => p.id !== panelId) } : l,
          ),
        }),
        {
          action: 'edit_layout',
          targetId: layoutId,
          summary: `Removed a panel from "${layout.name}" (data and graph kept)`,
        },
      );
      setPanelContext((cur) => (cur?.panelId === panelId ? null : cur));
      notify(`Removed panel from "${layout.name}" — its data and graph stay in the project`);
    },
    [commitWorkspace, notify],
  );

  const placePanel = useCallback(
    (layoutId: string, panelId: string, to: number) => {
      const layout = workspaceRef.current.layouts.find((l) => l.id === layoutId);
      if (!layout) return;
      const next = placePanelInOrder(layout, panelId, to);
      if (next === layout) return;
      commitWorkspace(
        (prev) => ({ ...prev, layouts: prev.layouts.map((l) => (l.id === layoutId ? placePanelInOrder(l, panelId, to) : l)) }),
        { action: 'edit_layout', targetId: layoutId, summary: `Reordered panels in "${layout.name}"` },
      );
      // Say what the panel is called now; in a figure arranged by hand nothing moved on the page.
      const letter = panelLetterIn(next, panelId);
      if (letter) notify(layout.template ? `Moved to the cell of panel ${letter}` : `Now panel ${letter}: the letters follow the order of this list`);
    },
    [commitWorkspace, notify],
  );

  const movePanel = useCallback(
    (layoutId: string, panelId: string, delta: -1 | 1) => {
      const layout = workspaceRef.current.layouts.find((l) => l.id === layoutId);
      if (!layout) return;
      const at = panelsInLetterOrder(layout).findIndex((p) => p.id === panelId);
      if (at >= 0) placePanel(layoutId, panelId, at + delta);
    },
    [placePanel],
  );

  const letterPanelsByPlace = useCallback(
    (layoutId: string) => {
      const layout = workspaceRef.current.layouts.find((l) => l.id === layoutId);
      if (!layout) return;
      if (layout.template) {
        notify('A layout grid letters its cells in order');
        return;
      }
      if (orderPanelsByPlace(layout) === layout) {
        notify(`The panels of "${layout.name}" are already lettered by their place on the page`);
        return;
      }
      commitWorkspace(
        (prev) => ({ ...prev, layouts: prev.layouts.map((l) => (l.id === layoutId ? orderPanelsByPlace(l) : l)) }),
        { action: 'edit_layout', targetId: layoutId, summary: `Lettered the panels of "${layout.name}" by their place on the page` },
      );
      notify(`Lettered the panels of "${layout.name}" by their place: rows from the top, left to right`);
    },
    [commitWorkspace, notify],
  );

  const markProjectSaved = useCallback((fileName: string | null, saved: SigCurveWorkspace) => {
    if (fileName) setProjectFileName(fileName);
    setSavedWorkspace(saved);
  }, []);

  const renameEntity = useCallback(
    (targetSection: StudioSection, id: string, newName: string) => {
      const trimmed = newName.trim();
      if (!trimmed) return;
      commitWorkspace(
        (prev) => {
          switch (targetSection) {
            case 'tables':
              return { ...prev, tables: prev.tables.map((t) => (t.id === id ? { ...t, name: trimmed } : t)) };
            case 'transforms':
              return { ...prev, transforms: prev.transforms.map((t) => (t.id === id ? { ...t, name: trimmed } : t)) };
            case 'analyses':
              return { ...prev, analyses: prev.analyses.map((a) => (a.id === id ? { ...a, name: trimmed } : a)) };
            case 'graphs':
              return { ...prev, plots: prev.plots.map((p) => (p.id === id ? { ...p, name: trimmed } : p)) };
            case 'layouts':
              return { ...prev, layouts: prev.layouts.map((l) => (l.id === id ? { ...l, name: trimmed } : l)) };
            case 'traces':
              return {
                ...prev,
                traceSets: prev.traceSets?.map((t) => (t.id === id ? { ...t, name: trimmed } : t)),
                traceMeasurements: prev.traceMeasurements?.map((m) => (m.id === id ? { ...m, name: trimmed } : m)),
              };
          }
        },
        {
          action: 'rename_entity',
          targetId: id,
          summary: `Renamed ${targetSection.slice(0, -1)} to "${trimmed}"`,
        },
        undefined,
        { coalesceKey: `rename:${targetSection}:${id}` },
      );
    },
    [commitWorkspace],
  );

  const duplicatePanel = useCallback(
    (layoutId: string, panelId: string, options: { open?: 'graph' | 'figure' } = {}) => {
      const ws = workspaceRef.current;
      const layout = ws.layouts.find((l) => l.id === layoutId);
      const from = layout?.panels.find((p) => p.id === panelId);
      if (!layout || !from) return;
      const suffix = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 4)}`;
      const src = from.plotId ? ws.plots.find((p) => p.id === from.plotId) : undefined;
      const made = src ? duplicatePlot(src, ws.analyses, { id: `${src.id}-copy-${suffix}`, name: `${src.name} (Copy)` }) : undefined;
      // The copy takes the next free place; a letter typed by hand and "set aside" stay with the original.
      const { label: _label, unplaced: _unplaced, ...rest } = deepCloneJson(from);
      const panel: LayoutPanel = { ...rest, id: `panel-${suffix}`, plotId: made ? made.copy.id : from.plotId };
      // A copied illustration panel gets a drawing of its own, so that each of the two can be changed alone.
      const drawing = panel.content?.kind === 'illustration' ? ws.illustrations?.find((d) => panel.content?.kind === 'illustration' && d.id === panel.content.illustrationId) : undefined;
      const drawingCopyId = `${drawing?.id}-copy-${suffix}`;
      if (drawing && panel.content?.kind === 'illustration') panel.content = { ...panel.content, illustrationId: drawingCopyId };
      const letter = letterWhenAdded(layout, panel);
      const what = src ? `graph "${src.name}"` : `panel ${panelLetterIn(layout, from.id) || ''}`.trim();
      commitWorkspace(
        (prev) => ({
          ...(drawing ? copyIllustration(prev, drawing.id, { id: drawingCopyId }) : prev),
          plots: made && src ? [...prev.plots.map((p) => (p.id === src.id ? made.original : p)), made.copy] : prev.plots,
          layouts: prev.layouts.map((l) => (l.id === layoutId ? addPanelToLayout(l, panel).layout : l)),
        }),
        { action: src ? 'duplicate_plot' : 'edit_layout', targetId: made?.copy.id ?? layoutId, summary: `Duplicated ${what} as panel ${letter} of "${layout.name}"` },
      );
      setPanelContext({ layoutId, panelId: panel.id });
      if (options.open === 'graph' && made) setSelection('graphs', made.copy.id);
      else setSelection('layouts', layoutId);
      notify(
        src
          ? `Duplicated "${src.name}" as panel ${letter} of "${layout.name}": choose the groups it shows under Data Sets`
          : `Duplicated the panel as panel ${letter} of "${layout.name}"`,
      );
    },
    [commitWorkspace, setSelection, notify],
  );

  const duplicateEntity = useCallback(
    (targetSection: StudioSection, id: string) => {
      const ws = workspaceRef.current;
      const suffix = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 4)}`;
      if (targetSection === 'tables') {
        const src = ws.tables.find((t) => t.id === id);
        if (!src) return;
        const copy: DataTable = {
          ...deepCloneJson(src),
          id: `${src.id}-copy-${suffix}`,
          name: `${src.name} (Copy)`,
        };
        commitWorkspace(
          (prev) => ({ ...prev, tables: [...prev.tables, copy] }),
          { action: 'duplicate_table', targetId: copy.id, summary: `Duplicated table "${src.name}"` },
          [copy.id],
        );
        setSelection('tables', copy.id);
        notify(`Duplicated "${src.name}"`);
        return;
      }
      if (targetSection === 'transforms') {
        const src = ws.transforms.find((t) => t.id === id);
        if (!src) return;
        const copy: TransformNode = {
          ...deepCloneJson(src),
          id: `${src.id}-copy-${suffix}`,
          name: `${src.name} (Copy)`,
        };
        commitWorkspace(
          (prev) => ({ ...prev, transforms: [...prev.transforms, copy] }),
          { action: 'duplicate_transform', targetId: copy.id, summary: `Duplicated transform "${src.name}"` },
          [copy.id],
        );
        setSelection('transforms', copy.id);
        notify(`Duplicated "${src.name}"`);
        return;
      }
      if (targetSection === 'analyses') {
        const src = ws.analyses.find((a) => a.id === id);
        if (!src) return;
        const copy: AnalysisNode = {
          ...deepCloneJson(src),
          id: `${src.id}-copy-${suffix}`,
          name: `${src.name} (Copy)`,
        };
        commitWorkspace(
          (prev) => ({ ...prev, analyses: [...prev.analyses, copy] }),
          { action: 'duplicate_analysis', targetId: copy.id, summary: `Duplicated analysis "${src.name}"` },
          [copy.id],
        );
        setSelection('analyses', copy.id);
        notify(`Duplicated "${src.name}"`);
        return;
      }
      if (targetSection === 'graphs') {
        const src = ws.plots.find((p) => p.id === id);
        if (!src) return;
        // A graph in a figure: the copy goes into that figure, as a panel of its own.
        const inFigure = (l: LayoutSpec) => l.panels.some((p) => p.plotId === id);
        const home = ws.layouts.find((l) => l.id === panelContext?.layoutId && inFigure(l)) ?? ws.layouts.find(inFigure);
        const panel = home?.panels.find((p) => p.id === panelContext?.panelId && p.plotId === id) ?? home?.panels.find((p) => p.plotId === id);
        if (home && panel) {
          duplicatePanel(home.id, panel.id, { open: 'graph' });
          return;
        }
        const made = duplicatePlot(src, ws.analyses, { id: `${src.id}-copy-${suffix}`, name: `${src.name} (Copy)` });
        commitWorkspace(
          (prev) => ({ ...prev, plots: [...prev.plots.map((p) => (p.id === src.id ? made.original : p)), made.copy] }),
          { action: 'duplicate_plot', targetId: made.copy.id, summary: `Duplicated graph "${src.name}"` },
        );
        setSelection('graphs', made.copy.id);
        notify(`Duplicated "${src.name}"`);
        return;
      }
      if (targetSection === 'layouts') {
        const src = ws.layouts.find((l) => l.id === id);
        if (!src) return;
        // The copy's panels get ids of their own; its order of letters and its grid name those.
        const ids = new Map(src.panels.map((p, i) => [p.id, `panel-${suffix}-${i + 1}`] as const));
        const base = deepCloneJson(src);
        const copy: LayoutSpec = {
          ...base,
          id: `${src.id}-copy-${suffix}`,
          name: `${src.name} (Copy)`,
          panels: base.panels.map((p) => ({ ...p, id: ids.get(p.id)! })),
          ...(base.letterOrder ? { letterOrder: base.letterOrder.flatMap((old) => ids.get(old) ?? []) } : {}),
          ...(base.template
            ? { template: { ...base.template, cells: base.template.cells.map((c) => ({ ...c, panelId: (c.panelId && ids.get(c.panelId)) || null })) } }
            : {}),
        };
        commitWorkspace(
          (prev) => ({ ...prev, layouts: [...prev.layouts, copy] }),
          { action: 'duplicate_layout', targetId: copy.id, summary: `Duplicated layout "${src.name}"` },
        );
        setSelection('layouts', copy.id);
        notify(`Duplicated "${src.name}"`);
      }
    },
    [commitWorkspace, setSelection, notify, panelContext, duplicatePanel],
  );

  const applyGuardrailFix = useCallback(
    (diag: GuardrailDiagnostic) => {
      const outcome = applyGuardrailFixToWorkspace(workspace, resolvedTables, diag);
      if (outcome.workspace !== workspace) {
        setPast((p) => [...p.slice(-(MAX_UNDO_HISTORY - 1)), workspace]);
        setFuture([]);
        setWorkspace(outcome.workspace);
        runEvaluation(outcome.workspace);
        if (outcome.focus) {
          setSection(outcome.focus.section);
          setActiveId(outcome.focus.id);
        }
      }
      notify(outcome.message);
    },
    [workspace, resolvedTables, runEvaluation, notify],
  );

  replaceWorkspaceRef.current = replaceWorkspace;
  openInstrumentImportRef.current = openInstrumentImport;

  /**
   * A project file takes the open project's place. `origin` is the file it lives in (none for
   * a file dropped on the window, whose first Save therefore asks where to write).
   */
  const adoptProjectFile = useCallback(
    (
      parsed: Extract<SafeReadProjectResult, { success: true }>,
      fileName: string,
      origin: ProjectOrigin | null,
      ask: boolean,
    ) => {
      const adopt = () => {
        replaceWorkspace(parsed.data, `Opened "${fileName}"`);
        setProjectOrigin(origin);
        setProjectFileName(fileName);
        setSavedWorkspace(parsed.data);
        if (parsed.missingAssets.length > 0) {
          notify(`Some pictures were missing from the project file: ${parsed.missingAssets.join(', ')}`);
        }
        if (parsed.repairs.length > 0) {
          setStartupNotice(`"${fileName}" opened, but ${describeWorkspaceRepairs(parsed.repairs).replace(/^./, (c) => c.toLowerCase())} The file itself is unchanged.`);
        }
      };
      if (ask) askBeforeReplacing(adopt);
      else adopt();
    },
    [replaceWorkspace, notify],
  );

  const handleDropFiles = useCallback(
    async (files: FileList | File[]) => {
      const list = Array.from(files);
      if (list.length === 0) return;
      const first = list[0];
      if (list.some((f) => isCytometryImportFile(f.name))) {
        requestCytometryImport(list.filter((f) => isCytometryImportFile(f.name)));
        return;
      }
      if (list.some((f) => isTraceImportFile(f.name))) {
        openTraceImport(list);
        return;
      }
      try {
        const bytes = new Uint8Array(await first.arrayBuffer());
        const handoffPayload = tryParseSuiteHandoffJson(bytes);
        if (handoffPayload) {
          receiveSuiteHandoff(handoffPayload, 'file');
          return;
        }
        // A dropped .panelwise package (zip with images/diagrams) opens as the project.
        if (/\.(panelwise|sigcurve|zip)$/i.test(first.name)) {
          const parsed = await safeReadProjectBytesAsync(bytes);
          if (parsed.success) {
            adoptProjectFile(parsed, first.name, null, true);
            return;
          }
          // A .zip may hold something else; the import steps below decide.
          if (!/\.zip$/i.test(first.name)) {
            notify(`Could not open "${first.name}": ${parsed.error.message}`);
            return;
          }
        }
        if (!isExplicitWorkspaceOrPrismFile(first.name)) {
          const detected = detectInstrumentFile(bytes, first.name);
          if (detected && detected.matched && detected.confidence >= 0.7) {
            const imported = importInstrumentToWorkspace(bytes, first.name, detected.instrumentId);
            askBeforeReplacing(() => openInstrumentImport(imported));
            return;
          }
        }
        if (/\.(xlsx|xlsm)$/i.test(first.name)) {
          setExcelImport({ fileName: first.name, workbook: readXlsxWorkbook(bytes) });
          return;
        }
        const preview = previewImportFile(first.name, bytes);
        setPendingImportPreview(preview);
        setActiveModal('import-wizard');
      } catch (err) {
        notify(`Import failed: ${err instanceof Error ? err.message : String(err)}`);
      }
    },
    [notify, openInstrumentImport, receiveSuiteHandoff, adoptProjectFile],
  );

  const openProjectFile = useCallback(
    async (file: File, from?: { origin?: ProjectOrigin | null; ask?: boolean }): Promise<boolean> => {
      const lower = file.name.toLowerCase();
      // Panelwise 1.1.0 could save a project as .zip by mistake: those open too.
      if (/\.(panelwise|sigcurve|zip|json)$/.test(lower)) {
        try {
          // A .panelwise package (zip with images/diagrams) or .panelwise.json text.
          const bytes = new Uint8Array(await file.arrayBuffer());
          if (!tryParseSuiteHandoffJson(bytes)) {
            const parsed = await safeReadProjectBytesAsync(bytes);
            if (parsed.success) {
              adoptProjectFile(parsed, file.name, from?.origin ?? null, from?.ask ?? false);
              return true;
            }
          }
        } catch {
          // fall through to the import wizard, which reports parse errors in detail
        }
      }
      await handleDropFiles([file]);
      return false;
    },
    [adoptProjectFile, handleDropFiles],
  );

  openProjectFileRef.current = openProjectFile;

  // The Import Excel dialog reads the file (in a worker, so the window stays usable), shows that
  // it is reading, and says so when the file cannot be read or has no sheets.
  const openExcelImport = useCallback(async (file: File) => {
    setExcelImport({ fileName: file.name, file });
  }, []);

  const closeExcelImport = useCallback(() => setExcelImport(null), []);

  const importExcelTables = useCallback(
    (input: ImportExcelTablesInput) => {
      if (input.tables.length === 0) return;
      const ws = workspaceRef.current;
      const stamp = Date.now().toString(36);
      const plots: PlotSpec[] = input.tables.map((t, i) => {
        const plot: PlotSpec = { ...createStarterPlotForTable(t, ws.plots.length + i), name: t.name };
        // Doses and concentrations spanning ≥ 3 decades read best on a log axis, as in Prism.
        if (t.kind === 'xy') {
          const xs = t.xValues.filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
          const min = minOfAll(xs);
          if (xs.length > 1 && min > 0 && maxOfAll(xs) / min >= 1000) {
            plot.xAxis = { ...plot.xAxis, scale: 'log10', tickFormat: 'power10' };
          }
        }
        return plot;
      });
      let layout: LayoutSpec | null = null;
      if (input.figureName !== undefined) {
        let next: LayoutSpec = {
          ...createDefaultLayoutSpec({
            id: `layout-${stamp}`,
            name: input.figureName.trim() || `Figure ${ws.layouts.length + 1}`,
            journalPreset: 'double',
            widthMm: 174,
            heightMm: 72,
          }),
          panels: [],
        };
        plots.forEach((plot, i) => {
          const placed = placeNextPanel(next);
          next = {
            ...next,
            heightMm: Math.max(next.heightMm, placed.heightMm),
            panels: [...next.panels, { id: `panel-${stamp}-${i + 1}`, plotId: plot.id, ...placed.rect }],
          };
        });
        layout = next;
      }
      const n = input.tables.length;
      const via = input.recipeName?.trim() ? ` with recipe "${input.recipeName.trim()}"` : '';
      const where = layout ? ` as panels of "${layout.name}"` : '';
      const summary = `Imported ${n} table${n === 1 ? '' : 's'} from ${input.fileName}${via}${where}`;
      commitWorkspace(
        (prev) => ({
          ...prev,
          tables: [...prev.tables, ...input.tables],
          plots: [...prev.plots, ...plots],
          layouts: layout ? [...prev.layouts, layout] : prev.layouts,
        }),
        { action: 'import_excel', targetId: input.tables[0].id, summary },
        input.tables.map((t) => t.id),
      );
      setPanelContext(layout && layout.panels[0] ? { layoutId: layout.id, panelId: layout.panels[0].id } : null);
      setSelection('tables', input.tables[0].id);
      setExcelImport(null);
      notify(summary);
    },
    [commitWorkspace, setSelection, notify],
  );

  const toggleStrictOffline = useCallback(
    async (next: boolean) => {
      if (!isDesktop) return;
      const val = await setDesktopStrictOffline(next);
      setStrictOfflineState(val);
      notify(val ? 'Strict Offline Mode enabled' : 'Strict Offline Mode disabled: Panelwise goes online only where you ask it to (Notion, UniProt, the Protein Data Bank, NIH BioArt Source, Bioicons, SciDraw)');
    },
    [isDesktop, notify],
  );

  const dismissGuardrail = useCallback((id: string) => {
    setDismissedGuardrails((prev) => {
      const next = new Set(prev);
      next.add(id);
      return next;
    });
  }, []);

  const reconnectWs = useCallback(() => {
    wsClientRef.current?.reconnectNow();
  }, []);

  const syncWorkspaceToWs = useCallback(() => {
    if (isDesktop) {
      // Through the desktop app itself: its local connection takes a whole project only from a
      // sender it knows, and the window is not given the token other programs must show.
      void broadcastWsBridge(JSON.stringify(workspaceSyncMessage(workspace))).then(
        () => notify('Synced workspace to localhost :47841'),
        () => notify('WS bridge is not connected'),
      );
      return true;
    }
    const ok = wsClientRef.current?.broadcastWorkspace(workspace) ?? false;
    notify(ok ? 'Synced workspace to localhost :47841' : 'WS bridge is not connected');
    return ok;
  }, [workspace, notify, isDesktop]);

  const activeTable = useMemo(() => {
    if (section === 'tables') return workspace.tables.find((t) => t.id === activeId) ?? workspace.tables[0];
    return undefined;
  }, [section, activeId, workspace.tables]);

  const activeTransform = useMemo(() => {
    if (section === 'transforms') return workspace.transforms.find((t) => t.id === activeId) ?? workspace.transforms[0];
    return undefined;
  }, [section, activeId, workspace.transforms]);

  const activeAnalysis = useMemo(() => {
    if (section === 'analyses') return workspace.analyses.find((a) => a.id === activeId) ?? workspace.analyses[0];
    return undefined;
  }, [section, activeId, workspace.analyses]);

  const activePlot = useMemo(() => {
    if (section === 'graphs') return workspace.plots.find((p) => p.id === activeId) ?? workspace.plots[0];
    return undefined;
  }, [section, activeId, workspace.plots]);

  const activeLayout = useMemo(() => {
    if (section === 'layouts') return workspace.layouts.find((l) => l.id === activeId) ?? workspace.layouts[0];
    return undefined;
  }, [section, activeId, workspace.layouts]);

  const { splitTable, splitPlot } = useMemo(() => {
    if (section === 'tables') {
      const tbl = workspace.tables.find((t) => t.id === activeId) ?? workspace.tables[0];
      const plt = tbl ? findLinkedPlotForTable(workspace, tbl.id) : workspace.plots[0];
      return { splitTable: tbl, splitPlot: plt };
    }
    const plt = workspace.plots.find((p) => p.id === activeId) ?? workspace.plots[0];
    const tbl = plt ? resolveRootTableForSource(workspace, plt.sourceId) : workspace.tables[0];
    return { splitTable: tbl, splitPlot: plt };
  }, [section, activeId, workspace]);

  // Computed only when the Assistant panel or command palette asks, from the results the
  // background evaluation already has. It used to evaluate every analysis again on the main
  // thread after each edit, which froze the app for seconds on large tables.
  const integrityCacheRef = useRef<{
    workspace: SigCurveWorkspace;
    resolvedTables: Record<string, DataTable>;
    snapshot: ComputedWorkspaceSnapshot;
    audit: StudyIntegrityAudit;
  } | null>(null);
  const getIntegrityAudit = useCallback((): StudyIntegrityAudit => {
    const c = integrityCacheRef.current;
    if (c && c.workspace === workspace && c.resolvedTables === resolvedTables && c.snapshot === snapshot) return c.audit;
    const audit = auditStudyIntegrity(workspace, { resolvedTables, snapshot });
    integrityCacheRef.current = { workspace, resolvedTables, snapshot, audit };
    return audit;
  }, [workspace, resolvedTables, snapshot]);

  const handoffMeta = useMemo<WorkspaceHandoffMeta | null>(
    () => getWorkspaceHandoffMeta(workspace),
    [workspace],
  );

  const hoveredFamilyIds = useMemo<ReadonlySet<string>>(
    () => computeLinkedFamilyIds(workspace, hoveredEntityId),
    [workspace, hoveredEntityId],
  );

  // The table and results a graph draws, for the looks of its data sets.
  const plotDataRef = useRef<(p: PlotSpec) => [DataTable | undefined, AnalysisResult[]]>(() => [undefined, []]);
  plotDataRef.current = (p) => [
    resolvedTables[p.sourceId] ?? workspace.tables.find((t) => t.id === p.sourceId),
    plotResults(p, workspace.analyses, snapshot.results),
  ];

  const copyPlotStyle = useCallback(
    (plotId?: string) => {
      const ws = workspaceRef.current;
      const sourcePlot =
        (plotId ? ws.plots.find((p) => p.id === plotId) : undefined) ??
        (section === 'graphs' ? ws.plots.find((p) => p.id === activeId) : undefined) ??
        splitPlot ??
        ws.plots[0];
      if (!sourcePlot) {
        notify('Create or select a graph to copy its style');
        return;
      }
      setCopiedPlotStyle(extractPlotStyle(sourcePlot, ...plotDataRef.current(sourcePlot)));
      notify(`Style Copy: copied style from "${sourcePlot.name}"`);
    },
    [section, activeId, splitPlot, notify],
  );

  const plotStyleOf = useCallback((plotId: string): Partial<PlotSpec> | null => {
    const plot = workspaceRef.current.plots.find((p) => p.id === plotId);
    return plot ? extractPlotStyle(plot, ...plotDataRef.current(plot)) : null;
  }, []);

  const applyCopiedPlotStyle = useCallback(
    (target: string | 'all') => {
      if (!copiedPlotStyle) {
        notify('Copy a graph style first (Style Copy)');
        return;
      }
      const ws = workspaceRef.current;
      if (ws.plots.length === 0) {
        notify('No graphs in workspace to style');
        return;
      }
      if (target === 'all') {
        const count = ws.plots.length;
        commitWorkspace(
          (prev) => ({
            ...prev,
            plots: prev.plots.map((p) => applyPlotStylePatch(p, copiedPlotStyle, ...plotDataRef.current(p))),
          }),
          {
            action: 'style_copy',
            summary: `Style Copy: applied style to all ${count} graph${count === 1 ? '' : 's'}`,
          },
        );
        notify(`Style Copy: applied style to all ${count} graph${count === 1 ? '' : 's'}`);
        return;
      }
      const targetPlot = ws.plots.find((p) => p.id === target);
      if (!targetPlot) {
        notify('Target graph not found');
        return;
      }
      commitWorkspace(
        (prev) => ({
          ...prev,
          plots: prev.plots.map((p) => (p.id === target ? applyPlotStylePatch(p, copiedPlotStyle, ...plotDataRef.current(p)) : p)),
        }),
        {
          action: 'style_copy',
          targetId: target,
          summary: `Style Copy: applied style to "${targetPlot.name}"`,
        },
      );
      notify(`Style Copy: applied style to "${targetPlot.name}"`);
    },
    [copiedPlotStyle, commitWorkspace, notify],
  );

  const cloneFamilyTemplate = useCallback(
    (tableId: string, options: { clearYData?: boolean } = {}): CloneFamilyResult | null => {
      const ws = workspaceRef.current;
      const cloned = cloneFamilyTemplateInWorkspace(ws, tableId, options);
      if (!cloned) {
        notify('Select a data table to clone its family');
        return null;
      }
      const dirtyIds = [
        cloned.result.tableId,
        ...cloned.result.transformIds,
        ...cloned.result.analysisIds,
      ];
      const modeLabel = options.clearYData ? 'empty template (X kept, Y cleared)' : 'family template';
      commitWorkspace(
        () => cloned.workspace,
        {
          action: options.clearYData ? 'clone_empty_template' : 'clone_family_template',
          targetId: cloned.result.tableId,
          summary: `Cloned ${modeLabel} from "${cloned.sourceTableName}" (${cloned.result.analysisIds.length} analyses, ${cloned.result.plotIds.length} graphs)`,
        },
        dirtyIds,
      );
      setSelection('tables', cloned.result.tableId);
      const aCount = cloned.result.analysisIds.length;
      const pCount = cloned.result.plotIds.length;
      notify(
        options.clearYData
          ? `Cloned empty template from "${cloned.sourceTableName}" (X kept, Y cleared · +${aCount} analysis${aCount === 1 ? '' : 'es'}, +${pCount} graph${pCount === 1 ? '' : 's'})`
          : `Cloned "${cloned.sourceTableName}" family (+1 table, +${aCount} analysis${aCount === 1 ? '' : 'es'}, +${pCount} graph${pCount === 1 ? '' : 's'})`,
      );
      return cloned.result;
    },
    [commitWorkspace, setSelection, notify],
  );

  const applyAiPatchText = useCallback(
    (rawText: string): ApplyAiPatchOutcome => {
      const ws = workspaceRef.current;
      const parsed = safeParseAiPatchResponse(rawText);
      if (!parsed.ok) {
        notify(`AI patch rejected: ${parsed.error}`);
        return { ok: false, summary: parsed.error, appliedActions: [], error: parsed.error };
      }
      try {
        const applied = applyAiPatchToWorkspace(ws, parsed.patch);
        const alreadyLoggedProv = applied.workspace.provenance.length > ws.provenance.length;
        commitWorkspace(
          () => applied.workspace,
          alreadyLoggedProv
            ? undefined
            : {
                action: 'apply_ai_patch',
                summary: applied.summary,
              },
        );
        pushAgentFeed('ai_patch', applied.summary);
        notify(applied.summary);
        return {
          ok: true,
          summary: applied.summary,
          appliedActions: applied.appliedActions,
        };
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        notify(`AI patch failed: ${msg}`);
        return { ok: false, summary: msg, appliedActions: [], error: msg };
      }
    },
    [commitWorkspace, pushAgentFeed, notify],
  );

  const runAutoAnalyze = useCallback(
    (tableId?: string) => {
      const ws = workspaceRef.current;
      const targetTable =
        (tableId ? ws.tables.find((t) => t.id === tableId) : undefined) ??
        (section === 'tables'
          ? ws.tables.find((t) => t.id === activeId)
          : undefined) ??
        splitTable ??
        ws.tables[0];
      if (!targetTable) {
        setActiveModal('new-table');
        notify('Create or import a data table first');
        return;
      }
      if (targetTable.kind === 'xy') {
        // Curve fitting needs a model chosen by the user; never assume one.
        openNonlinearFitDialog({ setActiveModal }, { sourceId: targetTable.id });
        notify('Choose the model to fit: Panelwise does not pick one for you');
        return;
      }
      try {
        const plan = autoAnalyzeTable(ws, targetTable.id);
        commitWorkspace((prev) => plan.applyToWorkspace(prev));
        setSelection('graphs', plan.optimalPlotSpec.id);
        notify(`Auto-Analyzed "${targetTable.name}": ${plan.analysisName}`);
      } catch (err) {
        notify(`Auto-Analyze failed: ${err instanceof Error ? err.message : String(err)}`);
      }
    },
    [section, activeId, splitTable, commitWorkspace, setSelection, notify, setActiveModal],
  );

  const critiqueAndFixActivePlot = useCallback(() => {
    const ws = workspaceRef.current;
    const targetPlot =
      (section === 'graphs' ? ws.plots.find((p) => p.id === activeId) : undefined) ??
      splitPlot ??
      ws.plots[0];
    if (!targetPlot) {
      notify('Create a publication plot first to critique');
      return;
    }
    const sourceTbl =
      resolvedTables[targetPlot.sourceId] ??
      ws.tables.find((t) => t.id === targetPlot.sourceId) ??
      ws.tables[0];
    if (!sourceTbl) {
      notify('No data table linked to the active plot');
      return;
    }
    const linked: AnalysisResult[] = plotResults(
      targetPlot,
      workspaceRef.current.analyses,
      snapshotRef.current.results,
    );
    const scene = buildPlotScene(targetPlot, sourceTbl, linked);
    const critique = proposeFigureCritique(targetPlot, scene, linked);
    if (critique.issues.length === 0) {
      openAssistant('reviewer');
      notify(`Figure passed critique (${critique.score}/100 · Grade ${critique.grade})`);
      return;
    }
    updatePlot(
      targetPlot.id,
      (p) => critique.applyCritiqueFixes(p),
      `Applied ${critique.issues.length} figure critique fix(es)`,
    );
    setSelection('graphs', targetPlot.id);
    notify(
      `Fixed ${critique.issues.length} figure issue${critique.issues.length === 1 ? '' : 's'} (was ${critique.score}/100)`,
    );
  }, [section, activeId, splitPlot, resolvedTables, updatePlot, setSelection, openAssistant, notify]);

  const value = useMemo<StudioContextValue>(
    () => ({
      workspace,
      snapshot,
      resolvedTables,
      analysisErrors,
      computing,
      evaluationFailed,
      recalculate,
      computeMs,
      activeFixtureId,
      section,
      activeId,
      setSelection,
      selectedElement,
      setSelectedElement,
      focusInspectorSection,
      focusedInspectorSection,
      inspectorOpenMap,
      toggleInspectorSection,
      theme,
      setTheme,
      fontPreset,
      setFontPreset,
      look,
      setLook,
      cvdPreview,
      setCvdPreview,
      dismissedGuardrails,
      dismissGuardrail,
      activeModal,
      setActiveModal,
      pendingImportPreview,
      setPendingImportPreview,
      openDrawer,
      setOpenDrawer,
      splitView,
      splitRatio,
      setSplitView,
      toggleSplitView,
      setSplitRatio,
      splitTable,
      splitPlot,
      assistantOpen,
      assistantTab,
      openAssistant,
      closeAssistant,
      toggleAssistant,
      agentFeed,
      agentPulseActive,
      lastReactiveEditAt,
      getIntegrityAudit,
      toast,
      startupNotice,
      dismissStartupNotice,
      notify,
      canUndo: past.length > 0,
      canRedo: future.length > 0,
      undoCount: past.length,
      redoCount: future.length,
      undo,
      redo,
      steps,
      isDesktop,
      strictOffline,
      toggleStrictOffline,
      wsStatus,
      wsLogs,
      reconnectWs,
      syncWorkspaceToWs,
      handoffMeta,
      receiveSuiteHandoff,
      loadFixture,
      replaceWorkspace,
      openInstrumentImport,
      renameWorkspace,
      commitWorkspace,
      activeTable,
      activeTransform,
      activeAnalysis,
      activePlot,
      activeLayout,
      createTable,
      updateTable,
      updateTableMetadata,
      renameTableColumn,
      deleteTable,
      toggleCellExclusion,
      addTransform,
      updateTransform,
      deleteTransform,
      addAnalysis,
      updateAnalysis,
      updateAnalysisSpec,
      deleteAnalysis,
      addPlot,
      updatePlot,
      deletePlot,
      addLayout,
      updateLayout,
      deleteLayout,
      renameEntity,
      duplicateEntity,
      duplicatePanel,
      applyGuardrailFix,
      runAutoAnalyze,
      critiqueAndFixActivePlot,
      handleDropFiles,
      copiedPlotStyle,
      copyPlotStyle,
      applyCopiedPlotStyle,
      plotStyleOf,
      setCopiedPlotStyle,
      cloneFamilyTemplate,
      hoveredFamilyIds,
      setHoveredEntity,
      applyAiPatchText,
      panelContext,
      setPanelContext,
      newProject,
      closeProject,
      addFigure,
      addPanel,
      addPlotToFigure,
      showAnalysisInFigure,
      removePanel,
      movePanel,
      placePanel,
      letterPanelsByPlace,
      projectFileName,
      outsideOpens,
      isDirty: workspace !== savedWorkspace,
      markProjectSaved,
      openProjectFile,
      excelImport,
      openExcelImport,
      closeExcelImport,
      importExcelTables,
    }),
    [
      workspace,
      snapshot,
      resolvedTables,
      analysisErrors,
      computing,
      evaluationFailed,
      recalculate,
      computeMs,
      activeFixtureId,
      section,
      activeId,
      setSelection,
      selectedElement,
      focusInspectorSection,
      focusedInspectorSection,
      inspectorOpenMap,
      toggleInspectorSection,
      theme,
      setTheme,
      fontPreset,
      setFontPreset,
      look,
      setLook,
      cvdPreview,
      dismissedGuardrails,
      dismissGuardrail,
      activeModal,
      pendingImportPreview,
      openDrawer,
      splitView,
      splitRatio,
      setSplitView,
      toggleSplitView,
      setSplitRatio,
      splitTable,
      splitPlot,
      assistantOpen,
      assistantTab,
      openAssistant,
      closeAssistant,
      toggleAssistant,
      agentFeed,
      agentPulseActive,
      lastReactiveEditAt,
      getIntegrityAudit,
      toast,
      startupNotice,
      dismissStartupNotice,
      notify,
      past.length,
      future.length,
      undo,
      redo,
      steps,
      isDesktop,
      strictOffline,
      toggleStrictOffline,
      wsStatus,
      wsLogs,
      reconnectWs,
      syncWorkspaceToWs,
      handoffMeta,
      receiveSuiteHandoff,
      loadFixture,
      replaceWorkspace,
      openInstrumentImport,
      renameWorkspace,
      commitWorkspace,
      activeTable,
      activeTransform,
      activeAnalysis,
      activePlot,
      activeLayout,
      createTable,
      updateTable,
      updateTableMetadata,
      renameTableColumn,
      deleteTable,
      toggleCellExclusion,
      addTransform,
      updateTransform,
      deleteTransform,
      addAnalysis,
      updateAnalysis,
      updateAnalysisSpec,
      deleteAnalysis,
      addPlot,
      updatePlot,
      deletePlot,
      addLayout,
      updateLayout,
      deleteLayout,
      renameEntity,
      duplicateEntity,
      duplicatePanel,
      applyGuardrailFix,
      runAutoAnalyze,
      critiqueAndFixActivePlot,
      handleDropFiles,
      copiedPlotStyle,
      copyPlotStyle,
      applyCopiedPlotStyle,
      plotStyleOf,
      setCopiedPlotStyle,
      cloneFamilyTemplate,
      hoveredFamilyIds,
      applyAiPatchText,
      panelContext,
      newProject,
      closeProject,
      addFigure,
      addPanel,
      addPlotToFigure,
      showAnalysisInFigure,
      removePanel,
      movePanel,
      placePanel,
      letterPanelsByPlace,
      projectFileName,
      outsideOpens,
      savedWorkspace,
      markProjectSaved,
      openProjectFile,
      excelImport,
      openExcelImport,
      closeExcelImport,
      importExcelTables,
    ],
  );

  return <StudioContext.Provider value={value}>{children}</StudioContext.Provider>;
}

/**
 * The switch that keeps the program offline, for a piece of the screen that is also shown outside the studio
 * (in a test, in a preview). There it is null: offline, with nothing to switch.
 */
export function useOfflineSwitch(): Pick<StudioContextValue, 'strictOffline' | 'toggleStrictOffline'> | null {
  const ctx = useContext(StudioContext);
  return ctx ? { strictOffline: ctx.strictOffline, toggleStrictOffline: ctx.toggleStrictOffline } : null;
}

export function useStudio(): StudioContextValue {
  const ctx = useContext(StudioContext);
  if (!ctx) throw new Error('useStudio must be used inside StudioProvider');
  return ctx;
}
