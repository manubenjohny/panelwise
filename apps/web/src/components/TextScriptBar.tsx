/**
 * Bold, italic, underline, subscript, superscript and Greek letters for every text box whose text is drawn
 * on a graph or figure.
 *
 * A box joins by carrying `data-formatted-text` ("plain" for text that can only hold plain characters,
 * such as a figure legend). While one has the focus, a small bar shows above it: B, I and U make the
 * selected characters bold, italic or underlined and x₂ and x² make them small (or the next ones typed,
 * when nothing is selected), Ω opens the letters.
 */
import { Fragment, useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import {
  deleteTextCharacter,
  isFormattedText,
  insertTextScript,
  plainText,
  textRuns,
  toggleTextBold,
  toggleTextItalic,
  toggleTextScript,
  toggleTextUnderline,
  type TextEditResult,
  type TextScript,
} from '@sigcurve/stat-core';

type TextBox = HTMLInputElement | HTMLTextAreaElement;

/** A label with its small, italic, bold and underlined characters drawn as such. */
export function RichLabel({ text }: { text: string }): ReactNode {
  if (!isFormattedText(text)) return text;
  return (
    <span className="sc-rich-label">
      {textRuns(text).map((r, i) => {
        let body: ReactNode = r.text;
        if (r.italic) body = <i>{body}</i>;
        if (r.bold) body = <b>{body}</b>;
        if (r.underline) body = <u>{body}</u>;
        return r.script === 'sub' ? <sub key={i}>{body}</sub> : r.script === 'sup' ? <sup key={i}>{body}</sup> : <Fragment key={i}>{body}</Fragment>;
      })}
    </span>
  );
}

const LETTERS: ReadonlyArray<{ title: string; items: ReadonlyArray<readonly [string, string]> }> = [
  {
    title: 'Greek',
    items: [
      ['α', 'alpha'], ['β', 'beta'], ['γ', 'gamma'], ['δ', 'delta'], ['ε', 'epsilon'], ['ζ', 'zeta'], ['η', 'eta'], ['θ', 'theta'],
      ['ι', 'iota'], ['κ', 'kappa'], ['λ', 'lambda'], ['μ', 'mu, micro'], ['ν', 'nu'], ['ξ', 'xi'], ['π', 'pi'], ['ρ', 'rho'],
      ['σ', 'sigma'], ['τ', 'tau'], ['υ', 'upsilon'], ['φ', 'phi'], ['χ', 'chi'], ['ψ', 'psi'], ['ω', 'omega'], ['Γ', 'capital gamma'],
      ['Δ', 'capital delta'], ['Θ', 'capital theta'], ['Λ', 'capital lambda'], ['Π', 'capital pi'], ['Σ', 'capital sigma'], ['Φ', 'capital phi'], ['Ψ', 'capital psi'], ['Ω', 'capital omega, ohm'],
    ],
  },
  {
    title: 'Symbols',
    items: [
      ['±', 'plus or minus'], ['×', 'times'], ['·', 'middle dot'], ['−', 'minus'], ['°', 'degree'], ['≤', 'less than or equal'], ['≥', 'greater than or equal'], ['≈', 'about equal'],
      ['≠', 'not equal'], ['∞', 'infinity'], ['√', 'square root'], ['→', 'arrow'], ['Å', 'angstrom'], ['′', 'prime'], ['″', 'double prime'], ['∝', 'proportional to'],
    ],
  },
];

const boxOf = (target: EventTarget | null): TextBox | null => {
  if (!(target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement)) return null;
  return target.hasAttribute('data-formatted-text') && !target.readOnly && !target.disabled ? target : null;
};

/** True while the bar itself is typing, so its own changes are not handled again. */
let writing = false;

/** True in the middle of a character written as two units (all italic and bold letters are), or before its underline. */
const splitsCharacter = (text: string, at: number): boolean =>
  at > 0 && at < text.length && ((/[\udc00-\udfff]/.test(text[at]) && /[\ud800-\udbff]/.test(text[at - 1])) || text[at] === '\u0332');

/** Put `next` in the box as if it were typed: undo keeps working, and React sees the change. */
function writeBox(box: TextBox, next: TextEditResult): void {
  const old = box.value;
  if (next.text !== old) {
    let from = 0;
    while (from < old.length && from < next.text.length && old[from] === next.text[from]) from++;
    if (splitsCharacter(old, from) || splitsCharacter(next.text, from)) from--;
    let tail = 0;
    while (tail < old.length - from && tail < next.text.length - from && old[old.length - 1 - tail] === next.text[next.text.length - 1 - tail]) tail++;
    if (splitsCharacter(old, old.length - tail) || splitsCharacter(next.text, next.text.length - tail)) tail--;
    const middle = next.text.slice(from, next.text.length - tail);
    box.setSelectionRange(from, old.length - tail);
    writing = true;
    try {
      document.execCommand(middle ? 'insertText' : 'delete', false, middle);
    } catch {
      /* written below */
    } finally {
      writing = false;
    }
    if (box.value !== next.text) {
      const proto = box instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(proto, 'value')?.set?.call(box, next.text);
      box.dispatchEvent(new Event('input', { bubbles: true }));
    }
  }
  const select = () => {
    if (document.activeElement === box && box.value === next.text) box.setSelectionRange(next.selectionStart, next.selectionEnd);
  };
  select();
  requestAnimationFrame(select);
}

/** Plain-only boxes keep the small characters that exist, and write the others on the line. */
const forBox = (box: TextBox, r: TextEditResult): TextEditResult => {
  if (box.getAttribute('data-formatted-text') !== 'plain') return r;
  return { text: plainText(r.text), selectionStart: plainText(r.text.slice(0, r.selectionStart)).length, selectionEnd: plainText(r.text.slice(0, r.selectionEnd)).length };
};

export function TextScriptBar() {
  const [box, setBox] = useState<TextBox | null>(null);
  const [mode, setMode] = useState<TextScript | null>(null);
  const [italic, setItalic] = useState(false);
  const [bold, setBold] = useState(false);
  const [underline, setUnderline] = useState(false);
  const [letters, setLetters] = useState(false);
  const [value, setValue] = useState('');
  const [note, setNote] = useState('');
  const [place, setPlace] = useState<{ left: number; top: number } | null>(null);
  const bar = useRef<HTMLDivElement>(null);
  const boxRef = useRef<TextBox | null>(null);
  const modeRef = useRef<TextScript | null>(null);
  const italicRef = useRef(false);
  const boldRef = useRef(false);
  const underlineRef = useRef(false);
  boxRef.current = box;
  modeRef.current = mode;
  italicRef.current = italic;
  boldRef.current = bold;
  underlineRef.current = underline;
  /** Replace the selection with typed or picked characters, in the styles that are switched on. */
  const typed = (el: TextBox, start: number, end: number, text: string): TextEditResult =>
    forBox(el, insertTextScript(el.value, start, end, text, modeRef.current ?? undefined, italicRef.current, boldRef.current, underlineRef.current));

  const small = useCallback((script: TextScript) => {
    const el = boxRef.current;
    if (!el) return;
    const start = el.selectionStart ?? el.value.length;
    const end = el.selectionEnd ?? start;
    setNote('');
    if (start === end) {
      setMode((m) => (m === script ? null : script));
      return;
    }
    const next = forBox(el, toggleTextScript(el.value, start, end, script));
    if (next.text === el.value) setNote(el.getAttribute('data-formatted-text') === 'plain' ? 'No small form of this letter exists for plain text' : '');
    writeBox(el, next);
  }, []);

  const slant = useCallback(() => {
    const el = boxRef.current;
    if (!el) return;
    if (el.getAttribute('data-formatted-text') === 'plain') {
      setNote('This text can only hold upright letters');
      return;
    }
    const start = el.selectionStart ?? el.value.length;
    const end = el.selectionEnd ?? start;
    setNote('');
    if (start === end) setItalic((on) => !on);
    else writeBox(el, toggleTextItalic(el.value, start, end));
  }, []);

  const strong = useCallback(() => {
    const el = boxRef.current;
    if (!el) return;
    if (el.getAttribute('data-formatted-text') === 'plain') {
      setNote('This text can only hold regular letters');
      return;
    }
    const start = el.selectionStart ?? el.value.length;
    const end = el.selectionEnd ?? start;
    setNote('');
    if (start === end) {
      setBold((on) => !on);
      return;
    }
    const next = toggleTextBold(el.value, start, end);
    if (next.text === el.value) setNote('Only letters and digits have a bold form; signs follow the letters around them');
    writeBox(el, next);
  }, []);

  const line = useCallback(() => {
    const el = boxRef.current;
    if (!el) return;
    if (el.getAttribute('data-formatted-text') === 'plain') {
      setNote('This text cannot be underlined');
      return;
    }
    const start = el.selectionStart ?? el.value.length;
    const end = el.selectionEnd ?? start;
    setNote('');
    if (start === end) setUnderline((on) => !on);
    else writeBox(el, toggleTextUnderline(el.value, start, end));
  }, []);

  const letter = useCallback((ch: string) => {
    const el = boxRef.current;
    if (!el) return;
    const start = el.selectionStart ?? el.value.length;
    writeBox(el, typed(el, start, el.selectionEnd ?? start, ch));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const onFocusIn = (e: FocusEvent) => {
      const next = boxOf(e.target);
      if (next === boxRef.current) return;
      setBox(next);
      setValue(next?.value ?? '');
      setMode(null);
      setItalic(false);
      setBold(false);
      setUnderline(false);
      setLetters(false);
      setNote('');
    };
    const onFocusOut = (e: FocusEvent) => {
      if (e.target !== boxRef.current || boxOf(e.relatedTarget)) return;
      setBox(null);
      setMode(null);
      setItalic(false);
      setBold(false);
      setUnderline(false);
      setLetters(false);
    };
    const onInput = (e: Event) => {
      if (e.target === boxRef.current) setValue(boxRef.current!.value);
    };
    const onBeforeInput = (e: InputEvent) => {
      const el = boxRef.current;
      if (writing || !el || e.target !== el || e.isComposing) return;
      const start = el.selectionStart ?? 0;
      const end = el.selectionEnd ?? start;
      if (e.inputType === 'insertText' && e.data && (modeRef.current || italicRef.current || boldRef.current || underlineRef.current)) {
        e.preventDefault();
        writeBox(el, typed(el, start, end, e.data));
        return;
      }
      // Inside `_{…}` a character is deleted together with braces left empty by it, and an underlined one with its line.
      if (!/[_^]\{|\u0332/.test(el.value)) return;
      const back = e.inputType === 'deleteContentBackward';
      if (!back && e.inputType !== 'deleteContentForward') return;
      const next = start === end ? deleteTextCharacter(el.value, start, back ? -1 : 1) : insertTextScript(el.value, start, end, '');
      e.preventDefault();
      if (next) writeBox(el, next);
    };
    // Capture: some editors keep their keys to themselves.
    const onKeyDown = (e: KeyboardEvent) => {
      if (!boxRef.current || e.target !== boxRef.current || !(e.ctrlKey || e.metaKey) || e.altKey) return;
      const letterKey = !e.shiftKey && (e.code === 'KeyI' || e.code === 'KeyB' || e.code === 'KeyU');
      if (e.code !== 'Equal' && !letterKey) return;
      e.preventDefault();
      e.stopPropagation();
      if (!letterKey) small(e.shiftKey ? 'sup' : 'sub');
      else if (e.code === 'KeyI') slant();
      else if (e.code === 'KeyB') strong();
      else line();
    };
    document.addEventListener('focusin', onFocusIn);
    document.addEventListener('focusout', onFocusOut);
    document.addEventListener('input', onInput, true);
    document.addEventListener('beforeinput', onBeforeInput, true);
    document.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('focusin', onFocusIn);
      document.removeEventListener('focusout', onFocusOut);
      document.removeEventListener('input', onInput, true);
      document.removeEventListener('beforeinput', onBeforeInput, true);
      document.removeEventListener('keydown', onKeyDown, true);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [small, slant, strong, line]);

  // Sit above the box, at its right end, and follow it when the page scrolls or changes.
  useLayoutEffect(() => {
    if (!box) {
      setPlace(null);
      return;
    }
    const follow = () => {
      // An editor that closes without a blur event takes its box with it.
      if (!box.isConnected) {
        setBox(null);
        return;
      }
      const own = bar.current;
      if (!own) return;
      const r = box.getBoundingClientRect();
      const w = own.offsetWidth;
      const h = own.offsetHeight;
      const left = Math.round(Math.max(4, Math.min(window.innerWidth - w - 4, r.right - w)));
      const top = Math.round(r.top - h - 4 >= 4 ? r.top - h - 4 : Math.min(window.innerHeight - h - 4, r.bottom + 4));
      setPlace((p) => (p && p.left === left && p.top === top ? p : { left, top }));
    };
    follow();
    const timer = window.setInterval(follow, 200);
    window.addEventListener('scroll', follow, true);
    window.addEventListener('resize', follow);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('scroll', follow, true);
      window.removeEventListener('resize', follow);
    };
  }, [box, letters, value, note, mode, italic, bold, underline]);

  // The box keeps the focus, and an open menu or dialog does not take the press as a click outside it.
  useEffect(() => {
    const own = bar.current;
    if (!own) return;
    const keep = (e: Event) => {
      e.preventDefault();
      e.stopPropagation();
    };
    own.addEventListener('mousedown', keep);
    own.addEventListener('pointerdown', keep);
    return () => {
      own.removeEventListener('mousedown', keep);
      own.removeEventListener('pointerdown', keep);
    };
  }, [box]);

  if (!box) return null;
  const typing = [bold && 'bold', italic && 'italic', underline && 'underlined', mode === 'sub' ? 'subscript' : mode && 'superscript'].filter(Boolean).join(' ');
  const hint = note || (typing && `Typing ${typing}; click again to stop`);
  return (
    <div
      ref={bar}
      className="sc-script-bar"
      role="toolbar"
      aria-label="Bold, italic, underline, subscript, superscript and Greek letters"
      data-testid="text-script-bar"
      style={{ left: place?.left ?? 0, top: place?.top ?? 0, visibility: place ? 'visible' : 'hidden' }}
    >
      {(/[_^]\{/.test(value) || hint) && (
        <div className="sc-script-note">
          {/[_^]\{/.test(value) && (
            <span className="sc-script-preview" data-testid="text-script-preview" title="How it is drawn">
              <RichLabel text={value} />
            </span>
          )}
          {hint && <span>{hint}</span>}
        </div>
      )}
      {letters && (
        <div className="sc-script-letters" data-testid="text-script-letters">
          {LETTERS.map((g) => (
            <div key={g.title} role="group" aria-label={g.title}>
              {g.items.map(([ch, name]) => (
                <button key={ch} type="button" tabIndex={-1} title={name} aria-label={name} onClick={() => letter(ch)}>
                  {ch}
                </button>
              ))}
            </div>
          ))}
        </div>
      )}
      <div className="sc-script-buttons">
        <button type="button" tabIndex={-1} aria-pressed={bold} aria-label="Bold" title="Bold (Ctrl+B): the selected letters and digits, or the next ones typed" data-testid="text-script-bold" onClick={strong}>
          <b>B</b>
        </button>
        <button type="button" tabIndex={-1} aria-pressed={italic} aria-label="Italic" title="Italic, for variables (Ctrl+I): the selected letters, or the next ones typed" data-testid="text-script-italic" onClick={slant}>
          <i>I</i>
        </button>
        <button type="button" tabIndex={-1} aria-pressed={underline} aria-label="Underline" title="Underline (Ctrl+U): the selected characters, or the next ones typed" data-testid="text-script-underline" onClick={line}>
          <u>U</u>
        </button>
        <button type="button" tabIndex={-1} aria-pressed={mode === 'sub'} aria-label="Subscript" title="Subscript (Ctrl+=): the selected letters, or the next ones typed" data-testid="text-script-sub" onClick={() => small('sub')}>
          x<sub>2</sub>
        </button>
        <button type="button" tabIndex={-1} aria-pressed={mode === 'sup'} aria-label="Superscript" title="Superscript (Ctrl+Shift+=): the selected letters, or the next ones typed" data-testid="text-script-sup" onClick={() => small('sup')}>
          x<sup>2</sup>
        </button>
        <button type="button" tabIndex={-1} aria-pressed={letters} aria-label="Greek letters and symbols" title="Greek letters and symbols" data-testid="text-script-greek" onClick={() => setLetters((v) => !v)}>
          Ω
        </button>
      </div>
    </div>
  );
}
