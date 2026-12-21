import { describe, expect, it } from 'vitest';
import { SigCurveWorkspaceSchema, createEmptyWorkspace, type DataTable, type XYTable } from '@sigcurve/stat-core/schema';
import {
  buildTitleMatcher,
  createDefaultExcelRecipe,
  extractSheetWithRecipe,
  parseExcelRecipeJson,
  parsePositionList,
  readXlsxWorkbook,
  runExcelImportRecipe,
  safeReadProjectBytes,
  serializeExcelRecipe,
  serializeTableToTidyCsv,
  serializeWorkspace,
  writeXlsxWorkbook,
  type ExcelFieldRule,
  type ExcelImportRecipe,
  type XlsxCellValue,
  type XlsxWorkbook,
} from '../src/index.js';

const doseSheet = (name: string, scale: number) => ({
  name,
  rows: [
    [`${name} — kinase assay, 2 May`],
    [],
    ['Well', 'Dose (nM)', 'Rep 1', 'Rep 2', 'Rep 3', 'Comment'],
    [null, 'nM', '% ctrl', '% ctrl', '% ctrl', null],
    ['A1', 1, 98 * scale, 97 * scale, 99 * scale, 'ok'],
    ['A2', 10, 80 * scale, 'n.d.', 82 * scale, null],
    ['A3', 100, 40 * scale, 42 * scale, 41 * scale, 'edge'],
    [],
    ['Mean', null, 72, 70, 74, null],
  ],
});

const workbook: XlsxWorkbook = {
  sheets: [doseSheet('Exp1', 1), doseSheet('Exp2', 1.1), { name: 'Notes', rows: [['Free text only'], ['nothing numeric']] }],
};

function recipe(patch: Partial<ExcelImportRecipe>): ExcelImportRecipe {
  return { ...createDefaultExcelRecipe('test'), ...patch };
}

