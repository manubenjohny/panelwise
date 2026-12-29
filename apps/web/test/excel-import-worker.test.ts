/**
 * The Import Excel worker and its client: a file read away from the window's thread gives the
 * same tables as the recipe run directly, a large workbook's preview is worked out once and used
 * again on Import, and the read falls back to the window's thread where no worker can start.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createDefaultExcelRecipe,
  readXlsxWorkbook,
  runExcelImportRecipe,
  writeXlsxWorkbook,
  type ExcelImportRecipe,
  type RunExcelRecipeOptions,
  type XlsxCellValue,
  type XlsxWorkbook,
} from '@sigcurve/stat-data';
import {
  EXCEL_PREVIEW_PAUSE_MS,
  LocalExcelSource,
  WorkerExcelSource,
  openExcelSource,
  type ExcelReadProgress,
} from '../src/workers/excelClient';
import { EXCEL_IMMEDIATE_MAX_CELLS, PREVIEW_COLS, PREVIEW_ROWS, summarizeExcelResult } from '../src/workers/excelPreview';
import {
  createExcelWorkerHandler,
  type ExcelWorkerRequest,
  type ExcelWorkerResponse,
} from '../src/workers/excelWorkerHandler';

// Counts the recipe runs, to show a preview's result is used again.
vi.mock('@sigcurve/stat-data', async (importOriginal) => {
  const real = await importOriginal<typeof import('@sigcurve/stat-data')>();
  return { ...real, runExcelImportRecipe: vi.fn(real.runExcelImportRecipe) };
});
const runs = vi.mocked(runExcelImportRecipe);

const OPTIONS: RunExcelRecipeOptions = { idPrefix: 'xl-test', sourceFile: 'plates.xlsx', combinedName: 'plates' };

function plateRows(rows: number, shift: number): XlsxCellValue[][] {
  const out: XlsxCellValue[][] = [['Dose', 'Response', 'Rep 2', 'Well']];
  for (let i = 0; i < rows; i++) out.push([i + 1, i * 2 + shift, i % 9 === 0 ? 'n.d.' : i * 3 + shift, `W${i + 1}`]);
  return out;
}

/** Three made-up plates, the last one wider than the preview grid and longer than it shows. */
function plates(): XlsxWorkbook {
  const wide: XlsxCellValue[][] = [Array.from({ length: 30 }, (_, c) => `Signal ${c + 1}`)];
  for (let r = 0; r < 120; r++) wide.push(Array.from({ length: 30 }, (_, c) => r * 30 + c));
  return {
    sheets: [
      { name: 'Plate 1', rows: plateRows(40, 0) },
      { name: 'Plate 2', rows: plateRows(25, 500) },
      { name: 'Plate 3', rows: wide },
    ],
  };
}

const xlsxFile = (workbook: XlsxWorkbook, name = 'plates.xlsx') => new File([new Uint8Array(writeXlsxWorkbook(workbook))], name);

function recipe(patch: Partial<ExcelImportRecipe> = {}): ExcelImportRecipe {
  return { ...createDefaultExcelRecipe(''), ...patch };
}

const RECIPES: Array<[string, ExcelImportRecipe]> = [
  ['every column, one table per sheet', recipe()],
  [
    'an XY table with replicates by title',
    recipe({
      name: 'Dose response',
      sheets: { include: 'matching', pattern: 'Plate 1 | Plate 2' },
      tableKind: 'xy',
      fields: [
        { id: 'r1', role: 'x', findBy: 'title', match: 'is', text: 'Dose' },
        { id: 'r2', role: 'y', findBy: 'title', match: 'contains', text: 'Re', rename: 'Response' },
        { id: 'r3', role: 'label', findBy: 'position', match: 'is', text: 'D' },
      ],
    }),
  ],
  [
    'sheets side by side',
    recipe({
      sheets: { include: 'matching', pattern: 'Plate 1 | Plate 2' },
      combine: 'side_by_side',
      fields: [
        { id: 'r1', role: 'x', findBy: 'title', match: 'is', text: 'Dose' },
        { id: 'r2', role: 'y', findBy: 'title', match: 'is', text: 'Response' },
      ],
    }),
  ],
  ['sheets stacked as variables', recipe({ combine: 'stacked', tableKind: 'multiple_variables', stopAtBlank: false })],
  ['titles down the side', recipe({ layout: 'rows', labelColumn: 'A', sheets: { include: 'matching', pattern: 'Plate 3' } })],
  ['nothing found', recipe({ fields: [{ id: 'r1', role: 'y', findBy: 'title', match: 'is', text: 'Absent' }] })],
];

