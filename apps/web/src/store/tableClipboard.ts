import type { DataTable } from '@sigcurve/stat-core';

/**
 * What the data table needs for selecting rows and columns and for copying and pasting a block
 * with its column titles. No React and no clipboard access in here.
 */

// ---------------------------------------------------------------------------------------------
// Runs of rows or columns
// ---------------------------------------------------------------------------------------------

/** A run of rows or columns, both ends included. */
export type Span = readonly [number, number];

/** Runs in order, joined where they touch or overlap. */
export function mergeSpans(spans: readonly Span[]): Span[] {
  const sorted = spans
    .map(([a, b]) => (a <= b ? ([a, b] as const) : ([b, a] as const)))
    .sort((p, q) => p[0] - q[0]);
  const out: [number, number][] = [];
  for (const [a, b] of sorted) {
    const last = out[out.length - 1];
    if (last && a <= last[1] + 1) last[1] = Math.max(last[1], b);
    else out.push([a, b]);
  }
  return out;
}

export function spansHave(spans: readonly Span[], i: number): boolean {
  for (const [a, b] of spans) if (i >= a && i <= b) return true;
  return false;
}

export function spansCount(spans: readonly Span[]): number {
  let n = 0;
  for (const [a, b] of spans) n += b - a + 1;
  return n;
}

/** The runs without one row or column. */
export function spansWithout(spans: readonly Span[], i: number): Span[] {
  const out: Span[] = [];
  for (const [a, b] of spans) {
    if (i < a || i > b) out.push([a, b]);
    else {
      if (i > a) out.push([a, i - 1]);
      if (i < b) out.push([i + 1, b]);
    }
  }
  return out;
}

/** The runs cut to 0…last; none left gives an empty list. */
export function spansWithin(spans: readonly Span[], last: number): Span[] {
  const out: Span[] = [];
  for (const [a, b] of spans) {
    if (a > last) continue;
    out.push([Math.max(0, a), Math.min(b, last)]);
  }
  return out;
}

export function spansList(spans: readonly Span[]): number[] {
  const out: number[] = [];
  for (const [a, b] of spans) for (let i = a; i <= b; i++) out.push(i);
  return out;
}

/**
 * Where Ctrl+Arrow lands along one line of cells (0…last), as in a spreadsheet: the end of the
 * filled run the cell is in, else the next filled cell, else the end of the line.
 */
export function jumpAlong(from: number, step: 1 | -1, last: number, filled: (i: number) => boolean): number {
  const inside = (i: number) => i >= 0 && i <= last;
  if (!inside(from + step)) return Math.max(0, Math.min(last, from));
  let i = from;
  if (filled(i) && filled(i + step)) {
    while (inside(i + step) && filled(i + step)) i += step;
    return i;
  }
  i += step;
  while (inside(i) && !filled(i)) i += step;
  return inside(i) ? i : step > 0 ? last : 0;
}

// ---------------------------------------------------------------------------------------------
// Text for the clipboard
// ---------------------------------------------------------------------------------------------

/** Rows of cells as tab-separated text that a spreadsheet, and the paste below, read back. */
export function clipboardText(rows: readonly (readonly string[])[]): string {
  return rows
    .map((row) =>
      row
        .map((cell) => (/[\t\n\r]/.test(cell) || cell.startsWith('"') ? `"${cell.replace(/"/g, '""')}"` : cell))
        .join('\t'),
    )
    .join('\n');
}

const sameText = (text: string) => text.replace(/\r\n?/g, '\n').replace(/\n+$/, '');

/** The last block copied from a data table: its text and how many of its rows are column titles. */
let lastCopy: { text: string; titleRows: number } | null = null;

export function rememberTableCopy(text: string, titleRows: number): void {
  lastCopy = { text: sameText(text), titleRows };
}

/** Title rows in this text if it is what a data table copied last, else null (text from elsewhere). */
export function titleRowsOfOwnCopy(text: string): number | null {
  return lastCopy && lastCopy.text === sameText(text) ? lastCopy.titleRows : null;
}

const NUMBER_WITH_COMMAS = /^[+-]?\d{1,3}(,\d{3})+(\.\d+)?$/;

/** What a pasted cell holds, as far as telling titles from values goes. */
export function cellKind(text: string): 'blank' | 'number' | 'text' {
  const t = text.trim();
  if (t === '') return 'blank';
  if (t.startsWith('=')) return 'number';
  return Number.isFinite(Number(NUMBER_WITH_COMMAS.test(t) ? t.replace(/,/g, '') : t)) ? 'number' : 'text';
}

/**
 * How many leading rows of a pasted block are column titles and not values. A title row has
 * words, and no number, in the columns that hold numbers; values must follow it. At most `most`
 * rows (2 where a table has titles for data sets and for their subcolumns).
 */
