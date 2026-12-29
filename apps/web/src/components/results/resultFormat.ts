import type { ReportOptions } from '@sigcurve/stat-core';

/* Number and P value formatting for results sheets, following the Options-tab choices
 * (significant digits; GP / APA / NEJM / decimal P value styles), as Prism does. */

export interface ResultFormat {
  num: (v: number | undefined | null) => string;
  p: (v: number | undefined | null) => string;
  /** P value summary: ns, *, **, ***, ****. */
  summary: (v: number | undefined | null) => string;
}

export function makeFormat(report: ReportOptions | undefined): ResultFormat {
  const digits = Math.max(1, Math.min(15, report?.significantDigits ?? 4));
  const style = report?.pValueStyle ?? 'gp';
  const pDigits = Math.max(1, Math.min(15, report?.pValueDigits ?? 4));

  const num = (v: number | undefined | null): string => {
    if (v === undefined || v === null || Number.isNaN(v)) return '—';
    if (!Number.isFinite(v)) return v > 0 ? '∞' : '−∞';
    if (v === 0) return '0';
    const abs = Math.abs(v);
    if (abs >= 1e6 || abs < 1e-4) return v.toExponential(Math.max(0, digits - 1));
    // Significant digits, without trailing zeros past the decimal point.
    const mag = Math.floor(Math.log10(abs));
    const decimals = Math.max(0, digits - 1 - mag);
    return Number(v.toFixed(decimals)).toLocaleString('en-US', { maximumFractionDigits: decimals, useGrouping: false });
  };

  const p = (v: number | undefined | null): string => {
    if (v === undefined || v === null || !Number.isFinite(v)) return '—';
    switch (style) {
      case 'apa':
        if (v < 0.001) return '<.001';
        return v.toFixed(3).replace(/^0/, '');
      case 'nejm':
        if (v < 0.001) return '<0.001';
        if (v < 0.01) return v.toFixed(3);
        return v.toFixed(2);
      case 'decimal': {
        const floor = Math.pow(10, -pDigits);
        if (v < floor) return `<${floor.toFixed(pDigits)}`;
        return v.toFixed(pDigits);
      }
      default:
        if (v < 0.0001) return '<0.0001';
        return v.toFixed(4);
    }
  };

  const summary = (v: number | undefined | null): string => {
    if (v === undefined || v === null || !Number.isFinite(v)) return '—';
    if (style === 'gp') {
      // GraphPad summary: * P ≤ 0.05 … **** P ≤ 0.0001 (as on the graph's brackets).
      if (v <= 0.0001) return '****';
      if (v <= 0.001) return '***';
      if (v <= 0.01) return '**';
      if (v <= 0.05) return '*';
      return 'ns';
    }
    if (v < 0.001) return '***';
    if (v < 0.01) return '**';
    if (v < 0.05) return '*';
    return 'ns';
  };

  return { num, p, summary };
}

/** "F (2, 12) = 3.456" */
export function fStat(f: number | undefined, df1: number, df2: number, fmt: ResultFormat): string {
  if (f === undefined || !Number.isFinite(f)) return '—';
  return `F (${fmt.num(df1)}, ${fmt.num(df2)}) = ${fmt.num(f)}`;
}

/** "P = 0.0123" / "P < 0.0001" */
export function pEquals(p: number | undefined, fmt: ResultFormat): string {
  const s = fmt.p(p);
  if (s === '—') return s;
  return s.startsWith('<') ? `P ${s.replace('<', '< ')}` : `P = ${s}`;
}
