import { Drawing } from './Drawing';
import { screenPicture } from '../store/screenPictures';
import { exportReady } from '../store/exportReady';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent,
  type WheelEvent,
} from 'react';
import {
  addDrawnPart,
  addIllustration,
  addStarterScene,
  starterItem,
  defaultPart,
  addPanelToLayout,
  editInState,
  illustrationInState,
  stateWorld,
  statesOf,
  applyLayoutTemplate,
  addFigurePictures,
  drawingOriginalSizeMm,
  isAtOriginalSize,
  respacePicturePanel,
  squareUpLayout,
  findFreePanelRect,
  buildLayoutScene,
  buildPlotScene,
  clearLayoutTemplate,
  findPanelLegend,
  figurePanelContentRect,
  figureTypography,
  plotInFigure,
  figureFontName,
  figureTextForAll,
  figureTextOwn,
  FIGURE_TEXT_SIZE_PT,
  panelInsetBoxes,
  suggestPanelInsetPlace,
  gridLayoutTemplate,
  legendOffsetAfterDrag,
  moleculePanelSizeMm,
  isArrangeablePanel,
  MAX_FIGURE_HEIGHT_MM,
  minPanelSizeMm,
  panelShapeAt,
  drawingStretchStart,
  stretchedDrawingShape,
  setDrawingEdits,
  resizedPanelBox,
  setPanelBox,
  layoutPanelLetters,
  layoutTemplateCells,
  movePanelToCell,
  placePanelInNextEmptyCell,
  plotResults,
  reflowLayoutTemplate,
  resizeLayoutWidth,
  renderSceneToSvg,
  renderWorkspaceGraph,
  resolveDiagramDrawing,
  drawingAreaShown,
  drawingArtworkCrop,
  setLayoutCellSpan,
  swapLayoutPanels,
  type CvdSimulationMode,
  type FigureLayoutTemplate,
  type JournalPresetId,
  type LayoutPanel,
  type DiagramPanelContent,
  type LayoutPanelContent,
  type SigCurveWorkspace,
  type LayoutSpec,
  type MoleculePanelContent,
  type PanelInset,
  type PanelLabelStyle,
  type DataTable,
  type PlotSpec,
  type SceneDocument,
  type WorkspaceAsset,
  type PanelResizeHandle,
  type ShapeAt,
} from '@sigcurve/stat-core';
import {
  buildFigureSourceData,
  exportReproducibleCodeBundle,
  exportSceneToSvg,
  isMoleculeFileName,
  JOURNAL_PRESETS,
} from '@sigcurve/stat-data';
import { cropAlike, importFigureFile, isFigureFileName, PICTURE_ACCEPT, PICTURE_TYPES, type ImportedFigureAsset } from '../store/figureAssets';
import { figurePasteFiles, pasteBelongsElsewhere, readFigurePaste } from '../store/figurePaste';
import { applySentValues, findPlotUnder, findSamePicturePanels, findSentPanel, hasUnlinkedPlots, replaceSentPanels } from '../store/sentFigures';
import { FigureSpacingMenu } from './figure/FigureSpacingMenu';
import { FigureTextMenu } from './figure/FigureTextMenu';
import { FigureCheckPanel } from './figure/FigureCheckPanel';
import { FigureLegendCard } from './figure/FigureLegendCard';
import { LayoutGallery } from './figure/LayoutGallery';
import { PanelPropertiesCard } from './figure/PanelPropertiesCard';
import { PanelResizeHandles } from './figure/PanelResizeHandles';
import { DrawingPieceEditor } from './figure/DrawingPieceEditor';
import { EmptyFigureHint } from './figure/EmptyFigureHint';
import { StructureDialog } from './figure/StructureDialog';
import { StructureInsetCard } from './figure/StructureInsetCard';
import { MoleculeFileDialog } from './figure/MoleculeFileDialog';
import { ReadySceneDialog } from './figure/illustration/ReadySceneDialog';
import { IllustrationPage } from './figure/IllustrationPage';
import { fitPageToParts, outgrewPage, panelGrownForDrawing, withStatePanel } from '../store/illustrationPage';
import { illustrationPanelSize, moleculeOfPanel, newIllustrationId, pageHoldingPanel, withMoleculeEdit, withNewMolecule, type MoleculeEdit, type NewMolecule } from '../store/moleculePanel';
import { isStructureFileName } from '../store/chemistry';
import { useOnPhone } from '../store/phone';
import { usePinch } from './usePinch';
import { drawingHasWindows, drawingWindowIsOpen, openDrawingWindow } from '../store/drawingWindows';
import {
  clampMm,
  DRAG_THRESHOLD_PX,
  resolveMagneticSnap,
  type SnapTarget,
} from '../store/geometry';
import { downloadSceneExport, triggerFileDownload, sceneExportLabel, type SceneExportFormat } from '../store/importers';
import { copySceneWithNotice, type CopyForm } from '../store/copyPicture';
import { openPictureExport } from './PictureExport';
import { lowResolutionPanels, lowResolutionWarning } from '../store/pictureResolution';
import { applyPlotStylePatch, extractPlotStyle, useStudio } from '../store/workspaceStore';
import { Icon } from './UI';
import { FIGURE_PICTURE_EVENT, takeFigurePictureRequest, withPictureContent } from '../store/figurePicture';
import { importChannelFiles } from '../store/fluorescence';
import { openPictureEditor } from '../store/pictureEditor';

const BASE_PX_PER_MM = 3.7795275591;
/** Default gap between panels for figures saved before `LayoutSpec.gapMm` existed. */
const PUB_GUTTER_MM = 4;

interface PanelDragState {
  panelId: string;
  mode: 'move' | 'resize';
  /** Resizing: the edge or corner being dragged. */
  handle?: PanelResizeHandle;
  /** Pictures and drawings shown whole keep their shape. */
  shape?: ShapeAt | null;
  /** A side handle of a drawing: what the panel holds while and after it is stretched one way. */
  content?: LayoutPanel['content'];
  /** The smallest box of this drag, when it is not the usual one. */
  min?: { widthMm: number; heightMm: number };
  startClientX: number;
  startClientY: number;
  orig: { xMm: number; yMm: number; widthMm: number; heightMm: number };
  cur: { xMm: number; yMm: number; widthMm: number; heightMm: number };
  moved: boolean;
  lockX: number | null;
  lockY: number | null;
}

/** Figure widths that fit every journal's columns (no journal names). */
const PRIMARY_PRESET_PILLS: Array<{ id: JournalPresetId; label: string; mm: string }> = [
  { id: 'single', label: '1 column', mm: '85 mm' },
  { id: 'one-and-half', label: '1.5 column', mm: '120 mm' },
  { id: 'double', label: '2 column', mm: '174 mm' },
];

const LABEL_OPTIONS: Array<{ id: PanelLabelStyle; label: string; aria: string }> = [
  { id: 'lowercase-bold', label: 'a, b, c', aria: 'Lowercase bold panel labels (a, b, c)' },
  { id: 'uppercase-bold', label: 'A, B, C', aria: 'Uppercase bold panel labels (A, B, C)' },
  { id: 'none', label: 'Off', aria: 'Hide panel labels' },
];

const CVD_OPTIONS: Array<{ id: CvdSimulationMode; label: string; title: string }> = [
  { id: 'none', label: 'Normal', title: 'Normal trichromatic vision' },
  { id: 'deuteranopia', label: 'Deutan', title: 'Simulate Deuteranopia (red-green, green-blind)' },
  { id: 'protanopia', label: 'Protan', title: 'Simulate Protanopia (red-green, red-blind)' },
  { id: 'tritanopia', label: 'Tritan', title: 'Simulate Tritanopia (blue-yellow)' },
];

/** Panels a chemical structure can be put on: graphs (traces too), pictures and diagrams. */
function canHoldStructure(p: LayoutPanel): boolean {
  const k = p.content?.kind;
  return k ? k === 'image' || k === 'diagram' : Boolean(p.plotId);
}

/** " (2 notes in its properties)" when the importer had something to say. */
function noteCount(n: number): string {
  return n > 0 ? ` (${n} note${n > 1 ? 's' : ''} in the properties)` : '';
}

/** A size or position in millimetres, to three decimals, without zeros at its end. */
function formatMm(value: number): string {
  return String(Math.round(value * 1000) / 1000);
}

/** The same while it is being dragged: a tenth is as fine as the pointer goes, and it stays readable. */
function formatMmLive(value: number): string {
  const rounded = Math.round(value * 10) / 10;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
}

export function formatPanelTag(index: number, style: PanelLabelStyle): string {
  if (style === 'none') return String(index + 1);
  const ch = String.fromCharCode(65 + (index % 26));
  const suffix = index >= 26 ? String(Math.floor(index / 26)) : '';
  const raw = ch + suffix;
  return style === 'lowercase-bold' || style === 'lowercase-regular'
    ? raw.toLowerCase()
    : raw.toUpperCase();
}

function GridGlyph({ kind }: { kind: '1x2' | '2x1' | '2x2' | 'fit' }) {
  const common = {
    width: 12,
    height: 12,
    viewBox: '0 0 12 12',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.25,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
    'aria-hidden': true,
    style: { flexShrink: 0 },
  };
  switch (kind) {
    case '1x2':
      return (
        <svg {...common}>
          <rect x="1.5" y="1.5" width="9" height="3.8" rx="0.8" />
          <rect x="1.5" y="6.7" width="9" height="3.8" rx="0.8" />
        </svg>
      );
    case '2x1':
      return (
        <svg {...common}>
          <rect x="1.5" y="1.5" width="3.8" height="9" rx="0.8" />
          <rect x="6.7" y="1.5" width="3.8" height="9" rx="0.8" />
        </svg>
      );
    case '2x2':
      return (
        <svg {...common}>
          <rect x="1.5" y="1.5" width="3.8" height="3.8" rx="0.8" />
          <rect x="6.7" y="1.5" width="3.8" height="3.8" rx="0.8" />
          <rect x="1.5" y="6.7" width="3.8" height="3.8" rx="0.8" />
          <rect x="6.7" y="6.7" width="3.8" height="3.8" rx="0.8" />
        </svg>
      );
    case 'fit':
      return (
        <svg {...common}>
          <path d="M1.5 4.2V2a.5.5 0 0 1 .5-.5h2.2M7.8 1.5H10a.5.5 0 0 1 .5.5v2.2M10.5 7.8V10a.5.5 0 0 1-.5.5H7.8M4.2 10.5H2a.5.5 0 0 1-.5-.5V7.8" />
          <rect x="4" y="4" width="4" height="4" rx="0.6" />
        </svg>
      );
  }
}