describe('Excel import recipes', () => {
  it('matches titles with wildcards, alternatives and regex', () => {
    expect(buildTitleMatcher('Rep*', 'is')!('rep 2')).toBe(true);
    expect(buildTitleMatcher('Dose | Conc*', 'is')!('Concentration')).toBe(true);
    expect(buildTitleMatcher('Dose', 'is')!('Dose (nM)')).toBe(false);
    expect(buildTitleMatcher('dose', 'contains')!('Dose (nM)')).toBe(true);
    expect(buildTitleMatcher('^rep\\s*\\d$', 'regex')!('Rep 3')).toBe(true);
    expect(buildTitleMatcher('(', 'regex')).toBeNull();
  });

  it('parses column letters, ranges and row numbers', () => {
    expect(parsePositionList('B, D:F', 'columns').indices).toEqual([1, 3, 4, 5]);
    expect(parsePositionList('3:5', 'rows').indices).toEqual([2, 3, 4]);
    expect(parsePositionList('B', 'rows').invalid).toEqual(['B']);
  });

  it('finds the header under a title line, skips the units row and stops at the blank row', () => {
    const ex = extractSheetWithRecipe(
      workbook.sheets[0],
      recipe({
        fields: [
          { id: 'x', role: 'x', findBy: 'title', text: 'Dose*', match: 'is' },
          { id: 'y', role: 'y', findBy: 'title', text: 'Rep*', match: 'is', rename: 'Response' },
        ],
      }),
    );
    expect(ex.ok).toBe(true);
    expect(ex.headerIndex).toBe(2);
    expect(ex.skippedLines).toBe(1);
    expect([ex.dataStart, ex.dataEnd]).toEqual([4, 7]);
    expect(ex.fields.map((f) => [f.ref, f.role, f.name])).toEqual([
      ['B', 'x', 'Dose (nM)'],
      ['C', 'y', 'Response'],
      ['D', 'y', 'Response'],
      ['E', 'y', 'Response'],
    ]);
    expect(ex.warnings.join(' ')).toContain('1 text cell in "Response" read as blank');
  });

  it('runs every sheet into one XY table per sheet with replicate subcolumns', () => {
    const result = runExcelImportRecipe(
      workbook,
      recipe({
        fields: [
          { id: 'x', role: 'x', findBy: 'title', text: 'Dose*', match: 'is' },
          { id: 'y', role: 'y', findBy: 'title', text: 'Rep*', match: 'is', rename: 'Response' },
          { id: 'l', role: 'label', findBy: 'title', text: 'Well', match: 'is' },
        ],
      }),
      { idPrefix: 'imp', sourceFile: 'assay.xlsx' },
    );
    expect(result.sheets.map((s) => s.ok)).toEqual([true, true, false]);
    expect(result.tables).toHaveLength(2);
    const t = result.tables[0];
    expect(t.kind).toBe('xy');
    if (t.kind !== 'xy') return;
    expect(t.name).toBe('Exp1');
    expect(t.sourceFile).toBe('assay.xlsx');
    expect(t.xValues).toEqual([1, 10, 100]);
    expect(t.subcolumnCount).toBe(3);
    expect(t.series).toHaveLength(1);
    expect(t.series[0].subcolumns[1]).toEqual([97, null, 42]);
    expect(t.rowTitles).toEqual(['A1', 'A2', 'A3']);
    expect(t.notes).toContain('assay.xlsx');

    const ws = createEmptyWorkspace({ id: 'ws', name: 'check', now: '2026-01-01T00:00:00.000Z' });
    ws.tables = result.tables;
    expect(SigCurveWorkspaceSchema.safeParse(ws).success).toBe(true);
  });

  it('filters sheets by name and picks columns by position', () => {
    const result = runExcelImportRecipe(
      workbook,
      recipe({
        sheets: { include: 'matching', pattern: 'exp2' },
        tableKind: 'column',
        fields: [{ id: 'y', role: 'y', findBy: 'position', text: 'C:D', match: 'is' }],
      }),
      { idPrefix: 'imp' },
    );
    expect(result.sheets.map((s) => s.included)).toEqual([false, true, false]);
    expect(result.tables).toHaveLength(1);
    const t = result.tables[0];
    expect(t.kind).toBe('column');
    if (t.kind !== 'column') return;
    expect(t.columns.map((c) => c.name)).toEqual(['Rep 1', 'Rep 2']);
    expect(t.columns[0].values[0]).toBeCloseTo(107.8);
  });

  it('reads row-oriented sheets where titles run down a column', () => {
    const wb: XlsxWorkbook = {
      sheets: [
        {
          name: 'Kinetics',
          rows: [
            ['Time (h)', 0, 2, 4, 8],
            ['Control', 1, 1.1, 1.3, 1.2],
            ['Treated', 1, 2, 4, 7],
            ['Notes', 'fine', null, null, null],
          ],
        },
      ],
    };
    const result = runExcelImportRecipe(
      wb,
      recipe({
        layout: 'rows',
        fields: [
          { id: 'x', role: 'x', findBy: 'title', text: 'Time*', match: 'is' },
          { id: 'y', role: 'y', findBy: 'title', text: 'Control | Treated', match: 'is' },
        ],
      }),
      { idPrefix: 'k' },
    );
    const t = result.tables[0];
    expect(t.kind).toBe('xy');
    if (t.kind !== 'xy') return;
    expect(t.xTitle).toBe('Time (h)');
    expect(t.xValues).toEqual([0, 2, 4, 8]);
    expect(t.series.map((s) => s.name)).toEqual(['Control', 'Treated']);
    expect(t.series[1].subcolumns[0]).toEqual([1, 2, 4, 7]);
    expect(result.sheets[0].fields.map((f) => f.ref)).toEqual(['row 1', 'row 2', 'row 3']);
  });

  it('combines sheets side by side (aligned on X) or stacked (with a Sheet column)', () => {
    const wb: XlsxWorkbook = {
      sheets: [
        { name: 'A', rows: [['Conc', 'Signal'], [1, 10], [2, 20]] },
        { name: 'B', rows: [['Conc', 'Signal'], [2, 21], [3, 31]] },
      ],
    };
    const fields: ExcelImportRecipe['fields'] = [
      { id: 'x', role: 'x', findBy: 'title', text: 'Conc', match: 'is' },
      { id: 'y', role: 'y', findBy: 'title', text: 'Signal', match: 'is' },
    ];
    const side = runExcelImportRecipe(wb, recipe({ fields, combine: 'side_by_side', name: 'Both' }), { idPrefix: 's' });
    expect(side.tables).toHaveLength(1);
    const st = side.tables[0];
    if (st.kind !== 'xy') throw new Error('expected xy');
    expect(st.name).toBe('Both');
    expect(st.xValues).toEqual([1, 2, 3]);
    expect(st.series.map((s) => s.name)).toEqual(['A · Signal', 'B · Signal']);
    expect(st.series[1].subcolumns[0]).toEqual([null, 21, 31]);

    const stack = runExcelImportRecipe(
      wb,
      recipe({ fields: [...fields, { id: 'n', role: 'y', findBy: 'position', text: 'A', match: 'is' }], combine: 'stacked', tableKind: 'multiple_variables' }),
      { idPrefix: 't' },
    );
    const mv = stack.tables[0];
    if (mv.kind !== 'multiple_variables') throw new Error('expected multiple variables');
    expect(mv.columns[0]).toMatchObject({ name: 'Sheet', kind: 'categorical', values: ['A', 'A', 'B', 'B'] });
    expect(mv.columns.find((c) => c.name === 'Signal')?.values).toEqual([10, 20, 21, 31]);
  });

  it('with no rules imports every column, turning a text column into row titles', () => {
    const wb: XlsxWorkbook = { sheets: [{ name: 'S', rows: [['Mouse', 'WT', 'KO'], ['m1', 3, 5], ['m2', '4', 6]] }] };
    const result = runExcelImportRecipe(wb, createDefaultExcelRecipe(), { idPrefix: 'd' });
    const t = result.tables[0];
    if (t.kind !== 'column') throw new Error('expected column table');
    expect(t.columns.map((c) => [c.name, c.values])).toEqual([
      ['WT', [3, 4]],
      ['KO', [5, 6]],
    ]);
    expect(t.rowTitles).toEqual(['m1', 'm2']);
  });

  it('survives a real .xlsx round trip', () => {
    const bytes = writeXlsxWorkbook({ sheets: [doseSheet('Plate 1', 1)] });
    const wb = readXlsxWorkbook(bytes);
    const result = runExcelImportRecipe(
      wb,
      recipe({
        fields: [
          { id: 'x', role: 'x', findBy: 'title', text: 'dose', match: 'contains' },
          { id: 'y', role: 'y', findBy: 'title', text: 'Rep 1', match: 'is' },
        ],
      }),
      { idPrefix: 'rt' },
    );
    const t = result.tables[0];
    if (t.kind !== 'xy') throw new Error('expected xy');
    expect(t.xValues).toEqual([1, 10, 100]);
    expect(t.series[0].subcolumns[0]).toEqual([98, 80, 40]);
  });

  it('saves and loads recipes as JSON, rejecting anything else', () => {
    const r = recipe({ name: 'Kinase plates', fields: [{ id: 'y', role: 'y', findBy: 'title', text: 'Rep*', match: 'is' }] });
    const loaded = parseExcelRecipeJson(serializeExcelRecipe(r));
    expect(loaded.ok && loaded.recipe).toEqual(r);
    expect(parseExcelRecipeJson('{"version":2}').ok).toBe(false);
    expect(parseExcelRecipeJson('not json').ok).toBe(false);
  });
});

