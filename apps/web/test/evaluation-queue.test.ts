/**
 * The calculation queue (`apps/web/src/store/evaluationQueue.ts`), the compute client it drives
 * (`apps/web/src/workers/computeClient.ts`) and the way the store schedules calculations
 * (`runEvaluation` / `commitWorkspace` in `apps/web/src/store/workspaceStore.tsx`).
 *
 * The queue is given a compute client whose replies the test hands back by hand, one call at a
 * time, so the test decides exactly when each calculation "finishes" relative to the edits. Every
 * reply is what the real engine (`evaluateWorkspace`) computes from the inputs THAT call was given
 * (project, previous snapshot, changed ids), exactly as the worker would: if the queue ever passes
 * a base snapshot or a list of changed ids that does not cover an edit, the published fit is
 * numerically stale and the comparison with a clean calculation fails.
 *
 * No timers and no sleeps: `flush()` only lets queued microtasks run.
 */
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createDefaultLayoutSpec,
  createDefaultPlotSpec,
  createEmptyWorkspace,
  evaluateWorkspace,
  type AnalysisNode,
  type ComputedWorkspaceSnapshot,
  type SigCurveWorkspace,
  type TransformNode,
  type XYTable,
} from '@sigcurve/stat-core';
import { EvaluationQueue } from '../src/store/evaluationQueue';
import { SigCurveComputeClient, type EvaluateJobResult } from '../src/workers/computeClient';
import type { ComputeWorkerRequest, ComputeWorkerResponse } from '../src/workers/compute.worker';
import { StudioProvider, useStudio, type StudioContextValue } from '../src/store/workspaceStore';

// The store's own queue is built on the module's `computeClient`. For the tests of the store at
// the end of this file it is replaced by whatever client the test puts in `storeClient.current`.
// The `SigCurveComputeClient` class itself stays the real one.
const storeClient = vi.hoisted(() => ({
  current: null as null | { evaluate: (workspace: unknown, options?: unknown) => Promise<unknown> },
}));
vi.mock('../src/workers/computeClient', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/workers/computeClient')>();
  return {
    ...actual,
    computeClient: {
      evaluate: (workspace: unknown, options?: unknown) => {
        if (!storeClient.current) throw new Error('no compute client was installed for the store');
        return storeClient.current.evaluate(workspace, options);
      },
      runSelfTest: () => Promise.reject(new Error('not used in these tests')),
      dispose: () => {},
    },
  };
});

// ---------------------------------------------------------------------------------------------
// The project: three independent XY tables with one straight-line fit each, plus a transform of
// table A (log10 of X) with its own fit, so a change to A must reach a second, indirect result.
// ---------------------------------------------------------------------------------------------

const XS = [1, 2, 3, 4, 5, 6, 7, 8];
const TABLE_IDS = ['A', 'B', 'C'];
const FIT_IDS = ['fitA', 'fitB', 'fitC', 'fitLogA'];
/** Least-squares slope of `m * x ± 0.01` over XS: m minus the tilt of the zigzag. */
const lineSlope = (m: number) => m - 0.02 / 21;

function xyTable(id: string, m: number): XYTable {
  return {
    id,
    name: id,
    kind: 'xy',
    xFormat: 'numbers',
    xValues: [...XS],
    subcolumnFormat: 'replicates',
    subcolumnCount: 1,
    series: [{ id: 's', name: 'Drug', subcolumns: [XS.map((x) => m * x + (x % 2 ? 0.01 : -0.01))] }],
    exclusions: [],
  };
}

function project(): SigCurveWorkspace {
  const base = createEmptyWorkspace({ id: 'queue', name: 'Queue test', now: '2026-01-01T00:00:00.000Z' });
  const logA: TransformNode = {
    id: 'logA',
    name: 'log10 of X in A',
    sourceId: 'A',
    enabled: true,
    steps: [{ id: 'step-1', kind: 'log10', target: 'x' }],
  };
  const fit = (id: string, sourceId: string): AnalysisNode => ({
    id,
    name: id,
    sourceId,
    enabled: true,
    spec: { kind: 'nonlinear_regression', equationId: 'linear', ciMethod: 'asymptotic' },
  });
  return {
    ...base,
    tables: TABLE_IDS.map((id, i) => xyTable(id, i + 1)),
    transforms: [logA],
    analyses: [fit('fitA', 'A'), fit('fitB', 'B'), fit('fitC', 'C'), fit('fitLogA', 'logA')],
  };
}

/** The project with table `tableId` retyped so its line has slope `m` (what `updateTable` produces). */
function withSlope(workspace: SigCurveWorkspace, tableId: string, m: number): SigCurveWorkspace {
  return { ...workspace, tables: workspace.tables.map((t) => (t.id === tableId ? xyTable(tableId, m) : t)) };
}

function slopeOf(snapshot: ComputedWorkspaceSnapshot, analysisId: string): number {
  const result = snapshot.results[analysisId] as unknown as
    | { fits?: Array<{ parameters: Array<{ name: string; value: number }> }> }
    | undefined;
  const slope = result?.fits?.[0]?.parameters.find((p) => p.name === 'Slope');
  if (!slope) throw new Error(`no fitted slope for ${analysisId}`);
  return slope.value;
}

const slopes = (snapshot: ComputedWorkspaceSnapshot): number[] => FIT_IDS.map((id) => slopeOf(snapshot, id));

const cleanCache = new WeakMap<SigCurveWorkspace, number[]>();
/** The slopes a clean, from-scratch calculation of this project gives. */
function cleanSlopes(workspace: SigCurveWorkspace): number[] {
  let cached = cleanCache.get(workspace);
  if (!cached) {
    cached = slopes(evaluateWorkspace(workspace, { generateMethods: false }).snapshot);
    cleanCache.set(workspace, cached);
  }
  return cached;
}

const sorted = (ids: readonly string[] | undefined): string[] | undefined => (ids ? [...ids].sort() : undefined);

/** Let every queued microtask run. No timers are involved. */
async function flush(): Promise<void> {
  for (let i = 0; i < 50; i++) await Promise.resolve();
}

// ---------------------------------------------------------------------------------------------
// A compute client whose replies are handed back by the test
// ---------------------------------------------------------------------------------------------

type EvaluateOptions = NonNullable<Parameters<SigCurveComputeClient['evaluate']>[1]>;

interface Call {
  readonly workspace: SigCurveWorkspace;
  readonly previousSnapshot: ComputedWorkspaceSnapshot | undefined;
  /** A copy of the ids taken when the call was made. */
  readonly dirtyNodeIds: readonly string[] | undefined;
  /** The very array the queue passed, to see that it is not changed afterwards. */
  readonly dirtyNodeIdsAsPassed: readonly string[] | undefined;
  settled: boolean;
  resolve: (value: EvaluateJobResult | null) => void;
  reject: (reason: unknown) => void;
}

class ManualClient {
  readonly calls: Call[] = [];
  /** When set, the next `evaluate()` throws this synchronously instead of returning a promise. */
  throwOnNextCall: Error | null = null;

  evaluate(workspace: SigCurveWorkspace, options: EvaluateOptions = {}): Promise<EvaluateJobResult | null> {
    if (this.throwOnNextCall) {
      const error = this.throwOnNextCall;
      this.throwOnNextCall = null;
      throw error;
    }
    return new Promise<EvaluateJobResult | null>((resolve, reject) => {
      const call: Call = {
        workspace,
        previousSnapshot: options.previousSnapshot,
        dirtyNodeIds: options.dirtyNodeIds ? [...options.dirtyNodeIds] : undefined,
        dirtyNodeIdsAsPassed: options.dirtyNodeIds,
        settled: false,
        resolve: (value) => {
          call.settled = true;
          resolve(value);
        },
        reject: (reason) => {
          call.settled = true;
          reject(reason);
        },
      };
      this.calls.push(call);
    });
  }

  /** Calls the queue is still waiting for. */
  open(): Call[] {
    return this.calls.filter((c) => !c.settled);
  }

  at(index: number): Call {
    const call = this.calls[index];
    if (!call) throw new Error(`the queue has made ${this.calls.length} call(s); there is no call ${index}`);
    return call;
  }
}

/** What the engine returns for exactly the inputs this call was given. */
function engineAnswer(call: Pick<Call, 'workspace' | 'previousSnapshot' | 'dirtyNodeIds'>): EvaluateJobResult {
  const res = evaluateWorkspace(call.workspace, {
    previousSnapshot: call.previousSnapshot,
    dirtyNodeIds: call.dirtyNodeIds,
    generateMethods: false,
  });
  return {
    snapshot: res.snapshot,
    resolvedTables: res.resolvedTables,
    evaluatedTransformIds: res.evaluatedTransformIds,
    evaluatedAnalysisIds: res.evaluatedAnalysisIds,
    errors: res.errors,
    elapsedMs: 0,
  };
}

