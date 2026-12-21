/**
 * PostScript (EPS body) writer for imported vector diagrams (`SceneVectorNode`).
 *
 * Same geometry as the PDF writer (`vector-pdf.ts`): page flip × node placement × item
 * transforms via `concat`, real Bézier paths (`moveto lineto curveto closepath`), `fill` /
 * `eofill` / `stroke`, group clip paths via `clip` / `eoclip newpath`, full stroke state
 * (`setlinewidth setlinecap setlinejoin setmiterlimit setdash`) in the transformed user space.
 *
 * PostScript has no alpha: like eps.ts, every colour is blended over white with its effective
 * opacity (item × group × node × fill/stroke opacity). Embedded pictures are painted opaque.
 *
 * Gradients: written as PostScript Level 3 smooth shading (`shfill` with ShadingType 2 axial /
 * 3 radial dictionaries, stitched Type 2/3 functions) clipped to the path — exact and compact.
 * When any gradient is painted the result reports `languageLevel: 3` so the EPS header can
 * declare `%%LanguageLevel: 3`; otherwise the output is plain Level 2. Gradient stop colours
 * are blended over white with their stop opacity; spread reflect/repeat is painted as pad.
 * Gradient strokes and gradient text use the mean stop colour.
 *
 * Text: standard-14 Helvetica / Times / Courier families (re-encoded to ISOLatin1Encoding,
 * defined once at the start of the returned code), drawn with an upright text matrix
 * (`translate 1 -1 scale`); middle / end anchoring uses the exact `stringwidth`. Strings are
 * Latin-1 with octal escapes; characters outside Latin-1 are transliterated or become `?`.
 *
 * Pure TypeScript, no DOM, no Node builtins.
 */

import {
  MM_TO_PT,
  multiplyMatrix2D,
  type Matrix2D,
  type SceneVectorNode,
  type VectorGroupItem,
  type VectorImageItem,
  type VectorItem,
  type VectorPathItem,
  type VectorStroke,
  type VectorTextItem,
} from '@sigcurve/stat-core';
import {
  activeStroke,
  clamp01,
  effectiveFill,
  flatPaintColor,
  fmtVecMatrix,
  fmtVecNum,
  isIdentityMatrix,
  isUsableMatrix,
  pathCommandsToOps,
  resolveVectorPaint,
  shadingDictionaryWithStops,
  standardFontName,
  strokeGeometry,
  vectorPlacementMatrix,
  type PathOpNames,
  type PdfImageRequest,
  type PdfShading,
} from './vector-pdf.js';

export interface VectorPostScriptOptions {
  pageHeightPt: number;
  offsetXMm: number;
  offsetYMm: number;
  parentOpacity: number;
  /**
   * Code that paints the picture into the unit square, PDF/PostScript image convention (the
   * picture's first row at the top, v = 1). Supplied by the caller (EPS writer).
   */
  imageToPostScript: (req: PdfImageRequest, unitSquareProc: true) => string;
}

const PS_PATH_OPS: PathOpNames = { move: 'moveto', line: 'lineto', curve: 'curveto', close: 'closepath' };

/** Blend a colour over white (PostScript has no alpha). */
function psColor(rgb: readonly [number, number, number], alpha: number): string {
  const a = clamp01(alpha);
  return `${rgb.map((c) => fmtVecNum(clamp01(c) * a + (1 - a))).join(' ')} setrgbcolor`;
}

const PS_TRANSLIT: Record<string, string> = {
  '\u2212': '-',
  '\u2010': '-',
  '\u2011': '-',
  '\u2013': '-',
  '\u2014': '-',
  '\u2018': "'",
  '\u2019': "'",
  '\u201a': ',',
  '\u201c': '"',
  '\u201d': '"',
  '\u201e': '"',
  '\u2026': '...',
  '\u2022': '\u00b7',
  '\u2264': '<=',
  '\u2265': '>=',
  '\u2260': '!=',
  '\u2248': '~',
  '\u221e': 'inf',
  '\u2032': "'",
  '\u2033': '"',
  '\u03bc': '\u00b5',
  '\u03b1': 'alpha',
  '\u03b2': 'beta',
  '\u03b3': 'gamma',
  '\u03b4': 'delta',
  '\u0394': 'Delta',
  '\u03b5': 'epsilon',
  '\u03b7': 'eta',
  '\u03b8': 'theta',
  '\u03ba': 'kappa',
  '\u03bb': 'lambda',
  '\u03c0': 'pi',
  '\u03c1': 'rho',
  '\u03c3': 'sigma',
  '\u03a3': 'Sigma',
  '\u03c4': 'tau',
  '\u03c6': 'phi',
  '\u03c7': 'chi',
  '\u03c8': 'psi',
  '\u03c9': 'omega',
  '\u03a9': 'Ohm',
  '\u2126': 'Ohm',
  '\u20ac': 'EUR',
  '\u2122': 'TM',
};

