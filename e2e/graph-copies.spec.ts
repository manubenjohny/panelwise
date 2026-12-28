/**
 * Panel letters follow the place of a panel on a figure arranged by hand, and a graph can be
 * duplicated to show and test some of its groups. All data here is from the sample projects.
 */
import { clickMenu, expect, openSample, test, waitForDagSettled, type Page } from './support';

const board = (page: Page) => page.getByTestId('composer-artboard');
const status = (page: Page) => page.getByTestId('status-bar');
/** The panels of the open figure as the list on the left shows them: "letter name". */
const listed = (page: Page) =>
  page.locator('[data-testid^="tree-panel-"]').evaluateAll((els) => els.map((el) => (el.textContent ?? '').replace(/⋯/g, '').trim()));
const picture = (fill: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="30mm" height="20mm" viewBox="0 0 30 20"><rect x="2" y="2" width="26" height="16" fill="${fill}"/></svg>`;

async function drop(page: Page, name: string, svg: string, x: number, y: number) {
  await board(page).evaluate(
    (el, [fileName, text, fx, fy]) => {
      const dt = new DataTransfer();
      dt.items.add(new File([text], fileName, { type: 'image/svg+xml' }));
      const b = el.getBoundingClientRect();
      const at = { clientX: b.left + b.width * fx, clientY: b.top + b.height * fy, bubbles: true, cancelable: true, dataTransfer: dt };
      el.dispatchEvent(new DragEvent('dragover', at));
      el.dispatchEvent(new DragEvent('drop', at));
    },
    [name, svg, x, y] as const,
  );
}
/** The project as the app keeps it between sessions. */
const saved = (page: Page) => page.evaluate(() => JSON.parse(localStorage.getItem('sigcurve:workspace:v1') ?? 'null'));

test.describe('panel letters and graph copies', () => {
  test('a panel added later takes the letter of where it sits; the list and Undo follow', async ({ page }) => {
    await openSample(page, 'showcase-multipanel', { layout: 'layout-fig1' });
    await expect(status(page)).toContainText('2 panels');

    // Low on the page first, then one higher up: the later panel is read before the earlier one.
    await drop(page, 'low.svg', picture('#c2255c'), 0.8, 0.97);
    await expect(status(page)).toContainText('3 panels');
    await expect.poll(() => listed(page)).toContainEqual(expect.stringMatching(/^c\s*low\.svg/));
    await drop(page, 'higher.svg', picture('#1f6cb8'), 0.15, 0.55);
    await expect(status(page)).toContainText('4 panels');
    await expect.poll(async () => (await listed(page)).slice(-2).map((t) => t.replace(/\s+/g, ' '))).toEqual([
      expect.stringMatching(/^c ?higher\.svg/),
      expect.stringMatching(/^d ?low\.svg/),
    ]);

    await page.keyboard.press('Control+z');
    await expect(status(page)).toContainText('3 panels');
    await expect.poll(() => listed(page)).toContainEqual(expect.stringMatching(/^c\s*low\.svg/));
  });

  test('the picked panel of a figure is duplicated from the Edit menu and from the list; Undo takes the copy away', async ({ page }) => {
    await openSample(page, 'showcase-multipanel', { layout: 'layout-fig1' });
    await expect(status(page)).toContainText('2 panels');
    await page.locator('[data-testid="composer-panel-panel-b"].sc-overlay-hit').click();
    await clickMenu(page, 'Edit', 'Duplicate Selected Panel');
    await expect(page.getByText(/Duplicated "Migration SuperPlot" as panel c of/)).toBeVisible();
    await expect(status(page)).toContainText('3 panels');
    await expect.poll(() => listed(page)).toContainEqual(expect.stringMatching(/^c\s*Migration SuperPlot \(Copy\)/));

    await page.getByTestId('tree-panel-panel-a').click({ button: 'right' });
    await page.getByTestId('nav-ctx-duplicate-panel').click();
    await expect(status(page)).toContainText('4 panels');
    // Each copy is a graph of its own, of the same data.
    await expect
      .poll(async () => {
        const ws = await saved(page);
        return (ws?.plots ?? []).filter((p: { name: string }) => / \(Copy\)$/.test(p.name)).map((p: { sourceId: string; ownAnalyses?: boolean }) => [p.sourceId, p.ownAnalyses]);
      })
      .toEqual([
        [expect.any(String), true],
        [expect.any(String), true],
      ]);

    await page.keyboard.press('Control+z');
    await expect(status(page)).toContainText('3 panels');
    await page.keyboard.press('Control+z');
    await expect(status(page)).toContainText('2 panels');
    await expect.poll(async () => (await saved(page))?.plots.map((p: { ownAnalyses?: boolean }) => Boolean(p.ownAnalyses))).toEqual([false, false]);
  });

  test('a duplicated graph is a panel of its own: Analyze starts from the groups it shows and the test stays with it', async ({ page }) => {
    await openSample(page, 'qpcr-quantstudio', { plot: 'plot-qpcr-il6' });
    const place = page.getByTestId('sheet-place-in-figure');
    if (await place.isVisible().catch(() => false)) {
      await place.click();
      await waitForDagSettled(page);
    }

    await clickMenu(page, 'Edit', 'Duplicate Graph');
    await expect(page.getByText(/Duplicated "IL6 qPCR Fold-Change"/).first()).toBeVisible();
    await waitForDagSettled(page);

    // The copy: hide its first group.
    await page.getByTestId('inspector-tab-style').click();
    await page.getByTestId('series-visible-0').scrollIntoViewIfNeeded();
    await page.getByTestId('series-visible-0').click();
    await waitForDagSettled(page);

    // Analyze opens on the graph's own table, with the groups it shows ticked.
    await page.getByTestId('toolbar-analyze-btn').click();
    await expect(page.getByTestId('ad-table')).toHaveValue('tbl-qpcr-il6');
    const ticks = await page.getByTestId('ad-sets').locator('input[type="checkbox"]').evaluateAll((els) => els.map((el) => (el as HTMLInputElement).checked));
    expect(ticks.length).toBeGreaterThanOrEqual(3);
    expect(ticks).toEqual([false, ...ticks.slice(1).map(() => true)]);
    await expect(page.getByTestId('ad-from-graph')).toContainText(`the ${ticks.length - 1} shown on graph`);

    await page.getByTestId('ad-entry-descriptive').click();
    await page.getByTestId('analyze-run-btn').click();
    await page.getByTestId('ap-ok').click();
    await waitForDagSettled(page);

    // The test belongs to the copy, for its groups; the first graph keeps what it had.
    await expect
      .poll(async () => {
        const ws = await saved(page);
        const copy = ws?.plots.find((p: { name: string }) => p.name === 'IL6 qPCR Fold-Change (Copy)');
        const first = ws?.plots.find((p: { id: string }) => p.id === 'plot-qpcr-il6');
        const made = ws?.analyses.find((a: { id: string }) => a.id !== 'an-qpcr-anova');
        return {
          copyOwn: copy?.ownAnalyses,
          copyDraws: copy?.analysisIds.length,
          copyHasNew: Boolean(made && copy?.analysisIds.includes(made.id)),
          firstOwn: first?.ownAnalyses,
          firstDraws: first?.analysisIds,
          groupsTested: made?.spec.columnIds?.length,
          samePlace: ws?.layouts.some((l: { panels: Array<{ plotId: string }> }) => l.panels.some((q) => q.plotId === copy?.id)) === ws?.layouts.some((l: { panels: Array<{ plotId: string }> }) => l.panels.some((q) => q.plotId === 'plot-qpcr-il6')),
        };
      })
      .toEqual({ copyOwn: true, copyDraws: 2, copyHasNew: true, firstOwn: true, firstDraws: ['an-qpcr-anova'], groupsTested: ticks.length - 1, samePlace: true });
  });
});
