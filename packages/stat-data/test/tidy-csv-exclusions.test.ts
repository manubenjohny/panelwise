import { describe, expect, it } from 'vitest';
import type { ColumnTable, XYTable } from '@sigcurve/stat-core';
import { parseCsvGrid, serializeTableToTidyCsv } from '../src/index.js';

const NOW = '2026-01-01T00:00:00.000Z';

function xy(): XYTable {
  return {
    id: 't',
    name: 'Dose',
    kind: 'xy',
    xFormat: 'numbers',
    xValues: [1, 2],
    subcolumnFormat: 'replicates',
    subcolumnCount: 3,
    series: [{ id: 's', name: 'Drug', subcolumns: [[1, 3], [2, 4], [9, 5]] }],
    exclusions: [],
  };
}

function rowsOf(csv: string): Array<Record<string, string>> {
  const lines = csv.trim().split('\n');
  const head = lines[0]!.split(',');
  return lines.slice(1).map((l) => Object.fromEntries(l.split(',').map((v, i) => [head[i]!, v])));
}

describe('tidy CSV exclusions and row titles', () => {
  it('marks every value on an excluded X row as excluded, with the reason, and keeps the values', () => {
    const t = xy();
    t.exclusions = [
      { id: 'omit', active: true, source: 'manual', cellRef: { columnId: '__x__', rowIndex: 0, subcolumnIndex: 0 }, reason: 'Bad calibration', timestamp: NOW },
    ];
    const rows = rowsOf(serializeTableToTidyCsv(t));
    expect(rows).toHaveLength(6);
    const atX1 = rows.filter((r) => r.x === '1');
    expect(atX1.map((r) => r.y)).toEqual(['1', '2', '9']);
    expect(atX1.every((r) => r.excluded === 'true' && r.exclusion_reason === 'Bad calibration')).toBe(true);
    expect(rows.filter((r) => r.x === '2').every((r) => r.excluded === 'false' && r.exclusion_reason === '')).toBe(true);
  });

  it('marks an excluded X on summary tables too', () => {
    const t = { ...xy(), subcolumnFormat: 'mean_sd_n' as const, series: [{ id: 's', name: 'Drug', subcolumns: [[10, 20], [3, 4], [9, 16]] }] };
    t.exclusions = [
      { id: 'omit', active: true, source: 'manual', cellRef: { columnId: '__x__', rowIndex: 1, subcolumnIndex: 0 }, reason: 'Leak', timestamp: NOW },
    ];
    const rows = rowsOf(serializeTableToTidyCsv(t));
    expect(rows.map((r) => [r.x, r.excluded, r.exclusion_reason])).toEqual([
      ['1', 'false', ''],
      ['2', 'true', 'Leak'],
    ]);
  });

  it('writes the reason for a single excluded value and keeps the header prefix', () => {
    const t = xy();
    t.exclusions = [
      {
        id: 'o',
        active: true,
        source: 'rout',
        ruleDetail: 'ROUT (Q = 1%)',
        cellRef: { columnId: 's', rowIndex: 0, subcolumnIndex: 2 },
        reason: 'Outlier',
        timestamp: NOW,
      },
    ];
    const csv = serializeTableToTidyCsv(t);
    expect(csv.split('\n')[0]).toBe('x,series,replicate,y,excluded,exclusion_reason');
    const hit = rowsOf(csv).filter((r) => r.excluded === 'true');
    expect(hit).toEqual([{ x: '1', series: 'Drug', replicate: '3', y: '9', excluded: 'true', exclusion_reason: 'Outlier; ROUT (Q = 1%)' }]);
  });

  it('adds XY row titles (e.g. animal IDs) as a last column when the table has them', () => {
    const t = { ...xy(), rowTitles: ['Animal-A', 'Animal-B'] };
    const grid = parseCsvGrid(serializeTableToTidyCsv(t));
    expect(grid.headers.at(-1)).toBe('row_title');
    const rows = rowsOf(serializeTableToTidyCsv(t));
    expect(rows.filter((r) => r.x === '1').every((r) => r.row_title === 'Animal-A')).toBe(true);
    expect(rows.filter((r) => r.x === '2').every((r) => r.row_title === 'Animal-B')).toBe(true);
  });

  it('gives column tables a reason column as well', () => {
    const t: ColumnTable = {
      id: 'c',
      name: 'Amp',
      kind: 'column',
      columns: [{ id: 'a', name: 'Control', values: [1, 2, 50] }],
      exclusions: [{ id: 'x', active: true, source: 'manual', cellRef: { columnId: 'a', rowIndex: 2, subcolumnIndex: 0 }, reason: 'Seal lost', timestamp: NOW }],
    };
    const rows = rowsOf(serializeTableToTidyCsv(t));
    expect(rows.at(-1)).toEqual({ group: 'Control', subject: '3', value: '50', excluded: 'true', exclusion_reason: 'Seal lost' });
  });
});
