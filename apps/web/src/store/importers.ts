/**
 * Unified File Importers & Publication Exporters for Panelwise Web/Desktop Studio.
 *
 * Supports importing:
 * - `.panelwise.json` / `.sigcurve`
 * - GraphPad Prism `.pzfx` (v5–v9 XML, including FlowCyto handoff)
 * - GraphPad Prism `.prism` (v10+ ZIP/JSON/CSV)
 * - Excel `.xlsx` (zero gene-date mangling)
 * - RFC 4180 `.csv` / `.tsv`
 * - Microplate & qPCR raw exports: BioTek Gen5, SoftMax Pro, Tecan Magellan, QuantStudio qPCR
 *
 * And exporting:
 * - Layered SVG, Vector PDF 1.4, PostScript Level 2 EPS, High-DPI PNG (300/600 DPI), Baseline TIFF
 * - Canonical `.panelwise.json`, `.pzfx`, `.prism`, `.xlsx`, `.csv`
 */

import {
  createDefaultPlotSpec,
  createEmptyWorkspace,
  type ColumnTable,
  type DataTable,
  type PlotKind,
  type SceneDocument,
  type SigCurveWorkspace,
  type XYTable,
  maxOfAll,
} from '@sigcurve/stat-core';
import {
  computeLivakDdCt,
  detectInstrumentFormat,
  exportSceneToEps,
  exportSceneToPdf,
  exportSceneToJpeg,
  exportSceneToPng,
  exportSceneToSvg,
  exportSceneToTiff,
  exportWorkspaceToXlsx,
  importPlateOrQpcr,
  importSuiteHandoffToWorkspace,
  importXlsxToWorkspace,
  xlsxImportWarnings,
  parseCsvGrid,
  parseLocaleNumber,
  parseQuantStudioQpcr,
  readPrismArchive,
  readPzfx,
  safeDeserializeWorkspaceWithRepair,
  describeWorkspaceRepairs,
  serializeWorkspace,
  SUITE_HANDOFF_PROTOCOL,
  SuiteHandoffPayloadSchema,
  writePrismArchive,
  writePzfx,
  type LivakDdCtOptions,
  type ParsedQuantStudioQpcr,
  type PlateOverflowWell,
  type SuiteHandoffPayload,
} from '@sigcurve/stat-data';
import { isDesktopRuntime, saveFileWithDesktopDialog } from './desktopBridge';
import {
  PICTURE_FILE_EXT,
  PICTURE_MIME,
  pictureExportPrefs,
  pictureFormatLabel,
  pictureFormatParts,
  pictureSupersample,
  type PictureExportFormat,
} from './pictureExport';

export type DetectedImportKind =
  | 'sigcurve'
  | 'suite_handoff'
  | 'pzfx'
  | 'prism'
  | 'xlsx'
  | 'biotek_gen5'
  | 'softmax_pro'
  | 'tecan_magellan'
  | 'quantstudio_qpcr'
  | 'csv';

export interface DryRunImportPreview {
  fileName: string;
  detectedFormat: DetectedImportKind;
  formatLabel: string;
  workspace?: SigCurveWorkspace;
  handoffPayload?: SuiteHandoffPayload;
  tables: DataTable[];
  warnings: string[];
  overflowWells: PlateOverflowWell[];
  qpcr?: ParsedQuantStudioQpcr;
  rawText?: string;
}

/**
 * Inspect raw bytes or text and return a validated `sigcurve-handoff-v1` payload
 * if the document is a BioSuite live handoff JSON file (`.sigcurve-handoff.json`
 * or any JSON carrying `protocol === 'sigcurve-handoff-v1'`).
 */
export function tryParseSuiteHandoffJson(payload: Uint8Array | string): SuiteHandoffPayload | null {
  // A zip (every project with pictures) is no JSON text: do not read megabytes to find out.
  if (typeof payload !== 'string' && payload[0] === 0x50 && payload[1] === 0x4b) return null;
  const text =
    typeof payload === 'string'
      ? payload
      : new TextDecoder('utf-8', { fatal: false }).decode(payload);
  const trimmed = text.trimStart();
  if (!trimmed.startsWith('{') || !trimmed.includes(SUITE_HANDOFF_PROTOCOL)) {
    return null;
  }
  try {
    const obj = JSON.parse(trimmed) as Record<string, unknown>;
    if (!obj || typeof obj !== 'object' || obj.protocol !== SUITE_HANDOFF_PROTOCOL) {
      return null;
    }
    const checked = SuiteHandoffPayloadSchema.safeParse(obj);
    return checked.success ? checked.data : null;
  } catch {
    return null;
  }
}

