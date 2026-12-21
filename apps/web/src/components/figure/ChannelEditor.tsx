/**
 * Fluorescence channels of a picture: colour, name, visibility and display range of each channel
 * (with its histogram, ImageJ-style Auto), merged or side-by-side view, colour sets, a colour-blind
 * check, and saving the raw channels for ImageJ / Fiji.
 *
 * Display ranges are linear (no gamma), and the Methods line says exactly how each was shown.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  CHANNEL_COLOUR_SETS,
  CHANNEL_COLOURS,
  applyChannelColourSet,
  describeChannelDisplay,
  guessChannelColours,
  respaceChannelViewChange,
  type ChannelColourSet,
  type ImageChannel,
  type ImageChannelView,
  type ImagePanelContent,
  type WorkspaceAsset,
  maxOfAll,
  pushAll,
} from '@sigcurve/stat-core';
import { channelStats, type GreyImage } from '@sigcurve/stat-data';
import { useStudio } from '../../store/workspaceStore';
import { withPictureContent } from '../../store/figurePicture';
import {
  applyRenderedAssets,
  channelPixels,
  channelsFromStack,
  channelsToImageJTiff,
  readChannelFile,
  renderChannelPicture,
} from '../../store/fluorescence';
import { triggerFileDownload } from '../../store/importers';
import { LineColourPicker } from '../inspector/ReferenceLineControls';
import { Check, NumberInput, Row, Segmented, TextInput } from './panelFields';

const COLOUR_CHOICES = [...CHANNEL_COLOURS.map((c) => ({ value: c.color, label: c.name })), { value: 'custom', label: 'Other…' }];

/** Commit new channel settings: re-make the merge (and tiles), then store them with the content. */
function useChannelCommit(layoutId: string, panelId: string) {
  const s = useStudio();
  const sRef = useRef(s);
  sRef.current = s;
  const gesture = useRef<{ key: string; at: number } | null>(null);
  return (next: ImagePanelContent, summary: string, opts: { draft?: boolean; key?: string; extraAssets?: WorkspaceAsset[]; viewChange?: boolean } = {}) => {
    const cur = sRef.current;
    const extra = opts.extraAssets ?? [];
    let r: ReturnType<typeof renderChannelPicture>;
    try {
      r = renderChannelPicture([...(cur.workspace.assets ?? []), ...extra], next, { draft: opts.draft });
    } catch (e) {
      cur.notify(`Could not update the picture: ${e instanceof Error ? e.message : String(e)}`);
      return;
    }
    // A drag is one undo step.
    const now = Date.now();
    const g = gesture.current;
    const fresh = !opts.key || !g || g.key !== opts.key || now - g.at > 1500;
    gesture.current = opts.key && opts.draft ? { key: opts.key, at: now } : null;
    cur.commitWorkspace(
      (prev) => {
        const placed = prev.layouts.map((l) =>
          l.id === layoutId ? { ...l, panels: l.panels.map((p) => (p.id === panelId ? { ...p, content: r.content } : p)) } : l,
        );
        const assets = applyRenderedAssets(prev, placed, [...extra, ...r.add], r.drop);
        const before = prev.layouts.find((l) => l.id === layoutId)?.panels.find((p) => p.id === panelId)?.content;
        return {
          ...prev,
          assets,
          layouts: prev.layouts.map((l, i) =>
            l.id !== layoutId
              ? l
              : opts.viewChange && before?.kind === 'image'
                ? respaceChannelViewChange(placed[i], panelId, before, { assets })
                : withPictureContent(l, panelId, r.content, { assets }),
          ),
        };
      },
      fresh ? { action: 'edit_layout', targetId: layoutId, summary } : undefined,
      undefined,
      opts.key ? { coalesceKey: opts.key } : undefined,
    );
  };
}

