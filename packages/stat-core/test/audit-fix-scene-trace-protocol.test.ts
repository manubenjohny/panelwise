/**
 * Protocol scale bar of a trace graph: a typed length taller than the protocol's own drawing was
 * drawn shortened to fit, under a label that still gave the typed length. Now a length that does
 * not fit falls back to the automatic length, with the automatic label.
 *
 * The recording here is made up.
 */
import { describe, expect, it } from 'vitest';
import { createTraceSet, designedProtocol } from '../src/traces/index.js';
import { buildTracePlotScene, type SceneDocument, type SceneNode } from '../src/scene/index.js';
import type { StimulusDesign } from '../src/schema/trace-types.js';

/** Steps from −100 mV to −20 mV over five sweeps, from a holding level of −80 mV: a range of 80 mV. */
const STEPS: StimulusDesign = {
  holding: -80,
  delay: 20,
  epochs: [{ id: 'step', type: 'step', level: -100, levelDelta: 20, duration: 100 }],
};

function recording() {
  const set = createTraceSet({
    id: 'cell-7',
    name: 'Cell 7',
    samplingInterval: 0.1,
    timeUnit: 'ms',
    channels: [{ name: 'Im', unit: 'pA', sweeps: Array.from({ length: 5 }, (_, s) => Float32Array.from({ length: 2000 }, (_, i) => Math.sin(i / 40 + s) * 15)) }],
  });
  set.protocol = designedProtocol(set, STEPS, { name: 'Vcmd', unit: 'mV' });
  return set;
}

function protocolBar(doc: SceneDocument): { lengthMm: number; label: string } {
  const nodes: SceneNode[] = doc.layers.find((l) => l.id === 'axes')?.nodes ?? [];
  const at = nodes.findIndex((n) => n.id === 'trace-protocol-scalebar');
  const line = nodes[at];
  const label = nodes[at + 1];
  if (!line || line.kind !== 'line' || !label || label.kind !== 'text') throw new Error('no protocol scale bar');
  return { lengthMm: Math.abs(line.y2 - line.y1), label: label.text };
}

const draw = (protocolScaleBar?: number) =>
  buildTracePlotScene({
    set: recording(),
    spec: { widthMm: 70, heightMm: 55, trace: { display: 'overlay', showProtocol: true, ...(protocolScaleBar ? { protocolScaleBar } : {}) } },
  });

describe('protocol scale bar', () => {
  it('automatic: 20 mV for a range of 80 mV', () => {
    expect(protocolBar(draw()).label).toBe('20 mV');
  });

  it('a typed length that fits is drawn to scale under its own label', () => {
    const auto = protocolBar(draw());
    const typed = protocolBar(draw(50));
    expect(typed.label).toBe('50 mV');
    expect(typed.lengthMm / auto.lengthMm).toBeCloseTo(50 / 20, 6);
  });

  it('a typed length that does not fit falls back to the automatic length and label', () => {
    const auto = draw();
    const tooLong = draw(500);
    const bar = protocolBar(tooLong);
    expect(bar.label).toBe('20 mV'); // was "500 mV" under a bar cut to the protocol's height
    expect(bar.lengthMm).toBeCloseTo(protocolBar(auto).lengthMm, 9);
    // The whole graph is the automatic one (the label also sets the room kept beside the plot).
    expect(JSON.stringify(tooLong.layers)).toBe(JSON.stringify(auto.layers));
  });

  it('the label always matches the drawn length', () => {
    const mmPerMv = protocolBar(draw()).lengthMm / 20;
    for (const typed of [5, 20, 80, 92, 93, 150, 5000]) {
      const bar = protocolBar(draw(typed));
      expect(bar.lengthMm / mmPerMv, `typed ${typed}`).toBeCloseTo(Number.parseFloat(bar.label), 6);
    }
  });
});
