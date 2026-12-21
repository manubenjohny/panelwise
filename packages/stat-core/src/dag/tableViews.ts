import type { GroupedTable, XYTable } from '../schema/types.js';
import { maxOfAll } from '../math/spread-safe.js';

/**
 * An XY table seen as a Grouped table, as Prism does for Grouped analyses on XY data: each X value
 * is a row (the row factor), each Y data set is a column (the column factor), and replicates stay in
 * subcolumns. Ids are unchanged, so exclusions (keyed by series id, subcolumn and row) still apply.
 */
export function xyTableAsGrouped(t: XYTable): GroupedTable {
  const nRows = maxOfAll(t.xValues.length, 0, t.series.flatMap((s) => s.subcolumns.map((sc) => sc.length)));
  const rowLabels = Array.from({ length: nRows }, (_, r) => {
    const x = t.xValues[r];
    if (x === null || x === undefined || !Number.isFinite(x)) return '';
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
      subcolumns: s.subcolumns,
      ...(s.subcolumnLabels ? { subcolumnLabels: s.subcolumnLabels } : {}),
    })),
  };
}
