/**
 * Trace importers for tabular files and imaging pipelines:
 *
 * - CSV / TSV / Excel sheets: a time column (detected or chosen) or an entered sampling
 *   interval, then one column per sweep / ROI. Reuses `parseCsvGrid` and the XLSX reader.
 * - Fiji / ImageJ "Multi Measure" results (Mean1, Mean2, … or Mean(label) columns).
 * - Suite2p `F.npy` (+ optional `Fneu.npy`, `iscell.npy`), with optional neuropil subtraction
 *   (F − factor · Fneu) and ΔF/F₀ added as editable processing steps.
 *
 * Pure TypeScript (zero DOM, zero Node builtins).
 */

import {
  createTraceSet,
  newTraceId,
  type TraceDffStep,
  type TraceProcessingStep,
  type TraceSet,
  type TraceTimeUnit,
  maxOfAll,
} from '@sigcurve/stat-core';
import { parseCsvGrid, parseLocaleNumber, type DecimalSeparator } from '../csv.js';
import type { XlsxCellValue, XlsxSheet } from '../xlsx.js';
import { npyRows, parseNpy } from './npy.js';

type Cell = string | number | boolean | null | undefined;

export interface TraceGridDetection {
  /** Detected time column (null: none). */
  timeColumn: number | null;
  /** Median step of the time column (in its unit), when there is one. */
  timeStep: number | null;
  timeUnit: TraceTimeUnit | null;
  /** Columns holding numeric data (excluding the time column). */
  dataColumns: number[];
  /** Irregular sampling detected in the time column. */
  irregular: boolean;
  rowCount: number;
}

export interface TraceGridImportOptions {
  name: string;
  fileName?: string;
  modality?: 'ephys' | 'imaging';
  /** Column holding time; `null` for none; default: detected. */
  timeColumn?: number | null;
  /** Sampling interval when there is no time column. */
  samplingInterval?: number;
  /** Unit of the time column or of `samplingInterval`. Default: detected, else ms (ephys) / s (imaging). */
  timeUnit?: TraceTimeUnit;
  /** Columns imported as sweeps / ROIs. Default: every numeric column except time. */
  columns?: number[];
  channelName?: string;
  unit?: string;
  group?: string;
  cellId?: string;
  decimalSeparator?: DecimalSeparator;
  processing?: TraceProcessingStep[];
}

const TIME_HEADER_RE = /^\s*(time|t|times?tamp|sec|seconds?|ms|msec|milliseconds?|frame\s*time)\b|^\s*t\s*\(|\btime\b/i;

/** Time unit written in a header such as "Time (ms)" or "t_s". */
export function timeUnitFromHeader(header: string): TraceTimeUnit | null {
  const h = header.toLowerCase();
  if (/\b(ms|msec|millisec)/.test(h)) return 'ms';
  if (/(µs|us\b|usec|microsec)/.test(h)) return 'us';
  if (/(\(s\)|\[s\]|_s\b|\bs\b|\bsec\b|seconds?)/.test(h)) return 's';
  return null;
}

function toNumber(c: Cell, dec: DecimalSeparator): number | null {
  if (typeof c === 'number') return Number.isFinite(c) ? c : null;
  if (typeof c === 'boolean' || c === null || c === undefined) return null;
  return parseLocaleNumber(c, dec);
}

function median(values: number[]): number {
  if (values.length === 0) return NaN;
  const s = [...values].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m]! : 0.5 * (s[m - 1]! + s[m]!);
}

