/**
 * Flow cytometry: list-mode events read from FCS files, and the options of a cytometry graph
 * (dot / density plot or histogram, with gates drawn on it).
 *
 * Events live in `SigCurveWorkspace.cytometrySets`. To keep projects small, a file with more
 * events than the import limit keeps a deterministic random subsample (the same events every
 * time); `eventCount` is what the file held and `keptEvents` what the project stores.
 *
 * Gates are the person's own: Panelwise draws them and reports the share of events inside.
 *
 * Pure TypeScript types (zero DOM, zero Node builtins).
 */

import type { MetadataMap } from './types.js';
import type { HeatmapColourMap } from './trace-types.js';

export interface CytometryChannel {
  /** Short name from the file (`$PnN`), e.g. `FSC-A`, `BV421-A`. Unique within a set. */
  name: string;
  /** Long name (`$PnS`), usually the marker, e.g. `CD4`. */
  label?: string;
  /** Instrument range (`$PnR`). */
  range?: number;
}

export interface CytometrySet {
  id: string;
  name: string;
  /** Name of the FCS file the events came from. */
  fileName: string;
  channels: CytometryChannel[];
  /** Events in the file (`$TOT`). */
  eventCount: number;
  /** Events stored here: all of them, or a deterministic random subsample in acquisition order. */
  keptEvents: number;
  /**
   * base64 of little-endian Float32, column-major: the `keptEvents` values of channel 0, then
   * those of channel 1, and so on. NaN marks a missing value.
   *
   * Present in project files and in the open project. Left out of the autosaved copy (like
   * picture bytes), which keeps it under `dataAssetId` in the asset store instead.
   */
  data?: string;
  /**
   * Key of the event bytes in the asset store (autosave) and of their file in a `.panelwise`
   * package. Older projects without it use `<id>:events`.
   */
  dataAssetId?: string;
  /** Selected keywords of the file (instrument, date, FCS version, …). */
  metadata?: MetadataMap;
}

export type CytometryPlotMode = 'density' | 'dot' | 'histogram';

/** `arcsinh` is the usual biexponential-style display: linear around zero, logarithmic further out. */
export type CytometryScale = 'linear' | 'log' | 'arcsinh';

export interface CytometryAxisOptions {
  /** Channel name (`CytometryChannel.name`). */
  channel: string;
  /** Default: linear for scatter and time channels, arcsinh for the rest. */
  scale?: CytometryScale;
  /** arcsinh cofactor (data units where the display turns from linear to logarithmic). Default 150. */
  cofactor?: number;
  /** Axis limits in data units; absent or null: from the data. */
  min?: number | null;
  max?: number | null;
  /** Axis title; absent: the channel's marker and detector, e.g. `CD4 (BV421-A)`. */
  title?: string;
}

export type CytometryGateKind = 'rectangle' | 'polygon' | 'quadrant' | 'interval';

export interface CytometryGate {
  id: string;
  name: string;
  kind: CytometryGateKind;
  /**
   * In data units of the graph's channels.
   * - `rectangle`: two opposite corners `[[x0, y0], [x1, y1]]`;
   * - `polygon`: the vertices `[[x, y], …]` (at least three; straight in the displayed scale);
   * - `quadrant`: the crossing point `[[x, y]]`;
   * - `interval`: `[[from, to]]` along the x channel (histograms, or x only on a 2-D graph).
   */
  points: Array<[number, number]>;
  /** Quadrant names, upper-left, upper-right, lower-right, lower-left. Default Q1–Q4. */
  quadrantNames?: string[];
  /** Draw the name and percentage. Default true. */
  showLabel?: boolean;
}

export interface CytometryPlotOptions {
  /** Default `'density'`. */
  mode?: CytometryPlotMode;
  x?: CytometryAxisOptions;
  /** Not used by histograms. */
  y?: CytometryAxisOptions;
  gates?: CytometryGate[];
  /** Histograms: event counts (default) or percent of the tallest bin. */
  histogramY?: 'count' | 'percent_max';
  /** Bins along each axis: density default 256, histogram default 128. */
  bins?: number;
  /** Density colours. Default viridis. */
  colourMap?: HeatmapColourMap;
  /** Dots and histogram fill. Default near-black for dots, grey for histograms. */
  colour?: string;
  /** Dot diameter in pt (dot mode). Default 1. */
  dotSizePt?: number;
  /** Draw "name percent" beside each gate. Default true. */
  showGatePercent?: boolean;
}
