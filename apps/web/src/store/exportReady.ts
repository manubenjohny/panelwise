import type { ComputedWorkspaceSnapshot } from '@sigcurve/stat-core';

export function exportReady(studio: {
  snapshot: ComputedWorkspaceSnapshot;
  computing: boolean;
  notify: (message: string) => void;
}): boolean {
  if (!studio.snapshot.pending && !studio.computing) return true;
  studio.notify(studio.computing
    ? 'Calculating results. Please export again when the calculation finishes.'
    : 'Results are out of date. Recalculate before exporting.');
  return false;
}
