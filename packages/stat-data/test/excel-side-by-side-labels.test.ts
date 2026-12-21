/**
 * Excel import, "One table, sheets side by side": the row labels (animal / sample IDs) of every sheet.
 *
 * Regression cover for finding 3 of docs/Panelwise-correctness-performance.md: side by side kept
 * only the first sheet's labels, silently, and showed them against every sheet's series.
 *
 * Every case asserts the whole table (X values, row titles, each series' values) plus the warnings,
 * so the label and the measurements of one source row are checked to land on the same output row.
 * The stacked / separate / multiple-variables expectations were compared against the pre-change
 * code when this file was written: those modes must not move.
 */
import { describe, expect, it } from 'vitest';
import { createEmptyWorkspace, type DataTable } from '@sigcurve/stat-core';
import {
  createDefaultExcelRecipe,
  readXlsxWorkbook,
  runExcelImportRecipe,
  safeReadProjectBytes,
  serializeTableToTidyCsv,
  serializeWorkspace,
  writeXlsxWorkbook,
  type ExcelFieldRule,
  type ExcelImportRecipe,
  type ExcelImportResult,
  type XlsxCellValue,
  type XlsxWorkbook,
} from '../src/index.js';

// ── Helpers ──────────────────────────────────────────────────────────────────

type Rows = XlsxCellValue[][];

const rule = (role: ExcelFieldRule['role'], text: string, rename?: string): ExcelFieldRule => ({
  id: `${role}:${text}`,
  role,
  findBy: 'title',
  text,
  match: 'is',
  ...(rename ? { rename } : {}),
});

const book = (...sheets: Array<[name: string, rows: Rows]>): XlsxWorkbook => ({
  sheets: sheets.map(([name, rows]) => ({ name, rows })),
});

/** The review's mapping: Dose -> X, Animal -> row label, Rep 1 -> Y. */
const DOSE_ANIMAL_REP = [rule('x', 'Dose'), rule('label', 'Animal'), rule('y', 'Rep 1')];
const HEAD = ['Dose', 'Animal', 'Rep 1'];

const run = (workbook: XlsxWorkbook, patch: Partial<ExcelImportRecipe> = {}, idPrefix = 't'): ExcelImportResult =>
  runExcelImportRecipe(
    workbook,
    { ...createDefaultExcelRecipe('Combined'), headerRow: 1, fields: DOSE_ANIMAL_REP, combine: 'side_by_side', ...patch },
    { idPrefix },
  );

/** The note added when sheets disagree about a row's label. */
const LABEL_NOTE = /^Different row labels on (\d+) aligned row/;
const labelNotes = (result: ExcelImportResult) => result.warnings.filter((w) => /row label/i.test(w));

interface XYView {
  x: Array<number | null>;
  titles: string[] | undefined;
  series: Record<string, Array<Array<number | null>>>;
}
/** The single XY table of a result, as plain data: X values, row titles, values by series name. */
function xyView(result: ExcelImportResult): XYView {
  expect(result.tables).toHaveLength(1);
  const t = result.tables[0];
  if (t.kind !== 'xy') throw new Error(`expected an XY table, got ${t.kind}`);
  return {
    x: t.xValues as Array<number | null>,
    titles: t.rowTitles,
    series: Object.fromEntries(t.series.map((s) => [s.name, s.subcolumns as Array<Array<number | null>>])),
  };
}

interface ColumnView {
  titles: string[] | undefined;
  columns: Record<string, Array<number | null>>;
}
function columnView(result: ExcelImportResult): ColumnView {
  expect(result.tables).toHaveLength(1);
  const t = result.tables[0];
  if (t.kind !== 'column') throw new Error(`expected a column table, got ${t.kind}`);
  return { titles: t.rowTitles, columns: Object.fromEntries(t.columns.map((c) => [c.name, c.values as Array<number | null>])) };
}

const tidyRows = (table: DataTable): Array<Record<string, string>> => {
  const [head, ...lines] = serializeTableToTidyCsv(table)
    .trim()
    .split(/\r?\n/)
    .map((l) => l.split(','));
  return lines.map((cells) => Object.fromEntries(head.map((h, i) => [h, cells[i] ?? ''])));
};

/** Deterministic pseudo-random numbers (mulberry32), so property checks never flake. */
function prng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// The review's example: two sheets, different doses, different animals.
const mice12: Rows = [HEAD, [1, 'Mouse-A', 10], [2, 'Mouse-B', 20]];
const mice34: Rows = [HEAD, [3, 'Mouse-C', 30], [4, 'Mouse-D', 40]];

// ── XY ───────────────────────────────────────────────────────────────────────