function defaultPlotKindForTable(table: DataTable): PlotKind {
  switch (table.kind) {
    case 'xy':
      return 'xy';
    case 'grouped':
      return 'grouped';
    case 'nested':
      return 'superplot';
    case 'survival':
      return 'survival';
    case 'contingency':
      return 'contingency';
    case 'parts_of_whole':
      return 'parts_of_whole';
    case 'multiple_variables':
      return 'column';
    default:
      return 'column';
  }
}

export function createStarterPlotForTable(table: DataTable, index = 0) {
  const kind = defaultPlotKindForTable(table);
  return createDefaultPlotSpec({
    id: `plot-${table.id}-${index + 1}`,
    name: `${table.name} Plot`,
    title: table.name,
    sourceId: table.id,
    kind,
    representation: kind === 'superplot' ? 'superplot' : 'points_mean_sd',
    errorBar: 'sd',
    yTitle:
      'yTitle' in table && table.yTitle
        ? table.yUnits
          ? `${table.yTitle} (${table.yUnits})`
          : table.yTitle
        : undefined,
    xTitle:
      'xTitle' in table && table.xTitle
        ? table.xUnits
          ? `${table.xTitle} (${table.xUnits})`
          : table.xTitle
        : undefined,
  });
}

function csvTextToTable(text: string, fileName: string): DataTable {
  const parsed = parseCsvGrid(text);
  const rows = parsed.rows;
  const baseName = fileName.replace(/\.[^.]+$/, '') || 'Imported CSV';
  const id = `tbl-csv-${Date.now().toString(36)}`;

  if (rows.length === 0) {
    return {
      id,
      name: baseName,
      kind: 'column',
      exclusions: [],
      columns: [{ id: 'col-1', name: 'Group A', values: [] }],
    };
  }

  // Detect header row if first row contains mostly non-numeric text
  const firstRowNums = rows[0].filter((c) => parseLocaleNumber(c, parsed.decimalSeparator) !== null).length;
  const hasHeader = firstRowNums < Math.ceil(rows[0].length / 2);
  const headers = hasHeader
    ? rows[0].map((h, i) => h.trim() || `Col ${i + 1}`)
    : rows[0].map((_, i) => `Col ${i + 1}`);
  const dataRows = hasHeader ? rows.slice(1) : rows;
  const numCols = maxOfAll(rows.map((r) => r.length));

  // Heuristic: if col 0 header looks like X / Dose / Conc / Time, create XYTable
  const firstHeader = (headers[0] ?? '').toLowerCase();
  const looksLikeXy =
    numCols >= 2 &&
    /\b(x|dose|conc|concentration|log|time|day|hour|min|sec|wavelength|cycle)\b/.test(firstHeader);

  if (looksLikeXy) {
    const xValues = dataRows.map((r) => parseLocaleNumber(r[0] ?? '', parsed.decimalSeparator));
    const series = [];
    for (let c = 1; c < numCols; c++) {
      series.push({
        id: `series-${c}`,
        name: headers[c] ?? `Series ${c}`,
        subcolumns: [dataRows.map((r) => parseLocaleNumber(r[c] ?? '', parsed.decimalSeparator))],
      });
    }
    const xy: XYTable = {
      id,
      name: baseName,
      kind: 'xy',
      xTitle: headers[0] ?? 'X',
      xFormat: 'numbers',
      xValues,
      yTitle: 'Response',
      subcolumnFormat: 'replicates',
      subcolumnCount: 1,
      series,
      exclusions: [],
    };
    return xy;
  }

  const colTable: ColumnTable = {
    id,
    name: baseName,
    kind: 'column',
    yTitle: 'Value',
    columns: Array.from({ length: numCols }, (_, c) => ({
      id: `col-${c + 1}`,
      name: headers[c] ?? `Group ${c + 1}`,
      values: dataRows.map((r) => parseLocaleNumber(r[c] ?? '', parsed.decimalSeparator)),
    })),
    exclusions: [],
  };
  return colTable;
}

