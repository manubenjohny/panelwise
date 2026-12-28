/**
 * Sample projects and analysis results, checked through Panelwise's own interface:
 * the menu bar (File ▸ Open Example…, Insert, Analysis, Window), the navigator, the
 * Prism-like results sheets and the inspector.
 *
 * Ported from the SigCurve-era e2e/sigcurve.spec.ts groups 2, 15, 19 and 21.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test, expect, waitForDagSettled, openSample, clickMenu, sceneSvg, type Page } from './support';

test.use({ viewport: { width: 1440, height: 900 } });

// ---------------------------------------------------------------------------
// Helpers (local to this file)
// ---------------------------------------------------------------------------

/**
 * Switches to another sample project the way a person does: File ▸ Open Example…, pick the
 * example, Open. If the current project has unsaved changes, answers "Don't Save".
 */
async function switchSample(page: Page, sampleId: string) {
  await clickMenu(page, 'File', 'Open Example…');
  const welcome = page.getByTestId('welcome-dialog');
  const discard = page.getByTestId('save-changes-discard');
  await expect(welcome.or(discard)).toBeVisible();
  if (await discard.isVisible()) {
    await discard.click();
  }
  await expect(welcome).toBeVisible();
  const sample = welcome.getByTestId(`welcome-sample-${sampleId}`);
  await sample.click();
  await expect(sample).toHaveAttribute('aria-selected', 'true');
  await welcome.getByTestId('welcome-create').click();
  await expect(welcome).toBeHidden();
  await waitForDagSettled(page);
}

/** Opens a sheet from the navigator's Prism-style folders (Data Tables / Results / Graphs). */
async function openFromNavigator(
  page: Page,
  folder: 'Data Tables' | 'Results' | 'Graphs',
  sheetName: string,
) {
  const nav = page.getByTestId('navigator-sidebar');
  const toggle = nav.locator('.pn-folder-toggle', { hasText: folder });
  if ((await toggle.getAttribute('aria-expanded')) !== 'true') {
    await toggle.click();
  }
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  const prefix = folder === 'Data Tables' ? 'nav-tables-' : folder === 'Results' ? 'nav-analyses-' : 'nav-graphs-';
  await nav.locator(`[data-testid^="${prefix}"]`, { hasText: sheetName }).click();
}

/** Counts scene elements with a data-role, retrying until the expectation holds. */
function roleCount(page: Page, role: string) {
  return () => sceneSvg(page).locator(`[data-role="${role}"]`).count();
}

// ============================================================================
// 1. Switching between sample projects, with domain checks on each
// ============================================================================