// ── Regression: no measurement may be dropped silently ───────────────────────

type Rows = XlsxCellValue[][];
const rule = (role: ExcelFieldRule['role'], text: string, rename?: string): ExcelFieldRule => ({
  id: `${role}:${text}`,
  role,
  text,
  ...(rename ? { rename } : {}),
  match: 'is',
  findBy: 'title',
});
/** Build a real .xlsx from row arrays (Sheet1, Sheet2, …) and run a recipe over it. */
const excel = (sheets: Rows[], opts: Partial<ExcelImportRecipe> = {}) =>
  runExcelImportRecipe(
    readXlsxWorkbook(writeXlsxWorkbook({ sheets: sheets.map((rows, i) => ({ rows, name: `Sheet${i + 1}` })) })),
    {
      ...createDefaultExcelRecipe(),
      headerRow: 1,
      tableKind: 'xy',
      fields: [rule('x', 'Dose'), rule('y', 'Rep*', 'Response')],
      ...opts,
    },
    { idPrefix: 'test' },
  );
const twoPlates: Rows[] = [
  [['Dose', 'Rep 1', 'Rep 2'], [1, 10, 12], [2, 20, 22]],
  [['Dose', 'Rep 1', 'Rep 2'], [3, 30, 32], [4, 40, 42]],
];
const xyOf = (t: DataTable | undefined): XYTable => {
  if (t?.kind !== 'xy') throw new Error(`expected an XY table, got ${t?.kind}`);
  return t;
};
const numbersIn = (t: DataTable): number => {
  if (t.kind === 'xy') return t.series.flatMap((s) => s.subcolumns.flat()).filter((v) => typeof v === 'number').length;
  if (t.kind === 'column') return t.columns.flatMap((c) => c.values).filter((v) => typeof v === 'number').length;
  return 0;
};

