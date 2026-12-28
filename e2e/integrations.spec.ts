/**
 * Panelwise's ways in and out: the frameless Notion embed (by sample and by self-contained
 * payload), the /download/ page, the AI assistant drawer, the ELN hub (.eln archive, Notion
 * import), bench-instrument imports and the live FlowCyto handoff.
 */
import fs from 'node:fs';
import {
  BIOSUITE_BROADCAST_CHANNEL,
  encodeSuiteHandoffHash,
  SUITE_HANDOFF_PROTOCOL,
  type SuiteHandoffPayload,
} from '@sigcurve/stat-data';
import {
  clickMenu,
  expect,
  openSample,
  sceneSvg,
  test,
  waitForDagSettled,
  type Locator,
  type Page,
} from './support';

// ============================================================================
// Helpers for this file
// ============================================================================

/** Every piece of studio chrome; none of it may show in a frameless embed. */
const STUDIO_CHROME_IDS = [
  'menu-bar',
  'top-toolbar',
  'navigator-sidebar',
  'sheet-tabs',
  'context-inspector',
  'status-bar',
  'guardrail-ribbon',
];

async function expectNoStudioChrome(page: Page) {
  for (const id of STUDIO_CHROME_IDS) {
    await expect(page.getByTestId(id), `${id} must not show in the embed`).toHaveCount(0);
  }
}

/** The SVG of the multi-panel figure on the Figure sheet. */
function figureSvg(page: Page): Locator {
  return page.getByTestId('composer-artboard').locator('svg.sc-scene-svg').first();
}

/** Drops a file on the studio window, as dragging it from the desktop does. */
async function dropFileOnStudio(page: Page, fileName: string, content: string, mimeType = 'text/csv') {
  await page.getByTestId('sigcurve-studio').evaluate(
    (target, { name, text, type }) => {
      const dt = new DataTransfer();
      dt.items.add(new File([text], name, { type }));
      target.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }));
    },
    { name: fileName, text: content, type: mimeType },
  );
}

/**
 * Opens one of the navigator's classic folders (Data Tables, Results, Graphs). They start closed
 * when the project has figures to browse.
 */
async function openNavigatorFolder(page: Page, label: 'Data Tables' | 'Results' | 'Graphs') {
  const toggle = page
    .getByTestId('navigator-sidebar')
    .getByRole('button', { name: new RegExp(`^${label}\\s*\\d+$`) });
  if ((await toggle.getAttribute('aria-expanded')) !== 'true') await toggle.click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
}

/** File ▸ Import Data… */
async function openImportWizard(page: Page): Promise<Locator> {
  await clickMenu(page, 'File', 'Import Data…');
  const modal = page.getByTestId('import-wizard-modal');
  await expect(modal).toBeVisible();
  return modal;
}

/** Ribbon buttons, left to right; the ones hidden by the window width are skipped. */
const RIBBON_IDS = [
  'ribbon-new-project',
  'ribbon-open',
  'ribbon-save',
  'ribbon-new-figure',
  'ribbon-new-panel',
  'ribbon-delete-sheet',
  'workflow-step-data',
  'workflow-step-analyze',
  'workflow-step-plot',
  'workflow-step-compose',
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

const MENU_IDS = ['file', 'edit', 'view', 'insert', 'analysis', 'window', 'help'].map((m) => `menu-${m}`);

interface Box {
  id: string;
  left: number;
  right: number;
  top: number;
  bottom: number;
}

async function boxOf(
  page: Page,
  loc: Locator,
  id: string,
  where: string,
  opts: { mustBeOnScreen?: boolean } = {},
): Promise<Box> {
  const box = await loc.boundingBox();
  expect(box, `${id} has no box at ${where}`).not.toBeNull();
  if (opts.mustBeOnScreen !== false) {
    const vp = page.viewportSize()!;
    expect(box!.x, `${id} clipped left at ${where}`).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width, `${id} clipped right at ${where}`).toBeLessThanOrEqual(vp.width + 1);
    expect(box!.y, `${id} clipped top at ${where}`).toBeGreaterThanOrEqual(0);
  }
  return { id, left: box!.x, right: box!.x + box!.width, top: box!.y, bottom: box!.y + box!.height };
}

function expectNoOverlapInRow(boxes: Box[], where: string) {
  const row = [...boxes].sort((a, b) => a.left - b.left);
  for (let i = 1; i < row.length; i++) {
    const prev = row[i - 1]!;
    const cur = row[i]!;
    expect(
      prev.right <= cur.left + 1,
      `${prev.id} (right=${prev.right.toFixed(1)}) overlaps ${cur.id} (left=${cur.left.toFixed(1)}) at ${where}`,
    ).toBe(true);
  }
}

/**
 * The studio chrome is laid out cleanly: nothing scrolls sideways, and the menu bar and the ribbon
 * fit the window without clipping or overlapping. The ribbon is built to scroll sideways on narrow
 * windows, so below 1280 px wide it may scroll, but its buttons still must not overlap.
 */
