/**
 * Properties of the selected figure panel: picture fit/crop/scale bar and labels, diagram fit and
 * warnings, text, shapes, plot-size matching for graphs, and the cell span in a layout grid.
 */
import { useEffect, useMemo, useState } from 'react';
import { Check, NumberInput, Row, Segmented, TextInput, upTo3 } from './panelFields';
import { ImageAnnotationsEditor } from './ImageAnnotationsEditor';
import { PictureLevelsEditor } from './PictureLevelsEditor';
import { PictureSpliceEditor } from './PictureSplice';
import { ChannelEditor, ConvertToChannelsButton } from './ChannelEditor';
import { MoleculeFields } from './MoleculeFields';
import { IllustrationFields } from './IllustrationFields';
import { ZoomInsetsEditor, usePictureLayoutForZoom } from './ZoomBoxTool';
import { FrameStripFields, FrameStripFromStackButton } from './FrameStripFields';
import { PanelTitleFields } from './PanelTitleFields';
import { FontField } from './FigureTextMenu';
import { PanelSourceSection, type PanelSourceSectionProps } from './PanelSourceSection';
import {
  isChannelPicture,
  isSplicedPicture,
  isSplitChannelView,
  maxWidthMmAt,
  panelPictureResolution,
  PRINT_MIN_PPI,
  drawingAreaShown,
  drawingArtworkCrop,
  drawingKeepScale,
  drawingOriginalSizeMm,
  drawingOtherFonts,
  drawingTextMatchesFigure,
  drawingTextSizePt,
  drawingTextSizesPt,
  figureTextSizePt,
  figureTypography,
  matchDrawingTextToFigure,
  panelDrawingScale,
  panelDrawingTextPt,
  panelKeptTextShare,
  resolveDiagramDrawing,
  setDrawingKeepSizes,
  isStretchedDrawing,
  unstretchDrawing,
  drawingEditCounts,
  setDrawingEdits,
  setDrawingText,
  setPanelToOriginalSize,
  type PictureResolution,
} from '@sigcurve/stat-core';
import { isLowResolution } from '../../store/pictureResolution';
import type {
  DiagramPanelContent,
  Illustration,
  ImagePanelContent,
  LayoutPanel,
  LayoutPanelContent,
  LayoutSpec,
  PanelImageCrop,
  PanelImageFit,
  PlotSpec,
  ShapePanelContent,
  SigCurveWorkspace,
  TextPanelContent,
  WorkspaceAsset,
} from '@sigcurve/stat-core';

/** Pictures are never stretched: both choices keep the picture's proportions. */
const PICTURE_FIT_OPTIONS: Array<{ id: PanelImageFit; label: string; title: string }> = [
  { id: 'contain', label: 'Fit', title: 'Whole picture visible, proportions kept' },
  { id: 'cover', label: 'Fill', title: 'Fill the panel, proportions kept, edges cropped' },
];

const FIT_OPTIONS: Array<{ id: PanelImageFit; label: string; title: string }> = [
  ...PICTURE_FIT_OPTIONS,
  { id: 'stretch', label: 'Stretch', title: 'Fill the panel exactly; with sizes kept, only the plot stretches' },
];

const SAME_SIZE_GROUP = 'same-size';

function CropFields({ crop, onChange }: { crop: PanelImageCrop | undefined; onChange: (c: PanelImageCrop | undefined) => void }) {
  const c = crop ?? { left: 0, top: 0, right: 0, bottom: 0 };
  const pct = (v: number) => Math.round(v * 1000) / 10;
  const set = (k: keyof PanelImageCrop, v: number | undefined) => {
    const next = { ...c, [k]: Math.max(0, Math.min(0.9, (v ?? 0) / 100)) };
    const empty = next.left === 0 && next.top === 0 && next.right === 0 && next.bottom === 0;
    onChange(empty ? undefined : next);
  };
  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', gap: 4 }}>
      {(['left', 'top', 'right', 'bottom'] as const).map((k) => (
        <label key={k} style={{ display: 'flex', flexDirection: 'column', gap: 2, fontSize: 10.5, color: 'var(--mute)' }}>
          <span>{k[0].toUpperCase() + k.slice(1)} %</span>
          <NumberInput value={pct(c[k])} min={0} max={90} step={1} ariaLabel={`Crop ${k} percent`} compact onCommit={(v) => set(k, v)} />
        </label>
      ))}
    </div>
  );
}

