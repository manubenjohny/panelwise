import type { AnalysisSpec, DataTable } from '@sigcurve/stat-core';
import type { DataSetRef } from './types';

const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';

export function letterFor(i: number): string {
  let n = i;
  let s = '';
  do {
    s = LETTERS[n % 26] + s;
    n = Math.floor(n / 26) - 1;
  } while (n >= 0);
  return s;
}

/** Names as the engine resolves them: blank → "<fallback> N", repeats → "name (2)". */
export function uniqueNames(labels: ReadonlyArray<string | undefined>, fallback: string): string[] {
  const seen = new Map<string, number>();
  return labels.map((raw, i) => {
    const base = (raw ?? '').trim() || `${fallback} ${i + 1}`;
    const count = seen.get(base) ?? 0;
    seen.set(base, count + 1);
    return count === 0 ? base : `${base} (${count + 1})`;
  });
}

/** The data sets of a table, as listed in "Analyze which data sets?". */
export function dataSetsOf(table: DataTable | undefined): DataSetRef[] {
  if (!table) return [];
  const mk = (items: Array<{ id: string; name?: string; label?: string }>, fallback: string): DataSetRef[] =>
    items.map((it, i) => ({
      id: it.id,
      letter: letterFor(i),
      name: (it.name ?? it.label ?? '').trim() || `${fallback} ${letterFor(i)}`,
    }));
  switch (table.kind) {
    case 'xy':
      return mk(table.series, 'Data Set');
    case 'column':
      return mk(table.columns, 'Data Set');
    case 'grouped':
      return mk(table.groups, 'Data Set');
    case 'nested':
      return mk(table.groups, 'Group');
    case 'contingency':
      return mk(table.columns, 'Outcome');
    case 'survival':
      return mk(table.arms, 'Group');
    case 'parts_of_whole':
      return mk(table.slices, 'Part');
    case 'multiple_variables':
      return mk(table.columns, 'Variable');
    default:
      return [];
  }
}

/** Which data sets an existing analysis uses (all when the spec does not say). */
export function chosenIdsOf(spec: AnalysisSpec, all: DataSetRef[]): string[] {
  const ids =
    ('columnIds' in spec && Array.isArray(spec.columnIds) && spec.columnIds.length > 0 && spec.columnIds) ||
    ('seriesIds' in spec && Array.isArray(spec.seriesIds) && spec.seriesIds.length > 0 && spec.seriesIds) ||
    (spec.kind === 'two_sample_test' && spec.groupAId && spec.groupBId ? [spec.groupAId, spec.groupBId] : null) ||
    null;
  if (!ids) return all.map((d) => d.id);
  const keep = new Set(ids as string[]);
  return all.filter((d) => keep.has(d.id)).map((d) => d.id);
}
