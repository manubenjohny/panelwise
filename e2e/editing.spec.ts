/**
 * Editing in Panelwise: the data table, the graph and the inspector.
 *
 * Data-table edits and exclusions with keyboard undo/redo, the small-n bar-graph guardrail, dragging
 * graph elements, inspector focus, data + graph side by side, graph style copy/paste, cloning a table
 * family, the Y subcolumn format and Prism exports — driven through Panelwise's menu bar, navigator,
 * ribbon, sheet tabs and inspector.
 */
import fs from 'node:fs';
import {
  test,
  expect,
  waitForDagSettled,
  openSample,
  clickMenu,
  sceneSvg,
  type Locator,
  type Page,
} from './support';

// ---------------------------------------------------------------------------------------------
// Helpers local to this file
// ---------------------------------------------------------------------------------------------

/** A data cell of the table on screen, by 0-based row and grid column (column 0 is X). */
function gridCell(scope: Page | Locator, row: number, col: number): Locator {
  return scope.locator(`.sc-grid-table td.sc-grid-cell[data-cell="${row}:${col}"]`);
}

/** Types a new value into a data cell the way a user does: double-click, type, Enter. */
async function editCell(page: Page, cell: Locator, value: string) {
  await cell.dblclick();
  const editor = cell.locator('input.sc-grid-cell-editor');
  await expect(editor).toBeVisible();
  await editor.fill(value);
  await editor.press('Enter');
  await waitForDagSettled(page);
  await expect(cell).toHaveText(value);
}

/** Best-fit value of a parameter row (e.g. LogIC50) of the first fitted series in the Results sheet. */
function bestFitCell(page: Page, parameter: string): Locator {
  return page
    .getByTestId('analysis-view')
    .locator('tr', { has: page.locator('td', { hasText: new RegExp(`^${parameter}\\b`) }) })
    .first()
    .locator('td')
    .nth(1);
}

/** Right-clicks a navigator row and returns its menu (Rename, Clone family, Delete…). */
async function openNavigatorMenu(page: Page, rowTestId: string) {
  await page.getByTestId(rowTestId).click({ button: 'right' });
  const menu = page.getByTestId('nav-entity-menu');
  await expect(menu).toBeVisible();
  return menu;
}

/**
 * No horizontal overflow in the app chrome, menu bar and ribbon controls inside the window and not
 * overlapping each other, and every visible button has an accessible name.
 */
async function expectCleanLayout(page: Page, label: string) {
  const overflow = await page
    .locator(
      'html, body, #root, .app, .sc-toolbar, .pm-bar, .sc-status, .sc-navigator, .sc-inspector, .ps-bar, .sc-guardrail-ribbon, .sc-float-bar, .sc-inspector-tabs, .sc-split-shell',
    )
    .evaluateAll((nodes) =>
      nodes
        .filter((el) => el.scrollWidth > el.clientWidth + 1)
        .map((el) => `${el.tagName.toLowerCase()}.${el.className} (scroll=${el.scrollWidth} > client=${el.clientWidth})`),
    );
  expect(overflow, `Horizontal overflow at ${label}`).toEqual([]);

  // The everyday controls are on screen (Go to hides itself below 1180 px; the sheet tabs repeat it).
  for (const id of [
    'menu-file',
    'menu-help',
    'theme-toggle',
    'undo-btn',
    'redo-btn',
    'toolbar-split-btn',
    'ribbon-copy-style',
    'ribbon-paste-style',
    'toolbar-import-btn',
    'toolbar-export-btn',
    'toolbar-assistant-btn',
    'toolbar-cmdk-btn',
    'toolbar-tools-btn',
    'toolbar-help-btn',
  ]) {
    await expect(page.getByTestId(id), `${id} at ${label}`).toBeVisible();
  }

  const vp = page.viewportSize()!;
  const controls = await page
    .locator('[data-testid="menu-bar"] .pm-top, [data-testid="theme-toggle"], .pr-ribbon .pr-btn')
    .evaluateAll((els) =>
      els
        .filter((el) => getComputedStyle(el).display !== 'none' && (el as HTMLElement).offsetParent !== null)
        .map((el) => {
          const r = el.getBoundingClientRect();
          const name = el.getAttribute('data-testid') ?? el.getAttribute('aria-label') ?? el.textContent?.trim() ?? '?';
          return { name, left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width };
        }),
    );
  expect(controls.length, `Menu bar and ribbon controls at ${label}`).toBeGreaterThan(20);
  for (const c of controls) {
    expect(c.left, `${c.name} clipped left at ${label}`).toBeGreaterThanOrEqual(0);
    expect(c.right, `${c.name} clipped right at ${label}`).toBeLessThanOrEqual(vp.width + 1);
    expect(c.width, `${c.name} collapsed at ${label}`).toBeGreaterThanOrEqual(22);
  }
  const overlaps: string[] = [];
  for (let i = 0; i < controls.length; i++) {
    for (let j = i + 1; j < controls.length; j++) {
      const a = controls[i];
      const b = controls[j];
      const x = Math.min(a.right, b.right) - Math.max(a.left, b.left);
      const y = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
      if (x > 1 && y > 1) overlaps.push(`${a.name} overlaps ${b.name}`);
    }
  }
  expect(overlaps, `Overlapping menu bar / ribbon controls at ${label}`).toEqual([]);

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
  expect(unnamedButtons, `Buttons missing accessible names at ${label}`).toEqual([]);
}

