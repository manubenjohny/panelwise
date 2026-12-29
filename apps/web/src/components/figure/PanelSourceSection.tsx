/**
 * "Source" in a panel's properties: which graph, table and transforms a panel shows, how many
 * values it plots and leaves out, the fits and tests drawn on it; for a picture or a drawing, its
 * file and what was changed in it. A line that names a sheet opens it.
 *
 * The facts are the ones the Source data workbook writes (`describePanelSource`). Nothing is
 * calculated here: an analysis the project has no result for says so.
 */

import { useMemo } from 'react';
import type { SigCurveWorkspace } from '@sigcurve/stat-core/schema';
import { describePanelSource, panelSourceLines, type PanelSourceRef } from '@sigcurve/stat-data';

export interface PanelSourceSectionProps {
  /** The project with its current results (`computedSnapshot`), as the exports get it. */
  workspace: SigCurveWorkspace;
  layoutId: string;
  panelId: string;
  /** Why an analysis has no result, by analysis id. */
  errors?: Readonly<Record<string, string>>;
  /** Open the table, graph, transform, recording or analysis a line names. */
  onOpen?: (ref: PanelSourceRef) => void;
}

const OPENS: Record<PanelSourceRef['section'], string> = {
  graphs: 'Open this graph',
  tables: 'Open this table',
  transforms: 'Open this transform',
  analyses: 'Open this analysis',
  traces: 'Open this recording',
};

export function PanelSourceSection({ workspace, layoutId, panelId, errors, onOpen }: PanelSourceSectionProps) {
  const lines = useMemo(() => {
    try {
      const src = describePanelSource(workspace, layoutId, panelId, { evaluate: false, errors });
      return src ? panelSourceLines(src) : [];
    } catch {
      // A source that cannot be read is no reason to lose the rest of the card.
      return null;
    }
  }, [workspace, layoutId, panelId, errors]);

  if (lines && lines.length === 0) return null;
  return (
    <div data-testid="panel-source" style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
      <div className="sc-popover-label" style={{ padding: 0 }}>
        Source
      </div>
      {lines === null ? (
        <div style={{ fontSize: 11.5, color: 'var(--mute)' }}>The source of this panel could not be read.</div>
      ) : (
        <dl style={{ margin: 0, display: 'grid', gridTemplateColumns: 'auto 1fr', columnGap: 8, rowGap: 3, fontSize: 11.5, lineHeight: '15px' }}>
          {lines.map((line, i) => {
            const ref = line.ref;
            return (
              <div key={`${line.label}-${i}`} style={{ display: 'contents' }} data-testid="panel-source-line" data-label={line.label} data-tone={line.tone ?? ''}>
                <dt style={{ color: line.tone === 'check' ? 'var(--amber)' : 'var(--mute)', whiteSpace: 'nowrap' }}>{line.label}</dt>
                <dd style={{ margin: 0, minWidth: 0, overflowWrap: 'anywhere', color: 'var(--ink)' }}>
                  {ref && onOpen ? (
                    <button
                      type="button"
                      className="sc-link"
                      data-testid={`panel-source-open-${ref.section}`}
                      title={OPENS[ref.section]}
                      onClick={() => onOpen(ref)}
                      style={{ padding: 0, border: 0, background: 'none', font: 'inherit', color: 'var(--accent)', cursor: 'pointer', textAlign: 'left' }}
                    >
                      {line.text}
                    </button>
                  ) : (
                    line.text
                  )}
                </dd>
              </div>
            );
          })}
        </dl>
      )}
    </div>
  );
}
