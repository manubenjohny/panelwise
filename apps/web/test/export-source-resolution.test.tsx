/**
 * Exports must use the graph's own data source, and must not write results that
 * belong to an earlier revision of the project.
 *
 * The app is driven through its real store (`StudioProvider`), the real export
 * actions (`useExportActions`) and the real exporters. Only two edges are
 * replaced:
 *   - the compute worker client, by one whose jobs finish when the test says so
 *     (it still calls the real `evaluateWorkspace`);
 *   - the browser, by a small stand-in whose `<a download>` click records the
 *     file that would have been saved. Nothing sleeps or waits on a timer.
 *
 * Synthetic project used throughout: "Table A" (first, series ALPHA-ONLY,
 * slope 1) and "Table B" (second, series BETA-ONLY, slope 2), one straight-line
 * fit and one graph per table, and one figure holding both graphs.
 */
import { resolveObjectURL } from 'node:buffer';
import { strFromU8, unzipSync } from 'fflate';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createDefaultLayoutSpec,
  createDefaultPlotSpec,
  createEmptyWorkspace,
  evaluateWorkspace,
  type ComputedWorkspaceSnapshot,
  type SigCurveWorkspace,
  type XYTable,
} from '@sigcurve/stat-core';
import {
  buildAiSubscriptionContextPack,
  buildFigureSourceData,
  deserializeWorkspace,
  ejectToPythonScript,
  ejectToRScript,
  exportNotionMarkdown,
  exportObsidianBundle,
  exportReproducibleCodeBundle,
  exportRoCrateElnArchive,
  serializeWorkspace,
} from '@sigcurve/stat-data';
import { buildSceneForWorkspace } from '@sigcurve/mcp-server';

// ───────────────────────── controllable compute client ─────────────────────────

interface Job {
  workspace: SigCurveWorkspace;
  options: { previousSnapshot?: ComputedWorkspaceSnapshot; dirtyNodeIds?: string[] };
  settled: boolean;
  release: () => void;
  crash: (message: string) => void;
}

const compute = vi.hoisted(() => ({ jobs: [] as unknown[], manual: false }));
const jobs = compute.jobs as Job[];

vi.mock('../src/workers/computeClient', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/workers/computeClient')>();
  const core = await import('@sigcurve/stat-core');
  const run = (workspace: SigCurveWorkspace, options: Job['options']) => {
    const res = core.evaluateWorkspace(workspace, {
      previousSnapshot: options.previousSnapshot,
      dirtyNodeIds: options.dirtyNodeIds,
      generateMethods: true,
    });
    return {
      snapshot: res.snapshot,
      resolvedTables: res.resolvedTables,
      evaluatedTransformIds: res.evaluatedTransformIds,
      evaluatedAnalysisIds: res.evaluatedAnalysisIds,
      errors: res.errors,
      elapsedMs: 1,
    };
  };
  const evaluate = (workspace: SigCurveWorkspace, options: Job['options'] = {}) => {
    if (!compute.manual) return Promise.resolve(run(workspace, options));
    return new Promise((resolve, reject) => {
      const job: Job = {
        workspace,
        options,
        settled: false,
        release: () => {
          job.settled = true;
          resolve(run(workspace, options));
        },
        crash: (message) => {
          job.settled = true;
          reject(new Error(message));
        },
      };
      (compute.jobs as Job[]).push(job);
    });
  };
  return {
    ...actual,
    computeClient: { evaluate, runSelfTest: actual.computeClient.runSelfTest, dispose: () => {} },
  };
});

import { App } from '../src/App';
import { CodeEjectModal } from '../src/components/modals/CodeEjectModal';
import { codeExportRequest } from '../src/store/projectTree';
import { useExportActions } from '../src/store/exportActions';
import { ProjectUiProvider } from '../src/store/projectUi';
import { projectSavePayload } from '../src/store/projectFile';
import { StudioProvider, useStudio, type StudioContextValue } from '../src/store/workspaceStore';

// ───────────────────────────── synthetic project ─────────────────────────────

const XS = [1, 2, 3, 4, 5, 6, 7, 8];
const A_ONLY = 'ALPHA-ONLY';
const B_ONLY = 'BETA-ONLY';

function xy(id: string, name: string, seriesName: string, slope: number): XYTable {
  return {
    id,
    name,
    kind: 'xy',
    xFormat: 'numbers',
    xValues: XS,
    subcolumnFormat: 'replicates',
    subcolumnCount: 1,
    xTitle: `${name} dose`,
    yTitle: `${name} response`,
    series: [{ id: 's', name: seriesName, subcolumns: [XS.map((x) => slope * x + (x % 2 ? 0.01 : -0.01))] }],
    exclusions: [],
  } as XYTable;
}

