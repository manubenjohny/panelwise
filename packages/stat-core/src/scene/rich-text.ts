/**
 * Subscripts, superscripts, italic, bold and underlined characters in ordinary text strings.
 *
 * A label stays one plain string everywhere (tables, projects, analyses). Two ways of writing small
 * characters are understood, and drawn the same way on screen and in every export:
 *
 *  - the Unicode small characters: `IC₅₀`, `Ca²⁺`, `Vₘₐₓ` (what text boxes show directly);
 *  - `_{…}` and `^{…}` for characters Unicode has no small form of: `Ca_{V}1.2`, `K_{d}`.
 *
 * Without braces, `_` and `^` are ordinary characters, so names such as `k_on` never change.
 *
 * Italic letters (variables: *K*, *E*, *α*) are the Unicode italics, which text boxes show directly:
 * `𝘒_{a,EFF}`. They are drawn as italics of the label's own font.
 *
 * Bold letters and digits are the Unicode bold ones (`𝗞`, `𝟱`, `𝝰`; bold italics `𝙆`), drawn as the bold
 * of the label's own font. Unicode has no bold brackets, signs or spaces: those are bold where the
 * letters around them are. An underlined character is followed by the combining low line (U+0332),
 * which text boxes show as an underline.
 */

export type TextScript = 'sub' | 'sup';

export interface TextRun {
  text: string;
  /** Absent for text on the line. */
  script?: TextScript;
  italic?: true;
  bold?: true;
  underline?: true;
}

/** Size of small characters, as a fraction of the text around them. */
export const SCRIPT_SCALE = 0.7;
/** Baseline shift of small characters in em of the surrounding text (positive = up). */
export const SCRIPT_RISE_EM: Record<TextScript, number> = { sub: -0.16, sup: 0.33 };

const SUB_PAIRS =
  '₀0₁1₂2₃3₄4₅5₆6₇7₈8₉9₊+₋-₌=₍(₎)ₐaₑeₕhᵢiⱼjₖkₗlₘmₙnₒoₚpᵣrₛsₜtᵤuᵥvₓxᵦβᵧγᵨρᵩφᵪχ';
const SUP_PAIRS =
  '⁰0¹1²2³3⁴4⁵5⁶6⁷7⁸8⁹9⁺+⁻-⁼=⁽(⁾)ᵃaᵇbᶜcᵈdᵉeᶠfᵍgʰhⁱiʲjᵏkˡlᵐmⁿnᵒoᵖpʳrˢsᵗtᵘuᵛvʷwˣxʸyᶻz' +
  'ᴬAᴮBᴰDᴱEᴳGᴴHᴵIᴶJᴷKᴸLᴹMᴺNᴼOᴾPᴿRᵀTᵁUⱽVᵂWᵝβᵞγᵟδᶿθᵠφᵡχ';

const BASE_OF = new Map<string, { ch: string; script: TextScript }>();
const SMALL_OF: Record<TextScript, Map<string, string>> = { sub: new Map(), sup: new Map() };
for (const [pairs, script] of [[SUB_PAIRS, 'sub'], [SUP_PAIRS, 'sup']] as const) {
  const chars = [...pairs];
  for (let i = 0; i + 1 < chars.length; i += 2) {
    BASE_OF.set(chars[i], { ch: chars[i + 1], script });
    SMALL_OF[script].set(chars[i + 1], chars[i]);
  }
}
SMALL_OF.sub.set('−', '₋');
SMALL_OF.sup.set('−', '⁻');

