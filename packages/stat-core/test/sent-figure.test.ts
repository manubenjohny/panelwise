/** Figures that an analysis program sends with a link: reading the link, and what new values do to a table. */
import { describe, expect, it } from 'vitest';
import {
  hasSentGroups,
  isSentSource,
  isSentTable,
  mergeSentColumns,
  mergeSentColumnsNamed,
  sentColumnNames,
  readSentFigureLink,
  sentAssetSource,
  sentTableMetadata,
  type SentFigureLink,
} from '../src/scene/sent-figure';

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const svg = (link: unknown) =>
  `<?xml version="1.0"?>\n<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10">\n <metadata id="panelwise-link">${esc(JSON.stringify(link))}</metadata>\n <metadata><rdf/></metadata><rect width="4" height="4"/></svg>`;
const plot = { panelwise: 1, app: 'FlowFRET', version: '1.9.0', kind: 'plot', key: 'abc/ea', name: 'NT <1> & 2 EA', alt: 'Day 1|NT EA' };
const values = (columns: unknown, more: object = {}) => ({
  panelwise: 1,
  app: 'FlowFRET',
  kind: 'values',
  key: 'values/ka/x',
  name: 'Ka values',
  table: { title: 'Ka values', yTitle: '𝘒_{a} (1/a.u.)', log: true, columns, leftOut: 2, ...more },
});

describe('the link of a sent figure', () => {
  it('reads a plot, with names that needed escaping', () => {
    expect(readSentFigureLink(svg(plot))).toEqual({ app: 'FlowFRET', version: '1.9.0', kind: 'plot', key: 'abc/ea', name: 'NT <1> & 2 EA', alt: 'Day 1|NT EA', table: undefined });
  });

  it('reads values with their table', () => {
    const link = readSentFigureLink(svg(values([{ name: 'NT', values: [1e-5, 2e-5] }, { name: 'CT', values: [] }])))!;
    expect(link.kind).toBe('values');
    expect(link.table).toEqual({ title: 'Ka values', yTitle: '𝘒_{a} (1/a.u.)', log: true, part: false, leftOut: 2, columns: [{ name: 'NT', values: [1e-5, 2e-5] }, { name: 'CT', values: [] }] });
  });

  it('is no link when anything is missing or not as expected', () => {
    expect(readSentFigureLink('<svg xmlns="http://www.w3.org/2000/svg"><rect/></svg>')).toBeNull();
    expect(readSentFigureLink(svg({ ...plot, panelwise: 2 }))).toBeNull();
    expect(readSentFigureLink(svg({ ...plot, key: '' }))).toBeNull();
    expect(readSentFigureLink(svg({ ...plot, app: 7 }))).toBeNull();
    expect(readSentFigureLink(svg(values([])))).toBeNull();
    expect(readSentFigureLink(svg(values([{ name: 'NT', values: [1, 'two'] }])))).toBeNull();
    expect(readSentFigureLink(svg(values([{ name: 'NT', values: [1] }, { name: 'NT', values: [2] }])))).toBeNull();
    expect(readSentFigureLink(svg(values([{ name: 'NT', values: [1] }])).replace('}</metadata>', '</metadata>'))).toBeNull();
  });

  it('knows the same plot by its key, or by its other name when the key is new', () => {
    const link = readSentFigureLink(svg(plot))!;
    const source = sentAssetSource(link);
    expect(source).toEqual({ app: 'FlowFRET', key: 'abc/ea', alt: 'Day 1|NT EA' });
    expect(isSentSource(source, link)).toBe(true);
    expect(isSentSource(source, { ...link, key: 'new/ea' })).toBe(true);
    expect(isSentSource(source, { ...link, key: 'new/ea', alt: 'Day 2|NT EA' })).toBe(false);
    expect(isSentSource(source, { ...link, key: 'new/ea', alt: undefined })).toBe(false);
    expect(isSentSource(source, { ...link, app: 'Other' })).toBe(false);
    expect(isSentSource(undefined, link)).toBe(false);
  });
});

