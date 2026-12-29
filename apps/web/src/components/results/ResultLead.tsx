import type { AnalysisResult, AnalysisSpec, ReportOptions } from '@sigcurve/stat-core';
import { makeFormat, pEquals, type ResultFormat } from './resultFormat';

/* The answer first: one to three plain sentences that open every results sheet, so the
 * reader knows what was found before reading the tables. Wording is deliberately plain;
 * every number here also appears in the tables below. */

const MAX_ITEMS = 4;

function listNames(names: string[]): string {
  if (names.length <= 1) return names[0] ?? '';
  if (names.length === 2) return `${names[0]} and ${names[1]}`;
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

function more(n: number): string {
  return n > MAX_ITEMS ? `, and ${n - MAX_ITEMS} more` : '';
}

function ci(fmt: ResultFormat, lo: number | null | undefined, hi: number | null | undefined, level = 95): string {
  if (lo === null || lo === undefined || hi === null || hi === undefined || !Number.isFinite(lo) || !Number.isFinite(hi)) return '';
  return `, ${level}% CI ${fmt.num(lo)} to ${fmt.num(hi)}`;
}

function alphaText(fmt: ResultFormat, alpha: number): string {
  return `α = ${fmt.num(alpha)}`;
}

const TWO_SAMPLE_TEST: Record<string, string> = {
  student_t: 'unpaired t test',
  welch_t: "Welch's t test",
  paired_t: 'paired t test',
  ratio_paired_t: 'ratio paired t test',
  mann_whitney: 'Mann-Whitney test',
  wilcoxon_signed_rank: 'Wilcoxon signed-rank test',
  kolmogorov_smirnov: 'Kolmogorov-Smirnov test',
};

export function leadSentences(result: AnalysisResult, spec?: AnalysisSpec): string[] {
  const report = (spec as { report?: ReportOptions } | undefined)?.report;
  const fmt = makeFormat(report);
  switch (result.kind) {
    case 'two_sample_test': {
      const r = result;
      const test = TWO_SAMPLE_TEST[r.method] ?? 'test';
      const stat =
        r.statisticName === 't' && r.df !== undefined
          ? `t(${fmt.num(r.df)}) = ${fmt.num(r.statistic)}`
          : `${r.statisticName} = ${fmt.num(r.statistic)}`;
      const diff = r.statisticName === 'D' ? '' : `${r.differenceLabel || 'Difference'} ${fmt.num(r.difference)}${ci(fmt, r.ciLower, r.ciUpper)}; `;
      const verdict = r.significant
        ? `${r.groupAName} and ${r.groupBName} differ significantly`
        : `No significant difference between ${r.groupAName} and ${r.groupBName}`;
      return [`${verdict} (${test}: ${diff}${stat}, ${pEquals(r.pValue, fmt)}; ${alphaText(fmt, r.alpha)}).`];
    }
    case 'one_sample_test': {
      const rows = result.results.slice(0, MAX_ITEMS).map((g) => {
        const what = result.method === 'wilcoxon_signed_rank' ? 'median' : result.method === 'one_sample_ratio_t' ? 'geometric mean' : 'mean';
        return `${g.groupName}: ${what} ${fmt.num(g.sampleEstimate)} ${g.significant ? 'differs significantly from' : 'does not differ significantly from'} ${fmt.num(g.hypotheticalMean)} (${pEquals(g.pValue, fmt)})`;
      });
      return [`${rows.join('; ')}${more(result.results.length)}.`];
    }
    case 'one_way_anova': {
      const o = result.omnibus;
      const k = result.groupSummaries.length;
      const ranks = result.method === 'kruskal_wallis' || result.method === 'friedman';
      const stat =
        (o.statisticName === 'F' || o.statisticName === 'W') && o.df2 !== undefined
          ? `${o.statisticName}(${fmt.num(o.df1)}, ${fmt.num(o.df2)}) = ${fmt.num(o.statistic)}`
          : `${o.statisticName} = ${fmt.num(o.statistic)}, df = ${fmt.num(o.df1)}`;
      const subject = ranks ? 'distributions' : 'means';
      const out = [
        o.significant
          ? `The ${subject} of the ${k} groups differ significantly (${stat}, ${pEquals(o.pValue, fmt)}).`
          : `No significant difference among the ${subject} of the ${k} groups (${stat}, ${pEquals(o.pValue, fmt)}).`,
      ];
      const ph = result.postHoc;
      if (ph && ph.comparisons.length > 0) {
        const sig = ph.comparisons.filter((c) => c.significant).length;
        out.push(`${sig} of ${ph.comparisons.length} pairwise comparisons ${sig === 1 ? 'is' : 'are'} significant at ${alphaText(fmt, ph.alpha)}.`);
      }
      return out;
    }
    case 'two_way_anova': {
      const effects = result.effects.filter((e) => e.source !== 'residual' && e.source !== 'subject' && e.pValue !== undefined);
      const sig = effects.filter((e) => e.significant);
      const ns = effects.filter((e) => !e.significant);
      const fmtEffect = (e: (typeof effects)[number]) => `${e.label} (${pEquals(e.pValue, fmt)})`;
      const out: string[] = [];
      if (sig.length > 0) out.push(`Significant: ${listNames(sig.map(fmtEffect))}.`);
      if (ns.length > 0) out.push(`Not significant: ${listNames(ns.map(fmtEffect))}.`);
      const inter = effects.find((e) => e.source === 'interaction');
      if (inter?.significant) out.push('The effect of one factor depends on the level of the other, so read the main effects with care.');
      return out;
    }
    case 'reml_mixed': {
      const fx = result.fixedEffects;
      const sig = fx.filter((e) => e.significant).map((e) => `${e.source} (${pEquals(e.pValue, fmt)})`);
      const ns = fx.filter((e) => !e.significant).map((e) => `${e.source} (${pEquals(e.pValue, fmt)})`);
      const out: string[] = [];
      if (sig.length) out.push(`Significant: ${listNames(sig)}.`);
      if (ns.length) out.push(`Not significant: ${listNames(ns)}.`);
      if (!result.converged) out.push('The model fit did not converge; treat these results with caution.');
      return out;
    }
    case 'multiple_t_tests': {
      const n = result.rows.length;
      const d = result.rows.filter((r) => r.significant).length;
      const fdr = result.correction.endsWith('fdr');
      const noun = fdr ? 'discoveries' : 'significant differences';
      const basis = fdr ? `false discovery rate Q = ${fmt.num(result.fdrQ * 100)}%` : result.correction === 'none' ? `${alphaText(fmt, result.alpha)}, uncorrected` : `${alphaText(fmt, result.alpha)}, corrected for ${n} comparisons`;
      return [`${d} of ${n} rows show ${noun} between ${result.groupAName} and ${result.groupBName} (${basis}).`];
    }
    case 'nested_model': {
      const f = result.fixedEffect;
      const stat = f.statisticName === 't' ? `t(${fmt.num(f.dfDen)}) = ${fmt.num(f.statistic)}` : `F(${fmt.num(f.dfNum)}, ${fmt.num(f.dfDen)}) = ${fmt.num(f.statistic)}`;
      const groups = result.groupSummaries.map((g) => g.groupName);
      const diff = f.difference !== undefined ? `difference ${fmt.num(f.difference)}${ci(fmt, f.ciLower, f.ciUpper)}; ` : '';
      const out = [
        f.significant
          ? `${listNames(groups)} differ significantly, accounting for the nesting (${diff}${stat}, ${pEquals(f.pValue, fmt)}).`
          : `No significant difference between ${listNames(groups)}, accounting for the nesting (${diff}${stat}, ${pEquals(f.pValue, fmt)}).`,
      ];
      if (Number.isFinite(result.icc)) out.push(`${fmt.num(result.icc * 100)}% of the variation is between subjects (intraclass correlation).`);
      return out;
    }
    case 'contingency': {
      const r = result;
      const test = r.exact ? "Fisher's exact test" : r.statistic !== undefined ? `chi-square = ${fmt.num(r.statistic)}${r.df !== undefined ? `, df = ${fmt.num(r.df)}` : ''}` : 'test';
      const out = [
        r.significant
          ? `The rows and columns are significantly associated (${test}, ${pEquals(r.pValue, fmt)}; n = ${r.totalN}).`
          : `No significant association between rows and columns (${test}, ${pEquals(r.pValue, fmt)}; n = ${r.totalN}).`,
      ];
      const es = r.effectSizes;
      if (es?.relativeRisk) out.push(`Relative risk ${fmt.num(es.relativeRisk.estimate)}${ci(fmt, es.relativeRisk.ciLower, es.relativeRisk.ciUpper)}.`);
      else if (es?.oddsRatio) out.push(`Odds ratio ${fmt.num(es.oddsRatio.estimate)}${ci(fmt, es.oddsRatio.ciLower, es.oddsRatio.ciUpper)}.`);
      return out;
    }
    case 'survival': {
      const out: string[] = [];
      const c = result.comparison;
      const testName = result.comparisonTest === 'log_rank' ? 'log-rank test' : result.comparisonTest === 'log_rank_trend' ? 'log-rank test for trend' : 'Gehan-Breslow-Wilcoxon test';
      if (c) {
        out.push(
          c.significant
            ? `Survival differs significantly between the groups (${testName}, ${pEquals(c.pValue, fmt)}).`
            : `No significant difference in survival between the groups (${testName}, ${pEquals(c.pValue, fmt)}).`,
        );
      }
      const medians = result.curves.slice(0, MAX_ITEMS).map((cv) => `${cv.armName} ${cv.medianSurvival === null ? 'not reached' : fmt.num(cv.medianSurvival)}`);
      if (medians.length) out.push(`Median survival: ${medians.join('; ')}${more(result.curves.length)}.`);
      return out;
    }
    case 'correlation': {
      const pairs = result.pairs;
      const name = result.method === 'pearson' ? 'Pearson r' : result.method === 'spearman' ? 'Spearman r' : "Kendall's tau";
      if (pairs.length === 1) {
        const p = pairs[0]!;
        const dir = p.r > 0 ? 'positive' : 'negative';
        return [
          p.significant
            ? `${p.varAName} and ${p.varBName} show a significant ${dir} correlation (${name} = ${fmt.num(p.r)}${ci(fmt, p.ciLower, p.ciUpper)}; ${pEquals(p.pValue, fmt)}; n = ${p.n}).`
            : `No significant correlation between ${p.varAName} and ${p.varBName} (${name} = ${fmt.num(p.r)}${ci(fmt, p.ciLower, p.ciUpper)}; ${pEquals(p.pValue, fmt)}; n = ${p.n}).`,
        ];
      }
      const sig = pairs.filter((p) => p.significant).length;
      return [`${sig} of ${pairs.length} pairs of variables are significantly correlated (${name}).`];
    }
    case 'roc': {
      const rows = result.curves.slice(0, MAX_ITEMS).map((c) => `${c.name}: area under the curve ${fmt.num(c.auc)}${ci(fmt, c.ciLower, c.ciUpper)} (${pEquals(c.pValue, fmt)} vs. 0.5)`);
      const out = [`${rows.join('; ')}${more(result.curves.length)}.`];
      if (result.comparison) {
        out.push(
          result.comparison.significant
            ? `The two curves differ significantly (${pEquals(result.comparison.pValue, fmt)}).`
            : `The two curves do not differ significantly (${pEquals(result.comparison.pValue, fmt)}).`,
        );
      }
      return out;
    }
    case 'pca': {
      const k = result.selectedComponents ?? result.eigenvalues.length;
      const cum = result.cumulativeVariance[Math.max(0, k - 1)];
      return [
        `${k} of ${result.eigenvalues.length} principal components selected${cum !== undefined ? `, together explaining ${fmt.num(cum * (cum <= 1 ? 100 : 1))}% of the variance` : ''} (${result.nSamples} samples, ${result.nVariables} variables).`,
      ];
    }
    case 'nonlinear_regression': {
      const fits = result.fits.slice(0, MAX_ITEMS).map((f) => {
        if (!f.converged) return `${f.seriesName}: the fit did not converge`;
        const shown = f.parameters.filter((p) => !p.derived && p.constraint !== 'fixed').slice(0, 2);
        const params = shown
          .map((p) =>
            p.ciStatus === 'shrunk_to_target'
              ? `${p.name} = ${fmt.num(p.value)} (set to its target by LASSO)`
              : `${p.name} = ${fmt.num(p.value)}${ci(fmt, p.ciLower, p.ciUpper)}`,
          )
          .join('; ');
        return `${f.seriesName}: ${params}${params ? '; ' : ''}R² = ${fmt.num(f.rSquared)}${f.ambiguous ? ' (ambiguous fit)' : ''}`;
      });
      return [`${result.equationName}. ${fits.join('. ')}${more(result.fits.length)}.`];
    }
    case 'assumptions': {
      const groups = result.perGroup;
      const passedAll = (g: (typeof groups)[number]) =>
        [g.shapiroWilk, g.dagostinoPearson, g.andersonDarling, g.kolmogorovSmirnov].every((t) => !t || t.passed);
      const pass = groups.filter(passedAll).map((g) => g.groupName);
      const fail = groups.filter((g) => !passedAll(g)).map((g) => g.groupName);
      const out: string[] = [];
      if (fail.length === 0) out.push(`All ${groups.length} data sets pass the normality tests (${alphaText(fmt, result.alpha)}).`);
      else out.push(`${pass.length} of ${groups.length} data sets pass the normality tests; ${listNames(fail.slice(0, MAX_ITEMS))}${more(fail.length)} ${fail.length === 1 ? 'does' : 'do'} not (${alphaText(fmt, result.alpha)}).`);
      return out;
    }
    case 'outliers': {
      const counts = result.perGroup.map((g) => ({ name: g.groupName, n: g.detected.filter((d) => d.flagged).length }));
      const total = counts.reduce((a, c) => a + c.n, 0);
      if (total === 0) return [`No outliers found in ${counts.length} data set${counts.length === 1 ? '' : 's'}.`];
      const where = counts.filter((c) => c.n > 0).map((c) => `${c.name} (${c.n})`);
      return [`${total} outlier${total === 1 ? '' : 's'} found: ${listNames(where.slice(0, MAX_ITEMS))}${more(where.length)}.`];
    }
    default:
      return [];
  }
}

export function ResultLead({ result, spec }: { result: AnalysisResult; spec?: AnalysisSpec }) {
  let sentences: string[] = [];
  try {
    sentences = leadSentences(result, spec);
  } catch {
    sentences = [];
  }
  if (sentences.length === 0) return null;
  return (
    <div className="sc-result-lead" data-testid="result-lead">
      {sentences.map((s, i) => (
        <p key={i}>{s}</p>
      ))}
    </div>
  );
}