/** Histogram with the display range drawn over it; drag the min / max lines. */
function RangeHistogram({
  pixels,
  channel,
  min,
  max,
  onDrag,
  testId,
}: {
  pixels: GreyImage;
  channel: ImageChannel;
  min: number;
  max: number;
  onDrag: (min: number, max: number, final: boolean) => void;
  testId: string;
}) {
  const stats = useMemo(() => channelStats(pixels.data), [pixels]);
  const ref = useRef<HTMLCanvasElement | null>(null);
  const lo = Math.min(stats.dataMin, min);
  const hi = Math.max(stats.dataMax, max, lo + 1);
  const W = 240;
  const H = 40;
  const xOf = (v: number) => ((v - lo) / (hi - lo)) * W;
  useEffect(() => {
    const c = ref.current;
    const g = c?.getContext('2d');
    if (!c || !g) return;
    g.clearRect(0, 0, W, H);
    const top = Math.log1p(maxOfAll(stats.bins));
    const ink = channel.color.toUpperCase() === '#FFFFFF' ? '#8A8A93' : channel.color;
    g.fillStyle = ink;
    g.globalAlpha = 0.55;
    const span = stats.dataMax - stats.dataMin + 1;
    for (let b = 0; b < 256; b++) {
      if (!stats.bins[b]) continue;
      const v0 = stats.dataMin + (b * span) / 256;
      const v1 = stats.dataMin + ((b + 1) * span) / 256;
      const x0 = xOf(v0);
      const h = (Math.log1p(stats.bins[b]) / top) * (H - 2);
      g.fillRect(x0, H - h, Math.max(1, xOf(v1) - x0), h);
    }
    g.globalAlpha = 1;
    g.strokeStyle = '#3A3A42';
    g.lineWidth = 1;
    g.beginPath();
    g.moveTo(0, H - 0.5);
    g.lineTo(xOf(min), H - 0.5);
    g.lineTo(xOf(max), 0.5);
    g.lineTo(W, 0.5);
    g.stroke();
    g.strokeStyle = '#6E56CF';
    g.lineWidth = 1.5;
    for (const v of [min, max]) {
      g.beginPath();
      g.moveTo(xOf(v), 0);
      g.lineTo(xOf(v), H);
      g.stroke();
    }
  });
  const drag = useRef<{ which: 'min' | 'max'; rect: DOMRect } | null>(null);
  const valueAt = (clientX: number, rect: DOMRect) => {
    const t = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    const v = lo + t * (hi - lo);
    return pixels.bitDepth === 16 || Number.isInteger(lo) ? Math.round(v) : v;
  };
  return (
    <canvas
      ref={ref}
      width={W}
      height={H}
      data-testid={testId}
      title="Drag the lines to set the display range"
      style={{ width: '100%', height: H, display: 'block', cursor: 'ew-resize', background: 'var(--panel-sunk, #f4f4f6)', borderRadius: 3 }}
      onPointerDown={(e) => {
        const rect = e.currentTarget.getBoundingClientRect();
        const v = valueAt(e.clientX, rect);
        const which = Math.abs(v - min) <= Math.abs(v - max) ? 'min' : 'max';
        drag.current = { which, rect };
        e.currentTarget.setPointerCapture(e.pointerId);
      }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (!d) return;
        const v = valueAt(e.clientX, d.rect);
        if (d.which === 'min') onDrag(Math.min(v, max - 1), max, false);
        else onDrag(min, Math.max(v, min + 1), false);
      }}
      onPointerUp={(e) => {
        const d = drag.current;
        drag.current = null;
        if (!d) return;
        const v = valueAt(e.clientX, d.rect);
        if (d.which === 'min') onDrag(Math.min(v, max - 1), max, true);
        else onDrag(min, Math.max(v, min + 1), true);
      }}
    />
  );
}