/** A worker in this thread: it runs the real handler, and copies each message as a worker would. */
class FakeWorker {
  static made: FakeWorker[] = [];
  /** 'throws': cannot be made. 'dies': reports an error before it answers anything. */
  static mode: 'works' | 'throws' | 'dies' = 'works';
  onmessage: ((ev: MessageEvent<ExcelWorkerResponse>) => void) | null = null;
  onerror: ((ev: ErrorEvent) => void) | null = null;
  terminated = false;
  received: ExcelWorkerRequest[] = [];
  private queue: Promise<void> = Promise.resolve();
  private handle = createExcelWorkerHandler((message) => {
    const data = structuredClone(message);
    setTimeout(() => {
      if (!this.terminated) this.onmessage?.({ data } as unknown as MessageEvent<ExcelWorkerResponse>);
    }, 0);
  });

  constructor() {
    if (FakeWorker.mode === 'throws') throw new Error('Workers are not allowed here');
    FakeWorker.made.push(this);
  }

  postMessage(message: ExcelWorkerRequest): void {
    // A File goes across as it is; the rest is copied.
    const data =
      message.type === 'read'
        ? { ...structuredClone({ ...message, file: undefined }), file: message.file }
        : structuredClone(message);
    this.received.push(data);
    if (FakeWorker.mode === 'dies') {
      const failed = { message: 'The worker script did not load', preventDefault() {} } as unknown as ErrorEvent;
      setTimeout(() => this.onerror?.(failed), 0);
      return;
    }
    this.queue = this.queue
      .then(() => new Promise<void>((resolve) => setTimeout(resolve, 0)))
      .then(() => (this.terminated ? undefined : this.handle(data)));
  }

  terminate(): void {
    this.terminated = true;
  }
}

const settle = (ms = 30) => new Promise((resolve) => setTimeout(resolve, ms));

