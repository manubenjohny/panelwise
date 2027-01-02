/**
 * Figures, exports and the tool windows.
 *
 * Ports these groups of the old SigCurve suite to Panelwise's menu-bar interface:
 * - the multi-panel figure composer (widths, layout gallery, auto-layout, panel letters,
 *   colour-blind preview);
 * - graph and figure exports (SVG, vector PDF, PNG 300 dpi, TIFF), checked byte by byte;
 * - the windows reached from the menus: New Data Table, Analyze, Verify Math, R / Python code,
 *   Methods text, Import Data, ELN / Notion and the Agent Hub;
 * - the Code Studio's reproducible .zip, the AI copy-context and paste-back patch;
 * - the method & validation pill on results sheets, the algorithm registry and the SHA-256
 *   validation certificate.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import zlib from 'node:zlib';
import { test, expect, waitForDagSettled, openSample, clickMenu, sceneSvg, type Locator, type Page } from './support';

// ============================================================================
// Helpers local to this file
// ============================================================================

/** Number of checks in the offline numerical self-test (packages/stat-core/src/selftest). */
const SELF_TEST_CHECKS = 45;

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

/** CRC-32 as used by PNG chunks (Node 22's zlib.crc32 is not in every 22.x). */
function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** The figure composer's page SVG (the rendered figure, not the editing overlay). */
function artboardSvg(page: Page): Locator {
  return page.getByTestId('composer-artboard').locator('svg.sc-scene-svg').first();
}

interface DownloadedFile {
  name: string;
  bytes: Buffer;
}

/** Runs `trigger`, waits for the download it starts and returns the file. */
/** `says`: the message shown with it. It goes after 3 s, and the finished file can take longer to arrive. */
async function downloadFrom(page: Page, trigger: () => Promise<unknown>, says?: string | RegExp): Promise<DownloadedFile> {
  const [dl] = await Promise.all([page.waitForEvent('download'), trigger()]);
  if (says) await expect(page.getByTestId('studio-toast')).toContainText(says);
  expect(await dl.failure()).toBeNull();
  const filePath = await dl.path();
  expect(filePath).toBeTruthy();
  return { name: dl.suggestedFilename(), bytes: fs.readFileSync(filePath!) };
}

/** Physical size in pixels of `mm` at `dpi` (the exporters round to whole pixels). */
function pxAt(mm: number, dpi: number): number {
  return Math.round((mm / 25.4) * dpi);
}

/** Checks a PNG file chunk by chunk and returns its size, dpi and how much of it is not white. */
function readPng(bytes: Buffer) {
  expect(Array.from(bytes.subarray(0, 8)), 'PNG signature').toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const chunks: Array<{ type: string; data: Buffer }> = [];
  let off = 8;
  while (off + 12 <= bytes.length) {
    const len = bytes.readUInt32BE(off);
    const type = bytes.toString('ascii', off + 4, off + 8);
    const data = bytes.subarray(off + 8, off + 8 + len);
    const crc = bytes.readUInt32BE(off + 8 + len);
    expect(crc >>> 0, `CRC of PNG chunk ${type}`).toBe(crc32(bytes.subarray(off + 4, off + 8 + len)));
    chunks.push({ type, data });
    off += 12 + len;
  }
  expect(off, 'PNG ends exactly after its last chunk').toBe(bytes.length);
  expect(chunks[0]?.type).toBe('IHDR');
  expect(chunks.at(-1)?.type).toBe('IEND');
  const ihdr = chunks[0].data;
  const width = ihdr.readUInt32BE(0);
  const height = ihdr.readUInt32BE(4);
  expect(ihdr[8], 'bit depth').toBe(8);
  expect(ihdr[9], 'colour type RGBA').toBe(6);
  const phys = chunks.find((c) => c.type === 'pHYs');
  expect(phys, 'PNG has a pHYs (dpi) chunk').toBeTruthy();
  expect(phys!.data[8], 'pHYs unit is metres').toBe(1);
  const dpi = (phys!.data.readUInt32BE(0) * 0.0254);
  // The pixels decompress to exactly one filter byte + RGBA per pixel on every row.
  const raw = zlib.inflateSync(Buffer.concat(chunks.filter((c) => c.type === 'IDAT').map((c) => c.data)));
  expect(raw.length, 'decoded PNG size').toBe((width * 4 + 1) * height);
  let inked = 0;
  for (let y = 0; y < height; y++) {
    const row = y * (width * 4 + 1);
    expect(raw[row], 'PNG rows use filter 0 (None)').toBe(0);
    for (let x = 0; x < width; x++) {
      const p = row + 1 + x * 4;
      if (raw[p] < 200 || raw[p + 1] < 200 || raw[p + 2] < 200) inked++;
    }
  }
  return { width, height, dpi, inkedFraction: inked / (width * height) };
}

/** Checks a baseline little-endian TIFF and returns its size, dpi and compression. */
function readTiff(bytes: Buffer) {
  expect(bytes.toString('ascii', 0, 2), 'TIFF byte order').toBe('II');
  expect(bytes.readUInt16LE(2), 'TIFF magic 42').toBe(42);
  const ifd = bytes.readUInt32LE(4);
  const count = bytes.readUInt16LE(ifd);
  const tags = new Map<number, { type: number; count: number; value: number }>();
  for (let i = 0; i < count; i++) {
    const at = ifd + 2 + i * 12;
    const type = bytes.readUInt16LE(at + 2);
    const n = bytes.readUInt32LE(at + 4);
    const value = type === 3 && n === 1 ? bytes.readUInt16LE(at + 8) : bytes.readUInt32LE(at + 8);
    tags.set(bytes.readUInt16LE(at), { type, count: n, value });
  }
  const rational = (tag: number) => {
    const t = tags.get(tag)!;
    return bytes.readUInt32LE(t.value) / bytes.readUInt32LE(t.value + 4);
  };
  const width = tags.get(256)!.value;
  const height = tags.get(257)!.value;
  const strips = tags.get(273)!;
  const counts = tags.get(279)!;
  const stripOffsets =
    strips.count === 1 ? [strips.value] : Array.from({ length: strips.count }, (_, i) => bytes.readUInt32LE(strips.value + i * 4));
  const stripCounts =
    counts.count === 1 ? [counts.value] : Array.from({ length: counts.count }, (_, i) => bytes.readUInt32LE(counts.value + i * 4));
  for (let i = 0; i < stripOffsets.length; i++) {
    expect(stripOffsets[i] + stripCounts[i], `TIFF strip ${i} lies inside the file`).toBeLessThanOrEqual(bytes.length);
    expect(stripCounts[i]).toBeGreaterThan(0);
  }
  const rowsPerStrip = tags.get(278)!.value;
  expect(stripOffsets.length, 'strips cover every row').toBe(Math.ceil(height / rowsPerStrip));
  return {
    width,
    height,
    samplesPerPixel: tags.get(277)!.value,
    compression: tags.get(259)!.value,
    xDpi: rational(282),
    yDpi: rational(283),
    resolutionUnit: tags.get(296)!.value,
  };
}

/** Walks a JPEG's segments up to its picture data and returns its size, resolution and number of colour components. */
function readJpeg(bytes: Buffer) {
  expect(bytes.readUInt16BE(0), 'JPEG starts with SOI').toBe(0xffd8);
  expect(bytes.readUInt16BE(bytes.length - 2), 'JPEG ends with EOI').toBe(0xffd9);
  let off = 2;
  let width = 0;
  let height = 0;
  let dpi = 0;
  let components = 0;
  let baseline = false;
  while (off + 4 <= bytes.length) {
    expect(bytes[off], 'a JPEG segment starts with 0xFF').toBe(0xff);
    const marker = bytes[off + 1];
    const len = bytes.readUInt16BE(off + 2);
    if (marker === 0xe0) {
      expect(bytes.toString('latin1', off + 4, off + 8), 'JFIF header').toBe('JFIF');
      expect(bytes[off + 11], 'density is in dots per inch').toBe(1);
      dpi = bytes.readUInt16BE(off + 12);
      expect(bytes.readUInt16BE(off + 14), 'same resolution both ways').toBe(dpi);
    }
    if (marker === 0xc0) {
      baseline = true;
      height = bytes.readUInt16BE(off + 5);
      width = bytes.readUInt16BE(off + 7);
      components = bytes[off + 9];
    }
    if (marker === 0xda) break;
    off += 2 + len;
  }
  expect(baseline, 'a baseline JPEG').toBe(true);
  return { width, height, dpi, components };
}

