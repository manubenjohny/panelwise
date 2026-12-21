/**
 * Continuous recordings ("Traces"): patch-clamp sweeps, calcium-imaging ΔF/F traces and any
 * signal sampled at a fixed interval.
 *
 * Traces are a separate data type from `DataTable`: they live in
 * `SigCurveWorkspace.traceSets`, are drawn as lines with calibrated scale bars, and feed the
 * statistics through measurement nodes (`SigCurveWorkspace.traceMeasurements`) that produce
 * live-linked derived tables.
 *
 * Samples are stored compactly as base64-encoded little-endian Float32 arrays, one string per
 * sweep and channel. All processing is non-destructive: the raw samples are never modified;
 * the ordered `processing` chain is re-applied on every evaluation and recorded for Methods
 * prose and provenance.
 *
 * Pure TypeScript types (zero DOM, zero Node builtins).
 */

import type { MetadataMap } from './types.js';

/** Time unit of `samplingInterval`, `t0` and every time window of a trace set. */
export type TraceTimeUnit = 's' | 'ms' | 'us';

/** `signal` (default) is drawn and measured; `command` is a recorded protocol; `neuropil` feeds neuropil subtraction. */
export type TraceChannelRole = 'signal' | 'command' | 'neuropil';

export interface TraceChannel {
  id: string;
  /** e.g. `Im`, `Vm`, `F`, `ΔF/F`. */
  name: string;
  /** e.g. `pA`, `mV`, `a.u.`. Empty for dimensionless signals. */
  unit: string;
  role?: TraceChannelRole;
  /**
   * One entry per sweep, in `TraceSet.sweeps` order: base64 of little-endian Float32 samples.
   * NaN marks a missing sample.
   */
  data: string[];
}

/** One sweep (episodic recording) or one ROI (imaging). */
export interface TraceSweep {
  id: string;
  label: string;
  /** Per-sweep value, e.g. step voltage or stimulus intensity (unit: `TraceSet.sweepValueUnit`). */
  value?: number | null;
  metadata?: MetadataMap;
}

/**
 * Command protocol drawn under the trace. Per sweep, a piecewise-linear waveform given as
 * flattened breakpoints `[t0, v0, t1, v1, …]` (times in the set's time unit, same clock as
 * the samples). Steps are two breakpoints at the same time.
 */
export interface TraceProtocol {
  /** e.g. `Vcmd`. */
  name: string;
  unit: string;
  waveforms: number[][];
  source?: 'abf_epochs' | 'manual';
  /**
   * A stimulus described by its epochs (step, ramp, pulse train; levels and durations may
   * change from sweep to sweep). When present, the waveforms are computed from it for
   * every sweep and `waveforms` holds a copy.
   */
  design?: StimulusDesign;
}

/** One epoch of a designed stimulus, as in an episodic acquisition program's waveform table. */
export interface StimulusEpoch {
  id: string;
  /**
   * `step`: jump to the level and hold it. `ramp`: change linearly from the level before the
   * epoch to this level. `train`: square pulses from the level before the epoch to this level.
   */
  type: 'step' | 'ramp' | 'train';
  /** Level in the first sweep, in the protocol unit. */
  level: number;
  /** Added to the level in each following sweep (step and ramp families). Default 0. */
  levelDelta?: number;
  /** Duration in the first sweep, in the recording's time unit. */
  duration: number;
  /** Added to the duration in each following sweep. Default 0. */
  durationDelta?: number;
  /** Train: number of pulses, spread evenly over the epoch. Default 5. */
  pulses?: number;
  /** Train: width of each pulse in the recording's time unit. Default: a fifth of the period. */
  pulseWidth?: number;
}

/** A stimulus described by epochs; sweep s of the recording gets waveform s. */
export interface StimulusDesign {
  /** Level before the first epoch and after the last one. */
  holding: number;
  /** Time from the start of the sweep to the first epoch, in the recording's time unit. */
  delay: number;
  epochs: StimulusEpoch[];
}