function setup(initial: SigCurveWorkspace = project()) {
  const client = new ManualClient();
  const initialSnapshot = evaluateWorkspace(initial, { generateMethods: false }).snapshot;
  const published: EvaluateJobResult[] = [];
  const failures: unknown[] = [];
  /** The project each engine reply was computed for. */
  const computedFor = new Map<EvaluateJobResult, SigCurveWorkspace>();
  /** The newest project scheduled at the moment each result was published. */
  const newestAtPublish: SigCurveWorkspace[] = [];
  let newest = initial;
  const queue = new EvaluationQueue(
    client,
    initialSnapshot,
    (result) => {
      published.push(result);
      newestAtPublish.push(newest);
    },
    (error) => {
      failures.push(error);
    },
  );
  return {
    client,
    queue,
    initial,
    initialSnapshot,
    published,
    failures,
    schedule(workspace: SigCurveWorkspace, ids?: readonly string[]): void {
      newest = workspace;
      queue.schedule(workspace, ids);
    },
    /** Reply to a call with what the engine computes from that call's own inputs. */
    async answer(call: Call): Promise<EvaluateJobResult> {
      const result = engineAnswer(call);
      computedFor.set(result, call.workspace);
      call.resolve(result);
      await flush();
      return result;
    },
    lastPublished(): EvaluateJobResult {
      const result = published[published.length - 1];
      if (!result) throw new Error('nothing has been published');
      return result;
    },
    /** Every published result was computed for the newest project scheduled at that moment. */
    expectOnlyNewestPublished(): void {
      published.forEach((result, i) => {
        expect(computedFor.get(result)).toBe(newestAtPublish[i]);
      });
    },
  };
}

function expectFull(call: Call): void {
  expect(call.previousSnapshot).toBeUndefined();
  expect(call.dirtyNodeIds).toBeUndefined();
}

// ---------------------------------------------------------------------------------------------
// The original defect: edits to two tables in quick succession
// ---------------------------------------------------------------------------------------------

describe('EvaluationQueue: quick edits to different tables', () => {
  it('starts on a microtask; A then B in one tick become one run of the newest project with both tables changed', async () => {
    const h = setup();
    const a = withSlope(h.initial, 'A', 3);
    const ab = withSlope(a, 'B', 7);

    h.schedule(a, ['A']);
    expect(h.client.calls).toHaveLength(0); // not started synchronously
    h.schedule(ab, ['B']);
    await flush();

    expect(h.client.calls).toHaveLength(1);
    const call = h.client.at(0);
    expect(call.workspace).toBe(ab);
    expect(call.previousSnapshot).toBe(h.initialSnapshot);
    expect(sorted(call.dirtyNodeIds)).toEqual(['A', 'B']);

    await h.answer(call);
    expect(h.published).toHaveLength(1);
    expect(h.failures).toEqual([]);
    expect(slopes(h.lastPublished().snapshot)).toEqual(cleanSlopes(ab));
    expect(slopeOf(h.lastPublished().snapshot, 'fitA')).toBeCloseTo(lineSlope(3), 8);
    expect(slopeOf(h.lastPublished().snapshot, 'fitB')).toBeCloseTo(lineSlope(7), 8);
    expect(h.client.calls).toHaveLength(1); // nothing further is started
    h.expectOnlyNewestPublished();
  });

  it('B then A in one tick: the same, in the other order', async () => {
    const h = setup();
    const b = withSlope(h.initial, 'B', 7);
    const ba = withSlope(b, 'A', 3);

    h.schedule(b, ['B']);
    h.schedule(ba, ['A']);
    await flush();

    expect(h.client.calls).toHaveLength(1);
    expect(h.client.at(0).workspace).toBe(ba);
    expect(h.client.at(0).previousSnapshot).toBe(h.initialSnapshot);
    expect(sorted(h.client.at(0).dirtyNodeIds)).toEqual(['A', 'B']);
    await h.answer(h.client.at(0));
    expect(slopes(h.lastPublished().snapshot)).toEqual(cleanSlopes(ba));
    h.expectOnlyNewestPublished();
  });

  // Design: a reply that arrives after newer edits is not shown, but it is the base of the follow-up,
  // so a table is fitted once per edit (calculating A again on top of B's edit would repeat its fits).
  it('B edited while A is being calculated: A\'s reply is not shown, and the follow-up builds on it and calculates B only', async () => {
    const h = setup();
    const a = withSlope(h.initial, 'A', 3);
    const ab = withSlope(a, 'B', 7);

    h.schedule(a, ['A']);
    await flush();
    const first = h.client.at(0);
    expect(first.workspace).toBe(a);
    expect(first.previousSnapshot).toBe(h.initialSnapshot);
    expect(first.dirtyNodeIds).toEqual(['A']);

    h.schedule(ab, ['B']);
    await flush();
    expect(h.client.calls).toHaveLength(1); // one calculation at a time
    expect(first.dirtyNodeIdsAsPassed).toEqual(['A']); // the running call's ids are not changed under it

    const discarded = await h.answer(first);
    expect(h.published).toHaveLength(0); // computed for a project that is no longer the newest
    expect(h.client.calls).toHaveLength(2);
    const second = h.client.at(1);
    expect(second.workspace).toBe(ab);
    expect(second.previousSnapshot).toBe(discarded.snapshot); // A's finished result, not shown
    expect(sorted(second.dirtyNodeIds)).toEqual(['B']);

    await h.answer(second);
    expect(h.published).toHaveLength(1);
    expect(slopes(h.lastPublished().snapshot)).toEqual(cleanSlopes(ab));
    expect(slopeOf(h.lastPublished().snapshot, 'fitA')).toBeCloseTo(lineSlope(3), 8);

    // The next edit builds on what was just published, with only its own table changed.
    const abc = withSlope(ab, 'C', 9);
    h.schedule(abc, ['C']);
    expect(h.client.calls).toHaveLength(2); // again not started synchronously
    await flush();
    const third = h.client.at(2);
    expect(third.previousSnapshot).toBe(h.lastPublished().snapshot);
    expect(third.dirtyNodeIds).toEqual(['C']);
    await h.answer(third);
    expect(slopes(h.lastPublished().snapshot)).toEqual(cleanSlopes(abc));
    expect(h.failures).toEqual([]);
    h.expectOnlyNewestPublished();
  });

  it('A edited while B is being calculated: the same, in the other order', async () => {
    const h = setup();
    const b = withSlope(h.initial, 'B', 7);
    const ba = withSlope(b, 'A', 3);

    h.schedule(b, ['B']);
    await flush();
    h.schedule(ba, ['A']);
    await flush();
    const firstReply = await h.answer(h.client.at(0));
    expect(h.published).toHaveLength(0);

    const second = h.client.at(1);
    expect(second.workspace).toBe(ba);
    expect(second.previousSnapshot).toBe(firstReply.snapshot);
    expect(sorted(second.dirtyNodeIds)).toEqual(['A']);
    await h.answer(second);
    expect(slopes(h.lastPublished().snapshot)).toEqual(cleanSlopes(ba));
    // A change to A also reaches the fit of A's transform.
    expect(slopeOf(h.lastPublished().snapshot, 'fitLogA')).not.toBeCloseTo(cleanSlopes(h.initial)[3], 6);
    h.expectOnlyNewestPublished();
  });

  it('several edits while one calculation runs: exactly one follow-up, with every changed table', async () => {
    const h = setup();
    const w1 = withSlope(h.initial, 'A', 3);
    const w2 = withSlope(w1, 'B', 7);
    const w3 = withSlope(w2, 'C', 9);
    const w4 = withSlope(w3, 'B', 8);

    h.schedule(w1, ['A']);
    await flush();
    h.schedule(w2, ['B']);
    h.schedule(w3, ['C']);
    await flush();
    h.schedule(w4, ['B']);
    await flush();
    expect(h.client.calls).toHaveLength(1);

    const firstReply = await h.answer(h.client.at(0));
    expect(h.published).toHaveLength(0);
    expect(h.client.calls).toHaveLength(2);
    expect(h.client.at(1).workspace).toBe(w4);
    expect(h.client.at(1).previousSnapshot).toBe(firstReply.snapshot);
    expect(sorted(h.client.at(1).dirtyNodeIds)).toEqual(['B', 'C']);

    await h.answer(h.client.at(1));
    expect(h.published).toHaveLength(1);
    expect(slopes(h.lastPublished().snapshot)).toEqual(cleanSlopes(w4));
    expect(h.client.calls).toHaveLength(2);
    expect(h.client.open()).toHaveLength(0);
    h.expectOnlyNewestPublished();
  });

  it('three rounds of A, B, A with every reply arriving one edit late: each round ends on a clean result', async () => {
    const h = setup();
    let ws = h.initial;
    for (let round = 0; round < 3; round++) {
      const base = round === 0 ? h.initialSnapshot : h.lastPublished().snapshot;
      const firstCall = h.client.calls.length;

      ws = withSlope(ws, 'A', 3 + round);
      h.schedule(ws, ['A']);
      await flush();
      ws = withSlope(ws, 'B', 7 + round);
      h.schedule(ws, ['B']);
      await flush();
      await h.answer(h.client.at(firstCall)); // A's reply: B has changed since
      ws = withSlope(ws, 'A', 30 + round);
      h.schedule(ws, ['A']);
      await flush();
      const abReply = await h.answer(h.client.at(firstCall + 1)); // A+B's reply: A has changed again since
      expect(h.published).toHaveLength(round);
      expect(h.client.at(firstCall).previousSnapshot).toBe(base); // the round starts on what is shown

      const last = h.client.at(firstCall + 2);
      expect(last.workspace).toBe(ws);
      expect(last.previousSnapshot).toBe(abReply.snapshot); // the last finished calculation
      expect(sorted(last.dirtyNodeIds)).toEqual(['A']);
      await h.answer(last);

      expect(h.published).toHaveLength(round + 1);
      expect(slopes(h.lastPublished().snapshot)).toEqual(cleanSlopes(ws));
      expect(slopeOf(h.lastPublished().snapshot, 'fitA')).toBeCloseTo(lineSlope(30 + round), 8);
      expect(slopeOf(h.lastPublished().snapshot, 'fitB')).toBeCloseTo(lineSlope(7 + round), 8);
    }
    expect(h.client.calls).toHaveLength(9);
    expect(h.failures).toEqual([]);
    h.expectOnlyNewestPublished();
  });

  it('the same edits with the scheduling used before the queue leave fit A stale (the harness sees the original defect)', async () => {
    // What `runEvaluation` did before: start a calculation at once from the snapshot on screen with
    // only the latest edit's ids, and drop any reply that a later call superseded.
    const client = new ManualClient();
    const initial = project();
    const shown = { snapshot: evaluateWorkspace(initial, { generateMethods: false }).snapshot };
    let latestJob = 0;
    const legacyRun = (workspace: SigCurveWorkspace, ids: string[]) => {
      const job = ++latestJob;
      void client.evaluate(workspace, { previousSnapshot: shown.snapshot, dirtyNodeIds: ids }).then((res) => {
        if (res && job === latestJob) shown.snapshot = res.snapshot;
      });
    };
    const a = withSlope(initial, 'A', 3);
    const ab = withSlope(a, 'B', 7);
    legacyRun(a, ['A']);
    legacyRun(ab, ['B']);
    for (const call of client.calls) call.resolve(engineAnswer(call));
    await flush();

    expect(slopeOf(shown.snapshot, 'fitB')).toBeCloseTo(lineSlope(7), 8);
    expect(slopeOf(shown.snapshot, 'fitA')).toBeCloseTo(lineSlope(1), 8); // stale: table A now holds slope 3
    expect(cleanSlopes(ab)[0]).toBeCloseTo(lineSlope(3), 8);
  });
});