export function leadingTitleRows(
  matrix: readonly (readonly string[])[],
  holdsNumbers: (offset: number) => boolean,
  most = 1,
): number {
  let n = 0;
  while (n < matrix.length && n < most) {
    let words = 0;
    let numbers = 0;
    matrix[n]!.forEach((cell, j) => {
      if (!holdsNumbers(j)) return;
      const kind = cellKind(cell);
      if (kind === 'text') words++;
      else if (kind === 'number') numbers++;
    });
    if (words === 0 || numbers > 0) break;
    n++;
  }
  if (n === 0) return 0;
  // Titles head values. Words all the way down are just text in the wrong columns.
  const hasValues = matrix.slice(n).some((row) => row.some((cell, j) => holdsNumbers(j) && cellKind(cell) === 'number'));
  return hasValues ? n : 0;
}

/** What the names over one data set's subcolumns share, to name the data set: "WT 1", "WT 2" → "WT". */
export function sharedName(names: readonly string[]): string {
  const list = names.map((n) => n.trim()).filter(Boolean);
  if (list.length === 0) return '';
  let stem = list[0]!;
  for (const n of list) {
    let k = 0;
    while (k < stem.length && k < n.length && stem[k] === n[k]) k++;
    stem = stem.slice(0, k);
  }
  if (list.every((n) => n === stem)) return stem;
  return stem.replace(/[\s_\-.,:#(]*\d*$/, '').trim() || list[0]!;
}

/** Subcolumn names the table gives by itself; pasting one must not label another subcolumn with it. */
export function isStockSubcolumnName(name: string): boolean {
  return /^(y\s*\d+|rep(licate)?\s*\d+|bio\s*\d+|mean|sd|sem|n|value|count|label|category|x)$/i.test(name.trim());
}

// ---------------------------------------------------------------------------------------------
// Column titles
// ---------------------------------------------------------------------------------------------

export interface ColumnTitleTarget {
  columnId: string;
  subcolumnIndex?: number;
  level: 'group' | 'sub';
}

/** The table with one column (data set) or one subcolumn renamed. Unknown targets change nothing. */
export function renameColumnIn(t: DataTable, target: ColumnTitleTarget, newName: string): DataTable {
  const trimmed = newName.trim();
  if (!trimmed) return t;
  switch (t.kind) {
    case 'xy':
      if (target.columnId === '__x__') {
        // The header shows "Title (units)": typed or pasted back, the units are not doubled.
        const tail = t.xUnits ? ` (${t.xUnits})` : '';
        const title = tail && trimmed.endsWith(tail) && trimmed.length > tail.length ? trimmed.slice(0, -tail.length) : trimmed;
        return { ...t, xTitle: title };
      }
      return {
        ...t,
        series: t.series.map((ser) => {
          if (ser.id !== target.columnId) return ser;
          if (target.level === 'sub' && target.subcolumnIndex !== undefined && t.subcolumnFormat === 'replicates') {
            const count = Math.max(ser.subcolumns.length, target.subcolumnIndex + 1);
            const labels = Array.from({ length: count }, (_, idx) => ser.subcolumnLabels?.[idx] ?? `Rep ${idx + 1}`);
            labels[target.subcolumnIndex] = trimmed;
            return { ...ser, subcolumnLabels: labels };
          }
          return { ...ser, name: trimmed };
        }),
      };
    case 'column':
      return { ...t, columns: t.columns.map((c) => (c.id === target.columnId ? { ...c, name: trimmed } : c)) };
    case 'grouped':
      if (target.columnId === '__row_label__') return { ...t, rowFactorName: trimmed };
      return {
        ...t,
        groups: t.groups.map((g) => {
          if (g.id !== target.columnId) return g;
          if (target.level === 'sub' && target.subcolumnIndex !== undefined && t.subcolumnFormat === 'replicates') {
            const count = Math.max(g.subcolumns.length, target.subcolumnIndex + 1);
            const labels = Array.from({ length: count }, (_, idx) => g.subcolumnLabels?.[idx] ?? `Rep ${idx + 1}`);
            labels[target.subcolumnIndex] = trimmed;
            return { ...g, subcolumnLabels: labels };
          }
          return { ...g, name: trimmed };
        }),
      };
    case 'nested':
      return {
        ...t,
        groups: t.groups.map((g) => {
          if (g.id !== target.columnId) return g;
          if (target.level === 'sub' && target.subcolumnIndex !== undefined) {
            return {
              ...g,
              replicates: g.replicates.map((r, idx) =>
                idx === target.subcolumnIndex
                  ? { ...r, name: trimmed, batchId: r.batchId === r.name || !r.batchId ? trimmed : r.batchId }
                  : r,
              ),
            };
          }
          return { ...g, name: trimmed };
        }),
      };
    case 'contingency':
      if (target.columnId === '__row_label__') return { ...t, rowFactorName: trimmed };
      return { ...t, columns: t.columns.map((c) => (c.id === target.columnId ? { ...c, name: trimmed } : c)) };
    case 'survival':
      return { ...t, arms: t.arms.map((a) => (a.id === target.columnId ? { ...a, name: trimmed } : a)) };
    case 'parts_of_whole':
      return target.columnId === 'values' ? { ...t, valueTitle: trimmed } : t;
    case 'multiple_variables':
      return { ...t, columns: t.columns.map((c) => (c.id === target.columnId ? { ...c, name: trimmed } : c)) };
  }
}