test.describe('Sample projects: switching and domain checks', () => {
  test('4PL IC50, Nested SuperPlot, Kaplan–Meier, column/grouped points ± SD, REML and ROC samples', async ({
    page,
  }) => {
    test.slow();
    const svg = sceneSvg(page);
    const analysisView = page.getByTestId('analysis-view');

    // --- 4PL IC50 dose-response: fit curves, EC50 nodes, one ROUT-excluded point ---
    await openSample(page, 'dose-response-4pl');
    await expect(svg.locator('[data-role="fit-curve"]')).toHaveCount(2);
    await expect(svg.locator('[data-role="ec50-node"]')).toHaveCount(2);
    await expect(svg.locator('[data-role="excluded-point"]')).toHaveCount(1);
    await expect.poll(roleCount(page, 'data-point')).toBeGreaterThan(20);
    await expect(page.getByTestId('status-exclusions-pill')).toContainText('1 excluded');

    // Inspector ▸ Axes & Fit: the saved alias log_inhibitor_4pl resolves to its model.
    await page.getByTestId('inspector-tab-axes-fit').click();
    const curveSection = page.locator('[data-section-id="curve"]');
    await expect(curveSection).toContainText('log(inhibitor) vs. response — Variable slope (4PL)');

    // Results sheet of the fit (Results / Diagnostics & Assumptions / Settings tabs).
    await page.getByTestId('nav-analyses-an-4pl').click();
    await expect(analysisView).toBeVisible();
    await expect(analysisView.getByTestId('analysis-tab-results')).toHaveAttribute('aria-selected', 'true');
    await expect(analysisView.getByLabel('Nonlinear curve equation')).toHaveValue(
      'dose_response_4pl_log_inhibitor',
    );
    await expect(analysisView).toContainText('Profile-Likelihood 95% CI');
    await expect(analysisView).toContainText('Converged');
    await expect(analysisView).toContainText('LogIC50');
    await expect(analysisView).toContainText('1 excl.');
    await expect(analysisView).toContainText('Model Comparison');

    await analysisView.getByTestId('analysis-tab-diagnostics').click();
    await expect(analysisView.getByTestId('analysis-tab-diagnostics')).toHaveAttribute('aria-selected', 'true');
    // The key numbers at a glance (shown above the Diagnostics and Settings tabs).
    const kpiStrip = analysisView.getByTestId('analysis-kpi-strip');
    await expect(kpiStrip).toBeVisible();
    await expect(kpiStrip.locator('[data-testid^="analysis-kpi-"]')).toHaveCount(4);
    await expect(analysisView).toContainText(/ROUT|Runs|Outlier|Exclu/i);

    await analysisView.getByTestId('analysis-tab-settings').click();
    await expect(analysisView.getByTestId('analysis-tab-settings')).toHaveAttribute('aria-selected', 'true');
    await expect(analysisView).toContainText(/Confidence|Weighting|Constraints/i);
    await analysisView.getByTestId('analysis-tab-results').click();
    await expect(analysisView.getByTestId('analysis-tab-results')).toHaveAttribute('aria-selected', 'true');

    // Data table: non-destructive exclusion badge and the one struck-through cell.
    await page.getByTestId('nav-tables-tbl-dose-response').click();
    await expect(page.getByTestId('grid-exclusion-count')).toContainText('1 excluded');
    await expect(page.getByTestId('grid-exclusion-count')).toContainText('(non-destructive)');
    await expect(page.locator('.sc-grid-cell.excluded')).toHaveCount(1);

    // --- Nested SuperPlot (Lord et al., JCB 2020) ---
    await switchSample(page, 'nested-superplot');
    // 3 conditions × 3 biological donors = 9 bold replicate means.
    await expect(svg.locator('[data-role="bio-replicate-mean"]')).toHaveCount(9);
    await expect.poll(roleCount(page, 'technical-point')).toBeGreaterThanOrEqual(60);
    const firstDotOpacity = await svg.locator('[data-role="technical-point"]').first().getAttribute('fill-opacity');
    expect(Number(firstDotOpacity ?? '1')).toBeLessThan(1);
    await expect.poll(roleCount(page, 'significance-bracket')).toBeGreaterThanOrEqual(1);

    // The legend must not collide with significance brackets, nor X tick labels with each other.
    const superplotOverlap = await svg.evaluate((el) => {
      const legendEl = el.querySelector('[data-role="legend"]');
      const brackets = Array.from(el.querySelectorAll('[data-role="significance-bracket"]'));
      let legendHitsBracket = false;
      if (legendEl) {
        const lr = legendEl.getBoundingClientRect();
        for (const br of brackets) {
          const brRect = br.getBoundingClientRect();
          const overlapX = Math.min(lr.right, brRect.right) - Math.max(lr.left, brRect.left);
          const overlapY = Math.min(lr.bottom, brRect.bottom) - Math.max(lr.top, brRect.top);
          if (overlapX > 2 && overlapY > 2) legendHitsBracket = true;
        }
      }
      const tickTexts = Array.from(el.querySelectorAll('#layer-axes text')).filter(
        (t) =>
          !t.getAttribute('data-role') &&
          !t.getAttribute('transform') &&
          ['Vehicle', '1 µM Cpd X', '10 µM Cpd X'].includes((t.textContent ?? '').trim()),
      );
      const tickRects = tickTexts.map((t) => t.getBoundingClientRect()).sort((a, b) => a.left - b.left);
      let xTicksCollide = false;
      for (let i = 1; i < tickRects.length; i++) {
        if (tickRects[i - 1].right > tickRects[i].left - 1) xTicksCollide = true;
      }
      return { legendHitsBracket, xTicksCollide, tickCount: tickRects.length };
    });
    expect(superplotOverlap.tickCount).toBe(3);
    expect(superplotOverlap.legendHitsBracket).toBe(false);
    expect(superplotOverlap.xTicksCollide).toBe(false);

    // Nested ANOVA results sheet.
    await page.getByTestId('nav-analyses-an-nested').click();
    await expect(analysisView).toContainText('Hierarchical Nested Model');
    await expect(analysisView).toContainText('Intraclass correlation');
    await expect(analysisView).toContainText('Post-Hoc Multiple Comparisons');
    await analysisView.getByTestId('analysis-tab-diagnostics').click();
    await expect(analysisView.getByTestId('analysis-kpi-strip')).toContainText('Intraclass Correlation (ICC)');
    await expect(analysisView.getByTestId('analysis-kpi-strip')).toContainText('Biological-Level df');
    await expect(analysisView.getByTestId('analysis-kpi-nested-df')).toHaveAttribute(
      'title',
      /Never pseudoreplicated/,
    );

    // --- Kaplan–Meier survival: step curves, censoring ticks, number-at-risk table ---
    await switchSample(page, 'kaplan-meier-survival');
    await expect(svg.locator('[data-role="survival-curve"]')).toHaveCount(2);
    await expect.poll(roleCount(page, 'censor-tick')).toBeGreaterThanOrEqual(8);
    await expect(svg.locator('[data-role="risk-table-header"]')).toHaveCount(1);
    await expect(svg.locator('[data-role="risk-table-arm"]')).toHaveCount(2);
    await expect.poll(roleCount(page, 'risk-table-cell')).toBeGreaterThanOrEqual(6);
    await expect.poll(roleCount(page, 'survival-stat-callout')).toBeGreaterThanOrEqual(1);

    await page.getByTestId('nav-analyses-an-km').click();
    await expect(analysisView).toContainText('Kaplan-Meier + Log-Rank (Mantel-Cox)');
    await expect(analysisView.getByTestId('prism-survival-test-log_rank')).toContainText('Log-rank (Mantel-Cox) test');
    await expect(analysisView.getByTestId('prism-survival-hr')).toContainText('Mantel-Haenszel');
    await expect(analysisView.getByTestId('prism-survival-median')).toContainText('95% CI');
    await analysisView.getByTestId('analysis-tab-diagnostics').click();
    await expect(analysisView.getByTestId('analysis-kpi-strip')).toContainText('Mantel-Haenszel HR');

    // --- Column & grouped graphs default to individual points over mean ± SD ---
    await switchSample(page, 'qpcr-quantstudio');
    await page.getByTestId('inspector-tab-style').click();
    await expect(page.getByTestId('rep-points_mean_sd')).toHaveClass(/active/);
    await expect(page.getByTestId('canvas-rep-points_mean_sd')).toHaveClass(/active/);
    await expect(page.getByTestId('status-bar')).toContainText('Points + mean');
    await expect.poll(roleCount(page, 'data-point')).toBeGreaterThanOrEqual(6);
    await expect.poll(roleCount(page, 'summary-center')).toBeGreaterThanOrEqual(3);
    await expect(svg.locator('[data-role="bar"]')).toHaveCount(0);

    await switchSample(page, 'flowcyto-pzfx');
    await page.getByTestId('inspector-tab-style').click();
    await expect(page.getByTestId('rep-points_mean_sd')).toHaveClass(/active/);
    await expect.poll(roleCount(page, 'data-point')).toBeGreaterThan(20);
    await expect(svg.locator('[data-role="bar"]')).toHaveCount(0);

    // --- REML mixed-effects and ROC diagnostic ---
    await switchSample(page, 'two-way-rm-missing');
    await page.getByTestId('nav-analyses-an-reml').click();
    await expect(analysisView).toContainText('REML Mixed-Effects Model');
    await analysisView.getByTestId('analysis-tab-diagnostics').click();
    await expect(analysisView).toContainText('REML Variance Components');

    await switchSample(page, 'roc-diagnostic');
    await expect(svg.locator('[data-role="roc-curve"]')).toHaveCount(1);
    await expect(svg.locator('[data-role="roc-youden-cutoff"]')).toHaveCount(1);
  });
});

