/**
 * Writes a `SceneVectorNode` (an imported diagram placed in a panel) as an SVG fragment.
 *
 * The fragment is a single `<g>` that maps the drawing's `sourceRect ?? viewBox` onto the node's
 * millimetre rectangle with one `matrix(...)` transform (non-uniform scale allowed — fitting is
 * the caller's job), clips to that rectangle and keeps everything vector: paths, live text,
 * gradients, clip paths, embedded PNG/JPEG pictures.
 *
 * Gradient / clip ids are prefixed with `idPrefix` so several diagrams can coexist in one HTML
 * page. The root `<svg>` that embeds the fragment must declare `xmlns:xlink`.
 *
 * Output is deterministic: fixed 3-decimal coordinates (6 decimals for the linear part of
 * matrices so millimetre mappings do not drift over a full page).
 */

import type { PathCommand, SceneVectorNode } from './types.js';
import type { Matrix2D, VectorClip, VectorItem, VectorPaint, VectorStroke } from './vector.js';
import { pushAll } from '../math/spread-safe.js';

export interface VectorSvgExportOptions {
  /** Prefix for generated ids; must be unique per call within one document. */
  idPrefix: string;
  /** Indentation of the outer `<g>` (each nesting level adds two spaces). */
  indent?: string;
  /** On screen only: a short address in place of a picture's own `data:` text. */
  resolveImageHref?: (picture: { href: string }) => string | undefined;
  /** On screen only: each path, text and picture says which piece of the drawing it is (`data-piece`). */
  pieceIds?: boolean;
}

function fmt(n: number): string {
  if (!Number.isFinite(n)) return '0';
  const rounded = Math.abs(n) < 1e-6 ? 0 : Math.round(n * 1000) / 1000;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(3).replace(/\.?0+$/, '');
}

/** Higher precision for scale / rotation components. */
function fmtLinear(n: number): string {
  if (!Number.isFinite(n)) return '0';
  const rounded = Math.abs(n) < 1e-9 ? 0 : Math.round(n * 1e6) / 1e6;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(6).replace(/\.?0+$/, '');
}

function fmtMatrix(m: Matrix2D): string {
  return `matrix(${fmtLinear(m[0])} ${fmtLinear(m[1])} ${fmtLinear(m[2])} ${fmtLinear(m[3])} ${fmt(m[4])} ${fmt(m[5])})`;
}

function escAttr(v: string): string {
  return v
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
    .replace(/\t/g, '&#9;')
    .replace(/\n/g, '&#10;')
    .replace(/\r/g, '&#13;');
}