// ---------------------------------------------------------------------------
// Processing chain (ordered, non-destructive)
// ---------------------------------------------------------------------------

interface TraceStepBase {
  id: string;
  /** Default true. Disabled steps stay in the list but are skipped. */
  enabled?: boolean;
}

/** Keep only samples with start ≤ t ≤ end (null: open). */
export interface TraceCropStep extends TraceStepBase {
  kind: 'crop';
  start: number | null;
  end: number | null;
}

/** Keep only the listed sweeps / ROIs. */
export interface TraceSelectSweepsStep extends TraceStepBase {
  kind: 'select_sweeps';
  sweepIds: string[];
}

/** Subtract the mean of a window (`mean`) or a straight line fitted to it (`linear`). */
export interface TraceBaselineStep extends TraceStepBase {
  kind: 'baseline';
  method: 'mean' | 'linear';
  start: number;
  end: number;
}

/** F − factor · Fneu (imaging). Uses the set's `neuropil` channel. */
export interface TraceNeuropilStep extends TraceStepBase {
  kind: 'neuropil';
  factor: number;
}

export type TraceLowpassDesign = 'bessel' | 'butterworth' | 'gaussian' | 'boxcar' | 'savitzky_golay';

export interface TraceLowpassStep extends TraceStepBase {
  kind: 'lowpass';
  design: TraceLowpassDesign;
  /** −3 dB cutoff in Hz (Bessel, Butterworth, Gaussian; boxcar when `windowPoints` is absent). */
  cutoffHz: number;
  /** Bessel: 4 or 8 poles. Butterworth: 1–8 poles. Default 4. */
  poles?: number;
  /** Boxcar and Savitzky–Golay window length in samples (odd for Savitzky–Golay). */
  windowPoints?: number;
  /** Savitzky–Golay polynomial order. Default 2. */
  polyOrder?: number;
  /** Forward–backward filtering (no phase lag). Default true. */
  zeroPhase?: boolean;
}

export interface TraceHighpassStep extends TraceStepBase {
  kind: 'highpass';
  design?: 'butterworth';
  cutoffHz: number;
  /** Default 2. */
  poles?: number;
  /** Default true. */
  zeroPhase?: boolean;
}

export interface TraceNotchStep extends TraceStepBase {
  kind: 'notch';
  /** Mains frequency, usually 50 or 60 Hz. */
  frequencyHz: number;
  /** Number of harmonics removed in addition to the fundamental. Default 0. */
  harmonics?: number;
  /** Quality factor (centre frequency / bandwidth). Default 30. */
  q?: number;
  /** Default true. */
  zeroPhase?: boolean;
}

/** ΔF/F₀ = (F − F₀) / F₀. */
export interface TraceDffStep extends TraceStepBase {
  kind: 'dff';
  /** `baseline_mean`: F₀ = mean of [start, end]. `percentile`: running low percentile. */
  f0: 'baseline_mean' | 'percentile';
  start?: number;
  end?: number;
  /** Default 8. */
  percentile?: number;
  /** Running-percentile window length in the set's time unit. */
  window?: number;
  /** Multiply by 100 (unit `%`). Default false. */
  asPercent?: boolean;
}

export type TraceErrorKind = 'none' | 'sd' | 'sem' | 'ci95';

/** Collapse sweeps / ROIs into their mean. */
export interface TraceAverageStep extends TraceStepBase {
  kind: 'average';
  error: TraceErrorKind;
}

/** Display-only decimation (measurements always use full-resolution data). */
export interface TraceDecimateStep extends TraceStepBase {
  kind: 'decimate';
  factor: number;
  method: 'minmax' | 'mean' | 'subsample';
}

export type TraceProcessingStep =
  | TraceCropStep
  | TraceSelectSweepsStep
  | TraceBaselineStep
  | TraceNeuropilStep
  | TraceLowpassStep
  | TraceHighpassStep
  | TraceNotchStep
  | TraceDffStep
  | TraceAverageStep
  | TraceDecimateStep;

