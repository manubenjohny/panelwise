import type { FamilyCorrection, ReportOptions } from '@sigcurve/stat-core';
import { Field, Group, Question, Radio, Select } from '../widgets';

/* Pieces shared by the Contingency, Survival, Correlation and PCA dialogs: Prism's "Output" section
 * (significant digits and P value style) and a multiple-comparisons chooser for a family of P values. */

export const CORRECTION_LABEL: Record<FamilyCorrection, string> = {
  none: 'No correction (each P value stands alone)',
  holm_sidak: 'Holm–Šídák',
  sidak: 'Šídák',
  bonferroni: 'Bonferroni',
  bky_fdr: 'Two-stage step-up method of Benjamini, Krieger and Yekutieli',
  bh_fdr: 'Original FDR method of Benjamini and Hochberg',
  by_fdr: 'Corrected method of Benjamini and Yekutieli',
};

export function isFdr(c: FamilyCorrection | undefined): boolean {
  return c === 'bh_fdr' || c === 'by_fdr' || c === 'bky_fdr';
}

/** "Holm–Šídák correction (significant if adjusted P < 0.05)" etc. */
export function correctionLine(c: FamilyCorrection, alpha: number, fdrQ: number | undefined, count: number, noun: string): string {
  if (c === 'none') return `No correction for multiple comparisons: each of the ${count} ${noun} P values stands alone (significant if P < ${alpha})`;
  if (isFdr(c)) {
    return `False Discovery Rate across the ${count} ${noun}: ${CORRECTION_LABEL[c]}, q value for each, discovery if q < ${fdrQ ?? alpha}`;
  }
  return `${CORRECTION_LABEL[c]} correction across the ${count} ${noun}: multiplicity-adjusted P for each, significant if adjusted P < ${alpha}`;
}

type Approach = 'hypothesis' | 'fdr' | 'none';

const approachOf = (c: FamilyCorrection): Approach => (c === 'none' ? 'none' : isFdr(c) ? 'fdr' : 'hypothesis');

/** Prism's three approaches to multiple comparisons, each with its test list. */
export function FamilyCorrectionChooser({
  correction,
  fdrQ,
  alpha,
  onChange,
  disabled,
  name,
}: {
  correction: FamilyCorrection;
  fdrQ: number | undefined;
  alpha: number;
  onChange: (next: { correction: FamilyCorrection; fdrQ?: number }) => void;
  disabled?: boolean;
  name: string;
}) {
  const approach = approachOf(correction);
  const fwer: FamilyCorrection[] = ['holm_sidak', 'sidak', 'bonferroni'];
  const fdr: FamilyCorrection[] = ['bky_fdr', 'bh_fdr', 'by_fdr'];
  const q = fdrQ ?? 0.05;
  return (
    <Group disabled={disabled}>
      <Radio
        name={`${name}-approach`}
        value="hypothesis"
        current={disabled ? undefined : approach}
        onChange={() => onChange({ correction: 'holm_sidak' })}
        label="Correct for multiple comparisons using statistical hypothesis testing."
        hint={`Adjusted P values; significant if the adjusted P is below α = ${alpha}.`}
        testId={`${name}-hypothesis`}
      >
        <Field label="Test:" disabled={disabled || approach !== 'hypothesis'}>
          <Select
            value={approach === 'hypothesis' ? correction : 'holm_sidak'}
            disabled={disabled || approach !== 'hypothesis'}
            onChange={(v) => onChange({ correction: v })}
            options={fwer.map((m, i) => ({ value: m, label: `${CORRECTION_LABEL[m]}${i === 0 ? ' (recommended)' : ''}` }))}
            width={300}
            testId={`${name}-fwer`}
          />
        </Field>
      </Radio>
      <Radio
        name={`${name}-approach`}
        value="fdr"
        current={disabled ? undefined : approach}
        onChange={() => onChange({ correction: 'bky_fdr', fdrQ: q })}
        label="Correct for multiple comparisons by controlling the False Discovery Rate."
        hint="Reports a q value for each comparison; comparisons with q below Q are discoveries."
        testId={`${name}-fdr`}
      >
        <Field label="Method:" disabled={disabled || approach !== 'fdr'}>
          <Select
            value={approach === 'fdr' ? correction : 'bky_fdr'}
            disabled={disabled || approach !== 'fdr'}
            onChange={(v) => onChange({ correction: v, fdrQ: q })}
            options={fdr.map((m, i) => ({ value: m, label: `${CORRECTION_LABEL[m]}${i === 0 ? ' (recommended)' : ''}` }))}
            width={420}
            testId={`${name}-fdr-method`}
          />
        </Field>
        <Field label="Desired false discovery rate (Q):" disabled={disabled || approach !== 'fdr'}>
          <Select
            value={String(q)}
            disabled={disabled || approach !== 'fdr'}
            onChange={(v) => onChange({ correction, fdrQ: Number(v) })}
            options={[
              ...['0.01', '0.05', '0.1'].map((v) => ({ value: v, label: `${Number(v) * 100}%` })),
              ...(['0.01', '0.05', '0.1'].includes(String(q)) ? [] : [{ value: String(q), label: `${Number((q * 100).toFixed(4))}%` }]),
            ]}
            width={100}
            testId={`${name}-q`}
          />
        </Field>
      </Radio>
      <Radio
        name={`${name}-approach`}
        value="none"
        current={disabled ? undefined : approach}
        onChange={() => onChange({ correction: 'none' })}
        label="Don't correct for multiple comparisons. Each comparison stands alone."
        testId={`${name}-none`}
      />
    </Group>
  );
}