beforeEach(() => {
  FakeWorker.made = [];
  FakeWorker.mode = 'works';
  runs.mockClear();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('the Import Excel worker', () => {
  async function talk(requests: ExcelWorkerRequest[]): Promise<ExcelWorkerResponse[]> {
    const sent: ExcelWorkerResponse[] = [];
    const handle = createExcelWorkerHandler((message) => sent.push(structuredClone(message)));
    for (const request of requests) await handle(request);
    return sent;
  }
  const read = (file: File, immediateMaxCells: number, first = recipe()): ExcelWorkerRequest => ({
    type: 'read',
    file,
    recipe: first,
    options: OPTIONS,
    immediateMaxCells,
  });

  it('hands a small workbook back whole', async () => {
    const workbook = plates();
    const file = xlsxFile(workbook);
    const sent = await talk([read(file, EXCEL_IMMEDIATE_MAX_CELLS)]);
    expect(sent[0]).toEqual({ type: 'progress', progress: { stage: 'opening' } });
    const last = sent[sent.length - 1];
    expect(last.type).toBe('workbook');
    expect(last.type === 'workbook' && last.workbook).toEqual(readXlsxWorkbook(new Uint8Array(await file.arrayBuffer())));
    expect(runs).not.toHaveBeenCalled();
  });

  it('keeps a large workbook and sends only what the grid shows, with the first preview', async () => {
    const workbook = plates();
    const first = RECIPES[1][1];
    const sent = await talk([read(xlsxFile(workbook), 10, first)]);
    const stages = sent.flatMap((m) => (m.type === 'progress' ? [m.progress.stage] : []));
    expect(stages[0]).toBe('opening');
    expect(stages).toContain('sheet');
    expect(stages[stages.length - 1]).toBe('preview');

    const opened = sent[sent.length - 1];
    if (opened.type !== 'opened') throw new Error(`expected the workbook to stay in the worker, got ${opened.type}`);
    expect(opened.sheets.map((s) => [s.name, s.rowCount])).toEqual([
      ['Plate 1', 41],
      ['Plate 2', 26],
      ['Plate 3', 121],
    ]);
    expect(opened.sheets[2].rows).toHaveLength(PREVIEW_ROWS);
    expect(opened.sheets[2].rows.every((row) => row.length === PREVIEW_COLS)).toBe(true);
    expect(opened.sheets[0].rows).toEqual(workbook.sheets[0].rows);
    expect(opened.preview).toEqual(summarizeExcelResult(runExcelImportRecipe(workbook, first, OPTIONS)));
  });

  it.each(RECIPES)('makes the same tables as the recipe run directly: %s', async (_name, r) => {
    const workbook = plates();
    const direct = runExcelImportRecipe(workbook, r, OPTIONS);
    runs.mockClear();
    const sent = await talk([
      read(xlsxFile(workbook), 10),
      { type: 'preview', jobId: 1, recipe: r },
      { type: 'tables', jobId: 2, recipe: r },
    ]);
    const preview = sent.find((m) => m.type === 'preview');
    const tables = sent.find((m) => m.type === 'tables');
    expect(preview).toEqual({ type: 'preview', jobId: 1, preview: summarizeExcelResult(direct) });
    expect(tables).toEqual({ type: 'tables', jobId: 2, tables: direct.tables });
    // The preview does not carry the data: no cells with the picked columns, a line for each table.
    if (preview?.type !== 'preview') throw new Error('no preview came back');
    expect(preview.preview.sheets.flatMap((sheet) => sheet.fields).every((f) => !('values' in f))).toBe(true);
    expect(preview.preview.tables.every((t) => Object.keys(t).join() === 'id,name,kind,shape')).toBe(true);
  });

  it('uses the preview again for the tables, and runs once more only for another recipe', async () => {
    const edited = RECIPES[1][1];
    await talk([
      read(xlsxFile(plates()), 10),
      { type: 'tables', jobId: 1, recipe: recipe() },
      { type: 'preview', jobId: 2, recipe: edited },
      { type: 'preview', jobId: 3, recipe: structuredClone(edited) },
      { type: 'tables', jobId: 4, recipe: edited },
    ]);
    expect(runs).toHaveBeenCalledTimes(2);
  });

  it('reads a CSV as one sheet, and says why an old .xls or a broken file cannot be read', async () => {
    const csv = await talk([read(new File(['Dose,Response\n1,10\n2,20\n'], 'Plate 3.csv'), EXCEL_IMMEDIATE_MAX_CELLS)]);
    expect(csv[csv.length - 1]).toEqual({
      type: 'workbook',
      workbook: { sheets: [{ name: 'Plate 3', rows: [['Dose', 'Response'], ['1', '10'], ['2', '20']] }] },
    });

    const xls = await talk([read(new File(['x'], 'old.xls'), EXCEL_IMMEDIATE_MAX_CELLS)]);
    expect(xls[xls.length - 1]).toEqual({
      type: 'error',
      message: 'Old .xls workbooks cannot be read. Open the file in Excel and save it as .xlsx first.',
    });

    const broken = await talk([read(new File(['not a workbook'], 'broken.xlsx'), EXCEL_IMMEDIATE_MAX_CELLS)]);
    expect(broken[broken.length - 1].type).toBe('error');

    const none = await talk([{ type: 'preview', jobId: 7, recipe: recipe() }]);
    expect(none).toEqual([{ type: 'error', jobId: 7, message: 'No workbook is open' }]);
  });
});

describe('a workbook held in the window', () => {
  it.each(RECIPES)('gives the tables and the preview of the recipe run directly: %s', async (_name, r) => {
    const workbook = plates();
    const direct = runExcelImportRecipe(workbook, r, OPTIONS);
    runs.mockClear();
    const source = new LocalExcelSource(workbook, OPTIONS);
    expect(source.immediate).toBe(true);
    expect(source.previewNow(r)).toEqual(summarizeExcelResult(direct));
    expect(await source.tables(r)).toEqual(direct.tables);
    // Import took the preview's tables: the recipe ran once.
    expect(runs).toHaveBeenCalledTimes(1);
    expect(source.sheets.map((s) => s.rowCount)).toEqual([41, 26, 121]);
    expect(source.sheets[2].rows).toBe(workbook.sheets[2].rows);
  });

  it('waits for a pause in the edits before it works out a large workbook, once', async () => {
    vi.useFakeTimers();
    const workbook = plates();
    const source = new LocalExcelSource(workbook, OPTIONS, 10);
    expect(source.immediate).toBe(false);
    const edits = ['D', 'Do', 'Dose'].map((text) => recipe({ fields: [{ id: 'r1', role: 'y', findBy: 'title', match: 'contains', text }] }));
    const first = source.preview(edits[0]);
    await vi.advanceTimersByTimeAsync(EXCEL_PREVIEW_PAUSE_MS - 50);
    const second = source.preview(edits[1]);
    await vi.advanceTimersByTimeAsync(EXCEL_PREVIEW_PAUSE_MS - 50);
    const third = source.preview(edits[2]);
    expect(runs).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(EXCEL_PREVIEW_PAUSE_MS);
    expect(await first).toBeNull();
    expect(await second).toBeNull();
    const direct = edits.map((r) => runExcelImportRecipe(workbook, r, OPTIONS));
    expect(await third).toEqual(summarizeExcelResult(direct[2]));
    runs.mockClear();

    // Import does not wait, and takes what the preview made.
    expect(await source.tables(edits[2])).toEqual(direct[2].tables);
    expect(runs).not.toHaveBeenCalled();
    // An edit and Import straight after: the waiting preview gives way, the recipe runs once.
    const waiting = source.preview(edits[0]);
    expect(await source.tables(edits[0])).toEqual(direct[0].tables);
    expect(await waiting).toBeNull();
    expect(runs).toHaveBeenCalledTimes(1);
    source.dispose();
  });
});

describe('reading a file for the Import Excel dialog', () => {
  const first = { recipe: recipe(), options: OPTIONS };

  it('reads a small file in the worker, then holds it in the window and ends the worker', async () => {
    vi.stubGlobal('Worker', FakeWorker);
    const workbook = plates();
    const source = await openExcelSource(xlsxFile(workbook), first).done;
    expect(source).toBeInstanceOf(LocalExcelSource);
    expect(source.immediate).toBe(true);
    expect(FakeWorker.made).toHaveLength(1);
    expect(FakeWorker.made[0].terminated).toBe(true);
    expect(await source.tables(first.recipe)).toEqual(runExcelImportRecipe(workbook, first.recipe, OPTIONS).tables);
  });

  it('keeps a large workbook in the worker and reports how far the read has got', async () => {
    vi.stubGlobal('Worker', FakeWorker);
    const rows: XlsxCellValue[][] = [['Dose', 'Response', 'Rep 2', 'Rep 3']];
    for (let i = 0; i < 9000; i++) rows.push([i, i * 2, i * 3, i % 7]);
    const workbook: XlsxWorkbook = { sheets: [{ name: 'Plate 3', rows }] };
    const seen: ExcelReadProgress[] = [];
    const source = await openExcelSource(xlsxFile(workbook), first, (p) => seen.push(p)).done;

    expect(source).toBeInstanceOf(WorkerExcelSource);
    expect(source.immediate).toBe(false);
    expect(FakeWorker.made[0].terminated).toBe(false);
    expect(seen[0]).toEqual({ stage: 'opening' });
    expect(seen.some((p) => p.stage === 'sheet' && p.sheetName === 'Plate 3' && p.sheetCount === 1)).toBe(true);
    expect(seen[seen.length - 1]).toEqual({ stage: 'preview' });
    const fractions = seen.flatMap((p) => (p.fraction === undefined ? [] : [p.fraction]));
    expect([...fractions].sort((a, b) => a - b)).toEqual(fractions);

    // The window holds the rows the grid shows, not the sheet.
    expect(source.sheets).toHaveLength(1);
    expect(source.sheets[0].rowCount).toBe(9001);
    expect(source.sheets[0].rows).toHaveLength(PREVIEW_ROWS);
    const direct = runExcelImportRecipe(workbook, first.recipe, OPTIONS);
    expect(source.previewNow(first.recipe)).toEqual(summarizeExcelResult(direct));
    expect(source.previewNow(RECIPES[1][1])).toBeNull();

    // Import with the recipe of the preview: the worker does not run it again.
    runs.mockClear();
    expect(await source.tables(first.recipe)).toEqual(direct.tables);
    expect(runs).not.toHaveBeenCalled();

    source.dispose();
    expect(FakeWorker.made[0].terminated).toBe(true);
    await expect(source.tables(first.recipe)).rejects.toThrow('closed');
  });

  it('sends only the newest recipe while a preview is being worked out', async () => {
    vi.stubGlobal('Worker', FakeWorker);
    const workbook: XlsxWorkbook = { sheets: [{ name: 'Plate 3', rows: plateRows(EXCEL_IMMEDIATE_MAX_CELLS / 4 + 10, 0) }] };
    const source = await openExcelSource(xlsxFile(workbook), first).done;
    expect(source).toBeInstanceOf(WorkerExcelSource);
    const worker = FakeWorker.made[0];
    runs.mockClear();

    const typed = ['R', 'Re', 'Res', 'Resp', 'Response'].map((text) =>
      recipe({ fields: [{ id: 'r1', role: 'y', findBy: 'title', match: 'contains', text }] }),
    );
    const answers = await Promise.all(typed.map((r) => source.preview(r)));
    expect(answers.map((a) => a !== null)).toEqual([true, false, false, false, true]);
    expect(answers[4]).toEqual(summarizeExcelResult(runExcelImportRecipe(workbook, typed[4], OPTIONS)));
    expect(worker.received.filter((m) => m.type === 'preview')).toHaveLength(2);

    // The preview shown is for the newest recipe: asked again, it is there at once; so are its tables.
    runs.mockClear();
    expect(source.previewNow(typed[4])).toEqual(answers[4]);
    expect(await source.preview(typed[4])).toEqual(answers[4]);
    expect(await source.tables(typed[4])).toEqual(runExcelImportRecipe(workbook, typed[4], OPTIONS).tables);
    expect(runs).toHaveBeenCalledTimes(1); // the direct run on the line above
    source.dispose();
  });

  it('stops the read when it is canceled: the worker is ended and nothing arrives', async () => {
    vi.stubGlobal('Worker', FakeWorker);
    let arrived = false;
    const seen: ExcelReadProgress[] = [];
    const reading = openExcelSource(xlsxFile(plates()), first, (p) => seen.push(p));
    void reading.done.then(
      () => (arrived = true),
      () => (arrived = true),
    );
    reading.cancel();
    await settle();
    expect(FakeWorker.made[0].terminated).toBe(true);
    expect(arrived).toBe(false);
    expect(seen).toEqual([]);
  });

  it('says why a file cannot be read', async () => {
    vi.stubGlobal('Worker', FakeWorker);
    await expect(openExcelSource(new File(['x'], 'old.xls'), first).done).rejects.toThrow('Old .xls workbooks cannot be read');
    expect(FakeWorker.made[0].terminated).toBe(true);
  });

  it.each(['no Worker here', 'a Worker cannot be made', 'the worker never starts'])(
    'reads in the window when %s, with the same result',
    async (why) => {
      if (why === 'a Worker cannot be made') FakeWorker.mode = 'throws';
      if (why === 'the worker never starts') FakeWorker.mode = 'dies';
      if (why !== 'no Worker here') vi.stubGlobal('Worker', FakeWorker);
      const workbook = plates();
      const seen: ExcelReadProgress[] = [];
      const source = await openExcelSource(xlsxFile(workbook), first, (p) => seen.push(p)).done;
      expect(source).toBeInstanceOf(LocalExcelSource);
      expect(seen).toEqual([{ stage: 'opening' }]);
      expect(source.previewNow(first.recipe)).toEqual(summarizeExcelResult(runExcelImportRecipe(workbook, first.recipe, OPTIONS)));
      expect(await source.tables(first.recipe)).toEqual(runExcelImportRecipe(workbook, first.recipe, OPTIONS).tables);
      if (why === 'the worker never starts') expect(FakeWorker.made[0].terminated).toBe(true);
      await expect(openExcelSource(new File(['x'], 'old.xls'), first).done).rejects.toThrow('Old .xls workbooks cannot be read');
    },
  );
});
