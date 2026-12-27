/**
 * Subscripts, superscripts and italic letters in ordinary text strings.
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
 */

export type TextScript = 'sub' | 'sup';

export interface TextRun {
  text: string;
  /** Absent for text on the line. */
  script?: TextScript;
  italic?: true;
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

// Latin 𝘈–𝘻 and Greek 𝛢–𝜛 are written; the other Latin italics 𝐴–𝑧 (Word, LaTeX) are understood too.
const ITALIC_LETTERS = /[\u{1d608}-\u{1d63b}\u{1d6e2}-\u{1d71b}\u{1d434}-\u{1d467}\u210e]/u;
const EVERY_ITALIC = new RegExp(ITALIC_LETTERS, 'gu');
const ITALIC_OF = new Map<string, string>();
const UPRIGHT_OF = new Map<string, string>();
for (const [from, to] of [[0x1d608, 0x1d63b], [0x1d6e2, 0x1d71b], [0x1d434, 0x1d467], [0x210e, 0x210e]]) {
  for (let code = from; code <= to; code++) {
    const italic = String.fromCodePoint(code);
    const upright = italic.normalize('NFKD');
    if (upright === italic) continue;
    UPRIGHT_OF.set(italic, upright);
    if (!ITALIC_OF.has(upright)) ITALIC_OF.set(upright, italic);
  }
}
ITALIC_OF.set('µ', ITALIC_OF.get('μ')!);

/** The Unicode small form of a character, when there is one. */
export function smallCharacter(ch: string, script: TextScript): string | undefined {
  return SMALL_OF[script].get(ch);
}

/** True when `text` holds a subscript, a superscript or an italic letter. */
export function isFormattedText(text: string): boolean {
  return HAS_SCRIPT.test(text) || ITALIC_LETTERS.test(text);
}

interface CharStyle {
  ch: string;
  script?: TextScript;
  italic?: boolean;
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
      const small = BASE_OF.get(ch);
      const upright = UPRIGHT_OF.get(ch);
      out.push({ ch: small?.ch ?? upright ?? ch, script: script ?? small?.script, italic: upright !== undefined, start: i, end: i + ch.length });
      i += ch.length;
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
  return out;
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
    if (last && last.script === c.script && Boolean(last.italic) === c.italic) last.text += c.ch;
    else runs.push({ text: c.ch, ...(c.script && { script: c.script }), ...(c.italic && { italic: true as const }) });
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
    // (Unicode has no small italics.)
    const small = script ? run.map((c) => (c.italic ? undefined : SMALL_OF[script].get(c.ch))) : [];
    const braces = Boolean(script) && small.some((c) => c === undefined);
    if (braces) text += script === 'sub' ? '_{' : '^{';
    run.forEach((c, k) => {
      starts.push(text.length);
      text += script && !braces ? small[k]! : c.italic ? (ITALIC_OF.get(c.ch) ?? c.ch) : c.ch;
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

/** Replace the selection with `insert` written small (or on the line without `script`), with italic letters if asked. */
export function insertTextScript(
  text: string,
  start: number,
  end: number,
  insert: string,
  script?: TextScript,
  italic = false,
): TextEditResult {
  const chars = styledChars(text);
  const before = chars.filter((c) => c.end <= start);
  const after = chars.filter((c) => c.start >= end);
  const added = [...insert].map((ch) => {
    const base = BASE_OF.get(ch)?.ch ?? UPRIGHT_OF.get(ch) ?? ch;
    return {
      ch: base,
      script: canBeSmall(base) ? (script ?? BASE_OF.get(ch)?.script) : undefined,
      italic: UPRIGHT_OF.has(ch) || (italic && ITALIC_OF.has(base)),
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
  return HAS_MARKUP.test(text) || ITALIC_LETTERS.test(text) ? styledChars(text).length : text.length;
}

/**
 * The label without `_{…}` notation and italics, for places that can only hold plain characters (lists, results,
 * spreadsheets, scripts): `K_{d}` → `Kd`, `2^{ΔCt}` → `2^ΔCt`. Unicode small characters (`IC₅₀`)
 * stay as they are.
 */
export function plainText(text: string): string {
  const upright = ITALIC_LETTERS.test(text) ? text.replace(EVERY_ITALIC, (ch) => UPRIGHT_OF.get(ch) ?? ch) : text;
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
