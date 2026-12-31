/**
 * The settings of a timeline on the drawing page: its span of time and its size, what is drawn under it, and its
 * rows. What a row holds is typed in, one thing to a line.
 */
import { useRef, useState } from 'react';
import {
  addTimelineRow,
  changeTimelineRow,
  changeTimelineRowKind,
  changeTimelineSpan,
  moveTimelineRow,
  recordingProtocol,
  recordingTimeOn,
  removeTimelineRow,
  TIME_UNITS_SAID,
  TIMELINE_ROW_KINDS,
  TIMELINE_STARTS,
  timelineItemsFromText,
  timelineItemsText,
  timelineOfRecording,
  timelineRowColor,
  timelineRowFollowing,
  timelineStart,
  timelineWithLook,
  timelineWithTimeOf,
  timelineWithUnit,
  type TimelineItem,
  type TimelineParams,
  type TimelinePart,
  type TimelineRow,
  type TraceSet,
} from '@sigcurve/stat-core';
import { Check, ColorField, NumField, Row, Section, SelectField, TextField } from './fields';

export interface TimelineSectionProps {
  part: TimelinePart;
  /** The recordings of the project that have a protocol: a protocol row can follow one of them. */
  recordings: readonly TraceSet[];
  /** Stores new settings as one step that can be undone. `fresh`: the whole timeline was replaced by a ready one. */
  store: (params: TimelineParams, summary: string, fresh?: boolean) => void;
}

const AXES = [
  { id: 'numbers', label: 'An axis with numbers' },
  { id: 'bar', label: 'A scale bar' },
  { id: 'none', label: 'Nothing' },
] as const;
const MARKS: ReadonlyArray<{ id: NonNullable<TimelineRow['mark']>; label: string }> = [
  { id: 'arrow', label: 'Arrow' },
  { id: 'line', label: 'Line' },
  { id: 'triangle', label: 'Triangle' },
  { id: 'dot', label: 'Dot' },
  { id: 'ring', label: 'Ring' },
  { id: 'star', label: 'Star' },
  { id: 'square', label: 'Square' },
  { id: 'diamond', label: 'Diamond' },
];
/** How the things of a row are typed, by its kind. */
const HOW: Record<TimelineRow['kind'], { hint: string; example: string }> = {
  periods: { hint: 'One period to a line: its start and end, then what it is.', example: '0-14 Vehicle' },
  events: { hint: 'One event to a line: its time, then what happens.', example: '7 Injection' },
  protocol: { hint: 'One step to a line: its start and end, then its level. A ramp: 100-400 -80 to 40. A family of steps: 100-400 -60..40/20.', example: '100-400 10' },
};

/** The things of one row as text that can be edited: stored when the box is left, or with Ctrl+Enter. */
function ItemsBox({ row, onStore }: { row: TimelineRow; onStore: (items: TimelineItem[]) => void }) {
  const stored = timelineItemsText(row);
  const [draft, setDraft] = useState<string | null>(null);
  // what was typed last, also before the box is drawn again with it
  const typed = useRef<string | null>(null);
  const [problems, setProblems] = useState<string[]>([]);
  const shown = draft ?? stored;
  const type = (text: string | null) => {
    typed.current = text;
    setDraft(text);
  };
  const commit = () => {
    const text = typed.current;
    if (text === null) return;
    const read = timelineItemsFromText(row.kind, text);
    setProblems(read.problems);
    // a line that could not be read stays in the box, to be put right
    if (!read.problems.length) type(null);
    if (timelineItemsText({ kind: row.kind, items: read.items }) !== stored) onStore(read.items);
  };
  return (
    <>
      <p className="ilp-note">{HOW[row.kind].hint}</p>
      <textarea
        className="pw-input ilp-timeline-items"
        rows={Math.min(10, Math.max(3, shown.split('\n').length + 1))}
        value={shown}
        spellCheck={false}
        placeholder={HOW[row.kind].example}
        aria-label={`What is on the row ${row.name ?? ''}, one thing to a line`}
        data-testid={`timeline-${row.id}-items`}
        onChange={(e) => type(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) commit();
        }}
      />
      {draft !== null && (
        <div className="ilp-buttons ilp-buttons-1">
          <button type="button" className="sc-btn sc-btn-sm" data-testid={`timeline-${row.id}-apply`} onClick={commit}>
            Apply
          </button>
        </div>
      )}
      {problems.length > 0 && (
        <div className="ilp-note ilp-problem" role="alert" data-testid={`timeline-${row.id}-problem`}>
          {problems.map((line) => (
            <div key={line}>{line}</div>
          ))}
        </div>
      )}
    </>
  );
}

