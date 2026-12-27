import { useCallback, useEffect, useMemo, useState } from 'react';
import { plainTextDeep, type AnalysisSpec } from '@sigcurve/stat-core';
import { useStudio } from '../../../store/workspaceStore';
import { Modal } from '../../UI';
import { findEntry } from './catalog';
import { chosenIdsOf, dataSetsOf } from './dataSets';
import { PARAMS_FORMS, formIdForSpec } from './params/registry';
import { clearParamsTarget, peekParamsTarget } from './target';
import type { ParamsContext, ParamsFormDef, ParamsTab } from './types';

/**
 * "Parameters: <analysis>" — Prism's tabbed dialog for one analysis, shown after Analyze Data and
 * again whenever the user changes an analysis's parameters. Each analysis supplies its own tabs
 * (params/*.tsx); this shell adds the summary of what will run, Learn, Cancel and OK.
 */
function titleOf(form: ParamsFormDef<any>, draft: AnalysisSpec, ctx: ParamsContext): string {
  return typeof form.title === 'function' ? form.title(draft, ctx) : form.title;
}

export function AnalysisParamsDialog({ close }: { close: () => void }) {
  const s = useStudio();
  const [target] = useState(peekParamsTarget);
  const existing = target.analysisId ? s.workspace.analyses.find((a) => a.id === target.analysisId) : undefined;
  const sourceId = existing?.sourceId ?? target.sourceId ?? '';
  const table = s.resolvedTables[sourceId] ?? s.workspace.tables.find((t) => t.id === sourceId);
  const formId = target.formId ?? (existing ? formIdForSpec(existing.spec) : null);
  const form = formId ? PARAMS_FORMS[formId] : undefined;

  const ctx: ParamsContext | null = useMemo(() => {
    if (!table) return null;
    const dataSets = plainTextDeep(dataSetsOf(table));
    const ids = existing ? chosenIdsOf(existing.spec, dataSets) : (target.chosenIds ?? dataSets.map((d) => d.id));
    const keep = new Set(ids);
    const sourceIsDataTable = s.workspace.tables.some((t) => t.id === sourceId);
    return { table, dataSets, chosen: dataSets.filter((d) => keep.has(d.id)), sourceIsDataTable };
  }, [table, existing, target.chosenIds, s.workspace.tables, sourceId]);

  const [draft, setDraft] = useState<AnalysisSpec | null>(() => {
    if (!form || !ctx) return null;
    if (existing) return form.fromSpec ? form.fromSpec(existing.spec, ctx) : existing.spec;
    return { ...form.defaults(ctx), ...(target.preset ?? {}) } as AnalysisSpec;
  });

  const tabs: ParamsTab[] = useMemo(() => {
    if (!form || !draft || !ctx) return [];
    return typeof form.tabs === 'function' ? form.tabs(draft, ctx) : form.tabs;
  }, [form, draft, ctx]);
  const [tab, setTab] = useState<string>(() => tabs[0]?.id ?? '');
  useEffect(() => {
    if (tabs.length > 0 && !tabs.some((t) => t.id === tab)) setTab(tabs[0]!.id);
  }, [tabs, tab]);
  const [learn, setLearn] = useState(false);

  const finish = useCallback(() => {
    clearParamsTarget();
    close();
  }, [close]);

  const set = useCallback((update: Partial<AnalysisSpec> | ((sp: AnalysisSpec) => AnalysisSpec)) => {
    setDraft((cur) => {
      if (!cur) return cur;
      return typeof update === 'function' ? update(cur) : ({ ...cur, ...update } as AnalysisSpec);
    });
  }, []);

  const problem = form && draft && ctx ? (form.validate?.(draft, ctx) ?? null) : 'Nothing to analyze.';
  const summary = form && draft && ctx ? form.summary(draft, ctx) : [];

  const ok = useCallback(() => {
    if (!form || !draft || !ctx || problem) return;
    const spec = form.finalize ? form.finalize(draft, ctx) : draft;
    if (existing) {
      s.updateAnalysis(existing.id, (a) => ({ ...a, spec }), `Changed parameters of "${existing.name}"`);
    } else {
      s.addAnalysis(sourceId, form.name(draft, ctx), spec);
    }
    finish();
  }, [form, draft, ctx, problem, existing, s, sourceId, finish]);

  if (!form || !draft || !ctx) {
    return (
      <Modal id="analysis-params-dialog" title="Parameters" close={finish}>
        <p className="sc-ap-text">
          {!table ? 'The data table for this analysis no longer exists.' : 'This analysis has no parameters dialog.'}
        </p>
      </Modal>
    );
  }

  const entry = target.entryId ? findEntry(target.entryId) : undefined;
  const Body = form.Body;

  return (
    <Modal
      id="analysis-params-dialog"
      title={`Parameters: ${titleOf(form, draft, ctx)}`}
      subtitle={`${table?.name ?? ''} · ${ctx.chosen.length === ctx.dataSets.length ? 'all data sets' : ctx.chosen.map((d) => d.name).join(', ')}`}
      close={finish}
      footer={
        <>
          <button type="button" className="sc-btn" onClick={() => setLearn((v) => !v)} data-testid="ap-learn" aria-pressed={learn}>
            Learn
          </button>
          <span style={{ flex: 1 }} />
          {problem && (
            <span className="sc-ap-problem" role="status" data-testid="ap-problem">
              {problem}
            </span>
          )}
          <button type="button" className="sc-btn" onClick={finish}>
            Cancel
          </button>
          <button
            type="button"
            className="sc-btn sc-btn-primary"
            disabled={Boolean(problem)}
            onClick={ok}
            data-testid="ap-ok"
          >
            OK
          </button>
        </>
      }
    >
      <div className="sc-ap-tabs" role="tablist" aria-label="Parameter tabs">
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={tab === t.id}
            className={`sc-ap-tabbtn ${tab === t.id ? 'active' : ''}`}
            data-testid={`ap-tab-${t.id}`}
            onClick={() => setTab(t.id)}
          >
            {t.label}
          </button>
        ))}
      </div>
      <div className="sc-ap-body">
        {learn && (
          <div className="sc-ap-learn" data-testid="ap-learn-panel">
            <strong>{entry?.label ?? titleOf(form, draft, ctx)}</strong>
            <p>{entry?.help ?? 'Choose the options on each tab; the box below lists exactly what Panelwise will compute.'}</p>
            <p>
              Every result sheet also lists the method, its reference and how it compares with R and Python (Methods
              and Verify Math in the Analysis menu).
            </p>
          </div>
        )}
        <Body tab={tab} spec={draft} set={set} ctx={ctx} />
      </div>
      <div className="sc-ap-summary" data-testid="ap-summary">
        <span>Summary of the analysis</span>
        <ul>
          {summary.map((line, i) => (
            <li key={i}>{line}</li>
          ))}
        </ul>
      </div>
    </Modal>
  );
}