const SUPERSCRIPTS: Record<string, string> = {
  '\u2070': '0',
  '\u00b9': '1',
  '\u00b2': '2',
  '\u00b3': '3',
  '\u2074': '4',
  '\u2075': '5',
  '\u2076': '6',
  '\u2077': '7',
  '\u2078': '8',
  '\u2079': '9',
  '\u207a': '+',
  '\u207b': '-',
  '\u207f': 'n',
};

const SUBSCRIPTS: Record<string, string> = {
  '\u2080': '0',
  '\u2081': '1',
  '\u2082': '2',
  '\u2083': '3',
  '\u2084': '4',
  '\u2085': '5',
  '\u2086': '6',
  '\u2087': '7',
  '\u2088': '8',
  '\u2089': '9',
  '\u208a': '+',
  '\u208b': '-',
  '\u208d': '(',
  '\u208e': ')',
};

/**
 * Escape text as the body of a PostScript string literal for an ISOLatin1Encoding font:
 * printable ASCII as is (`\`, `(`, `)` escaped), Latin-1 as octal escapes, superscript runs
 * that are not all Latin-1 (`¹²³`) as `^…`, subscripts as plain digits, common symbols
 * transliterated, anything else `?`.
 */
export function encodePsLatin1(text: string): string {
  const sup = /[\u2070\u00b9\u00b2\u00b3\u2074-\u2079\u207a\u207b\u207f]+/g;
  let mapped = text.replace(sup, (run) =>
    /^[\u00b9\u00b2\u00b3]+$/.test(run) ? run : `^${[...run].map((c) => SUPERSCRIPTS[c] ?? c).join('')}`,
  );
  mapped = mapped.replace(/[\u2080-\u208e]/g, (c) => SUBSCRIPTS[c] ?? c);
  let out = '';
  for (const ch of mapped) {
    const s = PS_TRANSLIT[ch] ?? ch;
    for (const c of s) {
      const code = c.codePointAt(0) ?? 63;
      if (code === 0x5c || code === 0x28 || code === 0x29) out += `\\${c}`;
      else if (code >= 0x20 && code <= 0x7e) out += c;
      else if (code >= 0xa0 && code <= 0xff) out += `\\${code.toString(8).padStart(3, '0')}`;
      else if (code === 0x09 || code === 0x0a || code === 0x0d) out += ' ';
      else out += '?';
    }
  }
  return out;
}

/** PostScript shading dictionary (`shfill` operand) with stop colours blended over white. */
function psShadingDict(def: PdfShading, alphas: number[], fillAlpha: number): string {
  const stops = def.stops.map((s, i) => {
    const a = clamp01((alphas[i] ?? 1) * fillAlpha);
    return { offset: s.offset, components: s.color.map((c) => clamp01(c) * a + (1 - a)) };
  });
  return shadingDictionaryWithStops(def, '/DeviceRGB', stops);
}

interface PsCtx {
  out: string[];
  /** Standard font name → re-encoded font name. */
  fonts: Map<string, string>;
  usedLevel3: boolean;
  imageToPostScript: VectorPostScriptOptions['imageToPostScript'];
}

function psStrokeState(stroke: VectorStroke): string {
  const g = strokeGeometry(stroke);
  let s = `${fmtVecNum(g.width)} setlinewidth ${g.cap} setlinecap ${g.join} setlinejoin ${fmtVecNum(g.miterLimit)} setmiterlimit`;
  s += g.dash ? ` [${g.dash.map(fmtVecNum).join(' ')}] ${fmtVecNum(g.dashOffset)} setdash` : ' [] 0 setdash';
  return s;
}