async function expectCleanStudioLayout(page: Page, where: string) {
  const vp = page.viewportSize()!;
  const overflow = await page
    .locator(
      'html, body, #root, .app, .sc-toolbar, .pm-bar, .ps-bar, .sc-status, .sc-navigator, .sc-inspector, .sc-canvas-bar, .sc-guardrail-ribbon, .sc-float-bar, .sc-inspector-tabs, .sc-split-shell',
    )
    .evaluateAll((nodes) =>
      nodes
        .filter((el) => el.scrollWidth > el.clientWidth + 1)
        .map((el) => `${el.tagName.toLowerCase()}.${el.className} (scroll=${el.scrollWidth} > client=${el.clientWidth})`),
    );
  expect(overflow, `Horizontal overflow at ${where}`).toEqual([]);

  // Menu bar row: the seven menus, the project title, the "Linked" badge (when there is one) and
  // the theme toggle.
  const menuRow: Box[] = [];
  const bar = page.getByTestId('menu-bar');
  for (const id of [...MENU_IDS, 'suite-handoff-badge', 'theme-toggle']) {
    const loc = bar.getByTestId(id);
    if (id === 'suite-handoff-badge' && (await loc.count()) === 0) continue;
    await expect(loc, `${id} should be visible at ${where}`).toBeVisible();
    menuRow.push(await boxOf(page, loc, id, where));
  }
  menuRow.push(await boxOf(page, bar.locator('.pm-title'), 'project title', where));
  expectNoOverlapInRow(menuRow, `${where} (menu bar)`);

  // Ribbon row: its buttons sit side by side, and on a wide window all of them fit.
  const ribbon = page.locator('.pr-ribbon');
  const ribbonScrolls = await ribbon.evaluate((el) => el.scrollWidth > el.clientWidth + 1);
  if (vp.width >= 1280) expect(ribbonScrolls, `ribbon fits without scrolling at ${where}`).toBe(false);
  const ribbonBox = (await ribbon.boundingBox())!;
  const ribbonRow: Box[] = [];
  for (const id of RIBBON_IDS) {
    const loc = ribbon.getByTestId(id);
    if (!(await loc.isVisible())) continue;
    const b = await boxOf(page, loc, id, where, { mustBeOnScreen: !ribbonScrolls });
    if (!ribbonScrolls) {
      expect(b.right, `${id} is cut off by the ribbon edge at ${where}`).toBeLessThanOrEqual(
        ribbonBox.x + ribbonBox.width + 1,
      );
    }
    expect(b.right - b.left, `${id} collapsed at ${where}`).toBeGreaterThanOrEqual(22);
    ribbonRow.push(b);
  }
  expect(ribbonRow.length, `ribbon shows its buttons at ${where}`).toBeGreaterThanOrEqual(15);
  expectNoOverlapInRow(ribbonRow, `${where} (ribbon)`);
}

/** Every visible button has an accessible name (aria-label, text or title). */
async function expectNamedButtons(page: Page, where: string) {
  const unnamedButtons = await page.locator('button:visible').evaluateAll((buttons) =>
    buttons
      .filter((btn) => {
        const aria = (btn.getAttribute('aria-label') ?? '').trim();
        const text = (btn.textContent ?? '').trim();
        const title = (btn.getAttribute('title') ?? '').trim();
        return !aria && !text && !title;
      })
      .map((btn) => btn.outerHTML.slice(0, 120)),
  );
  expect(unnamedButtons, `Buttons without an accessible name at ${where}`).toEqual([]);
}

// ============================================================================
// 1. Frameless ?embed=notion view of a sample project
// ============================================================================

test.describe('Frameless ?embed=notion view', () => {
  test.use({ viewport: { width: 1024, height: 720 } });

  test('shows the live figure and its stats with no studio chrome; theme and stats toggles work', async ({
    page,
  }) => {
    await page.goto('/?embed=notion&fixture=dose-response-4pl');

    const embed = page.getByTestId('notion-embed-view');
    await expect(embed).toBeVisible();
    await expect(embed).toHaveAttribute('data-embed-mode', 'workspace');
    await expect(embed).toContainText('Kinase Inhibitor');
    await expect(embed.locator('svg.sc-scene-svg [data-role="fit-curve"]')).toHaveCount(2);
    await expect(embed.getByTestId('notion-embed-stats')).toBeVisible();
    await expect(embed.getByTestId('notion-embed-stats')).toContainText(/IC50/i);
    await expect(embed.getByRole('link', { name: 'Open in Panelwise' })).toBeVisible();

    await expectNoStudioChrome(page);

    await embed.getByTestId('theme-toggle').click();
    await expect(embed).toHaveAttribute('data-theme', 'dark');
    await embed.getByRole('button', { name: 'Hide Stats' }).click();
    await expect(embed.getByTestId('notion-embed-stats')).toHaveCount(0);
    await embed.getByRole('button', { name: 'Show Stats' }).click();
    await expect(embed.getByTestId('notion-embed-stats')).toBeVisible();
  });
});

// ============================================================================
// 2. The /download/ page
// ============================================================================

test.describe('/download/ page', () => {
  test.use({ viewport: { width: 1440, height: 900 }, allowGitHubReleaseApi: true });

  test('detects the platform, links each OS tab to its installer in the latest release, and toggles the theme', async ({
    page,
  }) => {
    await page.goto('/download/');

    await expect(page.getByRole('heading', { name: 'Download Panelwise' })).toBeVisible();
    await expect(page.locator('#detected-text')).toContainText(/detected/i);
    // The release list from GitHub (mocked in support.ts) has arrived.
    await expect(page.locator('#detected-text')).toContainText('v1.0.0');
    await expect(page.locator('#release-status')).toContainText('v1.0.0');

    const releaseBase = 'https://github.com/manubenjohny/panelwise/releases/download/v1.0.0/';
    const checks: Array<{ tab: string; file: string; mb: string }> = [
      { tab: '#tab-mac', file: 'Panelwise-macOS.dmg', mb: '24.3 MB' },
      { tab: '#tab-windows', file: 'Panelwise-Windows-Setup.exe', mb: '9.1 MB' },
      { tab: '#tab-linux-x64', file: 'Panelwise-Linux-x64.deb', mb: '13.4 MB' },
      { tab: '#tab-linux-arm64', file: 'Panelwise-Linux-arm64.deb', mb: '13.4 MB' },
    ];
    for (const { tab, file, mb } of checks) {
      await page.locator(tab).click();
      await expect(page.locator(tab)).toHaveAttribute('aria-selected', 'true');
      await expect(page.locator('.os-tab[aria-selected="true"]')).toHaveCount(1);
      await expect(page.locator('#primary-btn')).toHaveAttribute('href', `${releaseBase}${file}`);
      await expect(page.locator('#primary-meta')).toContainText(file);
      await expect(page.locator('#primary-meta')).toContainText(mb);
      await expect(page.locator('#steps-grid .step')).toHaveCount(3);
    }

    // Every installer and the checksums are listed under "all files", all from this repository.
    await page.locator('details.all-files summary').click();
    const table = page.locator('.file-table');
    for (const file of [
      'Panelwise-macOS.dmg',
      'Panelwise-Windows-Setup.exe',
      'Panelwise-Linux-x64.deb',
      'Panelwise-Linux-arm64.deb',
      'SHA256SUMS.txt',
    ]) {
      await expect(table).toContainText(file);
      await expect(table.locator(`a[href$="/${file}"]`).first()).toHaveAttribute(
        'href',
        `https://github.com/manubenjohny/panelwise/releases/latest/download/${file}`,
      );
    }
    const foreignLinks = await page
      .locator('a[href^="https://github.com/"]')
      .evaluateAll((links) =>
        links
          .map((a) => a.getAttribute('href') ?? '')
          .filter((href) => !href.startsWith('https://github.com/manubenjohny/panelwise')),
      );
    expect(foreignLinks, 'every GitHub link points at the Panelwise repository').toEqual([]);

    // Light Paper <-> Dark Graphite.
    const themeBtn = page.locator('#theme-toggle');
    await themeBtn.click();
    const afterToggle = await page.locator('html').getAttribute('data-theme');
    expect(['light', 'dark']).toContain(afterToggle);
    await themeBtn.click();
    await expect(page.locator('html')).not.toHaveAttribute('data-theme', afterToggle!);
  });
});