describe('Excel side by side (XY): every sheet keeps its row labels', () => {
  it('disjoint X: all four animals are labelled, through a real .xlsx (the reported bug)', () => {
    const workbook = readXlsxWorkbook(
      writeXlsxWorkbook({ sheets: [{ name: 'Sheet1', rows: mice12 }, { name: 'Sheet2', rows: mice34 }] }),
    );
    const result = run(workbook);
    expect(xyView(result)).toEqual({
      x: [1, 2, 3, 4],
      titles: ['Mouse-A', 'Mouse-B', 'Mouse-C', 'Mouse-D'],
      series: { 'Sheet1 · Rep 1': [[10, 20, null, null]], 'Sheet2 · Rep 1': [[null, null, 30, 40]] },
    });
    expect(result.warnings).toEqual([]);
    expect(result.tableCounts).toEqual([{ fields: 6, values: 4, pairs: 4 }]);
  });

  it('disjoint X, sheets in the other order: the labels follow their rows', () => {
    const result = run(book(['Sheet2', mice34], ['Sheet1', mice12]));
    expect(xyView(result)).toEqual({
      x: [3, 4, 1, 2],
      titles: ['Mouse-C', 'Mouse-D', 'Mouse-A', 'Mouse-B'],
      series: { 'Sheet2 · Rep 1': [[30, 40, null, null]], 'Sheet1 · Rep 1': [[null, null, 10, 20]] },
    });
    expect(result.warnings).toEqual([]);
  });

  it('same X and the same labels: one plain label per row, no note', () => {
    const result = run(book(['S1', mice12], ['S2', [HEAD, [1, 'Mouse-A', 11], [2, 'Mouse-B', 21]]]));
    expect(xyView(result)).toEqual({
      x: [1, 2],
      titles: ['Mouse-A', 'Mouse-B'],
      series: { 'S1 · Rep 1': [[10, 20]], 'S2 · Rep 1': [[11, 21]] },
    });
    expect(result.warnings).toEqual([]);
  });

  it('same X but different animals: each label is tied to its sheet, and a note says so', () => {
    const result = run(book(['S1', mice12], ['S2', [HEAD, [1, 'Mouse-C', 30], [2, 'Mouse-D', 40]]]));
    const view = xyView(result);
    expect(view).toEqual({
      x: [1, 2],
      titles: ['S1: Mouse-A · S2: Mouse-C', 'S1: Mouse-B · S2: Mouse-D'],
      series: { 'S1 · Rep 1': [[10, 20]], 'S2 · Rep 1': [[30, 40]] },
    });
    expect(result.warnings).toEqual(['Different row labels on 2 aligned row(s). Sheet names are included in the row titles.']);
    // A reader can match animal to series: the sheet named in the title is the sheet named in the series.
    for (const title of view.titles ?? []) {
      for (const part of title.split(' · ')) {
        const sheet = part.split(': ')[0];
        expect(Object.keys(view.series)).toContain(`${sheet} · Rep 1`);
      }
    }
  });

  it('partly overlapping X: only the shared dose needs sheet names', () => {
    const result = run(book(['S1', mice12], ['S2', [HEAD, [2, 'Mouse-C', 30], [3, 'Mouse-D', 40]]]));
    expect(xyView(result)).toEqual({
      x: [1, 2, 3],
      titles: ['Mouse-A', 'S1: Mouse-B · S2: Mouse-C', 'Mouse-D'],
      series: { 'S1 · Rep 1': [[10, 20, null]], 'S2 · Rep 1': [[null, 30, 40]] },
    });
    expect(labelNotes(result)).toEqual(['Different row labels on 1 aligned row(s). Sheet names are included in the row titles.']);
  });

  it('repeated X within a sheet: the k-th occurrence lines up, labels and values alike', () => {
    const result = run(
      book(
        ['S1', [HEAD, [1, 'A1', 10], [1, 'A2', 11], [2, 'A3', 20]]],
        ['S2', [HEAD, [2, 'B1', 30], [1, 'B2', 31], [1, 'B3', 32], [1, 'B4', 33]]],
      ),
    );
    expect(xyView(result)).toEqual({
      x: [1, 1, 2, 1],
      titles: ['S1: A1 · S2: B2', 'S1: A2 · S2: B3', 'S1: A3 · S2: B1', 'B4'],
      series: { 'S1 · Rep 1': [[10, 11, 20, null]], 'S2 · Rep 1': [[31, 32, 30, 33]] },
    });
    expect(labelNotes(result)).toEqual(['Different row labels on 3 aligned row(s). Sheet names are included in the row titles.']);
  });

  it('repeated X with the same animals in the same order needs no sheet names', () => {
    const result = run(
      book(['S1', [HEAD, [1, 'A1', 10], [1, 'A2', 11], [2, 'A3', 20]]], ['S2', [HEAD, [1, 'A1', 30], [2, 'A3', 32], [1, 'A2', 31]]]),
    );
    expect(xyView(result)).toEqual({
      x: [1, 1, 2],
      titles: ['A1', 'A2', 'A3'],
      series: { 'S1 · Rep 1': [[10, 11, 20]], 'S2 · Rep 1': [[30, 31, 32]] },
    });
    expect(labelNotes(result)).toEqual([]);
  });

  it('blank or non-numeric X: those rows line up by row number, and their labels go with them', () => {
    const result = run(
      book(
        ['S1', [HEAD, [1, 'A1', 10], [null, 'A2', 11], ['n.d.', 'A3', 20]]],
        ['S2', [HEAD, ['vehicle', 'B1', 30], [1, 'B2', 31], [null, 'B3', 32]]],
      ),
    );
    expect(xyView(result)).toEqual({
      x: [1, null, null, null],
      // output rows: X = 1 | sheet row 2 | sheet row 3 | sheet row 1
      titles: ['S1: A1 · S2: B2', 'A2', 'S1: A3 · S2: B3', 'B1'],
      series: { 'S1 · Rep 1': [[10, 11, 20, null]], 'S2 · Rep 1': [[31, null, 32, 30]] },
    });
    expect(labelNotes(result)).toEqual(['Different row labels on 2 aligned row(s). Sheet names are included in the row titles.']);
    expect(result.warnings).toContain('"Combined": 4 of 6 Y values have no X value');
  });

  it('no X column at all: rows line up by row number and keep both sheets’ labels', () => {
    const result = run(
      book(['S1', [['Animal', 'Rep 1'], ['A1', 10], ['A2', 11]]], ['S2', [['Animal', 'Rep 1'], ['B1', 30], ['B2', 31], ['B3', 32]]]),
      { fields: [rule('label', 'Animal'), rule('y', 'Rep 1')], tableKind: 'xy' },
    );
    expect(xyView(result)).toEqual({
      x: [1, 2, 3],
      titles: ['S1: A1 · S2: B1', 'S1: A2 · S2: B2', 'B3'],
      series: { 'S1 · Rep 1': [[10, 11, null]], 'S2 · Rep 1': [[30, 31, 32]] },
    });
    expect(result.warnings).toEqual([
      'Different row labels on 2 aligned row(s). Sheet names are included in the row titles.',
      '"Combined": no X column chosen, so X is the row number',
    ]);
  });

  it('three sheets: agreeing sheets are still named once one sheet disagrees', () => {
    const result = run(
      book(['S1', mice12], ['S2', [HEAD, [1, 'Mouse-C', 30], [2, 'Mouse-D', 40]]], ['S3', [HEAD, [2, 'Mouse-B', 50], [5, 'Mouse-E', 60]]]),
    );
    expect(xyView(result)).toEqual({
      x: [1, 2, 5],
      titles: ['S1: Mouse-A · S2: Mouse-C', 'S1: Mouse-B · S2: Mouse-D · S3: Mouse-B', 'Mouse-E'],
      series: { 'S1 · Rep 1': [[10, 20, null]], 'S2 · Rep 1': [[30, 40, null]], 'S3 · Rep 1': [[null, 50, 60]] },
    });
    expect(labelNotes(result)).toEqual(['Different row labels on 2 aligned row(s). Sheet names are included in the row titles.']);
  });

  it('five sheets with disjoint X: every label survives, whatever the sheet position', () => {
    const sheets = Array.from({ length: 5 }, (_, k): [string, Rows] => [
      `Plate ${k + 1}`,
      [HEAD, [10 * k + 1, `M${k}-a`, 100 * k + 1], [10 * k + 2, `M${k}-b`, 100 * k + 2]],
    ]);
    const view = xyView(run(book(...sheets)));
    expect(view.x).toEqual([1, 2, 11, 12, 21, 22, 31, 32, 41, 42]);
    expect(view.titles).toEqual(['M0-a', 'M0-b', 'M1-a', 'M1-b', 'M2-a', 'M2-b', 'M3-a', 'M3-b', 'M4-a', 'M4-b']);
    for (let k = 0; k < 5; k++) {
      const expected = Array.from({ length: 10 }, (_, r) => (Math.floor(r / 2) === k ? 100 * k + (r % 2) + 1 : null));
      expect(view.series[`Plate ${k + 1} · Rep 1`]).toEqual([expected]);
    }
  });

  it('a later sheet with no label column: the first sheet’s labels stay on their rows', () => {
    const result = run(book(['S1', mice12], ['S2', [['Dose', 'Rep 1'], [1, 30], [3, 40]]]));
    const view = xyView(result);
    expect(view.x).toEqual([1, 2, 3]);
    expect(view.series).toEqual({ 'S1 · Rep 1': [[10, 20, null]], 'S2 · Rep 1': [[30, null, 40]] });
    expect(view.titles).toHaveLength(3);
    expect(view.titles?.[0]).toContain('Mouse-A');
    expect(view.titles?.[1]).toBe('Mouse-B'); // only S1 has a row at dose 2
    expect(view.titles?.[2]).toBe(''); // only S2 has a row at dose 3, and S2 has no labels
    expect(result.warnings).toContain('S2: No column titled "Animal"');
  });

  it('labels only in a later sheet are kept (before the fix the table had no row titles at all)', () => {
    const result = run(book(['S1', [['Dose', 'Rep 1'], [1, 30], [3, 40]]], ['S2', mice12]));
    const view = xyView(result);
    expect(view.x).toEqual([1, 3, 2]);
    expect(view.series).toEqual({ 'S1 · Rep 1': [[30, 40, null]], 'S2 · Rep 1': [[10, null, 20]] });
    expect(view.titles).toHaveLength(3);
    expect(view.titles?.[0]).toContain('Mouse-A');
    expect(view.titles?.[1]).toBe('');
    expect(view.titles?.[2]).toBe('Mouse-B');
  });

  it('label columns titled differently per sheet are both used', () => {
    const result = run(book(['S1', mice12], ['S2', [['Dose', 'Mouse ID', 'Rep 1'], [3, 'Mouse-C', 30], [4, 'Mouse-D', 40]]]), {
      fields: [rule('x', 'Dose'), rule('label', 'Animal | Mouse ID'), rule('y', 'Rep 1')],
    });
    expect(xyView(result)).toEqual({
      x: [1, 2, 3, 4],
      titles: ['Mouse-A', 'Mouse-B', 'Mouse-C', 'Mouse-D'],
      series: { 'S1 · Rep 1': [[10, 20, null, null]], 'S2 · Rep 1': [[null, null, 30, 40]] },
    });
    expect(result.warnings).toEqual([]);
  });

  it('several label columns are joined with " · " per sheet before sheets are compared', () => {
    const head = ['Dose', 'Animal', 'Cell', 'Rep 1'];
    const result = run(
      book(
        ['S1', [head, [1, 'Rat A', 'Cell 1', 10], [2, 'Rat A', 'Cell 2', 20], [4, 'Rat C', 'Cell 9', 25]]],
        ['S2', [head, [2, 'Rat B', 'Cell 1', 30], [3, 'Rat B', null, 40], [4, 'Rat C', 'Cell 9', 45]]],
      ),
      { fields: [rule('x', 'Dose'), rule('label', 'Animal'), rule('label', 'Cell'), rule('y', 'Rep 1')] },
    );
    expect(xyView(result)).toEqual({
      x: [1, 2, 4, 3],
      titles: ['Rat A · Cell 1', 'S1: Rat A · Cell 2 · S2: Rat B · Cell 1', 'Rat C · Cell 9', 'Rat B'],
      series: { 'S1 · Rep 1': [[10, 20, 25, null]], 'S2 · Rep 1': [[null, 30, 45, 40]] },
    });
    expect(labelNotes(result)).toEqual(['Different row labels on 1 aligned row(s). Sheet names are included in the row titles.']);
  });

  it('empty and whitespace-only labels are blank; surrounding spaces do not make labels differ', () => {
    const result = run(
      book(['S1', [HEAD, [1, '', 10], [2, '   ', 20], [3, 'A3', 21]]], ['S2', [HEAD, [1, null, 30], [2, '', 40], [3, ' A3 ', 41]]]),
    );
    expect(xyView(result)).toEqual({
      x: [1, 2, 3],
      titles: ['', '', 'A3'],
      series: { 'S1 · Rep 1': [[10, 20, 21]], 'S2 · Rep 1': [[30, 40, 41]] },
    });
    expect(labelNotes(result)).toEqual([]);
  });

  it('labels that are all blank give no row titles', () => {
    const result = run(book(['S1', [HEAD, [1, '', 10], [2, null, 20]]], ['S2', [HEAD, [1, '  ', 30], [3, null, 40]]]));
    const view = xyView(result);
    expect(view.titles).toBeUndefined();
    expect(view.series).toEqual({ 'S1 · Rep 1': [[10, 20, null]], 'S2 · Rep 1': [[30, null, 40]] });
  });

  it('numeric and TRUE/FALSE labels are labels too (0 is not blank)', () => {
    const result = run(
      book(['S1', [HEAD, [1, 101, 10], [2, 0, 20], [3, true, 25]]], ['S2', [HEAD, [1, 101, 30], [2, 202, 40], [3, true, 45]]]),
    );
    expect(xyView(result)).toEqual({
      x: [1, 2, 3],
      titles: ['101', 'S1: 0 · S2: 202', 'TRUE'],
      series: { 'S1 · Rep 1': [[10, 20, 25]], 'S2 · Rep 1': [[30, 40, 45]] },
    });
    expect(labelNotes(result)).toEqual(['Different row labels on 1 aligned row(s). Sheet names are included in the row titles.']);
  });

  it('replicates renamed to one series keep their rows, and the labels stay with them', () => {
    const head = ['Dose', 'Animal', 'Rep 1', 'Rep 2'];
    const result = run(
      book(
        ['S1', [head, [1, 'Mouse-A', 10, 12], [2, 'Mouse-B', 20, 22]]],
        ['S2', [['Animal', 'Rep 2', 'Dose', 'Rep 1'], ['Mouse-D', 42, 4, 40], ['Mouse-B', 28, 2, 26]]],
      ),
      { fields: [rule('x', 'Dose'), rule('label', 'Animal'), rule('y', 'Rep*', 'Response')] },
    );
    expect(xyView(result)).toEqual({
      x: [1, 2, 4],
      titles: ['Mouse-A', 'Mouse-B', 'Mouse-D'],
      series: {
        'S1 · Response': [
          [10, 20, null],
          [12, 22, null],
        ],
        'S2 · Response': [
          [null, 26, 40],
          [null, 28, 42],
        ],
      },
    });
    expect(result.warnings).toEqual([]);
  });

  it('rows layout (titles down a column) merges labels the same way', () => {
    const result = run(
      book(
        ['S1', [['Dose', 1, 2], ['Animal', 'Mouse-A', 'Mouse-B'], ['Rep 1', 10, 20]]],
        ['S2', [['Dose', 2, 3], ['Animal', 'Mouse-C', 'Mouse-D'], ['Rep 1', 30, 40]]],
      ),
      { layout: 'rows', headerRow: 'auto', labelColumn: 'A' },
    );
    expect(xyView(result)).toEqual({
      x: [1, 2, 3],
      titles: ['Mouse-A', 'S1: Mouse-B · S2: Mouse-C', 'Mouse-D'],
      series: { 'S1 · Rep 1': [[10, 20, null]], 'S2 · Rep 1': [[null, 30, 40]] },
    });
  });

  it('long sheets: 45,000 aligned rows keep the right label on every row', () => {
    const n = 30_000;
    const sheet = (tag: string, from: number): Rows => [
      HEAD,
      ...Array.from({ length: n }, (_, i): XlsxCellValue[] => [from + i, `${tag}-${from + i}`, from + i + 0.5]),
    ];
    const result = run(book(['S1', sheet('a', 1)], ['S2', sheet('b', 15_001)]));
    const view = xyView(result);
    expect(view.x).toHaveLength(45_000);
    expect(view.titles).toHaveLength(45_000);
    const s1 = view.series['S1 · Rep 1'][0];
    const s2 = view.series['S2 · Rep 1'][0];
    let wrong = 0;
    for (let r = 0; r < 45_000; r++) {
      const dose = r + 1;
      const inS1 = dose <= 30_000;
      const inS2 = dose >= 15_001;
      const title = inS1 && inS2 ? `S1: a-${dose} · S2: b-${dose}` : inS1 ? `a-${dose}` : `b-${dose}`;
      if (view.x[r] !== dose || view.titles?.[r] !== title) wrong++;
      if (s1[r] !== (inS1 ? dose + 0.5 : null) || s2[r] !== (inS2 ? dose + 0.5 : null)) wrong++;
    }
    expect(wrong).toBe(0);
    expect(labelNotes(result)).toEqual(['Different row labels on 15000 aligned row(s). Sheet names are included in the row titles.']);
  });

  it('property: for random sheets, each source row’s X, label and value share one output row', () => {
    const rnd = prng(20261220);
    const pick = <T,>(xs: T[]): T => xs[Math.floor(rnd() * xs.length)];
    const labelText = (v: XlsxCellValue): string => (v === null || (typeof v === 'string' && v.trim() === '') ? '' : String(v).trim());
    let conflictCases = 0;
    let checkedRows = 0;
    for (let trial = 0; trial < 400; trial++) {
      const nSheets = 2 + Math.floor(rnd() * 3);
      const source = Array.from({ length: nSheets }, (_, si) => ({
        name: `S${si + 1}`,
        rows: Array.from({ length: 1 + Math.floor(rnd() * 6) }, (_, ri) => ({
          dose: pick<XlsxCellValue>([1, 1, 2, 2, 3, 4, null, 'n.d.']),
          animal: pick<XlsxCellValue>(['Mouse-A', 'Mouse-A', 'Mouse-B', 'Mouse-C', '', '  ', null, 7]),
          value: (si + 1) * 1000 + ri + 1, // unique, so every measurement can be traced
        })),
      }));
      const result = run(book(...source.map((s): [string, Rows] => [s.name, [HEAD, ...s.rows.map((r) => [r.dose, r.animal, r.value])]])));
      const where = `trial ${trial}: ${JSON.stringify(source)}`;

      // Independent model of "align on X, k-th occurrence; rows without a numeric X by row number".
      const order: string[] = [];
      const xOf = new Map<string, number | null>();
      const at = new Map<string, Array<{ sheet: string; label: string; value: number }>>();
      for (const s of source) {
        const seen = new Map<number, number>();
        s.rows.forEach((row, i) => {
          const x = typeof row.dose === 'number' ? row.dose : null;
          let key = `row ${i}`;
          if (x !== null) {
            const k = (seen.get(x) ?? 0) + 1;
            seen.set(x, k);
            key = `x ${x} #${k}`;
          }
          if (!at.has(key)) {
            at.set(key, []);
            order.push(key);
            xOf.set(key, x);
          }
          at.get(key)!.push({ sheet: s.name, label: labelText(row.animal), value: row.value });
        });
      }

      const view = xyView(result);
      expect(view.x, where).toEqual(order.map((k) => xOf.get(k)));
      for (const s of source) {
        const expected = order.map((k) => at.get(k)!.find((e) => e.sheet === s.name)?.value ?? null);
        expect(view.series[`${s.name} · Rep 1`], where).toEqual([expected]);
      }
      let conflicts = 0;
      let anyLabel = false;
      order.forEach((key, r) => {
        const entries = at.get(key)!;
        const labelled = entries.filter((e) => e.label);
        const named = labelled.map((e) => `${e.sheet}: ${e.label}`).join(' · ');
        const title = view.titles?.[r] ?? '';
        checkedRows += entries.length;
        if (labelled.length === 0) {
          expect(title, `${where} row ${r}`).toBe('');
          return;
        }
        anyLabel = true;
        if (new Set(labelled.map((e) => e.label)).size > 1) {
          conflicts++;
          expect(title, `${where} row ${r}`).toBe(named);
        } else if (labelled.length === entries.length) {
          expect(title, `${where} row ${r}`).toBe(labelled[0].label);
        } else {
          // One label, but a sheet with a value on this row has none: see the "blank label" tests below.
          expect([labelled[0].label, named], `${where} row ${r}`).toContain(title);
        }
      });
      if (!anyLabel) expect(view.titles, where).toBeUndefined();
      else expect(view.titles, where).toHaveLength(order.length);
      const counts = result.warnings.map((w) => LABEL_NOTE.exec(w)).filter((m) => m !== null);
      if (conflicts > 0) {
        conflictCases++;
        expect(counts.map((m) => Number(m![1])), where).toEqual([conflicts]);
      } else {
        expect(counts, where).toEqual([]);
      }
      // Nothing is lost on the way: every measurement of every sheet is in the table.
      expect(result.tableCounts[0].values, where).toBe(source.reduce((n, s) => n + s.rows.length, 0));
      expect(result.warnings.join('\n'), where).not.toContain('made it into the table');
    }
    // The generator really exercises both outcomes.
    expect(conflictCases).toBeGreaterThan(50);
    expect(checkedRows).toBeGreaterThan(2000);
  });
});

