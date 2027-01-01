/**
 * Deterministic, Illustrator/Figma/Inkscape-Clean SVG Renderer for SceneDocument.
 *
 * Pure TypeScript (zero DOM, zero Node builtins).
 * Key publication guarantees:
 * - Physical width/height in `mm` + matching numeric `viewBox="0 0 W H"` (1 user unit = 1 mm)
 * - Semantic `<g id="layer-...">` groups (never flattened)
 * - Live editable `<text>` elements in physical `pt` (converted accurately to mm font-size or pt)
 *   with ZERO superfluous `<clipPath>` wrappers around text!
 * - `stroke-linecap="square"` supported natively on axis joins
 * - Deterministic fixed-precision formatting for clean git diffs
 */

import {
  PT_TO_MM,
  type PathCommand,
  type SceneDocument,
  type SceneImageNode,
  type SceneNode,
  type SceneStyle,
} from './types.js';
import { vectorNodeToSvg } from './vector-svg-export.js';
import { SCRIPT_RISE_EM, SCRIPT_SCALE, isFormattedText, textRuns } from './rich-text.js';
import { pictureLevelsLinear } from './picture-pieces.js';

export interface SvgRenderOptions {
  /** Include XML declaration (`<?xml version="1.0" encoding="UTF-8"?>`). Default: true. */
  xmlDeclaration?: boolean;
  /** Pretty-print with 2-space indentation. Default: true. */
  pretty?: boolean;
  /** Emit font-size in user-unit mm (`pt * 25.4/72`, exact across SVG engines/Illustrator/browsers) or CSS `pt`. Default: 'mm-unitless' (exact in viewBox mm space). */
  fontSizeMode?: 'mm-unitless' | 'pt';
  /** Optional custom CSS class on root `<svg>`. */
  svgClassName?: string;
  /** Emit empty semantic layers so Illustrator layer tree is always complete. Default: false. */
  includeEmptyLayers?: boolean;
  /**
   * Interactive previews only: substitute the `href` of an image node (e.g. a cached
   * `blob:` URL for a large picture). Return undefined to keep the embedded data URI.
   */
  resolveImageHref?: (picture: Pick<SceneImageNode, 'href'>) => string | undefined;
  /**
   * Interactive previews only: for the drawings this says yes to, every path, text and picture
   * of the drawing says which piece it is (`data-piece`), so it can be picked on screen.
   */
  pieceIds?: (drawing: { id?: string }) => boolean;
  /**
   * Interactive previews only: written before every name that the picture refers to (clips, gradients, filters),
   * so that two pictures on one page do not take each other's. Default: none.
   */
  idPrefix?: string;
}

type ResolvedSvgOptions = Required<Omit<SvgRenderOptions, 'resolveImageHref' | 'pieceIds'>> &
  Pick<SvgRenderOptions, 'resolveImageHref' | 'pieceIds'>;

interface SvgRenderContext {
  imageSeq: number;
  // One-entry caches keep memory bounded even for millions of distinct nodes.
  lastStyle?: { style: SceneStyle; defaultFill: string; text: string };
  lastData?: { data: Record<string, string>; keys: string[]; text: string };
}

/** True when any node of the document (at any depth) is a raster image. */
export function sceneHasImages(doc: SceneDocument): boolean {
  const visit = (n: SceneNode): boolean =>
    n.kind === 'image' || n.kind === 'vector' || (n.kind === 'group' && n.children.some(visit));
  return doc.layers.some((l) => l.nodes.some(visit));
}