/** Has the browser itself decode a picture file, and returns its size, a corner pixel and how much of it is dark. */
async function browserDecode(page: Page, bytes: Buffer, mime: string) {
  return page.evaluate(
    async ([b64, type]) => {
      const bin = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
      const bmp = await createImageBitmap(new Blob([bin], { type }));
      const canvas = new OffscreenCanvas(bmp.width, bmp.height);
      const g = canvas.getContext('2d')!;
      g.drawImage(bmp, 0, 0);
      const d = g.getImageData(0, 0, bmp.width, bmp.height).data;
      let dark = 0;
      for (let i = 0; i < d.length; i += 4) if (d[i] + d[i + 1] + d[i + 2] < 300) dark += 1;
      return { width: bmp.width, height: bmp.height, corner: [d[0], d[1], d[2]], darkFraction: dark / (d.length / 4) };
    },
    [bytes.toString('base64'), mime] as const,
  );
}

/** Checks a PDF's header, trailer and cross-reference table and returns its page size in points. */
function readPdf(bytes: Buffer) {
  const text = bytes.toString('latin1');
  expect(text.slice(0, 8), 'PDF header').toBe('%PDF-1.4');
  expect(text.trimEnd().endsWith('%%EOF'), 'PDF ends with %%EOF').toBe(true);
  const startxref = Number(/startxref\s+(\d+)\s+%%EOF\s*$/.exec(text)?.[1]);
  expect(text.slice(startxref, startxref + 4), 'startxref points at the xref table').toBe('xref');
  const box = /\/MediaBox \[0 0 ([\d.]+) ([\d.]+)\]/.exec(text);
  expect(box, 'PDF page has a MediaBox').toBeTruthy();
  return { text, widthPt: Number(box![1]), heightPt: Number(box![2]) };
}

/** Lists the files in a .zip from its central directory. */
function readZipNames(bytes: Buffer): string[] {
  expect(Array.from(bytes.subarray(0, 4)), 'ZIP local header signature').toEqual([0x50, 0x4b, 0x03, 0x04]);
  let eocd = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65_557); i--) {
    if (bytes.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  expect(eocd, 'ZIP end-of-central-directory record').toBeGreaterThan(0);
  const entries = bytes.readUInt16LE(eocd + 10);
  let at = bytes.readUInt32LE(eocd + 16);
  const names: string[] = [];
  for (let i = 0; i < entries; i++) {
    expect(bytes.readUInt32LE(at), `ZIP central directory entry ${i}`).toBe(0x02014b50);
    const nameLen = bytes.readUInt16LE(at + 28);
    const extraLen = bytes.readUInt16LE(at + 30);
    const commentLen = bytes.readUInt16LE(at + 32);
    const localOffset = bytes.readUInt32LE(at + 42);
    expect(bytes.readUInt32LE(localOffset), `ZIP local header of entry ${i}`).toBe(0x04034b50);
    names.push(bytes.toString('utf8', at + 46, at + 46 + nameLen));
    at += 46 + nameLen + extraLen + commentLen;
  }
  return names;
}

/** Reads `x`, `y`, `width`, `height` (mm) of a composer panel's overlay rectangle. */
async function panelBoxMm(page: Page, panelId: string) {
  const rect = page.getByTestId(`composer-panel-${panelId}`);
  await expect(rect).toBeVisible();
  const [x, y, width, height] = await Promise.all(
    ['x', 'y', 'width', 'height'].map(async (a) => Number(await rect.getAttribute(a))),
  );
  return { x, y, width, height, right: x + width, bottom: y + height };
}

/** The figure's size from the status bar ("174 × 76 mm · 2 panels"). */
async function figureSizeMm(page: Page) {
  const text = (await page.getByTestId('status-bar').textContent()) ?? '';
  const m = /(\d+(?:\.\d+)?) × (\d+(?:\.\d+)?) mm · (\d+) panels?/.exec(text);
  expect(m, `status bar shows the figure size: "${text}"`).toBeTruthy();
  return { widthMm: Number(m![1]), heightMm: Number(m![2]), panels: Number(m![3]) };
}

/** Both panels sit on the page, inside its edges, without overlapping. */
async function expectPanelsOnPage(page: Page, ids: string[]) {
  const { widthMm, heightMm } = await figureSizeMm(page);
  const boxes = [];
  for (const id of ids) {
    const b = await panelBoxMm(page, id);
    expect(b.x, `${id} left edge`).toBeGreaterThanOrEqual(0);
    expect(b.y, `${id} top edge`).toBeGreaterThanOrEqual(0);
    expect(b.right, `${id} right edge inside ${widthMm} mm`).toBeLessThanOrEqual(widthMm + 0.05);
    expect(b.bottom, `${id} bottom edge inside ${heightMm} mm`).toBeLessThanOrEqual(heightMm + 0.05);
    boxes.push({ id, ...b });
  }
  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i];
      const b = boxes[j];
      const overlap = a.x < b.right - 0.05 && b.x < a.right - 0.05 && a.y < b.bottom - 0.05 && b.y < a.bottom - 0.05;
      expect(overlap, `${a.id} and ${b.id} overlap`).toBe(false);
    }
  }
  return boxes;
}

/** The letters drawn on the figure, in order. */
async function panelLetters(page: Page) {
  return artboardSvg(page).locator('[data-role="panel-label"]').allTextContents();
}

/** No horizontal overflow in the app chrome, and the menu-bar menus side by side inside the window. */
async function expectCleanChrome(page: Page, label: string, extraSelectors: string[] = []) {
  const selectors = [
    'html',
    'body',
    '#root',
    '[data-testid="sigcurve-studio"]',
    '.pm-bar',
    '.sc-status',
    '.sc-navigator',
    '.sc-inspector',
    '.sc-inspector-tabs',
    '.ps-bar',
    '.sc-canvas-bar',
    '.sc-float-bar',
    ...extraSelectors,
  ];
  const overflow = await page.locator(selectors.join(', ')).evaluateAll((nodes) =>
    nodes
      .filter((el) => el.scrollWidth > el.clientWidth + 1)
      .map((el) => `${el.tagName.toLowerCase()}.${String(el.className)} (scroll=${el.scrollWidth} > client=${el.clientWidth})`),
  );
  expect(overflow, `Horizontal overflow at ${label}`).toEqual([]);

  const vp = page.viewportSize()!;
  const menus = ['file', 'edit', 'view', 'insert', 'analysis', 'window', 'help'];
  let prevRight = -Infinity;
  for (const id of menus) {
    const box = await page.getByTestId(`menu-${id}`).boundingBox();
    expect(box, `menu ${id} is shown at ${label}`).not.toBeNull();
    expect(box!.x, `menu ${id} clipped left at ${label}`).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width, `menu ${id} clipped right at ${label}`).toBeLessThanOrEqual(vp.width + 1);
    expect(box!.x, `menu ${id} overlaps the menu before it at ${label}`).toBeGreaterThanOrEqual(prevRight - 1);
    prevRight = box!.x + box!.width;
  }
}

/** Every visible button has a name a screen reader can read (aria-label, text or title). */
async function expectNamedButtons(page: Page, label: string) {
  const unnamed = await page.locator('button:visible').evaluateAll((buttons) =>
    buttons
      .filter((b) => !(b.getAttribute('aria-label') ?? '').trim() && !(b.textContent ?? '').trim() && !(b.getAttribute('title') ?? '').trim())
      .map((b) => b.outerHTML.slice(0, 120)),
  );
  expect(unnamed, `Buttons without an accessible name at ${label}`).toEqual([]);
}

