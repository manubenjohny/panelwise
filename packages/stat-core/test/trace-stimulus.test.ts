import { describe, expect, it } from 'vitest';
import {
  createEmptyWorkspace,
  createDefaultPlotSpec,
  SigCurveWorkspaceSchema,
  type PlotSpec,
  type ReferenceLineSpec,
  type XYTable,
} from '../src/schema/index.js';
import {
  createTracePlotSpec,
  createTraceSet,
  describeStimulus,
  designedProtocol,
  stimulusPreset,
  stimulusSweepLevels,
  stimulusWaveform,
  traceProtocolWaveforms,
} from '../src/traces/index.js';
import { buildPlotScene, buildTracePlotScene, renderSceneToSvg, type SceneDocument, type SceneNode } from '../src/scene/index.js';
import { protocolLevelMarks } from '../src/scene/trace-plot.js';
import type { StimulusDesign } from '../src/schema/trace-types.js';

function allNodes(doc: SceneDocument): SceneNode[] {
  const out: SceneNode[] = [];
  const visit = (n: SceneNode) => {
    out.push(n);
    if (n.kind === 'group') n.children.forEach(visit);
  };
  doc.layers.forEach((l) => l.nodes.forEach(visit));
  return out;
}
const byRole = (doc: SceneDocument, role: string) => allNodes(doc).filter((n) => 'dataAttr' in n && n.dataAttr?.role === role);
const ys = (n: SceneNode) => (n.kind === 'path' ? n.commands.flatMap((c) => ('y' in c ? [c.y] : [])) : []);
const xs = (n: SceneNode) => (n.kind === 'path' ? n.commands.flatMap((c) => ('x' in c ? [c.x] : [])) : []);

/** Voltage-clamp recording, 200 ms sweeps (currents in pA), no protocol. */
function vcSet(sweeps = 5) {
  return createTraceSet({
    id: 'vc',
    name: 'VC',
    samplingInterval: 0.1,
    timeUnit: 'ms',
    channels: [{ name: 'Im', unit: 'pA', sweeps: Array.from({ length: sweeps }, (_, s) => Float32Array.from({ length: 2000 }, (_, i) => Math.sin(i / 50 + s) * 20)) }],
  });
}

const FAMILY: StimulusDesign = {
  holding: -80,
  delay: 20,
  epochs: [{ id: 'a', type: 'step', level: -100, levelDelta: 20, duration: 100 }],
};

