/**
 * Stale-result race, end to end through the real store provider.
 *
 * The real `StudioProvider` is mounted with `react-dom/client` and driven through its own
 * actions (`updateTable`, `undo`, `replaceWorkspace`, …). Only two things are replaced:
 *
 *  - the compute client's `evaluate()`: a double that runs the real `evaluateWorkspace` with the
 *    options it was given, but hands the reply back only when the test releases it, so the test
 *    decides the order of replies exactly as a slow worker would. Like the real client, a reply
 *    that was superseded by a later `evaluate()` call comes back as `null`.
 *  - `downloadSceneExport` (the last step of an export, which needs a browser): recorded instead.
 *
 * No DOM library is installed in this repository, so the provider is mounted on a minimal
 * stand-in for the container and `window`. The provider renders no DOM nodes of its own, so
 * every hook, state update and effect of the real provider runs.
 */
import { act, createElement, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createDefaultLayoutSpec,
  createDefaultPlotSpec,
  createEmptyWorkspace,
  evaluateWorkspace,
  type AnalysisResult,
  type ComputedWorkspaceSnapshot,
  type DataTable,
  type SigCurveWorkspace,
  type XYTable,
} from '@sigcurve/stat-core';
import {
  buildAiSubscriptionContextPack,
  buildFigureSourceData,
  exportElabFtwExperiment,
  exportNotionMarkdown,
  exportObsidianBundle,
  exportOverleafLatex,
  exportRoCrateElnArchive,
  readXlsxWorkbook,
} from '@sigcurve/stat-data';
import { strFromU8, unzipSync } from 'fflate';

// ---------------------------------------------------------------------------------------------
// Controllable compute client
// ---------------------------------------------------------------------------------------------

interface EvaluateOptions {
  previousSnapshot?: ComputedWorkspaceSnapshot;
  dirtyNodeIds?: string[];
  forceWorker?: boolean;
}

interface Job {
  id: number;
  workspace: SigCurveWorkspace;
  options: EvaluateOptions;
  settled: boolean;
  /** Deliver the reply of this calculation (null when a later call superseded it). */
  release: () => void;
  /** Make this calculation fail, as a crashed worker would. */
  crash: (message: string) => void;
}

const compute = vi.hoisted(() => ({
  jobs: [] as unknown[],
  latestJobId: 0,
  nextJobId: 1,
  /** When true the store talks to the real compute client (in-thread here: Node has no Worker). */
  useRealClient: false,
}));
const jobs = compute.jobs as Job[];

vi.mock('../src/workers/computeClient', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/workers/computeClient')>();
  const core = await import('@sigcurve/stat-core');
  const realClient = new actual.SigCurveComputeClient();
  const evaluate = (workspace: SigCurveWorkspace, options: EvaluateOptions = {}) => {
    if (compute.useRealClient) return realClient.evaluate(workspace, options);
    const id = compute.nextJobId++;
    compute.latestJobId = id;
    return new Promise((resolve, reject) => {
      const job: Job = {
        id,
        workspace,
        options,
        settled: false,
        release: () => {
          if (job.settled) throw new Error(`calculation ${id} was already delivered`);
          job.settled = true;
          // The same call the real client makes, with the options the store passed in.
          const res = core.evaluateWorkspace(workspace, {
            previousSnapshot: options.previousSnapshot,
            dirtyNodeIds: options.dirtyNodeIds,
            generateMethods: true,
          });
          if (id !== compute.latestJobId) {
            resolve(null);
            return;
          }
          resolve({
            snapshot: res.snapshot,
            resolvedTables: res.resolvedTables,
            evaluatedTransformIds: res.evaluatedTransformIds,
            evaluatedAnalysisIds: res.evaluatedAnalysisIds,
            errors: res.errors,
            elapsedMs: 1,
          });
        },
        crash: (message: string) => {
          if (job.settled) throw new Error(`calculation ${id} was already delivered`);
          job.settled = true;
          reject(new Error(message));
        },
      };
      (compute.jobs as Job[]).push(job);
    });
  };
  return { ...actual, computeClient: { evaluate, runSelfTest: actual.computeClient.runSelfTest, dispose: () => {} } };
});

const downloads = vi.hoisted(() => ({ scenes: [] as Array<{ name: string; format: string }> }));
vi.mock('../src/store/importers', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/store/importers')>();
  return {
    ...actual,
    downloadSceneExport: (_scene: unknown, name: string, format: string) => {
      downloads.scenes.push({ name, format });
    },
  };
});

// Imported after the mocks are declared (vi.mock is hoisted above every import anyway).
import { useExportActions } from '../src/store/exportActions';
import { exportReady } from '../src/store/exportReady';
import { ProjectUiProvider } from '../src/store/projectUi';
import { StudioProvider, useStudio, type StudioContextValue } from '../src/store/workspaceStore';

// ---------------------------------------------------------------------------------------------
// The review's project: two independent XY tables, one straight-line fit each
// ---------------------------------------------------------------------------------------------

const XS = [1, 2, 3, 4, 5, 6, 7, 8];
const ys = (m: number) => XS.map((x) => m * x + (x % 2 ? 0.01 : -0.01));
const series = (m: number) => ({ id: 's', name: 'Drug', subcolumns: [ys(m)] });
/** Slope of the least-squares line through `ys(m)`: m minus the tilt of the ±0.01 zigzag. */
const slopeFor = (m: number) => m - 0.02 / 21;

function xyTable(id: string, m: number): XYTable {
  return {
    id,
    name: id,
    kind: 'xy',
    xFormat: 'numbers',
    xValues: XS,
    subcolumnFormat: 'replicates',
    subcolumnCount: 1,
    series: [series(m)],
    exclusions: [],
  } as XYTable;
}

function buildProject(id = 'race', mA = 1, mB = 2): SigCurveWorkspace {
  const w = createEmptyWorkspace({ id, name: 'Synthetic', now: '2026-01-01T00:00:00.000Z' });
  for (const [tableId, m] of [['A', mA], ['B', mB]] as const) {
    w.tables.push(xyTable(tableId, m));
    w.analyses.push({
      id: `fit${tableId}`,
      sourceId: tableId,
      name: `fit${tableId}`,
      enabled: true,
      spec: { kind: 'nonlinear_regression', equationId: 'linear', ciMethod: 'asymptotic' },
    } as SigCurveWorkspace['analyses'][number]);
    w.plots.push(
      createDefaultPlotSpec({ id: `p${tableId}`, name: `plot${tableId}`, sourceId: tableId, analysisIds: [`fit${tableId}`], kind: 'xy' }),
    );
  }
  w.layouts = [
    {
      ...createDefaultLayoutSpec({ id: 'L', name: 'Figure', widthMm: 174, heightMm: 72 }),
      panels: w.plots.map((p, i) => ({ id: `panel${i}`, plotId: p.id, xMm: 4 + i * 84, yMm: 4, widthMm: 80, heightMm: 62 })),
    },
  ];
  return w;
}

const slopeOf = (result: AnalysisResult | undefined): number | undefined =>
  (result as { fits?: Array<{ parameters: Array<{ name: string; value: number }> }> } | undefined)?.fits?.[0]?.parameters.find(
    (p) => p.name === 'Slope',
  )?.value;

