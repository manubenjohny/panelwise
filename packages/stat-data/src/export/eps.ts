/**
 * Pure-TypeScript PostScript Level 2 EPS Vector Exporter for `SceneDocument`.
 *
 * Emits clean Encapsulated PostScript (`%!PS-Adobe-3.0 EPSF-3.0`) with exact
 * `%%BoundingBox` and `%%HiResBoundingBox` in typographic points for journals
 * requiring `.eps` submission (PNAS, Nature, Science, Cell).
 *
 * Raster pictures (`image` nodes) are Level 2 `image` dictionaries read in-line from the file
 * through `/ASCII85Decode` (7-bit clean): baseline JPEG bytes pass through unchanged with
 * `/DCTDecode` (grey / RGB / CMYK); everything else (PNG, progressive JPEG, …) is decoded and
 * written as 8-bit grey or RGB
 * samples with `/RunLengthDecode` — the one lossless compression filter every Level 2
 * interpreter has (`FlateDecode` would need Level 3). PostScript has no alpha, so translucent
 * pixels and node opacity are composited over white (a translucent JPEG is decoded for that).
 * In a schematic, a see-through mark (a shadow, a glow, a fill that fades out) that lies over something else
 * is worked out beforehand by `eps-see-through.ts`, so that it does not paint over what shows through it.
 * `sourceRect` crops via a clip. Imported vector diagrams (`vector` nodes) are written by
 * `vectorNodeToPostScript`; when one needs smooth shading the header declares
 * `%%LanguageLevel: 3`.
 */

import {
  MM_TO_PT,
  isFormattedText,
  type SceneDocument,
  type SceneNode,
  type SceneStyle,
} from '@sigcurve/stat-core';
import { hexToRgb } from '../catalogs/palettes.js';
import { decodeImage, parseDataUri } from '../image/index.js';
import { readJpegPassThroughInfo, sceneImagePlacement } from './pdf.js';
import { flattened, seeThroughRuns, type PaintedMark } from './eps-see-through.js';
import { bakeSceneImageLevels } from './raster.js';
import { defineLatin1Font, fontRuns, latin1FontName, psTextShow } from './text-runs.js';
import { standardFontName } from './vector-pdf.js';
import { encodePsLatin1, vectorNodeToPostScript } from './vector-ps.js';

function fmtPs(n: number): string {
  if (!Number.isFinite(n)) return '0';
  const r = Math.abs(n) < 1e-6 ? 0 : Math.round(n * 1000) / 1000;
  return Number.isInteger(r) ? String(r) : r.toFixed(3).replace(/\.?0+$/, '');
}

/** Blend color over white when opacity < 1 (PostScript Level 2 has no native alpha). */
function colorToPsRgb(color: string | undefined, opacity = 1): string {
  if (!color || color === 'none' || color === 'transparent') return '0 0 0';
  const [r, g, b] = hexToRgb(color);
  const a = Math.max(0, Math.min(1, opacity));
  const br = (r * a + 255 * (1 - a)) / 255;
  const bg = (g * a + 255 * (1 - a)) / 255;
  const bb = (b * a + 255 * (1 - a)) / 255;
  return `${br.toFixed(3)} ${bg.toFixed(3)} ${bb.toFixed(3)}`;
}