/** What is said in a row that follows a recording, in place of the box its steps would be typed in. */
function FollowsNote({ row, set, params, recordings, store }: { row: TimelineRow; set: TraceSet | undefined; params: TimelineParams; recordings: readonly TraceSet[]; store: TimelineSectionProps['store'] }) {
  const read = set ? recordingProtocol(set) : null;
  if (!set || !read) {
    return (
      <div className="ilp-note" data-testid={`timeline-${row.id}-follows`}>
        {set ? `${set.name} has no protocol any more` : `The recording ${row.recording!.name} is no longer in this project`}: the steps are as they were last. Choose “Typed here” to change them.
      </div>
    );
  }
  // the recording counts in its own unit of time; the steps of this row are in the unit of the timeline
  const time = recordingTimeOn(params, set)!;
  const unit = (params.unit ?? '').trim();
  const fits = time.factor !== null && params.from === 0 && Math.abs(params.to - time.to) <= Math.abs(time.to) * 1e-9;
  return (
    <>
      <div className="ilp-note" data-testid={`timeline-${row.id}-follows`}>
        The steps are those of the protocol {read.name} of {set.name}. Change them in the recording, with its stimulus designer: this row changes with it.
        {time.factor !== null && time.factor !== 1 && (
          <div data-testid={`timeline-${row.id}-converted`}>
            The recording counts in {time.recordingUnit}: its times are converted to the {unit} of this timeline.
          </div>
        )}
        {read.notes.map((note) => (
          <div key={note}>{note}</div>
        ))}
      </div>
      {time.factor === null && (
        <div className="ilp-note ilp-problem" role="alert" data-testid={`timeline-${row.id}-no-time-unit`}>
          {unit ? `This timeline counts in “${unit}”, which is not a unit of time Panelwise knows` : 'This timeline has no unit of time'}: the steps are placed by the numbers of the recording, which are in {time.recordingUnit}. Give the timeline a unit of time ({TIME_UNITS_SAID}) and they are converted to it, or use the time of the recording.
        </div>
      )}
      {!fits && read.to > 0 && (
        <div className="ilp-buttons">
          <button type="button" className="sc-btn sc-btn-sm" title={`Sets the time of this timeline from 0 to ${read.to} ${read.timeUnit}, the length of a sweep`} data-testid={`timeline-${row.id}-time`} onClick={() => store(timelineWithTimeOf(params, set, recordings), 'Time of the recording')}>
            Use the time of the recording
          </button>
        </div>
      )}
    </>
  );
}