describe('Excel import recipes: stacking keeps every replicate (D1)', () => {
  it('stacks both renamed replicate columns as subcolumns of one series', () => {
    const result = excel(twoPlates, { combine: 'stacked' });
    expect(result.tables).toHaveLength(1);
    const t = xyOf(result.tables[0]);
    expect(t.xValues).toEqual([1, 2, 3, 4]);
    expect(t.series.map((s) => s.name)).toEqual(['Response']);
    expect(t.subcolumnCount).toBe(2);
    expect(t.series[0].subcolumns).toEqual([
      [10, 20, 30, 40],
      [12, 22, 32, 42],
    ]);
    expect(numbersIn(t)).toBe(8);
  });

  it('keeps the same count as one-table-per-sheet and side-by-side', () => {
    const counts = (['separate', 'side_by_side', 'stacked'] as const).map((combine) =>
      excel(twoPlates, { combine }).tables.reduce((n, t) => n + numbersIn(t), 0),
    );
    expect(counts).toEqual([8, 8, 8]);
  });

  it('matches replicates by header name when a sheet lists them in another order', () => {
    const reordered: Rows[] = [twoPlates[0], [['Dose', 'Rep 2', 'Rep 1'], [3, 32, 30], [4, 42, 40]]];
    const t = xyOf(excel(reordered, { combine: 'stacked' }).tables[0]);
    expect(t.series[0].subcolumns).toEqual([
      [10, 20, 30, 40],
      [12, 22, 32, 42],
    ]);
    const side = xyOf(excel(reordered, { combine: 'side_by_side' }).tables[0]);
    expect(side.series.map((s) => s.name)).toEqual(['Sheet1 · Response', 'Sheet2 · Response']);
    expect(side.series[1].subcolumns).toEqual([
      [null, null, 30, 40],
      [null, null, 32, 42],
    ]);
  });

  it('leaves blanks (not shifted values) where a sheet lacks one replicate', () => {
    const missing: Rows[] = [twoPlates[0], [['Dose', 'Rep 2'], [3, 32], [4, 42]]];
    const t = xyOf(excel(missing, { combine: 'stacked' }).tables[0]);
    expect(t.series[0].subcolumns).toEqual([
      [10, 20, null, null],
      [12, 22, 32, 42],
    ]);
    const side = xyOf(excel(missing, { combine: 'side_by_side' }).tables[0]);
    expect(side.series[1].subcolumns).toEqual([
      [null, null, null, null],
      [null, null, 32, 42],
    ]);
  });

  it('stacks columns that share an identical title', () => {
    const dup: Rows[] = [
      [['Dose', 'Rep', 'Rep'], [1, 10, 12]],
      [['Dose', 'Rep', 'Rep'], [2, 20, 22]],
    ];
    const t = xyOf(excel(dup, { combine: 'stacked', fields: [rule('x', 'Dose'), rule('y', 'Rep')] }).tables[0]);
    expect(t.series[0].subcolumns).toEqual([
      [10, 20],
      [12, 22],
    ]);
  });

  it('still lines up renamed columns whose titles differ by sheet', () => {
    const t = xyOf(
      excel(
        [
          [['Dose', 'Signal A'], [1, 10]],
          [['Dose', 'Signal_A'], [2, 20]],
        ],
        { combine: 'stacked', fields: [rule('x', 'Dose'), rule('y', 'Signal*', 'Signal')] },
      ).tables[0],
    );
    expect(t.series[0].subcolumns).toEqual([[10, 20]]);
  });

  it('keeps every value through save, reopen and tidy CSV export', () => {
    const result = excel(twoPlates, { combine: 'stacked' });
    const ws = createEmptyWorkspace({ id: 'ws', name: 'check', now: '2026-01-01T00:00:00.000Z' });
    ws.tables = result.tables;
    const reopened = safeReadProjectBytes(new TextEncoder().encode(serializeWorkspace(ws)));
    expect(reopened.success).toBe(true);
    if (!reopened.success) return;
    expect(numbersIn(reopened.data.tables[0])).toBe(8);
    const [head, ...rows] = serializeTableToTidyCsv(reopened.data.tables[0])
      .trim()
      .split(/\r?\n/)
      .map((l) => l.split(','));
    const rep = head.indexOf('replicate');
    const y = head.indexOf('y');
    expect(rows).toHaveLength(8);
    expect(rows.filter((r) => r[rep] === '1').map((r) => Number(r[y]))).toEqual([10, 20, 30, 40]);
    expect(rows.filter((r) => r[rep] === '2').map((r) => Number(r[y]))).toEqual([12, 22, 32, 42]);
  });
});

