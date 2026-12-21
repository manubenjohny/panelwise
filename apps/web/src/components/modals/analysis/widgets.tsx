import type { ReactNode } from 'react';
import type { TableKind } from '@sigcurve/stat-core';

/* Small controls for Prism-style parameter tabs: bold question headings, radio lists with
 * explanations, checkboxes, and the pale note boxes Prism uses for guidance. */

export function Question({ children, disabled }: { children: ReactNode; disabled?: boolean }) {
  return <div className={`sc-ap-q ${disabled ? 'disabled' : ''}`}>{children}</div>;
}

export function Group({ children, disabled }: { children: ReactNode; disabled?: boolean }) {
  return (
    <fieldset className="sc-ap-group" disabled={disabled}>
      {children}
    </fieldset>
  );
}

export function Radio<T extends string>({
  name,
  value,
  current,
  onChange,
  label,
  hint,
  disabled,
  testId,
  children,
}: {
  name: string;
  value: T;
  current: T | undefined;
  onChange: (v: T) => void;
  label: ReactNode;
  hint?: ReactNode;
  disabled?: boolean;
  testId?: string;
  children?: ReactNode;
}) {
  return (
    <div className={`sc-ap-choice ${disabled ? 'disabled' : ''}`}>
      <label>
        <input
          type="radio"
          name={name}
          checked={current === value}
          disabled={disabled}
          data-testid={testId}
          onChange={() => onChange(value)}
        />
        <span>{label}</span>
      </label>
      {hint && <div className="sc-ap-hint">{hint}</div>}
      {children && <div className="sc-ap-nested">{children}</div>}
    </div>
  );
}

export function Check({
  checked,
  onChange,
  label,
  hint,
  disabled,
  testId,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  label: ReactNode;
  hint?: ReactNode;
  disabled?: boolean;
  testId?: string;
}) {
  return (
    <div className={`sc-ap-choice ${disabled ? 'disabled' : ''}`}>
      <label>
        <input
          type="checkbox"
          checked={checked}
          disabled={disabled}
          data-testid={testId}
          onChange={(e) => onChange(e.target.checked)}
        />
        <span>{label}</span>
      </label>
      {hint && <div className="sc-ap-hint">{hint}</div>}
    </div>
  );
}

export function Field({ label, children, disabled }: { label: ReactNode; children: ReactNode; disabled?: boolean }) {
  return (
    <label className={`sc-ap-field ${disabled ? 'disabled' : ''}`}>
      <span>{label}</span>
      {children}
    </label>
  );
}

export function NumberInput({
  value,
  onChange,
  min,
  max,
  step,
  disabled,
  width = 90,
  testId,
}: {
  value: number | undefined;
  onChange: (v: number) => void;
  min?: number;
  max?: number;
  step?: number;
  disabled?: boolean;
  width?: number;
  testId?: string;
}) {
  return (
    <input
      type="number"
      className="sc-input"
      style={{ width }}
      value={value ?? ''}
      min={min}
      max={max}
      step={step}
      disabled={disabled}
      data-testid={testId}
      onChange={(e) => {
        const v = Number(e.target.value);
        if (e.target.value !== '' && Number.isFinite(v)) onChange(v);
      }}
    />
  );
}

export function Select<T extends string>({
  value,
  onChange,
  options,
  disabled,
  width,
  testId,
}: {
  value: T | undefined;
  onChange: (v: T) => void;
  options: Array<{ value: T; label: string; disabled?: boolean }>;
  disabled?: boolean;
  width?: number;
  testId?: string;
}) {
  return (
    <select
      className="sc-select"
      style={width ? { width } : undefined}
      value={value ?? ''}
      disabled={disabled}
      data-testid={testId}
      onChange={(e) => onChange(e.target.value as T)}
    >
      {options.map((o) => (
        <option key={o.value} value={o.value} disabled={o.disabled}>
          {o.label}
        </option>
      ))}
    </select>
  );
}

/** Pale guidance box, as on Prism's Repeated Measures tab. */
export function Note({ children, tone = 'info' }: { children: ReactNode; tone?: 'info' | 'warn' }) {
  return <div className={`sc-ap-note ${tone}`}>{children}</div>;
}

/** "95%" for alpha 0.05. */
export function confidencePercent(alpha: number | undefined): string {
  return `${Number(((1 - (alpha ?? 0.05)) * 100).toFixed(4))}%`;
}

/** Prism's confidence-level drop-down (90 / 95 / 99 %, plus a stored custom level); sets alpha = 1 − level. */
export function ConfidenceLevel({
  alpha,
  onChange,
  testId,
  disabled,
}: {
  alpha: number | undefined;
  onChange: (alpha: number) => void;
  testId?: string;
  disabled?: boolean;
}) {
  const key = String(alpha ?? 0.05);
  const options = [
    { value: '0.1', label: '90%' },
    { value: '0.05', label: '95%' },
    { value: '0.01', label: '99%' },
  ];
  if (!options.some((o) => o.value === key)) options.push({ value: key, label: confidencePercent(Number(key)) });
  return <Select value={key} onChange={(v) => onChange(Number(v))} options={options} width={100} testId={testId} disabled={disabled} />;
}