describe('designed stimuli', () => {
  it('computes step, ramp and train waveforms per sweep', () => {
    expect(stimulusWaveform(FAMILY, 0, 200)).toEqual([0, -80, 20, -80, 20, -100, 120, -100, 120, -80, 200, -80]);
    expect(stimulusWaveform(FAMILY, 3, 200)).toEqual([0, -80, 20, -80, 20, -40, 120, -40, 120, -80, 200, -80]);
    const ramp: StimulusDesign = { holding: -70, delay: 10, epochs: [{ id: 'r', type: 'ramp', level: 40, duration: 100 }] };
    expect(stimulusWaveform(ramp, 0, 150)).toEqual([0, -70, 10, -70, 110, 40, 110, -70, 150, -70]);
    const train: StimulusDesign = { holding: 0, delay: 10, epochs: [{ id: 't', type: 'train', level: 1, duration: 40, pulses: 4, pulseWidth: 2 }] };
    const w = stimulusWaveform(train, 0, 100);
    // 4 pulses: each rises at 10, 20, 30, 40 and lasts 2.
    const rises = [];
    for (let k = 2; k < w.length; k += 2) if (w[k + 1] === 1 && w[k - 1] === 0 && w[k] === w[k - 2]) rises.push(w[k]);
    expect(rises).toEqual([10, 20, 30, 40]);
    expect(w.slice(-2)).toEqual([100, 0]);
    // Duration deltas lengthen the step in later sweeps.
    const grow: StimulusDesign = { holding: 0, delay: 0, epochs: [{ id: 'g', type: 'step', level: 1, duration: 10, durationDelta: 5 }] };
    expect(stimulusWaveform(grow, 2, 50)).toEqual([0, 0, 0, 1, 20, 1, 20, 0, 50, 0]);
  });

  it('presets pick the command from what was recorded and fit the sweep length', () => {
    const set = vcSet();
    const fam = stimulusPreset('family', set);
    expect(fam.unit).toBe('mV');
    expect(fam.design.holding).toBe(-80);
    expect(fam.design.delay).toBe(10);
    expect(fam.design.epochs[0]!.duration).toBe(100);
    expect(stimulusSweepLevels(fam.design, 5)).toEqual([-100, -90, -80, -70, -60]);
    const cc = createTraceSet({ id: 'cc', name: 'CC', samplingInterval: 0.1, timeUnit: 'ms', channels: [{ name: 'Vm', unit: 'mV', sweeps: [new Float32Array(1000)] }] });
    expect(stimulusPreset('step', cc).unit).toBe('pA');
    const img = createTraceSet({ id: 'im', name: 'Ca', modality: 'imaging', samplingInterval: 0.1, timeUnit: 's', channels: [{ name: 'ΔF/F', unit: '', sweeps: [new Float32Array(600)] }] });
    const tr = stimulusPreset('train', img);
    expect(tr.unit).toBe('');
    expect(tr.design.epochs[0]!.type).toBe('train');
    const multi = stimulusPreset('multistep', set);
    expect(multi.design.epochs).toHaveLength(2);
    expect(describeStimulus({ unit: 'mV', design: FAMILY }, 'ms')).toBe('Holding −80 mV; step to −100 mV (+20 mV per sweep) for 100 ms.');
  });

  it('a designed protocol is kept with the recording and survives a save', () => {
    const set = vcSet(3);
    set.protocol = designedProtocol(set, FAMILY, { name: 'Vcmd', unit: 'mV' });
    expect(set.protocol.waveforms).toHaveLength(3);
    expect(traceProtocolWaveforms(set)[2]).toEqual(stimulusWaveform(FAMILY, 2, 199.9));
    const ws = { ...createEmptyWorkspace({ id: 'w', name: 'W' }), traceSets: [set] };
    const parsed = SigCurveWorkspaceSchema.parse(JSON.parse(JSON.stringify(ws)));
    expect(parsed.traceSets![0]!.protocol!.design).toEqual(FAMILY);
    // New graphs of the recording draw a designed stimulus; a recorded protocol stays opt-in.
    expect(createTracePlotSpec(set).trace!.showProtocol).toBe(true);
    expect(createTracePlotSpec({ ...set, protocol: { ...set.protocol, design: undefined, source: 'abf_epochs' } }).trace!.showProtocol).toBe(false);
  });

  it('draws the stimulus below, above or as an inset', () => {
    const set = vcSet();
    set.protocol = designedProtocol(set, FAMILY, { name: 'Vcmd', unit: 'mV' });
    const scene = (trace: object) =>
      buildTracePlotScene({ set, spec: { widthMm: 60, heightMm: 45, trace: { display: 'overlay', showProtocol: true, ...trace } } });

    const below = scene({});
    const bBox = below.metadata!.plotBoxMm!;
    for (const p of byRole(below, 'trace-protocol')) for (const y of ys(p)) expect(y).toBeGreaterThan(bBox.y + bBox.height);

    const above = scene({ protocolPosition: 'above' });
    const aBox = above.metadata!.plotBoxMm!;
    const aProto = byRole(above, 'trace-protocol');
    expect(aProto).toHaveLength(5);
    for (const p of aProto) for (const y of ys(p)) expect(y).toBeLessThan(aBox.y);
    // The traces keep the scale bars under them.
    const ybar = allNodes(above).find((n) => n.id === 'trace-scalebar-x');
    if (ybar && ybar.kind === 'line') expect(ybar.y1).toBeGreaterThan(aBox.y + aBox.height);

    const inset = scene({ protocolPosition: 'inset', protocolInsetCorner: 'top_left' });
    const iBox = inset.metadata!.plotBoxMm!;
    expect(iBox.height).toBeGreaterThan(bBox.height); // no room taken from the traces
    const iProto = byRole(inset, 'trace-protocol');
    for (const p of iProto) {
      for (const y of ys(p)) expect(y).toBeLessThan(iBox.y + iBox.height * 0.5);
      for (const x of xs(p)) expect(x).toBeLessThan(iBox.x + iBox.width * 0.5);
    }
    // An inset is labelled with its levels, not a scale bar.
    expect(allNodes(inset).some((n) => n.id === 'trace-protocol-scalebar')).toBe(false);
    const levels = byRole(inset, 'trace-protocol-level').map((n) => (n.kind === 'text' ? n.text : ''));
    expect(levels).toEqual(expect.arrayContaining(['−80 mV', '−20 mV', '−100 mV']));
    expect(renderSceneToSvg(inset)).toContain('−100 mV');
  });

  it('labels a family by its extremes and a multi-step protocol by each level', () => {
    const sweeps = [0, 1, 2].map((s) => {
      const w = stimulusWaveform({ holding: -80, delay: 10, epochs: [{ id: 'p', type: 'step', level: -120, levelDelta: 20, duration: 50 }, { id: 't', type: 'step', level: 0, duration: 20 }] }, s, 100);
      const t: number[] = [];
      const v: number[] = [];
      for (let k = 0; k < w.length; k += 2) {
        t.push(w[k]!);
        v.push(w[k + 1]!);
      }
      return { t, v };
    });
    const marks = protocolLevelMarks(sweeps, -80, 0, 100);
    expect(marks.map((m) => [m.v, m.above])).toEqual([
      [-80, true],
      [-120, false],
      [0, true],
    ]);
  });

  it('protocol colour and level labels can be set for stacked protocols', () => {
    const set = vcSet(2);
    set.protocol = designedProtocol(set, FAMILY, { name: 'Vcmd', unit: 'mV' });
    const doc = buildTracePlotScene({ set, spec: { trace: { display: 'overlay', showProtocol: true, protocolLabels: 'both', protocolColor: '#888888' } } });
    for (const p of byRole(doc, 'trace-protocol')) if (p.kind === 'path') expect(p.stroke).toBe('#888888');
    expect(byRole(doc, 'trace-protocol-level').length).toBeGreaterThan(0);
    expect(allNodes(doc).some((n) => n.id === 'trace-protocol-scalebar')).toBe(true);
  });
});