/**
 * Parse raw file bytes or text into a dry-run preview without mutating workspace state.
 */
export function previewImportFile(
  fileName: string,
  payload: Uint8Array | string,
): DryRunImportPreview {
  const lower = fileName.toLowerCase();
  const isText = typeof payload === 'string';
  const decodeText = () =>
    isText ? payload : new TextDecoder('utf-8', { fatal: false }).decode(payload);
  const toBytes = () => (isText ? new TextEncoder().encode(payload) : payload);

  if (
    lower.endsWith('.sigcurve-handoff.json') ||
    lower.endsWith('.panelwise.json') ||
    lower.endsWith('.panelwise') ||
    lower.endsWith('.sigcurve.json') ||
    lower.endsWith('.sigcurve') ||
    lower.endsWith('.json')
  ) {
    const text = decodeText();
    const trimmed = text.trimStart();
    const isHandoffName = lower.endsWith('.sigcurve-handoff.json');
    if (isHandoffName || (trimmed.startsWith('{') && trimmed.includes(SUITE_HANDOFF_PROTOCOL))) {
      let rawObj: unknown;
      try {
        rawObj = JSON.parse(trimmed);
      } catch (err) {
        if (isHandoffName) {
          throw new Error(
            `Invalid .sigcurve-handoff.json file: ${err instanceof Error ? err.message : String(err)}`,
          );
        }
        rawObj = null;
      }
      if (
        isHandoffName ||
        (rawObj &&
          typeof rawObj === 'object' &&
          (rawObj as Record<string, unknown>).protocol === SUITE_HANDOFF_PROTOCOL)
      ) {
        const checked = SuiteHandoffPayloadSchema.safeParse(rawObj);
        if (checked.success) {
          const imported = importSuiteHandoffToWorkspace(checked.data);
          return {
            fileName,
            detectedFormat: 'suite_handoff',
            formatLabel: `${checked.data.sourceApp} Live Handoff (.sigcurve-handoff.json)`,
            workspace: imported.workspace,
            handoffPayload: checked.data,
            tables: imported.workspace.tables,
            warnings: [],
            overflowWells: [],
            rawText: text,
          };
        }
        throw new Error(`Invalid .sigcurve-handoff.json payload: ${checked.error.message}`);
      }
    }
    const parsed = safeDeserializeWorkspaceWithRepair(text);
    if (parsed.success) {
      return {
        fileName,
        detectedFormat: 'sigcurve',
        formatLabel: 'Panelwise Workspace (.panelwise.json v1.0.0)',
        workspace: parsed.data,
        tables: parsed.data.tables,
        warnings: parsed.repairs.length ? [describeWorkspaceRepairs(parsed.repairs)] : [],
        overflowWells: [],
        rawText: text,
      };
    }
    throw new Error(`Invalid .panelwise.json file: ${parsed.error.message}`);
  }

  if (lower.endsWith('.pzfx') || (isText && payload.trimStart().startsWith('<?xml') && payload.includes('GraphPadPrismFile'))) {
    const text = decodeText();
    const res = readPzfx(text, { workspaceName: fileName.replace(/\.pzfx$/i, '') });
    return {
      fileName,
      detectedFormat: 'pzfx',
      formatLabel: res.createdByProgram
        ? `GraphPad Prism .pzfx (${res.createdByProgram} ${res.createdByVersion ?? ''})`.trim()
        : 'GraphPad Prism XML (.pzfx)',
      workspace: res.workspace,
      tables: res.workspace.tables,
      warnings: res.warnings,
      overflowWells: [],
      rawText: text,
    };
  }

  if (lower.endsWith('.prism')) {
    const res = readPrismArchive(toBytes(), { workspaceName: fileName.replace(/\.prism$/i, '') });
    return {
      fileName,
      detectedFormat: 'prism',
      formatLabel: `GraphPad Prism 10 Archive (.prism ${res.formatVersion ?? ''})`.trim(),
      workspace: res.workspace,
      tables: res.workspace.tables,
      warnings: res.warnings,
      overflowWells: [],
    };
  }

  if (lower.endsWith('.xlsx')) {
    const ws = importXlsxToWorkspace(toBytes(), {
      workspaceName: fileName.replace(/\.xlsx$/i, ''),
    });
    return {
      fileName,
      detectedFormat: 'xlsx',
      formatLabel: 'Excel Workbook (.xlsx, string-safe gene headers)',
      workspace: ws,
      tables: ws.tables,
      warnings: xlsxImportWarnings(ws),
      overflowWells: [],
    };
  }

  const text = decodeText();
  const instrument = detectInstrumentFormat(text);

  if (instrument === 'quantstudio_qpcr') {
    const qpcr = parseQuantStudioQpcr(text);
    const refGene =
      qpcr.targets.find((t) => /^(gapdh|actb|b-actin|18s|rplp0|hprt1?|tbp)$/i.test(t)) ??
      qpcr.targets[0] ??
      '';
    const calibrator =
      qpcr.samples.find((s) => /^(untreated|control|ctrl|wt|vehicle|mock|baseline)$/i.test(s)) ??
      qpcr.samples[0] ??
      '';
    const ddct =
      refGene && calibrator
        ? computeLivakDdCt(qpcr, {
            referenceGene: refGene,
            calibratorSample: calibrator,
            efficiency: 2.0,
            outputMode: 'fold_change',
          })
        : null;
    return {
      fileName,
      detectedFormat: 'quantstudio_qpcr',
      formatLabel: 'Thermo Fisher QuantStudio qPCR (Livak ΔΔCt Ready)',
      tables: ddct ? [...ddct.perTargetTables, ddct.groupedTable] : [],
      warnings: ddct ? ddct.warnings : [],
      overflowWells: [],
      qpcr,
      rawText: text,
    };
  }

  if (instrument === 'biotek_gen5' || instrument === 'softmax_pro' || instrument === 'tecan_magellan') {
    const res = importPlateOrQpcr(text);
    const labels: Record<string, string> = {
      biotek_gen5: 'BioTek Gen5 Microplate Reader',
      softmax_pro: 'Molecular Devices SoftMax Pro',
      tecan_magellan: 'Tecan Magellan / i-control',
    };
    return {
      fileName,
      detectedFormat: instrument,
      formatLabel: labels[instrument] ?? instrument,
      tables: res.tables,
      warnings: res.warnings,
      overflowWells: res.overflowWells,
      rawText: text,
    };
  }

  // Fallback: RFC 4180 CSV / TSV
  const table = csvTextToTable(text, fileName);
  return {
    fileName,
    detectedFormat: 'csv',
    formatLabel: 'Delimited Table (CSV / TSV)',
    tables: [table],
    warnings: [],
    overflowWells: [],
    rawText: text,
  };
}

