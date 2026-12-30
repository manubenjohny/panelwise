/** Building a biological assembly: the copies of the chains that make up the working molecule. */

import { movePoint } from './geometry.js';
import { atomPosition, type AtomTable, type FileFoldRange, type StructureChain, type StructureModel, type StructureResidue } from './model.js';

/** An assembly with more atoms than this is refused rather than filling the memory. */
const MAX_ASSEMBLY_ATOMS = 5_000_000;

/**
 * Assembly `id` (default: the first one) as a new model. The first copy of a chain keeps its name, the
 * next are called `A-2`, `A-3` …, and `copyOf` and `copy` of each chain say where it comes from.
 */
export function buildAssembly(model: StructureModel, id: string | number | undefined = model.assemblies[0]?.id): StructureModel {
  if (model.assembly !== null) throw new Error(`This is already assembly ${model.assembly}. Build assemblies from the structure as it was read`);
  if (id === undefined) throw new Error('This file does not describe a biological assembly');
  const assembly = model.assemblies.find((a) => a.id === String(id));
  if (!assembly) throw new Error(`Assembly ${id} is not in this file`);

  const { atoms } = model;
  const taken = new Set(model.residues.map((r) => r.chainId));
  const copies = new Map<string, number>();
  const nameOf = new Map<string, string>();
  /** The next copy number of a chain or ligand, and the name that copy gets. */
  const nextCopy = (key: string): number => {
    const k = (copies.get(key) ?? 0) + 1;
    copies.set(key, k);
    return k;
  };
  const copyName = (chainId: string, copy: number): string => {
    if (copy === 1) return chainId;
    const key = `${copy}|${chainId}`;
    let name = nameOf.get(key);
    if (name === undefined) {
      name = `${chainId}-${copy}`;
      while (taken.has(name)) name += "'";
      taken.add(name);
      nameOf.set(key, name);
    }
    return name;
  };

  const plan: { from: StructureResidue[]; chain: StructureChain | null; move: (typeof assembly.parts)[number]['moves'][number]; copy: number }[] = [];
  const heteroPlan: typeof plan = [];
  let total = 0;
  for (const part of assembly.parts) {
    const wanted = new Set(part.chains);
    const has = (r: { labelId: string }, authorId: string): boolean => wanted.has(part.by === 'label' ? r.labelId : authorId);
    const polymers = model.chains.filter((c) => has(c, c.id)).map((c) => ({ chain: c, from: model.residues.slice(c.residueStart, c.residueEnd) }));
    const hetero = model.residues.slice(model.heteroStart).filter((r) => has(r, r.chainId));
    const size = [...polymers.flatMap((p) => p.from), ...hetero].reduce((s, r) => s + r.atomEnd - r.atomStart, 0);
    total += size * part.moves.length;
    if (total > MAX_ASSEMBLY_ATOMS) throw new Error(`Assembly ${assembly.id} would have more than ${MAX_ASSEMBLY_ATOMS.toLocaleString('en-US')} atoms, which is more than can be built`);
    for (const move of part.moves) {
      for (const { chain, from } of polymers) plan.push({ from, chain, move, copy: nextCopy(`chain ${chain.index}`) });
      for (const r of hetero) heteroPlan.push({ from: [r], chain: null, move, copy: nextCopy(`residue ${r.index}`) });
    }
  }
  if (!plan.length && !heteroPlan.length) throw new Error(`Assembly ${assembly.id} names chains that have no coordinates in this file`);

  const table: AtomTable = {
    count: total,
    x: new Float64Array(total),
    y: new Float64Array(total),
    z: new Float64Array(total),
    occupancy: new Float32Array(total),
    bFactor: new Float32Array(total),
    name: new Array<string>(total),
    element: new Array<string>(total),
    residue: new Int32Array(total),
  };
  const residues: StructureResidue[] = [];
  const chains: StructureChain[] = [];
  const ranges = { helices: [] as FileFoldRange[], strands: [] as FileFoldRange[] };
  let at = 0;
  let heteroStart = 0;
  for (const step of [...plan, ...heteroPlan]) {
    const residueStart = residues.length;
    const chain = step.chain ? chains.length : -1;
    for (const r of step.from) {
      const shift = at - r.atomStart;
      const index = residues.length;
      residues.push({
        ...r,
        index,
        chain,
        chainId: copyName(r.chainId, step.copy),
        atomStart: at,
        atomEnd: r.atomEnd + shift,
        ca: r.ca < 0 ? -1 : r.ca + shift,
        o: r.o < 0 ? -1 : r.o + shift,
        anchor: r.anchor + shift,
      });
      for (let a = r.atomStart; a < r.atomEnd; a++, at++) {
        [table.x[at], table.y[at], table.z[at]] = movePoint(step.move, atomPosition(model, a));
        table.occupancy[at] = atoms.occupancy[a];
        table.bFactor[at] = atoms.bFactor[a];
        table.name[at] = atoms.name[a];
        table.element[at] = atoms.element[a];
        table.residue[at] = index;
      }
    }
    if (!step.chain) continue;
    const from = step.chain;
    chains.push({ ...from, index: chain, id: copyName(from.id, step.copy), residueStart, residueEnd: residues.length, copyOf: from.id, copy: step.copy });
    heteroStart = residues.length;
    const by = residueStart - from.residueStart;
    for (const k of ['helices', 'strands'] as const)
      for (const f of model[k]) if (f.chain === from.index) ranges[k].push({ ...f, chain, first: f.first + by, last: f.last + by });
  }
  return { ...model, atoms: table, residues, chains, heteroStart, helices: ranges.helices, strands: ranges.strands, assembly: assembly.id };
}
