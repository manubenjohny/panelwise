/**
 * "Presentation-only" edits and data shared without copying.
 *
 * 1. Engine: what the store now skips is safe to skip. Moving a figure panel schedules no
 *    calculation; a graph-only change schedules a calculation with an EMPTY dirty list. For every
 *    example project, each kind of graph/figure edit is checked against a from-scratch calculation.
 * 2. Store: the real `StudioProvider` (mounted with react-dom/client on a stand-in container, as no
 *    DOM library is installed) is driven through its own actions, with the real evaluation queue
 *    and the real compute client. Only `computeClient.evaluate` is wrapped, to record its calls and
 *    to hold or fail a reply on demand. No timers, no sleeps.
 * 3. Compute client: the worker path (a stand-in `Worker` that runs the real worker module and
 *    copies every message as a browser does) returns the same tables as before the change.
 * 4. Nothing that reads tables and results writes into them: all inputs are deep-frozen.
 */
import { act, createElement, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  auditStudyIntegrity,
  buildLayoutScene,
  createDefaultLayoutSpec,
  createDefaultPlotSpec,
  createEmptyWorkspace,
  createTraceMeasurementNode,
  createTraceSet,
  evaluateWorkspace,
  generateWorkspaceMethodsSection,
  renderWorkspaceGraph,
  type AnalysisNode,
  type ColumnTable,
  type ComputedWorkspaceSnapshot,
  type DataTable,
  type LayoutSpec,
  type PlotSpec,
  type SigCurveWorkspace,
  type WorkspaceEvaluationResult,
  type XYTable,
} from '@sigcurve/stat-core';
import { buildFigureSourceData, exportReproducibleCodeBundle, serializeWorkspace, writePzfx } from '@sigcurve/stat-data';
import { EvaluationQueue } from '../src/store/evaluationQueue';
import { exportReady } from '../src/store/exportReady';
import { STUDIO_FIXTURES } from '../src/store/fixtures';
import {
  applyGuardrailFixToWorkspace,
  cloneFamilyTemplateInWorkspace,
  StudioProvider,
  useStudio,
  type StudioContextValue,
} from '../src/store/workspaceStore';
import { computeClient, SigCurveComputeClient, type EvaluateJobResult } from '../src/workers/computeClient';

const NOW = '2026-01-01T00:00:00.000Z';

// ---------------------------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------------------------

function deepFreeze<T>(value: T, seen = new WeakSet<object>()): T {
  if (value === null || typeof value !== 'object') return value;
  const obj = value as unknown as object;
  if (seen.has(obj)) return value;
  seen.add(obj);
  if (ArrayBuffer.isView(obj) || obj instanceof ArrayBuffer) return value;
  for (const key of Object.keys(obj)) deepFreeze((obj as Record<string, unknown>)[key], seen);
  Object.freeze(obj);
  return value;
}

const FROZEN_WRITE = /read[- ]only|not extensible|Cannot (assign|add|delete|define)|frozen/i;

/** Everything of a snapshot except when it was made. */
const content = (s: ComputedWorkspaceSnapshot) => ({
  results: s.results,
  derivedTables: s.derivedTables,
  diagnostics: s.diagnostics,
  methodsParagraphs: s.methodsParagraphs,
});

const fresh = (ws: SigCurveWorkspace): WorkspaceEvaluationResult => evaluateWorkspace(ws, { now: NOW, generateMethods: true });

/** One turn of the event loop, so the test runner can exchange its own messages between long calculations. */
const breathe = () => new Promise<void>((resolve) => setImmediate(resolve));

function expectSameAsFresh(got: { snapshot: ComputedWorkspaceSnapshot; resolvedTables: Record<string, DataTable>; errors?: Readonly<Record<string, string>> }, ws: SigCurveWorkspace, label: string) {
  const want = fresh(ws);
  expect(Object.keys(got.snapshot.results).sort(), `${label}: result ids`).toEqual(Object.keys(want.snapshot.results).sort());
  for (const id of Object.keys(want.snapshot.results)) expect(got.snapshot.results[id], `${label}: result ${id}`).toEqual(want.snapshot.results[id]);
  expect(got.snapshot.derivedTables, `${label}: derived tables`).toEqual(want.snapshot.derivedTables);
  expect(got.snapshot.diagnostics, `${label}: guardrails`).toEqual(want.snapshot.diagnostics);
  expect(got.snapshot.methodsParagraphs, `${label}: Methods text`).toEqual(want.snapshot.methodsParagraphs);
  expect(Object.keys(got.resolvedTables).sort(), `${label}: resolved ids`).toEqual(Object.keys(want.resolvedTables).sort());
  expect(got.resolvedTables, `${label}: resolved tables`).toEqual(want.resolvedTables);
  if (got.errors) expect(got.errors, `${label}: errors`).toEqual(want.errors);
}

// ---------------------------------------------------------------------------------------------
// A small project with a bit of everything the store's commit path distinguishes
// ---------------------------------------------------------------------------------------------

const XS = [1, 2, 3, 4, 5, 6, 7, 8];
const line = (m: number) => XS.map((x) => m * x + (x % 2 ? 0.01 : -0.01));

function traceSet(id: string, group: string, gain: number) {
  const n = 400;
  const sweeps: Float64Array[] = [];
  for (let s = 0; s < 3; s++) {
    const y = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const t = i / 4;
      y[i] = 5 + (t >= 20 ? -(s + 1) * gain * Math.exp(-(t - 20) / 5) : 0);
    }
    sweeps.push(y);
  }
  return {
    ...createTraceSet({ id, name: id, samplingInterval: 0.25, timeUnit: 'ms', channels: [{ name: 'Im', unit: 'pA', sweeps }], sweepValues: [-80, -60, -40], sweepValueName: 'Step', sweepValueUnit: 'mV', group }),
    measure: { start: 15, end: 90, baselineStart: 0, baselineEnd: 10, polarity: 'min' as const, fitDecay: false },
  };
}