function ChannelRow({
  content,
  channel,
  index,
  assets,
  compact,
  commit,
  panelId,
}: {
  content: ImagePanelContent;
  channel: ImageChannel;
  index: number;
  assets: readonly WorkspaceAsset[];
  compact: boolean;
  commit: ReturnType<typeof useChannelCommit>;
  panelId: string;
}) {
  const chans = content.channels ?? [];
  const pixels = useMemo(() => {
    try {
      return channelPixels(assets.find((a) => a.id === channel.assetId));
    } catch {
      return null;
    }
  }, [assets, channel.assetId]);
  const [draft, setDraft] = useState<{ min: number; max: number } | null>(null);
  useEffect(() => setDraft(null), [channel.min, channel.max]);
  const timer = useRef<number | null>(null);
  const pending = useRef<{ min: number; max: number } | null>(null);
  const set = (patch: Partial<ImageChannel>, summary: string, opts?: { draft?: boolean; key?: string }) =>
    commit({ ...content, channels: chans.map((c) => (c.id === channel.id ? { ...c, ...patch } : c)) }, summary, opts);
  const key = `channel-range:${panelId}:${channel.id}`;
  const onRange = (min: number, max: number, final: boolean) => {
    setDraft(final ? null : { min, max });
    pending.current = { min, max };
    if (final) {
      if (timer.current) window.clearTimeout(timer.current);
      timer.current = null;
      set({ min, max }, `Changed ${channel.name} display range`, { key });
      return;
    }
    // Live update, at most every 150 ms while dragging.
    if (timer.current) return;
    timer.current = window.setTimeout(() => {
      timer.current = null;
      const p = pending.current;
      if (p) set(p, `Changed ${channel.name} display range`, { draft: true, key });
    }, 150);
  };
  const shown = draft ?? { min: channel.min, max: channel.max };
  const move = (dir: -1 | 1) => {
    const j = index + dir;
    if (j < 0 || j >= chans.length) return;
    const next = [...chans];
    [next[index], next[j]] = [next[j], next[index]];
    commit({ ...content, channels: next }, `Moved channel ${channel.name}`);
  };
  const tid = `channel-${index + 1}`;
  return (
    <div data-testid={tid} style={{ display: 'flex', flexDirection: 'column', gap: 4, padding: '6px 0', borderTop: index ? '1px solid var(--edge)' : undefined }}>
      <div className="sc-row" style={{ gap: 4, alignItems: 'center' }}>
        <input
          type="checkbox"
          checked={channel.visible !== false}
          aria-label={`Show ${channel.name}`}
          data-testid={`${tid}-visible`}
          onChange={(e) => set({ visible: e.target.checked ? undefined : false }, `${e.target.checked ? 'Showed' : 'Hid'} channel ${channel.name}`)}
        />
        <div style={{ flex: 1, minWidth: 0 }}>
          <TextInput value={channel.name} ariaLabel="Channel name" testId={`${tid}-name`} onCommit={(name) => set({ name }, 'Renamed channel')} />
        </div>
        <LineColourPicker
          color={channel.color}
          choices={COLOUR_CHOICES}
          testId={`${tid}-color`}
          width={88}
          onChange={(c) => c && set({ color: c.toUpperCase() }, `Changed ${channel.name} colour`)}
        />
        {!compact && (
          <>
            <button type="button" className="sc-btn sc-btn-ghost sc-btn-sm" title="Move up" aria-label="Move channel up" disabled={index === 0} onClick={() => move(-1)} style={{ padding: '0 2px', minWidth: 0 }}>
              ‹
            </button>
            <button
              type="button"
              className="sc-btn sc-btn-ghost sc-btn-sm"
              title="Move down"
              aria-label="Move channel down"
              disabled={index === chans.length - 1}
              onClick={() => move(1)}
              style={{ padding: '0 2px', minWidth: 0 }}
            >
              ›
            </button>
            <button
              type="button"
              className="sc-btn sc-btn-ghost sc-btn-sm"
              title="Remove this channel"
              aria-label="Remove channel"
              data-testid={`${tid}-remove`}
              disabled={chans.length < 2}
              onClick={() => commit({ ...content, channels: chans.filter((c) => c.id !== channel.id) }, `Removed channel ${channel.name}`)}
              style={{ padding: '0 2px', minWidth: 0 }}
            >
              ×
            </button>
          </>
        )}
      </div>
      {!compact && pixels && (
        <>
          <RangeHistogram pixels={pixels} channel={channel} min={shown.min} max={shown.max} onDrag={onRange} testId={`${tid}-histogram`} />
          <div className="sc-row" style={{ gap: 4, alignItems: 'center', fontSize: 11 }}>
            <span style={{ color: 'var(--mute)' }}>Min</span>
            <div style={{ width: 64 }}>
              <NumberInput value={shown.min} ariaLabel={`${channel.name} display minimum`} testId={`${tid}-min`} onCommit={(v) => v !== undefined && v < channel.max && set({ min: v }, `Changed ${channel.name} display range`)} />
            </div>
            <span style={{ color: 'var(--mute)' }}>Max</span>
            <div style={{ width: 64 }}>
              <NumberInput value={shown.max} ariaLabel={`${channel.name} display maximum`} testId={`${tid}-max`} onCommit={(v) => v !== undefined && v > channel.min && set({ max: v }, `Changed ${channel.name} display range`)} />
            </div>
            <span style={{ flex: 1 }} />
            <button
              type="button"
              className="sc-btn sc-btn-ghost sc-btn-sm"
              data-testid={`${tid}-auto`}
              title="Like ImageJ's Auto: 0.35 % of pixels saturated"
              onClick={async () => {
                const { autoChannelRange } = await import('@sigcurve/stat-data');
                const r = autoChannelRange(pixels.data);
                set(r, `Auto display range for ${channel.name}`);
              }}
            >
              Auto
            </button>
            <button
              type="button"
              className="sc-btn sc-btn-ghost sc-btn-sm"
              data-testid={`${tid}-full`}
              title="Darkest to brightest pixel"
              onClick={() => {
                const st = channelStats(pixels.data);
                set({ min: st.dataMin, max: Math.max(st.dataMax, st.dataMin + 1) }, `Full display range for ${channel.name}`);
              }}
            >
              Full
            </button>
          </div>
        </>
      )}
    </div>
  );
}

