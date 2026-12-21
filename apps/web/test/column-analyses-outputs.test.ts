import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  SIGCURVE_SCHEMA_VERSION,
  evaluateAnalysisNode,
  evaluateWorkspace,
  type AnalysisNode,
  type AssumptionsAnalysisResult,
  type ColumnTable,
  type OneSampleTestResult,
  type RocAnalysisResult,
  type SigCurveWorkspace,
} from '@sigcurve/stat-core';
import { applyOutlierOutputs, cleanedDataTransform, outlierOutputsMayChange } from '../src/store/outlierActions';
import { NormalityResults } from '../src/components/results/NormalityResults';
import { OneSampleResults } from '../src/components/results/OneSampleResults';
import { RocCutoffs } from '../src/components/results/RocCutoffs';

/* Identify Outliers' Output options as the store applies them, and the new results sheets. */

const D = [2.1, 2.3, 2.2, 2.4, 2.25, 2.35, 2.15, 2.3, 4.0, 6.5];

const table: ColumnTable = {
  id: 't1',
  name: 'Data 1',
  kind: 'column',
  exclusions: [],
  columns: [
    { id: 'a', name: 'A', values: [...D] },
    { id: 'b', name: 'B', values: [1, 2, 3, 2, 1, 2] },
  ],
};

function workspace(analyses: AnalysisNode[] = []): SigCurveWorkspace {
  return {
    schemaVersion: SIGCURVE_SCHEMA_VERSION,
    id: 'w',
    name: 'W',
    createdAt: 't',
    updatedAt: 't',
    tables: [table],
    transforms: [],
    analyses,
    plots: [],
    layouts: [],
    provenance: [],
  };
}

const node = (spec: AnalysisNode['spec'], id = 'an1'): AnalysisNode => ({ id, name: 'Outliers of Data 1', sourceId: 't1', spec, enabled: true });

describe('Identify Outliers: automatic exclusion and the cleaned-data table', () => {
  it('does nothing unless an Output option is on', () => {
    const a = node({ kind: 'outliers', method: 'rout', qPercent: 1 });
    expect(outlierOutputsMayChange(undefined, a)).toBe(false);
    const ws = workspace([a]);
    expect(applyOutlierOutputs(ws, undefined, a)).toBe(ws);
  });

  it('excludes the flagged values on the data table, tagged with the analysis, which keeps listing them', () => {
    const a = node({ kind: 'outliers', method: 'iterative_grubbs', alpha: 0.05, autoExclude: true });
    const ws = applyOutlierOutputs(workspace([a]), undefined, a, 'now');
    const ex = ws.tables[0]!.exclusions;
    expect(ex.map((e) => [e.cellRef.rowIndex, e.source, e.analysisId, e.active])).toEqual([
      [9, 'grubbs', 'an1', true],
      [8, 'grubbs', 'an1', true],
    ]);
    // The analysis still lists both; every other analysis leaves them out.
    const res = evaluateAnalysisNode(a, ws.tables[0]!);
    if (res.kind !== 'outliers') throw new Error('expected outliers');
    expect(res.perGroup[0]!.detected.filter((d) => d.flagged)).toHaveLength(2);
    const desc = evaluateAnalysisNode(node({ kind: 'descriptive' }, 'an2'), ws.tables[0]!);
    if (desc.kind !== 'descriptive') throw new Error('expected descriptive');
    expect(desc.groups[0]!.n).toBe(8);
    expect(desc.groups[0]!.excluded).toBe(2);
  });

  it('re-syncs when the settings change, keeps restored values restored, and unticking removes its exclusions', () => {
    const a = node({ kind: 'outliers', method: 'iterative_grubbs', alpha: 0.05, autoExclude: true });
    let ws = applyOutlierOutputs(workspace([a]), undefined, a, 'now');
    // The user restores the 6.5 (row 9)
    ws = {
      ...ws,
      tables: ws.tables.map((t) => ({ ...t, exclusions: t.exclusions.map((e) => (e.cellRef.rowIndex === 9 ? { ...e, active: false } : e)) })),
    };
    // Same settings (e.g. a rename): nothing changes
    const renamed = { ...a, name: 'Renamed' };
    expect(applyOutlierOutputs(ws, a, renamed)).toBe(ws);
    // Stricter alpha: plain re-detection; the restored value stays restored
    const strict = node({ kind: 'outliers', method: 'grubbs', alpha: 0.01, autoExclude: true });
    const ws2 = applyOutlierOutputs(ws, a, strict, 'later');
    const active = ws2.tables[0]!.exclusions.filter((e) => e.active).map((e) => e.cellRef.rowIndex);
    expect(active).toEqual([]);
    expect(ws2.tables[0]!.exclusions.filter((e) => !e.active).map((e) => e.cellRef.rowIndex)).toEqual([9]);
    // Unticking removes this analysis's active exclusions
    const ws3 = applyOutlierOutputs(applyOutlierOutputs(workspace([a]), undefined, a), a, { ...a, spec: { ...a.spec, autoExclude: false } as AnalysisNode['spec'] });
    expect(ws3.tables[0]!.exclusions.filter((e) => e.active)).toHaveLength(0);
  });

  it('creates one cleaned-data transform, kept in step with the analysis, that blanks the outliers', () => {
    const a = node({ kind: 'outliers', method: 'iterative_grubbs', alpha: 0.05, cleanedTable: true, autoExclude: true });
    const ws = applyOutlierOutputs(workspace([a]), undefined, a, 'now');
    const tr = cleanedDataTransform(ws, 'an1')!;
    expect(tr.name).toBe('Cleaned data of Outliers of Data 1');
    expect(tr.sourceId).toBe('t1');
    const ev = evaluateWorkspace(ws);
    const cleaned = ev.resolvedTables[tr.id] as ColumnTable;
    // Its own automatic exclusions do not hide the outliers from the cleaning step
    expect(cleaned.columns[0]!.values).toEqual([2.1, 2.3, 2.2, 2.4, 2.25, 2.35, 2.15, 2.3, null, null]);
    expect(cleaned.columns[1]!.values).toEqual([1, 2, 3, 2, 1, 2]);
    // Editing the analysis updates the step rather than adding a table
    const b = node({ kind: 'outliers', method: 'rout', qPercent: 5, cleanedTable: true });
    const ws2 = applyOutlierOutputs(ws, a, b);
    expect(ws2.transforms).toHaveLength(1);
    expect(ws2.transforms[0]!.steps[0]).toMatchObject({ kind: 'remove_outliers', method: 'rout', qPercent: 5, analysisId: 'an1' });
  });
});