function buildProject(): SigCurveWorkspace {
  const ws = createEmptyWorkspace({ id: 'pres', name: 'Presentation edits', now: NOW });
  const col: ColumnTable = {
    id: 't-col',
    name: 'Groups',
    kind: 'column',
    exclusions: [],
    columns: [
      { id: 'c1', name: 'Ctrl', values: [10.1, 11.0, 9.8, 10.5, 10.2, 10.8] },
      { id: 'c2', name: 'Low', values: [13.9, 14.5, 14.1, 15.0, 14.3, 14.8] },
      { id: 'c3', name: 'High', values: [19.0, 18.4, 19.5, 18.8, 19.2, 18.9] },
    ],
  };
  const xy = (id: string, m: number): XYTable => ({
    id,
    name: id,
    kind: 'xy',
    xFormat: 'numbers',
    xValues: XS,
    subcolumnFormat: 'replicates',
    subcolumnCount: 1,
    series: [{ id: 's', name: 'Drug', subcolumns: [line(m)] }],
    exclusions: [],
  });
  ws.tables = [col, xy('t-xy', 2), xy('t-xy2', 3)];
  ws.traceSets = [traceSet('ts1', 'WT', 50), traceSet('ts2', 'KO', 30), traceSet('ts3', 'WT', 45), traceSet('ts4', 'KO', 33)];
  ws.traceMeasurements = [{ ...createTraceMeasurementNode(['ts1', 'ts2', 'ts3', 'ts4'], 'per_cell', 'amplitude', 'Amplitude by group'), id: 'tm-cell' }];
  ws.transforms = [{ id: 'tr-ln', name: 'ln Y', sourceId: 't-col', enabled: true, steps: [{ id: 's1', kind: 'ln', target: 'y' }] }];
  const a = (id: string, sourceId: string, spec: AnalysisNode['spec']): AnalysisNode => ({ id, name: id, sourceId, enabled: true, spec });
  ws.analyses = [
    a('aov', 't-col', { kind: 'one_way_anova', method: 'ordinary', postHoc: { method: 'tukey' } }),
    a('aov-ln', 'tr-ln', { kind: 'one_way_anova', method: 'ordinary', postHoc: { method: 'tukey' } }),
    // Curve fits make the project "heavy": in a browser its calculations go to the worker.
    a('fit', 't-xy', { kind: 'nonlinear_regression', equationId: 'linear', ciMethod: 'asymptotic' }),
    a('fit2', 't-xy2', { kind: 'nonlinear_regression', equationId: 'linear', ciMethod: 'asymptotic' }),
    a('cell-t', 'tm-cell', { kind: 'two_sample_test', method: 'welch_t' }),
    // Cannot be computed (wrong kind of table): reported in analysisErrors.
    a('bad', 't-col', { kind: 'survival', comparisonTest: 'log_rank' }),
  ];
  ws.plots = [
    createDefaultPlotSpec({ id: 'p-col', name: 'Groups', sourceId: 't-col', kind: 'column', representation: 'points_mean_sd', analysisIds: ['aov'] }),
    createDefaultPlotSpec({ id: 'p-xy', name: 'Line', sourceId: 't-xy', kind: 'xy', analysisIds: ['fit'] }),
    createDefaultPlotSpec({ id: 'p-xy2', name: 'Line 2', sourceId: 't-xy2', kind: 'xy', analysisIds: ['fit2'] }),
    createDefaultPlotSpec({ id: 'p-ln', name: 'ln groups', sourceId: 'tr-ln', kind: 'column', representation: 'points_mean_sd', analysisIds: ['aov-ln'] }),
  ];
  ws.layouts = [
    {
      ...createDefaultLayoutSpec({ id: 'L', name: 'Figure 1', widthMm: 174, heightMm: 72 }),
      panels: ['p-col', 'p-xy'].map((plotId, i) => ({ id: `panel-${i + 1}`, plotId, xMm: 4 + i * 84, yMm: 4, widthMm: 80, heightMm: 62 })),
    },
  ];
  return ws;
}

// ---------------------------------------------------------------------------------------------
// 1. Engine: what the store skips is safe to skip
// ---------------------------------------------------------------------------------------------

/** Edits that change `workspace.plots` only (the store then sends an empty dirty list). */
const PLOT_ONLY_EDITS: Array<{ label: string; edit: (ws: SigCurveWorkspace) => SigCurveWorkspace | null }> = [
  { label: 'bar-only style on every graph', edit: (ws) => ({ ...ws, plots: ws.plots.map((p) => ({ ...p, representation: 'bar_only' as const })) }) },
  { label: 'SEM error bars on every graph', edit: (ws) => ({ ...ws, plots: ws.plots.map((p) => ({ ...p, errorBar: 'sem' as const, representation: 'points_mean_sem' as const })) }) },
  { label: 'rename every graph', edit: (ws) => ({ ...ws, plots: ws.plots.map((p) => ({ ...p, name: `${p.name} (v2)` })) }) },
  { label: 'unlink every analysis from its graph', edit: (ws) => ({ ...ws, plots: ws.plots.map((p) => ({ ...p, analysisIds: [] })) }) },
  {
    label: 'link every analysis of the data to each graph',
    edit: (ws) => ({ ...ws, plots: ws.plots.map((p) => ({ ...p, analysisIds: ws.analyses.filter((n) => n.sourceId === p.sourceId).map((n) => n.id) })) }),
  },
  {
    label: 'point the first graph at other data',
    edit: (ws) => {
      const first = ws.plots[0];
      const other = ws.tables.find((t) => t.id !== first?.sourceId);
      return first && other ? { ...ws, plots: ws.plots.map((p, i) => (i === 0 ? { ...p, sourceId: other.id, analysisIds: [] } : p)) } : null;
    },
  },
  { label: 'point the first graph at data that does not exist', edit: (ws) => (ws.plots[0] ? { ...ws, plots: ws.plots.map((p, i) => (i === 0 ? { ...p, sourceId: 'gone' } : p)) } : null) },
  { label: 'delete the first graph', edit: (ws) => (ws.plots.length ? { ...ws, plots: ws.plots.slice(1) } : null) },
  { label: 'delete every graph', edit: (ws) => ({ ...ws, plots: [] }) },
  {
    label: 'add a bar-only graph of the first table',
    edit: (ws) =>
      ws.tables[0]
        ? { ...ws, plots: [...ws.plots, createDefaultPlotSpec({ id: 'p-added', name: 'Added', sourceId: ws.tables[0].id, kind: ws.tables[0].kind === 'grouped' ? 'grouped' : 'column', representation: 'bar_only' })] }
        : null,
  },
  { label: 'reverse the order of the graphs', edit: (ws) => (ws.plots.length > 1 ? { ...ws, plots: [...ws.plots].reverse() } : null) },
  {
    label: 'restyle a graph and move a figure panel in the same commit',
    edit: (ws) => ({
      ...ws,
      plots: ws.plots.map((p) => ({ ...p, errorBar: 'ci95' as const })),
      layouts: ws.layouts.map((l) => ({ ...l, panels: l.panels.map((p) => ({ ...p, xMm: p.xMm + 2 })) })),
    }),
  },
];

/**
 * Edits after which the store schedules NO calculation: `layouts` changed, `plots` and every data
 * field did not. Other fields the store does not compare may change in the same commit.
 */
const NO_CALCULATION_EDITS: Array<{ label: string; edit: (ws: SigCurveWorkspace) => SigCurveWorkspace }> = [
  { label: 'move every panel', edit: (ws) => ({ ...ws, layouts: ws.layouts.map((l) => ({ ...l, panels: l.panels.map((p) => ({ ...p, xMm: p.xMm + 7, yMm: p.yMm + 3 })) })) }) },
  { label: 'resize the figure and its panels', edit: (ws) => ({ ...ws, layouts: ws.layouts.map((l) => ({ ...l, widthMm: l.widthMm + 10, panels: l.panels.map((p) => ({ ...p, widthMm: p.widthMm * 0.8 })) })) }) },
  { label: 'remove every panel', edit: (ws) => ({ ...ws, layouts: ws.layouts.map((l) => ({ ...l, panels: [] })) }) },
  { label: 'delete every figure', edit: (ws) => ({ ...ws, layouts: [] }) },
  { label: 'add a figure', edit: (ws) => ({ ...ws, layouts: [...ws.layouts, createDefaultLayoutSpec({ id: 'L-added', name: 'Added figure' })] }) },
  { label: 'rename every figure', edit: (ws) => ({ ...ws, layouts: ws.layouts.map((l) => ({ ...l, name: `${l.name} (v2)` })) }) },
  {
    label: 'place a picture: figure and assets change together',
    edit: (ws) => ({
      ...ws,
      layouts: [...ws.layouts.map((l) => ({ ...l, heightMm: l.heightMm + 20 })), createDefaultLayoutSpec({ id: 'L-pic', name: 'Pictures' })],
      assets: [...(ws.assets ?? []), { id: 'asset-1', name: 'gel.png', kind: 'image', mimeType: 'image/png', data: 'AAAA', widthPx: 2, heightPx: 2 }] as SigCurveWorkspace['assets'],
    }),
  },
  {
    label: 'figure change together with every other field the store does not compare',
    edit: (ws) => ({
      ...ws,
      layouts: (ws.layouts.map((l) => ({ ...l, gapMm: (l.gapMm ?? 4) + 1 })) as SigCurveWorkspace['layouts']).concat(ws.layouts.length ? [] : [createDefaultLayoutSpec({ id: 'L-x', name: 'x' })]),
      name: `${ws.name} (renamed)`,
      description: 'changed',
      notes: [{ id: 'n1', title: 'Info', body: 'changed body with cells and technical replicates', constants: { lot: '42' } }] as SigCurveWorkspace['notes'],
      metadata: { ...(ws.metadata ?? {}), plateCount: 9, bioReplicates: 4, technicalReplicates: 5 } as SigCurveWorkspace['metadata'],
      deposition: { title: 'Deposit', license: 'CC0-1.0' },
      updatedAt: '2027-01-01T00:00:00.000Z',
      provenance: [...ws.provenance, { id: 'prov-x', timestamp: NOW, actor: 'user', action: 'edit_layout', summary: 'x' }] as SigCurveWorkspace['provenance'],
    }),
  },
];

