/**
 * Where the Import Excel dialog gets its workbook from, and the bridge to `excel.worker.ts`.
 *
 * `openExcelSource` reads a file in a worker, so the window stays usable and the read can be
 * stopped (the worker is ended). What comes back is a source the dialog asks for previews and,
 * on Import, for the tables:
 *  - a small workbook is handed to the window, which works out each preview at once, during a
 *    render (`LocalExcelSource`);
 *  - a large workbook stays in the worker (`WorkerExcelSource`): the window holds only the rows
 *    its grid shows, and a rule can be typed while a preview is worked out.
 * Either way the last result is kept, so Import does not run the recipe a second time.
 *
 * Where a worker cannot be started (tests, a restricted web view) the file is read in the
 * window's own thread, as it was before.
 */
import type { DataTable } from '@sigcurve/stat-core';
import type { ExcelImportRecipe, RunExcelRecipeOptions, XlsxWorkbook } from '@sigcurve/stat-data';
import {
  EXCEL_IMMEDIATE_MAX_CELLS,
  countWorkbookCells,
  excelRecipeKey,
  excelSheetInfos,
  readSpreadsheetFile,
  runExcelRecipe,
  type ExcelPreview,
  type ExcelRun,
  type ExcelSheetInfo,
} from './excelPreview';
import type { ExcelReadProgress, ExcelWorkerRequest, ExcelWorkerResponse } from './excelWorkerHandler';

export type { ExcelReadProgress } from './excelWorkerHandler';

export interface ExcelImportSource {
  /** The sheets, as the preview grid needs them. */
  readonly sheets: ExcelSheetInfo[];
  /** True when a preview is worked out at once, during a render: a small workbook held in the window. */
  readonly immediate: boolean;
  /**
   * The preview for a recipe if it can be had now, else null. A workbook held in the window always
   * gives one (and takes the time it takes); one kept in the worker gives the last one it sent,
   * when that was for this recipe.
   */
  previewNow(recipe: ExcelImportRecipe): ExcelPreview | null;
  /** The preview for a recipe. Null when a later request took this one's place before it started. */
  preview(recipe: ExcelImportRecipe): Promise<ExcelPreview | null>;
  /** The tables a recipe makes. The last preview's are used again when the recipe is the same. */
  tables(recipe: ExcelImportRecipe): Promise<DataTable[]>;
  /** Ends the worker, if there is one, and drops the requests that are waiting. */
  dispose(): void;
}

/** With a large workbook in the window's own thread, a preview waits for this long a pause in the edits. */
export const EXCEL_PREVIEW_PAUSE_MS = 250;

/** A workbook held in the window's own thread. */
export class LocalExcelSource implements ExcelImportSource {
  readonly sheets: ExcelSheetInfo[];
  readonly immediate: boolean;
  private last: { key: string; run: ExcelRun } | null = null;
  private waiting: { timer: ReturnType<typeof setTimeout>; resolve: (preview: ExcelPreview | null) => void } | null = null;

  constructor(
    private readonly workbook: XlsxWorkbook,
    private readonly options: RunExcelRecipeOptions,
    immediateMaxCells: number = EXCEL_IMMEDIATE_MAX_CELLS,
  ) {
    this.sheets = excelSheetInfos(workbook, false);
    this.immediate = countWorkbookCells(workbook) <= immediateMaxCells;
  }

  private run(recipe: ExcelImportRecipe): ExcelRun {
    const key = excelRecipeKey(recipe);
    if (this.last?.key === key) return this.last.run;
    // Let the earlier tables go before the new ones are made.
    this.last = null;
    this.last = { key, run: runExcelRecipe(this.workbook, recipe, this.options) };
    return this.last.run;
  }

  previewNow(recipe: ExcelImportRecipe): ExcelPreview {
    return this.run(recipe).preview;
  }

