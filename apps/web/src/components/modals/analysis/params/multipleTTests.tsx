import type { MultipleTTestsSpec } from '@sigcurve/stat-core';
import type { ParamsContext, ParamsFormDef, ParamsFormProps } from '../types';
import { ReportOptionsSection } from '../sharedTabs';
import { DataArrangement, Field, Group, Note, Question, Radio, Select } from '../widgets';
import { grouped } from './twoWayAnova';

/* Parameters: Multiple t tests (and nonparametric tests) — one comparison per row of a Grouped or
 * XY table, as in Prism. */

type Draft = MultipleTTestsSpec;
type Correction = NonNullable<Draft['correction']>;

const FDR: Correction[] = ['bky_fdr', 'bh_fdr', 'by_fdr'];
const FWER: Correction[] = ['holm_sidak', 'sidak', 'bonferroni'];
const CORRECTION_LABEL: Record<Correction, string> = {
  bky_fdr: 'Two-stage step-up method of Benjamini, Krieger and Yekutieli (recommended)',
  bh_fdr: 'Original FDR method of Benjamini and Hochberg',
  by_fdr: 'Two-stage method of Benjamini and Yekutieli (any dependence)',
  holm_sidak: 'Holm–Šídák method (recommended)',
  sidak: 'Šídák–Bonferroni method',
  bonferroni: 'Bonferroni–Dunn method',
  none: 'No correction',
};

/** The two data sets compared, in order (A, B). */
function pair(spec: Draft, ctx: ParamsContext) {
  const ids = spec.columnIds && spec.columnIds.length > 0 ? spec.columnIds : ctx.chosen.map((d) => d.id);
  const pick = ids.map((id) => ctx.dataSets.find((d) => d.id === id)).filter((d): d is NonNullable<typeof d> => Boolean(d));
  return { a: pick[0], b: pick[1], count: pick.length };
}

function testName(d: Draft): string {
  if (d.nonparametric) return d.paired ? 'Wilcoxon matched-pairs signed rank test' : 'Mann–Whitney test';
  if (d.paired) return 'Paired t test';
  return d.welch && !d.pooledSd ? "Welch's unpaired t test" : 'Unpaired t test';
}

function Body({ tab, spec, set, ctx }: ParamsFormProps<Draft>) {
  const t = grouped(ctx);
  const summary = t ? t.subcolumnFormat !== 'replicates' : false;
  const p = pair(spec, ctx);
  const approach = spec.correction === 'none' ? 'none' : FDR.includes(spec.correction ?? 'bky_fdr') ? 'fdr' : 'fwer';

  if (tab === 'design') {
    return (
      <div className="sc-ap-tab">
        <Question>Data arrangement</Question>
        <DataArrangement kind={ctx.table.kind === 'xy' ? 'xy' : 'grouped'} subcolumns={t?.subcolumnCount ?? 2} dataSetNames={ctx.chosen.map((d) => d.name)} highlight="row" />
        <p className="sc-ap-text muted">
          One test per {ctx.table.kind === 'xy' ? 'X value' : 'row'}, comparing {p.a?.name ?? 'data set A'} with {p.b?.name ?? 'data set B'}.
        </p>
        <Question>Experimental design</Question>
        <Group>
          <Radio name="mt-design" value="unpaired" current={spec.paired ? 'paired' : 'unpaired'} onChange={() => set({ paired: false })} label="Unpaired" testId="mt-unpaired" />
          <Radio
            name="mt-design"
            value="paired"
            current={spec.paired ? 'paired' : 'unpaired'}
            onChange={() => set({ paired: true, welch: false })}
            disabled={summary}
            label="Paired"
            hint={summary ? 'Pairing needs each replicate value, not means with SD/SEM.' : 'Replicate 1 of one data set is matched with replicate 1 of the other in the same row, and so on.'}
            testId="mt-paired"
          />
        </Group>
        <Question>Distribution of the values</Question>
        <Group>
          <Radio name="mt-gauss" value="yes" current={spec.nonparametric ? 'no' : 'yes'} onChange={() => set({ nonparametric: false })} label="Normal (Gaussian): parametric test" />
          <Radio
            name="mt-gauss"
            value="no"
            current={spec.nonparametric ? 'no' : 'yes'}
            onChange={() => set({ nonparametric: true, pooledSd: false, welch: false })}
            disabled={summary}
            label="No assumption: rank-based test"
            hint={summary ? 'Rank tests need each replicate value.' : undefined}
            testId="mt-nonparam"
          />
        </Group>
        {!spec.nonparametric && (
          <>
            <Question>Assume consistent SD?</Question>
            <Group>
              <Radio
                name="mt-sd"
                value="individual"
                current={spec.pooledSd ? 'pooled' : 'individual'}
                onChange={() => set({ pooledSd: false })}
                label="Analyze each row individually (individual variance for each row)."
                testId="mt-individual"
              />
              <Radio
                name="mt-sd"
                value="pooled"
                current={spec.pooledSd ? 'pooled' : 'individual'}
                onChange={() => set({ pooledSd: true, welch: false })}
                label="Assume all rows are sampled from populations with the same scatter (SD)."
                hint="Pools one SD from every row: more degrees of freedom and power, if the assumption holds."
                testId="mt-pooled"
              />
            </Group>
            {!spec.paired && !spec.pooledSd && (
              <>
                <Question>Assume both populations have the same SD?</Question>
                <Group>
                  <Radio name="mt-welch" value="same" current={spec.welch ? 'welch' : 'same'} onChange={() => set({ welch: false })} label="Yes. Unpaired t test." />
                  <Radio name="mt-welch" value="welch" current={spec.welch ? 'welch' : 'same'} onChange={() => set({ welch: true })} label="No. Welch's unpaired t test (do not assume equal SDs)." testId="mt-welch" />
                </Group>
              </>
            )}
          </>
        )}
      </div>
    );
  }

  return (
    <div className="sc-ap-tab">
      <Question>Multiple comparisons</Question>
      <Group>
        <Radio
          name="mt-corr"
          value="fdr"
          current={approach}
          onChange={() => set({ correction: 'bky_fdr' })}
          label="Correct for multiple comparisons by controlling the False Discovery Rate."
          testId="mt-fdr"
        >
          <Field label="Method:" disabled={approach !== 'fdr'}>
            <Select
              value={approach === 'fdr' ? spec.correction : 'bky_fdr'}
              disabled={approach !== 'fdr'}
              onChange={(v) => set({ correction: v })}
              options={FDR.map((c) => ({ value: c, label: CORRECTION_LABEL[c] }))}
              width={400}
            />
          </Field>
          <Field label="Desired FDR (Q):" disabled={approach !== 'fdr'}>
            <Select
              value={String(spec.fdrQ ?? 0.01)}
              disabled={approach !== 'fdr'}
              onChange={(v) => set({ fdrQ: Number(v) })}
              options={['0.01', '0.05', '0.1'].map((v) => ({ value: v, label: `${Number(v) * 100}%` }))}
              width={100}
            />
          </Field>
        </Radio>
        <Radio
          name="mt-corr"
          value="fwer"
          current={approach}
          onChange={() => set({ correction: 'holm_sidak' })}
          label="Correct for multiple comparisons using statistical hypothesis testing."
          testId="mt-fwer"
        >
          <Field label="Method:" disabled={approach !== 'fwer'}>
            <Select
              value={approach === 'fwer' ? spec.correction : 'holm_sidak'}
              disabled={approach !== 'fwer'}
              onChange={(v) => set({ correction: v })}
              options={FWER.map((c) => ({ value: c, label: CORRECTION_LABEL[c] }))}
              width={300}
            />
          </Field>
        </Radio>
        <Radio
          name="mt-corr"
          value="none"
          current={approach}
          onChange={() => set({ correction: 'none' })}
          label="Don't correct for multiple comparisons. Each P value stands alone."
          testId="mt-none"
        />
      </Group>
      {approach !== 'fdr' && (
        <Field label="Significance level (alpha):">
          <Select
            value={String(spec.alpha ?? 0.05)}
            onChange={(v) => set({ alpha: Number(v) })}
            options={['0.05', '0.01', '0.1'].map((v) => ({ value: v, label: v }))}
            width={90}
          />
        </Field>
      )}
      <Field label="Report differences as:">
        <Select
          value="ab"
          onChange={(v) => v === 'ba' && p.a && p.b && set({ columnIds: [p.b.id, p.a.id] })}
          options={[
            { value: 'ab', label: `${p.a?.name ?? 'A'} − ${p.b?.name ?? 'B'}` },
            { value: 'ba', label: `${p.b?.name ?? 'B'} − ${p.a?.name ?? 'A'}` },
          ]}
          width={240}
          testId="mt-direction"
        />
      </Field>
      <ReportOptionsSection report={spec.report} setReport={(r) => set({ report: r })} effectSizes={false} goodnessOfFit={false} />
      {summary && <Note>This table holds means with SD/SEM and N, so each row is tested from those summaries.</Note>}
    </div>
  );
}

