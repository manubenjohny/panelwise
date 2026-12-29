/**
 * Panels on a figure page: resizing by any side, exact sizes, shaded titles, drawings that keep
 * their text, line and symbol sizes, and cropping that leaves every other panel's size alone.
 * All drawings and pictures here are made up.
 */
import { expect, openSample, test, type Page } from './support';

/** A made-up plot, 90 × 60 mm: 3 mm text, 0.3 mm lines and 2 mm symbols. */
const plotSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="90mm" height="60mm" viewBox="0 0 90 60">
<path d="M15 5V48H85" fill="none" stroke="#0b7285" stroke-width="0.3"/>
${[20, 40, 60, 80].map((x) => `<path d="M${x} 48V49.5" stroke="#444444" stroke-width="0.3"/><text x="${x}" y="53" font-size="3" text-anchor="middle" font-family="Arial">${x}</text>`).join('')}
<path d="M20 40L40 25L60 16L80 12" fill="none" stroke="#c2185b" stroke-width="0.4"/>
${[[20, 40], [40, 25], [60, 16], [80, 12]].map(([x, y]) => `<circle cx="${x}" cy="${y}" r="1" fill="#c2185b"/>`).join('')}
<text x="50" y="58" font-size="3" text-anchor="middle" font-family="Arial">Time (s)</text></svg>`;

/**
 * A made-up cartoon, 60 × 40 mm: names at 7 pt with long subscripts at 5 pt, so more of it
 * is written small than at full size, and a heading at 9 pt in another font.
 */
const cartoonSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="60mm" height="40mm" viewBox="0 0 60 40">
<rect x="4" y="12" width="52" height="24" rx="2" fill="none" stroke="#0b7285" stroke-width="0.3"/>
<text x="6" y="8" font-size="3.175" font-family="Times New Roman">Gating scheme</text>
${([['Kd', 'apparent,max', 8, 20], ['Ca', 'free,resting', 8, 28], ['Po', 'maximal,ctrl', 32, 20]] as const)
  .map(([name, sub, x, y]) => `<text x="${x}" y="${y}" font-size="2.469" font-family="Arial">${name}</text><text x="${x + 3.4}" y="${y + 0.6}" font-size="1.764" font-family="Arial">${sub}</text>`)
  .join('')}</svg>`;

const status = (page: Page) => page.getByTestId('status-bar');

