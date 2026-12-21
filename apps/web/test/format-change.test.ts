import { describe, expect, it } from 'vitest';
import type { GroupedTable, XYTable } from '@sigcurve/stat-core';
import { formatChangePreview, summaryTableFromReplicates, tableHasValues } from '../src/store/formatChange';

const xy = (): XYTable => ({
  id: 't',
  name: 'Dose',
  kind: 'xy',
  xFormat: 'numbers',
  subcolumnCount: 3,
  subcolumnFormat: 'replicates',
  exclusions: [],
  xValues: [1, 2, 3],
  series: [
    {
      id: 'a',
      name: 'A',
      subcolumns: [
        [1, 10, 5],
        [2, 12, null],
        [9, 14, 7],
      ],
    },
  ],
});

describe('switching between replicates and mean / SD / N asks first', () => {
  it('shows how 1, 2, 9 would be read after relabelling, and what they summarise to', () => {
    const p = formatChangePreview(xy(), 'mean_sd_n');
    expect(p).toEqual({
      row: 'X = 1',
      values: [1, 2, 9],
      readAs: 'mean 1, SD 2, N 9',
      calculated: 'mean 4, SD 4.359, N 3',
    });
    expect(formatChangePreview(xy(), 'mean_sem_n')?.calculated).toBe('mean 4, SEM 2.517, N 3');
  });

  it('an empty table needs no question', () => {
    const t = xy();
    t.series[0]!.subcolumns = [[null, null, null], [null, null, null], [null, null, null]];
    expect(tableHasValues(t)).toBe(false);
    expect(tableHasValues(xy())).toBe(true);
  });

  it('a new table calculates mean, SD and N per row, leaving out excluded values; the original is unchanged', () => {
    const t = xy();
    t.exclusions = [
      { id: 'e1', cellRef: { columnId: 'a', subcolumnIndex: 2, rowIndex: 1 }, active: true, reason: 'Outlier', source: 'manual', timestamp: '2026-01-01T00:00:00Z' },
      { id: 'e2', cellRef: { columnId: '__x__', subcolumnIndex: 0, rowIndex: 2 }, active: true, reason: 'Bad X', source: 'manual', timestamp: '2026-01-01T00:00:00Z' },
    ] as XYTable['exclusions'];
    const before = JSON.stringify(t);
    const d = summaryTableFromReplicates(t, 'mean_sd_n', 'new');
    expect(JSON.stringify(t)).toBe(before);
    expect(d.id).toBe('new');
    expect(d.name).toBe('Dose (mean, SD, N)');
    expect(d.subcolumnFormat).toBe('mean_sd_n');
    const [mean, sd, n] = d.series[0]!.subcolumns;
    expect(mean![0]).toBeCloseTo(4, 12);
    expect(sd![0]).toBeCloseTo(Math.sqrt(19), 12);
    expect(n![0]).toBe(3);
    // Row 2: 14 excluded → 10, 12.
    expect(mean![1]).toBe(11);
    expect(sd![1]).toBeCloseTo(Math.SQRT2, 12);
    expect(n![1]).toBe(2);
    // Row 3: its X is excluded → no summary; the X exclusion carries over.
    expect([mean![2], sd![2], n![2]]).toEqual([null, null, null]);
    expect(d.exclusions.map((e) => e.cellRef.columnId)).toEqual(['__x__']);
    expect(d.series[0]!.subcolumnLabels).toEqual(['Mean', 'SD', 'N']);
  });

  it('works for grouped tables too, with one value giving a mean and N but no SD', () => {
    const g: GroupedTable = {
      id: 'g',
      name: 'Groups',
      kind: 'grouped',
      rowLabels: ['Male', 'Female'],
      subcolumnFormat: 'replicates',
      subcolumnCount: 2,
      exclusions: [],
      groups: [{ id: 'c', name: 'Control', subcolumns: [[3, 4], [5, null]] }],
    };
    const p = formatChangePreview(g, 'mean_sem_n');
    expect(p?.row).toBe('Male');
    const d = summaryTableFromReplicates(g, 'mean_sem_n', 'g2');
    expect(d.groups[0]!.subcolumns).toEqual([[4, 4], [1, null], [2, 1]]);
    expect(d.groups[0]!.subcolumnLabels).toEqual(['Mean', 'SEM', 'N']);
  });

  it('summary back to replicates says how the numbers would be read', () => {
    const t = { ...xy(), subcolumnFormat: 'mean_sd_n' as const };
    expect(formatChangePreview(t, 'replicates')).toMatchObject({ readAs: 'replicates 1, 2, 9', calculated: undefined });
  });
});