export interface ChannelEditorProps {
  layoutId: string;
  panelId: string;
  content: ImagePanelContent;
  /** Figure card: view and per-channel colour / visibility only. */
  compact?: boolean;
}

export function ChannelEditor({ layoutId, panelId, content, compact = false }: ChannelEditorProps) {
  const s = useStudio();
  const assets = s.workspace.assets ?? [];
  const commit = useChannelCommit(layoutId, panelId);
  const chans = content.channels ?? [];
  const view = content.channelView ?? {};
  const setView = (patch: Partial<ImageChannelView>, summary: string) => commit({ ...content, channelView: { ...view, ...patch } }, summary, { viewChange: true });
  const fileRef = useRef<HTMLInputElement | null>(null);
  const first = assets.find((a) => a.id === chans[0]?.assetId);
  const merged = assets.find((a) => a.id === content.assetId);
  const bitDepth = first?.note?.startsWith('16-bit') ? 16 : 8;
  const methods = describeChannelDisplay(content);
  const split = view.mode === 'split';
  return (
    <div data-testid="channel-editor" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      <div className="sc-spread">
        <span className="sc-field-label">Fluorescence channels</span>
        <span className="sc-section-muted" style={{ fontSize: 10.5 }} title={merged?.note}>
          {chans.length} · {bitDepth}-bit{merged?.widthPx ? ` · ${merged.widthPx}×${merged.heightPx} px` : ''}
        </span>
      </div>
      <Segmented
        label="Channel view"
        value={split ? 'split' : 'merge'}
        options={[
          { id: 'merge', label: 'Merge', title: 'Channels added together in their colours' },
          { id: 'split', label: 'Split', title: 'Each channel in its own tile, next to the merge' },
        ]}
        onChange={(mode) => setView({ mode }, mode === 'split' ? 'Showed channels side by side' : 'Showed channels merged')}
      />
      {split && (
        <>
          <Row label="Arrange">
            <select className="sc-select" aria-label="Tile arrangement" data-testid="channel-layout" value={view.layout ?? 'row'} onChange={(e) => setView({ layout: e.target.value as ImageChannelView['layout'] }, 'Arranged channel tiles')}>
              <option value="row">In a row</option>
              <option value="column">In a column</option>
              <option value="grid">Grid</option>
            </select>
          </Row>
          <Row label="Single channels">
            <select className="sc-select" aria-label="Single channel colour" data-testid="channel-single" value={view.single ?? 'grey'} onChange={(e) => setView({ single: e.target.value as ImageChannelView['single'] }, 'Changed single-channel display')}>
              <option value="grey">Grey</option>
              <option value="colour">In colour</option>
              <option value="inverted">Inverted (dark on white)</option>
            </select>
          </Row>
          <Row label="Names">
            <select className="sc-select" aria-label="Channel names" data-testid="channel-labels" value={view.labels ?? 'inside'} onChange={(e) => setView({ labels: e.target.value as ImageChannelView['labels'] }, 'Moved channel names')}>
              <option value="inside">Inside, in colour</option>
              <option value="above">Above</option>
              <option value="none">None</option>
            </select>
          </Row>
          {!compact && (
            <>
              <Row label="Marks on">
                <select className="sc-select" aria-label="Marks on tiles" value={view.marksOn ?? 'all'} onChange={(e) => setView({ marksOn: e.target.value as ImageChannelView['marksOn'] }, 'Changed where marks are drawn')}>
                  <option value="all">Every tile</option>
                  <option value="merge">Merge only</option>
                </select>
              </Row>
              <Row label="Gap (mm)">
                <NumberInput value={view.gapMm ?? 1} min={0} max={20} ariaLabel="Gap between tiles in mm" onCommit={(v) => setView({ gapMm: v ?? 1 }, 'Changed tile gap')} />
              </Row>
            </>
          )}
          <Check checked={view.showMerge !== false} label="Merge tile" testId="channel-show-merge" onChange={(v) => setView({ showMerge: v }, v ? 'Added merge tile' : 'Removed merge tile')} />
        </>
      )}
      <div>
        {chans.map((c, i) => (
          <ChannelRow key={c.id} content={content} channel={c} index={i} assets={assets} compact={compact} commit={commit} panelId={panelId} />
        ))}
      </div>
      <Row label="Colours">
        <select
          className="sc-select"
          aria-label="Colour set"
          data-testid="channel-colour-set"
          value=""
          onChange={(e) => {
            const set = e.target.value as ChannelColourSet;
            if (!set) return;
            commit({ ...content, channels: applyChannelColourSet(chans, set) }, 'Recoloured channels');
          }}
        >
          <option value="">Recolour all…</option>
          {CHANNEL_COLOUR_SETS.map((c) => (
            <option key={c.id} value={c.id}>
              {c.label}
            </option>
          ))}
        </select>
      </Row>
      {!compact && (
        <>
          <div className="sc-row" style={{ gap: 4, flexWrap: 'wrap' }}>
            <input
              ref={fileRef}
              type="file"
              accept=".tif,.tiff,.png,.jpg,.jpeg"
              multiple
              hidden
              data-testid="channel-add-input"
              onChange={async (e) => {
                const files = Array.from(e.target.files ?? []);
                e.target.value = '';
                try {
                  const pix = channelPixels(first);
                  const added: ImageChannel[] = [];
                  const newAssets: WorkspaceAsset[] = [];
                  for (const file of files) {
                    const stack = readChannelFile(new Uint8Array(await file.arrayBuffer()), file.name, { pagesAsChannels: true });
                    if (pix && (stack.width !== pix.width || stack.height !== pix.height)) {
                      throw new Error(`"${file.name}" is ${stack.width}×${stack.height} px; this picture is ${pix.width}×${pix.height} px`);
                    }
                    const made = channelsFromStack(stack, file.name.replace(/\.[^.]+$/, ''));
                    pushAll(added, made.channels);
                    pushAll(newAssets, made.assets);
                  }
                  if (!added.length) return;
                  // A lone grey channel gets company: grey channels take the colours their names suggest.
                  const all = [...chans, ...added];
                  const guessed = guessChannelColours(all.map((c) => c.name));
                  const coloured = all.map((c, i) => (c.color.toUpperCase() === '#FFFFFF' ? { ...c, color: guessed[i] } : c));
                  commit({ ...content, channels: coloured }, `Added ${added.length} channel${added.length > 1 ? 's' : ''}`, { extraAssets: newAssets });
                } catch (err) {
                  s.notify(`Could not add the channel: ${err instanceof Error ? err.message : String(err)}`);
                }
              }}
            />
            <button type="button" className="sc-btn sc-btn-sm" data-testid="channel-add" title="Add a channel from a TIFF, PNG or JPEG of the same size" onClick={() => fileRef.current?.click()}>
              + Channel…
            </button>
            <button
              type="button"
              className="sc-btn sc-btn-sm"
              data-testid="channel-save-imagej"
              title="The raw channels as an ImageJ composite TIFF, with these colours, display ranges, names and the pixel size"
              onClick={() => {
                try {
                  const bytes = channelsToImageJTiff(assets, content);
                  const base = (assets.find((a) => a.id === content.assetId)?.name ?? 'channels').replace(/ \(merge\)$/, '').replace(/[^\w.-]+/g, '_');
                  triggerFileDownload(`${base}.tif`, bytes, 'image/tiff');
                } catch (err) {
                  s.notify(`Could not save: ${err instanceof Error ? err.message : String(err)}`);
                }
              }}
            >
              Save for ImageJ / Fiji…
            </button>
          </div>
        </>
      )}
      {methods && (
        <div className="sc-section-muted" data-testid="channel-methods" style={{ fontSize: 10.5 }} title="For the figure legend or Methods">
          {methods}
        </div>
      )}
    </div>
  );
}