// ============================================================================
// 1. Multi-panel figure composer
// ============================================================================

test.describe('Figure composer', () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test('sets 1, 1.5 and 2 column widths, arranges panels from the layout gallery and grid buttons, letters panels a/b or A/B, and previews colour-blind vision without changing the figure', async ({
    page,
  }) => {
    await openSample(page, 'showcase-multipanel', { layout: 'layout-fig1' });
    const composer = page.getByTestId('figure-composer');
    await expect(composer).toBeVisible();
    await expect(page.getByTestId('composer-float-bar')).toBeVisible();
    const status = page.getByTestId('status-bar');
    await expect(status).toContainText('174 × 76 mm · 2 panels');
    const svg = artboardSvg(page);
    await expect(svg).toHaveAttribute('width', '174mm');

    // --- Figure widths: 1 column (85 mm), 1.5 column (120 mm), 2 column (174 mm) ---
    for (const [id, mm, name] of [
      ['single', 85, '1 column'],
      ['one-and-half', 120, '1.5 column'],
      ['double', 174, '2 column'],
    ] as const) {
      const pill = page.getByTestId(`composer-preset-${id}`);
      await expect(pill).toContainText(`${name}${mm} mm`);
      await pill.click();
      await expect(pill).toHaveAttribute('aria-pressed', 'true');
      await expect(composer.locator('[data-testid^="composer-preset-"][aria-pressed="true"]')).toHaveCount(1);
      await expect(status).toContainText(`${mm} ×`);
      await expect(svg).toHaveAttribute('width', `${mm}mm`);
      await expect(page.getByTestId('studio-toast')).toContainText(`Figure size: ${name} (${mm} mm)`);
      // The panels follow the new width and stay on the page.
      await expectPanelsOnPage(page, ['panel-a', 'panel-b']);
    }

    // --- Grid buttons: 1×2 stacks the panels, 2×1 puts them side by side, Auto-Fit picks for the page ---
    const beforeStack = await svg.innerHTML();
    await page.getByTestId('composer-layout-1x2').click();
    await expect(page.getByTestId('studio-toast')).toContainText('Arranged panels in 1×2 grid');
    await expect.poll(() => svg.innerHTML()).not.toBe(beforeStack);
    {
      const [a, b] = await expectPanelsOnPage(page, ['panel-a', 'panel-b']);
      expect(b.y, 'stacked: b below a').toBeGreaterThanOrEqual(a.bottom - 0.05);
      expect(Math.abs(a.x - b.x), 'stacked: same left edge').toBeLessThan(0.1);
    }

    await page.getByTestId('composer-layout-2x1').click();
    await expect(page.getByTestId('studio-toast')).toContainText('Arranged panels in 2×1 grid');
    {
      const [a, b] = await expectPanelsOnPage(page, ['panel-a', 'panel-b']);
      expect(b.x, 'side by side: b right of a').toBeGreaterThanOrEqual(a.right - 0.05);
      expect(Math.abs(a.y - b.y), 'side by side: same top edge').toBeLessThan(0.1);
    }

    await page.getByTestId('composer-layout-autofit').click();
    await expect(page.getByTestId('studio-toast')).toContainText(/Auto-fitted 2 panels into 2×1 grid/);
    await expectPanelsOnPage(page, ['panel-a', 'panel-b']);

    // --- Layout gallery: "Narrow + wide" gives panel b twice panel a's width ---
    await page.getByTestId('composer-layout-gallery-btn').click();
    const gallery = page.getByTestId('layout-gallery');
    await expect(gallery).toBeVisible();
    await expect(gallery).toContainText('2 panels');
    await expect(gallery).toContainText('For 2 panels');
    // Auto-Fit's two-column grid is the gallery's "1 × 2" (rows × columns) layout, shown as current.
    await expect(gallery.getByTestId('layout-template-grid-1x2').first()).toHaveAttribute('aria-pressed', 'true');
    await gallery.getByTestId('layout-template-narrow-wide').first().click();
    await expect(gallery).toBeHidden();
    await expect(page.getByTestId('studio-toast')).toContainText('Arranged figure as "Narrow + wide"');
    // Applying a gallery layout sets the page height from the layout's shape (0.4 × 174 mm).
    await expect(status).toContainText('174 × 70 mm · 2 panels');
    {
      const [a, b] = await expectPanelsOnPage(page, ['panel-a', 'panel-b']);
      expect(b.width / a.width, 'narrow + wide: b is twice as wide as a').toBeCloseTo(2, 1);
      expect(Math.abs(a.height - b.height)).toBeLessThan(0.1);
    }

    // A layout with a spare cell leaves an empty "+ Add" cell and keeps both panels.
    await page.getByTestId('composer-layout-gallery-btn').click();
    await expect(gallery.getByTestId('layout-template-narrow-wide').first()).toHaveAttribute('aria-pressed', 'true');
    await gallery.getByTestId('layout-template-big-top-2').first().click();
    await expect(page.getByTestId('studio-toast')).toContainText('Arranged figure as "Large top, 2 below"');
    await expect(page.getByTestId('composer-empty-cell-2')).toBeVisible();
    {
      const [a, b] = await expectPanelsOnPage(page, ['panel-a', 'panel-b']);
      expect(b.y, 'large top: b is in the row below a').toBeGreaterThanOrEqual(a.bottom - 0.05);
    }

    // Undo goes back to "Narrow + wide".
    await page.keyboard.press('ControlOrMeta+z');
    await expect(page.getByTestId('composer-empty-cell-2')).toHaveCount(0);
    await expect(status).toContainText('174 × 70 mm · 2 panels');

    // --- Panel letters: a, b → A, B → off → a, b ---
    expect(await panelLetters(page)).toEqual(['a', 'b']);
    await page.getByTestId('composer-label-uppercase-bold').click();
    await expect(page.getByTestId('composer-label-uppercase-bold')).toHaveAttribute('aria-pressed', 'true');
    await expect.poll(() => panelLetters(page)).toEqual(['A', 'B']);
    await page.getByTestId('composer-label-none').click();
    await expect(svg.locator('[data-role="panel-label"]')).toHaveCount(0);
    await page.getByTestId('composer-label-lowercase-bold').click();
    await expect.poll(() => panelLetters(page)).toEqual(['a', 'b']);

    // --- Colour-blind preview: changes what is drawn, says so in the status bar, and goes back exactly ---
    const normalSvg = await svg.innerHTML();
    const deutan = page.getByTestId('composer-cvd-deuteranopia');
    await deutan.click();
    await expect(deutan).toHaveClass(/active/);
    await expect(deutan).toHaveAttribute('aria-pressed', 'true');
    await expect(status).toContainText('CVD Preview: deuteranopia');
    await expect.poll(() => svg.innerHTML()).not.toBe(normalSvg);

    await page.getByTestId('composer-cvd-tritanopia').click();
    await expect(status).toContainText('CVD Preview: tritanopia');

    await page.getByTestId('composer-cvd-none').click();
    await expect(page.getByTestId('composer-cvd-none')).toHaveAttribute('aria-pressed', 'true');
    await expect(status).not.toContainText('CVD Preview:');
    await expect.poll(() => svg.innerHTML()).toBe(normalSvg);

    await expectCleanChrome(page, 'figure composer 1440x900');
  });

  // Includes the navigator's expand/collapse arrows on figure and panel rows.
  test('every visible button on a figure sheet has an accessible name', async ({ page }) => {
    await openSample(page, 'showcase-multipanel', { layout: 'layout-fig1' });
    await expect(page.getByTestId('figure-composer')).toBeVisible();
    await expect(page.getByTestId('nav-layouts-layout-fig1')).toBeVisible();
    await expectNamedButtons(page, 'figure sheet 1440x900');
  });
});

// ============================================================================
// 2. Exports: SVG, vector PDF, PNG 300 dpi, TIFF
// ============================================================================