// ── Other table kinds ────────────────────────────────────────────────────────

const weights12: Rows = [['Animal', 'Weight'], ['Mouse-A', 10], ['Mouse-B', 20]];
const weights345: Rows = [['Animal', 'Weight'], ['Mouse-C', 30], ['Mouse-D', 40], ['Mouse-E', 50]];
const ANIMAL_WEIGHT = [rule('label', 'Animal'), rule('y', 'Weight')];

describe('Excel side by side (column and multiple-variables tables): labels of later sheets', () => {
  it('column table: rows pair up by position, so different animals are named per sheet', () => {
    for (const tableKind of ['column', 'auto'] as const) {
      const result = run(book(['S1', weights12], ['S2', weights345]), { fields: ANIMAL_WEIGHT, tableKind });
      expect(columnView(result), tableKind).toEqual({
        titles: ['S1: Mouse-A · S2: Mouse-C', 'S1: Mouse-B · S2: Mouse-D', 'Mouse-E'],
        columns: { 'S1 · Weight': [10, 20, null], 'S2 · Weight': [30, 40, 50] },
      });
      expect(result.warnings, tableKind).toEqual(['Different row labels on 2 aligned row(s). Sheet names are included in the row titles.']);
      expect(result.tableCounts, tableKind).toEqual([{ fields: 4, values: 5 }]);
    }
  });

  it('column table with no rules: a text column becomes the labels of its own sheet', () => {
    const result = run(book(['S1', weights12], ['S2', weights345]), { fields: [], headerRow: 'auto' });
    expect(columnView(result)).toEqual({
      titles: ['S1: Mouse-A · S2: Mouse-C', 'S1: Mouse-B · S2: Mouse-D', 'Mouse-E'],
      columns: { 'S1 · Weight': [10, 20, null], 'S2 · Weight': [30, 40, 50] },
    });
  });

  it('column table, same animals in the same order: plain labels and no note', () => {
    const result = run(book(['S1', weights12], ['S2', [['Animal', 'Weight'], ['Mouse-A', 30], ['Mouse-B', 40]]]), {
      fields: ANIMAL_WEIGHT,
      tableKind: 'column',
    });
    expect(columnView(result)).toEqual({
      titles: ['Mouse-A', 'Mouse-B'],
      columns: { 'S1 · Weight': [10, 20], 'S2 · Weight': [30, 40] },
    });
    expect(result.warnings).toEqual([]);
  });

  it('column table, same animals in another order: the mismatch is visible on every row', () => {
    const result = run(book(['S1', weights12], ['S2', [['Animal', 'Weight'], ['Mouse-B', 40], ['Mouse-A', 30]]]), {
      fields: ANIMAL_WEIGHT,
      tableKind: 'column',
    });
    expect(columnView(result)).toEqual({
      titles: ['S1: Mouse-A · S2: Mouse-B', 'S1: Mouse-B · S2: Mouse-A'],
      columns: { 'S1 · Weight': [10, 20], 'S2 · Weight': [40, 30] },
    });
    expect(labelNotes(result)).toHaveLength(1);
  });

  it('column table, labels only on a later and longer sheet', () => {
    const result = run(book(['S1', [['Weight'], [10], [20]]], ['S2', weights345]), { fields: ANIMAL_WEIGHT, tableKind: 'column' });
    const view = columnView(result);
    expect(view.columns).toEqual({ 'S1 · Weight': [10, 20, null], 'S2 · Weight': [30, 40, 50] });
    expect(view.titles).toHaveLength(3);
    expect(view.titles?.[0]).toContain('Mouse-C');
    expect(view.titles?.[1]).toContain('Mouse-D');
    expect(view.titles?.[2]).toBe('Mouse-E');
  });

  it('column table forced on an X/Y mapping: X becomes a column and labels still merge by position', () => {
    const result = run(book(['S1', mice12], ['S2', mice34]), { tableKind: 'column' });
    expect(columnView(result)).toEqual({
      titles: ['S1: Mouse-A · S2: Mouse-C', 'S1: Mouse-B · S2: Mouse-D'],
      columns: { 'S1 · Dose': [1, 2], 'S1 · Rep 1': [10, 20], 'S2 · Dose': [3, 4], 'S2 · Rep 1': [30, 40] },
    });
    expect(labelNotes(result)).toHaveLength(1);
  });

  it('multiple variables: every sheet keeps its own label column, as before', () => {
    const result = run(book(['S1', weights12], ['S2', weights345]), { fields: ANIMAL_WEIGHT, tableKind: 'multiple_variables' });
    expect(result.tables).toHaveLength(1);
    const t = result.tables[0];
    if (t.kind !== 'multiple_variables') throw new Error(`expected multiple variables, got ${t.kind}`);
    expect(t.columns.map((c) => [c.name, c.kind, c.values])).toEqual([
      ['S1 · Animal', 'categorical', ['Mouse-A', 'Mouse-B', null]],
      ['S2 · Animal', 'categorical', ['Mouse-C', 'Mouse-D', 'Mouse-E']],
      ['S1 · Weight', 'numeric', [10, 20, null]],
      ['S2 · Weight', 'numeric', [30, 40, 50]],
    ]);
    expect(t.rowTitles).toBeUndefined();
    expect(result.warnings).toEqual([]);
    expect(result.tableCounts).toEqual([{ fields: 4, values: 5 }]);
  });

  it('multiple variables forced on an X/Y mapping keeps labels, X and Y per sheet', () => {
    const result = run(book(['S1', mice12], ['S2', mice34]), { tableKind: 'multiple_variables' });
    const t = result.tables[0];
    if (t.kind !== 'multiple_variables') throw new Error(`expected multiple variables, got ${t.kind}`);
    expect(t.columns.map((c) => [c.name, c.values])).toEqual([
      ['S1 · Animal', ['Mouse-A', 'Mouse-B']],
      ['S2 · Animal', ['Mouse-C', 'Mouse-D']],
      ['S1 · Dose', [1, 2]],
      ['S1 · Rep 1', [10, 20]],
      ['S2 · Dose', [3, 4]],
      ['S2 · Rep 1', [30, 40]],
    ]);
    expect(result.warnings).toEqual([]);
  });

  it('property: column tables pair rows by position for random sheets', () => {
    const rnd = prng(7);
    const pick = <T,>(xs: T[]): T => xs[Math.floor(rnd() * xs.length)];
    for (let trial = 0; trial < 200; trial++) {
      const nSheets = 2 + Math.floor(rnd() * 3);
      const source = Array.from({ length: nSheets }, (_, si) => ({
        name: `S${si + 1}`,
        rows: Array.from({ length: 1 + Math.floor(rnd() * 5) }, (_, ri) => ({
          animal: pick<string | null>(['Mouse-A', 'Mouse-A', 'Mouse-B', '', null]),
          value: (si + 1) * 1000 + ri + 1,
        })),
      }));
      const result = run(book(...source.map((s): [string, Rows] => [s.name, [['Animal', 'Weight'], ...s.rows.map((r) => [r.animal, r.value])]])), {
        fields: ANIMAL_WEIGHT,
        tableKind: 'column',
      });
      const where = `trial ${trial}: ${JSON.stringify(source)}`;
      const view = columnView(result);
      const n = Math.max(...source.map((s) => s.rows.length));
      for (const s of source) {
        expect(view.columns[`${s.name} · Weight`], where).toEqual(Array.from({ length: n }, (_, r) => s.rows[r]?.value ?? null));
      }
      let conflicts = 0;
      for (let r = 0; r < n; r++) {
        const entries = source.filter((s) => r < s.rows.length).map((s) => ({ sheet: s.name, label: (s.rows[r].animal ?? '').trim() }));
        const labelled = entries.filter((e) => e.label);
        const named = labelled.map((e) => `${e.sheet}: ${e.label}`).join(' · ');
        const title = view.titles?.[r] ?? '';
        if (labelled.length === 0) expect(title, `${where} row ${r}`).toBe('');
        else if (new Set(labelled.map((e) => e.label)).size > 1) {
          conflicts++;
          expect(title, `${where} row ${r}`).toBe(named);
        } else if (labelled.length === entries.length) expect(title, `${where} row ${r}`).toBe(labelled[0].label);
        else expect([labelled[0].label, named], `${where} row ${r}`).toContain(title);
      }
      const counts = result.warnings.map((w) => LABEL_NOTE.exec(w)).filter((m) => m !== null);
      expect(counts.map((m) => Number(m![1])), where).toEqual(conflicts > 0 ? [conflicts] : []);
    }
  });
});