/** "Use as fluorescence channels" for an ordinary picture: red, green and blue (or one grey channel). */
export function ConvertToChannelsButton({ layoutId, panelId, content }: { layoutId: string; panelId: string; content: ImagePanelContent }) {
  const convert = useConvertToChannels(layoutId, panelId);
  return (
    <button
      type="button"
      className="sc-btn sc-btn-ghost sc-btn-sm"
      data-testid="picture-to-channels"
      title="Fluorescence picture saved as RGB: split it into red, green and blue channels to recolour them, set each range and show them side by side"
      onClick={() => void convert(content)}
      style={{ alignSelf: 'flex-start' }}
    >
      Use as fluorescence channels
    </button>
  );
}

function useConvertToChannels(layoutId: string, panelId: string) {
  const s = useStudio();
  return async (content: ImagePanelContent) => {
    const { pictureToChannels } = await import('../../store/fluorescence');
    try {
      const r = pictureToChannels(s.workspace.assets ?? [], content);
      s.commitWorkspace(
        (prev) => {
          const placed = prev.layouts.map((l) =>
            l.id === layoutId ? { ...l, panels: l.panels.map((p) => (p.id === panelId ? { ...p, content: r.content } : p)) } : l,
          );
          const assets = applyRenderedAssets(prev, placed, r.add, r.drop);
          return { ...prev, assets, layouts: prev.layouts.map((l) => (l.id === layoutId ? withPictureContent(l, panelId, r.content, { assets }) : l)) };
        },
        { action: 'edit_layout', targetId: layoutId, summary: 'Split picture into fluorescence channels' },
      );
    } catch (err) {
      s.notify(`Could not split the picture: ${err instanceof Error ? err.message : String(err)}`);
    }
  };
}