function emitPsPath(ctx: PsCtx, item: VectorPathItem, opacity: number): void {
  const segs = pathCommandsToOps(item.commands ?? [], PS_PATH_OPS);
  if (!segs) return;
  const path = `newpath ${segs.join(' ')}`;
  const evenOdd = item.fillRule === 'evenodd';
  const fill = resolveVectorPaint(effectiveFill(item.fill));
  const fillAlphaBase = opacity * clamp01(item.fillOpacity ?? 1);
  const stroke = activeStroke(item.stroke);
  const strokeFlat = stroke ? flatPaintColor(stroke.paint) : null;
  const strokeAlpha = stroke && strokeFlat ? opacity * clamp01(stroke.opacity ?? 1) * strokeFlat.alpha : 0;
  const hasStroke = Boolean(stroke && strokeFlat && strokeAlpha > 0);
  const { out } = ctx;

  if (fill.kind === 'gradient' && fillAlphaBase > 0) {
    ctx.usedLevel3 = true;
    out.push('gsave');
    out.push(`${path} ${evenOdd ? 'eoclip' : 'clip'} newpath`);
    if (!isIdentityMatrix(fill.matrix)) out.push(`[${fmtVecMatrix(fill.matrix)}] concat`);
    out.push(`${psShadingDict(fill.shading, fill.stops.map((s) => s.alpha), fillAlphaBase)} shfill`);
    out.push('grestore');
  }

  const solidFill = fill.kind === 'solid' && fillAlphaBase * fill.alpha > 0 ? fill : null;
  if (!solidFill && !hasStroke) return;
  out.push('gsave');
  out.push(path);
  if (solidFill) {
    const paint = `${psColor(solidFill.rgb, fillAlphaBase * solidFill.alpha)} ${evenOdd ? 'eofill' : 'fill'}`;
    out.push(hasStroke ? `gsave ${paint} grestore` : paint);
  }
  if (hasStroke && stroke && strokeFlat) {
    out.push(`${psColor(strokeFlat.rgb, strokeAlpha)} ${psStrokeState(stroke)} stroke`);
  }
  out.push('grestore');
}

function emitPsText(ctx: PsCtx, item: VectorTextItem, opacity: number): void {
  const text = (item.text ?? '').replace(/[\r\n\t]+/g, ' ');
  if (!text.trim()) return;
  const size = item.fontSize;
  if (!Number.isFinite(size) || size <= 0) return;
  if (!Number.isFinite(item.x) || !Number.isFinite(item.y)) return;
  const color = flatPaintColor(effectiveFill(item.fill));
  if (!color) return;
  const alpha = opacity * clamp01(item.fillOpacity ?? 1) * color.alpha;
  if (alpha <= 0) return;
  const base = standardFontName(
    item.fontWeight === 'bold' ? 'bold' : 'normal',
    item.fontStyle === 'italic' ? 'italic' : 'normal',
    item.fontFamily,
  );
  let fontName = ctx.fonts.get(base);
  if (!fontName) {
    fontName = `SigCurveL1-${base}`;
    ctx.fonts.set(base, fontName);
  }
  const align = item.anchor === 'middle' ? 0.5 : item.anchor === 'end' ? 1 : 0;
  const str = `(${encodePsLatin1(text)})`;
  const show = align === 0 ? `${str} show` : `${str} dup stringwidth pop ${fmtVecNum(-align)} mul 0 rmoveto show`;
  ctx.out.push(
    `gsave ${psColor(color.rgb, alpha)} /${fontName} findfont ${fmtVecNum(size)} scalefont setfont ` +
      `${fmtVecNum(item.x)} ${fmtVecNum(item.y)} translate 1 -1 scale 0 0 moveto ${show} grestore`,
  );
}

function emitPsImage(ctx: PsCtx, item: VectorImageItem): void {
  if (!item.href) return;
  if (![item.x, item.y, item.width, item.height].every(Number.isFinite)) return;
  if (item.width <= 0 || item.height <= 0) return;
  const code = ctx.imageToPostScript(
    { href: item.href, mimeType: item.mimeType, pixelWidth: item.pixelWidth, pixelHeight: item.pixelHeight },
    true,
  );
  if (!code) return;
  ctx.out.push('gsave');
  // Unit square → item rect, first image row at the top (v = 1 → item.y).
  ctx.out.push(`[${fmtVecMatrix([item.width, 0, 0, -item.height, item.x, item.y + item.height])}] concat`);
  ctx.out.push(code);
  ctx.out.push('grestore');
}

