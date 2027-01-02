/**
 * What a data package holds of a schematic that has numbers (a protocol, a domain map), and of the
 * samples of a recording: all of them, for the state each panel shows, with where they come from.
 *
 * The recording, the drug and the domains are made up.
 */
import { strFromU8, unzipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import {
  createEmptyWorkspace,
  drawnNumbers,
  encodeSamples,
  rowFollowingRecording,
  timelineAsCopy,
  timelineOfRecording,
  type Illustration,
  type SigCurveWorkspace,
  type TraceSet,
} from '@sigcurve/stat-core';
import { buildDepositionPackage } from '../src/export/deposition.js';
import { buildFigureSourceData } from '../src/export/source-data.js';

const samples = Float32Array.from({ length: 2000 }, (_, i) => Math.sin(i / 7) * 123.456 + i / 977);
const recording = {
  id: 'rec',
  name: 'Made-up cell',
  fileName: 'cell.abf',
  modality: 'ephys',
  timeUnit: 'ms',
  t0: 0,
  samplingInterval: 0.05,
  sweeps: [{ label: 'S1' }, { label: 'S2' }, { label: 'S3' }],
  channels: [{ id: 'c', name: 'Im', unit: 'pA', kind: 'signal', data: [samples, samples, samples].map((s) => encodeSamples(s)) }],
  protocol: {
    name: 'Vcmd',
    unit: 'mV',
    waveforms: [-40, -20, 0].map((v) => [0, -80, 10, -80, 10, v, 60, v, 60, -80, 100, -80]),
  },
} as unknown as TraceSet;

const timeline = {
  from: 0,
  to: 0.1,
  unit: 's',
  widthMm: 70,
  rowMm: 4.5,
  rows: [
    rowFollowingRecording({ id: 'r1', name: 'Voltage', kind: 'protocol', items: [] } as never, recording, 's' as never),
    { id: 'r2', name: 'Drug', kind: 'periods', items: [{ id: 'i1', from: 0.02, to: 0.08, label: 'made-up drug, 1 µM' }] },
    { ...timelineAsCopy(timelineOfRecording(recording) as never).rows[0], id: 'r4', name: 'Pasted' },
  ],
};
const place = { xMm: 5, yMm: 5, scale: 1 };
const drawing = {
  id: 'ill',
  name: 'Drawing',
  widthMm: 90,
  heightMm: 50,
  stateName: 'First',
  parts: [
    { id: 'p1', name: 'Protocol', type: 'timeline', place, params: timeline },
    { id: 'p2', name: 'Map', type: 'domains', place, params: { first: 1, last: 400, widthMm: 60, heightMm: 5, domains: [{ id: 'd', name: 'SH2', from: 20, to: 110, color: '#aabbcc' }] } },
  ],
  states: [
    {
      id: 's2',
      name: 'Second',
      overrides: [
        { partId: 'p2', hidden: true },
        { partId: 'p1', params: { ...timeline, from: -0.02, rows: timeline.rows.slice(0, 1) } },
      ],
    },
  ],
} as unknown as Illustration;
const plain = { id: 'ill2', name: 'Plain', widthMm: 20, heightMm: 20, parts: [] } as unknown as Illustration;

const project = (sets: TraceSet[] = [recording]): SigCurveWorkspace => {
  const panel = (id: string, xMm: number, content: object) => ({ id, xMm, yMm: 5, widthMm: 90, heightMm: 50, content });
  return {
    ...createEmptyWorkspace({ id: 'ws', name: 'Made up', now: '2026-01-01T00:00:00.000Z' }),
    traceSets: sets,
    illustrations: [drawing, plain],
    layouts: [
      {
        id: 'l',
        name: 'Figure 1',
        widthMm: 300,
        heightMm: 70,
        dpi: 300,
        panels: [
          panel('a', 0, { kind: 'illustration', illustrationId: 'ill' }),
          panel('b', 95, { kind: 'illustration', illustrationId: 'ill', stateId: 's2' }),
          panel('c', 190, { kind: 'illustration', illustrationId: 'ill2' }),
        ],
      },
    ],
  } as unknown as SigCurveWorkspace;
};

describe('a schematic with numbers in a data package', () => {
  const pkg = buildDepositionPackage(project(), { skipTiff: true });
  const zip = unzipSync(pkg.bytes);
  const text = (name: string): string[] => strFromU8(zip[name]!).replace(/^\uFEFF/, '').trim().split(/\r?\n/);
  const panels = (pkg.manifest as any).figures[0].panels as any[];

  it('has the steps of the protocol: start, end, level at rest and every level, with their units', () => {
    const lines = text('data/schematics/figure-1-panel-a-protocol.csv');
    expect(lines[0]).toContain('Start (s),End (s),Level,');
    const voltage = lines.filter((l) => l.startsWith('Voltage,'));
    expect(voltage[0]).toMatch(/^Voltage,level between the steps,,,,,-80,,mV,/);
    expect(voltage.slice(1).map((l) => l.split(',').slice(1, 7).join(','))).toEqual(['step,1,1,0.01,0.06,-40', 'step,1,2,0.01,0.06,-20', 'step,1,3,0.01,0.06,0']);
  });

  it('tells a row that follows a recording from a pasted copy and from one typed by hand', () => {
    const lines = text('data/schematics/figure-1-panel-a-protocol.csv');
    expect(lines.filter((l) => l.startsWith('Voltage,')).every((l) => l.includes('follows the recording'))).toBe(true);
    expect(lines.filter((l) => l.startsWith('Pasted,')).every((l) => l.includes('copied from the recording'))).toBe(true);
    expect(lines.find((l) => l.startsWith('Drug,'))).toContain('typed in the drawing');
    const protocol = panels[0].numbers.find((n: any) => n.name === 'Protocol');
    expect(protocol.from.map((f: any) => [f.row, f.from])).toEqual([['Voltage', 'recording'], ['Drug', 'typed'], ['Pasted', 'copy']]);
    expect(protocol.from[0].recording).toMatchObject({ id: 'rec', name: 'Made-up cell', inProject: true });
    expect(protocol.from[0].files).toEqual(['data/recordings/made-up-cell-im.csv']);
  });

  it('lists the files with their panel, each for the state that the panel shows', () => {
    expect(panels.map((p) => p.dataFiles)).toEqual([
      ['data/schematics/figure-1-panel-a-protocol.csv', 'data/schematics/figure-1-panel-a-map.csv'],
      ['data/schematics/figure-1-panel-b-protocol.csv'],
      [],
    ]);
    expect(panels[0].numbers.map((n: any) => n.state)).toEqual(['First', 'First']);
    expect(panels[1].numbers.map((n: any) => n.state)).toEqual(['Second']);
    expect(panels[1].numbers[0].notes[0]).toBe('The axis runs from -0.02 to 0.1 s.');
    expect(text('data/schematics/figure-1-panel-b-protocol.csv').some((l) => l.startsWith('Drug,'))).toBe(false);
    for (const file of panels.flatMap((p) => p.dataFiles)) expect(Object.keys(zip)).toContain(file);
  });

  it('says "no underlying numerical data" only of a drawing that has none', () => {
    const book = unzipSync(buildFigureSourceData(project(), 'l').bytes);
    const words = Object.entries(book).filter(([n]) => n.endsWith('.xml')).map(([, b]) => strFromU8(b)).join('\n');
    expect(words.match(/no underlying numerical data/gi)).toHaveLength(1);
    expect(words).toContain('made-up drug, 1 µM');
  });

  it('keeps every sample of a recording exactly', () => {
    const rows = text('data/recordings/made-up-cell-im.csv').slice(1);
    expect(rows).toHaveLength(samples.length);
    const changed = rows.filter((row, i) => Math.fround(Number(row.split(',')[1])) !== samples[i]);
    expect(changed).toEqual([]);
  });
});

describe('the numbers of a drawing', () => {
  it('say so when the recording they follow is not in the project', () => {
    const [protocol] = drawnNumbers(drawing, undefined, project([]));
    expect(protocol!.sources![0]).toMatchObject({ from: 'recording', recording: { inProject: false } });
  });

  it('are those of the state asked for', () => {
    expect(drawnNumbers(drawing, undefined, project()).map((n) => n.type)).toEqual(['timeline', 'domains']);
    expect(drawnNumbers(drawing, 's2', project()).map((n) => n.type)).toEqual(['timeline']);
    expect(drawnNumbers(plain, undefined, project())).toEqual([]);
  });
});
