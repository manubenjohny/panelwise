/**
 * What the molecule worker does with each message: reads a structure file, draws a molecule from its settings,
 * and looks for the membrane. These are the slow steps of the Molecule dialog (a large complex reads in about
 * a second and draws in 0.2 to 0.8 s), so they run away from the window's own thread.
 *
 * Kept apart from the worker file so that the window can run the same code itself where there is no worker
 * (tests, a restricted web view).
 */
import {
  base64ToBytes,
  buildAssembly,
  createEmptySceneDocument,
  drawMolecule,
  findMembrane,
  getOrCreateLayer,
  readMoleculeFile,
  renderSceneToSvg,
  unpackStructure,
  type MembraneSlab,
  type MoleculeDrawing,
  type MoleculeFile,
  type MoleculePartParams,
  type StructureModel,
  type VectorDrawing,
} from '@sigcurve/stat-core';
import { moleculeFileInput } from '@sigcurve/stat-data';

export type MoleculeWorkerRequest =
  /** Read a file as the user gave it (also gzipped). The structure is kept here under the id of its asset. */
  | { type: 'read'; jobId: number; name: string; bytes: Uint8Array; model?: number }
  /** Take a structure that is in a project already: `data` is its asset, base64. */
  | { type: 'load'; jobId: number; key: string; data: string }
  | { type: 'draw'; jobId: number; key: string; params: MoleculePartParams }
  | { type: 'membrane'; jobId: number; key: string; assembly?: string };

export type MoleculeWorkerResponse =
  | { type: 'read'; jobId: number; file: MoleculeFile }
  | { type: 'loaded'; jobId: number }
  | { type: 'drawn'; jobId: number; drawn: MoleculeDrawing; svg: string; ms: number }
  | { type: 'membrane'; jobId: number; slab: MembraneSlab }
  | { type: 'error'; jobId: number; message: string };

/** A drawing as SVG text at its own size, for a preview. */
export function drawingSvg(drawing: VectorDrawing): string {
  const { width, height } = drawing.viewBox;
  const doc = createEmptySceneDocument(width, height);
  getOrCreateLayer(doc, 'data-points').nodes.push({ kind: 'vector', id: 'molecule-preview', x: 0, y: 0, width, height, drawing });
  return renderSceneToSvg(doc, { xmlDeclaration: false, pretty: false });
}

const now = (): number => (typeof performance !== 'undefined' ? performance.now() : Date.now());

export function createMoleculeWorkerHandler(post: (message: MoleculeWorkerResponse) => void): (request: MoleculeWorkerRequest) => void {
  /** The structures of the dialog that is open: the one being read, and the model before it. */
  const structures = new Map<string, StructureModel>();
  const keep = (key: string, model: StructureModel): void => {
    structures.delete(key);
    if (structures.size >= 3) structures.delete(structures.keys().next().value!);
    structures.set(key, model);
  };
  const structure = (key: string): StructureModel => {
    const found = structures.get(key);
    if (!found) throw new Error('The structure of this molecule is not loaded');
    return found;
  };
  return (request) => {
    const { jobId } = request;
    try {
      if (request.type === 'read') {
        const file = readMoleculeFile(moleculeFileInput(request.name, request.bytes), request.model === undefined ? {} : { model: request.model });
        keep(file.structure.id, file.model);
        post({ type: 'read', jobId, file });
      } else if (request.type === 'load') {
        if (!structures.has(request.key)) keep(request.key, unpackStructure(base64ToBytes(request.data)).model);
        post({ type: 'loaded', jobId });
      } else if (request.type === 'draw') {
        const t0 = now();
        const drawn = drawMolecule(structure(request.key), request.params);
        post({ type: 'drawn', jobId, drawn, svg: drawingSvg(drawn.drawing), ms: now() - t0 });
      } else {
        const model = structure(request.key);
        post({ type: 'membrane', jobId, slab: findMembrane(request.assembly === undefined ? model : buildAssembly(model, request.assembly)) });
      }
    } catch (err) {
      post({ type: 'error', jobId, message: err instanceof Error ? err.message : String(err) });
    }
  };
}
