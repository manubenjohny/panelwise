/**
 * Fluorescence pictures: channel colours, the split view (each channel next to the merge) and a
 * plain description of how the channels were shown.
 *
 * The pixels themselves (merge, single-channel renders) are made from the raw channels by the
 * app and stored as ordinary pictures; this module only decides what goes where.
 */
import type { ImageAnnotation, ImageChannel, ImagePanelContent } from '../schema/types.js';
import type { ImagePanelLayout } from './image-annotations.js';
import type { TypographySpec } from './layout.js';
import type { PictureRect } from './picture-fit.js';
import { PT_TO_MM } from './types.js';

export const CHANNEL_COLOURS: ReadonlyArray<{ name: string; color: string }> = [
  { name: 'Green', color: '#00FF00' },
  { name: 'Magenta', color: '#FF00FF' },
  { name: 'Blue', color: '#0000FF' },
  { name: 'Red', color: '#FF0000' },
  { name: 'Cyan', color: '#00FFFF' },
  { name: 'Yellow', color: '#FFFF00' },
  { name: 'Grey', color: '#FFFFFF' },
];

export function channelColourName(color: string): string {
  const c = color.toUpperCase();
  return CHANNEL_COLOURS.find((x) => x.color === c)?.name ?? c;
}

const GREEN = '#00FF00';
const MAGENTA = '#FF00FF';
const BLUE = '#0000FF';
const RED = '#FF0000';
const CYAN = '#00FFFF';
const YELLOW = '#FFFF00';
const GREY = '#FFFFFF';

/** Colour a channel name suggests (fluorophore, stain or laser line), or null. */
export function channelColourFromName(name: string): string | null {
  const n = name.toLowerCase();
  if (/dapi|hoechst|\b40[0-9]\b|bfp|\bblue\b|nuclei|nuclear/.test(n)) return BLUE;
  if (/brightfield|bright.?field|\bbf\b|\bdic\b|phase|trans\b|transmitted/.test(n)) return GREY;
  if (/cy5|alexa.?6[3-9][0-9]|af6[3-9][0-9]|\b6[3-9][0-9]\b|far.?red|irfp|draq5|\bcy7\b/.test(n)) return GREY;
  if (/\bcfp\b|cerulean|mturquoise|\b4[4-6][0-9]\b|\bcyan\b/.test(n)) return CYAN;
  if (/\byfp\b|venus|citrine|\byellow\b/.test(n)) return YELLOW;
  if (/rfp|mcherry|tdtomato|dsred|cy3|tritc|texas|mscarlet|rgeco|jrgeco|rcamp|mruby|\b5[4-9][0-9]\b|\b6[0-2][0-9]\b|alexa.?5[4-9][0-9]|af5[4-9][0-9]|\bred\b/.test(n)) return MAGENTA;
  if (/gfp|fitc|gcamp|alexa.?488|af488|\b48[0-9]\b|\b49[0-9]\b|\b5[0-2][0-9]\b|fluo-?[348]|cal-?520|ogb|mneon|clover|\bgreen\b|ca2\+|calcium/.test(n)) return GREEN;
  return null;
}

const FALLBACK = [MAGENTA, GREEN, BLUE, GREY, CYAN, YELLOW, RED];

/**
 * Colours for channels from their names. Red-emitting dyes are shown magenta and paired with
 * green (readable with red–green colour blindness); a single channel is grey.
 */
export function guessChannelColours(names: readonly string[]): string[] {
  if (names.length === 1) return [channelColourFromName(names[0]) === BLUE ? BLUE : GREY];
  const out: Array<string | null> = names.map((n) => channelColourFromName(n));
  const used = new Set<string>();
  out.forEach((c, i) => {
    if (c && used.has(c)) out[i] = null;
    else if (c) used.add(c);
  });
  return out.map((c) => {
    if (c) return c;
    const next = FALLBACK.find((f) => !used.has(f)) ?? GREY;
    used.add(next);
    return next;
  });
}

export type ChannelColourSet = 'green_magenta' | 'classic' | 'cmy';

export const CHANNEL_COLOUR_SETS: ReadonlyArray<{ id: ChannelColourSet; label: string }> = [
  { id: 'green_magenta', label: 'Green / magenta (colour-blind safe)' },
  { id: 'classic', label: 'Red / green / blue' },
  { id: 'cmy', label: 'Cyan / magenta / yellow' },
];

/** Role of a channel: what its name says, else what its colour is now. */
function channelRole(c: Pick<ImageChannel, 'name' | 'color'>): string {
  const byName = channelColourFromName(c.name);
  if (byName) return byName;
  const col = c.color.toUpperCase();
  return col === RED ? MAGENTA : col;
}

