/**
 * File ▸ Lab Template…: save a graph's style (and saved Excel import settings) as one small file,
 * open such a file and use it. Uses the app's own sample project; nothing here is real data.
 */
import { readFile } from 'node:fs/promises';
import { clickMenu, expect, openSample, test, type Page } from './support';

const EXCEL_KEY = 'sigcurve:excel-recipes:v1';

const shot = async (page: Page, name: string) => {
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}.png` });
};

/** A made-up saved Excel import setting, as the Excel import window keeps them. */
const savedImport = (name: string) => ({
  version: 1,
  name,
  sheets: { include: 'all', pattern: '' },
  layout: 'columns',
  headerRow: 'auto',
  labelColumn: 'auto',
  fields: [],
  stopAtBlank: true,
  tableKind: 'column',
  combine: 'separate',
});

async function openDialog(page: Page) {
  await clickMenu(page, 'File', 'Lab Template…');
  await expect(page.getByTestId('lab-template-dialog')).toBeVisible();
}

test.describe('Lab template', () => {
  test('saves the style of a graph as a file that holds no data, and uses it again', async ({ page }) => {
    await openSample(page, 'showcase-multipanel', { plot: 'plot-ic50' });
    await openDialog(page);

    await page.getByTestId('lab-template-name').fill('House style');
    await expect(page.getByTestId('lab-template-style-on')).toBeChecked();
    await expect(page.getByTestId('lab-template-style-words')).toContainText('Axis titles and the names of data sets are not saved');
    await shot(page, 'lab-template');

    const [download] = await Promise.all([page.waitForEvent('download'), page.getByTestId('lab-template-save').click()]);
    expect(download.suggestedFilename()).toBe('House-style.panelwise-template.json');
    const text = await readFile((await download.path())!, 'utf8');
    const saved = JSON.parse(text);
    expect(saved.format).toBe('panelwise-lab-template');
    expect(saved.name).toBe('House style');
    expect(saved.graphStyle.fontSizePt ?? saved.graphStyle.widthMm).toBeTruthy();
    // No axis title, no table or data set name of the sample project.
    for (const word of ['Inhibitor', 'Viability', 'Compound', 'Kinase', 'IC50']) expect(text, word).not.toContain(word);
    expect(saved.graphStyle.xAxis?.title).toBeUndefined();
    await expect(page.getByTestId('lab-template-saved')).toContainText('House-style.panelwise-template.json');

    // The same file, opened as a colleague would.
    await page.getByTestId('lab-template-file').setInputFiles({ name: 'House-style.panelwise-template.json', mimeType: 'application/json', buffer: Buffer.from(text) });
    await expect(page.getByTestId('lab-template-opened')).toContainText('House style');
    await expect(page.getByTestId('lab-template-use-style')).toBeChecked();
    await page.getByTestId('lab-template-use').click();
    await expect(page.getByTestId('lab-template-done')).toContainText('Paste style gives it to a graph');

    // One click gives the style to every graph of the project, as one undoable step.
    await page.getByTestId('lab-template-apply-all').click();
    await expect(page.getByText(/applied style to all \d+ graphs?/).first()).toBeVisible();
  });

  test('adds a template\u2019s Excel import settings to the ones saved here', async ({ page }) => {
    await openSample(page, 'showcase-multipanel');
    await page.evaluate(([key, list]) => localStorage.setItem(key, list), [EXCEL_KEY, JSON.stringify([savedImport('Counter'), savedImport('Old reader')])] as const);
    await openDialog(page);
    await expect(page.getByTestId('lab-template-import-on')).toHaveCount(2);

    const template = {
      format: 'panelwise-lab-template',
      version: 1,
      name: 'Readers',
      excelImports: [{ ...savedImport('Counter'), stopAtBlank: false }, savedImport('Plate reader')],
    };
    await page.getByTestId('lab-template-file').setInputFiles({ name: 'readers.panelwise-template.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(template)) });
    await expect(page.getByTestId('lab-template-opened')).toContainText('2 Excel import settings');
    await expect(page.getByTestId('lab-template-use-style')).toHaveCount(0);
    await page.getByTestId('lab-template-use').click();
    await expect(page.getByTestId('lab-template-done')).toContainText('2 Excel import settings added (1 of the same name replaced)');

    const stored = await page.evaluate((key) => JSON.parse(localStorage.getItem(key) ?? '[]'), EXCEL_KEY);
    expect(stored.map((r: { name: string }) => r.name)).toEqual(['Counter', 'Old reader', 'Plate reader']);
    expect(stored[0].stopAtBlank).toBe(false);
  });

  test('a file that is not a template is refused in plain words and changes nothing', async ({ page }) => {
    await openSample(page, 'showcase-multipanel');
    await openDialog(page);
    await page.getByTestId('lab-template-file').setInputFiles({ name: 'notes.json', mimeType: 'application/json', buffer: Buffer.from('{"hello":"there"}') });
    await expect(page.getByTestId('lab-template-error')).toHaveText('This file is not a lab template.');
    await expect(page.getByTestId('lab-template-opened')).toHaveCount(0);
    expect(await page.evaluate((key) => localStorage.getItem(key), EXCEL_KEY)).toBeNull();
  });
});
