/** The structure a molecule of an illustration was drawn from, read from the project. */

import type { MoleculePartParams } from '../schema/illustration-types.js';
import type { SigCurveWorkspace } from '../schema/types.js';
import type { StructureModel } from '../structure/model.js';
import type { ConformationModels } from './molecule.js';
import { unpackStructure } from '../structure/stored-model.js';
import { base64ToBytes } from '../traces/samples.js';

const unpacked = new Map<string, { data: string; model: StructureModel }>();
/** The structure of a molecule, for its settings and for finding residues. Read from the project once and then kept. */
export function moleculeStructure(ws: Pick<SigCurveWorkspace, 'assets'>, part: { params: Pick<MoleculePartParams, 'structureAssetId'> }): StructureModel {
  const id = part.params.structureAssetId;
  const data = ws.assets?.find((a) => a.id === id)?.data;
  if (!data) throw new Error('The structure data of this molecule is not in the project. Link its file again to change it');
  const known = unpacked.get(id);
  if (known?.data === data) return known.model;
  const { model } = unpackStructure(base64ToBytes(data));
  if (unpacked.size >= 8) unpacked.clear();
  unpacked.set(id, { data, model });
  return model;
}

/**
 * The structures of the conformations of a molecule, for drawing it. One that is not in the project is left
 * out, and drawing a picture that needs it says so.
 */
export function conformationModels(ws: Pick<SigCurveWorkspace, 'assets'>, params: Pick<MoleculePartParams, 'structureAssetId' | 'conformations'>): ConformationModels {
  const out: Record<string, StructureModel> = {};
  for (const c of params.conformations ?? []) {
    if (c.structureAssetId === params.structureAssetId || out[c.structureAssetId]) continue;
    try {
      out[c.structureAssetId] = moleculeStructure(ws, { params: { structureAssetId: c.structureAssetId } });
    } catch {
      // reported when it is needed
    }
  }
  return out;
}