test.describe('Graph and figure exports', () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test('exports the IC50 graph as valid SVG, vector PDF, PNG 300 dpi and TIFF 600 dpi files at its exact size', async ({ page }) => {
    await openSample(page, 'dose-response-4pl', { plot: 'plot-ic50' });
    await expect(page.getByTestId('plot-canvas')).toBeVisible();
    await expect(page.getByTestId('status-bar')).toContainText('89 × 65 mm');
    const W = 89;
    const H = 65;
    // What is on screen is the same size as what is exported.
    await expect(sceneSvg(page)).toHaveAttribute('width', `${W}mm`);
    await expect(sceneSvg(page).locator('#layer-fit-curves')).toHaveCount(1);

    // SVG from the graph's Export ▾ menu
    await page.getByTestId('canvas-export-trigger').click();
    const svgFile = await downloadFrom(page, () => page.getByTestId('canvas-export-svg').click(), 'Exported Illustrator-clean SVG');
    expect(svgFile.name).toMatch(/\.svg$/);
    const svgText = svgFile.bytes.toString('utf8');
    expect(svgText).toContain('<svg');
    expect(svgText.trimEnd().endsWith('</svg>')).toBe(true);
    expect(svgText).toContain(`width="${W}mm"`);
    expect(svgText).toContain(`height="${H}mm"`);
    expect(svgText).toContain('id="layer-fit-curves"');
    expect(svgText).toMatch(/>Log<tspan font-size="[\d.]+" dy="[\d.]+">10<\/tspan><tspan dy="-[\d.]+"> \[Inhibitor\] \(M\)<\/tspan><\/text>/);

    // Vector PDF from File ▸ Export Graph
    const pdfFile = await downloadFrom(page, () => clickMenu(page, 'File', 'Export Graph', 'PDF (vector)'), 'Exported graph "IC50 Dose-Response Curve" as PDF');
    expect(pdfFile.name).toMatch(/\.pdf$/);
    const pdf = readPdf(pdfFile.bytes);
    expect(pdf.widthPt).toBeCloseTo((W * 72) / 25.4, 1);
    expect(pdf.heightPt).toBeCloseTo((H * 72) / 25.4, 1);

    // PNG 300 dpi from the inspector's Export tab
    await page.getByTestId('inspector-tab-export').click();
    await expect(page.getByTestId('graph-picture-export-dpi')).toHaveValue('300');
    const pngFile = await downloadFrom(page, () => page.getByTestId('graph-picture-export-png').click(), 'Exported PNG (300 dpi)');
    expect(pngFile.name).toMatch(/\.png$/);
    expect(pngFile.bytes.length).toBeGreaterThan(10_000);
    const png = readPng(pngFile.bytes);
    expect(png.dpi).toBeCloseTo(300, 0);
    expect(png.width).toBe(pxAt(W, 300));
    expect(png.height).toBe(pxAt(H, 300));
    expect(png.inkedFraction, 'the PNG has a drawn graph on it').toBeGreaterThan(0.01);

    // TIFF 600 dpi from File ▸ Export Graph
    const tiffFile = await downloadFrom(page, () => clickMenu(page, 'File', 'Export Graph', 'TIFF (600 dpi)'), 'as TIFF (600 dpi)');
    expect(tiffFile.name).toMatch(/\.tif$/);
    const tiff = readTiff(tiffFile.bytes);
    expect(tiff.width).toBe(pxAt(W, 600));
    expect(tiff.height).toBe(pxAt(H, 600));
    expect(tiff.xDpi).toBe(600);
    expect(tiff.yDpi).toBe(600);
    expect(tiff.resolutionUnit, 'ResolutionUnit = inch').toBe(2);
    expect(tiff.compression, 'LZW compression').toBe(5);
    expect(tiff.samplesPerPixel).toBe(3);
  });

  test('exports a graph as PNG, TIFF or JPEG at whatever resolution is chosen', async ({ page }) => {
    await openSample(page, 'dose-response-4pl', { plot: 'plot-ic50' });
    await expect(page.getByTestId('status-bar')).toContainText('89 × 65 mm');
    const W = 89;
    const H = 65;
    await page.getByTestId('inspector-tab-export').click();
    const control = page.getByTestId('graph-picture-export');
    await expect(control).toBeVisible();
    await expect(page.getByTestId('graph-picture-export-size')).toContainText(`${pxAt(W, 300).toLocaleString('en-US')} × ${pxAt(H, 300).toLocaleString('en-US')} px`);

    // A resolution that is not on any button: typed.
    const dpiBox = page.getByTestId('graph-picture-export-dpi');
    await dpiBox.fill('450');
    await dpiBox.press('Enter');
    await expect(page.getByTestId('graph-picture-export-size')).toContainText(`${pxAt(W, 450).toLocaleString('en-US')} × ${pxAt(H, 450).toLocaleString('en-US')} px`);
    const jpegFile = await downloadFrom(page, () => page.getByTestId('graph-picture-export-jpeg').click(), 'Exported JPEG (450 dpi)');
    expect(jpegFile.name).toMatch(/\.jpg$/);
    expect(readJpeg(jpegFile.bytes)).toEqual({ width: pxAt(W, 450), height: pxAt(H, 450), dpi: 450, components: 3 });
    // The browser's own decoder reads it: white paper with a graph drawn on it.
    const seen = await browserDecode(page, jpegFile.bytes, 'image/jpeg');
    expect([seen.width, seen.height]).toEqual([pxAt(W, 450), pxAt(H, 450)]);
    expect(Math.min(...seen.corner), 'the corner is white paper').toBeGreaterThan(250);
    expect(seen.darkFraction, 'axes, text and the curve are on it').toBeGreaterThan(0.005);

    // The same picture as a PNG, to compare with: the JPEG shows the same drawing.
    const png450 = await downloadFrom(page, () => page.getByTestId('graph-picture-export-png').click(), 'Exported PNG (450 dpi)');
    const exact = readPng(png450.bytes);
    expect([exact.width, exact.height]).toEqual([pxAt(W, 450), pxAt(H, 450)]);
    expect(exact.dpi).toBeCloseTo(450, 0);
    const exactSeen = await browserDecode(page, png450.bytes, 'image/png');
    expect(Math.abs(seen.darkFraction - exactSeen.darkFraction)).toBeLessThan(0.002);

    // A usual resolution with one click, as a TIFF.
    await page.getByTestId('graph-picture-export-dpi-150').click();
    await expect(dpiBox).toHaveValue('150');
    const tiffFile = await downloadFrom(page, () => page.getByTestId('graph-picture-export-tiff').click(), 'Exported TIFF (150 dpi)');
    const tiff = readTiff(tiffFile.bytes);
    expect([tiff.width, tiff.height, tiff.xDpi, tiff.yDpi]).toEqual([pxAt(W, 150), pxAt(H, 150), 150, 150]);

    // Out of range is brought back in range, and nonsense is not taken.
    await dpiBox.fill('5000');
    await dpiBox.press('Enter');
    await expect(dpiBox).toHaveValue('1200');
    await dpiBox.fill('');
    await dpiBox.press('Enter');
    await expect(dpiBox).toHaveValue('1200');
    await page.getByTestId('graph-picture-export-dpi-150').click();

    // A lower quality gives a smaller JPEG.
    const fine = await downloadFrom(page, () => page.getByTestId('graph-picture-export-jpeg').click(), 'Exported JPEG (150 dpi)');
    const quality = page.getByTestId('graph-picture-export-quality');
    await expect(quality).toHaveValue('95');
    await quality.fill('40');
    await quality.press('Enter');
    const coarse = await downloadFrom(page, () => page.getByTestId('graph-picture-export-jpeg').click(), 'Exported JPEG (150 dpi)');
    expect(coarse.bytes.length).toBeLessThan(fine.bytes.length * 0.8);
    expect(readJpeg(coarse.bytes)).toEqual({ width: pxAt(W, 150), height: pxAt(H, 150), dpi: 150, components: 3 });

    // The menus open the same choice as a dialog, with the resolution last used.
    await clickMenu(page, 'File', 'Export Graph', 'Picture at Another Resolution…');
    const dialog = page.getByTestId('picture-export-dialog');
    await expect(dialog).toBeVisible();
    const dialogDpi = page.getByTestId('picture-export-dialog-control-dpi');
    await expect(dialogDpi).toHaveValue('150');
    await dialogDpi.fill('72');
    await dialogDpi.press('Enter');
    const small = await downloadFrom(page, () => page.getByTestId('picture-export-dialog-control-png').click(), 'as PNG (72 dpi)');
    expect(readPng(small.bytes).width).toBe(pxAt(W, 72));
    await expect(dialog).toHaveCount(0);
    // …and the side panel follows.
    await expect(dpiBox).toHaveValue('72');
  });

  test('exports the two-panel figure as valid SVG, vector PDF, PNG 300 dpi and TIFF 300 dpi files with its panel letters', async ({
    page,
  }) => {
    await openSample(page, 'showcase-multipanel', { layout: 'layout-fig1' });
    await expect(page.getByTestId('figure-composer')).toBeVisible();
    await expect(page.getByTestId('status-bar')).toContainText('174 × 76 mm · 2 panels');
    const W = 174;
    const H = 76;

    // SVG from the composer's Export ▾ menu
    await page.getByTestId('composer-export-trigger').click();
    await expect(page.getByTestId('composer-export-menu')).toBeVisible();
    const svgFile = await downloadFrom(page, () => page.getByTestId('composer-export-svg').click(), 'Exported figure as SVG');
    expect(svgFile.name).toMatch(/\.svg$/);
    const svgText = svgFile.bytes.toString('utf8');
    expect(svgText).toContain(`width="${W}mm"`);
    expect(svgText).toContain(`height="${H}mm"`);
    const letters = [...svgText.matchAll(/data-role="panel-label"[^>]*>([^<]*)</g)].map((m) => m[1]);
    expect(letters).toEqual(['a', 'b']);
    expect(svgText).toContain('layer-fit-curves');

    // Vector PDF from the composer
    await page.getByTestId('composer-export-trigger').click();
    const pdfFile = await downloadFrom(page, () => page.getByTestId('composer-export-pdf').click());
    expect(pdfFile.name).toMatch(/\.pdf$/);
    const pdf = readPdf(pdfFile.bytes);
    expect(pdf.widthPt).toBeCloseTo((W * 72) / 25.4, 1);
    expect(pdf.heightPt).toBeCloseTo((H * 72) / 25.4, 1);

    // PNG 300 dpi from File ▸ Export Figure
    const pngFile = await downloadFrom(page, () => clickMenu(page, 'File', 'Export Figure', 'PNG (300 dpi)'), /Exported figure ".*" as PNG \(300 dpi\)/);
    expect(pngFile.name).toMatch(/\.png$/);
    const png = readPng(pngFile.bytes);
    expect(png.dpi).toBeCloseTo(300, 0);
    expect(png.width).toBe(pxAt(W, 300));
    expect(png.height).toBe(pxAt(H, 300));
    expect(png.inkedFraction, 'the PNG has the figure drawn on it').toBeGreaterThan(0.01);

    // TIFF 300 dpi from the composer
    await page.getByTestId('composer-export-trigger').click();
    const tiffFile = await downloadFrom(page, () => page.getByTestId('composer-export-tiff300').click(), 'Exported figure as TIFF (300 dpi)');
    expect(tiffFile.name).toMatch(/\.tif$/);
    const tiff = readTiff(tiffFile.bytes);
    expect(tiff.width).toBe(pxAt(W, 300));
    expect(tiff.height).toBe(pxAt(H, 300));
    expect(tiff.xDpi).toBe(300);
    expect(tiff.compression, 'LZW compression').toBe(5);

    // JPEG 300 dpi from the composer
    await page.getByTestId('composer-export-trigger').click();
    const jpegFile = await downloadFrom(page, () => page.getByTestId('composer-export-jpeg').click(), 'Exported figure as JPEG (300 dpi)');
    expect(jpegFile.name).toMatch(/\.jpg$/);
    const jpeg = readJpeg(jpegFile.bytes);
    expect(jpeg).toEqual({ width: pxAt(W, 300), height: pxAt(H, 300), dpi: 300, components: 3 });

    // The colour-blind preview never leaks into an export.
    await page.getByTestId('composer-cvd-deuteranopia').click();
    await page.getByTestId('composer-export-trigger').click();
    const cvdSvg = await downloadFrom(page, () => page.getByTestId('composer-export-svg').click());
    expect(cvdSvg.bytes.toString('utf8').replace(/<!--[\s\S]*?-->/g, '')).toBe(svgText.replace(/<!--[\s\S]*?-->/g, ''));
  });
});

