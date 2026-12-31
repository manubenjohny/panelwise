/**
 * Live text for the PDF and EPS writers: subscripts, superscripts, italic, bold, underlined and Greek letters.
 *
 * Both formats use the standard fonts every viewer has. Helvetica (Times, Courier) covers Latin-1;
 * Greek letters and the common mathematical signs come from the standard Symbol font. Small
 * characters are the same font, smaller and moved off the baseline, so the text stays one line that
 * can be selected, searched and edited.
 */

import { SCRIPT_RISE_EM, SCRIPT_SCALE, textRuns } from '@sigcurve/stat-core';

/** Symbol font character codes (Adobe's built-in encoding) and widths in 1/1000 em. */
const SYMBOL_CHARS: ReadonlyArray<readonly [chars: string, code: number, width: number]> = [
  ['Α', 0x41, 722], ['Β', 0x42, 667], ['Χ', 0x43, 722], ['Δ∆', 0x44, 612], ['Ε', 0x45, 611], ['Φ', 0x46, 763],
  ['Γ', 0x47, 603], ['Η', 0x48, 722], ['Ι', 0x49, 333], ['ϑ', 0x4a, 631], ['Κ', 0x4b, 722], ['Λ', 0x4c, 686],
  ['Μ', 0x4d, 889], ['Ν', 0x4e, 722], ['Ο', 0x4f, 722], ['Π', 0x50, 768], ['Θ', 0x51, 741], ['Ρ', 0x52, 556],
  ['Σ', 0x53, 592], ['Τ', 0x54, 611], ['Υ', 0x55, 690], ['ς', 0x56, 439], ['\u03a9\u2126', 0x57, 768], ['Ξ', 0x58, 645],
  ['Ψ', 0x59, 795], ['Ζ', 0x5a, 611],
  ['α', 0x61, 631], ['β', 0x62, 549], ['χ', 0x63, 549], ['δ', 0x64, 494], ['εϵ', 0x65, 439], ['φ', 0x66, 521],
  ['γ', 0x67, 411], ['η', 0x68, 603], ['ι', 0x69, 329], ['ϕ', 0x6a, 603], ['κ', 0x6b, 549], ['λ', 0x6c, 549],
  ['ν', 0x6e, 521], ['ο', 0x6f, 549], ['π', 0x70, 549], ['θ', 0x71, 521], ['ρ', 0x72, 549], ['σ', 0x73, 603],
  ['τ', 0x74, 439], ['υ', 0x75, 576], ['ϖ', 0x76, 713], ['ω', 0x77, 686], ['ξ', 0x78, 493], ['ψ', 0x79, 686],
  ['ζ', 0x7a, 494],
  ['−', 0x2d, 549], ['∼', 0x7e, 549], ['≅', 0x40, 549], ['∀', 0x22, 713], ['∃', 0x24, 549], ['∴', 0x5c, 863],
  ['′', 0xa2, 247], ['≤', 0xa3, 549], ['∞', 0xa5, 713], ['↔', 0xab, 1042], ['←', 0xac, 987], ['↑', 0xad, 603],
  ['→', 0xae, 987], ['↓', 0xaf, 603], ['″', 0xb2, 411], ['≥', 0xb3, 549], ['∝', 0xb5, 713], ['∂', 0xb6, 494],
  ['≠', 0xb9, 549], ['≡', 0xba, 549], ['≈', 0xbb, 549], ['∅', 0xc6, 823], ['∩', 0xc7, 768], ['∪', 0xc8, 768],
  ['⊃', 0xc9, 713], ['⊂', 0xcc, 713], ['∈', 0xce, 713], ['∉', 0xcf, 713], ['∠', 0xd0, 768], ['∇', 0xd1, 713],
  ['∏', 0xd5, 823], ['√', 0xd6, 549], ['⋅', 0xd7, 250], ['∧', 0xd9, 603], ['∨', 0xda, 603], ['⇔', 0xdb, 1042],
  ['⇐', 0xdc, 987], ['⇒', 0xde, 987], ['∑', 0xe5, 713], ['∫', 0xf2, 274],
];
const SYMBOL = new Map<string, { code: number; width: number }>();
for (const [chars, code, width] of SYMBOL_CHARS) for (const ch of chars) SYMBOL.set(ch, { code, width });

export interface FontRun {
  font: 'text' | 'symbol';
  text: string;
  /** Size relative to the label's size. */
  scale: number;
  /** Baseline shift in em of the label's size (positive = up). */
  riseEm: number;
  italic: boolean;
  bold: boolean;
  underline: boolean;
}

/** Where an underline lies below the baseline, and how thick it is, in em (as Helvetica states them). */
export const UNDERLINE_DROP_EM = 0.11;
export const UNDERLINE_WIDTH_EM = 0.055;

/** Symbol has no italic: its letters are slanted by the 12° of Helvetica-Oblique. */
const SLANT = Math.tan((12 * Math.PI) / 180);

export type TextWidth = (text: string, size: number, italic: boolean, bold?: boolean) => number;