describe('engine: a graph-only edit recalculated with an empty dirty list equals a full recalculation', () => {
  const projects: Array<{ id: string; build: () => SigCurveWorkspace }> = [
    { id: 'test project', build: buildProject },
    ...STUDIO_FIXTURES.map((f) => ({ id: f.id, build: f.buildWorkspace })),
  ];

  it.each(projects)('$id: every graph-only edit', async ({ build }) => {
    const ws = deepFreeze(build());
    const base = evaluateWorkspace(ws, { now: NOW, generateMethods: true, shareImmutableInputs: true });
    deepFreeze(base.snapshot);
    deepFreeze(base.resolvedTables);
    let checked = 0;
    for (const { label, edit } of PLOT_ONLY_EDITS) {
      const next = edit(ws);
      if (!next) continue;
      // The store's own test for "presentation only".
      expect(next.tables === ws.tables && next.transforms === ws.transforms && next.analyses === ws.analyses, label).toBe(true);
      expect(next.traceSets === ws.traceSets && next.traceMeasurements === ws.traceMeasurements && next.cytometrySets === ws.cytometrySets, label).toBe(true);
      expect(next.plots, label).not.toBe(ws.plots);
      const quick = evaluateWorkspace(deepFreeze(next), { now: NOW, generateMethods: true, shareImmutableInputs: true, previousSnapshot: base.snapshot, dirtyNodeIds: [] });
      expectSameAsFresh(quick, structuredClone(next), label);
      // No analysis and no transform ran again unless it had no result to reuse (it failed before).
      expect(quick.evaluatedTransformIds.filter((id) => base.snapshot.derivedTables[id]), label).toEqual([]);
      expect(quick.evaluatedAnalysisIds.filter((id) => base.snapshot.results[id]), label).toEqual([]);
      for (const id of quick.skippedAnalysisIds) expect(quick.snapshot.results[id], `${label}: ${id}`).toBe(base.snapshot.results[id]);
      checked++;
      await breathe();
    }
    expect(checked).toBeGreaterThan(8);
  }, 120_000);

  it.each(projects)('$id: after a figure-only edit the snapshot the store keeps is still what a full recalculation gives', async ({ build }) => {
    const ws = build();
    const base = fresh(ws);
    for (const { label, edit } of NO_CALCULATION_EDITS) {
      const next = edit(ws);
      // The store's condition for scheduling nothing.
      expect(next.tables === ws.tables && next.transforms === ws.transforms && next.analyses === ws.analyses && next.plots === ws.plots, label).toBe(true);
      expect(next.traceSets === ws.traceSets && next.traceMeasurements === ws.traceMeasurements && next.cytometrySets === ws.cytometrySets, label).toBe(true);
      expect(next.layouts, label).not.toBe(ws.layouts);
      const again = fresh(next);
      expect(content(again.snapshot), label).toEqual(content(base.snapshot));
      expect(again.resolvedTables, label).toEqual(base.resolvedTables);
      expect(again.errors, label).toEqual(base.errors);
      await breathe();
    }
  }, 120_000);

  it('the per-analysis Methods text does depend on graphs: it must be regenerated after a graph-only edit', () => {
    const ws = buildProject();
    const base = fresh(ws);
    const restyled = { ...ws, plots: ws.plots.map((p) => (p.id === 'p-col' ? { ...p, representation: 'bar_only' as const, errorBar: 'sem' as const } : p)) };
    const after = fresh(restyled);
    expect(after.snapshot.methodsParagraphs!.aov).not.toEqual(base.snapshot.methodsParagraphs!.aov);
    expect(after.snapshot.diagnostics.map((d) => d.code)).toContain('small_n_bar_hides_points');
    expect(base.snapshot.diagnostics.map((d) => d.code)).not.toContain('small_n_bar_hides_points');
    expect(after.snapshot.results).toEqual(base.snapshot.results);
  });
});

// ---------------------------------------------------------------------------------------------
// 2. Store: the real provider, queue and compute client
// ---------------------------------------------------------------------------------------------

type EvaluateOptions = NonNullable<Parameters<SigCurveComputeClient['evaluate']>[1]>;

interface RecordedCall {
  workspace: SigCurveWorkspace;
  previousSnapshot: ComputedWorkspaceSnapshot | undefined;
  /** A copy of the dirty list as it was passed (`undefined` = full recalculation). */
  dirty: string[] | undefined;
}

const client = {
  calls: [] as RecordedCall[],
  /** While not null, replies wait here until released (a slow worker). */
  held: null as Array<() => void> | null,
  failNext: null as string | null,
  /** Deep-freeze every reply before the store receives it. */
  freezeReplies: false,
};

const realEvaluate = SigCurveComputeClient.prototype.evaluate;

function installClientWrapper() {
  client.calls = [];
  client.held = null;
  client.failNext = null;
  client.freezeReplies = false;
  vi.spyOn(computeClient, 'evaluate').mockImplementation(async (workspace: SigCurveWorkspace, options: EvaluateOptions = {}) => {
    client.calls.push({ workspace, previousSnapshot: options.previousSnapshot, dirty: options.dirtyNodeIds ? [...options.dirtyNodeIds] : undefined });
    if (client.failNext !== null) {
      const message = client.failNext;
      client.failNext = null;
      throw new Error(message);
    }
    if (client.held) await new Promise<void>((resolve) => client.held!.push(resolve));
    // The real client: in Node there is no Worker, so this is its main-thread path.
    const reply = await realEvaluate.call(computeClient, workspace, options);
    return client.freezeReplies ? deepFreeze(reply) : reply;
  });
}

/** The least of a browser that React DOM and the provider touch when only `null` is rendered. */
function installBrowserStandIn(): Element {
  const noop = () => {};
  const fakeDocument: Record<string, unknown> = {
    nodeType: 9,
    addEventListener: noop,
    removeEventListener: noop,
    activeElement: null,
    body: null,
    documentElement: { setAttribute: noop, style: {} },
  };
  const fakeWindow: Record<string, unknown> = {
    document: fakeDocument,
    HTMLIFrameElement: class {},
    addEventListener: noop,
    removeEventListener: noop,
    // Toast and autosave timers never fire: nothing here depends on wall-clock time.
    setTimeout: () => 0,
    clearTimeout: noop,
    location: { search: '', hash: '', hostname: 'panelwise.test', pathname: '/', href: 'http://panelwise.test/' },
    history: { replaceState: noop },
    innerWidth: 1440,
    innerHeight: 900,
    event: undefined,
  };
  fakeDocument.defaultView = fakeWindow;
  const store = new Map<string, string>();
  vi.stubGlobal('window', fakeWindow);
  vi.stubGlobal('document', fakeDocument);
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
  });
  vi.stubGlobal('BroadcastChannel', undefined);
  vi.stubGlobal('indexedDB', undefined);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  return {
    nodeType: 1,
    tagName: 'DIV',
    nodeName: 'DIV',
    namespaceURI: 'http://www.w3.org/1999/xhtml',
    ownerDocument: fakeDocument,
    addEventListener: noop,
    removeEventListener: noop,
    firstChild: null,
    lastChild: null,
    childNodes: [],
    textContent: '',
  } as unknown as Element;
}

