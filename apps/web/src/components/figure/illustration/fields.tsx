/**
 * The small fields of the drawing page's side panel. A field keeps what is typed to itself and gives it on
 * Enter or when it is left, so that a number half typed changes nothing.
 */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { MOLECULE_COLORS } from '@sigcurve/stat-core';

export function Row({ label, title, children }: { label: string; title?: string; children: ReactNode }) {
  return (
    <div className="ilp-row" title={title}>
      <span className="ilp-row-label">{label}</span>
      <div className="ilp-row-field">{children}</div>
    </div>
  );
}

export function Section({ title, children, testId }: { title: string; children: ReactNode; testId?: string }) {
  return (
    <section className="ilp-section" data-testid={testId}>
      <h3 className="ilp-section-title">{title}</h3>
      {children}
    </section>
  );
}

/**
 * A section that folds to its heading. Its heading tells how many things it holds; with none it starts folded,
 * so that a part with nothing of the kind takes one line. `open` keeps it open whatever was chosen. `mark`
 * stands in place of the number, for a section that holds one thing or none. `top` is shown under the heading
 * also while the section is folded: the one button that is its way in.
 */
export function Fold({ title, count, mark, testId, open: held = false, top, children }: { title: string; count: number; mark?: string; testId: string; open?: boolean; top?: ReactNode; children: ReactNode }) {
  const [chosen, setChosen] = useState<boolean | null>(null);
  const open = held || (chosen ?? count > 0);
  return (
    <section className="ilp-section" data-testid={testId}>
      <h3 className="ilp-section-title">
        <button type="button" className="ilp-fold" aria-expanded={open} data-testid={`${testId}-toggle`} title={open ? 'Fold this section' : 'Open this section'} onClick={() => setChosen(!open)}>
          <span className="ilp-fold-mark" aria-hidden="true">
            {open ? '▾' : '▸'}
          </span>
          <span>{title}</span>
          <span className="ilp-fold-count" data-testid={`${testId}-count`}>
            {mark ?? count}
          </span>
        </button>
      </h3>
      {top}
      {open && children}
    </section>
  );
}

/**
 * A slider that gives its value when it is let go (the mouse button, a key, or leaving it), not at every step:
 * what it sets may take a moment to draw.
 */
export function SliderField({
  value,
  max,
  step,
  onCommit,
  text,
  ariaLabel,
  title,
  testId,
  disabled,
}: {
  /** Its position, 0 to `max`. */
  value: number;
  max: number;
  step: number;
  onCommit: (position: number) => void;
  /** What a position means, written beside the slider. */
  text: (position: number) => string;
  ariaLabel: string;
  title?: string;
  testId: string;
  disabled?: boolean;
}) {
  const [draft, setDraft] = useState<number | null>(null);
  const moved = useRef<number | null>(null);
  const commit = () => {
    const to = moved.current;
    moved.current = null;
    setDraft(null);
    if (to !== null && to !== value) onCommit(to);
  };
  const shown = draft ?? value;
  return (
    <span className="ilp-slider">
      <input
        type="range"
        min={0}
        max={max}
        step={step}
        aria-label={ariaLabel}
        aria-valuetext={text(shown)}
        title={title}
        data-testid={testId}
        disabled={disabled}
        value={shown}
        onChange={(e) => {
          const v = Number(e.target.value);
          if (!Number.isFinite(v)) return;
          moved.current = v;
          setDraft(v);
        }}
        onPointerUp={commit}
        onKeyUp={commit}
        onBlur={commit}
      />
      <span className="ilp-slider-value" data-testid={`${testId}-value`}>
        {text(shown)}
      </span>
    </span>
  );
}

export function NumField({
  value,
  onCommit,
  onClear,
  decimals = 3,
  tidy = false,
  min,
  max,
  unit,
  placeholder,
  ariaLabel,
  title,
  testId,
  disabled,
}: {
  value: number | undefined;
  onCommit: (v: number) => void;
  /** Given: the field may be emptied, which takes the setting away. */
  onClear?: () => void;
  /** Sizes in mm are written with all three decimals. */
  decimals?: number;
  /** Without zeros at the end: for points, degrees and percent. */
  tidy?: boolean;
  min?: number;
  max?: number;
  unit?: string;
  placeholder?: string;
  ariaLabel: string;
  title?: string;
  testId?: string;
  disabled?: boolean;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  // what was typed, also before the screen has caught up with it
  const typed = useRef<string | null>(null);
  const shown = value === undefined ? '' : tidy ? String(Number(value.toFixed(decimals))) : value.toFixed(decimals);
  const drop = () => {
    typed.current = null;
    setDraft(null);
  };
  const commit = () => {
    const text = typed.current;
    drop();
    if (text === null) return;
    const t = text.trim().replace(',', '.');
    if (t === '') {
      if (onClear && value !== undefined) onClear();
      return;
    }
    let v = Number(t);
    if (!Number.isFinite(v)) return;
    if (min !== undefined) v = Math.max(min, v);
    if (max !== undefined) v = Math.min(max, v);
    if (value !== undefined && Math.abs(v - value) < 1e-9) return;
    onCommit(v);
  };
  return (
    <span className="ilp-num">
      <input
        className="sc-input"
        type="text"
        inputMode="decimal"
        aria-label={ariaLabel}
        title={title}
        data-testid={testId}
        placeholder={placeholder}
        disabled={disabled}
        value={draft ?? shown}
        onChange={(e) => {
          typed.current = e.target.value;
          setDraft(e.target.value);
        }}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') commit();
          else if (e.key === 'Escape') drop();
        }}
      />
      {unit && <span className="ilp-unit">{unit}</span>}
    </span>
  );
}