const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';

/**
 * Miniature of the data sheet ("Data arrangement" in Prism), showing how values are laid out for
 * this table format. `highlight` marks the cells one test compares.
 */
export function DataArrangement({
  kind,
  subcolumns = 2,
  highlight = 'replicates',
  dataSetNames,
}: {
  kind: TableKind;
  subcolumns?: number;
  highlight?: 'replicates' | 'row' | 'subcolumn' | 'none';
  dataSetNames?: string[];
}) {
  const sets = (dataSetNames && dataSetNames.length > 0 ? dataSetNames : ['Group A', 'Group B', 'Group C']).slice(0, 3);
  const subs = kind === 'grouped' || kind === 'xy' ? Math.max(1, Math.min(subcolumns, 3)) : 1;
  const formatLabel: Record<string, string> = {
    grouped: 'Grouped',
    column: 'Column',
    xy: 'XY',
    nested: 'Nested',
    contingency: 'Contingency',
    survival: 'Survival',
    parts_of_whole: 'Parts of whole',
    multiple_variables: 'Multiple variables',
  };
  const hl = (row: number, set: number, sub: number) => {
    if (highlight === 'none') return false;
    if (highlight === 'replicates') return row === 0 && set === 0;
    if (highlight === 'row') return row === 0;
    return set === 0 && sub === 0;
  };
  return (
    <div className="sc-ap-arrangement" aria-hidden>
      <table>
        <thead>
          <tr>
            <th className="fmt" rowSpan={kind === 'grouped' || kind === 'xy' ? 3 : 2} colSpan={2}>
              <span>Table format:</span>
              <strong>{formatLabel[kind] ?? kind}</strong>
            </th>
            {kind === 'xy' && <th rowSpan={2}>X</th>}
            {sets.map((n, i) => (
              <th key={i} colSpan={subs} className="set">
                {n}
              </th>
            ))}
          </tr>
          <tr>
            {sets.map((_, i) => (
              <th key={i} colSpan={subs} className="title">
                Title
              </th>
            ))}
          </tr>
          {(kind === 'grouped' || kind === 'xy') && (
            <tr>
              {kind === 'xy' && <th className="sub">X</th>}
              {sets.flatMap((_, i) =>
                Array.from({ length: subs }, (__, k) => (
                  <th key={`${i}-${k}`} className="sub">
                    {LETTERS[i]}:Y{k + 1}
                  </th>
                )),
              )}
            </tr>
          )}
        </thead>
        <tbody>
          {[0, 1, 2, 3].map((r) => (
            <tr key={r} className={r === 3 ? 'torn' : undefined}>
              <td className="rownum">{r + 1}</td>
              <td className="rowtitle">{kind === 'grouped' || kind === 'contingency' ? 'Title' : ''}</td>
              {kind === 'xy' && <td />}
              {sets.flatMap((_, i) =>
                Array.from({ length: subs }, (__, k) => (
                  <td key={`${i}-${k}`} className={hl(r, i, k) ? 'hl' : undefined} />
                )),
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Small preview figure for a Residuals-tab graph choice. */
export function ResidualGraphCard({
  title,
  question,
  checked,
  onChange,
  kind,
  testId,
}: {
  title: string;
  question: string;
  checked: boolean;
  onChange: (v: boolean) => void;
  kind: 'residual' | 'homoscedasticity' | 'qq';
  testId?: string;
}) {
  const pts =
    kind === 'qq'
      ? [
          [12, 58],
          [20, 52],
          [26, 47],
          [33, 42],
          [40, 37],
          [47, 33],
          [55, 27],
          [62, 22],
          [70, 16],
        ]
      : [
          [12, 22],
          [18, 44],
          [24, 30],
          [30, 36],
          [38, 26],
          [44, 34],
          [52, 24],
          [58, 38],
          [66, 30],
          [72, 34],
        ];
  return (
    <label className={`sc-ap-graphcard ${checked ? 'on' : ''}`}>
      <span className="sc-row" style={{ gap: 6 }}>
        <input type="checkbox" checked={checked} data-testid={testId} onChange={(e) => onChange(e.target.checked)} />
        <span>{title}</span>
      </span>
      <svg viewBox="0 0 86 70" width="150" height="112">
        <text x="43" y="9" textAnchor="middle" fontSize="7" fontStyle="italic" fill="currentColor">
          {question}
        </text>
        <path d="M8 12V62H82" stroke="currentColor" strokeWidth="0.8" fill="none" />
        {kind === 'residual' && <path d="M8 31H82" stroke="currentColor" strokeWidth="0.6" strokeDasharray="2 2" />}
        {kind === 'qq' && <path d="M10 62L80 12" stroke="currentColor" strokeWidth="0.6" strokeDasharray="2 2" />}
        {pts.map(([x, y], i) => (
          <circle key={i} cx={x} cy={kind === 'homoscedasticity' ? Math.min(60, (y as number) + 10) : y} r="1.8" fill="none" stroke="var(--mute)" strokeWidth="0.8" />
        ))}
      </svg>
    </label>
  );
}