interface Mounted {
  readonly studio: StudioContextValue;
  root: Root;
}

let mounted: Mounted | null = null;

async function mount(initialWorkspace: SigCurveWorkspace): Promise<Mounted> {
  const container = installBrowserStandIn();
  installClientWrapper();
  let studio: StudioContextValue | null = null;
  function Probe(): ReactNode {
    studio = useStudio();
    return null;
  }
  const root = createRoot(container);
  await act(async () => {
    root.render(createElement(StudioProvider, { initialWorkspace, children: createElement(Probe) }));
  });
  mounted = {
    get studio() {
      if (!studio) throw new Error('provider did not render');
      return studio;
    },
    root,
  };
  return mounted;
}

/** One user action; everything it starts (microtasks, state updates) is flushed before it returns. */
const user = (fn: () => void) =>
  act(async () => {
    fn();
    // A full turn of the event loop: the queue's microtask and the client's reply have run.
    await new Promise<void>((resolve) => setImmediate(resolve));
  });

/** Deliver the oldest held reply. */
const release = () =>
  act(async () => {
    const next = client.held?.shift();
    if (!next) throw new Error('no calculation is waiting');
    next();
    await new Promise<void>((resolve) => setImmediate(resolve));
  });

const movePanels = (l: LayoutSpec): LayoutSpec => ({ ...l, panels: l.panels.map((p) => ({ ...p, xMm: p.xMm + 5 })) });
const barOnly = (p: PlotSpec): PlotSpec => ({ ...p, representation: 'bar_only', errorBar: 'sem' });
const editColumn = (t: DataTable): DataTable => {
  const c = t as ColumnTable;
  return { ...c, columns: c.columns.map((x) => (x.id === 'c3' ? { ...x, values: [29.0, 28.4, 29.5, 28.8, 29.2, 28.9] } : x)) };
};

