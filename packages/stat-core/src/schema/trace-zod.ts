/**
 * Zod runtime validation for continuous recordings (`TraceSet`, `TraceMeasurementNode`),
 * the trace graph options and the generic plot overlays. Mirrors `trace-types.ts`.
 */

import { z } from 'zod';
import type {
  EventBarSpec,
  EventTickSpec,
  ShadedRegionSpec,
  StimulusDesign,
  StimulusEpoch,
  TraceMeasurementNode,
  TraceHeatmapOptions,
  TracePlotOptions,
  TraceProcessingStep,
  TraceSet,
} from './trace-types.js';

const TraceMetadataSchema = z.record(
  z.string(),
  z.union([z.string(), z.number(), z.boolean(), z.null()]),
);

const finite = () => z.number().finite();

export const TraceTimeUnitSchema = z.enum(['s', 'ms', 'us']);

export const TraceChannelSchema = z.object({
  id: z.string().min(1),
  name: z.string(),
  unit: z.string(),
  role: z.enum(['signal', 'command', 'neuropil']).optional(),
  data: z.array(z.string()),
});

export const TraceSweepSchema = z.object({
  id: z.string().min(1),
  label: z.string(),
  value: finite().nullable().optional(),
  metadata: TraceMetadataSchema.optional(),
});

export const StimulusEpochSchema = z.object({
  id: z.string().min(1),
  type: z.enum(['step', 'ramp', 'train']),
  level: finite(),
  levelDelta: finite().optional(),
  duration: z.number().min(0).finite(),
  durationDelta: finite().optional(),
  pulses: z.number().int().min(1).max(1000).optional(),
  pulseWidth: z.number().min(0).finite().optional(),
}) satisfies z.ZodType<StimulusEpoch>;

export const StimulusDesignSchema = z.object({
  holding: finite(),
  delay: z.number().min(0).finite(),
  epochs: z.array(StimulusEpochSchema).max(50),
}) satisfies z.ZodType<StimulusDesign>;

export const TraceProtocolSchema = z.object({
  name: z.string(),
  unit: z.string(),
  waveforms: z.array(z.array(finite())),
  source: z.enum(['abf_epochs', 'manual']).optional(),
  design: StimulusDesignSchema.optional(),
});

const stepBase = {
  id: z.string().min(1),
  enabled: z.boolean().optional(),
};

export const TraceErrorKindSchema = z.enum(['none', 'sd', 'sem', 'ci95']);

export const TraceProcessingStepSchema = z.discriminatedUnion('kind', [
  z.object({ ...stepBase, kind: z.literal('crop'), start: finite().nullable(), end: finite().nullable() }),
  z.object({ ...stepBase, kind: z.literal('select_sweeps'), sweepIds: z.array(z.string()) }),
  z.object({
    ...stepBase,
    kind: z.literal('baseline'),
    method: z.enum(['mean', 'linear']),
    start: finite(),
    end: finite(),
  }),
  z.object({ ...stepBase, kind: z.literal('neuropil'), factor: finite() }),
  z.object({
    ...stepBase,
    kind: z.literal('lowpass'),
    design: z.enum(['bessel', 'butterworth', 'gaussian', 'boxcar', 'savitzky_golay']),
    cutoffHz: z.number().positive().finite(),
    poles: z.number().int().min(1).max(8).optional(),
    windowPoints: z.number().int().min(1).optional(),
    polyOrder: z.number().int().min(0).max(10).optional(),
    zeroPhase: z.boolean().optional(),
  }),
  z.object({
    ...stepBase,
    kind: z.literal('highpass'),
    design: z.literal('butterworth').optional(),
    cutoffHz: z.number().positive().finite(),
    poles: z.number().int().min(1).max(8).optional(),
    zeroPhase: z.boolean().optional(),
  }),
  z.object({
    ...stepBase,
    kind: z.literal('notch'),
    frequencyHz: z.number().positive().finite(),
    harmonics: z.number().int().min(0).max(20).optional(),
    q: z.number().positive().finite().optional(),
    zeroPhase: z.boolean().optional(),
  }),
  z.object({
    ...stepBase,
    kind: z.literal('dff'),
    f0: z.enum(['baseline_mean', 'percentile']),
    start: finite().optional(),
    end: finite().optional(),
    percentile: z.number().min(0).max(100).optional(),
    window: z.number().positive().finite().optional(),
    asPercent: z.boolean().optional(),
  }),
  z.object({ ...stepBase, kind: z.literal('average'), error: TraceErrorKindSchema }),
  z.object({
    ...stepBase,
    kind: z.literal('decimate'),
    factor: z.number().int().min(1),
    method: z.enum(['minmax', 'mean', 'subsample']),
  }),
]) satisfies z.ZodType<TraceProcessingStep>;

