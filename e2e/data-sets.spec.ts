/**
 * The Data Sets list of a graph (drag, hide, name, style, apply to all) and moving a group on the
 * graph itself, through the inspector and the canvas.
 */
import { expect, openSample, sceneSvg, test, waitForDagSettled, type Page } from './support';

const row = (page: Page, i: number) => page.getByTestId(`series-style-row-${i}`);
const listed = (page: Page) => page.locator('.sc-dataset-name > span:first-child').allTextContents();
/** Names of the groups under the axis, left to right. */
async function drawn(page: Page, names: string[]) {
  return sceneSvg(page).evaluate((svg, all) => {
    const at = [...svg.querySelectorAll('text')].filter((t) => all.includes(t.textContent ?? ''));
    return at.sort((a, b) => a.getBoundingClientRect().left - b.getBoundingClientRect().left).map((t) => t.textContent);
  }, names);
}
/** Marks of one kind: their fill, outline and outline width. */
const marks = (page: Page, role: string) =>
  sceneSvg(page).locator(`[data-role="${role}"]`).evaluateAll((els) => els.map((el) => ({ fill: el.getAttribute('fill'), stroke: el.getAttribute('stroke'), width: Number(el.getAttribute('stroke-width')) })));

async function openBars(page: Page) {
  await openSample(page, 'qpcr-quantstudio', { plot: 'plot-qpcr-il6' });
  await page.getByTestId('inspector-tab-style').click();
  await page.getByTestId('rep-bar_points_sd').click();
  await waitForDagSettled(page);
}
async function drag(page: Page, from: { x: number; y: number }, to: { x: number; y: number }) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move((from.x + to.x) / 2, (from.y + to.y) / 2, { steps: 5 });
  await page.mouse.move(to.x, to.y, { steps: 5 });
}
async function centre(page: Page, testId: string) {
  const el = page.getByTestId(testId);
  await el.scrollIntoViewIfNeeded();
  const b = (await el.boundingBox())!;
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
}