  preview(recipe: ExcelImportRecipe): Promise<ExcelPreview | null> {
    this.dropWaiting();
    if (this.immediate || this.last?.key === excelRecipeKey(recipe)) {
      return new Promise((resolve) => resolve(this.previewNow(recipe)));
    }
    // A large workbook: work it out once, when the edits pause, so typing a rule is not held up.
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.waiting = null;
        try {
          resolve(this.previewNow(recipe));
        } catch (err) {
          reject(err);
        }
      }, EXCEL_PREVIEW_PAUSE_MS);
      this.waiting = { timer, resolve };
    });
  }

  tables(recipe: ExcelImportRecipe): Promise<DataTable[]> {
    // Import does not wait for a pause: a preview still waiting gives way to it.
    this.dropWaiting();
    return new Promise((resolve) => resolve(this.run(recipe).tables));
  }

  private dropWaiting(): void {
    if (!this.waiting) return;
    clearTimeout(this.waiting.timer);
    this.waiting.resolve(null);
    this.waiting = null;
  }

  dispose(): void {
    this.dropWaiting();
  }
}

interface PreviewJob {
  key: string;
  recipe: ExcelImportRecipe;
  resolve: (preview: ExcelPreview | null) => void;
  reject: (reason: unknown) => void;
}

interface TablesJob {
  resolve: (tables: DataTable[]) => void;
  reject: (reason: unknown) => void;
}

/** A workbook kept in the worker that read it. */
export class WorkerExcelSource implements ExcelImportSource {
  readonly immediate = false;
  private worker: Worker | null;
  private nextJobId = 1;
  private shown: { key: string; preview: ExcelPreview };
  /** The preview request the worker is working on. */
  private running: (PreviewJob & { jobId: number }) | null = null;
  /** The newest request made while one is running. Only this one is sent next. */
  private queued: PreviewJob | null = null;
  private tableJobs = new Map<number, TablesJob>();
  private failure: Error | null = null;

  constructor(worker: Worker, readonly sheets: ExcelSheetInfo[], firstRecipe: ExcelImportRecipe, firstPreview: ExcelPreview) {
    this.worker = worker;
    this.shown = { key: excelRecipeKey(firstRecipe), preview: firstPreview };
    worker.onmessage = (ev: MessageEvent<ExcelWorkerResponse>) => this.receive(ev.data);
    worker.onerror = (err) => {
      err.preventDefault?.();
      this.fail(new Error(err.message || 'The worker that holds the workbook stopped'));
    };
  }

  previewNow(recipe: ExcelImportRecipe): ExcelPreview | null {
    return this.shown.key === excelRecipeKey(recipe) ? this.shown.preview : null;
  }

  preview(recipe: ExcelImportRecipe): Promise<ExcelPreview | null> {
    if (this.failure) return Promise.reject(this.failure);
    // A request that was not sent yet gives way to this one: only the newest recipe matters.
    this.queued?.resolve(null);
    this.queued = null;
    const key = excelRecipeKey(recipe);
    if (!this.running && this.shown.key === key) return Promise.resolve(this.shown.preview);
    return new Promise((resolve, reject) => {
      this.queued = { key, recipe, resolve, reject };
      this.sendNext();
    });
  }

  tables(recipe: ExcelImportRecipe): Promise<DataTable[]> {
    if (this.failure) return Promise.reject(this.failure);
    const jobId = this.nextJobId++;
    return new Promise((resolve, reject) => {
      this.tableJobs.set(jobId, { resolve, reject });
      this.post({ type: 'tables', jobId, recipe });
    });
  }

  private post(message: ExcelWorkerRequest): void {
    try {
      this.worker?.postMessage(message);
    } catch (err) {
      this.fail(err instanceof Error ? err : new Error(String(err)));
    }
  }

  private sendNext(): void {
    if (this.running || !this.queued) return;
    this.running = { ...this.queued, jobId: this.nextJobId++ };
    this.queued = null;
    this.post({ type: 'preview', jobId: this.running.jobId, recipe: this.running.recipe });
  }

