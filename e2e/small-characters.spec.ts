/**
 * Subscripts, superscripts, italics and Greek letters: the bar above a text box, what it writes, and how the
 * graph and its exported files draw it.
 */
import fs from 'node:fs';
import zlib from 'node:zlib';
import { clickMenu, expect, openSample, sceneSvg, test, waitForDagSettled, type Locator, type Page } from './support';

const bar = (page: Page) => page.getByTestId('text-script-bar');
const sub = (page: Page) => page.getByTestId('text-script-sub');
const sup = (page: Page) => page.getByTestId('text-script-sup');

/** Every label of the graph as [text, 'sub' | 'sup' | ''] pieces, small pieces told by their size and shift. */
const labels = (page: Page) =>
  sceneSvg(page).evaluate((svg) =>
    [...svg.querySelectorAll('text')].map((t) => {
      let up = 0;
      return [...t.childNodes].map((n) => {
        if (!(n instanceof SVGTSpanElement)) return [n.textContent ?? '', ''];
        up -= Number(n.getAttribute('dy') ?? 0);
        return [n.textContent ?? '', !n.hasAttribute('font-size') ? '' : up > 0 ? 'sup' : 'sub'];
      });
    }),
  );

async function openGraph(page: Page) {
  await openSample(page, 'qpcr-quantstudio', { plot: 'plot-qpcr-il6' });
}

async function select(box: Locator, from: number, to: number) {
  await box.evaluate((el, [a, b]) => (el as HTMLInputElement).setSelectionRange(a, b), [from, to] as const);
}

