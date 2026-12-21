/**
 * Flow cytometry events: compact storage (base64 Float32, column-major), the deterministic
 * subsample kept for large files, and the starting graph for a new set.
 *
 * Pure TypeScript (zero DOM, zero Node builtins).
 */

import type {
  CytometryAxisOptions,
  CytometryChannel,
  CytometryPlotOptions,
  CytometryScale,
  CytometrySet,
} from '../schema/cytometry-types.js';
import type { MetadataMap, PlotSpec } from '../schema/types.js';
import { decodeSamples, encodeSamples } from '../traces/samples.js';
import { minOfAll } from '../math/spread-safe.js';

/** Files with more events than this keep a deterministic random subsample of this many. */
export const CYTOMETRY_MAX_EVENTS = 100_000;

/** Default arcsinh cofactor (data units). */
export const CYTOMETRY_DEFAULT_COFACTOR = 150;

/** Small seeded generator (Mulberry32): the same sequence for the same seed, everywhere. */
function seededRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Indices of `keep` of `total` events, chosen at random but the same every time for the same
 * `total` (selection sampling, Knuth's algorithm S), in acquisition order. All indices when
 * `keep >= total`.
 */
export function cytometrySubsampleIndices(total: number, keep: number, seed = 0x5eed): Uint32Array {
  const n = Math.max(0, Math.floor(total));
  const k = Math.max(0, Math.min(n, Math.floor(keep)));
  const out = new Uint32Array(k);
  if (k === n) {
    for (let i = 0; i < n; i++) out[i] = i;
    return out;
  }
  const rng = seededRng((seed ^ n) >>> 0);
  let chosen = 0;
  for (let t = 0; t < n && chosen < k; t++) {
    if ((n - t) * rng() < k - chosen) out[chosen++] = t;
  }
  return out;
}

export interface CreateCytometrySetInput {
  id?: string;
  name: string;
  fileName: string;
  channels: CytometryChannel[];
  /** One array per channel, every event of the file in acquisition order. */
  columns: ReadonlyArray<ArrayLike<number>>;
  /** Events in the file (default: the columns' length). */
  eventCount?: number;
  /** Most events to keep (default `CYTOMETRY_MAX_EVENTS`). */
  maxEvents?: number;
  metadata?: MetadataMap;
}

/** Pack the events of a file into a `CytometrySet`, keeping a subsample of large files. */
export function createCytometrySet(input: CreateCytometrySetInput): CytometrySet {
  const n = minOfAll(input.columns.map((c) => c.length), Number.POSITIVE_INFINITY);
  const total = Number.isFinite(n) ? n : 0;
  const idx = cytometrySubsampleIndices(total, input.maxEvents ?? CYTOMETRY_MAX_EVENTS);
  const k = idx.length;
  const p = input.channels.length;
  const packed = new Float32Array(k * p);
  for (let c = 0; c < p; c++) {
    const col = input.columns[c];
    const base = c * k;
    if (!col) {
      packed.fill(Number.NaN, base, base + k);
      continue;
    }
    if (k === total) {
      for (let i = 0; i < k; i++) packed[base + i] = col[i]!;
    } else {
      for (let i = 0; i < k; i++) packed[base + i] = col[idx[i]!]!;
    }
  }
  const id = input.id ?? `cyto-${Date.now().toString(36)}-${Math.floor(Math.random() * 1e6).toString(36)}`;
  return {
    id,
    name: input.name,
    fileName: input.fileName,
    channels: input.channels.map((ch) => ({ ...ch })),
    eventCount: Math.max(total, Math.floor(input.eventCount ?? total)),
    keptEvents: k,
    data: encodeSamples(packed),
    dataAssetId: `${id}:events`,
    ...(input.metadata ? { metadata: { ...input.metadata } } : {}),
  };
}

/** Key of a set's event bytes in the asset store and in a project package. */
export function cytometryDataAssetId(set: Pick<CytometrySet, 'id' | 'dataAssetId'>): string {
  return set.dataAssetId || `${set.id}:events`;
}

/** False while a set's event bytes are not in the project (still being read back from storage, or lost). */
export function cytometryEventsLoaded(set: Pick<CytometrySet, 'data' | 'keptEvents' | 'channels'>): boolean {
  return Boolean(set.data) || set.keptEvents === 0 || set.channels.length === 0;
}

/** The stored values, one array per channel (views of one cached buffer: do not modify). */
export function cytometryColumns(set: CytometrySet): Float32Array[] {
  const all = decodeSamples(set.data ?? '');
  const k = set.keptEvents;
  return set.channels.map((_, c) => {
    const start = c * k;
    if (start + k > all.length) return new Float32Array(k).fill(Number.NaN);
    return all.subarray(start, start + k);
  });
}

/** Values of one channel by name (undefined when the set has no such channel). */
export function cytometryChannelValues(set: CytometrySet, name: string | undefined): Float32Array | undefined {
  if (!name) return undefined;
  const i = set.channels.findIndex((c) => c.name === name);
  return i < 0 ? undefined : cytometryColumns(set)[i];
}

const LINEAR_CHANNEL = /^(fsc|ssc|time|width|height|event|hdr)/i;

/** Linear for scatter and time channels, arcsinh for fluorescence. */
export function defaultCytometryScale(channelName: string): CytometryScale {
  return LINEAR_CHANNEL.test(channelName.trim()) ? 'linear' : 'arcsinh';
}

/** Axis title of a channel: `CD4 (BV421-A)`, or the detector name alone. */
export function cytometryChannelTitle(channel: CytometryChannel | undefined, fallback = ''): string {
  if (!channel) return fallback;
  const label = channel.label?.trim();
  return label && label !== channel.name ? `${label} (${channel.name})` : channel.name;
}

/** Two channels to start with: forward against side scatter when present, else the first two. */
export function defaultCytometryChannels(set: Pick<CytometrySet, 'channels'>): [string | undefined, string | undefined] {
  const names = set.channels.map((c) => c.name);
  const find = (re: RegExp) => names.find((n) => re.test(n));
  const fsc = find(/^fsc-?a$/i) ?? find(/^fsc/i);
  const ssc = find(/^ssc-?a$/i) ?? find(/^ssc/i);
  if (fsc && ssc) return [fsc, ssc];
  const notTime = names.filter((n) => !/^time$/i.test(n));
  return [notTime[0] ?? names[0], notTime[1] ?? notTime[0] ?? names[1]];
}

/** Default axis options for a channel. */
export function defaultCytometryAxis(channel: string): CytometryAxisOptions {
  return { channel, scale: defaultCytometryScale(channel) };
}

/** A new graph of a set: density plot of the first two channels worth plotting, square, no gates. */
export function createCytometryPlotSpec(
  set: CytometrySet,
  options: { id?: string; name?: string; mode?: CytometryPlotOptions['mode']; x?: string; y?: string } = {},
): PlotSpec {
  const [dx, dy] = defaultCytometryChannels(set);
  const x = options.x ?? dx ?? '';
  const y = options.y ?? dy ?? x;
  return {
    id: options.id ?? `plot-cyto-${Date.now().toString(36)}-${Math.floor(Math.random() * 1e6).toString(36)}`,
    name: options.name ?? set.name,
    kind: 'cytometry',
    sourceId: set.id,
    analysisIds: [],
    representation: 'points_mean_sd',
    errorBar: 'none',
    palette: 'okabe_ito',
    cvdSimulation: 'none',
    widthMm: 55,
    heightMm: 50,
    fontFamily: 'Arial, Helvetica, sans-serif',
    fontSizePt: 7,
    xAxis: { title: '', scale: 'linear', showGrid: false },
    yAxis: { title: '', scale: 'linear', showGrid: false },
    showExcludedPoints: false,
    showConfidenceBands: false,
    autoBrackets: false,
    seriesStyles: [],
    brackets: [],
    legend: { visible: false, position: 'top_right', frame: false },
    annotations: [],
    referenceLines: [],
    insets: [],
    cytometry: {
      mode: options.mode ?? 'density',
      x: defaultCytometryAxis(x),
      y: defaultCytometryAxis(y),
      gates: [],
    },
  };
}

/** "100,000 of 1,234,567 events kept (random, the same every time)" or "52,113 events". */
export function describeCytometryEvents(set: Pick<CytometrySet, 'eventCount' | 'keptEvents'>): string {
  const fmt = (v: number) => v.toLocaleString('en-US');
  if (set.keptEvents < set.eventCount) {
    return `${fmt(set.keptEvents)} of ${fmt(set.eventCount)} events kept (a random subsample, the same every time)`;
  }
  return `${fmt(set.keptEvents)} events`;
}