/** Inspect a header + rows grid for a time column and data columns. */
export function detectTraceGrid(headers: readonly string[], rows: readonly Cell[][], dec: DecimalSeparator = '.'): TraceGridDetection {
  const nCols = maxOfAll(headers.length, rows.map((r) => r.length));
  const numericCols: number[] = [];
  for (let c = 0; c < nCols; c++) {
    let numeric = 0;
    let filled = 0;
    for (const r of rows.slice(0, 200)) {
      const v = r[c];
      if (v === null || v === undefined || v === '') continue;
      filled++;
      if (toNumber(v, dec) !== null) numeric++;
    }
    if (filled > 0 && numeric / filled >= 0.9) numericCols.push(c);
  }
  const isMonotonic = (c: number): { ok: boolean; step: number; irregular: boolean } => {
    const vals: number[] = [];
    for (const r of rows) {
      const v = toNumber(r[c], dec);
      if (v !== null) vals.push(v);
    }
    if (vals.length < 3) return { ok: false, step: NaN, irregular: false };
    const diffs: number[] = [];
    for (let i = 1; i < vals.length; i++) {
      const d = vals[i]! - vals[i - 1]!;
      if (!(d > 0)) return { ok: false, step: NaN, irregular: false };
      diffs.push(d);
    }
    const step = median(diffs);
    const irregular = diffs.some((d) => Math.abs(d - step) > 0.01 * step + 1e-12);
    return { ok: true, step, irregular };
  };
  let timeColumn: number | null = null;
  let timeStep: number | null = null;
  let irregular = false;
  const byName = numericCols.find((c) => TIME_HEADER_RE.test(headers[c] ?? ''));
  // Without a time-like header, only an unnamed first column (blank, X, Column 1) may be time.
  const unnamedFirst =
    numericCols.length > 1 && /^\s*(|x|column 1)\s*$/i.test(headers[numericCols[0]!] ?? '') ? [numericCols[0]!] : [];
  const candidates = byName !== undefined ? [byName] : unnamedFirst;
  for (const c of candidates) {
    const m = isMonotonic(c);
    // Without a time-like header, only accept a first column that steps evenly.
    if (m.ok && (byName !== undefined || !m.irregular)) {
      timeColumn = c;
      timeStep = m.step;
      irregular = m.irregular;
      break;
    }
  }
  // An index column (1, 2, 3 … or 0, 1, 2 …) without a time header is not a time column.
  if (timeColumn !== null && byName === undefined) {
    const header = (headers[timeColumn] ?? '').trim().toLowerCase();
    if (timeStep === 1 && /^(|#|index|row|n|frame|slice|column 1)$/.test(header)) {
      timeColumn = null;
      timeStep = null;
    }
  }
  return {
    timeColumn,
    timeStep,
    timeUnit: timeColumn !== null ? timeUnitFromHeader(headers[timeColumn] ?? '') : null,
    dataColumns: numericCols.filter((c) => c !== timeColumn),
    irregular,
    rowCount: rows.length,
  };
}

/** Build a trace set from a header + rows grid. */
export function traceSetFromGrid(
  headers: readonly string[],
  rows: readonly Cell[][],
  options: TraceGridImportOptions,
): TraceSet {
  const dec = options.decimalSeparator ?? '.';
  const det = detectTraceGrid(headers, rows, dec);
  const timeColumn = options.timeColumn !== undefined ? options.timeColumn : det.timeColumn;
  const columns = (options.columns ?? det.dataColumns).filter((c) => c !== timeColumn);
  if (columns.length === 0) throw new Error('No numeric columns to import as traces');
  const modality = options.modality ?? 'ephys';
  let timeUnit: TraceTimeUnit =
    options.timeUnit ??
    (timeColumn !== null ? timeUnitFromHeader(headers[timeColumn] ?? '') : null) ??
    (modality === 'imaging' ? 's' : 'ms');
  let dt: number;
  let t0 = 0;
  if (timeColumn !== null) {
    const times: number[] = [];
    for (const r of rows) {
      const v = toNumber(r[timeColumn], dec);
      if (v !== null) times.push(v);
    }
    const diffs: number[] = [];
    for (let i = 1; i < times.length; i++) diffs.push(times[i]! - times[i - 1]!);
    dt = median(diffs);
    t0 = times[0] ?? 0;
    if (!(dt > 0)) throw new Error('The time column does not increase');
  } else {
    if (!(options.samplingInterval && options.samplingInterval > 0)) {
      throw new Error('Enter a sampling interval (no time column)');
    }
    dt = options.samplingInterval;
  }
  if (!timeUnit) timeUnit = 'ms';
  const sweeps = columns.map((c) => {
    const y = new Float32Array(rows.length);
    for (let i = 0; i < rows.length; i++) {
      const v = toNumber(rows[i]![c], dec);
      y[i] = v === null ? NaN : v;
    }
    return y;
  });
  // Drop trailing rows that are empty in every column.
  let len = rows.length;
  while (len > 0 && sweeps.every((s) => Number.isNaN(s[len - 1]!))) len--;
  const trimmed = sweeps.map((s) => s.subarray(0, len));
  const labels = columns.map((c, i) => (headers[c] ?? '').trim() || `${modality === 'imaging' ? 'ROI' : 'Sweep'} ${i + 1}`);
  const fromHeaders = sweepValuesFromLabels(labels);
  const set = createTraceSet({
    ...(fromHeaders
      ? { sweepValues: fromHeaders.values, sweepValueUnit: fromHeaders.unit, ...(fromHeaders.name ? { sweepValueName: fromHeaders.name } : {}) }
      : {}),
    name: options.name,
    modality,
    samplingInterval: dt,
    timeUnit,
    t0,
    channels: [
      {
        name: options.channelName ?? (modality === 'imaging' ? 'F' : 'Signal'),
        unit: options.unit ?? (modality === 'imaging' ? 'a.u.' : ''),
        sweeps: trimmed,
      },
    ],
    sweepLabels: labels,
    group: options.group,
    cellId: options.cellId,
    sourceFile: options.fileName,
    processing: options.processing,
  });
  if (det.irregular && timeColumn !== null) {
    set.notes = 'The time column was not evenly spaced; its median interval was used.';
  }
  return set;
}

const SWEEP_VALUE_UNITS: Record<string, string> = {
  mv: 'Step voltage',
  v: 'Step voltage',
  pa: 'Injected current',
  na: 'Injected current',
  ua: 'Injected current',
  'µa': 'Injected current',
  pm: 'Concentration',
  nm: 'Concentration',
  um: 'Concentration',
  'µm': 'Concentration',
  mm: 'Concentration',
  hz: 'Frequency',
  '°c': 'Temperature',
};

const SWEEP_VALUE_RE = /(?:^|[^\w.])([+\-−]?\d+(?:[.,]\d+)?)\s*(mV|V|pA|nA|µA|uA|pM|nM|µM|uM|mM|Hz|°C)(?![A-Za-z])/;

/**
 * Per-sweep values read from column headers such as `Sweep −80 mV`, `-80mV`, `10 µM` or
 * `+20 pA`: every header must carry one number with the same unit, and the numbers must not
 * all be equal. Otherwise null (sweeps keep their labels only).
 */
export function sweepValuesFromLabels(labels: readonly string[]): { values: number[]; unit: string; name?: string } | null {
  if (labels.length < 2) return null;
  const values: number[] = [];
  let unit: string | null = null;
  for (const label of labels) {
    const m = SWEEP_VALUE_RE.exec(label);
    if (!m) return null;
    const u = m[2]!.replace(/^u/, 'µ');
    if (unit !== null && unit !== u) return null;
    unit = u;
    values.push(Number(m[1]!.replace('−', '-').replace(',', '.')));
  }
  if (unit === null || values.some((v) => !Number.isFinite(v))) return null;
  if (values.every((v) => v === values[0])) return null;
  const name = SWEEP_VALUE_UNITS[unit.toLowerCase()];
  return { values, unit, ...(name ? { name } : {}) };
}

/** CSV / TSV text → trace set (header row detected). */
export function parseTraceCsv(text: string, options: TraceGridImportOptions): TraceSet {
  const grid = parseCsvGrid(text);
  return traceSetFromGrid(grid.headers, grid.rows, {
    decimalSeparator: grid.decimalSeparator,
    ...options,
  });
}

/** Header + rows of an Excel sheet (first non-empty row is the header when it is mostly text). */
export function xlsxSheetToGrid(sheet: XlsxSheet): { headers: string[]; rows: XlsxCellValue[][] } {
  const rows = sheet.rows.filter((r) => r.some((c) => c !== null && c !== ''));
  if (rows.length === 0) return { headers: [], rows: [] };
  const first = rows[0]!;
  const textCells = first.filter((c) => typeof c === 'string' && parseLocaleNumber(c) === null).length;
  const hasHeader = textCells > 0 && textCells >= first.filter((c) => c !== null && c !== '').length / 2;
  // Running max: a spread over every row of a long recording overflows the call stack.
  const nCols = rows.reduce((m, r) => Math.max(m, r.length), -Infinity);
  const headers = Array.from({ length: nCols }, (_, i) => (hasHeader ? String(first[i] ?? '') : `Column ${i + 1}`));
  return { headers, rows: hasHeader ? rows.slice(1) : rows };
}

/** Excel sheet → trace set. */
export function traceSetFromXlsxSheet(sheet: XlsxSheet, options: TraceGridImportOptions): TraceSet {
  const g = xlsxSheetToGrid(sheet);
  return traceSetFromGrid(g.headers, g.rows, options);
}

// ---------------------------------------------------------------------------
// Fiji / ImageJ Multi Measure
// ---------------------------------------------------------------------------

export interface FijiMultiMeasureOptions {
  name: string;
  fileName?: string;
  /** Time between frames. */
  frameInterval: number;
  timeUnit?: TraceTimeUnit;
  /** Measurement column family to import. Default `Mean`. */
  measurement?: string;
  group?: string;
  cellId?: string;
  processing?: TraceProcessingStep[];
}

/** Columns of a Fiji Multi Measure table for one measurement (e.g. Mean1, Mean(cell 2)). */
export function fijiMeasurementColumns(headers: readonly string[], measurement = 'Mean'): Array<{ index: number; label: string }> {
  const re = new RegExp(`^\\s*${measurement}\\s*(?:\\((.*)\\)|[_ ]?(\\d+))\\s*$`, 'i');
  const out: Array<{ index: number; label: string }> = [];
  headers.forEach((h, index) => {
    const m = re.exec(h);
    if (m) out.push({ index, label: m[1] ? m[1] : `ROI ${m[2]}` });
  });
  return out;
}

/** True when a CSV looks like Fiji Multi Measure output. */
export function looksLikeFijiMultiMeasure(text: string): boolean {
  const firstLine = text.replace(/^\uFEFF/, '').split(/\r?\n/, 1)[0] ?? '';
  const headers = firstLine.split(/[,\t;]/);
  return fijiMeasurementColumns(headers).length >= 1 && !headers.some((h) => TIME_HEADER_RE.test(h));
}

export function parseFijiMultiMeasureCsv(text: string, options: FijiMultiMeasureOptions): TraceSet {
  const grid = parseCsvGrid(text, { hasHeader: true });
  const cols = fijiMeasurementColumns(grid.headers, options.measurement ?? 'Mean');
  if (cols.length === 0) {
    throw new Error(`No "${options.measurement ?? 'Mean'}" columns found (expected Mean1, Mean2, … from Multi Measure)`);
  }
  const set = traceSetFromGrid(grid.headers, grid.rows, {
    name: options.name,
    fileName: options.fileName,
    modality: 'imaging',
    timeColumn: null,
    samplingInterval: options.frameInterval,
    timeUnit: options.timeUnit ?? 's',
    columns: cols.map((c) => c.index),
    channelName: 'F',
    unit: 'a.u.',
    group: options.group,
    cellId: options.cellId,
    decimalSeparator: grid.decimalSeparator,
    processing: options.processing,
  });
  set.sweeps = set.sweeps.map((sw, i) => ({ ...sw, label: cols[i]!.label }));
  set.metadata = { ...(set.metadata ?? {}), format: 'Fiji Multi Measure' };
  return set;
}

// ---------------------------------------------------------------------------
// Suite2p
// ---------------------------------------------------------------------------

export interface DffImportOptions {
  /** F₀ method. */
  f0: 'baseline_mean' | 'percentile';
  /** Baseline window (seconds) for `baseline_mean`. */
  start?: number;
  end?: number;
  /** Default 8. */
  percentile?: number;
  /** Running window in seconds for `percentile`. Default 60. */
  window?: number;
  asPercent?: boolean;
}

export interface Suite2pImportOptions {
  name: string;
  /** Imaging frame rate (Suite2p `ops['fs']`). */
  frameRateHz: number;
  /** F.npy bytes (ROIs × frames). */
  F: Uint8Array;
  Fneu?: Uint8Array;
  iscell?: Uint8Array;
  /** Keep only ROIs classified as cells (iscell[:, 0] = 1). Default true when iscell is given. */
  onlyCells?: boolean;
  /** Neuropil coefficient; 0 or undefined disables the step. Default 0.7 when Fneu is given. */
  neuropilFactor?: number;
  dff?: DffImportOptions | null;
  group?: string;
  cellId?: string;
}

/** Processing steps for ΔF/F₀ (and neuropil subtraction) chosen at import. */
export function imagingProcessingSteps(neuropilFactor: number | undefined, dff: DffImportOptions | null | undefined): TraceProcessingStep[] {
  const steps: TraceProcessingStep[] = [];
  if (neuropilFactor && neuropilFactor > 0) {
    steps.push({ id: newTraceId('step'), kind: 'neuropil', factor: neuropilFactor });
  }
  if (dff) {
    const step: TraceDffStep = { id: newTraceId('step'), kind: 'dff', f0: dff.f0 };
    if (dff.f0 === 'percentile') {
      step.percentile = dff.percentile ?? 8;
      step.window = dff.window ?? 60;
    } else {
      step.start = dff.start ?? 0;
      step.end = dff.end ?? 10;
    }
    if (dff.asPercent) step.asPercent = true;
    steps.push(step);
  }
  return steps;
}

/** Suite2p outputs → trace set (one ROI per sweep, times in seconds). */
export function suite2pToTraceSet(options: Suite2pImportOptions): TraceSet {
  if (!(options.frameRateHz > 0)) throw new Error('Enter the imaging frame rate (Hz)');
  const F = npyRows(parseNpy(options.F));
  const Fneu = options.Fneu ? npyRows(parseNpy(options.Fneu)) : null;
  if (Fneu && Fneu.length !== F.length) throw new Error('F.npy and Fneu.npy have different ROI counts');
  let iscell: Float64Array[] | null = null;
  if (options.iscell) {
    const arr = parseNpy(options.iscell);
    iscell = arr.shape.length === 1 ? [...arr.data].map((v) => Float64Array.of(v, NaN)) : npyRows(arr);
    if (iscell.length !== F.length) throw new Error('iscell.npy and F.npy have different ROI counts');
  }
  const onlyCells = options.onlyCells ?? Boolean(iscell);
  const keep: number[] = [];
  for (let i = 0; i < F.length; i++) {
    if (onlyCells && iscell && !(iscell[i]![0]! >= 0.5)) continue;
    keep.push(i);
  }
  if (keep.length === 0) throw new Error('No ROIs to import (none is classified as a cell)');
  const npFactor = options.neuropilFactor ?? (Fneu ? 0.7 : undefined);
  const channels = [
    { name: 'F', unit: 'a.u.', sweeps: keep.map((i) => F[i]!) },
    ...(Fneu ? [{ name: 'Fneu', unit: 'a.u.', role: 'neuropil' as const, sweeps: keep.map((i) => Fneu[i]!) }] : []),
  ];
  const set = createTraceSet({
    name: options.name,
    modality: 'imaging',
    samplingInterval: 1 / options.frameRateHz,
    timeUnit: 's',
    channels,
    sweepLabels: keep.map((i) => `ROI ${i}`),
    sweepMetadata: keep.map((i) => ({
      roi: i,
      ...(iscell ? { iscell: iscell[i]![0]! >= 0.5, cellProbability: Number.isFinite(iscell[i]![1]!) ? iscell[i]![1]! : null } : {}),
    })),
    group: options.group,
    cellId: options.cellId,
    sourceFile: 'F.npy',
    processing: imagingProcessingSteps(Fneu ? npFactor : undefined, options.dff),
    metadata: { format: 'Suite2p', frameRateHz: options.frameRateHz, roisTotal: F.length },
  });
  return set;
}