// ---------------------------------------------------------------------------------------------
// 1. Data-table editing in the IC50 sample
// ---------------------------------------------------------------------------------------------

test.describe('Data table editing, exclusion with a reason, and keyboard undo/redo', () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test('editing a cell refits the curve; excluding a cell keeps its value and is undone and redone by keyboard', async ({
    page,
  }) => {
    await openSample(page, 'dose-response-4pl', { plot: 'plot-ic50' });

    const fitCurve = sceneSvg(page).locator('[data-role="fit-curve"]').first();
    const excludedPoints = sceneSvg(page).locator('[data-role="excluded-point"]');
    const initialCurvePts = await fitCurve.getAttribute('points');
    expect(initialCurvePts).toBeTruthy();
    await expect(excludedPoints).toHaveCount(1);

    // Results: the fitted LogIC50 for Compound A, and its point count (one sample exclusion).
    await page.getByTestId('nav-analyses-an-4pl').click();
    const logIc50 = bestFitCell(page, 'LogIC50');
    await expect(logIc50).toHaveText(/^[-−]\d/);
    const initialLogIc50 = (await logIc50.innerText()).trim();
    const analysisView = page.getByTestId('analysis-view');
    await expect(analysisView).toContainText('n = 35 (df = 31, 1 excl.)');

    // Data: Row 5, Compound A Rep 1 (64.5 → 18.2).
    await page.getByTestId('nav-tables-tbl-dose-response').click();
    const editedCell = gridCell(page, 4, 1);
    await expect(editedCell).toHaveText('64.5');
    await editCell(page, editedCell, '18.2');
    await expect(page.getByTestId('undo-btn')).toBeEnabled();

    // The fit and the graph follow the edit.
    await page.getByTestId('nav-analyses-an-4pl').click();
    await expect(logIc50).not.toHaveText(initialLogIc50);
    await page.getByTestId('nav-graphs-plot-ic50').click();
    await expect(fitCurve).not.toHaveAttribute('points', initialCurvePts!);
    const editedCurvePts = await fitCurve.getAttribute('points');

    // Data: right-click Row 4, Compound A Rep 1 (86.2) ▸ Exclude Point… with a custom reason.
    await page.getByTestId('nav-tables-tbl-dose-response').click();
    const excludedCell = gridCell(page, 3, 1);
    await expect(excludedCell).toHaveText('86.2');
    await excludedCell.click({ button: 'right' });
    await expect(page.getByTestId('grid-context-menu')).toBeVisible();
    await page.getByTestId('ctx-exclude-cell').click();
    const excludeDialog = page.getByTestId('exclude-reason-dialog');
    await expect(excludeDialog).toBeVisible();
    await excludeDialog.getByRole('textbox', { name: 'Exclusion rationale' }).fill('Evaporated edge well on plate scan');
    await excludeDialog.getByRole('button', { name: 'Exclude Cell' }).click();
    await expect(excludeDialog).toBeHidden();
    await waitForDagSettled(page);

    // Non-destructive: the raw value stays, the cell is marked, the counts and the reason show.
    await expect(excludedCell).toHaveClass(/excluded/);
    await expect(excludedCell).toHaveText('86.2');
    await expect(page.getByTestId('grid-exclusion-count')).toContainText('2 excluded (non-destructive)');
    await expect(page.getByTestId('status-exclusions-pill')).toHaveText('2 excluded');
    await expect(page.getByTestId('formula-exclusion-reason')).toContainText('Evaporated edge well on plate scan');

    await page.getByTestId('nav-analyses-an-4pl').click();
    await expect(analysisView).toContainText('n = 34 (df = 30, 2 excl.)');

    await page.getByTestId('nav-graphs-plot-ic50').click();
    await expect(excludedPoints).toHaveCount(2);
    await expect(fitCurve).not.toHaveAttribute('points', editedCurvePts!);

    // Ctrl/⌘+Z undoes the exclusion.
    await page.keyboard.press('ControlOrMeta+z');
    await waitForDagSettled(page);
    await expect(excludedPoints).toHaveCount(1);
    await expect(page.getByTestId('status-exclusions-pill')).toHaveText('1 excluded');
    await expect(page.getByTestId('redo-btn')).toBeEnabled();

    // Ctrl+Y (Edit ▸ Redo off Mac) and Ctrl/⌘+Shift+Z both redo it.
    await page.keyboard.press('ControlOrMeta+y');
    await waitForDagSettled(page);
    await expect(excludedPoints).toHaveCount(2);
    await page.keyboard.press('ControlOrMeta+z');
    await waitForDagSettled(page);
    await expect(excludedPoints).toHaveCount(1);
    await page.keyboard.press('ControlOrMeta+Shift+z');
    await waitForDagSettled(page);
    await expect(excludedPoints).toHaveCount(2);

    // Undo twice: the exclusion and the cell edit are both gone, the curve is back where it started.
    await page.keyboard.press('ControlOrMeta+z');
    await waitForDagSettled(page);
    await page.keyboard.press('ControlOrMeta+z');
    await waitForDagSettled(page);
    await expect(excludedPoints).toHaveCount(1);
    await expect(fitCurve).toHaveAttribute('points', initialCurvePts!);

    await page.getByTestId('nav-analyses-an-4pl').click();
    await expect(logIc50).toHaveText(initialLogIc50);
    await expect(analysisView).toContainText('n = 35 (df = 31, 1 excl.)');

    await page.getByTestId('nav-tables-tbl-dose-response').click();
    await expect(editedCell).toHaveText('64.5');
    await expect(excludedCell).not.toHaveClass(/excluded/);
    await expect(page.getByTestId('grid-exclusion-count')).toContainText('1 excluded (non-destructive)');
  });
});

