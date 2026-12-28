/**
 * Plots and values that an analysis program (FlowFRET) sends with a link: the first time they
 * become panels, sent again they update what the figure already has. All data here is made up.
 */
import fs from 'node:fs';
import { clickMenu, expect, openSample, test, type Page } from './support';

const board = (page: Page) => page.getByTestId('composer-artboard');
const scene = (page: Page) => board(page).locator('svg.sc-scene-svg');
const status = (page: Page) => page.getByTestId('status-bar');
const panelBoxes = (page: Page) => page.locator('[data-testid^="composer-panel-"].sc-overlay-hit');

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const sent = (link: object, art: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="60mm" height="40mm" viewBox="0 0 60 40">\n <metadata id="panelwise-link">${esc(JSON.stringify({ panelwise: 1, app: 'FlowFRET', version: '1.9.0', ...link }))}</metadata>${art}</svg>`;
const plot = (fill: string, more: object = {}) =>
  sent({ kind: 'plot', key: 'uid-1/ea', name: 'NT EA', alt: 'Day 1|NT EA', ...more }, `<rect x="6" y="5" width="48" height="30" fill="${fill}"/><path d="M6 35L54 5" stroke="#111" fill="none"/>`);
const values = (columns: Record<string, number[]>) =>
  sent(
    { kind: 'values', key: 'values/ka/demo', name: 'Ka values', table: { title: 'Ka values', yTitle: '𝘒_{a} (1/a.u.)', log: true, columns: Object.entries(columns).map(([name, v]) => ({ name, values: v })) } },
    '<rect x="6" y="5" width="20" height="30" fill="#bcd3ea"/>',
  );

/** Drop an SVG file on the figure page, at a place given as fractions of the page. */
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

/** Paste copied SVG text on the figure, as Ctrl+V does. */
async function paste(page: Page, svg: string) {
  await page.evaluate((text) => {
    const dt = new DataTransfer();
    dt.setData('text/plain', text);
    document.body.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
  }, svg);
}

const filled = (page: Page, colour: string) => scene(page).locator(`[fill="${colour}"]`);
const boxOf = (page: Page, n: number) => panelBoxes(page).nth(n).evaluate((el) => ['x', 'y', 'width', 'height'].map((a) => el.getAttribute(a)).join(' '));

test.describe('figures sent from an analysis program', () => {
  test('a plot sent again replaces the one in its panel; undo, pasting and a saved file work the same', async ({ page }) => {
    await openSample(page, 'showcase-multipanel', { layout: 'layout-fig1' });
    await expect(status(page)).toContainText('2 panels');
    await drop(page, 'NT EA.svg', plot('#1f6cb8'), 0.5, 0.75);
    await expect(status(page)).toContainText('3 panels');
    await expect(filled(page, '#1f6cb8')).toHaveCount(1);
    const place = await boxOf(page, 2);

    // Sent again after a change, dropped somewhere else on the page.
    await drop(page, 'NT EA.svg', plot('#c2255c'), 0.2, 0.2);
    await expect(page.getByText(/Updated panel c from FlowFRET \("NT EA\.svg"\)/)).toBeVisible();
    await expect(filled(page, '#c2255c')).toHaveCount(1);
    await expect(filled(page, '#1f6cb8')).toHaveCount(0);
    await expect(status(page)).toContainText('3 panels');
    expect(await boxOf(page, 2)).toBe(place);

    await page.keyboard.press('Control+z');
    await expect(filled(page, '#1f6cb8')).toHaveCount(1);
    await expect(filled(page, '#c2255c')).toHaveCount(0);

    // Copied and pasted: the same plot, known by its other name after its files were loaded anew.
    await paste(page, plot('#2f9e44', { key: 'uid-7/ea' }));
    await expect(page.getByText(/Updated panel c from FlowFRET \("NT EA\.svg"\)/)).toBeVisible();
    await expect(filled(page, '#2f9e44')).toHaveCount(1);
    await expect(status(page)).toContainText('3 panels');
    expect(await boxOf(page, 2)).toBe(place);

    // Another plot is a new panel.
    await drop(page, 'NT ED.svg', plot('#e8590c', { key: 'uid-7/ed', name: 'NT ED', alt: 'Day 1|NT ED' }), 0.8, 0.9);
    await expect(status(page)).toContainText('4 panels');

    // The link is kept in the saved file.
    const [dl] = await Promise.all([page.waitForEvent('download'), page.keyboard.press('Control+s')]);
    const file = fs.readFileSync((await dl.path())!);
    await page.goto('/?fixture=qpcr-quantstudio');
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), clickMenu(page, 'File', 'Open…')]);
    await chooser.setFiles({ name: 'mine.panelwise', mimeType: 'application/zip', buffer: file });
    await page.locator('[data-testid^="nav-layouts-"]').first().click();
    await expect(filled(page, '#2f9e44')).toHaveCount(1);
    await drop(page, 'NT EA.svg', plot('#7048e8', { key: 'uid-7/ea' }), 0.5, 0.5);
    await expect(page.getByText(/Updated panel c from FlowFRET/)).toBeVisible();
    await expect(filled(page, '#7048e8')).toHaveCount(1);
    await expect(filled(page, '#2f9e44')).toHaveCount(0);
    await expect(status(page)).toContainText('4 panels');
  });

  test('plots pasted before the program wrote links are linked when the same plots are sent once more', async ({ page }) => {
    await openSample(page, 'showcase-multipanel', { layout: 'layout-fig1' });
    await expect(status(page)).toContainText('2 panels');
    const pictures = await page.evaluate(() =>
      [3, 7, 9].map((seed) => {
        const canvas = document.createElement('canvas');
        [canvas.width, canvas.height] = [60, 40];
        const g = canvas.getContext('2d')!;
        const px = g.createImageData(60, 40);
        let r = seed;
        for (let i = 0; i < px.data.length; i++) px.data[i] = i % 4 === 3 ? 255 : (r = (r * 16807) % 2147483647) & 255;
        g.putImageData(px, 0, 0);
        return canvas.toDataURL('image/png');
      }),
    );
    const art = (n: number, line: string) => `<image x="6" y="5" width="48" height="30" xlink:href="${pictures[n]}"/><path d="M6 35L54 5" stroke="${line}" fill="none"/>`;
    const old = (n: number) => `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="60mm" height="40mm" viewBox="0 0 60 40">${art(n, '#111111')}</svg>`;
    const now = (n: number, line: string) => sent({ kind: 'plot', key: `uid-${n}/ea`, name: `File ${n} EA` }, art(n, line)).replace('<svg ', '<svg xmlns:xlink="http://www.w3.org/1999/xlink" ');
    const lines = (colour: string) => scene(page).locator(`[stroke="${colour}"]`);

    // As the older program sent them: no link.
    await drop(page, 'Pasted drawing 1.svg', old(0), 0.3, 0.7);
    await expect(status(page)).toContainText('3 panels');
    await page.getByTestId('sheet-tab-figure').click();
    await drop(page, 'Pasted drawing 2.svg', old(1), 0.7, 0.95);
    await expect(status(page)).toContainText('4 panels');
    await expect(lines('#111111')).toHaveCount(2);
    const places = [await boxOf(page, 2), await boxOf(page, 3)];

    // The same two plots and a third one, sent together by the program that now writes links.
    await board(page).evaluate(
      (el, files) => {
        const dt = new DataTransfer();
        for (const [name, text] of files) dt.items.add(new File([text], name, { type: 'image/svg+xml' }));
        const b = el.getBoundingClientRect();
        const at = { clientX: b.left + b.width * 0.5, clientY: b.top + b.height * 0.5, bubbles: true, cancelable: true, dataTransfer: dt };
        el.dispatchEvent(new DragEvent('dragover', at));
        el.dispatchEvent(new DragEvent('drop', at));
      },
      [['File 0 EA.svg', now(0, '#c2255c')], ['File 1 EA.svg', now(1, '#c2255c')], ['File 2 EA.svg', now(2, '#c2255c')]] as const,
    );
    await expect(page.getByText(/Linked 2 panels to FlowFRET: sent again, the plots update them/)).toBeVisible();
    await expect(status(page)).toContainText('5 panels');
    await expect(lines('#c2255c')).toHaveCount(3);
    await expect(lines('#111111')).toHaveCount(0);
    expect([await boxOf(page, 2), await boxOf(page, 3)]).toEqual(places);

    // From now on a changed plot (another picture of the data) updates its panel.
    await drop(page, 'File 1 EA.svg', sent({ kind: 'plot', key: 'uid-1/ea', name: 'File 1 EA' }, art(2, '#2f9e44')).replace('<svg ', '<svg xmlns:xlink="http://www.w3.org/1999/xlink" '), 0.1, 0.1);
    // (Its letter depends on where the test dropped the panels: letters follow the place on the page.)
    await expect(page.getByText(/Updated panel [c-e] from FlowFRET \("File 1 EA\.svg"\)/)).toBeVisible();
    await expect(lines('#2f9e44')).toHaveCount(1);
    await expect(status(page)).toContainText('5 panels');
    expect(await boxOf(page, 3)).toBe(places[1]);
  });

  test('a plot dropped onto an older plot without a link takes its panel; dropped elsewhere it is a new panel', async ({ page }) => {
    await openSample(page, 'showcase-multipanel', { layout: 'layout-fig1' });
    await expect(status(page)).toContainText('2 panels');
    // As a plotting library signs its drawings: the older plot and the new one come from the same one.
    const made =
      '<metadata><rdf:RDF xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:cc="http://creativecommons.org/ns#" xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">' +
      '<cc:Work><dc:creator><cc:Agent><dc:title>Matplotlib v3.9.0, https://matplotlib.org/</dc:title></cc:Agent></dc:creator></cc:Work></rdf:RDF></metadata>';
    const art = (fill: string) => `${made}<rect x="6" y="5" width="48" height="30" fill="${fill}"/>`;
    const now = (fill: string) => sent({ kind: 'plot', key: 'uid-9/ea', name: 'NT EA', alt: 'Day 1|NT EA' }, art(fill));
    await drop(page, 'Pasted drawing 1.svg', `<svg xmlns="http://www.w3.org/2000/svg" width="60mm" height="40mm" viewBox="0 0 60 40">${art('#3b5bdb')}</svg>`, 0.3, 0.75);
    await expect(status(page)).toContainText('3 panels');
    await expect(filled(page, '#3b5bdb')).toHaveCount(1);
    const place = await boxOf(page, 2);
    const centre = await panelBoxes(page)
      .nth(2)
      .evaluate((el) => {
        const r = el.getBoundingClientRect();
        const b = document.querySelector('[data-testid="composer-artboard"]')!.getBoundingClientRect();
        return [(r.left + r.width / 2 - b.left) / b.width, (r.top + r.height / 2 - b.top) / b.height] as const;
      });

    // On an empty place: a new panel, and a word on how the older plot gets its link.
    await drop(page, 'NT EA.svg', now('#1f6cb8'), 0.85, 0.95);
    await expect(page.getByText(/Older plots here have no link: a new plot dropped onto one replaces it/)).toBeVisible();
    await expect(status(page)).toContainText('4 panels');
    await page.keyboard.press('Control+z');
    await expect(status(page)).toContainText('3 panels');

    // Onto the older plot: it takes the panel, which stays where and as it was.
    await drop(page, 'NT EA.svg', now('#1f6cb8'), centre[0], centre[1]);
    await expect(page.getByText(/Replaced the plot in panel c with "NT EA\.svg" from FlowFRET: sent again, the plot updates it — ⌘Z to undo/)).toBeVisible();
    await expect(status(page)).toContainText('3 panels');
    await expect(filled(page, '#1f6cb8')).toHaveCount(1);
    await expect(filled(page, '#3b5bdb')).toHaveCount(0);
    expect(await boxOf(page, 2)).toBe(place);

    // Linked from now on: sent again, dropped anywhere, it updates that panel.
    await drop(page, 'NT EA.svg', now('#c2255c'), 0.1, 0.1);
    await expect(page.getByText(/Updated panel c from FlowFRET \("NT EA\.svg"\)/)).toBeVisible();
    await expect(filled(page, '#c2255c')).toHaveCount(1);
    await expect(status(page)).toContainText('3 panels');
    expect(await boxOf(page, 2)).toBe(place);

    // Each was one step.
    await page.keyboard.press('Control+z');
    await expect(filled(page, '#1f6cb8')).toHaveCount(1);
    await page.keyboard.press('Control+z');
    await expect(filled(page, '#3b5bdb')).toHaveCount(1);
    await expect(filled(page, '#1f6cb8')).toHaveCount(0);
  });

  test('several things sent in one drop are one step to undo', async ({ page }) => {
    await openSample(page, 'showcase-multipanel', { layout: 'layout-fig1' });
    await expect(status(page)).toContainText('2 panels');
    await drop(page, 'NT EA.svg', plot('#1f6cb8'), 0.5, 0.75);
    await expect(status(page)).toContainText('3 panels');
    await page.getByTestId('sheet-tab-figure').click();

    // A plot that is here, its values and a plot that is new, dragged together.
    await board(page).evaluate(
      (el, files) => {
        const dt = new DataTransfer();
        for (const [name, text] of files) dt.items.add(new File([text], name, { type: 'image/svg+xml' }));
        const b = el.getBoundingClientRect();
        const at = { clientX: b.left + b.width * 0.5, clientY: b.top + b.height * 0.95, bubbles: true, cancelable: true, dataTransfer: dt };
        el.dispatchEvent(new DragEvent('dragover', at));
        el.dispatchEvent(new DragEvent('drop', at));
      },
      [
        ['NT EA.svg', plot('#c2255c')],
        ['Ka values.svg', values({ NT: [6e-5, 5e-5], CT: [3e-5] })],
        ['NT ED.svg', plot('#e8590c', { key: 'uid-1/ed', name: 'NT ED', alt: 'Day 1|NT ED' })],
      ] as const,
    );
    await expect(page.getByText(/Added bar graph "Ka values" from FlowFRET: 3 values in 2 groups\. Updated panel c from FlowFRET \("NT EA\.svg"\) — ⌘Z to undo\. Added "NT ED\.svg"/)).toBeVisible();
    await expect(status(page)).toContainText('5 panels');
    await expect(filled(page, '#c2255c')).toHaveCount(1);
    await expect(filled(page, '#e8590c')).toHaveCount(1);
    await expect(filled(page, '#1f6cb8')).toHaveCount(0);
    // The new panels do not lie on one another.
    const boxes = await panelBoxes(page).evaluateAll((els) => els.map((el) => ['x', 'y', 'width', 'height'].map((a) => Number(el.getAttribute(a)))));
    const [graph, added] = [boxes[3], boxes[4]];
    expect(graph[0] + graph[2] <= added[0] || added[0] + added[2] <= graph[0] || graph[1] + graph[3] <= added[1] || added[1] + added[3] <= graph[1]).toBe(true);

    await page.keyboard.press('Control+z');
    await expect(status(page)).toContainText('3 panels');
    await expect(filled(page, '#1f6cb8')).toHaveCount(1);
    await expect(filled(page, '#c2255c')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Data Tables 2' })).toHaveCount(1);
  });

  test('values become a bar graph, and values sent again fill the same graph', async ({ page }) => {
    await openSample(page, 'showcase-multipanel', { layout: 'layout-fig1' });
    await expect(status(page)).toContainText('2 panels');
    await drop(page, 'Ka values.svg', values({ NT: [6e-5, 5e-5, 7e-5], 'L-1': [1.2e-6, 9e-7], CT: [3e-5, 4e-5] }), 0.5, 0.8);
    await expect(page.getByText('Added bar graph "Ka values" from FlowFRET: 7 values in 3 groups')).toBeVisible();
    await expect(status(page)).toContainText('3 panels');
    // A graph drawn here, not the drawing that carried the values.
    await expect(scene(page).locator('[fill="#bcd3ea"]')).toHaveCount(0);
    const graph = scene(page).locator('[data-role="bar"]');
    const bars = await graph.count();
    await expect(scene(page).getByText('L-1', { exact: true })).toHaveCount(1);
    // Dropped on a full page it lies over the two graphs; its letter is the one of that place.
    await expect(page.getByRole('button', { name: /^[a-c] Ka values Column$/ })).toHaveCount(1);
    await expect(page.getByRole('button', { name: 'Ka values n=7' })).toHaveCount(1);
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/sent-values.png` });

    await drop(page, 'Ka values.svg', values({ NT: [6e-5, 5e-5], CT: [3e-5, 4e-5, 2e-5], 'L-3': [4e-6] }), 0.1, 0.1);
    await expect(page.getByText('Updated "Ka values" from FlowFRET: 6 values in 3 groups (1 new, 1 no longer sent)')).toBeVisible();
    await expect(status(page)).toContainText('3 panels');
    await expect(scene(page).getByText('L-3', { exact: true })).toHaveCount(1);
    await expect(scene(page).getByText('L-1', { exact: true })).toHaveCount(0);
    expect(await graph.count()).toBe(bars);
    await expect(page.getByRole('button', { name: 'Ka values n=6' })).toHaveCount(1);
    await expect(page.getByRole('button', { name: 'Data Tables 3' })).toHaveCount(1);

    await page.keyboard.press('Control+z');
    await expect(scene(page).getByText('L-1', { exact: true })).toHaveCount(1);
  });
});