/** Split a label by font, size and height above the line. `inText` lists characters to keep in the text font. */
export function fontRuns(text: string, inText = ''): FontRun[] {
  const out: FontRun[] = [];
  for (const run of textRuns(text)) {
    const scale = run.script ? SCRIPT_SCALE : 1;
    const riseEm = run.script ? SCRIPT_RISE_EM[run.script] : 0;
    const italic = run.italic === true;
    const bold = run.bold === true;
    const underline = run.underline === true;
    for (const raw of run.text) {
      const ch = raw === 'μ' ? 'µ' : raw;
      const font = SYMBOL.has(ch) && !inText.includes(ch) ? 'symbol' : 'text';
      const last = out[out.length - 1];
      if (
        last &&
        last.font === font &&
        last.scale === scale &&
        last.riseEm === riseEm &&
        last.italic === italic &&
        last.bold === bold &&
        last.underline === underline
      ) {
        last.text += ch;
      } else out.push({ font, text: ch, scale, riseEm, italic, bold, underline });
    }
  }
  return out;
}

/** Symbol text as the body of a PDF or PostScript string literal. */
export function encodeSymbol(text: string): string {
  let out = '';
  for (const ch of text) {
    const code = SYMBOL.get(ch)?.code ?? 0x20;
    out += (code >= 0x41 && code <= 0x5a) || (code >= 0x61 && code <= 0x7a) ? String.fromCharCode(code) : `\\${code.toString(8).padStart(3, '0')}`;
  }
  return out;
}

/** Width of a whole label, given the width of text in its own font. */
export function fontRunsWidth(runs: readonly FontRun[], size: number, textWidth: TextWidth): number {
  let w = 0;
  for (const r of runs) {
    if (r.font === 'text') w += textWidth(r.text, size * r.scale, r.italic, r.bold);
    else for (const ch of r.text) w += ((SYMBOL.get(ch)?.width ?? 0) / 1000) * size * r.scale;
  }
  return w;
}

/** Letters outside Latin-1 that are only an accented Latin letter: `č` → `c`. Empty when they are not. */
export function withoutAccent(ch: string): string {
  const base = ch.normalize('NFKD').replace(/[\u0300-\u036f]/g, '');
  return /^[\x20-\x7e]+$/.test(base) ? base : '';
}

/**
 * PDF text object for one label: `BT … Tm (…) Tj … ET`. Small runs use a text rise (`Ts`), so each run
 * starts exactly where the viewer's own font ends the one before. Underlines are lines drawn after it.
 */
export function pdfTextObject(
  runs: readonly FontRun[],
  o: {
    size: number;
    /** The text matrix. */
    matrix: readonly [a: number, b: number, c: number, d: number, e: number, f: number];
    font: string;
    italicFont: () => string;
    /** For bold letters inside a label that is not bold itself. Without them such letters keep the label's font. */
    boldFont?: () => string;
    boldItalicFont?: () => string;
    symbolFont: () => string;
    textWidth: TextWidth;
    encode: (text: string) => string;
    fmt: (n: number) => string;
    /** Set for bold text (`r g b`): Symbol has no bold, so its letters get a thin outline in this colour. */
    boldRgb?: string;
    /** The text colour (`r g b`): for underlines, and for the outline of bold Symbol letters in a label that is not bold. */
    rgb?: string;
    /** A line under the whole label. */
    underline?: boolean;
  },
): string {
  const parts: string[] = [];
  const [a, b, c, d, e, f] = o.matrix;
  let rise = 0;
  let outlined = false;
  let slanted = false;
  runs.forEach((r, i) => {
    const symbol = r.font === 'symbol';
    const textFont = r.bold && o.boldFont ? (r.italic ? (o.boldItalicFont ?? o.boldFont)() : o.boldFont()) : r.italic ? o.italicFont() : o.font;
    parts.push(`/${symbol ? o.symbolFont() : textFont} ${o.fmt(o.size * r.scale)} Tf`);
    const slant = symbol && r.italic;
    if (i === 0 || slant || slanted) {
      const x = i === 0 ? 0 : fontRunsWidth(runs.slice(0, i), o.size, o.textWidth);
      const k = slant ? SLANT : 0;
      parts.push(`${[a, b, c + k * a, d + k * b, e + x * a, f + x * b].map(o.fmt).join(' ')} Tm`);
    }
    slanted = slant;
    if (r.riseEm !== rise) parts.push(`${o.fmt(r.riseEm * o.size)} Ts`);
    rise = r.riseEm;
    const outlineRgb = o.boldRgb ?? (r.bold ? o.rgb : undefined);
    const outline = symbol && Boolean(outlineRgb);
    if (outline !== outlined) parts.push(outline ? `2 Tr ${outlineRgb} RG ${o.fmt(o.size * r.scale * 0.03)} w` : '0 Tr');
    outlined = outline;
    parts.push(`(${symbol ? encodeSymbol(r.text) : o.encode(r.text)}) Tj`);
  });
  const text = `BT ${parts.join(' ')} ET`;
  const lineRgb = o.rgb ?? o.boldRgb;
  if (!lineRgb || !(o.underline || runs.some((r) => r.underline))) return text;
  // Underlines, in the label's own frame: x along the text, y up from the baseline.
  const along = Math.hypot(a, b);
  const lines: string[] = [];
  const line = (x0: number, x1: number, y: number, width: number): void => {
    if (!(x1 > x0)) return;
    const at = (x: number): string => `${o.fmt(a * x + c * y + e)} ${o.fmt(b * x + d * y + f)}`;
    lines.push(`${o.fmt(width * along)} w ${at(x0)} m ${at(x1)} l S`);
  };
  if (o.underline) line(0, fontRunsWidth(runs, o.size, o.textWidth), -UNDERLINE_DROP_EM * o.size, UNDERLINE_WIDTH_EM * o.size);
  else {
    let x = 0;
    for (const r of runs) {
      const w = fontRunsWidth([r], o.size, o.textWidth);
      if (r.underline) line(x, x + w, (r.riseEm - UNDERLINE_DROP_EM * r.scale) * o.size, UNDERLINE_WIDTH_EM * o.size * r.scale);
      x += w;
    }
  }
  return lines.length ? `${text} q ${lineRgb} RG 0 J [] 0 d ${lines.join(' ')} Q` : text;
}

