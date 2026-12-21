/**
 * Factories for trace sets, measurement nodes and trace graphs.
 *
 * Pure TypeScript (zero DOM, zero Node builtins).
 */

import { createDefaultPlotSpec } from '../schema/index.js';
import type { PlotSpec } from '../schema/types.js';
import type {
  TraceChannelRole,
  TraceMeasureId,
  TraceMeasurementNode,
  TraceProcessingStep,
  TraceProtocol,
  TraceSet,
  TraceTimeUnit,
} from '../schema/trace-types.js';
import { encodeSamples, primaryTraceChannel, TRACE_TIME_UNIT_LABEL } from './samples.js';
import { maxOfAll } from '../math/spread-safe.js';

let idCounter = 0;
/** Short unique id with a readable prefix. */
export function newTraceId(prefix: string): string {
  idCounter = (idCounter + 1) % 1_000_000;
  return `${prefix}-${Date.now().toString(36)}${idCounter.toString(36)}${Math.floor(Math.random() * 1296)
    .toString(36)
    .padStart(2, '0')}`;
}

export interface CreateTraceChannelInput {
  id?: string;
  name: string;
  unit: string;
  role?: TraceChannelRole;
  /** One array per sweep. */
  sweeps: ArrayLike<number>[];
}

export interface CreateTraceSetInput {
  id?: string;
  name: string;
  modality?: 'ephys' | 'imaging';
  samplingInterval: number;
  timeUnit: TraceTimeUnit;
  t0?: number;
  channels: CreateTraceChannelInput[];
  sweepLabels?: string[];
  sweepValues?: Array<number | null>;
  sweepValueName?: string;
  sweepValueUnit?: string;
  group?: string;
  cellId?: string;
  sourceFile?: string;
  notes?: string;
  protocol?: TraceProtocol;
  processing?: TraceProcessingStep[];
  sweepMetadata?: Array<Record<string, string | number | boolean | null>>;
  metadata?: Record<string, string | number | boolean | null>;
}

/** Build a trace set from plain sample arrays (encodes them as base64 Float32). */
export function createTraceSet(input: CreateTraceSetInput): TraceSet {
  if (!(input.samplingInterval > 0)) throw new Error('Sampling interval must be positive');
  const sweepCount = maxOfAll(0, input.channels.map((c) => c.sweeps.length));
  const setId = input.id ?? newTraceId('traces');
  const sweeps = Array.from({ length: sweepCount }, (_, i) => {
    const value = input.sweepValues?.[i];
    const meta = input.sweepMetadata?.[i];
    return {
      id: `sw${i + 1}`,
      label: input.sweepLabels?.[i] ?? `${input.modality === 'imaging' ? 'ROI' : 'Sweep'} ${i + 1}`,
      ...(value !== undefined && value !== null && Number.isFinite(value) ? { value } : {}),
      ...(meta ? { metadata: meta } : {}),
    };
  });
  const set: TraceSet = {
    id: setId,
    name: input.name,
    modality: input.modality ?? 'ephys',
    samplingInterval: input.samplingInterval,
    timeUnit: input.timeUnit,
    t0: input.t0 ?? 0,
    channels: input.channels.map((c, ci) => ({
      id: c.id ?? `ch${ci + 1}`,
      name: c.name,
      unit: c.unit,
      ...(c.role && c.role !== 'signal' ? { role: c.role } : {}),
      data: Array.from({ length: sweepCount }, (_, si) => encodeSamples(c.sweeps[si] ?? [])),
    })),
    sweeps,
    processing: input.processing ?? [],
  };
  if (input.sweepValueName) set.sweepValueName = input.sweepValueName;
  if (input.sweepValueUnit) set.sweepValueUnit = input.sweepValueUnit;
  if (input.group) set.group = input.group;
  if (input.cellId) set.cellId = input.cellId;
  if (input.sourceFile) set.sourceFile = input.sourceFile;
  if (input.notes) set.notes = input.notes;
  if (input.protocol) set.protocol = input.protocol;
  if (input.metadata) set.metadata = input.metadata;
  return set;
}

export interface CreateTracePlotOptions {
  id?: string;
  name?: string;
  widthMm?: number;
  heightMm?: number;
}

/** A trace graph: lines only, scale bars instead of axes, 0.5 pt lines, 8 pt text. */
export function createTracePlotSpec(set: TraceSet, options: CreateTracePlotOptions = {}): PlotSpec {
  const ch = primaryTraceChannel(set);
  const hasAverage = set.processing.some((s) => s.kind === 'average' && s.enabled !== false);
  const spec = createDefaultPlotSpec({
    id: options.id ?? newTraceId('plot'),
    name: options.name ?? `${set.name} traces`,
    sourceId: set.id,
    kind: 'trace',
    errorBar: 'none',
    widthMm: options.widthMm ?? 60,
    heightMm: options.heightMm ?? 40,
    xTitle: `Time (${TRACE_TIME_UNIT_LABEL[set.timeUnit]})`,
    yTitle: ch ? `${ch.name}${ch.unit ? ` (${ch.unit})` : ''}` : '',
  });
  return {
    ...spec,
    legend: { ...spec.legend, visible: false },
    axisStyle: 'scale_bars',
    scaleBars: { xUnit: TRACE_TIME_UNIT_LABEL[set.timeUnit], yUnit: ch?.unit ?? '' },
    trace: {
      display: hasAverage ? 'mean' : set.sweeps.length > 1 && set.sweeps.some((s) => s.value !== undefined && s.value !== null) ? 'colour_by_sweep' : 'overlay',
      error: 'auto',
      errorOpacity: 0.25,
      lineWidthPt: 0.5,
      // A stimulus the user designed is meant to be drawn; a recorded one is opt-in.
      showProtocol: Boolean(set.protocol?.design),
    },
  };
}

/** A measurement node over trace sets. */
export function createTraceMeasurementNode(
  traceSetIds: string[],
  output: TraceMeasurementNode['output'],
  measure: TraceMeasureId,
  name: string,
): TraceMeasurementNode {
  return { id: newTraceId('measure'), name, traceSetIds, output, measure };
}
