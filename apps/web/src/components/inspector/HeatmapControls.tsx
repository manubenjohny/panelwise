import { HEATMAP_COLOUR_MAPS, graphTypeOfPlot, graphTypesForTable, type DataTable, type PlotSpec, type TableHeatmapOptions } from '@sigcurve/stat-core';
import { DrawAsPicker, FigureGraphSection } from './GraphTypeControls';

/** Tables whose values can be drawn as a heatmap (one cell per value, replicates averaged). */
export function tableCanBeHeatmap(table: DataTable | undefined): boolean {
  return Boolean(table && (table.kind === 'grouped' || table.kind === 'multiple_variables' || table.kind === 'column' || table.kind === 'xy'));
}

export interface HeatmapControlsProps {
  plot: PlotSpec;
  table: DataTable | undefined;
  onPlot: (fn: (p: PlotSpec) => PlotSpec, summary: string) => void;
  /** A correlation analysis is linked: a heatmap without a choice shows its matrix. */
  correlationLinked?: boolean;
}

/** "Draw as" (graph, heatmap, volcano, forest, spectrum, raster), and the settings of the chosen type. */
export function HeatmapControls({ plot, table, onPlot, correlationLinked = false }: HeatmapControlsProps) {
  if (graphTypesForTable(table).length < 2 && graphTypeOfPlot(plot) === 'graph') return null;
  const heat = plot.kind === 'heatmap';
  const correlation =
    heat && (plot.heatmap?.values ?? (correlationLinked && table?.kind === 'multiple_variables' ? 'correlation' : 'table')) === 'correlation';
  const h: TableHeatmapOptions = plot.heatmap ?? {};
  const set = (patch: Partial<TableHeatmapOptions>, summary: string) =>
    onPlot((p) => ({ ...p, heatmap: { ...(p.heatmap ?? {}), ...patch } }), summary);
  const num = (v: string): number | null => (v.trim() === '' ? null : Number.isFinite(Number(v)) ? Number(v) : null);

  return (
    <>
    <div className="sc-col" style={{ gap: 6, padding: '8px 12px', borderBottom: '1px solid var(--line)' }} data-testid="heatmap-controls">
      <DrawAsPicker plot={plot} table={table} onPlot={onPlot} />
      {heat && correlationLinked && table?.kind === 'multiple_variables' && (
        <label className="sc-spread" style={{ gap: 8, fontSize: 12 }}>
          <span>Show</span>
          <select
            className="sc-select"
            data-testid="heatmap-values"
            value={correlation ? 'correlation' : 'table'}
            onChange={(e) => set({ values: e.target.value as 'table' | 'correlation' }, 'Changed what the heatmap shows')}
          >
            <option value="correlation">Correlation matrix (linked analysis)</option>
            <option value="table">The table's values</option>
          </select>
        </label>
      )}
      {heat && !correlation && (
        <>
          <label className="sc-spread" style={{ gap: 8, fontSize: 12 }}>
            <span>Colours</span>
            <select
              className="sc-select"
              data-testid="heatmap-colours"
              value={h.colourMap ?? (h.scale && h.scale !== 'none' ? 'blue_white_red' : 'viridis')}
              onChange={(e) => set({ colourMap: e.target.value as TableHeatmapOptions['colourMap'] }, 'Changed heatmap colours')}
            >
              {HEATMAP_COLOUR_MAPS.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.label}
                </option>
              ))}
            </select>
          </label>
          <label className="sc-spread" style={{ gap: 8, fontSize: 12 }}>
            <span>Values</span>
            <select
              className="sc-select"
              data-testid="heatmap-scale"
              value={h.scale ?? 'none'}
              onChange={(e) => set({ scale: e.target.value as TableHeatmapOptions['scale'] }, 'Changed heatmap values')}
            >
              <option value="none">As measured</option>
              <option value="rows">z-score within each row</option>
              <option value="columns">z-score within each column</option>
            </select>
          </label>
          <div className="sc-spread" style={{ gap: 8, fontSize: 12 }}>
            <span>Colour range</span>
            <span className="sc-row" style={{ gap: 4 }}>
              <input
                className="sc-input"
                style={{ width: 64 }}
                aria-label="Lowest colour value"
                data-testid="heatmap-min"
                placeholder="auto"
                defaultValue={h.min ?? ''}
                key={`min-${h.min ?? ''}`}
                onBlur={(e) => set({ min: num(e.target.value) }, 'Changed heatmap range')}
              />
              <span>to</span>
              <input
                className="sc-input"
                style={{ width: 64 }}
                aria-label="Highest colour value"
                data-testid="heatmap-max"
                placeholder="auto"
                defaultValue={h.max ?? ''}
                key={`max-${h.max ?? ''}`}
                onBlur={(e) => set({ max: num(e.target.value) }, 'Changed heatmap range')}
              />
            </span>
          </div>
          <label className="sc-row" style={{ gap: 6, fontSize: 12 }}>
            <input
              type="checkbox"
              data-testid="heatmap-show-values"
              checked={h.showValues ?? true}
              onChange={(e) => set({ showValues: e.target.checked ? undefined : false }, e.target.checked ? 'Wrote values in the cells' : 'Removed values from the cells')}
            />
            <span>Write the values in the cells (when they fit)</span>
          </label>
          <label className="sc-row" style={{ gap: 6, fontSize: 12 }}>
            <input type="checkbox" data-testid="heatmap-transpose" checked={h.transpose === true} onChange={(e) => set({ transpose: e.target.checked || undefined }, 'Swapped heatmap rows and columns')} />
            <span>Swap rows and columns</span>
          </label>
          <label className="sc-spread" style={{ gap: 8, fontSize: 12 }} title="Reorder by hierarchical clustering (average linkage) and draw the tree">
            <span>Cluster</span>
            <select
              className="sc-select"
              data-testid="heatmap-cluster"
              value={h.cluster ?? 'none'}
              onChange={(e) => set({ cluster: e.target.value === 'none' ? undefined : (e.target.value as TableHeatmapOptions['cluster']) }, 'Changed heatmap clustering')}
            >
              <option value="none">No (table order)</option>
              <option value="rows">Rows</option>
              <option value="columns">Columns</option>
              <option value="both">Rows and columns</option>
            </select>
          </label>
          {h.cluster && h.cluster !== 'none' && (
            <label className="sc-spread" style={{ gap: 8, fontSize: 12 }}>
              <span>Distance</span>
              <select
                className="sc-select"
                data-testid="heatmap-distance"
                value={h.distance ?? 'euclidean'}
                onChange={(e) => set({ distance: e.target.value === 'euclidean' ? undefined : (e.target.value as TableHeatmapOptions['distance']) }, 'Changed the clustering distance')}
              >
                <option value="euclidean">Euclidean</option>
                <option value="correlation">Correlation (1 − r)</option>
              </select>
            </label>
          )}
          <span className="sc-section-muted" style={{ fontSize: 11, lineHeight: 1.4 }}>
            One cell per value (replicates averaged; excluded values left out). Auto range: the 1st to 99th percentile. Clustering works on the values as shown (after z-scoring). The source data lists the values drawn.
          </span>
        </>
      )}
    </div>
    <FigureGraphSection plot={plot} table={table} onPlot={onPlot} />
    </>
  );
}