// ── Modes the review found no problem with ───────────────────────────────────

describe('Excel stacked and one-table-per-sheet: labels behave exactly as before the fix', () => {
  it('stacked XY keeps all four labels in sheet order, with no label note', () => {
    const result = run(book(['S1', mice12], ['S2', mice34]), { combine: 'stacked' });
    expect(xyView(result)).toEqual({
      x: [1, 2, 3, 4],
      titles: ['Mouse-A', 'Mouse-B', 'Mouse-C', 'Mouse-D'],
      series: { 'Rep 1': [[10, 20, 30, 40]] },
    });
    expect(result.warnings).toEqual([]);
    expect(result.tableCounts).toEqual([{ fields: 6, values: 4, pairs: 4 }]);
  });

  it('stacked XY with the same doses and different animals keeps one row per source row', () => {
    const result = run(book(['S1', mice12], ['S2', [HEAD, [1, 'Mouse-C', 30], [2, 'Mouse-D', 40]]]), { combine: 'stacked' });
    expect(xyView(result)).toEqual({
      x: [1, 2, 1, 2],
      titles: ['Mouse-A', 'Mouse-B', 'Mouse-C', 'Mouse-D'],
      series: { 'Rep 1': [[10, 20, 30, 40]] },
    });
    expect(result.warnings).toEqual([]);
  });

  it('stacked XY where only the second sheet has labels', () => {
    const result = run(book(['S1', [['Dose', 'Rep 1'], [1, 30], [3, 40]]], ['S2', mice12]), { combine: 'stacked' });
    expect(xyView(result)).toEqual({
      x: [1, 3, 1, 2],
      titles: ['', '', 'Mouse-A', 'Mouse-B'],
      series: { 'Rep 1': [[30, 40, 10, 20]] },
    });
    expect(result.warnings).toEqual(['S1: No column titled "Animal"']);
  });

  it('stacked XY joins several label columns per row', () => {
    const head = ['Dose', 'Animal', 'Cell', 'Rep 1'];
    const result = run(
      book(['S1', [head, [1, 'Rat A', 'Cell 1', 10], [2, 'Rat A', 'Cell 2', 20]]], ['S2', [head, [2, 'Rat B', 'Cell 1', 30], [3, 'Rat B', null, 40]]]),
      { combine: 'stacked', fields: [rule('x', 'Dose'), rule('label', 'Animal'), rule('label', 'Cell'), rule('y', 'Rep 1')] },
    );
    expect(xyView(result)).toEqual({
      x: [1, 2, 2, 3],
      titles: ['Rat A · Cell 1', 'Rat A · Cell 2', 'Rat B · Cell 1', 'Rat B'],
      series: { 'Rep 1': [[10, 20, 30, 40]] },
    });
  });

  it('stacked column table keeps every label', () => {
    const result = run(book(['S1', weights12], ['S2', weights345]), { combine: 'stacked', fields: ANIMAL_WEIGHT, tableKind: 'column' });
    expect(columnView(result)).toEqual({
      titles: ['Mouse-A', 'Mouse-B', 'Mouse-C', 'Mouse-D', 'Mouse-E'],
      columns: { Weight: [10, 20, 30, 40, 50] },
    });
    expect(result.warnings).toEqual([]);
  });

  it('stacked multiple variables keeps a Sheet column and one label column', () => {
    const result = run(book(['S1', weights12], ['S2', weights345]), { combine: 'stacked', fields: ANIMAL_WEIGHT, tableKind: 'multiple_variables' });
    const t = result.tables[0];
    if (t.kind !== 'multiple_variables') throw new Error(`expected multiple variables, got ${t.kind}`);
    expect(t.columns.map((c) => [c.name, c.values])).toEqual([
      ['Sheet', ['S1', 'S1', 'S2', 'S2', 'S2']],
      ['Animal', ['Mouse-A', 'Mouse-B', 'Mouse-C', 'Mouse-D', 'Mouse-E']],
      ['Weight', [10, 20, 30, 40, 50]],
    ]);
    expect(t.rowTitles).toBeUndefined();
  });

  it('one table per sheet: each table has its own labels', () => {
    const result = run(book(['S1', mice12], ['S2', [HEAD, [1, 'Mouse-C', 30], [2, 'Mouse-D', 40]]]), { combine: 'separate' });
    expect(result.tables).toHaveLength(2);
    const [a, b] = result.tables;
    if (a.kind !== 'xy' || b.kind !== 'xy') throw new Error('expected XY tables');
    expect([a.name, a.xValues, a.rowTitles, a.series.map((s) => [s.name, s.subcolumns])]).toEqual(['S1', [1, 2], ['Mouse-A', 'Mouse-B'], [['Rep 1', [[10, 20]]]]]);
    expect([b.name, b.xValues, b.rowTitles, b.series.map((s) => [s.name, s.subcolumns])]).toEqual(['S2', [1, 2], ['Mouse-C', 'Mouse-D'], [['Rep 1', [[30, 40]]]]]);
    expect(result.warnings).toEqual([]);
    expect(result.tableCounts).toEqual([
      { fields: 3, values: 2, pairs: 2 },
      { fields: 3, values: 2, pairs: 2 },
    ]);
  });

  it('side by side with a single usable sheet is that sheet, labels unprefixed', () => {
    const result = run(book(['S1', mice12], ['Notes', [['free text'], ['nothing here']]]));
    expect(xyView(result)).toEqual({ x: [1, 2], titles: ['Mouse-A', 'Mouse-B'], series: { 'Rep 1': [[10, 20]] } });
    expect(labelNotes(result)).toEqual([]);
  });
});

