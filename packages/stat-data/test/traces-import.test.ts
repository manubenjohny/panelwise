import { describe, expect, it } from 'vitest';
import { decodeSamples, processTraceSet, type TraceSet } from '@sigcurve/stat-core';
import {
  abfToTraceSet,
  detectTraceGrid,
  looksLikeFijiMultiMeasure,
  parseAbf,
  parseAbfStrings,
  parseFijiMultiMeasureCsv,
  parseNpy,
  parseTraceCsv,
  suite2pToTraceSet,
  sweepValuesFromLabels,
  traceSetFromXlsxSheet,
  writeNpy,
} from '../src/index.js';

// ---------------------------------------------------------------------------
// Synthetic ABF writers (layout as documented for ABF2 / ABF1)
// ---------------------------------------------------------------------------

interface SynthAbf2 {
  operationMode: 3 | 5;
  sampleIntervalUs: number;
  sweeps: number;
  sweepPoints: number;
  channels: Array<{ name: string; unit: string; instrumentScale: number; values: (sweep: number, i: number) => number }>;
  float32?: boolean;
  epochs?: Array<{ type: number; init: number; inc: number; dur: number; durInc?: number }>;
  holding?: number;
}

const ADC_RANGE = 10;
const ADC_RES = 32768;

function buildAbf2(spec: SynthAbf2): { bytes: Uint8Array; scale: number[] } {
  const nCh = spec.channels.length;
  const total = spec.sweeps * spec.sweepPoints * nCh;
  const bytesPer = spec.float32 ? 4 : 2;
  const strings = ['Clampex', 'C:\\protocols\\iv.pro', ...spec.channels.flatMap((c) => [c.name, c.unit]), 'Cmd 0', 'mV'];
  const stringBlock = new Uint8Array(44 + strings.join('\u0000').length + 1);
  'SSCH'.split('').forEach((ch, i) => (stringBlock[i] = ch.charCodeAt(0)));
  let sp = 44;
  for (const s of strings) {
    for (let i = 0; i < s.length; i++) stringBlock[sp++] = s.charCodeAt(i);
    stringBlock[sp++] = 0;
  }
  const blocks = {
    protocol: 1,
    adc: 2,
    dac: 3,
    epoch: 4,
    strings: 5,
    data: 6,
  };
  const size = blocks.data * 512 + total * bytesPer;
  const out = new Uint8Array(size);
  const dv = new DataView(out.buffer);
  'ABF2'.split('').forEach((ch, i) => (out[i] = ch.charCodeAt(0)));
  out.set([0, 0, 6, 2], 4);
  dv.setUint32(8, 512, true);
  dv.setUint32(12, spec.operationMode === 3 ? 0 : spec.sweeps, true);
  dv.setInt16(30, spec.float32 ? 1 : 0, true);
  dv.setUint32(60, 1, true); // creator name index
  dv.setUint32(72, 2, true); // protocol path index
  const section = (off: number, block: number, bytes: number, count: number) => {
    dv.setUint32(off, block, true);
    dv.setUint32(off + 4, bytes, true);
    dv.setUint32(off + 8, count, true);
  };
  const epochs = spec.epochs ?? [];
  section(76, blocks.protocol, 512, 1);
  section(92, blocks.adc, 128, nCh);
  section(108, blocks.dac, 256, 1);
  section(156, blocks.epoch, 48, epochs.length);
  section(220, blocks.strings, stringBlock.length, 1);
  section(236, blocks.data, bytesPer, total);
  // protocol
  const p = blocks.protocol * 512;
  dv.setInt16(p + 0, spec.operationMode, true);
  dv.setFloat32(p + 2, spec.sampleIntervalUs, true);
  dv.setInt32(p + 22, spec.sweepPoints * nCh, true);
  dv.setFloat32(p + 110, ADC_RANGE, true);
  dv.setInt32(p + 118, ADC_RES, true);
  // ADC
  const scale: number[] = [];
  spec.channels.forEach((c, i) => {
    const a = blocks.adc * 512 + i * 128;
    dv.setInt16(a + 0, i, true);
    dv.setFloat32(a + 28, 1, true);
    dv.setFloat32(a + 40, c.instrumentScale, true);
    dv.setFloat32(a + 48, 1, true);
    dv.setInt32(a + 74, 3 + 2 * i, true);
    dv.setInt32(a + 78, 4 + 2 * i, true);
    scale.push((1 / c.instrumentScale) * (ADC_RANGE / ADC_RES));
  });
  // DAC 0
  const d = blocks.dac * 512;
  dv.setInt16(d + 0, 0, true);
  dv.setFloat32(d + 12, spec.holding ?? -70, true);
  dv.setInt32(d + 24, 3 + 2 * nCh, true);
  dv.setInt32(d + 28, 4 + 2 * nCh, true);
  dv.setInt16(d + 44, 0, true);
  // epochs
  epochs.forEach((e, i) => {
    const o = blocks.epoch * 512 + i * 48;
    dv.setInt16(o + 0, i, true);
    dv.setInt16(o + 2, 0, true);
    dv.setInt16(o + 4, e.type, true);
    dv.setFloat32(o + 6, e.init, true);
    dv.setFloat32(o + 10, e.inc, true);
    dv.setInt32(o + 14, e.dur, true);
    dv.setInt32(o + 18, e.durInc ?? 0, true);
  });
  out.set(stringBlock, blocks.strings * 512);
  // data, interleaved
  let k = 0;
  for (let s = 0; s < spec.sweeps; s++) {
    for (let i = 0; i < spec.sweepPoints; i++) {
      for (let c = 0; c < nCh; c++) {
        const v = spec.channels[c]!.values(s, i);
        const off = blocks.data * 512 + k * bytesPer;
        if (spec.float32) dv.setFloat32(off, v, true);
        else dv.setInt16(off, Math.round(v / scale[c]!), true);
        k++;
      }
    }
  }
  return { bytes: out, scale };
}

