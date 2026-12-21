/**
 * Measurement nodes → live-linked derived tables (the bridge from traces to statistics).
 *
 * Evaluated by the workspace DAG (`dag/evaluator.ts`) like transforms: the table id is the
 * node id, so analyses and graphs can use it as their `sourceId`.
 *
 * Pure TypeScript (zero DOM, zero Node builtins).
 */

import type {
  CellValue,
  ColumnTable,
  DataTable,
  MultiVarColumn,
  MultipleVariablesTable,
  XYTable,
} from '../schema/types.js';
import type {
  TraceMeasureId,
  TraceMeasureSettings,
  TraceMeasurementNode,
  TraceSet,
} from '../schema/trace-types.js';
import {
  defaultMeasureSettings,
  measureTrace,
  traceMeasureUnit,
  TRACE_MEASURE_IDS,
  TRACE_MEASURE_LABEL,
  type TraceMeasurementValues,
} from './measure.js';
import { processTraceSet } from './processing.js';
import { traceSetDuration } from './samples.js';
import { maxOfAll } from '../math/spread-safe.js';

export interface TraceSweepMeasurement {
  sweepId: string;
  label: string;
  value: number | null;
  values: TraceMeasurementValues;
}

export interface TraceSetMeasurements {
  traceSetId: string;
  unit: string;
  settings: TraceMeasureSettings;
  sweeps: TraceSweepMeasurement[];
  /** Measured on the averaged trace when the chain averages. */
  mean: TraceMeasurementValues | null;
}

/** Cursors of a set, falling back to defaults derived from its duration. */
export function effectiveMeasureSettings(set: TraceSet): TraceMeasureSettings {
  return set.measure ?? defaultMeasureSettings(set.t0, traceSetDuration(set));
}

const MEASURE_CACHE = new WeakMap<object, Map<string, TraceSetMeasurements>>();

/** Measure every processed sweep (and the mean, when averaged) of a trace set. */
export function measureTraceSet(set: TraceSet): TraceSetMeasurements {
  const settings = effectiveMeasureSettings(set);
  const processed = processTraceSet(set, { channelId: settings.channelId });
  const key = JSON.stringify(settings);
  let perResult = MEASURE_CACHE.get(processed);
  const hit = perResult?.get(key);
  if (hit) return hit;
  const sweeps = processed.sweeps.map((sw) => ({
    sweepId: sw.id,
    label: sw.label,
    value: sw.value,
    values: measureTrace({ y: sw.y, t0: processed.t0, dt: processed.dt, settings }),
  }));
  const mean = processed.average
    ? measureTrace({ y: processed.average.mean, t0: processed.t0, dt: processed.dt, settings })
    : null;
  const result: TraceSetMeasurements = { traceSetId: set.id, unit: processed.unit, settings, sweeps, mean };
  if (!perResult) {
    perResult = new Map();
    MEASURE_CACHE.set(processed, perResult);
  }
  perResult.set(key, result);
  return result;
}

function finiteOrNull(v: number): CellValue {
  return Number.isFinite(v) ? v : null;
}

function combine(values: readonly number[], how: 'mean' | 'median' | 'first'): number {
  const finite = values.filter((v) => Number.isFinite(v));
  if (finite.length === 0) return NaN;
  if (how === 'first') return finite[0]!;
  if (how === 'median') {
    const s = [...finite].sort((a, b) => a - b);
    const m = s.length >> 1;
    return s.length % 2 ? s[m]! : 0.5 * (s[m - 1]! + s[m]!);
  }
  return finite.reduce((a, b) => a + b, 0) / finite.length;
}

/** One value per cell for `measure`. Averaged chains use the measurement of the mean trace. */
export function perCellValue(m: TraceSetMeasurements, measure: TraceMeasureId, how: 'mean' | 'median' | 'first' = 'mean'): number {
  if (m.mean) return m.mean[measure];
  return combine(m.sweeps.map((s) => s.values[measure]), how);
}

function groupOf(set: TraceSet): string {
  return set.group?.trim() || 'Ungrouped';
}

function cellOf(set: TraceSet): string {
  return set.cellId?.trim() || set.name;
}

function perSweepTable(node: TraceMeasurementNode, sets: readonly TraceSet[]): MultipleVariablesTable {
  const rows: Array<{ set: TraceSet; label: string; value: number | null; values: TraceMeasurementValues }> = [];
  const units = new Map<string, string>();
  for (const set of sets) {
    const m = measureTraceSet(set);
    if (!units.has('unit')) units.set('unit', m.unit);
    for (const sw of m.sweeps) rows.push({ set, label: sw.label, value: sw.value, values: sw.values });
    if (m.mean) rows.push({ set, label: 'Mean', value: null, values: m.mean });
  }
  const first = sets[0];
  const unit = units.get('unit') ?? '';
  const timeUnit = first?.timeUnit ?? 'ms';
  const columns: MultiVarColumn[] = [];
  if (sets.length > 1) {
    columns.push({ id: 'cell', name: 'Cell', kind: 'categorical', values: rows.map((r) => cellOf(r.set)) });
    const groups = [...new Set(sets.map(groupOf))];
    if (groups.length > 1) {
      columns.push({ id: 'group', name: 'Group', kind: 'categorical', levels: groups, values: rows.map((r) => groupOf(r.set)) });
    }
  }
  columns.push({ id: 'sweep', name: first?.modality === 'imaging' ? 'ROI' : 'Sweep', kind: 'id', values: rows.map((r) => r.label) });
  if (rows.some((r) => r.value !== null)) {
    columns.push({
      id: 'sweep_value',
      name: first?.sweepValueName || 'Sweep value',
      kind: 'numeric',
      units: first?.sweepValueUnit,
      values: rows.map((r) => r.value),
    });
  }
  for (const id of TRACE_MEASURE_IDS) {
    if (id === 'decay_tau' && first?.measure?.fitDecay === false) continue;
    columns.push({
      id,
      name: TRACE_MEASURE_LABEL[id],
      kind: 'numeric',
      units: traceMeasureUnit(id, unit, timeUnit) || undefined,
      values: rows.map((r) => finiteOrNull(r.values[id])),
    });
  }
  return {
    id: node.id,
    name: node.name,
    kind: 'multiple_variables',
    exclusions: [],
    columns,
    metadata: { derivedFrom: 'trace_measurement', output: node.output },
  };
}

