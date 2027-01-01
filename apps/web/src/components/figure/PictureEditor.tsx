/**
 * A picture on its own page, the way a graph has its own page: the panel shown large, with
 * tools to place text, asterisks, arrows, lines and boxes by clicking or dragging on it, lane
 * labels and size markers added from the bar, and cropping by dragging the edges. What is
 * shown is the panel exactly as the figure prints it (same size, same 8 pt labels), only
 * bigger. Every change goes straight into the figure, which re-spaces to stay boxy.
 */
import { useEffect, useMemo, useRef, useState, type PointerEvent, type ReactNode } from 'react';
import {
  buildImagePanelScene,
  dragImageAnnotation,
  dragPictureCrop,
  figurePanelContentRect,
  figureTypography,
  imageAnnotationHandles,
  imageMmToUv,
  isPictureCropEmpty,
  isSplicedPicture,
  isSplitChannelView,
  layoutSplitView,
  layoutImagePanel,
  MAIN_PICTURE_PIECE,
  pictureComposite,
  renderSceneToSvg,
  setPicturePieces,
  workspaceAssetSize,
  type ImageAnnotation,
  type ImageAnnotationHandle,
  type ImagePanelContent,
  type ImagePanelLayout,
  type ImagePiece,
  type LayoutPanel,
  type LayoutSpec,
  type PanelImageCrop,
  type PictureCropHandle,
} from '@sigcurve/stat-core';
import { Drawing } from '../Drawing';
import { screenPicture } from '../../store/screenPictures';
import { useStudio } from '../../store/workspaceStore';
import { closePictureEditor, updatePictureEditor, usePictureEditor, type PictureTool } from '../../store/pictureEditor';
import { withPictureContent } from '../../store/figurePicture';
import { annotationName, createAnnotation, type AddKind } from './ImageAnnotationsEditor';
import { SpliceButton } from './PictureSplice';
import { ZoomOverlay } from './ZoomBoxTool';
import { clearestZoomCorner, frameStripTileSizeMm, isFrameStrip, newZoomInset, type ImageZoomInset } from '@sigcurve/stat-core';

const PT_MM = 25.4 / 72;

/**
 * While cropping, the panel shows every picture whole; a frame on each marks what is kept.
 * (Labels of a spliced picture sit on the cropped pieces, so they are hidden meanwhile.)
 */
function cropPreviewContent(c: ImagePanelContent): ImagePanelContent {
  if (isSplicedPicture(c)) {
    return {
      ...c,
      crop: undefined,
      fit: 'contain',
      annotations: undefined,
      pieces: c.pieces!.map(({ crop: _crop, ...p }) => p),
    };
  }
  return { ...c, crop: undefined, fit: 'contain' };
}

const NO_CROP: PanelImageCrop = { left: 0, top: 0, right: 0, bottom: 0 };

/** Crop being edited for each piece (one, `main`, when the picture is not spliced). */
type CropDrafts = Record<string, PanelImageCrop>;

const roundCrop = (c: PanelImageCrop): PanelImageCrop => {
  const r = (v: number) => Math.round(v * 10000) / 10000;
  return { left: r(c.left), top: r(c.top), right: r(c.right), bottom: r(c.bottom) };
};

const CROP_CURSOR: Record<PictureCropHandle, string> = {
  l: 'ew-resize',
  r: 'ew-resize',
  t: 'ns-resize',
  b: 'ns-resize',
  tl: 'nwse-resize',
  br: 'nwse-resize',
  tr: 'nesw-resize',
  bl: 'nesw-resize',
  move: 'move',
};

function handleCursor(part: string): string {
  if (part === 'corner') return 'nwse-resize';
  if (part.startsWith('lane-')) return 'ew-resize';
  if (part === 'move-v' || part.startsWith('mark-')) return 'ns-resize';
  if (part === 'tail' || part === 'end0' || part === 'end1') return 'crosshair';
  return 'move';
}

function handleTip(part: string): string {
  if (part === 'corner') return 'Drag to resize the box';
  if (part.startsWith('lane-')) return 'Drag to line up with the lane';
  if (part.startsWith('mark-')) return 'Drag up or down to its band';
  if (part === 'tail') return 'Drag to turn the arrow or change its length';
  if (part === 'end0' || part === 'end1') return 'Drag to move this end';
  return 'Drag to move; click to edit';
}

const isKnob = (part: string) => part === 'corner' || part.startsWith('lane-') || part === 'tail' || part === 'end0' || part === 'end1';

const TOOLS: Array<{ id: PictureTool; label: string; title: string; glyph: ReactNode }> = [
  {
    id: 'select',
    label: 'Select',
    title: 'Select, move and edit labels and marks',
    glyph: (
      <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
        <path d="M2 1.5 L2 10 L4.4 7.8 L6 11 L7.4 10.3 L5.9 7.2 L9 7 Z" fill="currentColor" />
      </svg>
    ),
  },
  { id: 'text', label: 'Text', title: 'Click on the picture to type text there', glyph: <span style={{ fontWeight: 700, fontFamily: 'Georgia, serif' }}>T</span> },
  { id: 'asterisk', label: 'Asterisk', title: 'Click to mark a band or a cell with *', glyph: <span style={{ fontWeight: 700 }}>*</span> },
  {
    id: 'arrow',
    label: 'Arrow',
    title: 'Drag from where the arrow starts to what it points at (or click for a short one)',
    glyph: (
      <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
        <path d="M1.5 10.5 L9 3" stroke="currentColor" strokeWidth="1.4" />
        <path d="M10.6 1.4 L9.9 6 L6 2.1 Z" fill="currentColor" />
      </svg>
    ),
  },
  {
    id: 'line',
    label: 'Line',
    title: 'Drag to draw a straight line (hold Shift for level or 45°)',
    glyph: (
      <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
        <path d="M1.5 10.5 L10.5 1.5" stroke="currentColor" strokeWidth="1.4" />
      </svg>
    ),
  },
  {
    id: 'box',
    label: 'Box',
    title: 'Drag to draw a box around a region',
    glyph: (
      <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
        <rect x="1.5" y="2.5" width="9" height="7" fill="none" stroke="currentColor" strokeWidth="1.3" />
      </svg>
    ),
  },
  {
    id: 'zoom',
    label: 'Zoom box',
    title: 'Drag across a region to show it enlarged on the picture',
    glyph: (
      <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
        <rect x="1" y="6.5" width="3.5" height="3.5" fill="none" stroke="currentColor" strokeWidth="1.1" />
        <rect x="6" y="1" width="5" height="5" fill="none" stroke="currentColor" strokeWidth="1.3" />
        <path d="M4.5 6.5 L6 6 M4.5 10 L11 6" stroke="currentColor" strokeWidth="0.8" />
      </svg>
    ),
  },
];

