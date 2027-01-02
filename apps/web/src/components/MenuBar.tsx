import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { useExportActions } from '../store/exportActions';
import { useProjectUi } from '../store/projectUi';
import { clearRecentProjects, listRecentProjects, noRecentProjects, subscribeRecentProjects } from '../store/recentProjects';
import { useStudio, type FontPreset } from '../store/workspaceStore';
import { openTraceImport } from '../store/traceUi';
import { pickCytometryFiles } from '../store/cytometryUi';
import { openEarlierVersions } from './modals/EarlierVersionsDialog';
import { openPictureExport } from './PictureExport';
import { openFrameStripDialog } from '../store/frameStrip';
import { AppLogoMark } from './UI';
import { DepositionDialog } from './modals/DepositionDialog';
import { ProjectCheckDialog } from './modals/ProjectCheckDialog';
import { LabTemplateDialog } from './modals/LabTemplateDialog';
import { graphTypesForTable, type TableGraphType } from '@sigcurve/stat-core';

/** Insert ▸ New Graph of This Data As ▸ … */
const GRAPH_AS_LABEL: Record<TableGraphType, string> = {
  graph: 'Graph',
  heatmap: 'Heatmap',
  volcano: 'Volcano plot',
  forest: 'Forest plot',
  spectrum: 'Mass spectrum',
  raster: 'Event raster',
};

export interface MenuItem {
  label?: string;
  shortcut?: string;
  onSelect?: () => void;
  disabled?: boolean;
  checked?: boolean;
  submenu?: MenuItem[];
  separator?: boolean;
  testId?: string;
}

interface MenuDef {
  id: string;
  label: string;
  items: MenuItem[];
}

const IS_MAC = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform ?? '');
const MOD = IS_MAC ? '⌘' : 'Ctrl+';
const SHIFT = IS_MAC ? '⇧' : 'Shift+';

function MenuList({
  items,
  onDone,
  nested,
}: {
  items: MenuItem[];
  onDone: () => void;
  nested?: boolean;
}) {
  const [openSub, setOpenSub] = useState<number | null>(null);
  /** Pressed with a finger: a second press on an open submenu closes it. */
  const touched = useRef(false);
  return (
    <div className={`pm-menu ${nested ? 'pm-submenu' : ''}`} role="menu" onPointerDown={(e) => (touched.current = e.pointerType === 'touch')}>
      {items.map((item, i) => {
        if (item.separator) return <div key={`sep-${i}`} className="pm-sep" role="separator" />;
        const hasSub = Boolean(item.submenu && item.submenu.length > 0);
        return (
          <div
            key={`${item.label}-${i}`}
            className="pm-item-wrap"
            onPointerEnter={(e) => e.pointerType !== 'touch' && setOpenSub(hasSub ? i : null)}
          >
            <button
              type="button"
              role="menuitem"
              className={`pm-item ${openSub === i ? 'open' : ''}`}
              disabled={item.disabled || (!item.onSelect && !hasSub)}
              data-testid={item.testId}
              aria-haspopup={hasSub ? 'menu' : undefined}
              aria-checked={item.checked}
              onClick={() => {
                if (hasSub) {
                  setOpenSub((now) => (touched.current && now === i ? null : i));
                  return;
                }
                onDone();
                item.onSelect?.();
              }}
            >
              <span className="pm-check">{item.checked ? '✓' : ''}</span>
              <span className="pm-label">{item.label}</span>
              <span className="pm-shortcut">{hasSub ? '▸' : (item.shortcut ?? '')}</span>
            </button>
            {hasSub && openSub === i && <MenuList items={item.submenu!} onDone={onDone} nested />}
          </div>
        );
      })}
    </div>
  );
}