function emitPsGroup(ctx: PsCtx, item: VectorGroupItem, opacity: number): void {
  let clipOps: string[] | null = null;
  if (item.clip) {
    const cm = item.clip.transform;
    if (cm && !isUsableMatrix(cm)) return;
    clipOps = pathCommandsToOps(item.clip.commands ?? [], PS_PATH_OPS, cm && !isIdentityMatrix(cm) ? cm : undefined);
    if (!clipOps) return; // empty clip path clips everything away
  }
  ctx.out.push('gsave');
  if (clipOps) ctx.out.push(`newpath ${clipOps.join(' ')} ${item.clip?.fillRule === 'evenodd' ? 'eoclip' : 'clip'} newpath`);
  for (const child of item.items ?? []) emitPsItem(ctx, child, opacity);
  ctx.out.push('grestore');
}

function emitPsItem(ctx: PsCtx, item: VectorItem, parentOpacity: number): void {
  const opacity = parentOpacity * clamp01(item.opacity ?? 1);
  if (opacity <= 0) return;
  const t = item.transform;
  const transformed = Boolean(t && !isIdentityMatrix(t));
  if (transformed && !isUsableMatrix(t as Matrix2D)) return;
  if (transformed) {
    ctx.out.push('gsave');
    ctx.out.push(`[${fmtVecMatrix(t as Matrix2D)}] concat`);
  }
  switch (item.type) {
    case 'path':
      emitPsPath(ctx, item, opacity);
      break;
    case 'text':
      emitPsText(ctx, item, opacity);
      break;
    case 'image':
      emitPsImage(ctx, item);
      break;
    case 'group':
      emitPsGroup(ctx, item, opacity);
      break;
  }
  if (transformed) ctx.out.push('grestore');
}

/**
 * PostScript drawing `node` on a page of height `pageHeightPt` (mm → pt, y flipped), wrapped
 * in `gsave … grestore` and clipped to the node rectangle. Font re-encoding definitions for
 * the fonts used precede the drawing. `languageLevel` is 3 when a gradient was written with
 * `shfill`, else 2. Returns `{ ps: '' }` when nothing can be drawn.
 */
export function vectorNodeToPostScript(
  node: SceneVectorNode,
  opts: VectorPostScriptOptions,
): { ps: string; languageLevel: 2 | 3 } {
  const placement = vectorPlacementMatrix(node, opts.offsetXMm, opts.offsetYMm);
  if (!placement || !node.drawing || !Number.isFinite(opts.pageHeightPt)) return { ps: '', languageLevel: 2 };
  const opacity = clamp01(opts.parentOpacity) * clamp01(node.opacity ?? 1);
  if (opacity <= 0) return { ps: '', languageLevel: 2 };
  const k = MM_TO_PT;
  const ctm = multiplyMatrix2D([k, 0, 0, -k, 0, opts.pageHeightPt], placement);
  const ctx: PsCtx = { out: [], fonts: new Map(), usedLevel3: false, imageToPostScript: opts.imageToPostScript };
  const xPt = (node.x + opts.offsetXMm) * k;
  const yPt = opts.pageHeightPt - (node.y + opts.offsetYMm + node.height) * k;
  const wPt = node.width * k;
  const hPt = node.height * k;
  ctx.out.push('gsave');
  ctx.out.push(
    `newpath ${fmtVecNum(xPt)} ${fmtVecNum(yPt)} moveto ${fmtVecNum(wPt)} 0 rlineto 0 ${fmtVecNum(hPt)} rlineto ${fmtVecNum(-wPt)} 0 rlineto closepath clip newpath`,
  );
  ctx.out.push(`[${fmtVecMatrix(ctm)}] concat`);
  for (const item of node.drawing.items ?? []) emitPsItem(ctx, item, opacity);
  ctx.out.push('grestore');

  const prelude: string[] = [];
  for (const [base, name] of ctx.fonts) {
    prelude.push(
      `/${base} findfont dup length dict begin {1 index /FID ne {def} {pop pop} ifelse} forall ` +
        `/Encoding ISOLatin1Encoding def currentdict end /${name} exch definefont pop`,
    );
  }
  return { ps: [...prelude, ...ctx.out].join('\n'), languageLevel: ctx.usedLevel3 ? 3 : 2 };
}
