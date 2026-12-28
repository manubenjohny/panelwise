import { isCellExcluded } from '../schema/index.js';
import type { GroupedTable, XYTable } from '../schema/types.js';
import { maxOfAll } from '../math/spread-safe.js';

/** Whether the X value of a row of an XY table is excluded: the whole row is then left out. */
export function isXyRowExcluded(t: Pick<XYTable, 'exclusions'>, rowIndex: number): boolean {
  return t.exclusions.length > 0 && isCellExcluded(t, { columnId: '__x__', subcolumnIndex: 0, rowIndex });
}

/**
 * An XY table seen as a Grouped table, as Prism does for Grouped analyses on XY data: each X value
 * is a row (the row factor), each Y data set is a column (the column factor), and replicates stay in
 * subcolumns. Ids are unchanged, so exclusions (keyed by series id, subcolumn and row) still apply.
 *
 * A row whose X value is excluded means the same here as in a curve fit: the row is left out. It
 * keeps its place (row indexes do not shift, so exclusions still point at the right cells) but
 * holds no title and no values, so it adds nothing to any analysis of the view.
 */
export function xyTableAsGrouped(t: XYTable): GroupedTable {
  const nRows = maxOfAll(t.xValues.length, 0, t.series.flatMap((s) => s.subcolumns.map((sc) => sc.length)));
  const leftOut = new Set<number>();
  for (let r = 0; r < nRows; r++) if (isXyRowExcluded(t, r)) leftOut.add(r);
  const rowLabels = Array.from({ length: nRows }, (_, r) => {
    const x = t.xValues[r];
    if (leftOut.has(r) || x === null || x === undefined || !Number.isFinite(x)) return '';
    return String(Number(x.toPrecision(12)));
  });
  const xName = t.xTitle?.trim() ? (t.xUnits?.trim() ? `${t.xTitle.trim()} (${t.xUnits.trim()})` : t.xTitle.trim()) : 'X';
  return {
    id: t.id,
    name: t.name,
    kind: 'grouped',
    exclusions: t.exclusions,
    rowFactorName: xName,
    columnFactorName: 'Data set',
    yTitle: t.yTitle,
    rowLabels,
    subcolumnFormat: t.subcolumnFormat,
    subcolumnCount: t.subcolumnCount,
    groups: t.series.map((s) => ({
      id: s.id,
      name: s.name,
      subcolumns:
        leftOut.size === 0 ? s.subcolumns : s.subcolumns.map((sc) => sc.map((v, r) => (leftOut.has(r) ? null : v))),
      ...(s.subcolumnLabels ? { subcolumnLabels: s.subcolumnLabels } : {}),
    })),
  };
}
