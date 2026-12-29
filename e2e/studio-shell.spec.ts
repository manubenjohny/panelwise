/**
 * The studio shell: theme, fonts, layout of the chrome (menu bar, toolbar, sheet tabs, navigator,
 * inspector, status bar), the Command Palette, the Go-to sheet bar, toasts, the Quick Guide,
 * the example projects, publication screenshots and the Import Data guard.
 *
 * Ported from the SigCurve-era e2e/sigcurve.spec.ts (sections 1, 7, 8, 11, 17 and 22).
 */
import fs from 'node:fs';
import path from 'node:path';
import {
  test,
  expect,
  waitForDagSettled,
  openSample,
  clickMenu,
  sceneSvg,
  type Page,
} from './support';

// ============================================================================
// Shared helpers
// ============================================================================

/** Buttons the layout checks may leave unnamed: none (the navigator arrows are named "Expand …"). */
const KNOWN_UNNAMED_BUTTONS = '';

/** Containers of the studio chrome that must never scroll sideways. */
const CHROME_CONTAINERS = [
  'html',
  'body',
  '#root',
  '[data-testid="sigcurve-studio"]',
  '[data-testid="top-toolbar"]',
  '[data-testid="menu-bar"]',
  '.pr-ribbon',
  '[data-testid="sheet-tabs"]',
  '.ps-crumbs',
  '.ps-tabs',
  'main.sc-center',
  '.sc-guardrail-ribbon',
  '.sc-canvas-bar',
  '[data-testid="navigator-sidebar"]',
  '[data-testid="context-inspector"]',
  '.sc-inspector-tabs',
  '[data-testid="status-bar"]',
];

/** Ribbon and menu-bar controls that must be on screen at every window size. */
const ALWAYS_VISIBLE_TOP_CONTROLS = [
  'menu-file',
  'menu-edit',
  'menu-view',
  'menu-insert',
  'menu-analysis',
  'menu-window',
  'menu-help',
  'theme-toggle',
  'ribbon-new-project',
  'ribbon-open',
  'ribbon-save',
  'ribbon-new-figure',
  'ribbon-new-panel',
  'ribbon-delete-sheet',
  'undo-btn',
  'redo-btn',
  'toolbar-analyze-btn',
  'ribbon-auto-analyze',
  'toolbar-split-btn',
  'ribbon-copy-style',
  'ribbon-paste-style',
  'toolbar-import-btn',
  'ribbon-import-excel',
  'toolbar-export-btn',
  'toolbar-assistant-btn',
  'toolbar-cmdk-btn',
  'toolbar-tools-btn',
  'toolbar-help-btn',
];

/** The ribbon's "Go to" group; hidden by design at 1180 px and below, where the sheet tabs do the same job. */
const GO_TO_STEPS = ['workflow-step-data', 'workflow-step-analyze', 'workflow-step-plot', 'workflow-step-compose'];
const GO_TO_BAR_MIN_WIDTH = 1181;

/** Lists visible buttons that have no accessible name (aria-labelledby, aria-label, text or title). */
async function unnamedVisibleButtons(page: Page, skipSelector?: string): Promise<string[]> {
  return page.locator('button:visible').evaluateAll(
    (buttons, skip) =>
      buttons
        .filter((btn) => !(skip && btn.matches(skip)))
        .filter((btn) => {
          const labelledBy = (btn.getAttribute('aria-labelledby') ?? '')
            .split(/\s+/)
            .filter(Boolean)
            .map((id) => document.getElementById(id)?.textContent ?? '')
            .join(' ')
            .trim();
          const aria = (btn.getAttribute('aria-label') ?? '').trim();
          const text = (btn.textContent ?? '').trim();
          const title = (btn.getAttribute('title') ?? '').trim();
          return !labelledBy && !aria && !text && !title;
        })
        .map((btn) => btn.outerHTML.slice(0, 140)),
    skipSelector ?? null,
  );
}

/**
 * The SigCurve-era `assertCleanLayoutAndNoOverlap`, rebuilt for Panelwise's chrome:
 *  1. no horizontal overflow in the chrome (menu bar, ribbon, sheet tabs, navigator, inspector,
 *     status bar and the page itself);
 *  2. the menu bar, ribbon, sheet-tab and status-bar controls are visible, inside the window and
 *     their own bar (not clipped), at least 22 px wide, and none overlap;
 *  3. every visible button has an accessible name (except the known bug above);
 *  4. the landmarks are present: banner, menu bar, toolbar, main, navigator, inspector, sheet tabs,
 *     status bar.
 */
async function expectCleanChrome(page: Page, label: string) {
  const vp = page.viewportSize()!;

  // 1. Horizontal overflow
  const overflow = await page.locator(CHROME_CONTAINERS.join(', ')).evaluateAll((nodes) =>
    nodes
      .filter((el) => el.scrollWidth > el.clientWidth + 1)
      .map(
        (el) =>
          `${el.tagName.toLowerCase()}.${String(el.className).trim().replace(/\s+/g, '.')} (scroll=${el.scrollWidth} > client=${el.clientWidth})`,
      ),
  );
  expect(overflow, `Horizontal overflow in the chrome at ${label}`).toEqual([]);

  // 2. Controls in the menu bar, ribbon, sheet tabs and status bar
  for (const id of ALWAYS_VISIBLE_TOP_CONTROLS) {
    await expect(page.getByTestId(id), `${id} should be visible at ${label}`).toBeVisible();
  }
  for (const id of GO_TO_STEPS) {
    if (vp.width >= GO_TO_BAR_MIN_WIDTH) {
      await expect(page.getByTestId(id), `${id} should be visible at ${label}`).toBeVisible();
    } else {
      await expect(page.getByTestId(id), `${id} folds away at ${label}`).toBeHidden();
    }
  }
  await expect(page.getByTestId('sheet-tabs')).toBeVisible();
  await expect(page.getByTestId('status-bar')).toBeVisible();

  const controls = await page.evaluate(() => {
    const regions = [
      '[data-testid="menu-bar"]',
      '.pr-ribbon',
      '[data-testid="sheet-tabs"]',
      '[data-testid="status-bar"]',
    ];
    const out: Array<{
      id: string;
      region: string;
      box: { left: number; right: number; top: number; bottom: number };
      bar: { left: number; right: number; top: number; bottom: number };
    }> = [];
    for (const region of regions) {
      const bar = document.querySelector(region);
      if (!bar) continue;
      const br = bar.getBoundingClientRect();
      for (const el of bar.querySelectorAll<HTMLElement>('button, select, input, .pm-title')) {
        const r = el.getBoundingClientRect();
        if (r.width === 0 || r.height === 0 || getComputedStyle(el).visibility === 'hidden') continue;
        out.push({
          id:
            el.dataset.testid ??
            el.getAttribute('aria-label') ??
            (el.textContent ?? '').trim().slice(0, 40) ??
            el.className,
          region,
          box: { left: r.left, right: r.right, top: r.top, bottom: r.bottom },
          bar: { left: br.left, right: br.right, top: br.top, bottom: br.bottom },
        });
      }
    }
    return out;
  });
  expect(controls.length, `Chrome controls found at ${label}`).toBeGreaterThan(ALWAYS_VISIBLE_TOP_CONTROLS.length);

  const problems: string[] = [];
  for (const c of controls) {
    const { box, bar } = c;
    if (box.left < -0.5 || box.right > vp.width + 1) problems.push(`${c.id} leaves the window horizontally`);
    if (box.top < -0.5 || box.bottom > vp.height + 1) problems.push(`${c.id} leaves the window vertically`);
    if (box.left < bar.left - 1 || box.right > bar.right + 1 || box.top < bar.top - 1 || box.bottom > bar.bottom + 1) {
      problems.push(`${c.id} is clipped by ${c.region}`);
    }
    if (box.right - box.left < 22) problems.push(`${c.id} collapsed to ${(box.right - box.left).toFixed(1)} px`);
  }
  for (let i = 0; i < controls.length; i++) {
    for (let j = i + 1; j < controls.length; j++) {
      const a = controls[i].box;
      const b = controls[j].box;
      const dx = Math.min(a.right, b.right) - Math.max(a.left, b.left);
      const dy = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
      if (dx > 1 && dy > 1) {
        problems.push(
          `${controls[i].id} (${a.left.toFixed(1)}–${a.right.toFixed(1)}) overlaps ${controls[j].id} (${b.left.toFixed(1)}–${b.right.toFixed(1)})`,
        );
      }
    }
  }
  expect(problems, `Clipped, collapsed or overlapping chrome controls at ${label}`).toEqual([]);

  // 3. Accessible names
  expect(
    await unnamedVisibleButtons(page, KNOWN_UNNAMED_BUTTONS),
    `Buttons missing accessible names at ${label}`,
  ).toEqual([]);

  // 4. Landmarks
  await expect(page.getByRole('banner')).toBeVisible();
  await expect(page.getByRole('menubar', { name: 'Application menu' })).toBeVisible();
  await expect(page.getByRole('toolbar', { name: 'Toolbar', exact: true })).toBeVisible();
  await expect(page.getByRole('main')).toBeVisible();
  await expect(page.getByRole('tablist', { name: 'Linked sheets' })).toBeVisible();
  await expect(page.getByRole('contentinfo')).toBeVisible();

  const navigator = page.getByRole('complementary', { name: 'Project Navigator' });
  await expect(navigator).toBeVisible();
  const navBox = (await navigator.boundingBox())!;
  expect(navBox.x, `Navigator on screen at ${label}`).toBeGreaterThanOrEqual(0);
  expect(navBox.width, `Navigator width at ${label}`).toBeGreaterThan(150);

  const inspector = page.getByRole('complementary', { name: 'Context Inspector' });
  await expect(inspector).toBeAttached();
  const inspBox = (await inspector.boundingBox())!;
  if (vp.width > 1100) {
    // Docked on the right, fully on screen.
    expect(inspBox.x + inspBox.width, `Inspector on screen at ${label}`).toBeLessThanOrEqual(vp.width + 1);
    expect(inspBox.x, `Inspector right of the navigator at ${label}`).toBeGreaterThan(navBox.x + navBox.width);
  } else {
    // A drawer: parked off screen until the toolbar's Inspector button slides it in.
    expect(inspBox.x, `Closed inspector drawer is off screen at ${label}`).toBeGreaterThanOrEqual(vp.width - 1);
    await expect(page.getByRole('button', { name: 'Toggle Inspector' })).toBeVisible();
  }
}