/**
 * PostScript that shows one label at the current origin (`0 y moveto` included), aligned by its exact
 * width: `align` 0 = starts there, 0.5 = centred, 1 = ends there.
 */
export function psTextShow(
  runs: readonly FontRun[],
  o: {
    size: number;
    y: number;
    align: number;
    font: string;
    italicFont: string;
    /** For bold letters inside a label that is not bold itself. */
    boldFont?: string;
    boldItalicFont?: string;
    encode: (text: string) => string;
    fmt: (n: number) => string;
    bold?: boolean;
    /** A line under the whole label. */
    underline?: boolean;
  },
): string {
  const set = (r: FontRun): string => {
    const pt = o.fmt(o.size * r.scale);
    const textFont = r.bold && o.boldFont ? (r.italic ? (o.boldItalicFont ?? o.boldFont) : o.boldFont) : r.italic ? o.italicFont : o.font;
    if (r.font === 'text') return `/${textFont} findfont ${pt} scalefont setfont`;
    if (!r.italic) return `/Symbol findfont ${pt} scalefont setfont`;
    return `/Symbol findfont [${pt} 0 ${o.fmt(o.size * r.scale * SLANT)} ${pt} 0 0] makefont setfont`;
  };
  const str = (r: FontRun): string => `(${r.font === 'symbol' ? encodeSymbol(r.text) : o.encode(r.text)})`;
  const outline = (r: FontRun): boolean => (Boolean(o.bold) || r.bold) && r.font === 'symbol';
  /** A line under one run, from where it starts: the font is set and the point is on the run's baseline. */
  const under = (r: FontRun, em: number): string =>
    `gsave currentpoint newpath moveto 0 ${o.fmt(-UNDERLINE_DROP_EM * em)} rmoveto ${str(r)} stringwidth rlineto ${o.fmt(UNDERLINE_WIDTH_EM * em)} setlinewidth 0 setlinecap [] 0 setdash stroke grestore`;
  const lined = Boolean(o.underline) || runs.some((r) => r.underline);
  if (runs.length === 1 && !runs[0].riseEm && !outline(runs[0]) && !lined) {
    const shift = o.align > 0 ? ` dup stringwidth pop ${o.fmt(-o.align)} mul 0 rmoveto` : '';
    return `${set(runs[0])} 0 ${o.fmt(o.y)} moveto ${str(runs[0])}${shift} show`;
  }
  const parts = [`0 ${o.fmt(o.y)} moveto`];
  if (o.align > 0) {
    parts.push('0', ...runs.map((r) => `${set(r)} ${str(r)} stringwidth pop add`), `${o.fmt(-o.align)} mul 0 rmoveto`);
  }
  for (const r of runs) {
    const rise = r.riseEm * o.size;
    parts.push(set(r));
    // A line under the whole label stays level; a line under single characters follows them up or down.
    if (o.underline) parts.push(under(r, o.size));
    if (rise) parts.push(`0 ${o.fmt(rise)} rmoveto`);
    if (!o.underline && r.underline) parts.push(under(r, o.size * r.scale));
    if (outline(r)) {
      parts.push(`gsave currentpoint newpath moveto ${str(r)} false charpath ${o.fmt(o.size * r.scale * 0.03)} setlinewidth stroke grestore`);
    }
    parts.push(`${str(r)} show`);
    if (rise) parts.push(`0 ${o.fmt(-rise)} rmoveto`);
  }
  return parts.join(' ');
}

/** Name under which a standard font re-encoded to ISOLatin1Encoding is defined in the file. */
export const latin1FontName = (base: string): string => `SigCurveL1-${base}`;

export function defineLatin1Font(base: string): string {
  return (
    `/${base} findfont dup length dict begin {1 index /FID ne {def} {pop pop} ifelse} forall ` +
    `/Encoding ISOLatin1Encoding def currentdict end /${latin1FontName(base)} exch definefont pop`
  );
}