const slopes = (snapshot: ComputedWorkspaceSnapshot) => ({
  fitA: slopeOf(snapshot.results.fitA),
  fitB: slopeOf(snapshot.results.fitB),
});

/** What a clean, from-scratch calculation of this project gives. */
const cleanSlopes = (workspace: SigCurveWorkspace) => slopes(evaluateWorkspace(workspace, { generateMethods: true }).snapshot);

/** The fitted slope of `analysisId` as written in the figure's source-data workbook (read back from the XLSX bytes). */
function workbookSlope(workspace: SigCurveWorkspace, snapshot: ComputedWorkspaceSnapshot | undefined, analysisId: string): number {
  const out = buildFigureSourceData({ ...workspace, computedSnapshot: snapshot }, 'L');
  const rows = readXlsxWorkbook(out.bytes).sheets.flatMap((sheet) => sheet.rows);
  // "Curve fits (linked analyses)" rows: Analysis, Data set, Model, Parameter, Best-fit value, SE, …
  const row = rows.find((r) => r[0] === analysisId && r[3] === 'Slope');
  if (!row) throw new Error(`no Slope row for ${analysisId} in the source-data workbook`);
  return row[4] as number;
}

/** Table A feeds a log10 transform; a second fit runs on the transformed table, drawn as a third panel. */
function buildChainProject(): SigCurveWorkspace {
  const w = buildProject('chain', 1, 2);
  w.transforms.push({
    id: 'T',
    name: 'log A',
    sourceId: 'A',
    enabled: true,
    steps: [{ id: 'step1', kind: 'log10', target: 'y' }],
  } as SigCurveWorkspace['transforms'][number]);
  w.analyses.push({
    id: 'fitT',
    sourceId: 'T',
    name: 'fitT',
    enabled: true,
    spec: { kind: 'nonlinear_regression', equationId: 'linear', ciMethod: 'asymptotic' },
  } as SigCurveWorkspace['analyses'][number]);
  w.plots.push(createDefaultPlotSpec({ id: 'pT', name: 'plotT', sourceId: 'T', analysisIds: ['fitT'], kind: 'xy' }));
  w.layouts = [
    {
      ...w.layouts[0]!,
      heightMm: 140,
      panels: [...w.layouts[0]!.panels, { id: 'panel2', plotId: 'pT', xMm: 4, yMm: 72, widthMm: 80, heightMm: 62 }],
    },
  ];
  return w;
}

// ---------------------------------------------------------------------------------------------
// Mounting the real provider
// ---------------------------------------------------------------------------------------------

