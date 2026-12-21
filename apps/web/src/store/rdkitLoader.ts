/**
 * RDKit (BSD-3-Clause, WebAssembly) loads the first time a structure is read: it is about 7 MB,
 * so the app does not pay for it until then. Runs locally; nothing is sent anywhere.
 */
import type { MainModule } from '@rdkit/rdkit';

let pending: Promise<MainModule> | null = null;

export function loadRdkit(): Promise<MainModule> {
  if (!pending) {
    pending = (async () => {
      const [{ default: init }, { default: wasmUrl }] = await Promise.all([
        import('@rdkit/rdkit'),
        import('@rdkit/rdkit/RDKit_minimal.wasm?url'),
      ]);
      const rdkit = await init({ locateFile: () => wasmUrl });
      rdkit.prefer_coordgen(true);
      return rdkit;
    })();
    pending.catch(() => {
      pending = null;
    });
  }
  return pending;
}