describe('store: figure-only and graph-only edits (real StudioProvider, queue and compute client)', () => {
  afterEach(async () => {
    if (mounted) {
      const m = mounted;
      mounted = null;
      await act(async () => m.root.unmount());
    }
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('moving a figure panel starts no calculation and keeps the results on screen', async () => {
    const m = await mount(buildProject());
    const before = m.studio.snapshot;
    const tablesBefore = m.studio.resolvedTables;
    await user(() => m.studio.updateLayout('L', movePanels, 'Moved panels'));
    expect(m.studio.workspace.layouts[0]!.panels[0]!.xMm).toBe(9);
    expect(client.calls).toEqual([]);
    expect(m.studio.snapshot).toBe(before);
    expect(m.studio.resolvedTables).toBe(tablesBefore);
    expect(m.studio.computing).toBe(false);
    expect(m.studio.snapshot.pending).toBeUndefined();
    expectSameAsFresh(m.studio, m.studio.workspace, 'after a panel move');
    expect(m.studio.analysisErrors).toEqual(fresh(m.studio.workspace).errors);
  });

  it('Undo and Redo of a panel move start no calculation and keep the results on screen', async () => {
    const m = await mount(buildProject());
    await user(() => m.studio.updateLayout('L', movePanels, 'Moved panels'));
    const before = m.studio.snapshot;

    await user(() => m.studio.undo());
    expect(m.studio.workspace.layouts[0]!.panels[0]!.xMm).toBe(4);
    expect(client.calls).toEqual([]);
    expect(m.studio.snapshot).toBe(before);
    expect(m.studio.computing).toBe(false);
    expect(m.studio.canRedo).toBe(true);
    expectSameAsFresh(m.studio, m.studio.workspace, 'after undoing a panel move');

    await user(() => m.studio.redo());
    expect(m.studio.workspace.layouts[0]!.panels[0]!.xMm).toBe(9);
    expect(client.calls).toEqual([]);
    expect(m.studio.snapshot).toBe(before);
    expect(m.studio.canRedo).toBe(false);
    expectSameAsFresh(m.studio, m.studio.workspace, 'after redoing a panel move');
  });

  it('Undo of a style change refreshes the checks only, and Undo of a table edit recalculates', async () => {
    const m = await mount(buildProject());
    await user(() => m.studio.updatePlot('p-col', barOnly, 'Bar only'));
    expect(m.studio.snapshot.diagnostics.map((d) => d.code)).toContain('small_n_bar_hides_points');
    const styled = m.studio.snapshot;
    client.calls = [];

    await user(() => m.studio.undo());
    expect(client.calls).toHaveLength(1);
    expect(client.calls[0]!.dirty).toEqual([]);
    for (const id of ['aov', 'fit', 'cell-t']) expect(m.studio.snapshot.results[id], id).toBe(styled.results[id]);
    expect(m.studio.snapshot.diagnostics.map((d) => d.code)).not.toContain('small_n_bar_hides_points');
    expectSameAsFresh(m.studio, m.studio.workspace, 'after undoing a style change');

    await user(() => m.studio.updateTable('t-col', editColumn, 'edit'));
    client.calls = [];
    await user(() => m.studio.undo());
    expect(client.calls).toHaveLength(1);
    expect(client.calls[0]!.dirty).toBeUndefined();
    expectSameAsFresh(m.studio, m.studio.workspace, 'after undoing a table edit');
  });

  it('two Undo steps in the same moment go back two steps, and two Redo steps return', async () => {
    const m = await mount(buildProject());
    await user(() => m.studio.updateLayout('L', movePanels, 'Moved panels'));
    await user(() => m.studio.updateLayout('L', movePanels, 'Moved panels'));
    expect(m.studio.workspace.layouts[0]!.panels[0]!.xMm).toBe(14);
    await user(() => {
      m.studio.undo();
      m.studio.undo();
    });
    expect(m.studio.workspace.layouts[0]!.panels[0]!.xMm).toBe(4);
    expect(m.studio.canUndo).toBe(false);
    await user(() => {
      m.studio.redo();
      m.studio.redo();
    });
    expect(m.studio.workspace.layouts[0]!.panels[0]!.xMm).toBe(14);
    expect(m.studio.canRedo).toBe(false);
  });

  it('placing a picture (figure and assets change, nothing else) starts no calculation', async () => {
    const m = await mount(buildProject());
    await user(() =>
      m.studio.commitWorkspace(
        (prev) => ({
          ...prev,
          assets: [...(prev.assets ?? []), { id: 'asset-1', name: 'gel.png', kind: 'image', mimeType: 'image/png', data: 'AAAA', widthPx: 2, heightPx: 2 }] as SigCurveWorkspace['assets'],
          layouts: prev.layouts.map(movePanels),
        }),
        { action: 'edit_layout', targetId: 'L', summary: 'Added a picture' },
      ),
    );
    expect(client.calls).toEqual([]);
    expectSameAsFresh(m.studio, m.studio.workspace, 'after placing a picture');
  });

  it('a graph style change recalculates with an empty dirty list: results reused, guardrails and Methods refreshed', async () => {
    const m = await mount(buildProject());
    const before = m.studio.snapshot;
    expect(before.diagnostics.map((d) => d.code)).not.toContain('small_n_bar_hides_points');

    await user(() => m.studio.updatePlot('p-col', barOnly, 'Bar only'));

    expect(client.calls).toHaveLength(1);
    expect(client.calls[0]!.dirty).toEqual([]);
    expect(client.calls[0]!.previousSnapshot).toBe(before);
    expect(client.calls[0]!.workspace).toBe(m.studio.workspace);

    const after = m.studio.snapshot;
    expect(after).not.toBe(before);
    expect(m.studio.computing).toBe(false);
    expect(after.pending).toBeUndefined();
    // Not one analysis was computed again: the result objects are the previous ones.
    for (const id of ['aov', 'aov-ln', 'fit', 'fit2', 'cell-t']) expect(after.results[id], id).toBe(before.results[id]);
    // What depends on the graph was refreshed.
    expect(after.diagnostics.find((d) => d.code === 'small_n_bar_hides_points')?.targetId).toBe('p-col');
    expect(after.methodsParagraphs!.aov).not.toEqual(before.methodsParagraphs!.aov);
    expect(after.methodsParagraphs!.aov).toContain('mean ± SEM');
    expectSameAsFresh(m.studio, m.studio.workspace, 'after a style change');
    // The analysis that cannot be computed is still reported, with the same reason.
    expect(m.studio.analysisErrors).toEqual(fresh(m.studio.workspace).errors);
    expect(Object.keys(m.studio.analysisErrors)).toEqual(['bad']);
  });

  it('linking an analysis to another graph (a graph-only change) rewrites that analysis\'s Methods paragraph', async () => {
    const m = await mount(buildProject());
    const before = m.studio.snapshot.methodsParagraphs!['aov-ln'];
    // Show the ln-data ANOVA on a bar-only SEM graph instead.
    await user(() => m.studio.updatePlot('p-ln', (p) => ({ ...p, representation: 'bar_only', errorBar: 'sem' })));
    expect(client.calls.map((c) => c.dirty)).toEqual([[]]);
    expect(m.studio.snapshot.methodsParagraphs!['aov-ln']).not.toEqual(before);
    await user(() => m.studio.updatePlot('p-ln', (p) => ({ ...p, analysisIds: [] })));
    await user(() => m.studio.updatePlot('p-col', (p) => ({ ...p, sourceId: 'tr-ln', analysisIds: ['aov-ln'] })));
    expect(client.calls.map((c) => c.dirty)).toEqual([[], [], []]);
    expectSameAsFresh(m.studio, m.studio.workspace, 'after relinking');
  });

  it('graph and figure changed in one commit: recalculated (empty dirty list), not skipped', async () => {
    const m = await mount(buildProject());
    await user(() =>
      m.studio.commitWorkspace((prev) => ({ ...prev, plots: prev.plots.map((p) => (p.id === 'p-col' ? barOnly(p) : p)), layouts: prev.layouts.map(movePanels) })),
    );
    expect(client.calls.map((c) => c.dirty)).toEqual([[]]);
    expectSameAsFresh(m.studio, m.studio.workspace, 'graph + figure');
  });

  it('an edit that changes graphs AND data is never treated as presentation-only', async () => {
    const m = await mount(buildProject());
    // An analysis created from a graph: the analysis list changes, so its id is sent.
    let created: AnalysisNode | null = null;
    await user(() => {
      created = m.studio.addAnalysis('t-col', 'Kruskal-Wallis', { kind: 'one_way_anova', method: 'kruskal_wallis', postHoc: { method: 'dunn' } });
    });
    expect(client.calls.map((c) => c.dirty)).toEqual([[created!.id]]);
    expect(m.studio.snapshot.results[created!.id]?.kind).toBe('one_way_anova');
    // Showing it on the graph is a graph-only change.
    await user(() => m.studio.updatePlot('p-col', (p) => ({ ...p, analysisIds: [...p.analysisIds, created!.id] })));
    expect(client.calls.map((c) => c.dirty)).toEqual([[created!.id], []]);
    expectSameAsFresh(m.studio, m.studio.workspace, 'analysis added from a graph');

    // One commit that adds an analysis AND links it to a graph: the caller's request is kept (here: everything).
    client.calls = [];
    await user(() =>
      m.studio.commitWorkspace((prev) => ({
        ...prev,
        analyses: [...prev.analyses, { id: 'an-both', name: 'Welch ANOVA', sourceId: 't-col', enabled: true, spec: { kind: 'one_way_anova', method: 'welch', postHoc: { method: 'games_howell' } } }],
        plots: prev.plots.map((p) => (p.id === 'p-col' ? { ...p, analysisIds: [...p.analysisIds, 'an-both'] } : p)),
      })),
    );
    expect(client.calls.map((c) => c.dirty)).toEqual([undefined]);
    expect(m.studio.snapshot.results['an-both']?.kind).toBe('one_way_anova');
    expectSameAsFresh(m.studio, m.studio.workspace, 'analysis and link in one commit');

    // The same, with the caller naming the new analysis.
    client.calls = [];
    await user(() =>
      m.studio.commitWorkspace(
        (prev) => ({
          ...prev,
          analyses: [...prev.analyses, { id: 'an-named', name: 'Descriptive', sourceId: 't-col', enabled: true, spec: { kind: 'descriptive' } }],
          plots: prev.plots.map((p) => (p.id === 'p-col' ? { ...p, name: 'Groups + stats' } : p)),
        }),
        undefined,
        ['an-named'],
      ),
    );
    expect(client.calls.map((c) => c.dirty)).toEqual([['an-named']]);
    expect(m.studio.snapshot.results['an-named']?.kind).toBe('descriptive');
    expectSameAsFresh(m.studio, m.studio.workspace, 'named analysis and graph in one commit');

    // Deleting a table removes graphs, figure panels and data together: a full recalculation.
    client.calls = [];
    await user(() => m.studio.deleteTable('t-xy2'));
    expect(client.calls.map((c) => c.dirty)).toEqual([undefined]);
    expect(m.studio.snapshot.results.fit2).toBeUndefined();
    expectSameAsFresh(m.studio, m.studio.workspace, 'table deleted');

    // Undo and redo restore a whole project: full recalculations, never the short path.
    client.calls = [];
    await user(() => m.studio.undo());
    expect(client.calls.map((c) => c.dirty)).toEqual([undefined]);
    expect(m.studio.snapshot.results.fit2?.kind).toBe('nonlinear_regression');
    expectSameAsFresh(m.studio, m.studio.workspace, 'undo');
    await user(() => m.studio.redo());
    expect(client.calls.map((c) => c.dirty)).toEqual([undefined, undefined]);
    expectSameAsFresh(m.studio, m.studio.workspace, 'redo');
  });

  it('a table edit and a style change in the same tick: one calculation that carries the table\'s id', async () => {
    const m = await mount(buildProject());
    await user(() => {
      m.studio.updateTable('t-col', editColumn, 'edit');
      m.studio.updatePlot('p-col', barOnly, 'style');
    });
    expect(client.calls).toHaveLength(1);
    expect(client.calls[0]!.dirty).toEqual(['t-col']);
    expectSameAsFresh(m.studio, m.studio.workspace, 'edit + style');

    // And the other way round.
    client.calls = [];
    await user(() => {
      m.studio.updatePlot('p-xy', (p) => ({ ...p, name: 'Renamed' }), 'style');
      m.studio.updateTable('t-xy', (t) => ({ ...(t as XYTable), series: [{ id: 's', name: 'Drug', subcolumns: [line(5)] }] }), 'edit');
    });
    expect(client.calls).toHaveLength(1);
    expect(client.calls[0]!.dirty).toEqual(['t-xy']);
    expectSameAsFresh(m.studio, m.studio.workspace, 'style + edit');
  });

  it('a panel move while a table edit is being calculated: that calculation is used, results are current', async () => {
    const m = await mount(buildProject());
    client.held = [];
    await user(() => m.studio.updateTable('t-col', editColumn, 'edit'));
    expect(m.studio.computing).toBe(true);
    await user(() => m.studio.updateLayout('L', movePanels, 'move'));
    expect(client.calls).toHaveLength(1);
    await release();
    expect(client.calls).toHaveLength(1);
    expect(m.studio.computing).toBe(false);
    expect(m.studio.snapshot.pending).toBeUndefined();
    expectSameAsFresh(m.studio, m.studio.workspace, 'move during a calculation');
  });

  it('a style change while a table edit is being calculated: final results are those of the edited table', async () => {
    const m = await mount(buildProject());
    client.held = [];
    await user(() => m.studio.updateTable('t-col', editColumn, 'edit'));
    await user(() => m.studio.updatePlot('p-col', barOnly, 'style'));
    while (client.held.length > 0) await release();
    expect(m.studio.computing).toBe(false);
    expectSameAsFresh(m.studio, m.studio.workspace, 'style during a calculation');
    expect(exportReady({ snapshot: m.studio.snapshot, computing: m.studio.computing, notify: () => {} })).toBe(true);
  });

  it('a style change made while a table edit is being calculated does not make that calculation run again', async () => {
    const m = await mount(buildProject());
    client.held = [];
    await user(() => m.studio.updateTable('t-col', editColumn, 'edit'));
    await user(() => m.studio.updatePlot('p-col', barOnly, 'style'));
    while (client.held.length > 0) await release();
    expectSameAsFresh(m.studio, m.studio.workspace, 'style during a calculation');
    // The table was edited once, so its analyses are computed once. The style change needs only
    // the cheap pass (empty dirty list) on top of that finished calculation.
    const recalculationsOfTheTable = client.calls.filter((c) => c.dirty === undefined || c.dirty.includes('t-col'));
    expect(recalculationsOfTheTable).toHaveLength(1);
  });

  it('after a failed calculation, moving a figure panel tries again instead of leaving exports refused', async () => {
    const m = await mount(buildProject());
    client.failNext = 'Compute worker crashed';
    await user(() => m.studio.updateTable('t-col', editColumn, 'edit'));
    expect(m.studio.snapshot.pending).toBe(true);
    expect(m.studio.computing).toBe(false);
    const said: string[] = [];
    expect(exportReady({ snapshot: m.studio.snapshot, computing: m.studio.computing, notify: (msg) => said.push(msg) })).toBe(false);
    expect(said).toEqual(['Results are out of date. Recalculate before exporting.']);

    // The figure editor is where exports are made; arranging panels is what a user does there.
    await user(() => m.studio.updateLayout('L', movePanels, 'move'));
    expect(m.studio.snapshot.pending).toBeUndefined();
    expectSameAsFresh(m.studio, m.studio.workspace, 'panel move after a failure');
  });

  it('after a failed calculation, a style change recalculates everything (not an empty-dirty pass on stale results)', async () => {
    const m = await mount(buildProject());
    client.failNext = 'Compute worker crashed';
    await user(() => m.studio.updateTable('t-col', editColumn, 'edit'));
    expect(m.studio.snapshot.pending).toBe(true);
    await user(() => m.studio.updatePlot('p-col', barOnly, 'style'));
    expect(client.calls.at(-1)!.dirty).toBeUndefined();
    expect(m.studio.snapshot.pending).toBeUndefined();
    expectSameAsFresh(m.studio, m.studio.workspace, 'style after a failure');
  });

  it('a long editing session on a deep-frozen project with deep-frozen replies: nothing is written in place', async () => {
    const m = await mount(deepFreeze(buildProject()));
    client.freezeReplies = true;
    const check = (label: string) => {
      expect(m.studio.computing, label).toBe(false);
      for (const msg of Object.values(m.studio.analysisErrors)) expect(msg, label).not.toMatch(FROZEN_WRITE);
      expect(Object.keys(m.studio.analysisErrors), label).toEqual(Object.keys(fresh(m.studio.workspace).errors));
      expectSameAsFresh(m.studio, m.studio.workspace, label);
      // Raw tables are shared with the project, not copied.
      for (const t of m.studio.workspace.tables) expect(m.studio.resolvedTables[t.id], label).toBe(t);
    };

    await user(() => m.studio.updateTable('t-col', editColumn, 'edit'));
    check('table edit');
    expect(Object.isFrozen(m.studio.snapshot.results.aov)).toBe(true);
    await user(() => m.studio.updatePlot('p-col', barOnly, 'style'));
    check('style');
    await user(() => m.studio.updateLayout('L', movePanels, 'move'));
    check('panel move');
    await user(() => m.studio.updateTable('t-xy', (t) => ({ ...(t as XYTable), series: [{ id: 's', name: 'Drug', subcolumns: [line(4)] }] }), 'edit'));
    check('second table');
    await user(() => m.studio.updateTable('t-col', (t) => ({ ...t, exclusions: [{ id: 'ex1', cellRef: { columnId: 'c1', subcolumnIndex: 0, rowIndex: 0 }, active: true, source: 'manual', reason: 'pipetting error', timestamp: NOW }] }) as DataTable, 'exclude'));
    check('exclusion');
    await user(() => m.studio.updateTransform('tr-ln', (t) => ({ ...t, steps: [{ id: 's1', kind: 'log10', target: 'y' }] })));
    check('transform step');
    await user(() => m.studio.updateAnalysis('aov', (a) => ({ ...a, spec: { kind: 'one_way_anova', method: 'kruskal_wallis', postHoc: { method: 'dunn' } } })));
    check('analysis options');
    await user(() => void m.studio.addAnalysis('t-xy2', 'Correlation', { kind: 'correlation', method: 'pearson' }));
    check('analysis added');
    // A guardrail quick fix reads the shared tables and results.
    const fixable = m.studio.snapshot.diagnostics.find((d) => d.quickFix);
    expect(fixable).toBeDefined();
    await user(() => m.studio.applyGuardrailFix(fixable!));
    check(`quick fix ${fixable!.quickFix!.actionType}`);
    m.studio.getIntegrityAudit();
    await user(() => m.studio.undo());
    check('undo');
    await user(() => m.studio.undo());
    check('undo again');
    await user(() => m.studio.redo());
    check('redo');
    await user(() => m.studio.deleteAnalysis('cell-t'));
    check('analysis deleted');
    expect(m.studio.snapshot.results['cell-t']).toBeUndefined();
  }, 120_000);

  it('tables handed to the app after a graph-only edit are the project\'s own tables, unchanged', async () => {
    const initial = buildProject();
    const m = await mount(initial);
    const pristine = structuredClone(m.studio.workspace.tables);
    await user(() => m.studio.updatePlot('p-col', barOnly, 'style'));
    for (const t of m.studio.workspace.tables) expect(m.studio.resolvedTables[t.id]).toBe(t);
    // Draw every graph and the figure, and write the figure's source data, from that shared state.
    const ws = { ...m.studio.workspace, computedSnapshot: m.studio.snapshot };
    for (const plot of ws.plots) renderWorkspaceGraph(ws, plot, 80, 60);
    buildLayoutScene(ws.layouts[0]!, ws);
    buildFigureSourceData(ws, 'L');
    auditStudyIntegrity(m.studio.workspace, { resolvedTables: m.studio.resolvedTables, snapshot: m.studio.snapshot });
    m.studio.getIntegrityAudit();
    expect(m.studio.workspace.tables).toEqual(pristine);
  });
});

// ---------------------------------------------------------------------------------------------
// 2b. The queue on its own
// ---------------------------------------------------------------------------------------------

describe('EvaluationQueue with the real compute client', () => {
  const flush = () => new Promise<void>((resolve) => setImmediate(resolve));

  it('an empty dirty list reuses the accepted snapshot; ids scheduled before it are not lost', async () => {
    const ws = buildProject();
    const base = fresh(ws);
    const published: EvaluateJobResult[] = [];
    const local = new SigCurveComputeClient();
    const seen: Array<string[] | undefined> = [];
    const queue = new EvaluationQueue(
      {
        evaluate: (workspace, options = {}) => {
          seen.push(options.dirtyNodeIds ? [...options.dirtyNodeIds] : undefined);
          return local.evaluate(workspace, options);
        },
      },
      base.snapshot,
      (r) => published.push(r),
      (e) => {
        throw e;
      },
    );
    const edited = { ...ws, tables: ws.tables.map((t) => (t.id === 't-col' ? editColumn(t) : t)) };
    const styled = { ...edited, plots: edited.plots.map((p) => (p.id === 'p-col' ? barOnly(p) : p)) };
    queue.schedule(edited, ['t-col']);
    queue.schedule(styled, []);
    await flush();
    expect(seen).toEqual([['t-col']]);
    expect(published).toHaveLength(1);
    expectSameAsFresh(published[0]!, styled, 'edit then style');

    const restyled = { ...styled, plots: styled.plots.map((p) => ({ ...p, errorBar: 'ci95' as const })) };
    queue.schedule(restyled, []);
    await flush();
    expect(seen).toEqual([['t-col'], []]);
    expectSameAsFresh(published[1]!, restyled, 'style only');
  });
});

// ---------------------------------------------------------------------------------------------
// 3. Compute client: main-thread path and worker path
// ---------------------------------------------------------------------------------------------

describe('compute client', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    delete (globalThis as Record<string, unknown>).onmessage;
    delete (globalThis as Record<string, unknown>).postMessage;
  });

  it('main thread: accepts a deep-frozen project and previous snapshot, and writes into neither', async () => {
    const ws = deepFreeze(buildProject());
    const local = new SigCurveComputeClient();
    const first = await local.evaluate(ws);
    expect(first).not.toBeNull();
    for (const msg of Object.values(first!.errors)) expect(msg).not.toMatch(FROZEN_WRITE);
    expectSameAsFresh(first!, buildProject(), 'full');
    deepFreeze(first!.snapshot);
    deepFreeze(first!.resolvedTables);

    const edited = deepFreeze({ ...ws, tables: ws.tables.map((t) => (t.id === 't-col' ? editColumn(t) : t)) });
    const second = await local.evaluate(edited, { previousSnapshot: first!.snapshot, dirtyNodeIds: ['t-col'] });
    for (const msg of Object.values(second!.errors)) expect(msg).not.toMatch(FROZEN_WRITE);
    expectSameAsFresh(second!, structuredClone(edited), 'incremental');
    deepFreeze(second!.snapshot);

    const styled = deepFreeze({ ...edited, plots: edited.plots.map((p) => (p.id === 'p-col' ? barOnly(p) : p)) });
    const third = await local.evaluate(styled, { previousSnapshot: second!.snapshot, dirtyNodeIds: [] });
    for (const msg of Object.values(third!.errors)) expect(msg).not.toMatch(FROZEN_WRITE);
    expectSameAsFresh(third!, structuredClone(styled), 'empty dirty list');
  });

  /**
   * A `Worker` that runs the real worker module in this thread. Every message is copied with
   * structuredClone in both directions, as between a page and a worker.
   */
  let workerOnMessage: ((ev: { data: unknown }) => void) | undefined;

  async function installWorkerStandIn() {
    const posted: Array<{ type: string; dirtyNodeIds?: string[] }> = [];
    const replies: Array<Record<string, unknown>> = [];
    let current: { onmessage: ((ev: { data: unknown }) => void) | null } | null = null;
    const g = globalThis as Record<string, unknown>;
    g.postMessage = (msg: Record<string, unknown>) => {
      replies.push(msg);
      current?.onmessage?.({ data: structuredClone(msg) });
    };
    // The module registers its handler once, when first loaded.
    if (!workerOnMessage) {
      await import('../src/workers/compute.worker');
      workerOnMessage = g.onmessage as typeof workerOnMessage;
    }
    expect(typeof workerOnMessage).toBe('function');
    const handle = workerOnMessage!;
    class WorkerStandIn {
      onmessage: ((ev: { data: unknown }) => void) | null = null;
      onerror: ((ev: { message: string }) => void) | null = null;
      constructor() {
        current = this;
      }
      postMessage(msg: { type: string; dirtyNodeIds?: string[] }) {
        posted.push(msg);
        const copy = structuredClone(msg);
        queueMicrotask(() => handle({ data: copy }));
      }
      terminate() {}
    }
    vi.stubGlobal('Worker', WorkerStandIn);
    return { posted, replies };
  }

  it('worker: the tables it returns are the ones a from-scratch calculation resolves (raw, transform and measurement tables)', async () => {
    const { posted, replies } = await installWorkerStandIn();
    const ws = buildProject();
    const viaWorker = new SigCurveComputeClient();
    const res = await viaWorker.evaluate(ws);
    expect(posted).toHaveLength(1);
    expect(res).not.toBeNull();
    expectSameAsFresh(res!, ws, 'worker, full');
    // Raw tables do not cross back: they are the caller's own objects.
    expect('resolvedTables' in replies[0]!).toBe(false);
    for (const t of ws.tables) expect(res!.resolvedTables[t.id]).toBe(t);
    // Transform and measurement tables come from the reply.
    expect(res!.resolvedTables['tr-ln']).toBe(res!.snapshot.derivedTables['tr-ln']);
    expect(res!.resolvedTables['tm-cell']).toBe(res!.snapshot.derivedTables['tm-cell']);
    expect(Object.keys(res!.resolvedTables).sort()).toEqual(['t-col', 't-xy', 't-xy2', 'tm-cell', 'tr-ln']);

    // Incremental, through the worker, on top of the worker's own previous reply.
    const edited = { ...ws, tables: ws.tables.map((t) => (t.id === 't-col' ? editColumn(t) : t)) };
    const res2 = await viaWorker.evaluate(edited, { previousSnapshot: res!.snapshot, dirtyNodeIds: ['t-col'] });
    expect(posted).toHaveLength(2);
    expectSameAsFresh(res2!, edited, 'worker, incremental');
    for (const t of edited.tables) expect(res2!.resolvedTables[t.id]).toBe(t);
    viaWorker.dispose();
  });

  it('worker: main-thread and worker paths give the same answer for the same request', async () => {
    const ws = buildProject();
    const onMain = await new SigCurveComputeClient().evaluate(ws);
    await installWorkerStandIn();
    const viaWorker = new SigCurveComputeClient();
    const offMain = await viaWorker.evaluate(ws);
    expect(content(offMain!.snapshot)).toEqual(content(onMain!.snapshot));
    expect(offMain!.resolvedTables).toEqual(onMain!.resolvedTables);
    expect(offMain!.errors).toEqual(onMain!.errors);
    expect(offMain!.evaluatedAnalysisIds).toEqual(onMain!.evaluatedAnalysisIds);
    expect(offMain!.evaluatedTransformIds).toEqual(onMain!.evaluatedTransformIds);
    viaWorker.dispose();
  });

  it('worker: a graph-only request (empty dirty list) of a heavy project is answered on the main thread, correctly', async () => {
    const { posted } = await installWorkerStandIn();
    const ws = buildProject();
    const viaWorker = new SigCurveComputeClient();
    const first = await viaWorker.evaluate(ws);
    expect(posted).toHaveLength(1);
    const styled = { ...ws, plots: ws.plots.map((p) => (p.id === 'p-col' ? barOnly(p) : p)) };
    const quick = await viaWorker.evaluate(styled, { previousSnapshot: first!.snapshot, dirtyNodeIds: [] });
    expect(posted).toHaveLength(1);
    expectSameAsFresh(quick!, styled, 'graph-only on the main thread');
    // A data request still goes to the worker.
    const edited = { ...styled, tables: styled.tables.map((t) => (t.id === 't-col' ? editColumn(t) : t)) };
    await viaWorker.evaluate(edited, { previousSnapshot: quick!.snapshot, dirtyNodeIds: ['t-col'] });
    expect(posted).toHaveLength(2);
    viaWorker.dispose();
  });
});

