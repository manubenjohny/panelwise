/**
 * Source data of a flow cytometry graph panel: what was plotted (file, events kept, channels,
 * scales), each gate with its events and percentage, and a summary of every channel.
 *
 * Pure TypeScript (zero DOM, zero Node builtins).
 */

import {
  cytometryAxisRange,
  cytometryAxisTransform,
  cytometryChannelSummary,
  cytometryChannelTitle,
  cytometryChannelValues,
  cytometryEventsLoaded,
  cytometryGateApplies,
  cytometryGateStats,
  describeCytometryEvents,
  type CytometryAxisOptions,
  type CytometryGate,
  type CytometrySet,
  type PlotSpec,
  type SigCurveWorkspace,
} from '@sigcurve/stat-core';
import type { XlsxCellValue } from '../codecs/xlsx.js';

type Row = XlsxCellValue[];

const MODE_LABEL = { density: 'Flow cytometry density plot', dot: 'Flow cytometry dot plot', histogram: 'Flow cytometry histogram' } as const;

function fmt(v: number): string {
  if (!Number.isFinite(v)) return '';
  return Number(v.toPrecision(6)).toLocaleString('en-US', { maximumFractionDigits: 6 });
}

function scaleText(axis: CytometryAxisOptions | undefined): string {
  const tr = cytometryAxisTransform(axis);
  return tr.scale === 'arcsinh' ? `arcsinh (cofactor ${fmt(tr.cofactor)})` : tr.scale === 'log' ? 'logarithmic' : 'linear';
}

function gateCoordinates(g: CytometryGate): string {
  const p = g.points;
  switch (g.kind) {
    case 'rectangle':
      return p.length >= 2
        ? `x ${fmt(Math.min(p[0]![0], p[1]![0]))} to ${fmt(Math.max(p[0]![0], p[1]![0]))}; y ${fmt(Math.min(p[0]![1], p[1]![1]))} to ${fmt(Math.max(p[0]![1], p[1]![1]))}`
        : '';
    case 'interval':
      return p.length >= 1 ? `x ${fmt(Math.min(p[0]![0], p[0]![1]))} to ${fmt(Math.max(p[0]![0], p[0]![1]))}` : '';
    case 'quadrant':
      return p.length >= 1 ? `x = ${fmt(p[0]![0])}; y = ${fmt(p[0]![1])}` : '';
    case 'polygon':
      return p.map(([x, y]) => `(${fmt(x)}, ${fmt(y)})`).join('; ');
  }
}

const KIND_LABEL: Record<CytometryGate['kind'], string> = { rectangle: 'Rectangle', polygon: 'Polygon', quadrant: 'Quadrants', interval: 'Interval' };

export interface CytometrySourceSheet {
  rows: Row[];
  content: string;
  tableName: string;
}

/** Rows of a cytometry graph's source-data sheet (after the figure / panel header rows). */
export function cytometrySourceRows(workspace: SigCurveWorkspace, plot: PlotSpec): CytometrySourceSheet {
  const opts = plot.cytometry ?? {};
  const mode = opts.mode ?? 'density';
  const content = MODE_LABEL[mode] ?? MODE_LABEL.density;
  const set: CytometrySet | undefined = workspace.cytometrySets?.find((c) => c.id === plot.sourceId);
  if (!set) {
    return {
      rows: [['Graph', plot.name], ['Graph type', content], [], ['Note', 'The flow cytometry events of this graph were not found in the project.']],
      content,
      tableName: '',
    };
  }
  const channel = (a: CytometryAxisOptions | undefined) => set.channels.find((c) => c.name === a?.channel);
  const rows: Row[] = [
    ['Graph', plot.name],
    ['Graph type', content],
    ['Events file', set.fileName],
    ['Events', describeCytometryEvents(set)],
  ];
  if (set.keptEvents < set.eventCount) {
    rows.push(['Note', 'Percentages and summaries are of the kept events.']);
  }
  if (!cytometryEventsLoaded(set)) {
    rows.push(['Note', 'The events were not loaded when this sheet was made, so the counts below are empty. Open the saved project file and export again.']);
  }
  const axisRow = (label: string, a: CytometryAxisOptions | undefined) => {
    const values = cytometryChannelValues(set, a?.channel);
    const r = cytometryAxisRange(values, a);
    rows.push([label, cytometryChannelTitle(channel(a), a?.channel ?? '(none)'), `${scaleText(a)}; shown from ${fmt(r.min)} to ${fmt(r.max)}`]);
  };
  axisRow('x channel', opts.x);
  if (mode !== 'histogram') axisRow('y channel', opts.y);
  else rows.push(['y axis', opts.histogramY === 'percent_max' ? 'Events per bin, % of the tallest bin' : 'Events per bin']);
  for (const [k, v] of Object.entries(set.metadata ?? {})) {
    if (v !== null && v !== '') rows.push([k, typeof v === 'number' || typeof v === 'boolean' ? v : String(v)]);
  }

  const gates = (opts.gates ?? []).filter((g) => cytometryGateApplies(g, mode));
  rows.push([], ['Gates (drawn by the author; percent of the events on the graph)']);
  if (gates.length === 0) {
    rows.push(['No gates on this graph.']);
  } else {
    rows.push(['Gate', 'Shape', 'Coordinates (data units)', 'Events in gate', 'Events on graph', '% of events on graph']);
    const stats = cytometryGateStats(set, opts);
    for (const g of gates) {
      for (const st of stats.filter((s) => s.gateId === g.id)) {
        rows.push([st.name || KIND_LABEL[g.kind], KIND_LABEL[g.kind], gateCoordinates(g), st.count, st.total, Number.isFinite(st.percent) ? Number(st.percent.toFixed(4)) : null]);
      }
    }
  }

  rows.push([], ['Channel summary (kept events)'], ['Channel', 'Marker', 'Range', 'Events with a value', 'Minimum', 'Median', 'Mean', 'Maximum']);
  const num = (v: number): XlsxCellValue => (Number.isFinite(v) ? Number(v.toPrecision(7)) : null);
  for (const c of cytometryChannelSummary(set)) {
    rows.push([c.name, c.label ?? '', c.range ?? null, c.n, num(c.min), num(c.median), num(c.mean), num(c.max)]);
  }
  rows.push([], ['Note', `The individual events are in the FCS file "${set.fileName}"; share it with the figure, for example in a public flow cytometry repository.`]);
  return { rows, content, tableName: set.fileName };
}