describe('values that arrive again', () => {
  const sent = (names: string[], part = false) => readSentFigureLink(svg(values(names.map((name, i) => ({ name, values: [i + 1, i + 2] })), { part })))!;

  it('keep the id, and so the look, of every group that was there', () => {
    const first = mergeSentColumns([], sent(['NT', 'L-1', 'CT']).table!);
    expect(first.map((c) => c.id)).toEqual(['col-1', 'col-2', 'col-3']);
    const styled = first.map((c) => (c.name === 'CT' ? { ...c, color: '#00f' } : c));
    const next = mergeSentColumns(styled, sent(['ct', 'New', 'NT']).table!);
    // The column keeps its own spelling of the name.
    expect(next.map((c) => [c.id, c.name, c.color])).toEqual([['col-3', 'CT', '#00f'], ['col-4', 'New', undefined], ['col-1', 'NT', undefined]]);
    expect(next[0].values).toEqual([1, 2]);
  });

  it('keep the name the user gave a column, however often its values arrive', () => {
    const first = mergeSentColumnsNamed([], sent(['12', 'NT', 'Endfull']).table!);
    expect(first.sentNames).toEqual({ 'col-1': '12', 'col-2': 'NT', 'col-3': 'Endfull' });
    // The user renames two columns and colours one.
    const renamed = first.columns.map((c) => (c.name === '12' ? { ...c, name: 'L-1', color: '#fe0' } : c.name === 'Endfull' ? { ...c, name: 'CT (full)' } : c));
    const next = mergeSentColumnsNamed(renamed, sent(['NT', 'Endfull', '12', '23']).table!, first.sentNames);
    expect(next.columns.map((c) => [c.id, c.name, c.color])).toEqual([
      ['col-2', 'NT', undefined],
      ['col-3', 'CT (full)', undefined],
      ['col-1', 'L-1', '#fe0'],
      ['col-4', '23', undefined],
    ]);
    expect(next.columns[2].values).toEqual([3, 4]);
    expect(next.sentNames).toEqual({ 'col-2': 'NT', 'col-3': 'Endfull', 'col-1': '12', 'col-4': '23' });
    expect(next.paired).toEqual([]);
    // Kept with the table, and read back from there.
    expect(sentColumnNames({ metadata: { sentNames: JSON.stringify(next.sentNames) } })).toEqual(next.sentNames);
    expect(sentColumnNames({ metadata: { sentNames: 'not json' } })).toEqual({});
    expect(sentColumnNames({ metadata: { sentNames: '[1]' } })).toEqual({});
    expect(sentColumnNames(undefined)).toEqual({});
    // A selection is known by the names sent, not by the user's.
    const some = sent(['12', '23', 'NT', 'Endfull'], true).table!;
    expect(hasSentGroups(next.columns, some, next.sentNames)).toBe(true);
    expect(hasSentGroups(next.columns, some)).toBe(false);
  });

  it('take a table made by hand, in the same order, as the same groups under the names of the user', () => {
    const hand = ['L-1', 'L-2', 'A', 'B', 'C', 'EndFull'].map((name, i) => ({ id: `c${i}`, name, values: [0], ...(i < 2 ? { color: '#fe0' } : {}) }));
    const got = mergeSentColumnsNamed(hand, sent(['12', '23', 'A', 'B', 'C', 'Endfull']).table!);
    expect(got.columns.map((c) => [c.id, c.name])).toEqual([['c0', 'L-1'], ['c1', 'L-2'], ['c2', 'A'], ['c3', 'B'], ['c4', 'C'], ['c5', 'EndFull']]);
    expect(got.paired).toEqual([{ sent: '12', kept: 'L-1' }, { sent: '23', kept: 'L-2' }]);
    expect(got.sentNames).toEqual({ c0: '12', c1: '23', c2: 'A', c3: 'B', c4: 'C', c5: 'Endfull' });
    expect(got.columns[0]).toMatchObject({ color: '#fe0', values: [1, 2] });
    // Another order: the groups under other names are new ones.
    const moved = mergeSentColumnsNamed(hand, sent(['12', 'A', '23', 'B', 'C', 'Endfull']).table!);
    expect(moved.paired).toEqual([]);
    expect(moved.columns.map((c) => c.id)).toEqual(['col-7', 'c2', 'col-8', 'c3', 'c4', 'c5']);
    // Too few names agree, another number of columns, or values that came by a link before: no guess.
    expect(mergeSentColumnsNamed(hand.slice(0, 3), sent(['12', '23', 'A']).table!).paired).toEqual([]);
    expect(mergeSentColumnsNamed(hand, sent(['12', '23', 'A', 'B', 'C', 'Endfull', 'X']).table!).paired).toEqual([]);
    expect(mergeSentColumnsNamed(hand, sent(['12', '23', 'A', 'B', 'C', 'Endfull']).table!, { c2: 'A' }).paired).toEqual([]);
  });

  it('tell a table of all values from one of a selection', () => {
    const all = sent(['NT', 'CT']);
    const some = sent(['NT', 'CT'], true);
    const table = { metadata: sentTableMetadata(all) };
    expect(table.metadata).toEqual({ sentFromApp: 'FlowFRET', sentFromKey: 'values/ka/x', sentFromPart: false });
    expect(isSentTable(table, all)).toBe(true);
    expect(isSentTable(table, some)).toBe(false);
    expect(isSentTable({ metadata: sentTableMetadata(some) }, some)).toBe(true);
    expect(isSentTable({ metadata: undefined }, all)).toBe(false);
    expect(isSentTable(table, { ...all, key: 'values/kd/x' } as SentFigureLink)).toBe(false);
    expect(hasSentGroups([{ name: 'ct ' }, { name: 'NT' }], all.table!)).toBe(true);
    expect(hasSentGroups([{ name: 'NT' }], all.table!)).toBe(false);
    expect(hasSentGroups([{ name: 'NT' }, { name: 'CT' }, { name: 'X' }], all.table!)).toBe(false);
  });
});
