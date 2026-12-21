/**
 * A frame strip's settings on the picture's card: the display range shared by every frame,
 * colours, arrangement, gap, time stamps and the colour bar. The raw frames are kept as
 * recorded; the frames drawn are re-made whenever the range or colours change.
 */
import { useRef } from 'react';
import {
  FRAME_STRIP_LUTS,
  FRAME_TIME_UNITS,
  describeFrameList,
  describeFrameStrip,
  frameStripGrid,
  type ImageFrameStrip,
  type ImagePanelContent,
  type WorkspaceAsset,
} from '@sigcurve/stat-core';
import { autoStackRange } from '@sigcurve/stat-data';
import { useStudio } from '../../store/workspaceStore';
import { withPictureContent } from '../../store/figurePicture';
import { applyRenderedAssets, channelPixels } from '../../store/fluorescence';
import { openFrameStripDialog, renderFrameStrip } from '../../store/frameStrip';
import { Check, NumberInput, Row, Segmented, TextInput } from './panelFields';

const ARRANGE: Array<{ id: NonNullable<ImageFrameStrip['layout']>; label: string }> = [
  { id: 'row', label: 'Row' },
  { id: 'column', label: 'Column' },
  { id: 'grid', label: 'Grid' },
];

/** Commit new strip settings, re-making the frames as drawn when the range or colours changed. */
function useStripCommit(layoutId: string, panelId: string) {
  const s = useStudio();
  const sRef = useRef(s);
  sRef.current = s;
  return (next: ImagePanelContent, summary: string, rerender: boolean) => {
    const cur = sRef.current;
    let content = next;
    let add: WorkspaceAsset[] = [];
    let drop: string[] = [];
    if (rerender) {
      try {
        const r = renderFrameStrip(cur.workspace.assets ?? [], next);
        content = r.content;
        add = r.add;
        drop = r.drop;
      } catch (e) {
        cur.notify(`Could not update the frames: ${e instanceof Error ? e.message : String(e)}`);
        return;
      }
    }
    cur.commitWorkspace(
      (prev) => {
        const placed = prev.layouts.map((l) =>
          l.id === layoutId ? { ...l, panels: l.panels.map((p) => (p.id === panelId ? { ...p, content } : p)) } : l,
        );
        const assets = rerender ? applyRenderedAssets(prev, placed, add, drop) : prev.assets;
        return { ...prev, assets, layouts: prev.layouts.map((l) => (l.id === layoutId ? withPictureContent(l, panelId, content, { assets }) : l)) };
      },
      { action: 'edit_layout', targetId: layoutId, summary },
    );
  };
}

