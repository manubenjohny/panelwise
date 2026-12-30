/** Helices and strands worked out from the backbone, and which source is used. */
import { describe, expect, it } from 'vitest';
import { atomPosition, cross3, dot3, dsspLetters, foldFromGeometry, moveStructure, secondaryStructure, subtract3, turnAbout, type StructureModel } from '../src/structure/index.js';
import { BARREL, barrel, complex, hairpin, helixBundle, idealHelix, modelOf } from './support/made-up-structures.js';

const letters = (m: StructureModel): string => foldFromGeometry(m).join('');

describe('secondary structure from geometry', () => {
  it('finds an ideal helix, all but the residue at each end', () => {
    const m = modelOf(idealHelix(20));
    expect(dsspLetters(m).join('')).toBe('-' + 'H'.repeat(18) + '-');
    expect(foldFromGeometry(m, { helixEnds: true }).join('')).toBe('H'.repeat(20));
  });

  it('the made-up helix is right-handed, like a real one', () => {
    const m = modelOf(idealHelix(8));
    const [a, b, c, d] = [2, 3, 4, 5].map((i) => atomPosition(m, m.residues[i].ca));
    // looking along the axis (+z), the chain turns clockwise by 100 degrees per residue
    expect(dot3(cross3(subtract3(b, a), subtract3(c, b)), subtract3(d, c))).toBeGreaterThan(0);
    expect(d[2] - a[2]).toBeGreaterThan(3.5);
  });

  it('finds both strands of a hairpin and leaves the turn a loop', () => {
    const s = letters(modelOf(hairpin(8)));
    expect(s.slice(1, 7)).toBe('EEEEEE');
    expect(s.slice(8, 10)).toBe('LL');
    expect(s.slice(11, 17)).toBe('EEEEEE');
    expect(s).not.toContain('H');
  });

  it('finds the four helices of a bundle', () => {
    expect(letters(modelOf(helixBundle(18)))).toBe(('L' + 'H'.repeat(16) + 'L').repeat(4));
  });

  it('finds every strand of a barrel, also where the circle closes', () => {
    const s = letters(modelOf(barrel()));
    expect(s).not.toContain('H');
    for (let k = 0; k < BARREL.strands; k++) expect(s.slice(k * BARREL.length + 2, (k + 1) * BARREL.length - 2), `strand ${k}`).toMatch(/^E+$/);
  });

  it('does not depend on where the molecule lies', () => {
    const m = modelOf(barrel());
    expect(letters(moveStructure(m, turnAbout([1, 2, 3], 77, [40, 0, 9])))).toBe(letters(m));
  });

  it('finds nothing in atoms without a backbone', () => {
    expect(letters(modelOf(idealHelix(10).filter((a) => a.name === 'CA')))).toBe('L'.repeat(10));
  });
});

describe('which source is used', () => {
  it("takes the file's records when there are any, otherwise the geometry", () => {
    const file = complex();
    const recorded = secondaryStructure(modelOf(file));
    expect(recorded.source).toBe('file');
    expect(recorded.fold.join('')).toBe('L' + 'H'.repeat(18) + 'L' + 'LEEEEEELLLLEEEEEEL' + 'LL');
    const bare = secondaryStructure(modelOf(file.atoms));
    expect(bare.source).toBe('geometry');
    expect(bare.fold.slice(1, 19).join('')).toBe('H'.repeat(18));
  });

  it('can be told which one to use', () => {
    expect(secondaryStructure(modelOf(complex()), 'geometry').source).toBe('geometry');
    expect(secondaryStructure(modelOf(idealHelix(12)), 'file')).toEqual({ source: 'file', fold: Array(12).fill('L') });
  });

  it('records that match no residue do not count as records', () => {
    const m = modelOf({ atoms: idealHelix(12), helices: [['Z', 1, 12]] });
    expect(secondaryStructure(m).source).toBe('geometry');
    expect(m.warnings.join()).toContain('1 of the file');
  });
});