const TOOL_HINT: Record<PictureTool, string> = {
  select: 'Drag labels and marks to place them; click one to edit it on the right. Delete removes the selected one.',
  text: 'Click on the picture where the text goes, type, then press Enter.',
  asterisk: 'Click on the picture to put an asterisk there.',
  arrow: 'Drag from where the arrow starts to the band or cell it points at. A click makes a short arrow pointing left.',
  line: 'Drag to draw a line. Hold Shift to keep it level, upright or at 45°.',
  box: 'Drag across the region to box it.',
  zoom: 'Drag across a region to show it enlarged. Then drag the enlarged copy where it should go.',
};

const ADDS: Array<{ kind: AddKind; label: string; short: string; title: string }> = [
  { kind: 'lanes', label: 'Lane labels', short: 'Lanes', title: 'Sample names or +/− rows over the lanes of a blot or gel' },
  { kind: 'markers', label: 'Size markers', short: 'Markers', title: 'Ladder ticks with sizes (kDa, bp) along one side' },
  { kind: 'side', label: 'Side label', short: 'Side', title: 'Text beside the picture, e.g. the protein detected in this strip' },
];

/** Mean brightness (0–1) of a picture, from a 24 px thumbnail; null until known. */
const brightnessCache = new Map<string, number>();
function usePictureBrightness(id: string | undefined, href: string | null): number | null {
  const [value, setValue] = useState<number | null>(id ? (brightnessCache.get(id) ?? null) : null);
  useEffect(() => {
    if (!id || !href) return;
    const known = brightnessCache.get(id);
    if (known !== undefined) {
      setValue(known);
      return;
    }
    let live = true;
    const img = new Image();
    img.onload = () => {
      try {
        const c = document.createElement('canvas');
        c.width = 24;
        c.height = 24;
        const g = c.getContext('2d');
        if (!g) return;
        g.drawImage(img, 0, 0, 24, 24);
        const d = g.getImageData(0, 0, 24, 24).data;
        let sum = 0;
        for (let i = 0; i < d.length; i += 4) sum += (0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]) / 255;
        const b = sum / (d.length / 4);
        brightnessCache.set(id, b);
        if (live) setValue(b);
      } catch {
        // unreadable picture: keep black marks
      }
    };
    img.src = href;
    return () => {
      live = false;
    };
  }, [id, href]);
  return value;
}

interface AnnDrag {
  annotationId: string;
  part: string;
  startX: number;
  startY: number;
  dx: number;
  dy: number;
  moved: boolean;
}