export function FigureComposer({ layout }: { layout: LayoutSpec }) {
  const s = useStudio();
  const phone = useOnPhone();
  const [zoom, setZoom] = useState(1.0);
  const [showGrid, setShowGrid] = useState(true);
  const [drag, setDrag] = useState<PanelDragState | null>(null);
  const [hoveredPanelId, setHoveredPanelId] = useState<string | null>(null);
  const [addMenuOpen, setAddMenuOpen] = useState(false);
  const [exportMenuOpen, setExportMenuOpen] = useState(false);
  const [galleryOpen, setGalleryOpen] = useState(false);
  const [spacingOpen, setSpacingOpen] = useState(false);
  const [previewTemplate, setPreviewTemplate] = useState<FigureLayoutTemplate | null>(null);
  const [propertiesOpen, setPropertiesOpen] = useState(false);
  /** The drawing whose single pieces are being picked and changed (its panel), if any. */
  const [editingDrawing, setEditingDrawing] = useState<string | null>(null);
  /** Chemical structure dialog: adding one (where it goes, a file to start from) or changing a panel's. */
  const [structureDialog, setStructureDialog] = useState<
    | {
        mode: 'add';
        cellIndex?: number | null;
        atMm?: { x: number; y: number };
        seed?: { text: string; fileName?: string };
        /** Put it on this panel (a graph, picture, trace...) instead of a panel of its own. */
        onPanelId?: string;
      }
    | { mode: 'edit'; panelId: string }
    | { mode: 'edit-inset'; panelId: string; insetId: string }
    | null
  >(null);
  /** Molecule dialog (New panel ▸ Illustration): making a molecule from a structure file, or changing a panel's. */
  const [moleculeDialog, setMoleculeDialog] = useState<
    { mode: 'add'; cellIndex?: number | null; atMm?: { x: number; y: number }; seed?: File } | { mode: 'edit'; panelId: string } | null
  >(null);
  /** The drawing page: the illustration of this panel on a page of its own, over the figure, in the state it shows. */
  const [drawingPage, setDrawingPage] = useState<{ panelId: string; stateId?: string } | null>(null);
  /** A drawing that is to be shown in a window of its own. */
  const [drawingToShow, setDrawingToShow] = useState<{ panelId: string; drawingId: string; stateId?: string } | null>(null);
  /** The window that offers the ready scenes of the starter set. */
  const [sceneDialog, setSceneDialog] = useState(false);
  /** A structure placed on a panel, selected on the figure. */
  const [selectedInset, setSelectedInset] = useState<{ panelId: string; insetId: string } | null>(null);
  const structureHostRef = useRef<string | null>(null);
  const [insetDrag, setInsetDrag] = useState<{ panelId: string; insetId: string; startX: number; startY: number; dx: number; dy: number } | null>(null);
  /** Empty layout cell the next added panel goes into (from clicking a placeholder). */
  const [addTargetCell, setAddTargetCell] = useState<number | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const fileTargetRef = useRef<{ replacePanelId?: string; cellIndex?: number; atMm?: { x: number; y: number }; channels?: boolean } | null>(null);
  const galleryRef = useRef<HTMLDivElement | null>(null);
  const spacingRef = useRef<HTMLDivElement | null>(null);

  const stageRef = useRef<HTMLDivElement | null>(null);
  const addMenuRef = useRef<HTMLDivElement | null>(null);
  const exportMenuRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<PanelDragState | null>(null);
  const [guides, setGuides] = useState<{ xMm: number | null; yMm: number | null }>({
    xMm: null,
    yMm: null,
  });
  const guidesRef = useRef<{ xMm: number | null; yMm: number | null }>({ xMm: null, yMm: null });
  const rafRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (rafRef.current !== null) window.cancelAnimationFrame(rafRef.current);
    };
  }, []);

  // Dismiss the layout gallery and spacing popovers on outside click or Escape
  useEffect(() => {
    if (!galleryOpen && !spacingOpen) return;
    const onPointerDown = (ev: MouseEvent) => {
      const target = ev.target as Node | null;
      if (galleryOpen && galleryRef.current && target && !galleryRef.current.contains(target)) {
        setGalleryOpen(false);
        setPreviewTemplate(null);
      }
      if (spacingOpen && spacingRef.current && target && !spacingRef.current.contains(target)) {
        setSpacingOpen(false);
      }
    };
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        setGalleryOpen(false);
        setSpacingOpen(false);
        setPreviewTemplate(null);
      }
    };
    window.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [galleryOpen, spacingOpen]);

  // Dismiss popovers on outside click or Escape
  useEffect(() => {
    if (!addMenuOpen && !exportMenuOpen) return;
    const onPointerDown = (ev: MouseEvent) => {
      const target = ev.target as Node | null;
      if (addMenuOpen && addMenuRef.current && target && !addMenuRef.current.contains(target)) {
        setAddMenuOpen(false);
      }
      if (exportMenuOpen && exportMenuRef.current && target && !exportMenuRef.current.contains(target)) {
        setExportMenuOpen(false);
      }
    };
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        setAddMenuOpen(false);
        setExportMenuOpen(false);
      }
    };
    window.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [addMenuOpen, exportMenuOpen]);

  const startPanelDrag = (session: PanelDragState) => {
    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    dragRef.current = session;
    guidesRef.current = { xMm: null, yMm: null };
    setDrag(session);
    setGuides({ xMm: null, yMm: null });
  };

  const startPanelResize = (ev: PointerEvent<SVGElement>, p: LayoutPanel, handle: PanelResizeHandle) => {
    ev.stopPropagation();
    try {
      // The page keeps receiving the pointer when this handle is replaced by the selected panel's.
      (ev.currentTarget.ownerSVGElement ?? ev.currentTarget).setPointerCapture(ev.pointerId);
    } catch {
      // ignore synthetic pointer events
    }
    s.setSelectedElement({ kind: 'panel', id: p.id });
    setSelectedInset(null);
    // A side of a drawing stretches it that way, its text, lines and symbols as they are; a
    // corner makes it larger or smaller in the shape it has.
    const stretch = handle.length === 1 ? drawingStretchStart(layout, p, s.workspace) : null;
    const box = stretch?.box ?? { xMm: p.xMm, yMm: p.yMm, widthMm: p.widthMm, heightMm: p.heightMm };
    startPanelDrag({
      panelId: p.id,
      mode: 'resize',
      handle,
      shape: stretch ? null : (panelShapeAt(layout, p, s.workspace) ?? stretchedDrawingShape(layout, p, s.workspace)),
      content: stretch?.content,
      min: stretch?.min,
      startClientX: ev.clientX,
      startClientY: ev.clientY,
      orig: box,
      cur: box,
      moved: false,
      lockX: null,
      lockY: null,
    });
  };

  const cancelPanelDrag = () => {
    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    dragRef.current = null;
    guidesRef.current = { xMm: null, yMm: null };
    setDrag(null);
    setGuides({ xMm: null, yMm: null });
  };

  // Hovering a layout in the gallery previews it live (nothing is committed until a click).
  const viewLayout = useMemo<LayoutSpec>(
    () => (previewTemplate ? applyLayoutTemplate(layout, previewTemplate) : layout),
    [layout, previewTemplate],
  );
  const panelLetters = useMemo(() => layoutPanelLetters(viewLayout, { forNavigation: true }), [viewLayout]);
  // The project with its results, as the exports read it (for the Source lines of a panel).
  const sourceWorkspace = useMemo(
    () => (s.snapshot ? { ...s.workspace, computedSnapshot: s.snapshot } : s.workspace),
    [s.workspace, s.snapshot],
  );
  const gapMm = layout.gapMm ?? PUB_GUTTER_MM;

  const pxPerMm = BASE_PX_PER_MM * zoom;
  const boardW = Math.round(viewLayout.widthMm * pxPerMm);
  const boardH = Math.round(viewLayout.heightMm * pxPerMm);

  const fitZoomToStage = useCallback(() => {
    const el = stageRef.current;
    if (!el) {
      setZoom(1.0);
      return;
    }
    const availW = Math.max(240, el.clientWidth - (phone ? 40 : 72));
    const availH = Math.max(phone ? 60 : 200, el.clientHeight - (phone ? 44 : 116));
    const fitW = availW / (layout.widthMm * BASE_PX_PER_MM);
    const fitH = availH / (layout.heightMm * BASE_PX_PER_MM);
    const next = Math.max(phone ? 0.3 : 0.45, Math.min(2.0, Math.floor(Math.min(fitW, fitH) * 20) / 20));
    setZoom(next);
  }, [layout.widthMm, layout.heightMm, phone]);
  const fitNow = useRef(fitZoomToStage);
  fitNow.current = fitZoomToStage;
  // On a phone the whole figure is seen when it is opened, and again when the phone is turned.
  useEffect(() => {
    const stage = stageRef.current;
    if (!phone || !stage) return;
    let width = -1;
    const look = () => {
      if (stage.clientWidth === width) return;
      width = stage.clientWidth;
      fitNow.current();
    };
    look();
    const observer = new ResizeObserver(look);
    observer.observe(stage);
    return () => observer.disconnect();
  }, [phone, layout.id]);
  const zoomNow = useRef(zoom);
  zoomNow.current = zoom;
  usePinch(stageRef, { zoom: () => zoomNow.current, setZoom: (z) => setZoom(Math.max(0.3, Math.min(2.2, z))), onStart: () => cancelPanelDrag(), handles: () => '[data-testid="composer-resize-handles"] .sc-overlay-hit' });

  const handleStageWheel = (ev: WheelEvent<HTMLDivElement>) => {
    if (!ev.ctrlKey && !ev.metaKey) return;
    ev.preventDefault();
    const step = ev.deltaY < 0 ? 0.1 : -0.1;
    setZoom((z) => Math.max(0.45, Math.min(2.2, Math.round((z + step) * 20) / 20)));
  };

  // Graph drawings made for this state of the project, kept for as long as it lasts. A panel
  // drag or resize draws the figure again on every frame; the graphs that are the same size as
  // a frame ago are not worked out again. (A drawing is never changed once made, so one can
  // stand in several figures in a row.)
  const graphScenes = useMemo(
    () => new Map<string, SceneDocument>(),
    // Started afresh whenever anything a graph is drawn from changes.
    [s.workspace, s.resolvedTables, s.snapshot, s.cvdPreview],
  );

  // Build live panel SceneDocuments (honoring non-destructive CVD simulation preview!)
  const buildLayoutSceneWithCvd = useCallback(
    (targetLayout: LayoutSpec, allowCvdPreview: boolean): SceneDocument => {
      const drawGraph = (plotSpec: PlotSpec, tbl: DataTable, widthMm: number, heightMm: number): SceneDocument => {
        const cvdSimulation = allowCvdPreview
          ? s.cvdPreview !== 'none'
            ? s.cvdPreview
            : plotSpec.cvdSimulation
          : ('none' as const);
        // the font and the size are part of the key: the same graph in two figures can be written differently
        const key = `${plotSpec.id}|${widthMm}|${heightMm}|${cvdSimulation ?? ''}|${plotSpec.fontFamily ?? ''}|${plotSpec.fontSizePt ?? ''}`;
        let scene = graphScenes.get(key);
        if (!scene) {
          if (graphScenes.size >= 96) graphScenes.clear(); // a long resize leaves one size per frame
          scene = buildPlotScene(
            { ...plotSpec, widthMm, heightMm, cvdSimulation },
            tbl,
            plotResults(plotSpec, s.workspace.analyses, s.snapshot.results),
          );
          graphScenes.set(key, scene);
        }
        return scene;
      };
      const preRendered = new Map<string, SceneDocument>();
      for (const panel of targetLayout.panels) {
        const own = s.workspace.plots.find((p) => p.id === panel.plotId);
        if (!own) continue;
        // in the font and the text size of the figure, where the graph has none of its own
        const plotSpec = plotInFigure(targetLayout, own);
        const tbl =
          s.resolvedTables[plotSpec.sourceId] ??
          s.workspace.tables.find((t) => t.id === plotSpec.sourceId);
        if (!tbl) continue;
        preRendered.set(panel.id, drawGraph(plotSpec, tbl, panel.widthMm, panel.heightMm));
      }

      const ws = { ...s.workspace, computedSnapshot: s.snapshot };
      // Axis alignment re-draws graphs at adjusted sizes: same tables, results and CVD preview.
      const renderGraph = (plotSpec: PlotSpec, _panel: LayoutPanel, widthMm: number, heightMm: number) => {
        const tbl =
          s.resolvedTables[plotSpec.sourceId] ?? s.workspace.tables.find((t) => t.id === plotSpec.sourceId);
        if (!tbl) return renderWorkspaceGraph(ws, plotSpec, widthMm, heightMm);
        return drawGraph(plotSpec, tbl, widthMm, heightMm);
      };
      return buildLayoutScene(targetLayout, ws, preRendered, { renderGraph });
    },
    [s.workspace, s.resolvedTables, s.snapshot, s.cvdPreview, graphScenes],
  );

  // A panel that is being moved is shifted on the screen as it is, and the figure is drawn again
  // once, where it is let go: drawing a whole figure of pictures for every frame of the move is
  // what made dragging slow. Two cases are still drawn again as they go: a resize (what is in the
  // panel changes size), and a graph in a figure that lines its axes up (its axes show where they
  // will land).
  const shiftsOnScreen =
    drag?.mode === 'move' &&
    viewLayout.panels.some((p) => p.id === drag.panelId && !(layout.alignAxes && !p.content));
  const sceneDrag = drag && !shiftsOnScreen ? drag : null;
  const layoutScene = useMemo<SceneDocument>(() => {
    const base = viewLayout;
    const activeLayout: LayoutSpec = sceneDrag
      ? {
          ...base,
          panels: base.panels.map((p) =>
            p.id === sceneDrag.panelId ? { ...p, ...sceneDrag.cur, ...(sceneDrag.content ? { content: sceneDrag.content } : {}) } : p,
          ),
        }
      : base;
    return buildLayoutSceneWithCvd(activeLayout, true);
  }, [viewLayout, sceneDrag, buildLayoutSceneWithCvd]);

  // Export scene ALWAYS builds with cvdSimulation: 'none' (never leaks CVD preview colors!)
  const buildExportLayoutScene = useCallback(
    (): SceneDocument => buildLayoutSceneWithCvd(layout, false),
    [layout, buildLayoutSceneWithCvd],
  );

  /** Pictures placed larger than their pixels allow (below 300 ppi), flagged on their panels. */
  const lowRes = useMemo(() => lowResolutionPanels(layout, layoutScene), [layout, layoutScene]);

  /** Save the figure; says which pictures are below 300 ppi at their size. */
  const exportFigureAs = (format: SceneExportFormat) => {
    if (!exportReady(s)) return;
    setExportMenuOpen(false);
    const scene = buildExportLayoutScene();
    try {
      downloadSceneExport(scene, layout.name, format);
    } catch (err) {
      s.notify(`Could not export: ${err instanceof Error ? err.message : String(err)}`);
      return;
    }
    const low = lowResolutionWarning(layout, scene);
    s.notify(`Exported figure as ${sceneExportLabel(format)}${low ? `. ${low}` : ''}`);
  };

  /** Put the figure on the clipboard: as a picture, or as an SVG drawing. */
  const copyFigureAs = (form: CopyForm) => {
    if (!exportReady(s)) return;
    setExportMenuOpen(false);
    void copySceneWithNotice(s.notify, 'figure', layout.name, buildExportLayoutScene, form);
  };

  const svgMarkup = useMemo(
    () =>
      renderSceneToSvg(layoutScene, {
        xmlDeclaration: false,
        pretty: false,
        svgClassName: 'sc-scene-svg',
        resolveImageHref: screenPicture,
        // The drawing being edited tells its pieces apart, so one can be picked.
        pieceIds: editingDrawing ? (d) => d.id?.endsWith(`${editingDrawing}-diagram`) === true : undefined,
      }),
    [layoutScene, editingDrawing],
  );

  // The on-screen shift of a panel being moved (see `shiftsOnScreen`): every part of the drawing
  // that belongs to the panel (its layers, its letter, its title) is moved by the same amount, and
  // put back before the drawing is next brought up to date.
  const artboardRef = useRef<HTMLDivElement>(null);
  const shiftId = drag && shiftsOnScreen && drag.moved ? drag.panelId : null;
  const shiftDx = shiftId ? drag!.cur.xMm - drag!.orig.xMm : 0;
  const shiftDy = shiftId ? drag!.cur.yMm - drag!.orig.yMm : 0;
  const shiftParts = useRef<{ markup: string; panelId: string; parts: Element[] } | null>(null);
  useLayoutEffect(() => {
    if (shiftId === null) {
      shiftParts.current = null;
      return;
    }
    const svg = artboardRef.current?.querySelector('svg.sc-scene-svg');
    if (!svg || (shiftDx === 0 && shiftDy === 0)) return;
    let found = shiftParts.current;
    if (!found || found.markup !== svgMarkup || found.panelId !== shiftId) {
      const parts: Element[] = [];
      for (const el of svg.querySelectorAll('[data-panelid]')) {
        if (el.getAttribute('data-panelid') !== shiftId) continue;
        // A part inside a part already found moves with it.
        if (parts.some((p) => p.contains(el))) continue;
        parts.push(el);
      }
      found = { markup: svgMarkup, panelId: shiftId, parts };
      shiftParts.current = found;
    }
    const own = found.parts.map((el) => el.getAttribute('transform'));
    found.parts.forEach((el, i) => el.setAttribute('transform', `translate(${shiftDx} ${shiftDy})${own[i] ? ` ${own[i]}` : ''}`));
    const { parts } = found;
    return () => {
      parts.forEach((el, i) => {
        if (own[i] === null) el.removeAttribute('transform');
        else el.setAttribute('transform', own[i]!);
      });
    };
  }, [shiftId, shiftDx, shiftDy, svgMarkup]);

  // Lazy visual thumbnails for "+ Add Panel" popover
  const plotThumbnails = useMemo(() => {
    if (!addMenuOpen) return new Map<string, string>();
    const map = new Map<string, string>();
    for (const plotSpec of s.workspace.plots) {
      const tbl =
        s.resolvedTables[plotSpec.sourceId] ??
        s.workspace.tables.find((t) => t.id === plotSpec.sourceId);
      if (!tbl) continue;
      const linkedResults = plotResults(plotSpec, s.workspace.analyses, s.snapshot.results);
      try {
        const scene = buildPlotScene(
          { ...plotSpec, widthMm: 86, heightMm: 60 },
          tbl,
          linkedResults,
        );
        map.set(
          plotSpec.id,
          renderSceneToSvg(scene, {
            xmlDeclaration: false,
            pretty: false,
            svgClassName: 'sc-scene-svg',
            resolveImageHref: screenPicture,
            // beside the figure and the other thumbnails in one document
            idPrefix: `menu-${plotSpec.id}-`,
          }),
        );
      } catch {
        // Fallback rendered as icon placeholder
      }
    }
    return map;
  }, [addMenuOpen, s.workspace.plots, s.workspace.tables, s.resolvedTables, s.snapshot.results]);

  const applyJournalPreset = (presetId: JournalPresetId) => {
    const preset = JOURNAL_PRESETS[presetId];
    if (!preset) return;
    const summary = presetId === 'custom' ? 'Figure size: custom (drag the page edge or type a size)' : `Figure size: ${preset.label}`;
    s.updateLayout(
      layout.id,
      (l) =>
        // The panels follow the new width; the letter style stays as chosen.
        resizeLayoutWidth(
          {
            ...l,
            journalPreset: presetId,
            // Custom keeps the current page; full page sets the height too.
            heightMm:
              presetId === 'custom'
                ? l.heightMm
                : presetId === 'full-page'
                  ? preset.defaultHeightMm
                  : Math.max(l.heightMm, Math.min(preset.defaultHeightMm, 125)),
          },
          presetId === 'custom' ? l.widthMm : preset.widthMm,
        ),
      summary,
    );
    s.notify(summary);
  };

  const arrangeableCount = layout.panels.filter((p) => isArrangeablePanel(p)).length;

  /** Arrange with a gallery layout as one undo step (panels in letter order, extras set aside). */
  const applyTemplate = (template: FigureLayoutTemplate, options: { fitHeight?: boolean; label?: string } = {}) => {
    const msg = options.label ?? `Arranged figure as "${template.name}"`;
    s.updateLayout(layout.id, (l) => applyLayoutTemplate(l, template, { fitHeight: options.fitHeight }), msg);
    setPreviewTemplate(null);
    setGalleryOpen(false);
    s.notify(msg);
  };

  const autoArrangeGrid = (cols: number, rows: number, label?: string) => {
    const neededRows = Math.max(rows, Math.ceil(Math.max(1, arrangeableCount) / cols));
    applyTemplate(gridLayoutTemplate(neededRows, cols), {
      fitHeight: false,
      label: label ?? `Arranged panels in ${cols}×${neededRows} grid (${formatMm(gapMm)} mm gap)`,
    });
  };

  /** Re-flow after a spacing change; a free arrangement keeps its positions. */
  const updateSpacing = (patch: Partial<LayoutSpec>, summary: string) => {
    s.updateLayout(layout.id, (l) => reflowLayoutTemplate({ ...l, ...patch }), summary);
  };

  /** Add assets and a panel in one undo step. Pictures/diagrams go into an empty layout cell. */
  const addContentPanel = (
    content: LayoutPanelContent,
    size: { widthMm: number; heightMm: number },
    summary: string,
    options: {
      assets?: WorkspaceAsset[];
      cellIndex?: number | null;
      atMm?: { x: number; y: number };
      /** What the panel shows, put into the project in the same undo step (an illustration). */
      first?: (ws: SigCurveWorkspace) => SigCurveWorkspace;
    } = {},
  ): string => {
    const m = layout.marginMm;
    const w = Math.min(size.widthMm, layout.widthMm - m.left - m.right);
    // An illustration is shown at its real size: the page grows for one that is taller than the page.
    const realSize = content.kind === 'illustration';
    const h = realSize ? size.heightMm : Math.min(size.heightMm, layout.heightMm - m.top - m.bottom);
    const at = options.atMm ?? { x: m.left + 2, y: m.top + 2 };
    const panel: LayoutPanel = {
      id: `panel-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      plotId: '',
      content,
      xMm: Math.round(clampMm(at.x, 0, Math.max(0, layout.widthMm - w)) * 10) / 10,
      yMm: Math.round(clampMm(at.y, 0, Math.max(0, layout.heightMm - h)) * 10) / 10,
      widthMm: Math.round(w * 10) / 10,
      heightMm: Math.round(h * 10) / 10,
    };
    const place = (l: LayoutSpec): LayoutSpec => {
      const added = { ...l, panels: [...l.panels, panel] };
      // Drops at a point go where they were put.
      if (options.atMm) return realSize ? pageHoldingPanel(added, panel.id) : added;
      // Text and shapes start in free space (not over a panel letter); the layout is untouched.
      if (!isArrangeablePanel(panel)) {
        const spot = findFreePanelRect(l, panel.widthMm, panel.heightMm);
        const { artboardHeightMm, ...rect } = spot;
        return { ...l, heightMm: artboardHeightMm, panels: [...l.panels, { ...panel, ...rect }] };
      }
      if (l.template && options.cellIndex != null) return movePanelToCell(added, panel.id, options.cellIndex);
      // Next empty cell, else free space (the page grows); never on top of another panel.
      return addPanelToLayout(l, panel).layout;
    };
    s.commitWorkspace(
      (before) => {
        const prev = options.first ? options.first(before) : before;
        const assets = options.assets?.length ? [...(prev.assets ?? []), ...options.assets] : prev.assets;
        // A picture's panel takes the picture's shape, and the figure stays boxy.
        const placeAndFit = (l: LayoutSpec) => respacePicturePanel(place(l), panel.id, { assets });
        return { ...prev, assets, layouts: prev.layouts.map((l) => (l.id === layout.id ? placeAndFit(l) : l)) };
      },
      { action: 'edit_layout', targetId: layout.id, summary },
    );
    s.setSelectedElement({ kind: 'panel', id: panel.id });
    setAddTargetCell(null);
    setAddMenuOpen(false);
    return panel.id;
  };

  /** Swap the file behind a picture or diagram panel, keeping its fit, crop, scale bar and border. */
  const replaceFigureFile = async (file: File, panelId: string) => {
    if (!isFigureFileName(file.name)) {
      s.notify(`"${file.name}" is not a ${PICTURE_TYPES} file`);
      return;
    }
    try {
      const imported = await importFigureFile(file);
      // A drawing that showed just its artwork does so with the new file too; the user's own crop stays.
      const cropOf = (content: DiagramPanelContent, assets: SigCurveWorkspace['assets']) => {
        const old = resolveDiagramDrawing({ assets }, content);
        if (!old || imported.content.kind !== 'diagram') return content.crop;
        const shown = drawingAreaShown(old, content.crop);
        return shown === 'artwork' || (shown === 'page' && !drawingArtworkCrop(old)) ? imported.content.crop : content.crop;
      };
      s.commitWorkspace(
        (prev) => ({
          ...prev,
          assets: [...(prev.assets ?? []), ...imported.assets],
          layouts: prev.layouts.map((l) =>
            l.id === layout.id
              ? {
                  ...l,
                  panels: l.panels.map((p) =>
                    p.id === panelId && p.content?.kind === imported.content.kind
                      ? {
                          ...p,
                          // New file, same fit / crop / scale bar / border.
                          content: {
                            ...p.content,
                            assetId: (imported.content as { assetId: string }).assetId,
                            ...(imported.content.kind === 'diagram' && p.content.kind === 'diagram'
                              ? { drawingAssetId: imported.content.drawingAssetId, crop: cropOf(p.content, prev.assets) }
                              : {}),
                            // Fluorescence channels come (or go) with the new file.
                            ...(imported.content.kind === 'image'
                              ? { channels: imported.content.channels, channelView: imported.content.channels ? (imported.content.channelView ?? { mode: 'merge' }) : undefined }
                              : {}),
                            // A spliced picture: the new file replaces the first piece.
                            ...(p.content.kind === 'image' && p.content.pieces?.length
                              ? {
                                  pieces: p.content.pieces.map((pc, i) =>
                                    i === 0 ? { ...pc, assetId: (imported.content as { assetId: string }).assetId } : pc,
                                  ),
                                }
                              : {}),
                          } as LayoutPanelContent,
                        }
                      : p,
                  ),
                }
              : l,
          ),
        }),
        { action: 'edit_layout', targetId: layout.id, summary: `Replaced with "${file.name}"` },
      );
      s.notify(`Added "${file.name}"${noteCount(imported.warnings.length)}`);
    } catch (err) {
      s.notify(`Could not add "${file.name}": ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  /**
   * What an analysis program sent with a link, of the files just read: values fill the graph they
   * filled before or become a bar graph, and a plot that is here already goes into its panel.
   * Nothing is committed here: `first` and `then` make the changes, so that one drop is one undo
   * step. `then` adds the new graphs, after the pictures of the same drop have their places.
   */
  const takeSent = <T extends { name: string; imported: ImportedFigureAsset }>(items: T[], target: { cellIndex?: number | null; atMm?: { x: number; y: number } }) => {
    const steps: Array<{ late: boolean; run: (ws: SigCurveWorkspace) => SigCurveWorkspace }> = [];
    const notes: string[] = [];
    const summaries: string[] = [];
    const dirty: string[] = [];
    let select: string | undefined;
    let draft = s.workspace;
    let early = s.workspace;
    const at = target.atMm;
    // Counted now: the caller takes what is done out of the list afterwards.
    const alone = items.length === 1;
    const panelsOf = (n: number) => `${n} panel${n === 1 ? '' : 's'}`;

    const plots: T[] = [];
    for (const r of items) {
      const link = r.imported.sent;
      if (link?.kind !== 'values') {
        plots.push(r);
        continue;
      }
      const place = (l: LayoutSpec, panel: LayoutPanel): LayoutSpec => {
        // Dropped alone at a point: the new graph goes where it was put. With other things, in the next free place.
        if (at && alone) {
          const x = Math.round(clampMm(at.x, 0, Math.max(0, l.widthMm - panel.widthMm)) * 10) / 10;
          const y = Math.round(clampMm(at.y, 0, Math.max(0, l.heightMm - panel.heightMm)) * 10) / 10;
          return { ...l, panels: [...l.panels, { ...panel, xMm: x, yMm: y }] };
        }
        if (l.template && target.cellIndex != null && alone) return movePanelToCell({ ...l, panels: [...l.panels, panel] }, panel.id, target.cellIndex);
        return addPanelToLayout(l, panel).layout;
      };
      const options = { stamp: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`, atMm: at, place };
      const got = applySentValues(draft, layout.id, link, options);
      if (!got) continue;
      draft = got.workspace;
      const run = (ws: SigCurveWorkspace) => applySentValues(ws, layout.id, link, options)?.workspace ?? ws;
      // A new graph that comes with other things finds its place once those are on the page.
      const late = got.panelId !== undefined && !alone;
      if (!late) early = run(early);
      steps.push({ late, run });
      notes.push(got.message);
      summaries.push(got.summary);
      dirty.push(got.tableId);
      if (got.panelId) select = got.panelId;
    }

    // Plots: known by their link, or by the very same picture of the data from before the program wrote links.
    const again = new Map<string, T>();
    const rest = plots.filter((r) => {
      const link = r.imported.sent;
      const panel = link && r.imported.content.kind === 'diagram' ? findSentPanel(layout, s.workspace.assets, link) : undefined;
      if (!panel || again.has(panel.id)) return true;
      again.set(panel.id, r);
      return false;
    });
    const updated = again.size;
    for (const [id, r] of findSamePicturePanels(layout, s.workspace.assets, rest)) {
      again.set(id, r);
      rest.splice(rest.indexOf(r), 1);
    }
    // Dropped alone onto an older plot of the same kind: the user points at the panel it replaces.
    let onto = false;
    if (alone && at && rest.length === 1 && again.size === 0) {
      const under = findPlotUnder(layout, s.workspace.assets, at, rest[0].imported);
      if (under) {
        again.set(under.id, rest[0]);
        rest.splice(0, 1);
        onto = true;
      }
    }
    // New plots next to older ones that have no link: say how the older ones get one.
    const fresh = rest.find((r) => r.imported.sent?.kind === 'plot');
    const hint = fresh && hasUnlinkedPlots(layout, s.workspace.assets, fresh.imported) ? 'Older plots here have no link: a new plot dropped onto one replaces it' : '';
    if (again.size > 0) {
      const linked = again.size - updated;
      const byPanel = new Map([...again].map(([id, r]) => [id, r.imported]));
      const [firstId, first] = [...again][0];
      const from = first.imported.sent?.app ?? 'the other program';
      const panel = layout.panels.find((p) => p.id === firstId);
      const tag = panel ? panelLetters.get(panel.id) || panelDisplayName(panel) : '';
      const done = onto
        ? `Replaced the plot in panel ${tag} with "${first.name}" from ${from}: sent again, the plot updates it`
        : linked === 0
          ? again.size === 1
            ? `Updated panel ${tag} from ${from} ("${first.name}")`
            : `Updated ${panelsOf(updated)} from ${from}`
          : updated === 0
            ? `Linked ${again.size === 1 ? `panel ${tag}` : panelsOf(linked)} to ${from}: sent again, ${again.size === 1 ? 'the plot updates it' : 'the plots update them'}`
            : `Updated ${panelsOf(updated)} from ${from} and linked ${linked} more`;
      const run = (ws: SigCurveWorkspace) => replaceSentPanels(ws, layout.id, byPanel);
      early = run(early);
      steps.push({ late: false, run });
      notes.push(done);
      summaries.push(done);
      select ??= [...again.keys()][again.size - 1];
    }
    return {
      rest,
      any: steps.length > 0,
      first: (ws: SigCurveWorkspace) => steps.filter((step) => !step.late).reduce((w, step) => step.run(w), ws),
      then: (ws: SigCurveWorkspace) => steps.filter((step) => step.late).reduce((w, step) => step.run(w), ws),
      /** The figure as the pictures of this drop find it. */
      layout: early.layouts.find((l) => l.id === layout.id) ?? layout,
      notes: notes.length ? [`${notes.join('. ')} — ⌘Z to undo`] : [],
      hint,
      summary: summaries.length === 1 ? summaries[0] : `Took ${summaries.length} things from an analysis program`,
      dirty,
      select,
    };
  };

  /**
   * Add picture and drawing files as panels, in one undo step. Several go side by side; a drawing
   * that states its real size is placed at that size when it fits the page.
   */
  const addFigureFiles = async (
    files: File[],
    target: {
      cellIndex?: number | null;
      atMm?: { x: number; y: number };
      replacePanelId?: string;
      note?: string | null;
      /** The only file, already read (a pasted drawing). */
      imported?: ImportedFigureAsset;
    } = {},
  ) => {
    if (target.replacePanelId) {
      if (files[0]) await replaceFigureFile(files[0], target.replacePanelId);
      return;
    }
    // By name (plot 2 before plot 10), so the panel letters follow the file names.
    const ordered = files.length > 1 ? [...files].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true })) : files;
    const read: Array<{ id: string; name: string; imported: ImportedFigureAsset }> = [];
    const problems: string[] = [];
    for (const file of ordered) {
      if (!isFigureFileName(file.name)) {
        problems.push(`"${file.name}" is not a ${PICTURE_TYPES} file`);
        continue;
      }
      try {
        const imported = (ordered.length === 1 && target.imported) || (await importFigureFile(file));
        read.push({ id: `panel-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`, name: imported.assets[0]?.name ?? file.name, imported });
      } catch (err) {
        problems.push(`Could not add "${file.name}": ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    if (read.length === 0) {
      s.notify(problems.join('. ') || 'Nothing to add');
      return;
    }
    // From an analysis program, with a link: values fill a graph, and a plot sent before replaces its panel.
    const sentIn = takeSent(read, target);
    const said = sentIn.notes;
    const sentIds = sentIn.dirty.length ? sentIn.dirty : undefined;
    read.splice(0, read.length, ...sentIn.rest);
    if (read.length === 0) {
      if (sentIn.any) {
        s.commitWorkspace((ws) => sentIn.then(sentIn.first(ws)), { action: 'edit_layout', targetId: layout.id, summary: sentIn.summary }, sentIds);
        if (sentIn.select) s.setSelectedElement({ kind: 'panel', id: sentIn.select });
      }
      s.notify([...said, target.note, ...problems].filter(Boolean).join('. ') || 'Nothing to add');
      return;
    }
    if (read.length > 1) cropAlike(read.map((r) => r.imported)).forEach((imported, i) => (read[i].imported = imported));
    const pictures = read.map(({ id, imported }) => ({ id, content: imported.content, aspect: imported.aspect }));
    const newAssets = read.flatMap((r) => r.imported.assets);
    const options = { cellIndex: target.cellIndex, atMm: target.atMm };
    const only = read.length === 1 ? read[0] : null;
    s.commitWorkspace(
      (before) => {
        // What came with a link first, in the same undo step.
        const prev = sentIn.first(before);
        const assets = [...(prev.assets ?? []), ...newAssets];
        return sentIn.then({ ...prev, assets, layouts: prev.layouts.map((l) => (l.id === layout.id ? addFigurePictures(l, pictures, { assets }, options) : l)) });
      },
      {
        action: 'edit_layout',
        targetId: layout.id,
        summary: only ? `Added ${only.imported.kind === 'image' ? 'picture' : 'diagram'} "${only.name}"` : `Added ${read.length} pictures`,
      },
      sentIds,
    );
    s.setSelectedElement({ kind: 'panel', id: read[read.length - 1].id });
    setAddTargetCell(null);
    setAddMenuOpen(false);
    // One picture added: open it on its own page, ready for labels.
    if (only?.imported.kind === 'image') openPictureEditor(layout.id, only.id);

    let done = `Added ${read.length} pictures`;
    if (only) {
      const ws = { assets: newAssets };
      const size = drawingOriginalSizeMm(only.imported.content, ws);
      const placed = size ? addFigurePictures(sentIn.layout, pictures, { assets: [...(s.workspace.assets ?? []), ...newAssets] }, options) : null;
      const panel = placed?.panels.find((p) => p.id === only.id);
      const mm = size ? `${formatMm(size.widthMm)} × ${formatMm(size.heightMm)} mm` : '';
      done = `Added "${only.name}"`;
      if (placed && panel) done += isAtOriginalSize(placed, panel, ws) ? ` at its original size (${mm})` : `, scaled to fit (original size ${mm})`;
      if (only.imported.content.kind === 'diagram' && only.imported.content.crop) done += ', cropped to the artwork';
    }
    const notes = noteCount(read.reduce((n, r) => n + r.imported.warnings.length, 0));
    s.notify([...said, done + notes, sentIn.hint, target.note, ...problems].filter(Boolean).join('. '));
  };

  /** Fluorescence channels: one multi-channel file, or one file per channel, as one picture. */
  const addChannelFiles = async (files: File[], target: { cellIndex?: number | null } = {}) => {
    try {
      const imported = await importChannelFiles(files);
      const avail = layout.widthMm - layout.marginMm.left - layout.marginMm.right;
      const w = Math.min(80, Math.max(30, (avail - gapMm) / 2));
      const n = imported.content.kind === 'image' ? (imported.content.channels?.length ?? 0) : 0;
      const panelId = addContentPanel(
        imported.content,
        { widthMm: w, heightMm: Math.max(15, Math.min(120, w * imported.aspect)) },
        `Added fluorescence picture (${n} channel${n === 1 ? '' : 's'})`,
        { assets: imported.assets, cellIndex: target.cellIndex },
      );
      openPictureEditor(layout.id, panelId);
      const note = imported.warnings.length ? `: ${imported.warnings.join('; ')}` : '';
      s.notify(`Added ${n} channel${n === 1 ? '' : 's'}${note}`);
    } catch (err) {
      s.notify(`Could not add the channels: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const openFigureFilePicker = (target: { replacePanelId?: string; cellIndex?: number; channels?: boolean } = {}) => {
    fileTargetRef.current = target;
    fileInputRef.current?.click();
  };

  // Insert ▸ Image…, the navigator and the New panel dialog open this figure and ask for the picker.
  const createDrawingRef = useRef<(start?: 'topology' | 'domains') => void>(() => undefined);
  const openPickerRef = useRef(openFigureFilePicker);
  openPickerRef.current = openFigureFilePicker;
  useEffect(() => {
    const check = () => {
      const kind = takeFigurePictureRequest(layout.id);
      if (kind === 'structure') setStructureDialog({ mode: 'add', onPanelId: structureHostRef.current ?? undefined });
      else if (kind === 'illustration') setMoleculeDialog({ mode: 'add' });
      else if (kind === 'drawing' || kind === 'topology' || kind === 'domains') createDrawingRef.current(kind === 'drawing' ? undefined : kind);
      else if (kind === 'scene') setSceneDialog(true);
      else if (kind === 'schematic') createDrawingRef.current();
      else if (kind) openPickerRef.current(kind === 'channels' ? { channels: true } : {});
    };
    check();
    window.addEventListener(FIGURE_PICTURE_EVENT, check);
    return () => window.removeEventListener(FIGURE_PICTURE_EVENT, check);
  }, [layout.id]);

  // Ctrl+V on the figure: a copied drawing, picture or file becomes a panel, as if dropped.
  const pasteRef = useRef<(e: ClipboardEvent) => void>(() => {});
  pasteRef.current = (e) => {
    if (e.defaultPrevented || pasteBelongsElsewhere(e.target)) return;
    const paste = readFigurePaste(e.clipboardData);
    if (!paste) return;
    e.preventDefault();
    if (paste.cells) {
      s.notify('Copied cells go in a data table: open a table and paste there');
      return;
    }
    const cellIndex = addTargetCell;
    void (async () => {
      const taken = new Set((s.workspace.assets ?? []).map((a) => a.name));
      const { files, imported, note } = await figurePasteFiles(paste, taken);
      const chem = files.find((f) => isStructureFileName(f.name));
      if (chem) {
        const text = await chem.text();
        setStructureDialog({ mode: 'add', cellIndex, seed: { text, fileName: chem.name } });
        return;
      }
      if (files.length === 0) {
        if (note) s.notify(note);
        return;
      }
      await addFigureFiles(files, { cellIndex, note, imported });
    })();
  };
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => pasteRef.current(e);
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, []);

  const addTextPanel = () =>
    addContentPanel({ kind: 'text', text: 'Text' }, { widthMm: 30, heightMm: 8 }, 'Added text', {
      atMm: addTargetCellRect() ?? undefined,
    });

  const addShapePanel = (shape: 'arrow' | 'line' | 'rect' | 'bracket') => {
    const size =
      shape === 'rect'
        ? { widthMm: 30, heightMm: 20 }
        : shape === 'bracket'
          ? { widthMm: 30, heightMm: 6 }
          : { widthMm: 25, heightMm: 5 };
    const names = { arrow: 'arrow', line: 'line', rect: 'box', bracket: 'bracket' } as const;
    addContentPanel({ kind: 'shape', shape }, size, `Added ${names[shape]}`, { atMm: addTargetCellRect() ?? undefined });
  };

  function addTargetCellRect(): { x: number; y: number } | null {
    if (addTargetCell === null) return null;
    const cell = layoutTemplateCells(layout)[addTargetCell];
    return cell ? { x: cell.rect.xMm, y: cell.rect.yMm } : null;
  }

  const panelDisplayName = (p: LayoutPanel): string => {
    const c = p.content;
    if (!c) return s.workspace.plots.find((pl) => pl.id === p.plotId)?.name ?? 'Graph';
    if (c.kind === 'image' || c.kind === 'diagram') return s.workspace.assets?.find((a) => a.id === c.assetId)?.name ?? 'Picture';
    if (c.kind === 'text') return c.text.split('\n')[0].slice(0, 24) || 'Text';
    if (c.kind === 'molecule') return c.caption?.trim() || c.identifiers?.formula || 'Structure';
    if (c.kind === 'illustration') return s.workspace.illustrations?.find((d) => d.id === c.illustrationId)?.name || 'Schematic';
    return c.shape === 'rect' ? 'Box' : c.shape[0].toUpperCase() + c.shape.slice(1);
  };

  const exportSourceData = () => {
    if (!exportReady(s)) return;
    try {
      const out = buildFigureSourceData({ ...s.workspace, computedSnapshot: s.snapshot }, layout.id);
      triggerFileDownload(out.filename, out.bytes, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      s.notify(`Downloaded ${out.filename} (${out.sheetNames.length - 1} panel sheets)`);
    } catch (err) {
      s.notify(`Source data export failed: ${err instanceof Error ? err.message : String(err)}`);
    }
    setExportMenuOpen(false);
  };

  const autoFitPanels = () => {
    const count = Math.max(1, arrangeableCount);
    const aspect = layout.widthMm / Math.max(1, layout.heightMm);
    let cols = 1;
    let rows = 1;
    if (count === 1) {
      cols = 1;
      rows = 1;
    } else if (count === 2) {
      if (aspect >= 1.1) {
        cols = 2;
        rows = 1;
      } else {
        cols = 1;
        rows = 2;
      }
    } else if (count === 3) {
      if (layout.widthMm >= 165) {
        cols = 3;
        rows = 1;
      } else {
        cols = 2;
        rows = 2;
      }
    } else if (count === 4) {
      cols = 2;
      rows = 2;
    } else {
      cols = Math.min(3, Math.max(2, Math.round(Math.sqrt(count * aspect))));
      rows = Math.ceil(count / cols);
    }
    autoArrangeGrid(
      cols,
      rows,
      `Auto-fitted ${count} ${count === 1 ? 'panel' : 'panels'} into ${cols}×${rows} grid (${formatMm(gapMm)} mm gap)`,
    );
  };

  const addLinkedPanel = (plotId: string) => {
    const idx = layout.panels.length;
    const plotName = s.workspace.plots.find((pl) => pl.id === plotId)?.name ?? plotId;
    const defaultW = Math.min(
      86,
      Math.max(36, (layout.widthMm - layout.marginMm.left - layout.marginMm.right - gapMm) / 2),
    );
    const defaultH = Math.min(64, Math.max(32, layout.heightMm - layout.marginMm.top - layout.marginMm.bottom));
    const panel: LayoutPanel = {
      id: `panel-${Date.now().toString(36)}`,
      plotId,
      xMm:
        Math.round(
          Math.min(
            layout.widthMm - defaultW - layout.marginMm.right,
            layout.marginMm.left + (idx % 2) * (defaultW + gapMm),
          ) * 10,
        ) / 10,
      yMm:
        Math.round(
          Math.min(
            layout.heightMm - defaultH - layout.marginMm.bottom,
            layout.marginMm.top + Math.floor(idx / 2) * (defaultH + gapMm),
          ) * 10,
        ) / 10,
      widthMm: Math.round(defaultW * 10) / 10,
      heightMm: Math.round(defaultH * 10) / 10,
    };
    const targetCell = addTargetCell;
    const layoutFull = Boolean(
      layout.template && targetCell === null && !layout.template.cells.some((c) => !c.panelId),
    );
    s.updateLayout(
      layout.id,
      (l) => {
        if (l.template && targetCell !== null) return movePanelToCell({ ...l, panels: [...l.panels, panel] }, panel.id, targetCell);
        // Next empty cell, else free space (the page grows); never on top of another panel.
        return addPanelToLayout(l, panel).layout;
      },
      `Added panel "${plotName}" to figure`,
    );
    s.notify(
      layoutFull
        ? `Added panel "${plotName}". The layout was full: choose a bigger one under Layout`
        : `Added panel "${plotName}"`,
    );
    s.setSelectedElement({ kind: 'panel', id: panel.id });
    setAddTargetCell(null);
    setAddMenuOpen(false);
  };

  const removePanel = (panelId: string) => {
    s.updateLayout(
      layout.id,
      (l) => {
        const kept = { ...l, panels: l.panels.filter((p) => p.id !== panelId) };
        // Its layout cell stays as an empty placeholder.
        return l.template
          ? reflowLayoutTemplate(kept)
          : kept;
      },
      'Removed panel from figure',
    );
    s.notify('Removed panel from figure');
    if (s.selectedElement?.kind === 'panel' && s.selectedElement.id === panelId) {
      s.setSelectedElement(null);
    }
  };

  const handleSyncAllPanelStyles = () => {
    if (s.copiedPlotStyle) {
      s.applyCopiedPlotStyle('all');
      setExportMenuOpen(false);
      return;
    }
    const sourcePlotId = layout.panels[0]?.plotId ?? s.workspace.plots[0]?.id;
    const sourcePlot = s.workspace.plots.find((pl) => pl.id === sourcePlotId);
    if (!sourcePlot) {
      s.notify('Add at least one graph panel to sync styles');
      setExportMenuOpen(false);
      return;
    }
    const dataOf = (pl: PlotSpec) =>
      [
        s.resolvedTables[pl.sourceId] ?? s.workspace.tables.find((t) => t.id === pl.sourceId),
        plotResults(pl, s.workspace.analyses, s.snapshot.results),
      ] as const;
    const templateStyle = extractPlotStyle(sourcePlot, ...dataOf(sourcePlot));
    const panelPlotIds = new Set(layout.panels.map((p) => p.plotId));
    const targetIds = panelPlotIds.size > 0 ? panelPlotIds : new Set(s.workspace.plots.map((p) => p.id));
    s.copyPlotStyle(sourcePlot.id);
    s.commitWorkspace(
      (prev) => ({
        ...prev,
        plots: prev.plots.map((pl) =>
          targetIds.has(pl.id) && pl.id !== sourcePlot.id
            ? applyPlotStylePatch(pl, templateStyle, ...dataOf(pl))
            : pl,
        ),
      }),
      {
        action: 'plot:magic_sync_layout',
        targetId: layout.id,
        summary: `Synced all figure panel styles from "${sourcePlot.name}"`,
      },
    );
    s.notify(`Synced all panel styles from "${sourcePlot.name}"`);
    setExportMenuOpen(false);
  };

  const handleDownloadReproBundle = () => {
    if (!exportReady(s)) return;
    try {
      const figureSvg = exportSceneToSvg(buildExportLayoutScene(), { includeGeneratorComment: true });
      const bundle = exportReproducibleCodeBundle(s.workspace, {
        layoutId: layout.id,
        title: layout.name || s.workspace.name,
        figureSvg,
      });
      triggerFileDownload(bundle.filename, bundle.bytes, bundle.mimeType);
      s.notify(`Downloaded ${bundle.filename} (${bundle.summary.fileCount} files)`);
    } catch (err) {
      s.notify(`Bundle export failed: ${err instanceof Error ? err.message : String(err)}`);
    }
    setExportMenuOpen(false);
  };

  const handlePointerMove = (e: PointerEvent<SVGSVGElement>) => {
    const curDrag = dragRef.current;
    if (!curDrag) return;
    const dxPx = e.clientX - curDrag.startClientX;
    const dyPx = e.clientY - curDrag.startClientY;
    const moved = curDrag.moved || Math.hypot(dxPx, dyPx) >= DRAG_THRESHOLD_PX;
    if (!moved) return;

    const dxMm = dxPx / pxPerMm;
    const dyMm = dyPx / pxPerMm;
    const bypass = e.altKey;

    const others = layout.panels.filter((p) => p.id !== curDrag.panelId && !p.unplaced);
    const centerXTarget = (layout.widthMm - curDrag.orig.widthMm) / 2;
    const centerYTarget = (layout.heightMm - curDrag.orig.heightMm) / 2;
    const xTargets: SnapTarget[] = [
      { valueMm: layout.marginMm.left, kind: 'edge', label: 'left' },
      { valueMm: layout.widthMm - layout.marginMm.right - curDrag.orig.widthMm, kind: 'edge', label: 'right' },
      { valueMm: centerXTarget, kind: 'edge', label: 'center' },
      ...others.flatMap((o) => [
        { valueMm: o.xMm, kind: 'anchor' as const, label: 'left' },
        { valueMm: o.xMm + o.widthMm - curDrag.orig.widthMm, kind: 'anchor' as const, label: 'right' },
        { valueMm: o.xMm + o.widthMm + gapMm, kind: 'anchor' as const, label: 'left' },
        { valueMm: o.xMm - curDrag.orig.widthMm - gapMm, kind: 'anchor' as const, label: 'right' },
      ]),
    ];
    const yTargets: SnapTarget[] = [
      { valueMm: layout.marginMm.top, kind: 'edge', label: 'top' },
      { valueMm: layout.heightMm - layout.marginMm.bottom - curDrag.orig.heightMm, kind: 'edge', label: 'bottom' },
      { valueMm: centerYTarget, kind: 'edge', label: 'center' },
      ...others.flatMap((o) => [
        { valueMm: o.yMm, kind: 'anchor' as const, label: 'top' },
        { valueMm: o.yMm + o.heightMm - curDrag.orig.heightMm, kind: 'anchor' as const, label: 'bottom' },
        { valueMm: o.yMm + o.heightMm + gapMm, kind: 'anchor' as const, label: 'top' },
        { valueMm: o.yMm - curDrag.orig.heightMm - gapMm, kind: 'anchor' as const, label: 'bottom' },
      ]),
    ];

    let nextDrag: PanelDragState;
    let nextGuides: { xMm: number | null; yMm: number | null };

    if (curDrag.mode === 'move') {
      const snapX = resolveMagneticSnap(curDrag.orig.xMm + dxMm, xTargets, pxPerMm, {
        bypass,
        previousLockMm: curDrag.lockX,
        gridStepMm: showGrid ? 1 : undefined,
      });
      const snapY = resolveMagneticSnap(curDrag.orig.yMm + dyMm, yTargets, pxPerMm, {
        bypass,
        previousLockMm: curDrag.lockY,
        gridStepMm: showGrid ? 1 : undefined,
      });
      const visualXGuide =
        snapX.guideMm === null
          ? null
          : Math.abs(snapX.guideMm - centerXTarget) < 0.01
            ? layout.widthMm / 2
            : snapX.guideMm;
      const visualYGuide =
        snapY.guideMm === null
          ? null
          : Math.abs(snapY.guideMm - centerYTarget) < 0.01
            ? layout.heightMm / 2
            : snapY.guideMm;
      nextGuides = { xMm: visualXGuide, yMm: visualYGuide };
      nextDrag = {
        ...curDrag,
        moved: true,
        cur: {
          ...curDrag.orig,
          xMm: clampMm(snapX.valueMm, 0, Math.max(0, layout.widthMm - curDrag.orig.widthMm)),
          yMm: clampMm(snapY.valueMm, 0, Math.max(0, layout.heightMm - curDrag.orig.heightMm)),
        },
        lockX: snapX.snapped ? snapX.guideMm : null,
        lockY: snapY.snapped ? snapY.guideMm : null,
      };
    } else {
      const { orig } = curDrag;
      const handle = curDrag.handle ?? 'se';
      const west = handle.includes('w');
      const north = handle.includes('n');
      const movesX = west || handle.includes('e');
      const movesY = north || handle.includes('s');
      const resized = layout.panels.find((p) => p.id === curDrag.panelId);
      const options = {
        shape: curDrag.shape,
        min: curDrag.min ?? (resized ? minPanelSizeMm(resized) : { widthMm: 5, heightMm: 4 }),
        maxW: layout.widthMm,
        // The page grows with a panel dragged past its bottom.
        maxH: Math.max(MAX_FIGURE_HEIGHT_MM, layout.heightMm),
      };
      const edgeXTargets: SnapTarget[] = west
        ? [
            { valueMm: layout.marginMm.left, kind: 'edge' },
            ...others.flatMap((o) => [
              { valueMm: o.xMm, kind: 'anchor' as const },
              { valueMm: o.xMm + o.widthMm + gapMm, kind: 'anchor' as const },
            ]),
          ]
        : [
            { valueMm: layout.widthMm - layout.marginMm.right, kind: 'edge' },
            ...others.flatMap((o) => [
              { valueMm: o.xMm + o.widthMm, kind: 'anchor' as const },
              { valueMm: o.xMm - gapMm, kind: 'anchor' as const },
            ]),
          ];
      const edgeYTargets: SnapTarget[] = north
        ? [
            { valueMm: layout.marginMm.top, kind: 'edge' },
            ...others.flatMap((o) => [
              { valueMm: o.yMm, kind: 'anchor' as const },
              { valueMm: o.yMm + o.heightMm + gapMm, kind: 'anchor' as const },
            ]),
          ]
        : [
            { valueMm: layout.heightMm - layout.marginMm.bottom, kind: 'edge' },
            ...others.flatMap((o) => [
              { valueMm: o.yMm + o.heightMm, kind: 'anchor' as const },
              { valueMm: o.yMm - gapMm, kind: 'anchor' as const },
            ]),
          ];
      const edgesOf = (b: PanelDragState['cur']) => ({ x: west ? b.xMm : b.xMm + b.widthMm, y: north ? b.yMm : b.yMm + b.heightMm });
      const from = edgesOf(orig);
      // Where the pointer alone would put the edges (a picture's shape included), then snap those.
      const free = edgesOf(resizedPanelBox(orig, handle, from.x + dxMm, from.y + dyMm, options));
      const snap = (raw: number, targets: SnapTarget[], lock: number | null) =>
        resolveMagneticSnap(raw, targets, pxPerMm, { bypass, previousLockMm: lock, gridStepMm: showGrid ? 1 : undefined });
      const snapX = movesX ? snap(free.x, edgeXTargets, curDrag.lockX) : null;
      const snapY = movesY ? snap(free.y, edgeYTargets, curDrag.lockY) : null;
      const follow = !curDrag.shape ? null : snapX?.snapped ? 'x' : snapY?.snapped ? 'y' : null;
      const cur = resizedPanelBox(orig, handle, snapX?.valueMm ?? from.x, snapY?.valueMm ?? from.y, { ...options, follow });
      const at = edgesOf(cur);
      const lockX = snapX?.snapped && Math.abs((snapX.guideMm ?? at.x) - at.x) < 0.01 ? snapX.guideMm : null;
      const lockY = snapY?.snapped && Math.abs((snapY.guideMm ?? at.y) - at.y) < 0.01 ? snapY.guideMm : null;
      nextGuides = { xMm: movesX ? at.x : null, yMm: movesY ? at.y : null };
      nextDrag = { ...curDrag, moved: true, cur, lockX, lockY };
    }

    dragRef.current = nextDrag;
    guidesRef.current = nextGuides;

    if (rafRef.current === null) {
      rafRef.current = window.requestAnimationFrame(() => {
        rafRef.current = null;
        if (dragRef.current) {
          setDrag(dragRef.current);
          setGuides(guidesRef.current);
        }
      });
    }
  };

  const commitPanelDrag = () => {
    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    const finished = dragRef.current;
    dragRef.current = null;
    guidesRef.current = { xMm: null, yMm: null };
    setDrag(null);
    setGuides({ xMm: null, yMm: null });
    if (!finished || !finished.moved) return;

    const actionWord = finished.mode === 'resize' ? (finished.content ? 'Stretched' : 'Resized') : 'Positioned';
    const detail =
      finished.mode === 'resize'
        ? `${formatMm(finished.cur.widthMm)} × ${formatMm(finished.cur.heightMm)} mm`
        : `(${formatMm(finished.cur.xMm)}, ${formatMm(finished.cur.yMm)}) mm`;

    // In a layout grid, dropping a panel on another panel swaps them, and dropping it on an
    // empty cell moves it there. Anything else becomes a free arrangement.
    const dragged = layout.panels.find((p) => p.id === finished.panelId);
    if (layout.template && finished.mode === 'move' && dragged && isArrangeablePanel(dragged)) {
      const cx = finished.cur.xMm + finished.cur.widthMm / 2;
      const cy = finished.cur.yMm + finished.cur.heightMm / 2;
      const hit = layoutTemplateCells(layout).find(
        (c) => cx >= c.rect.xMm && cx <= c.rect.xMm + c.rect.widthMm && cy >= c.rect.yMm && cy <= c.rect.yMm + c.rect.heightMm,
      );
      if (hit && hit.panelId !== finished.panelId) {
        const other = hit.panelId;
        s.updateLayout(
          layout.id,
          (l) => (other ? swapLayoutPanels(l, finished.panelId, other) : movePanelToCell(l, finished.panelId, hit.index)),
          other ? 'Swapped panels' : 'Moved panel to an empty cell',
        );
        return;
      }
      if (hit) return; // dropped back on its own cell
    }

    s.updateLayout(
      layout.id,
      (l) => {
        if (finished.mode === 'resize') {
          const held = finished.content
            ? { ...l, panels: l.panels.map((p) => (p.id === finished.panelId ? { ...p, content: finished.content } : p)) }
            : l;
          return setPanelBox(held, finished.panelId, finished.cur);
        }
        const moved = {
          ...l,
          panels: l.panels.map((p) => (p.id === finished.panelId ? { ...p, ...finished.cur } : p)),
        };
        return l.template && dragged && isArrangeablePanel(dragged) ? clearLayoutTemplate(moved) : moved;
      },
      `${actionWord} ${finished.content ? 'drawing' : 'panel'} to ${detail}`,
    );
  };

  const hTicks = useMemo(() => {
    const out: Array<{ mm: number; major: boolean }> = [];
    for (let mm = 0; mm <= layout.widthMm; mm += 1) {
      out.push({ mm, major: mm % 5 === 0 });
    }
    return out;
  }, [layout.widthMm]);

  const vTicks = useMemo(() => {
    const out: Array<{ mm: number; major: boolean }> = [];
    for (let mm = 0; mm <= layout.heightMm; mm += 1) {
      out.push({ mm, major: mm % 5 === 0 });
    }
    return out;
  }, [layout.heightMm]);

  // Count how many times each plot is already placed on the artboard
  const placedCountByPlot = useMemo(() => {
    const counts = new Map<string, number>();
    for (const p of layout.panels) {
      counts.set(p.plotId, (counts.get(p.plotId) ?? 0) + 1);
    }
    return counts;
  }, [layout.panels]);

  // Active dragged panel metadata for the floating live dimension pill
  const activeDragMeta = useMemo(() => {
    if (!drag || !drag.moved) return null;
    const idx = layout.panels.findIndex((p) => p.id === drag.panelId);
    if (idx < 0) return null;
    const tag = panelLetters.get(drag.panelId) || panelDisplayName(layout.panels[idx]);
    const snapped = drag.lockX !== null || drag.lockY !== null;
    const leftPx = Math.max(
      8,
      Math.min(boardW - 180, (drag.cur.xMm + drag.cur.widthMm / 2) * pxPerMm - 74),
    );
    const rawTopPx = drag.cur.yMm * pxPerMm - 32;
    const topPx = rawTopPx < 6 ? drag.cur.yMm * pxPerMm + 8 : rawTopPx;
    return {
      tag,
      w: formatMmLive(drag.cur.widthMm),
      h: formatMmLive(drag.cur.heightMm),
      snapped,
      leftPx,
      topPx,
    };
  }, [drag, layout.panels, panelLetters, boardW, pxPerMm]);

  const selectedPanelMeta = useMemo(() => {
    if (drag?.moved || previewTemplate) return null;
    if (s.selectedElement?.kind !== 'panel' || !s.selectedElement.id) return null;
    const idx = layout.panels.findIndex((p) => p.id === s.selectedElement?.id);
    if (idx < 0) return null;
    const panel = layout.panels[idx];
    if (panel.unplaced) return null;
    return {
      panel,
      tag: panelLetters.get(panel.id) || panelDisplayName(panel),
      rightPx: Math.max(6, boardW - (panel.xMm + panel.widthMm) * pxPerMm + 4),
      // Beside a small or titled panel rather than on it, so its title and handles stay in reach.
      topPx: (() => {
        const top = panel.yMm * pxPerMm;
        if (panel.heightMm * pxPerMm >= 110 && !panel.title) return Math.max(4, top + 4);
        return top >= 40 ? top - 36 : top + panel.heightMm * pxPerMm + 8;
      })(),
    };
  }, [drag, previewTemplate, s.selectedElement, layout.panels, panelLetters, boardW, pxPerMm]);

  const selectedPanel = selectedPanelMeta?.panel ?? null;
  const editingPanel = editingDrawing
    ? (layout.panels.find((p) => p.id === editingDrawing && p.content?.kind === 'diagram' && !p.unplaced) ?? null)
    : null;
  // The drawing went away (deleted, undone, another figure): its pieces are no longer being edited.
  useEffect(() => {
    if (editingDrawing && (!editingPanel || previewTemplate)) setEditingDrawing(null);
  }, [editingDrawing, editingPanel, previewTemplate]);
  // Insert ▸ Chemical Structure puts it on the selected graph or picture by default.
  structureHostRef.current = selectedPanel && canHoldStructure(selectedPanel) ? selectedPanel.id : null;
  // A structure stays selected only while its panel is.
  const selectedPanelId = selectedPanel?.id ?? null;
  useEffect(() => {
    if (selectedInset && selectedInset.panelId !== selectedPanelId) setSelectedInset(null);
  }, [selectedInset, selectedPanelId]);
  const insetBoxes = useMemo(
    () => viewLayout.panels.filter((p) => !p.unplaced && p.insets?.length).flatMap((p) => panelInsetBoxes(viewLayout, p, panelLetters).map((b) => ({ ...b, panelId: p.id }))),
    [viewLayout, panelLetters],
  );
  const commitInsetDrag = () => {
    const d = insetDrag;
    setInsetDrag(null);
    if (!d || Math.hypot(d.dx, d.dy) < 0.3) return;
    const host = layout.panels.find((p) => p.id === d.panelId);
    const box = insetBoxes.find((b) => b.panelId === d.panelId && b.inset.id === d.insetId);
    if (!host || !box) return;
    const r = figurePanelContentRect(layout, host, panelLetters);
    // Its new centre as a fraction of the panel, kept so the whole structure stays inside.
    const centre = (start: number, moved: number, size: number, own: number) =>
      size > own ? Math.max(own / 2 / size, Math.min(1 - own / 2 / size, (start + moved + own / 2) / size)) : 0.5;
    const cx = centre(box.x - r.x, d.dx, r.w, box.w);
    const cy = centre(box.y - r.y, d.dy, r.h, box.h);
    setInset(d.panelId, { ...box.inset, cx: Math.round(cx * 1000) / 1000, cy: Math.round(cy * 1000) / 1000 }, 'Moved structure');
  };

  // Pictures are labelled and cropped on their own page, the way a graph is edited on its own.
  const showPicture = (panel: LayoutPanel, opts: { crop?: boolean } = {}) => {
    setPropertiesOpen(false);
    openPictureEditor(layout.id, panel.id, { crop: opts.crop });
  };

  const squareUp = () => {
    const next = squareUpLayout(layout, s.workspace);
    if (!next || next === layout) {
      s.notify(next ? 'The figure is already square' : 'Nothing to arrange');
      return;
    }
    s.updateLayout(layout.id, () => next, 'Squared up figure');
  };

  // Legend of the selected graph panel: drag it to move it (stored as a custom legend position).
  const [legendDrag, setLegendDrag] = useState<{ startX: number; startY: number; dx: number; dy: number } | null>(null);
  const legendHit = useMemo(
    () => (selectedPanel && !selectedPanel.content && selectedPanel.plotId ? findPanelLegend(layoutScene, selectedPanel.id) : null),
    [selectedPanel, layoutScene],
  );
  const commitLegendDrag = () => {
    const d = legendDrag;
    setLegendDrag(null);
    if (!d || !legendHit || !selectedPanel || Math.hypot(d.dx, d.dy) < 0.3) return;
    const offsetMm = legendOffsetAfterDrag(legendHit, d.dx, d.dy, selectedPanel);
    s.updatePlot(
      selectedPanel.plotId,
      (p) => ({ ...p, legend: { ...p.legend, position: 'custom', offsetMm } }),
      'Moved legend',
    );
  };
  const resetLegendPosition = () => {
    if (!selectedPanel?.plotId) return;
    s.updatePlot(
      selectedPanel.plotId,
      (p) => {
        const { offsetMm: _o, ...legend } = p.legend;
        return { ...p, legend: { ...legend, position: p.kind === 'roc' ? 'bottom_right' : 'top_right' } };
      },
      'Reset legend position',
    );
  };
  const unplaced = layout.panels.filter((p) => p.unplaced);
  const emptyCells = layoutTemplateCells(viewLayout).filter((c) => !c.panelId);
  const draggedPlotBox = useMemo(() => {
    if (!drag?.moved || !layout.alignAxes) return null;
    return layoutScene.metadata?.panels?.find((p) => p.panelId === drag.panelId)?.plotBoxMm ?? null;
  }, [drag, layout.alignAxes, layoutScene]);

  const findInset = (panelId: string, insetId: string): PanelInset | undefined =>
    layout.panels.find((p) => p.id === panelId)?.insets?.find((i) => i.id === insetId);
  const editedStructure =
    structureDialog?.mode === 'edit'
      ? layout.panels.find((p) => p.id === structureDialog.panelId)?.content
      : structureDialog?.mode === 'edit-inset'
        ? findInset(structureDialog.panelId, structureDialog.insetId)?.content
        : undefined;
  const updateInsets = (panelId: string, fn: (insets: PanelInset[]) => PanelInset[], summary: string) =>
    s.updateLayout(
      layout.id,
      (l) => ({
        ...l,
        panels: l.panels.map((p) => {
          if (p.id !== panelId) return p;
          const next = fn(p.insets ?? []);
          const { insets: _old, ...rest } = p;
          void _old;
          return next.length ? { ...rest, insets: next } : rest;
        }),
      }),
      summary,
    );
  const setInset = (panelId: string, inset: PanelInset, summary: string) =>
    updateInsets(panelId, (list) => list.map((i) => (i.id === inset.id ? inset : i)), summary);
  const removeInset = (panelId: string, insetId: string) => {
    setSelectedInset(null);
    updateInsets(panelId, (list) => list.filter((i) => i.id !== insetId), 'Removed structure');
  };
  const structurePlaces = viewLayout.panels
    .filter((p) => !p.unplaced && canHoldStructure(p))
    .map((p) => ({ id: p.id, label: `On panel ${panelLetters.get(p.id) || panelDisplayName(p)}${panelLetters.get(p.id) ? ` (${panelDisplayName(p)})` : ''}` }));
  const finishStructure = (content: MoleculePanelContent) => {
    const d = structureDialog;
    setStructureDialog(null);
    if (!d) return;
    const name = content.caption?.trim() || content.identifiers?.formula || 'structure';
    if (d.mode === 'edit') {
      s.updateLayout(layout.id, (l) => withPictureContent(l, d.panelId, content, s.workspace), `Changed structure ${name}`);
      return;
    }
    if (d.mode === 'edit-inset') {
      const old = findInset(d.panelId, d.insetId);
      if (old) setInset(d.panelId, { ...old, content }, `Changed structure ${name}`);
      return;
    }
    const host = d.onPanelId ? layout.panels.find((p) => p.id === d.onPanelId) : undefined;
    if (host) {
      const r = figurePanelContentRect(layout, host, panelLetters);
      const clamp = (v: number) => Math.max(0, Math.min(1, v));
      // Where it was dropped, otherwise where it covers least of the graph's points and curves.
      const at = d.atMm
        ? { cx: clamp((d.atMm.x - r.x) / r.w), cy: clamp((d.atMm.y - r.y) / r.h) }
        : suggestPanelInsetPlace(layoutScene, layout, host, content, panelLetters);
      const inset: PanelInset = {
        id: `mol-${Date.now().toString(36)}`,
        content,
        ...at,
        // On a photograph or micrograph it needs a white box to be read.
        ...(host.content?.kind === 'image' ? { background: true } : {}),
      };
      updateInsets(host.id, (list) => [...list, inset], `Added structure ${name} to panel ${panelLetters.get(host.id) || ''}`.trim());
      s.setSelectedElement({ kind: 'panel', id: host.id });
      setSelectedInset({ panelId: host.id, insetId: inset.id });
      return;
    }
    addContentPanel(content, moleculePanelSizeMm(layout, content), `Added structure ${name}`, {
      cellIndex: d.cellIndex ?? (d.atMm ? undefined : addTargetCell),
      atMm: d.atMm,
    });
  };

  /** The molecule the Molecule dialog is changing, with the project it was opened on. */
  const editedPanel = moleculeDialog?.mode === 'edit' ? layout.panels.find((p) => p.id === moleculeDialog.panelId) : undefined;
  const editedMolecule = editedPanel ? moleculeOfPanel(s.workspace, editedPanel) : null;
  /** The state of the drawing that panel shows: the dialog shows the molecule as it is seen there, and changes it there. */
  const editedContent = editedPanel?.content?.kind === 'illustration' ? editedPanel.content : undefined;
  const editedState = editedMolecule && editedContent?.stateId && editedMolecule.illustration.states?.some((st) => st.id === editedContent.stateId) ? editedContent.stateId : undefined;
  const createMolecule = (made: NewMolecule) => {
    const d = moleculeDialog;
    setMoleculeDialog(null);
    if (d?.mode !== 'add') return;
    const illustrationId = newIllustrationId();
    try {
      // Drawn here, so that a structure that cannot be drawn is told before anything is added.
      const added = withNewMolecule(s.workspace, illustrationId, made);
      const page = added.illustrations?.find((i) => i.id === illustrationId);
      if (!page) return;
      const drawn = made.drawn;
      addContentPanel({ kind: 'illustration', illustrationId }, illustrationPanelSize(layout, page), `Added molecule ${page.name}`, {
        cellIndex: d.cellIndex ?? (d.atMm ? undefined : addTargetCell),
        atMm: d.atMm,
        first: (ws) => (ws === s.workspace ? added : withNewMolecule(ws, illustrationId, { ...made, drawn })),
      });
    } catch (err) {
      s.notify(`The molecule could not be added: ${err instanceof Error ? err.message : String(err)}`);
    }
  };
  const applyMolecule = (edit: MoleculeEdit) => {
    const at = editedMolecule && { illustrationId: editedMolecule.illustration.id, partId: editedMolecule.part.id };
    setMoleculeDialog(null);
    if (!at) return;
    try {
      // in a state of the drawing: which conformation is shown goes to that state, every other setting to the molecule
      const change = (ws: SigCurveWorkspace): SigCurveWorkspace => editInState(ws, at.illustrationId, editedState, (world) => withMoleculeEdit(world, at, edit).workspace);
      const done = change(s.workspace);
      if (done === s.workspace) return;
      // the page of the drawing and the panel stay as they are: a molecule that got larger than its page is told
      const seen = (ws: SigCurveWorkspace) => {
        const d = ws.illustrations?.find((i) => i.id === at.illustrationId);
        return d ? illustrationInState(ws, d, editedState) : undefined;
      };
      const over = outgrewPage(seen(s.workspace), seen(done));
      s.commitWorkspace((prev) => (prev === s.workspace ? done : change(prev)), {
        action: 'edit_layout',
        targetId: layout.id,
        summary: `Changed molecule ${edit.name.trim() || editedMolecule.part.name}`,
      });
      if (over) s.notify(`${over} is now larger than the page of its drawing. The page and the panel are as they were: open the drawing to resize the molecule or its page`);
    } catch (err) {
      s.notify(`The molecule could not be changed: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  /** The drawing the drawing page shows; undefined when its panel or the drawing itself is gone. */
  const drawnContent = drawingPage ? layout.panels.find((p) => p.id === drawingPage.panelId)?.content : undefined;
  const drawnIllustration = drawnContent?.kind === 'illustration' ? s.workspace.illustrations?.find((d) => d.id === drawnContent.illustrationId) : undefined;
  // The drawing went away (its panel was deleted, an undo took it back): the page closes with it.
  useEffect(() => {
    if (drawingPage && !drawnIllustration) setDrawingPage(null);
  }, [drawingPage, drawnIllustration]);
  /**
   * The drawing page opens in a window of its own, so that the figure and its graphs can be changed beside it.
   * Where no window can be opened it opens here, over the figure.
   */
  const showDrawing = (panelId: string, drawingId: string, stateId?: string) => {
    setDrawingPage(null);
    setDrawingToShow({ panelId, drawingId, ...(stateId ? { stateId } : {}) });
  };
  // once the drawing is in the project: one that was just made is not there before
  useEffect(() => {
    if (!drawingToShow) return;
    const { drawingId, ...at } = drawingToShow;
    setDrawingToShow(null);
    openDrawingWindow({ drawingId, ...at }, () => {
      if (drawingHasWindows() && !phone) s.notify('No window could be opened for the drawing, so it is shown here');
      setDrawingPage(at);
    });
  }, [drawingToShow]); // eslint-disable-line react-hooks/exhaustive-deps
  const openDrawingPage = (panelId: string) => {
    setMoleculeDialog(null);
    // the page opens in the state this panel shows
    const c = layout.panels.find((p) => p.id === panelId)?.content;
    if (c?.kind === 'illustration') showDrawing(panelId, c.illustrationId, c.stateId);
  };
  const closeDrawingPage = () => {
    const shown = drawingPage;
    setDrawingPage(null);
    if (!shown || !drawnIllustration) return;
    // A page the user made larger than its panel (the page never changes by itself): the panel grows to hold
    // it. A panel is never made smaller here.
    const page = { widthMm: drawnIllustration.widthMm, heightMm: drawnIllustration.heightMm };
    if (panelGrownForDrawing(layout, shown.panelId, page) !== layout) s.updateLayout(layout.id, (l) => panelGrownForDrawing(l, shown.panelId, page), 'Fitted the panel to its drawing');
  };
  /**
   * New panel ▸ Drawing: an empty drawing in a panel of its size, and its page opened to draw on.
   * With `topology` the drawing begins with a topology diagram of six helices, with `domains` with a domain
   * map of two domains. Neither needs a structure file.
   */
  const createDrawing = (start?: 'topology' | 'domains') => {
    const illustrationId = newIllustrationId();
    const page = start === 'topology' ? { widthMm: 72, heightMm: 40 } : start === 'domains' ? { widthMm: 84, heightMm: 16 } : { widthMm: 80, heightMm: 60 };
    try {
      const panelId = addContentPanel({ kind: 'illustration', illustrationId }, illustrationPanelSize(layout, page), start === 'topology' ? 'Added topology diagram' : start === 'domains' ? 'Added domain map' : 'Added drawing', {
        cellIndex: addTargetCell,
        first: (ws) => {
          const made = addIllustration(ws, { id: illustrationId, name: start === 'topology' ? 'Topology' : start === 'domains' ? 'Domain map' : 'Drawing', ...page });
          return start ? fitPageToParts(addDrawnPart(made, illustrationId, defaultPart(start, [page.widthMm / 2, page.heightMm / 2])).workspace, illustrationId, 2) : made;
        },
      });
      showDrawing(panelId, illustrationId);
    } catch (err) {
      s.notify(`The drawing could not be added: ${err instanceof Error ? err.message : String(err)}`);
    }
  };
  createDrawingRef.current = createDrawing;
  /** A ready scene of the starter set as a new panel, with its states, opened on the drawing page. One step. */
  const createScene = (starterId: string) => {
    const illustrationId = newIllustrationId();
    try {
      const item = starterItem(starterId);
      const panelId = addContentPanel({ kind: 'illustration', illustrationId }, illustrationPanelSize(layout, { widthMm: item.widthMm, heightMm: item.heightMm }), `Added the scene ${item.name}`, {
        cellIndex: addTargetCell,
        first: (ws) => addStarterScene(ws, starterId, illustrationId).workspace,
      });
      setSceneDialog(false);
      showDrawing(panelId, illustrationId);
    } catch (err) {
      s.notify(`The scene could not be added: ${err instanceof Error ? err.message : String(err)}`);
    }
  };
  /**
   * A double-click on an illustration: a drawing that is one plain molecule opens that molecule, any other its
   * drawing page. A molecule with states, conformations, pieces or something added by hand is set on the page.
   */
  const openIllustration = (p: LayoutPanel) => {
    const c = p.content;
    const d = c?.kind === 'illustration' ? s.workspace.illustrations?.find((i) => i.id === c.illustrationId) : undefined;
    const only = d?.parts.length === 1 && d.parts[0].type === 'molecule' ? d.parts[0] : undefined;
    const plain = only && !d?.states?.length && !only.params.conformations?.length && !only.params.pieces?.length && !only.params.added?.length;
    if (!d) setPropertiesOpen(true);
    else if (plain && !drawingWindowIsOpen(d.id)) setMoleculeDialog({ mode: 'edit', panelId: p.id });
    else openDrawingPage(p.id);
  };
  /** A second panel of the drawing of this panel, beside it, that shows another state. One step. */
  const addStatePanel = (panelId: string) => {
    const id = `panel-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    try {
      const made = withStatePanel(s.workspace, layout.id, panelId, id);
      if (!made) return;
      const c = layout.panels.find((p) => p.id === panelId)?.content;
      const d = c?.kind === 'illustration' ? made.workspace.illustrations?.find((i) => i.id === c.illustrationId) : undefined;
      const name = (d ? statesOf(d).find((st) => st.id === made.stateId)?.name : undefined) ?? 'another state';
      s.commitWorkspace((prev) => (prev === s.workspace ? made.workspace : (withStatePanel(prev, layout.id, panelId, id)?.workspace ?? prev)), {
        action: 'edit_layout',
        targetId: layout.id,
        summary: made.madeState ? `Added a panel with the new state ${name}` : `Added a panel with the state ${name}`,
      });
      s.setSelectedElement({ kind: 'panel', id });
    } catch (err) {
      s.notify(`The panel could not be added: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  return (
    <div
      className="sc-canvas-wrap"
      data-testid="figure-composer"
      style={{ position: 'relative' }}
    >
      {sceneDialog && <ReadySceneDialog onCancel={() => setSceneDialog(false)} onChoose={(entry) => createScene(entry.id)} />}
      {moleculeDialog && (moleculeDialog.mode === 'add' || editedMolecule) && (
        <MoleculeFileDialog
          editing={editedMolecule ? { workspace: editedState ? stateWorld(s.workspace, editedMolecule.illustration.id, editedState) : s.workspace, illustrationId: editedMolecule.illustration.id, partId: editedMolecule.part.id } : undefined}
          seed={moleculeDialog.mode === 'add' ? moleculeDialog.seed : undefined}
          onCancel={() => setMoleculeDialog(null)}
          onCreate={createMolecule}
          onApply={applyMolecule}
        />
      )}
      {drawingPage && drawnIllustration && (
        <IllustrationPage
          workspace={s.workspace}
          layout={layout}
          illustrationId={drawnIllustration.id}
          onCommit={(fn, summary) => s.commitWorkspace((prev) => fn(prev), { action: 'edit_layout', targetId: layout.id, summary })}
          onUndo={s.undo}
          onRedo={s.redo}
          canUndo={s.canUndo}
          canRedo={s.canRedo}
          onBack={closeDrawingPage}
          notify={s.notify}
          stateId={drawingPage.stateId}
          onState={(stateId) => setDrawingPage((shown) => (shown ? { panelId: shown.panelId, ...(stateId ? { stateId } : {}) } : shown))}
        />
      )}
      {structureDialog && (structureDialog.mode === 'add' || editedStructure?.kind === 'molecule') && (
        <StructureDialog
          typography={figureTypography(layout)}
          initial={editedStructure?.kind === 'molecule' ? editedStructure : undefined}
          seed={structureDialog.mode === 'add' ? structureDialog.seed : undefined}
          places={structureDialog.mode === 'add' && structurePlaces.length > 0 ? structurePlaces : undefined}
          place={structureDialog.mode === 'add' ? (structureDialog.onPanelId ?? '') : undefined}
          onPlace={(id) => setStructureDialog((d) => (d?.mode === 'add' ? { ...d, onPanelId: id || undefined } : d))}
          onCancel={() => setStructureDialog(null)}
          onDone={finishStructure}
        />
      )}
      {/* Clean Top Bar: Visual Journal Preset Strip + 1-Click Auto-Layout + Visual Add Panel */}
      <div className="sc-canvas-bar" style={{ rowGap: 5, columnGap: 8, paddingBlock: 5 }}>
        {/* Left: Crisp Journal Preset Pills + Accessible Full Preset Selector */}
        <div
          className="sc-row"
          role="group"
          aria-label="Figure sizes"
          style={{ gap: 4, flexWrap: 'wrap', minWidth: 0 }}
        >
          {PRIMARY_PRESET_PILLS.map((preset) => {
            const isActive = layout.journalPreset === preset.id;
            return (
              <button
                key={preset.id}
                type="button"
                className={`sc-chip ${isActive ? 'active' : ''}`}
                data-testid={`composer-preset-${preset.id}`}
                aria-pressed={isActive}
                title={`${preset.label}, ${preset.mm} wide`}
                onClick={() => applyJournalPreset(preset.id)}
                style={{ padding: '2px 7px', gap: 3, fontSize: 11 }}
              >
                <span>{preset.label}</span>
                <span
                  className="sc-mono"
                  style={{ fontSize: 10, opacity: isActive ? 0.9 : 0.62 }}
                >
                  {preset.mm}
                </span>
              </button>
            );
          })}
        </div>

        {/* Right: 1-Click Auto-Layout Grid Buttons + Visual Add Panel + Grid Toggle */}
        <div className="sc-row" style={{ gap: 5, flexWrap: 'wrap' }}>
          <div
            className="sc-subtabs"
            role="group"
            aria-label="Auto-layout panel grid"
            style={{ padding: 2 }}
          >
            <button
              type="button"
              className="sc-subtab"
              data-testid="composer-layout-1x2"
              title="Arrange panels 1×2 (4 mm gutter)"
              onClick={() => autoArrangeGrid(1, 2)}
              style={{ minHeight: 22, padding: '0 6px', gap: 3, fontSize: 11 }}
            >
              <GridGlyph kind="1x2" />
              <span>1×2</span>
            </button>
            <button
              type="button"
              className="sc-subtab"
              data-testid="composer-layout-2x1"
              title="Arrange panels 2×1 (4 mm gutter)"
              onClick={() => autoArrangeGrid(2, 1)}
              style={{ minHeight: 22, padding: '0 6px', gap: 3, fontSize: 11 }}
            >
              <GridGlyph kind="2x1" />
              <span>2×1</span>
            </button>
            <button
              type="button"
              className="sc-subtab"
              data-testid="composer-layout-2x2"
              title="Arrange panels 2×2 (4 mm gutter)"
              onClick={() => autoArrangeGrid(2, 2)}
              style={{ minHeight: 22, padding: '0 6px', gap: 3, fontSize: 11 }}
            >
              <GridGlyph kind="2x2" />
              <span>2×2</span>
            </button>
            <button
              type="button"
              className="sc-subtab"
              data-testid="composer-layout-autofit"
              title="Auto-Fit all panels cleanly with 4 mm gutters"
              onClick={autoFitPanels}
              style={{ minHeight: 22, padding: '0 6px', gap: 3, fontSize: 11, color: 'var(--accent)' }}
            >
              <GridGlyph kind="fit" />
              <span>Auto-Fit</span>
            </button>
          </div>

          {/* Layout gallery */}
          <div ref={galleryRef} className="sc-popover-wrap">
            <button
              type="button"
              className={`sc-btn sc-btn-sm ${galleryOpen ? 'sc-btn-active' : ''}`}
              data-testid="composer-layout-gallery-btn"
              title="Choose a layout for the panels"
              aria-expanded={galleryOpen}
              aria-haspopup="menu"
              onClick={() => {
                setAddMenuOpen(false);
                setExportMenuOpen(false);
                setSpacingOpen(false);
                setPreviewTemplate(null);
                setGalleryOpen((o) => !o);
              }}
            >
              <Icon name="layout" size={13} />
              <span>Layout</span>
            </button>
            {galleryOpen && (
              <LayoutGallery
                panelCount={Math.max(1, arrangeableCount)}
                currentTemplateId={layout.template?.id}
                recentTemplateIds={layout.recentTemplates}
                onPreview={setPreviewTemplate}
                onApply={(t) => applyTemplate(t)}
                onFreeLayout={() => {
                  s.updateLayout(layout.id, (l) => clearLayoutTemplate(l), 'Switched to free arrangement');
                  setGalleryOpen(false);
                }}
              />
            )}
          </div>

          {/* Margins, gap and grid */}
          <div ref={spacingRef} className="sc-popover-wrap">
            <button
              type="button"
              className={`sc-btn sc-btn-sm ${spacingOpen ? 'sc-btn-active' : ''}`}
              data-testid="composer-spacing-btn"
              title="Page margins, gap between panels and grid"
              aria-expanded={spacingOpen}
              onClick={() => {
                setAddMenuOpen(false);
                setExportMenuOpen(false);
                setGalleryOpen(false);
                setSpacingOpen((o) => !o);
              }}
            >
              Spacing
            </button>
            {spacingOpen && (
              <FigureSpacingMenu
                layout={layout}
                onMargins={(marginMm) => updateSpacing({ marginMm }, 'Changed figure margins')}
                onGap={(g) => updateSpacing({ gapMm: g }, `Set gap between panels to ${formatMm(g)} mm`)}
                onReserveLabelSpace={(on) =>
                  updateSpacing({ reserveLabelSpace: on || undefined }, on ? 'Kept space for panel letters' : 'Letters drawn over panels')
                }
                onLabelPadding={(mm) =>
                  updateSpacing({ labelPaddingMm: mm > 0 ? mm : undefined }, `Set the space below panel letters and titles to ${formatMm(mm)} mm`)
                }
                onGrid={(r, c) =>
                  applyTemplate(gridLayoutTemplate(r, c), { fitHeight: false, label: `Arranged as ${r} × ${c} grid` })
                }
                onKeepBoxy={(on) =>
                  updateSpacing({ keepBoxy: on ? undefined : false }, on ? 'Figure re-spaces when pictures change' : 'Figure left as placed when pictures change')
                }
              />
            )}
          </div>

          {/* Font and text size of the figure */}
          <FigureTextMenu
            layout={layout}
            own={figureTextOwn(layout, s.workspace)}
            onFont={(fontFamily) => s.updateLayout(layout.id, (l) => ({ ...l, fontFamily }), fontFamily ? `Set the font of the figure to ${figureFontName(fontFamily)}` : 'Set the font of the figure to that of its style')}
            onSize={(fontSizePt) => s.updateLayout(layout.id, (l) => ({ ...l, fontSizePt }), `Set the text size of the figure to ${fontSizePt ?? FIGURE_TEXT_SIZE_PT} pt`)}
            onAll={() => s.commitWorkspace((ws) => figureTextForAll(ws, layout.id), { action: 'edit_layout', targetId: layout.id, summary: 'Used the font and the text size of the figure for all of it' })}
          />

          <button
            type="button"
            className="sc-btn sc-btn-sm"
            data-testid="composer-square-up"
            title="Even out the figure: every row full width, panels in a row the same height, even gaps, no white space beside pictures"
            onClick={squareUp}
          >
            Square up
          </button>

          <button
            type="button"
            className={`sc-btn sc-btn-sm ${layout.alignAxes ? 'sc-btn-active' : ''}`}
            data-testid="composer-align-axes"
            aria-pressed={layout.alignAxes === true}
            title="Line up the axes of graphs in the same row or column (plot areas, not panel boxes)"
            onClick={() =>
              s.updateLayout(
                layout.id,
                (l) => ({ ...l, alignAxes: !l.alignAxes }),
                layout.alignAxes ? 'Stopped aligning axes' : 'Aligned axes across panels',
              )
            }
          >
            Align axes
          </button>

          {/* + Add Panel with Visual Graph Thumbnails */}
          <div ref={addMenuRef} className="sc-popover-wrap">
            <button
              type="button"
              className={`sc-btn sc-btn-sm ${addMenuOpen ? 'sc-btn-active' : ''}`}
              data-testid="composer-add-panel-btn"
              title="Insert another linked workspace graph onto this multi-panel figure"
              aria-expanded={addMenuOpen}
              aria-haspopup="menu"
              onClick={() => {
                setExportMenuOpen(false);
                setGalleryOpen(false);
                setSpacingOpen(false);
                setAddTargetCell(null);
                setAddMenuOpen((open) => !open);
              }}
            >
              <Icon name="plus" size={13} />
              <span>Add Panel</span>
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept={PICTURE_ACCEPT}
              multiple
              hidden
              data-testid="composer-picture-input"
              onChange={(e) => {
                const files = Array.from(e.target.files ?? []);
                const target = fileTargetRef.current ?? {};
                fileTargetRef.current = null;
                e.target.value = '';
                if (files.length && target.channels) void addChannelFiles(files, target);
                else if (files.length) void addFigureFiles(target.replacePanelId ? files.slice(0, 1) : files, target);
              }}
            />

            {addMenuOpen && (
              <div
                className="sc-popover-menu"
                role="menu"
                data-testid="composer-add-panel-menu"
                style={{ width: 316, maxHeight: 420, overflowY: 'auto', padding: 10 }}
              >
                {addTargetCell !== null && (
                  <div className="sc-section-muted" style={{ fontSize: 11, marginBottom: 6 }}>
                    Adding to the empty cell you clicked.
                  </div>
                )}
                <div className="sc-section-muted" style={{ fontSize: 11, marginBottom: 6 }} data-testid="composer-paste-hint">
                  You can also drop files on the page, or copy a plot, drawing or picture in another program (Illustrator, Canvas X,
                  PowerPoint) and press Ctrl+V (⌘V on a Mac). From BioRender, export the figure and drop the file here.
                </div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, marginBottom: 10 }}>
                  <button
                    type="button"
                    role="menuitem"
                    className="sc-btn sc-btn-sm"
                    data-testid="composer-add-picture"
                    title="Blot, gel, micrograph or photo: PNG, JPEG or TIFF"
                    onClick={() => openFigureFilePicker({ cellIndex: addTargetCell ?? undefined })}
                  >
                    Image (blot, gel, micrograph)…
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    className="sc-btn sc-btn-sm"
                    data-testid="composer-add-channels"
                    title="Fluorescence: one multi-channel TIFF (ImageJ / Fiji, OME) or one file per channel. Shown merged in pseudocolour or channel by channel."
                    onClick={() => openFigureFilePicker({ cellIndex: addTargetCell ?? undefined, channels: true })}
                  >
                    Fluorescence channels…
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    className="sc-btn sc-btn-sm"
                    data-testid="composer-add-diagram"
                    title="Schematic or cartoon from Illustrator, Canvas X, Inkscape, BioRender and similar: SVG, PDF, AI, EMF or EPS, kept as vector"
                    onClick={() => openFigureFilePicker({ cellIndex: addTargetCell ?? undefined })}
                  >
                    Diagram (SVG, PDF, AI, EMF)…
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    className="sc-btn sc-btn-sm"
                    data-testid="composer-add-structure"
                    title="Chemical structure from a SMILES string or a MOL / SDF file, drawn in the figure's style (8 pt labels, standard bond lengths)"
                    onClick={() => {
                      setStructureDialog({ mode: 'add', cellIndex: addTargetCell });
                      setAddMenuOpen(false);
                    }}
                  >
                    Chemical structure (SMILES, MOL)…
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    className="sc-btn sc-btn-sm"
                    data-testid="composer-add-schematic"
                    title="An empty drawing page. Its toolbar adds everything a schematic can hold: molecule cartoons from structure files (PDB, mmCIF), the topology or the domain map of a protein, organelles and membranes, ready scenes, art from a file, shapes, arrows and labels. All of it can be combined in one drawing"
                    onClick={() => {
                      setAddMenuOpen(false);
                      createDrawing();
                    }}
                  >
                    Schematic
                  </button>
                  <button type="button" role="menuitem" className="sc-btn sc-btn-sm" data-testid="composer-add-text" onClick={addTextPanel}>
                    Text
                  </button>
                  <button type="button" role="menuitem" className="sc-btn sc-btn-sm" data-testid="composer-add-arrow" onClick={() => addShapePanel('arrow')}>
                    Arrow
                  </button>
                  <button type="button" role="menuitem" className="sc-btn sc-btn-sm" onClick={() => addShapePanel('line')}>
                    Line
                  </button>
                  <button type="button" role="menuitem" className="sc-btn sc-btn-sm" onClick={() => addShapePanel('rect')}>
                    Box
                  </button>
                  <button type="button" role="menuitem" className="sc-btn sc-btn-sm" onClick={() => addShapePanel('bracket')}>
                    Bracket
                  </button>
                </div>
                <div
                  className="sc-spread"
                  style={{ marginBottom: 8, paddingBottom: 6, borderBottom: '1px solid var(--line)' }}
                >
                  <span className="sc-popover-label" style={{ padding: 0 }}>
                    Workspace Graphs
                  </span>
                  <span className="sc-section-muted" style={{ fontSize: 11 }}>
                    {s.workspace.plots.length} available
                  </span>
                </div>

                {s.workspace.plots.length === 0 ? (
                  <div className="sc-section-muted" style={{ padding: '14px 8px', textAlign: 'center' }}>
                    Create a graph first to place it on this figure.
                  </div>
                ) : (
                  <div className="sc-visual-grid cols-2">
                    {s.workspace.plots.map((pl) => {
                      const thumbSvg = plotThumbnails.get(pl.id);
                      const placed = placedCountByPlot.get(pl.id) ?? 0;
                      return (
                        <button
                          key={pl.id}
                          type="button"
                          role="menuitem"
                          className="sc-visual-tile"
                          data-testid={`composer-add-plot-${pl.id}`}
                          onClick={() => addLinkedPanel(pl.id)}
                          style={{ padding: 6, alignItems: 'stretch', textAlign: 'left' }}
                        >
                          <div
                            style={{
                              width: '100%',
                              aspectRatio: '86 / 60',
                              borderRadius: 4,
                              overflow: 'hidden',
                              background: 'var(--paper)',
                              border: '1px solid var(--line)',
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                            }}
                          >
                            {thumbSvg ? (
                              <div
                                style={{ width: '100%', height: '100%', pointerEvents: 'none' }}
                                dangerouslySetInnerHTML={{ __html: thumbSvg }}
                              />
                            ) : (
                              <Icon name="graph" size={18} />
                            )}
                          </div>
                          <div
                            style={{
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'space-between',
                              gap: 4,
                              minWidth: 0,
                            }}
                          >
                            <span
                              style={{
                                fontSize: 11,
                                fontWeight: 600,
                                color: 'var(--ink)',
                                overflow: 'hidden',
                                textOverflow: 'ellipsis',
                                whiteSpace: 'nowrap',
                              }}
                              title={pl.name}
                            >
                              {pl.name}
                            </span>
                            {placed > 0 && (
                              <span
                                className="sc-badge sc-badge-accent sc-badge-pill"
                                style={{ fontSize: 9.5, padding: '0 5px' }}
                              >
                                ×{placed}
                              </span>
                            )}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>

          <button
            type="button"
            className={`sc-btn sc-btn-sm ${showGrid ? 'sc-btn-active' : ''}`}
            data-testid="composer-grid-toggle"
            aria-pressed={showGrid}
            title="Toggle 5 mm alignment grid & 1 mm magnetic snap"
            onClick={() => setShowGrid((g) => !g)}
          >
            Grid
          </button>
        </div>
      </div>

      {/* Physical-mm Rulers + Artboard Stage */}
      <div
        ref={stageRef}
        className="sc-composer-stage"
        onWheel={handleStageWheel}
        onClick={(e) => {
          if (e.target === e.currentTarget) s.setSelectedElement(null);
        }}
        style={{ paddingBottom: 80 }}
      >
        <div className="sc-composer-board-wrap">
          <div className="sc-ruler-corner">mm</div>

          {/* Horizontal 20 px Ruler (1 mm minor, 5 mm major) */}
          <svg className="sc-ruler-h" width={boardW} height={20} viewBox={`0 0 ${boardW} 20`}>
            {hTicks.map((t) => {
              const x = t.mm * pxPerMm;
              if (!t.major && pxPerMm < 2.2) return null;
              return (
                <g key={`hr-${t.mm}`}>
                  <line
                    x1={x}
                    y1={t.major ? 9 : 14}
                    x2={x}
                    y2={20}
                    stroke="var(--control)"
                    strokeWidth={1}
                  />
                  {t.mm % 10 === 0 && (
                    <text x={x + 2} y={9} fontSize={9} fill="var(--mute)">
                      {t.mm}
                    </text>
                  )}
                </g>
              );
            })}
          </svg>

          {/* Vertical 20 px Ruler */}
          <svg className="sc-ruler-v" width={20} height={boardH} viewBox={`0 0 20 ${boardH}`}>
            {vTicks.map((t) => {
              const y = t.mm * pxPerMm;
              if (!t.major && pxPerMm < 2.2) return null;
              return (
                <g key={`vr-${t.mm}`}>
                  <line
                    x1={t.major ? 9 : 14}
                    y1={y}
                    x2={20}
                    y2={y}
                    stroke="var(--control)"
                    strokeWidth={1}
                  />
                  {t.mm % 10 === 0 && t.mm > 0 && (
                    <text
                      x={8}
                      y={y + 3}
                      fontSize={8.5}
                      fill="var(--mute)"
                      transform={`rotate(-90 8 ${y + 3})`}
                    >
                      {t.mm}
                    </text>
                  )}
                </g>
              );
            })}
          </svg>

          {/* True Physical-mm White Paper Artboard */}
          <div
            className="sc-paper-sheet"
            data-testid="composer-artboard"
            ref={artboardRef}
            style={{ width: boardW, height: boardH }}
            onDragOver={(e) => {
              if (Array.from(e.dataTransfer.items ?? []).some((it) => it.kind === 'file')) {
                e.preventDefault();
                e.stopPropagation();
                e.dataTransfer.dropEffect = 'copy';
              }
            }}
            onDrop={(e) => {
              const structureFile = Array.from(e.dataTransfer.files ?? []).find((f) => isMoleculeFileName(f.name));
              if (structureFile) {
                // A PDB or mmCIF file dropped on the figure opens the Molecule dialog with it.
                e.preventDefault();
                e.stopPropagation();
                const rect = e.currentTarget.getBoundingClientRect();
                setMoleculeDialog({ mode: 'add', atMm: { x: (e.clientX - rect.left) / pxPerMm, y: (e.clientY - rect.top) / pxPerMm }, seed: structureFile });
                return;
              }
              const chem = Array.from(e.dataTransfer.files ?? []).find((f) => isStructureFileName(f.name));
              if (chem) {
                e.preventDefault();
                e.stopPropagation();
                const rect = e.currentTarget.getBoundingClientRect();
                const at = { x: (e.clientX - rect.left) / pxPerMm, y: (e.clientY - rect.top) / pxPerMm };
                const host = viewLayout.panels.find(
                  (p) => !p.unplaced && canHoldStructure(p) && at.x >= p.xMm && at.x <= p.xMm + p.widthMm && at.y >= p.yMm && at.y <= p.yMm + p.heightMm,
                );
                void chem.text().then((text) =>
                  setStructureDialog({ mode: 'add', atMm: at, seed: { text, fileName: chem.name }, onPanelId: host?.id }),
                );
                return;
              }
              const files = Array.from(e.dataTransfer.files ?? []).filter((f) => isFigureFileName(f.name));
              if (files.length === 0) return;
              // Pictures and diagrams dropped on the figure become panels (not data imports).
              e.preventDefault();
              e.stopPropagation();
              const rect = e.currentTarget.getBoundingClientRect();
              const xMm = (e.clientX - rect.left) / pxPerMm;
              const yMm = (e.clientY - rect.top) / pxPerMm;
              const cell = layoutTemplateCells(layout).find(
                (c) => !c.panelId && xMm >= c.rect.xMm && xMm <= c.rect.xMm + c.rect.widthMm && yMm >= c.rect.yMm && yMm <= c.rect.yMm + c.rect.heightMm,
              );
              void addFigureFiles(files, cell ? { cellIndex: cell.index } : { atMm: { x: xMm, y: yMm } });
            }}
          >
            <Drawing markup={svgMarkup} style={{ width: '100%', height: '100%' }} />

            <svg
              className="sc-overlay-svg"
              style={drag ? { pointerEvents: 'all' } : undefined}
              viewBox={`0 0 ${viewLayout.widthMm} ${viewLayout.heightMm}`}
              onPointerMove={handlePointerMove}
              onPointerUp={commitPanelDrag}
              onPointerCancel={cancelPanelDrag}
            >
              {/* Subtle optional 5 mm visual alignment grid */}
              {showGrid && (
                <g opacity={0.14} pointerEvents="none">
                  {Array.from({ length: Math.floor(layout.widthMm / 5) }, (_, i) => (
                    <line
                      key={`gx-${i}`}
                      x1={(i + 1) * 5}
                      y1={0}
                      x2={(i + 1) * 5}
                      y2={layout.heightMm}
                      stroke="#1d4ed8"
                      strokeWidth={0.14}
                    />
                  ))}
                  {Array.from({ length: Math.floor(layout.heightMm / 5) }, (_, i) => (
                    <line
                      key={`gy-${i}`}
                      x1={0}
                      y1={(i + 1) * 5}
                      x2={layout.widthMm}
                      y2={(i + 1) * 5}
                      stroke="#1d4ed8"
                      strokeWidth={0.14}
                    />
                  ))}
                </g>
              )}

              {/* Crisp Magnetic Alignment Snap Guides */}
              {guides.xMm !== null && (
                <line
                  className="sc-snap-guide"
                  x1={guides.xMm}
                  y1={0}
                  x2={guides.xMm}
                  y2={layout.heightMm}
                  strokeDasharray="2 1.5"
                />
              )}
              {guides.yMm !== null && (
                <line
                  className="sc-snap-guide"
                  x1={0}
                  y1={guides.yMm}
                  x2={layout.widthMm}
                  y2={guides.yMm}
                  strokeDasharray="2 1.5"
                />
              )}

              {/* Axis alignment guides: the dragged graph's y-axis and x-axis lines */}
              {draggedPlotBox && (
                <g pointerEvents="none" data-testid="composer-axis-guides">
                  <line
                    x1={draggedPlotBox.x}
                    y1={0}
                    x2={draggedPlotBox.x}
                    y2={viewLayout.heightMm}
                    stroke="var(--mute)"
                    strokeWidth={0.2}
                    strokeDasharray="0.8 0.8"
                  />
                  <line
                    x1={0}
                    y1={draggedPlotBox.y + draggedPlotBox.height}
                    x2={viewLayout.widthMm}
                    y2={draggedPlotBox.y + draggedPlotBox.height}
                    stroke="var(--mute)"
                    strokeWidth={0.2}
                    strokeDasharray="0.8 0.8"
                  />
                </g>
              )}

              {/* Empty layout cells: places to add a graph, picture, diagram or text */}
              {emptyCells.map((c) => (
                <g key={`empty-cell-${c.index}`}>
                  <rect
                    className="sc-overlay-hit"
                    data-testid={`composer-empty-cell-${c.index}`}
                    x={c.rect.xMm}
                    y={c.rect.yMm}
                    width={c.rect.widthMm}
                    height={c.rect.heightMm}
                    fill="transparent"
                    stroke="var(--mute)"
                    strokeWidth={0.25}
                    strokeDasharray="1.4 1.2"
                    style={{ cursor: previewTemplate ? 'default' : 'pointer' }}
                    onPointerDown={(ev) => ev.stopPropagation()}
                    onClick={(ev) => {
                      ev.stopPropagation();
                      if (previewTemplate) return;
                      setAddTargetCell(c.index);
                      setGalleryOpen(false);
                      setSpacingOpen(false);
                      setAddMenuOpen(true);
                    }}
                  />
                  <text
                    x={c.rect.xMm + c.rect.widthMm / 2}
                    y={c.rect.yMm + c.rect.heightMm / 2}
                    textAnchor="middle"
                    dominantBaseline="middle"
                    fontSize={3}
                    fill="var(--mute)"
                    pointerEvents="none"
                  >
                    + Add
                  </text>
                </g>
              ))}

              {/* Draggable / Resizable Linked Panels (Figma Frame feel) */}
              {viewLayout.panels.filter((p) => !p.unplaced).map((p) => {
                const box = drag?.panelId === p.id ? drag.cur : p;
                const isSel = s.selectedElement?.kind === 'panel' && s.selectedElement.id === p.id;
                const isHov = hoveredPanelId === p.id;
                const isDraggingThis = drag?.panelId === p.id && drag.moved;

                return (
                  <g
                    key={`ov-panel-${p.id}`}
                    onPointerEnter={() => setHoveredPanelId(p.id)}
                    onPointerLeave={() => setHoveredPanelId((cur) => (cur === p.id ? null : cur))}
                  >
                    <rect
                      className="sc-overlay-hit"
                      data-testid={`composer-panel-${p.id}`}
                      data-finger={isSel ? '' : undefined}
                      x={box.xMm}
                      y={box.yMm}
                      width={box.widthMm}
                      height={box.heightMm}
                      fill={
                        isDraggingThis
                          ? 'rgba(29, 78, 216, 0.06)'
                          : isSel
                            ? 'rgba(29, 78, 216, 0.03)'
                            : 'transparent'
                      }
                      stroke={
                        isSel || isDraggingThis
                          ? 'var(--accent)'
                          : isHov
                            ? 'rgba(29, 78, 216, 0.5)'
                            : 'rgba(17, 17, 20, 0.08)'
                      }
                      strokeWidth={isSel || isDraggingThis ? 0.55 : isHov ? 0.35 : 0.2}
                      strokeDasharray={isSel || isDraggingThis || isHov ? undefined : '1.4 1.4'}
                      onPointerDown={(ev) => {
                        ev.stopPropagation();
                        try {
                          ev.currentTarget.setPointerCapture(ev.pointerId);
                        } catch {
                          // ignore synthetic pointer events
                        }
                        s.setSelectedElement({ kind: 'panel', id: p.id });
                        setSelectedInset(null);
                        startPanelDrag({
                          panelId: p.id,
                          mode: 'move',
                          startClientX: ev.clientX,
                          startClientY: ev.clientY,
                          orig: { xMm: p.xMm, yMm: p.yMm, widthMm: p.widthMm, heightMm: p.heightMm },
                          cur: { xMm: p.xMm, yMm: p.yMm, widthMm: p.widthMm, heightMm: p.heightMm },
                          moved: false,
                          lockX: null,
                          lockY: null,
                        });
                      }}
                      onDoubleClick={(ev) => {
                        ev.stopPropagation();
                        if (p.content?.kind === 'image') showPicture(p);
                        else if (p.content?.kind === 'diagram') setEditingDrawing(p.id);
                        else if (p.content?.kind === 'molecule') setStructureDialog({ mode: 'edit', panelId: p.id });
                        else if (p.content?.kind === 'illustration') openIllustration(p);
                        else if (p.content || !p.plotId) setPropertiesOpen(true);
                        else s.setSelection('graphs', p.plotId);
                      }}
                    />

                    {/* Diagram parts drawn as pictures (filters, masks): flagged on the panel */}
                    {p.content?.kind === 'diagram' &&
                      (resolveDiagramDrawing(s.workspace, p.content)?.rasterizedElements?.length ?? 0) > 0 && (
                        <g pointerEvents="none" data-testid={`composer-diagram-warning-${p.id}`}>
                          <rect
                            x={box.xMm + box.widthMm - 5.2}
                            y={box.yMm + 0.6}
                            width={4.6}
                            height={3.4}
                            rx={0.4}
                            fill="#ffffff"
                            stroke="var(--mute)"
                            strokeWidth={0.2}
                          />
                          <text
                            x={box.xMm + box.widthMm - 2.9}
                            y={box.yMm + 2.4}
                            textAnchor="middle"
                            dominantBaseline="middle"
                            fontSize={2.4}
                            fill="var(--text)"
                          >
                            px
                          </text>
                          <title>Parts of this diagram are drawn as 600 dpi pictures; see Properties</title>
                        </g>
                      )}

                    {/* Picture placed larger than its pixels allow */}
                    {lowRes.has(p.id) && (
                      <g pointerEvents="none" data-testid={`composer-low-res-${p.id}`}>
                        <rect
                          x={box.xMm + box.widthMm - 12.6}
                          y={box.yMm + 0.6}
                          width={12}
                          height={3.6}
                          rx={0.5}
                          fill="#fff7e6"
                          stroke="#c98a00"
                          strokeWidth={0.2}
                        />
                        <text
                          x={box.xMm + box.widthMm - 6.6}
                          y={box.yMm + 2.45}
                          textAnchor="middle"
                          dominantBaseline="middle"
                          fontSize={2.3}
                          fill="#8a5a00"
                        >
                          {Math.round(lowRes.get(p.id)!.ppi)} ppi
                        </text>
                        <title>
                          {`This picture is ${Math.round(lowRes.get(p.id)!.ppi)} ppi at this size; journals usually ask for 300 ppi. Make the panel smaller or use a higher-resolution original.`}
                        </title>
                      </g>
                    )}

                    {/* Bottom-right resize corner; the selected panel has all its handles below */}
                    {!isSel && (
                      <rect
                        className="sc-overlay-hit"
                        data-testid={`composer-resize-${p.id}`}
                        style={{ cursor: 'nwse-resize', opacity: isHov ? 1 : 0.35 }}
                        x={box.xMm + box.widthMm - 2.6}
                        y={box.yMm + box.heightMm - 2.6}
                        width={3.2}
                        height={3.2}
                        fill="#ffffff"
                        stroke="var(--fit)"
                        strokeWidth={0.55}
                        rx={0.5}
                        data-finger=""
                        onPointerDown={(ev) => startPanelResize(ev, p, 'se')}
                      />
                    )}
                  </g>
                );
              })}

              {/* Resize handles of the selected panel, above every other panel */}
              {selectedPanel && !selectedPanel.unplaced && !previewTemplate && !editingPanel && (
                <PanelResizeHandles
                  box={drag?.panelId === selectedPanel.id ? drag.cur : selectedPanel}
                  panelId={selectedPanel.id}
                  onStart={(ev, handle) => startPanelResize(ev, selectedPanel, handle)}
                  stretchSides={selectedPanel.content?.kind === 'diagram' && selectedPanel.content.fit !== 'cover'}
                />
              )}

              {/* Structures placed on panels: drag to move, double-click to change */}
              {!drag &&
                !previewTemplate &&
                insetBoxes.map((b) => {
                  const sel = selectedInset?.panelId === b.panelId && selectedInset.insetId === b.inset.id;
                  const moving = insetDrag?.panelId === b.panelId && insetDrag.insetId === b.inset.id ? insetDrag : null;
                  const hostSelected = s.selectedElement?.kind === 'panel' && s.selectedElement.id === b.panelId;
                  return (
                    <rect
                      key={`inset-${b.panelId}-${b.inset.id}`}
                      className="sc-overlay-hit"
                      data-testid={`composer-structure-${b.inset.id}`}
                      x={b.x - 0.5 + (moving?.dx ?? 0)}
                      y={b.y - 0.5 + (moving?.dy ?? 0)}
                      width={b.w + 1}
                      height={b.h + 1}
                      fill="transparent"
                      stroke={sel || moving ? 'var(--accent)' : hostSelected || hoveredPanelId === b.panelId ? 'var(--mute)' : 'none'}
                      strokeWidth={0.25}
                      strokeDasharray={sel || moving ? undefined : '0.8 0.6'}
                      style={{ cursor: 'move' }}
                      data-finger={sel ? '' : undefined}
                      onPointerDown={(ev) => {
                        ev.stopPropagation();
                        try {
                          ev.currentTarget.setPointerCapture(ev.pointerId);
                        } catch {
                          // ignore synthetic pointer events
                        }
                        s.setSelectedElement({ kind: 'panel', id: b.panelId });
                        setSelectedInset({ panelId: b.panelId, insetId: b.inset.id });
                        setInsetDrag({ panelId: b.panelId, insetId: b.inset.id, startX: ev.clientX, startY: ev.clientY, dx: 0, dy: 0 });
                      }}
                      onPointerMove={(ev) => {
                        if (!moving) return;
                        ev.stopPropagation();
                        setInsetDrag({ ...moving, dx: (ev.clientX - moving.startX) / pxPerMm, dy: (ev.clientY - moving.startY) / pxPerMm });
                      }}
                      onPointerUp={(ev) => {
                        ev.stopPropagation();
                        commitInsetDrag();
                      }}
                      onPointerCancel={() => setInsetDrag(null)}
                      onDoubleClick={(ev) => {
                        ev.stopPropagation();
                        setStructureDialog({ mode: 'edit-inset', panelId: b.panelId, insetId: b.inset.id });
                      }}
                    >
                      <title>{`${b.inset.content.caption?.trim() || b.inset.content.identifiers?.formula || 'Structure'}: drag to move, double-click to change`}</title>
                    </rect>
                  );
                })}

              {/* Legend of the selected graph: drag to move it within the panel */}
              {legendHit && !drag && !previewTemplate && (
                <rect
                  className="sc-overlay-hit"
                  data-finger=""
                  data-testid="composer-legend-handle"
                  x={legendHit.bounds.x - 0.6 + (legendDrag?.dx ?? 0)}
                  y={legendHit.bounds.y - 0.6 + (legendDrag?.dy ?? 0)}
                  width={legendHit.bounds.width + 1.2}
                  height={legendHit.bounds.height + 1.2}
                  fill="transparent"
                  stroke={legendDrag ? 'var(--accent)' : 'var(--mute)'}
                  strokeWidth={0.25}
                  strokeDasharray={legendDrag ? undefined : '0.8 0.6'}
                  style={{ cursor: 'move' }}
                  onPointerDown={(ev) => {
                    ev.stopPropagation();
                    try {
                      ev.currentTarget.setPointerCapture(ev.pointerId);
                    } catch {
                      // ignore synthetic pointer events
                    }
                    setLegendDrag({ startX: ev.clientX, startY: ev.clientY, dx: 0, dy: 0 });
                  }}
                  onPointerMove={(ev) => {
                    if (!legendDrag) return;
                    ev.stopPropagation();
                    setLegendDrag({
                      ...legendDrag,
                      dx: (ev.clientX - legendDrag.startX) / pxPerMm,
                      dy: (ev.clientY - legendDrag.startY) / pxPerMm,
                    });
                  }}
                  onPointerUp={(ev) => {
                    ev.stopPropagation();
                    commitLegendDrag();
                  }}
                  onPointerCancel={() => setLegendDrag(null)}
                >
                  <title>Drag to move the legend</title>
                </rect>
              )}
            </svg>

            {/* One drawing's single pieces: picked, reworded, restyled, moved, taken out */}
            {editingPanel && (
              <DrawingPieceEditor
                host={artboardRef.current}
                layout={layout}
                panel={editingPanel}
                assets={s.workspace.assets ?? []}
                markup={svgMarkup}
                onEdits={(edits, summary) => s.updateLayout(layout.id, (l) => setDrawingEdits(l, editingPanel.id, edits), summary)}
                onClose={() => setEditingDrawing(null)}
              />
            )}

            {/* Tactile Floating Live Dimension Pill during Drag / Resize */}
            {activeDragMeta && (
              <div
                className="sc-drag-badge"
                data-testid="composer-drag-badge"
                style={{ left: activeDragMeta.leftPx, top: activeDragMeta.topPx }}
              >
                <span style={{ fontFamily: 'var(--font-sans)', fontWeight: 600 }}>
                  Panel {activeDragMeta.tag}
                </span>
                <span style={{ opacity: 0.5 }}>·</span>
                <span>
                  {activeDragMeta.w} × {activeDragMeta.h} mm
                </span>
                {activeDragMeta.snapped && <span className="sc-drag-badge-snap">Snapped</span>}
              </div>
            )}

            {/* Quiet Selected Panel Frame Action Pill (Edit / Remove) */}
            {selectedPanelMeta && !editingPanel && (
              <div
                style={{
                  position: 'absolute',
                  right: selectedPanelMeta.rightPx,
                  top: selectedPanelMeta.topPx,
                  zIndex: 12,
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 3,
                  padding: '2px 4px',
                  borderRadius: 6,
                  background: 'rgba(255, 255, 255, 0.94)',
                  border: '1px solid var(--edge)',
                  boxShadow: 'var(--shadow-sm)',
                }}
              >
                <span
                  className="sc-mono sc-panel-size"
                  style={{ fontSize: 10, color: '#37373e', paddingInline: 4, whiteSpace: 'nowrap' }}
                >
                  {selectedPanelMeta.tag} · {formatMm(selectedPanelMeta.panel.widthMm)}×
                  {formatMm(selectedPanelMeta.panel.heightMm)}mm
                </span>
                {!selectedPanelMeta.panel.content && selectedPanelMeta.panel.plotId && (
                  <button
                    type="button"
                    className="sc-btn sc-btn-ghost sc-btn-sm"
                    title="Edit linked graph (or double-click panel)"
                    aria-label={`Edit graph for panel ${selectedPanelMeta.tag}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      s.setSelection('graphs', selectedPanelMeta.panel.plotId);
                    }}
                    style={{ height: 20, minHeight: 20, paddingInline: 5, fontSize: 10.5, color: '#1d4ed8' }}
                  >
                    Edit
                  </button>
                )}
                {selectedPanelMeta.panel.content?.kind === 'image' && (
                  <>
                    <button
                      type="button"
                      className="sc-btn sc-btn-ghost sc-btn-sm"
                      data-testid="composer-open-picture"
                      title="Open the picture on its own page to label it (or double-click it)"
                      onClick={(e) => {
                        e.stopPropagation();
                        showPicture(selectedPanelMeta.panel);
                      }}
                      style={{ height: 20, minHeight: 20, paddingInline: 5, fontSize: 10.5, color: '#1d4ed8' }}
                    >
                      Edit
                    </button>
                    <button
                      type="button"
                      className="sc-btn sc-btn-ghost sc-btn-sm"
                      data-testid="composer-crop-picture"
                      title="Crop the picture by dragging its edges"
                      onClick={(e) => {
                        e.stopPropagation();
                        showPicture(selectedPanelMeta.panel, { crop: true });
                      }}
                      style={{ height: 20, minHeight: 20, paddingInline: 5, fontSize: 10.5 }}
                    >
                      Crop
                    </button>
                  </>
                )}
                {canHoldStructure(selectedPanelMeta.panel) && (
                  <button
                    type="button"
                    className="sc-btn sc-btn-ghost sc-btn-sm"
                    data-testid="composer-add-structure-here"
                    title="Put a chemical structure (SMILES or MOL file) on this panel"
                    onClick={(e) => {
                      e.stopPropagation();
                      setStructureDialog({ mode: 'add', onPanelId: selectedPanelMeta.panel.id });
                    }}
                    style={{ height: 20, minHeight: 20, paddingInline: 5, fontSize: 10.5 }}
                  >
                    + Structure
                  </button>
                )}
                <button
                  type="button"
                  className={`sc-btn sc-btn-ghost sc-btn-sm ${propertiesOpen ? 'sc-btn-active' : ''}`}
                  data-testid="composer-panel-properties"
                  title="Panel properties"
                  aria-pressed={propertiesOpen}
                  onClick={(e) => {
                    e.stopPropagation();
                    setPropertiesOpen((o) => !o);
                  }}
                  style={{ height: 20, minHeight: 20, paddingInline: 5, fontSize: 10.5 }}
                >
                  Properties
                </button>
                {legendHit &&
                  s.workspace.plots.find((pl) => pl.id === selectedPanelMeta.panel.plotId)?.legend.position === 'custom' && (
                    <button
                      type="button"
                      className="sc-btn sc-btn-ghost sc-btn-sm"
                      data-testid="composer-reset-legend"
                      title="Put the legend back in its default corner"
                      onClick={(e) => {
                        e.stopPropagation();
                        resetLegendPosition();
                      }}
                      style={{ height: 20, minHeight: 20, paddingInline: 5, fontSize: 10.5 }}
                    >
                      Reset legend
                    </button>
                  )}
                <button
                  type="button"
                  className="sc-btn sc-btn-ghost sc-btn-icon"
                  title="Remove panel from artboard"
                  aria-label={`Remove panel ${selectedPanelMeta.tag}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    removePanel(selectedPanelMeta.panel.id);
                  }}
                  style={{ width: 20, height: 20, minHeight: 20, minWidth: 20, color: '#ae1939' }}
                >
                  <Icon name="trash" size={11} />
                </button>
              </div>
            )}
          </div>

          {/* A figure with no panel yet says how the first one gets there */}
          {viewLayout.panels.length === 0 && !previewTemplate && <EmptyFigureHint layoutId={layout.id} onAddText={addTextPanel} />}
        </div>

        {/* Panels set aside by a layout (kept, not deleted) */}
        {unplaced.length > 0 && !previewTemplate && (
          <div
            data-testid="composer-unplaced-tray"
            style={{
              margin: '10px 0 0 20px',
              padding: '6px 8px',
              border: '1px dashed var(--line)',
              borderRadius: 4,
              display: 'flex',
              flexWrap: 'wrap',
              alignItems: 'center',
              gap: 6,
              fontSize: 11.5,
              maxWidth: boardW,
            }}
          >
            <span className="sc-section-muted">Set aside:</span>
            {unplaced.map((p) => (
              <span key={p.id} className="sc-row" style={{ gap: 4 }}>
                <span>{panelDisplayName(p)}</span>
                <button
                  type="button"
                  className="sc-btn sc-btn-sm"
                  title="Put it back in the figure (next empty cell, or freely)"
                  onClick={() =>
                    s.updateLayout(
                      layout.id,
                      (l) =>
                        placePanelInNextEmptyCell(l, p.id) ??
                        addPanelToLayout(
                          { ...l, panels: l.panels.filter((q) => q.id !== p.id) },
                          { ...p, unplaced: undefined },
                        ).layout,
                      `Placed "${panelDisplayName(p)}" back in the figure`,
                    )
                  }
                >
                  Place
                </button>
              </span>
            ))}
          </div>
        )}

        {/* Properties of the structure selected on a panel */}
        {selectedPanel && selectedInset && findInset(selectedInset.panelId, selectedInset.insetId) && (
          <div
            className="sc-card-dock"
            style={{
              position: 'absolute',
              top: 12,
              zIndex: 30,
              ...(selectedPanel.xMm + selectedPanel.widthMm / 2 > layout.widthMm / 2 ? { left: 12 } : { right: 12 }),
            }}
          >
            <StructureInsetCard
              layout={layout}
              panel={selectedPanel}
              inset={findInset(selectedInset.panelId, selectedInset.insetId)!}
              letter={panelLetters.get(selectedPanel.id) ?? ''}
              onInset={(inset, summary) => setInset(selectedPanel.id, inset, summary)}
              onEdit={() => setStructureDialog({ mode: 'edit-inset', panelId: selectedInset.panelId, insetId: selectedInset.insetId })}
              onRemove={() => removeInset(selectedInset.panelId, selectedInset.insetId)}
              onClose={() => setSelectedInset(null)}
            />
          </div>
        )}

        {/* Properties of the selected panel */}
        {propertiesOpen && selectedPanel && !selectedInset && (
          <div
            className="sc-card-dock"
            style={{
              position: 'absolute',
              top: 12,
              zIndex: 30,
              // Dock on the side away from the panel, so its picture stays in view while labelling it.
              ...(selectedPanel.xMm + selectedPanel.widthMm / 2 > layout.widthMm / 2 ? { left: 12 } : { right: 12 }),
            }}
          >
            <PanelPropertiesCard
              layout={layout}
              panel={selectedPanel}
              letter={panelLetters.get(selectedPanel.id) ?? ''}
              assets={s.workspace.assets ?? []}
              plots={s.workspace.plots}
              source={{
                workspace: sourceWorkspace,
                errors: s.analysisErrors,
                onOpen: (ref) => s.setSelection(ref.section, ref.id),
              }}
              onClose={() => setPropertiesOpen(false)}
              onOpenPicture={selectedPanel.content?.kind === 'image' ? (opts) => showPicture(selectedPanel, opts) : undefined}
              onEditPieces={selectedPanel.content?.kind === 'diagram' ? () => setEditingDrawing(selectedPanel.id) : undefined}
              onEditStructure={selectedPanel.content?.kind === 'molecule' ? () => setStructureDialog({ mode: 'edit', panelId: selectedPanel.id }) : undefined}
              illustrations={s.workspace.illustrations}
              onEditMolecule={selectedPanel.content?.kind === 'illustration' ? () => setMoleculeDialog({ mode: 'edit', panelId: selectedPanel.id }) : undefined}
              onEditDrawing={selectedPanel.content?.kind === 'illustration' ? () => openDrawingPage(selectedPanel.id) : undefined}
              onStatePanel={selectedPanel.content?.kind === 'illustration' ? () => addStatePanel(selectedPanel.id) : undefined}
              onWorkspace={(fn, summary) => s.commitWorkspace(fn, { action: 'edit_layout', targetId: layout.id, summary })}
              onLayout={(fn, summary) => s.updateLayout(layout.id, fn, summary)}
              onContent={(content, summary) =>
                s.updateLayout(layout.id, (l) => withPictureContent(l, selectedPanel.id, content, s.workspace), summary)
              }
              onPanel={(patch, summary) =>
                s.updateLayout(
                  layout.id,
                  (l) => ({ ...l, panels: l.panels.map((p) => (p.id === selectedPanel.id ? { ...p, ...patch } : p)) }),
                  summary,
                )
              }
              onSpan={(colSpan, rowSpan) => {
                const idx = layout.template?.cells.findIndex((c) => c.panelId === selectedPanel.id) ?? -1;
                const next = idx >= 0 ? setLayoutCellSpan(layout, idx, colSpan, rowSpan) : null;
                if (!next) {
                  s.notify('That span would cover another panel or leave the grid');
                  return;
                }
                s.updateLayout(layout.id, () => next, 'Changed panel span');
              }}
              onReplaceDiagram={
                selectedPanel.content?.kind === 'diagram' || selectedPanel.content?.kind === 'image'
                  ? () => openFigureFilePicker({ replacePanelId: selectedPanel.id })
                  : undefined
              }
            />
          </div>
        )}
      </div>

      {/* Frosted-Glass Floating Bottom Pill Bar */}
      <div
        className="sc-float-bar"
        data-testid="composer-float-bar"
        role="toolbar"
        aria-label="Figure composer controls"
      >
        {/* 1. Zoom Controls (- 100% + Fit) */}
        <div className="sc-float-bar-group">
          <button
            type="button"
            className="sc-float-btn"
            aria-label="Zoom out"
            title="Zoom out"
            onClick={() => setZoom((z) => Math.max(0.45, Math.round((z - 0.15) * 20) / 20))}
            style={{ padding: '0 6px' }}
          >
            <Icon name="zoom-out" size={13} />
          </button>
          <button
            type="button"
            className="sc-float-btn sc-mono"
            aria-label="Reset zoom to 100%"
            title="Reset zoom to 100%"
            onClick={() => setZoom(1.0)}
            style={{ minWidth: 42, padding: '0 5px', fontSize: 11 }}
          >
            {Math.round(zoom * 100)}%
          </button>
          <button
            type="button"
            className="sc-float-btn"
            aria-label="Zoom in"
            title="Zoom in"
            onClick={() => setZoom((z) => Math.min(2.2, Math.round((z + 0.15) * 20) / 20))}
            style={{ padding: '0 6px' }}
          >
            <Icon name="zoom-in" size={13} />
          </button>
          <button
            type="button"
            className="sc-float-btn"
            data-testid="composer-zoom-fit"
            aria-label="Fit artboard to viewport"
            title="Fit artboard to viewport"
            onClick={fitZoomToStage}
            style={{ padding: '0 7px' }}
          >
            Fit
          </button>
        </div>

        <span className="sc-float-bar-sep" aria-hidden />

        {/* 2. Panel Labels Toggle (a, b, c / A, B, C / Off) */}
        <div
          className="sc-float-bar-group"
          role="group"
          aria-label="Panel label style"
          data-testid="composer-label-toggle"
        >
          {LABEL_OPTIONS.map((opt) => {
            const active =
              layout.panelLabelStyle === opt.id ||
              (opt.id === 'lowercase-bold' && layout.panelLabelStyle === 'lowercase-regular') ||
              (opt.id === 'uppercase-bold' && layout.panelLabelStyle === 'uppercase-regular');
            return (
              <button
                key={opt.id}
                type="button"
                className={`sc-float-btn ${active ? 'active' : ''}`}
                data-testid={`composer-label-${opt.id}`}
                aria-label={opt.aria}
                title={opt.aria}
                aria-pressed={active}
                onClick={() =>
                  s.updateLayout(layout.id, (l) => ({
                    ...l,
                    panelLabelStyle: opt.id,
                  }))
                }
                style={{ padding: '0 7px' }}
              >
                {opt.label}
              </button>
            );
          })}
        </div>

        <span className="sc-float-bar-sep" aria-hidden />

        {/* 3. Colorblind Vision Simulator Segmented Pills (Normal | Deutan | Protan | Tritan) */}
        <div
          className="sc-float-bar-group"
          role="group"
          aria-label="Colorblind vision simulator"
          data-testid="composer-cvd-toggle"
        >
          <span
            title="Colorblind Vision Simulator (non-destructive preview)"
            style={{
              display: 'inline-flex',
              paddingLeft: 3,
              paddingRight: 2,
              color: s.cvdPreview !== 'none' ? 'var(--fit)' : 'var(--mute)',
            }}
          >
            <Icon name="eye" size={13} />
          </span>
          {CVD_OPTIONS.map((mode) => {
            const active = s.cvdPreview === mode.id;
            return (
              <button
                key={mode.id}
                type="button"
                className={`sc-float-btn ${active ? 'active' : ''}`}
                data-testid={`composer-cvd-${mode.id}`}
                title={mode.title}
                aria-pressed={active}
                onClick={() => s.setCvdPreview(mode.id)}
                style={
                  active && mode.id !== 'none'
                    ? {
                        padding: '0 7px',
                        background: 'var(--fit-bg)',
                        borderColor: 'var(--fit)',
                        color: 'var(--fit)',
                      }
                    : { padding: '0 7px' }
                }
              >
                {mode.label}
              </button>
            );
          })}
        </div>

        <span className="sc-float-bar-sep" aria-hidden />

        {/* Legend writer and pre-submission check */}
        <div className="sc-float-bar-group">
          <FigureLegendCard
            layout={layout}
            buildScene={buildExportLayoutScene}
            onOpen={() => {
              setExportMenuOpen(false);
              setAddMenuOpen(false);
            }}
          />
          <FigureCheckPanel
            layout={layout}
            buildScene={buildExportLayoutScene}
            onOpen={() => {
              setExportMenuOpen(false);
              setAddMenuOpen(false);
            }}
          />
        </div>

        <span className="sc-float-bar-sep" aria-hidden />

        {/* 4. Export ▾ Popover (SVG / PDF / PNG 300 DPI + Style Sync & Repro .zip) */}
        <div ref={exportMenuRef} className="sc-popover-wrap">
          <button
            type="button"
            className="sc-btn sc-btn-primary sc-btn-sm"
            data-testid="composer-export-trigger"
            title="Export multi-panel figure, sync panel styles, or download reproducible ZIP"
            aria-expanded={exportMenuOpen}
            aria-haspopup="menu"
            onClick={() => {
              setAddMenuOpen(false);
              setExportMenuOpen((open) => !open);
            }}
            style={{ height: 26, borderRadius: 'var(--radius-pill)', paddingInline: 11, gap: 5 }}
          >
            <Icon name="download" size={12} />
            <span>Export ▾</span>
          </button>

          {exportMenuOpen && (
            <div
              className="sc-popover-menu drop-up"
              role="menu"
              data-testid="composer-export-menu"
              style={{ minWidth: 214 }}
            >
              <div className="sc-popover-label">Copy Figure</div>
              <button
                type="button"
                role="menuitem"
                className="sc-popover-item"
                data-testid="composer-copy-picture"
                title="Put the figure on the clipboard as a picture, to paste into a slide, a document or a message"
                onClick={() => copyFigureAs('picture')}
              >
                <span>Copy as Picture</span>
                <span className="sc-mono" style={{ fontSize: 10.5, color: 'var(--mute)' }}>
                  300 dpi
                </span>
              </button>
              <button
                type="button"
                role="menuitem"
                className="sc-popover-item"
                data-testid="composer-copy-drawing"
                title="Put the figure on the clipboard as an SVG drawing. In PowerPoint: paste, then Convert to Shape to change its parts"
                onClick={() => copyFigureAs('drawing')}
              >
                <span>Copy as SVG Drawing</span>
                <span className="sc-mono" style={{ fontSize: 10.5, color: 'var(--mute)' }}>
                  Editable
                </span>
              </button>
              <div className="sc-popover-label">Export Figure</div>
              <button
                type="button"
                role="menuitem"
                className="sc-popover-item"
                data-testid="composer-export-svg"
                title="Download layered publication SVG figure at exact mm dimensions"
                onClick={() => exportFigureAs('svg')}
              >
                <span>SVG Vector</span>
                <span className="sc-mono" style={{ fontSize: 10.5, color: 'var(--mute)' }}>
                  Layered
                </span>
              </button>
              <button
                type="button"
                role="menuitem"
                className="sc-popover-item"
                data-testid="composer-export-pdf"
                title="Download print-ready multi-panel Vector PDF 1.4"
                onClick={() => exportFigureAs('pdf')}
              >
                <span>PDF Vector</span>
                <span className="sc-mono" style={{ fontSize: 10.5, color: 'var(--mute)' }}>
                  PDF 1.4
                </span>
              </button>
              <button
                type="button"
                role="menuitem"
                className="sc-popover-item"
                data-testid="composer-export-tiff"
                title="Lossless LZW TIFF at 600 dpi: what most journals ask for in figures that mix pictures, graphs and text"
                onClick={() => exportFigureAs('tiff600')}
              >
                <span>TIFF</span>
                <span className="sc-mono" style={{ fontSize: 10.5, color: 'var(--mute)' }}>
                  600 dpi
                </span>
              </button>
              <button
                type="button"
                role="menuitem"
                className="sc-popover-item"
                data-testid="composer-export-tiff300"
                title="Lossless LZW TIFF at 300 dpi: for figures that are only photographs or micrographs"
                onClick={() => exportFigureAs('tiff300')}
              >
                <span>TIFF</span>
                <span className="sc-mono" style={{ fontSize: 10.5, color: 'var(--mute)' }}>
                  300 dpi
                </span>
              </button>
              <button
                type="button"
                role="menuitem"
                className="sc-popover-item"
                data-testid="composer-export-tiff1200"
                title="Lossless LZW TIFF at 1200 dpi: for line art (graphs and diagrams only); large files"
                onClick={() => exportFigureAs('tiff1200')}
              >
                <span>TIFF</span>
                <span className="sc-mono" style={{ fontSize: 10.5, color: 'var(--mute)' }}>
                  1200 dpi
                </span>
              </button>
              <button
                type="button"
                role="menuitem"
                className="sc-popover-item"
                data-testid="composer-export-png"
                title="Lossless PNG at 300 dpi, e.g. for slides and posters"
                onClick={() => exportFigureAs('png300')}
              >
                <span>PNG</span>
                <span className="sc-mono" style={{ fontSize: 10.5, color: 'var(--mute)' }}>
                  300 dpi
                </span>
              </button>
              <button
                type="button"
                role="menuitem"
                className="sc-popover-item"
                data-testid="composer-export-jpeg"
                title="JPEG at 300 dpi: slightly lossy; for where a JPEG is asked for"
                onClick={() => exportFigureAs('jpeg300')}
              >
                <span>JPEG</span>
                <span className="sc-mono" style={{ fontSize: 10.5, color: 'var(--mute)' }}>
                  300 dpi
                </span>
              </button>
              <button
                type="button"
                role="menuitem"
                className="sc-popover-item"
                data-testid="composer-export-picture"
                title="PNG, TIFF or JPEG at any resolution"
                onClick={() => {
                  setExportMenuOpen(false);
                  openPictureExport('figure');
                }}
              >
                <span>Other resolution…</span>
                <span className="sc-mono" style={{ fontSize: 10.5, color: 'var(--mute)' }}>
                  PNG · TIFF · JPEG
                </span>
              </button>
              <button
                type="button"
                role="menuitem"
                className="sc-popover-item"
                data-testid="composer-export-source-data"
                title="Excel workbook with the numbers behind each panel, one sheet per panel letter"
                onClick={exportSourceData}
              >
                <span>Source data</span>
                <span className="sc-mono" style={{ fontSize: 10.5, color: 'var(--mute)' }}>
                  .xlsx
                </span>
              </button>
              <div className="sc-popover-sep" />
              <div className="sc-popover-label">Style &amp; Repro</div>
              <button
                type="button"
                role="menuitem"
                className="sc-popover-item"
                data-testid="composer-sync-styles"
                title="Apply consistent palette, font, and error-bar styling to all panels"
                onClick={handleSyncAllPanelStyles}
              >
                <span>Sync All Styles</span>
                <span className="sc-mono" style={{ fontSize: 10.5, color: 'var(--mute)' }}>
                  Style
                </span>
              </button>
              <button
                type="button"
                role="menuitem"
                className="sc-popover-item"
                data-testid="composer-export-bundle"
                title="Download ZIP with CSV data, R/Python scripts, SVG, and methods"
                onClick={handleDownloadReproBundle}
              >
                <span>Repro Bundle</span>
                <span className="sc-mono" style={{ fontSize: 10.5, color: 'var(--mute)' }}>
                  .zip
                </span>
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