const html = (el: ReturnType<typeof createElement>) => renderToStaticMarkup(el);

describe('Results sheets', () => {
  it('normality: normal and lognormal tests, KS "> 0.1000", likelihood, QQ plot', () => {
    const t: ColumnTable = { ...table, columns: [{ id: 'a', name: 'A', values: [3.1, 4.7, 2.2, 5.9, 4.0, 3.3, 6.8, 2.9, 4.4, 5.1, 3.7] }] };
    const res = evaluateAnalysisNode(
      node({
        kind: 'assumptions',
        tests: ['dagostino_pearson', 'kolmogorov_smirnov', 'lognormality'],
        distributions: ['normal', 'lognormal'],
        qqPlot: true,
      }),
      t,
    ) as AssumptionsAnalysisResult;
    const out = html(createElement(NormalityResults, { result: res, title: 'Normality of Data 1' }));
    expect(out).toContain('Test for normal distribution');
    expect(out).toContain('Test for lognormal distribution');
    expect(out).toContain('Kolmogorov-Smirnov test');
    expect(out).toContain('&gt; 0.1000');
    expect(out).toContain('Passed lognormality test (alpha=0.05)?');
    expect(out).toContain('Probability of Gaussian distribution');
    expect(out).toContain('<svg');
    expect(out).not.toMatch(/sc-badge|gradient/);
  });

  it('one sample ratio t test with the Output options', () => {
    const t: ColumnTable = { ...table, columns: [{ id: 'a', name: 'A', values: [1.2, 1.9, 0.8, 2.6, 1.5, 3.1, 1.1] }] };
    const spec = {
      kind: 'one_sample_test' as const,
      method: 'one_sample_ratio_t' as const,
      hypotheticalMean: 2,
      report: { significantDigits: 3, pValueStyle: 'apa' as const, reportEffectSizes: true, narrative: true, showMeans: true },
    };
    const res = evaluateAnalysisNode(node(spec), t) as OneSampleTestResult;
    const out = html(createElement(OneSampleResults, { result: res, spec, title: 'Ratio t of Data 1' }));
    expect(out).toContain('Actual geometric mean');
    expect(out).toContain('<td>1.58</td>'); // 3 significant digits
    expect(out).toContain('<td>.242</td>'); // APA P value
    expect(out).toContain('Ratio (actual / hypothetical geometric mean)');
    expect(out).toContain('0.789');
    expect(out).toContain('0.504 to 1.23');
    expect(out).toContain('Cohen&#x27;s d (of the logarithms)');
    expect(out).toContain('Geometric SD factor');
    expect(out).toMatch(/A: the geometric mean \(1.58, n = 7\) does not differ significantly from 2/);
  });

  it('one sample t test: discrepancy, SD and SEM as Prism', () => {
    const t: ColumnTable = { ...table, columns: [{ id: 'a', name: 'A', values: [1, 2, 3, 4, 5] }] };
    const spec = { kind: 'one_sample_test' as const, method: 'one_sample_t' as const, hypotheticalMean: 2 };
    const res = evaluateAnalysisNode(node(spec), t) as OneSampleTestResult;
    const out = html(createElement(OneSampleResults, { result: res, spec, title: 'One sample t' }));
    // mean 3, SD 1.581, SEM 0.7071, t = 1.414, df = 4, R² = 2/6
    expect(out).toContain('<td>1.581</td>');
    expect(out).toContain('<td>0.7071</td>');
    expect(out).toContain('t = 1.414, df = 4');
    expect(out).toContain('<td>0.3333</td>');
  });

  it('ROC cutoffs list sensitivity and specificity with the chosen CI method', () => {
    const t: ColumnTable = {
      ...table,
      columns: [
        { id: 'c', name: 'Control', values: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10] },
        { id: 'p', name: 'Patient', values: [4, 6, 8, 9, 11, 12, 13, 14, 15, 16] },
      ],
    };
    const res = evaluateAnalysisNode(node({ kind: 'roc', controlColumnId: 'c', caseColumnId: 'p', proportionCi: 'clopper_pearson' }), t) as RocAnalysisResult;
    const out = html(createElement(RocCutoffs, { result: res }));
    expect(out).toContain('95% CI (Clopper-Pearson)');
    expect(out).toContain('&gt; 10.5');
    expect(out).toContain('Likelihood ratio');
  });
});
