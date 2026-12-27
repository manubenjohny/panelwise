/**
 * Subscripts and superscripts in ordinary text strings.
 *
 * A label stays one plain string everywhere (tables, projects, analyses). Two ways of writing small
 * characters are understood, and drawn the same way on screen and in every export:
 *
 *  - the Unicode small characters: `IC₅₀`, `Ca²⁺`, `Vₘₐₓ` (what text boxes show directly);
 *  - `_{…}` and `^{…}` for characters Unicode has no small form of: `Ca_{V}1.2`, `K_{d}`.
 *
 * Without braces, `_` and `^` are ordinary characters, so names such as `k_on` never change.
 */

export type TextScript = 'sub' | 'sup';

export interface TextRun {
  text: string;
  /** Absent for text on the line. */
  script?: TextScript;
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

/** The Unicode small form of a character, when there is one. */
export function smallCharacter(ch: string, script: TextScript): string | undefined {
  return SMALL_OF[script].get(ch);
}

/** True when `text` holds a subscript or superscript of either kind. */
export function hasTextScripts(text: string): boolean {
  return HAS_SCRIPT.test(text);
}

interface StyledChar {
  ch: string;
  script?: TextScript;
  /** Where the character is written in the string (inside the braces for `_{…}`). */
  start: number;
  end: number;
}

/** Every visible character with its script; braces and markers themselves are left out. */
function styledChars(text: string): StyledChar[] {
  const out: StyledChar[] = [];
  const push = (from: number, to: number, script?: TextScript): void => {
    for (let i = from; i < to; ) {
      const ch = String.fromCodePoint(text.codePointAt(i)!);
      const small = BASE_OF.get(ch);
      out.push({ ch: small?.ch ?? ch, script: script ?? small?.script, start: i, end: i + ch.length });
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

/** Split a label into runs on the line, below it and above it. */
export function textRuns(text: string): TextRun[] {
  if (!HAS_SCRIPT.test(text)) return text ? [{ text }] : [];
  const runs: TextRun[] = [];
  for (const c of styledChars(text)) {
    const last = runs[runs.length - 1];
    if (last && last.script === c.script) last.text += c.ch;
    else runs.push(c.script ? { text: c.ch, script: c.script } : { text: c.ch });
  }
  // A small hyphen that opens or closes, or stands before a number, is a minus sign (10⁻⁶, SO₄²⁻, 2^{-ΔCt}).
  for (const r of runs) if (r.script) r.text = r.text.replace(/^-|-(?=\d|$)/g, '−');
  return runs;
}

/** `{ text, starts, ends }`: the string for styled characters, and where each one ended up. */
function writeStyled(chars: ReadonlyArray<{ ch: string; script?: TextScript }>): { text: string; starts: number[]; ends: number[] } {
  let text = '';
  const starts: number[] = [];
  const ends: number[] = [];
  for (let i = 0; i < chars.length; ) {
    const script = chars[i].script;
    let j = i;
    while (j < chars.length && chars[j].script === script) j++;
    const run = chars.slice(i, j);
    const small = script ? run.map((c) => SMALL_OF[script].get(c.ch)) : [];
    const braces = Boolean(script) && small.some((c) => c === undefined);
    if (braces) text += script === 'sub' ? '_{' : '^{';
    run.forEach((c, k) => {
      starts.push(text.length);
      text += script && !braces ? small[k]! : c.ch;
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
  const next = writeStyled(chars.map((c, i) => (inside[i] ? { ch: c.ch, script: off ? undefined : script } : c)));
  return {
    text: next.text,
    selectionStart: next.starts[inside.indexOf(true)],
    selectionEnd: next.ends[inside.lastIndexOf(true)],
  };
}

/** Replace the selection with `insert` written small (or on the line without `script`). */
export function insertTextScript(text: string, start: number, end: number, insert: string, script?: TextScript): TextEditResult {
  const chars = styledChars(text);
  const before = chars.filter((c) => c.end <= start);
  const after = chars.filter((c) => c.start >= end);
  const added = [...insert].map((ch) => {
    const base = BASE_OF.get(ch)?.ch ?? ch;
    return { ch: base, script: canBeSmall(base) ? (script ?? BASE_OF.get(ch)?.script) : undefined };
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

/** The first `count` visible characters of a label, with their small characters kept small. */
export function sliceText(text: string, count: number): string {
  if (!HAS_SCRIPT.test(text)) return text.slice(0, count);
  return writeStyled(styledChars(text).slice(0, count)).text;
}

/** Number of visible characters. */
export function visibleTextLength(text: string): number {
  return HAS_MARKUP.test(text) ? styledChars(text).length : text.length;
}

/**
 * The label without `_{…}` notation, for places that can only hold plain characters (lists, results,
 * spreadsheets, scripts): `K_{d}` → `Kd`, `2^{ΔCt}` → `2^ΔCt`. Unicode small characters (`IC₅₀`)
 * stay as they are.
 */
export function plainText(text: string): string {
  if (!HAS_MARKUP.test(text)) return text;
  return text.replace(/([_^])\{([^{}\n]*)\}/g, (_, mark: string, body: string) => {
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