export const multipleTTestsForm: ParamsFormDef<Draft> = {
  title: 'Two groups at each level',
  tabs: [
    { id: 'design', label: 'Design' },
    { id: 'options', label: 'Options' },
  ],
  defaults: (ctx) => ({
    kind: 'multiple_t_tests',
    correction: 'bky_fdr',
    fdrQ: 0.01,
    alpha: 0.05,
    columnIds: ctx.chosen.slice(0, 2).map((d) => d.id),
  }),
  fromSpec: (spec, ctx) => (spec.kind === 'multiple_t_tests' ? { ...spec } : multipleTTestsForm.defaults(ctx)),
  Body,
  summary: (d, ctx) => {
    const p = pair(d, ctx);
    const lines = [
      `${testName(d)} at each ${ctx.table.kind === 'xy' ? 'X value' : 'row'}: ${p.a?.name ?? 'A'} vs. ${p.b?.name ?? 'B'}`,
    ];
    if (!d.nonparametric) lines.push(d.pooledSd ? 'One SD pooled over all rows' : 'Each row analyzed individually');
    const c = d.correction ?? 'bky_fdr';
    lines.push(
      c === 'none'
        ? 'No correction for multiple comparisons'
        : FDR.includes(c)
          ? `${CORRECTION_LABEL[c].replace(' (recommended)', '')}, Q = ${(d.fdrQ ?? 0.01) * 100}%`
          : `${CORRECTION_LABEL[c].replace(' (recommended)', '')}, alpha = ${d.alpha ?? 0.05}`,
    );
    return lines;
  },
  validate: (d, ctx) => {
    if (!grouped(ctx)) return 'Multiple t tests need a Grouped or XY data table.';
    if (ctx.chosen.length !== 2) return `Multiple t tests compare exactly two data sets; ${ctx.chosen.length} are chosen. Go back and tick two.`;
    if (pair(d, ctx).count < 2) return 'Choose two data sets to compare.';
    return null;
  },
  name: (_d, ctx) => `Multiple t tests of ${ctx.table.name}`,
  finalize: (d, ctx) => {
    const p = pair(d, ctx);
    return { ...d, columnIds: p.a && p.b ? [p.a.id, p.b.id] : undefined };
  },
};
