/**
 * The data table: whole rows and columns are picked on the row numbers and the column headers,
 * and a block is copied and pasted with the titles of its columns.
 */
import type { Locator, Page } from '@playwright/test';
import { clickMenu, expect, test, waitForDagSettled } from './support';

const grid = (page: Page) => page.getByTestId('data-grid').last();
const cell = (page: Page, row: number, col: number) =>
  grid(page).locator(`td.sc-grid-cell[data-cell="${row}:${col}"]`);
const columnHead = (page: Page, col: number) => grid(page).locator(`th.sc-grid-th-sub[data-col="${col}"]`);
const rowNumber = (page: Page, row: number) => grid(page).locator(`td.sc-grid-row-idx[data-row="${row}"]`);
const titles = (page: Page) => grid(page).locator('[data-testid^="grid-group-header-"]');
const toast = (page: Page) => page.getByTestId('studio-toast');
const selection = (page: Page) => grid(page).getByTestId('grid-selection-ref');

async function newColumnTable(page: Page) {
  await clickMenu(page, 'Insert', 'New Data Table (not in a figure)…');
  const modal = page.getByTestId('new-table-modal');
  await expect(modal).toBeVisible();
  await modal.getByTestId('table-archetype-column').click();
  await modal.getByTestId('new-table-create-btn').click();
  await expect(modal).toBeHidden();
  await waitForDagSettled(page);
  await expect(grid(page)).toBeVisible();
}

/** Ctrl+V with this text on the clipboard, as the table sees it. */
async function paste(page: Page, text: string) {
  await grid(page).locator('.sc-grid-viewport').evaluate((el, t) => {
    const dt = new DataTransfer();
    dt.setData('text/plain', t);
    el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
  }, text);
  await waitForDagSettled(page);
}

async function column(page: Page, col: number, rows: number): Promise<string[]> {
  const out: string[] = [];
  for (let r = 0; r < rows; r++) out.push(((await cell(page, r, col).textContent()) ?? '').trim());
  return out;
}

/** What is on the clipboard; Windows hands text back with its own line ends. */
const clipboard = (page: Page) => page.evaluate(() => navigator.clipboard.readText()).then((t) => t.replace(/\r\n/g, '\n'));

const picked = async (heads: Locator[]) => Promise.all(heads.map((h) => h.evaluate((el) => el.classList.contains('picked'))));