function project(): SigCurveWorkspace {
  const w = createEmptyWorkspace({ id: 'w', name: 'Synthetic', now: '2026-01-01T00:00:00.000Z' });
  w.tables.push(xy('A', 'Table A', A_ONLY, 1), xy('B', 'Table B', B_ONLY, 2));
  for (const t of ['A', 'B']) {
    w.analyses.push({
      id: `fit${t}`,
      sourceId: t,
      name: `fit${t}`,
      enabled: true,
      spec: { kind: 'nonlinear_regression', equationId: 'linear', ciMethod: 'asymptotic' },
    } as SigCurveWorkspace['analyses'][number]);
    w.plots.push(createDefaultPlotSpec({ id: `p${t}`, name: `plot${t}`, sourceId: t, analysisIds: [`fit${t}`], kind: 'xy' }));
  }
  w.layouts = [
    {
      ...createDefaultLayoutSpec({ id: 'L', name: 'Figure', widthMm: 174, heightMm: 72 }),
      panels: w.plots.map((p, i) => ({ id: `panel${i}`, plotId: p.id, xMm: 4 + i * 84, yMm: 4, widthMm: 80, heightMm: 62 })),
    },
  ];
  return w;
}

/** A graph whose `sourceId` points at nothing. Such a project passes the file parser. */
function graphOn(id: string, sourceId: string, kind: 'xy' | 'trace' = 'xy') {
  return createDefaultPlotSpec({ id, name: id, sourceId, kind });
}

function log10Transform(id: string, sourceId: string) {
  return {
    id,
    name: `log of ${sourceId}`,
    sourceId,
    enabled: true,
    steps: [{ id: `${id}-step`, kind: 'log10', target: 'y' }],
  } as unknown as SigCurveWorkspace['transforms'][number];
}

const steeperA = (t: unknown) => ({
  ...(t as XYTable),
  series: [{ ...(t as XYTable).series[0], subcolumns: [XS.map((x) => 3 * x + (x % 2 ? 0.01 : -0.01))] }],
});

function slopeOf(snapshot: ComputedWorkspaceSnapshot | undefined, analysisId: string): number | undefined {
  const res = snapshot?.results[analysisId] as unknown as
    | { fits?: Array<{ parameters: Array<{ name: string; value: number }> }> }
    | undefined;
  return res?.fits?.[0]?.parameters.find((p) => p.name === 'Slope')?.value;
}

// ───────────────────────────── browser stand-in ─────────────────────────────

interface SavedFile {
  filename: string;
  blob: Blob | undefined;
}
const files: SavedFile[] = [];
const fileText = async (index = 0): Promise<string> => (await files[index]?.blob?.text()) ?? '';

function installBrowser(storage: Record<string, string> = {}): Element {
  const noop = () => {};
  const anchor = () => {
    const a: Record<string, unknown> = {
      style: {},
      setAttribute: noop,
      click: () => files.push({ filename: String(a.download), blob: resolveObjectURL(String(a.href)) as Blob | undefined }),
    };
    return a;
  };
  const doc: Record<string, unknown> = {
    nodeType: 9,
    addEventListener: noop,
    removeEventListener: noop,
    activeElement: null,
    title: '',
    documentElement: { setAttribute: noop, style: {} },
    body: { appendChild: noop, removeChild: noop },
    createElement: anchor,
  };
  const win: Record<string, unknown> = {
    document: doc,
    HTMLIFrameElement: class {},
    addEventListener: noop,
    removeEventListener: noop,
    setTimeout: () => 1,
    clearTimeout: noop,
    location: { search: '', hash: '', hostname: 'panelwise.test', pathname: '/', href: 'http://panelwise.test/', origin: 'http://panelwise.test' },
    history: { replaceState: noop },
    innerWidth: 1440,
    innerHeight: 900,
    event: undefined,
  };
  doc.defaultView = win;
  const store = new Map(Object.entries(storage));
  vi.stubGlobal('window', win);
  vi.stubGlobal('document', doc);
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
    ownerDocument: doc,
    addEventListener: noop,
    removeEventListener: noop,
    firstChild: null,
    lastChild: null,
    childNodes: [],
    textContent: '',
  } as unknown as Element;
}

const SPLIT_VIEW_ON = { 'sigcurve:split-view:v1': 'true' };

async function mount(ws: SigCurveWorkspace, storage: Record<string, string> = {}) {
  const container = installBrowser(storage);
  const sink: { s?: StudioContextValue; a?: ReturnType<typeof useExportActions> } = {};
  function Probe() {
    sink.s = useStudio();
    sink.a = useExportActions();
    return null;
  }
  const root = createRoot(container);
  await act(async () => {
    root.render(
      <StudioProvider initialWorkspace={ws}>
        <ProjectUiProvider disableStartupWelcome>
          <Probe />
        </ProjectUiProvider>
      </StudioProvider>,
    );
  });
  return {
    get s() {
      return sink.s!;
    },
    get a() {
      return sink.a!;
    },
    unmount: () => act(async () => root.unmount()),
  };
}
type Mounted = Awaited<ReturnType<typeof mount>>;