describe('reference line styles', () => {
  const xyPlot = (lines: ReferenceLineSpec[]) => {
    const table: XYTable = {
      id: 't',
      name: 'xy',
      kind: 'xy',
      exclusions: [],
      xFormat: 'numbers',
      xValues: [1, 2, 3, 4],
      subcolumnFormat: 'replicates',
      subcolumnCount: 1,
      series: [{ id: 's', name: 'S', subcolumns: [[1, 2, 3, 4]] }],
    };
    const spec: PlotSpec = { ...createDefaultPlotSpec({ id: 'p', name: 'P', kind: 'xy', sourceId: 't' }), referenceLines: lines };
    return buildPlotScene(spec, table);
  };

  it('solid, dashed and dotted lines in any colour', () => {
    const doc = xyPlot([
      { id: 'a', axis: 'y', value: 2, lineStyle: 'solid', color: '#000000' },
      { id: 'b', axis: 'y', value: 3, lineStyle: 'dotted', color: '#808080' },
      { id: 'c', axis: 'x', value: 2.5, lineStyle: 'dashed', color: '#c0392b' },
      { id: 'd', axis: 'y', value: 1.5, dashArray: '' },
      { id: 'e', axis: 'y', value: 2.5 },
    ]);
    const line = (id: string) => allNodes(doc).find((n) => n.id === `refline-${id}`);
    const a = line('a');
    const b = line('b');
    const c = line('c');
    expect(a && a.kind === 'line' && a.strokeDasharray).toBeFalsy();
    expect(a && a.kind === 'line' && a.stroke).toBe('#000000');
    expect(b && b.kind === 'line' && b.strokeLinecap).toBe('round');
    expect(b && b.kind === 'line' && b.strokeDasharray?.[0]).toBeLessThan(0.1);
    expect(c && c.kind === 'line' && c.stroke).toBe('#c0392b');
    expect(c && c.kind === 'line' && c.strokeDasharray).toEqual([1.2, 1.0]);
    // Older files: an empty dash pattern is solid, no pattern at all is dashed.
    const d = line('d');
    const e = line('e');
    expect(d && d.kind === 'line' && d.strokeDasharray).toBeFalsy();
    expect(e && e.kind === 'line' && e.strokeDasharray).toEqual([1.2, 1.0]);
  });

  it('trace graphs draw the same styles', () => {
    const set = vcSet(1);
    const doc = buildTracePlotScene({
      set,
      spec: {
        trace: { display: 'overlay' },
        referenceLines: [
          { id: 's', axis: 'y', value: 0, lineStyle: 'solid', color: '#000000' },
          { id: 'o', axis: 'x', value: 50, lineStyle: 'dotted' },
        ],
      },
    });
    const s = allNodes(doc).find((n) => n.id === 'refline-s');
    const o = allNodes(doc).find((n) => n.id === 'refline-o');
    expect(s && s.kind === 'line' && s.strokeDasharray).toBeFalsy();
    expect(o && o.kind === 'line' && o.strokeDasharray?.[0]).toBeLessThan(0.1);
  });
});
