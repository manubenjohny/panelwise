/**
 * MATLAB figure (`.fig`) import: the lines drawn in each axes become sweeps of a recording.
 *
 * A `.fig` is a Level 5 MAT-file holding the figure as a tree (`hgS_070000`: figure → axes →
 * lines and text), with every line's XData and YData. MATLAB R2026a (and `savefig(...,
 * 'compact')` in earlier versions) stores the figure only in MATLAB's own object format
 * (`hgM_*`), which is not read here; the message gives a one-line MATLAB export to CSV.
 *
 * Lines sharing one time base are the sweeps; short lines (scale bars, markers) and lines on
 * another time base are left out and listed in `notes`. Uneven time steps are resampled at
 * the median step.
 */

import { createTraceSet, type TraceSet, type TraceTimeUnit } from '@sigcurve/stat-core';
import { isMat5File, matNumbers, matText, parseMat5, type MatValue } from './mat5.js';
import { sweepValuesFromLabels, timeUnitFromHeader } from './tables.js';

export interface FigLine {
  x: Float64Array;
  y: Float64Array;
  /** DisplayName, when the line has one. */
  label?: string;
}

export interface FigAxes {
  lines: FigLine[];
  xLabel?: string;
  yLabel?: string;
  title?: string;
}

export interface MatlabFigure {
  axes: FigAxes[];
  /** The MAT-file header (MATLAB version, platform, date). */
  header: string;
}

/** Short lines (scale bars, markers) are not sweeps. */
const MIN_SWEEP_POINTS = 8;

/** A `.fig` (or any Level 5 MAT-file) by its header. */
export function isMatlabFigFile(bytes: Uint8Array, name = ''): boolean {
  return /\.fig$/i.test(name) && isMat5File(bytes);
}

type Node = Record<string, MatValue>;

function structItems(v: MatValue | undefined): Node[] {
  return v && v.type === 'struct' ? v.items : [];
}

function props(n: Node): Node {
  return structItems(n.properties)[0] ?? {};
}

function nodeType(n: Node): string {
  return (matText(n.type) ?? '').toLowerCase();
}

