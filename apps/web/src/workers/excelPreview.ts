/**
 * What the Import Excel dialog shows of a workbook and of a recipe's result, without the data
 * itself: a few rows of each sheet for the grid, where the titles and the data are, and one line
 * for each table that will be made.
 *
 * The dialog draws from these alone, so a large workbook can stay in the worker that read it
 * (`excel.worker.ts`) and only this much crosses to the window. A small workbook is worked out in
 * the window with the same functions, so both ways show the same thing.
 */
import {
  detectCsvDelimiter,
  parseRfc4180,
  readXlsxWorkbook,
  runExcelImportRecipe,
  type ExcelFieldRole,
  type ExcelImportRecipe,
  type ExcelImportResult,
  type ExcelTableCounts,
  type RunExcelRecipeOptions,
  type SheetExtraction,
  type XlsxCellValue,
  type XlsxReadProgress,
  type XlsxWorkbook,
} from '@sigcurve/stat-data';
import { maxOfAll, type DataTable } from '@sigcurve/stat-core';

/** Rows and columns of a sheet the preview grid shows. */
export const PREVIEW_ROWS = 80;
export const PREVIEW_COLS = 26;

/**
 * A workbook with at most this many cells is handed to the window, which works out the preview
 * as the rules are edited, at once. A larger one stays in the worker.
 */
export const EXCEL_IMMEDIATE_MAX_CELLS = 20_000;

/** A sheet as the preview grid needs it. */
export interface ExcelSheetInfo {
  name: string;
  /** Rows the sheet has in all. */
  rowCount: number;
  /** The rows the grid shows: at least the first `PREVIEW_ROWS`, each at least `PREVIEW_COLS` wide. */
  rows: XlsxCellValue[][];
}

/** A column (or row) a recipe picked, without its values. */
export interface ExcelPreviewField {
  index: number;
  role: ExcelFieldRole;
  title: string;
}

/** What a recipe found on one sheet, without the values. */
export type ExcelPreviewSheet = Omit<SheetExtraction, 'fields'> & { fields: ExcelPreviewField[] };

/** One table a recipe makes, in a line. */
export interface ExcelPreviewTable {
  id: string;
  name: string;
  kind: DataTable['kind'];
  /** "3 series × 2 replicates, 8 rows". */
  shape: string;
}

export interface ExcelPreview {
  sheets: ExcelPreviewSheet[];
  tables: ExcelPreviewTable[];
  tableCounts: ExcelTableCounts[];
  warnings: string[];
}

/** A recipe's result: the tables to import, and what the dialog shows of them. */
export interface ExcelRun {
  preview: ExcelPreview;
  tables: DataTable[];
}

export function describeTable(t: DataTable): string {
  switch (t.kind) {
    case 'xy': {
      const reps = t.subcolumnCount > 1 ? ` × ${t.subcolumnCount} replicates` : '';
      return `${t.series.length} series${reps}, ${t.xValues.length} rows`;
    }
    case 'column':
      return `${t.columns.length} column${t.columns.length === 1 ? '' : 's'}, ${maxOfAll(0, t.columns.map((c) => c.values.length))} rows`;
    case 'multiple_variables':
      return `${t.columns.length} variables, ${maxOfAll(0, t.columns.map((c) => c.values.length))} rows`;
    default:
      return '';
  }
}

export function summarizeExcelResult(result: ExcelImportResult): ExcelPreview {
  return {
    sheets: result.sheets.map((sheet) => ({
      ...sheet,
      fields: sheet.fields.map((f) => ({ index: f.index, role: f.role, title: f.title })),
    })),
    tables: result.tables.map((t) => ({ id: t.id, name: t.name, kind: t.kind, shape: describeTable(t) })),
    tableCounts: result.tableCounts,
    warnings: result.warnings,
  };
}

/**
 * Run a recipe and keep the tables and what the dialog shows. The cells each sheet's fields were
 * read from are let go, so a large workbook's data is not held a second time.
 */
export function runExcelRecipe(workbook: XlsxWorkbook, recipe: ExcelImportRecipe, options: RunExcelRecipeOptions): ExcelRun {
  const result = runExcelImportRecipe(workbook, recipe, options);
  return { preview: summarizeExcelResult(result), tables: result.tables };
}

/** The same recipe gives the same key: a result is kept under it and used again. */
export function excelRecipeKey(recipe: ExcelImportRecipe): string {
  return JSON.stringify(recipe);
}

export function countWorkbookCells(workbook: XlsxWorkbook): number {
  let cells = 0;
  for (const sheet of workbook.sheets) for (const row of sheet.rows) cells += row.length;
  return cells;
}

/** The sheets as the grid needs them. `copy` cuts out the part shown, to send it to the window. */
export function excelSheetInfos(workbook: XlsxWorkbook, copy: boolean): ExcelSheetInfo[] {
  return workbook.sheets.map((sheet) => ({
    name: sheet.name,
    rowCount: sheet.rows.length,
    rows: copy ? sheet.rows.slice(0, PREVIEW_ROWS).map((row) => row.slice(0, PREVIEW_COLS)) : sheet.rows,
  }));
}

/** Read an .xlsx workbook, or a CSV/TSV as a one-sheet workbook. */
export async function readSpreadsheetFile(
  file: File,
  onProgress?: (progress: XlsxReadProgress) => void,
): Promise<XlsxWorkbook> {
  const lower = file.name.toLowerCase();
  if (lower.endsWith('.xls')) {
    throw new Error('Old .xls workbooks cannot be read. Open the file in Excel and save it as .xlsx first.');
  }
  if (/\.(csv|tsv|txt)$/.test(lower)) {
    const text = await file.text();
    return {
      sheets: [{ name: file.name.replace(/\.[^.]+$/, '') || 'Sheet1', rows: parseRfc4180(text, detectCsvDelimiter(text)) }],
    };
  }
  return readXlsxWorkbook(new Uint8Array(await file.arrayBuffer()), onProgress ? { onProgress } : {});
}