const SMALL_CHARS = [...BASE_OF.keys()].join('');
const HAS_SCRIPT = new RegExp(`[${SMALL_CHARS}]|[_^]\\{`);
const HAS_MARKUP = /[_^]\{/;

/** Follows an underlined character (the combining low line). */
const UNDERLINE = '\u0332';

// Every italic, bold and bold italic letter and digit of Unicode's mathematical alphabets.
const STYLED_LETTERS = /[\u{1d400}-\u{1d49b}\u{1d5d4}-\u{1d66f}\u{1d6a8}-\u{1d7c9}\u{1d7ce}-\u{1d7d7}\u{1d7ec}-\u{1d7f5}\u210e]/u;
const EVERY_STYLED = new RegExp(STYLED_LETTERS, 'gu');
/** A styled letter or digit: the plain one, and its style. */
const LETTER_OF = new Map<string, { ch: string; italic: boolean; bold: boolean }>();
const ITALIC_OF = new Map<string, string>();
const BOLD_OF = new Map<string, string>();
const BOLD_ITALIC_OF = new Map<string, string>();
const readLetters = (ranges: ReadonlyArray<readonly [number, number]>, italic: boolean, bold: boolean, written: Map<string, string>): void => {
  for (const [from, to] of ranges) {
    for (let code = from; code <= to; code++) {
      const styled = String.fromCodePoint(code);
      const plain = styled.normalize('NFKD');
      if (plain === styled) continue;
      LETTER_OF.set(styled, { ch: plain, italic, bold });
      // The first form of a letter is the one written; the others (Word, LaTeX) are only understood.
      if (!written.has(plain)) written.set(plain, styled);
    }
  }
};
// Italic: Latin 𝘈–𝘻 and Greek 𝛢–𝜛 are written; the Latin italics 𝐴–𝑧 are understood too.
readLetters([[0x1d608, 0x1d63b], [0x1d6e2, 0x1d71b], [0x1d434, 0x1d467], [0x210e, 0x210e]], true, false, ITALIC_OF);
// Bold: Latin 𝗔–𝘇, Greek 𝝖–𝞏 and the digits 𝟬–𝟵 are written; the serif bold 𝐀–𝐳, 𝚨–𝛡, 𝟎–𝟗 is understood too.
readLetters([[0x1d5d4, 0x1d607], [0x1d756, 0x1d78f], [0x1d7ec, 0x1d7f5], [0x1d400, 0x1d433], [0x1d6a8, 0x1d6e1], [0x1d7ce, 0x1d7d7]], false, true, BOLD_OF);
// Bold italic: Latin 𝘼–𝙯 and Greek 𝞐–𝟉 are written; the serif ones 𝑨–𝒛, 𝜜–𝝕 are understood too.
readLetters([[0x1d63c, 0x1d66f], [0x1d790, 0x1d7c9], [0x1d468, 0x1d49b], [0x1d71c, 0x1d755]], true, true, BOLD_ITALIC_OF);
for (const written of [ITALIC_OF, BOLD_OF, BOLD_ITALIC_OF]) written.set('µ', written.get('μ')!);

/** How a letter with this style is written: the form Unicode has for it, or the nearest one. */
const letterForm = (c: { ch: string; italic?: boolean; bold?: boolean }): string => {
  if (c.bold && c.italic) return BOLD_ITALIC_OF.get(c.ch) ?? BOLD_OF.get(c.ch) ?? ITALIC_OF.get(c.ch) ?? c.ch;
  if (c.bold) return BOLD_OF.get(c.ch) ?? c.ch;
  return c.italic ? (ITALIC_OF.get(c.ch) ?? c.ch) : c.ch;
};

/** The Unicode small form of a character, when there is one. */
export function smallCharacter(ch: string, script: TextScript): string | undefined {
  return SMALL_OF[script].get(ch);
}

/** True when `text` holds a subscript, a superscript, or an italic, bold or underlined character. */
export function isFormattedText(text: string): boolean {
  return HAS_SCRIPT.test(text) || STYLED_LETTERS.test(text) || text.includes(UNDERLINE);
}

interface CharStyle {
  ch: string;
  script?: TextScript;
  italic?: boolean;
  bold?: boolean;
  underline?: boolean;
}

interface StyledChar extends CharStyle {
  /** Where the character is written in the string (inside the braces for `_{…}`). */
  start: number;
  end: number;
}

/** Every visible character with its style; braces and markers themselves are left out. */
function styledChars(text: string): StyledChar[] {
  const out: StyledChar[] = [];
  const push = (from: number, to: number, script?: TextScript): void => {
    for (let i = from; i < to; ) {
      const ch = String.fromCodePoint(text.codePointAt(i)!);
      // A line with no character to stand under (the start of a wrapped line, after an underlined space) is nothing.
      if (ch === UNDERLINE) {
        i++;
        continue;
      }
      let end = i + ch.length;
      let underline = false;
      while (end < to && text[end] === UNDERLINE) {
        underline = true;
        end++;
      }
      const small = BASE_OF.get(ch);
      const letter = LETTER_OF.get(ch);
      out.push({
        ch: small?.ch ?? letter?.ch ?? ch,
        script: script ?? small?.script,
        italic: letter?.italic === true,
        bold: letter?.bold === true,
        underline,
        start: i,
        end,
      });
      i = end;
    }
  };
  let at = 0;
  const markup = /([_^])\{([^{}\n]*)\}/g;
  for (let m = markup.exec(text); m; m = markup.exec(text)) {
    push(at, m.index);
    push(m.index + 2, m.index + 2 + m[2].length, m[1] === '_' ? 'sub' : 'sup');
    at = m.index + m[0].length;
  }
  push(at, text.length);
  spreadBold(out);
  return out;
}

/**
 * Characters without a bold form of their own (spaces, brackets, signs) are bold where the letters
 * around them are: between two bold letters, or at an end next to one.
 */
function spreadBold(chars: CharStyle[]): void {
  const own = chars.map((c) => (BOLD_OF.has(c.ch) ? c.bold === true : undefined));
  if (!own.includes(true)) return;
  let left: boolean | undefined;
  const lefts = own.map((b) => {
    const seen = left;
    if (b !== undefined) left = b;
    return seen;
  });
  let right: boolean | undefined;
  for (let i = chars.length - 1; i >= 0; i--) {
    if (own[i] !== undefined) {
      right = own[i];
      continue;
    }
    const l = lefts[i];
    chars[i].bold = l === undefined ? right === true : right === undefined ? l : l && right;
  }
}

/** Split a label into runs of one style: on the line, below it or above it, upright or italic. */
export function textRuns(text: string): TextRun[] {
  if (!isFormattedText(text)) return text ? [{ text }] : [];
  const chars = styledChars(text);
  // A small hyphen that opens or closes, or stands before a number, is a minus sign (10⁻⁶, SO₄²⁻, 2^{-ΔCt}).
  chars.forEach((c, i) => {
    if (c.ch !== '-' || !c.script) return;
    const next = chars[i + 1]?.script === c.script ? chars[i + 1].ch : undefined;
    if (chars[i - 1]?.script !== c.script || next === undefined || /\d/.test(next)) c.ch = '−';
  });
  const runs: TextRun[] = [];
  for (const c of chars) {
    const last = runs[runs.length - 1];
    if (
      last &&
      last.script === c.script &&
      Boolean(last.italic) === c.italic &&
      Boolean(last.bold) === Boolean(c.bold) &&
      Boolean(last.underline) === c.underline
    ) {
      last.text += c.ch;
    } else {
      runs.push({
        text: c.ch,
        ...(c.script && { script: c.script }),
        ...(c.italic && { italic: true as const }),
        ...(c.bold && { bold: true as const }),
        ...(c.underline && { underline: true as const }),
      });
    }
  }
  return runs;
}

/** `{ text, starts, ends }`: the string for styled characters, and where each one ended up. */
function writeStyled(chars: readonly CharStyle[]): { text: string; starts: number[]; ends: number[] } {
  let text = '';
  const starts: number[] = [];
  const ends: number[] = [];
  for (let i = 0; i < chars.length; ) {
    const script = chars[i].script;
    let j = i;
    while (j < chars.length && chars[j].script === script) j++;
    const run = chars.slice(i, j);
    // (Unicode has no small italics and no small bold letters.)
    const small = script ? run.map((c) => (c.italic || (c.bold && BOLD_OF.has(c.ch)) ? undefined : SMALL_OF[script].get(c.ch))) : [];
    const braces = Boolean(script) && small.some((c) => c === undefined);
    if (braces) text += script === 'sub' ? '_{' : '^{';
    run.forEach((c, k) => {
      starts.push(text.length);
      text += script && !braces ? small[k]! : letterForm(c);
      if (c.underline) text += UNDERLINE;
      ends.push(text.length);
    });
    if (braces) {
      text += '}';
      ends[ends.length - 1] = text.length;
    }
    i = j;
  }
  return { text, starts, ends };
}

export interface TextEditResult {
  text: string;
  selectionStart: number;
  selectionEnd: number;
}

/** Characters that always stay on the line: they would break the `_{…}` notation. */
const canBeSmall = (ch: string): boolean => ch !== '{' && ch !== '}' && ch !== '\n';

/**
 * Make the selected characters small, or put them back on the line when all of them already are.
 * Letters without a Unicode small form are written as `_{…}` / `^{…}`.
 */
export function toggleTextScript(text: string, start: number, end: number, script: TextScript): TextEditResult {
  const chars = styledChars(text);
  const inside = chars.map((c) => c.start < end && c.end > start && canBeSmall(c.ch));
  if (!inside.includes(true)) return { text, selectionStart: start, selectionEnd: end };
  const off = chars.every((c, i) => !inside[i] || c.script === script);
  const next = writeStyled(chars.map((c, i) => (inside[i] ? { ...c, script: off ? undefined : script } : c)));
  return {
    text: next.text,
    selectionStart: next.starts[inside.indexOf(true)],
    selectionEnd: next.ends[inside.lastIndexOf(true)],
  };
}

/** Make the selected letters italic, or upright when all of them already are. Other characters stay as they are. */
export function toggleTextItalic(text: string, start: number, end: number): TextEditResult {
  const chars = styledChars(text);
  const inside = chars.map((c) => c.start < end && c.end > start);
  const letters = chars.filter((c, i) => inside[i] && ITALIC_OF.has(c.ch));
  if (letters.length === 0) return { text, selectionStart: start, selectionEnd: end };
  const italic = !letters.every((c) => c.italic);
  const next = writeStyled(chars.map((c, i) => (inside[i] && ITALIC_OF.has(c.ch) ? { ...c, italic } : c)));
  return {
    text: next.text,
    selectionStart: next.starts[inside.indexOf(true)],
    selectionEnd: next.ends[inside.lastIndexOf(true)],
  };
}

/** Make the selected letters and digits bold, or regular when all of them already are. Signs and spaces follow the letters around them. */
export function toggleTextBold(text: string, start: number, end: number): TextEditResult {
  const chars = styledChars(text);
  const inside = chars.map((c) => c.start < end && c.end > start);
  const letters = chars.filter((c, i) => inside[i] && BOLD_OF.has(c.ch));
  if (letters.length === 0) return { text, selectionStart: start, selectionEnd: end };
  const bold = !letters.every((c) => c.bold);
  const next = writeStyled(chars.map((c, i) => (inside[i] && BOLD_OF.has(c.ch) ? { ...c, bold } : c)));
  return {
    text: next.text,
    selectionStart: next.starts[inside.indexOf(true)],
    selectionEnd: next.ends[inside.lastIndexOf(true)],
  };
}

/** Underline the selected characters, or take the line away when all of them already have one. */
export function toggleTextUnderline(text: string, start: number, end: number): TextEditResult {
  const chars = styledChars(text);
  const inside = chars.map((c) => c.start < end && c.end > start && c.ch !== '\n');
  if (!inside.includes(true)) return { text, selectionStart: start, selectionEnd: end };
  const underline = !chars.every((c, i) => !inside[i] || c.underline);
  const next = writeStyled(chars.map((c, i) => (inside[i] ? { ...c, underline } : c)));
  return {
    text: next.text,
    selectionStart: next.starts[inside.indexOf(true)],
    selectionEnd: next.ends[inside.lastIndexOf(true)],
  };
}

/**
 * Replace the selection with `insert` written small (or on the line without `script`), with italic or bold
 * letters, or underlined, if asked.
 */
export function insertTextScript(
  text: string,
  start: number,
  end: number,
  insert: string,
  script?: TextScript,
  italic = false,
  bold = false,
  underline = false,
): TextEditResult {
  const chars = styledChars(text);
  const before = chars.filter((c) => c.end <= start);
  const after = chars.filter((c) => c.start >= end);
  // (Read one character at a time: typed braces are ordinary characters until both are there.)
  const added = [...insert.matchAll(/[^\u0332]\u0332*/gu)].map(([piece]) => {
    const ch = String.fromCodePoint(piece.codePointAt(0)!);
    const letter = LETTER_OF.get(ch);
    const base = BASE_OF.get(ch)?.ch ?? letter?.ch ?? ch;
    return {
      ch: base,
      script: canBeSmall(base) ? (script ?? BASE_OF.get(ch)?.script) : undefined,
      italic: letter?.italic === true || (italic && ITALIC_OF.has(base)),
      bold: letter?.bold === true || (bold && BOLD_OF.has(base)),
      underline: base !== '\n' && (underline || piece.length > ch.length),
    };
  });
  const next = writeStyled([...before, ...added, ...after]);
  const last = before.length + added.length - 1;
  const caret = last < 0 ? 0 : next.ends[last];
  return { text: next.text, selectionStart: caret, selectionEnd: caret };
}

/**
 * Backspace (`-1`) or Delete (`1`) at the caret, one visible character at a time, so the braces of
 * `_{…}` never lose their partner. `null` when there is nothing to delete on that side.
 */
export function deleteTextCharacter(text: string, caret: number, direction: -1 | 1): TextEditResult | null {
  const chars = styledChars(text);
  const before = chars.filter((c) => c.end <= caret).length;
  const index = direction < 0 ? before - 1 : before;
  if (index < 0 || index >= chars.length) return null;
  const next = writeStyled(chars.filter((_, i) => i !== index));
  const last = direction < 0 ? before - 2 : before - 1;
  const at = last < 0 ? 0 : next.ends[last];
  return { text: next.text, selectionStart: at, selectionEnd: at };
}

/** The first `count` visible characters of a label, with their style. */
export function sliceText(text: string, count: number): string {
  if (!isFormattedText(text)) return text.slice(0, count);
  return writeStyled(styledChars(text).slice(0, count)).text;
}

/** Number of visible characters. */
export function visibleTextLength(text: string): number {
  return HAS_MARKUP.test(text) || STYLED_LETTERS.test(text) || text.includes(UNDERLINE) ? styledChars(text).length : text.length;
}

/**
 * The label without `_{…}` notation, italics, bold and underlines, for places that can only hold plain characters (lists, results,
 * spreadsheets, scripts): `K_{d}` → `Kd`, `2^{ΔCt}` → `2^ΔCt`. Unicode small characters (`IC₅₀`)
 * stay as they are.
 */
export function plainText(text: string): string {
  const letters = STYLED_LETTERS.test(text) ? text.replace(EVERY_STYLED, (ch) => LETTER_OF.get(ch)?.ch ?? ch) : text;
  const upright = letters.includes(UNDERLINE) ? letters.replaceAll(UNDERLINE, '') : letters;
  if (!HAS_MARKUP.test(upright)) return upright;
  return upright.replace(/([_^])\{([^{}\n]*)\}/g, (_, mark: string, body: string) => {
    const small = [...body].map((c) => SMALL_OF[mark === '_' ? 'sub' : 'sup'].get(c) ?? (BASE_OF.has(c) ? c : undefined));
    if (!small.includes(undefined)) return small.join('');
    return (mark === '^' ? '^' : '') + [...body].map((c) => BASE_OF.get(c)?.ch ?? c).join('');
  });
}

/**
 * `value` with `plainText` applied to every string in it. Returns the same object when nothing
 * changes; lists of numbers are not walked.
 */
export function plainTextDeep<T>(value: T): T {
  if (typeof value === 'string') return plainText(value) as T;
  if (!value || typeof value !== 'object' || ArrayBuffer.isView(value) || value instanceof Date) return value;
  if (Array.isArray(value)) {
    const first = value.find((v) => v !== null && v !== undefined);
    if (typeof first === 'number' && !value.some((v) => typeof v === 'string' || (v && typeof v === 'object'))) return value;
    let out: unknown[] | null = null;
    value.forEach((v, i) => {
      const p = plainTextDeep(v);
      if (p !== v) (out ??= value.slice())[i] = p;
    });
    return (out ?? value) as T;
  }
  const proto = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) return value;
  let out: Record<string, unknown> | null = null;
  for (const [k, v] of Object.entries(value)) {
    const p = plainTextDeep(v);
    if (p !== v) (out ??= { ...(value as Record<string, unknown>) })[k] = p;
  }
  return (out ?? value) as T;
}