// ============================================================================
// 3. AI assistant drawer and Reviewer #2 (Window ▸ AI Assistant)
// ============================================================================

test.describe('AI assistant drawer and Reviewer #2', () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test('Reviewer #2 flags a bar-only graph and its one-click fix shows the points; Auto-Analyze and offline commands apply', async ({
    page,
  }) => {
    await openSample(page, 'qpcr-quantstudio');
    const svg = sceneSvg(page);
    await expect(svg.locator('[data-role="data-point"]')).toHaveCount(9);

    // A bar-only graph of small n (n = 3 per group) is what Reviewer #2 flags (Weissgerber et al.).
    await page.getByTestId('rep-bar_only').click();
    await waitForDagSettled(page);
    await expect(page.getByTestId('rep-bar_only')).toHaveAttribute('aria-pressed', 'true');
    await expect(svg.locator('[data-role="bar"]')).toHaveCount(3);
    await expect(svg.locator('[data-role="data-point"]')).toHaveCount(0);

    await clickMenu(page, 'Window', 'AI Assistant');
    const drawer = page.getByTestId('assistant-drawer');
    await expect(drawer).toBeVisible();
    await page.getByTestId('menu-window').click();
    await expect(
      page.getByTestId('menu-bar').getByRole('menuitem', { name: /AI Assistant/ }),
    ).toHaveAttribute('aria-checked', 'true');
    await page.getByTestId('menu-window').click();

    // 1. Reviewer #2: integrity score, the bar-only finding, and Fix All Safe Issues.
    await drawer.getByTestId('assistant-tab-reviewer').click();
    const scoreBadge = drawer.getByTestId('reviewer-score-badge');
    await expect(scoreBadge).toBeVisible();
    const beforeScore = Number(await scoreBadge.getAttribute('data-score'));
    expect(beforeScore).toBeLessThan(100);
    await expect(drawer.getByTestId('reviewer-integrity-issues')).toContainText(/Bar-only/i);

    await drawer.getByTestId('reviewer-fix-all-btn').click();
    await waitForDagSettled(page);
    await expect
      .poll(async () => Number(await scoreBadge.getAttribute('data-score')))
      .toBeGreaterThan(beforeScore);
    await expect(page.getByTestId('rep-points_mean_sd')).toHaveClass(/active/);
    await expect(svg.locator('[data-role="bar"]')).toHaveCount(0);
    await expect(svg.locator('[data-role="data-point"]')).toHaveCount(9);

    // 2. Auto-Analyze the active table, read the rationale, apply it.
    await drawer.getByTestId('assistant-tab-auto-analyze').click();
    await drawer.getByTestId('assistant-auto-analyze-btn').click();
    const autoResult = drawer.getByTestId('assistant-auto-analyze-result');
    await expect(autoResult).toBeVisible();
    await expect(autoResult).toContainText(/Optimal/);
    await expect(autoResult).toContainText(/ANOVA|Welch|Kruskal/i);
    await drawer.getByTestId('assistant-apply-auto-analyze-btn').click();
    await waitForDagSettled(page);
    await expect(svg).toBeVisible();

    // 3. Offline natural-language commands: a journal size (Nature 2-col, 183 mm), the plain
    //    2-column size (174 mm), then a violin plot.
    const nlInput = drawer.getByTestId('assistant-nl-input');
    const nlRun = drawer.getByTestId('assistant-nl-run');
    const nlMatch = drawer.getByTestId('assistant-nl-match');
    await nlInput.fill('nature 2-col');
    await expect(nlMatch).toContainText('nature-2col');
    await expect(nlMatch).toContainText('183');
    await nlRun.click();
    await waitForDagSettled(page);
    await expect(page.getByTestId('status-bar')).toContainText('183 ×');

    await nlInput.fill('make 2-column figure');
    await expect(nlMatch).toContainText('2 column');
    await expect(nlMatch).toContainText('174');
    await nlRun.click();
    await waitForDagSettled(page);
    await expect(page.getByTestId('status-bar')).toContainText('174 ×');

    await nlInput.fill('switch to violin');
    await expect(nlMatch).toContainText('Violin + Points');
    await nlRun.click();
    await waitForDagSettled(page);
    await expect(page.getByTestId('rep-violin_points')).toHaveAttribute('aria-pressed', 'true');
    await expect(svg.locator('[data-role="violin"]')).toHaveCount(3);
    await expect(svg.locator('[data-role="data-point"]')).toHaveCount(9);

    await drawer.getByTestId('assistant-close-btn').click();
    await expect(drawer).toBeHidden();

    // 4. "switch to superplot" on the nested sample, asked from its data table: it opens the
    //    graph as a SuperPlot of 3 donors x 3 conditions.
    await openSample(page, 'nested-superplot');
    await clickMenu(page, 'Window', 'Go to Data Table');
    await expect(page.getByTestId('data-grid')).toBeVisible();

    await page.keyboard.press('ControlOrMeta+Shift+A');
    await expect(drawer).toBeVisible();
    await nlInput.fill('switch to superplot');
    await expect(nlMatch).toContainText(/SuperPlot/i);
    await nlRun.click();
    await waitForDagSettled(page);
    await expect(page.getByTestId('status-bar')).toContainText('SuperPlot');
    await expect(page.getByTestId('rep-superplot')).toHaveAttribute('aria-pressed', 'true');
    await expect(svg.locator('[data-role="bio-replicate-mean"]')).toHaveCount(9);

    // 5. Agent activity: the local MCP bridge port and the Agent Hub link.
    await drawer.getByTestId('assistant-tab-activity').click();
    await expect(drawer.getByTestId('assistant-panel-activity')).toContainText(':47841');
    await expect(drawer.getByTestId('assistant-open-agent-hub')).toBeVisible();

    await page.keyboard.press('Escape');
    await expect(drawer).toBeHidden();
  });
});