// ============================================================================
// 2. Kaplan–Meier number-at-risk table: arm labels clear of the t = 0 counts
// ============================================================================

test.describe('Kaplan–Meier risk-table label clearance', () => {
  test('risk-table arm labels never collide with the t=0 counts on a standard and a narrow (57 mm) panel', async ({
    page,
  }) => {
    await openSample(page, 'kaplan-meier-survival');
    const svg = sceneSvg(page);
    await expect(svg.locator('[data-role="risk-table-arm"]')).toHaveCount(2);

    const measureClearance = async () =>
      svg.evaluate((el) => {
        const svgRect = el.getBoundingClientRect();
        const header = el.querySelector('[data-role="risk-table-header"]');
        const arms = Array.from(el.querySelectorAll('[data-role="risk-table-arm"]'));
        const t0Cells = Array.from(el.querySelectorAll('[data-role="risk-table-cell"][data-time="0"]'));
        const minT0Left = Math.min(...t0Cells.map((c) => c.getBoundingClientRect().left));
        const headerRect = header ? header.getBoundingClientRect() : null;
        const armMetrics = arms.map((a) => {
          const r = a.getBoundingClientRect();
          return {
            text: (a.textContent ?? '').trim(),
            gapPx: minT0Left - r.right,
            clippedLeft: r.left < svgRect.left - 1,
          };
        });
        return {
          armCount: arms.length,
          t0Count: t0Cells.length,
          headerGapPx: headerRect ? minT0Left - headerRect.right : 0,
          armMetrics,
        };
      });

    const std = await measureClearance();
    expect(std.armCount).toBe(2);
    expect(std.t0Count).toBe(2);
    expect(std.headerGapPx).toBeGreaterThan(8);
    for (const m of std.armMetrics) {
      expect(m.clippedLeft, `Arm label "${m.text}" clipped left on the default width`).toBe(false);
      expect(m.gapPx, `Arm label "${m.text}" crowds the t=0 risk count`).toBeGreaterThan(8);
    }

    // Narrow the graph to 57 × 54 mm in Inspector ▸ Export ▸ Dimensions & Export.
    await page.getByTestId('inspector-tab-export').click();
    await page.getByLabel('Plot width mm').fill('57');
    await page.getByLabel('Plot height mm').fill('54');
    await waitForDagSettled(page);
    await expect(page.getByTestId('status-bar')).toContainText('57 × 54 mm');
    await expect(page.getByTestId('canvas-size-badge')).toHaveText('57 × 54 mm');

    const narrow = await measureClearance();
    expect(narrow.armCount).toBe(2);
    expect(narrow.t0Count).toBe(2);
    expect(narrow.headerGapPx).toBeGreaterThan(4);
    for (const m of narrow.armMetrics) {
      expect(m.clippedLeft, `Arm label "${m.text}" clipped left on the narrow 57 mm panel`).toBe(false);
      expect(m.gapPx, `Arm label "${m.text}" overlaps the t=0 count on the narrow 57 mm panel`).toBeGreaterThan(4);
    }
  });
});

