/* A Prism-style results grid for column analyses: one column per data set, one row per result,
 * with bold section-heading rows ("Test for normal distribution") and indented rows under them. */

export interface SheetRow {
  label: string;
  /** One value per data set (omit for a heading row with no values). */
  cells?: string[];
  /** A bold section heading. */
  head?: boolean;
}

export function ColumnSheet({
  title,
  columns,
  rows,
  testId,
}: {
  /** The table's first header cell, e.g. the analysis name. */
  title: string;
  columns: string[];
  rows: SheetRow[];
  testId?: string;
}) {
  return (
    <div className="sc-card" data-testid={testId}>
      <div style={{ overflowX: 'auto' }}>
        <table className="sc-stat-table">
          <thead>
            <tr>
              <th>{title}</th>
              {columns.map((c, i) => (
                <th key={`${c}-${i}`}>{c}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={`${r.label}-${i}`} className={r.head ? 'sc-sheet-kv-head' : undefined}>
                <td>{r.label}</td>
                {columns.map((_, j) => (
                  <td key={j}>{r.cells?.[j] ?? ''}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