test.describe('data sets of a graph', () => {
  test('a row dragged in the list moves its group anywhere; the keyboard, Reverse, Table order and Undo work too', async ({ page }) => {
    await openBars(page);
    const names = await listed(page);
    expect(names.length).toBeGreaterThanOrEqual(3);
    expect(await drawn(page, names)).toEqual(names);

    // The last row to the top, past all others at once.
    const last = names.length - 1;
    await row(page, 0).scrollIntoViewIfNeeded();
    const to = (await row(page, 0).boundingBox())!;
    await drag(page, await centre(page, `series-drag-${last}`), { x: to.x + 20, y: to.y + 2 });
    await expect(page.getByTestId('series-drop-line')).toBeVisible();
    await page.mouse.up();
    await waitForDagSettled(page);
    const moved = [names[last], ...names.slice(0, last)];
    expect(await listed(page)).toEqual(moved);
    expect(await drawn(page, names)).toEqual(moved);

    // Escape gives up a drag.
    await drag(page, await centre(page, 'series-drag-0'), await centre(page, `series-drag-${last}`));
    await page.keyboard.press('Escape');
    await page.mouse.up();
    expect(await listed(page)).toEqual(moved);

    // The name drags too, without opening the row; a click opens it.
    await drag(page, await centre(page, 'series-open-0'), await centre(page, `series-open-${last}`));
    await page.mouse.move(to.x + 60, (await row(page, last).boundingBox())!.y + 26);
    await page.mouse.up();
    await waitForDagSettled(page);
    expect(await listed(page)).toEqual(names);
    await expect(page.locator('[data-testid^="series-settings-"]')).toHaveCount(0);
    await page.keyboard.press('Control+z');
    await waitForDagSettled(page);
    expect(await listed(page)).toEqual(moved);

    await page.getByTestId('series-drag-0').focus();
    await page.keyboard.press('ArrowDown');
    await waitForDagSettled(page);
    expect(await listed(page)).toEqual([moved[1], moved[0], ...moved.slice(2)]);

    await page.getByTestId('series-order-reset').click();
    await waitForDagSettled(page);
    expect(await drawn(page, names)).toEqual(names);
    await page.getByTestId('series-order-reverse').click();
    await waitForDagSettled(page);
    expect(await drawn(page, names)).toEqual([...names].reverse());
    await page.keyboard.press('Control+z');
    await waitForDagSettled(page);
    expect(await drawn(page, names)).toEqual(names);
  });

  test('a bar dragged on the graph takes a new place; a click alone moves nothing; a double-click opens its settings', async ({ page }) => {
    await openBars(page);
    const names = await listed(page);
    const bars = sceneSvg(page).locator('[data-role="bar"]');
    const at = async (i: number) => {
      const b = (await bars.nth(i).boundingBox())!;
      return { x: b.x + b.width / 2, y: b.y + b.height - 3, w: b.width };
    };
    const first = await at(0);
    const third = await at(2);
    await page.mouse.click(first.x, first.y);
    expect(await listed(page)).toEqual(names);

    await drag(page, first, { x: third.x + third.w / 2, y: third.y });
    await expect(page.getByTestId('group-drop-line')).toBeAttached();
    await page.mouse.up();
    await waitForDagSettled(page);
    const moved = [names[1], names[2], names[0], ...names.slice(3)];
    expect(await drawn(page, names)).toEqual(moved);
    expect(await listed(page)).toEqual(moved);

    // Dropped where it stood: nothing changes, and there is no line to drop at.
    const again = await at(1);
    await drag(page, again, { x: again.x + 8, y: again.y });
    await expect(page.getByTestId('group-drag')).toBeAttached();
    await expect(page.getByTestId('group-drop-line')).toHaveCount(0);
    await page.mouse.up();
    expect(await drawn(page, names)).toEqual(moved);

    const second = await at(1);
    await page.mouse.dblclick(second.x, second.y);
    await expect(page.getByTestId('series-settings-1')).toBeVisible();
  });

  test('a hidden group leaves the graph and stays in the list; the last one cannot be hidden', async ({ page }) => {
    await openBars(page);
    const names = await listed(page);
    const colours = (await marks(page, 'bar')).map((b) => b.fill);
    await page.getByTestId('series-visible-0').click();
    await waitForDagSettled(page);
    expect(await drawn(page, names)).toEqual(names.slice(1));
    expect(await listed(page)).toEqual(names);
    // The others keep their colours.
    expect((await marks(page, 'bar')).map((b) => b.fill)).toEqual(colours.slice(1));
    for (let i = 1; i < names.length - 1; i++) await page.getByTestId(`series-visible-${i}`).click();
    await waitForDagSettled(page);
    await expect(page.getByTestId(`series-visible-${names.length - 1}`)).toBeDisabled();
    await page.getByTestId('series-show-all').click();
    await waitForDagSettled(page);
    expect(await drawn(page, names)).toEqual(names);
  });

  test('a bar takes its own fill, outline and error bar; Apply to all gives them to every group, each keeping its colour', async ({ page }) => {
    await openBars(page);
    const before = await marks(page, 'bar');
    await page.getByTestId('series-open-1').click();
    await page.getByTestId('series-bar-open-1').click();
    await page.getByTestId('series-bar-edge-width-1').fill('2');
    await page.getByTestId('series-bar-edge-width-1').press('Enter');
    await page.getByTestId('series-error-color-1').fill('#ff0000');
    await waitForDagSettled(page);
    const one = await marks(page, 'bar');
    expect(one[1].fill).toBe('none');
    expect(one[1].width).toBeCloseTo((2 * 25.4) / 72, 2);
    expect([one[0], ...one.slice(2)]).toEqual([before[0], ...before.slice(2)]);
    expect((await marks(page, 'error-bar')).some((e) => e.stroke === '#ff0000')).toBe(true);

    await page.getByTestId('series-apply-symbol-1').click();
    await waitForDagSettled(page);
    const all = await marks(page, 'bar');
    expect(all.every((b) => b.fill === 'none' && Math.abs(b.width - one[1].width) < 1e-6)).toBe(true);
    expect(new Set(all.map((b) => b.stroke)).size).toBe(before.length);
    expect((await marks(page, 'error-bar')).every((e) => e.stroke === '#ff0000')).toBe(true);

    await page.getByTestId('series-reset-1').click();
    await waitForDagSettled(page);
    expect((await marks(page, 'bar'))[1]).toEqual(before[1]);
    await page.keyboard.press('Control+z');
    await page.keyboard.press('Control+z');
    await waitForDagSettled(page);
    expect(await marks(page, 'bar')).toEqual(one);
  });

  test('bar width and error bars are set for the whole graph; a name is changed on the graph only', async ({ page }) => {
    await openBars(page);
    const width = async () => (await sceneSvg(page).locator('[data-role="bar"]').first().boundingBox())!.width;
    const before = await width();
    await page.getByTestId('bar-width').fill('100');
    await page.getByTestId('bar-width').press('Enter');
    await waitForDagSettled(page);
    expect(await width()).toBeGreaterThan(before);
    // Each error bar is a line, with one more for each cap.
    const lines = () => sceneSvg(page).locator('#layer-error-bars line').count();
    const capped = await lines();
    await page.getByTestId('error-bar-caps').uncheck();
    await page.getByTestId('error-bar-width').fill('2');
    await page.getByTestId('error-bar-width').press('Enter');
    await waitForDagSettled(page);
    const now = await marks(page, 'error-bar');
    expect(await lines()).toBeLessThan(capped);
    expect(now.every((e) => Math.abs(e.width - (2 * 25.4) / 72) < 0.01)).toBe(true);

    await page.getByTestId('series-open-0').click();
    await page.getByTestId('series-label-0').fill('Baseline');
    await page.getByTestId('series-label-0').press('Enter');
    await waitForDagSettled(page);
    await expect(sceneSvg(page).locator('text', { hasText: 'Baseline' })).toHaveCount(1);
    expect((await listed(page))[0]).toBe('Baseline');
  });

  test('a graph offers only what works on it: ROC curves have no bar styles, and a legend on top takes no data with it', async ({ page }) => {
    await openSample(page, 'roc-diagnostic');
    await page.locator('[data-testid^="nav-graphs-"]').first().click();
    await page.getByTestId('inspector-tab-style').click();
    await waitForDagSettled(page);
    await expect(page.getByTestId('roc-showAuc')).toBeVisible();
    await expect(page.getByTestId('rep-bar_points_sd')).toHaveCount(0);
    await expect(page.getByTestId('status-bar')).toContainText('ROC curve');
    const legend = page.locator('[data-section-id="legend"] .sc-section-trigger');
    if ((await legend.getAttribute('aria-expanded')) !== 'true') await legend.click();
    await page.getByTestId('legend-position').selectOption('outside_top');
    await waitForDagSettled(page);
    const gap = await sceneSvg(page).evaluate((svg) => {
      const curves = [...svg.querySelectorAll('[data-role="roc-curve"]')].map((el) => el.getBoundingClientRect().top);
      return Math.min(...curves) - svg.querySelector('#plot-legend')!.getBoundingClientRect().bottom;
    });
    expect(gap).toBeGreaterThan(0);
    await page.getByTestId('inspector-tab-axes-fit').click();
    await expect(page.getByText('No curve fit linked')).toHaveCount(0);
  });
});
