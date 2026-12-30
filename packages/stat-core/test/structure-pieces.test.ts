/** Movable pieces, the cords between them, and the words for what was changed. */
import { describe, expect, it } from 'vitest';
import { applyPieces, atomPosition, backToStructure, distance3, pieceMiddle, turnAbout, whatChanged, type StructureModel, type StructurePiece } from '../src/structure/index.js';
import { complex, hairpin, idealHelix, modelOf } from './support/made-up-structures.js';

const m = modelOf(complex());
const pieces: StructurePiece[] = [
  { id: 'a', name: 'First half', part: { chainId: 'A', last: { number: 10 } } },
  { id: 'b', name: 'Second half', part: { chainId: 'A', first: { number: 11 } } },
  { id: 'c', name: 'Hairpin', part: { chainId: 'B' } },
];
const moved: StructurePiece[] = [pieces[0], { ...pieces[1], shift: [0, 9, 12], turn: turnAbout([1, 2, 3], 20).turn }, pieces[2]];
const spread = (s: StructureModel, atoms: number[]): number[] => atoms.map((a) => distance3(atomPosition(s, a), atomPosition(s, atoms[0])));
const atomsOf = (from: number, to: number): number[] => m.residues.slice(from, to).flatMap((r) => Array.from({ length: r.atomEnd - r.atomStart }, (_, k) => r.atomStart + k));

describe('pieces', () => {
  it('each piece moves as one rigid body, by what was asked', () => {
    const { structure } = applyPieces(m, moved);
    const [before, after] = [spread(m, atomsOf(10, 20)), spread(structure, atomsOf(10, 20))];
    before.forEach((d, i) => expect(after[i]).toBeCloseTo(d, 9));
    const [c0, c1] = [pieceMiddle(m, pieces[1]), pieceMiddle(structure, pieces[1])];
    expect(c1[0] - c0[0]).toBeCloseTo(0, 9);
    expect(c1[1] - c0[1]).toBeCloseTo(9, 9);
    expect(c1[2] - c0[2]).toBeCloseTo(12, 9);
    for (const a of [...atomsOf(0, 10), ...atomsOf(20, 38)]) expect(atomPosition(structure, a)).toEqual(atomPosition(m, a));
  });

  it('joins the pieces of one chain with a cord that is marked and ends on both residues', () => {
    const { structure, cords } = applyPieces(m, moved);
    expect(cords).toHaveLength(1);
    const [cord] = cords;
    expect(cord).toMatchObject({ chain: 0, from: 9, to: 10, notInStructure: true });
    expect(distance3(cord.points[0], atomPosition(structure, structure.residues[9].ca))).toBeLessThan(1e-9);
    expect(distance3(cord.points.at(-1)!, atomPosition(structure, structure.residues[10].ca))).toBeLessThan(1e-9);
    // no cord between chains, and none when the whole chain moves
    expect(applyPieces(m, [{ ...pieces[2], shift: [40, 0, 0] }]).cords).toHaveLength(0);
  });

  it('a piece of a single residue gets its cords too', () => {
    const one = applyPieces(m, [{ id: 'x', name: 'One', part: { chainId: 'A', first: { number: 5 }, last: { number: 5 } }, shift: [15, 0, 0] }]);
    expect(one.cords.map((c) => [c.from, c.to])).toEqual([[3, 4], [4, 5]]);
    expect(one.cords.flatMap((c) => c.points).every((p) => p.every(Number.isFinite))).toBe(true);
  });

  it('ions go with the residue nearest to them, near or far', () => {
    const far = complex();
    far.atoms.push({ chain: 'B', number: 103, residue: 'CL', name: 'CL', element: 'CL', at: [70, 0, 0], hetero: true, ligand: true });
    const s = modelOf(far);
    const { structure } = applyPieces(s, [{ id: 'c', name: 'Hairpin', part: { chainId: 'B' }, shift: [10, 0, 0] }]);
    const x = s.residues.slice(s.heteroStart).map((r) => structure.atoms.x[r.atomStart] - s.atoms.x[r.atomStart]);
    expect(x).toEqual([0, 10, 10]);
  });

  it('scales a piece about its middle', () => {
    const { structure } = applyPieces(m, [{ ...pieces[2], scale: 1.5 }]);
    const [before, after] = [spread(m, atomsOf(20, 38)), spread(structure, atomsOf(20, 38))];
    before.forEach((d, i) => expect(after[i]).toBeCloseTo(1.5 * d, 9));
    expect(distance3(pieceMiddle(structure, pieces[2]), pieceMiddle(m, pieces[2]))).toBeLessThan(1e-9);
  });

  it('says what was changed', () => {
    expect(whatChanged(moved, 'MADE')).toBe('Second half moved 15.0 Å and turned 20° from its place in MADE');
    expect(whatChanged([{ ...pieces[2], scale: 1.2 }], 'MADE')).toBe('Hairpin drawn at 120% of its size');
    expect(whatChanged([{ ...pieces[0], shift: [1, 0, 0], scale: 0.5 }, moved[1]], 'MADE')).toBe(
      'First half moved 1.0 Å from its place in MADE, drawn at 50% of its size; Second half moved 15.0 Å and turned 20° from its place in MADE',
    );
    expect(whatChanged(pieces, 'MADE')).toBe('');
  });

  it('back to the structure restores every coordinate, for one piece or for all', () => {
    const before = [m.atoms.x.slice(), m.atoms.y.slice(), m.atoms.z.slice()];
    applyPieces(m, moved);
    expect([m.atoms.x, m.atoms.y, m.atoms.z]).toEqual(before);
    const both = [{ ...moved[0], shift: [5, 5, 5] as [number, number, number] }, moved[1], pieces[2]];
    const all = applyPieces(m, backToStructure(both));
    expect([all.structure.atoms.x, all.structure.atoms.y, all.structure.atoms.z]).toEqual(before);
    expect(all.cords).toEqual([]);
    expect(backToStructure(both)).toEqual(pieces);
    const one = backToStructure(both, 'a');
    expect(one[0]).toEqual(pieces[0]);
    expect(one[1]).toEqual(moved[1]);
  });

  it('refuses a piece that is not there or cannot be placed', () => {
    expect(() => applyPieces(m, [{ id: 'q', name: 'Tail', part: { chainId: 'A', first: { number: 90 } } }])).toThrow('Tail (chain A from residue 90) has no residues in this structure');
    expect(() => applyPieces(m, [{ ...pieces[0], scale: 0 }])).toThrow('above zero');
    expect(() => applyPieces(m, [{ ...pieces[0], turn: [[-1, 0, 0], [0, 1, 0], [0, 0, 1]] }])).toThrow('not a rotation');
  });

  it('works without ligands and with a gap in the chain', () => {
    const s = modelOf([...idealHelix(8), ...hairpin(6, { first: 30 })]);
    const r = applyPieces(s, [{ id: 'h', name: 'Helix', part: { chainId: 'A', last: { number: 8 } }, shift: [-30, 0, 0] }]);
    expect(r.cords).toHaveLength(1);
  });
});
