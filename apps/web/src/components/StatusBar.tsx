import { countActiveExclusions, type DataTable } from '@sigcurve/stat-core';
import { ANALYSIS_GRAPH_NAMES, COLUMN_REP_LABELS, plotOptionProfile } from '../store/plotOptions';
import { useStudio } from '../store/workspaceStore';
import { SaveReminder } from './SaveReminder';

export interface StatusBarProps {
  onOpenCommandPalette?: () => void;
}

function getDatasetCount(table: DataTable | undefined): number {
  if (!table) return 0;
  switch (table.kind) {
    case 'xy':
      return table.xValues.length;
    case 'column':
      return table.columns.reduce(
        (acc, c) => acc + c.values.filter((v) => typeof v === 'number' && Number.isFinite(v)).length,
        0,
      );
    case 'grouped':
      return table.rowLabels.length * table.groups.length;
    case 'nested':
      return table.groups.reduce((acc, g) => acc + g.replicates.length, 0);
    case 'survival':
      return table.arms.reduce((acc, a) => acc + a.times.length, 0);
    case 'contingency':
      return table.columns.reduce(
        (acc, c) => acc + c.counts.reduce<number>((sum, n) => sum + (n ?? 0), 0),
        0,
      );
    case 'parts_of_whole':
      return table.slices.length;
    case 'multiple_variables':
      return table.columns[0]?.values.length ?? 0;
  }
}