/** ASCII85 (`~>`-terminated, 75-column lines, no line starting with `%`) for PostScript in-line data. */
function ascii85Encode(data: Uint8Array): string {
  const n = data.length;
  const cap = Math.ceil(n / 4) * 5;
  const buf = new Uint8Array(cap + Math.ceil(cap / 75) * 2 + 8);
  let o = 0;
  let col = 0;
  const put = (c: number): void => {
    // A line starting with '%' could be taken for a DSC comment; the decoder skips whitespace.
    if (col === 0 && c === 0x25) {
      buf[o++] = 0x20;
      col++;
    }
    buf[o++] = c;
    if (++col >= 75) {
      buf[o++] = 0x0a;
      col = 0;
    }
  };
  const digits = [0, 0, 0, 0, 0];
  for (let i = 0; i < n; i += 4) {
    const rem = n - i;
    let v =
      ((data[i] << 24) | ((rem > 1 ? data[i + 1] : 0) << 16) | ((rem > 2 ? data[i + 2] : 0) << 8) | (rem > 3 ? data[i + 3] : 0)) >>> 0;
    if (v === 0 && rem >= 4) {
      put(0x7a); // 'z'
      continue;
    }
    for (let k = 4; k >= 0; k--) {
      digits[k] = v % 85;
      v = Math.floor(v / 85);
    }
    const count = rem >= 4 ? 5 : rem + 1;
    for (let k = 0; k < count; k++) put(digits[k] + 33);
  }
  if (col >= 74) {
    buf[o++] = 0x0a;
    col = 0;
  }
  buf[o++] = 0x7e; // '~'
  buf[o++] = 0x3e; // '>'
  const parts: string[] = [];
  for (let i = 0; i < o; i += 8192) {
    parts.push(String.fromCharCode.apply(null, buf.subarray(i, Math.min(o, i + 8192)) as unknown as number[]));
  }
  return parts.join('');
}

/**
 * PostScript `RunLengthDecode` encoding (PackBits-style, EOD byte 128 appended). Literal runs only
 * break for repeats of three or more bytes, so the output never exceeds n + ⌈n / 128⌉ + 1 bytes.
 */
function runLengthEncode(data: Uint8Array): Uint8Array {
  const n = data.length;
  const out = new Uint8Array(n + Math.ceil(n / 128) + 2);
  let o = 0;
  let i = 0;
  while (i < n) {
    let run = 1;
    while (i + run < n && run < 128 && data[i + run] === data[i]) run++;
    if (run >= 2) {
      out[o++] = 257 - run;
      out[o++] = data[i];
      i += run;
      continue;
    }
    let j = i + 1;
    while (j < n && j - i < 128 && !(j + 2 < n && data[j] === data[j + 1] && data[j] === data[j + 2])) j++;
    out[o++] = j - i - 1;
    out.set(data.subarray(i, j), o);
    o += j - i;
    i = j;
  }
  out[o++] = 128;
  return out.subarray(0, o);
}

/**
 * Level 2 PostScript that paints a `data:` URI picture into the unit square (first row at the
 * top), with `opacity` and any alpha composited over white. Null when the bytes cannot be read.
 * The samples follow in-line; `flushfile` consumes the rest of the ASCII85 data up to `~>`.
 */
