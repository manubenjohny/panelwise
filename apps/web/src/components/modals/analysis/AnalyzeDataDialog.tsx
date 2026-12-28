import { useCallback, useEffect, useMemo, useState } from 'react';
import { hiddenSeriesIds } from '@sigcurve/stat-core';
import { openNonlinearFitDialog } from '../../../store/fitModels';
import { graphInContext } from '../../../store/projectTree';
import { useStudio, type NewTransformStep } from '../../../store/workspaceStore';
import { Modal } from '../../UI';
import { ANALYSIS_CATALOG, availability, findEntry } from './catalog';
import { dataSetsOf } from './dataSets';
import { openAnalysisParams, recentEntryIds, rememberEntry } from './target';
import type { CatalogEntry } from './types';

/** First step of a new transform sheet for each Transform entry, applied to the chosen data sets. */
function firstStep(kind: string, columnIds: string[] | undefined): NewTransformStep | null {
  const cols = columnIds ? { columnIds } : {};
  switch (kind) {
    case 'log10':
      return { kind: 'log10', target: 'y', ...cols };
    case 'normalize_0_100':
      return { kind: 'normalize_0_100', zeroDef: 'smallest_in_series', hundredDef: 'largest_in_series', outputScale: 'percent', ...cols };
    case 'baseline_subtract':
      return { kind: 'baseline_subtract', mode: 'subtract', baselineSource: 'first_row', ...cols };
    case 'fold_change':
      return { kind: 'fold_change', controlSource: 'first_column', ...cols };
    case 'prune_rows':
      return { kind: 'prune_rows', mode: 'drop_missing' };
    default:
      return null;
  }
}

/**
 * Analyze Data: pick an analysis from the list on the left, grouped by the structure of the data
 * (the group that matches the table comes first), pick the table and data sets on the right, then
 * OK opens that analysis's parameters.
 */