// ---------------------------------------------------------------------------------------------
// Full refreshes (undo, redo, opening or replacing a project: schedule() with no ids)
// ---------------------------------------------------------------------------------------------

describe('EvaluationQueue: full refreshes', () => {
  it('a full refresh while an incremental run is out: the reply is dropped and the follow-up is a full calculation', async () => {
    const h = setup();
    const a = withSlope(h.initial, 'A', 3);
    const other = withSlope(withSlope(h.initial, 'B', 5), 'C', 6); // e.g. undo, or another project

    h.schedule(a, ['A']);
    await flush();
    h.schedule(other);
    await flush();
    await h.answer(h.client.at(0));
    expect(h.published).toHaveLength(0);

    const second = h.client.at(1);
    expect(second.workspace).toBe(other);
    expectFull(second);
    await h.answer(second);
    expect(h.published).toHaveLength(1);
    expect(slopes(h.lastPublished().snapshot)).toEqual(cleanSlopes(other));
    h.expectOnlyNewestPublished();
  });

  it('an incremental edit after a pending full refresh stays a full calculation until a result is accepted', async () => {
    const h = setup();
    const other = withSlope(h.initial, 'B', 5);
    const edit1 = withSlope(other, 'A', 3);
    const edit2 = withSlope(edit1, 'C', 9);
    const edit3 = withSlope(edit2, 'B', 4);

    h.schedule(other); // full refresh, not yet started
    h.schedule(edit1, ['A']); // incremental edit in the same tick
    await flush();
    expect(h.client.calls).toHaveLength(1);
    expect(h.client.at(0).workspace).toBe(edit1);
    expectFull(h.client.at(0));

    h.schedule(edit2, ['C']); // another incremental edit while the full run is out
    await flush();
    const fullReply = await h.answer(h.client.at(0));
    expect(h.published).toHaveLength(0);
    expect(h.client.at(1).workspace).toBe(edit2);
    // Builds on the finished full calculation, with only the edit made since.
    expect(h.client.at(1).previousSnapshot).toBe(fullReply.snapshot);
    expect(h.client.at(1).dirtyNodeIds).toEqual(['C']);

    await h.answer(h.client.at(1));
    expect(h.published).toHaveLength(1);
    expect(slopes(h.lastPublished().snapshot)).toEqual(cleanSlopes(edit2));

    // Only now is an edit incremental again, relative to the accepted full result.
    h.schedule(edit3, ['B']);
    await flush();
    expect(h.client.at(2).previousSnapshot).toBe(h.lastPublished().snapshot);
    expect(h.client.at(2).dirtyNodeIds).toEqual(['B']);
    await h.answer(h.client.at(2));
    expect(slopes(h.lastPublished().snapshot)).toEqual(cleanSlopes(edit3));
    h.expectOnlyNewestPublished();
  });

  it('two full refreshes in a row (undo, undo) while one is out: only the newest project is published', async () => {
    const h = setup();
    const first = withSlope(h.initial, 'A', 3);
    const second = withSlope(h.initial, 'A', 4);

    h.schedule(first);
    await flush();
    h.schedule(second);
    await flush();
    await h.answer(h.client.at(0));
    expect(h.published).toHaveLength(0);
    expect(h.client.at(1).workspace).toBe(second);
    expectFull(h.client.at(1));
    await h.answer(h.client.at(1));
    expect(h.published).toHaveLength(1);
    expect(slopes(h.lastPublished().snapshot)).toEqual(cleanSlopes(second));
    h.expectOnlyNewestPublished();
  });
});

// ---------------------------------------------------------------------------------------------
// Presentation-only changes (commitWorkspace passes an empty id list for a graph style change)
// ---------------------------------------------------------------------------------------------

describe('EvaluationQueue: changes with no changed ids (graph styling)', () => {
  it('on current results: one cheap run from the published snapshot with an empty id list, nothing refitted', async () => {
    const h = setup();
    const styled = { ...h.initial, name: 'Restyled' };

    h.schedule(styled, []);
    await flush();
    const call = h.client.at(0);
    expect(call.workspace).toBe(styled);
    expect(call.previousSnapshot).toBe(h.initialSnapshot);
    expect(call.dirtyNodeIds).toEqual([]);

    const result = await h.answer(call);
    expect(result.evaluatedAnalysisIds).toEqual([]);
    expect(result.evaluatedTransformIds).toEqual([]);
    expect(h.published).toHaveLength(1);
    expect(slopes(h.lastPublished().snapshot)).toEqual(cleanSlopes(styled));
  });

  it('while a table edit is being calculated: the table stays marked as changed for the run that is published', async () => {
    const h = setup();
    const a = withSlope(h.initial, 'A', 3);
    const styled = { ...a, name: 'Restyled' };

    h.schedule(a, ['A']);
    await flush();
    h.schedule(styled, []);
    await flush();
    await h.answer(h.client.at(0));

    // Whatever the queue does with the first reply, the published result is for the newest project
    // and holds the new fit of A.
    for (let guard = 0; h.client.open().length > 0 && guard < 5; guard++) {
      const open = h.client.open()[0];
      expect(open.workspace).toBe(styled);
      if (open.previousSnapshot === h.initialSnapshot) expect(open.dirtyNodeIds).toContain('A');
      await h.answer(open);
    }
    expect(h.client.open()).toHaveLength(0);
    expect(slopes(h.lastPublished().snapshot)).toEqual(cleanSlopes(styled));
    expect(slopeOf(h.lastPublished().snapshot, 'fitA')).toBeCloseTo(lineSlope(3), 8);
    expect(h.failures).toEqual([]);
    h.expectOnlyNewestPublished();
  });

  it('while a full refresh is being calculated: never the cheap path on the snapshot from before the refresh', async () => {
    const h = setup();
    const other = withSlope(h.initial, 'A', 3);
    const styled = { ...other, name: 'Restyled' };

    h.schedule(other);
    await flush();
    h.schedule(styled, []);
    await flush();
    const fullReply = await h.answer(h.client.at(0));
    expect(h.published).toHaveLength(0); // computed before the styling change
    const second = h.client.at(1);
    expect(second.workspace).toBe(styled);
    // Today: a second full calculation. Building on the full reply just received would also be
    // sound (the data did not change); building on the pre-refresh snapshot would not.
    if (second.previousSnapshot !== undefined) expect(second.previousSnapshot).toBe(fullReply.snapshot);
    else expect(second.dirtyNodeIds).toBeUndefined();
    await h.answer(second);
    expect(slopes(h.lastPublished().snapshot)).toEqual(cleanSlopes(styled));
    h.expectOnlyNewestPublished();
  });

  // Review, "First priority": "A presentation-only edit must not supersede unfinished data work."
  // FAILS today: the reply for the table edit is thrown away because a styling change arrived
  // while it was being calculated, and the very same fits are then calculated a second time (and a
  // third, a fourth… for every further styling change that arrives before the reply does).
  it('a styling change while a table edit is being calculated does not make the fits run twice', async () => {
    const h = setup();
    const a = withSlope(h.initial, 'A', 3);
    const styled = { ...a, name: 'Restyled' };

    h.schedule(a, ['A']);
    await flush();
    h.schedule(styled, []);
    await flush();

    const refits: string[][] = [];
    for (let guard = 0; h.client.open().length > 0 && guard < 5; guard++) {
      const result = await h.answer(h.client.open()[0]);
      refits.push([...result.evaluatedAnalysisIds].sort());
    }
    expect(h.failures).toEqual([]);
    expect(slopes(h.lastPublished().snapshot)).toEqual(cleanSlopes(styled));
    h.expectOnlyNewestPublished();
    // The edit to A needs fitA (and the fit of A's transform) calculated once.
    expect(refits.filter((ids) => ids.includes('fitA'))).toHaveLength(1);
  });
});