function cleanLabel(s: string | undefined): string | undefined {
  if (!s) return undefined;
  // TeX markup MATLAB uses in labels: \Delta, \mu, ^{}, _{}.
  const t = s
    .replace(/\\Delta\s*/g, 'Δ')
    .replace(/\\mu\s*/g, 'µ')
    .replace(/\\(?:it|bf|rm)\s*/g, '')
    .replace(/[{}]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return t || undefined;
}

/** Axes labels: by rotation and time units, then by MATLAB's [x y z title] order. */
function axesLabels(ax: Node): Pick<FigAxes, 'xLabel' | 'yLabel' | 'title'> {
  const kids = structItems(ax.children);
  const special = Array.from(matNumbers(ax.special) ?? []);
  const texts = kids
    .map((k, i) => ({ k, i }))
    .filter(({ k }) => nodeType(k) === 'text')
    .map(({ k, i }) => ({ i, text: cleanLabel(matText(props(k).String)), rotation: matNumbers(props(k).Rotation)?.[0] ?? 0, valign: matText(props(k).VerticalAlignment) }))
    .filter((t) => t.text);
  const bySpecial = (slot: number) => {
    const idx = special[slot];
    return idx ? texts.find((t) => t.i === idx - 1) : undefined;
  };
  const labelTexts = special.length > 0 ? texts.filter((t) => special.includes(t.i + 1)) : texts;
  let y = labelTexts.find((t) => Math.abs(Math.abs(t.rotation) - 90) < 1);
  let x = labelTexts.find((t) => t !== y && timeUnitFromHeader(t.text!) !== null);
  x ??= bySpecial(0) && bySpecial(0) !== y ? bySpecial(0) : labelTexts.find((t) => t !== y && t.valign === 'top');
  y ??= bySpecial(1) && bySpecial(1) !== x ? bySpecial(1) : undefined;
  const title = bySpecial(3) ?? labelTexts.find((t) => t !== x && t !== y && t.valign === 'bottom');
  if (!x && !y && special.length === 0 && texts.length >= 2) {
    // Older files without label hints: x label first, then y label.
    x = texts[0];
    y = texts[1];
  }
  return { xLabel: x?.text, yLabel: y?.text, title: title && title !== x && title !== y ? title.text : undefined };
}

const SKIP_TYPES = new Set(['text', 'patch', 'surface', 'image', 'rectangle', 'light', 'uicontrol', 'uimenu', 'uicontextmenu', 'uitoolbar', 'legend', 'colorbar']);

function collectLines(n: Node, out: FigLine[]): void {
  for (const k of structItems(n.children)) {
    const t = nodeType(k);
    if (SKIP_TYPES.has(t)) continue;
    const p = props(k);
    const y = matNumbers(p.YData);
    if (y && y.length >= 2) {
      const xd = matNumbers(p.XData);
      const x = xd && xd.length === y.length ? xd : Float64Array.from(y, (_, i) => i + 1);
      const label = cleanLabel(matText(p.DisplayName));
      out.push({ x, y, ...(label ? { label } : {}) });
    } else {
      collectLines(k, out); // hggroup, hgtransform
    }
  }
}

function isLegendAxes(ax: Node): boolean {
  const tag = (matText(props(ax).Tag) ?? '').toLowerCase();
  return tag === 'legend' || tag === 'colorbar';
}

/** MATLAB code that saves a figure's sweeps as CSV (time, then one column per line). */
export function matlabFigToCsvCommand(fileName = 'name.fig'): string {
  const fig = fileName.replace(/'/g, "''");
  const csv = fig.replace(/\.fig$/i, '') + '.csv';
  return `L = findobj(openfig('${fig}','invisible'),'Type','line'); L = flip(L(arrayfun(@(l) numel(l.YData), L) > 8)); writematrix([L(1).XData(:) vertcat(L.YData)'], '${csv}')`;
}

/** Read a MATLAB `.fig` into its axes and lines. */
export function parseMatlabFig(bytes: Uint8Array, fileName?: string): MatlabFigure {
  const mat = parseMat5(bytes);
  const names = Object.keys(mat.variables);
  const key = names.find((k) => /^hgS_\d+$/.test(k));
  const root = key ? structItems(mat.variables[key])[0] : undefined;
  if (!root) {
    if (names.some((k) => /^hgM_\d+$/.test(k)) || names.length === 0) {
      throw new Error(
        `This figure was saved in MATLAB's newer figure format (MATLAB R2026a, or savefig with 'compact'), which only MATLAB can open. In MATLAB, save its sweeps as a CSV file and import that instead: ${matlabFigToCsvCommand(fileName)}`,
      );
    }
    throw new Error(key ? 'The figure is empty.' : 'This MATLAB file holds no figure. To import variables from a .mat file, save them as CSV from MATLAB (writematrix).');
  }
  const axesNodes: Node[] = [];
  const findAxes = (n: Node) => {
    for (const k of structItems(n.children)) {
      if (nodeType(k) === 'axes' && !isLegendAxes(k)) axesNodes.push(k);
      else if (nodeType(k) !== 'axes') findAxes(k); // panels, tiled layouts
    }
  };
  findAxes(root);
  // MATLAB keeps children newest first: put axes top to bottom (by position), lines in plot order.
  const pos = (ax: Node) => matNumbers(props(ax).Position);
  const ordered = axesNodes.every((a) => (pos(a)?.length ?? 0) >= 4)
    ? [...axesNodes].sort((a, b) => pos(b)![1]! + pos(b)![3]! - (pos(a)![1]! + pos(a)![3]!) || pos(a)![0]! - pos(b)![0]!)
    : [...axesNodes].reverse();
  const axes = ordered.map((ax) => {
    const lines: FigLine[] = [];
    collectLines(ax, lines);
    return { lines: lines.reverse(), ...axesLabels(ax) };
  });
  return { axes: axes.filter((a) => a.lines.length > 0), header: mat.header };
}

// ---------------------------------------------------------------------------
// Figure → recordings
// ---------------------------------------------------------------------------

export interface FigToTraceSetOptions {
  name?: string;
  fileName?: string;
  group?: string;
  cellId?: string;
  modality?: 'ephys' | 'imaging';
  /** Unit of the x values. Default: read from the x label, otherwise ms. */
  timeUnit?: TraceTimeUnit;
  /** Signal name and unit. Default: read from the y label ("Current (pA)"). */
  channelName?: string;
  unit?: string;
}

export interface FigImport {
  sets: TraceSet[];
  /** What was left out or changed, in plain words. */
  notes: string[];
}

const UNIT_PART = String.raw`[pnµumkM]?(?:A|V|S|Ω|Hz|M|s|sec|msec)(?:\^?-?\d)?`;
/** A label that is only a unit: "pA", "mV", "pA^2 * msec", "%". */
const UNIT_ONLY_RE = new RegExp(String.raw`^(?:%|a\.?u\.?|` + UNIT_PART + String.raw`(?:\s*[*/·]\s*` + UNIT_PART + ')*)$');

/** Split "Current (pA)" into name and unit; a label that is only a unit ("pA") gives the unit. */
export function splitAxisLabel(label: string | undefined): { name?: string; unit?: string } {
  if (!label) return {};
  const m = /^(.*?)\s*[([]\s*([^()[\]]+?)\s*[)\]]\s*$/.exec(label);
  if (m) return { name: m[1]!.trim() || undefined, unit: m[2]!.trim() };
  const t = label.trim();
  return UNIT_ONLY_RE.test(t) ? { unit: t } : { name: t };
}

/** A signal name for a unit: current, voltage or conductance. */
function nameForUnit(unit: string | undefined, modality: 'ephys' | 'imaging'): string {
  if (modality === 'imaging') return 'F';
  if (unit && /^[pnµumk]?A$/.test(unit)) return 'Current';
  if (unit && /^[pnµumk]?V$/.test(unit)) return 'Voltage';
  if (unit && /^[pnµumk]?S$/.test(unit)) return 'Conductance';
  return 'Signal';
}

interface SweepGroup {
  x: Float64Array;
  lines: FigLine[];
}

function sameGrid(a: Float64Array, b: Float64Array): boolean {
  if (a.length !== b.length) return false;
  const tol = Math.abs(a[a.length - 1]! - a[0]!) * 1e-6 + 1e-12;
  return Math.abs(a[0]! - b[0]!) <= tol && Math.abs(a[a.length - 1]! - b[b.length - 1]!) <= tol;
}

/** The sweeps of an axes: the largest set of lines on one time base. */
function sweepGroup(ax: FigAxes): { group: SweepGroup | null; skipped: number } {
  const groups: SweepGroup[] = [];
  for (const l of ax.lines) {
    if (l.y.length < MIN_SWEEP_POINTS) continue;
    const g = groups.find((gr) => sameGrid(gr.x, l.x));
    if (g) g.lines.push(l);
    else groups.push({ x: l.x, lines: [l] });
  }
  groups.sort((a, b) => b.lines.length - a.lines.length || b.x.length - a.x.length);
  const group = groups[0] ?? null;
  return { group, skipped: ax.lines.length - (group?.lines.length ?? 0) };
}

/** Even sampling: the step, and the samples resampled when the time steps vary. */
function evenSamples(x: Float64Array, ys: Float64Array[]): { t0: number; dt: number; ys: Float64Array[]; resampled: boolean } {
  const n = x.length;
  const dt = (x[n - 1]! - x[0]!) / (n - 1);
  let maxDev = 0;
  for (let i = 0; i < n; i++) maxDev = Math.max(maxDev, Math.abs(x[i]! - (x[0]! + i * dt)));
  if (dt > 0 && maxDev <= Math.abs(dt) * 0.01) return { t0: x[0]!, dt, ys, resampled: false };
  const steps = Array.from({ length: n - 1 }, (_, i) => x[i + 1]! - x[i]!).filter((d) => d > 0).sort((a, b) => a - b);
  const step = steps[Math.floor(steps.length / 2)];
  if (!step) throw new Error('The x values of the lines are not increasing, so they cannot be read as time.');
  const m = Math.floor((x[n - 1]! - x[0]!) / step) + 1;
  const out = ys.map((y) => {
    const r = new Float64Array(m);
    let j = 0;
    for (let i = 0; i < m; i++) {
      const t = x[0]! + i * step;
      while (j < n - 2 && x[j + 1]! < t) j++;
      const x0 = x[j]!;
      const x1 = x[j + 1]!;
      const f = x1 > x0 ? Math.min(1, Math.max(0, (t - x0) / (x1 - x0))) : 0;
      r[i] = y[j]! + f * (y[j + 1]! - y[j]!);
    }
    return r;
  });
  return { t0: x[0]!, dt: step, ys: out, resampled: true };
}

/** Turn a parsed figure into recordings: one per axes, or one with a signal per axes when they share sweeps. */
export function figToTraceSets(fig: MatlabFigure, options: FigToTraceSetOptions = {}): FigImport {
  const notes: string[] = [];
  const baseName = options.name ?? (options.fileName ? options.fileName.replace(/\.fig$/i, '') : 'MATLAB figure');
  const picked = fig.axes
    .map((ax, i) => ({ ax, i, ...sweepGroup(ax) }))
    .filter((p): p is typeof p & { group: SweepGroup } => p.group !== null);
  if (picked.length === 0) throw new Error('No lines with enough points were found in this figure.');
  const skipped = picked.reduce((a, p) => a + p.skipped, 0);
  if (skipped > 0) notes.push(`${skipped} short or separate line${skipped === 1 ? '' : 's'} left out (scale bars, markers or fits).`);

  const detectedTime = picked.map((p) => timeUnitFromHeader(p.ax.xLabel ?? '')).find((u) => u !== null) ?? null;
  const timeUnit: TraceTimeUnit = options.timeUnit ?? detectedTime ?? 'ms';
  const modality = options.modality ?? 'ephys';
  const metadata = { format: 'MATLAB figure', ...(fig.header ? { matlab: fig.header } : {}) };

  const makeChannel = (p: (typeof picked)[number], first: boolean) => {
    const fromLabel = splitAxisLabel(p.ax.yLabel);
    return {
      name: (first ? options.channelName : undefined) || fromLabel.name || nameForUnit(fromLabel.unit, modality),
      unit: (first ? options.unit : undefined) ?? fromLabel.unit ?? '',
    };
  };
  const sweepInfo = (lines: FigLine[]) => {
    const labels = lines.map((l) => l.label);
    const all = labels.every((l): l is string => Boolean(l));
    const values = all ? sweepValuesFromLabels(labels) : null;
    return {
      sweepLabels: all ? labels : undefined,
      sweepValues: values?.values,
      sweepValueUnit: values?.unit,
      sweepValueName: values?.name,
    };
  };

  // Several axes with the same sweeps and time base (e.g. current above, command below): one recording.
  const shareSweeps =
    picked.length > 1 && picked.every((p) => p.group.lines.length === picked[0]!.group.lines.length && sameGrid(p.group.x, picked[0]!.group.x));
  if (shareSweeps) {
    const even = picked.map((p) => evenSamples(p.group.x, p.group.lines.map((l) => l.y)));
    if (even.some((e) => e.resampled)) notes.push('The time steps were uneven; samples were resampled at the median step.');
    const set = createTraceSet({
      name: baseName,
      modality,
      samplingInterval: even[0]!.dt,
      t0: even[0]!.t0,
      timeUnit,
      channels: picked.map((p, i) => {
        const ch = makeChannel(p, i === 0);
        return { ...ch, role: i > 0 && /cmd|command|stim/i.test(ch.name) ? ('command' as const) : ('signal' as const), sweeps: even[i]!.ys.map((y) => Array.from(y)) };
      }),
      ...sweepInfo(picked[0]!.group.lines),
      sourceFile: options.fileName,
      group: options.group,
      cellId: options.cellId,
      metadata,
    });
    return { sets: [set], notes };
  }

  const used = new Map<string, number>();
  const sets = picked.map((p, k) => {
    const even = evenSamples(p.group.x, p.group.lines.map((l) => l.y));
    if (even.resampled) notes.push(`Axes ${k + 1}: uneven time steps were resampled at the median step.`);
    const ch = makeChannel(p, k === 0);
    let part = p.ax.title ?? splitAxisLabel(p.ax.yLabel).name ?? `axes ${k + 1}`;
    const seen = used.get(part) ?? 0;
    used.set(part, seen + 1);
    if (seen > 0) part = `${part} (${seen + 1})`;
    return createTraceSet({
      name: picked.length > 1 ? `${baseName} · ${part}` : baseName,
      modality,
      samplingInterval: even.dt,
      t0: even.t0,
      timeUnit,
      channels: [{ ...ch, sweeps: even.ys.map((y) => Array.from(y)) }],
      ...sweepInfo(p.group.lines),
      sourceFile: options.fileName,
      group: options.group,
      cellId: options.cellId,
      metadata,
    });
  });
  return { sets, notes };
}

/** What the figure's labels say, for the import dialog's defaults. */
export function describeMatlabFig(fig: MatlabFigure): { axes: number; lines: number; timeUnit: TraceTimeUnit | null; channelName?: string; unit?: string } {
  const first = fig.axes[0];
  const yl = splitAxisLabel(first?.yLabel);
  return {
    axes: fig.axes.length,
    lines: fig.axes.reduce((a, ax) => a + ax.lines.length, 0),
    timeUnit: fig.axes.map((ax) => timeUnitFromHeader(ax.xLabel ?? '')).find((u) => u !== null) ?? null,
    channelName: yl.name,
    unit: yl.unit,
  };
}
