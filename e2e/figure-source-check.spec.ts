/**
 * Where a panel comes from (the Source lines in its properties) and File ▸ Check Project.
 * Uses the app's own sample project; nothing here is real data.
 */
import { clickMenu, expect, openSample, test, type Page } from './support';

async function openFigure(page: Page) {
  await openSample(page, 'showcase-multipanel', { layout: 'layout-fig1' });
  await expect(page.getByTestId('figure-composer')).toBeVisible();
}

const shot = async (page: Page, name: string) => {
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}.png` });
};

const sourceLine = (page: Page, label: string) =>
  page.getByTestId('panel-source').locator(`[data-testid="panel-source-line"][data-label="${label}"]`);

test.describe('Source of a panel', () => {
  test('the properties of a graph panel name its graph, table, values and fit, and each name opens its sheet', async ({ page }) => {
    await openFigure(page);
    await page.getByTestId('composer-panel-panel-a').click();
    await page.getByTestId('composer-panel-properties').click();
    await expect(page.getByTestId('panel-source')).toBeVisible();

    await expect(sourceLine(page, 'Graph')).toContainText('IC50 Dose-Response Curve');
    await expect(sourceLine(page, 'Table')).toHaveCount(1);
    await expect(sourceLine(page, 'Values')).toContainText(/^Values\s*\d+ shown, (none|\d+) excluded$/);
    const fit = sourceLine(page, 'Fit').first();
    await expect(fit).toContainText('Converged');
    await expect(fit).toContainText(/\d+ points/);
    await expect(fit).toContainText('Weighting: None (every point has weight 1)');
    // A sound fit is not marked as something to look at.
    await expect(fit).toHaveAttribute('data-tone', '');
    await shot(page, 'source-card');

    // The table's name leads to the table.
    const tableName = (await sourceLine(page, 'Table').locator('dd').innerText()).trim();
    await page.getByTestId('panel-source-open-tables').click();
    await expect(page.getByTestId('figure-composer')).toBeHidden();
    await expect(page.locator('.pn-row[aria-selected="true"]').filter({ hasText: tableName }).first()).toBeVisible();
  });

  test('the fit\u2019s name leads to the analysis', async ({ page }) => {
    await openFigure(page);
    await page.getByTestId('composer-panel-panel-a').click();
    await page.getByTestId('composer-panel-properties').click();
    await page.getByTestId('panel-source-open-analyses').first().click();
    await expect(page.getByTestId('figure-composer')).toBeHidden();
    await expect(page.locator('.pn-row[aria-selected="true"]').filter({ hasText: '4PL Variable Slope Fit' }).first()).toBeVisible();
  });

  test('the second panel has its own source', async ({ page }) => {
    await openFigure(page);
    await page.getByTestId('composer-panel-panel-b').click();
    await page.getByTestId('composer-panel-properties').click();
    await expect(sourceLine(page, 'Graph')).toHaveCount(1);
    await expect(sourceLine(page, 'Graph')).not.toContainText('IC50 Dose-Response Curve');
    await expect(sourceLine(page, 'Analysis').first()).toBeVisible();
  });
});

test.describe('Check Project', () => {
  test('File > Check Project lists each figure with its issues, and a line shows its panel', async ({ page }) => {
    await openFigure(page);
    // Start somewhere else, so "Show panel" has to bring the figure back.
    await page.getByTestId('composer-panel-panel-a').click();
    await page.getByTestId('composer-panel-properties').click();
    await page.getByTestId('panel-source-open-tables').click();
    await expect(page.getByTestId('figure-composer')).toBeHidden();

    await clickMenu(page, 'File', 'Check Project…');
    const summary = page.getByTestId('project-check-summary');
    await expect(summary).not.toHaveText('Checking…');
    await expect(summary).toHaveText(/No problems found|\d+ (error|warning|note)/);
    const figures = page.getByTestId('project-check-figure');
    expect(await figures.count()).toBeGreaterThan(0);
    await shot(page, 'check-project');

    const show = page.getByTestId('project-check-show').first();
    if (await show.count()) {
      await show.click();
      await expect(page.getByTestId('project-check-summary')).toBeHidden();
    } else {
      await page.keyboard.press('Escape');
    }
  });
});