// ---------------------------------------------------------------------------------------------
// Failures
// ---------------------------------------------------------------------------------------------

describe('EvaluationQueue: a calculation that fails', () => {
  it('a rejected calculation is reported once, nothing is published, and the next edit recalculates everything', async () => {
    const h = setup();
    const a = withSlope(h.initial, 'A', 3);
    const ab = withSlope(a, 'B', 7);
    const abc = withSlope(ab, 'C', 9);
    const crash = new Error('Compute worker crashed');

    h.schedule(a, ['A']);
    await flush();
    h.client.at(0).reject(crash);
    await flush();
    expect(h.failures).toEqual([crash]);
    expect(h.published).toHaveLength(0);

    // The edit to A was never calculated: an incremental run for B alone would leave fit A stale.
    h.schedule(ab, ['B']);
    await flush();
    const retry = h.client.open()[0];
    expect(retry.workspace).toBe(ab);
    expectFull(retry);
    await h.answer(retry);
    expect(h.published).toHaveLength(1);
    expect(slopes(h.lastPublished().snapshot)).toEqual(cleanSlopes(ab));
    expect(h.failures).toHaveLength(1);

    // Once a result is accepted, edits are incremental again.
    h.schedule(abc, ['C']);
    await flush();
    const next = h.client.open()[0];
    expect(next.previousSnapshot).toBe(h.lastPublished().snapshot);
    expect(next.dirtyNodeIds).toEqual(['C']);
    await h.answer(next);
    expect(slopes(h.lastPublished().snapshot)).toEqual(cleanSlopes(abc));
    h.expectOnlyNewestPublished();
  });

  it('a styling change after a failed calculation also recalculates everything (never the cheap path)', async () => {
    const h = setup();
    const a = withSlope(h.initial, 'A', 3);
    const styled = { ...a, name: 'Restyled' };

    h.schedule(a, ['A']);
    await flush();
    h.client.at(0).reject(new Error('boom'));
    await flush();
    expect(h.failures).toHaveLength(1);

    h.schedule(styled, []);
    await flush();
    const retry = h.client.open()[0];
    expect(retry.workspace).toBe(styled);
    expectFull(retry);
    await h.answer(retry);
    expect(slopes(h.lastPublished().snapshot)).toEqual(cleanSlopes(styled));
  });

  it('a calculation that fails while a newer project is waiting: no failure is reported, the newer project is calculated in full', async () => {
    const h = setup();
    const a = withSlope(h.initial, 'A', 3);
    const ab = withSlope(a, 'B', 7);

    h.schedule(a, ['A']);
    await flush();
    h.schedule(ab, ['B']);
    await flush();
    h.client.at(0).reject(new Error('boom'));
    await flush();

    expect(h.failures).toEqual([]);
    expect(h.published).toHaveLength(0);
    const second = h.client.at(1);
    expect(second.workspace).toBe(ab);
    expectFull(second);
    await h.answer(second);
    expect(h.published).toHaveLength(1);
    expect(slopes(h.lastPublished().snapshot)).toEqual(cleanSlopes(ab));
    h.expectOnlyNewestPublished();
  });

  it('every calculation failing: one failure per attempt, each new attempt is a full calculation', async () => {
    const h = setup();
    let ws = h.initial;
    for (let i = 0; i < 3; i++) {
      ws = withSlope(ws, 'A', 3 + i);
      h.schedule(ws, ['A']);
      await flush();
      const open = h.client.open();
      expect(open).toHaveLength(1);
      expect(open[0].workspace).toBe(ws);
      if (i > 0) expectFull(open[0]);
      open[0].reject(new Error(`boom ${i}`));
      await flush();
      expect(h.failures).toHaveLength(i + 1);
    }
    expect(h.published).toHaveLength(0);
  });

  it('a client that throws instead of returning a promise is handled like a failed calculation', async () => {
    const h = setup();
    const a = withSlope(h.initial, 'A', 3);
    const ab = withSlope(a, 'B', 7);
    const thrown = new Error('could not post to the worker');

    h.client.throwOnNextCall = thrown;
    h.schedule(a, ['A']);
    await flush();
    expect(h.failures).toEqual([thrown]);
    expect(h.client.calls).toHaveLength(0);

    // The queue is not left "running": the next edit starts a (full) calculation.
    h.schedule(ab, ['B']);
    await flush();
    expect(h.client.calls).toHaveLength(1);
    expectFull(h.client.at(0));
    await h.answer(h.client.at(0));
    expect(slopes(h.lastPublished().snapshot)).toEqual(cleanSlopes(ab));
  });
});

describe('EvaluationQueue: a reply of null (the client says the call was superseded)', () => {
  it('with a newer project waiting: nothing is reported, the follow-up still covers every changed table', async () => {
    const h = setup();
    const a = withSlope(h.initial, 'A', 3);
    const ab = withSlope(a, 'B', 7);

    h.schedule(a, ['A']);
    await flush();
    h.schedule(ab, ['B']);
    await flush();
    h.client.at(0).resolve(null);
    await flush();

    expect(h.failures).toEqual([]);
    expect(h.published).toHaveLength(0);
    const second = h.client.at(1);
    expect(second.workspace).toBe(ab);
    if (second.previousSnapshot !== undefined) {
      expect(second.previousSnapshot).toBe(h.initialSnapshot);
      expect(sorted(second.dirtyNodeIds)).toEqual(['A', 'B']);
    }
    await h.answer(second);
    expect(slopes(h.lastPublished().snapshot)).toEqual(cleanSlopes(ab));
    h.expectOnlyNewestPublished();
  });

  it('with nothing newer: never published as a result; the next edit does not build on the missing calculation', async () => {
    const h = setup();
    const a = withSlope(h.initial, 'A', 3);
    const ab = withSlope(a, 'B', 7);

    h.schedule(a, ['A']);
    await flush();
    h.client.at(0).resolve(null);
    await flush();
    expect(h.published).toHaveLength(0);
    // The queue may tell the store (as it does today) or run the project again, but not go quiet.
    expect(h.failures.length + h.client.open().length).toBeGreaterThan(0);

    h.schedule(ab, ['B']);
    await flush();
    // Let any calculation for the older project finish first; the one for `ab` is what matters.
    for (let guard = 0; h.client.open().length > 0 && guard < 5; guard++) {
      const open = h.client.open()[0];
      if (open.workspace === ab && open.previousSnapshot !== undefined) {
        // Incremental is only sound if A is still marked as changed against the old snapshot.
        expect(open.previousSnapshot).toBe(h.initialSnapshot);
        expect(sorted(open.dirtyNodeIds)).toEqual(['A', 'B']);
      }
      await h.answer(open);
    }
    expect(slopes(h.lastPublished().snapshot)).toEqual(cleanSlopes(ab));
    h.expectOnlyNewestPublished();
  });
});

// ---------------------------------------------------------------------------------------------
// Re-entrancy
// ---------------------------------------------------------------------------------------------

describe('EvaluationQueue: schedule() called from inside the callbacks', () => {
  it('from inside publish: a second run starts after publish returns, incremental on the snapshot just published', async () => {
    const client = new ManualClient();
    const initial = project();
    const a = withSlope(initial, 'A', 3);
    const ab = withSlope(a, 'B', 7);
    const published: EvaluateJobResult[] = [];
    const failures: unknown[] = [];
    const holder: { queue: EvaluationQueue | null } = { queue: null };
    holder.queue = new EvaluationQueue(
      client,
      evaluateWorkspace(initial, { generateMethods: false }).snapshot,
      (result) => {
        published.push(result);
        if (published.length === 1) holder.queue?.schedule(ab, ['B']);
      },
      (error) => {
        failures.push(error);
      },
    );

    holder.queue.schedule(a, ['A']);
    await flush();
    client.at(0).resolve(engineAnswer(client.at(0)));
    await flush();

    expect(published).toHaveLength(1);
    expect(client.calls).toHaveLength(2);
    expect(client.at(1).workspace).toBe(ab);
    expect(client.at(1).previousSnapshot).toBe(published[0].snapshot);
    expect(client.at(1).dirtyNodeIds).toEqual(['B']);
    client.at(1).resolve(engineAnswer(client.at(1)));
    await flush();
    expect(published).toHaveLength(2);
    expect(slopes(published[1].snapshot)).toEqual(cleanSlopes(ab));
    expect(failures).toEqual([]);
    expect(client.calls).toHaveLength(2);
  });

  it('from inside fail: the retry starts after fail returns and is a full calculation', async () => {
    const client = new ManualClient();
    const initial = project();
    const a = withSlope(initial, 'A', 3);
    const published: EvaluateJobResult[] = [];
    const failures: unknown[] = [];
    const holder: { queue: EvaluationQueue | null } = { queue: null };
    holder.queue = new EvaluationQueue(
      client,
      evaluateWorkspace(initial, { generateMethods: false }).snapshot,
      (result) => {
        published.push(result);
      },
      (error) => {
        failures.push(error);
        if (failures.length === 1) holder.queue?.schedule(a, ['A']);
      },
    );

    holder.queue.schedule(a, ['A']);
    await flush();
    client.at(0).reject(new Error('boom'));
    await flush();

    expect(failures).toHaveLength(1);
    expect(client.calls).toHaveLength(2);
    expect(client.at(1).workspace).toBe(a);
    expectFull(client.at(1));
    client.at(1).resolve(engineAnswer(client.at(1)));
    await flush();
    expect(published).toHaveLength(1);
    expect(slopes(published[0].snapshot)).toEqual(cleanSlopes(a));
    expect(failures).toHaveLength(1);
  });

  it('a publish callback that throws: the failure is reported, the queue keeps working, the next run is a full calculation', async () => {
    const client = new ManualClient();
    const initial = project();
    const a = withSlope(initial, 'A', 3);
    const ab = withSlope(a, 'B', 7);
    const published: EvaluateJobResult[] = [];
    const failures: unknown[] = [];
    const renderError = new Error('render failed');
    let attempts = 0;
    const queue = new EvaluationQueue(
      client,
      evaluateWorkspace(initial, { generateMethods: false }).snapshot,
      (result) => {
        attempts += 1;
        if (attempts === 1) throw renderError;
        published.push(result);
      },
      (error) => {
        failures.push(error);
      },
    );

    queue.schedule(a, ['A']);
    await flush();
    client.at(0).resolve(engineAnswer(client.at(0)));
    await flush();
    expect(failures).toEqual([renderError]);
    expect(published).toHaveLength(0);

    queue.schedule(ab, ['B']);
    await flush();
    expect(client.calls).toHaveLength(2);
    expectFull(client.at(1));
    client.at(1).resolve(engineAnswer(client.at(1)));
    await flush();
    expect(published).toHaveLength(1);
    expect(slopes(published[0].snapshot)).toEqual(cleanSlopes(ab));
  });
});

