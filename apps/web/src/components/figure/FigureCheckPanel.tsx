/**
 * Pre-submission check: a float-bar button that measures the figure as it will be printed
 * (text size, line width, picture resolution, colours, panel letters, width, n, edges), looks at
 * the data behind each panel (a missing graph or file, a fit that did not converge, an analysis
 * with no result, excluded values) and lists what to fix. Clicking an issue selects its panel;
 * an issue about an analysis or a table can open it.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import type { LayoutSpec, SceneDocument } from '@sigcurve/stat-core';
import { checkFigure, summarizeFigureIssues, type FigureIssue, type FigureIssueSeverity } from '@sigcurve/stat-data';
import { useStudio } from '../../store/workspaceStore';
import { Icon } from '../UI';

const SEVERITY_STYLE: Record<FigureIssueSeverity, { label: string; color: string }> = {
  error: { label: 'Error', color: 'var(--error)' },
  warning: { label: 'Warning', color: 'var(--amber)' },
  note: { label: 'Note', color: 'var(--mute)' },
};

export function FigureCheckPanel({
  layout,
  buildScene,
  onOpen,
}: {
  layout: LayoutSpec;
  /** The figure as exported (no colour-blindness preview). */
  buildScene: () => SceneDocument;
  /** Called when the list opens (to close other menus). */
  onOpen?: () => void;
}) {
  const s = useStudio();
  const [open, setOpen] = useState(false);
  const [issues, setIssues] = useState<FigureIssue[] | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const wrapRef = useRef<HTMLDivElement | null>(null);

  const run = useCallback(() => {
    try {
      const ws = s.snapshot ? { ...s.workspace, computedSnapshot: s.snapshot } : s.workspace;
      setIssues(checkFigure(ws, layout.id, { scene: buildScene(), errors: s.analysisErrors }));
      setFailed(null);
    } catch (err) {
      setIssues(null);
      setFailed(err instanceof Error ? err.message : String(err));
    }
  }, [s.workspace, s.snapshot, s.analysisErrors, layout.id, buildScene]);

  // Check again (after a pause) while the list is open and the figure changes.
  useEffect(() => {
    if (!open) return undefined;
    const t = window.setTimeout(run, issues ? 400 : 0);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, run]);

  useEffect(() => {
    if (!open) return undefined;
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node | null;
      if (wrapRef.current && target && !wrapRef.current.contains(target)) setOpen(false);
    };
    window.addEventListener('mousedown', onDown);
    return () => window.removeEventListener('mousedown', onDown);
  }, [open]);

  // Forget results of another figure.
  useEffect(() => {
    setIssues(null);
  }, [layout.id]);

  const errors = issues?.filter((i) => i.severity === 'error').length ?? 0;
  const warnings = issues?.filter((i) => i.severity === 'warning').length ?? 0;
  const badge = errors + warnings;

  return (
    <div ref={wrapRef} className="sc-popover-wrap">
      <button
        type="button"
        className={`sc-float-btn ${open ? 'active' : ''}`}
        data-testid="figure-check-btn"
        title="Check the figure before submission: text size, line width, picture resolution, colors, panel letters, width, and the data behind each panel"
        aria-expanded={open}
        aria-haspopup="dialog"
        onClick={() => {
          if (!open) onOpen?.();
          setOpen((v) => !v);
        }}
        style={{ padding: '0 8px', gap: 4 }}
      >
        <Icon name="shield-check" size={12} />
        <span>Check</span>
        {issues && badge > 0 ? (
          <span
            data-testid="figure-check-count"
            style={{
              minWidth: 16,
              height: 16,
              padding: '0 4px',
              borderRadius: 8,
              fontSize: 10,
              lineHeight: '16px',
              fontWeight: 700,
              color: 'var(--inverse)',
              background: errors ? 'var(--error)' : 'var(--amber)',
            }}
          >
            {badge}
          </span>
        ) : null}
      </button>

      {open && (
        <div
          className="sc-popover-menu drop-up"
          role="dialog"
          aria-label="Figure check"
          data-testid="figure-check-card"
          style={{ width: 400, maxWidth: 'calc(100vw - 32px)', padding: 8 }}
        >
          <div className="sc-row" style={{ justifyContent: 'space-between', gap: 8, padding: '2px 2px 6px' }}>
            <div className="sc-popover-label" style={{ padding: 0 }}>
              Check figure
            </div>
            <button type="button" className="sc-btn sc-btn-sm" data-testid="figure-check-rerun" onClick={run}>
              Check again
            </button>
          </div>
          <div style={{ fontSize: 12, color: 'var(--text)', padding: '0 2px 6px' }} data-testid="figure-check-summary">
            {failed ? `Could not check the figure: ${failed}` : issues ? summarizeFigureIssues(issues) : 'Checking…'}
          </div>
          {issues && issues.length > 0 ? (
            <ul
              data-testid="figure-check-list"
              style={{ listStyle: 'none', margin: 0, padding: 0, maxHeight: 320, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 2 }}
            >
              {issues.map((issue) => {
                const sev = SEVERITY_STYLE[issue.severity];
                return (
                  <li key={issue.id} style={{ display: 'flex', alignItems: 'flex-start', gap: 4 }}>
                    <button
                      type="button"
                      className="sc-popover-item"
                      data-testid="figure-check-issue"
                      data-severity={issue.severity}
                      data-panel-id={issue.panelId ?? ''}
                      title={issue.panelId ? 'Select this panel' : undefined}
                      onClick={() => {
                        if (issue.panelId) s.setSelectedElement({ kind: 'panel', id: issue.panelId });
                      }}
                      style={{ alignItems: 'flex-start', justifyContent: 'flex-start', gap: 8, flex: 1, minWidth: 0, cursor: issue.panelId ? 'pointer' : 'default' }}
                    >
                      <span style={{ color: sev.color, paddingTop: 1, flex: '0 0 auto' }} aria-label={sev.label} title={sev.label}>
                        <Icon name={issue.severity === 'note' ? 'info' : 'warning'} size={13} />
                      </span>
                      <span style={{ display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0 }}>
                        <span style={{ fontWeight: 600, color: 'var(--ink)', whiteSpace: 'normal' }}>{issue.message}</span>
                        {issue.detail ? (
                          <span style={{ fontWeight: 400, fontSize: 11.5, color: 'var(--mute)', lineHeight: '15px', whiteSpace: 'normal' }}>
                            {issue.detail}
                          </span>
                        ) : null}
                      </span>
                    </button>
                    {issue.ref ? (
                      <button
                        type="button"
                        className="sc-btn sc-btn-ghost sc-btn-sm"
                        data-testid="figure-check-open"
                        style={{ flex: '0 0 auto', marginTop: 3 }}
                        title={issue.ref.section === 'analyses' ? 'Open this analysis' : issue.ref.section === 'traces' ? 'Open this recording' : 'Open this table'}
                        onClick={() => s.setSelection(issue.ref!.section, issue.ref!.id)}
                      >
                        Open
                      </button>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          ) : null}
          <div style={{ fontSize: 11, color: 'var(--mute)', lineHeight: '15px', padding: '6px 2px 0' }}>
            Measured at the printed size. Text inside imported drawings is not checked. File ▸ Check Project checks every figure.
          </div>
        </div>
      )}
    </div>
  );
}