export interface PictureFieldsProps {
  content: ImagePanelContent;
  assets: readonly WorkspaceAsset[];
  onContent: (content: ImagePanelContent, summary: string) => void;
  /** Start cropping by dragging the picture's edges. */
  onCrop?: () => void;
  /** Show the labels-and-marks editor (the picture page); otherwise a button to open that page. */
  labels?: { activeId: string | null; onActiveChange: (id: string | null) => void };
  onOpenPicture?: () => void;
  /** Levels and splicing (the picture page). Slider changes come with `final` false while dragging. */
  editing?: { layout: LayoutSpec; panelId: string; onLevels: (content: ImagePanelContent, final: boolean, key: string) => void };
  /** Where the picture is (for fluorescence channel edits from the figure card). */
  place?: { layoutId: string; panelId: string };
  /** Its resolution at the size it has in the figure. */
  resolution?: PictureResolution | null;
}

/** "125 ppi at this size", with what to do when it is below what journals ask for. */
function ResolutionNote({ r, split }: { r: PictureResolution; split: boolean }) {
  const low = isLowResolution(r);
  const maxW = maxWidthMmAt(r);
  const what = split ? 'each tile' : 'it';
  return (
    <div
      data-testid="picture-resolution"
      style={{ fontSize: 11, color: low ? '#8a5a00' : 'var(--mute)' }}
      title={`${r.pixelWidth} × ${r.pixelHeight} px shown over ${r.widthMm.toFixed(1)} × ${r.heightMm.toFixed(1)} mm. Most journals ask for at least ${PRINT_MIN_PPI} ppi for photographs, micrographs and blots at their printed size; exporting at a higher dpi does not add detail.`}
    >
      {Math.round(r.ppi)} ppi at this size
      {low
        ? ` · below the ${PRINT_MIN_PPI} ppi journals ask for: show ${what} at most ${maxW < 10 ? maxW.toFixed(1) : Math.round(maxW)} mm wide, or use a higher-resolution original`
        : ''}
    </div>
  );
}