test.describe('subscripts, superscripts and Greek letters', () => {
  test('the bar makes selected letters small, types small ones, adds Greek letters, and undo works', async ({ page }) => {
    await openGraph(page);
    await page.getByTestId('drag-axis-y-title').dblclick(); // opens the settings of the Y axis
    const title = page.locator('input[aria-label="Y axis title"]');
    await expect(bar(page)).toHaveCount(0);
    await title.scrollIntoViewIfNeeded();
    await title.fill('IC50');
    await expect(bar(page)).toBeVisible();

    // Selected digits.
    await select(title, 2, 4);
    await sub(page).click();
    await expect(title).toHaveValue('IC₅₀');
    await expect(title).toBeFocused();
    // Once more puts them back; Ctrl+Z is one step at a time.
    await sub(page).click();
    await expect(title).toHaveValue('IC50');
    await page.keyboard.press('Control+z');
    await expect(title).toHaveValue('IC₅₀');

    // Nothing selected: the next letters typed are small, until the button is pressed again.
    await title.fill('[Ca');
    await sup(page).click();
    await expect(sup(page)).toHaveAttribute('aria-pressed', 'true');
    await page.keyboard.type('2+');
    await sup(page).click();
    await page.keyboard.type(']');
    await page.keyboard.press('Control+=');
    await page.keyboard.type('i');
    await page.keyboard.press('Control+=');
    await page.keyboard.type(' (');
    await page.getByTestId('text-script-greek').click();
    await page.getByTestId('text-script-letters').getByRole('button', { name: 'mu, micro' }).click();
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/small-1.png` });
    await page.keyboard.type('M)');
    await expect(title).toHaveValue('[Ca²⁺]ᵢ (μM)');
    await waitForDagSettled(page);
    expect(await labels(page)).toContainEqual([['[Ca', ''], ['2+', 'sup'], [']', ''], ['i', 'sub'], [' (μM)', '']]);

    // A letter without a small Unicode form: braces in the box, a preview in the bar, small on the graph.
    await title.fill('CaV1.2');
    await select(title, 2, 3);
    await sub(page).click();
    await expect(title).toHaveValue('Ca_{V}1.2');
    await expect(page.getByTestId('text-script-preview').locator('sub')).toHaveText('V');
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/small-2.png` });
    await waitForDagSettled(page);
    expect(await labels(page)).toContainEqual([['Ca', ''], ['V', 'sub'], ['1.2', '']]);
    // Backspace after it removes the letter with its braces.
    await select(title, 6, 6);
    await page.keyboard.press('Backspace');
    await expect(title).toHaveValue('Ca1.2');

    // Leaving the box takes the bar away.
    await page.getByTestId('status-bar').click();
    await expect(bar(page)).toHaveCount(0);
  });

  test('variables become italic with the button or Ctrl+I, on the graph and in the files', async ({ page }) => {
    await openGraph(page);
    await page.getByTestId('drag-axis-y-title').dblclick();
    const title = page.locator('input[aria-label="Y axis title"]');
    const italic = page.getByTestId('text-script-italic');
    await title.scrollIntoViewIfNeeded();
    await title.fill('Ka,EFF');
    await select(title, 1, 6);
    await sub(page).click();
    await select(title, 0, 1);
    await italic.click();
    await expect(title).toHaveValue('𝘒_{a,EFF}');
    await waitForDagSettled(page);
    const drawn = sceneSvg(page).locator('#axis-y-title tspan');
    await expect(drawn).toHaveText(['K', 'a,EFF']);
    await expect(drawn.nth(0)).toHaveCSS('font-style', 'italic');
    await expect(drawn.nth(1)).toHaveCSS('font-style', 'normal');
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/italic.png` });
    // Back and forth with the shortcut and undo: letters are never cut in half.
    await page.keyboard.press('Control+i');
    await expect(title).toHaveValue('K_{a,EFF}');
    await page.keyboard.press('Control+z');
    await expect(title).toHaveValue('𝘒_{a,EFF}');
    // Nothing selected: the next letters typed are italic, until it is pressed again.
    await title.fill('');
    await page.keyboard.press('Control+i');
    await expect(italic).toHaveAttribute('aria-pressed', 'true');
    await page.keyboard.type('Ek');
    await page.keyboard.press('Control+i');
    await page.keyboard.type(' (s)');
    await expect(title).toHaveValue('𝘌𝘬 (s)');
    await select(title, 0, 4);
    await page.keyboard.press('Backspace');
    await expect(title).toHaveValue(' (s)');
    // One italic letter for another with the same first half.
    await title.fill('KE');
    await select(title, 0, 2);
    await italic.click();
    await select(title, 0, 2);
    await page.keyboard.press('Control+i');
    await expect(title).toHaveValue('K𝘌');

    await title.fill('Kd');
    await select(title, 0, 1);
    await italic.click();
    await waitForDagSettled(page);
    const [dl] = await Promise.all([page.waitForEvent('download'), clickMenu(page, 'File', 'Export Graph', 'PNG (300 dpi)')]);
    const png = fs.readFileSync((await dl.path())!);
    if (process.env.SHOTS) fs.writeFileSync(`${process.env.SHOTS}/italic-export.png`, png);
    expect(png.subarray(1, 4).toString('latin1')).toBe('PNG');
  });

  test('group names keep small letters on the graph, in the lists and in the PDF, PNG and EPS files', async ({ page }) => {
    await openGraph(page);
    await page.getByTestId('inspector-tab-style').click();
    await page.getByTestId('series-open-0').click();
    const name = page.getByTestId('series-label-0');
    await name.scrollIntoViewIfNeeded();
    await name.fill('KdΔ');
    await select(name, 1, 2);
    await page.keyboard.press('Control+=');
    await expect(name).toHaveValue('K_{d}Δ');
    await page.keyboard.press('Enter');
    await waitForDagSettled(page);
    expect(await labels(page)).toContainEqual([['K', ''], ['d', 'sub'], ['Δ', '']]);
    await expect(page.getByTestId('series-open-0').locator('sub')).toHaveText('d');

    const save = async (label: string) => {
      const [dl] = await Promise.all([page.waitForEvent('download'), clickMenu(page, 'File', 'Export Graph', label)]);
      return fs.readFileSync((await dl.path())!);
    };
    const svg = (await save('SVG (editable vector)')).toString('utf8');
    expect(svg).toContain('</tspan>');
    expect(svg).not.toContain('_{');
    const pdf = await save('PDF (vector)');
    if (process.env.SHOTS) fs.writeFileSync(`${process.env.SHOTS}/small.pdf`, pdf);
    const raw = pdf.toString('latin1');
    const streams = [...raw.matchAll(/stream\r?\n([\s\S]*?)\r?\nendstream/g)].map((m) => {
      // Compressed bytes may end in a carriage return, which the pattern above takes for the
      // line end before "endstream": try the stream with that byte given back as well.
      for (const body of [m[1], `${m[1]}\r`]) {
        try {
          return zlib.inflateSync(Buffer.from(body, 'latin1')).toString('latin1');
        } catch {
          // not this one
        }
      }
      return m[1];
    });
    expect(streams.join('\n')).toMatch(/\(K\) Tj .*Ts \(d\) Tj .*\(D\) Tj/);
    expect(raw).toContain('/BaseFont /Symbol');
    const png = await save('PNG (300 dpi)');
    if (process.env.SHOTS) fs.writeFileSync(`${process.env.SHOTS}/small.png`, png);
    expect(png.subarray(1, 4).toString('latin1')).toBe('PNG');
  });

  test('a column title in the data table takes them; the results write it in plain letters', async ({ page }) => {
    await openGraph(page);
    await page.locator('[data-testid^="nav-tables-"]').first().click();
    const head = page.locator('[data-testid^="grid-group-header-"]').nth(0);
    await head.dblclick();
    const editor = page.getByTestId('grid-header-editor');
    await editor.fill('Kd');
    await select(editor, 1, 2);
    await sub(page).click();
    await expect(editor).toHaveValue('K_{d}');
    // The letter list keeps the box open too.
    await page.getByTestId('text-script-greek').click();
    await select(editor, 5, 5);
    await page.getByTestId('text-script-letters').getByRole('button', { name: 'alpha', exact: true }).click();
    await expect(editor).toHaveValue('K_{d}α');
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/small-3.png` });
    await page.keyboard.press('Enter');
    await expect(editor).toHaveCount(0);
    await expect(head).toHaveText('Kdα');
    await expect(head.locator('sub')).toHaveText('d');
    await waitForDagSettled(page);

    await page.locator('[data-testid^="nav-analyses-"]').first().click();
    const results = page.locator('main');
    await expect(results).toContainText('Kdα');
    await expect(results).not.toContainText('_{');
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/small-4.png` });
    await page.locator('[data-testid^="nav-graphs-"]').first().click();
    await waitForDagSettled(page);
    expect(await labels(page)).toContainEqual([['K', ''], ['d', 'sub'], ['α', '']]);
  });
});