export type TraceProcessingStepKind = TraceProcessingStep['kind'];

// ---------------------------------------------------------------------------
// Measurements
// ---------------------------------------------------------------------------

export type TracePeakPolarity = 'max' | 'min' | 'abs';

/** Measurement cursors of a trace set (times in the set's time unit). */
export interface TraceMeasureSettings {
  start: number;
  end: number;
  baselineStart: number;
  baselineEnd: number;
  polarity: TracePeakPolarity;
  /** Channel measured. Default: the set's primary channel. */
  channelId?: string;
  /** Fit a single exponential to the decay phase (peak → window end). Default true. */
  fitDecay?: boolean;
}

export type TraceMeasureId =
  | 'baseline'
  | 'peak'
  | 'amplitude'
  | 'time_to_peak'
  | 'rise_10_90'
  | 'half_width'
  | 'decay_tau'
  | 'area'
  | 'mean';

/**
 * A derived table computed from trace sets. Like a transform, it is re-evaluated by the
 * workspace DAG, so it updates whenever the traces, the processing chain or the cursors change.
 *
 * - `per_sweep`: one row per sweep / ROI with every measurement (Multiple variables table).
 * - `vs_sweep_value`: XY table of `measure` against the per-sweep value (e.g. I–V);
 *   one series per group, one replicate subcolumn per cell.
 * - `per_cell`: Column table with one value per cell (trace set), one column per group.
 */
export interface TraceMeasurementNode {
  id: string;
  name: string;
  traceSetIds: string[];
  output: 'per_sweep' | 'vs_sweep_value' | 'per_cell';
  measure: TraceMeasureId;
  /** `per_cell`: how a cell's sweeps are combined. Default `mean`. */
  combine?: 'mean' | 'median' | 'first';
  enabled?: boolean;
}

// ---------------------------------------------------------------------------
// Trace set
// ---------------------------------------------------------------------------

export interface TraceSet {
  id: string;
  name: string;
  /** Hints default processing and display; does not restrict anything. */
  modality?: 'ephys' | 'imaging';
  /** Sampling interval in `timeUnit`. */
  samplingInterval: number;
  timeUnit: TraceTimeUnit;
  /** Time of the first sample, in `timeUnit`. */
  t0: number;
  channels: TraceChannel[];
  sweeps: TraceSweep[];
  /** Name of the per-sweep value, e.g. `Step voltage`. */
  sweepValueName?: string;
  sweepValueUnit?: string;
  /** Channel drawn and measured by default. Default: the first `signal` channel. */
  primaryChannelId?: string;
  /** Group label (e.g. genotype, condition) used when pooling cells. */
  group?: string;
  /** Cell / recording identifier. */
  cellId?: string;
  sourceFile?: string;
  notes?: string;
  metadata?: MetadataMap;
  protocol?: TraceProtocol;
  processing: TraceProcessingStep[];
  measure?: TraceMeasureSettings;
}

// ---------------------------------------------------------------------------
// Trace graph options and generic plot overlays (usable by any graph kind)
// ---------------------------------------------------------------------------

export type TraceDisplayMode =
  | 'overlay'
  | 'stacked'
  | 'mean'
  | 'mean_and_sweeps'
  | 'colour_by_sweep'
  /** One row per sweep / ROI, time across, colour for the value (e.g. ΔF/F of every cell). */
  | 'heatmap';

/** Colour maps for heatmaps (perceptually even; `blue_white_red` is centred on zero). */
export type HeatmapColourMap = 'viridis' | 'magma' | 'inferno' | 'cividis' | 'greys' | 'blue_white_red';