export function TextField({
  value,
  onCommit,
  onLive,
  ariaLabel,
  title,
  placeholder,
  testId,
  focus,
  max,
  drawn,
}: {
  value: string;
  onCommit: (v: string) => void;
  /** The text is drawn on the page as it is typed, so it can hold bold, italic, underlined and small characters and Greek letters. */
  drawn?: boolean;
  /** The most characters that can be kept. A longer text stays in the field, with a count, until it is shortened. */
  max?: number;
  /** Called with what is typed while it is typed, and with null when typing ends. */
  onLive?: (v: string | null) => void;
  ariaLabel: string;
  title?: string;
  placeholder?: string;
  testId?: string;
  /** A new number puts the cursor into the field, with its text selected. */
  focus?: number;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const typed = useRef<string | null>(null);
  // the text as it was when typing began: what is shown meanwhile may be the typed text itself
  const before = useRef(value);
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!focus) return;
    field.current?.focus();
    field.current?.select();
  }, [focus]);
  const drop = () => {
    typed.current = null;
    setDraft(null);
    onLive?.(null);
  };
  const over = max !== undefined && draft !== null && draft.length > max;
  const commit = () => {
    const text = typed.current;
    if (max !== undefined && text !== null && text.length > max) {
      // too long to keep: it stays in the field to be shortened, and is no longer shown on the page
      onLive?.(null);
      return;
    }
    drop();
    if (text !== null && text !== before.current) onCommit(text);
  };
  return (
    <>
    <input
      ref={field}
      className={over ? 'sc-input ilp-input-over' : 'sc-input'}
      type="text"
      aria-invalid={over || undefined}
      aria-label={ariaLabel}
      title={title}
      data-testid={testId}
      data-formatted-text={drawn ? '' : undefined}
      placeholder={placeholder}
      value={draft ?? value}
      onChange={(e) => {
        if (typed.current === null) before.current = value;
        typed.current = e.target.value;
        setDraft(e.target.value);
        onLive?.(e.target.value);
      }}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') commit();
        else if (e.key === 'Escape') drop();
      }}
    />
    {over && (
      <span className="ilp-over" role="alert" data-testid={testId ? `${testId}-over` : undefined}>
        {draft.length.toLocaleString('en-US')} of {max.toLocaleString('en-US')} characters. It is not kept until it is shortened; Esc brings the old text back.
      </span>
    )}
    </>
  );
}

export function Check({ checked, onChange, label, testId, title, disabled }: { checked: boolean; onChange: (v: boolean) => void; label: string; testId?: string; title?: string; disabled?: boolean }) {
  return (
    <label className="ilp-check" title={title}>
      <input type="checkbox" checked={checked} disabled={disabled} data-testid={testId} onChange={(e) => onChange(e.target.checked)} />
      <span>{label}</span>
    </label>
  );
}

/** A few buttons of which one is on. */
export function Choice<T extends string>({ value, options, onChange, testId, ariaLabel }: { value: T; options: ReadonlyArray<{ id: T; label: string; title?: string }>; onChange: (v: T) => void; testId: string; ariaLabel: string }) {
  return (
    <span className="ilp-choice" role="group" aria-label={ariaLabel}>
      {options.map((o) => (
        <button key={o.id} type="button" className={value === o.id ? 'on' : ''} aria-pressed={value === o.id} title={o.title} data-testid={`${testId}-${o.id}`} onClick={() => onChange(o.id)}>
          {o.label}
        </button>
      ))}
    </span>
  );
}

export function SelectField<T extends string>({ value, options, onChange, testId, ariaLabel, title, disabled }: { value: T; options: ReadonlyArray<{ id: T; label: string }>; onChange: (v: T) => void; testId?: string; ariaLabel: string; title?: string; disabled?: boolean }) {
  return (
    <select className="sc-select" aria-label={ariaLabel} title={title} disabled={disabled} data-testid={testId} value={value} onChange={(e) => onChange(e.target.value as T)}>
      {options.map((o) => (
        <option key={o.id} value={o.id}>
          {o.label}
        </option>
      ))}
    </select>
  );
}

/** Quiet colors that go together: ink and grays, the app's molecule colors, a membrane tone, and three for marks. */
export const PAGE_COLORS: readonly string[] = ['#111114', '#62626b', '#a9a9b2', '#dfe6ee', '#ffffff', ...MOLECULE_COLORS, '#d8ccb6', '#d1495b', '#4f9d74', '#6aa7c8'];

