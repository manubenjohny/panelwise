/** What a structure drawing shows: the slider, groups, overlaps, the fold layer, moved pieces. */
import { describe, expect, it } from 'vitest';
import type { VectorPathItem } from '../src/scene/vector.js';
import { applyPieces, drawStructure, NO_MOVE, orientView, secondaryStructure, type DrawingGroup, type DrawStructureOptions, type FoldLayer, type StructureDrawing, type StructureModel } from '../src/structure/index.js';
import { colorOf, groupPaths, lookOf, numbersOf, pathsOf } from './support/drawing-tools.js';
import { helixChain, idealHelix, modelOf, smallScene, withSideChains, type MadeAtom } from './support/made-up-structures.js';

const model = modelOf(smallScene());
const view = orientView(model, { spin: 25, tilt: 20 });
const A = (detail: number, foldLayer: FoldLayer = 'none'): DrawingGroup => ({ id: 'helices', parts: [{ chainId: 'A' }], color: '#5f83b8', detail, foldLayer });
const B = (detail: number, foldLayer: FoldLayer = 'none'): DrawingGroup => ({ id: 'hairpin', parts: [{ chainId: 'B' }], color: '#d3a45c', detail, foldLayer });
const draw = (groups: DrawingGroup[], m: StructureModel = model, v = view, more: Partial<DrawStructureOptions> = {}): StructureDrawing => drawStructure(m, v, { size: { widthMm: 60 }, groups, ...more });
/** Cylinders are the shapes with a line of 0.35 pt that are filled; each has a body and a cap. */
const cylinders = (p: VectorPathItem[]): number => p.filter((x) => x.fill && x.stroke?.width === 0.124).length / 2;
const cordParts = (p: VectorPathItem[]): VectorPathItem[] => p.filter((x) => !x.fill && x.stroke?.width === 0.265);
const dashes = (p: VectorPathItem[]): VectorPathItem[] => p.filter((x) => !x.fill && !x.stroke?.lineCap && x.stroke?.width === 0.177);
const spanOf = (p: VectorPathItem[]): number[] => {
  const n = p.flatMap(numbersOf);
  const [x, y] = [n.filter((_, i) => i % 2 === 0), n.filter((_, i) => i % 2)];
  return [Math.min(...x), Math.max(...x), Math.min(...y), Math.max(...y)];
};

describe('the Detail slider', () => {
  const at = [1, 1.5, 2, 3, 4, 6, 8, 12, 16, 25, 40].map((d) => ({ d, out: draw([A(d), B(d)]) }));
  it('keeps the silhouette area within 5%', () => {
    const first = at[0].out.facts.silhouetteArea;
    expect(first).toBeGreaterThan(500);
    for (const { out } of at) expect(Math.abs(out.facts.silhouetteArea / first - 1)).toBeLessThan(0.05);
  });

  it('goes from single atoms to one plain shape', () => {
    const commands = (o: StructureDrawing): number => pathsOf(o.drawing.items).reduce((s, p) => s + p.commands.length, 0);
    expect(commands(at[0].out)).toBeGreaterThan(5 * commands(at[at.length - 1].out));
    // the far end has no inner lines
    expect(pathsOf(at[at.length - 1].out.drawing.items).some((p) => p.stroke?.width === 0.089)).toBe(false);
  });

  it('can differ from group to group in one picture', () => {
    const inner = (d: StructureDrawing, id: string): number => groupPaths(d.drawing, id).filter((p) => p.stroke?.width === 0.089).reduce((s, p) => s + p.commands.length, 0);
    const mixed = draw([A(1), B(40)]);
    expect(inner(mixed, 'helices')).toBeGreaterThan(100);
    expect(inner(mixed, 'hairpin')).toBe(0);
    const other = draw([A(40), B(1)]);
    expect(inner(other, 'helices')).toBe(0);
    expect(inner(other, 'hairpin')).toBeGreaterThan(50);
  });
});

