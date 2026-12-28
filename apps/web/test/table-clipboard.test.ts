import { describe, expect, it } from 'vitest';
import type { ColumnTable, GroupedTable, XYTable } from '@sigcurve/stat-core';
import { buildGridColumns, gridCopyBlock, parseClipboardMatrix, pasteBlockIntoTable } from '../src/components/DataGrid';
import {
  clipboardText,
  jumpAlong,
  leadingTitleRows,
  mergeSpans,
  rememberTableCopy,
  renameColumnIn,
  sharedName,
  spansCount,
  spansHave,
  spansList,
  spansWithin,
  spansWithout,
  titleRowsOfOwnCopy,
} from '../src/store/tableClipboard';

const columnTable = (): ColumnTable => ({
  id: 't',
  name: 'Peak current',
  kind: 'column',
  exclusions: [],
  columns: [
    { id: 'a', name: 'Control', values: [1, 2, 3] },
    { id: 'b', name: 'Drug', values: [4, 5, null] },
    { id: 'c', name: 'Washout', values: [7, 8, 9] },
  ],
});

const xyTable = (): XYTable => ({
  id: 'x',
  name: 'Dose',
  kind: 'xy',
  xFormat: 'numbers',
  xTitle: 'Dose',
  xUnits: 'nM',
  subcolumnCount: 2,
  subcolumnFormat: 'replicates',
  exclusions: [],
  xValues: [1, 10],
  series: [
    { id: 's1', name: 'WT', subcolumns: [[0.1, 0.5], [0.2, 0.6]] },
    { id: 's2', name: 'KO', subcolumns: [[0.3, 0.7], [0.4, 0.8]] },
  ],
});

const groupedTable = (): GroupedTable => ({
  id: 'g',
  name: 'Two factors',
  kind: 'grouped',
  rowLabels: ['Rest', 'Paced'],
  subcolumnFormat: 'replicates',
  subcolumnCount: 2,
  exclusions: [],
  groups: [{ id: 'g1', name: 'WT', subcolumns: [[1, 2], [3, 4]] }],
});

const cells = (t: ColumnTable) => t.columns.map((c) => [c.name, ...c.values]);

describe('rows and columns picked on the headers', () => {
  it('joins runs that touch, and takes one row or column out again', () => {
    expect(mergeSpans([[4, 5], [0, 1], [2, 2], [9, 7]])).toEqual([[0, 2], [4, 5], [7, 9]]);
    const picked = mergeSpans([[0, 2], [5, 5]]);
    expect(spansHave(picked, 1)).toBe(true);
    expect(spansHave(picked, 3)).toBe(false);
    expect(spansCount(picked)).toBe(4);
    expect(spansList(picked)).toEqual([0, 1, 2, 5]);
    expect(spansWithout(picked, 1)).toEqual([[0, 0], [2, 2], [5, 5]]);
    expect(spansWithout(picked, 5)).toEqual([[0, 2]]);
    expect(spansWithin([[0, 2], [5, 9], [12, 14]], 6)).toEqual([[0, 2], [5, 6]]);
    expect(spansWithin([[3, 4]], -1)).toEqual([]);
  });

  it('Ctrl+Arrow goes to the end of the run of values, then to the next value, then to the end', () => {
    const filled = (i: number) => [true, true, true, false, false, true, true, false][i] ?? false;
    expect(jumpAlong(0, 1, 7, filled)).toBe(2);
    expect(jumpAlong(2, 1, 7, filled)).toBe(5);
    expect(jumpAlong(5, 1, 7, filled)).toBe(6);
    expect(jumpAlong(6, 1, 7, filled)).toBe(7);
    expect(jumpAlong(7, 1, 7, filled)).toBe(7);
    expect(jumpAlong(6, -1, 7, filled)).toBe(5);
    expect(jumpAlong(5, -1, 7, filled)).toBe(2);
    expect(jumpAlong(2, -1, 7, filled)).toBe(0);
    expect(jumpAlong(4, -1, 7, () => false)).toBe(0);
  });
});

