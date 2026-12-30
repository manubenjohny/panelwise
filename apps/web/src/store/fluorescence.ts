/**
 * Fluorescence pictures in the app: reading channels from files (ImageJ / OME TIFF hyperstacks,
 * several single-channel files, RGB pictures), storing them losslessly, and re-making the merge
 * and single-channel pictures whenever a colour, range or view changes.
 *
 * The raw channels are 8- or 16-bit greyscale PNG assets (exact values, as recorded). What the
 * figure draws (merge, split tiles) are ordinary 8-bit RGB PNGs made from them, so crop, marks
 * and every export work as for any other picture.
 */
import {
  channelColourFromName,
  guessChannelColours,
  isSplitChannelView,
  type ImageChannel,
  type ImagePanelContent,
  type LayoutPanelContent,
  type SigCurveWorkspace,
  type WorkspaceAsset,
} from '@sigcurve/stat-core';
import {
  autoChannelRange,
  base64ToBytes,
  bytesToBase64,
  decodeImage,
  decodePngSamples,
  decodeTiffChannels,
  encodeGreyPng,
  encodeImageJTiff,
  encodeRgbPng,
  maxProjection,
  mergeChannelsRgba,
  readTiffMetadata,
  singleChannelRgba,
  sniffImageType,
  splitRgba,
  type ChannelSamples,
  type GreyImage,
} from '@sigcurve/stat-data';
import { newAssetId, type ImportedFigureAsset } from './figureAssets';

// ---------------------------------------------------------------------------
// Decoded channel cache
// ---------------------------------------------------------------------------

const decoded = new Map<string, { len: number; img: GreyImage }>();

function remember(id: string, len: number, img: GreyImage): void {
  decoded.delete(id);
  decoded.set(id, { len, img });
  while (decoded.size > 32) decoded.delete(decoded.keys().next().value as string);
}

/** Raw values of a channel asset (decoded once and kept). */
export function channelPixels(asset: WorkspaceAsset | undefined): GreyImage | null {
  if (!asset?.data) return null;
  const hit = decoded.get(asset.id);
  if (hit && hit.len === asset.data.length) return hit.img;
  const s = decodePngSamples(base64ToBytes(asset.data));
  const img: GreyImage = { width: s.width, height: s.height, data: s.channels[0], bitDepth: s.bitDepth };
  remember(asset.id, asset.data.length, img);
  return img;
}

// ---------------------------------------------------------------------------
// Reading files
// ---------------------------------------------------------------------------

export interface RawChannel {
  name: string;
  data: ChannelSamples;
  bitDepth: 8 | 16;
  color?: string;
  range?: [number, number];
}

export interface ChannelStack {
  width: number;
  height: number;
  channels: RawChannel[];
  umPerPixel?: number;
  notes: string[];
}

function stem(fileName: string): string {
  return fileName.replace(/\.[^.]+$/, '');
}

/** Channel name from a file name: the fluorophore or stain in it, else the whole name. */
export function channelNameFromFile(fileName: string): string {
  const s = stem(fileName);
  const fiji = /^(C\d+)-/.exec(s);
  const tokens = s.split(/[\s_\-.,()[\]]+/).filter(Boolean);
  const known = [...tokens].reverse().find((t) => channelColourFromName(t) !== null);
  if (known) return known;
  if (fiji) return fiji[1];
  return s.length > 24 ? `${s.slice(0, 22)}…` : s;
}

function lutColour(lut: Uint8Array): string {
  const h = (v: number) => v.toString(16).padStart(2, '0');
  return `#${h(lut[255])}${h(lut[511])}${h(lut[767])}`.toUpperCase();
}

const RGB_NAMES = ['Red', 'Green', 'Blue'];
const RGB_COLOURS = ['#FF0000', '#00FF00', '#0000FF'];

function nonEmpty(d: ChannelSamples): boolean {
  for (let i = 0; i < d.length; i++) if (d[i] !== 0) return true;
  return false;
}

/**
 * Channels of one file. ImageJ and OME TIFF hyperstacks give their channels (z-slices are
 * combined by maximum projection, the first time point is used), with names, colours, display
 * ranges and the pixel size. RGB pictures give red, green and blue. With `pagesAsChannels`, the
 * pages of a plain multi-page TIFF are taken as channels.
 */