interface Draft {
  tool: 'arrow' | 'line' | 'box' | 'zoom';
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

const snap45 = (deg: number) => {
  const s = Math.round(deg / 45) * 45;
  return Math.abs(deg - s) < 4 ? s : deg;
};

/** The picture as one merged image (the picture page edits marks on the merge, or on a strip's first frame). */
function mergeView(c: ImagePanelContent): ImagePanelContent {
  if (c.frameStrip) {
    const { frameStrip: _strip, zooms: _zooms, ...rest } = c;
    return rest;
  }
  return c.channelView?.mode === 'split' ? { ...c, channelView: { ...c.channelView, mode: 'merge' } } : c;
}

export function PictureEditor({ layout, panel }: { layout: LayoutSpec; panel: LayoutPanel }) {
  const s = useStudio();
  const pe = usePictureEditor();
  const tool = pe?.tool ?? 'select';
  const activeId = pe?.activeId ?? null;
  const cropping = pe?.cropping === true;
  const content = panel.content as ImagePanelContent;
  const asset = s.workspace.assets?.find((a) => a.id === content.assetId);
  const typo = useMemo(() => figureTypography(layout), [layout]);
  const rect = useMemo(() => figurePanelContentRect(layout, panel), [layout, panel]);
  // Split channel view: the page shows one tile (the merge) at its size in the figure.
  const tileSize = useMemo(() => {
    // A frame strip: the page shows the first frame at its size in the figure.
    if (isFrameStrip(content) && asset?.widthPx && asset.heightPx) return frameStripTileSizeMm(content, asset.widthPx, asset.heightPx, rect.w, rect.h, typo);
    if (!isSplitChannelView(content) || !asset?.widthPx || !asset.heightPx) return null;
    const tiles = layoutSplitView(content, asset.widthPx, asset.heightPx, { x: 0, y: 0, w: rect.w, h: rect.h }, typo);
    const t = tiles.find((x) => x.tile.kind === 'merge') ?? tiles[0];
    return t ? { w: t.layout.dest.w, h: t.layout.dest.h } : null;
  }, [content, asset?.widthPx, asset?.heightPx, rect.w, rect.h, typo]);
  const W = tileSize?.w ?? rect.w;
  const H = tileSize?.h ?? rect.h;

  const stageRef = useRef<HTMLDivElement | null>(null);
  const overlayRef = useRef<SVGSVGElement | null>(null);
  const [stage, setStage] = useState({ w: 900, h: 600 });
  const [zoom, setZoom] = useState(1);
  const [annDrag, setAnnDrag] = useState<AnnDrag | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [textDraft, setTextDraft] = useState<{ x: number; y: number; value: string } | null>(null);
  const textInputRef = useRef<HTMLInputElement | null>(null);
  const textOpen = textDraft !== null;
  useEffect(() => {
    if (!textOpen) return;
    const t = window.setTimeout(() => textInputRef.current?.focus(), 0);
    return () => window.clearTimeout(t);
  }, [textOpen]);
  const [cropDraft, setCropDraft] = useState<CropDrafts | null>(null);
  const [cropDrag, setCropDrag] = useState<{ target: string; handle: PictureCropHandle; startX: number; startY: number; orig: PanelImageCrop; du: number; dv: number } | null>(null);
  const spliced = isSplicedPicture(content);
  const sizeOf = useMemo(() => workspaceAssetSize(s.workspace), [s.workspace]);

  useEffect(() => {
    const el = stageRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => setStage({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    setStage({ w: el.clientWidth, h: el.clientHeight });
    return () => ro.disconnect();
  }, []);

  // Entering crop mode starts from the current crops.
  useEffect(() => {
    if (cropping) {
      setCropDraft(
        (d) =>
          d ??
          (isSplicedPicture(content)
            ? Object.fromEntries(content.pieces!.map((p) => [p.id, { ...(p.crop ?? NO_CROP) }]))
            : { [MAIN_PICTURE_PIECE]: { ...(content.crop ?? NO_CROP) } }),
      );
    } else {
      setCropDraft(null);
      setCropDrag(null);
    }
  }, [cropping, content]);

  const fitScale = Math.max(1, Math.min(60, Math.min((stage.w - 72) / W, (stage.h - 72) / H)));
  const pxPerMm = fitScale * zoom;

  // The whole picture: one file, or the spliced pieces side by side at one scale.
  const composite = useMemo(() => pictureComposite(content, sizeOf), [content, sizeOf]);
  const baseGeo = useMemo<ImagePanelLayout | null>(
    () => (composite ? layoutImagePanel(content, composite.widthPx, composite.heightPx, W, H, typo) : null),
    [composite, content, W, H, typo],
  );

  const [zoomLive, setZoomLive] = useState<ImageZoomInset[] | null>(null);
  const liveContent = useMemo<ImagePanelContent>(() => {
    if (cropping) return cropPreviewContent(content);
    if (zoomLive) return { ...content, zooms: zoomLive };
    if (annDrag?.moved && baseGeo && content.annotations) {
      return {
        ...content,
        annotations: content.annotations.map((a) => (a.id === annDrag.annotationId ? dragImageAnnotation(a, annDrag.part, baseGeo, annDrag.dx, annDrag.dy) : a)),
      };
    }
    return content;
  }, [cropping, content, annDrag, baseGeo, zoomLive]);

  const liveComposite = useMemo(() => pictureComposite(liveContent, sizeOf), [liveContent, sizeOf]);
  const liveGeo = useMemo<ImagePanelLayout | null>(
    () => (liveComposite ? layoutImagePanel(liveContent, liveComposite.widthPx, liveComposite.heightPx, W, H, typo) : null),
    [liveComposite, liveContent, W, H, typo],
  );

  const svg = useMemo(
    () =>
      // Marks are placed on the merge; a split view repeats them on each tile.
      renderSceneToSvg(buildImagePanelScene(s.workspace, panel.id, mergeView(liveContent), W, H, typo), {
        idPrefix: 'edit-',
        xmlDeclaration: false,
        pretty: false,
        svgClassName: 'sc-scene-svg',
        resolveImageHref: screenPicture,
      }),
    [s.workspace, panel.id, liveContent, W, H, typo],
  );

  const handles = useMemo<ImageAnnotationHandle[]>(
    () => (liveGeo && !cropping ? imageAnnotationHandles(liveContent, liveGeo, typo) : []),
    [liveGeo, liveContent, cropping, typo],
  );

  const commit = (next: ImagePanelContent, summary: string) =>
    s.updateLayout(layout.id, (l) => withPictureContent(l, panel.id, next, s.workspace), summary);
  const list = content.annotations ?? [];
  const setAnnotations = (annotations: ImageAnnotation[], summary: string) =>
    commit({ ...content, annotations: annotations.length ? annotations : undefined }, summary);
  // Marks drawn on a dark picture (fluorescence) start white, on a light one (blots) black.
  const brightness = usePictureBrightness(asset?.id, asset?.data ? `data:${asset.mimeType};base64,${asset.data}` : null);
  const onPicture = (a: ImageAnnotation) => a.kind === 'arrow' || a.kind === 'line' || a.kind === 'box' || (a.kind === 'text' && !a.outside);
  const addAnnotation = (raw: ImageAnnotation, summary: string) => {
    const a = brightness !== null && brightness < 0.35 && onPicture(raw) && !('color' in raw && raw.color) ? { ...raw, color: '#FFFFFF' } : raw;
    setAnnotations([...list, a], summary);
    updatePictureEditor({ activeId: a.id, tool: 'select' });
  };
  const zooms = content.zooms ?? [];
  const setZooms = (next: ImageZoomInset[], summary: string) => commit({ ...content, zooms: next.length ? next : undefined }, summary);
  const removeActive = () => {
    if (zooms.some((z) => z.id === activeId)) {
      setZooms(
        zooms.filter((z) => z.id !== activeId),
        'Removed zoom inset',
      );
      updatePictureEditor({ activeId: null });
      return;
    }
    const a = list.find((x) => x.id === activeId);
    if (!a) return;
    setAnnotations(
      list.filter((x) => x.id !== a.id),
      `Removed ${annotationName(a).toLowerCase()}`,
    );
    updatePictureEditor({ activeId: null });
  };

  const back = () => {
    s.setSelectedElement({ kind: 'panel', id: panel.id });
    closePictureEditor();
  };

  const toMm = (ev: { clientX: number; clientY: number }) => {
    const r = overlayRef.current?.getBoundingClientRect();
    if (!r) return { x: 0, y: 0 };
    return { x: (ev.clientX - r.left) / pxPerMm, y: (ev.clientY - r.top) / pxPerMm };
  };
  const clampToPicture = (p: { x: number; y: number }) => {
    const d = baseGeo!.dest;
    return { x: Math.min(d.x + d.w, Math.max(d.x, p.x)), y: Math.min(d.y + d.h, Math.max(d.y, p.y)) };
  };
  const uv = (p: { x: number; y: number }) => imageMmToUv(baseGeo!, p.x, p.y);

  // ---- Crop ---------------------------------------------------------------------------
  const liveCrops: CropDrafts | null = cropDraft
    ? cropDrag
      ? { ...cropDraft, [cropDrag.target]: dragPictureCrop(cropDrag.orig, cropDrag.handle, cropDrag.du, cropDrag.dv) }
      : cropDraft
    : null;
  const anyCrop = Boolean(liveCrops && Object.values(liveCrops).some((c) => !isPictureCropEmpty(c)));
  const norm = (c: PanelImageCrop | undefined) => (c && !isPictureCropEmpty(c) ? roundCrop(c) : undefined);
  const finishCrop = (apply: boolean) => {
    const crops = liveCrops;
    updatePictureEditor({ cropping: false });
    setCropDraft(null);
    setCropDrag(null);
    if (!apply || !crops) return;
    if (!spliced) {
      const next = norm(crops[MAIN_PICTURE_PIECE]);
      const before = norm(content.crop);
      if (JSON.stringify(next) === JSON.stringify(before)) return;
      commit({ ...content, crop: next }, next ? 'Cropped picture' : 'Removed picture crop');
      return;
    }
    const pieces: ImagePiece[] = content.pieces!.map((p) => {
      const { crop: _old, ...rest } = p;
      const next = norm(crops[p.id]);
      return next ? { ...rest, crop: next } : rest;
    });
    if (pieces.every((p, i) => JSON.stringify(norm(p.crop)) === JSON.stringify(norm(content.pieces![i].crop)))) return;
    commit(setPicturePieces(content, pieces, sizeOf), 'Cropped spliced pictures');
  };
  const finishCropRef = useRef(finishCrop);
  finishCropRef.current = finishCrop;

  // ---- Keys ---------------------------------------------------------------------------
  const keyRef = useRef<(ev: KeyboardEvent) => void>(() => {});
  keyRef.current = (ev: KeyboardEvent) => {
    const t = ev.target as HTMLElement | null;
    if (t?.closest?.('input, textarea, select, [contenteditable="true"]')) return;
    if (cropping) {
      if (ev.key === 'Escape' || ev.key === 'Enter') {
        ev.preventDefault();
        finishCropRef.current(ev.key === 'Enter');
      }
      return;
    }
    if (ev.key === 'Escape') {
      if (draft) setDraft(null);
      else if (tool !== 'select') updatePictureEditor({ tool: 'select' });
      else if (activeId) updatePictureEditor({ activeId: null });
      else return;
      ev.preventDefault();
    } else if ((ev.key === 'Delete' || ev.key === 'Backspace') && activeId) {
      ev.preventDefault();
      ev.stopPropagation();
      removeActive();
    }
  };
  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => keyRef.current(ev);
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);

  // ---- Drawing tools --------------------------------------------------------------------
  const onPicturePointerDown = (ev: PointerEvent<SVGRectElement>) => {
    if (ev.button !== 0 || !baseGeo) return;
    ev.stopPropagation();
    if (tool === 'select') {
      updatePictureEditor({ activeId: null });
      return;
    }
    const p = clampToPicture(toMm(ev));
    if (tool === 'text') {
      // Keep the click from taking focus away from the text box that opens here.
      ev.preventDefault();
      setTextDraft({ x: p.x, y: p.y, value: '' });
      return;
    }
    if (tool === 'asterisk') {
      const q = uv(p);
      addAnnotation({ ...(createAnnotation('asterisk', content) as Extract<ImageAnnotation, { kind: 'text' }>), u: q.u, v: q.v }, 'Added asterisk');
      return;
    }
    try {
      ev.currentTarget.setPointerCapture(ev.pointerId);
    } catch {
      // ignore synthetic pointer events
    }
    setDraft({ tool, x0: p.x, y0: p.y, x1: p.x, y1: p.y });
  };
  const onPicturePointerMove = (ev: PointerEvent<SVGRectElement>) => {
    if (!draft) return;
    let p = clampToPicture(toMm(ev));
    if (draft.tool === 'line' && ev.shiftKey) {
      const len = Math.hypot(p.x - draft.x0, p.y - draft.y0);
      const ang = (Math.round((Math.atan2(p.y - draft.y0, p.x - draft.x0) * 180) / Math.PI / 45) * 45 * Math.PI) / 180;
      p = clampToPicture({ x: draft.x0 + Math.cos(ang) * len, y: draft.y0 + Math.sin(ang) * len });
    }
    setDraft({ ...draft, x1: p.x, y1: p.y });
  };
  const onPicturePointerUp = () => {
    const d = draft;
    setDraft(null);
    if (!d || !baseGeo) return;
    const len = Math.hypot(d.x1 - d.x0, d.y1 - d.y0);
    if (d.tool === 'zoom') {
      // A click (no drag) makes a small square region around the point.
      const half = Math.max(1.5, Math.min(baseGeo.dest.w, baseGeo.dest.h) * 0.08);
      const small = Math.abs(d.x1 - d.x0) < 1 || Math.abs(d.y1 - d.y0) < 1;
      const a = uv(small ? clampToPicture({ x: d.x0 - half, y: d.y0 - half }) : { x: Math.min(d.x0, d.x1), y: Math.min(d.y0, d.y1) });
      const b = uv(small ? clampToPicture({ x: d.x0 + half, y: d.y0 + half }) : { x: Math.max(d.x0, d.x1), y: Math.max(d.y0, d.y1) });
      // White on dark pictures (fluorescence), black on light ones (blots, histology).
      const color = brightness !== null && brightness >= 0.35 ? '#000000' : undefined;
      const region = { x: a.u, y: a.v, w: b.u - a.u, h: b.v - a.v };
      // The copy goes in the corner that hides least of the region and no other zoom's copy.
      const z = newZoomInset(region, { ...(color ? { color } : {}), placement: clearestZoomCorner(region, zooms) });
      setZooms([...zooms, z], 'Added zoom inset');
      updatePictureEditor({ activeId: z.id, tool: 'select' });
      return;
    }
    if (d.tool === 'arrow') {
      const base = createAnnotation('arrow', content) as Extract<ImageAnnotation, { kind: 'arrow' }>;
      if (len < 1) {
        const q = uv({ x: d.x0, y: d.y0 });
        addAnnotation({ ...base, u: q.u, v: q.v }, 'Added arrow');
      } else {
        const q = uv({ x: d.x1, y: d.y1 });
        const deg = snap45((Math.atan2(d.y1 - d.y0, d.x1 - d.x0) * 180) / Math.PI);
        addAnnotation(
          { ...base, u: q.u, v: q.v, angleDeg: Math.round((((deg % 360) + 360) % 360) * 10) / 10, lengthMm: Math.round(Math.min(100, len) * 10) / 10 },
          'Added arrow',
        );
      }
    } else if (d.tool === 'line') {
      if (len < 1) return;
      const a = uv({ x: d.x0, y: d.y0 });
      const b = uv({ x: d.x1, y: d.y1 });
      addAnnotation({ ...(createAnnotation('line', content) as Extract<ImageAnnotation, { kind: 'line' }>), u0: a.u, v0: a.v, u1: b.u, v1: b.v }, 'Added line');
    } else {
      const base = createAnnotation('box', content) as Extract<ImageAnnotation, { kind: 'box' }>;
      if (Math.abs(d.x1 - d.x0) < 1 || Math.abs(d.y1 - d.y0) < 1) {
        const q = uv({ x: d.x0, y: d.y0 });
        const hu = (base.u1 - base.u0) / 2;
        const hv = (base.v1 - base.v0) / 2;
        addAnnotation({ ...base, u0: q.u - hu, v0: q.v - hv, u1: q.u + hu, v1: q.v + hv }, 'Added box');
      } else {
        const a = uv({ x: Math.min(d.x0, d.x1), y: Math.min(d.y0, d.y1) });
        const b = uv({ x: Math.max(d.x0, d.x1), y: Math.max(d.y0, d.y1) });
        addAnnotation({ ...base, u0: a.u, v0: a.v, u1: b.u, v1: b.v }, 'Added box');
      }
    }
  };
  const commitText = () => {
    const t = textDraft;
    setTextDraft(null);
    if (!t || !t.value.trim() || !baseGeo) return;
    const q = uv(t);
    addAnnotation({ ...(createAnnotation('text', content) as Extract<ImageAnnotation, { kind: 'text' }>), u: q.u, v: q.v, text: t.value.trim() }, 'Added picture text');
  };

  // ---- Dragging labels and marks --------------------------------------------------------
  const commitAnnDrag = () => {
    const d = annDrag;
    setAnnDrag(null);
    if (!d || !d.moved || !baseGeo) return;
    setAnnotations(
      list.map((a) => (a.id === d.annotationId ? dragImageAnnotation(a, d.part, baseGeo, d.dx, d.dy) : a)),
      'Moved label on picture',
    );
  };
  const handleEvents = (h: ImageAnnotationHandle) => ({
    onPointerDown: (ev: PointerEvent<SVGElement>) => {
      if (ev.button !== 0) return;
      ev.stopPropagation();
      try {
        ev.currentTarget.setPointerCapture(ev.pointerId);
      } catch {
        // ignore synthetic pointer events
      }
      updatePictureEditor({ activeId: h.annotationId });
      setAnnDrag({ annotationId: h.annotationId, part: h.part, startX: ev.clientX, startY: ev.clientY, dx: 0, dy: 0, moved: false });
    },
    onPointerMove: (ev: PointerEvent<SVGElement>) => {
      if (!annDrag || annDrag.annotationId !== h.annotationId || annDrag.part !== h.part) return;
      ev.stopPropagation();
      const dx = (ev.clientX - annDrag.startX) / pxPerMm;
      const dy = (ev.clientY - annDrag.startY) / pxPerMm;
      setAnnDrag({ ...annDrag, dx, dy, moved: annDrag.moved || Math.hypot(dx, dy) * pxPerMm > 3 });
    },
    onPointerUp: (ev: PointerEvent<SVGElement>) => {
      ev.stopPropagation();
      commitAnnDrag();
    },
    onPointerCancel: () => setAnnDrag(null),
  });

  const name = asset?.name ?? 'Picture';
  const missing = !composite;
  const boardW = W * pxPerMm;
  const boardH = H * pxPerMm;
  const hitW = 8 / pxPerMm; // 8 px grab margin, in mm

  const renderHandle = (h: ImageAnnotationHandle) => {
    const active = activeId === h.annotationId;
    const ev = tool === 'select' ? handleEvents(h) : {};
    const blocked = tool === 'select' ? undefined : 'none';
    const key = `${h.annotationId}-${h.part}`;
    if (h.segment) {
      const g = h.segment;
      return (
        <g key={key} data-testid={`picture-handle-${h.part}`} data-annotation={h.annotationId}>
          {active && <line x1={g.x0} y1={g.y0} x2={g.x1} y2={g.y1} stroke="var(--accent)" strokeWidth={3 / pxPerMm} strokeOpacity={0.35} pointerEvents="none" />}
          <line
            x1={g.x0}
            y1={g.y0}
            x2={g.x1}
            y2={g.y1}
            stroke="transparent"
            strokeWidth={hitW * 1.4}
            style={{ cursor: handleCursor(h.part), pointerEvents: blocked ?? 'stroke' }}
            {...ev}
          >
            <title>{handleTip(h.part)}</title>
          </line>
        </g>
      );
    }
    if (isKnob(h.part)) {
      const cx = h.x + h.w / 2;
      const cy = h.y + h.h / 2;
      const r = 5 / pxPerMm;
      const round = h.part === 'tail' || h.part === 'end0' || h.part === 'end1';
      return (
        <g key={key} data-testid={`picture-handle-${h.part}`} data-annotation={h.annotationId}>
          {round ? (
            <circle cx={cx} cy={cy} r={r} fill="#FFFFFF" stroke="var(--accent)" strokeWidth={1.4 / pxPerMm} style={{ cursor: handleCursor(h.part), pointerEvents: blocked ?? 'all' }} {...ev}>
              <title>{handleTip(h.part)}</title>
            </circle>
          ) : (
            <rect x={cx - r} y={cy - r} width={2 * r} height={2 * r} fill="#FFFFFF" stroke="var(--accent)" strokeWidth={1.4 / pxPerMm} style={{ cursor: handleCursor(h.part), pointerEvents: blocked ?? 'all' }} {...ev}>
              <title>{handleTip(h.part)}</title>
            </rect>
          )}
        </g>
      );
    }
    const pad = 2 / pxPerMm;
    return (
      <g key={key} data-testid={`picture-handle-${h.part}`} data-annotation={h.annotationId}>
        <rect
          x={h.x - pad}
          y={h.y - pad}
          width={h.w + 2 * pad}
          height={h.h + 2 * pad}
          fill="transparent"
          stroke={active ? 'var(--accent)' : 'rgba(29, 78, 216, 0.35)'}
          strokeWidth={(active ? 1.3 : 1) / pxPerMm}
          strokeDasharray={active ? undefined : `${4 / pxPerMm} ${3 / pxPerMm}`}
          style={{ cursor: handleCursor(h.part), pointerEvents: h.outlineOnly ? 'none' : (blocked ?? 'all') }}
          {...(h.outlineOnly ? {} : ev)}
        >
          <title>{handleTip(h.part)}</title>
        </rect>
        {h.outlineOnly && (
          <rect
            x={h.x}
            y={h.y}
            width={h.w}
            height={h.h}
            fill="none"
            stroke="transparent"
            strokeWidth={hitW}
            style={{ cursor: 'move', pointerEvents: blocked ?? 'stroke' }}
            {...ev}
          >
            <title>{handleTip(h.part)}</title>
          </rect>
        )}
      </g>
    );
  };

  // One frame per piece, over that piece shown whole.
  const renderCropFrames = () => {
    if (!liveGeo || !liveComposite || !liveCrops) return null;
    const d = liveGeo.dest;
    if (!spliced) return renderCropFrame(MAIN_PICTURE_PIECE, d, liveCrops[MAIN_PICTURE_PIECE] ?? NO_CROP);
    const k = d.w / liveGeo.source.w;
    return liveComposite.parts.map((part) =>
      renderCropFrame(part.piece.id, { x: d.x + part.ox * k, y: d.y, w: part.sw * k, h: part.sh * k }, liveCrops[part.piece.id] ?? NO_CROP),
    );
  };

  const renderCropFrame = (target: string, full: { x: number; y: number; w: number; h: number }, crop: PanelImageCrop) => {
    const x0 = full.x + crop.left * full.w;
    const x1 = full.x + (1 - crop.right) * full.w;
    const y0 = full.y + crop.top * full.h;
    const y1 = full.y + (1 - crop.bottom) * full.h;
    const events = (handle: PictureCropHandle) => ({
      onPointerDown: (ev: PointerEvent<SVGElement>) => {
        if (ev.button !== 0) return;
        ev.stopPropagation();
        try {
          ev.currentTarget.setPointerCapture(ev.pointerId);
        } catch {
          // ignore synthetic pointer events
        }
        setCropDrag({ target, handle, startX: ev.clientX, startY: ev.clientY, orig: crop, du: 0, dv: 0 });
      },
      onPointerMove: (ev: PointerEvent<SVGElement>) => {
        if (!cropDrag || cropDrag.target !== target || cropDrag.handle !== handle) return;
        ev.stopPropagation();
        setCropDrag({ ...cropDrag, du: (ev.clientX - cropDrag.startX) / pxPerMm / full.w, dv: (ev.clientY - cropDrag.startY) / pxPerMm / full.h });
      },
      onPointerUp: (ev: PointerEvent<SVGElement>) => {
        ev.stopPropagation();
        if (cropDrag && cropDrag.target === target) setCropDraft((d) => ({ ...(d ?? {}), [target]: crop }));
        setCropDrag(null);
      },
      onPointerCancel: () => setCropDrag(null),
    });
    const hit = 12 / pxPerMm;
    const knob = 10 / pxPerMm;
    const sw = 1.3 / pxPerMm;
    const bar = { long: Math.min(28 / pxPerMm, (x1 - x0) / 3), tall: Math.min(28 / pxPerMm, (y1 - y0) / 3), thick: 5 / pxPerMm };
    const edge = (handle: PictureCropHandle, x: number, y: number, w: number, h: number) => (
      <rect key={`hit-${handle}`} data-testid={`picture-crop-${handle}`} x={x} y={y} width={Math.max(0, w)} height={Math.max(0, h)} fill="transparent" style={{ pointerEvents: 'all', cursor: CROP_CURSOR[handle] }} {...events(handle)} />
    );
    const corner = (handle: PictureCropHandle, x: number, y: number) => (
      <rect key={`corner-${handle}`} data-testid={`picture-crop-${handle}`} x={x - knob / 2} y={y - knob / 2} width={knob} height={knob} fill="#FFFFFF" stroke="var(--accent)" strokeWidth={sw} style={{ pointerEvents: 'all', cursor: CROP_CURSOR[handle] }} {...events(handle)} />
    );
    return (
      <g key={target} data-testid="picture-crop-frame" data-piece={target}>
        <path
          d={`M${full.x} ${full.y}h${full.w}v${full.h}h${-full.w}Z M${x0} ${y0}h${x1 - x0}v${y1 - y0}h${x0 - x1}Z`}
          fill="rgba(255, 255, 255, 0.62)"
          fillRule="evenodd"
          style={{ pointerEvents: 'none' }}
        />
        <rect x={full.x} y={full.y} width={full.w} height={full.h} fill="none" stroke="var(--mute)" strokeWidth={sw * 0.7} strokeDasharray={`${4 / pxPerMm} ${3 / pxPerMm}`} style={{ pointerEvents: 'none' }} />
        <rect
          data-testid="picture-crop-move"
          x={x0}
          y={y0}
          width={Math.max(0, x1 - x0)}
          height={Math.max(0, y1 - y0)}
          fill="transparent"
          stroke="#FFFFFF"
          strokeWidth={sw * 2}
          style={{ pointerEvents: 'all', cursor: 'move' }}
          onDoubleClick={(e) => {
            e.stopPropagation();
            finishCrop(true);
          }}
          {...events('move')}
        >
          <title>Drag to move the frame; drag its edges or corners to crop. Enter or double-click applies.</title>
        </rect>
        <rect x={x0} y={y0} width={Math.max(0, x1 - x0)} height={Math.max(0, y1 - y0)} fill="none" stroke="var(--accent)" strokeWidth={sw} style={{ pointerEvents: 'none' }} />
        {[
          [(x0 + x1) / 2 - bar.long / 2, y0 - bar.thick / 2, bar.long, bar.thick],
          [(x0 + x1) / 2 - bar.long / 2, y1 - bar.thick / 2, bar.long, bar.thick],
          [x0 - bar.thick / 2, (y0 + y1) / 2 - bar.tall / 2, bar.thick, bar.tall],
          [x1 - bar.thick / 2, (y0 + y1) / 2 - bar.tall / 2, bar.thick, bar.tall],
        ].map(([x, y, w, h], i) => (
          <rect key={`grip-${i}`} x={x} y={y} width={w} height={h} rx={bar.thick / 2} fill="#FFFFFF" stroke="var(--accent)" strokeWidth={sw} style={{ pointerEvents: 'none' }} />
        ))}
        {edge('t', x0 + knob / 2, y0 - hit / 2, x1 - x0 - knob, hit)}
        {edge('b', x0 + knob / 2, y1 - hit / 2, x1 - x0 - knob, hit)}
        {edge('l', x0 - hit / 2, y0 + knob / 2, hit, y1 - y0 - knob)}
        {edge('r', x1 - hit / 2, y0 + knob / 2, hit, y1 - y0 - knob)}
        {corner('tl', x0, y0)}
        {corner('tr', x1, y0)}
        {corner('bl', x0, y1)}
        {corner('br', x1, y1)}
      </g>
    );
  };

  const renderDraft = () => {
    if (!draft) return null;
    const sw = 1.5 / pxPerMm;
    if (draft.tool === 'box' || draft.tool === 'zoom') {
      return (
        <rect
          x={Math.min(draft.x0, draft.x1)}
          y={Math.min(draft.y0, draft.y1)}
          width={Math.abs(draft.x1 - draft.x0)}
          height={Math.abs(draft.y1 - draft.y0)}
          fill="none"
          stroke="var(--accent)"
          strokeWidth={sw}
          pointerEvents="none"
        />
      );
    }
    const len = Math.hypot(draft.x1 - draft.x0, draft.y1 - draft.y0);
    if (len < 0.2) return null;
    const ux = (draft.x1 - draft.x0) / len;
    const uy = (draft.y1 - draft.y0) / len;
    const hl = Math.min(1.1, len);
    return (
      <g pointerEvents="none">
        <line x1={draft.x0} y1={draft.y0} x2={draft.x1} y2={draft.y1} stroke="var(--accent)" strokeWidth={sw} />
        {draft.tool === 'arrow' && (
          <path
            d={`M${draft.x1} ${draft.y1} L${draft.x1 - ux * hl - uy * 0.6} ${draft.y1 - uy * hl + ux * 0.6} L${draft.x1 - ux * hl + uy * 0.6} ${draft.y1 - uy * hl - ux * 0.6} Z`}
            fill="var(--accent)"
          />
        )}
      </g>
    );
  };

  return (
    <div className="sc-canvas-wrap" data-testid="picture-editor" style={{ position: 'relative' }}>
      <div className="sc-canvas-bar" style={{ rowGap: 5, columnGap: 8, paddingBlock: 5, flexWrap: 'wrap' }}>
        <div className="sc-row" style={{ gap: 6, flexWrap: 'wrap', minWidth: 0 }}>
          <button
            type="button"
            className="sc-btn sc-btn-ghost sc-btn-sm"
            data-testid="picture-back"
            title={`Back to ${layout.name}`}
            onClick={back}
            style={{ gap: 4 }}
          >
            <span aria-hidden="true">‹</span>
            <span>{layout.name}</span>
          </button>
          <div className="sc-subtabs" role="group" aria-label="Picture tools" style={{ padding: 2 }}>
            {TOOLS.map((t) => (
              <button
                key={t.id}
                type="button"
                className={`sc-subtab ${tool === t.id && !cropping ? 'active' : ''}`}
                aria-pressed={tool === t.id && !cropping}
                data-testid={`picture-tool-${t.id}`}
                title={t.id === 'zoom' && isFrameStrip(content) ? 'Zoom insets are not drawn on frame strips' : t.title}
                disabled={cropping || missing || (t.id === 'zoom' && isFrameStrip(content))}
                onClick={() => updatePictureEditor({ tool: t.id })}
                style={{ minHeight: 22, padding: '0 6px', gap: 4, fontSize: 11 }}
              >
                <span style={{ display: 'inline-flex', width: 12, justifyContent: 'center' }}>{t.glyph}</span>
                <span>{t.label}</span>
              </button>
            ))}
          </div>
          <div className="sc-row" role="group" aria-label="Add labels" style={{ gap: 4 }}>
            {ADDS.map((b) => (
              <button
                key={b.kind}
                type="button"
                className="sc-chip"
                data-testid={`picture-add-${b.kind}`}
                title={`${b.label}: ${b.title}`}
                disabled={cropping || missing}
                onClick={() => addAnnotation(createAnnotation(b.kind, content), `Added ${b.label.toLowerCase()}`)}
                style={{ fontSize: 11, padding: '2px 7px' }}
              >
                + {b.short}
              </button>
            ))}
          </div>
          <button
            type="button"
            className={`sc-chip ${cropping ? 'active' : ''}`}
            aria-pressed={cropping}
            data-testid="picture-crop-toggle"
            title="Crop by dragging the edges and corners"
            disabled={missing}
            onClick={() => (cropping ? finishCrop(true) : updatePictureEditor({ cropping: true, activeId: null, tool: 'select' }))}
            style={{ fontSize: 11, padding: '2px 8px', gap: 4 }}
          >
            <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
              <path d="M3 0.5 V9 H11.5 M0.5 3 H9 V11.5" fill="none" stroke="currentColor" strokeWidth="1.3" />
            </svg>
            <span>Crop</span>
          </button>
          {!cropping && !missing && !content.channels?.length && (
            <SpliceButton layout={layout} panelId={panel.id} label="+ Splice" className="sc-chip" testId="picture-splice" style={{ fontSize: 11, padding: '2px 7px' }} />
          )}
        </div>
      </div>

      <div
        data-testid="picture-hint"
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 8,
          padding: '4px 12px',
          fontSize: 11.5,
          color: 'var(--mute)',
          borderBottom: '1px solid var(--edge)',
          minHeight: 28,
        }}
      >
        {cropping ? (
          <>
            <span style={{ color: 'var(--text)' }}>
              {spliced
                ? 'Crop each picture: drag the edges or corners of its frame. All keep one scale.'
                : 'Crop: drag the edges or corners, or drag the middle to move the frame.'}
            </span>
            <span style={{ flex: 1 }} />
            <button
              type="button"
              className="sc-btn sc-btn-ghost sc-btn-sm"
              data-testid="picture-crop-reset"
              disabled={!anyCrop}
              onClick={() => setCropDraft((d) => (d ? Object.fromEntries(Object.keys(d).map((k) => [k, { ...NO_CROP }])) : d))}
            >
              Reset
            </button>
            <button type="button" className="sc-btn sc-btn-ghost sc-btn-sm" data-testid="picture-crop-cancel" title="Leave the crop as it was (Esc)" onClick={() => finishCrop(false)}>
              Cancel
            </button>
            <button type="button" className="sc-btn sc-btn-primary sc-btn-sm" data-testid="picture-crop-done" title="Apply the crop (Enter)" onClick={() => finishCrop(true)}>
              Done
            </button>
          </>
        ) : (
          <>
            <span style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={TOOL_HINT[tool]}>
              {TOOL_HINT[tool]}
            </span>
            <span style={{ flex: 1 }} />
            <span className="sc-mono" style={{ fontSize: 10.5, whiteSpace: 'nowrap' }} title={`Size of this panel in the figure (${name})`}>
              {Math.round(panel.widthMm * 1000) / 1000} × {Math.round(panel.heightMm * 1000) / 1000} mm
            </span>
            <button type="button" className="sc-btn sc-btn-ghost sc-btn-sm" aria-label="Zoom out" onClick={() => setZoom((z) => Math.max(0.25, Math.round((z - 0.25) * 4) / 4))}>
              −
            </button>
            <button type="button" className="sc-btn sc-btn-ghost sc-btn-sm" title="Fit the picture to the window" data-testid="picture-zoom-fit" onClick={() => setZoom(1)} style={{ minWidth: 40 }}>
              {zoom === 1 ? 'Fit' : `${Math.round(zoom * 100)}%`}
            </button>
            <button type="button" className="sc-btn sc-btn-ghost sc-btn-sm" aria-label="Zoom in" onClick={() => setZoom((z) => Math.min(4, Math.round((z + 0.25) * 4) / 4))}>
              +
            </button>
          </>
        )}
      </div>

      {/* The stage's size comes from the page alone (the board sits in an absolute scroller), so fitting the picture to it never feeds back. */}
      <div ref={stageRef} className="sc-composer-stage" data-testid="picture-stage" style={{ position: 'relative', overflow: 'hidden', padding: 0, minWidth: 0, minHeight: 0 }}>
        <div
          style={{ position: 'absolute', inset: 0, overflow: 'auto', display: 'grid', placeItems: 'safe center' }}
          onPointerDown={(e) => {
            if (e.target === e.currentTarget && !cropping) updatePictureEditor({ activeId: null });
          }}
        >
        <div className="sc-paper-sheet" data-testid="picture-board" style={{ position: 'relative', width: boardW, height: boardH, margin: 36 }}>
          <Drawing markup={svg} style={{ width: '100%', height: '100%' }} />
          {!missing && liveGeo && (
            <svg
              ref={overlayRef}
              className="sc-overlay-svg"
              viewBox={`0 0 ${W} ${H}`}
              style={{ pointerEvents: 'none' }}
            >
              {/* The picture itself: drawing tools act here; in Select a click clears the selection */}
              {!cropping && (
                <rect
                  data-testid="picture-surface"
                  x={liveGeo.dest.x}
                  y={liveGeo.dest.y}
                  width={liveGeo.dest.w}
                  height={liveGeo.dest.h}
                  fill="transparent"
                  style={{ pointerEvents: 'all', cursor: tool === 'select' ? 'default' : tool === 'text' ? 'text' : 'crosshair' }}
                  onPointerDown={onPicturePointerDown}
                  onPointerMove={onPicturePointerMove}
                  onPointerUp={onPicturePointerUp}
                  onPointerCancel={() => setDraft(null)}
                />
              )}
              {/* Zoom boxes first: labels and marks drawn over a zoom stay easy to grab. */}
              {!cropping && liveGeo && (liveContent.zooms?.length ?? 0) > 0 && !isFrameStrip(content) && (
                <ZoomOverlay
                  zooms={liveContent.zooms ?? []}
                  geo={liveGeo}
                  pxPerMm={pxPerMm}
                  activeId={activeId}
                  interactive={tool === 'select'}
                  onActivate={(id) => updatePictureEditor({ activeId: id })}
                  onLive={setZoomLive}
                  onCommit={(next, summary) => {
                    setZoomLive(null);
                    setZooms(next, summary);
                  }}
                />
              )}
              {handles.filter((h) => !isKnob(h.part)).map(renderHandle)}
              {handles.filter((h) => isKnob(h.part)).map(renderHandle)}
              {renderDraft()}
              {cropping && renderCropFrames()}
            </svg>
          )}
          {textDraft && (
            <input
              ref={textInputRef}
              autoFocus
              data-testid="picture-text-input"
              data-formatted-text
              aria-label="Text on the picture"
              placeholder="Type, then Enter"
              value={textDraft.value}
              onChange={(e) => setTextDraft({ ...textDraft, value: e.target.value })}
              onKeyDown={(e) => {
                if (e.key === 'Enter') commitText();
                if (e.key === 'Escape') setTextDraft(null);
                e.stopPropagation();
              }}
              onBlur={commitText}
              style={{
                position: 'absolute',
                left: textDraft.x * pxPerMm - 4,
                top: textDraft.y * pxPerMm - (8 * PT_MM * pxPerMm) / 2 - 6,
                fontSize: Math.max(11, 8 * PT_MM * pxPerMm),
                fontFamily: 'Arial, Helvetica, sans-serif',
                padding: '2px 4px',
                minWidth: 120,
                border: '1px solid var(--accent)',
                borderRadius: 3,
                background: 'rgba(255,255,255,0.95)',
                color: '#111',
                zIndex: 5,
              }}
            />
          )}
          {missing && (
            <div style={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', color: 'var(--mute)', fontSize: 12 }}>
              This picture is not loaded.
            </div>
          )}
        </div>
        </div>
      </div>
    </div>
  );
}