/**
 * The floating tool pill at the bottom of the graph and figure canvases: its buttons must fit inside
 * the pill and inside the canvas area (no overflow, nothing cut off).
 */
async function floatBarProblems(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const problems: string[] = [];
    const area = document.querySelector('.sc-work-area');
    if (!area) return ['no .sc-work-area'];
    if (area.scrollWidth > area.clientWidth + 1) {
      problems.push(`.sc-work-area overflows (scroll=${area.scrollWidth} > client=${area.clientWidth})`);
    }
    const ar = area.getBoundingClientRect();
    const bars = [...document.querySelectorAll<HTMLElement>('.sc-float-bar')].filter(
      (b) => b.getBoundingClientRect().width > 0,
    );
    if (bars.length === 0) problems.push('no floating tool bar on this canvas');
    for (const bar of bars) {
      const name = bar.dataset.testid ?? bar.getAttribute('aria-label') ?? 'float bar';
      if (bar.scrollWidth > bar.clientWidth + 1) {
        problems.push(`${name} overflows (scroll=${bar.scrollWidth} > client=${bar.clientWidth})`);
      }
      const brr = bar.getBoundingClientRect();
      for (const btn of bar.querySelectorAll<HTMLElement>('button')) {
        const r = btn.getBoundingClientRect();
        if (r.width === 0) continue;
        const id = btn.dataset.testid ?? btn.getAttribute('aria-label') ?? (btn.textContent ?? '').trim();
        if (r.right > brr.right + 1 || r.left < brr.left - 1) problems.push(`${id} sticks out of ${name}`);
        if (r.right > ar.right + 1 || r.left < ar.left - 1) problems.push(`${id} is cut off by the canvas edge`);
      }
    }
    return problems;
  });
}

/** Reports font faces that failed to load. */
async function brokenFontFaces(page: Page): Promise<string[]> {
  return page.evaluate(async () => {
    await document.fonts.ready;
    const broken: string[] = [];
    document.fonts.forEach((f) => {
      if (f.status === 'error') broken.push(`${f.family}:${f.weight}`);
    });
    return broken;
  });
}

