/**
 * Splicing blots: pictures set side by side at one pixel scale (none is resized to match the
 * others), with a thin line at each cut. Each piece keeps its own crop and linear levels.
 */
import { useRef, useState, type CSSProperties } from 'react';
import {
  DEFAULT_SPLICE_LINE_COLOR,
  DEFAULT_SPLICE_LINE_WIDTH_PT,
  isSplicedPicture,
  pictureLevelsLinear,
  picturePieces,
  setPicturePieces,
  splicePicture,
  workspaceAssetSize,
  type ImagePanelContent,
  type ImagePiece,
  type LayoutSpec,
  type PictureLevels,
  type WorkspaceAsset,
} from '@sigcurve/stat-core';
import { useStudio } from '../../store/workspaceStore';
import { importFigureFile } from '../../store/figureAssets';
import { withPictureContent } from '../../store/figurePicture';
import { NumberInput } from './panelFields';
import { PictureLevelsEditor } from './PictureLevelsEditor';

export const SPLICE_ACCEPT = '.png,.jpg,.jpeg,.tif,.tiff';

/** Add picture files to the right of a picture panel's picture, as one undo step. */
export function useSplicePicture(layoutId: string, panelId: string): (files: File[]) => Promise<void> {
  const s = useStudio();
  return async (files: File[]) => {
    const added: Array<{ assets: WorkspaceAsset[]; assetId: string; name: string }> = [];
    for (const file of files) {
      try {
        const imported = await importFigureFile(file);
        if (imported.kind !== 'image' || imported.content.kind !== 'image') {
          s.notify(`"${file.name}" is a diagram: only pictures (PNG, JPEG, TIFF) can be spliced`);
          continue;
        }
        added.push({ assets: imported.assets, assetId: imported.content.assetId, name: file.name });
      } catch (err) {
        s.notify(`Could not add "${file.name}": ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    if (!added.length) return;
    s.commitWorkspace(
      (prev) => {
        const assets = [...(prev.assets ?? []), ...added.flatMap((a) => a.assets)];
        const ws = { assets };
        const sizeOf = workspaceAssetSize(ws);
        return {
          ...prev,
          assets,
          layouts: prev.layouts.map((l) => {
            if (l.id !== layoutId) return l;
            const panel = l.panels.find((p) => p.id === panelId);
            if (!panel || panel.content?.kind !== 'image') return l;
            let c: ImagePanelContent = panel.content;
            for (const a of added) c = splicePicture(c, a.assetId, sizeOf);
            return withPictureContent(l, panelId, c, ws);
          }),
        };
      },
      {
        action: 'edit_layout',
        targetId: layoutId,
        summary: added.length === 1 ? `Spliced in "${added[0].name}"` : `Spliced in ${added.length} pictures`,
      },
    );
    s.notify(added.length === 1 ? `Spliced in "${added[0].name}" at the same scale` : `Spliced in ${added.length} pictures at the same scale`);
  };
}

/** A button that asks for picture files and splices them in. */
export function SpliceButton({
  layout,
  panelId,
  label = 'Splice in a picture…',
  className = 'sc-btn sc-btn-sm',
  testId = 'picture-splice-add',
  style,
}: {
  layout: LayoutSpec;
  panelId: string;
  label?: string;
  className?: string;
  testId?: string;
  style?: CSSProperties;
}) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const splice = useSplicePicture(layout.id, panelId);
  return (
    <>
      <button
        type="button"
        className={className}
        data-testid={testId}
        title="Add another blot or gel to the right, at the same pixel scale, with a thin line at the cut"
        onClick={() => inputRef.current?.click()}
        style={style}
      >
        {label}
      </button>
      <input
        ref={inputRef}
        type="file"
        accept={SPLICE_ACCEPT}
        multiple
        hidden
        data-testid={`${testId}-input`}
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []);
          e.target.value = '';
          if (files.length) void splice(files);
        }}
      />
    </>
  );
}

const LINE_COLORS: Array<{ value: string; label: string }> = [
  { value: DEFAULT_SPLICE_LINE_COLOR, label: 'Grey' },
  { value: '#000000', label: 'Black' },
  { value: '#FFFFFF', label: 'White' },
];

export interface PictureSpliceEditorProps {
  layout: LayoutSpec;
  panelId: string;
  content: ImagePanelContent;
  assets: readonly WorkspaceAsset[];
  onContent: (content: ImagePanelContent, summary: string) => void;
  /** Slider changes: `final` false while dragging. */
  onLevels: (content: ImagePanelContent, final: boolean, key: string) => void;
  /** Crop the pieces on the picture page. */
  onCrop?: () => void;
}

/** Pieces of a spliced picture (order, crop, levels, remove) and the cut lines. */
export function PictureSpliceEditor({ layout, panelId, content, assets, onContent, onLevels, onCrop }: PictureSpliceEditorProps) {
  const [open, setOpen] = useState<string | null>(null);
  const sizeOf = workspaceAssetSize({ assets: [...assets] });
  const spliced = isSplicedPicture(content);
  const pieces = picturePieces(content);
  const setPieces = (next: ImagePiece[], summary: string) => onContent(setPicturePieces(content, next, sizeOf), summary);
  const setPieceLevels = (id: string, levels: PictureLevels | undefined, final: boolean) => {
    const next = pieces.map((p) => {
      if (p.id !== id) return p;
      const { levels: _old, ...rest } = p;
      return levels ? { ...rest, levels } : rest;
    });
    onLevels({ ...content, pieces: next }, final, `levels:${panelId}:${id}`);
  };
  const line = content.spliceLine ?? {};
  return (
    <div data-testid="picture-splice" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      <div className="sc-spread">
        <span className="sc-field-label">Splice</span>
        <SpliceButton layout={layout} panelId={panelId} label={spliced ? '+ Picture…' : 'Splice in a picture…'} className="sc-btn sc-btn-ghost sc-btn-sm" />
      </div>
      {!spliced && (
        <div className="sc-section-muted" style={{ fontSize: 10.5 }}>
          Put another blot or gel beside this one. Every piece keeps its own pixel scale, so none is stretched; a thin line marks each cut.
        </div>
      )}
      {spliced && (
        <>
          {pieces.map((p, i) => {
            const a = assets.find((x) => x.id === p.assetId);
            const cropped = p.crop && (p.crop.left || p.crop.top || p.crop.right || p.crop.bottom);
            const adjusted = Boolean(pictureLevelsLinear(p.levels));
            const move = (to: number) => {
              const next = [...pieces];
              const [it] = next.splice(i, 1);
              next.splice(to, 0, it);
              setPieces(next, 'Reordered spliced pictures');
            };
            return (
              <div key={p.id} data-testid={`picture-piece-${i + 1}`} style={{ border: '1px solid var(--edge)', borderRadius: 6, padding: '4px 6px', display: 'flex', flexDirection: 'column', gap: 4 }}>
                <div className="sc-row" style={{ gap: 4, alignItems: 'center' }}>
                  <button
                    type="button"
                    className="sc-btn sc-btn-ghost sc-btn-sm"
                    aria-expanded={open === p.id}
                    onClick={() => setOpen(open === p.id ? null : p.id)}
                    style={{ flex: 1, minWidth: 0, justifyContent: 'flex-start', gap: 4, padding: '0 4px' }}
                    title={a ? `${a.name} · ${a.widthPx}×${a.heightPx} px` : 'File not found'}
                  >
                    <span aria-hidden="true">{open === p.id ? '▾' : '▸'}</span>
                    <span className="sc-mono" style={{ fontSize: 10.5 }}>{i + 1}</span>
                    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{a?.name ?? 'Missing file'}</span>
                    <span style={{ color: 'var(--mute)', fontSize: 10.5, whiteSpace: 'nowrap' }}>
                      {[cropped ? 'cropped' : '', adjusted ? 'levels' : ''].filter(Boolean).join(' · ')}
                    </span>
                  </button>
                  <button type="button" className="sc-btn sc-btn-ghost sc-btn-sm" aria-label={`Move picture ${i + 1} left`} disabled={i === 0} onClick={() => move(i - 1)}>
                    ‹
                  </button>
                  <button type="button" className="sc-btn sc-btn-ghost sc-btn-sm" aria-label={`Move picture ${i + 1} right`} disabled={i === pieces.length - 1} onClick={() => move(i + 1)}>
                    ›
                  </button>
                  <button
                    type="button"
                    className="sc-btn sc-btn-ghost sc-btn-sm"
                    aria-label={`Remove picture ${i + 1} from the splice`}
                    data-testid={`picture-piece-${i + 1}-remove`}
                    onClick={() => setPieces(pieces.filter((x) => x.id !== p.id), 'Removed picture from splice')}
                  >
                    ✕
                  </button>
                </div>
                {open === p.id && (
                  <PictureLevelsEditor
                    levels={p.levels}
                    asset={a}
                    testId={`picture-piece-${i + 1}-levels`}
                    onChange={(levels, final) => setPieceLevels(p.id, levels, final)}
                  />
                )}
              </div>
            );
          })}
          {onCrop && (
            <button type="button" className="sc-btn sc-btn-ghost sc-btn-sm" data-testid="picture-splice-crop" onClick={onCrop} title="Show every picture whole and drag each frame to choose its lanes">
              Crop the pictures by dragging…
            </button>
          )}
          <div style={{ display: 'grid', gridTemplateColumns: 'auto 1fr auto 64px', alignItems: 'center', gap: 6, fontSize: 11 }}>
            <span style={{ color: 'var(--mute)' }}>Cut line</span>
            <select
              className="sc-select"
              aria-label="Cut line colour"
              data-testid="picture-splice-line-color"
              value={(line.color ?? DEFAULT_SPLICE_LINE_COLOR).toUpperCase()}
              onChange={(e) => onContent({ ...content, spliceLine: { ...line, color: e.target.value } }, 'Changed cut line colour')}
            >
              {LINE_COLORS.map((c) => (
                <option key={c.value} value={c.value.toUpperCase()}>
                  {c.label}
                </option>
              ))}
            </select>
            <span style={{ color: 'var(--mute)' }}>pt</span>
            <NumberInput
              value={line.widthPt ?? DEFAULT_SPLICE_LINE_WIDTH_PT}
              min={0}
              max={4}
              step={0.05}
              ariaLabel="Cut line width in points"
              onCommit={(v) => onContent({ ...content, spliceLine: { ...line, widthPt: Math.max(0, Math.min(4, v ?? DEFAULT_SPLICE_LINE_WIDTH_PT)) } }, 'Changed cut line width')}
            />
          </div>
          <div className="sc-section-muted" style={{ fontSize: 10.5 }}>
            All pieces share one pixel scale and line up at the top. Click a piece for its own brightness and contrast.
          </div>
        </>
      )}
    </div>
  );
}
