/** Figures that an analysis program sends with a link: reading the link, and what new values do to a table. */
import { describe, expect, it } from 'vitest';
import {
  hasSentGroups,
  isSentSource,
  isSentTable,
  mergeSentColumns,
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
    expect(next.map((c) => [c.id, c.name, c.color])).toEqual([['col-3', 'ct', '#00f'], ['col-4', 'New', undefined], ['col-1', 'NT', undefined]]);
    expect(next[0].values).toEqual([1, 2]);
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
