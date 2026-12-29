/**
 * What the Import Excel worker does with each message, apart from the worker itself, so a test
 * can run it without one.
 *
 * It reads the file. A small workbook goes back to the window whole. A large one stays here: the
 * window gets the rows its grid shows, and asks for a preview each time the recipe changes and
 * for the tables on Import. The last result is kept, so Import does not work out again what the
 * preview already worked out.
 */
import type { DataTable } from '@sigcurve/stat-core';
import type { ExcelImportRecipe, RunExcelRecipeOptions, XlsxReadProgress, XlsxWorkbook } from '@sigcurve/stat-data';
import {
  countWorkbookCells,
  excelRecipeKey,
  excelSheetInfos,
  readSpreadsheetFile,
  runExcelRecipe,
  type ExcelPreview,
  type ExcelRun,
  type ExcelSheetInfo,
} from './excelPreview';

/** How far reading a file has got, as the dialog shows it. */
export interface ExcelReadProgress {
  /** 'opening': loading and unpacking the file. 'sheet': reading a worksheet. 'preview': working out the first preview. */
  stage: 'opening' | 'sheet' | 'preview';
  sheetName?: string;
  /** 0-based place of the worksheet among those read, and how many there are. */
  sheetIndex?: number;
  sheetCount?: number;
  /** Share of the worksheet data read so far, 0 to 1. Absent when it is not known. */
  fraction?: number;
}

export type ExcelWorkerRequest =
  | {
      type: 'read';
      file: File;
      /** The recipe the dialog opens with: a workbook kept here comes back with its preview. */
      recipe: ExcelImportRecipe;
      options: RunExcelRecipeOptions;
      /** A workbook with at most this many cells goes back to the window whole. */
      immediateMaxCells: number;
    }
  | { type: 'preview'; jobId: number; recipe: ExcelImportRecipe }
  | { type: 'tables'; jobId: number; recipe: ExcelImportRecipe };

export type ExcelWorkerResponse =
  | { type: 'progress'; progress: ExcelReadProgress }
  /** A small workbook, whole. The worker has nothing more to do. */
  | { type: 'workbook'; workbook: XlsxWorkbook }
  /** A large workbook stays in the worker: the rows the grid shows, and the first preview. */
  | { type: 'opened'; sheets: ExcelSheetInfo[]; preview: ExcelPreview }
  | { type: 'preview'; jobId: number; preview: ExcelPreview }
  | { type: 'tables'; jobId: number; tables: DataTable[] }
  | { type: 'error'; jobId?: number; message: string };

/** Progress is sent at most this often, and whenever the stage or the worksheet changes. */
const PROGRESS_EVERY_MS = 80;

export function createExcelWorkerHandler(
  post: (message: ExcelWorkerResponse) => void,
): (message: ExcelWorkerRequest) => Promise<void> {
  let workbook: XlsxWorkbook | null = null;
  let options: RunExcelRecipeOptions = {};
  let last: { key: string; run: ExcelRun } | null = null;

  const run = (recipe: ExcelImportRecipe): ExcelRun => {
    if (!workbook) throw new Error('No workbook is open');
    const key = excelRecipeKey(recipe);
    if (last?.key === key) return last.run;
    // Let the earlier tables go before the new ones are made.
    last = null;
    last = { key, run: runExcelRecipe(workbook, recipe, options) };
    return last.run;
  };

  let sentAt = 0;
  let sentSheet = -1;
  const readProgress = (progress: XlsxReadProgress) => {
    if (progress.stage !== 'sheet') return;
    const now = Date.now();
    const sheet = progress.sheetIndex ?? 0;
    if (sheet === sentSheet && now - sentAt < PROGRESS_EVERY_MS) return;
    sentAt = now;
    sentSheet = sheet;
    post({
      type: 'progress',
      progress: {
        stage: 'sheet',
        sheetName: progress.sheetName,
        sheetIndex: sheet,
        sheetCount: progress.sheetCount,
        fraction: progress.fraction,
      },
    });
  };

  return async (message) => {
    try {
      if (message.type === 'read') {
        workbook = null;
        last = null;
        post({ type: 'progress', progress: { stage: 'opening' } });
        const read = await readSpreadsheetFile(message.file, readProgress);
        if (countWorkbookCells(read) <= message.immediateMaxCells) {
          post({ type: 'workbook', workbook: read });
          return;
        }
        workbook = read;
        options = message.options;
        post({ type: 'progress', progress: { stage: 'preview' } });
        const first = run(message.recipe);
        post({ type: 'opened', sheets: excelSheetInfos(read, true), preview: first.preview });
        return;
      }
      if (message.type === 'preview') {
        post({ type: 'preview', jobId: message.jobId, preview: run(message.recipe).preview });
        return;
      }
      post({ type: 'tables', jobId: message.jobId, tables: run(message.recipe).tables });
    } catch (err) {
      post({
        type: 'error',
        ...('jobId' in message ? { jobId: message.jobId } : {}),
        message: err instanceof Error ? err.message : String(err),
      });
    }
  };
}
