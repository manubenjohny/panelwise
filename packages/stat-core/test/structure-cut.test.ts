/**
 * The cut-away: a window laid over a molecule and taken out of chosen chains, to a depth or through, so that a pore
 * with its ions or a binding pocket shows. Every structure here is made up: two barrels that stand upright, one
 * with ions inside it.
 */
import { describe, expect, it } from 'vitest';
import {
  addIllustration,
  addMolecule,
  changeMolecule,
  createEmptyWorkspace,
  defaultMoleculeParams,
  describePart,
  drawMolecule,
  illustrationCredit,
  moleculeInputsHash,
  moleculeStructure,
  parseWorkspace,
  readMoleculeFile,
  type MoleculePart,
  type SigCurveWorkspace,
} from '../src/index.js';
import { cutShapeWidth, drawStructure, orientView, projectStructure, screenBounds, type DrawingGroup, type DrawStructureOptions, type StructureCut, type StructureDrawing } from '../src/structure/index.js';
import { colorOf, groupPaths, lookOf, numbersOf, pathsOf } from './support/drawing-tools.js';
import { barrel, modelOf, pdbText, type MadeAtom } from './support/made-up-structures.js';

const ion = (chain: string, number: number, at: [number, number, number]): MadeAtom => ({ chain, number, residue: 'CA', name: 'CA', element: 'CA', at, hetero: true, ligand: true });
/** Two barrels along z, side by side and well apart: chain A with three ions on its axis, and chain B. */
const PORE = {
  atoms: [...barrel(), ...barrel({ chain: 'B' }).map((a) => ({ ...a, at: [a.at[0] + 60, a.at[1], a.at[2]] as [number, number, number] })), ion('A', 901, [0, 0, -8]), ion('A', 902, [0, 0, 0]), ion('A', 903, [0, 0, 8])],
};
const model = modelOf(PORE);
// the barrels upright, beside each other
const view = orientView(model, { up: [0, 0, 1] });
const screen = projectStructure(model, view);
const box = screenBounds(model, screen)!;
const GROUPS: DrawingGroup[] = [
  { id: 'pore', parts: [{ chainId: 'A' }], color: '#5f83b8', detail: 3 },
  { id: 'other', parts: [{ chainId: 'B' }], color: '#d3a45c', detail: 3 },
];
const draw = (cut?: StructureCut, more: Partial<DrawStructureOptions> = {}): StructureDrawing => drawStructure(model, view, { size: { widthMm: 60 }, groups: GROUPS, ...(cut ? { cut } : {}), ...more });
const text = (d: StructureDrawing, id: string): string => JSON.stringify(groupPaths(d.drawing, id));
/** Where chain A lies in the picture, as shares of the box around both barrels. */
const chainA = (() => {
  const us: number[] = [];
  for (const r of model.residues.slice(model.chains[0].residueStart, model.chains[0].residueEnd)) for (let a = r.atomStart; a < r.atomEnd; a++) us.push((screen.u[a] - box.u0) / (box.u1 - box.u0));
  return { left: Math.min(...us), right: Math.max(...us), middle: (Math.min(...us) + Math.max(...us)) / 2 };
})();
/** A window over the middle of chain A. */
const WINDOW = { left: chainA.middle - 0.08, right: chainA.middle + 0.08, top: 0.2, bottom: 0.8 };
/** The area the bodies cover together on the page, mm². */
const covered = (d: StructureDrawing): number => d.facts.silhouetteArea * d.facts.frame.scale ** 2;