// ---------------------------------------------------------------------------------------------
// 4. Readers of shared tables and results never write into them
// ---------------------------------------------------------------------------------------------

describe('readers of shared tables and results do not write into them', () => {
  it('the check itself works: a write into a deep-frozen object throws', () => {
    const probe = deepFreeze({ list: [1, 2, 3], nested: { value: 1 } });
    expect(() => (probe.list as number[]).push(4)).toThrow(TypeError);
    expect(() => (probe.list as number[]).sort()).toThrow(TypeError);
    expect(() => {
      (probe.nested as { value: number }).value = 2;
    }).toThrow(TypeError);
    expect(String(((): unknown => { try { (probe.list as number[]).push(4); } catch (e) { return e; } return undefined; })())).toMatch(FROZEN_WRITE);
  });

  const tolerated = (run: () => unknown, label: string) => {
    try {
      run();
    } catch (err) {
      // A reader may refuse a project for its own reasons; it must never fail by writing.
      const message = err instanceof Error ? err.message : String(err);
      expect(message, `${label} wrote into a frozen object`).not.toMatch(FROZEN_WRITE);
    }
  };

  it.each(STUDIO_FIXTURES.map((f) => ({ id: f.id, build: f.buildWorkspace })))('$id: graphs, figures, exports, audits and quick fixes on frozen inputs', ({ build }) => {
    const ws = deepFreeze(build());
    const pristine = structuredClone(ws);
    const ev = evaluateWorkspace(ws, { now: NOW, generateMethods: true, shareImmutableInputs: true });
    for (const msg of Object.values(ev.errors)) expect(msg).not.toMatch(FROZEN_WRITE);
    deepFreeze(ev.snapshot);
    deepFreeze(ev.resolvedTables);
    const withSnapshot = deepFreeze({ ...ws, computedSnapshot: ev.snapshot });

    for (const plot of ws.plots) {
      expect(() => renderWorkspaceGraph(withSnapshot, plot, 80, 60), `graph ${plot.id}`).not.toThrow();
    }
    for (const layout of ws.layouts) {
      expect(() => buildLayoutScene(layout, withSnapshot), `figure ${layout.id}`).not.toThrow();
      tolerated(() => buildFigureSourceData(withSnapshot, layout.id), `source data ${layout.id}`);
    }
    expect(() => generateWorkspaceMethodsSection(ws, ev.snapshot.results, ev.resolvedTables)).not.toThrow();
    expect(() => auditStudyIntegrity(ws, { resolvedTables: ev.resolvedTables, snapshot: ev.snapshot })).not.toThrow();
    for (const diag of ev.snapshot.diagnostics) {
      if (diag.quickFix) tolerated(() => applyGuardrailFixToWorkspace(ws, ev.resolvedTables, diag), `quick fix ${diag.quickFix.actionType}`);
    }
    for (const table of ws.tables) tolerated(() => cloneFamilyTemplateInWorkspace(ws, table.id), `clone ${table.id}`);
    tolerated(() => exportReproducibleCodeBundle(withSnapshot), 'code bundle');
    tolerated(() => serializeWorkspace(withSnapshot), 'project file');
    tolerated(() => writePzfx(ws), 'pzfx');

    expect(ws).toEqual(pristine);
  }, 120_000);
});