/** Finish every calculation that is waiting, including ones queued behind it. */
async function finishCalculations(): Promise<void> {
  for (let guard = 0; guard < 20; guard += 1) {
    const waiting = jobs.filter((j) => !j.settled);
    if (waiting.length === 0) return;
    await act(async () => {
      for (const job of waiting) job.release();
    });
  }
  throw new Error('calculations kept being scheduled');
}

async function exportGraph(m: Mounted, format: 'svg' | 'pdf' | 'png300' = 'svg'): Promise<void> {
  await act(async () => {
    m.a.exportGraph(format);
  });
}

async function exportFigure(m: Mounted, format: 'svg' | 'pdf' = 'svg'): Promise<void> {
  await act(async () => {
    m.a.exportFigure(format);
  });
}

async function select(m: Mounted, section: 'tables' | 'graphs' | 'layouts', id: string): Promise<void> {
  await act(async () => {
    m.s.setSelection(section, id);
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
  jobs.length = 0;
  compute.manual = false;
  files.length = 0;
});

// ═════════════════════ 1. graph export: exact source or no file ═════════════════════

describe('graph export uses the graph\'s own data source', () => {
  it('creates no file, in any format, for a graph whose source table no longer exists, and says so', async () => {
    const w = project();
    w.plots.push(graphOn('orphan', 'table-that-was-deleted'));
    const m = await mount(w);
    await select(m, 'graphs', 'orphan');
    expect(m.a.graph?.id).toBe('orphan');

    for (const format of ['svg', 'pdf', 'png300'] as const) {
      await exportGraph(m, format);
      expect(files, `format ${format}`).toHaveLength(0);
      expect(m.s.toast ?? '', `format ${format}`).toMatch(/no data|not found|missing/i);
      expect(m.s.toast ?? '').not.toMatch(/^Exported/);
    }
    await m.unmount();
  });

  it('creates no file for a graph on a transform that no longer exists', async () => {
    const w = project();
    w.plots.push(graphOn('orphan', 'transform-that-was-deleted'));
    const m = await mount(w);
    await select(m, 'graphs', 'orphan');
    await exportGraph(m);
    expect(files).toHaveLength(0);
    expect(m.s.toast ?? '').toMatch(/no data|not found|missing/i);
    await m.unmount();
  });

  it('creates no file for a graph on a transform whose own source table is gone', async () => {
    const w = project();
    w.transforms.push(log10Transform('T', 'table-that-was-deleted'));
    w.plots.push(graphOn('orphan', 'T'));
    const m = await mount(w);
    await select(m, 'graphs', 'orphan');
    await exportGraph(m);
    expect(files).toHaveLength(0);
    expect(m.s.toast ?? '').toMatch(/no data|not found|missing/i);
    await m.unmount();
  });

  it('creates no file for a recording graph whose recording is gone', async () => {
    const w = project();
    w.plots.push(graphOn('orphan', 'recording-that-was-deleted', 'trace'));
    const m = await mount(w);
    await select(m, 'graphs', 'orphan');
    await exportGraph(m);
    expect(files).toHaveLength(0);
    expect(m.s.toast ?? '').toMatch(/no recording|no data|not found|missing/i);
    await m.unmount();
  });

  it('exports table B for a graph of table B although table A comes first', async () => {
    const m = await mount(project());
    await select(m, 'graphs', 'pB');
    await exportGraph(m);
    expect(files.map((f) => f.filename)).toEqual(['plotb.svg']);
    const svg = await fileText();
    expect(svg).toContain(B_ONLY);
    expect(svg).not.toContain(A_ONLY);
    expect(m.s.toast).toBe('Exported graph "plotB" as SVG');
    await m.unmount();
  });

  it('keeps each graph on its own table after the tables are reordered', async () => {
    const w = project();
    w.plots.push(graphOn('orphan', 'table-that-was-deleted'));
    const m = await mount(w);
    // The same project with the two tables in the opposite order (B is now first).
    await act(async () => {
      m.s.replaceWorkspace({ ...w, tables: [...w.tables].reverse() });
    });
    expect(m.s.workspace.tables.map((t) => t.id)).toEqual(['B', 'A']);

    await select(m, 'graphs', 'pA');
    await exportGraph(m);
    await select(m, 'graphs', 'pB');
    await exportGraph(m);
    expect(files.map((f) => f.filename)).toEqual(['plota.svg', 'plotb.svg']);
    const [svgA, svgB] = [await fileText(0), await fileText(1)];
    expect(svgA).toContain(A_ONLY);
    expect(svgA).not.toContain(B_ONLY);
    expect(svgB).toContain(B_ONLY);
    expect(svgB).not.toContain(A_ONLY);

    files.length = 0;
    await select(m, 'graphs', 'orphan');
    await exportGraph(m);
    expect(files).toHaveLength(0);
    await m.unmount();
  });

  it('exports the transformed data of table B for a graph on a transform of table B', async () => {
    const w = project();
    w.transforms.push(log10Transform('T', 'B'));
    w.plots.push(graphOn('pT', 'T'));
    const m = await mount(w);
    await select(m, 'graphs', 'pT');
    await exportGraph(m);
    expect(files).toHaveLength(1);
    const svg = await fileText();
    expect(svg).toContain(B_ONLY);
    expect(svg).not.toContain(A_ONLY);
    await m.unmount();
  });

  it('still exports its own table after the transform under a graph is switched off', async () => {
    const w = project();
    w.transforms.push(log10Transform('T', 'B'));
    w.plots.push(graphOn('pT', 'T'));
    const m = await mount(w);
    await act(async () => {
      m.s.updateTransform('T', (t) => ({ ...t, enabled: false }));
    });
    expect(m.s.computing).toBe(false);
    await select(m, 'graphs', 'pT');
    await exportGraph(m);
    expect(files).toHaveLength(1);
    const svg = await fileText();
    expect(svg).toContain(B_ONLY);
    expect(svg).not.toContain(A_ONLY);
    await m.unmount();
  });

  it('removes a table\'s graphs with the table, and brings them back intact on undo', async () => {
    const m = await mount(project());
    await select(m, 'graphs', 'pB');
    await act(async () => {
      m.s.deleteTable('B');
    });
    expect(m.s.workspace.plots.map((p) => p.id)).toEqual(['pA']);
    expect(m.s.workspace.layouts[0].panels.map((p) => p.plotId)).toEqual(['pA']);

    await act(async () => {
      m.s.undo();
    });
    expect(m.s.workspace.plots.map((p) => p.id)).toEqual(['pA', 'pB']);
    await select(m, 'graphs', 'pB');
    await exportGraph(m);
    expect(files).toHaveLength(1);
    const svg = await fileText();
    expect(svg).toContain(B_ONLY);
    expect(svg).not.toContain(A_ONLY);
    await m.unmount();
  });
});

// ═════════════════════ 2. figure export with a broken panel ═════════════════════

describe('figure export when one panel has lost its data', () => {
  function withOrphanPanel(): SigCurveWorkspace {
    const w = project();
    w.plots.push(graphOn('orphan', 'table-that-was-deleted'));
    w.layouts.push({
      ...createDefaultLayoutSpec({ id: 'L2', name: 'Broken figure', widthMm: 174, heightMm: 72 }),
      panels: [
        { id: 'q0', plotId: 'pB', xMm: 4, yMm: 4, widthMm: 80, heightMm: 62 },
        { id: 'q1', plotId: 'orphan', xMm: 88, yMm: 4, widthMm: 80, heightMm: 62 },
      ],
    });
    return w;
  }

  it('never fills the broken panel with the first table', async () => {
    const m = await mount(withOrphanPanel());
    await select(m, 'layouts', 'L2');
    await exportFigure(m);
    for (let i = 0; i < files.length; i += 1) {
      expect(await fileText(i)).not.toContain(A_ONLY);
    }
    await m.unmount();
  });

  it('does not report plain success while a panel is silently left out of the file', async () => {
    const m = await mount(withOrphanPanel());
    await select(m, 'layouts', 'L2');
    await exportFigure(m);
    // Either no file is written, or the message tells the user a panel had no data.
    const warned = /missing|not found|no data|without data|left out|skipped|omitted|could not/i.test(m.s.toast ?? '');
    expect(files.length === 0 || warned, `files=${files.length}, message="${m.s.toast}"`).toBe(true);
    await m.unmount();
  });
});

// ═════════════════════ 3. removed fallbacks: no crash, no regression ═════════════════════

describe('helpers that no longer fall back to the first table', () => {
  it('split view shows no table (not table A) beside a graph whose source is missing', async () => {
    const w = project();
    w.plots.unshift(graphOn('orphan', 'table-that-was-deleted'));
    const m = await mount(w, SPLIT_VIEW_ON);
    await select(m, 'graphs', 'orphan');
    expect(m.s.splitView).toBe(true);
    expect(m.s.splitPlot?.id).toBe('orphan');
    expect(m.s.splitTable).toBeUndefined();
    await m.unmount();
  });

  it('the whole app renders that state, with the missing-source message and without table A\'s data', () => {
    const w = project();
    w.plots.unshift(graphOn('orphan', 'table-that-was-deleted'));
    installBrowser(SPLIT_VIEW_ON);
    const html = renderToStaticMarkup(<App initialWorkspace={w} />);
    expect(html.length).toBeGreaterThan(10_000);
    expect(html).toContain('No source data table linked to this graph.');
    expect(html).not.toContain(A_ONLY);
    expect(html).not.toContain('data-testid="split-view-shell"');
  });

  it('split view still pairs a valid transform graph with the root table of that transform', async () => {
    const w = project();
    w.transforms.push(log10Transform('T', 'B'));
    w.plots.push(graphOn('pT', 'T'));
    const m = await mount(w, SPLIT_VIEW_ON);
    await select(m, 'graphs', 'pT');
    expect(m.s.splitPlot?.id).toBe('pT');
    expect(m.s.splitTable?.id).toBe('B');
    await m.unmount();
  });

  it('a graph created on a transform that is still being calculated keeps that transform as its source', async () => {
    const m = await mount(project());
    compute.manual = true;
    await act(async () => {
      m.s.addTransform('B', { kind: 'log10', target: 'y' } as never, 'log B');
    });
    const transformId = m.s.workspace.transforms.at(-1)!.id;
    expect(m.s.computing).toBe(true);
    expect(m.s.resolvedTables[transformId]).toBeUndefined();

    let created: { id: string; sourceId: string } | undefined;
    await act(async () => {
      created = m.s.addPlot(transformId, { name: 'derived' });
    });
    expect(created?.sourceId).toBe(transformId);
    expect(m.s.workspace.plots.find((p) => p.id === created!.id)?.sourceId).toBe(transformId);

    await finishCalculations();
    expect(m.s.computing).toBe(false);
    await select(m, 'graphs', created!.id);
    await exportGraph(m);
    expect(files).toHaveLength(1);
    const svg = await fileText();
    // A one-series graph made this way has no legend; the axis titles come from the table.
    expect(svg).toContain('Table B response');
    expect(svg).not.toContain('Table A');
    expect(svg).not.toContain(A_ONLY);
    await m.unmount();
  });

  it('a graph created on a source that does not exist is not bound to the first table', async () => {
    const m = await mount(project());
    let created: { id: string; sourceId: string } | undefined;
    await act(async () => {
      created = m.s.addPlot('table-that-was-deleted', { name: 'nothing' });
    });
    expect(created?.sourceId).toBe('table-that-was-deleted');
    await select(m, 'graphs', created!.id);
    await exportGraph(m);
    expect(files).toHaveLength(0);
    await m.unmount();
  });
});

// ═════════════════════ 4. the calculation gate ═════════════════════

describe('exports wait for the calculation (exportReady)', () => {
  it('writes no graph or figure file while a calculation runs, and writes the new result once it has finished', async () => {
    const m = await mount(project());
    expect(slopeOf(m.s.snapshot, 'fitA')).toBeCloseTo(1, 2);
    compute.manual = true;
    await act(async () => {
      m.s.updateTable('A', steeperA);
    });
    expect(m.s.computing).toBe(true);
    expect(m.s.snapshot.pending).toBe(true);

    await exportGraph(m);
    expect(files).toHaveLength(0);
    expect(m.s.toast).toBe('Calculating results. Please export again when the calculation finishes.');
    await exportFigure(m, 'pdf');
    expect(files).toHaveLength(0);

    await finishCalculations();
    expect(m.s.computing).toBe(false);
    expect(m.s.snapshot.pending).toBeFalsy();
    expect(slopeOf(m.s.snapshot, 'fitA')).toBeCloseTo(3, 2);

    await exportGraph(m);
    await exportFigure(m);
    expect(files.map((f) => f.filename)).toEqual(['plota.svg', 'figure.svg']);
    await m.unmount();
  });

  it('after a failed calculation: no file is written, and the next data edit recalculates everything and reopens export', async () => {
    const m = await mount(project());
    compute.manual = true;
    await act(async () => {
      m.s.updateTable('A', steeperA);
    });
    await act(async () => {
      jobs[0].crash('worker died');
    });
    expect(m.s.computing).toBe(false);
    expect(m.s.snapshot.pending).toBe(true);
    expect(m.s.toast).toBe('Compute error: worker died');

    await exportGraph(m);
    await exportFigure(m);
    expect(files).toHaveLength(0);
    expect(m.s.toast).toBe('Results are out of date. Recalculate before exporting.');

    await act(async () => {
      m.s.updateTable('B', (t) => ({ ...t, name: 'Table B (renamed)' }));
    });
    const retry = jobs.at(-1)!;
    expect(retry.settled).toBe(false);
    // Nothing from the failed run may be reused: the retry is a full calculation.
    expect(retry.options.dirtyNodeIds).toBeUndefined();
    expect(retry.options.previousSnapshot).toBeUndefined();
    await finishCalculations();
    expect(m.s.snapshot.pending).toBeFalsy();
    expect(slopeOf(m.s.snapshot, 'fitA')).toBeCloseTo(3, 2);

    await exportGraph(m);
    expect(files).toHaveLength(1);
    await m.unmount();
  });

  it('after a failed calculation the user can recalculate without having to change the project', async () => {
    const m = await mount(project());
    compute.manual = true;
    await act(async () => {
      m.s.updateTable('A', steeperA);
    });
    await act(async () => {
      jobs[0].crash('worker died');
    });
    await exportGraph(m);
    expect(files).toHaveLength(0);
    expect(m.s.toast).toBe('Results are out of date. Recalculate before exporting.');
    const before = serializeWorkspace(m.s.workspace, { stripComputedSnapshot: true });

    // Whatever form the recalculation takes: a store action named for it, an
    // automatic retry, or a retry started by asking for the export again.
    const actions = m.s as unknown as Record<string, unknown>;
    const recalcName = Object.keys(actions).find(
      (k) => typeof actions[k] === 'function' && /recalc|recomput|re-?evaluat|retry/i.test(k),
    );
    if (recalcName) {
      await act(async () => {
        (actions[recalcName] as () => void)();
      });
    }
    await finishCalculations();
    await exportGraph(m);
    await finishCalculations();
    if (files.length === 0) await exportGraph(m);

    expect(serializeWorkspace(m.s.workspace, { stripComputedSnapshot: true })).toBe(before);
    expect(files, `message shown: "${m.s.toast}"`).toHaveLength(1);
    await m.unmount();
  });
});

// ═════════════════════ 5. results of an earlier revision in other exports ═════════════════════

describe('exports that embed computed results while the store marks them pending', () => {
  /**
   * The store state while a calculation runs after table A changed from slope 1
   * to slope 3, and the workspace the ELN / assistant dialogs build from it:
   * `{ ...s.workspace, computedSnapshot: s.snapshot }` (NotionModal.tsx:254,
   * AssistantDrawer.tsx:296, AgentHubModal.tsx:185).
   */
  async function pendingState() {
    const m = await mount(project());
    compute.manual = true;
    await act(async () => {
      m.s.updateTable('A', steeperA);
    });
    expect(m.s.snapshot.pending).toBe(true);
    expect(slopeOf(m.s.snapshot, 'fitA')).toBeCloseTo(1, 2);
    const asDialogsBuildIt: SigCurveWorkspace = { ...m.s.workspace, computedSnapshot: m.s.snapshot };
    const fresh = slopeOf(evaluateWorkspace(m.s.workspace).snapshot, 'fitA')!;
    expect(fresh).toBeCloseTo(3, 2);
    return { m, asDialogsBuildIt, stale: slopeOf(m.s.snapshot, 'fitA')!, fresh };
  }
  // These exports print 4 significant figures (slope 2.999, 0.9990), not 4 decimals.
  const shown = (value: number) => value.toPrecision(4);

  it('source-data workbook: recalculates instead of using the pending results', async () => {
    const { m, asDialogsBuildIt, stale, fresh } = await pendingState();
    const cells = JSON.stringify(buildFigureSourceData(asDialogsBuildIt, 'L').workbook);
    expect(cells).toContain(String(fresh));
    expect(cells).not.toContain(String(stale));
    await m.unmount();
  });

  it('ELN / Notion markdown: does not publish the pending results', async () => {
    const { m, asDialogsBuildIt, stale, fresh } = await pendingState();
    const markdown = exportNotionMarkdown({ workspace: asDialogsBuildIt, title: 'Report' });
    expect(markdown).not.toContain(`Slope=${shown(stale)}`);
    expect(markdown).toContain(`Slope=${shown(fresh)}`);
    await m.unmount();
  });

  it('AI context pack: does not copy the pending results', async () => {
    const { m, asDialogsBuildIt, stale, fresh } = await pendingState();
    const pack = buildAiSubscriptionContextPack(asDialogsBuildIt, { plotId: 'pA', tableId: 'A' });
    expect(pack.prompt).not.toContain(`Slope=${shown(stale)}`);
    expect(pack.prompt).toContain(`Slope=${shown(fresh)}`);
    await m.unmount();
  });

  it('RO-Crate ELN archive: the project file inside it carries no results of the earlier revision', async () => {
    const { m, asDialogsBuildIt, fresh } = await pendingState();
    const archive = exportRoCrateElnArchive(asDialogsBuildIt, { title: 'Report', plotId: 'pA' });
    const zip = unzipSync(archive.bytes);
    const name = Object.keys(zip).find((n) => n.endsWith('workspace.panelwise.json'))!;
    const json = strFromU8(zip[name]);
    expect(json).not.toContain('"pending": true');
    // Read it back the way the app, the CLI and the MCP server do.
    const reopened = deserializeWorkspace(json);
    const embedded = slopeOf(reopened.computedSnapshot, 'fitA');
    expect(embedded === undefined || Math.abs(embedded - fresh) < 1e-6, `embedded slope ${embedded}, data slope ${fresh}`).toBe(true);
    await m.unmount();
  });

  it('Obsidian bundle: the attached project file carries no results of the earlier revision', async () => {
    const { m, asDialogsBuildIt, fresh } = await pendingState();
    const bundle = exportObsidianBundle(asDialogsBuildIt, { title: 'Report', plotId: 'pA' });
    expect(bundle.markdown).not.toContain(`Slope=${shown(1)}`);
    const attachments = (bundle as unknown as { attachments: Record<string, string | Uint8Array> }).attachments;
    const name = Object.keys(attachments).find((n) => n.endsWith('.json'))!;
    const json = String(attachments[name]);
    expect(json).not.toContain('"pending": true');
    const embedded = slopeOf(deserializeWorkspace(json).computedSnapshot, 'fitA');
    expect(embedded === undefined || Math.abs(embedded - fresh) < 1e-6, `embedded slope ${embedded}, data slope ${fresh}`).toBe(true);
    await m.unmount();
  });

  it('project file saved by the app never embeds computed results, pending or not', async () => {
    const { m } = await pendingState();
    const saved = await projectSavePayload({ ...m.s.workspace, computedSnapshot: m.s.snapshot }, 'synthetic.panelwise.json');
    expect(saved.asPackage).toBe(false);
    const text = strFromU8(saved.bytes);
    expect(text).not.toContain('computedSnapshot');
    expect(text).not.toContain('"pending"');
    await m.unmount();
  });
});

// ═════════════════════ 6. other places that fall back to the first table ═════════════════════

describe('exports outside the toolbar resolve the same source', () => {
  it('MCP / CLI rendering of a graph whose source is missing does not draw the first table', () => {
    const w = project();
    w.plots.push(graphOn('orphan', 'table-that-was-deleted'));
    let svgSeriesNames = '';
    try {
      const { scene } = buildSceneForWorkspace(w, { plotId: 'orphan' });
      svgSeriesNames = JSON.stringify(scene);
    } catch {
      svgSeriesNames = ''; // refusing to draw is the right outcome
    }
    expect(svgSeriesNames).not.toContain(A_ONLY);
  });

  it('MCP / CLI rendering of a graph of table B draws table B', () => {
    const { scene } = buildSceneForWorkspace(project(), { plotId: 'pB' });
    const drawn = JSON.stringify(scene);
    expect(drawn).toContain(B_ONLY);
    expect(drawn).not.toContain(A_ONLY);
  });

  function withTransformGraph(): SigCurveWorkspace {
    const w = project();
    w.transforms.push(log10Transform('T', 'B'));
    w.plots.push(graphOn('pT', 'T'));
    return w;
  }
  const scriptFor = (make: () => string): string => {
    try {
      return make();
    } catch {
      return ''; // refusing is acceptable; another table's data is not
    }
  };

  it('R script for a graph on a transform of table B does not contain table A\'s data', () => {
    const w = withTransformGraph();
    // What Code Studio passes when that graph is open: the plot and its resolved table id.
    expect(scriptFor(() => ejectToRScript(w, { plotId: 'pT', tableId: 'T' }))).not.toContain(A_ONLY);
    expect(scriptFor(() => ejectToRScript(w, { plotId: 'pT' }))).not.toContain(A_ONLY);
  });

  it('Python script for a graph on a transform of table B does not contain table A\'s data', () => {
    const w = withTransformGraph();
    expect(scriptFor(() => ejectToPythonScript(w, { plotId: 'pT', tableId: 'T' }))).not.toContain(A_ONLY);
    expect(scriptFor(() => ejectToPythonScript(w, { plotId: 'pT' }))).not.toContain(A_ONLY);
  });

  it('R and Python scripts for a graph whose source is missing do not contain table A\'s data', () => {
    const w = project();
    w.plots.push(graphOn('orphan', 'table-that-was-deleted'));
    expect(scriptFor(() => ejectToRScript(w, { plotId: 'orphan' }))).not.toContain(A_ONLY);
    expect(scriptFor(() => ejectToPythonScript(w, { plotId: 'orphan' }))).not.toContain(A_ONLY);
  });

  it('Code Studio, opened on a graph on a transform of table B, shows a script for table B', () => {
    const w = withTransformGraph();
    w.plots.unshift(w.plots.pop()!); // first graph, so it is the one selected on open
    const html = renderToStaticMarkup(
      <StudioProvider initialWorkspace={w}>
        <CodeEjectModal close={() => {}} />
      </StudioProvider>,
    );
    expect(html).toContain('# Table:');
    expect(html).not.toContain('# Table: Table A');
    expect(html).not.toContain(A_ONLY);
  });

  it('Code Studio, opened on the graph of table B, does not attach the analysis of table A', () => {
    const w = project();
    w.plots.reverse(); // graph of table B first, so it is the one selected on open
    const html = renderToStaticMarkup(
      <StudioProvider initialWorkspace={w}>
        <CodeEjectModal close={() => {}} />
      </StudioProvider>,
    );
    expect(html).toContain('# Table: Table B');
    expect(html).not.toContain('# Analysis: fitA');
  });

  it('Code Studio says what the script is about, and that a graph without an analysis gets none', () => {
    const w = project();
    const [a, b] = [w.plots.find((p) => p.id === 'pA')!, w.plots.find((p) => p.id === 'pB')!];
    w.plots = [b, a];
    const open = (): string =>
      renderToStaticMarkup(
        <StudioProvider initialWorkspace={w}>
          <CodeEjectModal close={() => {}} />
        </StudioProvider>,
      );
    const fitB = w.analyses.find((n) => n.sourceId === 'B')!;
    expect(open()).toContain(`Analyses: ${fitB.name}.`);
    w.plots[0] = { ...b, analysisIds: [], ownAnalyses: true };
    const html = open();
    expect(html).toContain('The graph shows no analysis, so the script runs none.');
    expect(html).toContain('# Analysis: none (the graph shows none)');
    expect(html).not.toMatch(/curve_fit|nls\(|lm\(/);
  });

  it('a script is asked for what is open: an analysis with a graph that shows it, never with the first graph', () => {
    const w = project();
    const at = (section: string, activeId: string) => codeExportRequest(w, { section, activeId });
    const fitB = w.analyses.find((n) => n.sourceId === 'B')!;
    expect(at('graphs', 'pB')).toEqual({ plotId: 'pB' });
    expect(at('analyses', fitB.id)).toMatchObject({ analysisId: fitB.id });
    expect(at('analyses', fitB.id).plotId).not.toBe('pA');
    expect(at('tables', 'B').plotId).not.toBe('pA');
    w.plots = w.plots.filter((p) => p.id === 'pA');
    expect(at('analyses', fitB.id)).toEqual({ analysisId: fitB.id });
    expect(at('tables', 'B')).toEqual({ tableId: 'B' });
  });

  it('reproducibility bundle of a figure that only shows table B does not ship table A as its data', () => {
    const w = project();
    w.layouts[0].panels = w.layouts[0].panels.filter((p) => p.plotId === 'pB');
    // Exactly what the figure composer passes (FigureComposer.tsx:877).
    let texts = '';
    try {
      const bundle = exportReproducibleCodeBundle(w, { layoutId: 'L', title: 'Figure', figureSvg: '<svg/>' });
      const zip = unzipSync(bundle.bytes);
      texts = Object.keys(zip)
        // workspace.panelwise.json is the whole project by design (the lossless template).
        .filter((n) => /\.(csv|R|py|md|txt|json)$/i.test(n) && n !== 'workspace.panelwise.json')
        .map((n) => strFromU8(zip[n]))
        .join('\n');
    } catch {
      texts = '';
    }
    expect(texts).not.toContain(A_ONLY);
  });

  it('reproducibility bundle of a graph whose source is missing does not ship table A as its data', () => {
    const w = project();
    w.plots.push(graphOn('orphan', 'table-that-was-deleted'));
    let texts = '';
    try {
      const bundle = exportReproducibleCodeBundle(w, { plotId: 'orphan' });
      const zip = unzipSync(bundle.bytes);
      texts = Object.keys(zip)
        .filter((n) => /\.(csv|R|py)$/i.test(n))
        .map((n) => strFromU8(zip[n]))
        .join('\n');
    } catch {
      texts = '';
    }
    expect(texts).not.toContain(A_ONLY);
  });

  it('source-data workbook names a panel whose graph or table is missing instead of filling it from another table', () => {
    const w = project();
    w.plots.push(graphOn('orphan', 'table-that-was-deleted'));
    w.layouts[0].panels = [
      { id: 'q0', plotId: 'pB', xMm: 4, yMm: 4, widthMm: 80, heightMm: 62 },
      { id: 'q1', plotId: 'orphan', xMm: 88, yMm: 4, widthMm: 80, heightMm: 62 },
      { id: 'q2', plotId: 'graph-that-was-deleted', xMm: 4, yMm: 70, widthMm: 80, heightMm: 62 },
    ];
    const cells = JSON.stringify(buildFigureSourceData(w, 'L').workbook);
    expect(cells).toContain(B_ONLY);
    expect(cells).not.toContain(A_ONLY);
    expect(cells).toContain('The data table of this graph was not found in the project.');
    expect(cells).toContain('The graph shown in this panel was not found in the project.');
  });
});
