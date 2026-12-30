import { useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import {
  countActiveExclusions,
  type AnalysisNode,
  type DataTable,
  type WorkspaceNote,
} from '@sigcurve/stat-core';
import { useProjectUi } from '../store/projectUi';
import { panelContentName, TABLE_KIND_LABEL, type PanelNode } from '../store/projectTree';
import { useStudio, type StudioSection } from '../store/workspaceStore';
import { Icon, type IconName } from './UI';
import { TraceNavigatorFolder } from './traces/TraceNavigatorFolder';
import { pictureSize, unusedPictures } from '../store/fluorescence';
import { closePictureEditor, openPictureEditor, useOpenPicture } from '../store/pictureEditor';

function formatTableBadge(table: DataTable): string {
  switch (table.kind) {
    case 'xy':
      return `n=${table.xValues.length}`;
    case 'column': {
      const total = table.columns.reduce(
        (acc, c) => acc + c.values.filter((v) => typeof v === 'number' && Number.isFinite(v)).length,
        0,
      );
      return `n=${total}`;
    }
    case 'grouped':
      return `${table.rowLabels.length}×${table.groups.length}`;
    case 'nested':
      return `n=${table.groups.reduce((acc, g) => acc + g.replicates.length, 0)}`;
    case 'survival':
      return `n=${table.arms.reduce((acc, a) => acc + a.times.length, 0)}`;
    case 'contingency':
      return `${table.rowLabels.length}×${table.columns.length}`;
    case 'parts_of_whole':
      return `n=${table.slices.length}`;
    case 'multiple_variables':
      return `n=${table.columns[0]?.values.length ?? 0}`;
  }
}

function formatAnalysisBadge(analysis: AnalysisNode): string {
  const { spec } = analysis;
  switch (spec.kind) {
    case 'nonlinear_regression': {
      const eq = spec.equationId.toLowerCase();
      if (eq.includes('5pl')) return '5PL';
      if (eq.includes('4pl')) return '4PL';
      if (eq.includes('michaelis')) return 'MM';
      return 'Fit';
    }
    case 'two_sample_test':
      if (spec.method === 'welch_t') return 'Welch';
      if (spec.method === 'mann_whitney') return 'MW';
      if (spec.method === 'wilcoxon_signed_rank') return 'Wilcox';
      if (spec.method === 'kolmogorov_smirnov') return 'KS';
      return 't-test';
    case 'one_way_anova':
      return spec.method === 'kruskal_wallis' ? 'KW' : 'ANOVA';
    case 'two_way_anova':
      return '2-Way';
    case 'nested_model':
      return 'Nested';
    case 'survival':
      return 'KM';
    case 'roc':
      return 'ROC';
    case 'correlation':
      return 'Corr';
    case 'pca':
      return 'PCA';
    case 'contingency':
      return '2×2';
    case 'reml_mixed':
      return 'REML';
    case 'multiple_t_tests':
      return 'Multi-t';
    case 'one_sample_test':
      return '1-Samp';
    case 'outliers':
      return 'ROUT';
    case 'assumptions':
      return 'Check';
    case 'descriptive':
      return 'Desc';
    default:
      return 'Stat';
  }
}

type MenuTarget =
  | { kind: 'entity'; sec: StudioSection; id: string; name: string; at: string }
  | { kind: 'panel'; node: PanelNode }
  | { kind: 'figure'; id: string; name: string };

interface RowProps {
  depth: number;
  icon: IconName;
  label: ReactNode;
  title?: string;
  badge?: ReactNode;
  active?: boolean;
  inContext?: boolean;
  expandable?: boolean;
  expanded?: boolean;
  muted?: boolean;
  testId?: string;
  onToggle?: () => void;
  onClick?: () => void;
  onDoubleClick?: () => void;
  onMenu?: (x: number, y: number) => void;
  iconClass?: string;
  /** Pointer and key handlers of a row that can be dragged to another place. */
  dragProps?: RowDragProps;
}

interface RowDragProps {
  onPointerDown: (e: ReactPointerEvent<HTMLButtonElement>) => void;
  onPointerMove: (e: ReactPointerEvent<HTMLButtonElement>) => void;
  onPointerUp: (e: ReactPointerEvent<HTMLButtonElement>) => void;
  onPointerCancel: (e: ReactPointerEvent<HTMLButtonElement>) => void;
  onKeyDown: (e: ReactKeyboardEvent<HTMLButtonElement>) => void;
}

/** Pointer travel before a press on a row becomes a drag, and the edge band that scrolls the list. */
const ROW_DRAG_PX = 5;
const ROW_SCROLL_EDGE_PX = 28;

function TreeRow({
  depth,
  icon,
  label,
  title,
  badge,
  active,
  inContext,
  expandable,
  expanded,
  muted,
  testId,
  onToggle,
  onClick,
  onDoubleClick,
  onMenu,
  iconClass,
  dragProps,
}: RowProps) {
  return (
    <div
      className={`pn-row ${active ? 'active' : ''} ${inContext ? 'in-context' : ''} ${muted ? 'muted' : ''}`}
      style={{ paddingLeft: 6 + depth * 14 }}
      role="treeitem"
      aria-selected={active}
      aria-expanded={expandable ? expanded : undefined}
      title={title}
      onContextMenu={(e) => {
        if (!onMenu) return;
        e.preventDefault();
        onMenu(e.clientX, e.clientY);
      }}
    >
      <button
        type="button"
        className="pn-twisty"
        tabIndex={-1}
        aria-hidden={!expandable}
        aria-label={
          expandable
            ? `${expanded ? 'Collapse' : 'Expand'}${typeof label === 'string' ? ` ${label}` : typeof title === 'string' ? ` ${title}` : ''}`
            : undefined
        }
        title={expandable ? (expanded ? 'Collapse' : 'Expand') : undefined}
        style={{ visibility: expandable ? 'visible' : 'hidden' }}
        onClick={onToggle}
      >
        <span style={{ display: 'inline-flex', transform: expanded ? 'rotate(90deg)' : 'none' }}>
          <Icon name="chevron-right" size={10} />
        </span>
      </button>
      <button
        type="button"
        className="pn-row-main"
        data-testid={testId}
        {...dragProps}
        onClick={onClick}
        onDoubleClick={(e) => {
          e.stopPropagation();
          onDoubleClick?.();
        }}
      >
        <span className={`pn-icon ${iconClass ?? ''}`}>
          <Icon name={icon} size={14} />
        </span>
        <span className="pn-label">{label}</span>
        {badge !== undefined && badge !== null && <span className="pn-badge">{badge}</span>}
      </button>
      {onMenu && (
        <button
          type="button"
          className="pn-more"
          aria-label="More actions"
          title="Rename, duplicate, delete…"
          onClick={(e) => {
            e.stopPropagation();
            const r = e.currentTarget.getBoundingClientRect();
            onMenu(r.right + 2, r.top);
          }}
        >
          ⋯
        </button>
      )}
    </div>
  );
}

function AddRow({ depth, label, onClick, testId }: { depth: number; label: string; onClick: () => void; testId?: string }) {
  return (
    <button
      type="button"
      className="pn-add"
      style={{ paddingLeft: 6 + depth * 14 + 18 }}
      data-testid={testId}
      onClick={onClick}
    >
      <Icon name="plus" size={11} />
      <span>{label}</span>
    </button>
  );
}

export function NavigatorSidebar() {
  const s = useStudio();
  const ui = useProjectUi();
  const openPicture = useOpenPicture();
  const { tree } = ui;
  const [query, setQuery] = useState('');
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [folders, setFolders] = useState<Record<string, boolean>>({
    figures: true,
    tables: false,
    results: false,
    graphs: false,
  });
  /** `at` = where the inline editor opens (a sheet can appear in a panel and in a classic folder). */
  const [renaming, setRenaming] = useState<{ sec: StudioSection; id: string; draft: string; at: string } | null>(null);
  const [projectRename, setProjectRename] = useState<string | null>(null);
  const [menu, setMenu] = useState<{ target: MenuTarget; x: number; y: number } | null>(null);

  // ── Dragging a panel to another place in its figure's list (the letters follow the list) ──
  const [panelDrag, setPanelDrag] = useState<{ layoutId: string; id: string; to: number; lineY: number } | null>(null);
  const panelDragNow = useRef(panelDrag);
  panelDragNow.current = panelDrag;
  const panelPress = useRef<{ layoutId: string; id: string; list: HTMLElement; startY: number; y: number; timer: number } | null>(null);
  /** True from a drag until just after its click, so the drop does not also open the panel. */
  const panelDragged = useRef(false);
  const trackPanelDrag = () => {
    const p = panelPress.current;
    if (!p) return;
    const top = p.list.getBoundingClientRect().top;
    const others = [...p.list.querySelectorAll<HTMLElement>(':scope > [data-panel-row]')]
      .filter((el) => el.dataset.panelRow !== p.id)
      .map((el) => el.getBoundingClientRect());
    const to = others.filter((r) => r.top + r.height / 2 < p.y).length;
    const before = others[to - 1];
    const after = others[to];
    const y = before && after ? (before.bottom + after.top) / 2 : before ? before.bottom : after ? after.top : top;
    setPanelDrag({ layoutId: p.layoutId, id: p.id, to, lineY: y - top });
  };
  const endPanelDrag = (commit: boolean) => {
    const p = panelPress.current;
    window.clearInterval(p?.timer);
    panelPress.current = null;
    const d = panelDragNow.current;
    if (commit && p && d) s.placePanel(d.layoutId, d.id, d.to);
    setPanelDrag(null);
  };
  const panelDragProps = (layoutId: string, id: string): RowDragProps => ({
    onPointerDown: (e) => {
      panelDragged.current = false;
      const list = e.currentTarget.closest<HTMLElement>('[data-panel-list]');
      if (e.button !== 0 || !list) return;
      e.currentTarget.setPointerCapture?.(e.pointerId);
      let scroller: HTMLElement | null = null;
      for (let el = list.parentElement; el && !scroller; el = el.parentElement) {
        if (el.scrollHeight > el.clientHeight + 1 && /(auto|scroll)/.test(getComputedStyle(el).overflowY)) scroller = el;
      }
      // Near the top or bottom edge the list scrolls under a drag.
      const timer = window.setInterval(() => {
        const p = panelPress.current;
        if (!p || !scroller || !panelDragNow.current) return;
        const box = scroller.getBoundingClientRect();
        const by = p.y < box.top + ROW_SCROLL_EDGE_PX ? -8 : p.y > box.bottom - ROW_SCROLL_EDGE_PX ? 8 : 0;
        if (by === 0) return;
        scroller.scrollTop += by;
        trackPanelDrag();
      }, 16);
      panelPress.current = { layoutId, id, list, startY: e.clientY, y: e.clientY, timer };
    },
    onPointerMove: (e) => {
      const p = panelPress.current;
      if (!p) return;
      p.y = e.clientY;
      if (!panelDragNow.current && Math.abs(p.y - p.startY) < ROW_DRAG_PX) return;
      panelDragged.current = true;
      trackPanelDrag();
    },
    onPointerUp: () => {
      endPanelDrag(true);
      window.setTimeout(() => (panelDragged.current = false), 0);
    },
    onPointerCancel: () => {
      endPanelDrag(false);
      panelDragged.current = false;
    },
    onKeyDown: (e) => {
      if (e.key === 'Escape' && panelPress.current) {
        e.stopPropagation();
        endPanelDrag(false);
      } else if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
        // Alt+Up / Alt+Down: one step in the list.
        e.preventDefault();
        e.stopPropagation();
        s.movePanel(layoutId, id, e.key === 'ArrowUp' ? -1 : 1);
      }
    },
  });
  const [infoOpen, setInfoOpen] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const scrollRef = useRef<HTMLDivElement | null>(null);

  const totalPanels = tree.figures.reduce((acc, f) => acc + f.panels.length, 0);
  const hasFigures = tree.figures.length > 0;

  // Prism-classic folders start open when there is no figure hierarchy to browse.
  useEffect(() => {
    if (!hasFigures) setFolders((f) => ({ ...f, tables: true, results: true, graphs: true }));
  }, [hasFigures]);

  const isExpanded = (id: string, fallback: boolean) => expanded[id] ?? fallback;
  const toggle = (id: string, fallback: boolean) =>
    setExpanded((prev) => ({ ...prev, [id]: !(prev[id] ?? fallback) }));

  // Reveal the current figure / panel when navigation happens elsewhere (sheet tabs, menus).
  const curFigId = ui.currentFigure?.layout.id;
  const curPanelId = ui.currentPanel?.panel.id;
  useEffect(() => {
    setExpanded((prev) => {
      const next = { ...prev };
      if (curFigId) next[curFigId] = true;
      if (curPanelId) next[curPanelId] = true;
      return next;
    });
  }, [curFigId, curPanelId]);

  useEffect(() => {
    if (!menu) return;
    const onClose = () => setMenu(null);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenu(null);
    };
    window.addEventListener('mousedown', onClose);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onClose);
      window.removeEventListener('keydown', onKey);
    };
  }, [menu]);

  // Edit ▸ Rename (from the menu bar) renames the active sheet inline.
  useEffect(() => {
    const onRename = () => {
      if (!s.activeId) return;
      const ws = s.workspace;
      const name =
        s.section === 'tables'
          ? ws.tables.find((t) => t.id === s.activeId)?.name
          : s.section === 'graphs'
            ? ws.plots.find((p) => p.id === s.activeId)?.name
            : s.section === 'analyses'
              ? ws.analyses.find((a) => a.id === s.activeId)?.name
              : s.section === 'transforms'
                ? ws.transforms.find((t) => t.id === s.activeId)?.name
                : ws.layouts.find((l) => l.id === s.activeId)?.name;
      if (name === undefined) return;
      const panel = ui.currentPanel;
      const inPanel =
        panel &&
        ((s.section === 'tables' && panel.table?.id === s.activeId) ||
          (s.section === 'graphs' && panel.plot?.id === s.activeId) ||
          (s.section === 'analyses' && panel.analyses.some((a) => a.id === s.activeId)) ||
          (s.section === 'transforms' && panel.transforms.some((t) => t.id === s.activeId)));
      const at = s.section === 'layouts' ? 'fig' : inPanel ? `panel:${panel!.panel.id}` : 'classic';
      if (at === 'classic') {
        const key = s.section === 'tables' ? 'tables' : s.section === 'graphs' ? 'graphs' : 'results';
        setFolders((f) => ({ ...f, [key]: true }));
      }
      setQuery('');
      setRenaming({ sec: s.section, id: s.activeId, draft: name, at });
    };
    window.addEventListener('sigcurve:rename-active-sheet', onRename);
    return () => window.removeEventListener('sigcurve:rename-active-sheet', onRename);
  }, [s.activeId, s.section, s.workspace, ui.currentPanel]);

  const openMenu = (target: MenuTarget, x: number, y: number) => {
    const maxX = Math.max(12, window.innerWidth - 240);
    const maxY = Math.max(12, window.innerHeight - 260);
    setMenu({ target, x: Math.min(x, maxX), y: Math.min(y, maxY) });
  };

  const commitRename = () => {
    if (renaming && renaming.draft.trim()) s.renameEntity(renaming.sec, renaming.id, renaming.draft);
    setRenaming(null);
  };

  const renameInput = (sec: StudioSection, id: string, depth: number, at: string) =>
    renaming && renaming.sec === sec && renaming.id === id && renaming.at === at ? (
      <div className="pn-rename" style={{ paddingLeft: 6 + depth * 14 + 18 }}>
        <input
          autoFocus
          className="sc-input"
          data-testid="nav-inline-rename-input"
          value={renaming.draft}
          onChange={(e) => setRenaming({ ...renaming, draft: e.target.value })}
          onBlur={commitRename}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              commitRename();
            } else if (e.key === 'Escape') {
              e.preventDefault();
              setRenaming(null);
            }
          }}
        />
      </div>
    ) : null;

  const deleteEntity = (sec: StudioSection, id: string) => {
    switch (sec) {
      case 'tables':
        s.deleteTable(id);
        break;
      case 'transforms':
        s.deleteTransform(id);
        break;
      case 'analyses':
        s.deleteAnalysis(id);
        break;
      case 'graphs':
        s.deletePlot(id);
        break;
      case 'layouts':
        s.deleteLayout(id);
        break;
    }
  };

  const selectInPanel = (node: PanelNode, sec: StudioSection, id: string) => {
    s.setPanelContext({ layoutId: node.layoutId, panelId: node.panel.id });
    s.setSelection(sec, id);
  };

  const isSel = (sec: StudioSection, id: string) => s.section === sec && s.activeId === id;
  const isCurPanel = (node: PanelNode) => ui.currentPanel?.panel.id === node.panel.id;
  const isOpenPicture = (node: PanelNode) => openPicture?.panel.id === node.panel.id;
  const showPicture = (node: PanelNode) => {
    s.setSelection('layouts', node.layoutId);
    openPictureEditor(node.layoutId, node.panel.id);
  };

  // ----- Search results (flat) -----
  const q = query.trim().toLowerCase();
  const searchResults = useMemo(() => {
    if (!q) return [];
    const ws = s.workspace;
    const out: Array<{ sec: StudioSection; id: string; name: string; icon: IconName; where: string }> = [];
    const where = (sec: StudioSection, id: string): string => {
      for (const f of tree.figures) {
        if (sec === 'layouts' && f.layout.id === id) return 'Figure';
        for (const p of f.panels) {
          const hit =
            (sec === 'tables' && p.table?.id === id) ||
            (sec === 'graphs' && p.plot?.id === id) ||
            (sec === 'analyses' && p.analyses.some((a) => a.id === id)) ||
            (sec === 'transforms' && p.transforms.some((t) => t.id === id));
          if (hit) return `${f.layout.name} › ${p.label}`;
        }
      }
      return 'Not in a figure';
    };
    ws.layouts.forEach((l) => l.name.toLowerCase().includes(q) && out.push({ sec: 'layouts', id: l.id, name: l.name, icon: 'figure', where: where('layouts', l.id) }));
    ws.tables.forEach((t) => t.name.toLowerCase().includes(q) && out.push({ sec: 'tables', id: t.id, name: t.name, icon: 'table', where: where('tables', t.id) }));
    ws.analyses.forEach((a) => a.name.toLowerCase().includes(q) && out.push({ sec: 'analyses', id: a.id, name: a.name, icon: 'analysis', where: where('analyses', a.id) }));
    ws.transforms.forEach((t) => t.name.toLowerCase().includes(q) && out.push({ sec: 'transforms', id: t.id, name: t.name, icon: 'transform', where: where('transforms', t.id) }));
    ws.plots.forEach((p) => p.name.toLowerCase().includes(q) && out.push({ sec: 'graphs', id: p.id, name: p.name, icon: 'graph', where: where('graphs', p.id) }));
    return out;
  }, [q, s.workspace, tree]);

  // ----- Project info (Prism "Info" sheet) -----
  const primaryNote: WorkspaceNote | undefined = s.workspace.notes?.[0];
  const infoProtocol = primaryNote?.constants?.protocol ?? '';
  const infoLot = primaryNote?.constants?.lot ?? '';
  const infoNotes = primaryNote?.body ?? s.workspace.description ?? '';
  const hasInfoContent = Boolean(infoProtocol.trim() || infoLot.trim() || infoNotes.trim());
  const updateExperimentInfo = (patch: { protocol?: string; lot?: string; body?: string }) => {
    s.commitWorkspace(
      (prev) => {
        const existing = prev.notes?.[0];
        const nextConstants: Record<string, string> = { ...(existing?.constants ?? {}) };
        if (patch.protocol !== undefined) nextConstants.protocol = patch.protocol;
        if (patch.lot !== undefined) nextConstants.lot = patch.lot;
        const nextBody = patch.body !== undefined ? patch.body : (existing?.body ?? prev.description ?? '');
        const updatedNote: WorkspaceNote = {
          id: existing?.id ?? 'info-main',
          title: existing?.title ?? 'Experiment Info',
          body: nextBody,
          constants: nextConstants,
        };
        return {
          ...prev,
          description: nextBody || undefined,
          notes: [updatedNote, ...(prev.notes ? prev.notes.slice(1) : [])],
        };
      },
      undefined,
      undefined,
      { coalesceKey: 'workspace:experiment-info' },
    );
  };

  const { layouts, assets, illustrations } = s.workspace;
  const unused = useMemo(() => (infoOpen ? unusedPictures({ layouts, assets, illustrations }) : null), [infoOpen, layouts, assets, illustrations]);
  const removeUnused = () => {
    const count = unused?.ids.size ?? 0;
    s.commitWorkspace(
      (prev) => {
        const { ids } = unusedPictures(prev);
        return { ...prev, assets: (prev.assets ?? []).filter((a) => !ids.has(a.id)) };
      },
      { action: 'remove-unused-pictures', summary: `Removed ${count} unused picture${count === 1 ? '' : 's'}` },
    );
    s.notify(`Removed ${count} unused picture${count === 1 ? '' : 's'} — ⌘Z to undo`);
  };

  const totalExclusions = s.workspace.tables.reduce((acc, t) => acc + countActiveExclusions(t), 0);
  const diagCount = s.snapshot.diagnostics.filter((d) => !s.dismissedGuardrails.has(d.id)).length;

  const folderHeader = (key: string, label: string, count: number, icon: IconName, onAdd?: () => void, addTitle?: string) => (
    <div className="pn-folder" data-kind={key}>
      <button
        type="button"
        className="pn-folder-toggle"
        aria-expanded={folders[key]}
        onClick={() => setFolders((f) => ({ ...f, [key]: !f[key] }))}
      >
        <span style={{ display: 'inline-flex', transform: folders[key] ? 'rotate(90deg)' : 'none' }}>
          <Icon name="chevron-right" size={10} />
        </span>
        <span className="pn-folder-icon">
          <Icon name={icon} size={14} />
        </span>
        <span>{label}</span>
        <span className="pn-folder-count">{count}</span>
      </button>
      {onAdd && (
        <button type="button" className="pn-folder-add" title={addTitle} aria-label={addTitle} onClick={onAdd}>
          <Icon name="plus" size={12} />
        </button>
      )}
    </div>
  );

  const renderPanel = (node: PanelNode) => {
    const at = `panel:${node.panel.id}`;
    const open = isExpanded(node.panel.id, isCurPanel(node) || totalPanels <= 4);
    const plot = node.plot;
    const graphActive = plot ? isSel('graphs', plot.id) && isCurPanel(node) : false;
    return (
      <div key={node.panel.id} role="group" data-panel-row={node.panel.id} className={panelDrag?.id === node.panel.id ? 'pn-panel-dragging' : undefined}>
        {(plot && renameInput('graphs', plot.id, 2, at)) ?? (
          <TreeRow
            depth={2}
            icon="panel"
            iconClass="pn-icon-panel"
            label={
              <>
                <span className="pn-panel-letter">{node.label}</span>
                <span className="pn-panel-name">
                  {plot?.name ?? panelContentName(node.panel, s.workspace.assets) ?? 'Missing graph'}
                </span>
              </>
            }
            title={
              node.panel.content?.kind === 'image'
                ? `Panel ${node.label} — click to open the picture to label or crop it; drag to another place in the list to change its letter`
                : `Panel ${node.label} — click to open its graph, double-click to rename; drag to another place in the list to change its letter`
            }
            badge={node.table ? TABLE_KIND_LABEL[node.table.kind] : undefined}
            expandable
            expanded={open}
            inContext={isCurPanel(node)}
            active={isOpenPicture(node)}
            testId={`tree-panel-${node.panel.id}`}
            dragProps={panelDragProps(node.layoutId, node.panel.id)}
            onToggle={() => toggle(node.panel.id, isCurPanel(node) || totalPanels <= 4)}
            onClick={() => {
              if (panelDragged.current) return;
              if (plot) selectInPanel(node, 'graphs', plot.id);
              else if (node.table) selectInPanel(node, 'tables', node.table.id);
              else if (node.panel.content?.kind === 'image' && !node.panel.unplaced) showPicture(node);
            }}
            onDoubleClick={() => plot && setRenaming({ sec: 'graphs', id: plot.id, draft: plot.name, at })}
            onMenu={(x, y) => openMenu({ kind: 'panel', node }, x, y)}
          />
        )}
        {open && (
          <div role="group">
            {node.table &&
              (renameInput('tables', node.table.id, 3, at) ?? (
                <TreeRow
                  depth={3}
                  icon="table"
                  iconClass="pn-icon-data"
                  label={node.table.name}
                  title="Source data for this panel"
                  badge={
                    countActiveExclusions(node.table) > 0
                      ? `${countActiveExclusions(node.table)}× · ${formatTableBadge(node.table)}`
                      : formatTableBadge(node.table)
                  }
                  active={isSel('tables', node.table.id) && isCurPanel(node)}
                  testId={`tree-${node.panel.id}-tables-${node.table.id}`}
                  onClick={() => selectInPanel(node, 'tables', node.table!.id)}
                  onDoubleClick={() => setRenaming({ sec: 'tables', id: node.table!.id, draft: node.table!.name, at })}
                  onMenu={(x, y) => openMenu({ kind: 'entity', sec: 'tables', id: node.table!.id, name: node.table!.name, at }, x, y)}
                />
              ))}
            {node.transforms.map(
              (tr) =>
                renameInput('transforms', tr.id, 3, at) ?? (
                  <TreeRow
                    key={tr.id}
                    depth={3}
                    icon="transform"
                    iconClass="pn-icon-results"
                    label={tr.name}
                    badge={`${tr.steps.length} step${tr.steps.length === 1 ? '' : 's'}`}
                    active={isSel('transforms', tr.id) && isCurPanel(node)}
                    onClick={() => selectInPanel(node, 'transforms', tr.id)}
                    onDoubleClick={() => setRenaming({ sec: 'transforms', id: tr.id, draft: tr.name, at })}
                    onMenu={(x, y) => openMenu({ kind: 'entity', sec: 'transforms', id: tr.id, name: tr.name, at }, x, y)}
                  />
                ),
            )}
            {node.analyses.map(
              (an) =>
                renameInput('analyses', an.id, 3, at) ?? (
                  <TreeRow
                    key={an.id}
                    depth={3}
                    icon="analysis"
                    iconClass="pn-icon-results"
                    label={an.name}
                    badge={formatAnalysisBadge(an)}
                    active={isSel('analyses', an.id) && isCurPanel(node)}
                    testId={`tree-${node.panel.id}-analyses-${an.id}`}
                    onClick={() => selectInPanel(node, 'analyses', an.id)}
                    onDoubleClick={() => setRenaming({ sec: 'analyses', id: an.id, draft: an.name, at })}
                    onMenu={(x, y) => openMenu({ kind: 'entity', sec: 'analyses', id: an.id, name: an.name, at }, x, y)}
                  />
                ),
            )}
            {plot && (
              <TreeRow
                depth={3}
                icon="graph"
                iconClass="pn-icon-graph"
                label="Graph"
                badge={`${plot.widthMm}×${plot.heightMm} mm`}
                active={graphActive}
                testId={`tree-${node.panel.id}-graphs-${plot.id}`}
                onClick={() => selectInPanel(node, 'graphs', plot.id)}
                onMenu={(x, y) => openMenu({ kind: 'entity', sec: 'graphs', id: plot.id, name: plot.name, at }, x, y)}
              />
            )}
            {node.table && (
              <AddRow
                depth={3}
                label="Analyze…"
                onClick={() => {
                  selectInPanel(node, 'tables', node.table!.id);
                  s.setActiveModal('analyze');
                }}
              />
            )}
          </div>
        )}
      </div>
    );
  };

  const ctxItem = (label: string, onClick: () => void, opts: { danger?: boolean; testId?: string; disabled?: boolean } = {}) => (
    <button
      type="button"
      role="menuitem"
      className={`sc-context-item ${opts.danger ? 'danger' : ''}`}
      data-testid={opts.testId}
      disabled={opts.disabled}
      onClick={() => {
        setMenu(null);
        onClick();
      }}
    >
      <span>{label}</span>
    </button>
  );

  const renderMenu = () => {
    if (!menu) return null;
    const t = menu.target;
    let title = '';
    let body: ReactNode = null;
    if (t.kind === 'figure') {
      const layout = s.workspace.layouts.find((l) => l.id === t.id);
      title = t.name;
      body = (
        <>
          {ctxItem('Open figure', () => s.setSelection('layouts', t.id))}
          {ctxItem('New panel…', () => ui.newPanel(t.id), { testId: 'nav-ctx-new-panel' })}
          {ctxItem('Add image or diagram…', () => ui.addPicture(t.id), { testId: 'nav-ctx-add-image' })}
          {ctxItem('Rename', () => setRenaming({ sec: 'layouts', id: t.id, draft: t.name, at: 'fig' }), { testId: 'nav-ctx-rename' })}
          {ctxItem('Duplicate', () => s.duplicateEntity('layouts', t.id), { testId: 'nav-ctx-duplicate' })}
          {layout && !layout.template && layout.panels.length > 1 &&
            ctxItem('Letter panels by place on the page', () => s.letterPanelsByPlace(t.id), { testId: 'nav-ctx-letter-by-place' })}
          <div className="sc-popover-sep" />
          {ctxItem(
            layout && layout.panels.length > 0 ? 'Delete figure (keeps panel data)' : 'Delete figure',
            () => s.deleteLayout(t.id),
            { danger: true, testId: 'nav-ctx-delete' },
          )}
        </>
      );
    } else if (t.kind === 'panel') {
      const n = t.node;
      const layout = s.workspace.layouts.find((l) => l.id === n.layoutId);
      const count = layout?.panels.length ?? 0;
      title = `Panel ${n.label}${n.plot ? ` — ${n.plot.name}` : ''}`;
      body = (
        <>
          {n.table && ctxItem('Go to data table', () => selectInPanel(n, 'tables', n.table!.id))}
          {n.plot && ctxItem('Go to graph', () => selectInPanel(n, 'graphs', n.plot!.id))}
          {n.table && ctxItem('Analyze data…', () => { selectInPanel(n, 'tables', n.table!.id); s.setActiveModal('analyze'); })}
          <div className="sc-popover-sep" />
          {n.plot && ctxItem('Rename panel', () => setRenaming({ sec: 'graphs', id: n.plot!.id, draft: n.plot!.name, at: `panel:${n.panel.id}` }), { testId: 'nav-ctx-rename' })}
          {ctxItem(n.plot ? 'Duplicate graph' : 'Duplicate panel', () => s.duplicatePanel(n.layoutId, n.panel.id), { testId: 'nav-ctx-duplicate-panel' })}
          {ctxItem('Move up in the list', () => s.movePanel(n.layoutId, n.panel.id, -1), { disabled: n.index === 0, testId: 'nav-ctx-move-up' })}
          {ctxItem('Move down in the list', () => s.movePanel(n.layoutId, n.panel.id, 1), { disabled: n.index >= count - 1, testId: 'nav-ctx-move-down' })}
          <div className="sc-popover-sep" />
          {ctxItem('Remove from figure (keep data)', () => s.removePanel(n.layoutId, n.panel.id), { testId: 'nav-ctx-remove-panel' })}
          {n.plot && ctxItem('Delete panel and its graph', () => s.deletePlot(n.plot!.id), { danger: true, testId: 'nav-ctx-delete' })}
        </>
      );
    } else {
      title = t.name;
      body = (
        <>
          {ctxItem('Rename', () => setRenaming({ sec: t.sec, id: t.id, draft: t.name, at: t.at }), { testId: 'nav-ctx-rename' })}
          {t.sec === 'tables' ? (
            <>
              {ctxItem('Clone empty template (clear Y)', () => s.cloneFamilyTemplate(t.id, { clearYData: true }), { testId: 'nav-ctx-clone-empty' })}
              {ctxItem('Clone family with data', () => s.cloneFamilyTemplate(t.id), { testId: 'nav-ctx-clone-family' })}
              {ctxItem('Duplicate table only', () => s.duplicateEntity('tables', t.id), { testId: 'nav-ctx-duplicate' })}
              {ctxItem('New graph of this data', () => s.addPlot(t.id))}
            </>
          ) : (
            ctxItem('Duplicate', () => s.duplicateEntity(t.sec, t.id), { testId: 'nav-ctx-duplicate' })
          )}
          {t.sec === 'graphs' && ui.currentFigure && ctxItem(`Place in “${ui.currentFigure.layout.name}”`, () => s.addPlotToFigure(ui.currentFigure!.layout.id, t.id))}
          <div className="sc-popover-sep" />
          {ctxItem('Delete', () => deleteEntity(t.sec, t.id), { danger: true, testId: 'nav-ctx-delete' })}
        </>
      );
    }
    return (
      <div
        className="sc-context-menu"
        role="menu"
        data-testid="nav-entity-menu"
        style={{ left: menu.x, top: menu.y, minWidth: 220, zIndex: 90 }}
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="sc-popover-label" style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>
          {title}
        </div>
        {body}
      </div>
    );
  };

  const classicRow = (sec: StudioSection, id: string, name: string, icon: IconName, iconClass: string, badge?: string, filed?: boolean) =>
    renameInput(sec, id, 1, 'classic') ?? (
      <TreeRow
        key={id}
        depth={1}
        icon={icon}
        iconClass={iconClass}
        label={name}
        badge={badge}
        muted={!filed}
        title={filed ? name : `${name} — not placed in any figure`}
        active={isSel(sec, id)}
        testId={`nav-${sec}-${id}`}
        onClick={() => s.setSelection(sec, id)}
        onDoubleClick={() => setRenaming({ sec, id, draft: name, at: 'classic' })}
        onMenu={(x, y) => openMenu({ kind: 'entity', sec, id, name, at: 'classic' }, x, y)}
      />
    );

  const unfiledTables = new Set(tree.unfiled.tables.map((t) => t.id));
  const unfiledPlots = new Set(tree.unfiled.plots.map((p) => p.id));
  const unfiledAnalyses = new Set(tree.unfiled.analyses.map((a) => a.id));
  const unfiledTransforms = new Set(tree.unfiled.transforms.map((t) => t.id));

  return (
    <aside
      className={`sc-navigator pn-nav ${dragOver ? 'pn-drag-over' : ''}`}
      aria-label="Project Navigator"
      data-testid="navigator-sidebar"
      onDragOver={(e) => {
        if (e.dataTransfer?.types?.includes('Files')) {
          e.preventDefault();
          setDragOver(true);
        }
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={(e) => {
        setDragOver(false);
        if (e.dataTransfer.files.length > 0) {
          e.preventDefault();
          e.stopPropagation();
          void s.handleDropFiles(e.dataTransfer.files);
        }
      }}
    >
      <div className="pn-search">
        <Icon name="search" size={12} />
        <input
          type="search"
          placeholder="Search"
          aria-label="Search project"
          data-testid="nav-search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </div>

      <div className="pn-scroll" ref={scrollRef} role="tree" aria-label="Project">
        {q ? (
          <div className="pn-search-results">
            {searchResults.length === 0 ? (
              <div className="pn-empty">No sheets match “{query}”.</div>
            ) : (
              searchResults.map((r) => (
                <TreeRow
                  key={`${r.sec}-${r.id}`}
                  depth={0}
                  icon={r.icon}
                  label={
                    <span className="pn-search-hit">
                      <span>{r.name}</span>
                      <span className="pn-search-where">{r.where}</span>
                    </span>
                  }
                  active={isSel(r.sec, r.id)}
                  onClick={() => s.setSelection(r.sec, r.id)}
                />
              ))
            )}
          </div>
        ) : (
          <>
            {projectRename !== null ? (
              <div className="pn-rename" style={{ paddingLeft: 8 }}>
                <input
                  autoFocus
                  className="sc-input"
                  aria-label="Project name"
                  value={projectRename}
                  onChange={(e) => setProjectRename(e.target.value)}
                  onBlur={() => {
                    if (projectRename.trim()) s.renameWorkspace(projectRename);
                    setProjectRename(null);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
                    if (e.key === 'Escape') setProjectRename(null);
                  }}
                />
              </div>
            ) : (
              <button
                type="button"
                className="pn-project"
                data-testid="nav-project-root"
                title="Project — double-click to rename"
                onDoubleClick={() => setProjectRename(s.workspace.name)}
              >
                <span className="pn-project-icon">
                  <Icon name="project" size={16} />
                </span>
                <span className="pn-project-name">{s.workspace.name}</span>
                {s.isDirty && <span className="pn-dirty" title="Unsaved changes" />}
              </button>
            )}

            {/* Figures → Panels → Data / Results / Graph */}
            {folderHeader('figures', 'Figures', tree.figures.length, 'figure', ui.newFigure, 'New figure')}
            {folders.figures && (
              <div role="group" data-testid="nav-figures">
                {tree.figures.length === 0 && (
                  <div className="pn-empty">
                    No figures yet. A figure holds lettered panels, and each panel has its own data table, results and graph.
                  </div>
                )}
                {tree.figures.map((fig) => {
                  const open = isExpanded(fig.layout.id, true);
                  return (
                    <div key={fig.layout.id} role="group">
                      {renameInput('layouts', fig.layout.id, 1, 'fig') ?? (
                        <TreeRow
                          depth={1}
                          icon="figure"
                          iconClass="pn-icon-figure"
                          label={fig.layout.name}
                          badge={`${fig.panels.length} panel${fig.panels.length === 1 ? '' : 's'}`}
                          expandable
                          expanded={open}
                          active={isSel('layouts', fig.layout.id) && openPicture?.layout.id !== fig.layout.id}
                          inContext={ui.currentFigure?.layout.id === fig.layout.id && (!isSel('layouts', fig.layout.id) || openPicture?.layout.id === fig.layout.id)}
                          testId={`nav-layouts-${fig.layout.id}`}
                          onToggle={() => toggle(fig.layout.id, true)}
                          onClick={() => {
                            closePictureEditor();
                            s.setSelection('layouts', fig.layout.id);
                          }}
                          onDoubleClick={() => setRenaming({ sec: 'layouts', id: fig.layout.id, draft: fig.layout.name, at: 'fig' })}
                          onMenu={(x, y) => openMenu({ kind: 'figure', id: fig.layout.id, name: fig.layout.name }, x, y)}
                        />
                      )}
                      {open && (
                        <>
                          <div className="pn-panel-list" role="group" data-panel-list={fig.layout.id}>
                            {fig.panels.map(renderPanel)}
                            {panelDrag?.layoutId === fig.layout.id && (
                              <div className="pn-panel-drop" data-testid="panel-drop-line" style={{ top: panelDrag.lineY }} />
                            )}
                          </div>
                          <AddRow depth={2} label="New panel…" onClick={() => ui.newPanel(fig.layout.id)} testId={`nav-new-panel-${fig.layout.id}`} />
                          <AddRow depth={2} label="Add image…" onClick={() => ui.addPicture(fig.layout.id)} testId={`nav-add-image-${fig.layout.id}`} />
                        </>
                      )}
                    </div>
                  );
                })}
                <AddRow depth={1} label="New figure" onClick={ui.newFigure} testId="nav-new-figure" />
              </div>
            )}

            {/* Prism-classic sheet folders (everything, including sheets not in a figure) */}
            <div className="pn-divider" />
            {folderHeader('tables', 'Data Tables', s.workspace.tables.length, 'table', () => s.setActiveModal('new-table'), 'New data table (not in a figure)')}
            {folders.tables &&
              (s.workspace.tables.length === 0 ? (
                <div className="pn-empty">No data tables</div>
              ) : (
                s.workspace.tables.map((t) =>
                  classicRow('tables', t.id, t.name, 'table', 'pn-icon-data', formatTableBadge(t), !unfiledTables.has(t.id)),
                )
              ))}

            <TraceNavigatorFolder />
            {folderHeader('results', 'Results', s.workspace.analyses.length + s.workspace.transforms.length, 'analysis', () => s.setActiveModal('analyze'), 'New analysis')}
            {folders.results &&
              (s.workspace.analyses.length + s.workspace.transforms.length === 0 ? (
                <div className="pn-empty">No results</div>
              ) : (
                <>
                  {s.workspace.transforms.map((tr) =>
                    classicRow('transforms', tr.id, tr.name, 'transform', 'pn-icon-results', `${tr.steps.length}×`, !unfiledTransforms.has(tr.id)),
                  )}
                  {s.workspace.analyses.map((a) =>
                    classicRow('analyses', a.id, a.name, 'analysis', 'pn-icon-results', formatAnalysisBadge(a), !unfiledAnalyses.has(a.id)),
                  )}
                </>
              ))}

            {folderHeader('graphs', 'Graphs', s.workspace.plots.length, 'graph', () => {
              const t = ui.currentPanel?.table ?? s.activeTable ?? s.workspace.tables[0];
              if (t) s.addPlot(t.id);
              else ui.newPanel();
            }, 'New graph')}
            {folders.graphs &&
              (s.workspace.plots.length === 0 ? (
                <div className="pn-empty">No graphs</div>
              ) : (
                s.workspace.plots.map((p) =>
                  classicRow('graphs', p.id, p.name, 'graph', 'pn-icon-graph', undefined, !unfiledPlots.has(p.id)),
                )
              ))}
          </>
        )}
      </div>

      <div className="sc-nav-pinned pn-pinned">
        <div className="pn-info">
          <button
            type="button"
            className="pn-info-toggle"
            data-testid="nav-info-toggle"
            aria-expanded={infoOpen}
            title="Project info: protocol, reagent lots and notes (saved in the project file)"
            onClick={() => setInfoOpen((v) => !v)}
          >
            <span style={{ display: 'inline-flex', transform: infoOpen ? 'rotate(90deg)' : 'none' }}>
              <Icon name="chevron-right" size={10} />
            </span>
            <Icon name="info" size={13} />
            <span>Project info</span>
            {hasInfoContent && <span className="pn-info-dot" aria-hidden />}
          </button>
          {infoOpen && (
            <div className="pn-info-card" data-testid="nav-info-card">
              <div className="pn-info-grid">
                <input
                  className="sc-input"
                  data-testid="nav-info-protocol"
                  aria-label="Experiment protocol or assay ID"
                  placeholder="Protocol / ID"
                  value={infoProtocol}
                  onChange={(e) => updateExperimentInfo({ protocol: e.target.value })}
                />
                <input
                  className="sc-input"
                  data-testid="nav-info-lot"
                  aria-label="Reagent lot or batch"
                  placeholder="Lot / Batch"
                  value={infoLot}
                  onChange={(e) => updateExperimentInfo({ lot: e.target.value })}
                />
              </div>
              <textarea
                className="sc-textarea"
                data-testid="nav-info-notes"
                aria-label="Experiment notes"
                rows={3}
                placeholder="Protocol notes, reagent lots, dilution scheme…"
                value={infoNotes}
                onChange={(e) => updateExperimentInfo({ body: e.target.value })}
              />
              {unused && unused.ids.size > 0 && (
                <div className="pn-info-unused" data-testid="nav-unused-pictures">
                  <span>
                    {unused.ids.size === 1 ? '1 picture is' : `${unused.ids.size} pictures are`} not used in any figure ({pictureSize(unused.bytes)})
                  </span>
                  <button type="button" className="sc-btn sc-btn-sm" data-testid="nav-unused-remove" onClick={removeUnused} title="Take them out of the project; the file gets smaller at the next save. Undo brings them back.">
                    Remove
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
        <div className="sc-nav-footer-pills">
          <button
            type="button"
            className="sc-btn sc-btn-sm"
            data-testid="audit-log-pill"
            onClick={() => s.setActiveModal('audit-log')}
            title={`Audit trail: ${s.workspace.provenance.length} events${totalExclusions > 0 ? `, ${totalExclusions} active exclusion(s)` : ''}`}
          >
            <Icon name="history" size={12} />
            <span>Audit</span>
            <span className="sc-section-muted" style={{ fontSize: 10.5 }}>
              {s.workspace.provenance.length}
              {totalExclusions > 0 ? `·${totalExclusions}×` : ''}
            </span>
          </button>
          <button
            type="button"
            className={`sc-btn sc-btn-sm ${diagCount > 0 ? 'sc-badge-warn' : ''}`}
            data-testid="diagnostics-pill"
            aria-label={`Diagnostics (${diagCount})`}
            onClick={() => s.setActiveModal('audit-log')}
            title={`Methodological checks: ${diagCount} active`}
          >
            <Icon name={diagCount > 0 ? 'warning' : 'check'} size={12} />
            <span>Checks</span>
            <span style={{ fontSize: 10.5, opacity: 0.8 }}>{diagCount}</span>
          </button>
        </div>
      </div>

      {renderMenu()}
    </aside>
  );
}