async function loadedFaces(page: Page, family: string): Promise<number> {
  return page.evaluate((fam) => {
    let n = 0;
    document.fonts.forEach((f) => {
      if (f.family.replace(/["']/g, '') === fam && f.status === 'loaded') n += 1;
    });
    return n;
  }, family);
}

/** Opens a sample through File ▸ Open Example… and waits for it to calculate. */
async function openExample(page: Page, sampleId: string) {
  await clickMenu(page, 'File', 'Open Example…');
  const dialog = page.getByTestId('welcome-dialog');
  await expect(dialog).toBeVisible();
  await dialog.getByTestId(`welcome-sample-${sampleId}`).click();
  await expect(dialog.getByTestId(`welcome-sample-${sampleId}`)).toHaveAttribute('aria-selected', 'true');
  await dialog.getByTestId('welcome-create').click();
  await expect(dialog).toBeHidden();
  await waitForDagSettled(page);
}

const STUDIO = '[data-testid="sigcurve-studio"]';

// ============================================================================
// 1. Light theme by default, bundled fonts, zero CDN requests, clean layout (1440x900, 1280x800)
// ============================================================================

for (const [width, height] of [
  [1440, 900],
  [1280, 800],
] as const) {
  test.describe(`Light theme and layout at ${width}x${height}`, () => {
    test.use({ viewport: { width, height } });

    test('boots in the light theme with bundled fonts, no CDN requests and a clean layout', async ({ page }) => {
      // The two-panel showcase example, opened on its first graph.
      await openSample(page, 'showcase-multipanel');
      await expect(page).toHaveTitle('Panelwise Publication Showcase (2-Panel Figure) — Panelwise');

      const studio = page.locator(STUDIO);
      await expect(studio).toHaveAttribute('data-theme', 'light');
      // Light tokens: #f4f4f2 studio background, #ffffff paper sheet.
      await expect(studio).toHaveCSS('background-color', 'rgb(244, 244, 242)');
      const paperSheet = page.getByTestId('paper-sheet');
      await expect(paperSheet).toBeVisible();
      await expect(paperSheet).toHaveCSS('background-color', 'rgb(255, 255, 255)');

      // The graph's scene SVG renders at a real size.
      const svgBox = await sceneSvg(page).boundingBox();
      expect(svgBox).not.toBeNull();
      expect(svgBox!.width).toBeGreaterThan(250);
      expect(svgBox!.height).toBeGreaterThan(180);

      // View ▸ Interface Font: every preset applies with no broken font face; the bundled
      // IBM Plex and Source Sans faces load from the app itself (the fixture fails on any CDN request).
      const presets = [
        { label: 'Native UI', id: 'native' },
        { label: 'IBM Plex', id: 'plex', bundled: 'IBM Plex Sans' },
        { label: 'Source Sans', id: 'source', bundled: 'Source Sans 3' },
        { label: 'Helvetica', id: 'publication' },
      ] as const;
      for (const preset of presets) {
        await clickMenu(page, 'View', 'Interface Font', preset.label);
        await expect(page.locator('html')).toHaveAttribute('data-font-preset', preset.id);
        await expect(page.getByTestId('menu-bar').locator('.pm-menu')).toHaveCount(0);
        if ('bundled' in preset) {
          await expect
            .poll(() => loadedFaces(page, preset.bundled), { message: `${preset.bundled} faces loaded` })
            .toBeGreaterThan(0);
          await expect(page.getByTestId('menu-file')).toHaveCSS('font-family', new RegExp(`^"?${preset.bundled}"?`));
        }
        expect(await brokenFontFaces(page), `Broken fonts in preset ${preset.id}`).toEqual([]);
      }
      // The menu shows the current preset ticked.
      await page.getByTestId('menu-view').click();
      const fontItem = page.getByTestId('menu-bar').locator('.pm-menu [role="menuitem"]', { hasText: 'Interface Font' });
      await fontItem.click();
      await expect(
        page.getByTestId('menu-bar').locator('.pm-submenu [role="menuitem"]', { hasText: 'Helvetica' }),
      ).toHaveAttribute('aria-checked', 'true');
      await page.keyboard.press('Escape');
      await expect(page.getByTestId('menu-bar').locator('.pm-menu')).toHaveCount(0);
      await clickMenu(page, 'View', 'Interface Font', 'Native UI');
      await expect(page.locator('html')).toHaveAttribute('data-font-preset', 'native');

      await expectCleanChrome(page, `Light ${width}x${height}`);
    });
  });
}

// ============================================================================
// 2. Go-to sheet bar, Command Palette and toasts
// ============================================================================

test.describe('Go-to sheet bar, Command Palette and toasts', () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test('moves between linked sheets and runs commands from the Command Palette (Ctrl/⌘+K)', async ({ page }) => {
    await openSample(page, 'showcase-multipanel');

    // 1. The ribbon's Go-to group (Data → Results → Graph → Figure), the sheet tabs and Alt+1…4
    //    all switch between the current panel's linked sheets.
    const goTo = page.getByTestId('workflow-bar');
    const sheets = [
      { step: 'workflow-step-data', tab: 'sheet-tab-data', view: 'data-grid', key: 'Alt+1' },
      { step: 'workflow-step-analyze', tab: 'sheet-tab-results', view: 'analysis-view', key: 'Alt+2' },
      { step: 'workflow-step-plot', tab: 'sheet-tab-graph', view: 'plot-canvas', key: 'Alt+3' },
      { step: 'workflow-step-compose', tab: 'sheet-tab-figure', view: 'figure-composer', key: 'Alt+4' },
    ];
    const expectOnSheet = async (s: (typeof sheets)[number]) => {
      await expect(goTo.getByTestId(s.step)).toHaveAttribute('aria-current', 'step');
      await expect(goTo.locator('[aria-current="step"]')).toHaveCount(1);
      await expect(page.getByTestId(s.view)).toBeVisible();
      await expect(page.getByTestId(s.tab)).toHaveAttribute('aria-selected', 'true');
    };
    for (const s of sheets) {
      await goTo.getByTestId(s.step).click();
      await expectOnSheet(s);
    }
    for (const s of sheets) {
      await page.keyboard.press(s.key);
      await expectOnSheet(s);
    }
    await page.keyboard.press('Alt+1');
    for (const s of sheets) {
      await page.getByTestId(s.tab).click();
      await expectOnSheet(s);
    }

    // 2. Ctrl/⌘+K opens the palette with the search box focused; a fuzzy search for a sample
    //    project and Enter opens it.
    await page.keyboard.press('ControlOrMeta+K');
    const palette = page.getByTestId('command-palette');
    await expect(palette).toBeVisible();
    await expect(palette).toHaveAttribute('aria-label', 'Command Palette');
    const input = page.getByTestId('command-palette-input');
    await expect(input).toBeFocused();

    await input.fill('Cell Migration SuperPlot');
    const superPlot = palette.getByTestId('cmdk-item-fixture-nested-superplot');
    await expect(superPlot).toBeVisible();
    await expect(superPlot).toHaveAttribute('aria-selected', 'true');
    await input.press('Enter');
    await expect(palette).toBeHidden();
    await waitForDagSettled(page);
    await expect(page).toHaveTitle('Cell Migration SuperPlot (Nested REML) — Panelwise');
    await expect(page.getByTestId('nav-project-root')).toContainText('Cell Migration SuperPlot (Nested REML)');

    // The load is announced in a toast.
    const toast = page.getByTestId('studio-toast');
    await expect(toast).toBeVisible();
    await expect(toast).toContainText('Loaded "Cell Migration SuperPlot (Nested REML)"');
    await expect(page.getByRole('region', { name: 'Notifications' })).toBeVisible();

    // 3. The toolbar's Commands button reopens it with an empty search; Arrow keys move the
    //    highlight and Enter runs the highlighted command (toggle to the dark theme).
    await page.getByTestId('toolbar-cmdk-btn').click();
    await expect(palette).toBeVisible();
    await expect(input).toHaveValue('');
    await input.fill('toggle light');
    const themeItem = palette.getByTestId('cmdk-item-tool-theme');
    await expect(themeItem).toBeVisible();
    await expect(themeItem).toHaveAttribute('aria-selected', 'true');
    const options = palette.getByRole('option');
    await expect(options.first()).toHaveAttribute('data-testid', 'cmdk-item-tool-theme');
    expect(await options.count()).toBeGreaterThan(1);
    await input.press('ArrowDown');
    await expect(themeItem).toHaveAttribute('aria-selected', 'false');
    await expect(options.nth(1)).toHaveAttribute('aria-selected', 'true');
    await expect(palette.locator('[aria-selected="true"]')).toHaveCount(1);
    await input.press('ArrowUp');
    await expect(themeItem).toHaveAttribute('aria-selected', 'true');
    await expect(input).toHaveAttribute('aria-activedescendant', 'cmdk-opt-tool-theme');
    await input.press('Enter');
    await expect(palette).toBeHidden();
    await expect(page.locator(STUDIO)).toHaveAttribute('data-theme', 'dark');
    await expect(page.getByTestId('studio-toast')).toContainText(/Dark Graphite/i);

    // 4. Window ▸ Command Palette… opens it; Escape closes it.
    await clickMenu(page, 'Window', 'Command Palette…');
    await expect(palette).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(palette).toBeHidden();

    // 5. The status bar's ⌘K button opens it; a click outside the dialog closes it.
    await page.getByTestId('status-cmdk-btn').click();
    await expect(palette).toBeVisible();
    await page.getByTestId('command-palette-backdrop').click({ position: { x: 5, y: 5 } });
    await expect(palette).toBeHidden();

    // 6. Ctrl/⌘+K toggles it closed again.
    await page.keyboard.press('ControlOrMeta+K');
    await expect(palette).toBeVisible();
    await page.keyboard.press('ControlOrMeta+K');
    await expect(palette).toBeHidden();

    // 7. Toasts can be dismissed and also leave on their own.
    await page.getByTestId('toolbar-cmdk-btn').click();
    await input.fill('toggle light');
    await input.press('Enter');
    await expect(page.locator(STUDIO)).toHaveAttribute('data-theme', 'light');
    const lightToast = page.getByTestId('studio-toast');
    await expect(lightToast).toContainText(/Light Paper/i);
    await expect(lightToast).toHaveAttribute('role', 'status');
    await lightToast.getByRole('button', { name: 'Dismiss notification' }).click();
    await expect(page.getByTestId('toast-stack').getByText(/Light Paper/i)).toBeHidden();
    await expect(page.getByTestId('toast-stack')).toBeHidden({ timeout: 10_000 });
  });
});

// ============================================================================
// 3. Dark theme at 1440x900 and 1280x800
// ============================================================================

for (const [width, height] of [
  [1440, 900],
  [1280, 800],
] as const) {
  test.describe(`Dark theme at ${width}x${height}`, () => {
    test.use({ viewport: { width, height } });

    test('switches to the dark theme, keeps the paper white, and keeps a clean layout', async ({ page }) => {
      await openSample(page, 'showcase-multipanel');

      const studio = page.locator(STUDIO);
      await expect(studio).toHaveAttribute('data-theme', 'light');
      await expect(page.getByTestId('theme-toggle')).toHaveAttribute('aria-label', 'Switch to dark mode');

      await page.getByTestId('theme-toggle').click();
      await expect(studio).toHaveAttribute('data-theme', 'dark');
      await expect(page.getByTestId('theme-toggle')).toHaveAttribute('aria-label', 'Switch to light mode');

      // Dark chrome (#0c0c0e) while the graph's paper sheet stays white (#ffffff).
      await expect(studio).toHaveCSS('background-color', 'rgb(12, 12, 14)');
      await expect(page.getByTestId('paper-sheet')).toHaveCSS('background-color', 'rgb(255, 255, 255)');
      await expectCleanChrome(page, `Dark graph ${width}x${height}`);

      // The figure's artboard also stays white in the dark theme.
      await page.getByTestId('nav-layouts-layout-fig1').click();
      await expect(page.getByTestId('figure-composer')).toBeVisible();
      await expect(page.getByTestId('composer-artboard')).toBeVisible();
      await expect(page.getByTestId('composer-artboard')).toHaveCSS('background-color', 'rgb(255, 255, 255)');
      await expectCleanChrome(page, `Dark figure ${width}x${height}`);

      // The theme survives a reload.
      await page.reload();
      await waitForDagSettled(page);
      await expect(studio).toHaveAttribute('data-theme', 'dark');

      // View ▸ Dark Mode is ticked and switches back to the light theme.
      await page.getByTestId('menu-view').click();
      await expect(
        page.getByTestId('menu-bar').locator('.pm-menu [role="menuitem"]', { hasText: 'Dark Mode' }),
      ).toHaveAttribute('aria-checked', 'true');
      await page.keyboard.press('Escape');
      await clickMenu(page, 'View', 'Dark Mode');
      await expect(studio).toHaveAttribute('data-theme', 'light');
      await expect(studio).toHaveCSS('background-color', 'rgb(244, 244, 242)');
    });
  });
}

// ============================================================================
// 3b. Colour: one colour per kind of sheet, and the switch that takes it away
// ============================================================================

test.describe('Colour in the interface', () => {
  test('each kind of sheet has its colour, and View ▸ Colorful Interface switches it off and is remembered', async ({ page }) => {
    await openSample(page, 'dose-response-4pl', { plot: 'plot-ic50' });
    const studio = page.locator(STUDIO);
    const iconOf = (testId: string) => page.getByTestId(testId).locator('.pr-btn-icon');
    const GRAPH = 'rgb(200, 84, 27)';
    const DATA = 'rgb(31, 111, 191)';
    const INK = 'rgb(58, 58, 66)';

    // Coloured from the start: the toolbar's Data and Graph buttons, and the sheet on screen.
    await expect(studio).toHaveAttribute('data-look', 'colour');
    await expect(studio).toHaveAttribute('data-sheet', 'graphs');
    await expect(iconOf('workflow-step-data')).toHaveCSS('color', DATA);
    await expect(iconOf('workflow-step-plot')).toHaveCSS('color', GRAPH);
    const current = page.locator('.pn-row.active');
    await expect(current).toHaveCount(1);
    expect(await current.evaluate((el) => getComputedStyle(el).boxShadow)).toContain(GRAPH);
    // The paper a graph is drawn on stays white whatever is around it.
    await expect(page.getByTestId('paper-sheet')).toHaveCSS('background-color', 'rgb(255, 255, 255)');

    // The data table is the blue kind.
    await clickMenu(page, 'Window', 'Go to Data Table');
    await expect(studio).toHaveAttribute('data-sheet', 'tables');
    expect(await page.locator('.pn-row.active').evaluate((el) => getComputedStyle(el).boxShadow)).toContain(DATA);

    // Switched off: ink and grey, as before.
    await clickMenu(page, 'View', 'Colorful Interface');
    await expect(studio).toHaveAttribute('data-look', 'plain');
    await expect(iconOf('workflow-step-data')).toHaveCSS('color', 'rgb(17, 17, 20)');
    await expect(iconOf('workflow-step-plot')).toHaveCSS('color', INK);

    // Remembered after a reload, and shown unticked in the menu.
    await page.reload();
    await waitForDagSettled(page);
    await expect(studio).toHaveAttribute('data-look', 'plain');
    await page.getByTestId('menu-view').click();
    await expect(
      page.getByTestId('menu-bar').locator('.pm-menu [role="menuitem"]', { hasText: 'Colorful Interface' }),
    ).toHaveAttribute('aria-checked', 'false');
    await page.keyboard.press('Escape');

    // And back on.
    await clickMenu(page, 'View', 'Colorful Interface');
    await expect(studio).toHaveAttribute('data-look', 'colour');
    await expect(iconOf('workflow-step-plot')).toHaveCSS('color', GRAPH);
  });
});

// ============================================================================
// 3c. The change log: a colour drag is one line, not one per step
// ============================================================================

test.describe('Change log', () => {
  test('a run of colour changes on one graph is one line of the Audit trail, with its count', async ({ page }) => {
    await openSample(page, 'dose-response-4pl', { plot: 'plot-ic50' });
    const pill = page.getByTestId('audit-log-pill');
    const events = async () => Number(/Audit trail: (\d+) events/.exec((await pill.getAttribute('title')) ?? '')?.[1] ?? NaN);
    const before = await events();
    expect(before).toBeGreaterThan(0);

    // What a colour picker sends while it is dragged: one change after another.
    for (const colour of ['#112233', '#223344', '#334455', '#445566', '#556677']) {
      await page.getByTestId('series-color-0').fill(colour);
    }
    await expect.poll(events).toBe(before + 1);
    // Another data set of the same graph belongs to the same run.
    await page.getByTestId('series-color-1').fill('#aa5500');
    await expect.poll(events).toBe(before + 1);

    await pill.click();
    const newest = page.getByTestId('audit-log-modal').locator('tbody tr').first();
    await expect(newest).toContainText('color to #aa5500');
    await expect(newest.getByTestId('audit-run')).toContainText('6 changes since');
    await page.keyboard.press('Escape');

    // Each change is still its own Undo step.
    await page.getByTestId('undo-btn').click();
    await expect(page.getByTestId('series-color-1')).not.toHaveValue('#aa5500');
    await expect(page.getByTestId('series-color-0')).toHaveValue('#556677');

    // The short log is what is stored: the project comes back with it (without ?fixture the last project reopens).
    await page.waitForTimeout(700);
    await page.goto('/');
    await waitForDagSettled(page);
    await expect.poll(events).toBe(before + 1);
  });
});

// ============================================================================
// 4. Canvas tool pills fit inside the canvas (split from the old layout check)
// ============================================================================

for (const [width, height] of [
  [1920, 1080],
  [1440, 900],
  [1280, 800],
  [1024, 700],
] as const) {
  test.describe(`Canvas tool pills at ${width}x${height}`, () => {
    test.use({ viewport: { width, height } });

    test('the floating tool pills on the graph and figure fit inside the canvas', async ({ page }) => {
      // The pill wraps onto a second row when its controls don't fit (narrow windows, or Linux's
      // wider DejaVu Sans in CI), so no button may stick out of the pill or the canvas.
      await openSample(page, 'showcase-multipanel');
      await expect(page.getByTestId('canvas-float-bar')).toBeVisible();
      expect(await floatBarProblems(page), `Graph canvas at ${width}x${height}`).toEqual([]);

      await page.getByTestId('nav-layouts-layout-fig1').click();
      await expect(page.getByTestId('composer-artboard')).toBeVisible();
      expect(await floatBarProblems(page), `Figure canvas at ${width}x${height}`).toEqual([]);
    });
  });
}

// ============================================================================
// 5. Accessible names (split from the old layout check)
// ============================================================================

test.describe('Accessible names', () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test('every visible button has an accessible name', async ({ page }) => {
    await openSample(page, 'showcase-multipanel');
    for (const theme of ['light', 'dark'] as const) {
      if (theme === 'dark') {
        await page.getByTestId('theme-toggle').click();
        await expect(page.locator(STUDIO)).toHaveAttribute('data-theme', 'dark');
      }
      for (const key of ['Alt+1', 'Alt+2', 'Alt+3', 'Alt+4']) {
        await page.keyboard.press(key);
        await waitForDagSettled(page);
        expect(await unnamedVisibleButtons(page), `Unnamed buttons (${theme}, ${key})`).toEqual([]);
      }
    }
  });
});

// ============================================================================
// 6. Publication-quality 1440x900 screenshots (light and dark)
// ============================================================================

test.describe('Publication-quality 1440x900 screenshots', () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test('captures the studio in the light and dark themes', async ({ page }, testInfo) => {
    const writeCommitted = process.env.CAPTURE_SCREENSHOTS === '1';
    const assetsDir = path.resolve(process.cwd(), 'assets');
    const brainDir = process.env.SCREENSHOT_BRAIN_DIR;
    const capture = async (file: string) => {
      await page.mouse.move(0, 0);
      await expect(page.getByTestId('toast-stack')).toBeHidden({ timeout: 10_000 });
      await page.screenshot({ path: file, animations: 'disabled', caret: 'hide' });
      expect(fs.statSync(file).size, `${path.basename(file)} size`).toBeGreaterThan(20_000);
    };

    // --- Light: the nested SuperPlot, fitted to the window, with Style Copy armed in the inspector.
    await openSample(page, 'nested-superplot');
    await expect(page.getByTestId('plot-canvas')).toBeVisible();
    await page.getByTestId('canvas-zoom-fit').click();
    await page.getByTestId('inspector-magic-copy').click();
    await expect(page.getByTestId('inspector-magic-copy')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('inspector-magic-apply-all')).toBeVisible();
    await expect(page.locator(STUDIO)).toHaveAttribute('data-theme', 'light');
    await expect(sceneSvg(page)).toBeVisible();

    const lightOut = writeCommitted
      ? path.join(assetsDir, 'screenshot-light.png')
      : testInfo.outputPath('screenshot-light.png');
    await capture(lightOut);
    if (brainDir) {
      fs.mkdirSync(brainDir, { recursive: true });
      fs.copyFileSync(lightOut, path.join(brainDir, 'screenshot-light.png'));
    }

    // --- Dark: the two-panel figure in the composer, grid off, zoomed in one step.
    await openExample(page, 'showcase-multipanel');
    await page.getByTestId('theme-toggle').click();
    await expect(page.locator(STUDIO)).toHaveAttribute('data-theme', 'dark');
    await page.getByTestId('nav-layouts-layout-fig1').click();
    await expect(page.getByTestId('composer-artboard')).toBeVisible();
    const grid = page.getByTestId('composer-grid-toggle');
    if ((await grid.getAttribute('aria-pressed')) === 'true') await grid.click();
    await expect(grid).toHaveAttribute('aria-pressed', 'false');
    await page.getByRole('button', { name: 'Zoom in', exact: true }).click();

    const darkOut = writeCommitted
      ? path.join(assetsDir, 'screenshot-dark.png')
      : testInfo.outputPath('screenshot-dark.png');
    await capture(darkOut);
    if (brainDir) {
      fs.copyFileSync(darkOut, path.join(brainDir, 'screenshot-dark.png'));
    }

    // --- Extra visual-QA captures, only when SCREENSHOT_BRAIN_DIR is set.
    if (brainDir) {
      await page.getByTestId('theme-toggle').click();
      await expect(page.locator(STUDIO)).toHaveAttribute('data-theme', 'light');
      await openExample(page, 'dose-response-4pl');

      // R / Python code (Analysis ▸ Export R / Python Code…)
      await clickMenu(page, 'Analysis', 'Export R / Python Code…');
      await expect(page.getByTestId('code-eject-modal')).toBeVisible();
      await capture(path.join(brainDir, 'screenshot-code-studio.png'));
      await page.keyboard.press('Escape');
      await expect(page.getByTestId('code-eject-modal')).toBeHidden();

      // Agent Hub, "Your AI Chat" tab (Window ▸ Agent Hub (MCP)…)
      await clickMenu(page, 'Window', 'Agent Hub (MCP)…');
      await expect(page.getByTestId('agent-hub-modal')).toBeVisible();
      await page.getByTestId('agent-tab-subscriptions').click();
      await expect(page.getByTestId('agent-panel-subscriptions')).toBeVisible();
      await capture(path.join(brainDir, 'screenshot-ai-subs.png'));
      await page.keyboard.press('Escape');
      await expect(page.getByTestId('agent-hub-modal')).toBeHidden();

      // Data + graph side by side, then with the assistant's reviewer tab open.
      await page.getByTestId('toolbar-split-btn').click();
      await expect(page.getByTestId('split-view-shell')).toBeVisible();
      await capture(path.join(brainDir, 'screenshot-split.png'));

      await page.getByTestId('toolbar-assistant-btn').click();
      await expect(page.getByTestId('assistant-drawer')).toBeVisible();
      await page.getByTestId('assistant-tab-reviewer').click();
      await expect(page.getByTestId('reviewer-score-badge')).toBeVisible();
      await capture(path.join(brainDir, 'screenshot-split-assistant.png'));

      // Kaplan–Meier survival with its number-at-risk table.
      await page.keyboard.press('Escape');
      await expect(page.getByTestId('assistant-drawer')).toBeHidden();
      await page.getByTestId('toolbar-split-btn').click();
      await expect(page.getByTestId('split-view-shell')).toBeHidden();
      await openExample(page, 'kaplan-meier-survival');
      await page.getByTestId('canvas-zoom-fit').click();
      await capture(path.join(brainDir, 'screenshot-survival.png'));
    }
  });
});

