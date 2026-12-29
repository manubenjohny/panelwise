/**
 * File ▸ Import Excel with a very large workbook: the file is read away from the window's own
 * thread, so the window keeps answering (and the read can be stopped), a rule can be typed while
 * the preview is worked out, and Import takes the tables the preview made. A small workbook opens
 * and behaves as it always did.
 *
 * The workbooks are made up here, in memory: nothing large is kept in the repository.
 */
import { strToU8, zipSync } from 'fflate';
import { clickMenu, expect, openSample, test, type Page } from './support';

const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const IMPORT_MENU = 'Import Excel (Pick Sheets & Columns)…';
const BIG_ROWS = 150_000;

interface MadeSheet {
  name: string;
  titles: string[];
  rows: number;
  value: (row: number, col: number) => number;
}

const colName = (c: number) => String.fromCharCode(65 + c);

/** A plain .xlsx: titles as text in row 1, numbers below. */
function makeXlsx(sheets: MadeSheet[]): Buffer {
  const files: Record<string, Uint8Array> = {};
  sheets.forEach((sheet, i) => {
    const parts: string[] = [
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
      '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>',
      `<row r="1">${sheet.titles.map((t, c) => `<c r="${colName(c)}1" t="inlineStr"><is><t>${t}</t></is></c>`).join('')}</row>`,
    ];
    for (let r = 0; r < sheet.rows; r++) {
      let cells = '';
      for (let c = 0; c < sheet.titles.length; c++) cells += `<c r="${colName(c)}${r + 2}"><v>${sheet.value(r, c)}</v></c>`;
      parts.push(`<row r="${r + 2}">${cells}</row>`);
    }
    parts.push('</sheetData></worksheet>');
    files[`xl/worksheets/sheet${i + 1}.xml`] = strToU8(parts.join(''));
  });
  files['xl/workbook.xml'] = strToU8(
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>' +
      sheets.map((s, i) => `<sheet name="${s.name}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('') +
      '</sheets></workbook>',
  );
  files['xl/_rels/workbook.xml.rels'] = strToU8(
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      sheets
        .map(
          (_, i) =>
            `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`,
        )
        .join('') +
      '</Relationships>',
  );
  files['_rels/.rels'] = strToU8(
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>' +
      '</Relationships>',
  );
  files['[Content_Types].xml'] = strToU8(
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
      '<Default Extension="xml" ContentType="application/xml"/>' +
      '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
      sheets
        .map(
          (_, i) =>
            `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`,
        )
        .join('') +
      '</Types>',
  );
  return Buffer.from(zipSync(files, { level: 1 }));
}

const bigValue = (row: number, col: number) =>
  col === 0 ? row + 1 : Math.round((50 + 40 * Math.sin(row / (300 + 100 * col))) * 1000) / 1000;

/** About 150,000 rows × 4 columns on one sheet. Made once: the tests share it. */
let bigFile: Buffer | null = null;
function bigWorkbook(): Buffer {
  bigFile ??= makeXlsx([{ name: 'Plate 3', titles: ['Dose', 'Response', 'Rep 2', 'Rep 3'], rows: BIG_ROWS, value: bigValue }]);
  return bigFile;
}

function smallWorkbook(): Buffer {
  const value = (shift: number) => (row: number, col: number) => (col === 0 ? row + 1 : (row + 1) * 10 * col + shift);
  return makeXlsx([
    { name: 'Plate 1', titles: ['Dose', 'Response', 'Rep 2'], rows: 6, value: value(0) },
    { name: 'Plate 2', titles: ['Dose', 'Response', 'Rep 2'], rows: 6, value: value(5) },
  ]);
}

/** Picks a file through File ▸ Import Excel. */
async function importExcel(page: Page, name: string, buffer: Buffer) {
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), clickMenu(page, 'File', IMPORT_MENU)]);
  await chooser.setFiles({ name, mimeType: XLSX_MIME, buffer });
}

/**
 * Watches the window's own thread: a timer due every 10 ms notes the longest time it was kept
 * waiting. While that thread is busy (reading a file, running a recipe) nothing else in the
 * window can happen, so the longest wait is how long the window did not answer.
 */
/**
 * A shared test machine is slower and busier than a desk: there the limits in milliseconds get
 * more room. That the window waits far less than the read takes is checked the same everywhere.
 */
const SLACK = process.env.CI ? 4 : 1;

async function watchThread(page: Page) {
  await page.evaluate(() => {
    const w = window as unknown as { __beat?: { last: number; longest: number; timer: number } };
    if (w.__beat) window.clearInterval(w.__beat.timer);
    const beat = { last: performance.now(), longest: 0, timer: 0 };
    beat.timer = window.setInterval(() => {
      const now = performance.now();
      beat.longest = Math.max(beat.longest, now - beat.last);
      beat.last = now;
    }, 10);
    w.__beat = beat;
  });
}

async function longestWait(page: Page): Promise<number> {
  return page.evaluate(() => {
    const beat = (window as unknown as { __beat: { last: number; longest: number } }).__beat;
    return Math.round(Math.max(beat.longest, performance.now() - beat.last));
  });
}

/** What the reading window showed, noted from inside the page. */
interface ReadingSeen {
  shown: boolean;
  /** The window's words when it appeared. */
  text: string;
  cancelEnabled: boolean;
  /** Each line it showed, in order. */
  stages: string[];
  /** Each percentage it showed, in order. */
  percents: number[];
  /** How long it stayed, in milliseconds (0 while it is still there). */
  stayed: number;
  /** True once Cancel or Escape was pressed for it. */
  pressed: boolean;
}

/**
 * Watches for the reading window from inside the page, from before the file is picked. On a fast
 * machine the whole read is over in about a second, and a look from the test can come after the
 * window has gone; from inside the page nothing is missed. It notes every line and percentage the
 * window shows and how long it stays, restarts the thread watch when it appears, and for
 * `press` presses Cancel or Escape as soon as the window is up (after a moment, so that the
 * window has taken its keyboard listener).
 */
async function watchReading(page: Page, press: 'nothing' | 'cancel' | 'escape' = 'nothing') {
  await page.evaluate((what) => {
    const w = window as unknown as {
      __reading?: ReadingSeen & { from: number };
      __readingWatch?: MutationObserver;
      __beat?: { last: number; longest: number };
    };
    w.__readingWatch?.disconnect();
    const seen = { shown: false, text: '', cancelEnabled: false, stages: [] as string[], percents: [] as number[], stayed: 0, pressed: false, from: 0 };
    w.__reading = seen;
    const look = () => {
      const box = document.querySelector('[data-testid="excel-reading"]');
      const now = performance.now();
      if (!box) {
        if (seen.shown && !seen.stayed) seen.stayed = Math.max(1, Math.round(now - seen.from));
        return;
      }
      if (!seen.shown) {
        seen.shown = true;
        seen.from = now;
        seen.text = box.textContent ?? '';
        const cancel = box.querySelector<HTMLButtonElement>('[data-testid="xi-reading-cancel"]');
        seen.cancelEnabled = cancel !== null && !cancel.disabled;
        if (w.__beat) {
          w.__beat.last = now;
          w.__beat.longest = 0;
        }
        if (what !== 'nothing') {
          window.setTimeout(() => {
            seen.pressed = true;
            if (what === 'cancel') document.querySelector<HTMLButtonElement>('[data-testid="xi-reading-cancel"]')?.click();
            else window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
          }, 60);
        }
      }
      const stage = box.querySelector('[data-testid="xi-reading-stage"]')?.textContent ?? '';
      if (stage && seen.stages[seen.stages.length - 1] !== stage) seen.stages.push(stage);
      const percent = Number.parseInt(box.querySelector('[data-testid="xi-reading-percent"]')?.textContent ?? '', 10);
      if (Number.isFinite(percent) && seen.percents[seen.percents.length - 1] !== percent) seen.percents.push(percent);
    };
    const watch = new MutationObserver(look);
    watch.observe(document.body, { childList: true, subtree: true, characterData: true });
    w.__readingWatch = watch;
  }, press);
}

const readingSeen = (page: Page): Promise<ReadingSeen> =>
  page.evaluate(() => (window as unknown as { __reading: ReadingSeen }).__reading);

/** Whether the worker that reads workbooks is running. */
const excelWorkerRuns = (page: Page) => page.workers().some((worker) => /excel\.worker/.test(worker.url()));

interface SavedTable {
  id: string;
  name: string;
  kind: string;
  xValues?: Array<number | null>;
  series?: Array<{ id: string; name: string; subcolumns: Array<Array<number | null>> }>;
  columns?: Array<{ id: string; name: string; values: Array<number | null> }>;
  sourceFile?: string;
}

/** The project's tables as the app keeps them between sessions. */
async function savedTables(page: Page, sourceFile: string): Promise<SavedTable[]> {
  return page.evaluate((file) => {
    const ws = JSON.parse(localStorage.getItem('sigcurve:workspace:v1') ?? '{"tables":[]}') as { tables: SavedTable[] };
    return ws.tables.filter((t) => t.sourceFile === file);
  }, sourceFile);
}

test.describe('Import Excel: a very large workbook', () => {
  test.describe.configure({ timeout: 240_000 });

  test('reads 150,000 rows without holding up the window; rules can be typed; Import takes the preview', async ({ page }) => {
    const file = bigWorkbook();
    await openSample(page, 'dose-response-4pl');
    await watchThread(page);
    await watchReading(page);
    await importExcel(page, 'plate-3-large.xlsx', file);

    const dialog = page.getByTestId('excel-import-dialog');
    await expect(dialog).toBeVisible({ timeout: 180_000 });
    const waitWhileReading = await longestWait(page);
    await expect(page.getByTestId('excel-reading')).toHaveCount(0);

    // While the file was read the window said so, showed how far the read had got, and offered Cancel.
    const seen = await readingSeen(page);
    expect(seen.shown).toBe(true);
    expect(seen.text).toContain('plate-3-large.xlsx');
    expect(seen.cancelEnabled).toBe(true);
    expect(seen.stages).toContain('Reading sheet “Plate 3”…');
    expect(seen.stages[seen.stages.length - 1]).toBe('Preparing the preview…');
    expect(Math.max(...seen.percents)).toBeGreaterThan(Math.min(...seen.percents));
    expect(Math.max(...seen.percents)).toBeLessThan(100);
    const opened = seen.stayed;

    // The read took seconds. The window was never kept waiting anywhere near that long: read in
    // the window's own thread, it would have waited for nearly all of it.
    expect(waitWhileReading).toBeLessThan(1000 * SLACK);
    expect(waitWhileReading).toBeLessThan(opened / 2);

    // The workbook stays in the worker that read it: the window holds the rows its grid shows.
    expect(excelWorkerRuns(page)).toBe(true);
    await expect(dialog).toContainText('plate-3-large.xlsx');
    await expect(dialog.getByTestId('xi-result-head')).toHaveText('Will create 1 table from 1 of 1 sheet');
    await expect(dialog.getByTestId('xi-result')).toContainText('Plate 3 · Column · 4 columns, 150000 rows');
    await expect(dialog.getByTestId('xi-table-counts')).toContainText('4 columns picked, 600000 values');
    await expect(dialog.getByTestId('xi-grid')).toContainText(`Showing the first 80 of ${BIG_ROWS + 1} rows.`);
    await expect(dialog.getByTestId('xi-grid').locator('tbody tr')).toHaveCount(80);

    // Typing a rule: each key is taken at once, while the preview catches up behind it.
    await dialog.getByTestId('xi-add-x').click();
    await watchThread(page);
    await dialog.getByTestId('xi-rule-0-text').pressSequentially('Dose', { delay: 60 });
    await expect(dialog.getByTestId('xi-rule-0-text')).toHaveValue('Dose');
    const waitWhileTyping = await longestWait(page);
    await expect(dialog).toHaveAttribute('data-preview', 'ready', { timeout: 60_000 });
    // Only an X column so far: there is nothing to import yet.
    await expect(dialog.getByTestId('xi-result-head')).toHaveText('Nothing to import: no data found');
    await expect(dialog.getByTestId('xi-import-btn')).toBeDisabled();
    expect(waitWhileTyping).toBeLessThan(400 * SLACK);

    await dialog.getByTestId('xi-add-y').click();
    await dialog.getByTestId('xi-rule-1-text').pressSequentially('Response', { delay: 30 });
    await expect(dialog).toHaveAttribute('data-preview', 'ready', { timeout: 60_000 });
    await expect(dialog.getByTestId('xi-result')).toContainText('Plate 3 · XY · 1 series, 150000 rows');
    await expect(dialog.getByTestId('xi-table-counts')).toContainText('2 columns picked, 150000 values, 150000 X–Y pairs');
    await expect(dialog.getByTestId('xi-sheet-status')).toContainText(`2 columns, rows 2–${BIG_ROWS + 1}`);

    // Import: the tables are the preview's, so the dialog closes without working them out again.
    await dialog.getByTestId('xi-as-figure').uncheck();
    await watchThread(page);
    const clicked = Date.now();
    await dialog.getByTestId('xi-import-btn').click();
    await expect(dialog).toHaveCount(0, { timeout: 120_000 });
    const imported = Date.now() - clicked;
    await expect(page.getByText('Imported 1 table from plate-3-large.xlsx').first()).toBeVisible({ timeout: 120_000 });
    // With the dialog gone the worker is ended, and the workbook with it.
    await expect.poll(() => excelWorkerRuns(page)).toBe(false);

    console.log(
      `[excel-import-large] ${BIG_ROWS} rows, ${(file.byteLength / 1e6).toFixed(1)} MB: dialog open after ${opened} ms; ` +
        `longest wait of the window while reading ${waitWhileReading} ms, while typing a rule ${waitWhileTyping} ms; ` +
        `Import to dialog closed ${imported} ms`,
    );
  });

  test('Cancel stops the read; the next import starts clean', async ({ page }) => {
    const workersStarted: string[] = [];
    page.on('worker', (worker) => workersStarted.push(worker.url()));
    await openSample(page, 'dose-response-4pl');
    await watchThread(page);
    // Cancel is pressed from inside the page as soon as the reading window is up: the read has
    // only just begun then, however fast the machine.
    await watchReading(page, 'cancel');
    await importExcel(page, 'plate-3-large.xlsx', bigWorkbook());
    const reading = page.getByTestId('excel-reading');
    await expect.poll(async () => (await readingSeen(page)).pressed, { timeout: 60_000 }).toBe(true);
    await expect(reading).toHaveCount(0);
    expect(workersStarted.filter((url) => /excel\.worker/.test(url))).toHaveLength(1);
    expect(await longestWait(page)).toBeLessThan(1000 * SLACK);
    await expect.poll(() => excelWorkerRuns(page)).toBe(false);

    // Nothing arrives later: the read really stopped, before it reached the preview.
    await page.waitForTimeout(1500);
    await expect(page.getByTestId('excel-import-dialog')).toHaveCount(0);
    await expect(page.getByText(/Could not read/)).toHaveCount(0);
    expect((await readingSeen(page)).stages).not.toContain('Preparing the preview…');

    // Escape stops it too.
    await watchReading(page, 'escape');
    await importExcel(page, 'plate-3-large.xlsx', bigWorkbook());
    await expect.poll(async () => (await readingSeen(page)).pressed, { timeout: 60_000 }).toBe(true);
    await expect(reading).toHaveCount(0);
    expect(workersStarted.filter((url) => /excel\.worker/.test(url))).toHaveLength(2);
    await expect.poll(() => excelWorkerRuns(page)).toBe(false);
    await page.waitForTimeout(1500);
    await expect(page.getByTestId('excel-import-dialog')).toHaveCount(0);
    expect((await readingSeen(page)).stages).not.toContain('Preparing the preview…');

    // The window is free for the next file straight away.
    await importExcel(page, 'plates.xlsx', smallWorkbook());
    const dialog = page.getByTestId('excel-import-dialog');
    await expect(dialog).toBeVisible();
    await expect(dialog.getByTestId('xi-result-head')).toHaveText('Will create 2 tables from 2 of 2 sheets');
    await dialog.getByTestId('xi-cancel').click();
    await expect(dialog).toHaveCount(0);
  });
});

test.describe('Import Excel: a small workbook, as before', () => {
  test('previews at once as the rules change and imports the tables the preview showed', async ({ page }) => {
    await openSample(page, 'dose-response-4pl');
    await importExcel(page, 'plates.xlsx', smallWorkbook());

    const dialog = page.getByTestId('excel-import-dialog');
    await expect(dialog).toBeVisible();
    await expect(page.getByTestId('excel-reading')).toHaveCount(0);
    // A small workbook is handed to the window, and the worker that read it is ended.
    await expect.poll(() => excelWorkerRuns(page)).toBe(false);
    await expect(dialog).toHaveAttribute('data-preview', 'ready');
    await expect(dialog.getByTestId('xi-result-head')).toHaveText('Will create 2 tables from 2 of 2 sheets');
    await expect(dialog.getByTestId('xi-result')).toContainText('Plate 1 · Column · 3 columns, 6 rows');

    // A title picked in the grid becomes a rule, and the preview follows in the same step.
    await dialog.getByTestId('xi-grid').locator('td', { hasText: /^Dose$/ }).click();
    await dialog.getByTestId('xi-pick-x').click();
    await expect(dialog.getByTestId('xi-result')).toContainText('Plate 1 · XY · 2 series, 6 rows');
    await dialog.getByTestId('xi-rule-1-rename').fill('Signal');
    await dialog.getByTestId('xi-rule-2-rename').fill('Signal');
    await expect(dialog.getByTestId('xi-result')).toContainText('Plate 1 · XY · 1 series × 2 replicates, 6 rows');
    await expect(dialog).toHaveAttribute('data-preview', 'ready');
    expect(await page.evaluate(() => document.querySelectorAll('[data-testid="xi-updating"]').length)).toBe(0);

    await dialog.getByTestId('xi-import-btn').click();
    await expect(dialog).toHaveCount(0);
    await expect(page.getByText('Imported 2 tables from plates.xlsx as panels of "plates"').first()).toBeVisible();

    await expect.poll(async () => (await savedTables(page, 'plates.xlsx')).length).toBe(2);
    const [first, second] = await savedTables(page, 'plates.xlsx');
    expect([first.name, first.kind, second.name, second.kind]).toEqual(['Plate 1', 'xy', 'Plate 2', 'xy']);
    expect(first.id).toMatch(/^xl-[0-9a-z]+-t1$/);
    expect(second.id).toBe(first.id.replace(/-t1$/, '-t2'));
    expect(first.xValues).toEqual([1, 2, 3, 4, 5, 6]);
    expect(first.series).toEqual([
      { id: `${first.id}-s1`, name: 'Signal', subcolumns: [[10, 20, 30, 40, 50, 60], [20, 40, 60, 80, 100, 120]] },
    ]);
    expect(second.series?.[0].subcolumns).toEqual([[15, 25, 35, 45, 55, 65], [25, 45, 65, 85, 105, 125]]);
  });

  test('a file that cannot be read says why and opens nothing', async ({ page }) => {
    await openSample(page, 'dose-response-4pl');
    await importExcel(page, 'old-plate.xls', Buffer.from('not a workbook'));
    await expect(
      page.getByText('Could not read "old-plate.xls": Old .xls workbooks cannot be read. Open the file in Excel and save it as .xlsx first.').first(),
    ).toBeVisible();
    await expect(page.getByTestId('excel-import-dialog')).toHaveCount(0);
    await expect(page.getByTestId('excel-reading')).toHaveCount(0);

    await importExcel(page, 'broken.xlsx', Buffer.from('not a workbook'));
    await expect(page.getByText(/Could not read "broken\.xlsx"/).first()).toBeVisible();
    await expect(page.getByTestId('excel-import-dialog')).toHaveCount(0);
  });
});
