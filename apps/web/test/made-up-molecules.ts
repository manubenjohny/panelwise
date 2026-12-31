/**
 * Made-up structure files for the tests of the web app, as text. No real structure is in any of them.
 *
 * They come from the builders of stat-core's own tests (`packages/stat-core/test/support/made-up-structures.ts`).
 * The builders are loaded by path when the tests run and not with an `import` line: an `import` would put the
 * sources of the structure code under this app's stricter type-check, where a name that is not used is an error.
 */
import { vi } from 'vitest';

interface Builders {
  smallScene: () => object;
  complex: () => object;
  helixBundle: (residues?: number) => object[];
  barrel: () => object[];
  pdbText: (file: object) => string;
}
const made = await vi.importActual<Builders>('../../../packages/stat-core/test/support/made-up-structures');

/** Two protein chains, one with a stretch missing, and an ion: 68 residues, and no ID in the file. */
export const SMALL_PDB = made.pdbText(made.smallScene());

/** Chains A and B with a biological assembly of two copies, the second turned half around. */
export const PAIR_PDB = [
  'REMARK 350 BIOMOLECULE: 1',
  'REMARK 350 APPLY THE FOLLOWING TO CHAINS: A, B',
  'REMARK 350   BIOMT1   1  1.000000  0.000000  0.000000        0.00000',
  'REMARK 350   BIOMT2   1  0.000000  1.000000  0.000000        0.00000',
  'REMARK 350   BIOMT3   1  0.000000  0.000000  1.000000        0.00000',
  'REMARK 350   BIOMT1   2 -1.000000  0.000000  0.000000       60.00000',
  'REMARK 350   BIOMT2   2  0.000000 -1.000000  0.000000        0.00000',
  'REMARK 350   BIOMT3   2  0.000000  0.000000  1.000000        0.00000',
  made.pdbText(made.complex()),
].join('\n');

/** One short chain given as two models. */
export const TWO_MODELS_PDB = (() => {
  const atoms = made.pdbText({ atoms: made.helixBundle(8) }).replace(/END\n$/, '');
  return `MODEL        1\n${atoms}ENDMDL\nMODEL        2\n${atoms.replace(/ {2}1\.00 20\.00/g, '  1.00 30.00')}ENDMDL\nEND\n`;
})();

/** A barrel of strands with an oily band around it: a membrane protein. */
export const BARREL_PDB = made.pdbText({ atoms: made.barrel() });

/** The same barrel with three ions on its axis: a pore. */
export const PORE_PDB = made.pdbText({
  atoms: [...made.barrel(), ...[-8, 0, 8].map((z, i) => ({ chain: 'A', number: 901 + i, residue: 'CA', name: 'CA', element: 'CA', at: [0, 0, z], hetero: true, ligand: true }))],
});
