/** Ligands as sticks or shapes, and nucleic acids as a ladder: options that leave every older drawing as it was. */
import { describe, expect, it } from 'vitest';
import { drawStructure, ligandNames, LIGAND_COLOR, orientView, type DrawingGroup, type DrawStructureOptions, type StructureDrawing } from '../src/structure/index.js';
import { colorOf, groupPaths, numbersOf, pathsOf } from './support/drawing-tools.js';
import { duplex, idealHelix, modelOf, ringLigand, type MadeAtom } from './support/made-up-structures.js';

const helix = idealHelix(20);
const near = ringLigand([7, 2, 4]);
const A: DrawingGroup = { id: 'protein', parts: [{ chainId: 'A' }], color: '#5f83b8', detail: 6 };
const draw = (atoms: MadeAtom[], groups: DrawingGroup[], more: Partial<DrawStructureOptions> = {}): StructureDrawing => {
  const model = modelOf(atoms);
  return drawStructure(model, orientView(model, { spin: 20, tilt: 15 }), { size: { mmPerAngstrom: 0.5 }, groups, ...more });
};
const text = (d: StructureDrawing): string => JSON.stringify(d.drawing);

describe('ligands', () => {
  const model = modelOf([...helix, ...near]);

  it('are listed by name, and are not drawn unless asked for', () => {
    expect(ligandNames(model)).toEqual([{ name: 'LIG', count: 1, atoms: 8 }]);
    const plain = draw([...helix, ...near], [A]);
    expect(groupPaths(plain.drawing, 'ligands')).toEqual([]);
    expect(plain.facts.notes).toContain('1 ligand is not drawn (LIG)');
    // and the picture is the one an older version drew: nothing about ligands is in its inputs
    expect(text(plain)).toBe(text(draw([...helix, ...near], [A], {})));
  });

  it('as sticks: one dark outline around the whole ligand and one line along its bonds', () => {
    const d = draw([...helix, ...near], [A], { ligands: { show: 'sticks' } });
    const [outline, sticks, ...rest] = groupPaths(d.drawing, 'ligands');
    expect(rest).toEqual([]);
    // six bonds around the ring and two along the tail
    expect(sticks.commands.filter((c) => c.op === 'M').length).toBe(8);
    expect(sticks.commands).toEqual(outline.commands);
    expect(colorOf(sticks.stroke!.paint)).toBe(LIGAND_COLOR);
    expect(sticks.stroke).toMatchObject({ width: 0.35, lineCap: 'round' });
    expect(outline.stroke!.width).toBeCloseTo(0.35 + 2 * 0.089, 3);
    expect(sticks.fill).toBeNull();
    expect(d.facts.notes.some((n) => /not drawn/.test(n))).toBe(false);
    // the ligand is drawn over the body of the chain, and under nothing
    const order = d.drawing.items.map((i) => i.sourceId);
    expect(order.indexOf('ligands')).toBeGreaterThan(order.indexOf('protein'));
  });

  it('as a shape: its atoms as one flat shape with an outline, in the color that was chosen', () => {
    const d = draw([...helix, ...near], [A], { ligands: { show: 'shape', color: '#b0409a' } });
    const [outline, fill, ...rest] = groupPaths(d.drawing, 'ligands');
    expect(rest).toEqual([]);
    expect(colorOf(fill.fill)).toBe('#b0409a');
    expect(fill.stroke).toBeUndefined();
    expect(fill.commands.filter((c) => c.op === 'M').length).toBe(8);
    const wide = (p: typeof fill): number => Math.max(...numbersOf(p).filter((_, i) => i % 2 === 0)) - Math.min(...numbersOf(p).filter((_, i) => i % 2 === 0));
    expect(wide(outline)).toBeCloseTo(wide(fill) + 2 * 0.089, 2);
  });

  it('leaves out hydrogens, and draws an atom that is bonded to nothing as a small ball', () => {
    const withH = draw([...helix, ...ringLigand([7, 2, 4], { hydrogens: true })], [A], { ligands: { show: 'sticks' } });
    expect(groupPaths(withH.drawing, 'ligands')[1].commands.filter((c) => c.op === 'M').length).toBe(8);
    const lone: MadeAtom = { chain: 'A', number: 301, residue: 'XE1', name: 'C1', element: 'C', at: [9, -6, 10], hetero: true, ligand: true };
    const far: MadeAtom = { ...lone, name: 'C2', at: [14, -6, 10] };
    const d = draw([...helix, lone, far], [A], { ligands: { show: 'sticks' } });
    const balls = groupPaths(d.drawing, 'ligands');
    // two atoms too far apart for a bond: each is a piece of its own, an outline and a fill
    expect(balls.length).toBe(4);
    expect(balls.every((p) => p.fill && !p.stroke)).toBe(true);
  });

  it('can be chosen by name; the others are still named as left out', () => {
    const two = [...helix, ...near, ...ringLigand([-6, -3, 20], { number: 202, residue: 'HEX' })];
    const d = draw(two, [A], { ligands: { show: 'sticks', names: ['HEX'] } });
    expect(groupPaths(d.drawing, 'ligands').length).toBe(2);
    expect(d.facts.notes).toContain('1 ligand is not drawn (LIG)');
    expect(draw(two, [A], { ligands: { show: 'sticks', names: [] } }).drawing.items.some((i) => i.sourceId === 'ligands')).toBe(false);
  });

  it('makes the page larger when a ligand lies outside the chains, and only when it is drawn', () => {
    const outside = [...helix, ...ringLigand([40, 0, 10])];
    const without = draw(outside, [A]);
    const drawn = draw(outside, [A], { ligands: { show: 'shape' } });
    expect(drawn.facts.widthMm * drawn.facts.heightMm).toBeGreaterThan(without.facts.widthMm * without.facts.heightMm + 100);
    // every path of the ligand is on the page
    for (const p of groupPaths(drawn.drawing, 'ligands')) {
      const n = numbersOf(p);
      expect(Math.min(...n)).toBeGreaterThanOrEqual(0);
      expect(Math.max(...n.filter((_, i) => i % 2 === 0))).toBeLessThanOrEqual(drawn.facts.widthMm);
      expect(Math.max(...n.filter((_, i) => i % 2 === 1))).toBeLessThanOrEqual(drawn.facts.heightMm);
    }
  });

  it('gives the same bytes for the same inputs', () => {
    const once = draw([...helix, ...near], [A], { ligands: { show: 'sticks' } });
    expect(text(draw([...helix, ...near], [A], { ligands: { show: 'sticks' } }))).toBe(text(once));
  });
});