export function AnalyzeDataDialog({ close }: { close: () => void }) {
  const s = useStudio();
  const sources = useMemo(
    () => [
      ...s.workspace.tables.map((t) => ({ id: t.id, label: t.name })),
      ...s.workspace.transforms.map((t) => ({ id: t.id, label: `${t.name} (transform)` })),
      ...(s.workspace.traceMeasurements ?? []).map((m) => ({ id: m.id, label: `${m.name} (from recordings)` })),
    ],
    [s.workspace.tables, s.workspace.transforms, s.workspace.traceMeasurements],
  );
  // The graph being worked on: Analyze starts from its data and from the groups it shows.
  const graph = useMemo(
    () =>
      graphInContext(s.workspace, {
        section: s.section,
        activeId: s.activeId,
        panelContext: s.panelContext,
        selectedPanelId: s.selectedElement?.kind === 'panel' ? s.selectedElement.id : undefined,
      }),
    [s.workspace, s.section, s.activeId, s.panelContext, s.selectedElement],
  );
  const [sourceId, setSourceId] = useState(
    () =>
      (s.section === 'traces' && s.workspace.traceMeasurements?.some((m) => m.id === s.activeId) ? s.activeId : undefined) ??
      s.activeTransform?.id ??
      s.activeTable?.id ??
      (graph && sources.some((src) => src.id === graph.sourceId) ? graph.sourceId : undefined) ??
      s.workspace.tables[0]?.id ??
      '',
  );
  const table = s.resolvedTables[sourceId] ?? s.workspace.tables.find((t) => t.id === sourceId);
  const kind = table?.kind;
  const dataSets = useMemo(() => dataSetsOf(table), [table]);
  // A graph that shows only some groups of this table: those are ticked, the hidden ones are not.
  const shownOnGraph = useMemo(() => {
    if (!graph || graph.sourceId !== sourceId) return null;
    const hidden = hiddenSeriesIds(graph, dataSets);
    return hidden.size > 0 ? new Set(dataSets.filter((d) => !hidden.has(d.id)).map((d) => d.id)) : null;
  }, [graph, sourceId, dataSets]);
  const startTicks = () => shownOnGraph ?? new Set(dataSets.map((d) => d.id));
  const [checked, setChecked] = useState<Set<string>>(startTicks);
  useEffect(() => {
    setChecked(startTicks());
  }, [sourceId]); // eslint-disable-line react-hooks/exhaustive-deps -- reset only when the table changes
  const ticksFromGraph = Boolean(shownOnGraph && shownOnGraph.size === checked.size && [...checked].every((id) => shownOnGraph.has(id)));

  const recent = useMemo(() => recentEntryIds().map(findEntry).filter((e): e is CatalogEntry => Boolean(e)), []);
  const firstFit = (k: typeof kind) =>
    ANALYSIS_CATALOG.find((c) => k && c.tableKinds.includes(k))?.entries.find((e) => availability(e, k).ok)?.id;
  const [selected, setSelected] = useState<string>(() => {
    const r = recent.find((e) => availability(e, kind).ok);
    return r?.id ?? firstFit(kind) ?? 'descriptive';
  });
  const [search, setSearch] = useState('');
  const [open, setOpen] = useState<Set<string>>(() => {
    // Expand every group that suits this table (an XY table gets regression and two-factor analyses).
    const own = ANALYSIS_CATALOG.filter((c) => kind && c.tableKinds.includes(kind)).map((c) => c.id);
    return new Set(['recent', ...own]);
  });

  // The groups that suit this table come first, in catalog order; the rest follow.
  const orderedCatalog = useMemo(() => {
    const own = ANALYSIS_CATALOG.filter((c) => kind && c.tableKinds.includes(kind));
    return [...own, ...ANALYSIS_CATALOG.filter((c) => !own.includes(c))];
  }, [kind]);

  const entry = findEntry(selected);
  const avail = entry ? availability(entry, kind) : { ok: false, reason: 'Choose an analysis.' };
  const chosenIds = dataSets.filter((d) => checked.has(d.id)).map((d) => d.id);
  const needsDataSets = entry?.action.type !== 'curve-fit' && entry?.action.type !== 'transform';
  const problem = !avail.ok
    ? avail.reason
    : dataSets.length > 0 && chosenIds.length === 0 && needsDataSets
      ? 'Tick at least one data set to analyze.'
      : null;

  const q = search.trim().toLowerCase();
  const matches = (e: CatalogEntry) => !q || `${e.label} ${e.tags ?? ''} ${e.keywords ?? ''} ${e.help}`.toLowerCase().includes(q);

  const go = useCallback(
    (e: CatalogEntry | undefined) => {
      if (!e || !sourceId) return;
      const a = availability(e, kind);
      if (!a.ok) return;
      const all = chosenIds.length === dataSets.length;
      rememberEntry(e.id);
      close();
      const act = e.action;
      if (act.type === 'params') {
        openAnalysisParams(s, { formId: act.formId, sourceId, chosenIds, preset: act.preset, entryId: e.id });
      } else if (act.type === 'curve-fit') {
        if (act.equationId) {
          const node = s.addAnalysis(sourceId, `${e.label} of ${table?.name ?? 'data'}`, {
            kind: 'nonlinear_regression',
            equationId: act.equationId as never,
            ...(all ? {} : { seriesIds: chosenIds }),
          });
          openNonlinearFitDialog(s, { analysisId: node.id });
        } else {
          openNonlinearFitDialog(s, { sourceId });
        }
      } else if (act.type === 'transform') {
        const step = firstStep(act.transformKind, all ? undefined : chosenIds);
        if (step) s.addTransform(sourceId, step, `${e.label} of ${table?.name ?? 'data'}`);
      }
    },
    [sourceId, kind, chosenIds, dataSets.length, close, s, table?.name],
  );

  const renderEntry = (e: CatalogEntry, keyPrefix = '') => {
    const a = availability(e, kind);
    return (
      <button
        key={`${keyPrefix}${e.id}`}
        type="button"
        role="treeitem"
        aria-selected={selected === e.id}
        className={`sc-ad-item ${selected === e.id ? 'active' : ''} ${a.ok ? '' : 'unavailable'}`}
        title={a.ok ? e.help : a.reason}
        data-testid={`ad-entry-${e.id}`}
        onClick={() => setSelected(e.id)}
        onDoubleClick={() => go(e)}
      >
        <span className="sc-ad-label">{e.label}</span>
        {e.tags && <span className="sc-ad-tags">{e.tags}</span>}
      </button>
    );
  };

  const toggle = (id: string) =>
    setOpen((cur) => {
      const next = new Set(cur);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  return (
    <Modal
      id="analyze-dialog"
      title="Analyze Data"
      wide
      close={close}
      footer={
        <>
          {problem && <span className="sc-ap-problem" data-testid="ad-problem">{problem}</span>}
          <span style={{ flex: 1 }} />
          <button type="button" className="sc-btn" onClick={close}>
            Cancel
          </button>
          <button
            type="button"
            className="sc-btn sc-btn-primary"
            disabled={Boolean(problem) || !sourceId}
            onClick={() => go(entry)}
            data-testid="analyze-run-btn"
          >
            OK
          </button>
        </>
      }
    >
      <div className="sc-ad-grid">
        <section className="sc-ad-left" aria-label="Which analysis?">
          <div className="sc-ad-heading">Which analysis?</div>
          <input
            className="sc-input"
            placeholder="Search analyses"
            value={search}
            data-testid="ad-search"
            onChange={(e) => setSearch(e.target.value)}
          />
          <div className="sc-ad-tree" role="tree" data-testid="analyze-recommended">
            {recent.length > 0 && !q && (
              <div className="sc-ad-cat">
                <button type="button" className="sc-ad-cathead" onClick={() => toggle('recent')} aria-expanded={open.has('recent')}>
                  <span className="sc-ad-twisty">{open.has('recent') ? '▾' : '▸'}</span> Recently used
                </button>
                {open.has('recent') && recent.map((e) => renderEntry(e, 'recent-'))}
              </div>
            )}
            {orderedCatalog.map((c) => {
              const items = c.entries.filter(matches);
              if (items.length === 0) return null;
              const isOpen = Boolean(q) || open.has(c.id);
              return (
                <div key={c.id} className="sc-ad-cat">
                  <button
                    type="button"
                    className={`sc-ad-cathead ${kind && c.tableKinds.includes(kind) ? 'own' : ''}`}
                    onClick={() => toggle(c.id)}
                    aria-expanded={isOpen}
                    data-testid={`ad-cat-${c.id}`}
                  >
                    <span className="sc-ad-twisty">{isOpen ? '▾' : '▸'}</span> {c.label}
                    {c.note && <span className="sc-ad-note">{c.note}</span>}
                  </button>
                  {isOpen && items.map((e) => renderEntry(e))}
                </div>
              );
            })}
          </div>
        </section>

        <section className="sc-ad-right" aria-label="Analyze which data sets?">
          <div className="sc-ad-heading">Analyze which data sets?</div>
          <label className="sc-ap-field">
            <span>Table:</span>
            <select
              className="sc-select"
              value={sourceId}
              data-testid="ad-table"
              onChange={(e) => setSourceId(e.target.value)}
            >
              {sources.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.label}
                </option>
              ))}
            </select>
          </label>
          <div className="sc-ad-sets" data-testid="ad-sets">
            {dataSets.length === 0 && <span className="sc-ap-hint">This table has no data sets yet.</span>}
            {dataSets.map((d) => (
              <label key={d.id} className="sc-ad-set">
                <input
                  type="checkbox"
                  checked={checked.has(d.id)}
                  onChange={(ev) =>
                    setChecked((cur) => {
                      const next = new Set(cur);
                      if (ev.target.checked) next.add(d.id);
                      else next.delete(d.id);
                      return next;
                    })
                  }
                />
                <span>
                  {d.letter}:{d.name}
                </span>
              </label>
            ))}
          </div>
          <div className="sc-row" style={{ gap: 6 }}>
            <button type="button" className="sc-btn sc-btn-sm" onClick={() => setChecked(new Set(dataSets.map((d) => d.id)))}>
              Select All
            </button>
            <button type="button" className="sc-btn sc-btn-sm" onClick={() => setChecked(new Set())}>
              Deselect All
            </button>
          </div>
          {ticksFromGraph && graph && (
            <span className="sc-ap-hint" data-testid="ad-from-graph">
              Ticked: the {checked.size} shown on graph “{graph.name}”. Its hidden data sets are left out.
            </span>
          )}
          {entry && (
            <div className={`sc-ad-about ${avail.ok ? '' : 'unavailable'}`} data-testid="ad-about">
              <strong>{entry.label}</strong>
              {entry.tags && <p className="sc-ad-about-tags">{entry.tags}</p>}
              <p>{entry.help}</p>
              {!avail.ok && <p className="sc-ad-why">{avail.reason}</p>}
              {avail.ok && entry.action.type === 'params' && <p className="sc-ad-next">OK opens its parameters.</p>}
              {avail.ok && entry.action.type === 'curve-fit' && <p className="sc-ad-next">OK opens the curve-fit dialog, where you choose or write the model.</p>}
              {avail.ok && entry.action.type === 'transform' && <p className="sc-ad-next">OK creates a linked results sheet you can adjust.</p>}
            </div>
          )}
        </section>
      </div>
    </Modal>
  );
}
