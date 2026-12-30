/**
 * Molecule worker: reads structure files and draws molecules away from the window's own thread, so the
 * Molecule dialog stays usable while a large complex is read or drawn. What it does with each message is in
 * `moleculeWorkerHandler.ts`.
 */
import { createMoleculeWorkerHandler, type MoleculeWorkerRequest, type MoleculeWorkerResponse } from './moleculeWorkerHandler';

const workerSelf = globalThis as unknown as {
  onmessage: ((ev: MessageEvent<MoleculeWorkerRequest>) => void) | null;
  postMessage: (msg: MoleculeWorkerResponse) => void;
};

const handle = createMoleculeWorkerHandler((message) => workerSelf.postMessage(message));

workerSelf.onmessage = (event: MessageEvent<MoleculeWorkerRequest>) => {
  if (event.data) handle(event.data);
};