describe('a cut-away', () => {
  it('changes nothing when it is left out, has no depth, has an empty window, or names a chain that is not there', () => {
    const plain = JSON.stringify(draw());
    expect(JSON.stringify(draw({ depth: 0 }))).toBe(plain);
    expect(JSON.stringify(draw({ depth: -3, ...WINDOW }))).toBe(plain);
    expect(JSON.stringify(draw({ depth: Number.NaN }))).toBe(plain);
    expect(JSON.stringify(draw({ depth: 0.5, left: 0.4, right: 0.4 }))).toBe(plain);
    expect(JSON.stringify(draw({ depth: 0.5, ...WINDOW, chains: ['Z'] }))).toBe(plain);
  });

  it('opens only the chains it names: the others are drawn as before', () => {
    const plain = draw();
    const cut = draw({ depth: 1, ...WINDOW, chains: ['A'] });
    expect(text(cut, 'pore')).not.toBe(text(plain, 'pore'));
    expect(text(cut, 'other')).toBe(text(plain, 'other'));
    // a window over chain B's place does nothing to chain A, and nothing at all when only A is named
    const overB = { left: chainA.right + 0.1, right: 1, top: 0.2, bottom: 0.8 };
    expect(JSON.stringify(draw({ depth: 1, ...overB, chains: ['A'] }))).toBe(JSON.stringify(plain));
    const both = draw({ depth: 1, ...overB });
    expect(text(both, 'pore')).toBe(text(plain, 'pore'));
    expect(text(both, 'other')).not.toBe(text(plain, 'other'));
  });

  it('cut through, takes the shape of its window out of the chain: a box, an oval, or an hourglass with a waist', () => {
    const whole = covered(draw());
    const through = (cut: Partial<StructureCut>): number => whole - covered(draw({ depth: 1, ...WINDOW, chains: ['A'], ...cut }));
    const [boxed, oval, hourglass, narrow] = [through({}), through({ shape: 'oval' }), through({ shape: 'hourglass' }), through({ shape: 'hourglass', waist: 0.1 })];
    // the window, on the page: 16% of the width of the molecule by 60% of its height
    const frame = draw().facts.frame;
    const windowArea = 0.16 * (box.u1 - box.u0) * 0.6 * (box.v1 - box.v0) * frame.scale * frame.scale;
    expect(boxed).toBeGreaterThan(0.6 * windowArea);
    expect(boxed).toBeLessThan(1.05 * windowArea);
    // an ellipse is π/4 of its box; an hourglass with a waist of 0.3 is (0.3 + 0.7/3) = 0.53 of it
    expect(oval / boxed).toBeGreaterThan(0.6);
    expect(oval / boxed).toBeLessThan(0.9);
    expect(hourglass / boxed).toBeGreaterThan(0.35);
    expect(hourglass / boxed).toBeLessThan(0.7);
    expect(narrow).toBeLessThan(hourglass);
    expect(groupPaths(draw({ depth: 1, ...WINDOW, chains: ['A'] }).drawing, 'pore-inside')).toHaveLength(0);
  });

  it('has a candlestick with a cup, a neck, a knob, a stem and a foot, and takes the top or bottom half of any shape', () => {
    const at = (shape: Parameters<typeof cutShapeWidth>[0], down: number, waist = 0.3): number => cutShapeWidth(shape, down, waist);
    expect([at('box', 0), at('box', 0.5), at('box', 1)]).toEqual([1, 1, 1]);
    expect([at('oval', 0), at('oval', 0.5), at('oval', 1)]).toEqual([0, 1, 0]);
    expect([at('hourglass', 0), at('hourglass', 0.5), at('hourglass', 1), at('hourglass', 0.5, 0.1)]).toEqual([1, 0.3, 1, 0.1]);
    expect([at('candlestick', 0), at('candlestick', 0.27), at('candlestick', 0.73)]).toEqual([1, 0.3, 0.3]);
    expect(at('candlestick', 0.48)).toBeCloseTo(0.62, 2);
    expect(at('candlestick', 1)).toBeCloseTo(0.8, 6);
    // no step anywhere along a shape with narrow places
    for (const shape of ['hourglass', 'candlestick'] as const) for (let t = 0; t < 1; t += 0.01) expect(Math.abs(at(shape, t + 0.01) - at(shape, t))).toBeLessThan(0.09);

    const whole = covered(draw());
    const through = (cut: Partial<StructureCut>): number => whole - covered(draw({ depth: 1, ...WINDOW, chains: ['A'], ...cut }));
    const [boxed, hourglass, candlestick, funnel, bowl] = [through({}), through({ shape: 'hourglass' }), through({ shape: 'candlestick' }), through({ shape: 'hourglass', half: 'top' }), through({ shape: 'oval', half: 'bottom' })];
    expect(candlestick).toBeGreaterThan(0.25 * boxed);
    expect(candlestick).toBeLessThan(0.75 * boxed);
    // half an hourglass is as large a share of its window as the whole one; the two halves of an oval are mirror images
    expect(funnel / hourglass).toBeGreaterThan(0.7);
    expect(funnel / hourglass).toBeLessThan(1.3);
    expect(bowl).toBeGreaterThan(0.5 * boxed);
    expect(text(draw({ depth: 1, ...WINDOW, chains: ['A'], shape: 'hourglass', half: 'top' }), 'pore')).not.toBe(text(draw({ depth: 1, ...WINDOW, chains: ['A'], shape: 'candlestick', half: 'top' }), 'pore'));
    expect(text(draw({ depth: 1, ...WINDOW, chains: ['A'], shape: 'candlestick', half: 'top' }), 'pore')).not.toBe(text(draw({ depth: 1, ...WINDOW, chains: ['A'], shape: 'candlestick', half: 'bottom' }), 'pore'));
    // half a box is a box
    expect(text(draw({ depth: 1, ...WINDOW, chains: ['A'], half: 'top' }), 'pore')).toBe(text(draw({ depth: 1, ...WINDOW, chains: ['A'] }), 'pore'));
  });

  it('cut to a depth, keeps the wall behind as a body of its own in a darker tone, under the edge of the window', () => {
    const plain = draw();
    const cut = draw({ depth: 0.5, ...WINDOW, shape: 'oval', chains: ['A'] });
    const inside = groupPaths(cut.drawing, 'pore-inside');
    expect(inside.length).toBeGreaterThan(0);
    const tone = (d: StructureDrawing, id: string): string => colorOf(groupPaths(d.drawing, id)[0].fill);
    expect(tone(cut, 'pore')).toBe(tone(plain, 'pore'));
    expect(tone(cut, 'pore-inside')).not.toBe(tone(plain, 'pore'));
    const light = (hex: string): number => [1, 3, 5].reduce((sum, k) => sum + parseInt(hex.slice(k, k + 2), 16), 0);
    expect(light(tone(cut, 'pore-inside'))).toBeLessThan(light(tone(cut, 'pore')));
    // the wall fills the window: body and wall together cover what the chain covered before
    expect(covered(cut)).toBeGreaterThan(0.97 * covered(plain));
    expect(covered(draw({ depth: 1, ...WINDOW, shape: 'oval', chains: ['A'] }))).toBeLessThan(0.97 * covered(plain));
    // nothing of it is drawn where there is no cut
    expect(groupPaths(plain.drawing, 'pore-inside')).toHaveLength(0);
    // deeper than the chain: the same as through
    expect(text(draw({ depth: 1, ...WINDOW, chains: ['A'] }), 'pore')).toBe(text(draw({ depth: 7, ...WINDOW, chains: ['A'] }), 'pore'));
  });

  it('keeps the size and the place of the picture, and every ion', () => {
    const whole = draw();
    expect(groupPaths(whole.drawing, 'ions')).toHaveLength(6);
    for (const cut of [{ depth: 0.5, ...WINDOW }, { depth: 1, ...WINDOW, shape: 'hourglass' as const }, { depth: 0.9, left: 0, right: 1, top: 0.1, bottom: 0.6, chains: ['A'] }]) {
      const d = draw(cut);
      expect([d.facts.widthMm, d.facts.heightMm, d.facts.frame]).toEqual([whole.facts.widthMm, whole.facts.heightMm, whole.facts.frame]);
      expect(text(d, 'ions')).toBe(text(whole, 'ions'));
      for (const p of pathsOf(d.drawing.items)) for (const n of numbersOf(p)) expect(n).toBeGreaterThanOrEqual(0);
    }
    expect(groupPaths(draw({ depth: 0.5, ...WINDOW }, { ions: false }).drawing, 'ions')).toHaveLength(0);
  });

  it('ends ribbons and cylinders at the window, and is made of the same plain paths as every drawing', () => {
    const folded = GROUPS.map((g) => ({ ...g, detail: 6, foldLayer: 'ribbons' as const }));
    const plain = draw(undefined, { groups: folded });
    const cut = draw({ depth: 1, ...WINDOW, chains: ['A'] }, { groups: folded });
    // the ribbons that crossed the window are gone, or end at its edge
    expect(text(cut, 'pore')).not.toBe(text(plain, 'pore'));
    expect(text(cut, 'other')).toBe(text(plain, 'other'));
    for (const d of [cut, draw({ depth: 0.5, ...WINDOW, shape: 'hourglass' }, { groups: folded })])
      for (const p of pathsOf(d.drawing.items)) expect(lookOf(p)).toMatch(/^(M[LC]+Z?)+ fill (none|#[0-9a-f]{6}) (evenodd|-) (no line|line #[0-9a-f]{6} [0-9.]+ (round|-) (round|-))$/);
    expect(JSON.stringify(draw({ depth: 0.5, ...WINDOW, shape: 'hourglass' }))).toBe(JSON.stringify(draw({ depth: 0.5, ...WINDOW, shape: 'hourglass' })));
  });

  it('says so when nothing is left', () => {
    expect(() => draw({ depth: 1 })).toThrow('The cut-away leaves nothing to draw: make it less deep, or its window smaller');
    expect(() => draw({ depth: 1, chains: ['A'] })).not.toThrow();
    expect(groupPaths(draw({ depth: 1, chains: ['A'] }).drawing, 'pore')).toHaveLength(0);
  });
});

describe('a molecule with a cut-away, in a project', () => {
  const file = readMoleculeFile({ name: 'made-up-pore.pdb', text: pdbText(PORE) });
  const start = defaultMoleculeParams(file, { widthMm: 40 });
  const made = addMolecule(addIllustration(createEmptyWorkspace({ id: 'ws', name: 'Paper' }), { id: 'ill', name: 'Pore', widthMm: 60, heightMm: 50 }), 'ill', file, start);
  const partOf = (ws: SigCurveWorkspace): MoleculePart => ws.illustrations![0].parts[0];
  const pictureOf = (ws: SigCurveWorkspace): string => ws.assets!.find((a) => a.id === partOf(ws).drawing.assetId)!.data;

  it('is drawn again when the cut is set, changed or taken away', () => {
    const cut = changeMolecule(made.workspace, 'ill', made.partId, { cut: { depth: 0.5 } });
    expect(cut.redrawn).toBe(true);
    expect(pictureOf(cut.workspace)).not.toBe(pictureOf(made.workspace));
    expect(partOf(cut.workspace).drawing.inputsHash).toBe(moleculeInputsHash({ ...start, cut: { depth: 0.5 } }));
    const partly = changeMolecule(cut.workspace, 'ill', made.partId, { cut: { depth: 0.5, left: 0.1, right: 0.4, top: 0.2, bottom: 0.8, shape: 'hourglass', chains: ['A'] } });
    expect(partly.redrawn).toBe(true);
    expect(pictureOf(partly.workspace)).not.toBe(pictureOf(cut.workspace));
    const back = changeMolecule(partly.workspace, 'ill', made.partId, { cut: undefined });
    expect(back.redrawn).toBe(true);
    expect(pictureOf(back.workspace)).toBe(pictureOf(made.workspace));
    expect(partOf(back.workspace).drawing.inputsHash).toBe(partOf(made.workspace).drawing.inputsHash);
  });

  it('is saved and read back with the same cut and the same picture', () => {
    const window = { depth: 0.45, left: 0.1, right: 0.4, top: 0.2, bottom: 0.8, shape: 'hourglass' as const, waist: 0.2, chains: ['A'] };
    const cut = changeMolecule(made.workspace, 'ill', made.partId, { cut: window }).workspace;
    const again = parseWorkspace(JSON.parse(JSON.stringify(cut)));
    expect(partOf(again).params.cut).toEqual(window);
    expect(pictureOf(again)).toBe(pictureOf(cut));
    expect(JSON.stringify(drawMolecule(moleculeStructure(again, partOf(again)), partOf(again).params).drawing)).toBe(JSON.stringify(drawMolecule(moleculeStructure(cut, partOf(cut)), partOf(cut).params).drawing));
    // a depth beyond the molecule is not a saved project
    const wrong = JSON.parse(JSON.stringify(cut)) as SigCurveWorkspace;
    partOf(wrong).params.cut = { depth: 1.5 };
    expect(() => parseWorkspace(wrong)).toThrow();
    partOf(wrong).params.cut = { depth: 0.5, shape: 'star' as never };
    expect(() => parseWorkspace(wrong)).toThrow();
  });

  it('is named in the Source record and in the credit, so that nobody takes the picture for the whole molecule', () => {
    expect(describePart(made.workspace, partOf(made.workspace)).changes.join(' ')).not.toContain('Cut open');
    expect(illustrationCredit([describePart(made.workspace, partOf(made.workspace))])).not.toContain('cut open');
    const whole = changeMolecule(made.workspace, 'ill', made.partId, { cut: { depth: 0.5 } }).workspace;
    expect(describePart(whole, partOf(whole)).changes).toContain('Cut open to show the inside: all chains, the front 50% of the depth of the molecule');
    expect(illustrationCredit([describePart(whole, partOf(whole))])).toMatch(/; cut open to show the inside\.$/);
    const partly = changeMolecule(made.workspace, 'ill', made.partId, { cut: { depth: 0.45, left: 0.4, right: 0.1, top: 0.8, bottom: 0.2, shape: 'oval', chains: ['A'] } }).workspace;
    const funnel = changeMolecule(made.workspace, 'ill', made.partId, { cut: { depth: 0.3, left: 0.1, right: 0.4, top: 0, bottom: 0.5, shape: 'candlestick', half: 'top', chains: ['A'] } }).workspace;
    expect(describePart(funnel, partOf(funnel)).changes).toContain('Cut open to show the inside: chain A, the front 30% of the depth of the molecule, in the top half of a candlestick-shaped window (10% to 40% of the width, 0% to 50% of the height)');
    const through = changeMolecule(made.workspace, 'ill', made.partId, { cut: { depth: 1, left: 0.1, right: 0.4, shape: 'hourglass', chains: ['A', 'B'] } }).workspace;
    expect(describePart(through, partOf(through)).changes).toContain('Cut open to show the inside: chains A and B, cut through, in an hourglass-shaped window (10% to 40% of the width, 0% to 100% of the height)');
    expect(describePart(partly, partOf(partly)).changes).toContain('Cut open to show the inside: chain A, the front 45% of the depth of the molecule, in an oval window (10% to 40% of the width, 20% to 80% of the height)');
  });
});
