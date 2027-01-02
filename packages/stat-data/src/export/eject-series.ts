/**
 * How the exported R and Python scripts tell data sets apart.
 *
 * The scripts key every data set on its name (`df[df["series"] == name]`, `levels(df$series)`).
 * The app keys on ids, so two data sets may share a name there and are still analyzed one by one.
 * A script that kept both names would pool them into one fit. `withUniqueSeriesNames` gives the
 * second one " (2)", the third " (3)" and so on, and the script's header says so.
 *
 * Rows, experiments and slices that share a name are told apart the same way.
 */

import type { DataTable } from '@sigcurve/stat-core/schema';

export interface RenamedSeries {
  readonly from: string;
  readonly to: string;
  /** What is renamed, when it is not a data set. */
  readonly what?: 'row' | 'experiment' | 'slice';
}

interface Named {
  readonly id: string;
  readonly name: string;
}

function uniqueNames<T extends Named>(items: readonly T[], renamed: RenamedSeries[], what?: RenamedSeries['what']): T[] {
  const taken = new Set(items.map((i) => i.name));
  const seen = new Set<string>();
  return items.map((item) => {
    if (!seen.has(item.name)) {
      seen.add(item.name);
      return item;
    }
    let k = 2;
    while (taken.has(`${item.name} (${k})`)) k++;
    const to = `${item.name} (${k})`;
    taken.add(to);
    seen.add(to);
    renamed.push({ from: item.name, to, ...(what ? { what } : {}) });
    return { ...item, name: to };
  });
}

const uniqueRows = (labels: readonly string[], renamed: RenamedSeries[]): string[] =>
  uniqueNames(labels.map((name, i) => ({ id: String(i), name })), renamed, 'row').map((r) => r.name);

/**
 * The table with every data set, row label, experiment or slice under a name of its own, and the
 * list of those that had to be renamed. The first of a shared name keeps it.
 */
export function withUniqueSeriesNames<T extends DataTable>(table: T): { table: T; renamed: RenamedSeries[] } {
  const renamed: RenamedSeries[] = [];
  let out: DataTable = table;
  if (table.kind === 'xy') out = { ...table, series: uniqueNames(table.series, renamed) };
  else if (table.kind === 'column') out = { ...table, columns: uniqueNames(table.columns, renamed) };
  else if (table.kind === 'grouped') out = { ...table, groups: uniqueNames(table.groups, renamed), rowLabels: uniqueRows(table.rowLabels, renamed) };
  else if (table.kind === 'contingency') out = { ...table, columns: uniqueNames(table.columns, renamed), rowLabels: uniqueRows(table.rowLabels, renamed) };
  else if (table.kind === 'multiple_variables') out = { ...table, columns: uniqueNames(table.columns, renamed) };
  else if (table.kind === 'survival') out = { ...table, arms: uniqueNames(table.arms, renamed) };
  else if (table.kind === 'nested') {
    // An experiment goes by its batch where it has one; within one group each is its own.
    out = {
      ...table,
      groups: uniqueNames(table.groups, renamed).map((g) => ({
        ...g,
        replicates: uniqueNames(
          g.replicates.map((r) => ({ ...r, name: r.batchId ?? r.name, batchId: undefined })),
          renamed,
          'experiment',
        ),
      })),
    };
  } else if (table.kind === 'parts_of_whole') {
    const labels = uniqueNames(table.slices.map((s) => ({ id: s.id, name: s.label })), renamed, 'slice');
    out = { ...table, slices: table.slices.map((s, i) => ({ ...s, label: labels[i]!.name })) };
  }
  return renamed.length > 0 ? { table: out as T, renamed } : { table, renamed };
}

/** Header lines (without the comment sign) that tell the reader about renamed data sets. */
export function renamedSeriesNotes(renamed: readonly RenamedSeries[]): string[] {
  return renamed.map(
    (r) =>
      `NOTE: more than one ${r.what ?? 'data set'} is named "${r.from}" in the project; one of them is called "${r.to}" here so that each is ${r.what === 'slice' ? 'drawn' : 'analyzed'} on its own.`,
  );
}
