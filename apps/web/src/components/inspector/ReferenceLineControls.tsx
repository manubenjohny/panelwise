/** Style controls for reference lines (solid / dashed / dotted, colour, width), shared by every graph kind. */
import type { ReferenceLineSpec } from '@sigcurve/stat-core';
import { NumField } from '../traces/traceControls';

/** Colour choices; `''` is the default grey. */
export const LINE_COLOUR_CHOICES: ReadonlyArray<{ value: string; label: string }> = [
  { value: '', label: 'Grey' },
  { value: '#BDBDC2', label: 'Light grey' },
  { value: '#000000', label: 'Black' },
  { value: 'custom', label: 'Other…' },
];

const CUSTOM_DEFAULT = '#D55E00';

/** The line style a reference line is drawn with (older files may only carry a dash pattern). */
export function referenceLineStyleOf(rl: Pick<ReferenceLineSpec, 'lineStyle' | 'dashArray'>): 'solid' | 'dashed' | 'dotted' {
  if (rl.lineStyle) return rl.lineStyle;
  if (rl.dashArray === undefined) return 'dashed';
  return rl.dashArray.trim() === '' ? 'solid' : 'dashed';
}

/** Which colour choice a stored colour corresponds to. */
export function lineColourChoice(color: string | undefined, choices = LINE_COLOUR_CHOICES): string {
  if (!color) return '';
  const hit = choices.find((c) => c.value && c.value !== 'custom' && c.value.toLowerCase() === color.toLowerCase());
  return hit ? hit.value : 'custom';
}

/** Colour select with a picker for "Other colour…". `undefined` means the default. */
export function LineColourPicker({
  color,
  onChange,
  testId,
  choices = LINE_COLOUR_CHOICES,
  width = 80,
}: {
  color: string | undefined;
  onChange: (color: string | undefined) => void;
  testId?: string;
  /** Width of the menu in px. */
  width?: number;
  /** Choices; `''` is the default and `custom` opens a colour picker. */
  choices?: ReadonlyArray<{ value: string; label: string }>;
}) {
  const choice = lineColourChoice(color, choices);
  return (
    <>
      <select
        className="sc-select"
        style={{ width }}
        aria-label="Line colour"
        data-testid={testId}
        value={choice}
        onChange={(e) => {
          const v = e.target.value;
          onChange(v === '' ? undefined : v === 'custom' ? color && choice === 'custom' ? color : CUSTOM_DEFAULT : v);
        }}
      >
        {choices.map((c) => (
          <option key={c.value} value={c.value}>
            {c.label}
          </option>
        ))}
      </select>
      {choice === 'custom' && (
        <input
          type="color"
          aria-label="Custom line colour"
          data-testid={testId ? `${testId}-custom` : undefined}
          value={color ?? CUSTOM_DEFAULT}
          onChange={(e) => onChange(e.target.value)}
          style={{ width: 22, height: 22, padding: 0, border: '1px solid var(--edge)', background: 'none' }}
        />
      )}
    </>
  );
}

/** Solid / dashed / dotted, colour and width of one reference line. */
export function ReferenceLineStyleControls({
  line,
  onChange,
  testId,
  defaultWidthPt = 0.5,
}: {
  line: ReferenceLineSpec;
  onChange: (patch: Partial<ReferenceLineSpec>, summary: string) => void;
  testId?: string;
  defaultWidthPt?: number;
}) {
  return (
    <span className="sc-refline-style" style={{ display: 'flex', flex: '1 1 100%', alignItems: 'center', gap: 3, flexWrap: 'wrap' }}>
      <select
        className="sc-select"
        style={{ width: 72 }}
        aria-label="Line style"
        data-testid={testId ? `${testId}-style` : undefined}
        value={referenceLineStyleOf(line)}
        onChange={(e) =>
          onChange({ lineStyle: e.target.value as 'solid' | 'dashed' | 'dotted', dashArray: undefined }, 'Changed reference line style')
        }
      >
        <option value="solid">Solid</option>
        <option value="dashed">Dashed</option>
        <option value="dotted">Dotted</option>
      </select>
      <LineColourPicker
        color={line.color}
        testId={testId ? `${testId}-color` : undefined}
        onChange={(color) => onChange({ color }, 'Changed reference line colour')}
      />
      <NumField
        ariaLabel="Line width"
        testId={testId ? `${testId}-width` : undefined}
        width={38}
        value={line.strokeWidthPt ?? defaultWidthPt}
        min={0.1}
        max={4}
        onCommit={(v) => onChange({ strokeWidthPt: v ?? defaultWidthPt }, 'Changed reference line width')}
      />
      <span style={{ color: 'var(--mute)' }}>pt</span>
    </span>
  );
}
