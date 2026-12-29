/**
 * A graph of thousands of points: its points share one group for what they have in common, so the
 * drawing is short and quick to bring up to date. They must still all be drawn, take edits, answer
 * a double-click and export. Made-up numbers.
 */
import { readFile } from 'node:fs/promises';
import { clickMenu, expect, openSample, test } from './support';

const KEY = 'sigcurve:workspace:v1';
const N = 3000;

test('a dense graph draws every point, takes a size change, answers a double-click and exports', async ({ page }) => {
  await openSample(page, 'dose-response-4pl', { plot: 'plot-ic50' });
  await expect(page.locator('.sc-scene-svg')).toBeVisible();

  // The sample is kept in the browser a moment after it opens.
  await expect.poll(() => page.evaluate((key) => localStorage.getItem(key)?.includes('plot-ic50') ?? false, KEY)).toBe(true);

  // The sample's table, made N rows long with one data set and no fit.
  await page.evaluate(
    ([key, n]) => {
      const ws = JSON.parse(localStorage.getItem(key as string)!);
      const plot = ws.plots.find((p: { id: string }) => p.id === 'plot-ic50');
      const table = ws.tables.find((t: { id: string }) => t.id === plot.sourceId);
      const count = n as number;
      table.xValues = Array.from({ length: count }, (_, i) => i + 1);
      const first = table.series[0];
      first.subcolumns = [Array.from({ length: count }, (_, i) => Math.round((50 + 40 * Math.sin((i / count) * 40) + ((i * 7919) % 100) / 10) * 100) / 100)];
      table.series = [first];
      table.subcolumnCount = 1;
      table.subcolumnFormat = 'replicates';
      table.exclusions = [];
      ws.tables = [table];
      ws.analyses = [];
      ws.transforms = [];
      ws.layouts = [];
      ws.plots = [{ ...plot, analysisIds: [] }];
      localStorage.setItem(key as string, JSON.stringify(ws));
    },
    [KEY, N] as const,
  );
  await page.goto('/?plot=plot-ic50');
  const points = page.locator('#layer-data-points circle');
  await expect(points).toHaveCount(N);

  // One group says what the points share; a point says only where it is and how large.
  const group = page.locator('#layer-data-points [data-role="data-point"]');
  await expect(group).toHaveCount(1);
  const look = await page.evaluate(() => {
    const g = document.querySelector('#layer-data-points [data-role="data-point"]')!;
    const marks = [...g.querySelectorAll('circle')];
    const fills = new Set(marks.map((m) => getComputedStyle(m).fill));
    return { tag: g.tagName.toLowerCase(), own: marks[0]!.getAttributeNames().sort(), fills: [...fills], groupFill: getComputedStyle(g).fill };
  });
  expect(look.tag).toBe('g');
  expect(look.own).toEqual(['cx', 'cy', 'r']);
  expect(look.fills).toEqual([look.groupFill]);
  expect(look.groupFill).not.toBe('none');

  // A size change reaches every point (the drawing is brought up to date in place).
  const radius = () => page.evaluate(() => [...new Set([...document.querySelectorAll('#layer-data-points circle')].map((c) => c.getAttribute('r')))]);
  const before = await radius();
  expect(before).toHaveLength(1);
  await page.getByTestId('symbol-size').fill('6');
  await expect.poll(radius).not.toEqual(before);
  expect(await radius()).toHaveLength(1);
  await expect(points).toHaveCount(N);

  // A color change is one attribute on the group.
  await page.getByTestId('series-color-0').fill('#aa3311');
  await expect.poll(() => group.getAttribute('fill')).toBe('#aa3311');

  // A double-click on a point still opens its style.
  const styleTab = page.getByTestId('inspector-tab-style');
  await page.getByTestId('inspector-tab-axes-fit').click();
  await expect(styleTab).toHaveAttribute('aria-selected', 'false');
  await points.nth(Math.floor(N / 2)).dblclick({ force: true });
  await expect(styleTab).toHaveAttribute('aria-selected', 'true');

  // The exported SVG holds every point too.
  const [file] = await Promise.all([page.waitForEvent('download'), clickMenu(page, 'File', 'Export Graph', 'SVG (editable vector)')]);
  const svg = await readFile((await file.path())!, 'utf8');
  expect(svg.split('<circle').length - 1).toBeGreaterThanOrEqual(N);
  expect(svg.split('data-role="data-point"').length - 1).toBe(1);
});
