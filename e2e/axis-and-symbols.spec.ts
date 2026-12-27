/**
 * Axis placement (X along the top, Y on the right, dragging an axis title) and open / filled
 * symbols with their own fill and edge colours, through the inspector and the canvas.
 */
import { expect, openSample, sceneSvg, test, waitForDagSettled, type Page } from './support';

/** Box of a scene element in mm, read from the SVG's own coordinate system. */
async function boxMm(page: Page, selector: string) {
  return sceneSvg(page).evaluate((svg, sel) => {
    const el = svg.querySelector(sel) as SVGGraphicsElement | null;
    if (!el) return null;
    const vb = (svg as SVGSVGElement).viewBox.baseVal;
    const s = svg.getBoundingClientRect();
    const r = el.getBoundingClientRect();
    const k = s.width / vb.width;
    return { x0: (r.left - s.left) / k, y0: (r.top - s.top) / k, x1: (r.right - s.left) / k, y1: (r.bottom - s.top) / k };
  }, selector);
}

async function openAxesFit(page: Page) {
  await page.getByTestId('inspector-tab-axes-fit').click();
  for (const id of ['x_axis', 'y_axis']) {
    const trigger = page.locator(`[data-section-id="${id}"] .sc-section-trigger`);
    if ((await trigger.getAttribute('aria-expanded')) !== 'true') await trigger.click();
  }
}

