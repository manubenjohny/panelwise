/**
 * File ▸ Check Project…: every figure checked as it will be printed (text size, lines, picture
 * resolution, colours, letters, width) and for the data behind each panel (a missing graph or
 * file, a fit that did not converge, an analysis with no result, excluded values), plus the
 * cautions the calculations raised about tables and analyses. A line opens what it is about.
 */

import { useCallback, useEffect, useState } from 'react';
import { checkProject, projectCheckIssues, summarizeFigureIssues, type FigureIssue, type ProjectCheck } from '@sigcurve/stat-data';
import { useStudio } from '../../store/workspaceStore';
import { Icon, Modal } from '../UI';

const SEVERITY: Record<FigureIssue['severity'], { label: string; color: string }> = {
  error: { label: 'Error', color: 'var(--error)' },
  warning: { label: 'Warning', color: 'var(--amber)' },
  note: { label: 'Note', color: 'var(--mute)' },
};

const HEAD_STYLE = { fontSize: 12, fontWeight: 600, color: 'var(--ink)', padding: '8px 2px 2px' } as const;
const QUIET_STYLE = { fontSize: 11.5, color: 'var(--mute)', lineHeight: '15px', padding: '0 2px' } as const;

export function ProjectCheckDialog({ close }: { close: () => void }) {
  const s = useStudio();
  const [check, setCheck] = useState<ProjectCheck | null>(null);
  const [failed, setFailed] = useState<string | null>(null);

  const run = useCallback(() => {
    setCheck(null);
    setFailed(null);
    // After the window has drawn "Checking…": a figure with many pictures takes a moment.
    return window.setTimeout(() => {
      try {
        const ws = s.snapshot ? { ...s.workspace, computedSnapshot: s.snapshot } : s.workspace;
        setCheck(checkProject(ws, { errors: s.analysisErrors }));
      } catch (err) {
        setFailed(err instanceof Error ? err.message : String(err));
      }
    }, 30);
    // The check is of the project as it is when asked for; "Check again" asks again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [s.workspace, s.snapshot, s.analysisErrors]);

  useEffect(() => {
    const t = run();
    return () => window.clearTimeout(t);
    // Once, when the window opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const open = (issue: FigureIssue, layoutId?: string) => {
    if (issue.panelId && layoutId) {
      s.setSelection('layouts', layoutId);
      s.setSelectedElement({ kind: 'panel', id: issue.panelId });
    } else if (issue.ref) {
      s.setSelection(issue.ref.section, issue.ref.id);
    } else if (layoutId) {
      s.setSelection('layouts', layoutId);
    } else {
      return;
    }
    close();
  };

  const line = (issue: FigureIssue, layoutId?: string) => {
    const sev = SEVERITY[issue.severity];
    const leads = Boolean((issue.panelId && layoutId) || issue.ref || layoutId);
    return (
      <li key={`${layoutId ?? 'data'}:${issue.id}`}>
        <div className="sc-row" style={{ alignItems: 'flex-start', gap: 8, padding: '4px 2px' }} data-testid="project-check-issue" data-severity={issue.severity} data-code={issue.code}>
          <span style={{ color: sev.color, paddingTop: 1, flex: '0 0 auto' }} aria-label={sev.label} title={sev.label}>
            <Icon name={issue.severity === 'note' ? 'info' : 'warning'} size={13} />
          </span>
          <span style={{ display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0, flex: 1 }}>
            <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--ink)' }}>{issue.message}</span>
            {issue.detail ? <span style={{ fontSize: 11.5, color: 'var(--mute)', lineHeight: '15px' }}>{issue.detail}</span> : null}
          </span>
          <span className="sc-row" style={{ gap: 4, flex: '0 0 auto' }}>
            {leads ? (
              <button type="button" className="sc-btn sc-btn-sm" data-testid="project-check-show" onClick={() => open(issue, layoutId)}>
                {issue.panelId && layoutId ? 'Show panel' : issue.ref ? 'Open' : 'Show figure'}
              </button>
            ) : null}
            {issue.panelId && layoutId && issue.ref ? (
              <button
                type="button"
                className="sc-btn sc-btn-sm"
                data-testid="project-check-open"
                onClick={() => {
                  s.setSelection(issue.ref!.section, issue.ref!.id);
                  close();
                }}
              >
                {issue.ref.section === 'analyses' ? 'Open analysis' : issue.ref.section === 'traces' ? 'Open recording' : 'Open table'}
              </button>
            ) : null}
          </span>
        </div>
      </li>
    );
  };

  const all = check ? projectCheckIssues(check) : [];
  return (
    <Modal
      id="project-check-dialog"
      title="Check project"
      subtitle="Every figure as it will be printed, and the data behind each panel"
      wide
      close={close}
      footer={
        <>
          <span style={{ ...QUIET_STYLE, marginRight: 'auto' }}>Measured at the printed size. Text inside imported drawings is not checked.</span>
          <button type="button" className="sc-btn" data-testid="project-check-rerun" onClick={run}>
            Check again
          </button>
          <button type="button" className="sc-btn sc-btn-primary" onClick={close}>
            Close
          </button>
        </>
      }
    >
      <div data-testid="project-check-summary" style={{ fontSize: 12.5, color: 'var(--text)', padding: '0 2px 4px' }}>
        {failed ? `Could not check the project: ${failed}` : check ? summarizeFigureIssues(all) : 'Checking…'}
      </div>
      {check && check.figures.length === 0 ? <div style={QUIET_STYLE}>The project has no figure yet.</div> : null}
      {check?.figures.map((fig) => (
        <section key={fig.layoutId} data-testid="project-check-figure" data-figure={fig.name}>
          <div style={HEAD_STYLE}>{fig.name}</div>
          {fig.failed ? (
            <div style={QUIET_STYLE}>Could not check this figure: {fig.failed}</div>
          ) : fig.issues.length === 0 ? (
            <div style={QUIET_STYLE}>No problems found.</div>
          ) : (
            <ul style={{ listStyle: 'none', margin: 0, padding: 0 }}>{fig.issues.map((issue) => line(issue, fig.layoutId))}</ul>
          )}
        </section>
      ))}
      {check && check.data.length > 0 ? (
        <section data-testid="project-check-data">
          <div style={HEAD_STYLE}>Tables and analyses</div>
          <ul style={{ listStyle: 'none', margin: 0, padding: 0 }}>{check.data.map((issue) => line(issue))}</ul>
        </section>
      ) : null}
    </Modal>
  );
}