// ============================================================================
// 4. ELN hub: six platforms, the .eln RO-Crate archive and the Notion table import
// ============================================================================

test.describe('ELN hub, .eln RO-Crate archive and Notion import', () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test('previews all six ELN platforms, downloads a valid .eln zip, and imports a Notion table', async ({
    page,
  }) => {
    await openSample(page, 'dose-response-4pl');

    await clickMenu(page, 'File', 'Publish to ELN / Notion…');
    const modal = page.getByTestId('notion-modal');
    await expect(modal).toBeVisible();

    // 1. Notion: Markdown, self-contained live embed, database-row preview.
    await expect(modal.getByTestId('eln-tab-notion')).toHaveAttribute('aria-selected', 'true');
    await expect(modal.getByTestId('notion-markdown-preview')).toContainText('Kinase Inhibitor');

    await modal.getByTestId('notion-tab-embed').click();
    const embedUrlText = (await modal.getByTestId('notion-embed-url').innerText()).trim();
    expect(embedUrlText).toContain('embed=notion');
    expect(embedUrlText).toContain('payload=sc1.');

    await modal.getByTestId('notion-tab-publish').click();
    await modal.getByTestId('notion-target-type').selectOption('databaseId');
    const dbPreview = modal.getByTestId('notion-db-properties-preview');
    await expect(dbPreview).toBeVisible();
    await expect(dbPreview).toContainText('Assay Type');
    await expect(dbPreview).toContainText('Headline Metric');
    await expect(dbPreview).toContainText('Sample Size (n)');
    await expect(modal).toContainText('panelwise notion publish-db');

    // 2. Obsidian note: YAML front matter and an embedded figure.svg.
    await modal.getByTestId('eln-tab-obsidian').click();
    const obsPreview = modal.getByTestId('obsidian-preview');
    await expect(obsPreview).toBeVisible();
    await expect(obsPreview).toContainText('---');
    await expect(obsPreview).toContainText(/_version:/);
    await expect(obsPreview).toContainText(/!\[\[.*figure\.svg\]\]/);

    // 3. Benchling: REST API v2 JSON parses.
    await modal.getByTestId('eln-tab-benchling').click();
    await expect(modal.getByTestId('benchling-preview')).toBeVisible();
    await modal.getByRole('tab', { name: 'REST API v2 JSON' }).click();
    const benchJson = (await modal.getByTestId('benchling-preview').innerText()).trim();
    expect(() => JSON.parse(benchJson)).not.toThrow();

    // 4. eLabFTW: the .eln download is a real zip (PK\x03\x04) holding ro-crate-metadata.json.
    await modal.getByTestId('eln-tab-elabftw').click();
    await expect(modal.getByTestId('elabftw-json-preview')).toBeVisible();
    const [elnDownload] = await Promise.all([
      page.waitForEvent('download'),
      modal.getByTestId('elabftw-download-eln').click(),
    ]);
    expect(elnDownload.suggestedFilename()).toMatch(/\.eln$/);
    expect(await elnDownload.failure()).toBeNull();
    const elnBytes = fs.readFileSync((await elnDownload.path())!);
    expect(Array.from(elnBytes.subarray(0, 4))).toEqual([0x50, 0x4b, 0x03, 0x04]);
    expect(elnBytes.toString('latin1')).toContain('ro-crate-metadata.json');

    // 5. Quarto (.qmd) and Jupyter (.ipynb).
    await modal.getByTestId('eln-tab-quarto').click();
    await expect(modal.getByTestId('quarto-preview')).toContainText('format:');
    await modal.getByTestId('quarto-mode-ipynb').click();
    const ipynbText = (await modal.getByTestId('quarto-preview').innerText()).trim();
    const parsedIpynb = JSON.parse(ipynbText) as { nbformat: number; cells: unknown[] };
    expect(parsedIpynb.nbformat).toBe(4);
    expect(parsedIpynb.cells.length).toBeGreaterThanOrEqual(3);

    // 6. Overleaf LaTeX: booktabs table and a figure environment.
    await modal.getByTestId('eln-tab-overleaf').click();
    const latexPreview = modal.getByTestId('overleaf-preview');
    await expect(latexPreview).toContainText('\\begin{table}');
    await expect(latexPreview).toContainText('\\toprule');
    await expect(latexPreview).toContainText('\\begin{figure}');

    // 7. Paste a Notion table: it becomes a live data table in the project.
    await modal.getByTestId('eln-tab-notion').click();
    await modal.getByTestId('notion-tab-import').click();
    await modal.getByTestId('notion-import-sample-md').click();
    await expect(modal.getByTestId('notion-import-preview')).toContainText('Ready to import');
    await modal.getByTestId('notion-import-btn').click();
    await expect(modal).toBeHidden();
    await waitForDagSettled(page);
    const grid = page.getByTestId('data-grid');
    await expect(grid).toBeVisible();
    await expect(grid).toContainText('Notion Dose-Response');
    await expect(grid).toContainText('58.6');
    await expect(page.getByTestId('navigator-sidebar')).toContainText('Notion Dose-Response');
  });
});

// ============================================================================
// 5. Self-contained ?embed=notion&payload=… custom figure
// ============================================================================