// ── What the dialog previews is what gets imported, saved and exported ───────

describe('Excel side by side: merged labels after the import', () => {
  const s2: Rows = [HEAD, [1, 'Mouse-C', 30], [3, 'Mouse-D', 40]];
  const conflicting = book(['S1', mice12], ['S2', s2]);
  const reversed = book(['S2', s2], ['S1', mice12]);

  it('the preview run and the import run build the same table, counts and notes', () => {
    // ExcelImportDialog runs the recipe once for the preview and again on Import, with another id prefix.
    const preview = run(conflicting, {}, 'preview');
    const final = run(conflicting, {}, 'xl-import');
    const withoutIds = (r: ExcelImportResult) => JSON.parse(JSON.stringify(r.tables).replace(/"(preview|xl-import)-/g, '"ID-'));
    expect(withoutIds(final)).toEqual(withoutIds(preview));
    expect(final.tableCounts).toEqual(preview.tableCounts);
    expect(final.warnings).toEqual(preview.warnings);
    const t = final.tables[0];
    if (t.kind !== 'xy') throw new Error('expected xy');
    // The dialog line reads "2 series, 3 rows · 6 columns picked, 4 values, 4 X–Y pairs".
    expect([t.series.length, t.xValues.length, t.rowTitles?.length]).toEqual([2, 3, 3]);
    expect(final.tableCounts).toEqual([{ fields: 6, values: 4, pairs: 4 }]);
  });

  it('merged labels survive save and reopen, in both sheet orders', () => {
    const cases: Array<[XlsxWorkbook, Array<number | null>, string[]]> = [
      [conflicting, [1, 2, 3], ['S1: Mouse-A · S2: Mouse-C', 'Mouse-B', 'Mouse-D']],
      [reversed, [1, 3, 2], ['S2: Mouse-C · S1: Mouse-A', 'Mouse-D', 'Mouse-B']],
    ];
    for (const [workbook, x, titles] of cases) {
      const ws = createEmptyWorkspace({ id: 'ws', name: 'check', now: '2026-01-01T00:00:00.000Z' });
      ws.tables = run(workbook).tables;
      const reopened = safeReadProjectBytes(new TextEncoder().encode(serializeWorkspace(ws)));
      expect(reopened.success).toBe(true);
      if (!reopened.success) return;
      const t = reopened.data.tables[0];
      if (t.kind !== 'xy') throw new Error('expected xy');
      expect(t.xValues).toEqual(x);
      expect(t.rowTitles).toEqual(titles);
    }
  });

  it('the tidy CSV export carries the label of each measurement’s own row', () => {
    const rows = tidyRows(run(conflicting).tables[0]);
    expect(rows.map((r) => [r.series, Number(r.x), Number(r.y), r.row_title])).toEqual([
      ['S1 · Rep 1', 1, 10, 'S1: Mouse-A · S2: Mouse-C'],
      ['S1 · Rep 1', 2, 20, 'Mouse-B'],
      ['S2 · Rep 1', 1, 30, 'S1: Mouse-A · S2: Mouse-C'],
      ['S2 · Rep 1', 3, 40, 'Mouse-D'],
    ]);
  });
});

// ── Still wrong after the fix ────────────────────────────────────────────────
// These fail until alignedRowTitles (packages/stat-data/src/codecs/excelRecipe.ts) is corrected.

// Finding XL-LBL-1: where sheets share a row and only some of them give a label, that label is
// shown bare, so it reads as the animal of every series on the row.
describe('Excel side by side: a label must not be shown for a sheet that did not give it', () => {
  // S1 has no animal for dose 1; S2's dose-1 animal is Mouse-C. Both sheets have a value at dose 1.
  const blankInS1 = book(['S1', [HEAD, [1, null, 10], [2, 'Mouse-B', 20]]], ['S2', [HEAD, [1, 'Mouse-C', 30], [2, 'Mouse-B', 40]]]);

  it('XY: a blank label cell does not inherit the other sheet’s animal', () => {
    const result = run(blankInS1);
    const view = xyView(result);
    expect(view.x).toEqual([1, 2]);
    expect(view.series).toEqual({ 'S1 · Rep 1': [[10, 20]], 'S2 · Rep 1': [[30, 40]] });
    expect(view.titles?.[1]).toBe('Mouse-B');
    // Row 1 holds S1's value 10 (no animal recorded) and S2's value 30 (Mouse-C).
    // A bare "Mouse-C" reads as the animal of both; the title has to say whose label it is.
    expect(view.titles?.[0]).not.toBe('Mouse-C');
    expect(view.titles?.[0]).toContain('S2: Mouse-C');
  });

  it('XY: the tidy CSV does not export S2’s animal as the row title of S1’s measurement', () => {
    const rows = tidyRows(run(blankInS1).tables[0]);
    const s1Dose1 = rows.find((r) => r.series === 'S1 · Rep 1' && Number(r.y) === 10);
    expect(s1Dose1).toBeDefined();
    expect(s1Dose1?.row_title).not.toBe('Mouse-C');
  });

  it('column table: an unlabelled row does not take the other sheet’s animal as its subject', () => {
    const result = run(
      book(['S1', [['Animal', 'Weight'], ['Mouse-A', 10], [null, 20]]], ['S2', [['Animal', 'Weight'], ['Mouse-A', 30], ['Mouse-D', 40]]]),
      { fields: ANIMAL_WEIGHT, tableKind: 'column' },
    );
    const view = columnView(result);
    expect(view.columns).toEqual({ 'S1 · Weight': [10, 20], 'S2 · Weight': [30, 40] });
    expect(view.titles?.[0]).toBe('Mouse-A');
    expect(view.titles?.[1]).not.toBe('Mouse-D');
    expect(view.titles?.[1]).toContain('S2: Mouse-D');
    const s1Row2 = tidyRows(result.tables[0]).find((r) => r.group === 'S1 · Weight' && Number(r.value) === 20);
    expect(s1Row2).toBeDefined();
    expect(s1Row2?.subject).not.toBe('Mouse-D');
  });
});

// Finding XL-LBL-2: the label note is pushed while combining, before it is known whether the
// combined table holds any numbers.
describe('Excel side by side: label notes only describe a table that exists', () => {
  it('says nothing about row titles when no table is made', () => {
    const result = run(
      book(['S1', [['Animal', 'Rep 1'], ['Mouse-A', 'n.d.']]], ['S2', [['Animal', 'Rep 1'], ['Mouse-B', 'n.d.']]]),
      { fields: [rule('label', 'Animal'), rule('y', 'Rep 1')], tableKind: 'column' },
    );
    expect(result.tables).toEqual([]);
    expect(result.warnings.join('\n')).toContain('so no table was made');
    expect(labelNotes(result)).toEqual([]);
  });
});
