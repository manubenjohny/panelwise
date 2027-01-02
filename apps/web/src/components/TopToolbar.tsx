import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useExportActions } from '../store/exportActions';
import { useProjectUi } from '../store/projectUi';
import type { SheetKind } from '../store/projectTree';
import { useStudio } from '../store/workspaceStore';
import { MenuBar } from './MenuBar';
import { openPictureExport } from './PictureExport';
import { Icon, type IconName } from './UI';

export interface TopToolbarProps {
  onOpenCommandPalette?: () => void;
}

type OpenMenu = null | 'export' | 'tools';

function formatHandoffSyncTime(iso: string): string {
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return iso;
  return dt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

function RibbonGroup({ label, children, testId }: { label: string; children: ReactNode; testId?: string }) {
  return (
    <div className="pr-group" data-group={label} data-testid={testId}>
      <div className="pr-group-body">{children}</div>
      <div className="pr-group-label">{label}</div>
    </div>
  );
}

function RibbonButton({
  icon,
  label,
  title,
  onClick,
  disabled,
  active,
  testId,
  ariaLabel,
  dropdown,
  badge,
  ariaPressed,
  ariaCurrent,
}: {
  icon: IconName;
  label: string;
  title: string;
  onClick: () => void;
  disabled?: boolean;
  active?: boolean;
  testId?: string;
  ariaLabel?: string;
  dropdown?: boolean;
  badge?: ReactNode;
  ariaPressed?: boolean;
  ariaCurrent?: boolean;
}) {
  return (
    <button
      type="button"
      className={`pr-btn ${active ? 'active' : ''}`}
      data-icon={icon}
      title={title}
      aria-label={ariaLabel ?? label}
      aria-pressed={ariaPressed}
      aria-current={ariaCurrent ? 'step' : undefined}
      aria-haspopup={dropdown ? 'menu' : undefined}
      disabled={disabled}
      data-testid={testId}
      onClick={onClick}
    >
      <span className="pr-btn-icon">
        <Icon name={icon} size={18} />
        {badge}
      </span>
      <span className="pr-btn-label">
        {label}
        {dropdown && <span className="pr-caret">▾</span>}
      </span>
    </button>
  );
}

const SHEET_STEPS: ReadonlyArray<{ id: SheetKind; testId: string; label: string; icon: IconName; tip: string }> = [
  { id: 'data', testId: 'workflow-step-data', label: 'Data', icon: 'table', tip: 'Go to this panel’s data table (Alt+1)' },
  { id: 'results', testId: 'workflow-step-analyze', label: 'Results', icon: 'analysis', tip: 'Go to this panel’s analysis results (Alt+2)' },
  { id: 'graph', testId: 'workflow-step-plot', label: 'Graph', icon: 'graph', tip: 'Go to this panel’s graph (Alt+3)' },
  { id: 'figure', testId: 'workflow-step-compose', label: 'Figure', icon: 'figure', tip: 'Go to the multi-panel figure (Alt+4)' },
];

/**
 * Prism-style application header: classic menu bar + labeled ribbon toolbar.
 * (Keeps the `top-toolbar` test id and toolbar test ids used by smoke tests.)
 */
export function TopToolbar({ onOpenCommandPalette }: TopToolbarProps = {}) {
  const s = useStudio();
  const ui = useProjectUi();
  const ex = useExportActions();
  const [openMenu, setOpenMenu] = useState<OpenMenu>(null);
  const menusRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!openMenu) return;
    const onPointerDown = (e: MouseEvent) => {
      if (menusRef.current && !menusRef.current.contains(e.target as Node)) setOpenMenu(null);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpenMenu(null);
    };
    window.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [openMenu]);

  const triggerCommandPalette = () => {
    setOpenMenu(null);
    if (onOpenCommandPalette) onOpenCommandPalette();
    else window.dispatchEvent(new CustomEvent('sigcurve:open-command-palette'));
  };

  const toolModal = (m: 'verify-math' | 'code-eject' | 'methods' | 'notion' | 'agent-hub' | 'audit-log') => {
    setOpenMenu(null);
    s.setActiveModal(m);
  };

  const deleteCurrentSheet = () => {
    if (!s.activeId) return;
    switch (s.section) {
      case 'tables':
        s.deleteTable(s.activeId);
        break;
      case 'transforms':
        s.deleteTransform(s.activeId);
        break;
      case 'analyses':
        s.deleteAnalysis(s.activeId);
        break;
      case 'graphs':
        s.deletePlot(s.activeId);
        break;
      case 'layouts':
        s.deleteLayout(s.activeId);
        break;
    }
  };

  const panelTable = ui.currentPanel?.table ?? s.activeTable;
  const isData = s.section === 'tables' || s.section === 'graphs';

  const header = (
    <>
      {s.handoffMeta && (
        <span
          className="sc-handoff-pill"
          data-testid="suite-handoff-badge"
          role="status"
          aria-label={`Linked to ${s.handoffMeta.sourceApp}`}
          title={`Linked live with ${s.handoffMeta.sourceApp}${s.handoffMeta.sourceVersion ? ` v${s.handoffMeta.sourceVersion}` : ''} · Last synced ${formatHandoffSyncTime(s.handoffMeta.lastSyncedAt)} (${s.handoffMeta.lastSyncedAt})${s.handoffMeta.studyTitle ? ` · ${s.handoffMeta.studyTitle}` : ''}`}
        >
          <span className="sc-handoff-dot" aria-hidden="true" />
          <span className="sc-handoff-label">Linked: {s.handoffMeta.sourceApp}</span>
        </span>
      )}
      <button
        type="button"
        className="pm-icon-btn"
        data-testid="theme-toggle"
        title={s.theme === 'light' ? 'Switch to dark mode' : 'Switch to light mode'}
        aria-label={s.theme === 'light' ? 'Switch to dark mode' : 'Switch to light mode'}
        onClick={() => s.setTheme(s.theme === 'light' ? 'dark' : 'light')}
      >
        <Icon name={s.theme === 'light' ? 'moon' : 'sun'} size={13} />
      </button>
    </>
  );

  return (
    <header className="sc-toolbar pr-header" data-testid="top-toolbar">
      <MenuBar right={header} />

      <div className="pr-ribbon" ref={menusRef} role="toolbar" aria-label="Toolbar">
        <button
          type="button"
          className="pr-btn pr-drawer sc-drawer-btn sc-drawer-btn-navigator"
          aria-label="Toggle Navigator"
          title="Show or hide the project navigator"
          onClick={() => s.setOpenDrawer(s.openDrawer === 'navigator' ? 'none' : 'navigator')}
        >
          <span className="pr-btn-icon">
            <Icon name="sidebar" size={18} />
          </span>
          <span className="pr-btn-label">Navigator</span>
        </button>

        <RibbonGroup label="File">
          <RibbonButton icon="file-plus" label="New" title="New project (Ctrl+N)" onClick={ui.newProject} testId="ribbon-new-project" />
          <RibbonButton icon="folder-open" label="Open" title="Open a project or data file (Ctrl+O)" onClick={() => ui.openProject()} testId="ribbon-open" />
          <RibbonButton
            icon="save"
            label="Save"
            title={`Save project (Ctrl+S)${s.isDirty ? ' — unsaved changes' : ''}`}
            onClick={() => void ui.saveProject(false)}
            testId="ribbon-save"
            badge={s.isDirty ? <span className="pr-dirty-dot" aria-hidden /> : undefined}
          />
        </RibbonGroup>

        <RibbonGroup label="Sheet">
          <RibbonButton icon="figure" label="Figure" title="New figure" onClick={ui.newFigure} testId="ribbon-new-figure" ariaLabel="New Figure" />
          <RibbonButton
            icon="panel"
            label="Panel"
            title={`New panel with its own data table${ui.currentFigure ? ` in “${ui.currentFigure.layout.name}”` : ''}`}
            onClick={() => ui.newPanel()}
            testId="ribbon-new-panel"
            ariaLabel="New Panel"
          />
          <RibbonButton icon="trash" label="Delete" title="Delete the current sheet" onClick={deleteCurrentSheet} disabled={!s.activeId} testId="ribbon-delete-sheet" />
        </RibbonGroup>

        <RibbonGroup label="Go to" testId="workflow-bar">
          {SHEET_STEPS.map((step) => (
            <RibbonButton
              key={step.id}
              icon={step.icon}
              label={step.label}
              title={step.tip}
              active={ui.activeSheet === step.id}
              ariaCurrent={ui.activeSheet === step.id}
              onClick={() => {
                setOpenMenu(null);
                ui.goToSheet(step.id);
              }}
              testId={step.testId}
            />
          ))}
        </RibbonGroup>

        <RibbonGroup label="Undo">
          <RibbonButton icon="undo" label="Undo" title={`Undo (Ctrl+Z) · ${s.undoCount} step${s.undoCount === 1 ? '' : 's'}`} onClick={s.undo} disabled={!s.canUndo} testId="undo-btn" />
          <RibbonButton icon="redo" label="Redo" title={`Redo (Ctrl+Y) · ${s.redoCount} step${s.redoCount === 1 ? '' : 's'}`} onClick={s.redo} disabled={!s.canRedo} testId="redo-btn" />
        </RibbonGroup>

        <RibbonGroup label="Analysis">
          <RibbonButton icon="analysis" label="Analyze" title="Analyze this data (t-test, ANOVA, curve fit…)" onClick={() => s.setActiveModal('analyze')} testId="toolbar-analyze-btn" />
          <RibbonButton
            icon="wand"
            label="Auto"
            title="Auto-analyze this data table"
            onClick={() => s.runAutoAnalyze(panelTable?.id)}
            disabled={!panelTable}
            testId="ribbon-auto-analyze"
          />
        </RibbonGroup>

        <RibbonGroup label="Change">
          <RibbonButton
            icon="layout"
            label="Side by side"
            title="Show data and graph side by side (Ctrl+\)"
            ariaLabel="Toggle Live Split View (⌘\)"
            ariaPressed={s.splitView}
            active={s.splitView && isData}
            onClick={() => {
              setOpenMenu(null);
              s.toggleSplitView();
            }}
            testId="toolbar-split-btn"
          />
          <RibbonButton icon="copy" label="Copy style" title="Copy this graph’s style" onClick={() => s.copyPlotStyle()} disabled={!s.activePlot} testId="ribbon-copy-style" />
          <RibbonButton
            icon="palette"
            label="Paste style"
            title="Apply the copied style to this graph"
            onClick={() => s.activePlot && s.applyCopiedPlotStyle(s.activePlot.id)}
            disabled={!s.copiedPlotStyle || !s.activePlot}
            testId="ribbon-paste-style"
          />
        </RibbonGroup>

        <RibbonGroup label="Import / Export">
          <RibbonButton
            icon="upload"
            label="Import"
            title="Import lab instrument files, Prism .pzfx / .prism, Excel or CSV"
            ariaLabel="Import data or workspace"
            onClick={() => {
              setOpenMenu(null);
              s.setActiveModal('import-wizard');
            }}
            testId="toolbar-import-btn"
          />
          <RibbonButton
            icon="table"
            label="Excel"
            title="Import Excel: go through every sheet and pull out the columns or rows you choose, by title or position"
            ariaLabel="Import Excel by picking sheets and columns"
            onClick={() => {
              setOpenMenu(null);
              ui.importExcel();
            }}
            testId="ribbon-import-excel"
          />
          <div className="sc-popover-wrap">
            <RibbonButton
              icon="download"
              label="Export"
              title="Export graph or figure (SVG, PDF, PNG, TIFF, JPEG) or data tables"
              ariaLabel="Export figure or workspace"
              dropdown
              active={openMenu === 'export'}
              onClick={() => setOpenMenu((p) => (p === 'export' ? null : 'export'))}
              testId="toolbar-export-btn"
            />
            {openMenu === 'export' && (
              <div className="sc-popover-menu pr-popover" role="menu" data-testid="toolbar-export-menu">
                <div className="sc-popover-label">{ex.graph ? `Graph — ${ex.graph.name}` : 'Graph'}</div>
                {(['svg', 'pdf', 'png300', 'tiff600'] as const).map((f) => (
                  <button
                    key={`g-${f}`}
                    type="button"
                    role="menuitem"
                    className="sc-popover-item"
                    data-testid={`export-menu-${f === 'png300' ? 'png' : f === 'tiff600' ? 'tiff' : f}`}
                    disabled={s.workspace.plots.length === 0}
                    onClick={() => {
                      setOpenMenu(null);
                      ex.exportGraph(f);
                    }}
                  >
                    <span>{f === 'svg' ? 'SVG vector' : f === 'pdf' ? 'PDF vector' : f === 'png300' ? 'PNG 300 DPI' : 'TIFF 600 DPI'}</span>
                  </button>
                ))}
                <button
                  type="button"
                  role="menuitem"
                  className="sc-popover-item"
                  data-testid="export-menu-graph-picture"
                  title="PNG, TIFF or JPEG at any resolution"
                  disabled={s.workspace.plots.length === 0}
                  onClick={() => {
                    setOpenMenu(null);
                    openPictureExport('graph');
                  }}
                >
                  <span>PNG, TIFF or JPEG at any resolution…</span>
                </button>
                <div className="sc-popover-sep" />
                <div className="sc-popover-label">{ex.figure ? `Figure — ${ex.figure.name}` : 'Figure'}</div>
                {(['svg', 'pdf', 'png300', 'tiff600'] as const).map((f) => (
                  <button
                    key={`f-${f}`}
                    type="button"
                    role="menuitem"
                    className="sc-popover-item"
                    disabled={s.workspace.layouts.length === 0}
                    onClick={() => {
                      setOpenMenu(null);
                      ex.exportFigure(f);
                    }}
                  >
                    <span>{f === 'svg' ? 'SVG vector' : f === 'pdf' ? 'PDF vector' : f === 'png300' ? 'PNG 300 DPI' : 'TIFF 600 DPI'}</span>
                  </button>
                ))}
                <button
                  type="button"
                  role="menuitem"
                  className="sc-popover-item"
                  data-testid="export-menu-figure-picture"
                  title="PNG, TIFF or JPEG at any resolution"
                  disabled={s.workspace.layouts.length === 0}
                  onClick={() => {
                    setOpenMenu(null);
                    openPictureExport('figure');
                  }}
                >
                  <span>PNG, TIFF or JPEG at any resolution…</span>
                </button>
                <div className="sc-popover-sep" />
                <div className="sc-popover-label">Data tables</div>
                <button type="button" role="menuitem" className="sc-popover-item" data-testid="export-menu-pzfx" onClick={() => { setOpenMenu(null); ex.exportTables('pzfx'); }}>
                  <span>Prism 5–9 (.pzfx)</span>
                </button>
                <button type="button" role="menuitem" className="sc-popover-item" data-testid="export-menu-prism" onClick={() => { setOpenMenu(null); ex.exportTables('prism'); }}>
                  <span>Prism 10 (.prism)</span>
                </button>
                <button type="button" role="menuitem" className="sc-popover-item" onClick={() => { setOpenMenu(null); ex.exportTables('xlsx'); }}>
                  <span>Excel (.xlsx)</span>
                </button>
              </div>
            )}
          </div>
        </RibbonGroup>

        <RibbonGroup label="Tools">
          <RibbonButton
            icon="sparkle"
            label="Assistant"
            title="AI assistant & reviewer (Shift+Ctrl+A)"
            ariaLabel="AI Science Assistant & Reviewer #2 (⇧⌘A)"
            ariaPressed={s.assistantOpen}
            active={s.assistantOpen}
            onClick={() => {
              setOpenMenu(null);
              s.toggleAssistant();
            }}
            testId="toolbar-assistant-btn"
            badge={
              s.agentPulseActive || s.wsStatus === 'connected' ? (
                <span className={`sc-agent-dot pr-agent-dot ${s.agentPulseActive ? 'pulsing' : ''}`} data-testid="assistant-agent-pulse" aria-hidden />
              ) : undefined
            }
          />
          <RibbonButton icon="search" label="Commands" title="Search all commands (Ctrl+K)" ariaLabel="Quick Actions (⌘K)" onClick={triggerCommandPalette} testId="toolbar-cmdk-btn" />
          <div className="sc-popover-wrap">
            <RibbonButton
              icon="cpu"
              label="More"
              title="Methods text, verify math, R/Python code, ELN, agent hub, audit log"
              ariaLabel="Studio Tools"
              dropdown
              active={openMenu === 'tools'}
              onClick={() => setOpenMenu((p) => (p === 'tools' ? null : 'tools'))}
              testId="toolbar-tools-btn"
            />
            {openMenu === 'tools' && (
              <div className="sc-popover-menu pr-popover" role="menu" data-testid="toolbar-tools-menu">
                <button type="button" role="menuitem" className="sc-popover-item" data-testid="toolbar-methods-btn" onClick={() => toolModal('methods')}>
                  <span>Methods text</span>
                </button>
                <button type="button" role="menuitem" className="sc-popover-item" data-testid="toolbar-verify-btn" onClick={() => toolModal('verify-math')}>
                  <span>Verify math</span>
                </button>
                <button type="button" role="menuitem" className="sc-popover-item" data-testid="toolbar-code-btn" onClick={() => toolModal('code-eject')}>
                  <span>R / Python code</span>
                </button>
                <div className="sc-popover-sep" />
                <button type="button" role="menuitem" className="sc-popover-item" data-testid="toolbar-notion-btn" onClick={() => toolModal('notion')}>
                  <span>ELN / Notion</span>
                </button>
                <button type="button" role="menuitem" className="sc-popover-item" data-testid="toolbar-agent-btn" onClick={() => toolModal('agent-hub')}>
                  <span>Agent hub (MCP)</span>
                </button>
                <button type="button" role="menuitem" className="sc-popover-item" data-testid="toolbar-audit-btn" onClick={() => toolModal('audit-log')}>
                  <span>Audit log</span>
                  <span className="sc-section-muted">{s.workspace.provenance.length}</span>
                </button>
              </div>
            )}
          </div>
        </RibbonGroup>

        <RibbonGroup label="Help">
          <RibbonButton
            icon="help"
            label="Help"
            title="Quick guide & shortcuts (?)"
            ariaLabel="Quick Guide & Shortcuts (?)"
            active={s.activeModal === 'help-guide'}
            onClick={() => {
              setOpenMenu(null);
              s.setActiveModal(s.activeModal === 'help-guide' ? null : 'help-guide');
            }}
            testId="toolbar-help-btn"
          />
        </RibbonGroup>

        <span className="pr-spacer" />

        <button
          type="button"
          className="pr-btn pr-drawer sc-drawer-btn sc-drawer-btn-inspector"
          aria-label="Toggle Inspector"
          title="Show or hide the inspector"
          onClick={() => s.setOpenDrawer(s.openDrawer === 'inspector' ? 'none' : 'inspector')}
        >
          <span className="pr-btn-icon">
            <Icon name="sliders" size={18} />
          </span>
          <span className="pr-btn-label">Inspector</span>
        </button>
      </div>
    </header>
  );
}
