/**
 * Flow cytometry files waiting to be imported (dropped, opened or picked), handled by
 * `CytometryImportHost` inside the studio. Kept outside the studio context like the
 * recording import.
 */
import { useSyncExternalStore } from 'react';

export interface CytometryImportRequest {
  files: File[];
  nonce: number;
}

let state: CytometryImportRequest = { files: [], nonce: 0 };
const listeners = new Set<() => void>();

/** Import these FCS files: each becomes a set of events and a density plot. */
export function requestCytometryImport(files: readonly File[]): void {
  if (files.length === 0) return;
  state = { files: [...files], nonce: state.nonce + 1 };
  for (const l of listeners) l();
}

export function useCytometryImportRequest(): CytometryImportRequest {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => state,
    () => state,
  );
}

/** File names read as flow cytometry data. */
export function isCytometryImportFile(name: string): boolean {
  return /\.(fcs|lmd)$/i.test(name);
}

/** File ▸ Import flow cytometry (FCS)…: choose one or more FCS files. */
export function pickCytometryFiles(): void {
  if (typeof document === 'undefined') return;
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = '.fcs,.lmd';
  input.multiple = true;
  input.style.display = 'none';
  input.dataset.testid = 'fcs-file-input';
  input.addEventListener('change', () => {
    const files = Array.from(input.files ?? []);
    input.remove();
    requestCytometryImport(files);
  });
  input.addEventListener('cancel', () => input.remove());
  document.body.appendChild(input);
  input.click();
}