export function MenuBar({ right }: { right?: ReactNode }) {
  const s = useStudio();
  const ui = useProjectUi();
  const ex = useExportActions();
  const [open, setOpen] = useState<string | null>(null);
  const [depositionOpen, setDepositionOpen] = useState(false);
  const [checkOpen, setCheckOpen] = useState(false);
  // Project files opened or saved lately on this computer (none where a file cannot be opened again).
  const recents = useSyncExternalStore(subscribeRecentProjects, listRecentProjects, noRecentProjects);
  const [templateOpen, setTemplateOpen] = useState(false);
  const barRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (barRef.current && !barRef.current.contains(e.target as Node)) setOpen(null);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(null);
    };
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const close = () => setOpen(null);
  const ws = s.workspace;
  const panel = ui.currentPanel;
  const figure = ui.currentFigure;
  // Other graph types the current table can be drawn as.
  const graphAsTypes = graphTypesForTable(panel?.table ?? s.activeTable ?? undefined).filter((t) => t !== 'graph');

  // The panel picked on a figure page, for Edit ▸ Duplicate Selected Panel.
  const pickedPanelId = s.section === 'layouts' && s.selectedElement?.kind === 'panel' ? s.selectedElement.id : undefined;

  // Current "sheet" for Edit ▸ Rename / Duplicate / Delete.
  const sheetLabel =
    s.section === 'tables'
      ? 'Data Table'
      : s.section === 'graphs'
        ? 'Graph'
        : s.section === 'layouts'
          ? 'Figure'
          : s.section === 'transforms'
            ? 'Transform'
            : 'Results';
  const hasSheet = Boolean(s.activeId);
  const deleteSheet = () => {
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
  const renameSheet = () => {
    window.dispatchEvent(new CustomEvent('sigcurve:rename-active-sheet'));
  };

  const figureTarget = figure?.layout ?? ws.layouts[0];
  const placeableGraphs = ws.plots;

  const fonts: Array<{ id: FontPreset; label: string }> = [
    { id: 'native', label: 'Native UI' },
    { id: 'plex', label: 'IBM Plex' },
    { id: 'source', label: 'Source Sans' },
    { id: 'publication', label: 'Helvetica' },
  ];

  const menus: MenuDef[] = [
    {
      id: 'file',
      label: 'File',
      items: [
        { label: 'New Project…', shortcut: `${MOD}N`, onSelect: ui.newProject, testId: 'menu-file-new' },
        { label: 'Open…', shortcut: `${MOD}O`, onSelect: () => ui.openProject(), testId: 'menu-file-open' },
        ...(recents.length > 0
          ? [
              {
                label: 'Open Recent',
                testId: 'menu-file-open-recent',
                submenu: [
                  ...recents.map((r) => ({
                    label: r.name,
                    onSelect: () =>
                      void ui.openRecentProject(r.id).then((problem) => {
                        if (problem) s.notify(problem.message);
                      }),
                  })),
                  { separator: true as const },
                  { label: 'Clear List', onSelect: () => void clearRecentProjects(), testId: 'menu-file-clear-recent' },
                ],
              },
            ]
          : []),
        {
          label: 'Open Example…',
          onSelect: () => ui.guardUnsaved(() => ui.openWelcome('startup', null, 'samples', true)),
        },
        { separator: true },
        { label: 'Save', shortcut: `${MOD}S`, onSelect: () => void ui.saveProject(false), testId: 'menu-file-save' },
        { label: 'Save As…', shortcut: `${SHIFT}${MOD}S`, onSelect: () => void ui.saveProject(true), testId: 'menu-file-save-as' },
        { label: 'Earlier Versions…', onSelect: openEarlierVersions, testId: 'menu-file-earlier-versions' },
        { separator: true },
        { label: 'Import Data…', onSelect: () => s.setActiveModal('import-wizard'), testId: 'menu-file-import' },
        { label: 'Import Excel (Pick Sheets & Columns)…', onSelect: ui.importExcel, testId: 'menu-file-import-excel' },
        { label: 'Import Recordings (ABF, Suite2p, Traces)…', onSelect: () => openTraceImport(), testId: 'menu-file-import-traces' },
        { label: 'Import Flow Cytometry (FCS)…', onSelect: pickCytometryFiles, testId: 'menu-file-import-fcs' },
        {
          label: 'Export Graph',
          disabled: ws.plots.length === 0,
          submenu: [
            { label: 'SVG (editable vector)', onSelect: () => ex.exportGraph('svg') },
            { label: 'PDF (vector)', onSelect: () => ex.exportGraph('pdf') },
            { label: 'PNG (300 dpi)', onSelect: () => ex.exportGraph('png300') },
            { label: 'TIFF (600 dpi)', onSelect: () => ex.exportGraph('tiff600') },
            { label: 'TIFF (1200 dpi, line art)', onSelect: () => ex.exportGraph('tiff1200') },
            { label: 'JPEG (300 dpi)', onSelect: () => ex.exportGraph('jpeg300') },
            { label: 'Picture at Another Resolution…', onSelect: () => openPictureExport('graph'), testId: 'menu-export-graph-picture' },
          ],
        },
        {
          label: 'Export Figure',
          disabled: ws.layouts.length === 0,
          submenu: [
            { label: 'SVG (editable vector)', onSelect: () => ex.exportFigure('svg') },
            { label: 'PDF (vector)', onSelect: () => ex.exportFigure('pdf') },
            { label: 'PNG (300 dpi)', onSelect: () => ex.exportFigure('png300') },
            { label: 'TIFF (300 dpi)', onSelect: () => ex.exportFigure('tiff300') },
            { label: 'TIFF (600 dpi)', onSelect: () => ex.exportFigure('tiff600') },
            { label: 'TIFF (1200 dpi, line art)', onSelect: () => ex.exportFigure('tiff1200') },
            { label: 'JPEG (300 dpi)', onSelect: () => ex.exportFigure('jpeg300') },
            { label: 'Picture at Another Resolution…', onSelect: () => openPictureExport('figure'), testId: 'menu-export-figure-picture' },
          ],
        },
        {
          label: 'Export Data Tables',
          disabled: ws.tables.length === 0,
          submenu: [
            { label: 'Prism 5–9 (.pzfx)', onSelect: () => ex.exportTables('pzfx') },
            { label: 'Prism 10 (.prism)', onSelect: () => ex.exportTables('prism') },
            { label: 'Excel (.xlsx)', onSelect: () => ex.exportTables('xlsx') },
          ],
        },
        { label: 'Check Project…', onSelect: () => setCheckOpen(true), testId: 'menu-file-check' },
        { label: 'Lab Template…', onSelect: () => setTemplateOpen(true), testId: 'menu-file-template' },
        { label: 'Deposition Package (.zip)…', onSelect: () => setDepositionOpen(true), testId: 'menu-file-deposition' },
        { label: 'Publish to ELN / Notion…', shortcut: `${SHIFT}${MOD}E`, onSelect: () => s.setActiveModal('notion') },
        { separator: true },
        { label: 'Close Project', onSelect: ui.closeProject, testId: 'menu-file-close' },
      ],
    },
    {
      id: 'edit',
      label: 'Edit',
      items: [
        { label: 'Undo', shortcut: `${MOD}Z`, disabled: !s.canUndo, onSelect: s.undo },
        { label: 'Redo', shortcut: IS_MAC ? '⇧⌘Z' : 'Ctrl+Y', disabled: !s.canRedo, onSelect: s.redo },
        { separator: true },
        { label: `Rename ${sheetLabel}…`, disabled: !hasSheet, onSelect: renameSheet },
        {
          label: `Duplicate ${sheetLabel}`,
          disabled: !hasSheet,
          onSelect: () => s.duplicateEntity(s.section, s.activeId),
        },
        // On a figure: the picked panel, copied into the figure (a graph with its own groups and analyses).
        ...(s.section === 'layouts'
          ? [
              {
                label: 'Duplicate Selected Panel',
                disabled: !pickedPanelId,
                onSelect: () => pickedPanelId && s.duplicatePanel(s.activeId, pickedPanelId),
                testId: 'menu-edit-duplicate-panel',
              },
            ]
          : []),
        { label: `Delete ${sheetLabel}`, disabled: !hasSheet, onSelect: deleteSheet },
        { separator: true },
        // onto the clipboard, to paste into a slide, a document or a message
        { label: 'Copy Graph', disabled: !ex.graph, onSelect: () => ex.copyGraph('picture'), testId: 'menu-edit-copy-graph' },
        { label: 'Copy Figure', disabled: !ex.figure, onSelect: () => ex.copyFigure('picture'), testId: 'menu-edit-copy-figure' },
        {
          label: 'Copy as SVG Drawing',
          disabled: !ex.graph && !ex.figure,
          submenu: [
            { label: 'Graph', disabled: !ex.graph, onSelect: () => ex.copyGraph('drawing'), testId: 'menu-edit-copy-graph-svg' },
            { label: 'Figure', disabled: !ex.figure, onSelect: () => ex.copyFigure('drawing'), testId: 'menu-edit-copy-figure-svg' },
          ],
        },
        { separator: true },
        { label: 'Copy Graph Style', disabled: !s.activePlot, onSelect: () => s.copyPlotStyle() },
        {
          label: 'Paste Graph Style',
          disabled: !s.copiedPlotStyle || !s.activePlot,
          onSelect: () => s.activePlot && s.applyCopiedPlotStyle(s.activePlot.id),
        },
        {
          label: 'Paste Graph Style to All Graphs',
          disabled: !s.copiedPlotStyle,
          onSelect: () => s.applyCopiedPlotStyle('all'),
        },
      ],
    },
    {
      id: 'view',
      label: 'View',
      items: [
        { label: 'Navigator', checked: !ui.navigatorHidden, onSelect: ui.toggleNavigator },
        { label: 'Inspector', checked: !ui.inspectorHidden, onSelect: ui.toggleInspector },
        { separator: true },
        {
          label: 'Data + Graph Side by Side',
          shortcut: `${MOD}\\`,
          checked: s.splitView,
          onSelect: s.toggleSplitView,
        },
        { separator: true },
        { label: 'Dark Mode', checked: s.theme === 'dark', onSelect: () => s.setTheme(s.theme === 'dark' ? 'light' : 'dark') },
        { label: 'Colorful Interface', checked: s.look === 'colour', onSelect: () => s.setLook(s.look === 'colour' ? 'plain' : 'colour') },
        {
          label: 'Interface Font',
          submenu: fonts.map((f) => ({
            label: f.label,
            checked: s.fontPreset === f.id,
            onSelect: () => s.setFontPreset(f.id),
          })),
        },
      ],
    },
    {
      id: 'insert',
      label: 'Insert',
      items: [
        { label: 'New Figure', onSelect: ui.newFigure, testId: 'menu-insert-figure' },
        {
          label: figureTarget ? `New Panel in “${figureTarget.name}”…` : 'New Panel…',
          onSelect: () => ui.newPanel(),
          testId: 'menu-insert-panel',
        },
        {
          label: 'Image (Blot, Gel, Micrograph)…',
          onSelect: () => ui.addPicture(figureTarget?.id ?? null),
          testId: 'menu-insert-image',
        },
        {
          label: 'Fluorescence Channels (Merge, Split)…',
          onSelect: () => ui.addPicture(figureTarget?.id ?? null, 'channels'),
          testId: 'menu-insert-channels',
        },
        {
          label: 'Frame Strip from a Stack…',
          onSelect: () => openFrameStripDialog(figureTarget?.id ?? null),
          testId: 'menu-insert-frame-strip',
        },
        {
          label: 'Diagram (SVG, PDF, AI, EMF)…',
          onSelect: () => ui.addPicture(figureTarget?.id ?? null),
          testId: 'menu-insert-diagram',
        },
        {
          label: 'Chemical Structure (SMILES, MOL)…',
          onSelect: () => ui.addPicture(figureTarget?.id ?? null, 'structure'),
          testId: 'menu-insert-structure',
        },
        {
          label: 'Schematic',
          onSelect: () => ui.addPicture(figureTarget?.id ?? null, 'schematic'),
          testId: 'menu-insert-schematic',
        },
        {
          label: 'Place Existing Graph in Figure',
          disabled: !figureTarget || placeableGraphs.length === 0,
          submenu: placeableGraphs.map((p) => ({
            label: p.name,
            onSelect: () => figureTarget && s.addPlotToFigure(figureTarget.id, p.id),
          })),
        },
        { separator: true },
        {
          label: 'New Graph of This Data',
          disabled: !(panel?.table ?? s.activeTable),
          onSelect: () => {
            const t = panel?.table ?? s.activeTable;
            if (t) s.addPlot(t.id);
          },
        },
        {
          label: 'New Graph of This Data As',
          testId: 'menu-insert-graph-as',
          disabled: graphAsTypes.length === 0,
          submenu: graphAsTypes.map((type) => ({
            label: GRAPH_AS_LABEL[type],
            testId: `menu-insert-graph-as-${type}`,
            onSelect: () => {
              const t = panel?.table ?? s.activeTable;
              if (t) s.addPlot(t.id, { graphType: type });
            },
          })),
        },
        {
          label: 'New Transform of This Data',
          disabled: !(panel?.table ?? s.activeTable),
          onSelect: () => {
            const t = panel?.table ?? s.activeTable;
            if (t) s.addTransform(t.id);
          },
        },
        { label: 'New Analysis…', onSelect: () => s.setActiveModal('analyze') },
        { separator: true },
        { label: 'New Data Table (not in a figure)…', onSelect: () => s.setActiveModal('new-table') },
      ],
    },
    {
      id: 'analysis',
      label: 'Analysis',
      items: [
        { label: 'Analyze…', onSelect: () => s.setActiveModal('analyze'), testId: 'menu-analysis-analyze' },
        {
          label: 'Auto-Analyze This Data',
          disabled: !(panel?.table ?? s.activeTable),
          onSelect: () => s.runAutoAnalyze((panel?.table ?? s.activeTable)?.id),
        },
        { separator: true },
        { label: 'Methods Text…', onSelect: () => s.setActiveModal('methods') },
        { label: 'Verify Math…', onSelect: () => s.setActiveModal('verify-math') },
        { label: 'Export R / Python Code…', onSelect: () => s.setActiveModal('code-eject') },
        { separator: true },
        { label: 'Audit Log…', onSelect: () => s.setActiveModal('audit-log') },
      ],
    },
    {
      id: 'window',
      label: 'Window',
      items: [
        { label: 'Go to Data Table', shortcut: 'Alt+1', onSelect: () => ui.goToSheet('data') },
        { label: 'Go to Results', shortcut: 'Alt+2', onSelect: () => ui.goToSheet('results') },
        { label: 'Go to Graph', shortcut: 'Alt+3', onSelect: () => ui.goToSheet('graph') },
        { label: 'Go to Figure', shortcut: 'Alt+4', onSelect: () => ui.goToSheet('figure') },
        { separator: true },
        { label: 'AI Assistant', shortcut: `${SHIFT}${MOD}A`, checked: s.assistantOpen, onSelect: s.toggleAssistant },
        { label: 'Agent Hub (MCP)…', onSelect: () => s.setActiveModal('agent-hub') },
        {
          label: 'Command Palette…',
          shortcut: `${MOD}K`,
          onSelect: () => window.dispatchEvent(new CustomEvent('sigcurve:open-command-palette')),
        },
      ],
    },
    {
      id: 'help',
      label: 'Help',
      items: [
        { label: 'Quick Guide & Shortcuts', shortcut: '?', onSelect: () => s.setActiveModal('help-guide') },
        { separator: true },
        { label: 'Licenses…', onSelect: () => s.setActiveModal('licenses') },
      ],
    },
  ];

  return (
    <div className="pm-bar" ref={barRef} data-testid="menu-bar">
      <span className="pm-app-icon" aria-hidden>
        <AppLogoMark size={16} />
      </span>
      <nav className="pm-menus" role="menubar" aria-label="Application menu">
        {menus.map((m) => (
          <div key={m.id} className="pm-top-wrap">
            <button
              type="button"
              role="menuitem"
              className={`pm-top ${open === m.id ? 'open' : ''}`}
              data-testid={`menu-${m.id}`}
              aria-haspopup="menu"
              aria-expanded={open === m.id}
              onMouseDown={(e) => {
                e.preventDefault();
                setOpen((cur) => (cur === m.id ? null : m.id));
              }}
              // a finger does not point before it presses: its press alone opens another menu
              onPointerEnter={(e) => {
                if (e.pointerType !== 'touch' && open && open !== m.id) setOpen(m.id);
              }}
            >
              {m.label}
            </button>
            {open === m.id && <MenuList items={m.items} onDone={close} />}
          </div>
        ))}
      </nav>
      <div className="pm-title" title={s.projectFileName ?? undefined}>
        <span className="pm-title-name">{ui.projectTitle}</span>
        {s.isDirty && <span className="pm-dirty" title="Unsaved changes">•</span>}
        <span className="pm-title-app">— Panelwise</span>
      </div>
      <div className="pm-right">{right}</div>
      {depositionOpen && <DepositionDialog close={() => setDepositionOpen(false)} />}
      {checkOpen && <ProjectCheckDialog close={() => setCheckOpen(false)} />}
      {templateOpen && <LabTemplateDialog close={() => setTemplateOpen(false)} />}
    </div>
  );
}
