/**
 * Figures with pictures: they are loaded once on screen, moving a panel leaves the others alone,
 * saved files and exports hold the pictures themselves, and unused ones can be taken out.
 * All pictures here are made up.
 */
import fs from 'node:fs';
import { unzipSync } from 'fflate';
import { clickMenu, expect, openSample, test, type Page } from './support';

const board = (page: Page) => page.getByTestId('composer-artboard');
const images = (page: Page) => board(page).locator('svg.sc-scene-svg image');
const status = (page: Page) => page.getByTestId('status-bar');

/** Drop a picture of coloured noise (it does not compress) on the figure, bare or inside a drawing. */
async function dropNoise(page: Page, name: string, seed: number, down: number) {
  await board(page).evaluate(
    async (el, [fileName, s, y]) => {
      const canvas = document.createElement('canvas');
      [canvas.width, canvas.height] = [240, 160];
      const g = canvas.getContext('2d')!;
      const px = g.createImageData(240, 160);
      let r = s;
      for (let i = 0; i < px.data.length; i++) px.data[i] = i % 4 === 3 ? 255 : (r = (r * 16807) % 2147483647) & 255;
      g.putImageData(px, 0, 0);
      const file = fileName.endsWith('.svg')
        ? new File([`<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 60 40"><image x="0" y="0" width="60" height="40" xlink:href="${canvas.toDataURL('image/png')}"/><path d="M0 0L60 40" stroke="#c2185b"/></svg>`], fileName, { type: 'image/svg+xml' })
        : new File([await new Promise<Blob>((done) => canvas.toBlob((b) => done(b!), 'image/png'))], fileName, { type: 'image/png' });
      const dt = new DataTransfer();
      dt.items.add(file);
      const b = el.getBoundingClientRect();
      const at = { clientX: b.left + b.width / 2, clientY: b.top + b.height * y, bubbles: true, cancelable: true, dataTransfer: dt };
      el.dispatchEvent(new DragEvent('dragover', at));
      el.dispatchEvent(new DragEvent('drop', at));
    },
    [name, seed, down] as const,
  );
}

/** The page as drawn, without the handles and outlines of the selected panel. */
const looksOf = (page: Page) => board(page).screenshot({ style: '.sc-overlay-svg, .sc-paper-sheet > :not(:first-child) { visibility: hidden !important; }' });
const markup = (page: Page) => board(page).locator('svg.sc-scene-svg').evaluate((svg) => svg.outerHTML);
const panelBoxes = (page: Page) => page.locator('[data-testid^="composer-panel-"].sc-overlay-hit');

async function openWithPictures(page: Page) {
  await openSample(page, 'showcase-multipanel', { layout: 'layout-fig1' });
  await expect(status(page)).toContainText('2 panels');
  await dropNoise(page, 'cells.png', 11, 0.7);
  await page.getByTestId('sheet-tab-figure').click();
  await expect(status(page)).toContainText('3 panels');
  await dropNoise(page, 'scheme.svg', 77, 0.95);
  await expect(status(page)).toContainText('4 panels');
  await page.getByTestId('sheet-tab-figure').click();
  await expect(images(page)).toHaveCount(2);
}

async function saved(page: Page) {
  const [dl] = await Promise.all([page.waitForEvent('download'), page.keyboard.press('Control+s')]);
  return fs.readFileSync((await dl.path())!);
}

