/**
 * Frame strips in the app: reading a stack (multi-frame TIFF), keeping the chosen frames
 * losslessly as 8- or 16-bit greyscale PNG assets, and re-making the frames as drawn (8-bit RGB
 * pictures in the strip's colours and display range) whenever the range or colours change.
 *
 * Also the small state of the "Frame strip from a stack" dialog (which figure it adds to).
 */
import { useSyncExternalStore } from 'react';
import {
  DEFAULT_TYPOGRAPHY,
  FRAME_STRIP_MAX_FRAMES,
  frameStripShape,
  type ImageFrameStrip,
  type ImagePanelContent,
  type ImageStripFrame,
  type WorkspaceAsset,
} from '@sigcurve/stat-core';
import {
  autoStackRange,
  bytesToBase64,
  encodeGreyPng,
  encodeRgbPng,
  frameStripRgba,
  readStackFrames,
  readStackInfo,
  sniffImageType,
  type StackInfo,
} from '@sigcurve/stat-data';
import { newAssetId, type ImportedFigureAsset } from './figureAssets';
import { channelPixels } from './fluorescence';

// ---------------------------------------------------------------------------
// Dialog state
// ---------------------------------------------------------------------------

export interface FrameStripDialogState {
  open: boolean;
  /** Figure the strip is added to (null: the current one, or a new one). */
  layoutId: string | null;
  nonce: number;
}

let state: FrameStripDialogState = { open: false, layoutId: null, nonce: 0 };
const listeners = new Set<() => void>();

function emit(next: FrameStripDialogState) {
  state = next;
  for (const l of listeners) l();
}

/** Open "Frame strip from a stack" for a figure. */
export function openFrameStripDialog(layoutId: string | null = null): void {
  emit({ open: true, layoutId, nonce: state.nonce + 1 });
}

export function closeFrameStripDialog(): void {
  emit({ ...state, open: false });
}

export function useFrameStripDialog(): FrameStripDialogState {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => state,
    () => state,
  );
}

// ---------------------------------------------------------------------------
// Reading a stack
// ---------------------------------------------------------------------------

export interface LoadedStack {
  name: string;
  bytes: Uint8Array;
  info: StackInfo;
}

/** Read a stack's layout (frames, channels, interval) without decoding every frame. */
export async function loadStackFile(file: File): Promise<LoadedStack> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (sniffImageType(bytes) !== 'tiff') throw new Error(`"${file.name}" is not a TIFF stack`);
  const info = readStackInfo(bytes);
  if (info.frames < 2) throw new Error(`"${file.name}" has a single frame; add it as a picture instead`);
  return { name: file.name, bytes, info };
}

export interface FrameStripChoice {
  frames: number[];
  /** From 1. */
  channel: number;
  lut: NonNullable<ImageFrameStrip['lut']>;
  layout: NonNullable<ImageFrameStrip['layout']>;
  columns?: number;
  gapMm: number;
  frameInterval?: number;
  timeUnit: NonNullable<ImageFrameStrip['timeUnit']>;
  timeStamps: boolean;
  zeroFrame?: number;
  colorBar: boolean;
  colorBarLabel?: string;
}

function niceScaleBarUm(widthUm: number): number {
  const target = widthUm / 5;
  const steps = [1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000, 2000, 5000];
  let best = steps[0];
  for (const s of steps) if (s <= target) best = s;
  return best;
}

const stem = (n: string) => n.replace(/\.[^.]+$/, '');