export function TimelineSection({ part, recordings, store }: TimelineSectionProps) {
  const p = part.params;
  const names = p.names ?? {};
  const axis = p.axis ?? 'numbers';
  const withNames = (change: NonNullable<TimelineParams['names']>): TimelineParams => {
    const next = { ...names, ...change };
    // what is written by default is not stored
    for (const key of ['rows', 'items', 'levels', 'unit'] as const) if (next[key] !== false) delete next[key];
    const { names: _old, ...rest } = p;
    return Object.keys(next).length ? { ...rest, names: next } : rest;
  };
  const kindName = (kind: TimelineRow['kind']): string => TIMELINE_ROW_KINDS.find((k) => k.id === kind)!.name;
  return (
    <>
      <Section title="Timeline" testId="drawing-kind-timeline">
        <Row label="Time" title="The times at the two ends of the axis">
          <span className="ilp-pair">
            <NumField value={p.from} tidy ariaLabel="Time at the start of the axis" testId="timeline-from" onCommit={(v) => store(changeTimelineSpan(p, v, Math.max(p.to, v)), 'Start of the timeline')} />
            <NumField value={p.to} tidy ariaLabel="Time at the end of the axis" testId="timeline-to" onCommit={(v) => store(changeTimelineSpan(p, Math.min(p.from, v), v), 'End of the timeline')} />
          </span>
        </Row>
        <Row label="Unit" title="The unit of time, as it is written: min, days, weeks, ms">
          <TextField
            value={p.unit ?? ''}
            ariaLabel="Unit of time"
            placeholder="min, days, ms"
            max={40}
            testId="timeline-unit"
            onCommit={(v) => {
              // a row that follows a recording has its times in the unit of the timeline: they are converted again
              store(timelineWithUnit(p, v, recordings), 'Unit of time');
            }}
          />
        </Row>
        <Row label="Length" title="How long the axis is on the page">
          <NumField value={p.widthMm} min={10} unit="mm" ariaLabel="Length of the timeline, mm" testId="timeline-width" onCommit={(v) => store({ ...p, widthMm: v }, 'Length of the timeline')} />
        </Row>
        <Row label="Row height" title="How high a bar is. A protocol is twice as high.">
          <NumField value={p.rowMm} min={1.5} unit="mm" ariaLabel="Height of a row, mm" testId="timeline-row-height" onCommit={(v) => store({ ...p, rowMm: v }, 'Height of the rows')} />
        </Row>
        <Row label="Under it" title="What is drawn under the rows">
          <SelectField
            value={axis}
            ariaLabel="What is drawn under the rows"
            testId="timeline-axis"
            options={AXES}
            onChange={(v) => {
              const { axis: _old, ...rest } = p;
              store(v === 'numbers' ? rest : { ...rest, axis: v }, 'Under the timeline');
            }}
          />
        </Row>
        {axis === 'numbers' && (
          <Row label="Tick every" title="A tick with its number every so many units. Empty: chosen for the length of the axis.">
            <NumField
              value={p.tickEvery}
              tidy
              min={0}
              placeholder="automatic"
              ariaLabel="A tick every so many units of time"
              testId="timeline-tick"
              onCommit={(v) => {
                const { tickEvery: _old, ...rest } = p;
                store(v > 0 ? { ...rest, tickEvery: v } : rest, 'Ticks of the axis');
              }}
              onClear={() => {
                const { tickEvery: _old, ...rest } = p;
                store(rest, 'Ticks of the axis');
              }}
            />
          </Row>
        )}
        <Check checked={names.rows !== false} label="Names of the rows" testId="timeline-names-rows" onChange={(v) => store(withNames({ rows: v }), v ? 'Names of the rows shown' : 'Names of the rows hidden')} />
        <Check checked={names.items !== false} label="Labels of periods and events" testId="timeline-names-items" onChange={(v) => store(withNames({ items: v }), v ? 'Labels shown' : 'Labels hidden')} />
        <Check checked={names.levels !== false} label="Levels of protocols" testId="timeline-names-levels" title="The level between the steps and the level of each step, with the unit of the row" onChange={(v) => store(withNames({ levels: v }), v ? 'Levels shown' : 'Levels hidden')} />
        {axis === 'numbers' && <Check checked={names.unit !== false} label="Time and its unit under the numbers" testId="timeline-names-unit" onChange={(v) => store(withNames({ unit: v }), v ? 'Unit shown' : 'Unit hidden')} />}
        <Row label="Example" title="A ready timeline to change. It takes the place of this one.">
          <SelectField
            value=""
            ariaLabel="A ready timeline to begin with"
            testId="timeline-start"
            options={[{ id: '', label: 'Choose…' }, ...TIMELINE_STARTS.map((s) => ({ id: s.id, label: s.name })), ...recordings.map((r) => ({ id: `recording:${r.id}`, label: `Protocol of ${r.name}` }))]}
            onChange={(v) => {
              const start = TIMELINE_STARTS.find((s) => s.id === v);
              if (start) return store(timelineWithLook(timelineStart(start.id), p), `Timeline: ${start.name}`, true);
              // the protocol of a recording of this project: one row that follows it
              const set = recordings.find((r) => `recording:${r.id}` === v);
              const made = set ? timelineOfRecording(set) : null;
              if (set && made) store(timelineWithLook(made, p), `Timeline: protocol of ${set.name}`, true);
            }}
          />
        </Row>
      </Section>

      {p.rows.map((row, n) => (
        <Section key={row.id} title={`Row ${n + 1}: ${kindName(row.kind).toLowerCase()}`} testId={`timeline-row-${row.id}`}>
          <Row label="Name">
            <TextField value={row.name ?? ''} ariaLabel={`Name of row ${n + 1}`} placeholder="no name" max={200} drawn testId={`timeline-${row.id}-name`} onCommit={(v) => store(changeTimelineRow(p, row.id, { name: v.trim() }), 'Row named')} />
          </Row>
          <Row label="Kind" title={TIMELINE_ROW_KINDS.find((k) => k.id === row.kind)!.note}>
            <SelectField value={row.kind} ariaLabel={`Kind of row ${n + 1}`} testId={`timeline-${row.id}-kind`} options={TIMELINE_ROW_KINDS.map((k) => ({ id: k.id, label: k.name }))} onChange={(v) => store(changeTimelineRowKind(p, row.id, v), `Row made ${kindName(v).toLowerCase()}`)} />
          </Row>
          {row.kind !== 'protocol' && (
            <Row label="Color">
              <ColorField value={row.color} fallback={timelineRowColor(p, row.id)} ariaLabel={`Color of row ${n + 1}`} testId={`timeline-${row.id}-color`} onCommit={(v) => store(changeTimelineRow(p, row.id, { color: v }), 'Row colored')} />
            </Row>
          )}
          {row.kind === 'events' && (
            <Row label="Mark" title="How each event is drawn">
              <SelectField value={row.mark ?? 'arrow'} ariaLabel={`Mark of the events of row ${n + 1}`} testId={`timeline-${row.id}-mark`} options={MARKS} onChange={(v) => store(changeTimelineRow(p, row.id, { mark: v === 'arrow' ? undefined : v }), 'Mark of the events')} />
            </Row>
          )}
          {row.kind === 'protocol' && (recordings.length > 0 || row.recording) && (
            <Row label="Steps" title="Typed here, or those of the protocol of a recording of this project. A row that follows a recording changes when the protocol of the recording changes.">
              <SelectField
                value={row.recording?.id ?? ''}
                ariaLabel={`Where the steps of row ${n + 1} come from`}
                testId={`timeline-${row.id}-recording`}
                options={[
                  { id: '', label: 'Typed here' },
                  ...recordings.map((r) => ({ id: r.id, label: `Follow ${r.name}` })),
                  ...(row.recording && !recordings.some((r) => r.id === row.recording!.id) ? [{ id: row.recording.id, label: `Follow ${row.recording.name}` }] : []),
                ]}
                onChange={(v) => {
                  const set = recordings.find((r) => r.id === v);
                  if (!v) store(changeTimelineRow(p, row.id, { recording: undefined }), 'Steps typed here');
                  else if (set) store(timelineRowFollowing(p, row.id, set), `Row follows ${set.name}`);
                }}
              />
            </Row>
          )}
          {row.kind === 'protocol' && !row.recording && (
            <>
              <Row label="Between steps" title="The level the line rests at between its steps: a holding potential">
                <NumField value={row.base ?? 0} tidy ariaLabel={`Level between the steps of row ${n + 1}`} testId={`timeline-${row.id}-base`} onCommit={(v) => store(changeTimelineRow(p, row.id, { base: v }), 'Level between the steps')} />
              </Row>
              <Row label="Unit" title="The unit of the levels, as it is written: mV, pA, mg/kg">
                <TextField value={row.unit ?? ''} ariaLabel={`Unit of the levels of row ${n + 1}`} placeholder="mV" max={40} testId={`timeline-${row.id}-unit`} onCommit={(v) => store(changeTimelineRow(p, row.id, { unit: v.trim() }), 'Unit of the levels')} />
              </Row>
            </>
          )}
          {!row.recording && row.copiedFrom && (
            <div className="ilp-note" data-testid={`timeline-${row.id}-copied`}>
              These steps are a copy of the protocol of the recording {row.copiedFrom}, made when this timeline was saved to the library. They follow no recording of this project{recordings.length > 0 ? ': to follow one, choose it under Steps' : ''}.
            </div>
          )}
          {row.recording ? (
            <FollowsNote row={row} set={recordings.find((r) => r.id === row.recording!.id)} params={p} recordings={recordings} store={store} />
          ) : (
            <ItemsBox key={`${row.id}-${row.kind}`} row={row} onStore={(items) => store(changeTimelineRow(p, row.id, { items }), items.length === 1 ? 'Row: 1 line' : `Row: ${items.length} lines`)} />
          )}
          <div className="ilp-buttons">
            <button type="button" className="sc-btn sc-btn-sm" disabled={n === 0} data-testid={`timeline-${row.id}-up`} onClick={() => store(moveTimelineRow(p, row.id, -1), 'Row moved up')}>
              Up
            </button>
            <button type="button" className="sc-btn sc-btn-sm" disabled={n === p.rows.length - 1} data-testid={`timeline-${row.id}-down`} onClick={() => store(moveTimelineRow(p, row.id, 1), 'Row moved down')}>
              Down
            </button>
            <button type="button" className="sc-btn sc-btn-sm" data-testid={`timeline-${row.id}-remove`} onClick={() => store(removeTimelineRow(p, row.id), 'Row taken away')}>
              Remove row
            </button>
          </div>
        </Section>
      ))}

      <Section title="Add a row" testId="timeline-add">
        <div className="ilp-buttons">
          {TIMELINE_ROW_KINDS.map((k) => (
            <button key={k.id} type="button" className="sc-btn sc-btn-sm" title={k.note} data-testid={`timeline-add-${k.id}`} onClick={() => store(addTimelineRow(p, k.id).params, `Row added: ${k.name.toLowerCase()}`)}>
              {k.name}
            </button>
          ))}
        </div>
      </Section>
    </>
  );
}