test.describe('figures with many pictures', () => {
  test('pictures load once, and moving a panel leaves the rest of the figure alone', async ({ page }) => {
    await openWithPictures(page);
    const addresses = () => images(page).evaluateAll((els) => els.map((el) => el.getAttribute('xlink:href')!));
    const first = await addresses();
    for (const a of first) expect(a).toMatch(/^blob:/);
    await images(page).evaluateAll((els) => els.forEach((el) => ((el as unknown as { kept: boolean }).kept = true)));

    // Move the first graph; both pictures are still the very same elements.
    const before = await markup(page);
    const b = (await panelBoxes(page).first().boundingBox())!;
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
    await page.mouse.down();
    await page.mouse.move(b.x + b.width / 2 + 40, b.y + b.height / 2 + 25, { steps: 8 });
    await page.mouse.up();
    await expect.poll(() => markup(page)).not.toBe(before);
    expect(await images(page).evaluateAll((els) => els.map((el) => (el as unknown as { kept?: boolean }).kept))).toEqual([true, true]);
    expect(await addresses()).toEqual(first);

    // What was worked in piece by piece is exactly what a fresh drawing holds, and looks the same.
    await page.mouse.move(5, 5);
    const moved = await markup(page);
    const looks = await looksOf(page);
    await page.getByRole('button', { name: 'Graph', exact: true }).first().click();
    await expect(board(page)).toHaveCount(0);
    await page.getByRole('button', { name: 'Figure', exact: true }).first().click();
    await expect(images(page)).toHaveCount(2);
    expect(await images(page).evaluateAll((els) => els.map((el) => (el as unknown as { kept?: boolean }).kept))).toEqual([undefined, undefined]);
    expect(await markup(page)).toBe(moved);
    await page.mouse.move(5, 5);
    await expect.poll(async () => (await looksOf(page)).equals(looks)).toBe(true);

    // A panel taken away and brought back.
    await panelBoxes(page).nth(2).click({ position: { x: 6, y: 6 } });
    await page.getByTestId('figure-composer').getByLabel(/^Remove panel/).click();
    await expect(images(page)).toHaveCount(1);
    await page.keyboard.press('Control+z');
    await expect(images(page)).toHaveCount(2);
    expect(await markup(page)).toBe(moved);
  });

  test('the saved file and exports hold the pictures; the file opens again looking the same', async ({ page }) => {
    await openWithPictures(page);
    await page.mouse.move(5, 5);
    const looks = await looksOf(page);
    const file = await saved(page);
    const names = Object.keys(unzipSync(file));
    expect(names.filter((n) => n.endsWith('.png'))).toHaveLength(1);
    expect(names.filter((n) => n.endsWith('.svg'))).toHaveLength(1);
    expect(file.includes('blob:')).toBe(false);

    const [svg] = await Promise.all([page.waitForEvent('download'), clickMenu(page, 'File', 'Export Figure', 'SVG (editable vector)')]);
    const text = fs.readFileSync((await svg.path())!, 'utf8');
    expect(text.match(/href="data:image\/png;base64,/g)).toHaveLength(2);
    expect(text).not.toContain('blob:');

    await page.goto('/?fixture=qpcr-quantstudio');
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), clickMenu(page, 'File', 'Open…')]);
    await chooser.setFiles({ name: 'mine.panelwise', mimeType: 'application/zip', buffer: file });
    await page.locator('[data-testid^="nav-layouts-"]').first().click();
    await expect(images(page)).toHaveCount(2);
    await page.mouse.move(5, 5);
    await expect.poll(async () => (await looksOf(page)).equals(looks)).toBe(true);
  });

  test('unused pictures are taken out only when asked, with undo', async ({ page }) => {
    await openWithPictures(page);
    await page.getByTestId('nav-info-toggle').click();
    const note = page.getByTestId('nav-unused-pictures');
    await expect(note).toHaveCount(0);
    await panelBoxes(page).nth(2).click({ position: { x: 6, y: 6 } });
    await page.getByTestId('figure-composer').getByLabel(/^Remove panel/).click();
    await expect(images(page)).toHaveCount(1);
    await expect(note).toContainText(/1 picture is not used in any figure \(\d/);
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/unused.png` });
    const pngs = async () => Object.keys(unzipSync(await saved(page))).filter((n) => n.endsWith('.png')).length;
    expect(await pngs()).toBe(1);
    await page.getByTestId('nav-unused-remove').click();
    await expect(note).toHaveCount(0);
    expect(await pngs()).toBe(0);
    await expect(images(page)).toHaveCount(1);
    // Undo: first the picture's bytes, then its panel.
    await page.getByTestId('undo-btn').click();
    await expect(note).toHaveCount(1);
    await page.getByTestId('undo-btn').click();
    await expect(images(page)).toHaveCount(2);
    await expect(note).toHaveCount(0);
  });
});