// ============================================================================
// 7. Example projects, Quick Guide and tooltips
// ============================================================================

test.describe('Example projects, Quick Guide and tooltips', () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test('opens the pharma and clinical examples and finds features in the Quick Guide', async ({ page }) => {
    await page.goto('/');
    await waitForDagSettled(page);

    // File ▸ Open Example… lists all 15 examples in 4 categories.
    await clickMenu(page, 'File', 'Open Example…');
    const welcome = page.getByTestId('welcome-dialog');
    await expect(welcome).toBeVisible();
    const examples = welcome.getByRole('listbox', { name: 'Examples' });
    await expect(examples.locator('.pw-sample-cat')).toHaveText([
      'Pharmacology & Kinetics',
      'Cell Biology & Immunology',
      'Clinical & Biostatistics',
      'Multi-Panel & Instruments',
    ]);
    await expect(examples.getByRole('option')).toHaveCount(15);
    await welcome.getByTestId('welcome-cancel').click();
    await expect(welcome).toBeHidden();

    const pharmaDemos: Array<{ id: string; title: string; analysisMatch: RegExp }> = [
      { id: 'pharma-michaelis-menten', title: 'Michaelis–Menten Enzyme Kinetics (Km / Vmax)', analysisMatch: /Michaelis|Km|Vmax/i },
      { id: 'pharma-receptor-binding', title: 'Receptor Saturation Binding (Bmax / Kd)', analysisMatch: /Bmax|Kd|Binding/i },
      { id: 'pharma-pk-clearance', title: 'IV Bolus PK Clearance (One-Phase Decay t½)', analysisMatch: /Half|Decay|C0|Clearance|K\b/i },
      { id: 'pharma-elisa-5pl', title: 'Cytokine ELISA Standard Curve (Asymmetric 5PL)', analysisMatch: /5PL|Five-Parameter|ELISA|LogEC50|EC50/i },
      { id: 'pharma-contingency-or', title: 'Clinical Trial Responder Contingency (Fisher Exact & OR)', analysisMatch: /Fisher|Odds Ratio|Baptista/i },
      { id: 'pharma-before-after', title: 'Paired Before–After Biomarker (Ratio Paired t-Test)', analysisMatch: /Ratio Paired|Paired|Baseline|Week/i },
    ];

    for (const demo of pharmaDemos) {
      await openExample(page, demo.id);
      await expect(page).toHaveTitle(`${demo.title} — Panelwise`);
      await expect(page.getByTestId('plot-canvas')).toBeVisible();
      const svgBox = await sceneSvg(page).boundingBox();
      expect(svgBox, `SVG missing for ${demo.id}`).not.toBeNull();
      expect(svgBox!.width).toBeGreaterThan(200);
      if (demo.id === 'pharma-michaelis-menten' || demo.id === 'pharma-receptor-binding') {
        // The saturation curves keep their legend in the lower half, clear of the plateau.
        const legend = await page.getByTestId('drag-legend').boundingBox();
        expect(legend, `Legend missing for ${demo.id}`).not.toBeNull();
        expect(legend!.y).toBeGreaterThan(svgBox!.y + svgBox!.height / 2);
      }
      await page.getByTestId('workflow-step-analyze').click();
      await expect(page.getByTestId('analysis-view')).toContainText(demo.analysisMatch);
      await page.getByTestId('workflow-step-plot').click();
      await expect(page.getByTestId('plot-canvas')).toBeVisible();
    }

    // Plain-English tooltips on key controls.
    for (const tid of [
      'toolbar-help-btn',
      'toolbar-split-btn',
      'toolbar-assistant-btn',
      'toolbar-cmdk-btn',
      'inspector-magic-copy',
      'canvas-magic-style',
    ]) {
      const tip = await page.getByTestId(tid).getAttribute('title');
      expect((tip ?? '').trim().length, `Missing tooltip on ${tid}`).toBeGreaterThan(10);
    }
    // Every ribbon button has a tooltip.
    const ribbonTips = await page
      .locator('.pr-ribbon .pr-btn:visible')
      .evaluateAll((btns) =>
        btns.filter((b) => (b.getAttribute('title') ?? '').trim() === '').map((b) => b.getAttribute('aria-label')),
      );
    expect(ribbonTips, 'Ribbon buttons without a tooltip').toEqual([]);

    // The toolbar's Help button opens the searchable Quick Guide.
    await page.getByTestId('toolbar-help-btn').click();
    const guide = page.getByTestId('help-guide-modal');
    await expect(guide).toBeVisible();
    await expect(page.getByTestId('toolbar-help-btn')).toHaveClass(/active/);
    for (const tabId of ['help-tab-data', 'help-tab-analyze', 'help-tab-plot', 'help-tab-ai']) {
      await guide.getByTestId(tabId).click();
      await expect(guide.getByTestId(tabId)).toHaveAttribute('aria-selected', 'true');
      await expect(guide.locator('[data-testid^="help-entry-"]').first()).toBeVisible();
    }

    // The search filters across all tabs without moving the field, and "Try" opens the example.
    const search = guide.getByTestId('help-guide-search');
    const field = await search.boundingBox();
    await search.fill('Kinetics');
    await expect(guide.getByTestId('help-entry-help-kinetics-binding')).toBeVisible();
    await expect(guide.locator('[data-testid^="help-entry-"]')).toHaveCount(1);
    expect(await search.boundingBox()).toEqual(field);
    await search.fill('zzzz-no-such-feature');
    await expect(guide.locator('[data-testid^="help-entry-"]')).toHaveCount(0);
    await expect(guide).toContainText('No guide topics match');
    await search.fill('Kinetics');
    await guide.getByTestId('help-demo-pharma-michaelis-menten').click();
    await expect(guide).toBeHidden();
    await waitForDagSettled(page);
    await expect(page).toHaveTitle('Michaelis–Menten Enzyme Kinetics (Km / Vmax) — Panelwise');

    // Help ▸ Quick Guide & Shortcuts and the "?" key open it too; Escape closes it.
    await clickMenu(page, 'Help', 'Quick Guide & Shortcuts');
    await expect(guide).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(guide).toBeHidden();
    await page.keyboard.press('?');
    await expect(guide).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(guide).toBeHidden();
  });
});