// ============================================================================
// 3. Unknowns interpolation, compare fits, and tidy R/pandas CSV auto-pivot
// ============================================================================

test.describe('Pharmacology analysis tools & tidy CSV auto-pivot', () => {
  test('interpolates unknowns, compares fits (F-test/AICc) and auto-pivots a tidy R/pandas CSV into a SuperPlot', async ({
    page,
  }) => {
    test.slow();
    await openSample(page, 'dose-response-4pl');
    const analysisView = page.getByTestId('analysis-view');

    // 1. Unknowns interpolation & compare curves on the 4PL dose-response fit.
    await page.getByTestId('nav-analyses-an-4pl').click();
    await expect(analysisView).toBeVisible();
    await analysisView.getByTestId('analysis-interpolate-toggle').click();
    const interpInput = analysisView.getByTestId('analysis-interp-input');
    await expect(interpInput).toBeVisible();
    await interpInput.fill('50, 75, 25');
    const interpTable = analysisView.getByTestId('analysis-interp-table');
    await expect(interpTable).toBeVisible();
    await expect(interpTable.locator('tbody tr')).toHaveCount(3);
    await expect(interpTable).toContainText(/nM|µM|pM|In range/i);

    const compareCard = analysisView.getByTestId('analysis-compare-fits-card');
    await expect(compareCard).toBeVisible();
    await compareCard.getByTestId('analysis-compare-fits-btn').click();
    await waitForDagSettled(page);
    const verdict = compareCard.getByTestId('analysis-compare-verdict');
    await expect(verdict).toBeVisible();
    await expect(verdict).toContainText(/F\s*=|AICc|p\s*[=<]/i);

    // 2. 5PL ELISA standard curve: interpolate unknowns from its results sheet.
    await switchSample(page, 'pharma-elisa-5pl');
    await clickMenu(page, 'Window', 'Go to Results');
    await expect(analysisView).toBeVisible();
    await analysisView.getByTestId('analysis-interpolate-toggle').click();
    await expect(analysisView.getByTestId('analysis-interp-table')).toBeVisible();

    // 3. File ▸ Import Data…: tidy R/pandas CSV auto-pivots into a live nested SuperPlot.
    await clickMenu(page, 'File', 'Import Data…');
    const importModal = page.getByTestId('import-wizard-modal');
    await expect(importModal).toBeVisible();
    await importModal.getByTestId('sample-tidy-csv').click();
    await expect(importModal.getByTestId('tidy-csv-mapper')).toBeVisible();
    await expect(importModal.getByTestId('tidy-target-kind')).toHaveValue('nested');
    await expect(importModal.getByTestId('tidy-pivot-preview')).toBeVisible();
    await importModal.getByTestId('import-commit-btn').click();
    await expect(importModal).toBeHidden();
    await waitForDagSettled(page);
    await expect.poll(roleCount(page, 'bio-replicate-mean')).toBeGreaterThanOrEqual(4);
  });
});