/** Prism's "Output" section: significant digits and P value style for the results sheet. */
export function OutputOptions({
  report,
  setReport,
  prefix,
}: {
  report: ReportOptions | undefined;
  setReport: (r: ReportOptions) => void;
  prefix: string;
}) {
  const r = report ?? {};
  const set = (patch: Partial<ReportOptions>) => setReport({ ...r, ...patch });
  return (
    <>
      <Question>Output</Question>
      <Field label="Show this many significant digits (for everything except P values):">
        <input
          type="number"
          className="sc-input"
          style={{ width: 64 }}
          min={2}
          max={15}
          value={r.significantDigits ?? 4}
          data-testid={`${prefix}-digits`}
          onChange={(e) => {
            const v = Math.round(Number(e.target.value));
            if (Number.isFinite(v) && v >= 1 && v <= 15) set({ significantDigits: v });
          }}
        />
      </Field>
      <Field label="P value style:">
        <Select
          value={r.pValueStyle ?? 'gp'}
          onChange={(v) => set({ pValueStyle: v })}
          testId={`${prefix}-pstyle`}
          width={380}
          options={[
            { value: 'gp', label: 'GP: 0.1234 (ns), 0.0332 (*), 0.0021 (**), 0.0002 (***), <0.0001 (****)' },
            { value: 'apa', label: 'APA: .033 (*), .002 (**), <.001 (***)' },
            { value: 'nejm', label: 'NEJM: 0.03 (*), 0.002 (**), <0.001 (***)' },
            { value: 'decimal', label: 'Decimal: 0.0332 with N digits' },
          ]}
        />
      </Field>
      {r.pValueStyle === 'decimal' && (
        <Field label="N =">
          <input
            type="number"
            className="sc-input"
            style={{ width: 64 }}
            min={1}
            max={15}
            value={r.pValueDigits ?? 4}
            onChange={(e) => {
              const v = Math.round(Number(e.target.value));
              if (Number.isFinite(v) && v >= 1 && v <= 15) set({ pValueDigits: v });
            }}
          />
        </Field>
      )}
    </>
  );
}

/** Summary line for the Output choices. */
export function outputLine(report: ReportOptions | undefined): string {
  const style = report?.pValueStyle ?? 'gp';
  const styleName =
    style === 'decimal' ? `decimal P values with ${report?.pValueDigits ?? 4} digits` : `${style.toUpperCase()} P value style`;
  return `Results shown with ${report?.significantDigits ?? 4} significant digits and the ${styleName}`;
}

/** A report object with only the choices that differ from the defaults (or undefined). */
export function cleanReport(report: ReportOptions | undefined): ReportOptions | undefined {
  if (!report) return undefined;
  const out: ReportOptions = {};
  if (report.significantDigits !== undefined && report.significantDigits !== 4) out.significantDigits = report.significantDigits;
  if (report.pValueStyle && report.pValueStyle !== 'gp') out.pValueStyle = report.pValueStyle;
  if (report.pValueStyle === 'decimal' && report.pValueDigits !== undefined) out.pValueDigits = report.pValueDigits;
  return Object.keys(out).length > 0 ? out : undefined;
}