describe('ABF2 import', () => {
  it('reads an episodic two-channel int16 file with scaling, names, units and the epoch protocol', () => {
    const steps = [-80, -60, -40, -20, 0];
    const { bytes, scale } = buildAbf2({
      operationMode: 5,
      sampleIntervalUs: 50,
      sweeps: 5,
      sweepPoints: 2048,
      channels: [
        { name: 'IN 0', unit: 'pA', instrumentScale: 0.0005, values: (s, i) => (i > 500 && i < 1500 ? -100 * (s + 1) : 10) },
        { name: 'IN 1', unit: 'mV', instrumentScale: 0.01, values: (s, i) => (i > 500 && i < 1500 ? steps[s]! : -70) },
      ],
      epochs: [
        { type: 1, init: -70, inc: 0, dur: 200 },
        { type: 1, init: -80, inc: 20, dur: 1000 },
        { type: 2, init: -70, inc: 0, dur: 300 },
      ],
    });
    const abf = parseAbf(bytes);
    expect(abf.version).toBe(2);
    expect(abf.versionString).toBe('2.6.0.0');
    expect(abf.sampleRateHz).toBeCloseTo(20000, 6);
    expect(abf.sweepCount).toBe(5);
    expect(abf.sweepPointCount).toBe(2048);
    expect(abf.channels.map((c) => c.name)).toEqual(['IN 0', 'IN 1']);
    expect(abf.channels.map((c) => c.unit)).toEqual(['pA', 'mV']);
    expect(abf.creator).toBe('Clampex');
    expect(abf.protocolPath).toBe('C:\\protocols\\iv.pro');
    const im = abf.channels[0]!.sweeps[2]!;
    expect(im[1000]).toBeCloseTo(-300, 0);
    expect(Math.abs(im[1000]! + 300)).toBeLessThanOrEqual(scale[0]!);
    expect(abf.channels[1]!.sweeps[4]![1000]).toBeCloseTo(0, 1);
    // protocol
    expect(abf.protocol?.dacName).toBe('Cmd 0');
    expect(abf.protocol?.dacUnit).toBe('mV');
    expect(abf.protocol?.sweepLevels).toEqual(steps);
    expect(abf.protocol?.preEpochSamples).toBe(32);
    const w = abf.protocol!.waveforms[1]!;
    // [0,-70, 32,-70, 32,-70, 232,-70, 232,-60, 1232,-60, 1532,-70(ramp end), 1532,-70, 2047,-70]
    expect(w.slice(0, 4)).toEqual([0, -70, 32, -70]);
    expect(w).toContain(232);
    const iStep = w.findIndex((v, i) => i % 2 === 0 && v === 232 && w[i + 1] === -60);
    expect(iStep).toBeGreaterThan(0);

    const set = abfToTraceSet(abf, { fileName: 'cell01.abf' });
    expect(set.name).toBe('cell01');
    expect(set.timeUnit).toBe('ms');
    expect(set.samplingInterval).toBeCloseTo(0.05, 12);
    expect(set.sweeps.map((s) => s.value)).toEqual(steps);
    expect(set.sweepValueName).toBe('Step voltage');
    expect(set.sweepValueUnit).toBe('mV');
    expect(set.protocol?.source).toBe('abf_epochs');
    // protocol times are in ms: the step starts at 232 samples × 0.05 ms
    expect(set.protocol!.waveforms[0]!).toContain(232 * 0.05);
    expect(decodeSamples(set.channels[0]!.data[0]!)[1000]).toBeCloseTo(-100, 0);
    const processed = processTraceSet(set);
    expect(processed.sweeps).toHaveLength(5);
  });

  it('reads a gap-free float32 file as one sweep', () => {
    const { bytes } = buildAbf2({
      operationMode: 3,
      sampleIntervalUs: 100,
      sweeps: 1,
      sweepPoints: 5000,
      float32: true,
      channels: [{ name: 'Vm', unit: 'mV', instrumentScale: 1, values: (_s, i) => -65 + Math.sin(i / 50) }],
    });
    const abf = parseAbf(bytes);
    expect(abf.sweepCount).toBe(1);
    expect(abf.sweepPointCount).toBe(5000);
    expect(abf.dataFormat).toBe('float32');
    expect(abf.channels[0]!.sweeps[0]![100]).toBeCloseTo(-65 + Math.sin(2), 5);
    expect(abf.protocol).toBeNull();
  });

  it('parses the indexed strings block like the reference reader', () => {
    const block = new Uint8Array([83, 83, 67, 72, 1, 0, 0, 0, 65, 0, 66, 66, 0, 0, 0]);
    expect(parseAbfStrings(block)).toEqual(['', 'A', 'BB']);
    const block2 = new Uint8Array([83, 83, 67, 72, 0, 0, 67, 0, 112, 65, 0]);
    expect(parseAbfStrings(block2)).toEqual(['', 'C', 'pA']);
  });

  it('rejects truncated and foreign files', () => {
    expect(() => parseAbf(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]))).toThrow(/Not an Axon/);
    const { bytes } = buildAbf2({
      operationMode: 5,
      sampleIntervalUs: 50,
      sweeps: 2,
      sweepPoints: 100,
      channels: [{ name: 'IN 0', unit: 'pA', instrumentScale: 0.0005, values: () => 1 }],
    });
    expect(() => parseAbf(bytes.subarray(0, 700))).toThrow(/truncated/);
  });
});