// ---------------------------------------------------------------------------------------------
// 2. Small-n bar-graph guardrail (Weissgerber) and its one-click fix
// ---------------------------------------------------------------------------------------------

test.describe('An analysis pointed at another table', () => {
  test('leaves the graph of the first table, which no longer draws its curve; Undo brings it back', async ({ page }) => {
    await openSample(page, 'showcase-multipanel', { plot: 'plot-ic50' });
    const curves = sceneSvg(page).locator('[data-role="fit-curve"]');
    await expect(curves).not.toHaveCount(0);

    // The fit of the dose-response table is told to read the other table of the project.
    await page.getByRole('button', { name: /^4PL Variable Slope Fit/ }).first().click();
    await page.getByLabel('Analysis source table').selectOption('tbl-nested-superplot');
    await expect(page.getByTestId('toast-stack')).toContainText('reads other data now, so it was taken off graph');
    await waitForDagSettled(page);

    // The dose-response graph keeps its points and loses the curve, which is no longer a fit of them.
    await page.getByRole('button', { name: /IC50 Dose-Response Curve/ }).first().click();
    await expect(sceneSvg(page).locator('[data-role="data-point"]').first()).toBeVisible();
    await expect(curves).toHaveCount(0);

    // One Undo step puts the source and the link back together.
    await page.getByTestId('undo-btn').click();
    await waitForDagSettled(page);
    await expect(curves).not.toHaveCount(0);
  });
});

test.describe('Small-n bar graph guardrail', () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test('a bar-only graph of small groups raises the guardrail; its fix goes back to points with mean ± SD', async ({
    page,
  }) => {
    await openSample(page, 'qpcr-quantstudio', { plot: 'plot-qpcr-il6' });

    const svg = sceneSvg(page);
    const guardrail = page.getByTestId('guardrail-small_n_bar_hides_points');
    await expect(svg.locator('[data-role="data-point"]').first()).toBeVisible();
    await expect(guardrail).toHaveCount(0);

    // Inspector ▸ Plot Style ▸ Bar Only.
    await page.getByTestId('rep-bar_only').click();
    await waitForDagSettled(page);
    await expect(page.getByTestId('rep-bar_only')).toHaveClass(/active/);
    expect(await svg.locator('[data-role="bar"]').count()).toBeGreaterThanOrEqual(3);
    await expect(svg.locator('[data-role="data-point"]')).toHaveCount(0);

    await expect(guardrail).toBeVisible();
    const fix = page.getByTestId('guardrail-fix-small_n_bar_hides_points');
    await expect(fix).toBeVisible();

    await fix.click();
    await waitForDagSettled(page);
    await expect(page.getByTestId('rep-points_mean_sd')).toHaveClass(/active/);
    await expect(page.getByTestId('errorbar-sd')).toHaveClass(/active/);
    await expect(guardrail).toHaveCount(0);
    expect(await svg.locator('[data-role="data-point"]').count()).toBeGreaterThanOrEqual(6);
    await expect(svg.locator('[data-role="bar"]')).toHaveCount(0);
  });
});

// ---------------------------------------------------------------------------------------------
// 3. Direct manipulation on the graph, and the inspector
// ---------------------------------------------------------------------------------------------

