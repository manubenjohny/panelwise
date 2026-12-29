/**
 * Getting plots and pictures onto a figure page: Ctrl+V with a real clipboard, drawings at the
 * size they were made, and several files dropped together. All drawings here are made up.
 */
import { plotEmf, plotPdf } from '../apps/web/test/drawings';
import { expect, openSample, test, type Page } from './support';

/** A made-up plot on a 60 × 45 mm page, whose axes box is 40 × 30 mm and drawn in a colour of its own. */
const plotSvg = (color: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="60mm" height="45mm" viewBox="0 0 60 45"><rect x="10" y="5" width="40" height="30" fill="none" stroke="${color}" stroke-width="0.2"/><text x="24" y="42" font-size="3" font-family="Arial">Time (s)</text></svg>`;
const styledSvg =
  '<svg xmlns="http://www.w3.org/2000/svg" width="60mm" height="45mm" viewBox="0 0 60 45"><style>.axes{fill:none;stroke:#c2185b;stroke-width:0.2}</style><rect class="axes" x="10" y="5" width="40" height="30"/></svg>';

const status = (page: Page) => page.getByTestId('status-bar');

async function openFigure(page: Page) {
  await openSample(page, 'showcase-multipanel', { layout: 'layout-fig1' });
  await expect(page.getByTestId('figure-composer')).toBeVisible();
  await expect(status(page)).toContainText('2 panels');
}

/** Copy a drawing the way a plotting program does: as SVG and as a picture. */
async function copyDrawing(page: Page, svg: string | null) {
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.evaluate(async (text) => {
    const canvas = document.createElement('canvas');
    canvas.width = 120;
    canvas.height = 90;
    canvas.getContext('2d')!.fillRect(10, 10, 80, 60);
    const png = await new Promise<Blob>((done) => canvas.toBlob((b) => done(b!), 'image/png'));
    const forms: Record<string, Blob> = { 'image/png': png };
    if (text) forms['image/svg+xml'] = new Blob([text], { type: 'image/svg+xml' });
    await navigator.clipboard.write([new ClipboardItem(forms)]);
  }, svg);
}

/** The desktop app's clipboard commands, with these drawings copied (best first). */
async function asDesktopApp(page: Page, drawings: Record<string, Uint8Array>) {
  await page.evaluate(
    (copied) => {
      const invoke = async (command: string, args?: { format: string }) => {
        if (command === 'clipboard_drawing_formats') return copied.map(([kind]) => kind);
        if (command === 'read_clipboard_drawing') return new Uint8Array(copied.find(([kind]) => kind === args!.format)![1]).buffer;
        return null;
      };
      (window as unknown as { __TAURI__: unknown }).__TAURI__ = { core: { invoke } };
    },
    Object.entries(drawings).map(([kind, bytes]) => [kind, [...bytes]] as [string, number[]]),
  );
}

/** Panels on the page (mm), in order. */
async function panels(page: Page) {
  return page.locator('[data-testid^="composer-panel-"].sc-overlay-hit').evaluateAll((els) =>
    els.map((el) => {
      const [x, y, w, h] = ['x', 'y', 'width', 'height'].map((a) => Number(el.getAttribute(a)));
      return { id: el.getAttribute('data-testid')!.replace('composer-panel-', ''), x, y, w, h };
    }),
  );
}
type Box = Awaited<ReturnType<typeof panels>>[number];

function overlapping(boxes: Box[]): string[] {
  return boxes.flatMap((a, i) =>
    boxes
      .slice(i + 1)
      .filter((b) => Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x) > 0.05 && Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y) > 0.05)
      .map((b) => `${a.id}/${b.id}`),
  );
}

/** Drawn size (mm) of the shapes with this outline colour. */
async function drawnMm(page: Page, color: string) {
  return page
    .getByTestId('composer-artboard')
    .locator('svg.sc-scene-svg')
    .first()
    .evaluate((svg, stroke) => {
      // The page's own scale (its frame takes a pixel, so the element's width would be off).
      const k = (svg as SVGSVGElement).getScreenCTM()!.a;
      return [...svg.querySelectorAll('rect, path')]
        .filter((el) => (el.getAttribute('stroke') ?? '').toLowerCase() === stroke)
        .map((el) => {
          const own = (el as SVGGraphicsElement).getBBox();
          const m = (el as SVGGraphicsElement).getScreenCTM()!;
          return { w: (own.width * m.a) / k, h: (own.height * m.d) / k };
        });
    }, color);
}

test.describe('pasting and dropping onto a figure', () => {
  /** What the plots above measure without the white space around them. */
  const ARTWORK = '41.208 × 38.948 mm';

  test('Ctrl+V adds a copied plot as vector at its original size, off the other panels, in one undo step', async ({ page }) => {
    await openFigure(page);
    const before = await panels(page);
    await copyDrawing(page, plotSvg('#0b7285'));
    await page.keyboard.press('Control+V');

    await expect(status(page)).toContainText('3 panels');
    await expect(page.getByText(`at its original size (${ARTWORK}), cropped to the artwork`)).toBeVisible();
    const axes = await drawnMm(page, '#0b7285');
    expect(axes).toHaveLength(1);
    expect(axes[0].w).toBeCloseTo(40, 1);
    expect(axes[0].h).toBeCloseTo(30, 1);
    const after = await panels(page);
    expect(overlapping(after)).toEqual([]);
    expect(after.slice(0, 2)).toEqual(before);

    // Resized, its card says how much, and one click brings the original size back.
    const id = after[2].id;
    await page.getByTestId(`composer-panel-${id}`).click();
    await page.getByTestId('composer-panel-properties').click();
    await expect(page.getByTestId('diagram-size')).toHaveText(`At original size (${ARTWORK})`);
    await page.getByTestId('composer-layout-autofit').click();
    await expect(page.getByTestId('diagram-size')).toContainText('% of original size');
    await page.getByTestId('diagram-original-size').click();
    await expect(page.getByTestId('diagram-size')).toHaveText(`At original size (${ARTWORK})`);
    expect((await drawnMm(page, '#0b7285'))[0].w).toBeCloseTo(40, 1);
    expect(overlapping(await panels(page))).toEqual([]);

    for (let i = 0; i < 3; i++) await page.keyboard.press('Control+Z');
    await expect(status(page)).toContainText('2 panels');
    expect(await panels(page)).toEqual(before);
  });

  test('a drawing coloured by a style sheet keeps its colours in the desktop app; a browser pastes the picture and says so', async ({ page }) => {
    await openFigure(page);
    await copyDrawing(page, styledSvg);
    await page.keyboard.press('Control+V');
    await expect(page.getByText('Pasted as a picture, not vector')).toBeVisible();
    // A picture opens on its own page, ready for labels.
    await page.getByTestId('sheet-tab-figure').click();
    await expect(status(page)).toContainText('3 panels');

    // The desktop app hands over the drawing as it was copied.
    await asDesktopApp(page, { svg: new TextEncoder().encode(styledSvg) });
    await page.keyboard.press('Control+V');
    await expect(status(page)).toContainText('4 panels');
    const axes = await drawnMm(page, '#c2185b');
    expect(axes).toHaveLength(1);
    expect(axes[0].w).toBeGreaterThan(0);
    expect(overlapping(await panels(page))).toEqual([]);
  });

  test('drawings copied in Illustrator (PDF) and Canvas X (metafile) paste as vector at their original size', async ({ page }) => {
    await openFigure(page);
    await copyDrawing(page, null);
    await asDesktopApp(page, { pdf: plotPdf('#0b7285'), emf: plotEmf('#c2185b') });
    await page.keyboard.press('Control+V');
    await expect(page.getByText(/Added "Pasted drawing\.pdf" at its original size \(4\d(\.\d{1,3})? × 3\d(\.\d{1,3})? mm\), cropped to the artwork/)).toBeVisible();
    await expect(status(page)).toContainText('3 panels');

    await asDesktopApp(page, { emf: plotEmf('#c2185b') });
    await page.keyboard.press('Control+V');
    await expect(page.getByText(/Added "Pasted drawing\.emf" at its original size \(4\d(\.\d{1,3})? × 3\d(\.\d{1,3})? mm\), cropped to the artwork/)).toBeVisible();
    await expect(status(page)).toContainText('4 panels');

    for (const color of ['#0b7285', '#c2185b']) {
      const axes = await drawnMm(page, color);
      expect(axes).toHaveLength(1);
      expect(axes[0].w).toBeCloseTo(40, 1);
      expect(axes[0].h).toBeCloseTo(30, 1);
    }
    expect(overlapping(await panels(page))).toEqual([]);
  });

  test('an illustration saved on a full page comes in without the page, which can be shown again', async ({ page }) => {
    await openFigure(page);
    const before = await panels(page);
    // A letter-size page, as Canvas X and Illustrator save it, with a small drawing near one corner.
    const art = '<rect width="216" height="279" fill="#ffffff"/><rect x="20" y="25" width="50" height="40" fill="none" stroke="#0b7285" stroke-width="0.4"/><text x="30" y="50" font-size="3" font-family="Arial">Channel</text>';
    await copyDrawing(page, `<svg xmlns="http://www.w3.org/2000/svg" width="216mm" height="279mm" viewBox="0 0 216 279">${art}</svg>`);
    await page.keyboard.press('Control+V');
    await expect(page.getByText('at its original size (51.43 × 41.432 mm), cropped to the artwork')).toBeVisible();
    const added = (await panels(page))[2];
    expect(added.w).toBeLessThan(52);
    expect(added.h).toBeLessThan(48);
    expect((await drawnMm(page, '#0b7285'))[0].w).toBeCloseTo(50, 1);

    await page.getByTestId(`composer-panel-${added.id}`).click();
    await page.getByTestId('composer-panel-properties').click();
    const shown = page.getByRole('radiogroup', { name: 'Part of the drawing shown' });
    await expect(shown.getByRole('radio', { name: 'Artwork' })).toBeChecked();
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/artwork.png` });
    await shown.getByRole('radio', { name: 'Whole page' }).click();
    await expect(shown.getByRole('radio', { name: 'Whole page' })).toBeChecked();
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/wholepage.png` });
    const whole = (await panels(page))[2];
    expect(whole.w).toBeLessThanOrEqual(174);
    expect(whole.h / whole.w).toBeGreaterThan(1.2);
    // Neither choice changes the size of anything else.
    const sizes = (list: Box[]) => list.slice(0, 2).map((p) => [p.w, p.h]);
    expect(sizes(await panels(page))).toEqual(sizes(before));

    await shown.getByRole('radio', { name: 'Artwork' }).click();
    const back = (await panels(page))[2];
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/artwork-again.png` });
    expect(back.w / back.h).toBeCloseTo(added.w / added.h, 1);
    expect(sizes(await panels(page))).toEqual(sizes(before));

    // A crop of the user's own is neither.
    await page.getByLabel('Crop left percent').fill('0');
    await page.getByLabel('Crop left percent').press('Enter');
    await expect(shown.getByRole('radio', { name: 'Artwork' })).not.toBeChecked();
    await expect(shown.getByRole('radio', { name: 'Whole page' })).not.toBeChecked();
  });

  test('pasting text into a field, or cells onto a figure, adds no panel', async ({ page }) => {
    await openFigure(page);
    await copyDrawing(page, plotSvg('#0b7285'));
    await page.getByTestId('composer-layout-gallery-btn').click();
    await page.keyboard.press('Escape');
    await page.evaluate(() => {
      const field = document.createElement('input');
      field.id = 'typing-here';
      document.body.append(field);
      field.focus();
    });
    await page.keyboard.press('Control+V');
    await page.evaluate(() => document.getElementById('typing-here')!.remove());
    await page.evaluate(() =>
      navigator.clipboard.write([
        new ClipboardItem({
          'text/plain': new Blob(['1\t2\n3\t4'], { type: 'text/plain' }),
          'text/html': new Blob(['<table><tr><td>1</td><td>2</td></tr></table>'], { type: 'text/html' }),
        }),
      ]),
    );
    await page.keyboard.press('Control+V');
    await expect(page.getByText('Copied cells go in a data table')).toBeVisible();
    await expect(status(page)).toContainText('2 panels');
  });

  test('plots dropped together land side by side in name order, clear of the panels already there', async ({ page }) => {
    await openFigure(page);
    const before = await panels(page);
    await page.getByTestId('composer-artboard').evaluate(
      (board, svgs) => {
        const dt = new DataTransfer();
        for (const [name, text] of svgs) dt.items.add(new File([text], name, { type: 'image/svg+xml' }));
        const r = board.getBoundingClientRect();
        const at = { clientX: r.left + r.width / 2, clientY: r.top + r.height / 2, bubbles: true, cancelable: true, dataTransfer: dt };
        board.dispatchEvent(new DragEvent('dragover', at));
        board.dispatchEvent(new DragEvent('drop', at));
      },
      [
        ['plot 10.svg', plotSvg('#e8590c')],
        ['plot 2.svg', plotSvg('#0b7285')],
      ] as Array<[string, string]>,
    );
    await expect(status(page)).toContainText('4 panels');
    await expect(page.getByText('Added 2 pictures')).toBeVisible();
    const after = await panels(page);
    expect(after.slice(0, 2)).toEqual(before);
    expect(overlapping(after)).toEqual([]);
    const [first, second] = after.slice(2);
    expect(second.y).toBe(first.y);
    expect(second.x).toBeCloseTo(first.x + first.w + 4, 1);
    const place = async (color: string) =>
      page.getByTestId('composer-artboard').locator(`svg.sc-scene-svg [stroke="${color}"]`).first().evaluate((el) => el.getBoundingClientRect().left);
    expect(await place('#0b7285')).toBeLessThan(await place('#e8590c'));
    for (const color of ['#0b7285', '#e8590c']) expect((await drawnMm(page, color))[0].w).toBeCloseTo(40, 1);

    await page.keyboard.press('Control+Z');
    await expect(status(page)).toContainText('2 panels');
  });
});
