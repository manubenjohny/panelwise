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
    await page.getByTestId('series-open-0').click();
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

  test('one group\'s symbol and size apply to all groups, with or without its colour; one Undo takes it back', async ({ page }) => {
    await openSample(page, 'qpcr-quantstudio', { plot: 'plot-qpcr-il6' });
    await page.getByTestId('inspector-tab-style').click();
    const rows = await page.locator('[data-testid^="series-style-row-"]').count();
    /** What each row of the list shows, opening one after the other. */
    const settings = async () => {
      const out = [];
      for (let i = 0; i < rows; i++) {
        const name = page.getByTestId(`series-open-${i}`);
        if ((await name.getAttribute('aria-expanded')) !== 'true') await name.click();
        out.push({
          shape: await page.getByTestId(`series-symbol-${i}`).inputValue(),
          size: await page.getByTestId(`series-symbol-size-${i}`).inputValue(),
          open: await page.getByTestId(`series-symbol-open-${i}`).getAttribute('aria-checked'),
          color: await page.getByTestId(`series-color-${i}`).inputValue(),
        });
      }
      return out;
    };
    const openRow = async (i: number) => {
      const name = page.getByTestId(`series-open-${i}`);
      if ((await name.getAttribute('aria-expanded')) !== 'true') await name.click();
    };
    await openRow(1);
    await page.getByTestId('series-symbol-1').selectOption('diamond');
    await page.getByTestId('series-symbol-size-1').fill('6');
    await page.getByTestId('series-symbol-size-1').press('Enter');
    await page.getByTestId('series-symbol-open-1').click();
    await waitForDagSettled(page);
    const before = await settings();
    expect(new Set(before.map((r) => r.color)).size).toBeGreaterThanOrEqual(3);

    await openRow(1);
    await page.getByTestId('series-apply-symbol-1').click();
    await waitForDagSettled(page);
    expect(await settings()).toEqual(before.map((r) => ({ shape: 'diamond', size: '6', open: 'true', color: r.color })));

    await openRow(1);
    await page.getByTestId('series-apply-symbol-color-1').click();
    await waitForDagSettled(page);
    expect(await settings()).toEqual(before.map(() => ({ shape: 'diamond', size: '6', open: 'true', color: before[1].color })));

    await page.keyboard.press('Control+z');
    await page.keyboard.press('Control+z');
    await waitForDagSettled(page);
    expect(await settings()).toEqual(before);
  });

  test('minor gridlines: thinner lines between the major ones, switched on with them and off with them', async ({ page }) => {
    await openSample(page, 'dose-response-4pl', { plot: 'plot-ic50' });
    await openAxesFit(page);
    const svg = sceneSvg(page);
    const minor = svg.locator('#layer-grid line[data-role="grid-minor"]');
    const all = svg.locator('#layer-grid line');
    const yGrid = page.getByLabel('Y axis gridlines', { exact: true });
    const yMinor = page.getByTestId('y-axis-minor-grid');
    await expect(minor).toHaveCount(0);
    await expect(yMinor).not.toBeChecked();

    // Ticking the minor ones brings the major ones along.
    await yMinor.check();
    await waitForDagSettled(page);
    await expect(yGrid).toBeChecked();
    const n = await minor.count();
    expect(n).toBeGreaterThan(1);
    // Level lines, thinner than the major ones.
    const lines = await all.evaluateAll((els) =>
      els.map((el) => ({ minor: el.getAttribute('data-role') === 'grid-minor', w: Number(el.getAttribute('stroke-width')), level: el.getAttribute('y1') === el.getAttribute('y2') })),
    );
    const thin = lines.filter((l) => l.minor);
    const thick = lines.filter((l) => !l.minor && l.level);
    expect(thick.length).toBeGreaterThan(1);
    expect(thin.every((l) => l.level)).toBe(true);
    expect(Math.max(...thin.map((l) => l.w))).toBeLessThan(Math.min(...thick.map((l) => l.w)));

    // The X axis has its own, upright.
    await page.getByTestId('x-axis-minor-grid').check();
    await waitForDagSettled(page);
    await expect(page.getByLabel('X axis gridlines', { exact: true })).toBeChecked();
    expect(await minor.count()).toBeGreaterThan(n);

    // Switching the gridlines off takes the minor ones with them; Undo brings both back.
    // (Changes to one graph made within 0.6 s of each other share one Undo step.)
    await page.waitForTimeout(800);
    await yGrid.uncheck();
    await waitForDagSettled(page);
    await expect(yMinor).not.toBeChecked();
    expect(await minor.evaluateAll((els) => els.length > 0 && els.every((el) => el.getAttribute('x1') === el.getAttribute('x2')))).toBe(true);
    await page.getByTestId('undo-btn').click();
    await waitForDagSettled(page);
    await expect(yMinor).toBeChecked();
    await expect(yGrid).toBeChecked();
  });
});
