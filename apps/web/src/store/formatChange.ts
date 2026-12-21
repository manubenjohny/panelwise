/**
 * Changing an XY or grouped table between replicates and Mean / SD (or SEM) / N. The numbers in
 * the grid are not changed by a format switch, only what each column means, so 1, 2, 9 entered as
 * replicates would be read as mean 1, SD 2, N 9. Before that happens the user sees a preview and
 * chooses: relabel the columns (the numbers already are summaries), make a new table with the
 * mean, SD and N calculated from the replicates (the original table is kept), or cancel.
 */
import { isCellExcluded, type CellValue, type GroupedTable, type SubcolumnFormat, type XYTable } from '@sigcurve/stat-core';

export type SummaryTable = XYTable | GroupedTable;

const FORMAT_WORDS: Record<SubcolumnFormat, [string, string, string]> = {
  replicates: ['', '', ''],
  mean_sd_n: ['mean', 'SD', 'N'],
  mean_sem_n: ['mean', 'SEM', 'N'],
  mean_ci_n: ['mean', 'CI', 'N'],
};

const finite = (v: CellValue | undefined): v is number => typeof v === 'number' && Number.isFinite(v);

function columnsOf(t: SummaryTable): Array<{ id: string; name: string; subcolumns: CellValue[][] }> {
  return t.kind === 'xy' ? t.series : t.groups;
}

function rowCount(t: SummaryTable): number {
  return t.kind === 'xy' ? t.xValues.length : t.rowLabels.length;
}

function rowName(t: SummaryTable, r: number): string {
  if (t.kind === 'xy') {
    const x = t.xValues[r];
    return x === null || x === undefined ? `Row ${r + 1}` : `X = ${x}`;
  }
  return t.rowLabels[r]?.trim() || `Row ${r + 1}`;
}

/** True when any cell holds a number, so a format switch would change what existing data mean. */
export function tableHasValues(t: SummaryTable): boolean {
  return columnsOf(t).some((c) => c.subcolumns.some((sc) => sc.some(finite)));
}

const fmt = (v: number) => (Number.isInteger(v) ? String(v) : Number(v.toPrecision(4)).toString());

/** Replicate values of one cell row that count: finite and not excluded (nor on an excluded X). */
function keptReplicates(t: SummaryTable, columnId: string, subcolumns: CellValue[][], r: number): number[] {
  if (t.kind === 'xy' && isCellExcluded(t, { columnId: '__x__', subcolumnIndex: 0, rowIndex: r })) return [];
  const out: number[] = [];
  subcolumns.forEach((sc, i) => {
    const v = sc[r];
    if (finite(v) && !isCellExcluded(t, { columnId, subcolumnIndex: i, rowIndex: r })) out.push(v);
  });
  return out;
}

function summarize(values: number[], next: 'mean_sd_n' | 'mean_sem_n'): [number | null, number | null, number | null] {
  const n = values.length;
  if (n === 0) return [null, null, null];
  const mean = values.reduce((a, b) => a + b, 0) / n;
  if (n < 2) return [mean, null, n];
  const sd = Math.sqrt(values.reduce((a, b) => a + (b - mean) ** 2, 0) / (n - 1));
  return [mean, next === 'mean_sd_n' ? sd : sd / Math.sqrt(n), n];
}

export interface FormatChangePreview {
  /** e.g. "X = 1" or the row label. */
  row: string;
  /** The numbers as they are in the grid now. */
  values: number[];
  /** How they would be read after relabelling, e.g. "mean 1, SD 2, N 9" or "replicates 10, 3, 9". */
  readAs: string;
  /** Replicates to summary only: what they summarise to, e.g. "mean 4, SD 4.359, N 3". */
  calculated?: string;
}

/** The first row with two or more numbers, as it reads now and after the switch. */
export function formatChangePreview(t: SummaryTable, next: SubcolumnFormat): FormatChangePreview | null {
  const cols = columnsOf(t);
  for (let r = 0; r < rowCount(t); r++) {
    for (const c of cols) {
      const values = c.subcolumns.map((sc) => sc[r]).filter(finite);
      if (values.length < 2) continue;
      const row = cols.length > 1 ? `${rowName(t, r)}, ${c.name}` : rowName(t, r);
      const words = FORMAT_WORDS[next];
      const readAs =
        next === 'replicates'
          ? `replicates ${values.map(fmt).join(', ')}`
          : c.subcolumns
              .slice(0, 3)
              .map((sc, i) => (finite(sc[r]) ? `${words[i]} ${fmt(sc[r] as number)}` : `${words[i]} blank`))
              .join(', ');
      let calculated: string | undefined;
      if (t.subcolumnFormat === 'replicates' && (next === 'mean_sd_n' || next === 'mean_sem_n')) {
        const [m, e, n] = summarize(keptReplicates(t, c.id, c.subcolumns, r), next);
        if (m !== null) calculated = `mean ${fmt(m)}, ${words[1]} ${e === null ? 'blank' : fmt(e)}, N ${n}`;
      }
      return { row, values, readAs, calculated };
    }
  }
  return null;
}

/**
 * A new table with the mean, SD (or SEM) and N of each row's replicates. Excluded values (and
 * rows on an excluded X) are left out of the summaries; X exclusions carry over. The original
 * table is not changed.
 */
export function summaryTableFromReplicates<T extends SummaryTable>(t: T, next: 'mean_sd_n' | 'mean_sem_n', newId: string): T {
  const labels = next === 'mean_sd_n' ? ['Mean', 'SD', 'N'] : ['Mean', 'SEM', 'N'];
  const rows = rowCount(t);
  const summarizeColumn = <C extends { id: string; subcolumns: CellValue[][] }>(c: C): C => {
    const out: CellValue[][] = [[], [], []];
    for (let r = 0; r < rows; r++) {
      const [m, e, n] = summarize(keptReplicates(t, c.id, c.subcolumns, r), next);
      out[0]!.push(m);
      out[1]!.push(e);
      out[2]!.push(n);
    }
    return { ...c, id: `${c.id}-sum`, subcolumns: out, subcolumnLabels: labels };
  };
  const name = `${t.name} (${next === 'mean_sd_n' ? 'mean, SD, N' : 'mean, SEM, N'})`;
  const note = `Calculated from the replicates in “${t.name}” (excluded values left out).`;
  const base = {
    ...t,
    id: newId,
    name,
    notes: t.notes ? `${t.notes}\n${note}` : note,
    subcolumnFormat: next,
    subcolumnCount: 3,
    exclusions: t.kind === 'xy' ? t.exclusions.filter((e) => e.active && e.cellRef.columnId === '__x__') : [],
  };
  return (t.kind === 'xy'
    ? { ...base, series: t.series.map(summarizeColumn) }
    : { ...base, groups: (t as GroupedTable).groups.map(summarizeColumn) }) as T;
}