export function rebuildQpcrPreview(
  preview: DryRunImportPreview,
  options: LivakDdCtOptions,
): DryRunImportPreview {
  if (!preview.qpcr) return preview;
  const ddct = computeLivakDdCt(preview.qpcr, options);
  return {
    ...preview,
    tables: [...ddct.perTargetTables, ddct.groupedTable],
    warnings: ddct.warnings,
  };
}

export function buildWorkspaceFromPreview(preview: DryRunImportPreview): SigCurveWorkspace {
  if (preview.workspace) {
    const ws: SigCurveWorkspace = {
      ...preview.workspace,
      plots:
        preview.workspace.plots.length > 0
          ? preview.workspace.plots
          : preview.workspace.tables.slice(0, 2).map((t, i) => createStarterPlotForTable(t, i)),
    };
    return ws;
  }

  const ws = createEmptyWorkspace({
    id: `ws-import-${Date.now().toString(36)}`,
    name: preview.fileName.replace(/\.[^.]+$/, '') || 'Imported Study',
    description: `Imported from ${preview.fileName} (${preview.formatLabel})`,
  });
  ws.tables = [...preview.tables];
  ws.plots = preview.tables.slice(0, 2).map((t, i) => createStarterPlotForTable(t, i));
  return ws;
}

// ============================================================================
// Browser Download & Publication Export Helpers
// ============================================================================

