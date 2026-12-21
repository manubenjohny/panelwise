import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { createEmptyWorkspace } from '@sigcurve/stat-core';
import { createDefaultExcelRecipe, type XlsxWorkbook } from '@sigcurve/stat-data';
import { ExcelImportDialog } from '../src/components/ExcelImportDialog';
import { StudioProvider } from '../src/store/workspaceStore';

function render(workbook: XlsxWorkbook): string {
  return renderToStaticMarkup(
    <StudioProvider initialWorkspace={createEmptyWorkspace({ now: '2026-01-01T00:00:00.000Z' })}>
      <ExcelImportDialog session={{ fileName: 'plate.xlsx', workbook }} />
    </StudioProvider>,
  );
}

const importButton = (html: string) => html.match(/<button[^>]*data-testid="xi-import-btn"[^>]*>/)?.[0] ?? '';

describe('Import Excel dialog', () => {
  it('shows what goes into each table: columns picked and values kept', () => {
    const html = render({ sheets: [{ name: 'Plate 1', rows: [['Dose', 'Rep 1', 'Rep 2'], [1, 10, 12], [2, 20, null]] }] });
    expect(html).toContain('Will create 1 table from 1 of 1 sheet');
    expect(html).toContain('3 columns picked, 5 values');
    expect(importButton(html)).not.toContain('disabled');
  });

  it('blocks the import and says why when no sheet holds numbers', () => {
    const html = render({ sheets: [{ name: 'Samples', rows: [['Sample', 'Condition', 'Note'], ['A', 'low'], ['B', 'high']] }] });
    expect(html).toContain('Nothing to import: no numeric columns found');
    expect(importButton(html)).toContain('disabled');
    expect(importButton(html)).toContain('title="Nothing to import: no numeric columns found"');
  });

  it('counts X–Y pairs for XY tables and flags values with no X', () => {
    const last = { ...createDefaultExcelRecipe(''), tableKind: 'xy' as const };
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => (key === 'sigcurve:excel-recipe-last:v1' ? JSON.stringify(last) : null),
      setItem: () => {},
    });
    try {
      const html = render({ sheets: [{ name: 'Curve', rows: [['Dose', 'Signal'], [1, 5], ['n.d.', 6], [3, 7]] }] });
      expect(html).toContain('2 columns picked, 3 values');
      expect(html).toContain('<span class="xi-warn">, 2 X–Y pairs</span>');
      expect(html).toContain('1 of 3 Y values has no X value');
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
