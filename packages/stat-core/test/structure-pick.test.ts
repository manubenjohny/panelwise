/** Finding the residue under a point of the drawing. */
import { describe, expect, it } from 'vitest';
import { createPicker, orientView, pageFrame, pickRadius, projectStructure, screenBounds, toPage, type ScreenAtoms, type StructureModel } from '../src/structure/index.js';
import { barrel, complex, helixBundle, modelOf, seeded } from './support/made-up-structures.js';

/** Every atom asked in turn. */
function slow(m: StructureModel, s: ScreenAtoms, u: number, v: number): number {
  let best = -1;
  let z = -Infinity;
  for (let a = 0; a < m.atoms.count; a++) {
    const r = pickRadius(m.residues[m.atoms.residue[a]], m.atoms.element[a]);
    const q = r * r - (s.u[a] - u) ** 2 - (s.v[a] - v) ** 2;
    if (q >= 0 && s.w[a] + Math.sqrt(q) > z) [best, z] = [a, s.w[a] + Math.sqrt(q)];
  }
  return best < 0 ? -1 : m.atoms.residue[best];
}

describe('picking', () => {
  for (const [name, m] of [['barrel', modelOf(barrel())], ['bundle', modelOf(helixBundle())], ['complex', modelOf(complex())]] as const)
    for (const cell of [0.5, 5])
      it(`agrees with a search of all atoms: ${name}, cells of ${cell} Å`, () => {
        const s = projectStructure(m, orientView(m, { spin: 20, tilt: 35 }));
        const picker = createPicker(m, s, { cell });
        const b = screenBounds(m, s)!;
        const rnd = seeded(3);
        let hits = 0;
        for (let k = 0; k < 1500; k++) {
          const [u, v] = [b.u0 - 3 + rnd() * (b.u1 - b.u0 + 6), b.v0 - 3 + rnd() * (b.v1 - b.v0 + 6)];
          const want = slow(m, s, u, v);
          if (want >= 0) hits++;
          expect(picker.at(u, v)?.residue ?? -1).toBe(want);
        }
        expect(hits).toBeGreaterThan(300);
      });

  it('works from a point of the page in mm', () => {
    const m = modelOf(complex());
    const s = projectStructure(m, orientView(m));
    const frame = pageFrame(0.4, 40, 25, screenBounds(m, s)!);
    const front = m.residues.reduce((a, r) => (s.w[r.anchor] > s.w[a.anchor] ? r : a));
    const [x, y] = toPage(frame, s.u[front.anchor], s.v[front.anchor]);
    expect(createPicker(m, s).atPage(frame, x, y)?.residue).toBe(front.index);
    expect(createPicker(m, s).atPage(frame, 1000, 1000)).toBeNull();
    expect(createPicker(m, s).at(NaN, 0)).toBeNull();
  });

  it('passes over what is not drawn', () => {
    const m = modelOf(complex());
    const s = projectStructure(m, orientView(m));
    const ion = m.residues[m.heteroStart];
    const only = createPicker(m, s, { include: (r) => r === ion });
    expect(only.at(s.u[ion.atomStart], s.v[ion.atomStart])).toMatchObject({ residue: ion.index, atom: ion.atomStart });
    expect(createPicker(m, s, { include: () => false }).at(0, 0)).toBeNull();
  });

  it('stays small and exact when two atoms are very far apart', () => {
    const far = complex();
    far.atoms.push({ chain: 'A', number: 900, residue: 'ZN', name: 'ZN', element: 'ZN', at: [9000, 9000, 900], hetero: true, ligand: true });
    const m = modelOf(far);
    const s = projectStructure(m, orientView(m));
    const picker = createPicker(m, s);
    for (const r of m.residues) expect(picker.at(s.u[r.anchor], s.v[r.anchor])?.residue).toBe(slow(m, s, s.u[r.anchor], s.v[r.anchor]));
  });
});