interface SaveFilePickerWritable {
  write: (data: Blob | Uint8Array | string) => Promise<void>;
  close: () => Promise<void>;
}

interface SaveFilePickerHandle {
  createWritable: () => Promise<SaveFilePickerWritable>;
}

interface SaveFilePickerAcceptType {
  description?: string;
  accept: Record<string, string[]>;
}

interface WindowWithSaveFilePicker extends Window {
  showSaveFilePicker?: (options?: {
    suggestedName?: string;
    types?: SaveFilePickerAcceptType[];
  }) => Promise<SaveFilePickerHandle>;
}

function buildSaveFilePickerTypes(
  filename: string,
  mimeType: string,
): SaveFilePickerAcceptType[] | undefined {
  const baseMime = mimeType.split(';')[0]?.trim() || 'application/octet-stream';
  const extMatch = filename.match(/(\.[a-z0-9]+)$/i);
  if (!extMatch) return undefined;
  const ext = extMatch[1].toLowerCase();
  const descriptions: Record<string, string> = {
    '.svg': 'SVG Vector Image',
    '.pdf': 'Vector PDF Document',
    '.eps': 'PostScript EPS Image',
    '.png': 'PNG Image',
    '.tiff': 'TIFF Image',
    '.tif': 'TIFF Image',
    '.jpg': 'JPEG Image',
    '.json': 'Panelwise / JSON File',
    '.pzfx': 'GraphPad Prism XML (.pzfx)',
    '.prism': 'GraphPad Prism 10 Archive (.prism)',
    '.xlsx': 'Excel Workbook (.xlsx)',
    '.csv': 'CSV Table (.csv)',
    '.tsv': 'TSV Table (.tsv)',
    '.zip': 'ZIP Archive (.zip)',
    '.eln': 'RO-Crate ELN Archive (.eln)',
    '.md': 'Markdown Document (.md)',
    '.tex': 'LaTeX Document (.tex)',
    '.qmd': 'Quarto Document (.qmd)',
    '.ipynb': 'Jupyter Notebook (.ipynb)',
    '.r': 'R Script (.R)',
    '.py': 'Python Script (.py)',
  };
  return [
    {
      description: descriptions[ext] ?? `${ext.slice(1).toUpperCase()} File`,
      accept: { [baseMime]: [ext] },
    },
  ];
}