function vsSweepValueTable(node: TraceMeasurementNode, sets: readonly TraceSet[]): XYTable {
  const groups = new Map<string, Array<{ set: TraceSet; byValue: Map<number, number> }>>();
  const xs = new Set<number>();
  let unit = '';
  for (const set of sets) {
    const m = measureTraceSet(set);
    unit = unit || m.unit;
    const byValue = new Map<number, number>();
    const pending = new Map<number, number[]>();
    for (const sw of m.sweeps) {
      if (sw.value === null || !Number.isFinite(sw.value)) continue;
      xs.add(sw.value);
      const list = pending.get(sw.value) ?? [];
      list.push(sw.values[node.measure]);
      pending.set(sw.value, list);
    }
    for (const [x, list] of pending) byValue.set(x, combine(list, 'mean'));
    const g = groupOf(set);
    const arr = groups.get(g) ?? [];
    arr.push({ set, byValue });
    groups.set(g, arr);
  }
  const xValues = [...xs].sort((a, b) => a - b);
  const subcolumnCount = maxOfAll(1, [...groups.values()].map((a) => a.length));
  const first = sets[0];
  const timeUnit = first?.timeUnit ?? 'ms';
  const series = [...groups.entries()].map(([g, cells], gi) => {
    const subcolumns: CellValue[][] = [];
    for (let sc = 0; sc < subcolumnCount; sc++) {
      const cell = cells[sc];
      subcolumns.push(xValues.map((x) => (cell ? finiteOrNull(cell.byValue.get(x) ?? NaN) : null)));
    }
    return {
      id: `series-${gi + 1}`,
      name: groups.size > 1 ? g : TRACE_MEASURE_LABEL[node.measure],
      subcolumns,
      subcolumnLabels: Array.from({ length: subcolumnCount }, (_, sc) => (cells[sc] ? cellOf(cells[sc]!.set) : '')),
    };
  });
  return {
    id: node.id,
    name: node.name,
    kind: 'xy',
    exclusions: [],
    xTitle: first?.sweepValueName || 'Sweep value',
    xUnits: first?.sweepValueUnit,
    xFormat: 'numbers',
    xValues,
    yTitle: TRACE_MEASURE_LABEL[node.measure],
    yUnits: traceMeasureUnit(node.measure, unit, timeUnit) || undefined,
    subcolumnFormat: 'replicates',
    subcolumnCount,
    series,
    metadata: { derivedFrom: 'trace_measurement', output: node.output },
  };
}

function perCellTable(node: TraceMeasurementNode, sets: readonly TraceSet[]): ColumnTable {
  const groups = new Map<string, Array<{ set: TraceSet; v: number }>>();
  let unit = '';
  for (const set of sets) {
    const m = measureTraceSet(set);
    unit = unit || m.unit;
    const g = groupOf(set);
    const arr = groups.get(g) ?? [];
    arr.push({ set, v: perCellValue(m, node.measure, node.combine ?? 'mean') });
    groups.set(g, arr);
  }
  const first = sets[0];
  const timeUnit = first?.timeUnit ?? 'ms';
  const maxRows = maxOfAll(0, [...groups.values()].map((a) => a.length));
  return {
    id: node.id,
    name: node.name,
    kind: 'column',
    exclusions: [],
    yTitle: TRACE_MEASURE_LABEL[node.measure],
    yUnits: traceMeasureUnit(node.measure, unit, timeUnit) || undefined,
    columns: [...groups.entries()].map(([g, cells], gi) => ({
      id: `group-${gi + 1}`,
      name: g,
      values: Array.from({ length: maxRows }, (_, r) => (cells[r] ? finiteOrNull(cells[r]!.v) : null)),
    })),
    rowTitles: undefined,
    metadata: { derivedFrom: 'trace_measurement', output: node.output },
  };
}

/** Evaluate a measurement node into its derived table. */
export function evaluateTraceMeasurementNode(node: TraceMeasurementNode, traceSets: readonly TraceSet[]): DataTable {
  const sets = node.traceSetIds
    .map((id) => traceSets.find((s) => s.id === id))
    .filter((s): s is TraceSet => Boolean(s));
  if (sets.length === 0) {
    throw new Error(`Measurement "${node.name}" has no trace sets`);
  }
  switch (node.output) {
    case 'per_sweep':
      return perSweepTable(node, sets);
    case 'vs_sweep_value':
      return vsSweepValueTable(node, sets);
    case 'per_cell':
      return perCellTable(node, sets);
  }
}