test.describe('Self-contained ?embed=notion&payload=… figure', () => {
  test.use({ viewport: { width: 1024, height: 720 } });

  test('renders an edited project from its encoded payload, with hover readout, Methods drawer and no studio chrome', async ({
    page,
  }) => {
    await openSample(page, 'dose-response-4pl');

    // Rename the project (double-click it in the navigator) so the payload differs from the sample.
    await page.getByTestId('nav-project-root').dblclick();
    const nameInput = page.getByRole('textbox', { name: 'Project name' });
    await nameInput.fill('Custom Kinase Plate #42');
    await nameInput.press('Enter');
    await expect(page.getByTestId('nav-project-root')).toContainText('Custom Kinase Plate #42');

    // The self-contained embed URL from the ELN hub's Live Embed tab.
    await page.keyboard.press('ControlOrMeta+Shift+E');
    const modal = page.getByTestId('notion-modal');
    await expect(modal).toBeVisible();
    await modal.getByTestId('notion-tab-embed').click();
    const rawEmbedUrl = (await modal.getByTestId('notion-embed-url').innerText()).trim();
    expect(rawEmbedUrl).toContain('embed=notion');
    expect(rawEmbedUrl).toContain('payload=sc1.');

    // Open it on the local server.
    await page.goto(`/${new URL(rawEmbedUrl).search}`);

    const embed = page.getByTestId('notion-embed-view');
    await expect(embed).toBeVisible();
    await expect(embed).toHaveAttribute('data-embed-mode', 'payload');
    await expect(embed.getByTestId('notion-embed-payload-badge')).toContainText('Self-contained');
    await expect(embed).toContainText('Custom Kinase Plate #42');
    await expect(embed.locator('svg.sc-scene-svg [data-role="fit-curve"]')).toHaveCount(2);

    await expectNoStudioChrome(page);

    // Hover readout over the figure, then the Stats & Methods drawer.
    const embedPaper = embed.getByTestId('notion-embed-paper');
    const box = (await embedPaper.boundingBox())!;
    await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.5);
    await expect(embed.getByTestId('notion-embed-hover-readout')).toBeVisible();

    await embed.getByTestId('notion-embed-drawer-toggle').click();
    const methodsDrawer = embed.getByTestId('notion-embed-drawer');
    await expect(methodsDrawer).toBeVisible();
    await expect(methodsDrawer).toContainText(/4PL|four-parameter|IC50/i);
  });
});

// ============================================================================
// 6. Bench-instrument import: drop a file, then Import & Plot Now
// ============================================================================

const E2E_QUBIT_CSV = `Test Date,Test Name,Assay Name,Sample Name,Original Sample Conc.,Original Sample Conc. Units,Qubit Tube Conc.,Qubit Tube Conc. Units,Sample Volume (uL),Dilution Factor,Std 1 RFU,Std 2 RFU,Extended Info
2026-03-14 09:12:04,Run-01,dsDNA High Sensitivity,Vehicle_1,44.2,ng/uL,0.221,ng/uL,1,200,82.4,14910.2,OK
2026-03-14 09:12:22,Run-01,dsDNA High Sensitivity,Vehicle_2,47.8,ng/uL,0.239,ng/uL,1,200,82.4,14910.2,OK
2026-03-14 09:12:41,Run-01,dsDNA High Sensitivity,Vehicle_3,41.6,ng/uL,0.208,ng/uL,1,200,82.4,14910.2,OK
2026-03-14 09:13:18,Run-01,dsDNA High Sensitivity,Treated_1,78.4,ng/uL,0.392,ng/uL,1,200,82.4,14910.2,OK
2026-03-14 09:13:37,Run-01,dsDNA High Sensitivity,Treated_2,82.1,ng/uL,0.411,ng/uL,1,200,82.4,14910.2,OK
2026-03-14 09:13:55,Run-01,dsDNA High Sensitivity,Treated_3,Out of Range,ng/uL,Too Low,ng/uL,1,200,82.4,14910.2,Sample too low
`;

const E2E_TAPESTATION_TRACE_CSV = `Size [bp],Library_Ctrl [FU],Library_HighPCR [FU],Library_BeadClean [FU]
25,2480,2510,2460
100,48,140,44
200,115,180,108
300,1380,1490,1420
325,1890,1960,2040
400,740,860,790
600,78,190,72
1500,2190,2240,2170
`;

const E2E_TAPESTATION_XML = `<?xml version="1.0" encoding="UTF-8"?>
<File>
  <FileInformation>
    <AssayName>RNA ScreenTape</AssayName>
    <Instrument>Agilent 4200 TapeStation</Instrument>
  </FileInformation>
  <Samples>
    <Sample><WellNumber>EL1</WellNumber><Comment>Ladder</Comment><RINe>-</RINe><Concentration>140.0</Concentration></Sample>
    <Sample><WellNumber>A1</WellNumber><Comment>Control_1</Comment><RINe>9.2</RINe><Concentration>164.5</Concentration><RegionMolarity>268.0</RegionMolarity><AverageSize>1910</AverageSize></Sample>
    <Sample><WellNumber>B1</WellNumber><Comment>Control_2</Comment><RINe>8.9</RINe><Concentration>152.3</Concentration><RegionMolarity>249.4</RegionMolarity><AverageSize>1885</AverageSize></Sample>
    <Sample><WellNumber>C1</WellNumber><Comment>Control_3</Comment><RINe>9.1</RINe><Concentration>159.0</Concentration><RegionMolarity>258.2</RegionMolarity><AverageSize>1900</AverageSize></Sample>
    <Sample><WellNumber>D1</WellNumber><Comment>HeatShock_1</Comment><RINe>6.2</RINe><Concentration>118.4</Concentration><RegionMolarity>196.0</RegionMolarity><AverageSize>1320</AverageSize></Sample>
    <Sample><WellNumber>E1</WellNumber><Comment>HeatShock_2</Comment><RINe>5.8</RINe><Concentration>109.7</Concentration><RegionMolarity>182.5</RegionMolarity><AverageSize>1240</AverageSize></Sample>
    <Sample><WellNumber>F1</WellNumber><Comment>HeatShock_3</Comment><RINe>6.5</RINe><Concentration>122.1</Concentration><RegionMolarity>201.3</RegionMolarity><AverageSize>1390</AverageSize></Sample>
  </Samples>
</File>
`;

/** Clicks an instrument's sample file in the import wizard and imports it with Import & Plot Now. */
async function importInstrumentSample(
  page: Page,
  sample: { testId?: string; label?: string },
  detected: RegExp,
  beforeImport?: (modal: Locator) => Promise<void>,
) {
  const modal = await openImportWizard(page);
  if (sample.testId) await modal.getByTestId(sample.testId).click();
  else await modal.getByRole('button', { name: sample.label!, exact: true }).click();
  await expect(modal.getByTestId('import-detected-instrument')).toContainText(detected);
  if (beforeImport) await beforeImport(modal);
  await modal.getByTestId('import-instant-plot-btn').click();
  await expect(modal).toBeHidden();
  await waitForDagSettled(page);
  await expect(page.getByTestId('split-view-shell')).toBeVisible();
  await expect(page.getByTestId('split-pane-data').getByTestId('data-grid')).toBeVisible();
  await expect(sceneSvg(page)).toBeVisible();
}