// ---- a drawing that follows a recording --------------------------------------------------------------------
import { addDrawnPart, addIllustration, defaultPart, designedProtocol, timelineOfRecording, type StimulusDesign } from '@sigcurve/stat-core';

describe('a timeline row that follows a recording', () => {
  it('changes with the protocol of the recording in the same step, and comes back with undo', async () => {
    const bare = createTraceSet({ id: 'rec', name: 'Cell 3', samplingInterval: 1, timeUnit: 'ms', channels: [{ name: 'Im', unit: 'pA', sweeps: [new Float32Array(401), new Float32Array(401)] }] });
    const design = (level: number): StimulusDesign => ({ holding: -80, delay: 50, epochs: [{ id: 'e1', type: 'step', level, levelDelta: 20, duration: 200 }] });
    const set = { ...bare, protocol: designedProtocol(bare, design(-60), { name: 'Vcmd', unit: 'mV' }) };
    const layout = createDefaultLayoutSpec({ id: 'L', name: 'Figure 1', journalPreset: 'nature-2col', widthMm: 174, heightMm: 120 });
    const page = { widthMm: 100, heightMm: 60 };
    let ws = addIllustration({ ...createEmptyWorkspace({ id: 'follow', name: 'Follow', now: NOW }), traceSets: [set] }, { id: 'ill', name: 'Scheme', ...page });
    const part = defaultPart('timeline', [50, 30]);
    ws = addDrawnPart(ws, 'ill', { ...part, params: timelineOfRecording(set)! } as typeof part).workspace;
    ws = { ...ws, layouts: [{ ...layout, panels: [{ id: 'pan', plotId: '', xMm: 10, yMm: 10, widthMm: 100, heightMm: 60, content: { kind: 'illustration', illustrationId: 'ill' } }] }] };

    const m = await mount(ws);
    const steps = (): unknown => {
      const drawn = m.studio.workspace.illustrations?.[0]?.parts[0];
      return drawn?.type === 'timeline' ? drawn.params.rows[0]?.items : undefined;
    };
    expect(steps()).toEqual([{ id: 'i1', from: 50, to: 250, value: -60, levels: [-40] }]);
    // what the stimulus designer does: the recording gets another protocol
    await user(() =>
      m.studio.commitWorkspace((prev) => ({ ...prev, traceSets: (prev.traceSets ?? []).map((t) => ({ ...t, protocol: designedProtocol(t, design(-30), { name: 'Vcmd', unit: 'mV' }) })) }), { action: 'edit_traces', targetId: 'rec', summary: 'Stimulus changed' }),
    );
    expect(steps()).toEqual([{ id: 'i1', from: 50, to: 250, value: -30, levels: [-10] }]);
    // a change that leaves the recordings alone does not look at them
    const before = m.studio.workspace.illustrations;
    await user(() => m.studio.commitWorkspace((prev) => ({ ...prev, name: 'Follow, renamed' })));
    expect(m.studio.workspace.illustrations).toBe(before);
    await user(() => m.studio.undo());
    await user(() => m.studio.undo());
    expect(steps()).toEqual([{ id: 'i1', from: 50, to: 250, value: -60, levels: [-40] }]);
  });
});
