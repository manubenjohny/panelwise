/** Matching one structure onto another. */
import { describe, expect, it } from 'vitest';
import { applyPieces, atomPosition, combineMoves, distance3, fitPoints, matchStructures, moveStructure, pairResidues, turnAbout, undoMove, type Vec3 } from '../src/structure/index.js';
import { complex, helixBundle, idealHelix, modelOf, seeded } from './support/made-up-structures.js';

const m = modelOf(complex());

describe('matching', () => {
  it('recovers a known turn and shift', () => {
    const rnd = seeded(5);
    for (let k = 0; k < 5; k++) {
      const known = combineMoves({ turn: [[1, 0, 0], [0, 1, 0], [0, 0, 1]], shift: [200 * rnd() - 100, 200 * rnd() - 100, 200 * rnd() - 100] }, turnAbout([rnd() - 0.5, rnd() - 0.5, rnd() - 0.5], 10 + 340 * rnd()));
      const fit = matchStructures(moveStructure(m, known), m);
      const back = undoMove(known);
      expect(fit.rmsd).toBeLessThan(1e-6);
      fit.move.turn.forEach((r, i) => r.forEach((v, j) => expect(Math.abs(v - back.turn[i][j])).toBeLessThan(1e-9)));
      fit.move.shift.forEach((v, i) => expect(Math.abs(v - back.shift[i])).toBeLessThan(1e-6));
      for (let a = 0; a < m.atoms.count; a++) expect(distance3(atomPosition(fit.structure, a), atomPosition(m, a))).toBeLessThan(1e-6);
    }
  });

  it('matches on the part that did not move and measures the part that did', () => {
    const other = applyPieces(m, [{ id: 'p', name: 'Hairpin', part: { chainId: 'B' }, shift: [0, 6, 8] }]).structure;
    const fit = matchStructures(moveStructure(other, turnAbout([3, 1, 2], 140, [50, 0, 0])), m, { on: { chainId: 'A' } });
    expect(fit.pairs).toHaveLength(20);
    expect(fit.rmsd).toBeLessThan(0.01);
    expect(fit.determined).toBe(true);
    expect(fit.movement).toHaveLength(38);
    for (const r of fit.movement) expect(r.distance).toBeCloseTo(m.residues[r.fixed].chainId === 'A' ? 0 : 10, 6);
  });

  it('matches chains of other names and other numbering', () => {
    const a = modelOf(idealHelix(15, { chain: 'A', first: 1 }));
    const b = modelOf(idealHelix(15, { chain: 'Q', first: 501, names: ['GLY'] }));
    expect(pairResidues(a, b)).toHaveLength(0);
    const fit = matchStructures(a, b, { chains: { A: 'Q' }, numberShift: 500 });
    expect(fit.pairs).toHaveLength(15);
    expect(fit.rmsd).toBeLessThan(1e-6);
    expect(fit.differentNames).toBe(15);
  });

  it('does not accept a mirror image as a match', () => {
    const points = m.residues.slice(0, m.heteroStart).map((r) => atomPosition(m, r.ca));
    expect(fitPoints(points.map((p): Vec3 => [-p[0], p[1], p[2]]), points).rmsd).toBeGreaterThan(1);
  });

  it('says when the match is not possible or not certain', () => {
    expect(() => matchStructures(m, m, { on: { chainId: 'A', first: { number: 3 }, last: { number: 4 } } })).toThrow('at least three residues that both structures have. There are 2 in chain A residues 3 to 4');
    const line: Vec3[] = [[0, 0, 0], [1, 0, 0], [2, 0, 0], [5, 0, 0]];
    expect(fitPoints(line, line).determined).toBe(false);
    expect(fitPoints(line, line).rmsd).toBeLessThan(1e-9);
  });

  it('leaves the structures given alone', () => {
    const bundle = modelOf(helixBundle(12));
    const before = bundle.atoms.x.slice();
    matchStructures(bundle, moveStructure(bundle, turnAbout([1, 0, 0], 90)));
    expect(bundle.atoms.x).toEqual(before);
  });
});