export function readChannelFile(bytes: Uint8Array, fileName: string, options: { pagesAsChannels?: boolean } = {}): ChannelStack {
  const type = sniffImageType(bytes);
  const notes: string[] = [];
  if (type === 'tiff') {
    const meta = readTiffMetadata(bytes);
    const first = decodeTiffChannels(bytes, { page: 0 });
    if (first.rescaled) notes.push(`32-bit values ${first.rescaled.min}–${first.rescaled.max} stored as 16-bit`);
    if (first.channels.length > 1) {
      if (meta.pages > 1) notes.push(`First of ${meta.pages} pages used`);
      const chans: RawChannel[] = first.channels
        .map((data, i) => ({
          name: first.rgb ? RGB_NAMES[i] : meta.ome?.channels[i]?.name || `C${i + 1}`,
          data,
          bitDepth: first.bitDepth,
          color: first.rgb ? RGB_COLOURS[i] : meta.ome?.channels[i]?.color,
        }))
        .filter((c) => !first.rgb || nonEmpty(c.data));
      return { width: first.width, height: first.height, channels: chans, umPerPixel: meta.umPerPixel, notes };
    }
    const ij = meta.imagej;
    const ome = meta.ome;
    let nc = 1;
    let nz = 1;
    let nt = 1;
    let order = 'CZT';
    if (ij) {
      nc = ij.channels ?? 1;
      nz = ij.slices ?? 1;
      nt = ij.frames ?? 1;
    } else if (ome) {
      nc = ome.sizeC ?? 1;
      nz = ome.sizeZ ?? 1;
      nt = ome.sizeT ?? 1;
      order = (ome.dimensionOrder ?? 'XYCZT').toUpperCase().replace(/^XY/, '');
    }
    if (nc * nz * nt > meta.pages || !(nc >= 1 && nz >= 1 && nt >= 1)) {
      nc = 1;
      nz = 1;
      nt = 1;
    }
    if (nc === 1 && nz === 1 && options.pagesAsChannels && meta.pages > 1 && meta.pages <= 16) nc = meta.pages;
    const dims: Record<string, number> = { C: nc, Z: nz, T: nt };
    const stride: Record<string, number> = {};
    let s = 1;
    for (const d of order.split('')) {
      if (!(d in dims)) continue;
      stride[d] = s;
      s *= dims[d];
    }
    stride.C ??= 1;
    stride.Z ??= nc;
    stride.T ??= nc * nz;
    const chans: RawChannel[] = [];
    for (let c = 0; c < nc; c++) {
      const planes: ChannelSamples[] = [];
      for (let z = 0; z < nz; z++) {
        const page = c * stride.C + z * stride.Z;
        planes.push(page === 0 ? first.channels[0] : decodeTiffChannels(bytes, { page }).channels[0]);
      }
      const label = ij?.labels?.[c * stride.C]?.trim();
      const name = ome?.channels[c]?.name || (label && label.length <= 24 && !label.includes('\n') ? label : nc === 1 ? channelNameFromFile(fileName) : `C${c + 1}`);
      const lut = ij?.luts?.[c];
      const range = ij?.ranges?.[c];
      chans.push({
        name,
        data: planes.length > 1 ? maxProjection(planes) : planes[0],
        bitDepth: first.bitDepth,
        color: ome?.channels[c]?.color ?? (lut && lut.length === 768 ? lutColour(lut) : undefined),
        range: range && range[1] > range[0] && !first.rescaled ? [range[0], range[1]] : undefined,
      });
    }
    if (nz > 1) notes.push(`Maximum projection of ${nz} z-slices`);
    if (nt > 1) notes.push(`First of ${nt} time points`);
    if (nc === 1 && nz === 1 && meta.pages > 1 && !options.pagesAsChannels) notes.push(`First of ${meta.pages} pages used`);
    return { width: first.width, height: first.height, channels: chans, umPerPixel: meta.umPerPixel, notes };
  }
  if (type === 'png') {
    const s = decodePngSamples(bytes);
    return {
      width: s.width,
      height: s.height,
      channels: s.rgb
        ? s.channels.map((data, i) => ({ name: RGB_NAMES[i], data, bitDepth: s.bitDepth, color: RGB_COLOURS[i] })).filter((c) => nonEmpty(c.data))
        : [{ name: channelNameFromFile(fileName), data: s.channels[0], bitDepth: s.bitDepth }],
      notes,
    };
  }
  if (type === 'jpeg') {
    const img = decodeImage(bytes);
    const s = splitRgba(img.width, img.height, img.rgba);
    notes.push('JPEG: values may be altered by compression; prefer TIFF for fluorescence');
    return {
      width: s.width,
      height: s.height,
      channels: s.rgb
        ? s.channels.map((data, i) => ({ name: RGB_NAMES[i], data, bitDepth: 8 as const, color: RGB_COLOURS[i] })).filter((c) => nonEmpty(c.data))
        : [{ name: channelNameFromFile(fileName), data: s.channels[0], bitDepth: 8 }],
      notes,
    };
  }
  throw new Error(`"${fileName}" is not a TIFF, PNG or JPEG picture`);
}