// ============================================================================
// 4. Full IC50 workflow, end to end
// ============================================================================

test.describe('Pharma dose-response / IC50 end-to-end workflow', () => {
  test('blank XY table → paste → rename → units → 4PL → constraints / F-test / interpolation persist → side by side → CVD-clean SVG → R & Python export', async ({
    page,
  }) => {
    test.slow();
    await page.goto('/');
    await waitForDagSettled(page);

    // 1. Insert ▸ New Data Table: XY with 3 replicates and genuinely blank cells.
    await clickMenu(page, 'Insert', 'New Data Table (not in a figure)…');
    const newTableModal = page.getByTestId('new-table-modal');
    await expect(newTableModal).toBeVisible();
    await newTableModal.getByTestId('table-archetype-xy').click();
    await expect(newTableModal.getByTestId('new-table-subcol-format')).toHaveValue('replicates');
    await expect(newTableModal.getByTestId('new-table-replicates-select')).toHaveValue('3');
    await expect(newTableModal.getByTestId('new-table-prefill-checkbox')).not.toBeChecked();
    await newTableModal.getByTestId('new-table-create-btn').click();
    await expect(newTableModal).toBeHidden();
    await waitForDagSettled(page);

    const grid = page.getByTestId('data-grid');
    await expect(grid).toBeVisible();

    // No pre-filled numbers in the new blank XY table.
    const nonEmptyCount = await grid
      .locator('tbody td.sc-grid-cell')
      .evaluateAll((cells) => cells.filter((td) => (td.textContent ?? '').trim().length > 0).length);
    expect(nonEmptyCount, 'New blank XY table must have 0 pre-filled cells').toBe(0);

    // 2. Paste log10 concentrations (-10 to -5) and 3 replicate Y responses for 2 compounds.
    //    Compound X: true LogIC50 ≈ -7.5 (31.6 nM); Compound Y: true LogIC50 ≈ -6.2 (631 nM).
    const tsvPayload = [
      '-10\t99.1\t98.4\t100.3\t99.5\t98.8\t100.1',
      '-9\t97.2\t96.5\t98.1\t98.9\t99.2\t97.8',
      '-8\t78.4\t76.1\t80.2\t97.5\t96.4\t98.0',
      '-7.5\t51.2\t49.8\t52.6\t93.1\t94.2\t92.4',
      '-7\t25.1\t23.8\t26.4\t84.5\t83.2\t85.9',
      '-6.5\t10.4\t9.8\t11.2\t66.8\t65.2\t68.1',
      '-6\t5.1\t4.8\t5.5\t38.4\t37.1\t39.9',
      '-5\t3.2\t2.9\t3.5\t8.4\t7.9\t9.1',
    ].join('\n');

    const firstCell = grid.locator('tbody tr').nth(0).locator('td.sc-grid-cell').nth(0);
    await firstCell.click();
    await grid.evaluate((el, text) => {
      const dt = new DataTransfer();
      dt.setData('text/plain', text);
      el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
    }, tsvPayload);
    await waitForDagSettled(page);

    await expect(grid.locator('tbody tr').nth(0).locator('td.sc-grid-cell').nth(0)).toHaveText('-10');
    await expect(grid.locator('tbody tr').nth(7).locator('td.sc-grid-cell').nth(0)).toHaveText('-5');
    await expect(grid.locator('tbody tr').nth(7).locator('td.sc-grid-cell').nth(6)).toHaveText('9.1');

    // 3. Double-click to rename the Y data-set headers (index 0 is the X column).
    const groupHeaders = grid.locator('[data-testid^="grid-group-header-"]');
    await expect.poll(() => groupHeaders.count()).toBeGreaterThanOrEqual(3);
    const headerEditor = grid.getByTestId('grid-header-editor');
    await groupHeaders.nth(1).dblclick();
    await expect(headerEditor).toBeVisible();
    await headerEditor.fill('Compound X');
    await headerEditor.press('Enter');
    await waitForDagSettled(page);
    await expect(groupHeaders.nth(1)).toContainText('Compound X');

    await groupHeaders.nth(2).dblclick();
    await expect(headerEditor).toBeVisible();
    await headerEditor.fill('Compound Y');
    await headerEditor.press('Enter');
    await waitForDagSettled(page);
    await expect(groupHeaders.nth(2)).toContainText('Compound Y');

    // 4. X units = M in the table inspector.
    const xUnitsInput = page.getByTestId('table-meta-x-units');
    await expect(xUnitsInput).toBeVisible();
    await xUnitsInput.fill('M');
    await xUnitsInput.blur();
    await waitForDagSettled(page);
    await expect(xUnitsInput).toHaveValue('M');

    // 5. Analyze ▸ Nonlinear regression ▸ log(inhibitor) vs. response — Variable slope (4PL).
    await grid.getByTestId('grid-analyze-btn').click();
    const analyzeDialog = page.getByTestId('analyze-dialog');
    await expect(analyzeDialog).toBeVisible();
    await analyzeDialog.getByTestId('ad-entry-nlreg').click();
    await analyzeDialog.getByTestId('analyze-run-btn').click();
    await expect(analyzeDialog).toBeHidden();
    const fitDialog = page.getByTestId('nonlinear-fit-dialog');
    await expect(fitDialog).toBeVisible();
    await fitDialog.getByTestId('nlf-model-log_inhibitor_4pl').click();
    await expect(fitDialog.getByTestId('nlf-model-detail')).toContainText('LogIC50');
    await fitDialog.getByTestId('nlf-run').click();
    await expect(fitDialog).toBeHidden();
    await waitForDagSettled(page);

    // 6. LogIC50, antilog IC50 in nM with a non-zero-width profile-likelihood 95% CI, Span, R² > 0.98.
    const analysisView = page.getByTestId('analysis-view');
    await expect(analysisView).toBeVisible();
    await expect(analysisView).toContainText('Compound X');
    await expect(analysisView).toContainText('Compound Y');
    await expect(analysisView).toContainText('Profile-Likelihood 95% CI');
    await expect(analysisView).toContainText('LogIC50');

    const derivedIc50Row = analysisView.getByTestId('derived-row-ic50').first();
    await expect(derivedIc50Row).toBeVisible();
    const ic50Cells = await derivedIc50Row.locator('td').allInnerTexts();
    // Estimate in nM (~31.6 nM for LogIC50 ≈ -7.5) with distinct lower and upper CI bounds.
    expect(ic50Cells[1]).toMatch(/nM/);
    expect(ic50Cells[3]).toMatch(/nM/);
    expect(ic50Cells[4]).toMatch(/nM/);
    expect(ic50Cells[3]).not.toBe(ic50Cells[4]);
    await expect(analysisView.getByTestId('derived-row-span').first()).toBeVisible();

    await analysisView.getByTestId('analysis-tab-diagnostics').click();
    const fitKpiText = await analysisView.getByTestId('analysis-kpi-nlreg-fit').innerText();
    const r2Match = fitKpiText.match(/0\.\d{3,}/);
    expect(r2Match, `Expected R² > 0.98 in the goodness-of-fit summary, got: ${fitKpiText}`).not.toBeNull();
    expect(Number(r2Match![0])).toBeGreaterThan(0.98);

    // 7. Parameter constraints on the Settings tab; F-test and interpolation persist across sheets.
    await analysisView.getByTestId('analysis-tab-settings').click();
    await expect(analysisView).toContainText('Parameter Constraints');
    await expect(analysisView).toContainText('Bottom');
    await expect(analysisView).toContainText('Top');
    await expect(analysisView).toContainText('LogIC50');
    await expect(analysisView).toContainText('HillSlope');

    await analysisView.getByTestId('analysis-tab-results').click();
    await analysisView.getByTestId('analysis-compare-fits-btn').click();
    await waitForDagSettled(page);
    await expect(analysisView.getByTestId('analysis-compare-verdict')).toBeVisible();
    await expect(analysisView.getByTestId('analysis-compare-verdict')).toContainText(/Curves differ significantly/i);

    await analysisView.getByTestId('analysis-interpolate-toggle').click();
    const interpInput = analysisView.getByTestId('analysis-interp-input');
    await expect(interpInput).toBeVisible();
    await interpInput.fill('50');
    await waitForDagSettled(page);
    const interpTable = analysisView.getByTestId('analysis-interp-table');
    await expect(interpTable).toContainText(/[−-]7\.4\d/);
    await expect(interpTable).toContainText('nM');
    await expect(interpTable).toContainText('In range');

    // Go to the data table and back to this results sheet through the navigator: the curve
    // comparison and the interpolated unknowns are saved with the analysis.
    await openFromNavigator(page, 'Data Tables', 'XY Table');
    await expect(page.getByTestId('data-grid')).toBeVisible();
    await expect(analysisView).toBeHidden();
    await openFromNavigator(page, 'Results', 'Nonlinear fit: log(inhibitor) vs. response');
    await waitForDagSettled(page);
    await expect(analysisView).toContainText('Compound X');
    await expect(analysisView.getByTestId('analysis-compare-verdict')).toBeVisible();
    await expect(analysisView.getByTestId('analysis-interp-table')).toBeVisible();
    await expect(analysisView.getByTestId('analysis-interp-input')).toHaveValue('50');

    // 8. Show in figure → graph with both fits; side-by-side view; spike a cell, then exclude it
    //    non-destructively with Ctrl/⌘+E: the curve and the live statistic update.
    await analysisView.getByTestId('analysis-plot-results').click();
    await waitForDagSettled(page);
    const fitCurves = sceneSvg(page).locator('[data-role="fit-curve"]');
    await expect(fitCurves).toHaveCount(2);

    // Real (non-CVD) stroke of the second fit curve (Okabe-Ito index 0 is black, index 1 is chromatic).
    const realStroke = await fitCurves.nth(1).getAttribute('stroke');
    expect(realStroke).toBeTruthy();

    await page.getByTestId('toolbar-split-btn').click();
    await expect(page.getByTestId('split-view-shell')).toBeVisible();
    const splitGrid = page.getByTestId('split-pane-data').getByTestId('data-grid');
    await expect(splitGrid).toBeVisible();
    const liveStat = page.getByTestId('split-live-stat');
    await expect(liveStat).toBeVisible();

    // Spike row 5 (X = -7), Compound X replicate 1, to 195.
    const outlierCell = splitGrid.locator('tbody tr').nth(4).locator('td.sc-grid-cell').nth(1);
    await expect(outlierCell).toHaveText('25.1');
    const curveBeforeSpike = await fitCurves.first().getAttribute('points');
    const statBeforeSpike = (await liveStat.innerText()).trim();
    await outlierCell.dblclick();
    const cellEditor = outlierCell.locator('input.sc-grid-cell-editor');
    await cellEditor.fill('195');
    await cellEditor.press('Enter');
    await waitForDagSettled(page);
    await expect(outlierCell).toHaveText('195');
    await expect.poll(() => fitCurves.first().getAttribute('points')).not.toBe(curveBeforeSpike);
    await expect.poll(async () => (await liveStat.innerText()).trim()).not.toBe(statBeforeSpike);

    const spikedCurvePts = await fitCurves.first().getAttribute('points');
    const spikedStat = (await liveStat.innerText()).trim();

    await outlierCell.click();
    await page.keyboard.press('ControlOrMeta+e');
    await waitForDagSettled(page);

    await expect(outlierCell).toHaveClass(/excluded/);
    await expect(outlierCell).toHaveText('195'); // raw value kept
    // The axis covers the values in use again, so the excluded spike lies far above the frame:
    // a point with no place inside the frame is not drawn.
    await expect(sceneSvg(page).locator('[data-role="excluded-point"]')).toHaveCount(0);
    await expect.poll(() => fitCurves.first().getAttribute('points')).not.toBe(spikedCurvePts);
    await expect.poll(async () => (await liveStat.innerText()).trim()).not.toBe(spikedStat);

    await page.getByTestId('toolbar-split-btn').click();
    await expect(page.getByTestId('split-view-shell')).toBeHidden();

    // 9. CVD preview on → the exported SVG still carries the REAL colours.
    await page.getByTestId('inspector-tab-style').click();
    const cvdAccordionBtn = page.getByRole('button', { name: /More Palettes & CVD/i });
    if ((await cvdAccordionBtn.getAttribute('aria-expanded')) !== 'true') {
      await cvdAccordionBtn.click();
    }
    await page.getByTestId('inspector-cvd-select').selectOption('deuteranopia');
    await waitForDagSettled(page);
    await expect.poll(() => fitCurves.nth(1).getAttribute('stroke')).not.toBe(realStroke);
    const cvdStroke = await fitCurves.nth(1).getAttribute('stroke');
    expect(cvdStroke).toBeTruthy();

    const [svgDownload] = await Promise.all([
      page.waitForEvent('download'),
      clickMenu(page, 'File', 'Export Graph', 'SVG (editable vector)'),
    ]);
    expect(svgDownload.suggestedFilename()).toMatch(/\.svg$/i);
    const exportedSvg = fs.readFileSync((await svgDownload.path())!, 'utf8');
    expect(exportedSvg).toContain('<svg');
    expect(exportedSvg.trimEnd().endsWith('</svg>')).toBe(true);
    expect(exportedSvg).toContain(realStroke!);
    expect(exportedSvg).not.toContain(cvdStroke!);

    await page.getByTestId('inspector-cvd-select').selectOption('none');
    await waitForDagSettled(page);
    await expect.poll(() => fitCurves.nth(1).getAttribute('stroke')).toBe(realStroke);

    // 10. Analysis ▸ Export R / Python Code…: both scripts are produced for this data.
    await clickMenu(page, 'Analysis', 'Export R / Python Code…');
    const codeModal = page.getByTestId('code-eject-modal');
    await expect(codeModal).toBeVisible();

    await codeModal.getByTestId('eject-tab-r').click();
    const codePreview = codeModal.getByTestId('eject-code-preview');
    await expect(codePreview).toContainText('Compound X');
    const rCode = await codePreview.innerText();
    expect(rCode).toContain('Compound Y');

    await codeModal.getByTestId('eject-tab-python').click();
    await expect(codePreview).toContainText('import numpy');
    const pyCode = await codePreview.innerText();
    expect(pyCode).toContain('Compound X');
    expect(pyCode).toContain('Compound Y');
    expect(pyCode).not.toBe(rCode);

    // Run the scripts only where the old suite did: a project .venv Python, and Rscript on PATH.
    const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'panelwise-e2e-pharma-'));
    try {
      const pyBin = path.resolve(process.cwd(), '.venv/bin/python');
      if (fs.existsSync(pyBin)) {
        const pyFile = path.join(workDir, 'pharma_4pl.py');
        fs.writeFileSync(pyFile, pyCode, 'utf8');
        execFileSync(pyBin, [pyFile], { cwd: workDir, stdio: 'pipe', timeout: 30_000 });
      }
      let rBin: string | null = null;
      try {
        rBin =
          execFileSync('which', ['Rscript'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim() ||
          null;
      } catch {
        rBin = null;
      }
      if (rBin) {
        const rFile = path.join(workDir, 'pharma_4pl.R');
        fs.writeFileSync(rFile, rCode, 'utf8');
        execFileSync(rBin, ['--vanilla', rFile], { cwd: workDir, stdio: 'pipe', timeout: 30_000 });
      }
    } finally {
      fs.rmSync(workDir, { recursive: true, force: true });
    }
    await page.keyboard.press('Escape');
    await expect(codeModal).toBeHidden();
  });
});