/** `#rrggbb` in small letters from what was typed (`#abc`, `AABBCC`), or null. */
export function readColor(text: string): string | null {
  const t = text.trim().toLowerCase().replace(/^#/, '');
  if (/^[0-9a-f]{6}$/.test(t)) return `#${t}`;
  if (/^[0-9a-f]{3}$/.test(t)) return `#${t[0]}${t[0]}${t[1]}${t[1]}${t[2]}${t[2]}`;
  return null;
}

/**
 * A color: a swatch that opens a few quiet colors, and a field for its code. `none` offers "None" (no fill);
 * `fallback` is the color drawn when none is set, which "Default" goes back to.
 */
export function ColorField({
  value,
  onCommit,
  testId,
  ariaLabel,
  none = false,
  fallback,
  hasDefault = true,
}: {
  /** `#rrggbb`, `none`, or undefined when the part has no color of its own. */
  value: string | undefined;
  onCommit: (v: string | undefined) => void;
  testId: string;
  ariaLabel: string;
  none?: boolean;
  fallback?: string;
  hasDefault?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<string | null>(null);
  const typed = useRef<string | null>(null);
  const other = useRef<HTMLInputElement>(null);
  const picked = useRef<string | null>(null);
  // with a usual color, "none" is a value of its own; without one, no color at all means none
  const noneValue = fallback ? 'none' : undefined;
  const isNone = value === 'none' || (value === undefined && none && !fallback);
  const drawn = isNone ? undefined : (value ?? fallback);
  const give = (v: string | undefined) => {
    if (v !== value) onCommit(v);
  };
  const giveNow = useRef(give);
  giveNow.current = give;
  // the color window of the system tells when it is closed with a `change` of its own; until then nothing is stored
  useEffect(() => {
    const el = other.current;
    if (!el || !open) return;
    const done = () => {
      const v = picked.current;
      picked.current = null;
      if (v) giveNow.current(v);
    };
    el.addEventListener('change', done);
    return () => el.removeEventListener('change', done);
  }, [open]);
  const drop = () => {
    typed.current = null;
    setDraft(null);
  };
  const commit = () => {
    const text = typed.current;
    drop();
    if (text === null) return;
    const t = text.trim().toLowerCase();
    if (t === '') {
      if ((hasDefault && fallback) || (none && !fallback)) give(undefined);
      return;
    }
    if (t === 'none') {
      if (none) give(noneValue);
      return;
    }
    const color = readColor(t);
    if (color) give(color);
  };
  return (
    <div className="ilp-color">
      <div className="ilp-color-line">
        <button
          type="button"
          className={`ilp-swatch${isNone ? ' none' : ''}`}
          style={drawn ? { background: drawn } : undefined}
          aria-label={ariaLabel}
          aria-expanded={open}
          title="Choose a color"
          data-testid={testId}
          onClick={() => setOpen((o) => !o)}
        />
        <input
          className="sc-input"
          type="text"
          spellCheck={false}
          aria-label={`${ariaLabel}, as a code`}
          data-testid={`${testId}-hex`}
          placeholder={isNone ? 'none' : (fallback ?? '')}
          value={draft ?? (value === 'none' ? 'none' : (value ?? ''))}
          onChange={(e) => {
            typed.current = e.target.value;
            setDraft(e.target.value);
          }}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === 'Enter') commit();
            else if (e.key === 'Escape') drop();
          }}
        />
      </div>
      {open && (
        <div className="ilp-color-more" data-testid={`${testId}-choices`}>
          <div className="ilp-swatches">
            {PAGE_COLORS.map((c) => (
              <button key={c} type="button" className={`ilp-swatch${c === value ? ' on' : ''}`} style={{ background: c }} title={c} aria-label={c} data-testid={`${testId}-swatch-${c.slice(1)}`} onClick={() => give(c)} />
            ))}
          </div>
          <div className="ilp-color-line">
            {none && (
              <button type="button" className="sc-btn sc-btn-sm" data-testid={`${testId}-none`} aria-pressed={isNone} onClick={() => give(noneValue)}>
                None
              </button>
            )}
            {hasDefault && fallback && (
              <button type="button" className="sc-btn sc-btn-sm" data-testid={`${testId}-default`} aria-pressed={value === undefined} title={`The usual color, ${fallback}`} onClick={() => give(undefined)}>
                Default
              </button>
            )}
            <label className="ilp-other">
              <span>Other</span>
              <input
                ref={other}
                type="color"
                data-testid={`${testId}-other`}
                key={drawn ?? 'none'}
                defaultValue={drawn && /^#[0-9a-f]{6}$/i.test(drawn) ? drawn : '#888888'}
                onChange={(e) => {
                  picked.current = e.target.value;
                }}
                onBlur={() => {
                  const v = picked.current;
                  picked.current = null;
                  if (v) give(v);
                }}
              />
            </label>
          </div>
        </div>
      )}
    </div>
  );
}