test.describe('Bench-instrument import: drop a file, then Import & Plot Now', () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test.beforeEach(async ({ page }) => {
    await page.goto('/');
    await waitForDagSettled(page);
  });

  test('TapeStation: RINe 7.0 dashed QC line, QC exclusions, and a two-panel figure', async ({ page }) => {
    await importInstrumentSample(page, { testId: 'sample-tapestation' }, /TapeStation/i, async (modal) => {
      await expect(modal.getByTestId('import-qc-exclusions')).toBeVisible();
    });
    const refLines = sceneSvg(page).locator('[data-role="reference-line"]');
    await expect.poll(() => refLines.count()).toBeGreaterThanOrEqual(1);
    await expect(refLines.first()).toHaveAttribute('stroke-dasharray', /\d/);

    await clickMenu(page, 'Window', 'Go to Figure');
    const labels = figureSvg(page).locator('[data-role="panel-label"]');
    await expect(labels.filter({ hasText: /^a$/ })).toHaveCount(1);
    await expect(labels.filter({ hasText: /^b$/ })).toHaveCount(1);
  });

  test('Qubit: "Out of Range" readings are excluded, not deleted', async ({ page }) => {
    await importInstrumentSample(page, { testId: 'sample-qubit' }, /Qubit/i, async (modal) => {
      await expect(modal.getByTestId('import-qc-exclusions')).toContainText(/Out of Range|Too Low/i);
    });
    await expect(page.getByTestId('data-grid').locator('.excluded').first()).toBeVisible();
  });

  test('NanoDrop: the A260/A280 purity graph has dashed 1.8 and 2.0 QC lines', async ({ page }) => {
    await importInstrumentSample(page, { testId: 'sample-nanodrop' }, /NanoDrop/i);

    // The second graph is the purity graph.
    await openNavigatorFolder(page, 'Graphs');
    const navGraphs = page.locator('[data-testid^="nav-graphs-"]');
    await expect.poll(() => navGraphs.count()).toBeGreaterThanOrEqual(2);
    await navGraphs.nth(1).click();
    await waitForDagSettled(page);
    const yRefLines = sceneSvg(page).locator('[data-role="reference-line"][data-axis="y"]');
    await expect(yRefLines).toHaveCount(2);
    await expect(yRefLines.nth(0)).toHaveAttribute('stroke-dasharray', /\d/);
    await expect(yRefLines.nth(1)).toHaveAttribute('stroke-dasharray', /\d/);
    await expect(sceneSvg(page)).toContainText('1.8');
    await expect(sceneSvg(page)).toContainText('2.0');

    await clickMenu(page, 'Window', 'Go to Figure');
    await expect(figureSvg(page)).toContainText('1.8');
  });

  test('Seahorse XF: three dashed injection lines (Oligomycin, FCCP, Rot/AA) and a bioenergetics figure', async ({
    page,
  }) => {
    await importInstrumentSample(page, { testId: 'sample-seahorse' }, /Seahorse/i, async (modal) => {
      await expect(modal.getByTestId('import-qc-exclusions')).toBeVisible();
    });
    const xRefLines = sceneSvg(page).locator('[data-role="reference-line"][data-axis="x"]');
    await expect.poll(() => xRefLines.count()).toBeGreaterThanOrEqual(3);
    await expect(sceneSvg(page)).toContainText(/Oligo(mycin)?/);
    await expect(sceneSvg(page)).toContainText('FCCP');
    await expect(sceneSvg(page)).toContainText('Rot/AA');

    // Panel b of the figure is the bioenergetics graph (graph titles are hidden by default, so
    // its parameters identify it).
    await clickMenu(page, 'Window', 'Go to Figure');
    for (const parameter of ['Basal', 'ATP-Linked', 'Maximal', 'Spare Capacity']) {
      await expect(figureSvg(page)).toContainText(parameter);
    }
  });

  test('Incucyte: confluence time course with fitted growth curves', async ({ page }) => {
    await importInstrumentSample(page, { testId: 'sample-incucyte' }, /Incucyte/i, async (modal) => {
      await expect(modal.getByTestId('import-qc-exclusions')).toBeVisible();
    });
    await expect.poll(() => sceneSvg(page).locator('[data-role="fit-curve"]').count()).toBeGreaterThanOrEqual(2);
  });

  test('Bio-Rad CFX: ΔΔCt fold change with a 1.0× reference line', async ({ page }) => {
    await importInstrumentSample(page, { testId: 'sample-biorad-cfx' }, /Bio-Rad CFX/i, async (modal) => {
      await expect(modal.getByTestId('import-qc-exclusions')).toBeVisible();
    });
    await expect.poll(() => sceneSvg(page).locator('[data-role="reference-line"]').count()).toBeGreaterThanOrEqual(1);
  });

  test('QuantStudio, BioTek Gen5, BMG, SoftMax Pro and Tecan Magellan samples import and plot', async ({ page }) => {
    await importInstrumentSample(page, { testId: 'sample-quantstudio' }, /QuantStudio/i, async (modal) => {
      await expect(modal.getByTestId('qpcr-ddct-builder')).toBeVisible();
    });
    await importInstrumentSample(page, { testId: 'sample-biotek' }, /BioTek Gen5/i, async (modal) => {
      await expect(modal).toContainText(/OVRFLW|overflow/i);
    });
    await importInstrumentSample(page, { testId: 'sample-bmg' }, /BMG/i);
    await importInstrumentSample(page, { label: 'SoftMax Pro' }, /SoftMax Pro/i);
    await importInstrumentSample(page, { label: 'Tecan Magellan' }, /Tecan Magellan/i);
  });

  test('dropping Qubit CSV, TapeStation trace CSV and TapeStation XML files on the window plots them', async ({
    page,
  }) => {
    await dropFileOnStudio(page, 'qubit_run.csv', E2E_QUBIT_CSV, 'text/csv');
    await waitForDagSettled(page);
    await expect(page.getByTestId('split-view-shell')).toBeVisible();
    await expect(page.getByTestId('toast-stack')).toContainText(/Qubit/i);
    await expect(page.getByTestId('data-grid').locator('.excluded').first()).toBeVisible();

    // The first import was never saved, so the next file asks before it takes its place.
    await dropFileOnStudio(page, 'tapestation_trace.csv', E2E_TAPESTATION_TRACE_CSV, 'text/csv');
    await expect(page.getByTestId('save-changes-dialog')).toBeVisible();
    await expect(sceneSvg(page)).toContainText(/Qubit/i);
    await page.getByTestId('save-changes-discard').click();
    await waitForDagSettled(page);
    await expect(page.getByTestId('split-view-shell')).toBeVisible();
    await expect(sceneSvg(page)).toContainText(/Size|FU/i);

    await dropFileOnStudio(page, 'tapestation_rine.xml', E2E_TAPESTATION_XML, 'application/xml');
    await page.getByTestId('save-changes-discard').click();
    await waitForDagSettled(page);
    await expect(page.getByTestId('split-view-shell')).toBeVisible();
    await expect.poll(() => sceneSvg(page).locator('[data-role="reference-line"]').count()).toBeGreaterThanOrEqual(1);
  });

  test('the command palette opens the instrument import wizard', async ({ page }) => {
    await clickMenu(page, 'Window', 'Command Palette…');
    const cmdk = page.getByTestId('command-palette');
    await expect(cmdk).toBeVisible();
    await cmdk.getByTestId('command-palette-input').fill('Instrument');
    await cmdk.getByTestId('cmdk-item-tool-import-instrument').click();
    await expect(page.getByTestId('import-wizard-modal')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('import-wizard-modal')).toBeHidden();
  });
});

