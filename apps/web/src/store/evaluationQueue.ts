import type { ComputedWorkspaceSnapshot, SigCurveWorkspace } from '@sigcurve/stat-core';
import type { EvaluateJobResult, SigCurveComputeClient } from '../workers/computeClient';

/** One running calculation, one newest workspace. Dirty IDs are relative to the last finished
 * calculation: a result that arrives after newer changes were made is not shown, but it is the
 * base for the next run, so only what changed since it started is calculated again. */
export class EvaluationQueue {
  private latest?: SigCurveWorkspace;
  private dirty: Set<string> | undefined = new Set();
  private running = false;

  constructor(
    private client: Pick<SigCurveComputeClient, 'evaluate'>,
    private accepted: ComputedWorkspaceSnapshot,
    private publish: (result: EvaluateJobResult, workspace: SigCurveWorkspace) => void,
    private fail: (error: unknown) => void,
  ) {}

  schedule(workspace: SigCurveWorkspace, ids?: readonly string[]) {
    this.latest = workspace;
    if (!ids) this.dirty = undefined; // Full refresh dominates any incremental edits.
    else for (const id of ids) this.dirty?.add(id);
    if (this.running) return;
    this.running = true;
    queueMicrotask(() => void this.drain());
  }

  private async drain() {
    try {
      while (this.latest) {
        const workspace = this.latest;
        this.latest = undefined;
        const dirty = this.dirty;
        // Changes scheduled from here on are relative to this run's result.
        this.dirty = new Set();
        try {
          const result = await this.client.evaluate(workspace, {
            previousSnapshot: dirty ? this.accepted : undefined,
            dirtyNodeIds: dirty ? [...dirty] : undefined,
          });
          if (!result) throw new Error('Calculation was interrupted. Recalculate before exporting.');
          this.accepted = result.snapshot;
          if (this.latest) continue;
          this.publish(result, workspace);
        } catch (error) {
          this.dirty = undefined;
          if (!this.latest) this.fail(error);
        }
      }
    } finally {
      this.running = false;
    }
  }
}
