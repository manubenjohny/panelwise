/**
 * Scenes of the table graph types drawn by their own builders: volcano, forest, mass spectrum
 * and event raster (dispatched from `buildPlotScene`).
 *
 * Pure TypeScript (zero DOM, zero Node builtins).
 */

import type { DataTable, PlotSpec } from '../schema/types.js';
import { buildForestScene } from './forest.js';
import { isTableFigureKind } from './graph-types.js';
import type { TypographySpec } from './layout.js';
import { buildRasterScene } from './raster.js';
import { buildSpectrumScene } from './spectrum.js';
import { createEmptySceneDocument, type SceneDocument } from './types.js';
import { buildVolcanoScene } from './volcano.js';

/** The scene of a volcano, forest, spectrum or raster graph. */
export function buildFigureGraphScene(spec: PlotSpec, table: DataTable, typography?: Partial<TypographySpec>): SceneDocument {
  const input = { table, spec, typography };
  switch (spec.kind) {
    case 'volcano':
      return buildVolcanoScene(input);
    case 'forest':
      return buildForestScene(input);
    case 'spectrum':
      return buildSpectrumScene(input);
    case 'raster':
      return buildRasterScene(input);
    default:
      return createEmptySceneDocument(spec.widthMm, spec.heightMm, { metadata: { title: spec.title ?? spec.name } });
  }
}

/** True when `buildFigureGraphScene` draws this graph. */
export function drawsAsFigureGraph(spec: Pick<PlotSpec, 'kind'>): boolean {
  return isTableFigureKind(spec.kind);
}