test.describe('Bench-instrument import layout at 1280x800', () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test('the import wizard and the side-by-side view after import fit the window, with no "Prism Magic" text', async ({
    page,
  }) => {
    await page.goto('/');
    await waitForDagSettled(page);

    const modal = await openImportWizard(page);
    await modal.getByTestId('sample-seahorse').click();
    await expect(modal.getByTestId('import-detected-instrument')).toBeVisible();
    await expect(modal.getByTestId('import-instant-plot-btn')).toBeVisible();

    const modalBox = await modal.boundingBox();
    expect(modalBox).not.toBeNull();
    expect(modalBox!.x).toBeGreaterThanOrEqual(0);
    expect(modalBox!.x + modalBox!.width).toBeLessThanOrEqual(1281);
    expect(modalBox!.y).toBeGreaterThanOrEqual(0);
    expect(modalBox!.y + modalBox!.height).toBeLessThanOrEqual(801);
    expect(
      await modal.evaluate((el) => el.scrollWidth > el.clientWidth + 2),
      'import wizard should not overflow sideways at 1280x800',
    ).toBe(false);
    expect((await modal.innerText()).toLowerCase()).not.toContain('prism magic');

    await modal.getByTestId('import-instant-plot-btn').click();
    await expect(modal).toBeHidden();
    await waitForDagSettled(page);
    await expect(page.getByTestId('split-view-shell')).toBeVisible();
    await expectCleanStudioLayout(page, '1280x800 after instrument import');

    const bodyText = await page.evaluate(() => document.body.innerText);
    expect(bodyText.toLowerCase()).not.toContain('prism magic');
  });
});

// ============================================================================
// 7. FlowCyto -> Panelwise handoff by URL hash, then live re-sync over BroadcastChannel
// ============================================================================

const HANDOFF_ID = 'flowcyto-e2e-live-01';

/** What FlowCyto sends: two column tables (% Parent and PD-1 MFI) for 3 vehicle and 3 drug samples. */
const FLOWCYTO_HANDOFF_V1: SuiteHandoffPayload = {
  protocol: SUITE_HANDOFF_PROTOCOL,
  sourceApp: 'FlowCyto',
  sourceVersion: '0.4.0',
  handoffId: HANDOFF_ID,
  sentAt: '2026-12-18T16:10:00.000Z',
  studyTitle: 'CD8 Exhaustion Panel',
  metricChannel: 'PE-Cy7-A',
  tables: [
    {
      id: 'pct-parent',
      title: 'CD8+ T cells (% Parent)',
      yTitle: '% Parent',
      yUnits: '%',
      kind: 'column',
      rowTitles: ['Veh_1.fcs', 'Veh_2.fcs', 'Veh_3.fcs', 'Drug_1.fcs', 'Drug_2.fcs', 'Drug_3.fcs'],
      columns: [{ id: 'cd8', name: 'CD8+ T cells', values: [22.0, 24.0, 23.0, 27.5, 29.0, 28.2] }],
    },
    {
      id: 'mfi-pd1',
      title: 'PD-1 MFI',
      yTitle: 'Median FI',
      yUnits: 'a.u.',
      kind: 'column',
      rowTitles: ['Veh_1.fcs', 'Veh_2.fcs', 'Veh_3.fcs', 'Drug_1.fcs', 'Drug_2.fcs', 'Drug_3.fcs'],
      columns: [{ id: 'pd1', name: 'PD-1', values: [1200, 1260, 1230, 1850, 1920, 1880] }],
    },
  ],
  conditionAssignments: [
    { sampleName: 'Veh_1.fcs', condition: 'Vehicle' },
    { sampleName: 'Veh_2.fcs', condition: 'Vehicle' },
    { sampleName: 'Veh_3.fcs', condition: 'Vehicle' },
    { sampleName: 'Drug_1.fcs', condition: 'Drug' },
    { sampleName: 'Drug_2.fcs', condition: 'Drug' },
    { sampleName: 'Drug_3.fcs', condition: 'Drug' },
  ],
};