export const TraceMeasureSettingsSchema = z.object({
  start: finite(),
  end: finite(),
  baselineStart: finite(),
  baselineEnd: finite(),
  polarity: z.enum(['max', 'min', 'abs']),
  channelId: z.string().optional(),
  fitDecay: z.boolean().optional(),
});

export const TraceMeasureIdSchema = z.enum([
  'baseline',
  'peak',
  'amplitude',
  'time_to_peak',
  'rise_10_90',
  'half_width',
  'decay_tau',
  'area',
  'mean',
]);

export const TraceSetSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  modality: z.enum(['ephys', 'imaging']).optional(),
  samplingInterval: z.number().positive().finite(),
  timeUnit: TraceTimeUnitSchema,
  t0: finite(),
  channels: z.array(TraceChannelSchema),
  sweeps: z.array(TraceSweepSchema),
  sweepValueName: z.string().optional(),
  sweepValueUnit: z.string().optional(),
  primaryChannelId: z.string().optional(),
  group: z.string().optional(),
  cellId: z.string().optional(),
  sourceFile: z.string().optional(),
  notes: z.string().optional(),
  metadata: TraceMetadataSchema.optional(),
  protocol: TraceProtocolSchema.optional(),
  processing: z.array(TraceProcessingStepSchema),
  measure: TraceMeasureSettingsSchema.optional(),
}) satisfies z.ZodType<TraceSet>;

export const TraceMeasurementNodeSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  traceSetIds: z.array(z.string()),
  output: z.enum(['per_sweep', 'vs_sweep_value', 'per_cell']),
  measure: TraceMeasureIdSchema,
  combine: z.enum(['mean', 'median', 'first']).optional(),
  enabled: z.boolean().optional(),
}) satisfies z.ZodType<TraceMeasurementNode>;

export const HeatmapColourMapSchema = z.enum(['viridis', 'magma', 'inferno', 'cividis', 'greys', 'blue_white_red']);

export const TraceHeatmapOptionsSchema = z.object({
  colourMap: HeatmapColourMapSchema.optional(),
  min: finite().nullable().optional(),
  max: finite().nullable().optional(),
  sort: z.enum(['none', 'peak_time', 'peak', 'value']).optional(),
  label: z.string().optional(),
  rowLabels: z.enum(['auto', 'names', 'numbers', 'none']).optional(),
}) satisfies z.ZodType<TraceHeatmapOptions>;

export const TracePlotOptionsSchema = z.object({
  display: z.enum(['overlay', 'stacked', 'mean', 'mean_and_sweeps', 'colour_by_sweep', 'heatmap']),
  heatmap: TraceHeatmapOptionsSchema.optional(),
  channelId: z.string().optional(),
  error: z.enum(['auto', 'none', 'sd', 'sem', 'ci95']).optional(),
  errorOpacity: z.number().min(0).max(1).optional(),
  lineWidthPt: z.number().positive().finite().optional(),
  color: z.string().optional(),
  sweepColor: z.string().optional(),
  colourRamp: z.enum(['viridis', 'greys', 'blues', 'magma']).optional(),
  stackOffset: finite().nullable().optional(),
  sweepIds: z.array(z.string()).optional(),
  showProtocol: z.boolean().optional(),
  protocolPosition: z.enum(['below', 'above', 'inset']).optional(),
  protocolInsetCorner: z.enum(['top_left', 'top_right', 'bottom_left', 'bottom_right']).optional(),
  protocolInsetWidthFraction: z.number().min(0.1).max(1).optional(),
  protocolLabels: z.enum(['scale_bar', 'levels', 'both', 'none']).optional(),
  protocolColor: z.string().optional(),
  protocolSource: z.string().optional(),
  protocolHeightFraction: z.number().min(0.05).max(0.6).optional(),
  protocolScaleBar: z.number().positive().finite().nullable().optional(),
}) satisfies z.ZodType<TracePlotOptions>;

export const ShadedRegionSpecSchema = z.object({
  id: z.string().min(1),
  axis: z.enum(['x', 'y']).optional(),
  start: finite(),
  end: finite(),
  label: z.string().optional(),
  color: z.string().optional(),
  opacity: z.number().min(0).max(1).optional(),
}) satisfies z.ZodType<ShadedRegionSpec>;

export const EventBarSpecSchema = z.object({
  id: z.string().min(1),
  start: finite(),
  end: finite(),
  label: z.string().optional(),
  color: z.string().optional(),
  thicknessPt: z.number().positive().finite().optional(),
  row: z.number().int().min(0).optional(),
}) satisfies z.ZodType<EventBarSpec>;

export const EventTickSpecSchema = z.object({
  id: z.string().min(1),
  value: finite(),
  label: z.string().optional(),
  color: z.string().optional(),
  lengthMm: z.number().positive().finite().optional(),
}) satisfies z.ZodType<EventTickSpec>;