/** The least of a browser the provider and React DOM touch when nothing but `null` is rendered. */
function installBrowserStandIn() {
  const noop = () => {};
  const fakeDocument: Record<string, unknown> = {
    nodeType: 9,
    addEventListener: noop,
    removeEventListener: noop,
    activeElement: null,
    body: null,
    title: '',
    documentElement: { setAttribute: noop, style: {} },
  };
  class FakeIFrame {}
  let timerId = 0;
  const fakeWindow: Record<string, unknown> = {
    document: fakeDocument,
    HTMLIFrameElement: FakeIFrame,
    addEventListener: noop,
    removeEventListener: noop,
    // Toast and autosave timers never fire: nothing in these tests may depend on wall-clock time.
    setTimeout: () => ++timerId,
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
  // No cross-tab hand-off channel and no on-disk backups in these tests.
  vi.stubGlobal('BroadcastChannel', undefined);
  vi.stubGlobal('indexedDB', undefined);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const container = {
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
  };
  return container as unknown as Element;
}

interface Mounted {
  /** The provider's current value, as any component reading `useStudio()` sees it. */
  readonly studio: StudioContextValue;
  readonly actions: ReturnType<typeof useExportActions>;
  /** Every provider value seen by a render, in order. */
  readonly renders: StudioContextValue[];
  root: Root;
}

let mounted: Mounted | null = null;

async function mount(initialWorkspace: SigCurveWorkspace): Promise<Mounted> {
  const container = installBrowserStandIn();
  let studio: StudioContextValue | null = null;
  let actions: ReturnType<typeof useExportActions> | null = null;
  const renders: StudioContextValue[] = [];
  function Probe(): ReactNode {
    studio = useStudio();
    actions = useExportActions();
    renders.push(studio);
    return null;
  }
  const root = createRoot(container);
  await act(async () => {
    root.render(
      createElement(
        StudioProvider,
        { initialWorkspace, children: createElement(ProjectUiProvider, { disableStartupWelcome: true, children: createElement(Probe) }) },
      ),
    );
  });
  mounted = {
    get studio() {
      if (!studio) throw new Error('provider did not render');
      return studio;
    },
    get actions() {
      if (!actions) throw new Error('provider did not render');
      return actions;
    },
    renders,
    root,
  };
  return mounted;
}

/** One user action, flushed, with the calculation it started (if any) handed to the compute client. */
const user = (fn: () => void) => act(async () => void fn());

const editTable = (m: Mounted, tableId: string, slope: number) =>
  user(() => m.studio.updateTable(tableId, (t) => ({ ...(t as XYTable), series: [series(slope)] }) as DataTable, 'test'));

const openJobs = () => jobs.filter((j) => !j.settled);

/** Deliver the oldest outstanding reply (a worker answers in the order it was asked). */
async function deliverNext(): Promise<Job> {
  const job = openJobs()[0];
  if (!job) throw new Error('no calculation is outstanding');
  await act(async () => job.release());
  return job;
}

/** Let every calculation finish, including any the store starts in response to a reply. */
async function settle(): Promise<number> {
  let delivered = 0;
  while (openJobs().length > 0) {
    await deliverNext();
    if (++delivered > 50) throw new Error('the store keeps starting calculations');
  }
  return delivered;
}

/**
 * Everything the store shows equals a clean, from-scratch calculation of the project it holds:
 * every analysis result (not only the slopes), derived tables, checks, Methods text and errors.
 */
function expectDisplayedResultsAreCurrent(m: Mounted) {
  const { studio } = m;
  expect(studio.computing).toBe(false);
  expect(studio.snapshot.pending).toBeFalsy();
  expectMatchesCleanCalculation(studio);
  return slopes(studio.snapshot);
}

function expectMatchesCleanCalculation(studio: Pick<StudioContextValue, 'workspace' | 'snapshot' | 'resolvedTables' | 'analysisErrors'>) {
  const clean = evaluateWorkspace(studio.workspace, { generateMethods: true });
  const shown = slopes(studio.snapshot);
  const expected = slopes(clean.snapshot);
  if (expected.fitA === undefined) expect(shown.fitA).toBeUndefined();
  else expect(shown.fitA).toBeCloseTo(expected.fitA, 10);
  if (expected.fitB === undefined) expect(shown.fitB).toBeUndefined();
  else expect(shown.fitB).toBeCloseTo(expected.fitB, 10);
  expect(studio.snapshot.results).toEqual(clean.snapshot.results);
  expect(studio.snapshot.derivedTables).toEqual(clean.snapshot.derivedTables);
  expect(studio.snapshot.diagnostics).toEqual(clean.snapshot.diagnostics);
  expect(studio.snapshot.methodsParagraphs).toEqual(clean.snapshot.methodsParagraphs);
  // The data the grid and graphs read: the project's own tables plus the derived ones.
  expect(studio.resolvedTables).toEqual(clean.resolvedTables);
  expect(studio.analysisErrors).toEqual(clean.errors);
}

/**
 * Nothing the provider ever handed to the UI was presented as current while belonging to older
 * data: every rendered value is either flagged (computing / pending) or equals a clean calculation.
 */
function expectNoRenderShowedStaleResultsAsCurrent(m: Mounted) {
  let last: StudioContextValue | null = null;
  for (const seen of m.renders) {
    if (seen.snapshot.pending || seen.computing) continue;
    // Same results over the same inputs as the render just checked: nothing new to compare.
    if (
      last &&
      last.snapshot === seen.snapshot &&
      last.workspace.tables === seen.workspace.tables &&
      last.workspace.transforms === seen.workspace.transforms &&
      last.workspace.analyses === seen.workspace.analyses
    ) {
      continue;
    }
    last = seen;
    const clean = evaluateWorkspace(seen.workspace, { generateMethods: true });
    expect(seen.snapshot.results).toEqual(clean.snapshot.results);
    expect(seen.snapshot.derivedTables).toEqual(clean.snapshot.derivedTables);
  }
}

beforeEach(() => {
  jobs.length = 0;
  compute.latestJobId = 0;
  compute.nextJobId = 1;
  compute.useRealClient = false;
  downloads.scenes.length = 0;
});

async function unmount() {
  if (mounted) {
    const { root } = mounted;
    await act(async () => root.unmount());
    mounted = null;
  }
  vi.unstubAllGlobals();
}

afterEach(async () => {
  try {
    // Holds for every scenario in this file, whatever else it asserts.
    if (mounted) expectNoRenderShowedStaleResultsAsCurrent(mounted);
  } finally {
    await unmount();
  }
});

// ---------------------------------------------------------------------------------------------

describe('stale results after quick edits to two tables (real StudioProvider, controlled compute replies)', () => {
  it('starts from a clean calculation of both fits', async () => {
    const m = await mount(buildProject());
    expect(jobs).toHaveLength(0);
    const shown = expectDisplayedResultsAreCurrent(m);
    expect(shown.fitA).toBeCloseTo(slopeFor(1), 10);
    expect(shown.fitB).toBeCloseTo(slopeFor(2), 10);
    expect(shown.fitA).toBeCloseTo(0.99905, 5); // the review's starting slope
  });

  it('edit A, then B before A is calculated: both fits match a clean calculation', async () => {
    const m = await mount(buildProject());
    await editTable(m, 'A', 3);
    expect(openJobs()).toHaveLength(1); // A's calculation is with the worker
    await editTable(m, 'B', 7);
    expect(m.studio.computing).toBe(true);

    await settle();

    const shown = expectDisplayedResultsAreCurrent(m);
    expect(shown.fitA).toBeCloseTo(slopeFor(3), 10); // the review saw 0.99905 here
    expect(shown.fitB).toBeCloseTo(slopeFor(7), 10);
    expect(shown.fitA).toBeCloseTo(2.99905, 5);
  });

  it('edit B, then A before B is calculated: both fits match a clean calculation', async () => {
    const m = await mount(buildProject());
    await editTable(m, 'B', 7);
    expect(openJobs()).toHaveLength(1);
    await editTable(m, 'A', 3);

    await settle();

    const shown = expectDisplayedResultsAreCurrent(m);
    expect(shown.fitA).toBeCloseTo(slopeFor(3), 10);
    expect(shown.fitB).toBeCloseTo(slopeFor(7), 10);
  });

  it('both edits in one tick, before any calculation has started', async () => {
    const m = await mount(buildProject());
    await user(() => {
      m.studio.updateTable('A', (t) => ({ ...(t as XYTable), series: [series(3)] }) as DataTable, 'test');
      m.studio.updateTable('B', (t) => ({ ...(t as XYTable), series: [series(7)] }) as DataTable, 'test');
    });
    await settle();
    const shown = expectDisplayedResultsAreCurrent(m);
    expect(shown.fitA).toBeCloseTo(slopeFor(3), 10);
    expect(shown.fitB).toBeCloseTo(slopeFor(7), 10);
  });

  it('three rapid rounds of A then B (the review\'s sequence): current after every round', async () => {
    const m = await mount(buildProject());
    for (let i = 0; i < 3; i++) {
      await editTable(m, 'A', 3 + i);
      await editTable(m, 'B', 7 + i);
      await settle();
      const shown = expectDisplayedResultsAreCurrent(m);
      // The review: the first slope stayed at 0.99905 while a clean calculation gave 2.99905, 3.99905, 4.99905.
      expect(shown.fitA).toBeCloseTo(slopeFor(3 + i), 10);
      expect(shown.fitB).toBeCloseTo(slopeFor(7 + i), 10);
    }
    expect(slopes(m.studio.snapshot).fitA).toBeCloseTo(4.99905, 5);
  });

  it('three rapid rounds with no pause at all, replies arriving between the edits', async () => {
    const m = await mount(buildProject());
    await editTable(m, 'A', 3);
    await editTable(m, 'B', 7);
    await deliverNext(); // reply for the first edit arrives after the second edit
    await editTable(m, 'A', 4);
    await deliverNext();
    await editTable(m, 'B', 8);
    await editTable(m, 'A', 5);
    await deliverNext();
    await editTable(m, 'B', 9);

    await settle();

    const shown = expectDisplayedResultsAreCurrent(m);
    expect(shown.fitA).toBeCloseTo(slopeFor(5), 10);
    expect(shown.fitB).toBeCloseTo(slopeFor(9), 10);
  });

  it('a calculation that finishes between two edits is used, and the next edit builds on it', async () => {
    const m = await mount(buildProject());
    await editTable(m, 'A', 10);
    await settle();
    await editTable(m, 'B', 11);
    await settle();
    const shown = expectDisplayedResultsAreCurrent(m);
    expect(shown.fitA).toBeCloseTo(slopeFor(10), 10);
    expect(shown.fitB).toBeCloseTo(slopeFor(11), 10);
  });

  it('never shows results as current while they belong to older data', async () => {
    const m = await mount(buildProject());
    await editTable(m, 'A', 3);
    await editTable(m, 'B', 7);
    await deliverNext();
    await editTable(m, 'A', 4);
    await settle();
    expectNoRenderShowedStaleResultsAsCurrent(m);
    expect(m.renders.some((seen) => seen.snapshot.pending)).toBe(true);
    expect(m.renders.some((seen) => !seen.snapshot.pending && !seen.computing)).toBe(true);
  });

  it('a reply and the next edit landing in the same tick', async () => {
    const m = await mount(buildProject());
    await editTable(m, 'A', 3);
    const first = openJobs()[0]!;
    await act(async () => {
      first.release();
      m.studio.updateTable('B', (t) => ({ ...(t as XYTable), series: [series(7)] }) as DataTable, 'test');
    });
    await settle();
    const shown = expectDisplayedResultsAreCurrent(m);
    expect(shown.fitA).toBeCloseTo(slopeFor(3), 10);
    expect(shown.fitB).toBeCloseTo(slopeFor(7), 10);

    // And the other way round: the edit first, the reply right behind it.
    await editTable(m, 'A', 4);
    const second = openJobs()[0]!;
    await act(async () => {
      m.studio.updateTable('B', (t) => ({ ...(t as XYTable), series: [series(8)] }) as DataTable, 'test');
      second.release();
    });
    await settle();
    const after = expectDisplayedResultsAreCurrent(m);
    expect(after.fitA).toBeCloseTo(slopeFor(4), 10);
    expect(after.fitB).toBeCloseTo(slopeFor(8), 10);
  });

  it('asks for one calculation at a time and names every table edited since the last finished calculation', async () => {
    const m = await mount(buildProject());
    await editTable(m, 'A', 3);
    await editTable(m, 'B', 7);
    expect(openJobs()).toHaveLength(1); // B waits for A's reply instead of racing it
    expect(jobs[0]!.options.dirtyNodeIds).toEqual(['A']);
    await deliverNext(); // A's reply is for a project that has moved on: not shown
    expect(m.studio.computing).toBe(true);
    expect(slopes(m.studio.snapshot).fitA).toBeCloseTo(slopeFor(1), 10);
    expect(m.studio.snapshot.pending).toBe(true);
    expect(openJobs()).toHaveLength(1);
    // A's reply is not shown but is the follow-up's base, so only B is calculated again.
    expect([...jobs[1]!.options.dirtyNodeIds!].sort()).toEqual(['B']);
    expect(jobs[1]!.workspace).toBe(m.studio.workspace);
    await settle();
    expectDisplayedResultsAreCurrent(m);
    expect(jobs).toHaveLength(2);
  });

  it('the real compute client (in-thread path) through the same provider', async () => {
    compute.useRealClient = true;
    const m = await mount(buildProject());
    for (let i = 0; i < 3; i++) {
      await user(() => {
        m.studio.updateTable('A', (t) => ({ ...(t as XYTable), series: [series(3 + i)] }) as DataTable, 'test');
        m.studio.updateTable('B', (t) => ({ ...(t as XYTable), series: [series(7 + i)] }) as DataTable, 'test');
      });
      const shown = expectDisplayedResultsAreCurrent(m);
      expect(shown.fitA).toBeCloseTo(slopeFor(3 + i), 10);
      expect(shown.fitB).toBeCloseTo(slopeFor(7 + i), 10);
    }
    await editTable(m, 'A', 10);
    await editTable(m, 'B', 11);
    await user(() => m.studio.updatePlot('pA', (p) => ({ ...p, errorBar: 'sem' }), 'Style'));
    await user(() => m.studio.undo());
    await user(() => m.studio.undo());
    const shown = expectDisplayedResultsAreCurrent(m);
    expect(shown.fitA).toBeCloseTo(slopeFor(10), 10);
    expect(shown.fitB).toBeCloseTo(slopeFor(9), 10);
    expect(jobs).toHaveLength(0);
  });
});

describe('transforms, analysis settings and analyses that cannot be computed', () => {
  it('a derived table and the fit on it follow an edit made just before an edit to another table', async () => {
    const m = await mount(buildChainProject());
    const before = slopeOf(m.studio.snapshot.results.fitT);
    expect(before).toBeTypeOf('number');
    expect(m.studio.resolvedTables.T).toBeDefined();

    await editTable(m, 'A', 3);
    await editTable(m, 'B', 7);
    await settle();

    expectDisplayedResultsAreCurrent(m);
    // log10(3x) = log10(x) + log10(3): same slope, every derived Y moved.
    const derivedY = (m.studio.resolvedTables.T as XYTable).series[0]!.subcolumns[0]![0] as number;
    expect(derivedY).toBeCloseTo(Math.log10(3.01), 10);
    expect(slopeOf(m.studio.snapshot.results.fitT)).toBeCloseTo(
      slopeOf(evaluateWorkspace(m.studio.workspace).snapshot.results.fitT)!,
      10,
    );
  });

  it('an edit to the transform, then to its source table, then to the other table, none calculated in between', async () => {
    const m = await mount(buildChainProject());
    await user(() => m.studio.updateTransform('T', (t) => ({ ...t, steps: [{ id: 'step1', kind: 'ln', target: 'y' }] }) as typeof t));
    await editTable(m, 'A', 3);
    await editTable(m, 'B', 7);
    await settle();
    expectDisplayedResultsAreCurrent(m);
    const derivedY = (m.studio.resolvedTables.T as XYTable).series[0]!.subcolumns[0]![0] as number;
    expect(derivedY).toBeCloseTo(Math.log(3.01), 10);
  });

  it('a change to one fit\'s settings followed at once by an edit to the other table', async () => {
    const m = await mount(buildProject());
    await user(() => m.studio.updateAnalysisSpec('fitA', (spec) => ({ ...spec, confidenceLevel: 0.99 }) as unknown as typeof spec));
    await editTable(m, 'B', 7);
    await settle();
    expectDisplayedResultsAreCurrent(m);
    // And the other order.
    await editTable(m, 'A', 3);
    await user(() => m.studio.updateAnalysisSpec('fitB', (spec) => ({ ...spec, confidenceLevel: 0.9 }) as unknown as typeof spec));
    await settle();
    const shown = expectDisplayedResultsAreCurrent(m);
    expect(shown.fitA).toBeCloseTo(slopeFor(3), 10);
  });

  it('a fit that can no longer be computed shows its error, not its previous result', async () => {
    const m = await mount(buildProject());
    // Every Y of table A removed: nothing left to fit.
    await user(() =>
      m.studio.updateTable('A', (t) => ({ ...(t as XYTable), series: [{ id: 's', name: 'Drug', subcolumns: [XS.map(() => null)] }] }) as DataTable, 'test'),
    );
    await editTable(m, 'B', 7);
    await settle();
    expectDisplayedResultsAreCurrent(m);
    expect(m.studio.snapshot.results.fitA).toBeUndefined();
    expect(m.studio.analysisErrors.fitA).toBeTypeOf('string');
    expect(slopes(m.studio.snapshot).fitB).toBeCloseTo(slopeFor(7), 10);

    // Data back, another table edited straight after: the error goes and the fit is fresh.
    await editTable(m, 'A', 4);
    await editTable(m, 'B', 8);
    await settle();
    const shown = expectDisplayedResultsAreCurrent(m);
    expect(shown.fitA).toBeCloseTo(slopeFor(4), 10);
    expect(m.studio.analysisErrors.fitA).toBeUndefined();
  });

  it('the error of a transform goes away once the transform works again', async () => {
    const m = await mount(buildChainProject());
    await user(() => m.studio.updateTransform('T', (t) => ({ ...t, sourceId: 'no-such-table' })));
    await settle();
    expect(m.studio.analysisErrors.T).toContain('Missing upstream source');
    expect(m.studio.analysisErrors.fitT).toBeTypeOf('string');
    expect(m.studio.resolvedTables.T).toBeUndefined();

    await user(() => m.studio.updateTransform('T', (t) => ({ ...t, sourceId: 'A' })));
    await settle();

    // Recalculated and fine again: table, fit, and no error left behind for either.
    expect(m.studio.resolvedTables.T).toBeDefined();
    expect(slopeOf(m.studio.snapshot.results.fitT)).toBeTypeOf('number');
    expect(m.studio.analysisErrors.fitT).toBeUndefined();
    expect(m.studio.analysisErrors.T).toBeUndefined();
    expectDisplayedResultsAreCurrent(m);
  });

  it('deleting a table while its edit is being calculated leaves no result for it', async () => {
    const m = await mount(buildProject());
    await editTable(m, 'A', 3);
    await user(() => m.studio.deleteTable('A'));
    await editTable(m, 'B', 7);
    await settle();
    expectDisplayedResultsAreCurrent(m);
    expect(m.studio.snapshot.results.fitA).toBeUndefined();
    expect(m.studio.resolvedTables.A).toBeUndefined();
    expect(slopes(m.studio.snapshot).fitB).toBeCloseTo(slopeFor(7), 10);
  });
});

describe('undo, redo and replacing the project while a calculation is running', () => {
  it('an edit followed at once by undo shows the results of the restored data', async () => {
    const m = await mount(buildProject());
    await editTable(m, 'A', 3);
    expect(openJobs()).toHaveLength(1);
    await user(() => m.studio.undo());
    expect(m.studio.workspace.tables.find((t) => t.id === 'A')).toEqual(xyTable('A', 1));

    await settle();

    const shown = expectDisplayedResultsAreCurrent(m);
    expect(shown.fitA).toBeCloseTo(slopeFor(1), 10);
    expect(shown.fitB).toBeCloseTo(slopeFor(2), 10);
  });

  it('edit A, edit B, undo B while A is still being calculated', async () => {
    const m = await mount(buildProject());
    await editTable(m, 'A', 3);
    await editTable(m, 'B', 7);
    await user(() => m.studio.undo());

    await settle();

    const shown = expectDisplayedResultsAreCurrent(m);
    expect(shown.fitA).toBeCloseTo(slopeFor(3), 10);
    expect(shown.fitB).toBeCloseTo(slopeFor(2), 10);
  });

  it('undo then redo with no pause, then another table edited on top', async () => {
    const m = await mount(buildProject());
    await editTable(m, 'A', 3);
    await settle();
    await user(() => m.studio.undo());
    await user(() => m.studio.redo());
    await editTable(m, 'B', 7);

    await settle();

    const shown = expectDisplayedResultsAreCurrent(m);
    expect(shown.fitA).toBeCloseTo(slopeFor(3), 10);
    expect(shown.fitB).toBeCloseTo(slopeFor(7), 10);
  });

  it('replacing the project while a calculation runs shows only the new project\'s results', async () => {
    const m = await mount(buildProject());
    await editTable(m, 'A', 3);
    expect(openJobs()).toHaveLength(1);
    // Same table and analysis ids, different numbers: an old result kept by id would show.
    const other = buildProject('other', 20, 30);
    await user(() => m.studio.replaceWorkspace(other));
    expect(m.studio.workspace.id).toBe('other');

    await settle();

    const shown = expectDisplayedResultsAreCurrent(m);
    expect(shown.fitA).toBeCloseTo(slopeFor(20), 10);
    expect(shown.fitB).toBeCloseTo(slopeFor(30), 10);
  });

  it('an edit to the new project right after replacing it does not reuse the old project\'s fits', async () => {
    const m = await mount(buildProject());
    await editTable(m, 'A', 3);
    await user(() => m.studio.replaceWorkspace(buildProject('other', 20, 30)));
    await editTable(m, 'B', 31); // before the new project's first calculation is back

    await settle();

    const shown = expectDisplayedResultsAreCurrent(m);
    expect(shown.fitA).toBeCloseTo(slopeFor(20), 10);
    expect(shown.fitB).toBeCloseTo(slopeFor(31), 10);

    // And the next single-table edit builds on the new project's accepted results.
    await editTable(m, 'B', 32);
    await settle();
    const after = expectDisplayedResultsAreCurrent(m);
    expect(after.fitA).toBeCloseTo(slopeFor(20), 10);
    expect(after.fitB).toBeCloseTo(slopeFor(32), 10);
  });

  it('a replacement project that carries saved results of other data is recalculated', async () => {
    const m = await mount(buildProject());
    const other = buildProject('other', 20, 30);
    // Saved results that do not belong to this data (as after an edit outside the app).
    const carried: SigCurveWorkspace = { ...other, computedSnapshot: evaluateWorkspace(buildProject('x', 50, 60)).snapshot };
    await editTable(m, 'A', 3);
    await user(() => m.studio.replaceWorkspace(carried));
    // Until the new project is calculated, what it shows is flagged as not current.
    expect(m.studio.snapshot.pending).toBe(true);

    await settle();

    const shown = expectDisplayedResultsAreCurrent(m);
    expect(shown.fitA).toBeCloseTo(slopeFor(20), 10);
    expect(shown.fitB).toBeCloseTo(slopeFor(30), 10);
  });
});

describe('a calculation that fails or is edited around', () => {
  it('after a failed calculation the next edit recalculates everything, not just its own table', async () => {
    const m = await mount(buildProject());
    await editTable(m, 'A', 3);
    await act(async () => openJobs()[0]!.crash('Compute worker crashed'));
    // Nothing current to show: flagged, and said so.
    expect(m.studio.computing).toBe(false);
    expect(m.studio.snapshot.pending).toBe(true);
    expect(m.studio.toast).toContain('Compute worker crashed');

    await editTable(m, 'B', 7);
    await settle();

    const shown = expectDisplayedResultsAreCurrent(m);
    expect(shown.fitA).toBeCloseTo(slopeFor(3), 10); // A's edit was never calculated before
    expect(shown.fitB).toBeCloseTo(slopeFor(7), 10);
  });

  it('a failed calculation followed by one that works, with an edit in between', async () => {
    const m = await mount(buildProject());
    await editTable(m, 'A', 3);
    await editTable(m, 'B', 7);
    await act(async () => openJobs()[0]!.crash('Compute worker crashed'));
    await settle();
    const shown = expectDisplayedResultsAreCurrent(m);
    expect(shown.fitA).toBeCloseTo(slopeFor(3), 10);
    expect(shown.fitB).toBeCloseTo(slopeFor(7), 10);
  });

  it('a graph style change while a table edit is being calculated does not lose that edit', async () => {
    const m = await mount(buildProject());
    await editTable(m, 'A', 3);
    await user(() => m.studio.updatePlot('pB', (p) => ({ ...p, errorBar: 'sem' }), 'Style'));
    await editTable(m, 'B', 7);
    await user(() => m.studio.updatePlot('pA', (p) => ({ ...p, errorBar: 'sem' }), 'Style'));

    await settle();

    const shown = expectDisplayedResultsAreCurrent(m);
    expect(shown.fitA).toBeCloseTo(slopeFor(3), 10);
    expect(shown.fitB).toBeCloseTo(slopeFor(7), 10);
  });

  it('moving a figure panel while a table edit is being calculated does not lose that edit', async () => {
    const m = await mount(buildProject());
    await editTable(m, 'A', 3);
    await user(() =>
      m.studio.updateLayout('L', (l) => ({ ...l, panels: l.panels.map((p, i) => (i ? p : { ...p, xMm: 6 })) }), 'Move'),
    );
    expect(m.studio.computing).toBe(true); // A is still being calculated
    await editTable(m, 'B', 7);
    await user(() =>
      m.studio.updateLayout('L', (l) => ({ ...l, panels: l.panels.map((p, i) => (i ? p : { ...p, xMm: 8 })) }), 'Move'),
    );

    await settle();

    const shown = expectDisplayedResultsAreCurrent(m);
    expect(shown.fitA).toBeCloseTo(slopeFor(3), 10);
    expect(shown.fitB).toBeCloseTo(slopeFor(7), 10);
    expect(m.studio.workspace.layouts[0]!.panels[0]!.xMm).toBe(8);
  });

  it('a style change and a panel move on their own leave current results current', async () => {
    const m = await mount(buildProject());
    await editTable(m, 'A', 3);
    await settle();
    const before = m.studio.snapshot.results.fitA;

    await user(() => m.studio.updatePlot('pA', (p) => ({ ...p, errorBar: 'sem' }), 'Style'));
    await settle();
    expectDisplayedResultsAreCurrent(m);
    expect(m.studio.snapshot.results.fitA).toEqual(before);

    const asked = jobs.length;
    await user(() =>
      m.studio.updateLayout('L', (l) => ({ ...l, panels: l.panels.map((p, i) => (i ? p : { ...p, xMm: 6 })) }), 'Move'),
    );
    expect(jobs).toHaveLength(asked); // a move asks for no calculation
    expect(m.studio.computing).toBe(false);
    expectDisplayedResultsAreCurrent(m);
  });
});

describe('seeded sequences of edits, undo, style changes, moves, project replacement, replies and failures', () => {
  /** Small deterministic generator (mulberry32): the same sequences on every run. */
  function generator(seed: number) {
    let a = seed >>> 0;
    return () => {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  async function runSequence(seed: number, steps: number): Promise<string[]> {
    const random = generator(seed);
    const pick = (n: number) => Math.floor(random() * n);
    const m = await mount(buildProject(`seq${seed}`));
    const log: string[] = [];
    try {
      for (let step = 0; step < steps; step++) {
        const roll = pick(100);
        if (roll < 22) {
          const slope = 1 + pick(20);
          log.push(`A=${slope}`);
          await editTable(m, 'A', slope);
        } else if (roll < 44) {
          const slope = 1 + pick(20);
          log.push(`B=${slope}`);
          await editTable(m, 'B', slope);
        } else if (roll < 52) {
          log.push('style');
          await user(() => m.studio.updatePlot(pick(2) ? 'pA' : 'pB', (p) => ({ ...p, errorBar: p.errorBar === 'sem' ? 'sd' : 'sem' }), 'Style'));
        } else if (roll < 60) {
          const x = 4 + pick(10);
          log.push(`move=${x}`);
          await user(() => m.studio.updateLayout('L', (l) => ({ ...l, panels: l.panels.map((p, i) => (i ? p : { ...p, xMm: x })) }), 'Move'));
        } else if (roll < 68) {
          log.push('undo');
          await user(() => m.studio.undo());
        } else if (roll < 73) {
          log.push('redo');
          await user(() => m.studio.redo());
        } else if (roll < 77) {
          const level = pick(2) ? 0.99 : 0.9;
          log.push(`ci=${level}`);
          await user(() => m.studio.updateAnalysisSpec(pick(2) ? 'fitA' : 'fitB', (spec) => ({ ...spec, confidenceLevel: level }) as unknown as typeof spec));
        } else if (roll < 80) {
          const a = 1 + pick(20);
          const b = 1 + pick(20);
          log.push(`replace(${a},${b})`);
          await user(() => m.studio.replaceWorkspace(buildProject(`seq${seed}-${step}`, a, b)));
        } else if (roll < 96) {
          if (openJobs().length > 0) {
            log.push('reply');
            await deliverNext();
          }
        } else if (openJobs().length > 0) {
          log.push('crash');
          await act(async () => openJobs()[0]!.crash('Compute worker crashed'));
        }
        expect(openJobs().length, `one calculation at a time (seed ${seed}: ${log.join(' ')})`).toBeLessThanOrEqual(1);
        // Whatever is shown as current at any point must be current.
        if (!m.studio.computing && !m.studio.snapshot.pending) expectMatchesCleanCalculation(m.studio);
      }
      await settle();
      if (m.studio.snapshot.pending) {
        // Left in the failed state by a crash: the next edit must bring everything back.
        expect(m.studio.computing).toBe(false);
        log.push('A=21');
        await editTable(m, 'A', 21);
        await settle();
      }
      expectDisplayedResultsAreCurrent(m);
      expectNoRenderShowedStaleResultsAsCurrent(m);
    } catch (error) {
      throw new Error(`seed ${seed}: ${log.join(' ')}\n${error instanceof Error ? error.message : String(error)}`);
    } finally {
      await unmount();
      jobs.length = 0;
    }
    return log;
  }

  it('120 sequences of 16 steps: results shown as current are always those of a clean calculation', async () => {
    const seen = new Set<string>();
    for (let seed = 1; seed <= 120; seed++) {
      for (const action of await runSequence(seed, 16)) seen.add(action.replace(/[=(].*/, ''));
    }
    // The generator did exercise every kind of step.
    expect([...seen].sort()).toEqual(['A', 'B', 'ci', 'crash', 'move', 'redo', 'replace', 'reply', 'style', 'undo']);
  }, 240_000);
});

describe('exports while results are not current', () => {
  it('flags the snapshot as pending and refuses graph and figure exports until the calculation is back', async () => {
    const m = await mount(buildProject());
    await user(() => m.studio.setSelection('graphs', 'pA'));
    await editTable(m, 'A', 3);

    // Being calculated: the numbers on screen are the old fit of new data.
    expect(m.studio.computing).toBe(true);
    expect(m.studio.snapshot.pending).toBe(true);
    expect(slopes(m.studio.snapshot).fitA).toBeCloseTo(slopeFor(1), 10);
    expect(cleanSlopes(m.studio.workspace).fitA).toBeCloseTo(slopeFor(3), 10);

    const said: string[] = [];
    expect(exportReady({ snapshot: m.studio.snapshot, computing: m.studio.computing, notify: (msg) => said.push(msg) })).toBe(false);
    expect(said).toEqual(['Calculating results. Please export again when the calculation finishes.']);

    await user(() => m.actions.exportGraph('svg'));
    await user(() => m.actions.exportFigure('pdf'));
    expect(downloads.scenes).toEqual([]);
    expect(m.studio.toast).toBe('Calculating results. Please export again when the calculation finishes.');

    await settle();

    expect(m.studio.snapshot.pending).toBeFalsy();
    expect(exportReady({ snapshot: m.studio.snapshot, computing: m.studio.computing, notify: (msg) => said.push(msg) })).toBe(true);
    await user(() => m.actions.exportGraph('svg'));
    await user(() => m.actions.exportFigure('pdf'));
    expect(downloads.scenes).toEqual([
      { name: 'plotA', format: 'svg' },
      { name: 'Figure', format: 'pdf' },
    ]);
  });

  it('refuses exports after a failed calculation, and allows them again once a calculation succeeds', async () => {
    const m = await mount(buildProject());
    await editTable(m, 'A', 3);
    await act(async () => openJobs()[0]!.crash('Compute worker crashed'));

    expect(m.studio.computing).toBe(false);
    expect(m.studio.snapshot.pending).toBe(true);
    const said: string[] = [];
    expect(exportReady({ snapshot: m.studio.snapshot, computing: m.studio.computing, notify: (msg) => said.push(msg) })).toBe(false);
    expect(said).toEqual(['Results are out of date. Recalculate before exporting.']);
    await user(() => m.actions.exportFigure('svg'));
    expect(downloads.scenes).toEqual([]);

    await editTable(m, 'B', 7);
    await settle();
    await user(() => m.actions.exportFigure('svg'));
    expect(downloads.scenes).toEqual([{ name: 'Figure', format: 'svg' }]);
  });

  it('exportReady refuses a pending snapshot even when nothing is being calculated', () => {
    const snapshot = evaluateWorkspace(buildProject()).snapshot;
    const said: string[] = [];
    const notify = (msg: string) => void said.push(msg);
    expect(exportReady({ snapshot, computing: false, notify })).toBe(true);
    expect(exportReady({ snapshot: { ...snapshot, pending: true }, computing: false, notify })).toBe(false);
    expect(exportReady({ snapshot, computing: true, notify })).toBe(false);
    expect(said).toEqual([
      'Results are out of date. Recalculate before exporting.',
      'Calculating results. Please export again when the calculation finishes.',
    ]);
  });
});

describe('source-data workbook (buildFigureSourceData) against the store\'s state', () => {
  it('given the store\'s pending snapshot, writes the fresh fit, not the stale one on screen', async () => {
    const m = await mount(buildProject());
    await editTable(m, 'A', 3);

    const { workspace, snapshot } = m.studio;
    expect(snapshot.pending).toBe(true);
    expect(slopes(snapshot).fitA).toBeCloseTo(slopeFor(1), 10); // stale on screen

    // The review's "During one edit" row: first Y 3.01, workbook slope 0.99905, fresh fit 2.99905.
    expect(workbookSlope(workspace, snapshot, 'fitA')).toBeCloseTo(slopeFor(3), 10);
    expect(workbookSlope(workspace, snapshot, 'fitB')).toBeCloseTo(slopeFor(2), 10);
    expect(workbookSlope(workspace, snapshot, 'fitA')).toBeCloseTo(workbookSlope(workspace, undefined, 'fitA'), 12);

    await settle();
  });

  it('after three rapid rounds have finished, the workbook built from the store\'s snapshot holds the fresh fits', async () => {
    const m = await mount(buildProject());
    for (let i = 0; i < 3; i++) {
      await editTable(m, 'A', 3 + i);
      await editTable(m, 'B', 7 + i);
      await settle();
    }
    const { workspace, snapshot } = m.studio;
    expect(snapshot.pending).toBeFalsy();
    // The review's "After two more edits finished" row: first Y 5.01, workbook slope 2.99905, fresh fit 4.99905.
    expect((workspace.tables[0] as XYTable).series[0]!.subcolumns[0]![0]).toBeCloseTo(5.01, 10);
    expect(workbookSlope(workspace, snapshot, 'fitA')).toBeCloseTo(slopeFor(5), 10);
    expect(workbookSlope(workspace, snapshot, 'fitB')).toBeCloseTo(slopeFor(9), 10);
    expect(workbookSlope(workspace, snapshot, 'fitA')).toBeCloseTo(4.99905, 5);
  });

  it('a panel drawn from a transformed table: derived values and their fit are recalculated too', async () => {
    const m = await mount(buildChainProject());
    await editTable(m, 'A', 3);
    const { workspace, snapshot } = m.studio;
    expect(snapshot.pending).toBe(true);
    // On screen (stale): the transform of the old data.
    expect((snapshot.derivedTables.T as XYTable).series[0]!.subcolumns[0]![0]).toBeCloseTo(Math.log10(1.01), 10);

    const rows = readXlsxWorkbook(buildFigureSourceData({ ...workspace, computedSnapshot: snapshot }, 'L').bytes).sheets.flatMap((sheet) => sheet.rows);
    const derivedFirstRow = rows.filter((r) => r[0] === 1 && typeof r[1] === 'number').map((r) => r[1] as number);
    // First data row of each of the three panels: A (raw, edited), B (raw), T (derived from edited A).
    expect(derivedFirstRow).toHaveLength(3);
    expect(derivedFirstRow[0]).toBeCloseTo(3.01, 10);
    expect(derivedFirstRow[1]).toBeCloseTo(2.01, 10);
    expect(derivedFirstRow[2]).toBeCloseTo(Math.log10(3.01), 10);
    const clean = evaluateWorkspace(workspace).snapshot;
    expect(workbookSlope(workspace, snapshot, 'fitT')).toBeCloseTo(slopeOf(clean.results.fitT)!, 10);
    expect(workbookSlope(workspace, snapshot, 'fitA')).toBeCloseTo(slopeFor(3), 10);

    await settle();
    expect(workbookSlope(m.studio.workspace, m.studio.snapshot, 'fitT')).toBeCloseTo(slopeOf(clean.results.fitT)!, 10);
  });

  it('after a failed calculation the workbook is still built from a fresh calculation', async () => {
    const m = await mount(buildProject());
    await editTable(m, 'A', 3);
    await act(async () => openJobs()[0]!.crash('Compute worker crashed'));
    const { workspace, snapshot } = m.studio;
    expect(snapshot.pending).toBe(true);
    expect(slopes(snapshot).fitA).toBeCloseTo(slopeFor(1), 10);
    expect(workbookSlope(workspace, snapshot, 'fitA')).toBeCloseTo(slopeFor(3), 10);
  });

  it('a snapshot marked pending is never trusted: the workbook is the same as with no snapshot at all', () => {
    const before = buildProject('wb', 1, 2);
    const stale = evaluateWorkspace(before, { generateMethods: true }).snapshot;
    const after: SigCurveWorkspace = { ...before, tables: [xyTable('A', 3), before.tables[1]!] };

    // Trusted as given when not flagged (this is what made the review's workbook wrong) …
    expect(workbookSlope(after, stale, 'fitA')).toBeCloseTo(slopeFor(1), 10);
    // … recalculated when flagged.
    expect(workbookSlope(after, { ...stale, pending: true }, 'fitA')).toBeCloseTo(slopeFor(3), 10);
    expect(workbookSlope(after, { ...stale, pending: true }, 'fitB')).toBeCloseTo(slopeFor(2), 10);

    const rowsOf = (snapshot: ComputedWorkspaceSnapshot | undefined) =>
      readXlsxWorkbook(buildFigureSourceData({ ...after, computedSnapshot: snapshot }, 'L').bytes).sheets.map((s) => ({
        name: s.name,
        rows: s.rows,
      }));
    expect(rowsOf({ ...stale, pending: true })).toEqual(rowsOf(undefined));
    // The raw data rows follow the project either way.
    const firstY = rowsOf({ ...stale, pending: true })
      .flatMap((s) => s.rows)
      .find((r) => r[0] === 1 && typeof r[1] === 'number');
    expect(firstY?.[1]).toBeCloseTo(3.01, 10);
  });
});

// ---------------------------------------------------------------------------------------------
// Results that are not current reaching an export WITHOUT being refused or recalculated.
// These fail today; see the findings they are linked to in the review report.
// ---------------------------------------------------------------------------------------------

/** The text of every text file in a zip. */
const zipText = (bytes: Uint8Array) =>
  Object.entries(unzipSync(bytes))
    .filter(([name]) => /\.(json|md|html|txt|tex|csv)$/.test(name))
    .map(([, data]) => strFromU8(data))
    .join('\n');

/**
 * What the lab-notebook and AI-context exports write, given exactly what their dialogs pass in:
 * `{ ...s.workspace, computedSnapshot: s.snapshot }` (NotionModal.tsx:253, AssistantDrawer.tsx:295,
 * AgentHubModal.tsx:184). None of those handlers asks `exportReady` first.
 */
const exportersFedTheStoreSnapshot: Array<[string, (ws: SigCurveWorkspace) => string]> = [
  ['Notion Markdown report', (ws) => exportNotionMarkdown({ workspace: ws, title: 'Report' })],
  ['Obsidian note', (ws) => exportObsidianBundle(ws, { title: 'Report', plotId: 'pA', layoutId: 'L', includePng: false }).markdown],
  ['eLabFTW experiment', (ws) => exportElabFtwExperiment(ws, { title: 'Report', plotId: 'pA', layoutId: 'L' }).json],
  ['Overleaf LaTeX document', (ws) => exportOverleafLatex(ws, { title: 'Report', plotId: 'pA', layoutId: 'L' }).fullTex],
  ['RO-Crate .eln archive', (ws) => zipText(exportRoCrateElnArchive(ws, { title: 'Report', plotId: 'pA', layoutId: 'L', pngDpi: 72 }).bytes)],
  ['AI context pack', (ws) => buildAiSubscriptionContextPack(ws, { plotId: 'pA', tableId: 'A' }).prompt],
];

/** How these exports print table A's fitted slope (4 significant figures). */
const STALE_SLOPE_TEXT = 'Slope=0.9990';
const FRESH_SLOPE_TEXT = 'Slope=2.999';

describe('a snapshot flagged pending must not be exported by the notebook and AI-context exporters', () => {
  it('baseline: each of these exports prints the fit it is given, and recalculates or omits it when given none', () => {
    const before = buildProject('base', 1, 2);
    const after: SigCurveWorkspace = { ...before, tables: [xyTable('A', 3), before.tables[1]!] };
    const current = evaluateWorkspace(after, { generateMethods: true }).snapshot;
    const old = evaluateWorkspace(before, { generateMethods: true }).snapshot;
    for (const [name, run] of exportersFedTheStoreSnapshot) {
      const given = run({ ...after, computedSnapshot: current });
      expect(given, name).toContain(FRESH_SLOPE_TEXT);
      expect(given, name).not.toContain(STALE_SLOPE_TEXT);
      // Results of older data, not flagged: printed as given (so the flag is all that can stop them).
      expect(run({ ...after, computedSnapshot: old }), name).toContain(STALE_SLOPE_TEXT);
      // No results at all: never the old fit.
      expect(run({ ...after, computedSnapshot: undefined }), name).not.toContain(STALE_SLOPE_TEXT);
    }
  });

  it.each(exportersFedTheStoreSnapshot)('%s: no stale fit while a calculation is running', async (_name, run) => {
    const m = await mount(buildProject());
    await editTable(m, 'A', 3);
    const { workspace, snapshot } = m.studio;
    expect(snapshot.pending).toBe(true); // "These results belong to a prior revision and must not be exported."
    expect((workspace.tables[0] as XYTable).series[0]!.subcolumns[0]![0]).toBeCloseTo(3.01, 10);

    const text = run({ ...workspace, computedSnapshot: snapshot });

    // The fit of the data before the edit must not be written next to the edited data.
    expect(text).not.toContain(STALE_SLOPE_TEXT);
    await settle();

    // Once the calculation is back the same export carries the fresh fit.
    expect(run({ ...m.studio.workspace, computedSnapshot: m.studio.snapshot })).toContain(FRESH_SLOPE_TEXT);
  });

  it('none of them writes the stale fit after a calculation failed (nothing running, status bar reads Ready)', async () => {
    const m = await mount(buildProject());
    await editTable(m, 'A', 3);
    await act(async () => openJobs()[0]!.crash('Compute worker crashed'));
    const { workspace, snapshot, computing } = m.studio;
    // Nothing is running any more, and the results on hand are still those of the old data.
    expect(computing).toBe(false);
    expect(snapshot.pending).toBe(true);

    const wroteStaleFit = exportersFedTheStoreSnapshot
      .filter(([, run]) => run({ ...workspace, computedSnapshot: snapshot }).includes(STALE_SLOPE_TEXT))
      .map(([name]) => name);
    expect(wroteStaleFit).toEqual([]);
  });
});

describe('the project held by the store must not carry results of older data', () => {
  /**
   * "Copy AI Context Pack" in the command palette passes the store's project as it is
   * (CommandPalette.tsx:265), and the exporter trusts any results it finds on it.
   */
  const commandPaletteAiPack = (m: Mounted) =>
    buildAiSubscriptionContextPack(m.studio.workspace, { plotId: 'pA', tableId: 'A' }).prompt;

  it('after an instrument-style import (project arrives with its results) and a later edit', async () => {
    const m = await mount(buildProject());
    // Instrument importers hand over a project with `computedSnapshot` filled in (e.g. registry.ts:291).
    const imported = buildProject('imported', 1, 2);
    await user(() =>
      m.studio.replaceWorkspace({ ...imported, computedSnapshot: evaluateWorkspace(imported, { generateMethods: true }).snapshot }),
    );
    await settle();
    await editTable(m, 'A', 3);
    await settle();

    // On screen everything is current …
    const shown = expectDisplayedResultsAreCurrent(m);
    expect(shown.fitA).toBeCloseTo(slopeFor(3), 10);

    // … and so must be any results the project itself still carries.
    const carried = m.studio.workspace.computedSnapshot;
    if (carried) expect(slopeOf(carried.results.fitA)).toBeCloseTo(slopeFor(3), 10);
    const prompt = commandPaletteAiPack(m);
    expect(prompt).not.toContain(STALE_SLOPE_TEXT);
    expect(prompt).toContain(FRESH_SLOPE_TEXT);
  });

  it('after Auto-Analyze on another table and a later edit', async () => {
    const project = buildProject();
    project.tables.push({
      id: 'C',
      name: 'C',
      kind: 'column',
      columns: [
        { id: 'c1', name: 'Control', values: [1.1, 1.3, 0.9, 1.2, 1.0] },
        { id: 'c2', name: 'Treated', values: [2.1, 2.4, 1.9, 2.2, 2.0] },
      ],
      exclusions: [],
    } as unknown as DataTable);
    const m = await mount(project);
    await user(() => m.studio.runAutoAnalyze('C'));
    await settle();
    expect(m.studio.workspace.analyses.length).toBeGreaterThan(2); // Auto-Analyze added its test
    await editTable(m, 'A', 3);
    await settle();

    expect(slopes(m.studio.snapshot).fitA).toBeCloseTo(slopeFor(3), 10); // on screen: current
    expect(m.studio.computing).toBe(false);
    expect(m.studio.snapshot.pending).toBeFalsy();

    const carried = m.studio.workspace.computedSnapshot;
    if (carried) expect(slopeOf(carried.results.fitA)).toBeCloseTo(slopeFor(3), 10);
    const prompt = commandPaletteAiPack(m);
    expect(prompt).not.toContain(STALE_SLOPE_TEXT);
    expect(prompt).toContain(FRESH_SLOPE_TEXT);
  });
});