/** Size (pt, to a tenth) and font of pieces of text drawn on the page. */
async function written(page: Page, ...texts: string[]) {
  return page
    .getByTestId('composer-artboard')
    .locator('svg.sc-scene-svg')
    .first()
    .evaluate((svg, wanted) => {
      const k = (svg as SVGSVGElement).getScreenCTM()!.a;
      return wanted.map((text) => {
        const t = [...svg.querySelectorAll('text')].find((el) => el.textContent === text);
        if (!t) return null;
        const mm = (parseFloat(getComputedStyle(t).fontSize) * (t as SVGGraphicsElement).getScreenCTM()!.a) / k;
        return { pt: Math.round((mm / 25.4) * 720) / 10, font: getComputedStyle(t).fontFamily.split(',')[0].replace(/["']/g, '') };
      });
    }, texts);
}

async function openFigure(page: Page) {
  await openSample(page, 'showcase-multipanel', { layout: 'layout-fig1' });
  await expect(page.getByTestId('figure-composer')).toBeVisible();
  await expect(status(page)).toContainText('2 panels');
}

async function panels(page: Page) {
  return page.locator('[data-testid^="composer-panel-"].sc-overlay-hit').evaluateAll((els) =>
    els.map((el) => {
      const [x, y, w, h] = ['x', 'y', 'width', 'height'].map((a) => Number(el.getAttribute(a)));
      return { id: el.getAttribute('data-testid')!.replace('composer-panel-', ''), x, y, w, h };
    }),
  );
}

/** Drop a file on the figure; a picture of `px` pixels is drawn first when no text is given. */
async function drop(page: Page, name: string, content: { svg: string } | { px: [number, number] }) {
  await page.getByTestId('composer-artboard').evaluate(
    async (board, [fileName, c]) => {
      let file: File;
      if ('svg' in c) file = new File([c.svg], fileName, { type: 'image/svg+xml' });
      else {
        const canvas = document.createElement('canvas');
        [canvas.width, canvas.height] = c.px;
        const g = canvas.getContext('2d')!;
        g.fillStyle = '#204060';
        g.fillRect(0, 0, ...c.px);
        g.fillStyle = '#ffd43b';
        g.fillRect(c.px[0] / 4, c.px[1] / 4, c.px[0] / 2, c.px[1] / 2);
        file = new File([await new Promise<Blob>((done) => canvas.toBlob((b) => done(b!), 'image/png'))], fileName, { type: 'image/png' });
      }
      const dt = new DataTransfer();
      dt.items.add(file);
      const r = board.getBoundingClientRect();
      const at = { clientX: r.left + r.width / 2, clientY: r.top + r.height / 2, bubbles: true, cancelable: true, dataTransfer: dt };
      board.dispatchEvent(new DragEvent('dragover', at));
      board.dispatchEvent(new DragEvent('drop', at));
    },
    [name, content] as const,
  );
}

/** Drag a handle of the selected panel by millimetres, without snapping. */
async function dragHandle(page: Page, testId: string, dx: number, dy: number) {
  const k = await page.getByTestId('composer-artboard').locator('svg.sc-overlay-svg').evaluate((svg) => (svg as SVGSVGElement).getScreenCTM()!.a);
  const b = (await page.getByTestId(testId).boundingBox())!;
  const x = b.x + b.width / 2;
  const y = b.y + b.height / 2;
  await page.keyboard.down('Alt');
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + (dx * k) / 2, y + (dy * k) / 2, { steps: 4 });
  await page.mouse.move(x + dx * k, y + dy * k, { steps: 4 });
  await page.mouse.up();
  await page.keyboard.up('Alt');
}

/** Sizes (mm) of what is drawn in one colour, and of the text, on the page. */
async function drawn(page: Page) {
  return page
    .getByTestId('composer-artboard')
    .locator('svg.sc-scene-svg')
    .first()
    .evaluate((svg) => {
      const k = (svg as SVGSVGElement).getScreenCTM()!.a;
      const size = (el: Element) => {
        const own = (el as SVGGraphicsElement).getBBox();
        const m = (el as SVGGraphicsElement).getScreenCTM()!;
        return { w: (own.width * m.a) / k, h: (own.height * m.d) / k, scale: m.a / k };
      };
      const byColor = (attr: string, color: string) => [...svg.querySelectorAll('*')].filter((el) => (el.getAttribute(attr) ?? '').toLowerCase() === color);
      return {
        axes: byColor('stroke', '#0b7285').map((el) => ({ ...size(el), line: Number(el.getAttribute('stroke-width')) * size(el).scale })),
        symbols: byColor('fill', '#c2185b').map(size),
        text: [...svg.querySelectorAll('text')]
          .filter((t) => t.textContent === 'Time (s)')
          .map((t) => parseFloat(getComputedStyle(t).fontSize) * size(t).scale),
      };
    });
}

const shot = async (page: Page, name: string) => {
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}.png` });
};

test.describe('panels on a figure', () => {
  test('a graph is resized by any side or corner and by exact size; the page grows; one undo each', async ({ page }) => {
    await openFigure(page);
    const before = await panels(page);
    const [a, b] = before;
    await page.getByTestId(`composer-panel-${b.id}`).click();
    await expect(page.getByTestId('composer-resize-handles')).toBeVisible();
    await shot(page, 'handles');

    // Left edge: the right edge stays.
    await dragHandle(page, `composer-resize-w-${b.id}`, 10, 0);
    let now = (await panels(page))[1];
    expect(now.w).toBeCloseTo(b.w - 10, 0);
    expect(now.x + now.w).toBeCloseTo(b.x + b.w, 1);
    expect([now.y, now.h]).toEqual([b.y, b.h]);

    // Bottom edge, past the end of the page.
    const board = page.getByTestId('composer-artboard');
    const tall = (await board.boundingBox())!.height;
    await dragHandle(page, `composer-resize-s-${b.id}`, 0, 25);
    now = (await panels(page))[1];
    expect(now.h).toBeCloseTo(b.h + 25, 0);
    expect((await board.boundingBox())!.height).toBeGreaterThan(tall);
    expect((await panels(page))[0]).toEqual(a);

    // Top-left corner, down to a small panel.
    await dragHandle(page, `composer-resize-nw-${b.id}`, 300, 300);
    now = (await panels(page))[1];
    expect(now.w).toBeCloseTo(30, 1);
    expect(now.h).toBeCloseTo(25, 1);
    await shot(page, 'small');

    // An exact size, to a thousandth of a millimetre: kept and shown as typed.
    await page.getByLabel('Selected panel W (mm)').fill('42.125');
    await page.getByLabel('Selected panel W (mm)').press('Enter');
    await page.getByLabel('Selected panel H (mm)').fill('31.005');
    await page.getByLabel('Selected panel H (mm)').press('Enter');
    now = (await panels(page))[1];
    expect([now.w, now.h]).toEqual([42.125, 31.005]);
    await expect(page.getByLabel('Selected panel W (mm)')).toHaveValue('42.125');
    await expect(page.getByLabel('Selected panel H (mm)')).toHaveValue('31.005');
    await expect(page.getByTestId('composer-artboard')).toContainText('42.125×31.005mm');

    await page.getByTestId('composer-panel-properties').focus();
    for (let i = 0; i < 5; i++) await page.keyboard.press('Control+Z');
    expect(await panels(page)).toEqual(before);
  });

  test('a position typed to three decimals is kept and shown; a finer one is rounded to the third', async ({ page }) => {
    await openFigure(page);
    const b = (await panels(page))[1];
    await page.getByTestId(`composer-panel-${b.id}`).click();
    await page.getByLabel('Selected panel X (mm)').fill('90.375');
    await page.getByLabel('Selected panel X (mm)').press('Enter');
    await page.getByLabel('Selected panel Y (mm)').fill('6.12345');
    await page.getByLabel('Selected panel Y (mm)').press('Enter');
    const now = (await panels(page))[1];
    expect([now.x, now.y]).toEqual([90.375, 6.123]);
    await expect(page.getByLabel('Selected panel X (mm)')).toHaveValue('90.375');
    await expect(page.getByLabel('Selected panel Y (mm)')).toHaveValue('6.123');
  });

  test('a picture keeps its shape while resized, and cropping it changes no other panel', async ({ page }) => {
    await openFigure(page);
    await drop(page, 'cells.png', { px: [800, 600] });
    await page.getByTestId('sheet-tab-figure').click();
    await expect(status(page)).toContainText('3 panels');
    const pic = (await panels(page))[2];
    await page.getByTestId(`composer-panel-${pic.id}`).click();
    await dragHandle(page, `composer-resize-${pic.id}`, -12, -9);
    const small = (await panels(page))[2];
    expect(small.w).toBeCloseTo(pic.w - 12, 0);
    const image = page.getByTestId('composer-artboard').locator('svg.sc-scene-svg image').first();
    const k = async () => page.getByTestId('composer-artboard').locator('svg.sc-overlay-svg').evaluate((svg) => (svg as SVGSVGElement).getScreenCTM()!.a);
    const shown = (await image.boundingBox())!;
    expect(shown.width / (await k())).toBeCloseTo(small.w, 0);
    expect(shown.width / shown.height).toBeCloseTo(4 / 3, 1);

    // Crop a quarter off the left: the kept part stays as large as it was.
    const sizes = (await panels(page)).map((p) => [p.w, p.h]);
    await page.getByTestId('composer-panel-properties').click();
    await page.getByLabel('Crop left percent').fill('25');
    await page.getByLabel('Crop left percent').press('Enter');
    const cropped = await panels(page);
    expect(cropped[2].w).toBeCloseTo(small.w * 0.75, 1);
    expect(cropped[2].h).toBeCloseTo(small.h, 1);
    expect(cropped.slice(0, 2).map((p) => [p.w, p.h])).toEqual(sizes.slice(0, 2));
    await shot(page, 'cropped');

    // Taking the crop off brings back the size it had.
    await page.getByLabel('Crop left percent').fill('0');
    await page.getByLabel('Crop left percent').press('Enter');
    expect((await panels(page))[2].w).toBeCloseTo(small.w, 1);
  });

  test('each panel can have a shaded title with its own text and colours', async ({ page }) => {
    await openFigure(page);
    const [a, b] = await panels(page);
    await page.getByTestId(`composer-panel-${a.id}`).click();
    await page.getByTestId('composer-panel-properties').click();
    await page.getByTestId('panel-title-text').fill('Wild type');
    await page.getByTestId('panel-title-text').press('Enter');
    const scene = page.getByTestId('composer-artboard').locator('svg.sc-scene-svg').first();
    await expect(scene.getByText('Wild type')).toBeVisible();

    await page.getByTestId('panel-title-fill').fill('#1b4f72');
    const bar = scene.locator('rect[fill="#1B4F72"]');
    await expect(bar).toHaveCount(1);
    // White text on a dark bar, unless a colour is chosen.
    await expect(scene.getByText('Wild type')).toHaveAttribute('fill', '#FFFFFF');
    await page.getByTestId('panel-title-color').fill('#ffd43b');
    await expect(scene.getByText('Wild type')).toHaveAttribute('fill', '#FFD43B');

    // The next title starts with the same look.
    await page.getByTestId(`composer-panel-${b.id}`).click();
    await page.getByTestId('panel-title-text').fill('Knock-out');
    await page.getByTestId('panel-title-text').press('Enter');
    await expect(bar).toHaveCount(2);
    await shot(page, 'titles');
    expect(await panels(page)).toEqual([a, b]);

    await page.getByTestId('panel-title-text').fill('');
    await page.getByTestId('panel-title-text').press('Enter');
    await expect(scene.getByText('Knock-out')).toHaveCount(0);
    await expect(bar).toHaveCount(1);
  });

  test('a drawing can keep its text, line and symbol sizes while its panel is resized', async ({ page }) => {
    await openFigure(page);
    await drop(page, 'plot.svg', { svg: plotSvg });
    await expect(status(page)).toContainText('3 panels');
    const d = (await panels(page))[2];
    await page.getByTestId(`composer-panel-${d.id}`).click();
    await page.getByTestId('composer-panel-properties').click();
    await expect(page.getByTestId('diagram-size')).toHaveText('At original size (71.307 × 54.996 mm)');
    const original = await drawn(page);
    expect(original.text[0]).toBeCloseTo(3, 2);
    expect(original.axes[0].line).toBeCloseTo(0.3, 2);

    await page.getByTestId('diagram-keep-sizes').check();
    const same = await drawn(page);
    expect(same.axes[0].w).toBeCloseTo(original.axes[0].w, 1);
    expect(same.text[0]).toBeCloseTo(3, 2);

    const w0 = (await panels(page))[2].w;
    await page.getByLabel('Selected panel W (mm)').fill('60');
    await page.getByLabel('Selected panel W (mm)').press('Enter');
    const w1 = (await panels(page))[2].w;
    expect(w1).toBe(60);
    const small = await drawn(page);
    expect(small.text[0]).toBeCloseTo(3, 2);
    expect(small.axes[0].line).toBeCloseTo(0.3, 2);
    for (const s of small.symbols) expect(s.w).toBeCloseTo(2, 1);
    // Only the plot area takes up the change.
    expect(original.axes[0].w - small.axes[0].w).toBeCloseTo(w0 - w1, 0);
    await shot(page, 'kept');

    await page.getByTestId('diagram-keep-symbols').uncheck();
    expect((await drawn(page)).symbols[0].w).toBeLessThan(1.7);
    await page.getByTestId('diagram-text-size').fill('6');
    await page.getByTestId('diagram-text-size').press('Enter');
    expect((await drawn(page)).text[0]).toBeCloseTo((6 * 25.4) / 72, 2);

    // Scaled as a whole again: 60 mm of the 71.3 mm drawing.
    await page.getByTestId('diagram-keep-sizes').uncheck();
    expect((await drawn(page)).text[0]).toBeCloseTo((3 * 60) / 71.3, 1);
  });

  test('a drawing’s text size is that of its main text, and can be matched to the figure’s', async ({ page }) => {
    await openFigure(page);
    await drop(page, 'cartoon.svg', { svg: cartoonSvg });
    await expect(status(page)).toContainText('3 panels');
    const d = (await panels(page))[2];
    await page.getByTestId(`composer-panel-${d.id}`).click();
    await page.getByTestId('composer-panel-properties').click();
    const labels = () => written(page, 'Kd', 'apparent,max', 'Gating scheme');
    expect(await labels()).toEqual([{ pt: 7, font: 'Arial' }, { pt: 5, font: 'Arial' }, { pt: 9, font: 'Times New Roman' }]);
    // The names, not the many subscripts, are what the drawing is written in.
    await expect(page.getByTestId('diagram-text-drawn')).toHaveText('Most of its text is drawn at 7 pt, some at 9 pt.');

    // One size: the heading comes down to the names; subscripts stay smaller.
    await page.getByTestId('diagram-one-text-size').check();
    expect(await labels()).toEqual([{ pt: 7, font: 'Arial' }, { pt: 5, font: 'Arial' }, { pt: 7, font: 'Times New Roman' }]);
    await expect(page.getByTestId('diagram-text-drawn')).toHaveText('Its text is drawn at 7 pt.');
    await page.getByTestId('diagram-one-text-size').uncheck();
    expect((await labels())[2]).toEqual({ pt: 9, font: 'Times New Roman' });

    // Kept sizes: the size shown and typed is the names', and the subscripts follow.
    await page.getByTestId('diagram-keep-sizes').check();
    // 2.469 mm in the file: the field says it to three decimals.
    await expect(page.getByTestId('diagram-text-size')).toHaveValue('6.999');
    await page.getByTestId('diagram-text-size').fill('10');
    await page.getByTestId('diagram-text-size').press('Enter');
    expect(await labels()).toEqual([{ pt: 10, font: 'Arial' }, { pt: 7.1, font: 'Arial' }, { pt: 12.9, font: 'Times New Roman' }]);
    await page.getByTestId('diagram-keep-sizes').uncheck();

    // Matched to the figure: its size for all the text, its font, kept when the panel is resized.
    const match = page.getByTestId('diagram-match-text');
    const figurePt = Number(/\(([\d.]+) pt\)/.exec((await match.textContent()) ?? '')![1]);
    expect(figurePt).toBeGreaterThanOrEqual(6);
    await expect(match).toHaveText(`Match the figure’s text (${figurePt} pt)`);
    await match.click();
    await expect(match).toBeDisabled();
    await expect(match).toHaveText(`Text matches the figure (${figurePt} pt)`);
    await expect(page.getByTestId('diagram-keep-sizes')).toBeChecked();
    await expect(page.getByTestId('diagram-one-text-size')).toBeChecked();
    await expect(page.getByTestId('diagram-figure-font')).toBeChecked();
    await expect(page.getByTestId('diagram-text-size')).toHaveValue(String(figurePt));
    const sub = Math.round((figurePt * 50) / 7) / 10;
    expect(await labels()).toEqual([{ pt: figurePt, font: 'Arial' }, { pt: sub, font: 'Arial' }, { pt: figurePt, font: 'Arial' }]);
    await page.getByLabel('Selected panel W (mm)').fill('45');
    await page.getByLabel('Selected panel W (mm)').press('Enter');
    expect(await labels()).toEqual([{ pt: figurePt, font: 'Arial' }, { pt: sub, font: 'Arial' }, { pt: figurePt, font: 'Arial' }]);
    await shot(page, 'matched-text');

    // Its own font again: no longer a match, and the button says what it would do.
    await page.getByTestId('diagram-figure-font').uncheck();
    expect((await labels())[2]).toEqual({ pt: figurePt, font: 'Times New Roman' });
    await expect(match).toBeEnabled();
  });
  test('a panel being moved is drawn under the pointer, and nothing of the move is left behind', async ({ page }) => {
    await openFigure(page);
    await drop(page, 'plot.svg', { svg: plotSvg });
    await expect(status(page)).toContainText('3 panels');
    const scene = page.getByTestId('composer-artboard').locator('svg.sc-scene-svg').first();
    const markup = () => scene.evaluate((svg) => svg.innerHTML);
    /** Where the first drawn part of a panel is on the screen. */
    const partAt = (id: string) =>
      scene.evaluate((svg, panelId) => {
        const r = [...svg.querySelectorAll('[data-panelid]')].find((el) => el.getAttribute('data-panelid') === panelId)!.getBoundingClientRect();
        return { x: r.left, y: r.top };
      }, id);

    /** Take a panel 30 px right and 20 px down without snapping; resolves to how far it was drawn from its place meanwhile. */
    const move = async (id: string) => {
      const from = await partAt(id);
      const b = (await page.getByTestId(`composer-panel-${id}`).first().boundingBox())!;
      const [x, y] = [b.x + b.width / 2, b.y + b.height / 2];
      await page.keyboard.down('Alt');
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x + 12, y + 8, { steps: 3 });
      await page.mouse.move(x + 30, y + 20, { steps: 3 });
      await expect(page.getByTestId('composer-drag-badge')).toBeVisible();
      await expect.poll(async () => Math.round((await partAt(id)).x - from.x)).toBeGreaterThan(20);
      const during = await partAt(id);
      await page.mouse.up();
      await page.keyboard.up('Alt');
      await expect(page.getByTestId('composer-drag-badge')).toHaveCount(0);
      return { dx: during.x - from.x, dy: during.y - from.y };
    };
    /** The figure as it stands is exactly what a fresh drawing of it holds. */
    const sameAsFresh = async () => {
      await page.mouse.move(5, 5);
      const now = await markup();
      await page.getByRole('button', { name: 'Graph', exact: true }).first().click();
      await expect(page.getByTestId('composer-artboard')).toHaveCount(0);
      await page.getByRole('button', { name: 'Figure', exact: true }).first().click();
      await expect(scene).toBeVisible();
      expect(await markup()).toBe(now);
    };

    // A drawing is shifted on the screen as it is.
    const [graph, , drawing] = await panels(page);
    const before = await markup();
    let by = await move(drawing.id);
    expect(by.dx).toBeGreaterThan(26);
    expect(by.dx).toBeLessThan(34);
    // Downwards it goes no further than the page lets it.
    expect(by.dy).toBeGreaterThan(5);
    expect(by.dy).toBeLessThan(24);
    await expect.poll(markup).not.toBe(before);
    await sameAsFresh();

    // A graph in a figure that lines its axes up is drawn again as it goes; it follows the pointer too.
    await expect(page.getByTestId('composer-align-axes')).toHaveAttribute('aria-pressed', 'true');
    by = await move(graph.id);
    expect(by.dx).toBeGreaterThan(20);
    await sameAsFresh();

    // Without lined-up axes the graph is shifted as it is, like the drawing.
    await page.getByTestId('composer-align-axes').click();
    await expect(page.getByTestId('composer-align-axes')).toHaveAttribute('aria-pressed', 'false');
    by = await move(graph.id);
    expect(by.dx).toBeGreaterThan(26);
    expect(by.dx).toBeLessThan(34);
    await sameAsFresh();
  });
});