describe('copied cells as text', () => {
  it('is read back as it was written, tabs, quotes and line breaks included', () => {
    const rows = [
      ['Control', 'Drug "A"', 'two\nlines'],
      ['1', '', '1\t2'],
      ['"quoted"', '3', '4'],
    ];
    expect(parseClipboardMatrix(clipboardText(rows))).toEqual(rows);
    expect(clipboardText([['a', 'b'], ['1', '2']])).toBe('a\tb\n1\t2');
  });

  it('knows its own last copy, however the line ends come back', () => {
    rememberTableCopy('Control\tDrug\n1\t4', 1);
    expect(titleRowsOfOwnCopy('Control\tDrug\r\n1\t4\r\n')).toBe(1);
    expect(titleRowsOfOwnCopy('Control\tDrug\n1\t5')).toBeNull();
    rememberTableCopy('1\t4', 0);
    expect(titleRowsOfOwnCopy('1\t4')).toBe(0);
  });

  it('tells rows of titles from rows of values', () => {
    const numbers = () => true;
    expect(leadingTitleRows([['Control', 'Drug'], ['1', '2']], numbers)).toBe(1);
    expect(leadingTitleRows([['1', '2'], ['3', '4']], numbers)).toBe(0);
    // A year over a column is a number: the row is values.
    expect(leadingTitleRows([['2020', 'Drug'], ['1', '2']], numbers)).toBe(0);
    // Words with no values under them are not titles.
    expect(leadingTitleRows([['Control', 'Drug']], numbers)).toBe(0);
    expect(leadingTitleRows([['a', 'b'], ['c', 'd']], numbers)).toBe(0);
    // Two rows where the table has titles for data sets and for subcolumns.
    const two = [['WT', '', 'KO', ''], ['Y1', 'Y2', 'Y1', 'Y2'], ['1', '2', '3', '4']];
    expect(leadingTitleRows(two, numbers, 2)).toBe(2);
    expect(leadingTitleRows(two, numbers, 1)).toBe(1);
    // A column of row titles holds words anyway: it does not count.
    expect(leadingTitleRows([['Rest', '1'], ['Paced', '2']], (j) => j > 0)).toBe(0);
    expect(leadingTitleRows([['Condition', 'WT'], ['Rest', '1']], (j) => j > 0)).toBe(1);
  });

  it('names a data set by what the names over its subcolumns share', () => {
    expect(sharedName(['WT 1', 'WT 2', 'WT 3'])).toBe('WT');
    expect(sharedName(['KO_1', 'KO_2'])).toBe('KO');
    expect(sharedName(['Control', 'Control'])).toBe('Control');
    expect(sharedName(['Control'])).toBe('Control');
    expect(sharedName(['A1', 'B1'])).toBe('A1');
    expect(sharedName(['', ' '])).toBe('');
  });
});

describe('copying from a data table', () => {
  it('whole columns go with their titles, a block of cells without', () => {
    const t = columnTable();
    const cols = buildGridColumns(t).columns;
    expect(gridCopyBlock(t, cols, [0, 1, 2], [0, 2], true)).toEqual({
      lines: [['Control', 'Washout'], ['1', '7'], ['2', '8'], ['3', '9']],
      titleRows: 1,
    });
    expect(gridCopyBlock(t, cols, [1, 2], [1], false)).toEqual({ lines: [['5'], ['']], titleRows: 0 });
  });

  it('data sets with subcolumns get two rows of titles, the set over its first subcolumn', () => {
    const t = xyTable();
    const cols = buildGridColumns(t).columns;
    expect(gridCopyBlock(t, cols, [0, 1], [0, 1, 2, 3, 4], true)).toEqual({
      lines: [
        ['Dose (nM)', 'WT', '', 'KO', ''],
        ['X', 'Y1', 'Y2', 'Y1', 'Y2'],
        ['1', '0.1', '0.2', '0.3', '0.4'],
        ['10', '0.5', '0.6', '0.7', '0.8'],
      ],
      titleRows: 2,
    });
  });
});

