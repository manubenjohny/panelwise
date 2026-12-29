/** Small labelled inputs shared by the figure panel property cards. */
import { useState } from 'react';

export function Segmented<T extends string>({
  value,
  options,
  onChange,
  label,
}: {
  value: T;
  options: Array<{ id: T; label: string; title?: string }>;
  onChange: (v: T) => void;
  label: string;
}) {
  return (
    <div className="sc-subtabs full" role="radiogroup" aria-label={label} style={{ padding: 2 }}>
      {options.map((o) => (
        <button
          key={o.id}
          type="button"
          role="radio"
          aria-checked={value === o.id}
          title={o.title}
          className={`sc-subtab ${value === o.id ? 'active' : ''}`}
          onClick={() => onChange(o.id)}
          style={{ minHeight: 22, padding: '0 4px', fontSize: 11 }}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="sc-field-row-2">
      <span className="sc-field-label">{label}</span>
      {children}
    </div>
  );
}

/** A size or position as it is kept and shown: to three decimals, without zeros at its end. */
export const upTo3 = (v: number): number => Math.round(v * 1000) / 1000;

export function NumberInput({
  value,
  onCommit,
  min,
  max,
  step = 'any',
  placeholder,
  ariaLabel,
  testId,
  compact,
}: {
  value: number | undefined;
  onCommit: (v: number | undefined) => void;
  min?: number;
  max?: number;
  step?: number | 'any';
  placeholder?: string;
  ariaLabel: string;
  testId?: string;
  /** Less space beside the number, for narrow columns. */
  compact?: boolean;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const commit = () => {
    if (draft === null) return;
    const text = draft.trim();
    setDraft(null);
    if (text === '') return onCommit(undefined);
    let v = Number(text);
    if (!Number.isFinite(v)) return;
    if (min !== undefined) v = Math.max(min, v);
    if (max !== undefined) v = Math.min(max, v);
    onCommit(v);
  };
  return (
    <input
      type="number"
      className="sc-input"
      style={compact ? { paddingLeft: 5, paddingRight: 2 } : undefined}
      aria-label={ariaLabel}
      data-testid={testId}
      min={min}
      max={max}
      step={step}
      placeholder={placeholder}
      value={draft ?? (value === undefined ? '' : String(value))}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') commit();
      }}
    />
  );
}

export function TextInput({
  value,
  onCommit,
  ariaLabel,
  placeholder,
  testId,
  drawn = true,
}: {
  value: string;
  onCommit: (v: string) => void;
  ariaLabel: string;
  placeholder?: string;
  testId?: string;
  /** The text is drawn on the figure, so it can hold subscripts, superscripts and Greek letters. */
  drawn?: boolean;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const commit = () => {
    if (draft === null) return;
    const v = draft;
    setDraft(null);
    if (v !== value) onCommit(v);
  };
  return (
    <input
      className="sc-input"
      data-formatted-text={drawn ? '' : undefined}
      aria-label={ariaLabel}
      data-testid={testId}
      placeholder={placeholder}
      value={draft ?? value}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') commit();
      }}
    />
  );
}

export function Check({ checked, onChange, label, testId }: { checked: boolean; onChange: (v: boolean) => void; label: string; testId?: string }) {
  return (
    <label className="sc-row" style={{ gap: 6, fontSize: 12 }}>
      <input type="checkbox" checked={checked} data-testid={testId} onChange={(e) => onChange(e.target.checked)} />
      <span>{label}</span>
    </label>
  );
}
