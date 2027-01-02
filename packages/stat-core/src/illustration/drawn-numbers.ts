/**
 * The numbers a schematic is drawn from: the steps of a timeline, the residues of a domain map or of a
 * topology diagram, as they are in the state shown. For the source data of a figure and a deposition package:
 * a reader gets the values themselves, and where they come from, not only their picture.
 *
 * Pure TypeScript (zero DOM, zero Node builtins).
 */

import type { DomainMapPart, Illustration, TimelinePart, TimelineRow, TopologyPart, TopologyVariantClass } from '../schema/illustration-types.js';
import type { SigCurveWorkspace } from '../schema/types.js';
import { partsInState } from './sources.js';
import { isTimeUnit, recordingProtocol, recordingTimeOn, rowFollowingRecording, rowInStep } from './timeline-recording.js';

/** Where the steps of a row of a timeline come from. */
export interface TimelineRowSource {
  row: string;
  /**
   * `recording`: the row follows the protocol of a recording and changes with it. `copy`: its steps were copied
   * from a recording once and follow nothing. `typed`: they were entered in the drawing.
   */
  from: 'recording' | 'copy' | 'typed';
  recording?: { id?: string; name: string; inProject: boolean };
}

/** The numbers of one part of a schematic, as a table. */
export interface DrawnNumbers {
  partId: string;
  /** The name of the part. */
  name: string;
  type: 'timeline' | 'domains' | 'topology';
  /** What the table holds: `Steps of the timeline`. */
  holds: string;
  columns: string[];
  rows: Array<Array<string | number | null>>;
  /** What a reader has to know about them, in sentences. */
  notes: string[];
  /** Timelines: where the steps of each row come from. */
  sources?: TimelineRowSource[];
}

const rowName = (row: TimelineRow, n: number): string => row.name?.trim() || `Row ${n + 1}`;

function timelineNumbers(part: TimelinePart, ws: Pick<SigCurveWorkspace, 'traceSets'> | undefined): DrawnNumbers {
  const { params } = part;
  const unit = (params.unit ?? '').trim();
  const at = (word: string): string => (unit ? `${word} (${unit})` : word);
  const rows: DrawnNumbers['rows'] = [];
  const notes: string[] = [`The axis runs from ${params.from} to ${params.to}${unit ? ` ${unit}` : ', without a unit'}.`];
  const sources: TimelineRowSource[] = [];
  params.rows.forEach((row, n) => {
    const name = rowName(row, n);
    const isProtocol = row.kind === 'protocol';
    const levels = (row.unit ?? '').trim();
    let steps = 'typed in the drawing';
    if (isProtocol && row.recording) {
      const link = row.recording;
      const set = ws?.traceSets?.find((t) => t.id === link.id);
      const read = set ? recordingProtocol(set) : null;
      sources.push({ row: name, from: 'recording', recording: { id: link.id, name: set?.name ?? link.name, inProject: set !== undefined } });
      steps = `follows the recording "${set?.name ?? link.name}"`;
      const who = `${name} follows the protocol of the recording "${set?.name ?? link.name}"`;
      if (!set) notes.push(`${who}, which is no longer in the project: the steps are as they were last read from it.`);
      else if (!read) notes.push(`${who}, which has no protocol any more: the steps are as they were last read from it.`);
      else {
        const time = recordingTimeOn(params, set)!;
        const turned = time.factor === null ? `; the times are the numbers of the recording (${time.recordingUnit})` : time.recordingUnit === unit || time.factor === 1 ? '' : `; its times were converted from ${time.recordingUnit} to ${unit}`;
        notes.push(`${who} and changes with it${turned}.`, ...read.notes.map((note) => `${name}: ${note}`));
        if (!rowInStep({ ...row, recording: { id: set.id, name: set.name } }, rowFollowingRecording(row, set, params.unit))) notes.push(`${name}: the recording's protocol has changed since; the steps here are the ones drawn.`);
      }
    } else if (isProtocol && row.copiedFrom) {
      sources.push({ row: name, from: 'copy', recording: { name: row.copiedFrom, inProject: false } });
      steps = `copied from the recording "${row.copiedFrom}"`;
      notes.push(`${name} is a copy of the protocol of the recording "${row.copiedFrom}" and does not follow it.`);
    } else sources.push({ row: name, from: 'typed' });

    if (isProtocol) rows.push([name, 'level between the steps', null, null, null, null, row.base ?? 0, null, levels || null, null, steps]);
    row.items.forEach((item, k) => {
      const label = item.label?.trim() || null;
      const end = item.to ?? null;
      if (!isProtocol) {
        rows.push([name, row.kind === 'events' ? 'event' : 'period', k + 1, null, item.from, row.kind === 'events' ? null : end, null, null, null, label, steps]);
        return;
      }
      const value = item.value ?? row.base ?? 0;
      const family = item.levels ?? [];
      rows.push([name, item.endValue === undefined ? 'step' : 'ramp', k + 1, family.length ? 1 : null, item.from, end, value, item.endValue ?? null, levels || null, label, steps]);
      family.forEach((level, f) => rows.push([name, 'step', k + 1, f + 2, item.from, end, level, null, levels || null, label, steps]));
    });
  });
  if (unit && !isTimeUnit(unit)) notes.push(`"${unit}" is the unit written at the axis.`);
  return {
    partId: part.id,
    name: part.name,
    type: 'timeline',
    holds: 'Steps of the timeline',
    columns: ['Row', 'Kind', 'Number', 'Level number', at('Start'), at('End'), 'Level', 'Level at the end', 'Level unit', 'Label', 'Where from'],
    rows,
    notes,
    sources,
  };
}