function psImageUnitSquare(href: string, opacity: number): string | null {
  const parsed = parseDataUri(href);
  if (!parsed || parsed.bytes.length === 0) return null;
  const bytes = parsed.bytes;
  const a = Math.max(0, Math.min(1, opacity));
  let width: number;
  let height: number;
  let components: 1 | 3 | 4;
  let filter: string;
  let decode: string;
  let samples: Uint8Array;
  // Baseline JPEGs pass through; progressive ones (DCTDecode needs Level 3 for those) are decoded.
  const jpegInfo = a >= 0.999 ? readJpegPassThroughInfo(bytes) : null;
  const jpeg = jpegInfo && !jpegInfo.progressive ? jpegInfo : null;
  if (jpeg) {
    ({ width, height, components } = jpeg);
    filter = jpeg.plainRgb ? '<< /ColorTransform 0 >> /DCTDecode' : '/DCTDecode';
    decode = components === 4 && jpeg.adobe ? '1 0 1 0 1 0 1 0' : Array(components).fill('0 1').join(' ');
    samples = bytes;
  } else {
    let img: { width: number; height: number; rgba: Uint8Array };
    try {
      img = decodeImage(bytes);
    } catch {
      return null;
    }
    ({ width, height } = img);
    const n = width * height;
    const rgba = img.rgba;
    if (!(n > 0) || rgba.length < n * 4) return null;
    const rgb = new Uint8Array(n * 3);
    let gray = true;
    for (let i = 0; i < n; i++) {
      const s = i * 4;
      const t = i * 3;
      const k = (rgba[s + 3] / 255) * a;
      if (k >= 0.999) {
        rgb[t] = rgba[s];
        rgb[t + 1] = rgba[s + 1];
        rgb[t + 2] = rgba[s + 2];
      } else {
        const w = 255 * (1 - k);
        rgb[t] = Math.round(rgba[s] * k + w);
        rgb[t + 1] = Math.round(rgba[s + 1] * k + w);
        rgb[t + 2] = Math.round(rgba[s + 2] * k + w);
      }
      if (gray && (rgb[t] !== rgb[t + 1] || rgb[t] !== rgb[t + 2])) gray = false;
    }
    if (gray) {
      samples = new Uint8Array(n);
      for (let i = 0; i < n; i++) samples[i] = rgb[i * 3];
      components = 1;
    } else {
      samples = rgb;
      components = 3;
    }
    filter = '/RunLengthDecode';
    decode = Array(components).fill('0 1').join(' ');
    samples = runLengthEncode(samples);
  }
  const colorSpace = components === 1 ? '/DeviceGray' : components === 3 ? '/DeviceRGB' : '/DeviceCMYK';
  return [
    '/scImRaw currentfile /ASCII85Decode filter def',
    `/scImData scImRaw ${filter} filter def`,
    `${colorSpace} setcolorspace`,
    `{ << /ImageType 1 /Width ${width} /Height ${height} /BitsPerComponent 8 /Decode [${decode}] /ImageMatrix [${width} 0 0 ${-height} 0 ${height}] /DataSource scImData >> image scImData closefile scImRaw flushfile } exec`,
    ascii85Encode(samples),
  ].join('\n');
}

/**
 * Export a `SceneDocument` to a PostScript Level 2 EPS string (Level 3 when an imported vector
 * diagram uses smooth shading).
 */