describe('ABF1 import', () => {
  it('reads an episodic int16 ABF1 file', () => {
    const sweeps = 3;
    const pts = 400;
    const header = 6144;
    const out = new Uint8Array(header + sweeps * pts * 2);
    const dv = new DataView(out.buffer);
    'ABF '.split('').forEach((ch, i) => (out[i] = ch.charCodeAt(0)));
    dv.setFloat32(4, 1.83, true);
    dv.setInt16(8, 5, true);
    dv.setInt32(10, sweeps * pts, true);
    dv.setInt32(16, sweeps, true);
    dv.setInt32(40, header / 512, true);
    dv.setInt16(100, 0, true);
    dv.setInt16(120, 1, true);
    dv.setFloat32(122, 100, true); // µs → 10 kHz
    dv.setInt32(138, pts, true);
    dv.setFloat32(244, 10, true);
    dv.setInt32(252, 32768, true);
    dv.setInt16(410, 0, true);
    'Vm'.split('').forEach((ch, i) => (out[442 + i] = ch.charCodeAt(0)));
    'mV'.split('').forEach((ch, i) => (out[602 + i] = ch.charCodeAt(0)));
    dv.setFloat32(730, 1, true);
    dv.setFloat32(922, 0.01, true);
    dv.setFloat32(1050, 1, true);
    const scale = (1 / 0.01) * (10 / 32768);
    for (let s = 0; s < sweeps; s++) {
      for (let i = 0; i < pts; i++) dv.setInt16(header + (s * pts + i) * 2, Math.round((-60 + s * 5) / scale), true);
    }
    const abf = parseAbf(out);
    expect(abf.version).toBe(1);
    expect(abf.sampleRateHz).toBeCloseTo(10000, 6);
    expect(abf.sweepCount).toBe(3);
    expect(abf.channels[0]!.name).toBe('Vm');
    expect(abf.channels[0]!.unit).toBe('mV');
    expect(abf.channels[0]!.sweeps[2]![10]).toBeCloseTo(-50, 1);
  });
});