describe('groups', () => {
  it('can be stretches of a chain, and a residue goes with the first that claims it', () => {
    const parts = draw([
      { ...A(6), id: 'one', parts: [{ chainId: 'A', last: { number: 24 } }] },
      { ...A(6), id: 'two', parts: [{ chainId: 'A' }], color: '#bd7480' },
    ]);
    expect(parts.drawing.items.map((i) => i.sourceId).sort()).toEqual(['ions', 'one', 'two']);
    const whole = draw([A(6)]).facts.silhouetteArea;
    expect(Math.abs(parts.facts.silhouetteArea / whole - 1)).toBeLessThan(0.05);
  });

  it('that are left out are not drawn, and the others stay where they are', () => {
    const alone = draw([B(6)]);
    expect(alone.drawing.items.map((i) => i.sourceId)).toEqual(['hairpin', 'ions']);
    expect(alone.facts.frame).toEqual(draw([A(6), B(6)]).facts.frame);
    expect(draw([B(6)], model, view, { ions: false }).drawing.items).toHaveLength(1);
  });

  it('a cord goes on from one group to the next half way', () => {
    const m = modelOf({ atoms: helixChain([12, 12]), helices: [] });
    const loop = m.residues.slice(12, -12);
    const cut = loop[2].number;
    const v = orientView(m);
    const cords = (groups: DrawingGroup[]): VectorPathItem[] => cordParts(pathsOf(draw(groups, m, v).drawing.items));
    const two = [{ ...A(3, 'cylinders'), id: 'one', parts: [{ chainId: 'A', last: { number: cut } }] }, { ...A(3, 'cylinders'), id: 'two' }];
    const ends = cords(two).map(numbersOf).flatMap((n) => [[n[0], n[1]], n.slice(-2)]);
    // both cords end on one point between the two residues
    const met = ends.filter((p, i) => ends.some((q, k) => k !== i && Math.hypot(p[0] - q[0], p[1] - q[1]) < 0.002));
    expect(met.length).toBeGreaterThanOrEqual(2);
  });
});

describe('the fold layer', () => {
  it('draws helices, strands, cords and what is missing', () => {
    const none = draw([A(6), B(6)]);
    const cyl = draw([A(6, 'cylinders'), B(6, 'cylinders')]);
    const a = groupPaths(cyl.drawing, 'helices');
    expect(cylinders(a)).toBe(2);
    expect(cordParts(a).length).toBeGreaterThan(2);
    expect(dashes(a)).toHaveLength(1);
    expect(dashes(groupPaths(none.drawing, 'helices'))).toHaveLength(0);
    // two strands with a cord between them
    const b = groupPaths(cyl.drawing, 'hairpin');
    expect(b.filter((p) => p.fill && p.stroke?.width === 0.089).length).toBeGreaterThanOrEqual(2);
    expect(cylinders(groupPaths(draw([A(6, 'ribbons')]).drawing, 'helices'))).toBe(0);
  });

  it('makes the body pale', () => {
    const fill = (f: FoldLayer): string => colorOf(groupPaths(draw([A(6, f)]).drawing, 'helices')[0].fill);
    expect(fill('none')).toBe('#7f9cc6');
    expect(fill('ribbons')).toBe('#d2dceb');
    expect(fill('cylinders')).toBe('#d2dceb');
  });

  it('on automatic: ribbons, then cylinders, then no cords, then the shortest go first', () => {
    const at = (d: number): VectorPathItem[] => groupPaths(draw([A(d, 'auto')]).drawing, 'helices');
    expect(at(3.9).map(lookOf)).toEqual(groupPaths(draw([A(3.9, 'ribbons')]).drawing, 'helices').map(lookOf));
    expect(cylinders(at(4))).toBe(2);
    const cords = (d: number): boolean => at(d).some((p) => !p.fill && p.stroke!.lineCap === 'round' && p.stroke!.width > 0.09 && p.stroke!.width !== 0.177);
    expect(cords(7)).toBe(true);
    expect(cords(8)).toBe(false);
    expect(cylinders(at(8))).toBe(2);
    expect(cylinders(at(18))).toBe(1);
    expect(at(40).map(lookOf)).toEqual(groupPaths(draw([A(40)]).drawing, 'helices').map(lookOf));
  });

  it('leaves out a piece that lies behind a nearer chain', () => {
    // a thick wall of helices, chain B, and one helix, chain A, behind it or in front of it; z is toward the viewer
    const wall: MadeAtom[] = [-10, 0, 10].flatMap((x, k) => idealHelix(30, { chain: 'B', first: 100 * k + 1, at: [x, 0, 0] }));
    // along y, so that both stand upright on the page
    const upright = (atoms: MadeAtom[]): MadeAtom[] => atoms.map((a) => ({ ...a, at: [a.at[0], a.at[2], -a.at[1]] }));
    const seen = (z: number): number => {
      const m = modelOf(withSideChains(upright([...idealHelix(12, { chain: 'A', at: [0, -z, 0] }), ...wall])));
      return cylinders(groupPaths(draw([A(6, 'cylinders'), B(6, 'cylinders')], m, NO_MOVE).drawing, 'helices'));
    };
    expect(seen(-25)).toBe(0);
    expect(seen(25)).toBe(1);
  });

  it('says nothing about chains without a Cα', () => {
    const m = modelOf([1, 2, 3, 4].map((n) => ({ chain: 'N', number: n, residue: 'DA', name: "C1'", element: 'C', at: [n * 6, 0, 0] })));
    const group = (foldLayer: FoldLayer): DrawingGroup => ({ id: 'n', parts: [{ chainId: 'N' }], color: '#5f83b8', detail: 6, foldLayer });
    expect(JSON.stringify(draw([group('ribbons')], m, NO_MOVE))).toBe(JSON.stringify(draw([group('none')], m, NO_MOVE)));
  });
});

