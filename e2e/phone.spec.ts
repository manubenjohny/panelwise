/**
 * The program on a phone: what is pressed is on the screen, pages fit, and fingers do what a mouse does elsewhere.
 * (styles/phone.css, store/phone.ts, components/usePinch.ts)
 */
import { expect, test, type Locator, type Page } from './support';

test.use({ viewport: { width: 390, height: 664 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });

type Point = [number, number];

async function fingers(page: Page) {
  const session = await page.context().newCDPSession(page);
  const send = (type: 'touchStart' | 'touchMove' | 'touchEnd', points: Point[]) =>
    session.send('Input.dispatchTouchEvent', { type, touchPoints: points.map(([x, y], id) => ({ x, y, id })) });
  return {
    async drag(from: Point, to: Point) {
      await send('touchStart', [from]);
      for (let i = 1; i <= 8; i++) await send('touchMove', [[from[0] + ((to[0] - from[0]) * i) / 8, from[1] + ((to[1] - from[1]) * i) / 8]]);
      await send('touchEnd', []);
    },
    /** Two fingers, side by side around a place, from one distance to another. */
    async pinch([x, y]: Point, from: number, to: number) {
      await send('touchStart', [[x - from, y]]);
      await send('touchStart', [[x - from, y], [x + from, y]]);
      for (let i = 1; i <= 8; i++) {
        const r = from + ((to - from) * i) / 8;
        await send('touchMove', [[x - r, y], [x + r, y]]);
      }
      await send('touchEnd', []);
    },
  };
}
const box = async (l: Locator) => (await l.boundingBox())!;
const percent = async (l: Locator) => Number.parseInt((await l.textContent()) ?? '', 10);

async function open(page: Page) {
  await page.goto('./?fixture=dose-response-4pl');
  await expect(page.getByTestId('canvas-zoom-reset')).toBeVisible();
}
async function startDrawing(page: Page) {
  await page.getByTestId('menu-insert').tap();
  await page.getByTestId('menu-insert-schematic').tap();
  await expect(page.getByTestId('drawing-page')).toBeVisible();
}

test('the graph, the buttons and the menus fit the screen', async ({ page }) => {
  await open(page);
  const sheet = await box(page.locator('.sc-canvas-stage svg').first());
  expect(sheet.x).toBeGreaterThanOrEqual(0);
  expect(sheet.x + sheet.width).toBeLessThanOrEqual(390);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  for (const button of [page.getByTestId('toolbar-export-btn'), page.locator('.sc-drawer-btn-navigator'), page.locator('.sc-drawer-btn-inspector')]) {
    const b = await box(button);
    expect(b.x).toBeGreaterThanOrEqual(0);
    expect(b.x + b.width).toBeLessThanOrEqual(390);
    expect(b.height).toBeGreaterThanOrEqual(36);
  }
  // a menu opens with one tap, its second list unfolds inside it, and another tap closes it
  await page.getByTestId('menu-file').tap();
  await page.getByRole('menuitem', { name: /^Export Graph/ }).tap();
  const entry = await box(page.getByRole('menuitem', { name: 'PDF (vector)' }));
  expect(entry.x).toBeGreaterThanOrEqual(0);
  expect(entry.x + entry.width).toBeLessThanOrEqual(390);
  await page.getByTestId('menu-file').tap();
  await expect(page.locator('.pm-menu')).toHaveCount(0);
});

test('two fingers make the graph larger, not the program', async ({ page }) => {
  await open(page);
  const zoom = page.getByTestId('canvas-zoom-reset');
  const before = await percent(zoom);
  const touch = await fingers(page);
  await touch.pinch([195, 340], 40, 90);
  await expect.poll(() => percent(zoom)).toBeGreaterThan(before * 1.8);
  expect(await page.evaluate(() => window.visualViewport?.scale)).toBe(1);
});

test('values are typed into the table by touch', async ({ page }) => {
  await open(page);
  await page.getByTestId('menu-window').tap();
  await page.getByRole('menuitem', { name: /^Go to Data Table/ }).tap();
  const cell = page.locator('[data-cell="2:1"]');
  await cell.tap();
  await expect(cell).toHaveClass(/selected/);
  await expect(cell.locator('input')).toHaveCount(0);
  await cell.tap();
  await expect(cell.locator('input')).toBeFocused();
  await cell.locator('input').fill('77.5');
  await page.keyboard.press('Enter');
  await expect(cell).toHaveText('77.5');
  await expect(page.locator('[data-cell="3:1"] input')).toBeFocused();
});

test('a drawing opens over its figure; a finger moves a part, makes it larger and moves its panel', async ({ page }) => {
  await open(page);
  await startDrawing(page);
  expect(page.context().pages()).toHaveLength(1);
  await page.getByTestId('drawing-tool-rect').tap();
  await page.touchscreen.tap(195, 340);
  const part = page.locator('[data-testid^="drawing-selected-"]');
  await expect(part).toHaveCount(1);
  const touch = await fingers(page);

  const a = await box(part);
  await touch.drag([a.x + a.width / 2, a.y + a.height / 2], [a.x + a.width / 2 - 50, a.y + a.height / 2 - 40]);
  await expect.poll(async () => Math.abs((await box(part)).x - (a.x - 50))).toBeLessThan(9);

  // beside the corner, not on it: a finger is not a mouse
  const b = await box(part);
  await touch.drag([b.x + b.width + 9, b.y + b.height + 9], [b.x + b.width + 49, b.y + b.height + 39]);
  await expect.poll(async () => (await box(part)).width).toBeGreaterThan(b.width + 25);

  // a zoom with two fingers selects nothing else
  const zoom = page.getByTestId('drawing-zoom-value');
  const before = await percent(zoom);
  await touch.pinch([195, 420], 40, 70);
  await expect.poll(() => percent(zoom)).toBeGreaterThan(before * 1.4);
  await expect(part).toHaveCount(1);

  // the settings come up from the bottom when they are asked for
  await expect(page.getByTestId('drawing-side')).toBeHidden();
  await page.getByTestId('drawing-side-toggle').tap();
  await expect(page.getByTestId('drawing-side')).toBeVisible();

  await page.getByTestId('drawing-back').tap();
  const panel = page.locator('[data-testid^="composer-panel-"]').first();
  await panel.tap();
  const p = await box(panel);
  await touch.drag([p.x + p.width, p.y + p.height], [p.x + p.width - 40, p.y + p.height - 32]);
  await expect.poll(async () => (await box(panel)).width).toBeLessThan(p.width - 15);
});