test.describe('axis placement and symbol styles', () => {
  test('X axis along the top and Y axis on the right; the X title drags, resets and undoes', async ({ page }) => {
    await openSample(page, 'dose-response-4pl', { plot: 'plot-ic50' });
    await openAxesFit(page);
    const svg = sceneSvg(page);
    const xTitle = '[data-role="axis-x-title"]';
    const yTitle = '[data-role="axis-y-title"]';
    const before = (await boxMm(page, xTitle))!;

    await page.getByTestId('x-axis-side-top').click();
    await waitForDagSettled(page);
    await page.getByTestId('y-axis-side-right').click();
    await waitForDagSettled(page);
    await expect(page.getByTestId('x-axis-side-top')).toHaveAttribute('aria-checked', 'true');

    const vb = await svg.evaluate((s) => [(s as SVGSVGElement).viewBox.baseVal.width, (s as SVGSVGElement).viewBox.baseVal.height]);
    const plot = (await boxMm(page, '#layer-data-points'))!;
    const xt = (await boxMm(page, xTitle))!;
    const yt = (await boxMm(page, yTitle))!;
    // The X title now reads above the plot, the Y title right of it, both on the artboard.
    expect(xt.y1).toBeLessThan(before.y0);
    expect(xt.y0).toBeGreaterThanOrEqual(-0.1);
    expect(yt.x0).toBeGreaterThan(plot.x1);
    expect(yt.x1).toBeLessThanOrEqual(vb[0] + 0.1);

    // Drag the X title 40 px left; a Reset button appears; Reset puts it back; Undo moves it again.
    const handle = page.getByTestId('drag-axis-x-title');
    const h = (await handle.boundingBox())!;
    await page.mouse.move(h.x + h.width / 2, h.y + h.height / 2);
    await page.mouse.down();
    await page.mouse.move(h.x + h.width / 2 - 40, h.y + h.height / 2, { steps: 8 });
    await expect(page.getByTestId('drag-coord-badge')).toContainText('mm');
    await page.mouse.up();
    await waitForDagSettled(page);
    const dragged = (await boxMm(page, xTitle))!;
    expect(dragged.x0).toBeLessThan(xt.x0 - 3);
    await page.getByTestId('x-axis-title-reset').click();
    await waitForDagSettled(page);
    expect(Math.abs((await boxMm(page, xTitle))!.x0 - xt.x0)).toBeLessThan(0.3);
    await page.getByTestId('undo-btn').click();
    await waitForDagSettled(page);
    expect(Math.abs((await boxMm(page, xTitle))!.x0 - dragged.x0)).toBeLessThan(0.3);

    // "Automatic" brings the axes back to the bottom and left.
    await page.getByTestId('x-axis-placement-reset').click();
    await waitForDagSettled(page);
    await page.getByTestId('y-axis-placement-reset').click();
    await waitForDagSettled(page);
    await expect(page.getByTestId('x-axis-side-bottom')).toHaveAttribute('aria-checked', 'true');
    await expect(page.getByTestId('y-axis-side-left')).toHaveAttribute('aria-checked', 'true');
    expect(Math.abs((await boxMm(page, xTitle))!.y0 - before.y0)).toBeLessThan(0.3);
  });

  test('a crossing value at the top of the Y range puts the X numbers and title above the axis', async ({ page }) => {
    await openSample(page, 'dose-response-4pl', { plot: 'plot-ic50' });
    await openAxesFit(page);
    const crosses = page.getByTestId('x-axis-crosses-at');
    await crosses.fill('125');
    await crosses.press('Enter');
    await waitForDagSettled(page);
    const axisLine = (await boxMm(page, '#axis-x'))!;
    const xt = (await boxMm(page, '[data-role="axis-x-title"]'))!;
    const legend = (await boxMm(page, '[data-role="legend"]'))!;
    expect(xt.y1).toBeLessThan(axisLine.y0);
    expect(xt.y0).toBeGreaterThanOrEqual(-0.1);
    // Nothing of the X axis reaches the legend inside the plot.
    expect(legend.y0).toBeGreaterThan(axisLine.y1);
  });

  test('open symbols are hollow in the data and the legend; Reset makes them filled again', async ({ page }) => {
    await openSample(page, 'dose-response-4pl', { plot: 'plot-ic50' });
    await page.getByTestId('inspector-tab-style').click();
    const accordion = page.getByTestId('per-series-style-accordion').locator('button[aria-expanded]').first();
    if ((await accordion.getAttribute('aria-expanded')) !== 'true') await accordion.click();
    const open = page.getByTestId('series-symbol-open-0');
    await open.scrollIntoViewIfNeeded();
    await open.click();
    await waitForDagSettled(page);
    await expect(open).toHaveAttribute('aria-checked', 'true');
    const fills = await sceneSvg(page)
      .locator('[data-role="data-point"]')
      .evaluateAll((els) => els.map((el) => [el.getAttribute('fill'), el.getAttribute('stroke')]));
    expect(fills.some(([fill, stroke]) => fill === 'none' && stroke && stroke !== 'none')).toBe(true);
    await page.getByTestId('series-symbol-filled-0').click();
    await waitForDagSettled(page);
    const after = await sceneSvg(page)
      .locator('[data-role="data-point"]')
      .evaluateAll((els) => els.filter((el) => el.getAttribute('fill') === 'none').length);
    expect(after).toBe(0);
  });

  test('groups move left and right on the graph with their own colour; Table order and Undo put them back', async ({ page }) => {
    await openSample(page, 'qpcr-quantstudio', { plot: 'plot-qpcr-il6' });
    await page.getByTestId('inspector-tab-style').click();
    const accordion = page.getByTestId('per-series-style-accordion').locator('button[aria-expanded]').first();
    if ((await accordion.getAttribute('aria-expanded')) !== 'true') await accordion.click();
    const rows = page.locator('[data-testid^="series-style-row-"]');
    /** Group names in the settings list, top to bottom, each with its colour. */
    const listed = () =>
      rows.evaluateAll((els) =>
        els.map((el) => ({ name: el.querySelector('span')!.textContent!, color: el.querySelector<HTMLInputElement>('input[type="color"]')!.value })),
      );
    const before = await listed();
    expect(before.length).toBeGreaterThanOrEqual(3);
    /** The same names on the graph's axis, left to right. */
    const drawn = () =>
      sceneSvg(page).evaluate((svg, names) => {
        const at = [...svg.querySelectorAll('text')].filter((t) => names.includes(t.textContent ?? ''));
        return at.sort((a, b) => a.getBoundingClientRect().left - b.getBoundingClientRect().left).map((t) => t.textContent);
      }, before.map((r) => r.name));
    expect(await drawn()).toEqual(before.map((r) => r.name));

    await expect(page.getByTestId('series-move-up-0')).toBeDisabled();
    await expect(page.getByTestId('series-order-reset')).toHaveCount(0);
    await page.getByTestId('series-move-down-0').click();
    await waitForDagSettled(page);
    const swapped = [before[1], before[0], ...before.slice(2)];
    expect(await listed()).toEqual(swapped);
    expect(await drawn()).toEqual(swapped.map((r) => r.name));

    await page.getByTestId('series-order-reverse').click();
    await waitForDagSettled(page);
    expect(await drawn()).toEqual([...swapped].reverse().map((r) => r.name));

    await page.getByTestId('series-order-reset').click();
    await waitForDagSettled(page);
    expect(await listed()).toEqual(before);
    await page.keyboard.press('Control+z');
    await waitForDagSettled(page);
    expect(await drawn()).toEqual([...swapped].reverse().map((r) => r.name));
  });

  test('one group\'s symbol and size apply to all groups, with or without its colour; one Undo takes it back', async ({ page }) => {
    await openSample(page, 'qpcr-quantstudio', { plot: 'plot-qpcr-il6' });
    await page.getByTestId('inspector-tab-style').click();
    const accordion = page.getByTestId('per-series-style-accordion').locator('button[aria-expanded]').first();
    if ((await accordion.getAttribute('aria-expanded')) !== 'true') await accordion.click();
    const settings = () =>
      page.locator('[data-testid^="series-style-row-"]').evaluateAll((els) =>
        els.map((el) => ({
          shape: el.querySelector('select')!.value,
          size: el.querySelector<HTMLInputElement>('input[type="number"]')!.value,
          open: el.querySelector('[data-testid^="series-symbol-open-"]')!.getAttribute('aria-checked'),
          color: el.querySelector<HTMLInputElement>('input[type="color"]')!.value,
        })),
      );
    await page.getByTestId('series-symbol-1').selectOption('diamond');
    await page.getByTestId('series-symbol-size-1').fill('6');
    await page.getByTestId('series-symbol-open-1').click();
    await waitForDagSettled(page);
    const before = await settings();
    expect(new Set(before.map((r) => r.color)).size).toBeGreaterThanOrEqual(3);

    await page.getByTestId('series-apply-symbol-1').click();
    await waitForDagSettled(page);
    expect(await settings()).toEqual(before.map((r) => ({ shape: 'diamond', size: '6', open: 'true', color: r.color })));

    await page.getByTestId('series-apply-symbol-color-1').click();
    await waitForDagSettled(page);
    expect(await settings()).toEqual(before.map(() => ({ shape: 'diamond', size: '6', open: 'true', color: before[1].color })));

    await page.keyboard.press('Control+z');
    await page.keyboard.press('Control+z');
    await waitForDagSettled(page);
    expect(await settings()).toEqual(before);
  });
});
