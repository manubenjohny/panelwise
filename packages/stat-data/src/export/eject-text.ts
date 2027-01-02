/** Names, numbers and labels as the exported R and Python scripts write them. */

import { isFormattedText, textRuns } from '@sigcurve/stat-core';

const ONE_LINE = /[\r\n\u2028\u2029\x00]+/g;
const runsOf = (s: string) => textRuns(s.replace(ONE_LINE, ' '));

/** Characters inside Matplotlib's math text: those with a meaning of their own there are written out. */
const pyMath = (s: string): string =>
  [...s].map((c) => (c === ' ' ? '\\ ' : '#$%&_{}'.includes(c) ? `\\${c}` : c === '−' || c === '-' ? '{-}' : /[,;:.!+=<>/*×·|()[\]]/.test(c) ? `{${c}}` : c)).join('');

/**
 * A label as Matplotlib draws it: raised, lowered, italic and bold characters become its own math text, since
 * Arial and Helvetica lack most of the small characters and would show boxes.
 */
export function pyLabelStr(s: string): string {
  const mapped = runsOf(s).map((run) => {
    if (!run.script && !run.italic && !run.bold) return run.text.replaceAll('$', '\\$');
    const body = run.bold ? `\\mathbf{${pyMath(run.text)}}` : run.italic ? `\\mathit{${pyMath(run.text)}}` : pyMath(run.text);
    return run.script ? `$${run.script === 'sub' ? '_' : '^'}{${body}}$` : `$${body}$`;
  });
  return JSON.stringify(mapped.join(''));
}

/** Text placed inside a Python `#` comment: one line, whatever it holds. */
export function pyComment(s: string): string {
  return String(s).replace(/[\r\n\u2028\u2029\x00]+/g, ' ').trim();
}

export function pyStr(s: string): string {
  return JSON.stringify(s);
}

export function pyNum(v: number | null | undefined): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return 'np.nan';
  return String(v);
}

export function pyBool(v: boolean): string {
  return v ? 'True' : 'False';
}

/** A label for R's standard PDF device, which has no raised, lowered or long-dash characters. */
export function rSafeLabel(s: string): string {
  const line = runsOf(s).map((run) => (run.script === 'sup' && !/^[123]$/.test(run.text) ? `^${run.text}` : run.script === 'sup' ? '¹²³'[Number(run.text) - 1]! : run.text));
  return line.join('').replaceAll('–', '-').replaceAll('—', '-').replaceAll('−', '-');
}

/** Whether a label has raised, lowered, italic or bold characters. */
export function hasRaised(s: string): boolean {
  return isFormattedText(s);
}

/** A label in R's plotmath, which raises and lowers parts of it: `"Ca"^"2+" * " current"`. */
export function rPlotmath(s: string): string {
  const parts: string[] = [];
  for (const run of runsOf(s)) {
    const text = rStr(run.text.replaceAll('–', '-').replaceAll('—', '-').replaceAll('−', '-'));
    const styled = run.bold || run.italic ? `${run.bold && run.italic ? 'bolditalic' : run.bold ? 'bold' : 'italic'}(${text})` : text;
    if (run.script) parts.push(`${parts.pop() ?? '""'}${run.script === 'sup' ? `^${styled}` : `[${styled}]`}`);
    else parts.push(styled);
  }
  return parts.join(' * ') || '""';
}

/** Text placed inside an R `#` comment: one line, whatever it holds. */
export function rComment(s: string): string {
  return String(s).replace(/[\r\n\u2028\u2029\x00]+/g, ' ').trim();
}

export function rStr(s: string): string {
  return `"${s.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\r\n|\r|\n/g, '\\n')}"`;
}

export function rNum(v: number | null | undefined): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return 'NA_real_';
  return String(v);
}

export function rBool(v: boolean): string {
  return v ? 'TRUE' : 'FALSE';
}

export function rVecStr(arr: readonly string[]): string {
  if (arr.length === 0) return 'character(0)';
  return `c(${arr.map(rStr).join(', ')})`;
}

export function rVecNum(arr: readonly (number | null | undefined)[]): string {
  if (arr.length === 0) return 'numeric(0)';
  return `c(${arr.map(rNum).join(', ')})`;
}

/** A named R vector: `c("A" = "#000000", "B" = "#E69F00")`. */
export function rNamed(pairs: ReadonlyArray<readonly [string, string]>): string {
  if (pairs.length === 0) return 'character(0)';
  return `c(${pairs.map(([k, v]) => `${rStr(k)} = ${v}`).join(', ')})`;
}