test.describe('Graph direct manipulation and inspector focus', () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test('dragging a significance bracket and the legend moves them live, and Undo puts them back', async ({ page }) => {
    // --- A bracket on the nested SuperPlot, with the live mm read-out while dragging ---
    await openSample(page, 'nested-superplot', { plot: 'plot-superplot' });
    const paper = page.getByTestId('paper-sheet');
    await expect(page.getByTestId('canvas-float-bar')).toBeVisible();
    const bracketHandle = paper.locator('[data-testid^="drag-bracket-"]').first();
    await expect(bracketHandle).toBeVisible();

    const bracketLine = sceneSvg(page).locator('[data-role="significance-bracket"] polyline').first();
    const beforeBracket = await bracketLine.getAttribute('points');
    expect(beforeBracket).toBeTruthy();

    const bBox = (await bracketHandle.boundingBox())!;
    await page.mouse.move(bBox.x + bBox.width / 2, bBox.y + bBox.height / 2);
    await page.mouse.down();
    await page.mouse.move(bBox.x + bBox.width / 2, bBox.y + bBox.height / 2 - 26, { steps: 10 });
    await expect(page.getByTestId('drag-coord-badge')).toBeVisible();
    await expect(page.getByTestId('drag-coord-badge')).toContainText('mm');
    await page.mouse.up();
    await waitForDagSettled(page);
    await expect(page.getByTestId('drag-coord-badge')).toHaveCount(0);
    await expect(bracketLine).not.toHaveAttribute('points', beforeBracket!);

    await page.getByTestId('undo-btn').click();
    await waitForDagSettled(page);
    await expect(bracketLine).toHaveAttribute('points', beforeBracket!);

    // --- The legend on the IC50 graph ---
    await openSample(page, 'dose-response-4pl', { plot: 'plot-ic50' });
    const legendHandle = paper.getByTestId('drag-legend');
    await expect(legendHandle).toBeVisible();
    const legend = sceneSvg(page).locator('[data-role="legend"]').first();
    const origX = Number(await legend.getAttribute('data-xmm'));
    const origY = Number(await legend.getAttribute('data-ymm'));
    expect(Number.isFinite(origX) && Number.isFinite(origY)).toBe(true);
    const origBox = (await legend.boundingBox())!;

    const lBox = (await legendHandle.boundingBox())!;
    await page.mouse.move(lBox.x + lBox.width / 2, lBox.y + lBox.height / 2);
    await page.mouse.down();
    await page.mouse.move(lBox.x + lBox.width / 2 - 75, lBox.y + lBox.height / 2 + 55, { steps: 10 });
    await expect(page.getByTestId('drag-coord-badge')).toBeVisible();
    await page.mouse.up();
    await waitForDagSettled(page);

    await expect
      .poll(async () =>
        Math.hypot(
          Number(await legend.getAttribute('data-xmm')) - origX,
          Number(await legend.getAttribute('data-ymm')) - origY,
        ),
      )
      .toBeGreaterThan(3);
    const movedBox = (await legend.boundingBox())!;
    expect(Math.hypot(movedBox.x - origBox.x, movedBox.y - origBox.y)).toBeGreaterThan(15);
    await page.getByTestId('inspector-tab-style').click();
    await expect(page.locator('[data-section-id="legend"] .sc-badge')).toHaveText('custom');

    await page.getByTestId('undo-btn').click();
    await waitForDagSettled(page);
    await expect.poll(async () => Number(await legend.getAttribute('data-xmm'))).toBeCloseTo(origX, 1);
    await expect.poll(async () => Number(await legend.getAttribute('data-ymm'))).toBeCloseTo(origY, 1);
  });

  test('inspector tabs, palettes, and double-click on a graph element opening its inspector section', async ({
    page,
  }) => {
    await openSample(page, 'dose-response-4pl', { plot: 'plot-ic50' });

    const svg = sceneSvg(page);
    const inspector = page.getByTestId('context-inspector');
    const styleTab = page.getByTestId('inspector-tab-style');
    const axesFitTab = page.getByTestId('inspector-tab-axes-fit');
    const exportTab = page.getByTestId('inspector-tab-export');

    // Three tabs; Style shows the palette swatch rows.
    await expect(styleTab).toHaveAttribute('aria-selected', 'true');
    await expect(axesFitTab).toBeVisible();
    await expect(exportTab).toBeVisible();
    expect(await page.locator('.sc-swatch-row').count()).toBeGreaterThanOrEqual(6);
    const fillsBefore = await svg.locator('[data-role="data-point"]').evaluateAll((els) =>
      [...new Set(els.map((el) => el.getAttribute('fill') ?? el.getAttribute('stroke')))].join(','),
    );
    await page.getByTestId('palette-nature_npg').click();
    await expect(page.getByTestId('palette-nature_npg')).toHaveClass(/active/);
    await expect
      .poll(() =>
        svg.locator('[data-role="data-point"]').evaluateAll((els) =>
          [...new Set(els.map((el) => el.getAttribute('fill') ?? el.getAttribute('stroke')))].join(','),
        ),
      )
      .not.toBe(fillsBefore);

    // Double-click the X axis title (its drag handle sits on it) from the Style tab → Axes & Fit, X Axis open.
    await expect(svg.locator('[data-role="axis-x-title"]')).toBeVisible();
    await page.getByTestId('drag-axis-x-title').dblclick();
    await expect(axesFitTab).toHaveAttribute('aria-selected', 'true');
    await expect(page.locator('[data-section-id="x_axis"] .sc-section-trigger')).toHaveAttribute('aria-expanded', 'true');
    await expect(inspector).toContainText('axis_x');

    // Y axis title → Y Axis open.
    await page.getByTestId('drag-axis-y-title').dblclick();
    await expect(axesFitTab).toHaveAttribute('aria-selected', 'true');
    await expect(page.locator('[data-section-id="y_axis"] .sc-section-trigger')).toHaveAttribute('aria-expanded', 'true');
    await expect(inspector).toContainText('axis_y');

    // Collapse Curve, go back to Style, then double-click the EC50 marker → Axes & Fit, Curve open.
    const curveTrigger = page.locator('[data-section-id="curve"] .sc-section-trigger');
    if ((await curveTrigger.getAttribute('aria-expanded')) === 'true') {
      await curveTrigger.click();
    }
    await expect(curveTrigger).toHaveAttribute('aria-expanded', 'false');
    await styleTab.click();
    await expect(styleTab).toHaveAttribute('aria-selected', 'true');

    await svg.locator('[data-role="ec50-node"]').first().dblclick({ force: true });
    await expect(axesFitTab).toHaveAttribute('aria-selected', 'true');
    await expect(curveTrigger).toHaveAttribute('aria-expanded', 'true');
    await expect(inspector).toContainText('curve');

    // A data point from Axes & Fit → Style, Plot Style open.
    await svg.locator('[data-role="data-point"]').first().dblclick({ force: true });
    await expect(styleTab).toHaveAttribute('aria-selected', 'true');
    await expect(page.locator('[data-section-id="representation"] .sc-section-trigger')).toHaveAttribute(
      'aria-expanded',
      'true',
    );
    await expect(inspector).toContainText('series');

    // A column graph offers its plot styles as picture tiles.
    await openSample(page, 'qpcr-quantstudio', { plot: 'plot-qpcr-il6' });
    expect(await page.locator('.sc-visual-tile').count()).toBeGreaterThanOrEqual(6);
  });
});

