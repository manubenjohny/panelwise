import { describe, expect, it } from 'vitest';
import {
  appendProvenance,
  condenseProvenance,
  provenanceChangeCount,
  provenanceRunStart,
  PROVENANCE_RUN_GAP_MS,
  type ProvenanceEntry,
} from '../src/schema/index.js';

const T0 = Date.parse('2030-01-05T10:00:00.000Z');
const at = (ms: number) => new Date(T0 + ms).toISOString();
const entry = (i: number, ms: number, over: Partial<ProvenanceEntry> = {}): ProvenanceEntry => ({
  id: `prov-${i}`,
  timestamp: at(ms),
  actor: 'user',
  action: 'edit_plot',
  targetId: 'plot-a',
  summary: `Symbol size ${i} pt`,
  ...over,
});

describe('the change log: a run of look-only edits is one line', () => {
  it('folds a slider drag on one graph into one line that counts the changes', () => {
    let log: ProvenanceEntry[] = [entry(0, 0, { action: 'create_plot', summary: 'Made-up graph' })];
    for (let i = 1; i <= 40; i++) log = appendProvenance(log, entry(i, i * 30));
    expect(log).toHaveLength(2);
    const run = log[1]!;
    expect(run.id).toBe('prov-1');
    expect(run.summary).toBe('Symbol size 40 pt');
    expect(run.timestamp).toBe(at(40 * 30));
    expect(provenanceChangeCount(run)).toBe(40);
    expect(provenanceRunStart(run)).toBe(at(30));
  });

  it('starts a new line for another graph, another kind of edit, another actor or a long pause', () => {
    const first = entry(1, 0);
    expect(appendProvenance([first], entry(2, 1000, { targetId: 'plot-b' }))).toHaveLength(2);
    expect(appendProvenance([first], entry(2, 1000, { action: 'edit_layout' }))).toHaveLength(2);
    expect(appendProvenance([first], entry(2, 1000, { actor: 'agent' }))).toHaveLength(2);
    expect(appendProvenance([first], entry(2, PROVENANCE_RUN_GAP_MS + 1))).toHaveLength(2);
    expect(appendProvenance([first], entry(2, PROVENANCE_RUN_GAP_MS))).toHaveLength(1);
  });

  it('measures the pause from the last change of the run, so steady work stays one line', () => {
    let log: ProvenanceEntry[] = [];
    // An edit every 6 minutes for an hour: never more than 10 minutes apart.
    for (let i = 0; i <= 10; i++) log = appendProvenance(log, entry(i, i * 6 * 60 * 1000));
    expect(log).toHaveLength(1);
    expect(provenanceChangeCount(log[0]!)).toBe(11);
    expect(provenanceRunStart(log[0]!)).toBe(at(0));
  });

  it('never folds edits of data, analyses or the list of sheets', () => {
    for (const action of ['edit_table', 'toggle_exclusion', 'edit_analysis', 'rename_table_column', 'create_panel', 'delete_plot', 'import_excel']) {
      const log = appendProvenance([entry(1, 0, { action })], entry(2, 50, { action }));
      expect(log, action).toHaveLength(2);
      expect(condenseProvenance(log), action).toBe(log);
    }
  });

  it('moving panels in a figure is one line as well', () => {
    let log: ProvenanceEntry[] = [];
    for (let i = 0; i < 12; i++) log = appendProvenance(log, entry(i, i * 16, { action: 'edit_layout', targetId: 'figure-1', summary: 'Moved a panel' }));
    expect(log).toHaveLength(1);
    expect(provenanceChangeCount(log[0]!)).toBe(12);
  });

  it('leaves a line alone when its time cannot be read or the clock went backwards', () => {
    expect(appendProvenance([entry(1, 0, { timestamp: 'yesterday' })], entry(2, 10))).toHaveLength(2);
    expect(appendProvenance([entry(1, 5000)], entry(2, 0))).toHaveLength(2);
  });

  it('condenses a log that is already long, keeping the order and every other line', () => {
    const log: ProvenanceEntry[] = [
      entry(0, 0, { action: 'create_workspace', actor: 'system', targetId: undefined, summary: 'Made-up project' }),
      ...Array.from({ length: 300 }, (_, i) => entry(1 + i, 1000 + i * 20)),
      entry(400, 9000, { action: 'edit_table', targetId: 'table-a', summary: 'Changed a value' }),
      ...Array.from({ length: 200 }, (_, i) => entry(500 + i, 10_000 + i * 20)),
      ...Array.from({ length: 50 }, (_, i) => entry(800 + i, 15_000 + i * 20, { targetId: 'plot-b' })),
      ...Array.from({ length: 25 }, (_, i) => entry(900 + i, 20_000 + i * 20, { action: 'edit_layout', targetId: 'figure-1', summary: 'Moved a panel' })),
    ];
    const short = condenseProvenance(log);
    expect(short.map((e) => `${e.action}:${e.targetId ?? ''}:${provenanceChangeCount(e)}`)).toEqual([
      'create_workspace::1',
      'edit_plot:plot-a:300',
      'edit_table:table-a:1',
      'edit_plot:plot-a:200',
      'edit_plot:plot-b:50',
      'edit_layout:figure-1:25',
    ]);
    // Every change is still counted, and nothing in the list given was changed.
    expect(short.reduce((n, e) => n + provenanceChangeCount(e), 0)).toBe(log.length);
    expect(log).toHaveLength(577);
    expect(log[1]!.details).toBeUndefined();
    // Done once, there is nothing left to do: the same list comes back.
    expect(condenseProvenance(short)).toBe(short);
  });

  it('adds the counts when two condensed runs meet, and keeps other details', () => {
    const a = entry(1, 0, { details: { changes: 7, since: at(-5000), note: 'kept' } });
    const b = entry(2, 1000, { details: { changes: 3, since: at(500) } });
    const [run] = appendProvenance([a], b);
    expect(provenanceChangeCount(run!)).toBe(10);
    expect(provenanceRunStart(run!)).toBe(at(-5000));
    expect(run!.details?.note).toBe('kept');
  });

  it('returns the same list when there is nothing to fold', () => {
    const log = [entry(1, 0), entry(2, 100, { targetId: 'plot-b' }), entry(3, 200, { action: 'edit_table' })];
    expect(condenseProvenance(log)).toBe(log);
    expect(condenseProvenance([])).toEqual([]);
  });
});