/** True for a TIFF that holds several fluorescence channels (ImageJ / OME hyperstack, multi-sample). */
export function isMultiChannelTiff(bytes: Uint8Array): boolean {
  if (sniffImageType(bytes) !== 'tiff') return false;
  try {
    const meta = readTiffMetadata(bytes);
    const nc = meta.imagej?.channels ?? meta.ome?.sizeC ?? 1;
    return nc > 1;
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------
// Making the picture
// ---------------------------------------------------------------------------

function niceScaleBarUm(widthUm: number): number {
  const target = widthUm / 5;
  const steps = [1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000, 2000, 5000];
  let best = steps[0];
  for (const s of steps) if (s <= target) best = s;
  return best;
}

function channelAsset(name: string, img: GreyImage): WorkspaceAsset {
  const png = encodeGreyPng(img);
  const id = newAssetId('chan');
  const data = bytesToBase64(png);
  remember(id, data.length, img);
  return {
    id,
    name,
    mimeType: 'image/png',
    widthPx: img.width,
    heightPx: img.height,
    data,
    byteLength: png.length,
    note: `${img.bitDepth}-bit fluorescence channel (raw values)`,
  };
}

/** Workspace assets and channel records for raw channels (colours guessed when the file had none). */
export function channelsFromStack(stack: ChannelStack, baseName: string): { assets: WorkspaceAsset[]; channels: ImageChannel[] } {
  const guessed = guessChannelColours(stack.channels.map((c) => c.name));
  const assets: WorkspaceAsset[] = [];
  const channels = stack.channels.map((c, i) => {
    const asset = channelAsset(`${baseName} – ${c.name}`, { width: stack.width, height: stack.height, data: c.data, bitDepth: c.bitDepth });
    assets.push(asset);
    const range = c.range ?? autoChannelRange(c.data);
    const r = Array.isArray(range) ? { min: range[0], max: range[1] } : range;
    return {
      id: `ch-${i + 1}-${Math.random().toString(36).slice(2, 6)}`,
      assetId: asset.id,
      name: c.name,
      color: (c.color && c.color !== '#000000' ? c.color : guessed[i]).toUpperCase(),
      min: r.min,
      max: r.max,
    } satisfies ImageChannel;
  });
  return { assets, channels };
}

/** A new fluorescence picture from one or more files (all the same size). */
export async function importChannelFiles(files: File[]): Promise<ImportedFigureAsset> {
  if (files.length === 0) throw new Error('No files');
  const stacks: Array<{ stack: ChannelStack; file: File }> = [];
  for (const file of files) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    stacks.push({ stack: readChannelFile(bytes, file.name, { pagesAsChannels: true }), file });
  }
  const { width, height } = stacks[0].stack;
  for (const { stack, file } of stacks.slice(1)) {
    if (stack.width !== width || stack.height !== height) {
      throw new Error(`Channels must be the same size: "${stacks[0].file.name}" is ${width}×${height} px, "${file.name}" is ${stack.width}×${stack.height} px`);
    }
  }
  const merged: ChannelStack = {
    width,
    height,
    channels: stacks.flatMap((s) => s.stack.channels),
    umPerPixel: stacks.find((s) => s.stack.umPerPixel)?.stack.umPerPixel,
    notes: [...new Set(stacks.flatMap((s) => s.stack.notes))],
  };
  if (merged.channels.length > 16) throw new Error('At most 16 channels');
  const baseName = files.length === 1 ? stem(files[0].name) : commonName(files.map((f) => stem(f.name)));
  return buildChannelPicture(merged, baseName);
}

function commonName(names: string[]): string {
  let p = names[0];
  for (const n of names) while (!n.startsWith(p)) p = p.slice(0, -1);
  p = p.replace(/[\s_\-.]+$/, '');
  return p.length >= 3 ? p : 'Fluorescence';
}

export function buildChannelPicture(stack: ChannelStack, baseName: string): ImportedFigureAsset {
  const { assets, channels } = channelsFromStack(stack, baseName);
  const draft: ImagePanelContent = {
    kind: 'image',
    assetId: '',
    fit: 'contain',
    channels,
    channelView: { mode: 'merge' },
    ...(stack.umPerPixel
      ? { scaleBar: { visible: true, umPerPixel: stack.umPerPixel, lengthUm: niceScaleBarUm(stack.width * stack.umPerPixel) } }
      : {}),
  };
  const r = renderChannelPicture(assets, draft, { name: baseName });
  const notes = [...stack.notes];
  if (stack.umPerPixel) notes.push(`Pixel size ${Number(stack.umPerPixel.toPrecision(4))} µm from the file`);
  return {
    kind: 'image',
    assets: [...assets, ...r.add],
    content: r.content,
    aspect: stack.height / stack.width,
    warnings: notes,
  };
}

/** An ordinary picture (PNG / JPEG asset) as fluorescence channels: red, green and blue, or one grey channel. */
export function pictureToChannels(assets: readonly WorkspaceAsset[], content: ImagePanelContent): { add: WorkspaceAsset[]; content: ImagePanelContent; drop: string[] } {
  const asset = assets.find((a) => a.id === content.assetId);
  if (!asset?.data) throw new Error('Picture not loaded');
  const bytes = base64ToBytes(asset.data);
  const stack = readChannelFile(bytes, asset.name);
  const { assets: chanAssets, channels } = channelsFromStack(stack, stem(asset.name));
  const { levels: _levels, pieces: _pieces, ...rest } = content;
  const r = renderChannelPicture([...assets, ...chanAssets], { ...rest, channels, channelView: { mode: 'merge' } }, { name: stem(asset.name) });
  // The original picture leaves the project unless another panel still uses it (undo brings it back).
  return { add: [...chanAssets, ...r.add], content: r.content, drop: [...new Set([...r.drop, asset.id])] };
}

// ---------------------------------------------------------------------------
// Rendering
// ---------------------------------------------------------------------------

/** What each single-channel render was made from, so unchanged tiles are kept. */
const renderKeys = new Map<string, string>();

export interface ChannelRender {
  content: ImagePanelContent;
  /** New pictures to add to the project. */
  add: WorkspaceAsset[];
  /** Pictures this content no longer uses (removed unless another panel uses them). */
  drop: string[];
}

/**
 * Make the merge (and, in the split view, each channel's tile) from the raw channels.
 * `draft` compresses faster, for live updates while a range is dragged.
 */
export function renderChannelPicture(
  assets: readonly WorkspaceAsset[],
  content: ImagePanelContent,
  options: { draft?: boolean; name?: string } = {},
): ChannelRender {
  const chans = content.channels ?? [];
  const find = (id: string) => assets.find((a) => a.id === id);
  const pix = chans.map((c) => channelPixels(find(c.assetId)));
  const missing = chans.findIndex((_, i) => !pix[i]);
  if (missing >= 0) throw new Error(`Channel "${chans[missing].name}" is not loaded`);
  if (chans.length === 0) throw new Error('No channels');
  const { width, height } = pix[0]!;
  if (pix.some((p) => p!.width !== width || p!.height !== height)) throw new Error('Channels differ in size');
  const layer = (i: number) => ({ data: pix[i]!.data, color: chans[i].color, min: chans[i].min, max: chans[i].max });
  const visible = chans.map((c, i) => (c.visible === false ? -1 : i)).filter((i) => i >= 0);
  const rgba = mergeChannelsRgba(width, height, visible.map(layer));
  const png = encodeRgbPng(width, height, rgba, options.draft ? 1 : 6);
  const old = find(content.assetId);
  const base = options.name ?? old?.name?.replace(/ \(merge\)$/, '') ?? 'Fluorescence';
  const merge: WorkspaceAsset = {
    id: newAssetId('img'),
    name: `${base} (merge)`,
    mimeType: 'image/png',
    widthPx: width,
    heightPx: height,
    data: bytesToBase64(png),
    byteLength: png.length,
    note: 'Made from the fluorescence channels',
  };
  const add: WorkspaceAsset[] = [merge];
  const drop: string[] = content.assetId ? [content.assetId] : [];
  const split = isSplitChannelView(content);
  const single = content.channelView?.single ?? 'grey';
  const nextChannels = chans.map((c, i) => {
    if (!split || c.visible === false) {
      if (c.renderAssetId) drop.push(c.renderAssetId);
      const { renderAssetId: _r, ...rest } = c;
      return rest;
    }
    const key = `${c.assetId}|${c.min}|${c.max}|${c.color}|${single}`;
    if (c.renderAssetId && renderKeys.get(c.renderAssetId) === key && find(c.renderAssetId)?.data) return c;
    if (c.renderAssetId) drop.push(c.renderAssetId);
    const tile = encodeRgbPng(width, height, singleChannelRgba(width, height, layer(i), single), options.draft ? 1 : 6);
    const a: WorkspaceAsset = {
      id: newAssetId('img'),
      name: `${base} – ${c.name}`,
      mimeType: 'image/png',
      widthPx: width,
      heightPx: height,
      data: bytesToBase64(tile),
      byteLength: tile.length,
      note: 'Made from a fluorescence channel',
    };
    renderKeys.set(a.id, key);
    add.push(a);
    return { ...c, renderAssetId: a.id };
  });
  return { content: { ...content, assetId: merge.id, channels: nextChannels }, add, drop };
}

/** Every asset id that some figure panel uses. */
export function assetIdsInUse(ws: Pick<SigCurveWorkspace, 'layouts'>): Set<string> {
  const used = new Set<string>();
  const add = (c: LayoutPanelContent | undefined) => {
    if (!c) return;
    if (c.kind === 'image') {
      used.add(c.assetId);
      for (const p of c.pieces ?? []) used.add(p.assetId);
      for (const ch of c.channels ?? []) {
        used.add(ch.assetId);
        if (ch.renderAssetId) used.add(ch.renderAssetId);
      }
      for (const f of c.frameStrip?.frames ?? []) {
        used.add(f.assetId);
        if (f.renderAssetId) used.add(f.renderAssetId);
      }
    } else if (c.kind === 'diagram') {
      used.add(c.assetId);
      if (c.drawingAssetId) used.add(c.drawingAssetId);
    }
  };
  for (const l of ws.layouts) for (const p of l.panels) add(p.content);
  return used;
}

/** 9.9 MB, or KB below a tenth of a megabyte. */
export const pictureSize = (bytes: number): string => (bytes < 1e5 ? `${Math.max(1, Math.round(bytes / 1e3))} KB` : `${(bytes / 1e6).toFixed(1)} MB`);

/** Pictures the project carries that no figure uses any more (their panels were deleted or replaced). */
export function unusedPictures(ws: Pick<SigCurveWorkspace, 'layouts' | 'assets' | 'illustrations'>): { ids: Set<string>; bytes: number } {
  const used = assetIdsInUse(ws);
  // Belt and braces: an id written anywhere in a figure or an illustration counts as used.
  const text = JSON.stringify([ws.layouts, ws.illustrations]);
  const unused = (ws.assets ?? []).filter((a) => !used.has(a.id) && !text.includes(a.id));
  return { ids: new Set(unused.map((a) => a.id)), bytes: unused.reduce((n, a) => n + Math.round(a.data.length * 0.75), 0) };
}

/** The project's assets after a render: new ones added, dropped ones removed when nothing uses them. */
export function applyRenderedAssets(
  prev: SigCurveWorkspace,
  nextLayouts: SigCurveWorkspace['layouts'],
  add: readonly WorkspaceAsset[],
  drop: readonly string[],
): WorkspaceAsset[] {
  const used = assetIdsInUse({ layouts: nextLayouts });
  const gone = new Set(drop.filter((id) => !used.has(id)));
  return [...(prev.assets ?? []).filter((a) => !gone.has(a.id)), ...add];
}

// ---------------------------------------------------------------------------
// ImageJ / Fiji export
// ---------------------------------------------------------------------------

/** The raw channels as an ImageJ composite TIFF (colours, display ranges, names, pixel size). */
export function channelsToImageJTiff(assets: readonly WorkspaceAsset[], content: ImagePanelContent): Uint8Array {
  const chans = content.channels ?? [];
  const pix = chans.map((c) => channelPixels(assets.find((a) => a.id === c.assetId)));
  if (pix.some((p) => !p)) throw new Error('Channels are not loaded');
  const bitDepth = pix.some((p) => p!.bitDepth === 16) ? 16 : 8;
  const { width, height } = pix[0]!;
  return encodeImageJTiff({
    width,
    height,
    bitDepth,
    umPerPixel: content.scaleBar?.umPerPixel || undefined,
    channels: chans.map((c, i) => {
      const p = pix[i]!;
      const data = bitDepth === 16 && p.bitDepth === 8 ? Uint16Array.from(p.data) : p.data;
      return { data, name: c.name, color: c.color, min: c.min, max: c.max };
    }),
  });
}