  private receive(message: ExcelWorkerResponse): void {
    if (message.type === 'preview') {
      const job = this.running;
      if (!job || job.jobId !== message.jobId) return;
      this.running = null;
      this.shown = { key: job.key, preview: message.preview };
      job.resolve(message.preview);
      this.sendNext();
    } else if (message.type === 'tables') {
      const job = this.tableJobs.get(message.jobId);
      this.tableJobs.delete(message.jobId);
      job?.resolve(message.tables);
    } else if (message.type === 'error') {
      const error = new Error(message.message);
      if (this.running && this.running.jobId === message.jobId) {
        const job = this.running;
        this.running = null;
        job.reject(error);
        this.sendNext();
      } else if (message.jobId !== undefined) {
        const job = this.tableJobs.get(message.jobId);
        this.tableJobs.delete(message.jobId);
        job?.reject(error);
      }
    }
  }

  /** The worker is gone: everything waiting is told, and so is whatever is asked later. */
  private fail(error: Error): void {
    if (this.failure) return;
    this.failure = error;
    this.worker?.terminate();
    this.worker = null;
    this.running?.reject(error);
    this.queued?.reject(error);
    for (const job of this.tableJobs.values()) job.reject(error);
    this.running = null;
    this.queued = null;
    this.tableJobs.clear();
  }

  dispose(): void {
    this.worker?.terminate();
    this.worker = null;
    // Nobody waits for these any more.
    this.running?.resolve(null);
    this.queued?.resolve(null);
    this.running = null;
    this.queued = null;
    this.tableJobs.clear();
    if (!this.failure) this.failure = new Error('The Import Excel window was closed');
  }
}

function startExcelWorker(): Worker | null {
  if (typeof Worker === 'undefined') return null;
  try {
    return new Worker(new URL('./excel.worker.ts', import.meta.url), { type: 'module' });
  } catch {
    return null;
  }
}

export interface ExcelRead {
  /** The source, once the file is read. Rejects when the file cannot be read; never settles after `cancel`. */
  done: Promise<ExcelImportSource>;
  /** Stops the read for good: the worker is ended. */
  cancel(): void;
}

/**
 * Read a spreadsheet file for the Import Excel dialog. `first` is the recipe the dialog opens
 * with and the options every run uses.
 */
export function openExcelSource(
  file: File,
  first: { recipe: ExcelImportRecipe; options: RunExcelRecipeOptions },
  onProgress?: (progress: ExcelReadProgress) => void,
): ExcelRead {
  let cancelled = false;
  let worker = startExcelWorker();
  const endWorker = () => {
    worker?.terminate();
    worker = null;
  };

  const done = new Promise<ExcelImportSource>((resolve, reject) => {
    /** No worker: read in the window's own thread, as before. It cannot be interrupted. */
    const readHere = () => {
      onProgress?.({ stage: 'opening' });
      readSpreadsheetFile(file).then(
        (workbook) => {
          if (!cancelled) resolve(new LocalExcelSource(workbook, first.options));
        },
        (err) => {
          if (!cancelled) reject(err);
        },
      );
    };
    if (!worker) {
      readHere();
      return;
    }

    let heard = false;
    worker.onmessage = (ev: MessageEvent<ExcelWorkerResponse>) => {
      if (cancelled || !worker) return;
      heard = true;
      const message = ev.data;
      if (message.type === 'progress') {
        onProgress?.(message.progress);
      } else if (message.type === 'workbook') {
        endWorker();
        resolve(new LocalExcelSource(message.workbook, first.options));
      } else if (message.type === 'opened') {
        const kept = worker;
        worker = null;
        resolve(new WorkerExcelSource(kept, message.sheets, first.recipe, message.preview));
      } else if (message.type === 'error') {
        endWorker();
        reject(new Error(message.message));
      }
    };
    worker.onerror = (err) => {
      err.preventDefault?.();
      endWorker();
      if (cancelled) return;
      // A worker that never answered could not start: read here instead.
      if (!heard) readHere();
      else reject(new Error(err.message || 'The file could not be read'));
    };
    const request: ExcelWorkerRequest = {
      type: 'read',
      file,
      recipe: first.recipe,
      options: first.options,
      immediateMaxCells: EXCEL_IMMEDIATE_MAX_CELLS,
    };
    try {
      worker.postMessage(request);
    } catch {
      endWorker();
      readHere();
    }
  });

  return {
    done,
    cancel() {
      cancelled = true;
      endWorker();
    },
  };
}