function escText(v: string): string {
  // Characters not allowed in XML 1.0 are dropped.
  return v
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function isIdentity(m: Matrix2D | undefined): boolean {
  if (!m) return true;
  return (
    Math.abs(m[0] - 1) < 1e-12 &&
    Math.abs(m[1]) < 1e-12 &&
    Math.abs(m[2]) < 1e-12 &&
    Math.abs(m[3] - 1) < 1e-12 &&
    Math.abs(m[4]) < 1e-12 &&
    Math.abs(m[5]) < 1e-12
  );
}

function transformAttr(m: Matrix2D | undefined): string {
  return m && !isIdentity(m) && m.every(Number.isFinite) ? ` transform="${fmtMatrix(m)}"` : '';
}

/** `#rgb` / `#rrggbb` (any case) → `#rrggbb`; anything else → black. */
function safeColor(c: string): string {
  const t = (c ?? '').trim().toLowerCase();
  if (/^#[0-9a-f]{6}$/.test(t)) return t;
  if (/^#[0-9a-f]{3}$/.test(t)) return `#${t[1]}${t[1]}${t[2]}${t[2]}${t[3]}${t[3]}`;
  return '#000000';
}

function opacityAttr(name: string, v: number | undefined): string {
  if (v === undefined || !Number.isFinite(v) || v >= 1) return '';
  return ` ${name}="${fmt(Math.max(0, v))}"`;
}

function pathData(commands: readonly PathCommand[]): string {
  const parts: string[] = [];
  for (const c of commands) {
    switch (c.op) {
      case 'M':
        parts.push(`M${fmt(c.x)} ${fmt(c.y)}`);
        break;
      case 'L':
        parts.push(`L${fmt(c.x)} ${fmt(c.y)}`);
        break;
      case 'C':
        parts.push(`C${fmt(c.x1)} ${fmt(c.y1)} ${fmt(c.x2)} ${fmt(c.y2)} ${fmt(c.x)} ${fmt(c.y)}`);
        break;
      case 'Q':
        parts.push(`Q${fmt(c.x1)} ${fmt(c.y1)} ${fmt(c.x)} ${fmt(c.y)}`);
        break;
      case 'Z':
        parts.push('Z');
        break;
    }
  }
  return parts.join(' ');
}

function sanitizePrefix(p: string): string {
  const cleaned = (p ?? '').replace(/[^A-Za-z0-9_-]/g, '_');
  return /^[A-Za-z_]/.test(cleaned) ? cleaned : `v${cleaned}`;
}

class Writer {
  readonly defs: string[] = [];
  private seq = 0;
  constructor(
    private readonly prefix: string,
    private readonly defsIndent: string,
    private readonly resolveImageHref?: VectorSvgExportOptions['resolveImageHref'],
    private readonly pieceIds = false,
  ) {}

  nextId(kind: string): string {
    this.seq += 1;
    return `${this.prefix}-${kind}${this.seq}`;
  }

  /** Returns the attribute value for a paint (`#rrggbb` or `url(#id)`), emitting gradient defs. */
  paint(p: VectorPaint): string {
    if (p.type === 'solid') return safeColor(p.color);
    const id = this.nextId('g');
    const ind = this.defsIndent;
    const common = `id="${id}" gradientUnits="userSpaceOnUse"${p.transform && !isIdentity(p.transform) ? ` gradientTransform="${fmtMatrix(p.transform)}"` : ''}${p.spread && p.spread !== 'pad' ? ` spreadMethod="${p.spread}"` : ''}`;
    const open =
      p.type === 'linear'
        ? `<linearGradient ${common} x1="${fmt(p.x1)}" y1="${fmt(p.y1)}" x2="${fmt(p.x2)}" y2="${fmt(p.y2)}">`
        : `<radialGradient ${common} cx="${fmt(p.cx)}" cy="${fmt(p.cy)}" r="${fmt(p.r)}"${p.fx !== undefined ? ` fx="${fmt(p.fx)}"` : ''}${p.fy !== undefined ? ` fy="${fmt(p.fy)}"` : ''}>`;
    const stops = p.stops.map((s) => {
      const off = Math.max(0, Math.min(1, Number.isFinite(s.offset) ? s.offset : 0));
      return `<stop offset="${Math.round(off * 10000) / 10000}" stop-color="${safeColor(s.color)}"${opacityAttr('stop-opacity', s.opacity)}/>`;
    });
    this.defs.push(`${ind}${open}${stops.join('')}</${p.type === 'linear' ? 'linearGradient' : 'radialGradient'}>`);
    return `url(#${id})`;
  }

  clip(c: VectorClip): string {
    const id = this.nextId('c');
    this.defs.push(
      `${this.defsIndent}<clipPath id="${id}" clipPathUnits="userSpaceOnUse"><path d="${pathData(c.commands)}"${transformAttr(c.transform)}${c.fillRule === 'evenodd' ? ' clip-rule="evenodd"' : ''}/></clipPath>`,
    );
    return id;
  }

  strokeAttrs(s: VectorStroke | null | undefined): string {
    if (!s || !(s.width > 0)) return '';
    let out = ` stroke="${escAttr(this.paint(s.paint))}" stroke-width="${fmt(s.width)}"`;
    out += opacityAttr('stroke-opacity', s.opacity);
    if (s.lineCap && s.lineCap !== 'butt') out += ` stroke-linecap="${s.lineCap}"`;
    if (s.lineJoin && s.lineJoin !== 'miter') out += ` stroke-linejoin="${s.lineJoin}"`;
    if (s.miterLimit !== undefined && Number.isFinite(s.miterLimit) && s.miterLimit !== 4) out += ` stroke-miterlimit="${fmt(Math.max(1, s.miterLimit))}"`;
    if (s.dash && s.dash.length && s.dash.some((d) => d > 0)) {
      out += ` stroke-dasharray="${s.dash.map((d) => fmt(Math.max(0, d))).join(' ')}"`;
      if (s.dashOffset) out += ` stroke-dashoffset="${fmt(s.dashOffset)}"`;
    }
    return out;
  }

  items(items: readonly VectorItem[], indent: string, out: string[], depth: number): void {
    if (depth > 300) return;
    for (const it of items) this.item(it, indent, out, depth);
  }

  item(it: VectorItem, indent: string, out: string[], depth: number): void {
    const piece = this.pieceIds && it.piece !== undefined && it.type !== 'group' ? ` data-piece="${escAttr(it.piece)}"` : '';
    const common = `${transformAttr(it.transform)}${opacityAttr('opacity', it.opacity)}${piece}`;
    switch (it.type) {
      case 'path': {
        if (!it.commands.length) return;
        const fill = it.fill ? escAttr(this.paint(it.fill)) : 'none';
        let attrs = ` fill="${fill}"`;
        if (it.fill) {
          attrs += opacityAttr('fill-opacity', it.fillOpacity);
          if (it.fillRule === 'evenodd') attrs += ' fill-rule="evenodd"';
        }
        attrs += this.strokeAttrs(it.stroke);
        if (!it.fill && !(it.stroke && it.stroke.width > 0)) return;
        out.push(`${indent}<path d="${pathData(it.commands)}"${attrs}${common}/>`);
        return;
      }
      case 'text': {
        if (!it.text || !(it.fontSize > 0)) return;
        const fill = it.fill === null ? 'none' : it.fill ? escAttr(this.paint(it.fill)) : '#000000';
        let attrs = ` x="${fmt(it.x)}" y="${fmt(it.y)}" font-size="${fmt(it.fontSize)}"`;
        if (it.fontFamily) attrs += ` font-family="${escAttr(it.fontFamily)}"`;
        if (it.fontWeight === 'bold') attrs += ' font-weight="bold"';
        if (it.fontStyle === 'italic') attrs += ' font-style="italic"';
        if (it.anchor && it.anchor !== 'start') attrs += ` text-anchor="${it.anchor}"`;
        attrs += ` fill="${fill}"${opacityAttr('fill-opacity', it.fillOpacity)}`;
        if (/^\s|\s$|\s\s/.test(it.text)) attrs += ' xml:space="preserve"';
        out.push(`${indent}<text${attrs}${common}>${escText(it.text)}</text>`);
        return;
      }
      case 'image': {
        if (!it.href || !/^data:image\/(png|jpeg);base64,/i.test(it.href.slice(0, 32))) return;
        if (!(it.width > 0) || !(it.height > 0)) return;
        out.push(
          `${indent}<image x="${fmt(it.x)}" y="${fmt(it.y)}" width="${fmt(it.width)}" height="${fmt(it.height)}" preserveAspectRatio="none" xlink:href="${escAttr(this.resolveImageHref?.(it) ?? it.href)}"${common}/>`,
        );
        return;
      }
      case 'group': {
        if (!it.items.length) return;
        const inner: string[] = [];
        this.items(it.items, `${indent}  `, inner, depth + 1);
        if (!inner.length) return;
        const clip = it.clip && it.clip.commands.length ? ` clip-path="url(#${this.clip(it.clip)})"` : '';
        pushAll(out, [`${indent}<g${common}${clip}>`], inner, [`${indent}</g>`]);
        return;
      }
    }
  }
}

/**
 * SVG fragment (`<g>…</g>`) drawing `node.drawing` into the node's millimetre rectangle.
 * Returns an empty group when the node or its source rectangle is degenerate.
 */
export function vectorNodeToSvg(node: SceneVectorNode, options: VectorSvgExportOptions): string {
  const prefix = sanitizePrefix(options.idPrefix);
  const ind = options.indent ?? '';
  const i1 = `${ind}  `;
  const i2 = `${ind}    `;
  const i3 = `${ind}      `;
  const outerAttrs: string[] = [];
  if (node.id) outerAttrs.push(`id="${escAttr(node.id)}"`);
  if (node.clipId) outerAttrs.push(`clip-path="url(#${escAttr(node.clipId)})"`);
  if (node.dataAttr) {
    for (const k of Object.keys(node.dataAttr).sort()) {
      outerAttrs.push(`data-${k.replace(/[^a-zA-Z0-9_-]/g, '-')}="${escAttr(node.dataAttr[k])}"`);
    }
  }
  const open = `${ind}<g${outerAttrs.length ? ` ${outerAttrs.join(' ')}` : ''}`;
  const src = node.sourceRect ?? node.drawing.viewBox;
  const ok =
    src &&
    [src.x, src.y, src.width, src.height, node.x, node.y, node.width, node.height].every(Number.isFinite) &&
    src.width > 0 &&
    src.height > 0 &&
    node.width > 0 &&
    node.height > 0;
  if (!ok || (node.opacity !== undefined && node.opacity <= 0)) return `${open}/>`;
  const sx = node.width / src.width;
  const sy = node.height / src.height;
  const map: Matrix2D = [sx, 0, 0, sy, node.x - src.x * sx, node.y - src.y * sy];
  const w = new Writer(prefix, i2, options.resolveImageHref, options.pieceIds === true);
  const body: string[] = [];
  w.items(node.drawing.items, i3, body, 0);
  const clipId = `${prefix}-clip`;
  const lines: string[] = [`${open}>`];
  lines.push(`${i1}<defs>`);
  lines.push(
    `${i2}<clipPath id="${clipId}"><rect x="${fmt(node.x)}" y="${fmt(node.y)}" width="${fmt(node.width)}" height="${fmt(node.height)}"/></clipPath>`,
  );
  pushAll(lines, w.defs);
  lines.push(`${i1}</defs>`);
  lines.push(`${i1}<g clip-path="url(#${clipId})"${opacityAttr('opacity', node.opacity)}>`);
  lines.push(`${i2}<g transform="${fmtMatrix(map)}">`);
  for (const l of body) lines.push(l);
  lines.push(`${i2}</g>`);
  lines.push(`${i1}</g>`);
  lines.push(`${ind}</g>`);
  return lines.join('\n');
}