export function exportSceneToEps(docIn: SceneDocument): string {
  const doc = bakeSceneImageLevels(docIn);
  const widthPt = doc.widthMm * MM_TO_PT;
  const heightPt = doc.heightMm * MM_TO_PT;
  const toX = (xMm: number) => xMm * MM_TO_PT;
  const toY = (yMm: number) => heightPt - yMm * MM_TO_PT;

  const clipMap = new Map<string, { x: number; y: number; width: number; height: number }>();
  for (const c of doc.clips ?? []) {
    clipMap.set(c.id, c);
  }

  let languageLevel: 2 | 3 = 2;
  const latin1Fonts = new Set<string>();
  const imageCodeCache = new Map<string, string | null>();
  const imageCode = (href: string, opacity: number): string | null => {
    const a = Math.max(0, Math.min(1, opacity));
    const key = `${a >= 0.999 ? '1' : a.toFixed(4)}\u0000${href}`;
    let code = imageCodeCache.get(key);
    if (code === undefined) {
      code = psImageUnitSquare(href, a);
      imageCodeCache.set(key, code);
    }
    return code;
  };
  const clipRectPs = (clipId: string | undefined, ox: number, oy: number): string | null => {
    const c = clipId ? clipMap.get(clipId) : undefined;
    if (!c) return null;
    return `${fmtPs(toX(c.x + ox))} ${fmtPs(toY(c.y + oy + c.height))} ${fmtPs(c.width * MM_TO_PT)} ${fmtPs(c.height * MM_TO_PT)} scRect clip newpath`;
  };

  const lines: string[] = [
    '%!PS-Adobe-3.0 EPSF-3.0',
    `%%BoundingBox: 0 0 ${Math.ceil(widthPt)} ${Math.ceil(heightPt)}`,
    `%%HiResBoundingBox: 0.000 0.000 ${fmtPs(widthPt)} ${fmtPs(heightPt)}`,
    `%%Title: ${(doc.metadata?.title ?? 'Panelwise Figure').replace(/[\r\n]/g, ' ')}`,
    '%%Creator: Panelwise',
    '%%LanguageLevel: 2',
    '%%Pages: 1',
    '%%EndComments',
    '%%BeginProlog',
    '/scRect { /h exch def /w exch def /y exch def /x exch def newpath x y moveto w 0 rlineto 0 h rlineto w neg 0 rlineto closepath } def',
    '/scShowAlign { /align exch def /str exch def str stringwidth pop align mul neg 0 rmoveto str show } def',
    '%%EndProlog',
    '%%Page: 1 1',
    'gsave',
  ];

  if (doc.backgroundColor && doc.backgroundColor !== 'none' && doc.backgroundColor !== 'transparent') {
    lines.push(`${colorToPsRgb(doc.backgroundColor)} setrgbcolor 0 0 ${fmtPs(widthPt)} ${fmtPs(heightPt)} scRect fill`);
  }

  const paintShape = (
    style: SceneStyle,
    defaultFill: string | undefined,
    emitPath: () => void,
    clipId: string | undefined,
    parentOp: number,
    ox = 0,
    oy = 0,
  ): void => {
    const fill = style.fill ?? defaultFill;
    const hasFill = Boolean(fill && fill !== 'none' && fill !== 'transparent');
    const hasStroke = Boolean(style.stroke && style.stroke !== 'none' && style.stroke !== 'transparent');
    if (!hasFill && !hasStroke) return;

    const baseOp = (style.opacity ?? 1) * parentOp;
    lines.push('gsave');
    if (clipId && clipMap.has(clipId)) {
      const c = clipMap.get(clipId)!;
      lines.push(
        `${fmtPs(toX(c.x + ox))} ${fmtPs(toY(c.y + oy + c.height))} ${fmtPs(c.width * MM_TO_PT)} ${fmtPs(c.height * MM_TO_PT)} scRect clip newpath`,
      );
    }

    emitPath();

    if (hasFill) {
      if (hasStroke) lines.push('gsave');
      lines.push(`${colorToPsRgb(fill, baseOp * (style.fillOpacity ?? 1))} setrgbcolor fill`);
      if (hasStroke) lines.push('grestore');
    }
    if (hasStroke) {
      lines.push(`${colorToPsRgb(style.stroke, baseOp * (style.strokeOpacity ?? 1))} setrgbcolor`);
      lines.push(`${fmtPs((style.strokeWidth ?? 0.25) * MM_TO_PT)} setlinewidth`);
      const cap = style.strokeLinecap === 'round' ? 1 : style.strokeLinecap === 'square' ? 2 : 0;
      const join = style.strokeLinejoin === 'round' ? 1 : style.strokeLinejoin === 'bevel' ? 2 : 0;
      lines.push(`${cap} setlinecap ${join} setlinejoin`);
      if (style.strokeDasharray && style.strokeDasharray.length > 0) {
        const dash = style.strokeDasharray.map((d) => fmtPs(d * MM_TO_PT)).join(' ');
        lines.push(`[${dash}] 0 setdash`);
      }
      lines.push('stroke');
    }
    lines.push('grestore');
  };

  // What is on the page so far, for the see-through marks of a schematic; not kept when there is none.
  const ofDrawing = (node: SceneNode): boolean => 'dataAttr' in node && (node.dataAttr?.role ?? '').startsWith('illustration-part');
  const holdsDrawing = (nodes: readonly SceneNode[]): boolean => nodes.some((n) => ofDrawing(n) || (n.kind === 'group' && holdsDrawing(n.children)));
  const painted: PaintedMark[] | null = doc.layers.some((l) => holdsDrawing(l.nodes)) ? [] : null;
  const emitAll = (nodes: readonly SceneNode[], ox: number, oy: number, parentOp: number, clipId: string | undefined, drawing: boolean): void => {
    if (!painted) {
      for (const node of nodes) emitNode(node, ox, oy, parentOp);
      return;
    }
    const marks: SceneNode[] = [];
    const flush = (): void => {
      for (const run of marks.length ? seeThroughRuns(marks, parentOp) : []) {
        if (!run.clear) for (const node of run.nodes) emitNode(node, ox, oy, parentOp, clipId, true);
        else {
          // drawn in solid colors or as a picture, and kept as it was given for what comes over it
          for (const node of flattened(doc, painted, run, ox, oy, parentOp, clipId)) emitNode(node, ox, oy, 1, clipId, true, false);
          for (const node of run.nodes) painted.push({ node, ox, oy, opacity: parentOp, ...(clipId ? { clipId } : {}) });
        }
      }
      marks.length = 0;
    };
    for (const node of nodes) {
      if (node.kind !== 'group' && (drawing || ofDrawing(node))) marks.push(node);
      else {
        flush();
        emitNode(node, ox, oy, parentOp, clipId, drawing || ofDrawing(node));
      }
    }
    flush();
  };

  const emitNode = (node: SceneNode, ox: number, oy: number, parentOp: number, groupClip?: string, drawing = false, keep = true): void => {
    if (painted && keep && node.kind !== 'group') painted.push({ node, ox, oy, opacity: parentOp, ...(groupClip ? { clipId: groupClip } : {}) });
    switch (node.kind) {
      case 'rect':
        paintShape(
          node,
          undefined,
          () => {
            lines.push(
              `${fmtPs(toX(node.x + ox))} ${fmtPs(toY(node.y + oy + node.height))} ${fmtPs(node.width * MM_TO_PT)} ${fmtPs(node.height * MM_TO_PT)} scRect`,
            );
          },
          node.clipId,
          parentOp,
          ox,
          oy,
        );
        break;
      case 'line':
        paintShape(
          node,
          undefined,
          () => {
            lines.push(
              `newpath ${fmtPs(toX(node.x1 + ox))} ${fmtPs(toY(node.y1 + oy))} moveto ${fmtPs(toX(node.x2 + ox))} ${fmtPs(toY(node.y2 + oy))} lineto`,
            );
          },
          node.clipId,
          parentOp,
          ox,
          oy,
        );
        break;
      case 'circle':
        paintShape(
          node,
          '#111114',
          () => {
            lines.push(
              `newpath ${fmtPs(toX(node.cx + ox))} ${fmtPs(toY(node.cy + oy))} ${fmtPs(node.r * MM_TO_PT)} 0 360 arc closepath`,
            );
          },
          node.clipId,
          parentOp,
          ox,
          oy,
        );
        break;
      case 'polyline':
        if (node.points.length < 2) break;
        paintShape(
          node,
          undefined,
          () => {
            const [x0, y0] = node.points[0];
            lines.push(`newpath ${fmtPs(toX(x0 + ox))} ${fmtPs(toY(y0 + oy))} moveto`);
            for (let i = 1; i < node.points.length; i++) {
              lines.push(`${fmtPs(toX(node.points[i][0] + ox))} ${fmtPs(toY(node.points[i][1] + oy))} lineto`);
            }
          },
          node.clipId,
          parentOp,
          ox,
          oy,
        );
        break;
      case 'polygon':
        if (node.points.length < 3) break;
        paintShape(
          node,
          undefined,
          () => {
            const [x0, y0] = node.points[0];
            lines.push(`newpath ${fmtPs(toX(x0 + ox))} ${fmtPs(toY(y0 + oy))} moveto`);
            for (let i = 1; i < node.points.length; i++) {
              lines.push(`${fmtPs(toX(node.points[i][0] + ox))} ${fmtPs(toY(node.points[i][1] + oy))} lineto`);
            }
            lines.push('closepath');
          },
          node.clipId,
          parentOp,
          ox,
          oy,
        );
        break;
      case 'path':
        if (node.commands.length === 0) break;
        paintShape(
          node,
          undefined,
          () => {
            lines.push('newpath');
            let cx = 0;
            let cy = 0;
            for (const c of node.commands) {
              if (c.op === 'M') {
                cx = c.x;
                cy = c.y;
                lines.push(`${fmtPs(toX(c.x + ox))} ${fmtPs(toY(c.y + oy))} moveto`);
              } else if (c.op === 'L') {
                cx = c.x;
                cy = c.y;
                lines.push(`${fmtPs(toX(c.x + ox))} ${fmtPs(toY(c.y + oy))} lineto`);
              } else if (c.op === 'C') {
                cx = c.x;
                cy = c.y;
                lines.push(
                  `${fmtPs(toX(c.x1 + ox))} ${fmtPs(toY(c.y1 + oy))} ${fmtPs(toX(c.x2 + ox))} ${fmtPs(toY(c.y2 + oy))} ${fmtPs(toX(c.x + ox))} ${fmtPs(toY(c.y + oy))} curveto`,
                );
              } else if (c.op === 'Q') {
                const cp1x = cx + (2 / 3) * (c.x1 - cx);
                const cp1y = cy + (2 / 3) * (c.y1 - cy);
                const cp2x = c.x + (2 / 3) * (c.x1 - c.x);
                const cp2y = c.y + (2 / 3) * (c.y1 - c.y);
                cx = c.x;
                cy = c.y;
                lines.push(
                  `${fmtPs(toX(cp1x + ox))} ${fmtPs(toY(cp1y + oy))} ${fmtPs(toX(cp2x + ox))} ${fmtPs(toY(cp2y + oy))} ${fmtPs(toX(c.x + ox))} ${fmtPs(toY(c.y + oy))} curveto`,
                );
              } else if (c.op === 'Z') {
                lines.push('closepath');
              }
            }
          },
          node.clipId,
          parentOp,
          ox,
          oy,
        );
        break;
      case 'text': {
        if (!node.text) break;
        const isBold =
          node.fontWeight === 'bold' ||
          (typeof node.fontWeight === 'number' && node.fontWeight >= 600);
        const weight = isBold ? 'bold' : 'normal';
        // in the standard font of its family: Helvetica, Times or Courier
        const fontName = standardFontName(weight, node.fontStyle, node.fontFamily);
        const italicName = standardFontName(weight, 'italic', node.fontFamily);
        const boldName = standardFontName('bold', node.fontStyle, node.fontFamily);
        const boldItalicName = standardFontName('bold', 'italic', node.fontFamily);
        const runs = fontRuns(node.text, '−');
        const align = node.textAnchor === 'middle' ? 0.5 : node.textAnchor === 'end' ? 1.0 : 0.0;
        let dy = 0;
        if (node.dominantBaseline === 'central' || node.dominantBaseline === 'middle') {
          dy = -node.fontSizePt * 0.32;
        } else if (node.dominantBaseline === 'hanging') {
          dy = -node.fontSizePt * 0.78;
        }
        lines.push('gsave');
        lines.push(`${colorToPsRgb(node.fill ?? '#111114', (node.opacity ?? 1) * parentOp)} setrgbcolor`);
        // Plain text keeps the font as it is; anything else needs its Latin-1 (and Symbol) characters.
        const ascii = /^[\x20-\x7e]*$/.test(node.text) && !isFormattedText(node.text) && !node.underline;
        if (ascii) lines.push(`/${fontName} findfont ${fmtPs(node.fontSizePt)} scalefont setfont`);
        else {
          latin1Fonts.add(fontName);
          if (runs.some((r) => r.italic)) latin1Fonts.add(italicName);
          if (runs.some((r) => r.bold && !r.italic)) latin1Fonts.add(boldName);
          if (runs.some((r) => r.bold && r.italic)) latin1Fonts.add(boldItalicName);
        }
        lines.push(`${fmtPs(toX(node.x + ox))} ${fmtPs(toY(node.y + oy))} translate`);
        if (node.rotateDeg && Math.abs(node.rotateDeg) > 1e-6) {
          lines.push(`${fmtPs(-node.rotateDeg)} rotate`);
        }
        lines.push(
          ascii
            ? `0 ${fmtPs(dy)} moveto (${encodePsLatin1(node.text)}) ${align} scShowAlign`
            : psTextShow(runs, {
                size: node.fontSizePt,
                y: dy,
                align,
                font: latin1FontName(fontName),
                italicFont: latin1FontName(italicName),
                boldFont: latin1FontName(boldName),
                boldItalicFont: latin1FontName(boldItalicName),
                encode: encodePsLatin1,
                fmt: fmtPs,
                bold: isBold,
                underline: node.underline === true,
              }),
        );
        lines.push('grestore');
        break;
      }
      case 'group': {
        const nextX = ox + (node.translateX ?? 0);
        const nextY = oy + (node.translateY ?? 0);
        const nextOp = parentOp * (node.opacity ?? 1);
        const hasClip = Boolean(node.clipId && clipMap.has(node.clipId));
        if (hasClip) {
          const c = clipMap.get(node.clipId!)!;
          lines.push(
            `gsave ${fmtPs(toX(c.x + nextX))} ${fmtPs(toY(c.y + nextY + c.height))} ${fmtPs(c.width * MM_TO_PT)} ${fmtPs(c.height * MM_TO_PT)} scRect clip newpath`,
          );
        }
        emitAll(node.children, nextX, nextY, nextOp, hasClip ? node.clipId : groupClip, drawing);
        if (hasClip) lines.push('grestore');
        break;
      }
      case 'image': {
        const place = sceneImagePlacement(node);
        if (!place || !node.href) break;
        const alpha = Math.max(0, Math.min(1, node.opacity ?? 1)) * parentOp;
        if (!(alpha > 0)) break;
        const code = imageCode(node.href, alpha);
        if (!code) break;
        lines.push('gsave');
        const clip = clipRectPs(node.clipId, ox, oy);
        if (clip) lines.push(clip);
        if (place.cropped) {
          lines.push(
            `${fmtPs(toX(node.x + ox))} ${fmtPs(toY(node.y + oy + node.height))} ${fmtPs(node.width * MM_TO_PT)} ${fmtPs(node.height * MM_TO_PT)} scRect clip newpath`,
          );
        }
        // Unit square → image rectangle.
        lines.push(
          `${fmtPs(toX(place.x + ox))} ${fmtPs(toY(place.y + oy + place.height))} translate ${fmtPs(place.width * MM_TO_PT)} ${fmtPs(place.height * MM_TO_PT)} scale`,
        );
        lines.push(code);
        lines.push('grestore');
        break;
      }
      case 'vector': {
        const r = vectorNodeToPostScript(node, {
          pageHeightPt: heightPt,
          offsetXMm: ox,
          offsetYMm: oy,
          parentOpacity: parentOp,
          imageToPostScript: (req) => imageCode(req.href, 1) ?? '',
        });
        if (!r.ps) break;
        if (r.languageLevel > languageLevel) languageLevel = r.languageLevel;
        const clip = clipRectPs(node.clipId, ox, oy);
        if (clip) lines.push(`gsave ${clip}`, r.ps, 'grestore');
        else lines.push(r.ps);
        break;
      }
    }
  };

  for (const layer of doc.layers) {
    lines.push(`% Layer: ${layer.id.replace(/[\r\n\u2028\u2029]+/g, ' ')}`);
    emitAll(layer.nodes, 0, 0, 1, undefined, false);
  }

  lines.push('grestore', 'showpage', '%%Trailer', '%%EOF', '');
  if (latin1Fonts.size > 0) lines.splice(lines.indexOf('%%EndProlog'), 0, ...[...latin1Fonts].map(defineLatin1Font));
  if (languageLevel !== 2) {
    const at = lines.indexOf('%%LanguageLevel: 2');
    if (at >= 0) lines[at] = `%%LanguageLevel: ${languageLevel}`;
  }
  return lines.join('\n');
}