const SET_MAP: Record<ChannelColourSet, { map: Record<string, string>; order: string[] }> = {
  green_magenta: { map: { [GREEN]: GREEN, [MAGENTA]: MAGENTA, [BLUE]: BLUE, [CYAN]: CYAN, [YELLOW]: YELLOW, [GREY]: GREY }, order: [GREEN, MAGENTA, CYAN, YELLOW, GREY, BLUE] },
  classic: { map: { [GREEN]: GREEN, [MAGENTA]: RED, [BLUE]: BLUE, [GREY]: GREY }, order: [RED, GREEN, BLUE, GREY, CYAN, MAGENTA, YELLOW] },
  cmy: { map: { [MAGENTA]: MAGENTA, [GREEN]: YELLOW, [BLUE]: CYAN, [GREY]: GREY }, order: [CYAN, MAGENTA, YELLOW, GREY] },
};

/**
 * Recolour channels with a set, by role: a green dye stays green (yellow in C/M/Y), a red dye
 * becomes magenta (red in R/G/B), a nuclear stain blue (cyan in C/M/Y). One channel is grey.
 */
export function applyChannelColourSet(channels: readonly ImageChannel[], set: ChannelColourSet): ImageChannel[] {
  if (channels.length === 1) return [{ ...channels[0], color: channelColourFromName(channels[0].name) === BLUE && set !== 'cmy' ? BLUE : GREY }];
  const def = SET_MAP[set] ?? SET_MAP.green_magenta;
  const used = new Set<string>();
  const wanted = channels.map((c) => def.map[channelRole(c)] ?? null);
  const colours = wanted.map((w) => {
    if (w && !used.has(w)) {
      used.add(w);
      return w;
    }
    return null;
  });
  return channels.map((c, i) => {
    let color = colours[i];
    if (!color) {
      color = def.order.find((o) => !used.has(o) && !wanted.includes(o)) ?? def.order.find((o) => !used.has(o)) ?? GREY;
      used.add(color);
    }
    return { ...c, color };
  });
}

export function isChannelPicture(content: Pick<ImagePanelContent, 'channels'>): boolean {
  return (content.channels?.length ?? 0) > 0;
}

export function isSplitChannelView(content: Pick<ImagePanelContent, 'channels' | 'channelView'>): boolean {
  return isChannelPicture(content) && content.channelView?.mode === 'split';
}

/** One tile of the split view. */
export interface ChannelTile {
  key: string;
  kind: 'channel' | 'merge';
  channel?: ImageChannel;
  label: string;
  /** Picture drawn in the tile. */
  assetId: string;
}

/** Tiles of the split view, left to right (then top to bottom): visible channels, then the merge. */
export function channelViewTiles(content: ImagePanelContent): ChannelTile[] {
  if (!isSplitChannelView(content)) return [];
  const view = content.channelView ?? {};
  const tiles: ChannelTile[] = (content.channels ?? [])
    .filter((c) => c.visible !== false && c.renderAssetId)
    .map((c) => ({ key: c.id, kind: 'channel', channel: c, label: c.name, assetId: c.renderAssetId! }));
  if (view.showMerge !== false || tiles.length === 0) {
    tiles.push({ key: 'merge', kind: 'merge', label: view.mergeLabel ?? 'Merge', assetId: content.assetId });
  }
  return tiles;
}

export interface ChannelGridGeometry {
  cols: number;
  rows: number;
  gapMm: number;
  /** Room above each row for the channel names (labels `above`). */
  stripMm: number;
}

export function channelGridGeometry(content: ImagePanelContent, typo: TypographySpec): ChannelGridGeometry | null {
  const n = channelViewTiles(content).length;
  if (n === 0) return null;
  const view = content.channelView ?? {};
  const layout = view.layout ?? 'row';
  const cols = layout === 'row' ? n : layout === 'column' ? 1 : Math.ceil(Math.sqrt(n));
  const rows = Math.ceil(n / cols);
  const gapMm = Math.max(0, view.gapMm ?? 1);
  const stripMm = view.labels === 'above' ? typo.tickLabelSizePt * PT_TO_MM + 0.8 : 0;
  return { cols, rows, gapMm, stripMm };
}

/** Marks that can be repeated on every tile (on the picture itself, not beside it). */
export function splitViewAnnotations(content: Pick<ImagePanelContent, 'annotations'>): ImageAnnotation[] {
  return (content.annotations ?? []).filter(
    (a) => a.kind === 'arrow' || a.kind === 'line' || a.kind === 'box' || (a.kind === 'text' && !a.outside),
  );
}