// ============================================================================
// 3. Windows reached from the menus
// ============================================================================

test.describe('Windows from the menus', () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test('Insert ▸ New Data Table shows the 8 table kinds, and Analysis ▸ Analyze lists analyses for the table', async ({ page }) => {
    await openSample(page, 'dose-response-4pl');

    await clickMenu(page, 'Insert', 'New Data Table (not in a figure)…');
    const newTable = page.getByTestId('new-table-modal');
    await expect(newTable).toBeVisible();
    await expect(newTable.getByTestId('new-table-grid').locator('.sc-choice-card')).toHaveCount(8);
    await expect(newTable.getByTestId('table-archetype-xy')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(newTable).toBeHidden();

    // The navigator's Data Tables "+" opens the same window.
    await page.getByTestId('navigator-sidebar').getByRole('button', { name: 'New data table (not in a figure)' }).click();
    await expect(newTable).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(newTable).toBeHidden();

    await clickMenu(page, 'Analysis', 'Analyze…');
    const analyze = page.getByTestId('analyze-dialog');
    await expect(analyze).toBeVisible();
    const tree = analyze.getByTestId('analyze-recommended');
    await expect(tree).toBeVisible();
    // An XY table starts with an analysis chosen and OK enabled.
    await expect(tree.locator('[role="treeitem"][aria-selected="true"]')).toHaveCount(1);
    await expect(analyze.getByTestId('analyze-run-btn')).toBeEnabled();
    // XY analyses come first, and searching finds the curve fit.
    await expect(analyze.getByTestId('ad-cat-regression')).toHaveAttribute('aria-expanded', 'true');
    await analyze.getByTestId('ad-search').fill('ic50');
    await expect(tree.getByTestId('ad-entry-nlreg')).toBeVisible();
    await tree.getByTestId('ad-entry-nlreg').click();
    await expect(tree.getByTestId('ad-entry-nlreg')).toHaveAttribute('aria-selected', 'true');
    await expect(analyze.getByTestId('analyze-run-btn')).toBeEnabled();
    await page.keyboard.press('Escape');
    await expect(analyze).toBeHidden();
  });

  test('Analysis ▸ Verify Math runs the offline self-test and every check passes', async ({ page }) => {
    await openSample(page, 'dose-response-4pl');
    await clickMenu(page, 'Analysis', 'Verify Math…');
    const modal = page.getByTestId('verify-math-modal');
    await expect(modal).toBeVisible();
    const summary = modal.getByTestId('verify-summary');
    await expect(summary).toContainText('PASS', { timeout: 15_000 });
    await expect(summary).toContainText(`${SELF_TEST_CHECKS} / ${SELF_TEST_CHECKS} checks passed`);
    await page.keyboard.press('Escape');
    await expect(modal).toBeHidden();
  });

  test('Analysis ▸ Export R / Python Code shows highlighted R, Python and CLI scripts and downloads a reproducible .zip', async ({
    page,
  }) => {
    await openSample(page, 'dose-response-4pl');
    await clickMenu(page, 'Analysis', 'Export R / Python Code…');
    const modal = page.getByTestId('code-eject-modal');
    await expect(modal).toBeVisible();
    const preview = modal.getByTestId('eject-code-preview');

    // R (default)
    await expect(modal.getByTestId('eject-tab-r')).toHaveClass(/active/);
    await expect(modal.getByTestId('eject-tab-r')).toHaveAttribute('aria-selected', 'true');
    await expect(preview).toContainText(/ggplot|drc|library\(/);
    await expect(modal.locator('.sc-tok-cm').first()).toBeVisible();
    await expect(modal.getByTestId('eject-copy-df')).toBeEnabled();

    // Python
    await modal.getByTestId('eject-tab-python').click();
    await expect(modal.getByTestId('eject-tab-python')).toHaveClass(/active/);
    await expect(preview).toContainText('# pip install');
    await expect(preview).toContainText(/import numpy|matplotlib|scipy/);
    await expect(modal.locator('.sc-tok-kw').first()).toBeVisible();

    // CLI / batch
    await modal.getByTestId('eject-tab-cli').click();
    await expect(modal.getByTestId('eject-tab-cli')).toHaveAttribute('aria-selected', 'true');
    await expect(preview).toContainText('panelwise render');

    // Reproducible .zip
    await modal.getByTestId('eject-tab-bundle').click();
    const manifest = modal.getByTestId('eject-bundle-manifest');
    await expect(manifest).toBeVisible();
    const expectedFiles = ['data.csv', 'analysis.R', 'analysis.py', 'figure.svg', 'methods.txt', 'run_batch.sh', 'README_REPRODUCE.md'];
    for (const file of expectedFiles) {
      await expect(manifest).toContainText(file);
    }
    const zip = await downloadFrom(page, () => modal.getByTestId('eject-download-bundle').click(), /Downloaded .*\.zip/);
    expect(zip.name).toMatch(/\.zip$/);
    const names = readZipNames(zip.bytes);
    for (const file of expectedFiles) {
      expect(names.some((n) => n === file || n.endsWith(`/${file}`)), `${file} is in the .zip`).toBe(true);
    }

    await page.keyboard.press('Escape');
    await expect(modal).toBeHidden();
  });

  test('Analysis ▸ Methods Text describes the 4PL fit and the excluded point, as prose, LaTeX + BibTeX or Markdown', async ({ page }) => {
    await openSample(page, 'dose-response-4pl');
    await clickMenu(page, 'Analysis', 'Methods Text…');
    const modal = page.getByTestId('methods-modal');
    await expect(modal).toBeVisible();
    const text = modal.getByTestId('methods-prose-text');

    await expect(modal.getByTestId('methods-format-prose')).toHaveAttribute('aria-selected', 'true');
    const prose = await text.inputValue();
    expect(prose.length).toBeGreaterThan(120);
    expect(prose).toMatch(/4PL|four-parameter|profile-likelihood|IC50/i);
    expect(prose).toMatch(/exclud|ROUT/i);

    await modal.getByTestId('methods-format-latex').click();
    await expect(modal.getByTestId('methods-format-latex')).toHaveAttribute('aria-selected', 'true');
    await expect(text).toHaveValue(/\\subsection\*/);
    await expect(text).toHaveValue(/@software\{sigcurve/);

    await modal.getByTestId('methods-format-markdown').click();
    await expect(text).toHaveValue(/## Statistical Analysis/);
    await expect(text).toHaveValue(/### References/);
    await expect(text).toHaveValue(/Motulsky/);

    await page.keyboard.press('Escape');
    await expect(modal).toBeHidden();
  });

  test('File ▸ Import Data previews a FlowCyto .pzfx, a QuantStudio run with ΔΔCt settings and a BioTek plate with overflow wells', async ({
    page,
  }) => {
    await openSample(page, 'dose-response-4pl');
    await clickMenu(page, 'File', 'Import Data…');
    const modal = page.getByTestId('import-wizard-modal');
    await expect(modal).toBeVisible();
    await expect(modal.getByTestId('import-stepper')).toBeVisible();
    await expect(modal.getByTestId('import-commit-btn')).toBeDisabled();

    const preview = modal.getByTestId('import-dry-run-preview');
    await modal.getByTestId('sample-flowcyto-pzfx').click();
    await expect(preview).toContainText('FlowCyto');
    await expect(preview).toContainText('grouped');
    await expect(modal.getByTestId('import-commit-btn')).toBeEnabled();

    await modal.getByTestId('sample-quantstudio').click();
    const ddct = modal.getByTestId('qpcr-ddct-builder');
    await expect(ddct).toBeVisible();
    await expect(ddct).toContainText('Reference Gene');

    await modal.getByTestId('sample-biotek').click();
    await expect(preview).toContainText('OVRFLW');

    await page.keyboard.press('Escape');
    await expect(modal).toBeHidden();
    // Cancelling left the project as it was.
    await expect(page.getByTestId('status-bar')).toContainText('89 × 65 mm');
  });

  test('File ▸ Publish to ELN / Notion offers Markdown, a live embed link and direct publishing, plus five other ELNs', async ({ page }) => {
    await openSample(page, 'dose-response-4pl');
    await clickMenu(page, 'File', 'Publish to ELN / Notion…');
    const modal = page.getByTestId('notion-modal');
    await expect(modal).toBeVisible();

    await expect(modal.getByTestId('eln-tab-notion')).toHaveAttribute('aria-selected', 'true');
    await expect(modal.getByTestId('notion-tab-markdown')).toHaveAttribute('aria-selected', 'true');
    await expect(modal.getByTestId('notion-markdown-preview')).toContainText('Kinase Inhibitor');

    await modal.getByTestId('notion-tab-embed').click();
    await expect(modal.getByTestId('notion-tab-embed')).toHaveAttribute('aria-selected', 'true');
    await expect(modal.getByTestId('notion-embed-url')).toContainText('embed=notion');

    await modal.getByTestId('notion-tab-publish').click();
    await expect(modal.getByTestId('notion-tab-publish')).toHaveAttribute('aria-selected', 'true');
    await expect(modal.getByTestId('notion-direct-publish-btn')).toBeVisible();

    for (const eln of ['obsidian', 'benchling', 'elabftw', 'quarto', 'overleaf']) {
      await modal.getByTestId(`eln-tab-${eln}`).click();
      await expect(modal.getByTestId(`eln-tab-${eln}`)).toHaveAttribute('aria-selected', 'true');
      await expect(modal.getByTestId(`eln-panel-${eln}`)).toBeVisible();
    }

    await page.keyboard.press('Escape');
    await expect(modal).toBeHidden();
  });

  test('Window ▸ Agent Hub (MCP) shows the local endpoints, ready-made prompts and the install command', async ({ page }) => {
    await openSample(page, 'dose-response-4pl');
    await clickMenu(page, 'Window', 'Agent Hub (MCP)…');
    const modal = page.getByTestId('agent-hub-modal');
    await expect(modal).toBeVisible();
    await expect(modal).toContainText('ws://127.0.0.1:47841');
    await expect(modal).toContainText('http://127.0.0.1:47842/mcp');
    await expect(modal.getByTestId('agent-capabilities-badge')).toContainText('37 Tools · 10 Resources · 7 Prompts · PNG Vision');
    await expect(modal.getByTestId('agent-live-badge')).toBeVisible();
    await expect(modal.getByTestId('agent-tab-setup')).toHaveAttribute('aria-selected', 'true');
    for (const id of ['nature', 'reviewer', 'notion']) {
      await expect(modal.getByTestId(`agent-prompt-${id}`)).toBeVisible();
    }
    await expect(modal).toContainText('panelwise install-agent all');

    await modal.getByTestId('agent-tab-endpoints').click();
    await expect(modal.getByTestId('agent-tab-endpoints')).toHaveAttribute('aria-selected', 'true');
    await expect(modal).toContainText('sigcurve-mcp');

    await page.keyboard.press('Escape');
    await expect(modal).toBeHidden();
  });
});

// ============================================================================
// 4. AI copy-context and paste-back patches
// ============================================================================

/** A valid paste-back patch (as an AI chat would return it) that renames the graph's x axis. */
function xTitlePatch(xTitle: string) {
  const patch = {
    schemaVersion: 'sigcurve-patch-v1',
    summary: `Rename the x axis to ${xTitle}`,
    actions: [{ op: 'set_title', plotId: 'plot-ic50', xTitle }],
  };
  return `Here is the patch:\n\n\`\`\`json\n${JSON.stringify(patch, null, 2)}\n\`\`\`\n`;
}

test.describe('AI copy-context and paste-back patches', () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test('Agent Hub "Your AI Chat" and the Assistant\'s "Use My AI" copy a context pack of the project and apply a pasted AI reply with undo', async ({
    page,
    baseURL,
  }) => {
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write'], { origin: baseURL });
    await openSample(page, 'dose-response-4pl', { plot: 'plot-ic50' });
    const graph = sceneSvg(page);
    await expect(graph).toContainText('Log10 [Inhibitor] (M)');

    // --- Window ▸ Agent Hub ▸ Your AI Chat (Zero Setup) ---
    await clickMenu(page, 'Window', 'Agent Hub (MCP)…');
    const hub = page.getByTestId('agent-hub-modal');
    await expect(hub).toBeVisible();
    await hub.getByTestId('agent-tab-subscriptions').click();
    await expect(hub.getByTestId('agent-tab-subscriptions')).toHaveAttribute('aria-selected', 'true');
    await expect(hub.getByTestId('agent-panel-subscriptions')).toBeVisible();
    for (const card of ['claude', 'chatgpt', 'ide', 'gemini']) {
      await expect(hub.getByTestId(`agent-sub-card-${card}`)).toBeVisible();
    }

    await hub.getByTestId('agent-copy-context-pack').click();
    await expect(hub.getByTestId('agent-copy-context-pack')).toContainText('Copied Context Pack');
    const pack = await page.evaluate(() => navigator.clipboard.readText());
    expect(pack.length).toBeGreaterThan(500);
    expect(pack).toContain('Kinase Inhibitor');
    expect(pack).toContain('sigcurve-patch-v1');
    await expect(page.getByTestId('studio-toast')).toContainText('Copied AI Context Pack for Claude.ai');

    // A malformed reply is refused and changes nothing.
    const patchInput = hub.getByTestId('agent-paste-patch-input');
    await patchInput.fill('{"schemaVersion":"sigcurve-patch-v1","actions":[{"op":"delete_everything"}]}');
    await hub.getByTestId('agent-apply-patch-btn').click();
    await expect(hub.getByTestId('agent-patch-status')).toHaveClass(/sc-badge-warn/);
    await expect(graph).toContainText('Log10 [Inhibitor] (M)');

    // A valid reply is applied to the graph, and Undo takes it back.
    await patchInput.fill(xTitlePatch('Inhibitor (log M), from AI'));
    await expect(hub).toContainText('Valid · 1 action');
    await hub.getByTestId('agent-apply-patch-btn').click();
    await waitForDagSettled(page);
    await expect(hub.getByTestId('agent-patch-status')).toHaveClass(/sc-badge-success/);
    await page.keyboard.press('Escape');
    await expect(hub).toBeHidden();
    await expect(graph).toContainText('Inhibitor (log M), from AI');
    await page.keyboard.press('ControlOrMeta+z');
    await expect(graph).toContainText('Log10 [Inhibitor] (M)');
    await expect(graph).not.toContainText('from AI');

    // --- Window ▸ AI Assistant ▸ Use My AI ---
    await clickMenu(page, 'Window', 'AI Assistant');
    const drawer = page.getByTestId('assistant-drawer');
    await expect(drawer).toBeVisible();
    await drawer.getByTestId('assistant-tab-sub-ai').click();
    await expect(drawer.getByTestId('assistant-panel-sub-ai')).toBeVisible();
    await drawer.getByTestId('assistant-copy-context-btn').click();
    await expect(drawer.getByTestId('assistant-copy-context-btn')).toContainText('Copied for Claude.ai');
    const drawerPack = await page.evaluate(() => navigator.clipboard.readText());
    expect(drawerPack).toContain('Kinase Inhibitor');
    expect(drawerPack).toContain('sigcurve-patch-v1');

    await drawer.getByTestId('assistant-paste-patch-input').fill(xTitlePatch('Inhibitor, via the drawer'));
    await drawer.getByTestId('assistant-apply-patch-btn').click();
    await waitForDagSettled(page);
    await expect(drawer.getByTestId('assistant-patch-status')).toHaveClass(/sc-badge-success/);
    await expect(graph).toContainText('Inhibitor, via the drawer');

    // Local Ollama / Cloud BYOK stays opt-in and local-first.
    await drawer.getByTestId('assistant-ollama-toggle').click();
    await expect(drawer.getByTestId('assistant-ollama-toggle')).toHaveAttribute('aria-expanded', 'true');
    const llm = drawer.getByTestId('assistant-ollama-panel');
    await expect(llm).toBeVisible();
    await expect(drawer.getByTestId('assistant-llm-mode-ollama')).toHaveAttribute('aria-selected', 'true');
    await expect(llm).toContainText('127.0.0.1:11434');
    await drawer.getByTestId('assistant-llm-mode-byok').click();
    await expect(drawer.getByTestId('assistant-llm-mode-byok')).toHaveAttribute('aria-selected', 'true');
    await expect(llm).toContainText(/Offline/);
    await expect(llm.getByRole('combobox', { name: 'Cloud BYOK provider' })).toBeVisible();

    await page.keyboard.press('Escape');
    await expect(drawer).toBeHidden();
  });

  // Both "Sample Patch" buttons (Agent Hub and the assistant drawer) send the journal-neutral
  // width "single", which the patch schema must accept.
  test('the built-in sample patch applies: 1-column width (85 mm) and Okabe-Ito colours, with undo', async ({ page }) => {
    await openSample(page, 'dose-response-4pl', { plot: 'plot-ic50' });
    const status = page.getByTestId('status-bar');
    await expect(status).toContainText('89 × 65 mm');

    await clickMenu(page, 'Window', 'Agent Hub (MCP)…');
    const hub = page.getByTestId('agent-hub-modal');
    await hub.getByTestId('agent-tab-subscriptions').click();
    await hub.getByTestId('agent-patch-sample-btn').click();
    await expect(hub.getByTestId('agent-paste-patch-input')).toHaveValue(/sigcurve-patch-v1/);
    await expect(hub).toContainText('Valid · 3 actions');
    await hub.getByTestId('agent-apply-patch-btn').click();
    await waitForDagSettled(page);
    await expect(hub.getByTestId('agent-patch-status')).toHaveClass(/sc-badge-success/);
    await page.keyboard.press('Escape');
    await expect(hub).toBeHidden();
    await expect(status).toContainText('85 ×');
    await page.keyboard.press('ControlOrMeta+z');
    await expect(status).toContainText('89 × 65 mm');

    await clickMenu(page, 'Window', 'AI Assistant');
    const drawer = page.getByTestId('assistant-drawer');
    await drawer.getByTestId('assistant-tab-sub-ai').click();
    await drawer.getByTestId('assistant-patch-sample-btn').click();
    await drawer.getByTestId('assistant-apply-patch-btn').click();
    await waitForDagSettled(page);
    await expect(drawer.getByTestId('assistant-patch-status')).toHaveClass(/sc-badge-success/);
    await expect(status).toContainText('85 ×');
  });
});

// ============================================================================
// 5. Method & validation pill, algorithm registry, SHA-256 certificate
// ============================================================================

test.describe('Method & validation pill, algorithm registry and SHA-256 validation certificate', () => {
  for (const [width, height] of [
    [1280, 800],
    [1440, 900],
  ] as const) {
    test(`results sheets keep the method & validation details collapsed until asked, then show formula, citation and R/Python equivalents without overflow at ${width}x${height}`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height });
      await openSample(page, 'dose-response-4pl');

      // 4PL fit results
      await clickMenu(page, 'Window', 'Go to Results');
      const analysisView = page.getByTestId('analysis-view');
      await expect(analysisView).toBeVisible();
      await expect(page.getByTestId('status-bar')).toContainText('4PL Variable Slope Fit');

      const pill = analysisView.getByTestId('analysis-provenance-pill');
      await expect(pill).toBeVisible();
      await expect(pill).toContainText('Method & validation');
      await expect(pill).toHaveAttribute('aria-expanded', 'false');
      await expect(analysisView.getByTestId('analysis-provenance-detail')).toHaveCount(0);

      await pill.click();
      await expect(pill).toHaveAttribute('aria-expanded', 'true');
      const detail = analysisView.getByTestId('analysis-provenance-detail');
      await expect(detail).toBeVisible();

      const metrics = await detail.evaluate((el) => ({
        height: el.getBoundingClientRect().height,
        clientHeight: el.clientHeight,
        scrollHeight: el.scrollHeight,
        clientWidth: el.clientWidth,
        scrollWidth: el.scrollWidth,
      }));
      expect(metrics.height, `details panel collapsed at ${width}x${height}`).toBeGreaterThan(150);
      expect(metrics.scrollHeight - metrics.clientHeight).toBeLessThanOrEqual(2);
      expect(metrics.scrollWidth - metrics.clientWidth).toBeLessThanOrEqual(2);

      for (const heading of [
        'Exact Algorithm Variant',
        'Literature Citation',
        'Formula Summary',
        'R 4.4 Equivalent',
        'Python Equivalent',
        'Comparison with other software:',
      ]) {
        await expect(detail).toContainText(heading);
      }
      await expect(detail).toContainText(/Motulsky|Bates|profile-likelihood|Wald/i);

      const analysisSelectors = ['.sc-analysis-wrap', '.sc-analysis-body', '.sc-provenance-panel'];
      await expectCleanChrome(page, `details open ${width}x${height}`, analysisSelectors);
      await expectNamedButtons(page, `details open ${width}x${height}`);

      // Dark mode, same checks.
      await clickMenu(page, 'View', 'Dark Mode');
      await expect(page.getByTestId('sigcurve-studio')).toHaveAttribute('data-theme', 'dark');
      await expect(detail).toBeVisible();
      await expectCleanChrome(page, `details open, dark ${width}x${height}`, analysisSelectors);
      await expectNamedButtons(page, `details open, dark ${width}x${height}`);
      await clickMenu(page, 'View', 'Dark Mode');
      await expect(page.getByTestId('sigcurve-studio')).toHaveAttribute('data-theme', 'light');

      await pill.click();
      await expect(pill).toHaveAttribute('aria-expanded', 'false');
      await expect(analysisView.getByTestId('analysis-provenance-detail')).toHaveCount(0);

      // Fisher's exact test: the odds-ratio interval method and how it differs from R.
      await openSample(page, 'pharma-contingency-or');
      await clickMenu(page, 'Window', 'Go to Results');
      await expect(analysisView).toBeVisible();
      await expect(pill).toHaveAttribute('aria-expanded', 'false');
      await pill.click();
      await expect(detail).toBeVisible();
      await expect(detail).toContainText(/Baptista|Fisher/i);
      await expect(detail).toContainText(/Cornfield|fisher\.test/i);
      await expect(detail).toContainText('Comparison with other software:');
    });
  }

  test('Verify Math: self-test and algorithm registry tabs, registry search and parity filter, and a SHA-256-sealed certificate download', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await openSample(page, 'dose-response-4pl');
    await clickMenu(page, 'Analysis', 'Verify Math…');
    const modal = page.getByTestId('verify-math-modal');
    await expect(modal).toBeVisible();

    // 1. Self-test tab first, every check passes, digest shown.
    const selfTestTab = modal.getByTestId('verify-tab-selftest');
    const registryTab = modal.getByTestId('verify-tab-registry');
    await expect(selfTestTab).toHaveAttribute('aria-selected', 'true');
    await expect(registryTab).toHaveAttribute('aria-selected', 'false');
    await expect(modal.getByTestId('verify-summary')).toContainText('PASS', { timeout: 15_000 });
    await expect(modal.getByTestId('verify-summary')).toContainText(`${SELF_TEST_CHECKS} / ${SELF_TEST_CHECKS} checks passed`);
    await expect(modal.getByTestId('verify-sha256')).toContainText(/SHA-256:\s*[0-9a-f]{16}/);

    // 2. Algorithm registry
    await registryTab.click();
    await expect(registryTab).toHaveAttribute('aria-selected', 'true');
    await expect(modal.getByTestId('verify-registry-panel')).toBeVisible();
    const rows = modal.locator('[data-testid^="registry-row-"]');
    const total = await rows.count();
    expect(total).toBeGreaterThanOrEqual(46);
    await expect(registryTab).toContainText(String(total));
    expect(await modal.evaluate((el) => el.scrollWidth > el.clientWidth + 2), 'Verify Math window overflows at 1280x800').toBe(false);

    // 3. Search and open one method's details.
    const search = modal.getByTestId('verify-registry-search');
    await search.fill('Baptista');
    await expect(rows).toHaveCount(1);
    const bp = modal.getByTestId('registry-row-baptista_pike_or');
    await expect(bp).toBeVisible();
    await bp.click();
    await expect(bp).toHaveAttribute('aria-expanded', 'true');
    const bpDetail = modal.getByTestId('registry-detail-baptista_pike_or');
    await expect(bpDetail).toBeVisible();
    for (const heading of ['Formula Summary', 'R 4.4 Equivalent', 'Python Equivalent', 'Other software:']) {
      await expect(bpDetail).toContainText(heading);
    }

    await search.fill('DeLong');
    await expect(modal.getByTestId('registry-row-roc_delong')).toBeVisible();
    expect(await rows.count()).toBeGreaterThanOrEqual(1);
    expect(await rows.count()).toBeLessThan(total);

    await search.fill('');
    await expect(rows).toHaveCount(total);
    await modal.getByRole('button', { name: 'Documented Variant', exact: true }).click();
    const documented = await rows.count();
    expect(documented).toBeGreaterThan(0);
    expect(documented).toBeLessThan(total);
    await modal.getByRole('button', { name: `All (${total})` }).click();
    await expect(rows).toHaveCount(total);

    await selfTestTab.click();
    await expect(selfTestTab).toHaveAttribute('aria-selected', 'true');
    await expect(modal.getByTestId('verify-summary')).toContainText(`${SELF_TEST_CHECKS} / ${SELF_TEST_CHECKS} checks passed`);

    // 4. The certificate: schema, results, registry, and a SHA-256 that matches its contents.
    const certFile = await downloadFrom(page, () => modal.getByTestId('verify-download-json').click(), 'Downloaded GxP Validation Certificate');
    expect(certFile.name).toBe('sigcurve-validation-certificate.json');
    const cert = JSON.parse(certFile.bytes.toString('utf8')) as Record<string, unknown>;
    expect(cert.schema).toBe('sigcurve-validation-certificate-v1');
    expect(cert.engineVersion).toBe('2.1.0');
    expect(cert.status).toBe('PASS');
    const summary = cert.summary as {
      passed: number;
      failed: number;
      total: number;
      passRate: number;
      allPassed: boolean;
      algorithmRegistryCount: number;
    };
    expect(summary.passed).toBe(SELF_TEST_CHECKS);
    expect(summary.failed).toBe(0);
    expect(summary.total).toBe(SELF_TEST_CHECKS);
    expect(summary.passRate).toBe(1);
    expect(summary.allPassed).toBe(true);
    expect(summary.algorithmRegistryCount).toBe(total);
    expect(Array.isArray(cert.checks)).toBe(true);
    expect((cert.checks as unknown[]).length).toBe(SELF_TEST_CHECKS);
    expect(Array.isArray(cert.algorithmRegistry)).toBe(true);
    expect((cert.algorithmRegistry as unknown[]).length).toBe(total);

    expect(cert.sha256).toMatch(/^[0-9a-f]{64}$/);
    const { sha256, ...payload } = cert;
    expect(sha256).toBe(crypto.createHash('sha256').update(JSON.stringify(payload)).digest('hex'));
    await expect(modal.getByTestId('verify-sha256')).toContainText(String(sha256).slice(0, 16));

    await page.keyboard.press('Escape');
    await expect(modal).toBeHidden();
  });
});