test.describe('selecting, copying and pasting in the data table', () => {
  test('pasted cells bring their column titles; columns are picked on their headers and copied with them', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.goto('/');
    await waitForDagSettled(page);
    await newColumnTable(page);

    // From a spreadsheet: a row of names, then the values.
    await cell(page, 0, 0).click();
    await paste(page, 'Control\tDrug\tWashout\r\n1\t4\t7\r\n2\t5\t8\r\n3\t6\t9\r\n');
    await expect(toast(page)).toContainText('Pasted 3 rows × 3 columns');
    await expect(toast(page)).toContainText('with the column titles');
    await expect(titles(page).nth(0)).toContainText('Control');
    await expect(titles(page).nth(1)).toContainText('Drug');
    await expect(titles(page).nth(2)).toContainText('Washout');
    expect(await column(page, 0, 3)).toEqual(['1', '2', '3']);
    expect(await column(page, 2, 3)).toEqual(['7', '8', '9']);
    // What was pasted is selected, from its top left cell.
    await expect(selection(page)).toHaveText('R1–R3 · 3 cols');

    // A press on a column header picks the column; Ctrl adds one that is not next to it.
    await columnHead(page, 0).click();
    await expect(selection(page)).toHaveText('R1–R3 · 1 col');
    await columnHead(page, 2).click({ modifiers: ['ControlOrMeta'] });
    expect(await picked([columnHead(page, 0), columnHead(page, 1), columnHead(page, 2)])).toEqual([true, false, true]);
    await expect(selection(page)).toHaveText('R1–R3 · 2 cols');
    await expect(cell(page, 1, 0)).toHaveAttribute('data-in-range', 'true');
    await expect(cell(page, 1, 2)).toHaveAttribute('data-in-range', 'true');
    await expect(cell(page, 1, 1)).not.toHaveAttribute('data-in-range', 'true');

    // Whole columns are copied with their titles.
    await page.keyboard.press('ControlOrMeta+c');
    await expect(toast(page)).toContainText('Copied 3 rows × 2 columns with their titles');
    await expect.poll(() => clipboard(page)).toBe('Control\tWashout\n1\t7\n2\t8\n3\t9');

    // Into another table: titles and values arrive together.
    await newColumnTable(page);
    await cell(page, 0, 0).click();
    await paste(page, 'Control\tWashout\n1\t7\n2\t8\n3\t9');
    await expect(titles(page).nth(0)).toContainText('Control');
    await expect(titles(page).nth(1)).toContainText('Washout');
    expect(await column(page, 1, 3)).toEqual(['7', '8', '9']);

    // A block of cells is copied bare; asked for, it goes with its titles too.
    await cell(page, 1, 0).click();
    await cell(page, 2, 1).click({ modifiers: ['Shift'] });
    await page.keyboard.press('ControlOrMeta+c');
    await expect(toast(page)).toContainText('Copied 2 rows × 2 columns');
    await expect.poll(() => clipboard(page)).toBe('2\t8\n3\t9');
    await cell(page, 1, 0).click({ button: 'right' });
    await expect(page.getByTestId('grid-context-menu')).toBeVisible();
    // Inside the selection, the right-click keeps it.
    await expect(selection(page)).toHaveText('R2–R3 · 2 cols');
    await page.getByTestId('ctx-copy-titles').click();
    await expect.poll(() => clipboard(page)).toBe('Control\tWashout\n2\t8\n3\t9');

    // Lower down, the columns keep their titles and take the values.
    await cell(page, 3, 0).click();
    await paste(page, 'Other\tNames\n40\t70');
    await expect(toast(page)).toContainText('the columns here keep their titles');
    await expect(titles(page).nth(0)).toContainText('Control');
    expect(await column(page, 0, 4)).toEqual(['1', '2', '3', '40']);
  });

  test('rows are picked on their numbers; a paste starts at the top left of the selection; one value fills it', async ({ page }) => {
    await page.goto('/');
    await waitForDagSettled(page);
    await newColumnTable(page);
    await cell(page, 0, 0).click();
    await paste(page, '1\t4\t7\n2\t5\t8\n3\t6\t9\n10\t11\t12');
    await expect(toast(page)).toContainText('Pasted 4 rows × 3 columns');

    // Row numbers: press one, Shift+press another, and the rows between are picked.
    await rowNumber(page, 1).click();
    await expect(selection(page)).toHaveText('R2 · 3 cols');
    await rowNumber(page, 2).click({ modifiers: ['Shift'] });
    expect(await picked([rowNumber(page, 0), rowNumber(page, 1), rowNumber(page, 2), rowNumber(page, 3)])).toEqual([false, true, true, false]);
    await expect(selection(page)).toHaveText('R2–R3 · 3 cols');
    await page.keyboard.press('Delete');
    await expect(toast(page)).toContainText('Cleared 6 cells');
    expect(await column(page, 1, 4)).toEqual(['4', '', '', '11']);
    await page.keyboard.press('ControlOrMeta+z');
    await waitForDagSettled(page);
    expect(await column(page, 1, 4)).toEqual(['4', '5', '6', '11']);

    // Dragged from the bottom right up to the top left: the paste still starts at the top left.
    const from = (await cell(page, 2, 2).boundingBox())!;
    const to = (await cell(page, 1, 1).boundingBox())!;
    await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 5 });
    await page.mouse.up();
    await expect(selection(page)).toHaveText('R2–R3 · 2 cols');
    await paste(page, '91\t92\n93\t94');
    expect(await column(page, 1, 4)).toEqual(['4', '91', '93', '11']);
    expect(await column(page, 2, 4)).toEqual(['7', '92', '94', '12']);

    // One copied value fills every selected cell.
    await cell(page, 0, 0).click();
    await cell(page, 1, 1).click({ modifiers: ['Shift'] });
    await paste(page, '5');
    await expect(toast(page)).toContainText('Filled 4 cells');
    expect(await column(page, 0, 3)).toEqual(['5', '5', '3']);
    expect(await column(page, 1, 3)).toEqual(['5', '5', '93']);

    // The corner, or Ctrl+A, takes all the data; Ctrl+Shift+Down runs to the end of the values.
    await grid(page).getByTestId('grid-select-all').click();
    await expect(selection(page)).toHaveText('R1–R4 · 3 cols');
    await cell(page, 0, 2).click();
    await page.keyboard.press('ControlOrMeta+Shift+ArrowDown');
    await expect(selection(page)).toHaveText('R1–R4 · 1 col');

    // The menu on a column header is about the column: no row to delete there.
    await columnHead(page, 1).click({ button: 'right' });
    await expect(page.getByTestId('ctx-copy')).toContainText('Copy 1 Column with Titles');
    await expect(page.getByTestId('ctx-delete-row')).toHaveCount(0);
    await page.getByTestId('ctx-cut').click();
    await expect(toast(page)).toContainText('Cut 4 rows × 1 column with its title');
    expect(await column(page, 1, 4)).toEqual(['', '', '', '']);
  });
});
