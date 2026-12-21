/**
 * Small UI state for continuous recordings (trace sets) that lives outside the studio context:
 * whether the recording import dialog is open, and the files waiting in it.
 */
import { useSyncExternalStore } from 'react';

export interface TraceImportState {
  open: boolean;
  files: File[];
  /** Bumped on every open so the dialog can reset itself. */
  nonce: number;
}

let state: TraceImportState = { open: false, files: [], nonce: 0 };
const listeners = new Set<() => void>();

function emit(next: TraceImportState) {
  state = next;
  for (const l of listeners) l();
}

/** Open the recording import dialog, optionally with files already chosen (drag and drop). */
export function openTraceImport(files: readonly File[] = []): void {
  emit({ open: true, files: [...files], nonce: state.nonce + 1 });
}

export function closeTraceImport(): void {
  emit({ ...state, open: false, files: [] });
}

export function useTraceImportState(): TraceImportState {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => state,
    () => state,
  );
}

/** Files that should go to the recording importer rather than the table import wizard. */
export function isTraceImportFile(name: string): boolean {
  return /\.(abf|npy)$/i.test(name);
}
