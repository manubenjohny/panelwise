/**
 * A drawing on a figure page, changed without a drawing program: stretched one way by a side
 * of its panel (its text, lines and symbols as they are), and its single pieces picked,
 * reworded, restyled, moved and taken out. The drawing here is made up.
 */
import fs from 'node:fs';
import { expect, openSample, test, type Page } from './support';

/** A made-up plot, 90 × 60 mm: 3 mm text, 0.3 mm lines and 2 mm symbols. */
const plotSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="90mm" height="60mm" viewBox="0 0 90 60">
<path d="M15 5V48H85" fill="none" stroke="#0b7285" stroke-width="0.3"/>
${[20, 40, 60, 80].map((x) => `<path d="M${x} 48V49.5" stroke="#444444" stroke-width="0.3"/><text x="${x}" y="53" font-size="3" text-anchor="middle" font-family="Arial">${x}</text>`).join('')}
<path d="M20 40L40 25L60 16L80 12" fill="none" stroke="#c2185b" stroke-width="0.4"/>
${[[20, 40], [40, 25], [60, 16], [80, 12]].map(([x, y]) => `<circle cx="${x}" cy="${y}" r="1" fill="#c2185b"/>`).join('')}
<text x="50" y="58" font-size="3" text-anchor="middle" font-family="Arial">Time (s)</text></svg>`;

const status = (page: Page) => page.getByTestId('status-bar');
const scene = (page: Page) => page.getByTestId('composer-artboard').locator('svg.sc-scene-svg').first();
const shot = async (page: Page, name: string) => {
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}.png` });
};

async function panels(page: Page) {
  return page.locator('[data-testid^="composer-panel-"].sc-overlay-hit').evaluateAll((els) =>
    els.map((el) => {
      const [x, y, w, h] = ['x', 'y', 'width', 'height'].map((a) => Number(el.getAttribute(a)));
      return { id: el.getAttribute('data-testid')!.replace('composer-panel-', ''), x, y, w, h };
    }),
  );
}