/** Assets and panel content for a frame strip made from chosen frames of a stack. */
export function buildFrameStripPicture(stack: LoadedStack, choice: FrameStripChoice): ImportedFigureAsset & { content: ImagePanelContent } {
  const { info } = stack;
  if (choice.frames.length === 0) throw new Error('Choose at least one frame');
  if (choice.frames.length > FRAME_STRIP_MAX_FRAMES) throw new Error(`At most ${FRAME_STRIP_MAX_FRAMES} frames`);
  const read = readStackFrames(stack.bytes, info, choice.frames, choice.channel);
  const base = stem(stack.name);
  const assets: WorkspaceAsset[] = [];
  const frames: ImageStripFrame[] = read.frames.map((data, i) => {
    const index = choice.frames[i]!;
    const png = encodeGreyPng({ width: read.width, height: read.height, data, bitDepth: read.bitDepth });
    const asset: WorkspaceAsset = {
      id: newAssetId('frame'),
      name: `${base} – frame ${index}`,
      mimeType: 'image/png',
      widthPx: read.width,
      heightPx: read.height,
      data: bytesToBase64(png),
      byteLength: png.length,
      note: `${read.bitDepth}-bit frame ${index} of ${info.frames} (raw values)`,
    };
    assets.push(asset);
    return { id: `fr-${i + 1}-${Math.random().toString(36).slice(2, 6)}`, assetId: asset.id, index };
  });
  const range = autoStackRange(read.frames);
  const strip: ImageFrameStrip = {
    frames,
    min: range.min,
    max: Math.max(range.max, range.min + 1),
    lut: choice.lut,
    layout: choice.layout,
    ...(choice.layout === 'grid' && choice.columns ? { columns: choice.columns } : {}),
    gapMm: choice.gapMm,
    ...(choice.frameInterval && choice.frameInterval > 0 ? { frameInterval: choice.frameInterval } : {}),
    timeUnit: choice.timeUnit,
    timeStamps: choice.timeStamps,
    ...(choice.zeroFrame && choice.zeroFrame !== 1 ? { zeroFrame: choice.zeroFrame } : {}),
    ...(choice.colorBar ? { colorBar: true } : {}),
    ...(choice.colorBar && choice.colorBarLabel?.trim() ? { colorBarLabel: choice.colorBarLabel.trim() } : {}),
    source: stack.name,
    stackFrames: info.frames,
    ...(info.channels > 1 ? { channel: choice.channel } : {}),
    bitDepth: read.bitDepth,
  };
  const draft: ImagePanelContent = {
    kind: 'image',
    assetId: '',
    fit: 'contain',
    frameStrip: strip,
    ...(info.umPerPixel
      ? { scaleBar: { visible: true, umPerPixel: info.umPerPixel, lengthUm: niceScaleBarUm(info.width * info.umPerPixel) } }
      : {}),
  };
  const r = renderFrameStrip(assets, draft, { name: base });
  const notes = [...info.notes];
  if (read.rescaled) notes.push(`32-bit values ${Number(read.rescaled.min.toPrecision(5))}–${Number(read.rescaled.max.toPrecision(5))} stored as 16-bit, one range for all frames`);
  if (info.umPerPixel) notes.push(`Pixel size ${Number(info.umPerPixel.toPrecision(4))} µm from the file`);
  const shape = frameStripShape(r.content, info.width, info.height, DEFAULT_TYPOGRAPHY);
  return {
    kind: 'image',
    assets: [...assets, ...r.add],
    content: r.content,
    // Height / width of the strip (gaps and colour bar left out), for sizing the new panel.
    aspect: shape ? shape.k : info.height / info.width,
    warnings: notes,
  };
}

// ---------------------------------------------------------------------------
// Rendering
// ---------------------------------------------------------------------------

/** What each frame render was made from, so unchanged frames are kept. */
const renderKeys = new Map<string, string>();

export interface FrameStripRender {
  content: ImagePanelContent;
  add: WorkspaceAsset[];
  drop: string[];
}

/**
 * Make every frame as drawn (strip colours, shared display range) from its raw values. The
 * content's `assetId` becomes the first frame's render. `draft` compresses faster, for live updates.
 */
export function renderFrameStrip(
  assets: readonly WorkspaceAsset[],
  content: ImagePanelContent,
  options: { draft?: boolean; name?: string } = {},
): FrameStripRender {
  const strip = content.frameStrip;
  if (!strip || strip.frames.length === 0) throw new Error('No frames');
  const find = (id: string) => assets.find((a) => a.id === id);
  const add: WorkspaceAsset[] = [];
  const drop: string[] = [];
  const base = options.name ?? find(strip.frames[0]!.assetId)?.name?.replace(/ – frame \d+$/, '') ?? 'Stack';
  const frames = strip.frames.map((f) => {
    const key = `${f.assetId}|${strip.min}|${strip.max}|${strip.lut ?? 'grey'}`;
    if (f.renderAssetId && renderKeys.get(f.renderAssetId) === key && find(f.renderAssetId)?.data) return f;
    const pix = channelPixels(find(f.assetId));
    if (!pix) throw new Error(`Frame ${f.index} is not loaded`);
    if (f.renderAssetId) drop.push(f.renderAssetId);
    const png = encodeRgbPng(pix.width, pix.height, frameStripRgba(pix.width, pix.height, pix.data, strip.min, strip.max, strip.lut), options.draft ? 1 : 6);
    const a: WorkspaceAsset = {
      id: newAssetId('img'),
      name: `${base} – frame ${f.index} (shown)`,
      mimeType: 'image/png',
      widthPx: pix.width,
      heightPx: pix.height,
      data: bytesToBase64(png),
      byteLength: png.length,
      note: 'Made from a stack frame',
    };
    renderKeys.set(a.id, key);
    add.push(a);
    return { ...f, renderAssetId: a.id };
  });
  const first = frames[0]!.renderAssetId!;
  if (content.assetId && content.assetId !== first && !frames.some((f) => f.renderAssetId === content.assetId)) drop.push(content.assetId);
  return { content: { ...content, assetId: first, frameStrip: { ...strip, frames } }, add, drop };
}