export function StatusBar({ onOpenCommandPalette }: StatusBarProps = {}) {
  const s = useStudio();
  const totalExclusions = s.workspace.tables.reduce((acc, t) => acc + countActiveExclusions(t), 0);

  const sourceTable =
    s.activeTable ??
    (s.activePlot ? s.resolvedTables[s.activePlot.sourceId] : undefined) ??
    (s.activeAnalysis ? s.resolvedTables[s.activeAnalysis.sourceId] : undefined) ??
    s.workspace.tables[0];

  const datasetN = getDatasetCount(sourceTable);

  const contextSummary = (() => {
    if (s.section === 'layouts' && s.activeLayout) {
      return `${s.activeLayout.widthMm} × ${s.activeLayout.heightMm} mm · ${s.activeLayout.panels.length} panel${s.activeLayout.panels.length === 1 ? '' : 's'}`;
    }
    if (s.section === 'graphs' && s.activePlot) {
      const plot = s.activePlot;
      if (plot.kind === 'trace') {
        const TRACE_SHOW: Record<string, string> = {
          overlay: 'overlaid sweeps',
          stacked: 'stacked sweeps',
          mean: 'mean',
          mean_and_sweeps: 'mean over sweeps',
          colour_by_sweep: 'colour by sweep',
          heatmap: 'heatmap',
        };
        return `${plot.widthMm} × ${plot.heightMm} mm · Traces · ${TRACE_SHOW[plot.trace?.display ?? 'overlay'] ?? 'overlaid sweeps'}`;
      }
      if (plot.kind === 'heatmap') return `${plot.widthMm} × ${plot.heightMm} mm · Heatmap`;
      if (plot.kind === 'volcano') return `${plot.widthMm} × ${plot.heightMm} mm · Volcano plot`;
      if (plot.kind === 'forest') return `${plot.widthMm} × ${plot.heightMm} mm · Forest plot`;
      if (plot.kind === 'spectrum') return `${plot.widthMm} × ${plot.heightMm} mm · Mass spectrum`;
      if (plot.kind === 'raster') return `${plot.widthMm} × ${plot.heightMm} mm · Event raster`;
      if (plot.kind === 'cytometry') {
        const cyto = s.workspace.cytometrySets?.find((c) => c.id === plot.sourceId);
        const show = { density: 'Density', dot: 'Dots', histogram: 'Histogram' }[plot.cytometry?.mode ?? 'density'];
        return `${plot.widthMm} × ${plot.heightMm} mm · Flow cytometry · ${show}${cyto ? ` · ${cyto.keptEvents.toLocaleString('en-US')} events` : ''}`;
      }
      const analysis = ANALYSIS_GRAPH_NAMES[plot.kind];
      if (analysis) return `${plot.widthMm} × ${plot.heightMm} mm · ${analysis}`;
      const profile = plotOptionProfile(plot, s.resolvedTables[plot.sourceId]);
      const style =
        profile.family === 'xy'
          ? [
              profile.showChoices.find((c) => c.id === profile.show)?.label,
              profile.errorChoices.find((c) => c.id === plot.errorBar && c.enabled && c.id !== 'none')?.label,
              profile.connect ? 'connected' : undefined,
            ]
              .filter(Boolean)
              .join(' · ')
          : (COLUMN_REP_LABELS[plot.representation] ?? plot.representation.replaceAll('_', ' '));
      return `${plot.widthMm} × ${plot.heightMm} mm · ${style}`;
    }
    if (s.section === 'analyses' && s.activeAnalysis) {
      return `${s.activeAnalysis.name}${datasetN > 0 ? ` · n = ${datasetN}` : ''}`;
    }
    if (sourceTable) {
      return `${sourceTable.name} · n = ${datasetN}`;
    }
    return 'Empty workspace';
  })();

  const triggerCommandPalette = () => {
    if (onOpenCommandPalette) {
      onOpenCommandPalette();
    } else if (typeof window !== 'undefined') {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', metaKey: true, bubbles: true }));
    }
  };

  const syncLabel =
    s.wsStatus === 'connected'
      ? 'Live Sync'
      : s.isDesktop && !s.strictOffline
        ? 'Proxy Ready'
        : 'Offline';

  return (
    <footer
      className="sc-status"
      data-testid="status-bar"
      data-computing={s.computing ? 'true' : 'false'}
    >
      {/* Left: Live compute dot, active dataset summary, active exclusions pill */}
      <div className="sc-row" style={{ gap: 10, minWidth: 0, overflow: 'hidden' }}>
        <span
          className="sc-row"
          style={{ gap: 5, flexShrink: 0 }}
          title={s.computing ? 'Recomputing statistics…' : `Computed in ${s.computeMs.toFixed(1)} ms`}
        >
          <span className={`sc-status-dot ${s.computing ? 'computing' : s.evaluationFailed ? 'error' : 'online'}`} />
          <span>{s.computing ? 'Computing…' : s.evaluationFailed ? 'Results out of date' : 'Ready'}</span>
        </span>
        {!s.computing && s.evaluationFailed && (
          <button
            type="button"
            className="sc-btn sc-btn-ghost sc-btn-sm"
            data-testid="status-recalculate"
            title="The last calculation failed. Calculate all results again."
            onClick={s.recalculate}
          >
            Recalculate
          </button>
        )}

        <span className="sc-divider-v" style={{ height: 11 }} />

        <span style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
          {contextSummary}
        </span>

        {totalExclusions > 0 && (
          <button
            type="button"
            className="sc-badge sc-badge-warn"
            data-testid="status-exclusions-pill"
            style={{ cursor: 'pointer' }}
            title={`${totalExclusions} non-destructive exclusion${totalExclusions === 1 ? '' : 's'} — click to view Audit Log`}
            onClick={() => s.setActiveModal('audit-log')}
          >
            {totalExclusions} excluded
          </button>
        )}
      </div>

      {/* Right: Optional CVD badge, ⌘K Command Palette hint, Offline/Sync status dot */}
      <div className="sc-row" style={{ gap: 10, flexShrink: 0 }}>
        <SaveReminder />
        {s.cvdPreview !== 'none' && (
          <span className="sc-badge sc-badge-warn">CVD Preview: {s.cvdPreview}</span>
        )}

        <button
          type="button"
          className="sc-btn sc-btn-ghost sc-btn-sm"
          data-testid="status-cmdk-btn"
          style={{ height: 20, minHeight: 20, padding: '0 6px', fontSize: 11, color: 'var(--mute)' }}
          onClick={triggerCommandPalette}
          title="Open Command Palette (⌘K)"
        >
          <kbd className="sc-cmdk-kbd" style={{ height: 16, fontSize: 10, minWidth: 18 }}>
            ⌘K
          </kbd>
          <span>Command Palette</span>
        </button>

        <button
          type="button"
          className="sc-btn sc-btn-ghost sc-btn-sm"
          data-testid="status-sync-btn"
          style={{ height: 20, minHeight: 20, padding: '0 6px', fontSize: 11 }}
          onClick={() => s.setActiveModal('agent-hub')}
          title={`Local compute · Live Canvas bridge :47841 (${s.wsStatus})`}
        >
          <span
            className={`sc-status-dot ${s.wsStatus === 'connected' ? 'online' : ''}`}
          />
          <span>{syncLabel}</span>
        </button>
      </div>
    </footer>
  );
}
