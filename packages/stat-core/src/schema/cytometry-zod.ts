/**
 * Zod runtime validation for flow cytometry events (`CytometrySet`) and cytometry graph
 * options. Mirrors `cytometry-types.ts`.
 */

import { z } from 'zod';
import type { CytometryAxisOptions, CytometryGate, CytometryPlotOptions, CytometrySet } from './cytometry-types.js';
import { HeatmapColourMapSchema } from './trace-zod.js';

const finite = () => z.number().finite();

const CytometryMetadataSchema = z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()]));

export const CytometryChannelSchema = z.object({
  name: z.string(),
  label: z.string().optional(),
  range: finite().optional(),
});

export const CytometrySetSchema = z.object({
  id: z.string().min(1),
  name: z.string(),
  fileName: z.string(),
  channels: z.array(CytometryChannelSchema),
  eventCount: z.number().int().nonnegative(),
  keptEvents: z.number().int().nonnegative(),
  data: z.string().optional(),
  dataAssetId: z.string().min(1).optional(),
  metadata: CytometryMetadataSchema.optional(),
}) satisfies z.ZodType<CytometrySet>;

export const CytometryScaleSchema = z.enum(['linear', 'log', 'arcsinh']);

export const CytometryAxisOptionsSchema = z.object({
  channel: z.string(),
  scale: CytometryScaleSchema.optional(),
  cofactor: z.number().positive().finite().optional(),
  min: finite().nullable().optional(),
  max: finite().nullable().optional(),
  title: z.string().optional(),
}) satisfies z.ZodType<CytometryAxisOptions>;

export const CytometryGateSchema = z.object({
  id: z.string().min(1),
  name: z.string(),
  kind: z.enum(['rectangle', 'polygon', 'quadrant', 'interval']),
  points: z.array(z.tuple([finite(), finite()])),
  quadrantNames: z.array(z.string()).optional(),
  showLabel: z.boolean().optional(),
}) satisfies z.ZodType<CytometryGate>;

export const CytometryPlotOptionsSchema = z.object({
  mode: z.enum(['density', 'dot', 'histogram']).optional(),
  x: CytometryAxisOptionsSchema.optional(),
  y: CytometryAxisOptionsSchema.optional(),
  gates: z.array(CytometryGateSchema).optional(),
  histogramY: z.enum(['count', 'percent_max']).optional(),
  bins: z.number().int().min(8).max(1024).optional(),
  colourMap: HeatmapColourMapSchema.optional(),
  colour: z.string().optional(),
  dotSizePt: z.number().positive().max(12).optional(),
  showGatePercent: z.boolean().optional(),
}) satisfies z.ZodType<CytometryPlotOptions>;