function triggerAnchorDownload(
  filename: string,
  content: string | Uint8Array,
  mimeType: string,
): void {
  if (typeof document === 'undefined' || typeof URL === 'undefined') return;
  const blobPart: BlobPart =
    typeof content === 'string' ? content : new Uint8Array(content).buffer;
  const blob = new Blob([blobPart], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export function triggerFileDownload(
  filename: string,
  content: string | Uint8Array,
  mimeType: string,
): void {
  if (typeof window === 'undefined') return;

  // 1. Tauri Desktop runtime -> true native OS "Save As..." folder picker (remembers last folder)
  if (isDesktopRuntime()) {
    const bytes = typeof content === 'string' ? new TextEncoder().encode(content) : content;
    void saveFileWithDesktopDialog(filename, bytes, mimeType).catch(() => {
      triggerAnchorDownload(filename, content, mimeType);
    });
    return;
  }

  // 2. Real non-automated browser with File System Access API -> native Save As picker
  const pickerWin = window as WindowWithSaveFilePicker;
  const isAutomated = typeof navigator !== 'undefined' && Boolean(navigator.webdriver);
  if (typeof pickerWin.showSaveFilePicker === 'function' && !isAutomated) {
    const types = buildSaveFilePickerTypes(filename, mimeType);
    const blobPart: BlobPart =
      typeof content === 'string' ? content : new Uint8Array(content).buffer;
    const blob = new Blob([blobPart], { type: mimeType });
    void (async () => {
      try {
        const handle = await pickerWin.showSaveFilePicker!({
          suggestedName: filename,
          types,
        });
        const writable = await handle.createWritable();
        await writable.write(blob);
        await writable.close();
      } catch (err) {
        // User clicked Cancel -> abort silently without dumping into ~/Downloads
        if (err && typeof err === 'object' && 'name' in err && (err as { name?: string }).name === 'AbortError') {
          return;
        }
        // SecurityError or unsupported picker fallback -> standard <a download>
        triggerAnchorDownload(filename, content, mimeType);
      }
    })();
    return;
  }

  // 3. Fallback for Safari, Firefox, and headless Playwright E2E tests
  triggerAnchorDownload(filename, content, mimeType);
}

export function slugFilename(name: string, ext: string): string {
  const base =
    name
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'sigcurve-figure';
  return `${base}.${ext.replace(/^\./, '')}`;
}

/**
 * Formats a graph or figure can be saved in: the vector ones, or a picture (PNG, TIFF or JPEG) at
 * any resolution, named by type and dpi ("png300", "tiff1200", "jpeg450"). TIFFs are
 * LZW-compressed (lossless) RGB; JPEGs are lossy, at the quality last chosen.
 */
export type SceneExportFormat = 'svg' | 'pdf' | 'eps' | PictureExportFormat;

/** "SVG", "PNG (300 dpi)"… */
export function sceneExportLabel(format: SceneExportFormat): string {
  const picture = pictureFormatParts(format);
  return picture ? pictureFormatLabel(picture.type, picture.dpi) : format.toUpperCase();
}

/**
 * Save a scene as a file. Pictures keep exactly the dpi asked for (never lowered to fit);
 * throws if the image would be too large to make, e.g. a very large figure at 1200 dpi.
 */
export function downloadSceneExport(scene: SceneDocument, baseName: string, format: SceneExportFormat): void {
  switch (format) {
    case 'svg': {
      const svg = exportSceneToSvg(scene, { includeGeneratorComment: true });
      triggerFileDownload(slugFilename(baseName, 'svg'), svg, 'image/svg+xml;charset=utf-8');
      break;
    }
    case 'pdf': {
      const pdf = exportSceneToPdf(scene);
      triggerFileDownload(slugFilename(baseName, 'pdf'), pdf, 'application/pdf');
      break;
    }
    case 'eps': {
      const eps = exportSceneToEps(scene);
      triggerFileDownload(slugFilename(baseName, 'eps'), eps, 'application/postscript');
      break;
    }
    default: {
      const picture = pictureFormatParts(format);
      if (!picture) throw new Error(`Unknown export format: ${format}`);
      const { type, dpi } = picture;
      // Below 600 dpi the picture is drawn at twice the size and averaged down, so text and lines stay smooth.
      const options = { dpi, supersample: pictureSupersample(scene.widthMm, scene.heightMm, dpi) };
      const bytes =
        type === 'png'
          ? exportSceneToPng(scene, options)
          : type === 'tiff'
            ? exportSceneToTiff(scene, { ...options, compression: 'lzw' })
            : exportSceneToJpeg(scene, { ...options, quality: pictureExportPrefs().jpegQuality });
      triggerFileDownload(slugFilename(baseName, PICTURE_FILE_EXT[type]), bytes, PICTURE_MIME[type]);
      break;
    }
  }
}

export function downloadWorkspaceExport(
  workspace: SigCurveWorkspace,
  format: 'sigcurve' | 'pzfx' | 'prism' | 'xlsx',
): void {
  switch (format) {
    case 'sigcurve': {
      const json = serializeWorkspace(workspace, { stripComputedSnapshot: true });
      triggerFileDownload(
        slugFilename(workspace.name, 'panelwise.json'),
        json,
        'application/json;charset=utf-8',
      );
      break;
    }
    case 'pzfx': {
      const xml = writePzfx(workspace);
      triggerFileDownload(slugFilename(workspace.name, 'pzfx'), xml, 'application/xml;charset=utf-8');
      break;
    }
    case 'prism': {
      const zip = writePrismArchive(workspace);
      triggerFileDownload(slugFilename(workspace.name, 'prism'), zip, 'application/zip');
      break;
    }
    case 'xlsx': {
      const bytes = exportWorkspaceToXlsx(workspace);
      triggerFileDownload(
        slugFilename(workspace.name, 'xlsx'),
        bytes,
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      );
      break;
    }
  }
}