/** Fit, crop, border, scale bar and labels of a picture: the figure card and the picture page. */
export function PictureFields({ content: c, assets, onContent, onCrop, labels, onOpenPicture, editing, place, resolution }: PictureFieldsProps) {
  const asset = assets.find((a) => a.id === c.assetId);
  const spliced = isSplicedPicture(c);
  const channels = isChannelPicture(c);
  const where = editing ? { layoutId: editing.layout.id, panelId: editing.panelId } : place;
  const bar = c.scaleBar ?? { visible: false, umPerPixel: 0, lengthUm: 0 };
  const setBar = (patch: Partial<NonNullable<ImagePanelContent['scaleBar']>>, summary: string) =>
    onContent({ ...c, scaleBar: { ...bar, ...patch } }, summary);
  const count = c.annotations?.length ?? 0;
  const strip = (c.frameStrip?.frames.length ?? 0) > 0;
  const zoomCount = strip ? 0 : (c.zooms?.length ?? 0);
  const zoomGeo = usePictureLayoutForZoom(editing?.layout, editing?.panelId, c, assets);
  return (
    <>
      {asset && !spliced && !channels && !strip && (
        <div className="sc-section-muted" style={{ fontSize: 11 }} title={asset.note}>
          {asset.name} · {asset.widthPx}×{asset.heightPx} px{asset.sourceMimeType === 'image/tiff' ? ' (from TIFF)' : ''}
        </div>
      )}
      {spliced && (
        <div className="sc-section-muted" style={{ fontSize: 11 }}>
          {c.pieces!.length} pictures spliced at one scale
        </div>
      )}
      {resolution && <ResolutionNote r={resolution} split={isSplitChannelView(c)} />}
      {!labels && onOpenPicture && (
        <button
          type="button"
          className="sc-btn sc-btn-sm"
          data-testid="card-open-picture"
          title="Open the picture on its own page to add lane labels, size markers, arrows, text and lines"
          onClick={onOpenPicture}
        >
          {count > 0 ? `Edit labels and marks (${count})…` : 'Labels, splice and levels…'}
        </button>
      )}
      {!labels && zoomCount > 0 && (
        <div className="sc-section-muted" style={{ fontSize: 11 }} data-testid="card-zoom-count">
          {zoomCount} zoom inset{zoomCount === 1 ? '' : 's'} (edit on the picture's page)
        </div>
      )}
      <Row label="Fit">
        <Segmented label="Picture fit" value={c.fit === 'cover' ? 'cover' : 'contain'} options={PICTURE_FIT_OPTIONS} onChange={(fit) => onContent({ ...c, fit }, 'Changed picture fit')} />
      </Row>
      <div className="sc-spread">
        <span className="sc-field-label">Crop</span>
        {onCrop && (
          <button
            type="button"
            className="sc-btn sc-btn-ghost sc-btn-sm"
            data-testid="card-crop-on-figure"
            title="Drag the picture's edges and corners"
            onClick={onCrop}
          >
            Crop by dragging…
          </button>
        )}
      </div>
      {!spliced && <CropFields crop={c.crop} onChange={(crop) => onContent({ ...c, crop }, 'Cropped picture')} />}
      {channels && where && (
        <>
          <div className="sc-popover-sep" />
          <ChannelEditor layoutId={where.layoutId} panelId={where.panelId} content={c} compact={!editing} />
          <div className="sc-popover-sep" />
        </>
      )}
      {strip && where && (
        <>
          <div className="sc-popover-sep" />
          <FrameStripFields layoutId={where.layoutId} panelId={where.panelId} content={c} />
          <div className="sc-popover-sep" />
        </>
      )}
      {!strip && !channels && where && <FrameStripFromStackButton asset={asset} layoutId={where.layoutId} />}
      {editing && !spliced && !channels && !strip && (
        <>
          <span className="sc-field-label">Brightness and contrast</span>
          <PictureLevelsEditor
            levels={c.levels}
            asset={asset}
            onChange={(levels, final) => {
              const { levels: _old, ...rest } = c;
              editing.onLevels(levels ? { ...rest, levels } : rest, final, `levels:${editing.panelId}`);
            }}
          />
        </>
      )}
      {editing && !spliced && !channels && !strip && where && <ConvertToChannelsButton layoutId={where.layoutId} panelId={where.panelId} content={c} />}
      {editing && !channels && !strip && (
        <>
          <div className="sc-popover-sep" />
          <PictureSpliceEditor
            layout={editing.layout}
            panelId={editing.panelId}
            content={c}
            assets={assets}
            onContent={onContent}
            onLevels={editing.onLevels}
            onCrop={onCrop}
          />
          <div className="sc-popover-sep" />
        </>
      )}
      <Check checked={c.border === true} label="Thin border" onChange={(border) => onContent({ ...c, border }, 'Changed picture border')} />
      <div className="sc-popover-sep" />
      <Check
        checked={bar.visible}
        label="Scale bar"
        testId="image-scale-bar-toggle"
        onChange={(visible) => setBar({ visible }, visible ? 'Added picture scale bar' : 'Removed picture scale bar')}
      />
      {bar.visible && (
        <>
          <Row label="µm per pixel">
            <NumberInput value={bar.umPerPixel || undefined} min={0} placeholder="e.g. 0.65" ariaLabel="Micrometres per pixel" onCommit={(v) => setBar({ umPerPixel: v ?? 0 }, 'Set picture calibration')} />
          </Row>
          <Row label="Bar length (µm)">
            <NumberInput value={bar.lengthUm || undefined} min={0} placeholder="e.g. 50" ariaLabel="Scale bar length in micrometres" onCommit={(v) => setBar({ lengthUm: v ?? 0 }, 'Set scale bar length')} />
          </Row>
          <Row label="Position">
            <select
              className="sc-select"
              aria-label="Scale bar position"
              value={bar.position ?? 'bottom_right'}
              onChange={(e) => setBar({ position: e.target.value as NonNullable<ImagePanelContent['scaleBar']>['position'] }, 'Moved scale bar')}
            >
              <option value="bottom_right">Bottom right</option>
              <option value="bottom_left">Bottom left</option>
              <option value="top_right">Top right</option>
              <option value="top_left">Top left</option>
            </select>
          </Row>
          <Row label="Colour">
            <select className="sc-select" aria-label="Scale bar colour" value={(bar.color ?? '#FFFFFF').toUpperCase()} onChange={(e) => setBar({ color: e.target.value }, 'Changed scale bar colour')}>
              <option value="#FFFFFF">White</option>
              <option value="#000000">Black</option>
            </select>
          </Row>
          <Check checked={bar.showLabel !== false} label="Show length label" onChange={(showLabel) => setBar({ showLabel }, 'Changed scale bar label')} />
          {!(bar.umPerPixel > 0 && bar.lengthUm > 0) && (
            <div className="sc-section-muted" style={{ fontSize: 11 }}>
              Enter the pixel size and bar length to draw the bar.
            </div>
          )}
        </>
      )}
      {labels && (
        <>
          <div className="sc-popover-sep" />
          <ImageAnnotationsEditor
            usualSizePt={editing ? figureTypography(editing.layout).tickLabelSizePt : undefined}
            content={c}
            activeId={labels.activeId}
            onActiveChange={labels.onActiveChange}
            onChange={(annotations, summary) => onContent({ ...c, annotations: annotations.length ? annotations : undefined }, summary)}
          />
        </>
      )}
      {labels && !strip && (
        <>
          <div className="sc-popover-sep" />
          <ZoomInsetsEditor
            content={c}
            geo={zoomGeo}
            activeId={labels.activeId}
            onActiveChange={labels.onActiveChange}
            onChange={(zooms, summary) => onContent({ ...c, zooms: zooms.length ? zooms : undefined }, summary)}
          />
        </>
      )}
    </>
  );
}

export interface PanelPropertiesCardProps {
  layout: LayoutSpec;
  panel: LayoutPanel;
  letter: string;
  assets: readonly WorkspaceAsset[];
  /** The project's graphs: what a drawing's text is matched to. */
  plots?: readonly PlotSpec[];
  onContent: (content: LayoutPanelContent, summary: string) => void;
  onPanel: (patch: Partial<LayoutPanel>, summary: string) => void;
  onSpan?: (colSpan: number, rowSpan: number) => void;
  onReplaceDiagram?: () => void;
  onClose: () => void;
  /** Open the picture on its own page (labels and marks, cropping by dragging). */
  onOpenPicture?: (options?: { crop?: boolean }) => void;
  /** Chemical structures: open the structure dialog. */
  onEditStructure?: () => void;
  /** The project's illustrations: what an illustration panel shows. */
  illustrations?: readonly Illustration[];
  /** Illustrations: open the Molecule dialog on the panel's molecule. */
  onEditMolecule?: () => void;
  /** Illustrations: open the drawing page of the panel's drawing. */
  onEditDrawing?: () => void;
  /** Illustrations: add a second panel of the same drawing that shows another state. */
  onStatePanel?: () => void;
  /** Change the project itself (an illustration is kept outside the figure's own record). */
  onWorkspace?: (fn: (ws: SigCurveWorkspace) => SigCurveWorkspace, summary: string) => void;
  /** Drawings: pick and change single texts, lines and shapes on the figure page. */
  onEditPieces?: () => void;
  /** Change the whole figure (e.g. size every structure to one scale). */
  onLayout?: (fn: (l: LayoutSpec) => LayoutSpec, summary?: string) => void;
  /** Where the panel comes from (its graph, table, fits, file): the project to read it from, and how to open a sheet. */
  source?: Pick<PanelSourceSectionProps, 'workspace' | 'errors' | 'onOpen'>;
}

export function PanelPropertiesCard({
  layout,
  panel,
  letter,
  assets,
  plots,
  onContent,
  onPanel,
  onSpan,
  onReplaceDiagram,
  onClose,
  onOpenPicture,
  onEditStructure,
  illustrations,
  onEditMolecule,
  onEditDrawing,
  onStatePanel,
  onWorkspace,
  onEditPieces,
  onLayout,
  source,
}: PanelPropertiesCardProps) {
  const content = panel.content;
  const cell = layout.template?.cells.find((c) => c.panelId === panel.id);
  const resolution = useMemo(
    () => (content?.kind === 'image' ? panelPictureResolution(layout, panel, { assets: [...assets] }) : null),
    [layout, panel, content, assets],
  );
  const [textDraft, setTextDraft] = useState<string | null>(null);
  useEffect(() => setTextDraft(null), [panel.id]);

  const title =
    content?.kind === 'image'
      ? 'Picture'
      : content?.kind === 'diagram'
        ? 'Diagram'
        : content?.kind === 'molecule'
          ? 'Chemical structure'
        : content?.kind === 'illustration'
          ? 'Schematic'
        : content?.kind === 'text'
          ? 'Text'
          : content?.kind === 'shape'
            ? 'Shape'
            : 'Graph panel';

  const image = (c: ImagePanelContent) => (
    <PictureFields
      content={c}
      assets={assets}
      onContent={onContent}
      place={{ layoutId: layout.id, panelId: panel.id }}
      resolution={resolution}
      onCrop={onOpenPicture ? () => onOpenPicture({ crop: true }) : undefined}
      onOpenPicture={onOpenPicture ? () => onOpenPicture() : undefined}
    />
  );

  const diagram = (c: DiagramPanelContent) => {
    const asset = assets.find((a) => a.id === c.assetId);
    const drawingAsset = assets.find((a) => a.id === c.drawingAssetId);
    let warnings: string[] = [];
    if (drawingAsset?.data) {
      try {
        const json = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(drawingAsset.data), (ch) => ch.charCodeAt(0)))) as {
          warnings?: string[];
          rasterizedElements?: string[];
        };
        warnings = [...(json.rasterizedElements ?? []).map((r) => `Drawn as a 600 dpi picture: ${r}`), ...(json.warnings ?? [])];
      } catch {
        warnings = [];
      }
    }
    const ws = { assets: [...assets] };
    const originalSize = drawingOriginalSizeMm(c, ws);
    const scale = panelDrawingScale(layout, panel, ws);
    const scalePct = scale === null ? null : Math.abs(scale - 1) < 0.005 ? 100 : Math.round(scale * 1000) / 10;
    const atOriginal = originalSize ? setPanelToOriginalSize(layout, panel.id, ws) : null;
    const mm = (v: number) => upTo3(v).toString();
    const keep = c.keepSizes;
    const pieceEdits = drawingEditCounts(panel, ws);
    const drawing = resolveDiagramDrawing(ws, c);
    const artwork = drawing ? drawingArtworkCrop(drawing) : null;
    const textPt = keep && drawing ? drawingTextSizePt(drawing, keep.scale) : null;
    const shown = keep ? panelKeptTextShare(layout, panel, ws) : null;
    const setKeep = (next: DiagramPanelContent['keepSizes'], summary: string) =>
      onLayout?.((l) => setDrawingKeepSizes(l, panel.id, next, { assets: [...assets] }), summary);
    // The text as the file has it, and as it is drawn now.
    const asFiled = drawing && c.oneTextSize ? resolveDiagramDrawing(ws, { ...c, oneTextSize: false }) : drawing;
    const sizes = asFiled ? drawingTextSizesPt(asFiled, 1) : [];
    const drawnPt = panelDrawingTextPt(layout, panel, ws);
    const figureWs = { assets: ws.assets, plots };
    const figurePt = figureTextSizePt(layout, figureWs, panel.id);
    const figureFonts = figureTypography(layout).fontFamily;
    const figureFont = figureFonts.split(',')[0].trim();
    const otherFonts = asFiled ? drawingOtherFonts(asFiled, figureFonts) : [];
    const matches = drawingTextMatchesFigure(layout, panel, figureWs);
    // A summary of the sizes in the file, not a field: two decimals say it without the noise of unit conversions.
    const pt = (v: number) => (Math.round(v * 100) / 100).toString();
    const others = sizes.length > 1 && drawnPt !== null ? sizes.slice(1, 4).map((s) => pt((s.pt / sizes[0].pt) * drawnPt)) : [];
    return (
      <>
        {asset && (
          <div className="sc-section-muted" style={{ fontSize: 11 }}>
            {asset.name}
            {asset.note ? ` · ${asset.note}` : ''}
          </div>
        )}
        {originalSize && (
          <div className="sc-spread" style={{ gap: 8 }}>
            <span style={{ fontSize: 11, color: 'var(--mute)' }} data-testid="diagram-size">
              {scalePct === 100 ? 'At original size' : scalePct !== null ? `${scalePct}% of original size` : 'Original size'} ({mm(originalSize.widthMm)} × {mm(originalSize.heightMm)} mm)
            </span>
            {scalePct !== 100 && (
              <button
                type="button"
                className="sc-btn sc-btn-sm"
                data-testid="diagram-original-size"
                disabled={!atOriginal || !onLayout}
                title={atOriginal ? 'Show the drawing at the size it was made. Other panels keep their size.' : 'The drawing is larger than the page'}
                onClick={() => onLayout?.((l) => setPanelToOriginalSize(l, panel.id, { assets: [...assets] }) ?? l, 'Set drawing to its original size')}
              >
                Use original size
              </button>
            )}
          </div>
        )}
        <Row label="Fit">
          <Segmented label="Diagram fit" value={c.fit ?? 'contain'} options={FIT_OPTIONS} onChange={(fit) => onContent({ ...c, fit }, 'Changed diagram fit')} />
        </Row>
        {onEditPieces && (
          <div className="sc-spread" style={{ gap: 8 }}>
            <button
              type="button"
              className="sc-btn sc-btn-sm"
              data-testid="diagram-edit-pieces"
              title="Pick a text, line or shape of the drawing to reword, restyle, move or delete it (or double-click the drawing)"
              onClick={onEditPieces}
            >
              Edit text and lines…
            </button>
            {pieceEdits.changed + pieceEdits.stale > 0 && onLayout && (
              <button
                type="button"
                className="sc-btn sc-btn-sm"
                data-testid="diagram-reset-pieces"
                title="Drop every change made to the drawing's pieces: it is as its file has it again"
                onClick={() => onLayout((l) => setDrawingEdits(l, panel.id, undefined), 'Reset the drawing to its file')}
              >
                Reset drawing
              </button>
            )}
          </div>
        )}
        {pieceEdits.changed + pieceEdits.stale > 0 && (
          <span style={{ fontSize: 11, color: 'var(--mute)' }} data-testid="diagram-pieces-note">
            {pieceEdits.changed === 1 ? '1 piece changed here.' : `${pieceEdits.changed} pieces changed here.`}
            {pieceEdits.stale > 0
              ? ` ${pieceEdits.stale === 1 ? '1 change is' : `${pieceEdits.stale} changes are`} left out: the drawing was sent again with other pieces there.`
              : ''}
          </span>
        )}
        {onLayout && c.fit !== 'cover' && (
          <div className="sc-spread" style={{ gap: 8 }}>
            <span style={{ fontSize: 11, color: 'var(--mute)' }} data-testid="diagram-stretch-note">
              {isStretchedDrawing(layout, panel, ws)
                ? 'Stretched one way. Text, lines and symbols keep their size.'
                : 'Drag a side to stretch one way, a corner to scale.'}
            </span>
            {isStretchedDrawing(layout, panel, ws) && (
              <button
                type="button"
                className="sc-btn sc-btn-sm"
                data-testid="diagram-unstretch"
                title="Give the drawing its own proportions back at this width"
                onClick={() => onLayout((l) => unstretchDrawing(l, panel.id, { assets: [...assets] }), 'Gave the drawing its own proportions back')}
              >
                Original proportions
              </button>
            )}
          </div>
        )}
        {onLayout && c.fit !== 'cover' && (
          <>
            <Check
              checked={Boolean(keep)}
              testId="diagram-keep-sizes"
              label="Keep text and line sizes when resizing"
              onChange={(on) => {
                const scale = on ? drawingKeepScale(layout, panel, ws) : null;
                setKeep(scale ? { scale } : undefined, on ? 'Kept the drawing’s text and line sizes' : 'Scaled the whole drawing again');
              }}
            />
            {keep && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6, paddingLeft: 18 }}>
                <Check
                  checked={keep.symbols !== false}
                  testId="diagram-keep-symbols"
                  label="Symbols too"
                  onChange={(on) => setKeep(on ? { scale: keep.scale } : { scale: keep.scale, symbols: false }, on ? 'Kept symbol sizes' : 'Scaled symbols with the plot')}
                />
                {textPt !== null && (
                  <Row label="Text (pt)">
                    <NumberInput
                      value={upTo3(textPt)}
                      min={3}
                      max={36}
                      step={0.5}
                      ariaLabel="Size of the drawing’s text in points"
                      testId="diagram-text-size"
                      onCommit={(v) => v && setKeep({ ...keep, scale: (keep.scale * v) / textPt }, `Set the drawing’s text to ${v} pt`)}
                    />
                  </Row>
                )}
                {shown !== null && shown < 0.985 && (
                  <div style={{ fontSize: 11, color: '#8a5a00' }} data-testid="diagram-keep-too-small">
                    Too small for its labels: they are drawn at {textPt !== null ? `${(textPt * shown).toFixed(1)} pt` : `${Math.round(shown * 100)}%`}.
                  </div>
                )}
              </div>
            )}
            {sizes.length > 0 && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                {drawnPt !== null && (!keep || (others.length > 0 && !c.oneTextSize)) && (
                  <div style={{ fontSize: 11, color: 'var(--mute)' }} data-testid="diagram-text-drawn">
                    {c.oneTextSize || others.length === 0
                      ? `Its text is drawn at ${pt(drawnPt)} pt.`
                      : `Most of its text is drawn at ${pt(drawnPt)} pt, some at ${others.length > 1 ? `${others.slice(0, -1).join(', ')} and ${others[others.length - 1]}` : others[0]} pt.`}
                  </div>
                )}
                {sizes.length > 1 && (
                  <Check
                    checked={Boolean(c.oneTextSize)}
                    testId="diagram-one-text-size"
                    label="One size for all its text"
                    onChange={(on) =>
                      onLayout((l) => setDrawingText(l, panel.id, { oneTextSize: on }, { assets: [...assets] }), on ? 'Drew the drawing’s text at one size' : 'Drew the drawing’s text at its own sizes')
                    }
                  />
                )}
                {otherFonts.length > 0 && (
                  <Check
                    checked={Boolean(c.figureFont)}
                    testId="diagram-figure-font"
                    label={`Text in the figure’s font (${figureFont})`}
                    onChange={(on) =>
                      onLayout((l) => setDrawingText(l, panel.id, { figureFont: on }, { assets: [...assets] }), on ? 'Drew the drawing’s text in the figure’s font' : 'Drew the drawing’s text in its own fonts')
                    }
                  />
                )}
                <button
                  type="button"
                  className="sc-btn sc-btn-sm"
                  data-testid="diagram-match-text"
                  disabled={matches}
                  style={{ alignSelf: 'flex-start' }}
                  title={
                    matches
                      ? 'This drawing’s text already looks like the rest of the figure’s'
                      : `Draws all this drawing’s text at ${pt(figurePt)} pt, the size most of the figure’s other panels are written in, and keeps it there when the panel is resized. Subscripts and superscripts stay smaller.`
                  }
                  onClick={() => onLayout((l) => matchDrawingTextToFigure(l, panel.id, { assets: [...assets], plots }) ?? l, `Matched the drawing’s text to the figure (${pt(figurePt)} pt)`)}
                >
                  {matches ? `Text matches the figure (${pt(figurePt)} pt)` : `Match the figure’s text (${pt(figurePt)} pt)`}
                </button>
              </div>
            )}
          </>
        )}
        {drawing && artwork && (
          <Row label="Show">
            <Segmented<'artwork' | 'page' | 'custom'>
              label="Part of the drawing shown"
              value={drawingAreaShown(drawing, c.crop)}
              options={[
                { id: 'artwork', label: 'Artwork', title: 'Only the drawing itself, without the empty page around it' },
                { id: 'page', label: 'Whole page', title: 'The page as it was saved, with its white space' },
              ]}
              onChange={(area) => onContent({ ...c, crop: area === 'artwork' ? artwork : undefined }, area === 'artwork' ? 'Cropped to the artwork' : 'Showed the whole page')}
            />
          </Row>
        )}
        <div className="sc-field-label">Crop</div>
        <CropFields crop={c.crop} onChange={(crop) => onContent({ ...c, crop }, 'Cropped diagram')} />
        <Check checked={c.border === true} label="Thin border" onChange={(border) => onContent({ ...c, border }, 'Changed diagram border')} />
        {warnings.length > 0 && (
          <div data-testid="diagram-warnings" style={{ fontSize: 11, color: 'var(--text)', borderLeft: '2px solid var(--line)', paddingLeft: 6 }}>
            {warnings.slice(0, 6).map((w, i) => (
              <div key={i}>{w}</div>
            ))}
            {warnings.length > 6 && <div>…and {warnings.length - 6} more</div>}
          </div>
        )}
        {onReplaceDiagram && (
          <button type="button" className="sc-btn sc-btn-sm" onClick={onReplaceDiagram} data-testid="diagram-replace">
            Replace diagram…
          </button>
        )}
      </>
    );
  };

  const text = (c: TextPanelContent) => (
    <>
      <textarea
        className="sc-input"
        data-formatted-text
        aria-label="Panel text"
        data-testid="text-panel-input"
        rows={4}
        style={{ resize: 'vertical', minHeight: 60, fontFamily: 'inherit', padding: 4 }}
        value={textDraft ?? c.text}
        onChange={(e) => setTextDraft(e.target.value)}
        onBlur={() => {
          if (textDraft !== null && textDraft !== c.text) onContent({ ...c, text: textDraft }, 'Edited text');
          setTextDraft(null);
        }}
      />
      <Row label="Font">
        <FontField
          value={c.fontFamily}
          figureFont={figureTypography(layout).fontFamily}
          ariaLabel="Font of the text"
          testId="panel-text-font"
          onChange={(fontFamily) => {
            const { fontFamily: _was, ...rest } = c;
            onContent(fontFamily ? { ...rest, fontFamily } : rest, 'Changed the font of the text');
          }}
        />
      </Row>
      <Row label="Size (pt)">
        <NumberInput value={c.fontSizePt ?? figureTypography(layout).annotationSizePt} min={4} max={36} step={0.5} ariaLabel="Text size in points" onCommit={(v) => {
            const { fontSizePt: _was, ...rest } = c;
            onContent(v === undefined || v === figureTypography(layout).annotationSizePt ? rest : { ...rest, fontSizePt: v }, 'Changed text size');
          }}
        />
      </Row>
      <Row label="Align">
        <Segmented
          label="Text alignment"
          value={c.align ?? 'left'}
          options={[
            { id: 'left', label: 'Left' },
            { id: 'center', label: 'Centre' },
            { id: 'right', label: 'Right' },
          ]}
          onChange={(align) => onContent({ ...c, align }, 'Aligned text')}
        />
      </Row>
      <div className="sc-row" style={{ gap: 12 }}>
        <Check checked={c.bold === true} label="Bold" onChange={(bold) => onContent({ ...c, bold }, 'Changed text weight')} />
        <Check checked={c.italic === true} label="Italic" onChange={(italic) => onContent({ ...c, italic }, 'Changed text style')} />
      </div>
    </>
  );

  const shape = (c: ShapePanelContent) => (
    <>
      <Row label="Shape">
        <select className="sc-select" aria-label="Shape" value={c.shape} onChange={(e) => onContent({ ...c, shape: e.target.value as ShapePanelContent['shape'] }, 'Changed shape')}>
          <option value="arrow">Arrow</option>
          <option value="line">Line</option>
          <option value="rect">Box</option>
          <option value="bracket">Bracket</option>
        </select>
      </Row>
      {(c.shape === 'arrow' || c.shape === 'line') && (
        <Row label="Direction">
          <select
            className="sc-select"
            aria-label="Direction"
            value={c.orientation ?? 'horizontal'}
            onChange={(e) => onContent({ ...c, orientation: e.target.value as ShapePanelContent['orientation'] }, 'Changed direction')}
          >
            <option value="horizontal">Horizontal</option>
            <option value="vertical">Vertical</option>
            <option value="diagonal_down">Diagonal down</option>
            <option value="diagonal_up">Diagonal up</option>
          </select>
        </Row>
      )}
      {c.shape === 'arrow' && (
        <Row label="Heads">
          <Segmented
            label="Arrow heads"
            value={c.arrowHeads ?? 'end'}
            options={[
              { id: 'end', label: 'End' },
              { id: 'start', label: 'Start' },
              { id: 'both', label: 'Both' },
            ]}
            onChange={(arrowHeads) => onContent({ ...c, arrowHeads }, 'Changed arrow heads')}
          />
        </Row>
      )}
      {c.shape === 'bracket' && (
        <Row label="Opens">
          <select className="sc-select" aria-label="Bracket side" value={c.side ?? 'top'} onChange={(e) => onContent({ ...c, side: e.target.value as ShapePanelContent['side'] }, 'Changed bracket')}>
            <option value="top">Downward (label above)</option>
            <option value="bottom">Upward (label below)</option>
            <option value="left">Right (label left)</option>
            <option value="right">Left (label right)</option>
          </select>
        </Row>
      )}
      <Row label="Line (pt)">
        <NumberInput value={c.strokeWidthPt ?? 0.5} min={0.25} max={4} step={0.25} ariaLabel="Line width in points" onCommit={(v) => onContent({ ...c, strokeWidthPt: v }, 'Changed line width')} />
      </Row>
      <Row label="Label">
        <TextInput value={c.label ?? ''} ariaLabel="Shape label" placeholder="None" onCommit={(label) => onContent({ ...c, label: label || undefined }, 'Changed shape label')} />
      </Row>
      <Check checked={c.dashed === true} label="Dashed" onChange={(dashed) => onContent({ ...c, dashed }, 'Changed line style')} />
    </>
  );

  return (
    <div
      className="sc-popover-menu"
      role="dialog"
      aria-label={`${title} properties`}
      data-testid="panel-properties"
      style={{
        position: 'static',
        width: content?.kind === 'image' ? 272 : 250,
        maxHeight: 'calc(100vh - 220px)',
        overflowY: 'auto',
        padding: 10,
        display: 'flex',
        flexDirection: 'column',
        gap: 6,
      }}
      onPointerDown={(e) => e.stopPropagation()}
    >
      <div className="sc-spread">
        <span style={{ fontSize: 12, fontWeight: 600 }}>
          {title}
          {letter ? ` ${letter}` : ''}
        </span>
        <button type="button" className="sc-btn sc-btn-ghost sc-btn-sm" onClick={onClose} aria-label="Close panel properties">
          Close
        </button>
      </div>
      {content?.kind === 'image' && image(content)}
      {content?.kind === 'diagram' && diagram(content)}
      {content?.kind === 'text' && text(content)}
      {content?.kind === 'shape' && shape(content)}
      {content?.kind === 'molecule' && (
        <MoleculeFields layout={layout} panel={panel} content={content} onContent={onContent} onEdit={onEditStructure} onLayout={onLayout} />
      )}
      {content?.kind === 'illustration' && (
        <IllustrationFields layout={layout} panel={panel} illustrations={illustrations ?? []} assets={assets} onEdit={onEditMolecule} onEditDrawing={onEditDrawing} onStatePanel={onStatePanel} onLayout={onLayout} onWorkspace={onWorkspace} />
      )}
      {!content && (
        <Check
          checked={panel.plotSizeGroup === SAME_SIZE_GROUP}
          testId="panel-same-plot-size"
          label="Same plot-area size as other marked graphs"
          onChange={(on) => onPanel({ plotSizeGroup: on ? SAME_SIZE_GROUP : undefined }, on ? 'Matched plot-area size' : 'Unmatched plot-area size')}
        />
      )}
      {onLayout && !panel.unplaced && content?.kind !== 'text' && content?.kind !== 'shape' && (
        <>
          <div className="sc-popover-sep" />
          <PanelTitleFields layout={layout} panel={panel} onLayout={onLayout} />
        </>
      )}
      {(content?.kind === 'text' || content?.kind === 'shape') && (
        <Check checked={panel.showLabel === true} label="Give it a panel letter" onChange={(showLabel) => onPanel({ showLabel: showLabel || undefined }, 'Changed panel letter')} />
      )}
      {cell && onSpan && (
        <>
          <div className="sc-popover-sep" />
          <Row label="Spans columns">
            <NumberInput value={cell.colSpan} min={1} max={layout.template!.cols.length} step={1} ariaLabel="Columns spanned" onCommit={(v) => v && onSpan(v, cell.rowSpan)} />
          </Row>
          <Row label="Spans rows">
            <NumberInput value={cell.rowSpan} min={1} max={layout.template!.rows.length} step={1} ariaLabel="Rows spanned" onCommit={(v) => v && onSpan(cell.colSpan, v)} />
          </Row>
        </>
      )}
      {source && content?.kind !== 'text' && content?.kind !== 'shape' && (
        <>
          <div className="sc-popover-sep" />
          <PanelSourceSection {...source} layoutId={layout.id} panelId={panel.id} />
        </>
      )}
    </div>
  );
}