/** A figure with the made-up plot dropped on it as its third panel; returns that panel. */
async function figureWithPlot(page: Page) {
  await openSample(page, 'showcase-multipanel', { layout: 'layout-fig1' });
  await expect(page.getByTestId('figure-composer')).toBeVisible();
  await expect(status(page)).toContainText('2 panels');
  await page.getByTestId('composer-artboard').evaluate((board, svg) => {
    const dt = new DataTransfer();
    dt.items.add(new File([svg], 'plot.svg', { type: 'image/svg+xml' }));
    const r = board.getBoundingClientRect();
    const at = { clientX: r.left + r.width / 2, clientY: r.top + r.height / 2, bubbles: true, cancelable: true, dataTransfer: dt };
    board.dispatchEvent(new DragEvent('dragover', at));
    board.dispatchEvent(new DragEvent('drop', at));
  }, plotSvg);
  await expect(status(page)).toContainText('3 panels');
  return (await panels(page))[2];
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

/** What the plot looks like on the page, in millimetres. */
async function drawn(page: Page) {
  return scene(page).evaluate((svg) => {
    const k = (svg as SVGSVGElement).getScreenCTM()!.a;
    const size = (el: Element) => {
      const r = el.getBoundingClientRect();
      return { x: r.left / k, y: r.top / k, w: r.width / k, h: r.height / k };
    };
    const by = (attr: string, color: string) => [...svg.querySelectorAll('path')].filter((el) => (el.getAttribute(attr) ?? '').toLowerCase() === color);
    const text = (words: string) => [...svg.querySelectorAll('text')].find((t) => t.textContent === words);
    const label = text('Time (s)');
    return {
      axes: by('stroke', '#0b7285').map(size)[0],
      curve: by('stroke', '#c2185b').map(size)[0],
      symbols: by('fill', '#c2185b').map(size),
      labelMm: label ? (parseFloat(getComputedStyle(label).fontSize) * (label as SVGGraphicsElement).getScreenCTM()!.a) / k : null,
      label: label ? size(label) : null,
    };
  });
}

/** Where a piece of the drawing is on the screen: a text by its words, a line by its color. */
async function where(page: Page, what: { text: string } | { stroke: string } | { fill: string; n: number }) {
  return scene(page).evaluate((svg, w) => {
    if ('text' in w) {
      const own = [...svg.querySelectorAll('text[data-piece]')];
      const t = (own.length > 0 ? own : [...svg.querySelectorAll('text')]).find((el) => el.textContent === w.text);
      if (!t) return null;
      const r = t.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    }
    if ('stroke' in w) {
      const p = [...svg.querySelectorAll('path')].find((el) => (el.getAttribute('stroke') ?? '').toLowerCase() === w.stroke) as SVGPathElement | undefined;
      if (!p) return null;
      // Between two symbols, not under one.
      const at = p.getPointAtLength(p.getTotalLength() * 0.2);
      const m = p.getScreenCTM()!;
      return { x: m.a * at.x + m.c * at.y + m.e, y: m.b * at.x + m.d * at.y + m.f };
    }
    const s = [...svg.querySelectorAll('path')].filter((el) => (el.getAttribute('fill') ?? '').toLowerCase() === w.fill)[w.n];
    if (!s) return null;
    const r = s.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  }, what);
}

async function pick(page: Page, what: Parameters<typeof where>[1], shift = false) {
  const at = (await where(page, what))!;
  if (shift) await page.keyboard.down('Shift');
  await page.mouse.click(at.x, at.y);
  if (shift) await page.keyboard.up('Shift');
}

async function exportedSvg(page: Page): Promise<string> {
  await page.getByTestId('composer-export-trigger').click();
  const [dl] = await Promise.all([page.waitForEvent('download'), page.getByTestId('composer-export-svg').click()]);
  return fs.readFileSync((await dl.path())!, 'utf8');
}

test.describe('a drawing on the figure page', () => {
  test('a side of its panel stretches it one way; its text, lines and symbols stay as they are', async ({ page }) => {
    const d = await figureWithPlot(page);
    await page.getByTestId(`composer-panel-${d.id}`).click();
    const was = await drawn(page);
    expect(was.labelMm).toBeCloseTo(3, 1);
    expect(was.symbols[0].w).toBeCloseTo(2, 1);

    // Narrower by 18 mm from its right side: only the width changes.
    await dragHandle(page, `composer-resize-e-${d.id}`, -18, 0);
    const p1 = (await panels(page))[2];
    expect(p1.w).toBeCloseTo(d.w - 18, 0);
    expect(p1.h).toBeCloseTo(d.h, 1);
    const narrow = await drawn(page);
    expect(narrow.labelMm).toBeCloseTo(3, 1);
    for (const s of narrow.symbols) {
      expect(s.w).toBeCloseTo(2, 1);
      expect(s.h).toBeCloseTo(2, 1);
    }
    expect(narrow.axes.h).toBeCloseTo(was.axes.h, 1);
    expect(narrow.axes.w).toBeCloseTo(was.axes.w - 18, 0);
    expect(narrow.curve.w).toBeLessThan(was.curve.w - 10);
    expect(narrow.curve.h).toBeCloseTo(was.curve.h, 1);
    await shot(page, 'stretch-narrow');

    // Taller by 14 mm from its bottom: only the height changes.
    await dragHandle(page, `composer-resize-s-${d.id}`, 0, 14);
    const p2 = (await panels(page))[2];
    expect(p2.w).toBeCloseTo(p1.w, 1);
    expect(p2.h).toBeCloseTo(p1.h + 14, 0);
    const tall = await drawn(page);
    expect(tall.axes.w).toBeCloseTo(narrow.axes.w, 1);
    expect(tall.axes.h).toBeCloseTo(narrow.axes.h + 14, 0);
    for (const s of tall.symbols) expect(s.w).toBeCloseTo(s.h, 1);
    expect(tall.labelMm).toBeCloseTo(3, 1);

    // A corner makes it smaller in the shape it now has.
    await dragHandle(page, `composer-resize-${d.id}`, -8, -8);
    const p3 = (await panels(page))[2];
    expect(p3.w).toBeLessThan(p2.w - 2);
    expect(p3.h).toBeLessThan(p2.h - 2);
    const small = await drawn(page);
    expect(small.axes.w / small.axes.h).toBeCloseTo(tall.axes.w / tall.axes.h, 1);
    expect(small.labelMm).toBeCloseTo(3, 1);

    // The panel's settings say so and give the drawing's own proportions back.
    await page.getByTestId('composer-panel-properties').click();
    await expect(page.getByTestId('diagram-stretch-note')).toContainText('Stretched one way');
    await page.getByTestId('diagram-unstretch').click();
    await expect(page.getByTestId('diagram-stretch-note')).toContainText('Drag a side');
    const back = await drawn(page);
    expect(back.axes.w / back.axes.h).toBeCloseTo(was.axes.w / was.axes.h, 1);
    expect(back.labelMm).toBeCloseTo(3, 1);

    // One Undo per step.
    await page.keyboard.press('Control+z');
    await expect(page.getByTestId('diagram-stretch-note')).toContainText('Stretched one way');
  });

  test('its single pieces are picked, reworded, restyled, moved and taken out, and the exported file has it all', async ({ page }) => {
    const d = await figureWithPlot(page);
    await page.getByTestId(`composer-panel-${d.id}`).dblclick();
    const layer = page.getByTestId('drawing-piece-layer');
    await expect(layer).toBeVisible();
    await expect(page.getByTestId('drawing-piece-hint')).toBeVisible();
    await shot(page, 'pieces-entered');

    // A text: other words, larger, bold, in color.
    await pick(page, { text: 'Time (s)' });
    await expect(page.getByTestId('drawing-piece-count')).toHaveText('1 piece');
    await expect(page.getByTestId('drawing-piece-text')).toHaveValue('Time (s)');
    // Zoomed in, the box around the piece is still around it.
    const off = async () => {
      const piece = (await scene(page).locator('text[data-piece]', { hasText: 'Time (s)' }).boundingBox())!;
      const box = (await page.locator('[data-testid^="drawing-piece-box-"]').first().boundingBox())!;
      return Math.max(Math.abs(box.x - piece.x), Math.abs(box.y - piece.y), Math.abs(box.width - piece.width), Math.abs(box.height - piece.height));
    };
    // (The box stands two pixels off the piece on every side.)
    expect(await off()).toBeLessThan(6);
    const wide = (await scene(page).boundingBox())!.width;
    await page.getByRole('button', { name: 'Zoom in' }).click();
    await expect.poll(async () => (await scene(page).boundingBox())!.width).toBeGreaterThan(wide * 1.1);
    await expect.poll(off).toBeLessThan(6);
    await page.getByRole('button', { name: 'Reset zoom to 100%' }).click();
    await expect.poll(async () => (await scene(page).boundingBox())!.width).toBeLessThan(wide * 1.05);
    await expect.poll(off).toBeLessThan(6);
    await page.getByTestId('drawing-piece-text').fill('Time after the pulse (ms)');
    await page.getByTestId('drawing-piece-text').press('Enter');
    await expect(scene(page).getByText('Time after the pulse (ms)')).toHaveCount(1);
    await expect(scene(page).getByText('Time (s)', { exact: true })).toHaveCount(0);
    await expect(page.getByTestId('drawing-piece-size')).toHaveValue('8.504');
    await page.getByTestId('drawing-piece-size').fill('10');
    await page.getByTestId('drawing-piece-size').press('Enter');
    await page.getByTestId('drawing-piece-bold').click();
    await page.getByTestId('drawing-piece-text-color').click();
    await page.getByTestId('drawing-piece-text-color-1971c2').click();
    const label = scene(page).getByText('Time after the pulse (ms)');
    await expect(label).toHaveAttribute('font-weight', 'bold');
    await expect(label).toHaveAttribute('fill', '#1971c2');
    const pt = await label.evaluate((t) => {
      const k = (t as SVGGraphicsElement).ownerSVGElement!.getScreenCTM()!.a;
      return ((parseFloat(getComputedStyle(t).fontSize) * (t as SVGGraphicsElement).getScreenCTM()!.a) / k / 25.4) * 72;
    });
    expect(pt).toBeCloseTo(10, 1);

    // A line: another color, thicker, dashed. Other lines are not touched.
    await pick(page, { stroke: '#c2185b' });
    await expect(page.getByTestId('drawing-piece-thickness')).toHaveValue('1.134');
    await page.getByTestId('drawing-piece-thickness').fill('2');
    await page.getByTestId('drawing-piece-thickness').press('Enter');
    await page.getByTestId('drawing-piece-dash-dashed').click();
    await page.getByTestId('drawing-piece-line-color').click();
    await page.getByTestId('drawing-piece-line-color-2b8a3e').click();
    const curve = scene(page).locator('path[stroke="#2b8a3e"]');
    await expect(curve).toHaveCount(1);
    await expect(curve).toHaveAttribute('stroke-dasharray', /\d/);
    await expect(scene(page).locator('path[stroke="#0b7285"]')).toHaveCount(1);
    await expect(page.getByTestId('drawing-piece-dash-dashed')).toHaveAttribute('aria-checked', 'true');

    // Two symbols together: another fill, then moved by dragging one of them.
    await pick(page, { fill: '#c2185b', n: 0 });
    await pick(page, { fill: '#c2185b', n: 1 }, true);
    await expect(page.getByTestId('drawing-piece-count')).toHaveText('2 pieces');
    await page.getByTestId('drawing-piece-fill').click();
    await page.getByTestId('drawing-piece-fill-f08c00').click();
    await expect(scene(page).locator('path[fill="#f08c00"]')).toHaveCount(2);
    await expect(scene(page).locator('path[fill="#c2185b"]')).toHaveCount(2);
    const from = (await where(page, { fill: '#f08c00', n: 0 }))!;
    const other = (await where(page, { fill: '#f08c00', n: 1 }))!;
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(from.x + 12, from.y - 9, { steps: 3 });
    await page.mouse.move(from.x + 30, from.y - 22, { steps: 4 });
    // While it is dragged it is under the pointer already.
    const mid = (await where(page, { fill: '#f08c00', n: 0 }))!;
    expect(mid.x - from.x).toBeCloseTo(30, 0);
    await page.mouse.up();
    const to = (await where(page, { fill: '#f08c00', n: 0 }))!;
    const toOther = (await where(page, { fill: '#f08c00', n: 1 }))!;
    expect(to.x - from.x).toBeCloseTo(30, 0);
    expect(to.y - from.y).toBeCloseTo(-22, 0);
    expect(toOther.x - other.x).toBeCloseTo(30, 0);
    expect(toOther.y - other.y).toBeCloseTo(-22, 0);
    // The arrow keys move it a tenth of a millimetre at a time.
    const k = await scene(page).evaluate((svg) => (svg as SVGSVGElement).getScreenCTM()!.a);
    for (let i = 0; i < 5; i++) await page.keyboard.press('ArrowRight');
    expect(((await where(page, { fill: '#f08c00', n: 0 }))!.x - to.x) / k).toBeCloseTo(0.5, 1);
    await shot(page, 'pieces-changed');

    // A piece is taken out with Delete; Undo brings it back.
    await pick(page, { text: '80' });
    await page.keyboard.press('Delete');
    await expect(scene(page).getByText('80', { exact: true })).toHaveCount(0);
    await expect(page.getByTestId('figure-composer')).toBeVisible();
    await page.keyboard.press('Control+z');
    await expect(scene(page).getByText('80', { exact: true })).toHaveCount(1);
    await page.keyboard.press('Control+y');
    await expect(scene(page).getByText('80', { exact: true })).toHaveCount(0);

    // A box dragged over the tick labels picks them all; Escape lets go, Escape again leaves.
    const boxOf = (words: string) =>
      scene(page).evaluate((svg, w) => {
        // The drawing's own labels: the graphs beside it have numbers on their axes too.
        const r = [...svg.querySelectorAll('text[data-piece]')].find((el) => el.textContent === w)!.getBoundingClientRect();
        return { l: r.left, t: r.top, r: r.right, b: r.bottom };
      }, words);
    const first = await boxOf('20');
    const last = await boxOf('60');
    // From below the first label up past the last one: every piece wholly inside the box is picked.
    await page.mouse.move(first.l - 6, first.b + 3);
    await page.mouse.down();
    await page.mouse.move((first.l + last.r) / 2, first.t, { steps: 3 });
    await page.mouse.move(last.r + 6, last.t - 3, { steps: 3 });
    await expect(page.locator('.dp-marquee')).toBeVisible();
    await page.mouse.up();
    await expect(page.getByTestId('drawing-piece-count')).toHaveText('3 pieces');
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('drawing-piece-hint')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(layer).toHaveCount(0);
    // Nothing on the page says which piece is which any more.
    expect(await scene(page).locator('[data-piece]').count()).toBe(0);

    // The exported file has every change and no trace of how it was made.
    const svg = await exportedSvg(page);
    expect(svg).toContain('Time after the pulse (ms)');
    expect(svg).not.toContain('>Time (s)<');
    expect(svg).toContain('stroke="#2b8a3e"');
    expect(svg).toContain('fill="#f08c00"');
    expect(svg).not.toContain('>80<');
    expect(svg).not.toContain('data-piece');

    // The panel's settings count the changes and give the file's drawing back in one step.
    await page.getByTestId(`composer-panel-${d.id}`).click();
    await page.getByTestId('composer-panel-properties').click();
    await expect(page.getByTestId('diagram-pieces-note')).toContainText('5 pieces changed here.');
    await page.getByTestId('diagram-reset-pieces').click();
    await expect(scene(page).getByText('Time (s)', { exact: true })).toHaveCount(1);
    await expect(scene(page).getByText('80', { exact: true })).toHaveCount(1);
    await expect(scene(page).locator('path[fill="#c2185b"]')).toHaveCount(4);
    await expect(page.getByTestId('diagram-pieces-note')).toHaveCount(0);
    await page.keyboard.press('Control+z');
    await expect(scene(page).getByText('Time after the pulse (ms)')).toHaveCount(1);
    // The settings open the pieces as well.
    await page.getByTestId('diagram-edit-pieces').click();
    await expect(layer).toBeVisible();
    await page.getByTestId('drawing-piece-done').click();
    await expect(layer).toHaveCount(0);
  });
});
