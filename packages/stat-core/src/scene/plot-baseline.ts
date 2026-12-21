/**
 * Zero / baseline line for any graph with a numeric y axis (`PlotSpec.baseline`).
 * Drawn across the plot area in the grid layer, under the data. Trace graphs draw their own.
 */
import type { PlotSpec } from '../schema/types.js';
import { DEFAULT_TYPOGRAPHY } from './layout.js';
import { getOrCreateLayer, type SceneDocument } from './types.js';

function toUnit(v: number, scale: string): number | null {
  if (scale === 'linear') return v;
  if (!(v > 0)) return null;
  if (scale === 'log2') return Math.log2(v);
  if (scale === 'ln') return Math.log(v);
  return Math.log10(v);
}

/** Add the baseline line to a rendered graph scene (no-op when off or out of range). */
export function drawPlotBaseline(doc: SceneDocument, spec: Pick<PlotSpec, 'baseline' | 'kind'>): SceneDocument {
  const b = spec.baseline;
  if (!b?.visible || spec.kind === 'trace') return doc;
  const box = doc.metadata?.plotBoxMm;
  const dom = doc.metadata?.yDomain;
  if (!box || !dom) return doc;
  const v = toUnit(b.value ?? 0, dom.scale);
  const lo = toUnit(dom.min, dom.scale);
  const hi = toUnit(dom.max, dom.scale);
  if (v === null || lo === null || hi === null || hi === lo) return doc;
  let t = (v - lo) / (hi - lo);
  if (dom.reverse) t = 1 - t;
  if (t < -1e-9 || t > 1 + 1e-9) return doc;
  const y = box.y + box.height * (1 - t);
  getOrCreateLayer(doc, 'grid').nodes.push({
    kind: 'line',
    id: 'baseline',
    x1: box.x,
    y1: y,
    x2: box.x + box.width,
    y2: y,
    stroke: DEFAULT_TYPOGRAPHY.inkColor,
    strokeWidth: DEFAULT_TYPOGRAPHY.axisLineWidthMm,
    strokeLinecap: 'round',
    strokeDasharray: b.dashed ? [1.2, 1] : undefined,
    dataAttr: { role: 'baseline' },
  });
  return doc;
}