export function FrameStripFields({ layoutId, panelId, content }: { layoutId: string; panelId: string; content: ImagePanelContent }) {
  const s = useStudio();
  const commit = useStripCommit(layoutId, panelId);
  const strip = content.frameStrip;
  if (!strip) return null;
  const set = (patch: Partial<ImageFrameStrip>, summary: string, rerender = false) =>
    commit({ ...content, frameStrip: { ...strip, ...patch } }, summary, rerender);
  const grid = frameStripGrid(strip);
  const auto = () => {
    const frames = strip.frames.map((f) => channelPixels(s.workspace.assets?.find((a) => a.id === f.assetId))?.data);
    if (frames.some((f) => !f)) {
      s.notify('The raw frames are not loaded');
      return;
    }
    const r = autoStackRange(frames as NonNullable<(typeof frames)[number]>[]);
    set({ min: r.min, max: Math.max(r.max, r.min + 1) }, 'Set frame display range automatically', true);
  };
  const times = strip.timeStamps !== false;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }} data-testid="frame-strip-fields">
      <div className="sc-field-label">Frame strip</div>
      <div className="sc-section-muted" style={{ fontSize: 11 }}>
        Frames {describeFrameList(strip.frames.map((f) => f.index))}
        {strip.stackFrames ? ` of ${strip.stackFrames}` : ''}
        {strip.bitDepth ? ` · ${strip.bitDepth}-bit` : ''}
        {strip.source ? ` · ${strip.source}` : ''}
      </div>
      <Row label="Display range">
        <div className="sc-row" style={{ gap: 4 }}>
          <NumberInput value={strip.min} ariaLabel="Display minimum (raw value)" testId="frame-strip-min" onCommit={(v) => v !== undefined && v < strip.max && set({ min: v }, 'Changed frame display range', true)} />
          <NumberInput value={strip.max} ariaLabel="Display maximum (raw value)" testId="frame-strip-max" onCommit={(v) => v !== undefined && v > strip.min && set({ max: v }, 'Changed frame display range', true)} />
          <button type="button" className="sc-btn sc-btn-ghost sc-btn-sm" data-testid="frame-strip-auto" title="Let 0.35 % of the pixels of all frames saturate (as ImageJ's Auto)" onClick={auto}>
            Auto
          </button>
        </div>
      </Row>
      <div className="sc-section-muted" style={{ fontSize: 10.5 }}>
        One linear range for every frame, so brightness can be compared between them.
      </div>
      <Row label="Colours">
        <select
          className="sc-select"
          aria-label="Frame colours"
          data-testid="frame-strip-lut"
          value={strip.lut ?? 'grey'}
          onChange={(e) => set({ lut: e.target.value as ImageFrameStrip['lut'] }, 'Changed frame colours', true)}
        >
          {FRAME_STRIP_LUTS.map((l) => (
            <option key={l.id} value={l.id}>
              {l.label}
            </option>
          ))}
        </select>
      </Row>
      <Row label="Arrange">
        <Segmented label="Frame arrangement" value={strip.layout ?? 'row'} options={ARRANGE} onChange={(layout) => set({ layout }, 'Changed frame arrangement')} />
      </Row>
      {(strip.layout ?? 'row') === 'grid' && (
        <Row label="Columns">
          <NumberInput value={grid.cols} min={1} max={strip.frames.length} step={1} ariaLabel="Columns" testId="frame-strip-columns" onCommit={(v) => v && set({ columns: Math.round(v) }, 'Changed frame columns')} />
        </Row>
      )}
      <Row label="Gap (mm)">
        <NumberInput value={grid.gapMm} min={0} max={20} step={0.25} ariaLabel="Gap between frames in mm" testId="frame-strip-gap" onCommit={(v) => set({ gapMm: v ?? undefined }, 'Changed gap between frames')} />
      </Row>
      <Check checked={times} label="Time on each frame" testId="frame-strip-times" onChange={(on) => set({ timeStamps: on }, on ? 'Added frame times' : 'Removed frame times')} />
      {times && (
        <>
          <Row label="Frame interval">
            {/* Number and unit share the value column (no wider than the other fields). */}
            <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) auto', gap: 4, alignItems: 'center' }}>
              <NumberInput
                value={strip.frameInterval}
                min={0}
                placeholder="e.g. 0.5"
                ariaLabel="Time between frames"
                testId="frame-strip-interval"
                onCommit={(v) => set({ frameInterval: v && v > 0 ? v : undefined }, 'Set frame interval')}
              />
              <select
                className="sc-select"
                aria-label="Time unit"
                data-testid="frame-strip-unit"
                value={strip.timeUnit ?? 's'}
                onChange={(e) => set({ timeUnit: e.target.value as ImageFrameStrip['timeUnit'] }, 'Changed time unit')}
              >
                {FRAME_TIME_UNITS.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.label}
                  </option>
                ))}
              </select>
            </div>
          </Row>
          <Row label="Time 0 at frame">
            <NumberInput value={strip.zeroFrame ?? 1} step={1} ariaLabel="Frame shown as time 0" testId="frame-strip-zero" onCommit={(v) => set({ zeroFrame: v === undefined || Math.round(v) === 1 ? undefined : Math.round(v) }, 'Changed time 0')} />
          </Row>
          {!(strip.frameInterval && strip.frameInterval > 0) && (
            <div className="sc-section-muted" style={{ fontSize: 11 }}>
              Enter the time between frames to write the times.
            </div>
          )}
        </>
      )}
      <Check checked={strip.colorBar === true} label="Colour bar for the range" testId="frame-strip-colorbar" onChange={(on) => set({ colorBar: on || undefined }, on ? 'Added colour bar' : 'Removed colour bar')} />
      {strip.colorBar && (
        <Row label="Bar title">
          <TextInput value={strip.colorBarLabel ?? ''} placeholder="e.g. F (a.u.)" ariaLabel="Colour bar title" testId="frame-strip-colorbar-label" onCommit={(v) => set({ colorBarLabel: v.trim() || undefined }, 'Changed colour bar title')} />
        </Row>
      )}
      <div className="sc-section-muted" style={{ fontSize: 10.5 }} data-testid="frame-strip-description" title="How the frames were shown, for the legend or Methods">
        {describeFrameStrip(strip)} The scale bar is drawn on the last frame.
      </div>
    </div>
  );
}

/** For a picture taken from a multi-page TIFF: make a frame strip from the stack instead. */
export function FrameStripFromStackButton({ asset, layoutId }: { asset: WorkspaceAsset | undefined; layoutId: string }) {
  if (!asset || asset.sourceMimeType !== 'image/tiff' || !/First of \d+ pages/.test(asset.note ?? '')) return null;
  return (
    <button
      type="button"
      className="sc-btn sc-btn-ghost sc-btn-sm"
      data-testid="card-frame-strip-from-stack"
      title="This picture is the first page of a stack. Choose frames of the stack to show side by side."
      onClick={() => openFrameStripDialog(layoutId)}
    >
      Frame strip from this stack…
    </button>
  );
}