// ---------------------------------------------------------------------------------------------
// Many interleavings, checked against a small model of what must hold
// ---------------------------------------------------------------------------------------------

/** Small deterministic generator, so the interleavings are the same on every run. */
function generator(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe('EvaluationQueue: 40 fixed pseudo-random interleavings of edits, refreshes, replies, nulls and failures', () => {
  it('never runs two calculations at once, never builds on a stale base, never publishes an older project, ends on a clean result', async () => {
    let totalCalls = 0;
    let totalPublished = 0;
    let totalFailures = 0;
    for (let seed = 1; seed <= 40; seed++) {
      const random = generator(seed);
      const h = setup();
      const pick = <T>(items: readonly T[]): T => items[Math.floor(random() * items.length)];

      // The model: everything scheduled so far, in order. A base snapshot is sound for a call when
      // it is correct for some scheduled project and every change scheduled after that project is
      // in the call's id list (so no full refresh may lie in between). A failure reported to the
      // store is recorded like a full refresh: nothing older may be built on after it.
      const log: Array<{ full: boolean; ids: readonly string[] }> = [];
      /** How much of the log had been written when each project was scheduled. */
      const scheduledAt = new Map<SigCurveWorkspace, number>([[h.initial, 0]]);
      /** Snapshots known to be correct for a project, with that project's position in the log. */
      const correctAt = new Map<ComputedWorkspaceSnapshot, number>([[h.initialSnapshot, 0]]);
      let ws = h.initial; // newest project scheduled
      let shown = h.initialSnapshot; // the last published snapshot
      let shownFor = h.initial; // the project it was published for
      let seenCalls = 0;
      let seenPublished = 0;
      let seenFailures = 0;
      let nextSlope = 10;

      const schedule = (next: SigCurveWorkspace, ids?: readonly string[]) => {
        ws = next;
        log.push({ full: ids === undefined, ids: ids ?? [] });
        scheduledAt.set(next, log.length);
        h.schedule(next, ids);
      };
      const answer = async (call: Call) => {
        const result = await h.answer(call);
        // The call was checked to be sound when it was made, so its reply is correct for its project.
        correctAt.set(result.snapshot, scheduledAt.get(call.workspace) ?? 0);
      };
      const observe = () => {
        while (seenPublished < h.published.length) {
          const result = h.published[seenPublished++];
          expect(slopes(result.snapshot)).toEqual(cleanSlopes(ws)); // for the newest project, and correct
          shown = result.snapshot;
          shownFor = ws;
        }
        while (seenFailures < h.failures.length) {
          seenFailures++;
          log.push({ full: true, ids: [] });
        }
        while (seenCalls < h.client.calls.length) {
          const call = h.client.at(seenCalls++);
          expect(call.workspace).toBe(ws); // always the newest project
          if (call.previousSnapshot === undefined) {
            expect(call.dirtyNodeIds).toBeUndefined();
            continue;
          }
          const seen = correctAt.get(call.previousSnapshot);
          expect(seen).toBeDefined(); // a snapshot the engine really produced for a scheduled project
          for (const later of log.slice(seen)) {
            expect(later.full).toBe(false);
            for (const id of later.ids) expect(call.dirtyNodeIds).toContain(id);
          }
        }
        expect(h.client.open().length).toBeLessThanOrEqual(1); // one calculation at a time
      };

      for (let step = 0; step < 30; step++) {
        const roll = random();
        if (roll < 0.4) {
          const id = pick(TABLE_IDS);
          schedule(withSlope(ws, id, nextSlope++), [id]);
        } else if (roll < 0.5) {
          schedule({ ...ws, name: `style ${step}` }, []);
        } else if (roll < 0.6) {
          schedule(withSlope(ws, pick(TABLE_IDS), nextSlope++)); // data changed with no ids given, as undo does
        } else {
          const open = h.client.open()[0];
          if (open) {
            const outcome = random();
            if (outcome < 0.7) await answer(open);
            else if (outcome < 0.85) open.resolve(null);
            else open.reject(new Error(`failure in sequence ${seed}, step ${step}`));
          }
        }
        await flush();
        observe();
      }

      // Let everything finish, then make sure the queue can still reach a clean result.
      for (let guard = 0; h.client.open().length > 0 && guard < 10; guard++) {
        await answer(h.client.open()[0]);
        observe();
      }
      expect(h.client.open()).toHaveLength(0);
      if (shownFor !== ws) {
        // The last attempt failed or came back null and nothing is running: the store has to ask again.
        schedule({ ...ws, name: 'after the failure' }, []);
        await flush();
        observe();
        for (let guard = 0; h.client.open().length > 0 && guard < 10; guard++) {
          await answer(h.client.open()[0]);
          observe();
        }
      }
      expect(shownFor).toBe(ws);
      expect(slopes(shown)).toEqual(cleanSlopes(ws));
      h.expectOnlyNewestPublished();
      totalCalls += h.client.calls.length;
      totalPublished += h.published.length;
      totalFailures += h.failures.length;
    }
    // The sequences really exercise all three outcomes.
    expect(totalCalls).toBeGreaterThan(200);
    expect(totalPublished).toBeGreaterThan(80);
    expect(totalFailures).toBeGreaterThan(10);
  });
});

// ---------------------------------------------------------------------------------------------
// The real compute client: in this thread (no Worker), and over a stand-in Worker
// ---------------------------------------------------------------------------------------------

/** Stands in for the browser's Worker: records what is posted and replies when the test says so. */
class FakeWorker {
  static created: FakeWorker[] = [];
  onmessage: ((event: { data: ComputeWorkerResponse }) => void) | null = null;
  onerror: ((event: { message: string }) => void) | null = null;
  readonly requests: ComputeWorkerRequest[] = [];
  /** When set, `postMessage` throws it (as the browser does for data that cannot be cloned). */
  postError: Error | null = null;

  constructor() {
    FakeWorker.created.push(this);
  }

  postMessage(request: ComputeWorkerRequest): void {
    if (this.postError) throw this.postError;
    // A real worker receives a structured clone, never the caller's own objects.
    this.requests.push(structuredClone(request));
  }

  terminate(): void {}

  evaluateRequest(index: number): Extract<ComputeWorkerRequest, { type: 'evaluate' }> {
    const request = this.requests[index];
    if (!request || request.type !== 'evaluate') throw new Error(`request ${index} is not an evaluate request`);
    return request;
  }

  /** Reply to request `index` with what the worker computes for it. */
  reply(index: number): void {
    const request = this.evaluateRequest(index);
    const res = evaluateWorkspace(request.workspace, {
      previousSnapshot: request.previousSnapshot,
      dirtyNodeIds: request.dirtyNodeIds,
      generateMethods: false,
      shareImmutableInputs: true,
    });
    this.onmessage?.({
      data: {
        type: 'evaluated',
        jobId: request.jobId,
        snapshot: structuredClone(res.snapshot),
        evaluatedTransformIds: res.evaluatedTransformIds,
        evaluatedAnalysisIds: res.evaluatedAnalysisIds,
        errors: res.errors,
        elapsedMs: 1,
      },
    });
  }

  replyError(index: number, message: string): void {
    this.onmessage?.({ data: { type: 'error', jobId: this.evaluateRequest(index).jobId, message } });
  }
}

function lastWorker(): FakeWorker {
  const worker = FakeWorker.created[FakeWorker.created.length - 1];
  if (!worker) throw new Error('the client did not create a worker');
  return worker;
}

/** Providers mounted by the store tests at the end of this file. */
const mountedRoots: Root[] = [];

afterEach(async () => {
  for (const root of mountedRoots.splice(0)) {
    await act(async () => {
      root.unmount();
    });
  }
  storeClient.current = null;
  vi.unstubAllGlobals();
  FakeWorker.created.length = 0;
});

describe('SigCurveComputeClient in this thread (no Worker available)', () => {
  it('overlapping evaluate() calls both get their own result: null is not possible here', async () => {
    vi.stubGlobal('Worker', undefined);
    const client = new SigCurveComputeClient();
    const initial = project();
    const a = withSlope(initial, 'A', 3);
    const ab = withSlope(a, 'B', 7);

    const [first, second] = await Promise.all([client.evaluate(a), client.evaluate(ab)]);
    expect(first).not.toBeNull();
    expect(second).not.toBeNull();
    expect(slopes((first as EvaluateJobResult).snapshot)).toEqual(cleanSlopes(a));
    expect(slopes((second as EvaluateJobResult).snapshot)).toEqual(cleanSlopes(ab));
  });

  it('driven by the queue: three back-to-back rounds, then separate edits, then a styling change', async () => {
    vi.stubGlobal('Worker', undefined);
    const client = new SigCurveComputeClient();
    const log: Array<{ dirty: string[] | undefined; incremental: boolean; refitted: readonly string[] | null }> = [];
    const recording: Pick<SigCurveComputeClient, 'evaluate'> = {
      evaluate: async (workspace, options = {}) => {
        const res = await client.evaluate(workspace, options);
        log.push({
          dirty: sorted(options.dirtyNodeIds),
          incremental: options.previousSnapshot !== undefined,
          refitted: res ? [...res.evaluatedAnalysisIds].sort() : null,
        });
        return res;
      },
    };
    const initial = project();
    const published: EvaluateJobResult[] = [];
    const failures: unknown[] = [];
    const queue = new EvaluationQueue(
      recording,
      evaluateWorkspace(initial, { generateMethods: false }).snapshot,
      (result) => {
        published.push(result);
      },
      (error) => {
        failures.push(error);
      },
    );

    let ws = initial;
    for (let round = 0; round < 3; round++) {
      ws = withSlope(ws, 'A', 3 + round);
      queue.schedule(ws, ['A']);
      ws = withSlope(ws, 'B', 7 + round);
      queue.schedule(ws, ['B']);
      await flush();
      expect(published).toHaveLength(round + 1);
      expect(slopes(published[round].snapshot)).toEqual(cleanSlopes(ws));
      expect(slopeOf(published[round].snapshot, 'fitA')).toBeCloseTo(lineSlope(3 + round), 8);
      expect(log[round]).toEqual({ dirty: ['A', 'B'], incremental: true, refitted: ['fitA', 'fitB', 'fitLogA'] });
    }

    ws = withSlope(ws, 'A', 10);
    queue.schedule(ws, ['A']);
    await flush();
    ws = withSlope(ws, 'B', 11);
    queue.schedule(ws, ['B']);
    await flush();
    expect(log[3]).toEqual({ dirty: ['A'], incremental: true, refitted: ['fitA', 'fitLogA'] });
    expect(log[4]).toEqual({ dirty: ['B'], incremental: true, refitted: ['fitB'] });
    expect(slopes(published[4].snapshot)).toEqual(cleanSlopes(ws));

    ws = { ...ws, name: 'Restyled' };
    queue.schedule(ws, []);
    await flush();
    expect(log[5]).toEqual({ dirty: [], incremental: true, refitted: [] });
    expect(published).toHaveLength(6);
    expect(slopes(published[5].snapshot)).toEqual(cleanSlopes(ws));
    // The raw tables handed to the store are the project's own (nothing else is on screen).
    expect(published[5].resolvedTables.A).toBe(ws.tables[0]);
    expect(failures).toEqual([]);
  });
});

describe('SigCurveComputeClient over a Worker', () => {
  it('two overlapping evaluate() calls: the later one gets its result, the earlier one is never given another call\'s result', async () => {
    vi.stubGlobal('Worker', FakeWorker);
    const client = new SigCurveComputeClient();
    const initial = project();
    const a = withSlope(initial, 'A', 3);
    const ab = withSlope(a, 'B', 7);

    const first = client.evaluate(a);
    const second = client.evaluate(ab);
    const worker = lastWorker();
    expect(worker.requests).toHaveLength(2);
    worker.reply(0);
    worker.reply(1);

    const earlier = await first;
    const later = await second;
    // Today the earlier call resolves to null (superseded). It must never carry the later project's numbers.
    if (earlier !== null) expect(slopes(earlier.snapshot)).toEqual(cleanSlopes(a));
    expect(later).not.toBeNull();
    const result = later as EvaluateJobResult;
    expect(slopes(result.snapshot)).toEqual(cleanSlopes(ab));
    // Raw tables are not sent back by the worker: they are the caller's own; derived tables come from the reply.
    expect(Object.keys(result.resolvedTables).sort()).toEqual(['A', 'B', 'C', 'logA']);
    expect(result.resolvedTables.A).toBe(ab.tables[0]);
    expect(result.resolvedTables.logA).toBe(result.snapshot.derivedTables.logA);
  });

  it('an error reply, a crash of the worker and a failing postMessage all reject; the client works again afterwards', async () => {
    vi.stubGlobal('Worker', FakeWorker);
    const client = new SigCurveComputeClient();
    const initial = project();

    const errored = client.evaluate(initial);
    lastWorker().replyError(0, 'Circular dependency detected');
    await expect(errored).rejects.toThrow('Circular dependency detected');

    const crashed = client.evaluate(initial);
    lastWorker().onerror?.({ message: 'out of memory' });
    await expect(crashed).rejects.toThrow('out of memory');

    // After a crash the client starts a new worker for the next call.
    const createdBefore = FakeWorker.created.length;
    const unpostable = client.evaluate(initial);
    expect(FakeWorker.created.length).toBe(createdBefore + 1);
    const worker = lastWorker();
    expect(worker.requests).toHaveLength(1);
    worker.reply(0);
    expect(await unpostable).not.toBeNull();

    worker.postError = new Error('DataCloneError');
    await expect(client.evaluate(initial)).rejects.toThrow('DataCloneError');
    worker.postError = null;
    const again = client.evaluate(initial);
    worker.reply(1);
    const result = await again;
    expect(result).not.toBeNull();
    expect(slopes((result as EvaluateJobResult).snapshot)).toEqual(cleanSlopes(initial));
  });

  it('driven by the queue: one request at a time, so no reply is superseded and B waits for A\'s reply', async () => {
    vi.stubGlobal('Worker', FakeWorker);
    const client = new SigCurveComputeClient();
    const initial = project();
    const initialSnapshot = evaluateWorkspace(initial, { generateMethods: false }).snapshot;
    const a = withSlope(initial, 'A', 3);
    const ab = withSlope(a, 'B', 7);
    const published: EvaluateJobResult[] = [];
    const failures: unknown[] = [];
    const queue = new EvaluationQueue(
      client,
      initialSnapshot,
      (result) => {
        published.push(result);
      },
      (error) => {
        failures.push(error);
      },
    );

    queue.schedule(a, ['A']);
    await flush();
    const worker = lastWorker();
    expect(worker.requests).toHaveLength(1);
    queue.schedule(ab, ['B']);
    await flush();
    expect(worker.requests).toHaveLength(1); // nothing is posted while A's request is out

    worker.reply(0);
    await flush();
    expect(published).toHaveLength(0);
    expect(failures).toEqual([]);
    expect(worker.requests).toHaveLength(2);
    const second = worker.evaluateRequest(1);
    expect(sorted(second.dirtyNodeIds)).toEqual(['B']); // on top of A's finished result
    expect(second.previousSnapshot).not.toEqual(initialSnapshot);

    worker.reply(1);
    await flush();
    expect(failures).toEqual([]);
    expect(published).toHaveLength(1);
    expect(slopes(published[0].snapshot)).toEqual(cleanSlopes(ab));
    expect(published[0].resolvedTables.A).toBe(ab.tables[0]);
  });

  it('a worker error with a newer edit waiting is not reported; the newer project is calculated in full', async () => {
    vi.stubGlobal('Worker', FakeWorker);
    const client = new SigCurveComputeClient();
    const initial = project();
    const a = withSlope(initial, 'A', 3);
    const ab = withSlope(a, 'B', 7);
    const published: EvaluateJobResult[] = [];
    const failures: unknown[] = [];
    const queue = new EvaluationQueue(
      client,
      evaluateWorkspace(initial, { generateMethods: false }).snapshot,
      (result) => {
        published.push(result);
      },
      (error) => {
        failures.push(error);
      },
    );

    queue.schedule(a, ['A']);
    await flush();
    queue.schedule(ab, ['B']);
    await flush();
    const worker = lastWorker();
    worker.replyError(0, 'boom');
    await flush();
    expect(failures).toEqual([]);
    expect(worker.requests).toHaveLength(2);
    expect(worker.evaluateRequest(1).previousSnapshot).toBeUndefined();
    expect(worker.evaluateRequest(1).dirtyNodeIds).toBeUndefined();
    worker.reply(1);
    await flush();
    expect(published).toHaveLength(1);
    expect(slopes(published[0].snapshot)).toEqual(cleanSlopes(ab));
  });

  it('another evaluate() on the same client while the queue\'s request is out: the queue never shows the other caller\'s numbers and is not left silent', async () => {
    vi.stubGlobal('Worker', FakeWorker);
    const client = new SigCurveComputeClient();
    const initial = project();
    const a = withSlope(initial, 'A', 3);
    const elsewhere = withSlope(initial, 'C', 9);
    const published: EvaluateJobResult[] = [];
    const failures: unknown[] = [];
    const queue = new EvaluationQueue(
      client,
      evaluateWorkspace(initial, { generateMethods: false }).snapshot,
      (result) => {
        published.push(result);
      },
      (error) => {
        failures.push(error);
      },
    );

    queue.schedule(a, ['A']);
    await flush();
    const other = client.evaluate(elsewhere); // any second user of the shared client
    const worker = lastWorker();
    // Reply to everything, including anything the queue asks for in response.
    for (let next = 0; next < worker.requests.length && next < 10; next++) {
      worker.reply(next);
      await flush();
    }

    const otherResult = await other;
    if (otherResult !== null) expect(slopes(otherResult.snapshot)).toEqual(cleanSlopes(elsewhere));
    // Today the queue's own reply comes back as null ("superseded" by the other call) and is
    // reported to the store as a failed calculation, with nothing run again.
    expect(published.length + failures.length).toBeGreaterThan(0);
    for (const result of published) expect(slopes(result.snapshot)).toEqual(cleanSlopes(a));
  });

  it('a styling change on current results is calculated in this thread, without a worker request', async () => {
    vi.stubGlobal('Worker', FakeWorker);
    const client = new SigCurveComputeClient();
    const initial = project();
    const initialSnapshot = evaluateWorkspace(initial, { generateMethods: false }).snapshot;
    const published: EvaluateJobResult[] = [];
    const queue = new EvaluationQueue(
      client,
      initialSnapshot,
      (result) => {
        published.push(result);
      },
      () => {},
    );

    const styled = { ...initial, name: 'Restyled' };
    queue.schedule(styled, []);
    await flush();
    expect(FakeWorker.created).toHaveLength(0);
    expect(published).toHaveLength(1);
    expect(published[0].evaluatedAnalysisIds).toEqual([]);
    expect(slopes(published[0].snapshot)).toEqual(cleanSlopes(styled));
    // Unchanged fits are the very same objects as in the snapshot they were taken from.
    expect(published[0].snapshot.results.fitA).toBe(initialSnapshot.results.fitA);
  });
});

// ---------------------------------------------------------------------------------------------
// The store: what each action asks the queue for (real StudioProvider, hand-answered client)
//
// No DOM library is installed in this repository, so the provider is mounted with
// `react-dom/client` on a minimal stand-in for the container and `window`. The provider renders
// no DOM nodes of its own, so all of its hooks, state updates and effects run for real.
// ---------------------------------------------------------------------------------------------

/** `project()` with a graph for tables A and B and a two-panel figure, so styling and panel moves exist. */
function storeProject(): SigCurveWorkspace {
  const base = project();
  const plots = ['A', 'B'].map((id) =>
    createDefaultPlotSpec({ id: `p${id}`, name: `plot ${id}`, sourceId: id, analysisIds: [`fit${id}`], kind: 'xy' }),
  );
  const figure = createDefaultLayoutSpec({ id: 'L', name: 'Figure 1', widthMm: 174, heightMm: 72 });
  return {
    ...base,
    plots,
    layouts: [
      {
        ...figure,
        panels: plots.map((p, i) => ({ id: `panel${i}`, plotId: p.id, xMm: 4 + i * 84, yMm: 4, widthMm: 80, heightMm: 62 })),
      },
    ],
  };
}

/** The least of a browser the provider and React DOM touch when nothing but `null` is rendered. */
function installBrowserStandIn(): Element {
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
  const fakeWindow: Record<string, unknown> = {
    document: fakeDocument,
    HTMLIFrameElement: FakeIFrame,
    addEventListener: noop,
    removeEventListener: noop,
    // Toast and autosave timers never fire: nothing here may depend on wall-clock time.
    setTimeout: () => 0,
    clearTimeout: noop,
    location: { search: '', hash: '', hostname: 'panelwise.test', pathname: '/', href: 'http://panelwise.test/' },
    history: { replaceState: noop },
    innerWidth: 1440,
    innerHeight: 900,
    event: undefined,
  };
  fakeDocument.defaultView = fakeWindow;
  const stored = new Map<string, string>();
  vi.stubGlobal('window', fakeWindow);
  vi.stubGlobal('document', fakeDocument);
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => void stored.set(key, value),
    removeItem: (key: string) => void stored.delete(key),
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

async function mountStore(initialWorkspace: SigCurveWorkspace) {
  const container = installBrowserStandIn();
  const client = new ManualClient();
  storeClient.current = client as unknown as typeof storeClient.current;
  const seen: { studio: StudioContextValue | null } = { studio: null };
  function Probe(): null {
    seen.studio = useStudio();
    return null;
  }
  const root = createRoot(container);
  mountedRoots.push(root);
  await act(async () => {
    root.render(createElement(StudioProvider, { initialWorkspace, children: createElement(Probe) }));
  });
  /** The provider's current value, as any component reading `useStudio()` sees it. */
  const studio = (): StudioContextValue => {
    if (!seen.studio) throw new Error('the provider did not render');
    return seen.studio;
  };
  return {
    client,
    studio,
    /** One user action, with React and the queue's microtask flushed. */
    user: (action: (s: StudioContextValue) => void): Promise<void> =>
      act(async () => {
        action(studio());
      }),
    /** Hand back what the engine computes for this call. */
    async reply(call: Call): Promise<EvaluateJobResult> {
      const result = engineAnswer(call);
      await act(async () => {
        call.resolve(result);
      });
      return result;
    },
    crash: (call: Call, message: string): Promise<void> =>
      act(async () => {
        call.reject(new Error(message));
      }),
  };
}

describe('StudioProvider: what each action asks the queue for', () => {
  it('a table edit is calculated from the very snapshot on screen, the next edit from the one that replaced it', async () => {
    const m = await mountStore(storeProject());
    const shown = m.studio().snapshot;
    expect(shown.pending).toBeUndefined();
    expect(m.client.calls).toHaveLength(0);

    await m.user((s) => s.updateTable('A', () => xyTable('A', 3), 'Edit A'));
    expect(m.client.calls).toHaveLength(1);
    const first = m.client.at(0);
    expect(first.workspace).toBe(m.studio().workspace);
    expect(first.previousSnapshot).toBe(shown);
    expect(first.dirtyNodeIds).toEqual(['A']);
    expect(m.studio().computing).toBe(true);
    expect(m.studio().snapshot.pending).toBe(true);

    await m.reply(first);
    expect(m.studio().computing).toBe(false);
    expect(m.studio().snapshot.pending).toBeUndefined();
    expect(slopes(m.studio().snapshot)).toEqual(cleanSlopes(m.studio().workspace));
    expect(m.studio().resolvedTables.A).toBe(m.studio().workspace.tables[0]);

    const shownNow = m.studio().snapshot;
    await m.user((s) => s.updateTable('B', () => xyTable('B', 7), 'Edit B'));
    expect(m.client.at(1).previousSnapshot).toBe(shownNow);
    expect(m.client.at(1).dirtyNodeIds).toEqual(['B']);
    await m.reply(m.client.at(1));
    expect(slopes(m.studio().snapshot)).toEqual(cleanSlopes(m.studio().workspace));
    expect(m.client.calls).toHaveLength(2);
  });

  it('two table edits in one tick are one calculation covering both tables', async () => {
    const m = await mountStore(storeProject());
    const shown = m.studio().snapshot;

    await m.user((s) => {
      s.updateTable('A', () => xyTable('A', 3), 'Edit A');
      s.updateTable('B', () => xyTable('B', 7), 'Edit B');
    });
    expect(m.client.calls).toHaveLength(1);
    expect(m.client.at(0).workspace).toBe(m.studio().workspace);
    expect(m.client.at(0).previousSnapshot).toBe(shown);
    expect(sorted(m.client.at(0).dirtyNodeIds)).toEqual(['A', 'B']);
    await m.reply(m.client.at(0));
    expect(slopes(m.studio().snapshot)).toEqual(cleanSlopes(m.studio().workspace));
    expect(slopeOf(m.studio().snapshot, 'fitA')).toBeCloseTo(lineSlope(3), 8);
    expect(slopeOf(m.studio().snapshot, 'fitB')).toBeCloseTo(lineSlope(7), 8);
  });

  it('a graph style change is a cheap pass on the snapshot on screen; a panel move starts no calculation', async () => {
    const m = await mountStore(storeProject());
    const shown = m.studio().snapshot;

    await m.user((s) => s.updatePlot('pA', (p) => ({ ...p, errorBar: 'sem' }), 'Style'));
    expect(m.client.calls).toHaveLength(1);
    expect(m.client.at(0).workspace).toBe(m.studio().workspace);
    expect(m.client.at(0).previousSnapshot).toBe(shown);
    expect(m.client.at(0).dirtyNodeIds).toEqual([]);
    const reply = await m.reply(m.client.at(0));
    expect(reply.evaluatedAnalysisIds).toEqual([]);
    expect(m.studio().computing).toBe(false);
    expect(slopes(m.studio().snapshot)).toEqual(cleanSlopes(m.studio().workspace));

    await m.user((s) =>
      s.updateLayout('L', (l) => ({ ...l, panels: l.panels.map((p, i) => (i === 0 ? { ...p, xMm: 6 } : p)) }), 'Move'),
    );
    expect(m.studio().workspace.layouts[0].panels[0].xMm).toBe(6);
    expect(m.client.calls).toHaveLength(1); // nothing scheduled for the move
    expect(m.studio().computing).toBe(false);
    expect(m.studio().snapshot.pending).toBeUndefined();
  });

  it('a changed transform or analysis is scheduled by its own id; deleting a table is a full recalculation', async () => {
    const m = await mountStore(storeProject());

    await m.user((s) => s.updateTransform('logA', (t) => ({ ...t, steps: [{ id: 'step-1', kind: 'log10', target: 'both' }] })));
    expect(m.client.at(0).dirtyNodeIds).toEqual(['logA']);
    const afterTransform = await m.reply(m.client.at(0));
    expect([...afterTransform.evaluatedAnalysisIds]).toEqual(['fitLogA']); // only what depends on the transform
    expect(slopes(m.studio().snapshot)).toEqual(cleanSlopes(m.studio().workspace));

    const shown = m.studio().snapshot;
    await m.user((s) => s.updateAnalysis('fitB', (a) => ({ ...a, name: 'Fit of B' }), 'Rename analysis'));
    expect(m.client.at(1).previousSnapshot).toBe(shown);
    expect(m.client.at(1).dirtyNodeIds).toEqual(['fitB']);
    await m.reply(m.client.at(1));

    await m.user((s) => s.deleteTable('C'));
    expectFull(m.client.at(2));
    expect(m.client.at(2).workspace).toBe(m.studio().workspace);
    await m.reply(m.client.at(2));
    expect(Object.keys(m.studio().snapshot.results).sort()).toEqual(['fitA', 'fitB', 'fitLogA']);
    expect(m.studio().computing).toBe(false);
  });

  it('undo and redo recalculate everything, also when the undone edit is still being calculated', async () => {
    const m = await mountStore(storeProject());
    const before = m.studio().workspace;

    await m.user((s) => s.updateTable('A', () => xyTable('A', 3), 'Edit A'));
    const edited = m.studio().workspace;
    await m.user((s) => s.undo()); // while A's calculation is still out
    expect(m.studio().workspace).toBe(before);

    await m.reply(m.client.at(0)); // the reply for the edited project: not shown
    expect(m.studio().computing).toBe(true);
    expect(slopeOf(m.studio().snapshot, 'fitA')).toBeCloseTo(lineSlope(1), 8);
    const undoRun = m.client.at(1);
    expect(undoRun.workspace).toBe(before);
    expectFull(undoRun);
    await m.reply(undoRun);
    expect(m.studio().computing).toBe(false);
    expect(slopes(m.studio().snapshot)).toEqual(cleanSlopes(before));

    await m.user((s) => s.redo());
    const redoRun = m.client.at(2);
    expect(redoRun.workspace).toBe(edited);
    expectFull(redoRun);
    await m.reply(redoRun);
    expect(slopes(m.studio().snapshot)).toEqual(cleanSlopes(edited));
    expect(slopeOf(m.studio().snapshot, 'fitA')).toBeCloseTo(lineSlope(3), 8);
  });

  it('a project opened with saved results is recalculated in full; later edits build on that result, never on the saved one', async () => {
    const m = await mountStore(storeProject());
    const opened = withSlope(withSlope(storeProject(), 'A', 5), 'B', 6);
    // Saved results that belong to other data (slopes 1, 2, 3): `replaceWorkspace` puts them on screen directly.
    const savedResults = evaluateWorkspace(storeProject(), { generateMethods: false }).snapshot;

    await m.user((s) => s.replaceWorkspace({ ...opened, computedSnapshot: savedResults }, 'Opened'));
    expect(m.studio().snapshot.pending).toBe(true); // on screen, but flagged as not current
    const openRun = m.client.at(0);
    expect(openRun.workspace).toBe(m.studio().workspace);
    expectFull(openRun);

    // An edit before that full calculation is back: built on the full result, never on the saved one.
    await m.user((s) => s.updateTable('C', () => xyTable('C', 9), 'Edit C'));
    const openReply = await m.reply(openRun);
    expect(m.studio().computing).toBe(true);
    const second = m.client.at(1);
    expect(second.workspace).toBe(m.studio().workspace);
    expect(second.previousSnapshot).toBe(openReply.snapshot);
    expect(second.previousSnapshot).not.toBe(savedResults);
    expect(second.dirtyNodeIds).toEqual(['C']);
    await m.reply(second);
    expect(m.studio().computing).toBe(false);
    expect(m.studio().snapshot.pending).toBeUndefined();
    expect(slopes(m.studio().snapshot)).toEqual(cleanSlopes(m.studio().workspace));
    expect(slopeOf(m.studio().snapshot, 'fitA')).toBeCloseTo(lineSlope(5), 8);

    // Now an edit is incremental, on the snapshot on screen (the full result).
    const shown = m.studio().snapshot;
    expect(shown).not.toBe(savedResults);
    await m.user((s) => s.updateTable('B', () => xyTable('B', 7), 'Edit B'));
    const third = m.client.at(2);
    expect(third.previousSnapshot).toBe(shown);
    expect(third.dirtyNodeIds).toEqual(['B']);
    await m.reply(third);
    expect(slopes(m.studio().snapshot)).toEqual(cleanSlopes(m.studio().workspace));
  });

  it('loading an example project is a full recalculation, and so is an edit made before it is back', async () => {
    const m = await mountStore(storeProject());
    await m.user((s) => s.updateTable('A', () => xyTable('A', 3), 'Edit A')); // still out when the example is loaded

    await m.user((s) => s.loadFixture('dose-response-4pl'));
    const example = m.studio().workspace;
    expect(example.tables.some((t) => t.id === 'A')).toBe(false);
    await m.reply(m.client.at(0)); // the old project's reply
    expect(m.studio().computing).toBe(true);
    const run = m.client.at(1);
    expect(run.workspace).toBe(example);
    expectFull(run);

    const firstTable = example.tables[0];
    await m.user((s) => s.updateTable(firstTable.id, (t) => ({ ...t, name: `${t.name} (edited)` }), 'Rename table'));
    const exampleReply = await m.reply(run);
    const rerun = m.client.at(2);
    expect(rerun.workspace).toBe(m.studio().workspace);
    expect(rerun.previousSnapshot).toBe(exampleReply.snapshot); // the example's full result
    expect(rerun.dirtyNodeIds).toEqual([firstTable.id]);
    await m.reply(rerun);
    expect(m.studio().computing).toBe(false);
    const clean = evaluateWorkspace(m.studio().workspace, { generateMethods: false }).snapshot;
    expect(Object.keys(m.studio().snapshot.results).sort()).toEqual(Object.keys(clean.results).sort());
    expect(Object.keys(m.studio().snapshot.results).some((id) => FIT_IDS.includes(id))).toBe(false);
  });

  it('a failed calculation: results stay flagged as not current, and the next styling change recalculates everything', async () => {
    const m = await mountStore(storeProject());

    await m.user((s) => s.updateTable('A', () => xyTable('A', 3), 'Edit A'));
    await m.crash(m.client.at(0), 'Compute worker crashed');
    expect(m.studio().toast).toContain('Compute worker crashed');
    expect(m.studio().snapshot.pending).toBe(true);
    expect(slopeOf(m.studio().snapshot, 'fitA')).toBeCloseTo(lineSlope(1), 8); // still the fit of the old data

    // A panel move changes no result, so it must not clear the flag.
    await m.user((s) => s.updateLayout('L', (l) => ({ ...l, heightMm: l.heightMm + 1 }), 'Resize'));
    expect(m.studio().snapshot.pending).toBe(true);

    await m.user((s) => s.updatePlot('pA', (p) => ({ ...p, errorBar: 'sem' }), 'Style'));
    let recalculatedInFull = false;
    for (let guard = 0; m.client.open().length > 0 && guard < 5; guard++) {
      const call = m.client.open()[0];
      if (call.workspace === m.studio().workspace) {
        expectFull(call); // never the cheap path on the snapshot that misses A's edit
        recalculatedInFull = true;
      }
      await m.reply(call);
    }
    expect(recalculatedInFull).toBe(true);
    expect(m.studio().snapshot.pending).toBeUndefined();
    expect(slopes(m.studio().snapshot)).toEqual(cleanSlopes(m.studio().workspace));
    expect(slopeOf(m.studio().snapshot, 'fitA')).toBeCloseTo(lineSlope(3), 8);
  });

  // FAILS today: for an edit that changes no table, transform, analysis, graph or figure (project
  // name, notes, deposition details), `commitWorkspace` passes the caller's `undefined` id list on,
  // which the queue takes as "recalculate every analysis" (workspaceStore.tsx, commitWorkspace).
  it('renaming the project on current results does not recalculate any analysis', async () => {
    const m = await mountStore(storeProject());
    const shown = m.studio().snapshot;

    await m.user((s) => s.renameWorkspace('Renamed project'));
    expect(m.studio().workspace.name).toBe('Renamed project');

    const refitted: string[] = [];
    let fullRuns = 0;
    for (let guard = 0; m.client.open().length > 0 && guard < 5; guard++) {
      const call = m.client.open()[0];
      if (call.previousSnapshot === undefined) fullRuns += 1;
      else expect(call.previousSnapshot).toBe(shown);
      refitted.push(...(await m.reply(call)).evaluatedAnalysisIds);
    }
    expect(m.studio().snapshot.pending).toBeUndefined();
    expect(slopes(m.studio().snapshot)).toEqual(cleanSlopes(m.studio().workspace));
    expect(fullRuns).toBe(0);
    expect(refitted).toEqual([]);
  });
});