/** A heatmap of a recording: rows are sweeps / ROIs. */
export interface TraceHeatmapOptions {
  /** Default `viridis`. */
  colourMap?: HeatmapColourMap;
  /** Colour limits in the trace's unit. Null / absent: the 1st–99th percentile (around zero for a diverging map). */
  min?: number | null;
  max?: number | null;
  /** Row order: as recorded (default), by when each peaks, by peak size (largest on top), or by sweep value. */
  sort?: 'none' | 'peak_time' | 'peak' | 'value';
  /** Colour-bar title. Default: the channel and its unit, e.g. `ΔF/F₀`. */
  label?: string;
  /** Name each row (when they fit), number them, or leave the side bare. Default `auto`. */
  rowLabels?: 'auto' | 'names' | 'numbers' | 'none';
}

export interface TracePlotOptions {
  display: TraceDisplayMode;
  /** Channel drawn. Default: the set's primary channel. */
  channelId?: string;
  /**
   * Shaded error band around the mean. `auto` (default): the error of the chain's averaging
   * step, if any, otherwise none.
   */
  error?: TraceErrorKind | 'auto';
  /** Band opacity 0–1. Default 0.25. */
  errorOpacity?: number;
  /** Default 0.5 pt. */
  lineWidthPt?: number;
  /** Line colour for single-colour modes. Default black. */
  color?: string;
  /** Colour of individual sweeps behind the mean. Default light grey. */
  sweepColor?: string;
  /** `heatmap` display. */
  heatmap?: TraceHeatmapOptions;
  /** Sequential ramp for `colour_by_sweep`. Default `viridis`. */
  colourRamp?: 'viridis' | 'greys' | 'blues' | 'magma';
  /** Vertical offset between stacked sweeps in y units. Null / absent: automatic. */
  stackOffset?: number | null;
  /**
   * Sweeps / ROIs drawn one by one (e.g. a single exemplar). Absent: all. Display only: the
   * mean, its error band and every measurement still use all the sweeps the chain keeps.
   */
  sweepIds?: string[];
  /** Draw the stimulus / command protocol with the traces. */
  showProtocol?: boolean;
  /** Where: under the traces (default), above them, or as a small inset inside the plot. */
  protocolPosition?: 'below' | 'above' | 'inset';
  /** Corner of the inset. Default `top_right`. */
  protocolInsetCorner?: 'top_left' | 'top_right' | 'bottom_left' | 'bottom_right';
  /** Inset width as a fraction of the plot width. Default 0.35. */
  protocolInsetWidthFraction?: number;
  /**
   * How the protocol is calibrated: a scale bar, its levels written next to it, both, or
   * neither. Default: a scale bar below / above, the levels in an inset.
   */
  protocolLabels?: 'scale_bar' | 'levels' | 'both' | 'none';
  /** Protocol line colour. Default: the colour of the traces. */
  protocolColor?: string;
  /** `epochs` (default when the set has a protocol) or the id of a command channel. */
  protocolSource?: string;
  /** Fraction of the plot height given to the protocol. Default 0.22 (0.3 for an inset). */
  protocolHeightFraction?: number;
  /** Protocol scale-bar length in its unit. Null / absent: automatic. */
  protocolScaleBar?: number | null;
}

/** A shaded band across the plot between two data values (e.g. a drug application window). */
export interface ShadedRegionSpec {
  id: string;
  /** `x` (default): vertical band between two x values. `y`: horizontal band. */
  axis?: 'x' | 'y';
  start: number;
  end: number;
  label?: string;
  /** Default light grey. */
  color?: string;
  /** Default 0.15. */
  opacity?: number;
}

/** A horizontal bar above the data spanning a time window, e.g. "10 µM TTX" or "light". */
export interface EventBarSpec {
  id: string;
  start: number;
  end: number;
  label?: string;
  /** Default black. */
  color?: string;
  /** Default 2 pt. */
  thicknessPt?: number;
  /** Stacking row (0 = closest to the data). Default 0. */
  row?: number;
}

/** A short vertical tick mark at an x value (e.g. stimulus times). */
export interface EventTickSpec {
  id: string;
  value: number;
  label?: string;
  color?: string;
  /** Default 1.5 mm. */
  lengthMm?: number;
}
