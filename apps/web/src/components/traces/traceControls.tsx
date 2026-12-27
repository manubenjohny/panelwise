/** Small form controls and the scene → SVG view shared by the recording (trace) screens. */
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { renderSceneToSvg, type SceneDocument } from '@sigcurve/stat-core';
import { screenPicture } from '../../store/screenPictures';
import { Drawing } from '../Drawing';

/** Number input that commits on blur or Enter (typing "1e" or "-" does not commit). */
export function NumField({
  value,
  onCommit,
  step,
  min,
  max,
  width = 72,
  ariaLabel,
  placeholder,
  allowEmpty,
  testId,
}: {
  value: number | null | undefined;
  onCommit: (v: number | null) => void;
  step?: number;
  min?: number;
  max?: number;
  width?: number;
  ariaLabel: string;
  placeholder?: string;
  allowEmpty?: boolean;
  testId?: string;
}) {
  const shown = value === null || value === undefined || !Number.isFinite(value) ? '' : String(Number(value.toPrecision(8)));
  const [draft, setDraft] = useState(shown);
  useEffect(() => setDraft(shown), [shown]);
  const commit = () => {
    const t = draft.trim().replace(',', '.').replace('−', '-');
    if (t === '') {
      if (allowEmpty) onCommit(null);
      else setDraft(shown);
      return;
    }
    let v = Number(t);
    if (!Number.isFinite(v)) {
      setDraft(shown);
      return;
    }
    if (min !== undefined) v = Math.max(min, v);
    if (max !== undefined) v = Math.min(max, v);
    if (v !== value) onCommit(v);
    else setDraft(shown);
  };
  return (
    <input
      className="sc-input tr-num"
      style={{ width }}
      inputMode="decimal"
      aria-label={ariaLabel}
      placeholder={placeholder}
      value={draft}
      step={step}
      data-testid={testId}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          commit();
        } else if (e.key === 'Escape') {
          setDraft(shown);
        }
      }}
    />
  );
}

export function Field({ label, children, unit }: { label: string; children: ReactNode; unit?: string }) {
  return (
    <label className="tr-field">
      <span className="tr-field-label">{label}</span>
      <span className="tr-field-control">
        {children}
        {unit && <span className="tr-field-unit">{unit}</span>}
      </span>
    </label>
  );
}

export function Choice<T extends string>({
  value,
  options,
  onChange,
  ariaLabel,
  testId,
}: {
  value: T;
  options: ReadonlyArray<{ value: T; label: string }>;
  onChange: (v: T) => void;
  ariaLabel: string;
  testId?: string;
}) {
  return (
    <select
      className="sc-select tr-select"
      value={value}
      aria-label={ariaLabel}
      data-testid={testId}
      onChange={(e) => onChange(e.target.value as T)}
    >
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  );
}

/** Renders a scene document as inline SVG that scales to its container's width. */
export function SceneSvg({ doc, className, testId }: { doc: SceneDocument; className?: string; testId?: string }) {
  const markup = useMemo(() => renderSceneToSvg(doc, { resolveImageHref: screenPicture }), [doc]);
  // The renderer escapes every text node and attribute it writes.
  return <Drawing markup={markup} className={`tr-scene ${className ?? ''}`} data-testid={testId} />;
}

export function formatValue(v: number | null | undefined, digits = 4): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return '–';
  const a = Math.abs(v);
  if (a !== 0 && (a >= 1e5 || a < 1e-3)) return v.toExponential(2).replace('-', '−');
  return Number(v.toPrecision(digits)).toString().replace('-', '−');
}