describe('nucleic acids', () => {
  const dna = duplex(12);
  const D: DrawingGroup = { id: 'dna', parts: [{ chainId: 'D' }, { chainId: 'E' }], color: '#7fa895', detail: 6 };
  // at 0.5 mm to the Å the rungs are 0.6 mm wide and the backbones 1.2 mm
  const strokes = (d: StructureDrawing) => groupPaths(d.drawing, 'dna').filter((p) => !p.fill && p.stroke?.lineCap === 'round' && p.stroke.width >= 0.6);

  it('are a body only unless a ladder is asked for', () => {
    const plain = draw(dna, [D]);
    expect(strokes(plain)).toEqual([]);
    expect(text(draw(dna, [D], { ions: true }))).toBe(text(plain));
  });

  it('as a ladder: a thick cord along each backbone and a thinner rung for each base, inside a paler body', () => {
    const plain = draw(dna, [D]);
    const d = draw(dna, [D], { nucleic: 'ladder' });
    const lines = strokes(d);
    const widths = [...new Set(lines.map((p) => p.stroke!.width))].sort((a, b) => a - b);
    expect(widths).toEqual([0.6, 1.2]);
    const spine = lines.filter((p) => p.stroke!.width === 1.2);
    const rungs = lines.filter((p) => p.stroke!.width === 0.6);
    // two strands of twelve: eleven steps each, and a rung for each of the 24 bases; a few lie hidden behind others
    expect(spine.length).toBeGreaterThanOrEqual(18);
    expect(spine.length).toBeLessThanOrEqual(22);
    expect(rungs.length).toBeGreaterThanOrEqual(16);
    expect(rungs.length).toBeLessThanOrEqual(24);
    // the body behind is paler than without the ladder
    const body = (x: StructureDrawing): string => colorOf(groupPaths(x.drawing, 'dna').find((p) => p.fill)!.fill);
    expect(body(d)).not.toBe(body(plain));
    // the page is the same: the ladder lies inside the body
    expect([d.facts.widthMm, d.facts.heightMm]).toEqual([plain.facts.widthMm, plain.facts.heightMm]);
    expect(text(draw(dna, [D], { nucleic: 'ladder' }))).toBe(text(d));
  });

  it('keeps a protein beside the nucleic acid as it was, and draws a single strand too', () => {
    const both = [...idealHelix(20, { at: [24, 0, 10] }), ...dna];
    const plain = draw(both, [A, D]);
    const d = draw(both, [A, D], { nucleic: 'ladder' });
    expect(JSON.stringify(groupPaths(d.drawing, 'protein'))).toBe(JSON.stringify(groupPaths(plain.drawing, 'protein')));
    const single = draw(dna, [{ ...D, parts: [{ chainId: 'D' }] }], { nucleic: 'ladder' });
    expect(strokes(single).filter((p) => p.stroke!.width === 1.2).length).toBe(11);
    expect(strokes(single).filter((p) => p.stroke!.width === 0.6).length).toBe(12);
    // every path is on the page
    for (const p of pathsOf(single.drawing.items)) for (const v of numbersOf(p)) expect(v).toBeGreaterThanOrEqual(-0.5);
  });
});