const classNames = (classes: readonly TopologyVariantClass[] | undefined): ReadonlyMap<string, string> => new Map((classes ?? []).map((c) => [c.id, c.name]));
const RESIDUE_COLUMNS = ['Kind', 'Name', 'First residue', 'Last residue', 'Class'];

function domainNumbers(part: DomainMapPart): DrawnNumbers {
  const { params } = part;
  const named = classNames(params.variantClasses);
  return {
    partId: part.id,
    name: part.name,
    type: 'domains',
    holds: 'Residues of the domain map',
    columns: RESIDUE_COLUMNS,
    rows: [
      ['chain', null, params.first, params.last, null],
      ...params.domains.map((d) => ['domain', d.name?.trim() || null, d.from, d.to, null]),
      ...(params.markers ?? []).map((m) => ['mark', m.label?.trim() || null, m.residue, m.residue, (m.variantClass && named.get(m.variantClass)) || null]),
    ],
    notes: [],
  };
}

/** Null for a diagram that knows no residues: it is a drawing of an order, not of numbers. */
function topologyNumbers(part: TopologyPart): DrawnNumbers | null {
  const { params } = part;
  const named = classNames(params.variantClasses);
  const rows: DrawnNumbers['rows'] = [
    ...params.elements.flatMap((e) => (e.residues ? [[e.kind === 'pore' ? 'pore loop' : 'helix', e.name?.trim() || null, e.residues[0], e.residues[1], null]] : [])),
    ...(params.domains ?? []).flatMap((d) => (d.from !== undefined && d.to !== undefined ? [['domain', d.name?.trim() || null, d.from, d.to, null]] : [])),
    ...(params.markers ?? []).flatMap((m) => (m.residue !== undefined ? [['mark', m.label?.trim() || null, m.residue, m.residue, (m.variantClass && named.get(m.variantClass)) || null]] : [])),
  ];
  return rows.length ? { partId: part.id, name: part.name, type: 'topology', holds: 'Residues of the topology diagram', columns: RESIDUE_COLUMNS, rows, notes: ['The lengths in the diagram are not to scale.'] } : null;
}

/** The numbers of the visible parts of a drawing in a state, from back to front; empty when it is drawn from none. */
export function drawnNumbers(illustration: Illustration, stateId?: string, ws?: Pick<SigCurveWorkspace, 'traceSets'>): DrawnNumbers[] {
  return partsInState(illustration, stateId).flatMap((s): DrawnNumbers[] => {
    if (s.hidden) return [];
    if (s.part.type === 'timeline') return [timelineNumbers(s.part, ws)];
    if (s.part.type === 'domains') return [domainNumbers(s.part)];
    if (s.part.type === 'topology') return [topologyNumbers(s.part) ?? []].flat();
    return [];
  });
}