describe('moved pieces', () => {
  const cut = 40;
  const pieces = [
    { id: 'p', name: 'First', part: { chainId: 'A', last: { number: cut } } },
    { id: 'q', name: 'Second', part: { chainId: 'A', first: { number: cut + 1 } }, shift: [0, 30, 8] as [number, number, number] },
  ];
  const { fold } = secondaryStructure(model);
  const { structure, cords } = applyPieces(model, pieces);

  it('are joined by a dashed cord over the bodies', () => {
    expect(cords).toHaveLength(1);
    const out = draw([A(6)], structure, view, { cords, fold });
    const last = out.drawing.items[out.drawing.items.length - 1];
    expect(last.sourceId).toBe('cords');
    const [cord, ...rest] = groupPaths(out.drawing, 'cords');
    expect(rest).toHaveLength(0);
    // short separate lines, not a dash pattern
    expect(cord.commands.filter((c) => c.op === 'M').length).toBeGreaterThan(4);
    expect(cord.stroke).toEqual({ paint: { type: 'solid', color: '#2a3140' }, width: 0.441 });
    expect(groupPaths(draw([A(6)]).drawing, 'cords')).toHaveLength(0);
  });

  it('do not also get the dashes of a missing stretch there', () => {
    // short moves: the ends stay within the 30 Å in which a missing stretch is dashed
    const near = applyPieces(model, [pieces[0], { ...pieces[1], shift: [0, 9, 8] }]);
    const count = (more: Partial<DrawStructureOptions>): number => dashes(groupPaths(draw([A(6, 'cylinders')], near.structure, view, { fold, ...more }).drawing, 'helices')).length;
    expect(count({ cords: near.cords })).toBe(1);
    expect(count({})).toBe(2);
  });

  it('that are drawn larger keep their fold in one piece', () => {
    const large = applyPieces(model, [{ id: 'a', name: 'All', part: { chainId: 'A' }, scale: 1.5 }]);
    const paths = groupPaths(draw([A(6, 'cylinders')], large.structure, view, { fold }).drawing, 'helices');
    expect(cylinders(paths)).toBe(2);
    expect(dashes(paths)).toHaveLength(1);
  });

  it('stay inside a drawing that is made wide enough for the cord', () => {
    const { facts, drawing } = draw([A(6)], structure, view, { cords, fold });
    const [x0, x1, y0, y1] = spanOf(pathsOf(drawing.items));
    expect(Math.min(x0, y0, facts.widthMm - x1, facts.heightMm - y1)).toBeGreaterThan(0);
  });
});