function cropFractions(content: Pick<ImagePanelContent, 'crop'>) {
  const c = content.crop;
  const cl = Math.max(0, Math.min(0.95, c?.left ?? 0));
  const ct = Math.max(0, Math.min(0.95, c?.top ?? 0));
  const cr = Math.max(0, Math.min(0.95 - cl, c?.right ?? 0));
  const cb = Math.max(0, Math.min(0.95 - ct, c?.bottom ?? 0));
  return { cl, ct, cr, cb };
}

/**
 * Panel height = k × width + c for a split view (all tiles the same size, crop kept), before
 * the panel letter strip. Null when the picture is not shown split.
 */
export function splitViewShape(
  content: ImagePanelContent,
  imageW: number,
  imageH: number,
  typo: TypographySpec,
): { k: number; c: number } | null {
  const g = channelGridGeometry(content, typo);
  if (!g || !(imageW > 0 && imageH > 0)) return null;
  const { cl, ct, cr, cb } = cropFractions(content);
  const a = (imageH * (1 - ct - cb)) / (imageW * (1 - cl - cr));
  const k = (g.rows * a) / g.cols;
  return { k, c: -k * (g.cols - 1) * g.gapMm + g.rows * g.stripMm + (g.rows - 1) * g.gapMm };
}

export interface SplitTileLayout {
  tile: ChannelTile;
  /** Geometry of this tile, in the same form as a single picture (for marks and the scale bar). */
  layout: ImagePanelLayout;
}

/** Where each tile goes inside `inner` (mm, panel-local): same crop and size for all tiles, centred. */
export function layoutSplitView(
  content: ImagePanelContent,
  imageW: number,
  imageH: number,
  inner: PictureRect,
  typo: TypographySpec,
): SplitTileLayout[] {
  const tiles = channelViewTiles(content);
  const g = channelGridGeometry(content, typo);
  if (!g || tiles.length === 0 || !(imageW > 0 && imageH > 0)) return [];
  const { cl, ct, cr, cb } = cropFractions(content);
  const source: PictureRect = { x: imageW * cl, y: imageH * ct, w: imageW * (1 - cl - cr), h: imageH * (1 - ct - cb) };
  const a = source.h / source.w;
  const twByW = (inner.w - (g.cols - 1) * g.gapMm) / g.cols;
  const thByH = (inner.h - (g.rows - 1) * g.gapMm - g.rows * g.stripMm) / g.rows;
  const tw = Math.min(twByW, thByH / a);
  if (!(tw > 0)) return [];
  const th = tw * a;
  const gridW = g.cols * tw + (g.cols - 1) * g.gapMm;
  const gridH = g.rows * (th + g.stripMm) + (g.rows - 1) * g.gapMm;
  const x0 = inner.x + Math.max(0, (inner.w - gridW) / 2);
  const y0 = inner.y + Math.max(0, (inner.h - gridH) / 2);
  return tiles.map((tile, i) => {
    const col = i % g.cols;
    const row = Math.floor(i / g.cols);
    const dest: PictureRect = {
      x: x0 + col * (tw + g.gapMm),
      y: y0 + row * (th + g.stripMm + g.gapMm) + g.stripMm,
      w: tw,
      h: th,
    };
    return { tile, layout: { dest, source, margins: { top: 0, right: 0, bottom: 0, left: 0 }, imageW, imageH } };
  });
}

/**
 * Text colour for a channel name drawn on a dark picture: the channel's colour, lightened when it
 * is too dark to read on black (pure blue, red).
 */
export function channelLabelColour(color: string): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(color.trim());
  if (!m) return color;
  const rgb = [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16));
  const lum = (0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2]) / 255;
  if (lum >= 0.3) return color.toUpperCase();
  const t = ((0.3 - lum) / 0.3) * 0.45;
  return `#${rgb.map((v) => Math.round(v + (255 - v) * t).toString(16).padStart(2, '0')).join('')}`.toUpperCase();
}

function fmt(v: number): string {
  return Number.isInteger(v) ? String(v) : String(Number(v.toPrecision(5)));
}

/** e.g. "DAPI blue, display 120–3400; GFP green, display 300–2800. Linear ranges, no gamma; channels added." */
export function describeChannelDisplay(content: Pick<ImagePanelContent, 'channels' | 'channelView'>): string | null {
  const shown = (content.channels ?? []).filter((c) => c.visible !== false);
  if (shown.length === 0) return null;
  const parts = shown.map((c) => `${c.name || 'Channel'} ${channelColourName(c.color).toLowerCase()}, display ${fmt(c.min)}–${fmt(c.max)}`);
  const hidden = (content.channels ?? []).length - shown.length;
  const tail = shown.length > 1 ? 'Linear display ranges, no gamma; channels added.' : 'Linear display range, no gamma.';
  return `${parts.join('; ')}${hidden > 0 ? ` (${hidden} channel${hidden > 1 ? 's' : ''} hidden)` : ''}. ${tail}`;
}