// ============================================================================
// 7b. The welcome window: when it shows, and the empty project it makes
// ============================================================================

test.describe('Welcome window', () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  const welcomeWindow = (page: Page) => page.getByTestId('welcome-dialog');
  /** The project list: how many figures, data tables and graphs it shows. */
  const listed = async (page: Page) => {
    const nav = page.getByTestId('navigator-sidebar');
    return {
      figures: await nav.locator('[data-testid^="nav-layouts-"]').count(),
      tables: await nav.locator('[data-testid^="nav-tables-"]').count(),
      graphs: await nav.locator('[data-testid^="nav-graphs-"]').count(),
    };
  };

  test('a first start shows the small window over an empty project; Escape leaves the empty project', async ({ page }) => {
    // `welcome=1`: the start-up window shows in an automated browser too.
    await page.goto('/?welcome=1');
    await waitForDagSettled(page);
    const welcome = welcomeWindow(page);
    await expect(welcome).toBeVisible();
    await expect(page.getByRole('dialog', { name: 'Welcome to Panelwise' })).toBeVisible();
    await expect(page).toHaveTitle('Untitled project — Panelwise');

    // A small window: a name ready to be typed over, one main button, and four lines under it.
    const box = (await welcome.locator('.pw-window').boundingBox())!;
    expect(box.width).toBeGreaterThanOrEqual(480);
    expect(box.width).toBeLessThanOrEqual(560);
    expect(box.height).toBeLessThan(460);
    const name = welcome.getByTestId('welcome-project-name');
    await expect(name).toBeFocused();
    await expect(name).toHaveValue('Untitled project');
    await expect(welcome.getByTestId('welcome-create')).toHaveText('Create project');
    await expect(welcome.locator('.pw-start-row .pw-start-row-name')).toHaveText(['Open…', 'Import from Excel…', 'Examples', 'Quick guide']);
    // No grid of data types, no start-up check box.
    await expect(welcome.locator('[data-testid^="welcome-kind-"]')).toHaveCount(0);
    await expect(welcome.getByRole('checkbox')).toHaveCount(0);
    await expect(welcome.getByRole('radio')).toHaveCount(0);

    await page.keyboard.press('Escape');
    await expect(welcome).toBeHidden();
    await expect(page.getByTestId('figure-composer')).toBeVisible();
    await expect(page.getByTestId('composer-artboard')).toBeVisible();
    expect(await listed(page)).toEqual({ figures: 1, tables: 0, graphs: 0 });
    await expect(page.getByTestId('undo-btn')).toBeDisabled();
    await expectCleanChrome(page, 'Empty project');
  });

  test('a project that came back from the last session opens with no window over it', async ({ page }) => {
    await openSample(page, 'dose-response-4pl');
    const title = await page.title();
    const projectName = title.replace(' — Panelwise', '');
    // The open project is kept for the next start.
    await expect.poll(() => page.evaluate(() => localStorage.getItem('sigcurve:workspace:v1') ?? '')).toContain(projectName);

    await page.goto('/?welcome=1');
    await waitForDagSettled(page);
    await expect(page).toHaveTitle(title);
    await expect(welcomeWindow(page)).toHaveCount(0);
    expect((await listed(page)).tables).toBeGreaterThan(0);
  });

  test('File ▸ New Project… names a project and makes it empty, with one figure; its first panel comes from New panel', async ({ page }) => {
    await openSample(page, 'dose-response-4pl');
    await clickMenu(page, 'File', 'New Project…');
    const welcome = welcomeWindow(page);
    await expect(page.getByRole('dialog', { name: 'New project' })).toBeVisible();
    await expect(welcome.locator('.pw-titlebar')).toContainText('New project');

    // The name is selected: typing replaces it. Enter creates the project.
    await expect(welcome.getByTestId('welcome-project-name')).toBeFocused();
    await page.keyboard.type('Channel gating figures');
    await page.keyboard.press('Enter');
    await expect(welcome).toBeHidden();
    await waitForDagSettled(page);
    await expect(page).toHaveTitle('Channel gating figures — Panelwise');
    await expect(page.getByTestId('nav-project-root')).toContainText('Channel gating figures');
    await expect(page.getByTestId('studio-toast').filter({ hasText: 'New project "Channel gating figures"' })).toBeVisible();

    // One empty figure, on screen; nothing else in the project.
    await expect(page.getByTestId('figure-composer')).toBeVisible();
    await expect(page.locator(STUDIO)).toHaveAttribute('data-sheet', 'layouts');
    expect(await listed(page)).toEqual({ figures: 1, tables: 0, graphs: 0 });
    await expect(page.getByTestId('navigator-sidebar').locator('[data-testid^="nav-layouts-"]')).toContainText('Figure 1');
    await expect(page.getByTestId('composer-artboard').locator('[data-role="panel-label"]')).toHaveCount(0);
    await expect(page.getByTestId('status-not-saved')).toHaveCount(0);

    // The first panel: the New panel window still asks what it holds.
    await page.getByTestId('navigator-sidebar').locator('[data-testid^="nav-new-panel-"]').click();
    await expect(page.getByRole('dialog', { name: 'New panel' })).toBeVisible();
    await expect(welcome.locator('.pw-titlebar')).toContainText('New panel — Figure 1');
    await welcome.getByTestId('welcome-kind-column').click();
    await welcome.getByTestId('welcome-table-name').fill('Amplitudes');
    await welcome.getByTestId('welcome-create').click();
    await expect(welcome).toBeHidden();
    await waitForDagSettled(page);
    await expect(page.getByTestId('data-grid')).toBeVisible();
    expect(await listed(page)).toEqual({ figures: 1, tables: 1, graphs: 1 });
    await expect(page).toHaveTitle('• Channel gating figures — Panelwise');
  });

  test('File ▸ Close Project asks about unsaved changes, leaves no project open and shows the window with its examples', async ({ page }) => {
    await openSample(page, 'dose-response-4pl', { plot: 'plot-ic50' });
    await page.getByTestId('series-color-0').fill('#112233');
    await clickMenu(page, 'File', 'Close Project');
    await expect(page.getByTestId('save-changes-dialog')).toBeVisible();
    await page.getByTestId('save-changes-discard').click();

    const welcome = welcomeWindow(page);
    await expect(welcome).toBeVisible();
    await expect(page.getByRole('dialog', { name: 'Welcome to Panelwise' })).toBeVisible();
    await expect(page).toHaveTitle('Untitled project — Panelwise');
    expect(await listed(page)).toEqual({ figures: 1, tables: 0, graphs: 0 });

    // The examples open in the same window, and Back returns to the name.
    await welcome.getByTestId('welcome-samples').click();
    const examples = welcome.getByRole('listbox', { name: 'Examples' });
    await expect(examples.getByRole('option')).toHaveCount(15);
    await expect(welcome.getByTestId('welcome-project-name')).toHaveCount(0);
    await welcome.getByTestId('welcome-back').click();
    await expect(welcome.getByTestId('welcome-project-name')).toBeVisible();

    // An example, chosen and confirmed, takes the empty project's place.
    await welcome.getByTestId('welcome-samples').click();
    await welcome.getByTestId('welcome-sample-roc-diagnostic').click();
    await expect(welcome.getByTestId('welcome-sample-roc-diagnostic')).toHaveAttribute('aria-selected', 'true');
    await expect(welcome.locator('.pw-sample-desc')).not.toBeEmpty();
    await welcome.getByTestId('welcome-create').click();
    await expect(welcome).toBeHidden();
    await waitForDagSettled(page);
    expect((await listed(page)).tables).toBeGreaterThan(0);

    // Closed again with nothing unsaved: no question. By keyboard: the first example has the
    // keyboard, the arrows move down the list, and Enter opens the chosen one.
    await clickMenu(page, 'File', 'Close Project');
    await expect(page.getByTestId('save-changes-dialog')).toHaveCount(0);
    await expect(welcome).toBeVisible();
    await welcome.getByTestId('welcome-samples').click();
    await expect(examples.getByRole('option').first()).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect(welcome.getByTestId('welcome-sample-pharma-michaelis-menten')).toHaveAttribute('aria-selected', 'true');
    await expect(examples.locator('[aria-selected="true"]')).toHaveCount(1);
    await page.keyboard.press('Enter');
    await expect(welcome).toBeHidden();
    await waitForDagSettled(page);
    await expect(page).toHaveTitle('Michaelis–Menten Enzyme Kinetics (Km / Vmax) — Panelwise');

    // And the close button leaves the empty project on screen.
    await clickMenu(page, 'File', 'Close Project');
    await expect(welcome).toBeVisible();
    await welcome.getByTestId('welcome-close').click();
    await expect(welcome).toBeHidden();
    await expect(page).toHaveTitle('Untitled project — Panelwise');
    await expect(page.getByTestId('figure-composer')).toBeVisible();
  });

  test('a new project starts with a figure 2 columns wide, or with the width chosen in the window', async ({ page }) => {
    await page.goto('/?welcome=1');
    await waitForDagSettled(page);
    const welcome = welcomeWindow(page);
    const width = welcome.getByLabel('Figure width');
    /** The first figure of the project as it is kept for the next start: size name, width and height in mm. */
    const firstFigure = () =>
      page.evaluate(() => {
        const figure = JSON.parse(localStorage.getItem('sigcurve:workspace:v1') ?? '{"layouts":[{}]}').layouts[0];
        return [figure.journalPreset, figure.widthMm, figure.heightMm];
      });

    // The three widths of the figure page, by the same names; 2 columns unless another is chosen.
    await expect(width).toHaveValue('double');
    await expect(width.locator('option')).toHaveText(['1 column (85 mm)', '1.5 column (120 mm)', '2 column (174 mm)']);
    await welcome.getByTestId('welcome-project-name').fill('Bench check');
    await welcome.getByTestId('welcome-create').click();
    await expect(welcome).toBeHidden();
    await expect(page.getByTestId('composer-preset-double')).toHaveAttribute('aria-pressed', 'true');
    await expect.poll(firstFigure).toEqual(['double', 174, 72]);

    // One column. Enter in the list of widths picks a width; it does not create the project.
    await clickMenu(page, 'File', 'New Project…');
    await expect(width).toHaveValue('double');
    await width.selectOption({ label: '1 column (85 mm)' });
    await width.press('Enter');
    await expect(welcome).toBeVisible();
    await welcome.getByTestId('welcome-project-name').fill('Plate 3');
    await page.keyboard.press('Enter');
    await expect(welcome).toBeHidden();
    await expect(page).toHaveTitle('Plate 3 — Panelwise');
    await expect(page.getByTestId('composer-preset-single')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('composer-preset-double')).toHaveAttribute('aria-pressed', 'false');
    await expect.poll(firstFigure).toEqual(['single', 85, 72]);

    // One and a half columns; the next window starts at 2 columns again.
    await clickMenu(page, 'File', 'New Project…');
    await width.selectOption('one-and-half');
    await welcome.getByTestId('welcome-create').click();
    await expect(page.getByTestId('composer-preset-one-and-half')).toHaveAttribute('aria-pressed', 'true');
    await expect.poll(firstFigure).toEqual(['one-and-half', 120, 72]);
    await clickMenu(page, 'File', 'New Project…');
    await expect(width).toHaveValue('double');
    await expectCleanChrome(page, 'New project with a width');
  });

  /**
   * A browser that a person started and that has the File System Access API. The test has no
   * Open or Save As window to click in, so both hand over a file of the browser's own private
   * folder: the one named by `fileToPick`.
   */
  const usePickedFiles = (page: Page) =>
    page.addInitScript(() => {
      Object.defineProperty(Object.getPrototypeOf(navigator), 'webdriver', { get: () => false });
      const picked = async (create: boolean) => {
        const folder = await navigator.storage.getDirectory();
        return folder.getFileHandle((window as unknown as { fileToPick: string }).fileToPick, { create });
      };
      Object.assign(window, { showOpenFilePicker: async () => [await picked(false)], showSaveFilePicker: () => picked(true) });
    });
  const pickNext = (page: Page, name: string) =>
    page.evaluate((n) => {
      (window as unknown as { fileToPick: string }).fileToPick = n;
    }, name);
  /** File ▸ Save As… to a file of that name. */
  const saveAs = async (page: Page, name: string) => {
    await pickNext(page, name);
    await clickMenu(page, 'File', 'Save As…');
    await expect(page.getByTestId('studio-toast').filter({ hasText: `Saved "${name}"` })).toBeVisible();
  };
  const RECENT_KEY = 'panelwise:recent-projects:v1';
  /** After File ▸ Close Project: waits until the empty project is what the next start brings back. */
  const closedProjectKept = (page: Page) =>
    expect
      .poll(() => page.evaluate(() => [localStorage.getItem('sigcurve:workspace:v1') ?? '', localStorage.getItem('sigcurve:project-file-name:v1') ?? ''].join('|')))
      .toMatch(/"Untitled project".*\|$/s);
  const recentList = (page: Page) => welcomeWindow(page).getByTestId('welcome-recent');
  const recentNames = (page: Page) => recentList(page).locator('.pw-recent-name');

  test('a project saved to a file or opened from one is listed as recent, and one click opens it again', async ({ page }) => {
    await usePickedFiles(page);
    await page.goto('/');
    const welcome = welcomeWindow(page);
    await expect(welcome).toBeVisible();
    // Nothing was saved or opened yet: no list, and no heading for one.
    await expect(recentList(page)).toHaveCount(0);
    await expect(welcome.getByText('Recent projects')).toHaveCount(0);

    // An example is not a file: it is not listed.
    await welcome.getByTestId('welcome-samples').click();
    await welcome.getByTestId('welcome-sample-dose-response-4pl').dblclick();
    await expect(welcome).toBeHidden();
    await waitForDagSettled(page);
    await clickMenu(page, 'File', 'New Project…');
    await expect(welcome).toBeVisible();
    await expect(recentList(page)).toHaveCount(0);
    await welcome.getByTestId('welcome-close').click();

    // Saved to two files, one after the other.
    await saveAs(page, 'plate-3.panelwise.json');
    await expect(page).toHaveTitle('plate-3 — Panelwise');
    await saveAs(page, 'bench-check.panelwise.json');
    await expect(page).toHaveTitle('bench-check — Panelwise');

    // The welcome window lists both, the newest first, under the four lines it always has.
    await clickMenu(page, 'File', 'Close Project');
    await expect(welcome).toBeVisible();
    await expect(page).toHaveTitle('Untitled project — Panelwise');
    await expect(welcome.locator('.pw-start-row .pw-start-row-name')).toHaveText(['Open…', 'Import from Excel…', 'Examples', 'Quick guide']);
    await expect(recentList(page).getByText('Recent projects')).toBeVisible();
    await expect(recentNames(page)).toHaveText(['bench-check.panelwise.json', 'plate-3.panelwise.json']);
    await expect(recentList(page).locator('.pw-recent-when')).toHaveText(['today', 'today']);
    const box = (await welcome.locator('.pw-window').boundingBox())!;
    expect(box.width).toBeLessThanOrEqual(560);
    expect(box.height).toBeLessThan(560);

    // One click opens a project: no window to pick a file in.
    await recentList(page).getByRole('button', { name: 'plate-3.panelwise.json' }).click();
    await expect(welcome).toBeHidden();
    await waitForDagSettled(page);
    await expect(page).toHaveTitle('plate-3 — Panelwise');
    await expect(page.getByTestId('studio-toast').filter({ hasText: 'Opened "plate-3.panelwise.json"' })).toBeVisible();
    expect((await listed(page)).tables).toBeGreaterThan(0);

    // It is that file's project: Save writes the change into the file it came from.
    await page.getByTestId('nav-graphs-plot-ic50').click();
    await page.getByTestId('series-color-0').fill('#112233');
    await expect(page).toHaveTitle('• plate-3 — Panelwise');
    await page.keyboard.press('Control+s');
    await expect(page).toHaveTitle('plate-3 — Panelwise');
    const fileText = (name: string) =>
      page.evaluate(async (n) => (await (await (await navigator.storage.getDirectory()).getFileHandle(n)).getFile()).text(), name);
    expect(await fileText('plate-3.panelwise.json')).toContain('#112233');
    expect(await fileText('bench-check.panelwise.json')).not.toContain('#112233');

    // The project opened last is now the first of the list; each file is listed once. The list is
    // in the New project window as well.
    await clickMenu(page, 'File', 'New Project…');
    await expect(page.getByRole('dialog', { name: 'New project' })).toBeVisible();
    await expect(recentNames(page)).toHaveText(['plate-3.panelwise.json', 'bench-check.panelwise.json']);
    await recentList(page).getByRole('button', { name: 'bench-check.panelwise.json' }).click();
    await expect(welcome).toBeHidden();
    await expect(page).toHaveTitle('bench-check — Panelwise');

    // File ▸ Open… lists the file it opens too.
    await pickNext(page, 'plate-3.panelwise.json');
    await clickMenu(page, 'File', 'Open…');
    await expect(page).toHaveTitle('plate-3 — Panelwise');
    await clickMenu(page, 'File', 'Close Project');
    await expect(recentNames(page)).toHaveText(['plate-3.panelwise.json', 'bench-check.panelwise.json']);

    // The list is this browser's: it is kept apart from the project, and is not in the files.
    const stored = await page.evaluate((key) => JSON.parse(localStorage.getItem(key) ?? '[]') as Array<Record<string, unknown>>, RECENT_KEY);
    expect(stored.map((e) => [e.name, Object.keys(e).sort().join()])).toEqual([
      ['plate-3.panelwise.json', 'id,name,usedAt'],
      ['bench-check.panelwise.json', 'id,name,usedAt'],
    ]);
    expect(await fileText('plate-3.panelwise.json')).not.toContain('bench-check');
    expect(await page.evaluate(() => localStorage.getItem('sigcurve:workspace:v1') ?? '')).not.toContain('bench-check');
  });

  test('a recent project whose file is gone says so and can be taken off the list; Clear list empties it', async ({ page }) => {
    await usePickedFiles(page);
    await openSample(page, 'dose-response-4pl');
    await saveAs(page, 'plate-3.panelwise.json');
    await saveAs(page, 'bench-check.panelwise.json');
    await clickMenu(page, 'File', 'Close Project');
    const welcome = welcomeWindow(page);
    await expect(recentNames(page)).toHaveText(['bench-check.panelwise.json', 'plate-3.panelwise.json']);

    // The list is there at the next start. An entry shows its folder where that is known (a long
    // one with its middle left out) and when the file was last used.
    await page.evaluate((key) => {
      const list = JSON.parse(localStorage.getItem(key)!) as Array<{ folder?: string; usedAt: number }>;
      list[0]!.folder = 'C:\\Lab\\Assays\\2026\\Calcium imaging\\Plate 3';
      list[1]!.usedAt -= 24 * 3600 * 1000;
      localStorage.setItem(key, JSON.stringify(list));
    }, RECENT_KEY);
    await closedProjectKept(page);
    await page.goto('/');
    await expect(welcome).toBeVisible();
    await expect(recentNames(page)).toHaveText(['bench-check.panelwise.json', 'plate-3.panelwise.json']);
    await expect(recentList(page).locator('.pw-recent-folder')).toHaveText(['C:\\…\\2026\\Calcium imaging\\Plate 3', '']);
    await expect(recentList(page).locator('.pw-recent-when')).toHaveText(['today', 'yesterday']);
    await expectCleanChrome(page, 'Welcome window with recent projects');

    // The file of one is deleted outside Panelwise. Clicking it says so in the window, which stays.
    await page.evaluate(async () => (await navigator.storage.getDirectory()).removeEntry('plate-3.panelwise.json'));
    const problem = welcome.getByTestId('welcome-recent-problem');
    await expect(problem).toHaveCount(0);
    await recentList(page).getByRole('button', { name: 'plate-3.panelwise.json' }).click();
    await expect(problem).toContainText('"plate-3.panelwise.json" was not found. It may have been moved, renamed or deleted.');
    await expect(welcome).toBeVisible();
    await expect(page).toHaveTitle('Untitled project — Panelwise');
    await expect(recentNames(page)).toHaveCount(2);

    // Removed from the list: the other entry stays, and still opens.
    await problem.getByRole('button', { name: 'Remove from list' }).click();
    await expect(problem).toHaveCount(0);
    await expect(recentNames(page)).toHaveText(['bench-check.panelwise.json']);
    await recentList(page).getByRole('button', { name: 'bench-check.panelwise.json' }).click();
    await expect(welcome).toBeHidden();
    await expect(page).toHaveTitle('bench-check — Panelwise');

    // Clear list: the list and its heading go, and nothing of it is left in the browser.
    await clickMenu(page, 'File', 'Close Project');
    await expect(recentNames(page)).toHaveText(['bench-check.panelwise.json']);
    await welcome.getByTestId('welcome-recent-clear').click();
    await expect(recentList(page)).toHaveCount(0);
    await expect(welcome.getByText('Recent projects')).toHaveCount(0);
    await expect(welcome.getByTestId('welcome-project-name')).toBeFocused();
    expect(await page.evaluate((key) => localStorage.getItem(key), RECENT_KEY)).toBeNull();
    await closedProjectKept(page);
    await page.goto('/');
    await expect(welcome).toBeVisible();
    await expect(recentList(page)).toHaveCount(0);
  });

  test('there is no list of recent projects where a file cannot be opened again later', async ({ page }) => {
    // A list in the page's storage, as if one had been kept: it is not shown in the desktop app
    // (whose list the program keeps itself; here it has none) nor in a browser that can only
    // upload and download.
    const kept = JSON.stringify([{ id: 'r1', name: 'plate-3.panelwise', folder: 'C:\\Lab\\Assays', usedAt: Date.now() }]);
    await page.addInitScript(
      ([key, list]) => {
        localStorage.setItem(key, list);
        Object.defineProperty(Object.getPrototypeOf(navigator), 'webdriver', { get: () => false });
        if (sessionStorage.getItem('as') === 'desktop') {
          const invoke = async (command: string) => (command === 'get_opened_files' ? [] : null);
          (window as unknown as { __TAURI__: unknown }).__TAURI__ = { core: { invoke } };
        } else if (sessionStorage.getItem('as') === 'plain browser') {
          Object.assign(window, { showOpenFilePicker: undefined, showSaveFilePicker: undefined });
        }
      },
      [RECENT_KEY, kept] as const,
    );
    const welcome = welcomeWindow(page);
    await page.goto('/');
    await expect(welcome).toBeVisible();
    for (const kind of ['desktop', 'plain browser']) {
      await page.evaluate((as) => sessionStorage.setItem('as', as), kind);
      await page.goto('/');
      await expect(welcome, kind).toBeVisible();
      await expect(welcome.locator('.pw-start-row'), kind).toHaveCount(4);
      await expect(recentList(page), kind).toHaveCount(0);
      await expect(welcome.getByText('Recent projects'), kind).toHaveCount(0);
    }
  });

  test('the desktop app lists the recent projects its program keeps, with their folders, and opens one by a click', async ({ page }) => {
    await openSample(page, 'dose-response-4pl');
    const [saved] = await Promise.all([page.waitForEvent('download'), page.keyboard.press('Control+s')]);
    const bytes = [...fs.readFileSync((await saved.path())!)];
    // A stand-in for the desktop program: it keeps the list, lets a listed file be read again,
    // and notes what it was asked.
    await page.addInitScript((content) => {
      localStorage.clear();
      Object.defineProperty(Object.getPrototypeOf(navigator), 'webdriver', { get: () => false });
      const asked: string[] = [];
      (window as unknown as { asked: string[] }).asked = asked;
      const keep = (list: unknown) => sessionStorage.setItem('program-list', JSON.stringify(list));
      const kept = (): Array<{ path: string; name: string; folder: string; usedAt: number }> =>
        JSON.parse(
          sessionStorage.getItem('program-list') ??
            JSON.stringify([
              { path: 'D:\\Bench\\Run 12\\plate-3.panelwise', name: 'plate-3.panelwise', folder: 'D:\\Bench\\Run 12', usedAt: Date.now() - 60_000 },
              { path: 'D:\\Bench\\Old\\moved-away.panelwise', name: 'moved-away.panelwise', folder: 'D:\\Bench\\Old', usedAt: Date.now() - 86_400_000 * 3 },
            ]),
        );
      const invoke = async (command: string, args: { path?: string } = {}) => {
        asked.push(args.path ? `${command} ${args.path}` : command);
        if (command === 'get_opened_files') return [];
        if (command === 'recent_projects_list') return kept();
        if (command === 'recent_projects_reopen') {
          if (args.path?.includes('moved-away')) throw `not found: ${args.path}`;
          const entry = kept().find((e) => e.path === args.path);
          if (!entry) throw 'access denied: this file is not on the list of recent projects';
          return { path: entry.path, name: entry.name };
        }
        if (command === 'recent_projects_forget') return keep(kept().filter((e) => e.path !== args.path)), null;
        if (command === 'recent_projects_clear') return keep([]), null;
        if (command === 'recent_projects_remember') return null;
        if (command === 'read_opened_file') return new Uint8Array(content).buffer;
        if (command === 'save_project_to_path') return args.path;
        return null;
      };
      (window as unknown as { __TAURI__: unknown }).__TAURI__ = { core: { invoke } };
    }, bytes);
    const welcome = welcomeWindow(page);
    const asked = () => page.evaluate(() => (window as unknown as { asked: string[] }).asked);
    await page.goto('/');
    await expect(welcome).toBeVisible();
    await expect(recentNames(page)).toHaveText(['plate-3.panelwise', 'moved-away.panelwise']);
    await expect(recentList(page).locator('.pw-recent-folder').first()).toHaveText('D:\\Bench\\Run 12');

    // A file that is gone says so, and can be taken off the list (the program's list).
    await recentList(page).getByRole('button', { name: /moved-away\.panelwise/ }).click();
    const problem = welcome.getByTestId('welcome-recent-problem');
    await expect(problem).toContainText('"moved-away.panelwise" was not found');
    await welcome.getByTestId('welcome-recent-remove').click();
    await expect(recentNames(page)).toHaveText(['plate-3.panelwise']);
    expect(await asked()).toContain('recent_projects_forget D:\\Bench\\Old\\moved-away.panelwise');

    // One click opens the other: the program makes it readable, the page reads it.
    await recentList(page).getByRole('button', { name: /plate-3\.panelwise/ }).click();
    await expect(welcome).toBeHidden();
    await expect(page).toHaveTitle('plate-3 — Panelwise');
    const calls = await asked();
    expect(calls).toContain('recent_projects_reopen D:\\Bench\\Run 12\\plate-3.panelwise');
    expect(calls.indexOf('read_opened_file D:\\Bench\\Run 12\\plate-3.panelwise')).toBeGreaterThan(calls.indexOf('recent_projects_reopen D:\\Bench\\Run 12\\plate-3.panelwise'));
    // Opening it counts as using it.
    expect(calls).toContain('recent_projects_remember D:\\Bench\\Run 12\\plate-3.panelwise');

    // File > Open Recent holds the same list; Save goes back into the file's own path.
    await page.getByTestId('menu-bar').getByTestId('menu-file').click();
    await expect(page.getByTestId('menu-file-open-recent')).toBeVisible();
    await page.keyboard.press('Escape');
    await page.keyboard.press('Control+s');
    await expect.poll(async () => (await asked()).filter((c) => c.startsWith('save_project_to_path'))).toEqual(['save_project_to_path D:\\Bench\\Run 12\\plate-3.panelwise']);
  });
});

