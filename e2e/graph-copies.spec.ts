/**
 * Panel letters follow the order of the list beside the figure, which the user sets by hand; the space
 * below letters can be set; and a graph can be duplicated to show and test some of its groups. All data here is from the sample projects.
 */
import { clickMenu, expect, openSample, test, waitForDagSettled, type Page } from './support';

const board = (page: Page) => page.getByTestId('composer-artboard');
const status = (page: Page) => page.getByTestId('status-bar');
/** The panels of the open figure as the list on the left shows them: "letter name". */
const listed = (page: Page) =>
  page.locator('[data-panel-row] > .pn-row [data-testid^="tree-panel-"]').evaluateAll((els) => els.map((el) => (el.textContent ?? '').replace(/⋯/g, '').trim()));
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
  test('letters follow the list: a panel dragged or moved in the list takes another letter, and nothing moves on the page', async ({ page }) => {
    await openSample(page, 'showcase-multipanel', { layout: 'layout-fig1' });
    await expect(status(page)).toContainText('2 panels');
    const names = async () => (await listed(page)).map((t) => t.replace(/\s+/g, ' ').replace(/^([a-z]) ?/, '$1 ').replace(/ ?(XY|Nested|Column)$/, ''));

    // Low on the page first, then one higher up: letters go by the order added, not by place.
    await drop(page, 'low.svg', picture('#c2255c'), 0.8, 0.97);
    await expect(status(page)).toContainText('3 panels');
    await drop(page, 'higher.svg', picture('#1f6cb8'), 0.15, 0.55);
    await expect(status(page)).toContainText('4 panels');
    await expect.poll(names).toEqual(['a IC50 Dose-Response Curve', 'b Migration SuperPlot', 'c low.svg', 'd higher.svg']);
    const places = async () => (await saved(page))?.layouts[0].panels.map((p: { id: string; xMm: number; yMm: number }) => [p.id, p.xMm, p.yMm]);
    await expect.poll(async () => (await places())?.length).toBe(4);
    const before = await places();

    // Move up in the list: the two panels trade letters.
    const rows = page.locator('[data-panel-row] > .pn-row [data-testid^="tree-panel-"]');
    await rows.nth(3).click({ button: 'right' });
    await page.getByTestId('nav-ctx-move-up').click();
    await expect(page.getByText(/Now panel c/)).toBeVisible();
    await expect.poll(names).toEqual(['a IC50 Dose-Response Curve', 'b Migration SuperPlot', 'c higher.svg', 'd low.svg']);

    // Dragged to the top of the list, past all others at once.
    const from = (await rows.nth(3).boundingBox())!;
    const top = (await rows.nth(0).boundingBox())!;
    await page.mouse.move(from.x + 40, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(from.x + 40, from.y - 12, { steps: 4 });
    await page.mouse.move(top.x + 40, top.y + 2, { steps: 8 });
    await expect(page.getByTestId('panel-drop-line')).toBeVisible();
    await page.mouse.up();
    await expect(page.getByText(/Now panel a/)).toBeVisible();
    await expect.poll(names).toEqual(['a low.svg', 'b IC50 Dose-Response Curve', 'c Migration SuperPlot', 'd higher.svg']);
    // Still on the figure page: the drop did not open the panel. Nothing moved on the page.
    await expect(status(page)).toContainText('4 panels');
    await expect.poll(places).toEqual(before);

    // Escape gives up a drag.
    const again = (await rows.nth(0).boundingBox())!;
    await page.mouse.move(again.x + 40, again.y + again.height / 2);
    await page.mouse.down();
    await page.mouse.move(again.x + 40, again.y + 60, { steps: 6 });
    await expect(page.getByTestId('panel-drop-line')).toBeVisible();
    await page.keyboard.press('Escape');
    await page.mouse.up();
    await expect(page.getByTestId('panel-drop-line')).toHaveCount(0);
    await expect.poll(names).toEqual(['a low.svg', 'b IC50 Dose-Response Curve', 'c Migration SuperPlot', 'd higher.svg']);

    // On request: letters by place (rows from the top, left to right). Undo steps back.
    await page.locator('[data-testid^="nav-layouts-"]').first().click({ button: 'right' });
    await page.getByTestId('nav-ctx-letter-by-place').click();
    await expect(page.getByText(/Lettered the panels of .* by their place/)).toBeVisible();
    await expect.poll(async () => (await names()).slice(0, 2)).toEqual(['a IC50 Dose-Response Curve', 'b Migration SuperPlot']);
    await expect.poll(places).toEqual(before);
    await page.keyboard.press('Control+z');
    await expect.poll(names).toEqual(['a low.svg', 'b IC50 Dose-Response Curve', 'c Migration SuperPlot', 'd higher.svg']);
    await page.keyboard.press('Control+z');
    await expect.poll(names).toEqual(['a IC50 Dose-Response Curve', 'b Migration SuperPlot', 'c higher.svg', 'd low.svg']);
  });

  test('space below panel letters: the content of a picture panel starts lower, the panel stays where it is', async ({ page }) => {
    await openSample(page, 'showcase-multipanel', { layout: 'layout-fig1' });
    await drop(page, 'low.svg', picture('#c2255c'), 0.8, 0.97);
    await expect(status(page)).toContainText('3 panels');
    const drawn = () => board(page).locator('svg.sc-scene-svg [fill="#c2255c"]').first().boundingBox();
    const frame = async () => (await saved(page))?.layouts[0].panels.map((p: { xMm: number; yMm: number; widthMm: number; heightMm: number }) => [p.xMm, p.yMm, p.widthMm, p.heightMm]);
    await expect.poll(async () => (await frame())?.length).toBe(3);
    const before = (await drawn())!;
    const frames = await frame();

    await page.getByTestId('composer-spacing-btn').click();
    const field = page.getByTestId('figure-label-padding');
    await expect(field).toHaveValue('0');
    await field.fill('3');
    await field.press('Enter');
    await expect.poll(async () => (await saved(page))?.layouts[0].labelPaddingMm).toBe(3);
    await expect.poll(async () => ((await drawn())!.y - before.y) / (before.height / 16)).toBeGreaterThan(1.5);
    const after = (await drawn())!;
    // Lower, and its bottom edge where it was: the panel did not move or grow.
    expect(Math.abs(after.y + after.height - (before.y + before.height))).toBeLessThan(1.5);
    expect(await frame()).toEqual(frames);

    // Out of the number box first, where Ctrl+Z belongs to the typing.
    await status(page).click();
    await page.keyboard.press('Control+z');
    await expect.poll(async () => (await saved(page))?.layouts[0].labelPaddingMm).toBeUndefined();
    await expect.poll(async () => Math.abs((await drawn())!.y - before.y)).toBeLessThan(0.6);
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