describe('Excel import recipes: no silent empty or partial tables (D4)', () => {
  it('side by side with no X column uses row numbers and says so', () => {
    const result = excel(twoPlates, { combine: 'side_by_side', fields: [rule('y', 'Rep*', 'Response')] });
    const t = xyOf(result.tables[0]);
    expect(t.xValues).toEqual([1, 2]);
    expect(t.series[1].subcolumns).toEqual([
      [30, 40],
      [32, 42],
    ]);
    expect(result.warnings.join('\n')).toContain('no X column chosen, so X is the row number');
    for (const combine of ['separate', 'stacked'] as const) {
      expect(excel(twoPlates, { combine, fields: [rule('y', 'Rep*', 'Response')] }).warnings.join('\n')).toContain(
        'no X column chosen, so X is the row number',
      );
    }
  });

  it('joins several row-label columns into one row title', () => {
    const result = excel(
      [
        [
          ['Dose', 'Animal', 'Cell', 'Rep 1'],
          [1, 'Rat A', 'Cell 1', 12],
          [1, 'Rat A', 'Cell 2', 16],
        ],
      ],
      { fields: [rule('x', 'Dose'), rule('label', 'Animal'), rule('label', 'Cell'), rule('y', 'Rep*')] },
    );
    expect(xyOf(result.tables[0]).rowTitles).toEqual(['Rat A · Cell 1', 'Rat A · Cell 2']);
  });

  it('makes no table from a sheet with no numbers, and says why', () => {
    const result = excel([[['Sample', 'Condition'], ['A', 'low'], ['B', 'high']]], { tableKind: 'auto', fields: [] });
    expect(result.tables).toEqual([]);
    expect(result.tableCounts).toEqual([]);
    expect(result.sheets[0].ok).toBe(false);
    expect(result.sheets[0].message).toBe('Skipped: no numeric columns found');
    expect(result.warnings.join('\n')).toContain('no numeric columns found');
  });

  it('reports fields, values and X–Y pairs for every table', () => {
    expect(excel(twoPlates).tableCounts).toEqual([
      { fields: 3, values: 4, pairs: 4 },
      { fields: 3, values: 4, pairs: 4 },
    ]);
    expect(excel(twoPlates, { combine: 'stacked' }).tableCounts).toEqual([{ fields: 6, values: 8, pairs: 8 }]);
    expect(excel(twoPlates, { tableKind: 'column', fields: [rule('y', 'Rep*')] }).tableCounts).toEqual([
      { fields: 2, values: 4 },
      { fields: 2, values: 4 },
    ]);
  });

  it('warns when some Y values have no X value', () => {
    const result = excel([[['Dose', 'Rep 1'], [1, 5], ['n.d.', 6]]]);
    expect(result.tableCounts).toEqual([{ fields: 2, values: 2, pairs: 1 }]);
    expect(result.warnings.join('\n')).toContain('1 of 2 Y values has no X value');
  });

  it('side by side still aligns X values given in a different order', () => {
    const result = excel(
      [
        [['Dose', 'Rep 1'], [1, 5], [2, 6], [1, 7]],
        [['Dose', 'Rep 1'], [2, 60], [1, 50], [1, 70]],
      ],
      { combine: 'side_by_side', fields: [rule('x', 'Dose'), rule('y', 'Rep*')] },
    );
    const t = xyOf(result.tables[0]);
    expect(t.xValues).toEqual([1, 2, 1]);
    expect(t.series.map((s) => s.subcolumns)).toEqual([[[5, 6, 7]], [[50, 60, 70]]]);
  });

  it('keeps every number in every combine mode and table type', () => {
    const plates: Rows[] = [
      [['Well', 'Dose', 'Rep 1', 'Rep 2', 'Note'], ['A1', 1, 10, 12, 'ok'], ['A2', 2, 'n.d.', 22, null], ['A3', 2, 25, '27', 'edge']],
      [['Well', 'Dose', 'Rep 2', 'Rep 1', 'Note'], ['B1', 3, 32, 30, null], ['B2', 1, 42, 40, 'redo']],
    ];
    for (const combine of ['separate', 'side_by_side', 'stacked'] as const) {
      for (const tableKind of ['auto', 'xy', 'column', 'multiple_variables'] as const) {
        for (const fields of [
          [rule('x', 'Dose'), rule('y', 'Rep*', 'Response'), rule('label', 'Well')],
          [rule('y', 'Rep*')],
          [],
        ]) {
          const result = excel(plates, { combine, tableKind, fields });
          const where = `${combine} / ${tableKind} / ${fields.length} rules`;
          expect(result.warnings.join('\n'), where).not.toContain('made it into the table');
          expect(result.tables.length, where).toBeGreaterThan(0);
          expect(result.tableCounts, where).toHaveLength(result.tables.length);
          if (tableKind === 'xy' && fields.length > 0) {
            expect(result.tableCounts.reduce((n, c) => n + c.values, 0), where).toBe(9);
          }
        }
      }
    }
  });

  it('maps by sheet and header name when sheets come in another order', () => {
    const t = xyOf(excel([twoPlates[1], twoPlates[0]], { combine: 'stacked' }).tables[0]);
    expect(t.xValues).toEqual([3, 4, 1, 2]);
    expect(t.series[0].subcolumns).toEqual([
      [30, 40, 10, 20],
      [32, 42, 12, 22],
    ]);
  });
});
