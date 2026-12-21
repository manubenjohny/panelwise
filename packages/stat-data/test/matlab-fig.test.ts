import { describe, expect, it } from 'vitest';
import { decodeSamples } from '@sigcurve/stat-core';
import { figToTraceSets, isMat5File, parseMat5, parseMatlabFig, splitAxisLabel, writeMat5 } from '../src/index.js';

// A MATLAB figure tree as hgsave writes it: figure → axes → children (newest first).
const range = (n: number, f: (i: number) => number) => Array.from({ length: n }, (_, i) => f(i));
const N = 200;
const DT = 0.05; // ms
const t = range(N, (i) => 10 + i * DT);
const sweep = (k: number) => range(N, (i) => -100 * k * Math.exp(-((i * DT - 2) ** 2)) + k);

const line = (x: number[], y: number[], extra: Record<string, unknown> = {}) => ({
  type: 'line',
  handle: Math.random(),
  properties: { XData: x, YData: y, Color: [0, 0, 0], ...extra },
  children: [],
  special: [],
});
const text = (s: string, extra: Record<string, unknown> = {}) => ({
  type: 'text',
  handle: Math.random(),
  properties: { String: s, ...extra },
  children: [],
  special: [],
});

function axes(children: unknown[], special: number[], position: number[]) {
  return { type: 'axes', handle: Math.random(), properties: { Position: position, Box: 'off' }, children, special };
}

function figureFile(axesNodes: unknown[], options: { compress?: boolean } = {}) {
  return writeMat5(
    { hgS_070000: { type: 'figure', handle: 1, properties: { Color: [1, 1, 1] }, children: axesNodes, special: [] } },
    { compress: options.compress ?? true, header: 'MATLAB 5.0 MAT-file, Platform: PCWIN64, Created on: Thu Dec 18 10:00:00 2026' },
  );
}

/** Current sweeps, a 2-point scale bar and labels; children newest first as MATLAB stores them. */
function currentAxes(position = [0.13, 0.11, 0.78, 0.81]) {
  const kids = [
    line([20, 25], [-50, -50]), // scale bar, drawn last
    line(t, sweep(3), { DisplayName: '-40 mV' }),
    line(t, sweep(2), { DisplayName: '-60 mV' }),
    line(t, sweep(1), { DisplayName: '-80 mV' }),
    text('Time (ms)'),
    text('Current (pA)', { Rotation: 90 }),
    text('Cell 3'),
  ];
  // special: [xlabel ylabel zlabel title] as 1-based child indices (no z label here).
  return axes(kids, [5, 6, 0, 7], position);
}

