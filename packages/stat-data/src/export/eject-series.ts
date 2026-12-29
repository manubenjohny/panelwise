/**
 * How the exported R and Python scripts tell data sets apart, and which of them they draw.
 *
 * The scripts key every data set on its name (`df[df["series"] == name]`, `levels(df$series)`).
 * The app keys on ids, so two data sets may share a name there and are still analyzed one by one.
 * A script that kept both names would pool them into one fit. `withUniqueSeriesNames` gives the
 * second one " (2)", the third " (3)" and so on, and the script's header says so.
 *
 * A data set hidden on the graph (`visible: false` in its style) is still part of the analysis,
 * in the app as in the script, and is left out of the drawing only.
 */

import type { DataTable, PlotSpec } from '@sigcurve/stat-core/schema';

export interface RenamedSeries {
  readonly from: string;
  readonly to: string;
}

interface Named {
  readonly id: string;
  readonly name: string;
}

function uniqueNames<T extends Named>(items: readonly T[], renamed: RenamedSeries[]): T[] {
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
    renamed.push({ from: item.name, to });
    return { ...item, name: to };
  });
}

/**
 * The table with every data set (XY), column (column table) or group (grouped table) under a name
 * of its own, and the list of those that had to be renamed. The first of a shared name keeps it.
 */
export function withUniqueSeriesNames<T extends DataTable>(table: T): { table: T; renamed: RenamedSeries[] } {
  const renamed: RenamedSeries[] = [];
  let out: DataTable = table;
  if (table.kind === 'xy') out = { ...table, series: uniqueNames(table.series, renamed) };
  else if (table.kind === 'column') out = { ...table, columns: uniqueNames(table.columns, renamed) };
  else if (table.kind === 'grouped') out = { ...table, groups: uniqueNames(table.groups, renamed) };
  return renamed.length > 0 ? { table: out as T, renamed } : { table, renamed };
}

/** Header lines (without the comment sign) that tell the reader about renamed data sets. */
export function renamedSeriesNotes(renamed: readonly RenamedSeries[]): string[] {
  return renamed.map(
    (r) =>
      `NOTE: more than one data set is named "${r.from}" in the project; one of them is called "${r.to}" here so that each is analyzed on its own.`,
  );
}

/** Names, as the script uses them, of the XY data sets that are hidden on the graph. */
export function hiddenSeriesNames(table: DataTable, plot: PlotSpec | undefined): string[] {
  if (table.kind !== 'xy' || !plot?.seriesStyles) return [];
  const hidden = new Set(plot.seriesStyles.filter((st) => st.visible === false).map((st) => st.seriesId));
  return table.series.filter((s) => hidden.has(s.id)).map((s) => s.name);
}

const PY_AXES_LINE = 'fig, ax = plt.subplots(figsize=(WIDTH_MM / 25.4, HEIGHT_MM / 25.4), dpi=300)';
const PY_SERIES_LOOP = 'for idx, name in enumerate(series_order):';

/**
 * Leave hidden data sets out of the Python drawing: inside every loop over the data sets, the
 * drawing calls of a hidden one go to a stand-in that draws nothing, so its points, curve, band
 * and legend entry are missing and the automatic axis range ignores it. Its fit is still computed
 * and reported. `hidden` holds Python string literals.
 */
export function hideSeriesInPythonPlot(lines: readonly string[], hidden: readonly string[]): string[] {
  if (hidden.length === 0) return [...lines];
  const out: string[] = [];
  let inLoop = false;
  for (const line of lines.join('\n').split('\n')) {
    if (inLoop && line !== '' && !line.startsWith(' ')) {
      out.push('ax = _shown_ax');
      inLoop = false;
    }
    out.push(line);
    if (line === PY_AXES_LINE) {
      out.push(
        '',
        '# Hidden on the graph in the project: these data sets are still fitted and reported, not drawn.',
        `HIDDEN_SERIES = [${hidden.join(', ')}]`,
        'class _NoDraw:',
        '    def __getattr__(self, _name):',
        '        return lambda *args, **kwargs: None',
        '_shown_ax, _hidden_ax = ax, _NoDraw()',
      );
    } else if (line === PY_SERIES_LOOP) {
      out.push('    ax = _hidden_ax if name in HIDDEN_SERIES else _shown_ax');
      inLoop = true;
    }
  }
  if (inLoop) out.push('ax = _shown_ax');
  return out;
}