// ---------------------------------------------------------------------------------------------
// 4. Data and graph side by side
// ---------------------------------------------------------------------------------------------

test.describe('Data + graph side by side', () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test('editing a cell on the left redraws the graph on the right', async ({ page }) => {
    await openSample(page, 'dose-response-4pl', { plot: 'plot-ic50' });

    // Ribbon ▸ Side by side (also View ▸ Data + Graph Side by Side, Ctrl/⌘+\).
    const splitBtn = page.getByTestId('toolbar-split-btn');
    await expect(splitBtn).toBeVisible();
    await splitBtn.click();
    await expect(splitBtn).toHaveAttribute('aria-pressed', 'true');

    const splitShell = page.getByTestId('split-view-shell');
    const dataPane = page.getByTestId('split-pane-data');
    const plotPane = page.getByTestId('split-pane-plot');
    const resizer = page.getByTestId('split-resizer');
    await expect(splitShell).toBeVisible();
    await expect(dataPane).toBeVisible();
    await expect(plotPane).toBeVisible();
    await expect(resizer).toBeVisible();
    await expectCleanLayout(page, 'side by side at 1440x900');

    const titleBox = await plotPane.getByTestId('canvas-plot-title').boundingBox();
    const exportBox = await plotPane.getByTestId('canvas-export-trigger').boundingBox();
    expect(Math.abs(titleBox!.y - exportBox!.y)).toBeLessThan(4);

    // The compact data-table action bar: nothing clipped, nothing overlapping.
    const gridBarProblems = await dataPane.locator('.sc-grid-actions').evaluate((bar) => {
      const barRect = bar.getBoundingClientRect();
      const items = Array.from(bar.querySelectorAll('button, .sc-badge')).filter((el) => {
        const r = el.getBoundingClientRect();
        return r.width > 1 && r.height > 1 && getComputedStyle(el).visibility !== 'hidden';
      });
      const rects = items
        .map((el) => ({ label: (el.textContent ?? '').trim().slice(0, 24), r: el.getBoundingClientRect() }))
        .sort((a, b) => a.r.left - b.r.left);
      const problems: string[] = [];
      for (const item of rects) {
        if (item.r.right > barRect.right + 2) problems.push(`Clipped right: "${item.label}"`);
      }
      for (let i = 1; i < rects.length; i++) {
        const prev = rects[i - 1];
        const curr = rects[i];
        const sameRow = Math.min(prev.r.bottom, curr.r.bottom) - Math.max(prev.r.top, curr.r.top) > 4;
        if (sameRow && prev.r.right > curr.r.left + 1) problems.push(`Overlap: "${prev.label}" vs "${curr.label}"`);
      }
      return problems;
    });
    expect(gridBarProblems, 'Compact data-table action bar').toEqual([]);

    // Edit Row 5, Compound A Rep 1 (64.5 → 14.5) on the left; the curve on the right follows.
    const rightCurve = plotPane.locator('svg.sc-scene-svg [data-role="fit-curve"]').first();
    const initialCurvePts = await rightCurve.getAttribute('points');
    expect(initialCurvePts).toBeTruthy();
    await expect(plotPane.getByTestId('split-live-stat')).toBeVisible();

    const cell = gridCell(dataPane, 4, 1);
    await expect(cell).toHaveText('64.5');
    await editCell(page, cell, '14.5');
    await expect(splitShell).toBeVisible();
    await expect(rightCurve).not.toHaveAttribute('points', initialCurvePts!);

    // The divider resizes from the keyboard.
    const beforeRatio = Number(await resizer.getAttribute('aria-valuenow'));
    await resizer.focus();
    await page.keyboard.press('ArrowRight');
    await expect.poll(async () => Number(await resizer.getAttribute('aria-valuenow'))).toBeGreaterThan(beforeRatio);

    // At the smallest desktop window with the data pane at its widest, Fit and the result stay usable.
    await page.setViewportSize({ width: 1200, height: 760 });
    for (let i = 0; i < 5; i++) await resizer.press('Shift+ArrowRight');
    await expectCleanLayout(page, 'narrow side by side at 1200x760');
    const stage = plotPane.locator('.sc-canvas-stage');
    await expect.poll(() => stage.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    await expect(plotPane.getByTestId('canvas-zoom-fit')).toBeInViewport({ ratio: 1 });

    // With reduced motion, Ctrl+wheel zooms in one step; resizing the panes keeps a manual zoom.
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const zoom = plotPane.getByTestId('canvas-zoom-reset');
    await zoom.click();
    await stage.dispatchEvent('wheel', { ctrlKey: true, deltaY: -100 });
    await expect(zoom).toHaveText('127%');
    await resizer.press('Home');
    await expect.poll(() => stage.evaluate((el) => el.clientWidth)).toBeGreaterThan(350);
    await expect(zoom).toHaveText('127%');
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.emulateMedia({ reducedMotion: 'no-preference' });

    // Ctrl/⌘+\ turns side by side off.
    await page.keyboard.press('ControlOrMeta+\\');
    await expect(splitShell).toBeHidden();
    await expect(splitBtn).toHaveAttribute('aria-pressed', 'false');

    // View ▸ Data + Graph Side by Side turns it back on.
    await clickMenu(page, 'View', 'Data + Graph Side by Side');
    await expect(splitShell).toBeVisible();
    await expect(splitBtn).toHaveAttribute('aria-pressed', 'true');
    await clickMenu(page, 'View', 'Data + Graph Side by Side');
    await expect(splitShell).toBeHidden();

    // Auto-Analyze from the data table's action bar makes the graph.
    await openSample(page, 'qpcr-quantstudio');
    await page.getByTestId('nav-tables-tbl-qpcr-il6').click();
    const autoBtn = page.getByTestId('grid-auto-analyze-btn');
    await expect(autoBtn).toBeVisible();
    await autoBtn.click();
    await waitForDagSettled(page);
    await expect(page.getByTestId('plot-canvas')).toBeVisible();
    await expect(page.getByTestId('studio-toast')).toContainText(/Auto-Analyze|Applied/i);
  });
});