describe('pasting into a data table', () => {
  it('a row of titles at the head names the columns, and the values go under them', () => {
    const t = columnTable();
    const out = pasteBlockIntoTable(t, { row: 0, col: 1 }, [['Blocker', 'Recovery'], ['40', '70'], ['50', '80']]);
    expect(out).toMatchObject({ rows: 2, cols: 2, titleRows: 1, titled: 2, badCount: 0, addedCols: 0 });
    expect(cells(out.table as ColumnTable)).toEqual([
      ['Control', 1, 2, 3],
      ['Blocker', 40, 50, null],
      ['Recovery', 70, 80, 9],
    ]);
    // The table that was pasted into is untouched.
    expect(cells(t)).toEqual([['Control', 1, 2, 3], ['Drug', 4, 5, null], ['Washout', 7, 8, 9]]);
  });

  it('lower down, the columns that are there keep their titles; added ones are named', () => {
    const out = pasteBlockIntoTable(columnTable(), { row: 3, col: 2 }, [['Late', 'Extra'], ['10', '20']]);
    expect(out).toMatchObject({ rows: 1, cols: 2, titleRows: 1, titled: 1, addedCols: 1 });
    const t = out.table as ColumnTable;
    expect(t.columns.map((c) => c.name)).toEqual(['Control', 'Drug', 'Washout', 'Extra']);
    expect(t.columns[2]!.values).toEqual([7, 8, 9, 10]);
    expect(t.columns[3]!.values[3]).toBe(20);
  });

  it('values alone are pasted as before, and words in number columns are counted', () => {
    const plain = pasteBlockIntoTable(columnTable(), { row: 1, col: 0 }, [['11', '12'], ['13', '14']]);
    expect(plain).toMatchObject({ rows: 2, cols: 2, titleRows: 0, titled: 0, badCount: 0 });
    expect(cells(plain.table as ColumnTable).slice(0, 2)).toEqual([['Control', 1, 11, 13], ['Drug', 4, 12, 14]]);
    const words = pasteBlockIntoTable(columnTable(), { row: 0, col: 0 }, [['n/a', 'x'], ['also', 'words']]);
    expect(words).toMatchObject({ titleRows: 0, badCount: 4 });
    expect(cells(words.table as ColumnTable)[0]).toEqual(['Control', 1, 2, 3]);
  });

  it('a copy made here says how many rows are titles, numbers in them or not', () => {
    const out = pasteBlockIntoTable(columnTable(), { row: 0, col: 0 }, [['2020', '2021'], ['1', '2']], { titleRows: 1 });
    expect((out.table as ColumnTable).columns.map((c) => c.name)).toEqual(['2020', '2021', 'Washout']);
    expect(out.rows).toBe(1);
  });

  it('whole columns copied from one table arrive in another with their titles', () => {
    const from = columnTable();
    const block = gridCopyBlock(from, buildGridColumns(from).columns, [0, 1, 2], [0, 2], true);
    const blank: ColumnTable = { id: 'n', name: 'Subset', kind: 'column', exclusions: [], columns: [{ id: 'k', name: 'Data 1', values: [] }] };
    const out = pasteBlockIntoTable(blank, { row: 0, col: 0 }, parseClipboardMatrix(clipboardText(block.lines)), {
      titleRows: block.titleRows,
    });
    expect(cells(out.table as ColumnTable)).toEqual([['Control', 1, 2, 3], ['Washout', 7, 8, 9]]);
  });

  it('two rows of titles name data sets and replicates; the X title keeps its units once', () => {
    const from = xyTable();
    const block = gridCopyBlock(from, buildGridColumns(from).columns, [0, 1], [0, 1, 2, 3, 4], true);
    const to: XYTable = {
      ...xyTable(),
      id: 'y',
      xTitle: undefined,
      xUnits: 'nM',
      xValues: [],
      series: [
        { id: 'p', name: 'Data 1', subcolumns: [[], []] },
        { id: 'q', name: 'Data 2', subcolumns: [[], []] },
      ],
    };
    const out = pasteBlockIntoTable(to, { row: 0, col: 0 }, block.lines, { titleRows: block.titleRows }).table as XYTable;
    expect(out.xTitle).toBe('Dose');
    expect(out.xValues).toEqual([1, 10]);
    expect(out.series.map((s) => s.name)).toEqual(['WT', 'KO']);
    expect(out.series[1]!.subcolumns).toEqual([[0.3, 0.7], [0.4, 0.8]]);
    // "Y1", "Y2" are the table's own names for replicates: they label nothing.
    expect(out.series[0]!.subcolumnLabels).toBeUndefined();
  });

  it('one row of names from a spreadsheet over replicates: the set by what they share, each replicate by its own', () => {
    const out = pasteBlockIntoTable(
      xyTable(),
      { row: 0, col: 0 },
      [['Time', 'Ctl 1', 'Ctl 2', 'Drug', 'Drug'], ['5', '1', '2', '3', '4']],
    ).table as XYTable;
    expect(out.xTitle).toBe('Time');
    expect(out.series.map((s) => s.name)).toEqual(['Ctl', 'Drug']);
    expect(out.series[0]!.subcolumnLabels).toEqual(['Ctl 1', 'Ctl 2']);
    expect(out.series[1]!.subcolumnLabels).toBeUndefined();
    expect(out.xValues[0]).toBe(5);
  });

  it('a column of row titles takes words; the name over it names the row factor', () => {
    const out = pasteBlockIntoTable(
      groupedTable(),
      { row: 0, col: 0 },
      [['Condition', 'Mutant', ''], ['Slow', '5', '6'], ['Fast', '7', '8']],
    ).table as GroupedTable;
    expect(out.rowFactorName).toBe('Condition');
    expect(out.rowLabels).toEqual(['Slow', 'Fast']);
    expect(out.groups[0]!.name).toBe('Mutant');
    expect(out.groups[0]!.subcolumns).toEqual([[5, 7], [6, 8]]);
  });

  it('a large block is written without copying every column for every cell', () => {
    const n = 50000;
    const block = Array.from({ length: n }, (_, i) => [String(i), String(i * 2), String(i * 3)]);
    const before = columnTable();
    const started = performance.now();
    const out = pasteBlockIntoTable(before, { row: 0, col: 0 }, block, { titleRows: 0 });
    const took = performance.now() - started;
    expect((out.table as ColumnTable).columns[2]!.values[n - 1]).toBe((n - 1) * 3);
    expect((out.table as ColumnTable).columns[0]!.values).toHaveLength(n);
    expect(before.columns[0]!.values).toEqual([1, 2, 3]);
    // Cell by cell with a fresh copy of the column each time, this takes many seconds.
    expect(took).toBeLessThan(5000);
  });
});

describe('renaming a column', () => {
  it('the X title typed back with its units keeps them once', () => {
    expect((renameColumnIn(xyTable(), { columnId: '__x__', level: 'group' }, 'Dose (nM)') as XYTable).xTitle).toBe('Dose');
    expect((renameColumnIn(xyTable(), { columnId: '__x__', level: 'group' }, 'Conc') as XYTable).xTitle).toBe('Conc');
  });

  it('names a replicate, or the data set', () => {
    const sub = renameColumnIn(xyTable(), { columnId: 's2', subcolumnIndex: 1, level: 'sub' }, 'Cell 7') as XYTable;
    expect(sub.series[1]!.subcolumnLabels).toEqual(['Rep 1', 'Cell 7']);
    expect((renameColumnIn(columnTable(), { columnId: 'b', level: 'group' }, ' Blocker ') as ColumnTable).columns[1]!.name).toBe('Blocker');
    expect(renameColumnIn(columnTable(), { columnId: 'b', level: 'group' }, '  ')).toEqual(columnTable());
  });
});