test.describe('FlowCyto -> Panelwise live handoff (URL hash and BroadcastChannel)', () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test('opens #handoff=z1. side by side, strips the hash, shows the Linked badge, and keeps the user\'s palette and title on a live re-sync', async ({
    page,
  }) => {
    const handoffId = HANDOFF_ID;
    const payloadV1 = FLOWCYTO_HANDOFF_V1;

    const encodedToken = encodeSuiteHandoffHash(payloadV1);
    expect(encodedToken.startsWith('z1.')).toBe(true);

    // 1. Open Panelwise at `#handoff=z1.<payload>`.
    await page.goto(`/#handoff=${encodedToken}`);
    await waitForDagSettled(page);

    // The hash is stripped, so a refresh cannot overwrite later edits.
    expect(new URL(page.url()).hash).toBe('');

    // Data and graph open side by side.
    await expect(page.getByTestId('split-view-shell')).toBeVisible();
    await expect(page.getByTestId('split-pane-data')).toBeVisible();
    await expect(page.getByTestId('split-pane-plot')).toBeVisible();
    await expect(page.getByTestId('toolbar-split-btn')).toHaveAttribute('aria-pressed', 'true');
    await page.getByTestId('menu-view').click();
    await expect(
      page.getByTestId('menu-bar').getByRole('menuitem', { name: /Data \+ Graph Side by Side/ }),
    ).toHaveAttribute('aria-checked', 'true');
    await page.keyboard.press('Escape');

    // "Linked: FlowCyto" badge, with the source and sync time in its tooltip.
    const badge = page.getByTestId('suite-handoff-badge');
    await expect(badge).toBeVisible();
    await expect(badge).toContainText('Linked: FlowCyto');
    const badgeTitle = await badge.getAttribute('title');
    expect(badgeTitle).toContain('FlowCyto');
    expect(badgeTitle).toContain('2026-12-18T16:10:00.000Z');

    // Both tables (% Parent and MFI) and their graphs exist.
    await openNavigatorFolder(page, 'Data Tables');
    await openNavigatorFolder(page, 'Graphs');
    await expect(page.locator('[data-testid^="nav-tables-"]')).toHaveCount(2);
    await expect(page.locator('[data-testid^="nav-graphs-"]')).toHaveCount(2);
    await expect(page.getByTestId('navigator-sidebar')).toContainText('% Parent');
    await expect(page.getByTestId('navigator-sidebar')).toContainText('PD-1 MFI');
    await expect(page.getByTestId('split-pane-data')).toContainText('27.5');

    // Clean layout with the badge showing, at 1440x900 and 1024x700.
    await expectCleanStudioLayout(page, 'handoff side by side 1440x900');
    await page.setViewportSize({ width: 1024, height: 700 });
    await expect(badge).toBeVisible();
    await expectCleanStudioLayout(page, 'handoff side by side 1024x700');
    await page.setViewportSize({ width: 1440, height: 900 });

    // 2. The user picks the Vivid (nature_npg) palette and types a title.
    await page.getByTestId('inspector-tab-style').click();
    await page.getByTestId('palette-nature_npg').click();
    await expect(page.getByTestId('palette-nature_npg')).toHaveClass(/active/);

    const customTitle = 'Custom Nature Figure — CD8+ Activation';
    const quickTitleInput = page.getByTestId('inspector-quick-title');
    await quickTitleInput.fill(customTitle);
    await page.getByTestId('inspector-show-title').check();
    await waitForDagSettled(page);
    const plotTitle = page.getByTestId('split-pane-plot').locator('svg.sc-scene-svg [data-role="plot-title"]');
    await expect(plotTitle).toHaveText(customTitle);

    const beforeStatText = (await page.getByTestId('split-live-stat').innerText()).trim();
    expect(beforeStatText.length).toBeGreaterThan(0);

    // 3. FlowCyto sends an update with the same handoffId over BroadcastChannel.
    const payloadV2: SuiteHandoffPayload = {
      ...payloadV1,
      sentAt: '2026-12-18T16:12:00.000Z',
      tables: [
        {
          ...payloadV1.tables[0]!,
          columns: [{ id: 'cd8', name: 'CD8+ T cells', values: [22.0, 24.0, 23.0, 68.5, 71.2, 69.8] }],
        },
        {
          ...payloadV1.tables[1]!,
          columns: [{ id: 'pd1', name: 'PD-1', values: [1200, 1260, 1230, 5400, 5620, 5510] }],
        },
      ],
    };

    const ackReply = await page.evaluate(
      async ({ channelName, payload }) =>
        await new Promise<Record<string, unknown> | null>((resolve) => {
          const sender = new BroadcastChannel(channelName);
          const timer = window.setTimeout(() => {
            sender.close();
            resolve(null);
          }, 4000);
          sender.onmessage = (ev) => {
            const data = ev.data as Record<string, unknown> | null;
            if (data && data.type === 'suite_handoff_ack') {
              window.clearTimeout(timer);
              sender.close();
              resolve(data);
            }
          };
          sender.postMessage({ type: 'suite_handoff', payload });
        }),
      { channelName: BIOSUITE_BROADCAST_CHANNEL, payload: payloadV2 },
    );

    // Panelwise acknowledges at once.
    expect(ackReply).toEqual({ type: 'suite_handoff_ack', handoffId, ok: true });

    await waitForDagSettled(page);
    await expect(page.getByTestId('studio-toast')).toContainText(
      'Synced live from FlowCyto (plot styles preserved)',
    );

    // The data and the live statistic update in place.
    await expect(page.getByTestId('split-pane-data')).toContainText('68.5');
    await expect
      .poll(async () => (await page.getByTestId('split-live-stat').innerText()).trim())
      .not.toBe(beforeStatText);

    // The badge shows the new sync time.
    await expect(badge).toHaveAttribute('title', /2026-12-18T16:12:00\.000Z/);

    // The user's palette and title survive the re-sync.
    await expect(page.getByTestId('palette-nature_npg')).toHaveClass(/active/);
    await expect(quickTitleInput).toHaveValue(customTitle);
    await expect(plotTitle).toHaveText(customTitle);

    // Undo (Edit ▸ Undo) takes back the re-sync.
    await clickMenu(page, 'Edit', 'Undo');
    await waitForDagSettled(page);
    await expect(page.getByTestId('split-pane-data')).toContainText('27.5');
    await expect(page.getByTestId('split-pane-data')).not.toContainText('68.5');
  });
});

// ============================================================================
// 8. Accessible names in the studio after an import and a handoff
// ============================================================================

test.describe('Accessible button names after an instrument import and a FlowCyto handoff', () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test('every visible button has an accessible name', async ({ page }) => {
    await page.goto('/');
    await waitForDagSettled(page);
    const modal = await openImportWizard(page);
    await modal.getByTestId('sample-seahorse').click();
    await modal.getByTestId('import-instant-plot-btn').click();
    await expect(modal).toBeHidden();
    await waitForDagSettled(page);
    await expect(page.getByTestId('split-view-shell')).toBeVisible();
    await expectNamedButtons(page, '1280x800 after instrument import');

    await page.goto(`/#handoff=${encodeSuiteHandoffHash(FLOWCYTO_HANDOFF_V1)}`);
    await waitForDagSettled(page);
    await expect(page.getByTestId('suite-handoff-badge')).toBeVisible();
    await expectNamedButtons(page, '1280x800 after FlowCyto handoff');
    await page.setViewportSize({ width: 1024, height: 700 });
    await expectNamedButtons(page, '1024x700 after FlowCyto handoff');
  });
});