// ---------------------------------------------------------------------------------------------
// 5. Graph style copy/paste, clone family, linked sheets, subcolumn format, Prism exports
// ---------------------------------------------------------------------------------------------

test.describe('Style copy, clone family, linked sheets, subcolumn format and Prism exports', () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test('a panel links its data, results and graph; Go to and the inspector tabs mark where you are', async ({ page }) => {
    await openSample(page, 'showcase-multipanel');

    // Legal hygiene: no user-facing "Prism Magic".
    const bodyText = await page.evaluate(() => document.body.innerText);
    expect(bodyText.toLowerCase()).not.toContain('prism magic');

    // Navigator: Figure ▸ panel b holds its data table, results and graph. Picking its table puts
    // panel b in context, and the sheet tabs and ribbon ▸ Go to lead to the linked sheets.
    const panelA = page.getByTestId('tree-panel-panel-a').locator('xpath=..');
    const panelB = page.getByTestId('tree-panel-panel-b').locator('xpath=..');
    await page.getByTestId('tree-panel-b-tables-tbl-nested-superplot').click();
    await expect(page.getByTestId('data-grid')).toBeVisible();
    await expect(panelB).toHaveClass(/in-context/);
    await expect(panelA).not.toHaveClass(/in-context/);
    await expect(page.getByTestId('sheet-tab-data')).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByTestId('sheet-tab-data')).toContainText('Cell Migration Speed');
    await expect(page.getByTestId('workflow-step-data')).toHaveAttribute('aria-current', 'step');

    await page.getByTestId('sheet-tab-results').click();
    await expect(page.getByTestId('analysis-view')).toBeVisible();
    await expect(page.getByTestId('tree-panel-b-analyses-an-nested').locator('xpath=..')).toHaveClass(/active/);
    await expect(page.getByTestId('workflow-step-analyze')).toHaveAttribute('aria-current', 'step');
    await expect(page.getByTestId('workflow-step-data')).not.toHaveAttribute('aria-current', 'step');

    await page.getByTestId('workflow-step-plot').click();
    await expect(page.getByTestId('tree-panel-b-graphs-plot-superplot').locator('xpath=..')).toHaveClass(/active/);
    await expect(page.getByTestId('sheet-tab-graph')).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByTestId('workflow-step-plot')).toHaveAttribute('aria-current', 'step');
    // Panel b's graph is the SuperPlot: 3 donors' means in each of 3 groups.
    await expect(sceneSvg(page).locator('[data-role="bio-replicate-mean"]')).toHaveCount(9);

    await page.getByTestId('workflow-step-compose').click();
    await expect(page.getByTestId('workflow-step-compose')).toHaveAttribute('aria-current', 'step');
    await expect(page.getByTestId('sheet-tab-figure')).toHaveAttribute('aria-selected', 'true');

    // Inspector tabs: the active-tab indicator follows the selected tab.
    await page.getByTestId('workflow-step-plot').click();
    const inspectorTabs = page.getByTestId('inspector-tabs');
    await expect(inspectorTabs).toHaveAttribute('data-active-index', '0');
    await page.getByTestId('inspector-tab-axes-fit').click();
    await expect(inspectorTabs).toHaveAttribute('data-active-index', '1');
    await page.getByTestId('inspector-tab-export').click();
    await expect(inspectorTabs).toHaveAttribute('data-active-index', '2');
    await page.getByTestId('inspector-tab-style').click();
    await expect(inspectorTabs).toHaveAttribute('data-active-index', '0');
  });

  test('copies one graph style and pastes it to all graphs, and from the Edit menu', async ({ page }) => {
    await openSample(page, 'showcase-multipanel');
    const graphA = page.getByTestId('tree-panel-a-graphs-plot-ic50');
    const graphB = page.getByTestId('tree-panel-b-graphs-plot-superplot');
    const vivid = page.getByTestId('palette-nature_npg');
    const viridis = page.getByTestId('palette-viridis');

    await graphB.click();
    await expect(vivid).not.toHaveClass(/active/);

    // Graph a: Vivid palette, then Style Copy ▸ Copy Style.
    await graphA.click();
    await vivid.click();
    await expect(vivid).toHaveClass(/active/);
    await expect(page.getByTestId('ribbon-paste-style')).toBeDisabled();
    await expect(page.getByTestId('inspector-magic-bar')).toContainText(/Style Copy/i);
    await page.getByTestId('inspector-magic-copy').click();
    await expect(page.getByTestId('inspector-magic-apply')).toBeVisible();
    await expect(page.getByTestId('inspector-magic-apply-all')).toBeVisible();
    await expect(page.getByTestId('canvas-magic-style')).toHaveClass(/sc-magic-active/);
    await expect(page.getByTestId('ribbon-paste-style')).toBeEnabled();

    // Apply to all graphs: graph b now uses Vivid too.
    await page.getByTestId('inspector-magic-apply-all').click();
    await waitForDagSettled(page);
    await graphB.click();
    await expect(vivid).toHaveClass(/active/);

    // Change graph b, then Edit ▸ Paste Graph Style brings the copied style back.
    await viridis.click();
    await expect(viridis).toHaveClass(/active/);
    await expect(vivid).not.toHaveClass(/active/);
    await clickMenu(page, 'Edit', 'Paste Graph Style');
    await waitForDagSettled(page);
    await expect(vivid).toHaveClass(/active/);
    await expect(viridis).not.toHaveClass(/active/);
  });

  test('cloning a table family adds a table, its analysis and its graph; Undo removes them', async ({ page }) => {
    await openSample(page, 'dose-response-4pl');
    const tables = page.locator('[data-testid^="nav-tables-"]');
    const analyses = page.locator('[data-testid^="nav-analyses-"]');
    const graphs = page.locator('[data-testid^="nav-graphs-"]');
    await expect(tables).toHaveCount(1);
    await expect(analyses).toHaveCount(1);
    await expect(graphs).toHaveCount(1);

    // Navigator ▸ right-click the data table ▸ Clone family with data.
    const menu = await openNavigatorMenu(page, 'nav-tables-tbl-dose-response');
    await menu.getByTestId('nav-ctx-clone-family').click();
    await waitForDagSettled(page);
    await expect(tables).toHaveCount(2);
    await expect(analyses).toHaveCount(2);
    await expect(graphs).toHaveCount(2);

    await page.getByTestId('undo-btn').click();
    await waitForDagSettled(page);
    await expect(tables).toHaveCount(1);
    await expect(analyses).toHaveCount(1);
    await expect(graphs).toHaveCount(1);
  });

  test('switching the Y subcolumn format asks first, then relabels or makes a summary table', async ({ page }) => {
    await openSample(page, 'dose-response-4pl');
    await page.getByTestId('nav-tables-tbl-dose-response').click();
    const formatBtn = page.getByTestId('grid-subcol-format');
    const dialog = page.getByTestId('format-change-dialog');
    const subHeader = (i: number) => page.locator(`[data-testid^="grid-sub-header-col-drug-a"]`).nth(i);
    await expect(formatBtn).toContainText('Replicates');
    await expect(subHeader(0)).toHaveText('A:Y1');

    const chooseFormat = async (id: 'replicates' | 'mean_sd_n') => {
      await formatBtn.click();
      await expect(page.getByTestId('grid-subcol-format-menu')).toBeVisible();
      await page.getByTestId(`grid-subcol-opt-${id}`).click();
      await expect(dialog).toBeVisible();
    };

    // The dialog previews row 1 both ways; Cancel leaves the table as it was.
    await chooseFormat('mean_sd_n');
    const preview = page.getByTestId('format-change-preview');
    await expect(preview).toContainText('replicates 99.4, 101.2, 98.7');
    await expect(preview).toContainText('mean 99.4, SD 101.2, N 98.7');
    await expect(preview).toContainText('mean 99.77, SD 1.29, N 3');
    await page.getByTestId('format-change-cancel').click();
    await expect(dialog).toBeHidden();
    await expect(formatBtn).toContainText('Replicates');
    await expect(subHeader(0)).toHaveText('A:Y1');

    // Relabel: the same numbers now read as Mean, SD, N; and back to replicates.
    await chooseFormat('mean_sd_n');
    await page.getByTestId('format-change-relabel').click();
    await expect(dialog).toBeHidden();
    await waitForDagSettled(page);
    await expect(formatBtn).toContainText('Mean, SD, N');
    await expect(subHeader(0)).toHaveText('A:Mean');
    await expect(subHeader(1)).toHaveText('A:SD');
    await expect(subHeader(2)).toHaveText('A:N');
    await expect(gridCell(page, 4, 1)).toHaveText('64.5');

    await chooseFormat('replicates');
    await page.getByTestId('format-change-relabel').click();
    await waitForDagSettled(page);
    await expect(formatBtn).toContainText('Replicates');
    await expect(subHeader(0)).toHaveText('A:Y1');
    await expect(gridCell(page, 4, 1)).toHaveText('64.5');

    // New table: mean, SD and N are calculated per row into a new table; the original stays.
    const tables = page.locator('[data-testid^="nav-tables-"]');
    await expect(tables).toHaveCount(1);
    await chooseFormat('mean_sd_n');
    await page.getByTestId('format-change-derive').click();
    await waitForDagSettled(page);
    await expect(tables).toHaveCount(2);
    await expect(page.getByTestId('studio-toast')).toContainText('is unchanged');
    await expect(formatBtn).toContainText('Mean, SD, N');
    await expect(subHeader(0)).toHaveText('A:Mean');
    // Row 5, Compound A: replicates 64.5, 62.1, 66.8.
    expect(Number(await gridCell(page, 4, 1).innerText())).toBeCloseTo(64.4667, 3);
    expect(Number(await gridCell(page, 4, 2).innerText())).toBeCloseTo(2.3502, 3);
    await expect(gridCell(page, 4, 3)).toHaveText('3');

    await page.getByTestId('nav-tables-tbl-dose-response').click();
    await expect(formatBtn).toContainText('Replicates');
    await expect(gridCell(page, 4, 1)).toHaveText('64.5');
  });

  test('exports the data tables as Prism .pzfx and .prism files', async ({ page }) => {
    await openSample(page, 'dose-response-4pl');

    // File ▸ Export Data Tables ▸ Prism 5–9 (.pzfx)
    const [pzfx] = await Promise.all([
      page.waitForEvent('download'),
      clickMenu(page, 'File', 'Export Data Tables', 'Prism 5–9 (.pzfx)'),
    ]);
    expect(pzfx.suggestedFilename()).toMatch(/\.pzfx$/);
    const pzfxText = fs.readFileSync((await pzfx.path())!, 'utf8');
    expect(pzfxText).toContain('<GraphPadPrismFile');
    expect(pzfxText).toContain('Compound A (Potent)');

    // Ribbon ▸ Export ▾ ▸ Prism 10 (.prism): a zip archive.
    await page.getByTestId('toolbar-export-btn').click();
    const [prism] = await Promise.all([page.waitForEvent('download'), page.getByTestId('export-menu-prism').click()]);
    expect(prism.suggestedFilename()).toMatch(/\.prism$/);
    const prismBytes = fs.readFileSync((await prism.path())!);
    expect(Array.from(prismBytes.subarray(0, 4))).toEqual([0x50, 0x4b, 0x03, 0x04]);

    // Ribbon ▸ Export ▾ ▸ Prism 5–9 (.pzfx) gives the same file type.
    await page.getByTestId('toolbar-export-btn').click();
    const [pzfx2] = await Promise.all([page.waitForEvent('download'), page.getByTestId('export-menu-pzfx').click()]);
    expect(pzfx2.suggestedFilename()).toMatch(/\.pzfx$/);
    expect(fs.readFileSync((await pzfx2.path())!, 'utf8')).toContain('<GraphPadPrismFile');
  });
});