export function escapeXmlAttr(value: string): string {
  // Shortcut for text with nothing to escape. A non-string still fails below, as it always did,
  // instead of being written into the file as "undefined".
  if (typeof value === 'string' && !/[&<>"']/.test(value)) return value;
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export function escapeXmlText(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');
}

/** How far below the text's `y` its baseline lies, in em, as browsers place Arial. */
export const BASELINE_EM: Record<string, number> = { central: 0.3465, middle: 0.26, hanging: 0.724 };

/** Text with small, italic, bold and underlined characters as `<tspan>`s: still one line of live, editable text. */
function scriptSpans(text: string, fontSizePt: number, sizeAttr: (pt: number) => string): string {
  let out = '';
  let shift = 0;
  for (const run of textRuns(text)) {
    const want = run.script ? -SCRIPT_RISE_EM[run.script] * fontSizePt * PT_TO_MM : 0;
    const dy = Math.abs(want - shift) > 1e-6 ? ` dy="${fmt(want - shift)}"` : '';
    shift = want;
    const size = run.script ? ` font-size="${sizeAttr(fontSizePt * SCRIPT_SCALE)}"` : '';
    const italic = run.italic ? ' font-style="italic"' : '';
    const bold = run.bold ? ' font-weight="bold"' : '';
    const underline = run.underline ? ' text-decoration="underline"' : '';
    out += size || dy || italic || bold || underline
      ? `<tspan${size}${italic}${bold}${underline}${dy}>${escapeXmlText(run.text)}</tspan>`
      : escapeXmlText(run.text);
  }
  return out;
}

function fmt(n: number): string {
  if (!Number.isFinite(n)) return '0';
  const rounded = Math.abs(n) < 1e-6 ? 0 : Math.round(n * 1000) / 1000;
  return Math.abs(rounded) < 1e9 || Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(3).replace(/\.?0+$/, '');
}

function serializeDataAttrs(ctx: SvgRenderContext, dataAttr?: Record<string, string>): string {
  if (!dataAttr) return '';
  const keys = Object.keys(dataAttr);
  const cached = ctx.lastData;
  if (cached && keys.length === cached.keys.length) {
    let i = 0;
    for (; i < keys.length; i++) {
      const key = keys[i];
      // Only written (own, enumerable) keys may decide that two objects serialise the same.
      if (!Object.prototype.propertyIsEnumerable.call(cached.data, key) || dataAttr[key] !== cached.data[key]) break;
    }
    if (i === keys.length) return cached.text;
  }
  keys.sort();
  let out = '';
  for (const k of keys) {
    const safeKey = k.replace(/[^a-zA-Z0-9_-]/g, '-');
    out += ` data-${safeKey}="${escapeXmlAttr(dataAttr[k])}"`;
  }
  ctx.lastData = { data: dataAttr, keys, text: out };
  return out;
}

function serializeStyleAttrs(ctx: SvgRenderContext, style: SceneStyle, defaultFill: string): string {
  const cached = ctx.lastStyle;
  if (cached && cached.defaultFill === defaultFill) {
    const prev = cached.style;
    if (style.fill === prev.fill && style.fillOpacity === prev.fillOpacity &&
        style.stroke === prev.stroke && style.strokeWidth === prev.strokeWidth &&
        style.strokeOpacity === prev.strokeOpacity && style.strokeDasharray === prev.strokeDasharray &&
        style.strokeLinecap === prev.strokeLinecap && style.strokeLinejoin === prev.strokeLinejoin &&
        style.opacity === prev.opacity) return cached.text;
  }
  const attrs: string[] = [];
  const fill = style.fill ?? defaultFill;
  attrs.push(`fill="${escapeXmlAttr(fill)}"`);
  if (style.fillOpacity !== undefined && style.fillOpacity < 1) {
    attrs.push(`fill-opacity="${fmt(style.fillOpacity)}"`);
  }
  if (style.stroke && style.stroke !== 'none') {
    attrs.push(`stroke="${escapeXmlAttr(style.stroke)}"`);
    if (style.strokeWidth !== undefined) {
      attrs.push(`stroke-width="${fmt(style.strokeWidth)}"`);
    }
    if (style.strokeOpacity !== undefined && style.strokeOpacity < 1) {
      attrs.push(`stroke-opacity="${fmt(style.strokeOpacity)}"`);
    }
    if (style.strokeDasharray && style.strokeDasharray.length > 0) {
      attrs.push(`stroke-dasharray="${style.strokeDasharray.map(fmt).join(' ')}"`);
    }
    if (style.strokeLinecap) {
      attrs.push(`stroke-linecap="${style.strokeLinecap}"`);
    }
    if (style.strokeLinejoin) {
      attrs.push(`stroke-linejoin="${style.strokeLinejoin}"`);
    }
  }
  if (style.opacity !== undefined && style.opacity < 1) {
    attrs.push(`opacity="${fmt(style.opacity)}"`);
  }
  const text = attrs.join(' ');
  ctx.lastStyle = { style, defaultFill, text };
  return text;
}

export function serializePathCommands(commands: readonly PathCommand[]): string {
  const parts: string[] = [];
  for (const cmd of commands) {
    switch (cmd.op) {
      case 'M':
        parts.push(`M${fmt(cmd.x)} ${fmt(cmd.y)}`);
        break;
      case 'L':
        parts.push(`L${fmt(cmd.x)} ${fmt(cmd.y)}`);
        break;
      case 'C':
        parts.push(
          `C${fmt(cmd.x1)} ${fmt(cmd.y1)} ${fmt(cmd.x2)} ${fmt(cmd.y2)} ${fmt(cmd.x)} ${fmt(cmd.y)}`,
        );
        break;
      case 'Q':
        parts.push(`Q${fmt(cmd.x1)} ${fmt(cmd.y1)} ${fmt(cmd.x)} ${fmt(cmd.y)}`);
        break;
      case 'Z':
        parts.push('Z');
        break;
    }
  }
  return parts.join(' ');
}

/**
 * A run of at least this many like marks in a row (the points of one data set of a dense graph)
 * is written inside one group that carries what they share (fill, stroke, clip, data
 * attributes), each mark keeping only its own place and size. It draws exactly as before and is
 * a fraction of the text: a graph of 50,000 points is about a quarter of the size, so it reaches
 * the screen and is brought up to date faster, and the exported file is smaller.
 */
export const SVG_DENSE_RUN = 2000;

type PlainMark = Extract<SceneNode, { kind: 'circle' | 'rect' | 'polygon' }>;

/**
 * A mark that can share a group: a circle, square or polygon with no id of its own and no
 * opacity of its own (a group's opacity blends the whole group at once, which is not the same
 * picture where marks overlap; fill and stroke opacity are inherited and are).
 */
function isPlainMark(n: SceneNode): n is PlainMark {
  return (n.kind === 'circle' || n.kind === 'rect' || n.kind === 'polygon') && !n.id && (n.opacity === undefined || n.opacity >= 1);
}

function sameDash(a: number[] | undefined, b: number[] | undefined): boolean {
  if (a === b) return true;
  if (!a || !b || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

function sameDataAttr(a: Record<string, string> | undefined, b: Record<string, string> | undefined): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  const keys = Object.keys(a);
  if (keys.length !== Object.keys(b).length) return false;
  for (const k of keys) if (a[k] !== b[k]) return false;
  return true;
}

/** Whether two marks can stand in one group: same shape, and everything but place and size the same. */
function sharesGroup(a: PlainMark, b: PlainMark): boolean {
  return (
    a.kind === b.kind &&
    a.fill === b.fill &&
    a.fillOpacity === b.fillOpacity &&
    a.stroke === b.stroke &&
    a.strokeWidth === b.strokeWidth &&
    a.strokeOpacity === b.strokeOpacity &&
    a.strokeLinecap === b.strokeLinecap &&
    a.strokeLinejoin === b.strokeLinejoin &&
    a.clipId === b.clipId &&
    sameDash(a.strokeDasharray, b.strokeDasharray) &&
    sameDataAttr(a.dataAttr, b.dataAttr)
  );
}

/** A mark with only its own place and size (its group carries the rest). */
function bareMark(n: PlainMark): string {
  switch (n.kind) {
    case 'circle':
      return `<circle cx="${fmt(n.cx)}" cy="${fmt(n.cy)}" r="${fmt(n.r)}"/>`;
    case 'rect':
      return `<rect x="${fmt(n.x)}" y="${fmt(n.y)}" width="${fmt(n.width)}" height="${fmt(n.height)}"${n.rx ? ` rx="${fmt(n.rx)}"` : ''}${n.ry ? ` ry="${fmt(n.ry)}"` : ''}/>`;
    case 'polygon':
      return `<polygon points="${n.points.map(([x, y]) => `${fmt(x)},${fmt(y)}`).join(' ')}"/>`;
  }
}

/** The nodes of a layer or group as SVG text, long runs of like marks grouped (see {@link SVG_DENSE_RUN}). */
function renderNodes(
  nodes: readonly SceneNode[],
  indent: string,
  opts: ResolvedSvgOptions,
  defaultFontFamily: string,
  ctx: SvgRenderContext,
): string[] {
  const out: string[] = [];
  const sep = opts.pretty ? '\n' : '';
  const inner = opts.pretty ? indent + '  ' : '';
  let i = 0;
  while (i < nodes.length) {
    const first = nodes[i]!;
    if (nodes.length - i >= SVG_DENSE_RUN && isPlainMark(first) && !(first.kind === 'polygon' && first.points.length === 0)) {
      let j = i + 1;
      while (j < nodes.length) {
        const next = nodes[j]!;
        if (!isPlainMark(next) || !sharesGroup(first, next) || (next.kind === 'polygon' && next.points.length === 0)) break;
        j++;
      }
      if (j - i >= SVG_DENSE_RUN) {
        const clip = first.clipId ? ` clip-path="url(#${opts.idPrefix}${escapeXmlAttr(first.clipId)})"` : '';
        const head = `${indent}<g ${serializeStyleAttrs(ctx, first, first.kind === 'circle' ? '#111114' : 'none')}${clip}${serializeDataAttrs(ctx, first.dataAttr)}>`;
        const marks: string[] = new Array(j - i);
        for (let k = i; k < j; k++) marks[k - i] = inner + bareMark(nodes[k] as PlainMark);
        out.push(`${head}${sep}${marks.join(sep)}${sep}${indent}</g>`);
        i = j;
        continue;
      }
    }
    const text = renderNode(first, indent, opts, defaultFontFamily, ctx);
    if (text.length > 0) out.push(text);
    i++;
  }
  return out;
}

function renderNode(
  node: SceneNode,
  indent: string,
  opts: ResolvedSvgOptions,
  defaultFontFamily: string,
  ctx: SvgRenderContext,
): string {
  const idAttr = node.id ? ` id="${escapeXmlAttr(node.id)}"` : '';
  const dataAttrs = serializeDataAttrs(ctx, node.dataAttr);

  switch (node.kind) {
    case 'rect': {
      const clip = node.clipId ? ` clip-path="url(#${opts.idPrefix}${escapeXmlAttr(node.clipId)})"` : '';
      const rx = node.rx ? ` rx="${fmt(node.rx)}"` : '';
      const ry = node.ry ? ` ry="${fmt(node.ry)}"` : '';
      return `${indent}<rect${idAttr} x="${fmt(node.x)}" y="${fmt(node.y)}" width="${fmt(node.width)}" height="${fmt(node.height)}"${rx}${ry} ${serializeStyleAttrs(ctx, node, 'none')}${clip}${dataAttrs}/>`;
    }
    case 'line': {
      const clip = node.clipId ? ` clip-path="url(#${opts.idPrefix}${escapeXmlAttr(node.clipId)})"` : '';
      return `${indent}<line${idAttr} x1="${fmt(node.x1)}" y1="${fmt(node.y1)}" x2="${fmt(node.x2)}" y2="${fmt(node.y2)}" ${serializeStyleAttrs(ctx, node, 'none')}${clip}${dataAttrs}/>`;
    }
    case 'circle': {
      const clip = node.clipId ? ` clip-path="url(#${opts.idPrefix}${escapeXmlAttr(node.clipId)})"` : '';
      return `${indent}<circle${idAttr} cx="${fmt(node.cx)}" cy="${fmt(node.cy)}" r="${fmt(node.r)}" ${serializeStyleAttrs(ctx, node, '#111114')}${clip}${dataAttrs}/>`;
    }
    case 'polyline': {
      if (node.points.length === 0) return '';
      const clip = node.clipId ? ` clip-path="url(#${opts.idPrefix}${escapeXmlAttr(node.clipId)})"` : '';
      const pts = node.points.map(([x, y]) => `${fmt(x)},${fmt(y)}`).join(' ');
      return `${indent}<polyline${idAttr} points="${pts}" ${serializeStyleAttrs(ctx, node, 'none')}${clip}${dataAttrs}/>`;
    }
    case 'polygon': {
      if (node.points.length === 0) return '';
      const clip = node.clipId ? ` clip-path="url(#${opts.idPrefix}${escapeXmlAttr(node.clipId)})"` : '';
      const pts = node.points.map(([x, y]) => `${fmt(x)},${fmt(y)}`).join(' ');
      return `${indent}<polygon${idAttr} points="${pts}" ${serializeStyleAttrs(ctx, node, 'none')}${clip}${dataAttrs}/>`;
    }
    case 'path': {
      if (node.commands.length === 0) return '';
      const clip = node.clipId ? ` clip-path="url(#${opts.idPrefix}${escapeXmlAttr(node.clipId)})"` : '';
      const d = serializePathCommands(node.commands);
      return `${indent}<path${idAttr} d="${d}" ${serializeStyleAttrs(ctx, node, 'none')}${clip}${dataAttrs}/>`;
    }
    case 'text': {
      // Text is NEVER wrapped in superfluous clipPath so Illustrator/Figma keep it cleanly editable.
      const sizeAttr = (pt: number): string => (opts.fontSizeMode === 'pt' ? `${fmt(pt)}pt` : fmt(pt * PT_TO_MM));
      const fontSizeAttr = sizeAttr(node.fontSizePt);
      const scripts = isFormattedText(node.text);
      // `dominant-baseline` would centre each small run on its own, so such labels get a plain baseline.
      const baselineEm = scripts ? BASELINE_EM[node.dominantBaseline ?? 'auto'] ?? 0 : 0;
      const attrs: string[] = [
        `x="${fmt(node.x)}"`,
        `y="${fmt(node.y + baselineEm * node.fontSizePt * PT_TO_MM)}"`,
        `font-family="${escapeXmlAttr(node.fontFamily ?? defaultFontFamily)}"`,
        `font-size="${fontSizeAttr}"`,
      ];
      if (node.fontWeight && node.fontWeight !== 'normal' && node.fontWeight !== 400) {
        attrs.push(`font-weight="${node.fontWeight}"`);
      }
      if (node.fontStyle && node.fontStyle !== 'normal') {
        attrs.push(`font-style="${node.fontStyle}"`);
      }
      if (node.underline) attrs.push('text-decoration="underline"');
      attrs.push(`fill="${escapeXmlAttr(node.fill ?? '#111114')}"`);
      if (node.opacity !== undefined && node.opacity < 1) {
        attrs.push(`opacity="${fmt(node.opacity)}"`);
      }
      if (node.textAnchor && node.textAnchor !== 'start') {
        attrs.push(`text-anchor="${node.textAnchor}"`);
      }
      if (!scripts && node.dominantBaseline && node.dominantBaseline !== 'auto') {
        attrs.push(`dominant-baseline="${node.dominantBaseline}"`);
      }
      if (node.rotateDeg && Math.abs(node.rotateDeg) > 1e-6) {
        attrs.push(`transform="rotate(${fmt(node.rotateDeg)} ${fmt(node.x)} ${fmt(node.y)})"`);
      }
      return `${indent}<text${idAttr} ${attrs.join(' ')}${dataAttrs}>${scripts ? scriptSpans(node.text, node.fontSizePt, sizeAttr) : escapeXmlText(node.text)}</text>`;
    }
    case 'image': {
      if (!(node.pixelWidth > 0 && node.pixelHeight > 0 && node.width > 0 && node.height > 0)) return '';
      const src = node.sourceRect ?? { x: 0, y: 0, width: node.pixelWidth, height: node.pixelHeight };
      if (!(src.width > 0 && src.height > 0)) return '';
      const kx = node.width / src.width;
      const ky = node.height / src.height;
      const ix = node.x - src.x * kx;
      const iy = node.y - src.y * ky;
      const iw = node.pixelWidth * kx;
      const ih = node.pixelHeight * ky;
      const href = opts.resolveImageHref?.(node) ?? node.href;
      const opacity = node.opacity !== undefined && node.opacity < 1 ? ` opacity="${fmt(node.opacity)}"` : '';
      const clip = node.clipId ? ` clip-path="url(#${opts.idPrefix}${escapeXmlAttr(node.clipId)})"` : '';
      const cropped =
        src.x > 1e-6 ||
        src.y > 1e-6 ||
        src.x + src.width < node.pixelWidth - 1e-6 ||
        src.y + src.height < node.pixelHeight - 1e-6;
      // Linear levels: the same straight-line map on R, G and B, in sRGB (as stored).
      const lin = pictureLevelsLinear(node.levels);
      let levelsDef = '';
      let levelsAttr = '';
      if (lin) {
        ctx.imageSeq += 1;
        const fid = `${opts.idPrefix}${node.id ? node.id.replace(/[^a-zA-Z0-9_-]/g, '_') : 'img'}-levels-${ctx.imageSeq}`;
        const fn = (c: string) => `<feFunc${c} type="linear" slope="${fmt(lin.slope)}" intercept="${fmt(lin.intercept)}"/>`;
        levelsDef = `<filter id="${fid}" x="0" y="0" width="1" height="1" color-interpolation-filters="sRGB"><feComponentTransfer>${fn('R')}${fn('G')}${fn('B')}</feComponentTransfer></filter>`;
        levelsAttr = ` filter="url(#${fid})"`;
      }
      const imageEl = (extra: string) =>
        `<image x="${fmt(ix)}" y="${fmt(iy)}" width="${fmt(iw)}" height="${fmt(ih)}" preserveAspectRatio="none" xlink:href="${escapeXmlAttr(href)}"${levelsAttr}${extra}/>`;
      if (!cropped && !lin) {
        return `${indent}${imageEl(`${idAttr}${opacity}${clip}${dataAttrs}`)}`;
      }
      ctx.imageSeq += 1;
      const cropId = `${opts.idPrefix}${node.id ? node.id.replace(/[^a-zA-Z0-9_-]/g, '_') : 'img'}-crop-${ctx.imageSeq}`;
      if (!cropped) return `${indent}<g${idAttr}${opacity}${clip}${dataAttrs}>${levelsDef}${imageEl('')}</g>`;
      if (!lin) {
        return `${indent}<g${idAttr}${opacity}${clip}${dataAttrs}><clipPath id="${cropId}"><rect x="${fmt(node.x)}" y="${fmt(node.y)}" width="${fmt(node.width)}" height="${fmt(node.height)}"/></clipPath>${imageEl(` clip-path="url(#${cropId})"`)}</g>`;
      }
      // The levels filter goes on the image, the crop on a group around it (so the filter
      // region is the whole image and the crop edge stays sharp).
      return `${indent}<g${idAttr}${opacity}${clip}${dataAttrs}><clipPath id="${cropId}"><rect x="${fmt(node.x)}" y="${fmt(node.y)}" width="${fmt(node.width)}" height="${fmt(node.height)}"/></clipPath>${levelsDef}<g clip-path="url(#${cropId})">${imageEl('')}</g></g>`;
    }
    case 'vector': {
      ctx.imageSeq += 1;
      const prefix = `${opts.idPrefix}${node.id ? node.id.replace(/[^a-zA-Z0-9_-]/g, '_') : 'vec'}-v${ctx.imageSeq}`;
      return vectorNodeToSvg(node, { idPrefix: prefix, indent, resolveImageHref: opts.resolveImageHref, pieceIds: opts.pieceIds?.(node) === true });
    }
    case 'group': {
      const attrs: string[] = [];
      if (node.className) attrs.push(`class="${escapeXmlAttr(node.className)}"`);
      if (
        (node.translateX && Math.abs(node.translateX) > 1e-6) ||
        (node.translateY && Math.abs(node.translateY) > 1e-6)
      ) {
        attrs.push(`transform="translate(${fmt(node.translateX ?? 0)} ${fmt(node.translateY ?? 0)})"`);
      }
      if (node.clipId) {
        attrs.push(`clip-path="url(#${opts.idPrefix}${escapeXmlAttr(node.clipId)})"`);
      }
      if (node.opacity !== undefined && node.opacity < 1) {
        attrs.push(`opacity="${fmt(node.opacity)}"`);
      }
      const attrStr = attrs.length > 0 ? ' ' + attrs.join(' ') : '';
      const childIndent = opts.pretty ? indent + '  ' : '';
      const sep = opts.pretty ? '\n' : '';
      const inner = renderNodes(node.children, childIndent, opts, defaultFontFamily, ctx).join(sep);
      if (!inner) return '';
      return `${indent}<g${idAttr}${attrStr}${dataAttrs}>${sep}${inner}${sep}${indent}</g>`;
    }
  }
}

/**
 * Render a `SceneDocument` to a deterministic, Illustrator/Figma/Inkscape-clean SVG string.
 */
export function renderSceneToSvg(doc: SceneDocument, options: SvgRenderOptions = {}): string {
  const opts: ResolvedSvgOptions = {
    xmlDeclaration: options.xmlDeclaration ?? true,
    pretty: options.pretty ?? true,
    fontSizeMode: options.fontSizeMode ?? 'mm-unitless',
    svgClassName: options.svgClassName ?? '',
    includeEmptyLayers: options.includeEmptyLayers ?? false,
    resolveImageHref: options.resolveImageHref,
    pieceIds: options.pieceIds,
    idPrefix: (options.idPrefix ?? '').replace(/[^a-zA-Z0-9_-]/g, '_'),
  };
  const ctx: SvgRenderContext = { imageSeq: 0 };
  const xlinkNs = sceneHasImages(doc) ? ' xmlns:xlink="http://www.w3.org/1999/xlink"' : '';

  const nl = opts.pretty ? '\n' : '';
  const i1 = opts.pretty ? '  ' : '';
  const i2 = opts.pretty ? '    ' : '';
  const defaultFont = doc.defaultFontFamily ?? 'Arial, Helvetica, sans-serif';

  const lines: string[] = [];
  if (opts.xmlDeclaration) {
    lines.push('<?xml version="1.0" encoding="UTF-8"?>');
  }

  const classAttr = opts.svgClassName ? ` class="${escapeXmlAttr(opts.svgClassName)}"` : '';
  lines.push(
    `<svg xmlns="http://www.w3.org/2000/svg"${xlinkNs} width="${fmt(doc.widthMm)}mm" height="${fmt(doc.heightMm)}mm" viewBox="0 0 ${fmt(doc.widthMm)} ${fmt(doc.heightMm)}"${classAttr}>`,
  );

  if (doc.metadata?.title) {
    lines.push(`${i1}<title>${escapeXmlText(doc.metadata.title)}</title>`);
  }

  // Only emit clipPath defs actually referenced by non-text geometry
  if (doc.clips && doc.clips.length > 0) {
    lines.push(`${i1}<defs>`);
    for (const c of doc.clips) {
      lines.push(
        `${i2}<clipPath id="${opts.idPrefix}${escapeXmlAttr(c.id)}"><rect x="${fmt(c.x)}" y="${fmt(c.y)}" width="${fmt(c.width)}" height="${fmt(c.height)}"/></clipPath>`,
      );
    }
    lines.push(`${i1}</defs>`);
  }

  for (const layer of doc.layers) {
    if (layer.nodes.length === 0 && !opts.includeEmptyLayers) continue;
    const layerId = layer.id.startsWith('layer-') ? layer.id : `layer-${layer.id}`;
    const inner = renderNodes(layer.nodes, i2, opts, defaultFont, ctx);
    if (inner.length === 0 && !opts.includeEmptyLayers) continue;
    lines.push(`${i1}<g id="${escapeXmlAttr(layerId)}">`);
    if (inner.length > 0) {
      lines.push(inner.join(nl));
    }
    lines.push(`${i1}</g>`);
  }

  lines.push('</svg>');
  return lines.join(nl) + '\n';
}