// ============================================================================
// 8. 1024x700: clean chrome, corrupt import rejected, no live-bridge WebSocket
// ============================================================================

test.describe('1024x700 chrome, corrupt import guard and standalone web preview', () => {
  test.use({ viewport: { width: 1024, height: 700 } });

  test('keeps a clean layout at 1024x700 with the inspector as a drawer', async ({ page }) => {
    await openSample(page, 'showcase-multipanel');
    await expectCleanChrome(page, '1024x700');

    // The inspector slides in from the toolbar's Inspector button and Escape puts it away.
    const inspector = page.getByRole('complementary', { name: 'Context Inspector' });
    await page.getByRole('button', { name: 'Toggle Inspector' }).click();
    await expect(page.locator(STUDIO)).toHaveClass(/drawer-inspector/);
    await expect
      .poll(async () => {
        const b = (await inspector.boundingBox())!;
        return b.x + b.width;
      })
      .toBeLessThanOrEqual(1024 + 1);
    await expect(inspector.getByTestId('inspector-magic-copy')).toBeInViewport();
    await page.keyboard.press('Escape');
    await expect(page.locator(STUDIO)).not.toHaveClass(/drawer-inspector/);
    await expect.poll(async () => (await inspector.boundingBox())!.x).toBeGreaterThanOrEqual(1024 - 1);
    await expectCleanChrome(page, '1024x700 after the drawer');
  });

  test('a project that was never saved offers its own name when saved after a restart', async ({ page }) => {
    await openSample(page, 'dose-response-4pl');
    await page.goto('/');
    await waitForDagSettled(page);
    // Two starts: the first stores "no file yet", the second reads it back.
    await page.reload();
    await waitForDagSettled(page);
    const [file] = await Promise.all([page.waitForEvent('download'), page.keyboard.press('Control+s')]);
    expect(file.suggestedFilename()).toMatch(/^[a-z0-9][a-z0-9-]*\.panelwise(\.json)?$/);
    await expect(page.getByTestId('status-not-saved')).toHaveCount(0);
  });

  test('the desktop app shows a project file opened from Explorer, not the welcome window over it', async ({ page }) => {
    await openSample(page, 'dose-response-4pl');
    const [saved] = await Promise.all([page.waitForEvent('download'), page.keyboard.press('Control+s')]);
    const bytes = [...fs.readFileSync((await saved.path())!)];
    // The desktop app started by a person, with nothing left from an earlier session: files that
    // came with the start are listed here.
    await page.addInitScript((content) => {
      localStorage.clear();
      Object.defineProperty(Object.getPrototypeOf(navigator), 'webdriver', { get: () => false });
      const files = () => (sessionStorage.getItem('opened') ? [{ path: 'C:\\Data\\My cells.panelwise', name: 'My cells.panelwise' }] : []);
      const invoke = async (command: string) =>
        command === 'get_opened_files' ? files() : command === 'read_opened_file' ? new Uint8Array(content).buffer : null;
      (window as unknown as { __TAURI__: unknown }).__TAURI__ = { core: { invoke } };
    }, bytes);
    // No project is open: the welcome window shows.
    const welcome = page.getByTestId('welcome-dialog');
    await page.goto('/');
    await expect(welcome).toBeVisible();
    await expect(page).toHaveTitle('Untitled project — Panelwise');

    // The same start, with a file from Explorer: the file, and no window.
    await page.evaluate(() => sessionStorage.setItem('opened', 'yes'));
    await page.goto('/');
    await expect(page).toHaveTitle('My cells — Panelwise');
    await expect(welcome).toHaveCount(0);
  });

  test('a project dropped on the window asks about unsaved changes and is never saved into the file opened before', async ({ page }) => {
    await openSample(page, 'dose-response-4pl');
    const [saved] = await Promise.all([page.waitForEvent('download'), page.keyboard.press('Control+s')]);
    const bytes = [...fs.readFileSync((await saved.path())!)];
    // The desktop app, started on "Fig 1.panelwise" from Explorer. It notes every save it is asked for.
    await page.addInitScript((content) => {
      Object.defineProperty(Object.getPrototypeOf(navigator), 'webdriver', { get: () => false });
      const saves: string[] = [];
      (window as unknown as { saves: string[] }).saves = saves;
      const invoke = async (command: string, args: { path?: string; suggestedFilename?: string } = {}) => {
        if (command === 'get_opened_files') return [{ path: 'C:\\Data\\Fig 1.panelwise', name: 'Fig 1.panelwise' }];
        if (command === 'read_opened_file') return new Uint8Array(content).buffer;
        if (command === 'save_project_to_path') return saves.push(`path ${args.path}`), args.path;
        if (command === 'save_file_with_dialog') return saves.push(`dialog ${args.suggestedFilename}`), `D:\\Drafts\\${args.suggestedFilename}`;
        return null;
      };
      (window as unknown as { __TAURI__: unknown }).__TAURI__ = { core: { invoke } };
    }, bytes);
    const saves = () => page.evaluate(() => (window as unknown as { saves: string[] }).saves);
    const edit = async (colour: string) => {
      await page.getByTestId('nav-graphs-plot-ic50').click();
      await page.getByTestId('series-color-0').fill(colour);
    };
    await page.goto('/');
    await expect(page).toHaveTitle('Fig 1 — Panelwise');

    // An unsaved edit, then another project with the same file name is dropped on the window.
    await edit('#112233');
    await expect(page).toHaveTitle('• Fig 1 — Panelwise');
    await page.getByTestId('sigcurve-studio').evaluate((target, content) => {
      const dt = new DataTransfer();
      dt.items.add(new File([new Uint8Array(content)], 'Fig 1.panelwise'));
      target.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }));
    }, bytes);
    await expect(page.getByTestId('save-changes-dialog')).toBeVisible();
    await page.getByTestId('save-changes-discard').click();
    await expect(page).toHaveTitle('Fig 1 — Panelwise');
    expect(await saves()).toEqual([]);

    // The dropped project has no file of its own: Save asks where, and leaves C:\Data alone.
    await page.keyboard.press('Control+s');
    await expect.poll(saves).toEqual(['dialog Fig 1.panelwise']);

    // "Save" in the Save changes window saves, and then carries on with what was asked.
    await edit('#445566');
    await expect(page).toHaveTitle('• Fig 1 — Panelwise');
    await clickMenu(page, 'File', 'New Project…');
    await page.getByTestId('save-changes-save').click();
    await expect(page.getByTestId('welcome-dialog')).toBeVisible();
    expect(await saves()).toEqual(['dialog Fig 1.panelwise', 'path D:\\Drafts\\Fig 1.panelwise']);
  });

  test('rejects empty and corrupt imports and never connects to ws://127.0.0.1:47841', async ({ page }) => {
    // Record every attempt to open the live bridge. (A page-level route: the fixture's context-level
    // route already closes these sockets, and routed sockets do not fire page.on('websocket').)
    const bridgeAttempts: string[] = [];
    await page.routeWebSocket(/^ws:\/\/127\.0\.0\.1:47841(\/|$)/, (socket) => {
      bridgeAttempts.push(socket.url());
      socket.close();
    });

    await page.goto('/');
    await waitForDagSettled(page);
    const title = await page.title();

    // The status bar reports no live bridge in a standalone browser tab.
    await expect(page.getByTestId('status-sync-btn')).toHaveText('Offline');
    await expect(page.getByTestId('status-sync-btn')).toHaveAttribute('title', /\(disconnected\)/);

    // Import Data rejects an empty text file and a binary file named .csv: an error is shown and
    // both ways to commit stay disabled.
    await page.getByTestId('toolbar-import-btn').click();
    const modal = page.getByTestId('import-wizard-modal');
    await expect(modal).toBeVisible();
    const fileInput = modal.locator('input[type="file"]');

    await fileInput.setInputFiles({
      name: 'empty.txt',
      mimeType: 'text/plain',
      buffer: Buffer.alloc(0),
    });
    await expect(modal.getByTestId('import-error-banner')).toBeVisible();
    await expect(modal.getByTestId('import-error-banner')).not.toBeEmpty();
    await expect(modal.getByTestId('import-commit-btn')).toBeDisabled();
    await expect(modal.getByTestId('import-append-btn')).toBeDisabled();
    await expect(modal.getByTestId('import-dry-run-preview')).toBeHidden();

    await fileInput.setInputFiles({
      name: 'corrupt-binary.csv',
      mimeType: 'application/octet-stream',
      buffer: Buffer.from([0x00, 0xff, 0xfe, 0x00, 0x89, 0x50, 0x4e, 0x47, 0x00, 0x01, 0x02, 0x03]),
    });
    await expect(modal.getByTestId('import-error-banner')).toBeVisible();
    await expect(modal.getByTestId('import-commit-btn')).toBeDisabled();
    await expect(modal.getByTestId('import-append-btn')).toBeDisabled();
    await expect(modal.getByTestId('import-dry-run-preview')).toBeHidden();

    await page.keyboard.press('Escape');
    await expect(modal).toBeHidden();

    // The project is untouched.
    await expect(page).toHaveTitle(title);
    await expect(page.getByTestId('undo-btn')).toBeDisabled();

    // Nothing ever tried the desktop / MCP live bridge.
    await expect(page.getByTestId('status-sync-btn')).toHaveText('Offline');
    expect(bridgeAttempts, 'A standalone browser tab must not connect to ws://127.0.0.1:47841').toEqual([]);

    // Control: the recorder does see a socket to that address, so the empty list above means something.
    await page.evaluate(
      () =>
        new Promise<void>((resolve) => {
          const ws = new WebSocket('ws://127.0.0.1:47841');
          ws.onclose = () => resolve();
          ws.onerror = () => resolve();
        }),
    );
    expect(bridgeAttempts).toHaveLength(1);
  });
});

test('Help shows the Panelwise license and the notices of the open-source parts inside it', async ({ page }) => {
  await openSample(page, 'showcase-multipanel');
  await clickMenu(page, 'Help', 'Licenses…');
  const text = page.getByTestId('licenses-text');
  await expect(text).toContainText('MIT License');
  await expect(text).toContainText('Permission is hereby granted, free of charge');
  // Whose program this is not, said under both texts.
  const independent = page.getByTestId('licenses-independent');
  await expect(independent).toContainText('independent open-source project');
  await expect(independent).toContainText('not affiliated with, endorsed by or sponsored by');
  await expect(independent).toContainText('trademarks of their owners');
  await page.getByTestId('licenses-part-parts').click();
  await expect(text).toContainText('Third-Party Notices');
  await expect(text).toContainText('SIL Open Font License');
  await expect(independent).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('#licenses-modal')).toHaveCount(0);
});
