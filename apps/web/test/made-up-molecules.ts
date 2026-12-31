/**
 * Made-up structure files for the tests of the web app, as text. No real structure is in any of them.
 *
 * They come from the builders of stat-core's own tests (`packages/stat-core/test/support/made-up-structures.ts`).
 * The builders are loaded by path when the tests run and not with an `import` line: an `import` would put the
 * sources of the structure code under this app's stricter type-check, where a name that is not used is an error.
 */
import { vi } from 'vitest';

/** An atom and a file as the builders make them: only what is changed here is named. */
interface Atom {
  chain: string;
  number: number;
  residue: string;
  at: [number, number, number];
  ligand?: boolean;
}
type Stretch = [string, number, number];
interface Scene {
  atoms: Atom[];
  helices?: Stretch[];
  strands?: Stretch[];
}
interface Builders {
  smallScene: () => Scene;
  complex: () => object;
  idealHelix: (residues: number, options?: { chain?: string; at?: [number, number, number] }) => Atom[];
  helixBundle: (residues?: number) => object[];
  barrel: () => object[];
  duplex: (pairs?: number) => Atom[];
  ringLigand: (at: [number, number, number], options?: { number?: number; residue?: string }) => Atom[];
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

/** The small scene with chain B turned 40° about the upright through its middle and pushed 9 Å along x: another conformation of it. */
function openScene(): Scene {
  const scene = made.smallScene();
  const b = scene.atoms.filter((a) => a.chain === 'B');
  const mid = [0, 1, 2].map((k) => b.reduce((s, a) => s + a.at[k], 0) / b.length);
  const [c, s] = [Math.cos((40 * Math.PI) / 180), Math.sin((40 * Math.PI) / 180)];
  return {
    ...scene,
    atoms: scene.atoms.map((a) =>
      a.chain === 'B' ? { ...a, at: [mid[0] + (a.at[0] - mid[0]) * c - (a.at[1] - mid[1]) * s + 9, mid[1] + (a.at[0] - mid[0]) * s + (a.at[1] - mid[1]) * c, a.at[2]] as [number, number, number] } : a,
    ),
  };
}
/** Another conformation of `SMALL_PDB`: chain A as it is there, chain B swung out. */
export const OPEN_PDB = made.pdbText(openScene());

/** One file with two models: the small scene, and the same with chain B swung out. */
export const TWO_CONFORMATIONS_PDB = (() => {
  const lines = (file: object): string[] => made.pdbText(file).split('\n');
  const head = lines(made.smallScene()).filter((l) => /^(HELIX|SHEET)/.test(l));
  const atoms = (file: object): string[] => lines(file).filter((l) => /^(ATOM|HETATM|TER)/.test(l));
  return [...head, 'MODEL        1', ...atoms(made.smallScene()), 'ENDMDL', 'MODEL        2', ...atoms(openScene()), 'ENDMDL', 'END'].join('\n');
})();

const NAMES = ['GLY', 'SER', 'LEU', 'LYS', 'ASP', 'PHE', 'THR', 'GLU', 'VAL', 'ARG', 'TYR'];
/** The small scene with a sequence of its own in chain B, so that this stretch can be told from every other. */
function hostScene(): Scene {
  const scene = made.smallScene();
  return { ...scene, atoms: scene.atoms.map((a) => (a.chain === 'B' && !a.ligand ? { ...a, residue: NAMES[(a.number * 7) % NAMES.length] } : a)) };
}
/** A structure that another one can be placed on: the small scene, with a chain B that has its own sequence. */
export const HOST_PDB = made.pdbText(hostScene());
/**
 * A second structure, somewhere else in space: a copy of chain B of `HOST_PDB`, called chain P and numbered
 * from 101, with a helix G beside it. Chain P is what both structures have.
 */
export const GUEST_PDB = (() => {
  const hairpin = hostScene().atoms.filter((a) => a.chain === 'B' && !a.ligand);
  const mid = [0, 1, 2].map((k) => hairpin.reduce((s, a) => s + a.at[k], 0) / hairpin.length);
  const helix = made.idealHelix(12, { chain: 'G', at: [mid[0] + 12, mid[1], mid[2] + 4] });
  const [c, s] = [Math.cos(1.1), Math.sin(1.1)];
  const moved = (p: [number, number, number]): [number, number, number] => [p[0] * c - p[2] * s + 40, p[1] - 25, p[0] * s + p[2] * c + 7];
  return made.pdbText({ atoms: [...hairpin.map((a) => ({ ...a, chain: 'P', number: a.number + 100, at: moved(a.at) })), ...helix.map((a) => ({ ...a, at: moved(a.at) }))] });
})();

/** A helix G with a sequence that no other structure here has: nothing to place it on another molecule by. */
export const STRANGER_PDB = (() => {
  const names = ['TRP', 'HIS', 'MET', 'CYS', 'PRO', 'ASN', 'GLN', 'ILE'];
  return made.pdbText({ atoms: made.idealHelix(12, { chain: 'G', at: [40, -25, 7] }).map((a) => ({ ...a, residue: names[a.number % names.length] })) });
})();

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

/** A helix (chain A) beside a short double strand of DNA (chains D and E), with two small ligands, LIG and HEX. */
export const BOUND_PDB = made.pdbText({
  atoms: [...made.idealHelix(20, { chain: 'A', at: [26, 0, 4] }), ...made.duplex(10), ...made.ringLigand([14, 0, 12]), ...made.ringLigand([14, 2, 26], { number: 202, residue: 'HEX' })],
});