describe('MATLAB .fig import', () => {
  it('reads sweeps in plot order with their time base, labels and step values', () => {
    const bytes = figureFile([currentAxes()]);
    expect(isMat5File(bytes)).toBe(true);
    const fig = parseMatlabFig(bytes);
    expect(fig.axes).toHaveLength(1);
    expect(fig.axes[0]!.xLabel).toBe('Time (ms)');
    expect(fig.axes[0]!.yLabel).toBe('Current (pA)');
    expect(fig.axes[0]!.title).toBe('Cell 3');

    const { sets, notes } = figToTraceSets(fig, { fileName: 'cell3.fig' });
    expect(sets).toHaveLength(1);
    const set = sets[0]!;
    expect(set.name).toBe('cell3');
    expect(set.timeUnit).toBe('ms');
    expect(set.t0).toBeCloseTo(10, 9);
    expect(set.samplingInterval).toBeCloseTo(DT, 9);
    expect(set.channels[0]!.name).toBe('Current');
    expect(set.channels[0]!.unit).toBe('pA');
    expect(set.sweeps.map((s) => s.label)).toEqual(['-80 mV', '-60 mV', '-40 mV']);
    expect(set.sweeps.map((s) => s.value)).toEqual([-80, -60, -40]);
    expect(set.sweepValueUnit).toBe('mV');
    const first = decodeSamples(set.channels[0]!.data[0]!);
    expect(first.length).toBe(N);
    expect(first[40]).toBeCloseTo(sweep(1)[40]!, 4);
    expect(notes.join(' ')).toMatch(/1 short or separate line left out/);
  });

  it('reads uncompressed files too, and the dialog can override the unit and name', () => {
    const fig = parseMatlabFig(figureFile([currentAxes()], { compress: false }));
    const { sets } = figToTraceSets(fig, { name: 'Na current', timeUnit: 's', channelName: 'Im', unit: 'nA', modality: 'ephys' });
    expect(sets[0]!.name).toBe('Na current');
    expect(sets[0]!.timeUnit).toBe('s');
    expect(sets[0]!.channels[0]!.name).toBe('Im');
    expect(sets[0]!.channels[0]!.unit).toBe('nA');
  });

  it('subplots with the same sweeps become one recording with a signal per axes, top first', () => {
    const cmd = axes(
      [line(t, range(N, () => -40)), line(t, range(N, () => -60)), line(t, range(N, () => -80)), text('Time (ms)'), text('Command (mV)', { Rotation: 90 })],
      [4, 5, 0, 0],
      [0.13, 0.11, 0.78, 0.2],
    );
    // MATLAB stores the newest axes first: the command axes (created second) comes first.
    const fig = parseMatlabFig(figureFile([cmd, currentAxes([0.13, 0.4, 0.78, 0.5])]));
    const { sets } = figToTraceSets(fig);
    expect(sets).toHaveLength(1);
    expect(sets[0]!.channels.map((c) => [c.name, c.unit, c.role ?? 'signal'])).toEqual([
      ['Current', 'pA', 'signal'],
      ['Command', 'mV', 'command'],
    ]);
    expect(decodeSamples(sets[0]!.channels[1]!.data[0]!)[0]).toBe(-80);
  });

  it('axes on different time bases become separate recordings', () => {
    const other = axes([line(range(50, (i) => i * 0.5), range(50, (i) => i)), text('Time (s)'), text('ΔF/F', { Rotation: 90 })], [2, 3, 0, 0], [0.1, 0.1, 0.8, 0.2]);
    const { sets } = figToTraceSets(parseMatlabFig(figureFile([other, currentAxes([0.1, 0.5, 0.8, 0.4])])), { fileName: 'mixed.fig' });
    expect(sets.map((s) => s.name)).toEqual(['mixed · Cell 3', 'mixed · ΔF/F']);
  });

  it('resamples lines whose time steps are uneven', () => {
    const x = range(60, (i) => i + (i % 2 ? 0.2 : 0));
    const ax = axes([line(x, x.map((v) => 2 * v))], [], [0.1, 0.1, 0.8, 0.8]);
    const { sets, notes } = figToTraceSets(parseMatlabFig(figureFile([ax])));
    expect(notes.join(' ')).toMatch(/resampled/);
    const y = decodeSamples(sets[0]!.channels[0]!.data[0]!);
    const dt = sets[0]!.samplingInterval;
    expect(y[10]).toBeCloseTo(2 * (10 * dt), 6);
  });

  it('explains compact-format figures and v7.3 files', () => {
    const compact = writeMat5({ hgM_070000: 1 });
    expect(() => parseMatlabFig(compact)).toThrow(/newer figure format/);
    // R2026a writes an empty hgS_080000 next to hgM_080000.
    const r2026 = writeMat5({ hgS_080000: [], hgM_080000: 1 });
    expect(() => parseMatlabFig(r2026, "cell 3's.fig")).toThrow(/openfig\('cell 3''s\.fig','invisible'\).*'cell 3''s\.csv'/);
    const v73 = new Uint8Array(512);
    v73.set(new TextEncoder().encode('MATLAB 7.3 MAT-file, Platform: GLNXA64, HDF5 schema 1.00'));
    expect(() => parseMatlabFig(v73)).toThrow(/v7\.3/);
  });

  it('reads doubles that MATLAB stored as smaller integer types', () => {
    // A 1×3 double array whose data element is miINT16 (MATLAB does this for whole numbers).
    const el = (type: number, payload: Uint8Array) => {
      const out = new Uint8Array(8 + Math.ceil(payload.length / 8) * 8);
      const dv = new DataView(out.buffer);
      dv.setUint32(0, type, true);
      dv.setUint32(4, payload.length, true);
      out.set(payload, 8);
      return out;
    };
    const flags = new Uint8Array(8);
    new DataView(flags.buffer).setUint32(0, 6, true); // mxDOUBLE
    const dims = new Uint8Array(8);
    new DataView(dims.buffer).setInt32(0, 1, true);
    new DataView(dims.buffer).setInt32(4, 3, true);
    const data = new Uint8Array(6);
    [-3, 7, 300].forEach((v, i) => new DataView(data.buffer).setInt16(i * 2, v, true));
    const body = [el(6, flags), el(5, dims), el(1, new TextEncoder().encode('v')), el(3, data)];
    const matrix = el(14, new Uint8Array(body.flatMap((b) => Array.from(b))));
    const file = new Uint8Array(128 + matrix.length);
    file.set(writeMat5({}).subarray(0, 128));
    file.set(matrix, 128);
    const v = parseMat5(file).variables.v;
    expect(v?.type).toBe('numeric');
    expect(v && v.type === 'numeric' ? Array.from(v.data) : []).toEqual([-3, 7, 300]);
  });

  it('splits axis labels into name and unit', () => {
    expect(splitAxisLabel('Current (pA)')).toEqual({ name: 'Current', unit: 'pA' });
    expect(splitAxisLabel('V_m [mV]')).toEqual({ name: 'V_m', unit: 'mV' });
    expect(splitAxisLabel('ΔF/F')).toEqual({ name: 'ΔF/F' });
  });
});

describe('MATLAB .fig labels that are only units', () => {
  it('reads "pA" as the unit of a current and "msec" as the time unit', () => {
    expect(splitAxisLabel('pA')).toEqual({ unit: 'pA' });
    expect(splitAxisLabel('pA^2 * msec')).toEqual({ unit: 'pA^2 * msec' });
    const ax = axes([line(t, sweep(1)), text('msec'), text('pA', { Rotation: 90 })], [2, 3, 0, 0], [0.1, 0.1, 0.8, 0.8]);
    const { sets } = figToTraceSets(parseMatlabFig(figureFile([ax])));
    expect(sets[0]!.timeUnit).toBe('ms');
    expect([sets[0]!.channels[0]!.name, sets[0]!.channels[0]!.unit]).toEqual(['Current', 'pA']);
  });
});