describe('npy and Suite2p import', () => {
  it('reads float32/float64/int/bool and Fortran-ordered arrays', () => {
    const arr = parseNpy(writeNpy([1, 2, 3, 4, 5, 6], [2, 3], '<f4'));
    expect(arr.shape).toEqual([2, 3]);
    expect(Array.from(arr.data)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(Array.from(parseNpy(writeNpy([0.5, -1], [2], '<f8')).data)).toEqual([0.5, -1]);
    // hand-made Fortran-order int16 array (2×2: [[1,2],[3,4]] stored as 1,3,2,4)
    const dict = "{'descr': '<i2', 'fortran_order': True, 'shape': (2, 2), }";
    const hl = 128 - 10;
    const bytes = new Uint8Array(10 + hl + 8);
    bytes[0] = 0x93;
    'NUMPY'.split('').forEach((c, i) => (bytes[1 + i] = c.charCodeAt(0)));
    bytes[6] = 1;
    new DataView(bytes.buffer).setUint16(8, hl, true);
    const txt = dict.padEnd(hl - 1, ' ') + '\n';
    for (let i = 0; i < txt.length; i++) bytes[10 + i] = txt.charCodeAt(i);
    const dv = new DataView(bytes.buffer);
    [1, 3, 2, 4].forEach((v, i) => dv.setInt16(10 + hl + 2 * i, v, true));
    expect(Array.from(parseNpy(bytes).data)).toEqual([1, 2, 3, 4]);
  });

  it('imports Suite2p F/Fneu/iscell with neuropil subtraction and ΔF/F₀ steps', () => {
    const nRoi = 4;
    const nFrames = 300;
    const F: number[] = [];
    const Fneu: number[] = [];
    for (let r = 0; r < nRoi; r++) {
      for (let t = 0; t < nFrames; t++) {
        F.push(t >= 150 && t < 180 ? 300 : 200);
        Fneu.push(100);
      }
    }
    const set = suite2pToTraceSet({
      name: 'plane0',
      frameRateHz: 30,
      F: writeNpy(F, [nRoi, nFrames]),
      Fneu: writeNpy(Fneu, [nRoi, nFrames]),
      iscell: writeNpy([1, 0.9, 0, 0.2, 1, 0.8, 1, 0.7], [nRoi, 2], '<f8'),
      neuropilFactor: 0.7,
      dff: { f0: 'baseline_mean', start: 0, end: 4 },
    });
    expect(set.modality).toBe('imaging');
    expect(set.sweeps.map((s) => s.label)).toEqual(['ROI 0', 'ROI 2', 'ROI 3']);
    expect(set.samplingInterval).toBeCloseTo(1 / 30, 12);
    expect(set.channels[1]!.role).toBe('neuropil');
    expect(set.processing.map((p) => p.kind)).toEqual(['neuropil', 'dff']);
    const p = processTraceSet(set);
    // F − 0.7·Fneu: baseline 130, transient 230 → ΔF/F = 100/130
    expect(p.sweeps[0]!.y[160]).toBeCloseTo(100 / 130, 5);
    expect(p.sweeps[0]!.y[10]).toBeCloseTo(0, 6);
  });
});

describe('CSV, Excel and Fiji import', () => {
  it('detects a time column and its unit', () => {
    const csv = ['Time (ms),Sweep 1,Sweep 2', ...Array.from({ length: 50 }, (_, i) => `${(i * 0.1).toFixed(1)},${i},${-i}`)].join('\n');
    const set = parseTraceCsv(csv, { name: 'csv' });
    expect(set.timeUnit).toBe('ms');
    expect(set.samplingInterval).toBeCloseTo(0.1, 9);
    expect(set.sweeps.map((s) => s.label)).toEqual(['Sweep 1', 'Sweep 2']);
    expect(decodeSamples(set.channels[0]!.data[1]!)[10]).toBe(-10);
  });

  it('reads step values from column headers (Sweep −80 mV, 10 µM); plain numbering stays labels', () => {
    const csv = ['Time (ms),Sweep -80 mV,Sweep -70 mV,Sweep −60 mV', ...Array.from({ length: 20 }, (_, i) => `${(i * 0.05).toFixed(2)},1,2,3`)].join('\n');
    const set = parseTraceCsv(csv, { name: 'iv' });
    expect(set.sweeps.map((s) => s.value)).toEqual([-80, -70, -60]);
    expect(set.sweepValueUnit).toBe('mV');
    expect(set.sweepValueName).toBe('Step voltage');
    expect(sweepValuesFromLabels(['1 uM', '10 µM', '100 µM'])).toEqual({ values: [1, 10, 100], unit: 'µM', name: 'Concentration' });
    expect(sweepValuesFromLabels(['+20pA', '40pA'])?.values).toEqual([20, 40]);
    // Numbering, mixed units, or labels without a unit are not values.
    expect(sweepValuesFromLabels(['Sweep 1', 'Sweep 2'])).toBeNull();
    expect(sweepValuesFromLabels(['-80 mV', '10 pA'])).toBeNull();
    expect(sweepValuesFromLabels(['Mean1', 'Mean2'])).toBeNull();
    expect(sweepValuesFromLabels(['-80 mV', '-80 mV'])).toBeNull();
  });

  it('uses an entered sampling interval when there is no time column', () => {
    const tsv = ['ROI_a\tROI_b', ...Array.from({ length: 20 }, (_, i) => `${i * 2}\t${i * 3}`)].join('\n');
    const det = detectTraceGrid(['ROI_a', 'ROI_b'], Array.from({ length: 20 }, (_, i) => [String(i * 2), String(i * 3)]));
    expect(det.timeColumn).toBe(null);
    expect(() => parseTraceCsv(tsv, { name: 'x' })).toThrow(/sampling interval/);
    const set = parseTraceCsv(tsv, { name: 'x', samplingInterval: 0.5, timeUnit: 's', modality: 'imaging' });
    expect(set.sweeps).toHaveLength(2);
    expect(set.timeUnit).toBe('s');
  });

  it('reads an Excel sheet', () => {
    const set = traceSetFromXlsxSheet(
      { name: 'Sheet1', rows: [['t (s)', 'A', 'B'], [0, 1, 2], [0.01, 2, 3], [0.02, 3, 4], [0.03, 4, 5]] },
      { name: 'xl' },
    );
    expect(set.timeUnit).toBe('s');
    expect(set.samplingInterval).toBeCloseTo(0.01, 12);
    expect(set.sweeps).toHaveLength(2);
  });

  it('reads Fiji Multi Measure results', () => {
    const csv = [' ,Mean1,Mean2,Mean(soma 3),Area1', ...Array.from({ length: 30 }, (_, i) => `${i + 1},${100 + i},${200 + i},${50},${12}`)].join('\n');
    expect(looksLikeFijiMultiMeasure(csv)).toBe(true);
    const set = parseFijiMultiMeasureCsv(csv, { name: 'fiji', frameInterval: 0.2 });
    expect(set.sweeps.map((s) => s.label)).toEqual(['ROI 1', 'ROI 2', 'soma 3']);
    expect(set.samplingInterval).toBe(0.2);
    expect(decodeSamples(set.channels[0]!.data[0]!)[5]).toBe(105);
    const withDff: TraceSet = {
      ...set,
      processing: [{ id: 'd', kind: 'dff', f0: 'percentile', percentile: 8, window: 2 }],
    };
    expect(processTraceSet(withDff).channelName).toBe('ΔF/F₀');
  });
});

describe('recordings in saved projects', () => {
  it('round-trips an imported ABF recording, measurement tables and trace graph through the project file', async () => {
    const {
      createEmptyWorkspace,
      createTracePlotSpec,
      createTraceMeasurementNode,
      evaluateWorkspace,
      buildLayoutScene,
      renderSceneToSvg,
    } = await import('@sigcurve/stat-core');
    const { serializeWorkspace, safeDeserializeWorkspace } = await import('../src/index.js');
    const steps = [-80, -60, -40, -20, 0];
    const { bytes } = buildAbf2({
      operationMode: 5,
      sampleIntervalUs: 50,
      sweeps: 5,
      sweepPoints: 2048,
      channels: [
        { name: 'IN 0', unit: 'pA', instrumentScale: 0.0005, values: (s, i) => (i > 500 && i < 1500 ? -100 * (s + 1) : 10) },
        { name: 'IN 1', unit: 'mV', instrumentScale: 0.01, values: (s, i) => (i > 500 && i < 1500 ? steps[s]! : -70) },
      ],
      epochs: [
        { type: 1, init: -70, inc: 0, dur: 200 },
        { type: 1, init: -80, inc: 20, dur: 1000 },
        { type: 2, init: -70, inc: 0, dur: 300 },
      ],
    });
    const set = abfToTraceSet(parseAbf(bytes), { name: 'cell 1', fileName: 'cell1.abf', group: 'WT' });
    set.processing = [{ id: 'lp', kind: 'lowpass', design: 'bessel', cutoffHz: 2000, poles: 4, zeroPhase: true }];
    set.measure = { start: 30, end: 70, baselineStart: 0, baselineEnd: 20, polarity: 'min' };
    const ws = createEmptyWorkspace({ now: '2026-01-01T00:00:00.000Z' });
    ws.traceSets = [set];
    const results = createTraceMeasurementNode([set.id], 'per_sweep', 'amplitude', 'results');
    const iv = createTraceMeasurementNode([set.id], 'vs_sweep_value', 'peak', 'I–V');
    ws.traceMeasurements = [results, iv];
    const plot = {
      ...createTracePlotSpec(set, { id: 'tp' }),
      shadedRegions: [{ id: 'r', start: 30, end: 70, label: 'step' }],
      eventBars: [{ id: 'e', start: 25, end: 75, label: '10 µM TTX' }],
      eventTicks: [{ id: 't', value: 25 }],
    };
    plot.trace = { ...plot.trace!, display: 'colour_by_sweep', showProtocol: true };
    ws.plots = [plot];
    ws.layouts = [
      {
        id: 'L',
        name: 'Figure 1',
        journalPreset: 'nature-1col',
        widthMm: 89,
        heightMm: 60,
        marginMm: { top: 2, right: 2, bottom: 2, left: 2 },
        panelLabelStyle: 'lowercase-bold',
        panelLabelFontSizePt: 8,
        panels: [{ id: 'pa', plotId: 'tp', xMm: 2, yMm: 2, widthMm: 60, heightMm: 45 }],
      },
    ];
    const text = serializeWorkspace(ws, { stripComputedSnapshot: true });
    const back = safeDeserializeWorkspace(text);
    expect(back.success).toBe(true);
    if (!back.success) return;
    const loaded = back.data;
    expect(loaded.traceSets).toHaveLength(1);
    expect(loaded.traceSets![0]!.protocol?.waveforms).toHaveLength(5);
    expect(loaded.traceSets![0]!.processing[0]).toMatchObject({ kind: 'lowpass', design: 'bessel' });
    expect(loaded.traceMeasurements).toHaveLength(2);
    expect(loaded.plots[0]!.trace?.display).toBe('colour_by_sweep');
    expect(loaded.plots[0]!.eventBars?.[0]?.label).toBe('10 µM TTX');
    // live tables are recomputed from the loaded recording
    const snap = evaluateWorkspace(loaded).snapshot;
    const ivTable = snap.derivedTables[iv.id];
    expect(ivTable?.kind).toBe('xy');
    if (ivTable?.kind === 'xy') {
      expect(ivTable.xValues).toEqual(steps);
      const peaks = ivTable.series[0]!.subcolumns[0]!;
      expect(peaks[4]!).toBeCloseTo(-500, 0);
    }
    // the figure renders the trace panel with its protocol
    const svg = renderSceneToSvg(buildLayoutScene(loaded.layouts[0]!, { ...loaded, computedSnapshot: snap }));
    expect(svg).toContain('data-role="trace-sweep"');
    expect(svg).toContain('data-role="trace-protocol"');
    expect(svg).toContain('10 µM TTX');
  });
});
