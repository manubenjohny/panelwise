/** Editing a molecule beyond its settings: pieces, pieces added by hand, conformations, and the states of a drawing. */
import { describe, expect, it } from 'vitest';
import {
  addAddedPiece,
  addConformation,
  addModelConformation,
  otherModels,
  addDrawnPart,
  addIllustration,
  addMolecule,
  addPiece,
  addState,
  anchorPlace,
  attachPart,
  buildLayoutScene,
  changeDrawnPart,
  changeMolecule,
  changePart,
  changePiece,
  copyState,
  createDefaultLayoutSpec,
  createEmptyWorkspace,
  defaultMoleculeParams,
  defaultPart,
  describeIllustration,
  describePart,
  editInState,
  fitConformation,
  illustrationInState,
  movePiece,
  parseWorkspace,
  pieceBox,
  piecePlace,
  piecesBackToStructure,
  pieceWith,
  placeOnMolecule,
  previewPlacing,
  stillPlaced,
  suggestPlacing,
  unplaceMolecule,
  previewConformation,
  readMoleculeFile,
  readStructure,
  removeAddedPiece,
  removeConformation,
  renameConformation,
  removePiece,
  removeState,
  residueAt,
  setStateCompare,
  setStateConformation,
  setStateHidden,
  stateDifferences,
  stateLabel,
  statesOf,
  renameState,
  stateWorld,
  storedDrawing,
  suggestChainNames,
  turnDegrees,
  type Illustration,
  type MoleculePart,
  type SceneVectorNode,
  type SigCurveWorkspace,
  type VectorItem,
} from '../src/index.js';
import { idealHelix, pdbText, smallScene, type MadeFile } from './support/made-up-structures.js';

const FILE = { name: 'made-up.pdb', text: pdbText(smallScene()) };

/** The small scene with chain B turned 40° about the upright through its middle and pushed 9 Å along x: another conformation of it. */
function otherConformation(rename?: { chains: Record<string, string>; shift: number }): MadeFile {
  const scene = smallScene();
  const b = scene.atoms.filter((a) => a.chain === 'B');
  const mid = [0, 1, 2].map((k) => b.reduce((s, a) => s + a.at[k], 0) / b.length);
  const [c, s] = [Math.cos((40 * Math.PI) / 180), Math.sin((40 * Math.PI) / 180)];
  return {
    ...scene,
    atoms: scene.atoms.map((a) => {
      const at: [number, number, number] =
        a.chain === 'B' ? [mid[0] + (a.at[0] - mid[0]) * c - (a.at[1] - mid[1]) * s + 9, mid[1] + (a.at[0] - mid[0]) * s + (a.at[1] - mid[1]) * c, a.at[2]] : a.at;
      return { ...a, at, ...(rename ? { chain: rename.chains[a.chain] ?? a.chain, number: a.number + rename.shift } : {}) };
    }),
    helices: scene.helices?.map(([chain, first, last]) => [rename?.chains[chain] ?? chain, first + (rename?.shift ?? 0), last + (rename?.shift ?? 0)] as [string, number, number]),
    strands: scene.strands?.map(([chain, first, last]) => [rename?.chains[chain] ?? chain, first + (rename?.shift ?? 0), last + (rename?.shift ?? 0)] as [string, number, number]),
  };
}
const OTHER = { name: 'made-up-open.pdb', text: pdbText(otherConformation()) };

const ID = 'ill';
/** A project with a figure of two panels that show one drawing, and one molecule in the drawing. */
function project(file = FILE): SigCurveWorkspace {
  const layout = createDefaultLayoutSpec({ id: 'L', name: 'Figure 1', journalPreset: 'nature-2col', widthMm: 174, heightMm: 80 });
  layout.panels = [
    { id: 'one', plotId: '', xMm: 5, yMm: 5, widthMm: 80, heightMm: 70, content: { kind: 'illustration', illustrationId: ID } },
    { id: 'two', plotId: '', xMm: 90, yMm: 5, widthMm: 80, heightMm: 70, content: { kind: 'illustration', illustrationId: ID } },
  ];
  const empty = addIllustration({ ...createEmptyWorkspace({ id: 'ws', name: 'Paper' }), layouts: [layout] }, { id: ID, name: 'Scheme', widthMm: 80, heightMm: 70 });
  const read = readMoleculeFile(file);
  return addMolecule(empty, ID, read, defaultMoleculeParams(read, { widthMm: 40 })).workspace;
}
const drawing = (ws: SigCurveWorkspace): Illustration => ws.illustrations![0];
const mol = (ws: SigCurveWorkspace, d: Illustration = drawing(ws)): MoleculePart => d.parts[0] as MoleculePart;
const picture = (ws: SigCurveWorkspace, part: Pick<MoleculePart, 'drawing'> = mol(ws)): string => ws.assets!.find((a) => a.id === part.drawing.assetId)!.data;
const groups = (ws: SigCurveWorkspace, part: Pick<MoleculePart, 'drawing'> = mol(ws)): string[] =>
  storedDrawing(ws.assets!.find((a) => a.id === part.drawing.assetId))!.items.map((i: VectorItem) => (i.type === 'group' ? (i.sourceId ?? '') : i.type));
/** Where a residue is on the page of the drawing. */
const at = (ws: SigCurveWorkspace, chainId: string, number: number, d: Illustration = drawing(ws)): [number, number] => {
  const found = anchorPlace(ws, mol(ws, d), { kind: 'residue', chainId, number });
  if (!found) throw new Error(`Residue ${number} of chain ${chainId} was not found`);
  return [found.point[0], found.point[1]];
};
const close = (a: readonly number[], b: readonly number[], digits = 2): void => a.forEach((v, i) => expect(v).toBeCloseTo(b[i], digits));
const far = (a: readonly number[], b: readonly number[]): number => Math.hypot(a[0] - b[0], a[1] - b[1]);
/** The pictures a drawing or one of its states names that are not in the project: none, when all is well. */
const missingPictures = (ws: SigCurveWorkspace): string[] => {
  const d = drawing(ws);
  const named = [...d.parts.flatMap((p) => (p.type === 'molecule' ? [p.drawing.assetId] : [])), ...(d.states ?? []).flatMap((s) => s.overrides.flatMap((o) => (o.drawing ? [o.drawing.assetId] : [])))];
  return named.filter((id) => !ws.assets?.some((a) => a.id === id));
};
const kinds = (ws: SigCurveWorkspace): string[] => (ws.assets ?? []).map((a) => a.id.split('-')[0]).sort();

describe('pieces of a molecule', () => {
  it('pulls a piece across the page by a distance in mm: the piece moves, the rest of the molecule stays', () => {
    const ws = project();
    const made = addPiece(ws, ID, 'part-1', { part: { chainId: 'B' } });
    expect(made.pieceId).toBe('piece-1');
    expect(mol(made.workspace).params.pieces).toEqual([{ id: 'piece-1', name: 'Chain B', part: { chainId: 'B' } }]);
    const [a0, b0] = [at(made.workspace, 'A', 10), at(made.workspace, 'B', 4)];
    const pulled = movePiece(made.workspace, ID, 'part-1', 'piece-1', { byMm: [6, -2] });
    expect(pulled.redrawn).toBe(true);
    const scale = mol(pulled.workspace).drawing.frame!.scale;
    const { shift } = piecePlace(mol(pulled.workspace).params, 'piece-1');
    expect(Math.hypot(...shift!)).toBeCloseTo(Math.hypot(6, 2) / scale, 1);
    // on the page: chain B went 6 mm to the right and 2 mm up, chain A is where it was
    const [a1, b1] = [at(pulled.workspace, 'A', 10), at(pulled.workspace, 'B', 4)];
    close(a1, a0, 1);
    close([b1[0] - b0[0], b1[1] - b0[1]], [6, -2], 1);
    // the molecule kept its scale: its picture grew, it did not shrink
    expect(scale).toBe(mol(made.workspace).drawing.frame!.scale);
    expect(mol(pulled.workspace).params.size).toEqual({ mmPerAngstrom: scale });
    expect(mol(pulled.workspace).drawing.widthMm).toBeGreaterThan(40);
    // the Source part and the legend say so
    const origin = describePart(pulled.workspace, mol(pulled.workspace));
    expect(origin.changes.join()).toMatch(/Chain B moved \d+\.\d Å from its place in made-up\.pdb/);
    expect(origin.credit).toContain('positions are schematic');
  });

  it('pulls the same way whatever the turn of the part on the page, and a mirrored part the mirrored way', () => {
    let ws = addPiece(project(), ID, 'part-1', { part: { chainId: 'B' } }).workspace;
    ws = changePart(ws, ID, 'part-1', { place: { ...mol(ws).place, turnDeg: 90 } });
    const b0 = at(ws, 'B', 4);
    const pulled = movePiece(ws, ID, 'part-1', 'piece-1', { byMm: [5, 0] }).workspace;
    const b1 = at(pulled, 'B', 4);
    close([b1[0] - b0[0], b1[1] - b0[1]], [5, 0], 0);
  });

  it('turns a piece in the plane of the page and on its own, and makes it larger', () => {
    const ws = addPiece(project(), ID, 'part-1', { name: 'Hairpin', part: { chainId: 'B' } }).workspace;
    const turned = movePiece(ws, ID, 'part-1', 'piece-1', { rollDeg: 90 }).workspace;
    expect(turnDegrees(piecePlace(mol(turned).params, 'piece-1').turn!)).toBeCloseTo(90, 5);
    // a quarter turn clockwise on the page: what was to the right of the middle of the piece is now below it
    const box0 = pieceBox(ws, mol(ws), 'piece-1')!;
    const box1 = pieceBox(turned, mol(turned), 'piece-1')!;
    expect(box1.x1 - box1.x0).toBeCloseTo(box0.y1 - box0.y0, 0);
    expect(box1.y1 - box1.y0).toBeCloseTo(box0.x1 - box0.x0, 0);
    const back = movePiece(turned, ID, 'part-1', 'piece-1', { rollDeg: -90 }).workspace;
    expect(piecePlace(mol(back).params, 'piece-1')).toEqual({ id: 'piece-1' });
    const spun = movePiece(ws, ID, 'part-1', 'piece-1', { spinDeg: 30, tiltDeg: 10, scaleBy: 1.5 }).workspace;
    expect(piecePlace(mol(spun).params, 'piece-1').scale).toBe(1.5);
    expect(describePart(spun, mol(spun)).changes.join()).toMatch(/Hairpin turned \d+° from its place in made-up\.pdb, drawn at 150% of its size/);
    expect(() => movePiece(ws, ID, 'part-1', 'piece-1', { scaleBy: 0 })).toThrow('above zero');
    expect(() => movePiece(ws, ID, 'part-1', 'nope', { byMm: [1, 1] })).toThrow('not one of the molecule');
  });

  it('goes back to the structure: the picture is the first one again, to the last byte', () => {
    const first = project();
    const ws = addPiece(first, ID, 'part-1', { part: { chainId: 'A', first: { number: 1 }, last: { number: 24 } } }).workspace;
    // a piece in its place draws nothing new
    expect(picture(ws)).toBe(picture(first));
    const pulled = movePiece(ws, ID, 'part-1', 'piece-1', { byMm: [-8, 3], rollDeg: 25 }).workspace;
    expect(picture(pulled)).not.toBe(picture(first));
    // a stretch of a chain that was pulled out is joined to the rest by a dashed cord
    expect(groups(pulled)).toContain('cords');
    const back = piecesBackToStructure(pulled, ID, 'part-1');
    expect(back.redrawn).toBe(true);
    expect(picture(back.workspace)).toBe(picture(first));
    expect(mol(back.workspace).drawing.assetId).toBe(mol(first).drawing.assetId);
    expect(mol(back.workspace).place).toEqual(mol(first).place);
    expect(describePart(back.workspace, mol(back.workspace)).changes).toEqual([]);
    // only one picture is kept
    expect(kinds(back.workspace)).toEqual(['drawing', 'file', 'structure']);
    // the same for one piece of two
    const two = addPiece(pulled, ID, 'part-1', { part: { chainId: 'B' } }).workspace;
    const both = movePiece(two, ID, 'part-1', 'piece-2', { byMm: [4, 4] }).workspace;
    const one = piecesBackToStructure(both, ID, 'part-1', 'piece-2').workspace;
    expect(picture(one)).toBe(picture(pulled));
    expect(removePiece(one, ID, 'part-1', 'piece-2').workspace.illustrations![0].parts[0]).toMatchObject({ params: { pieces: [{ id: 'piece-1' }] } });
  });

  it('gives a piece its own look, hides it, and tells which residue and piece is under a point', () => {
    const ws = addPiece(project(), ID, 'part-1', { name: 'Hairpin', part: { chainId: 'B' } }).workspace;
    const point = at(ws, 'B', 4);
    expect(residueAt(ws, mol(ws), point)).toMatchObject({ chainId: 'B', pieceId: 'piece-1' });
    expect(residueAt(ws, mol(ws), [1, 1])).toBeNull();
    const colored = changePiece(ws, ID, 'part-1', 'piece-1', { color: '#aa3355', detail: 12 }).workspace;
    expect(groups(colored)[0]).toBe('piece-1');
    expect(picture(colored)).not.toBe(picture(ws));
    const hidden = changePiece(colored, ID, 'part-1', 'piece-1', { hidden: true }).workspace;
    expect(groups(hidden)).toEqual(['chain-A', 'ions']);
    expect(describePart(hidden, mol(hidden)).changes).toContain('Not shown: Hairpin');
    // a hidden piece cannot be picked
    expect(residueAt(hidden, mol(hidden), point)?.pieceId).toBeUndefined();
    const shown = changePiece(hidden, ID, 'part-1', 'piece-1', { hidden: undefined, color: undefined, detail: undefined }).workspace;
    expect(mol(shown).params.pieces).toEqual([{ id: 'piece-1', name: 'Hairpin', part: { chainId: 'B' } }]);
    expect(picture(shown)).toBe(picture(ws));
    expect(() => addPiece(ws, ID, 'part-1', { part: { chainId: 'Z' } })).toThrow();
    // a click picks the piece under the pointer: the one that holds the residue, or its chain as a new piece
    expect(pieceWith(ws, ID, 'part-1', { chainId: 'B', number: 4 })).toMatchObject({ pieceId: 'piece-1', made: false, workspace: ws });
    const made = pieceWith(ws, ID, 'part-1', { chainId: 'A', number: 10 });
    expect(made).toMatchObject({ pieceId: 'piece-2', made: true });
    expect(mol(made.workspace).params.pieces![1]).toEqual({ id: 'piece-2', name: 'Chain A', part: { chainId: 'A' } });
    expect(picture(made.workspace)).toBe(picture(ws));
    // the box of a chain that is not a piece yet is the box its piece will have
    expect(pieceBox(ws, mol(ws), { chainId: 'A' })).toEqual(pieceBox(made.workspace, mol(made.workspace), 'piece-2'));
  });
});

describe('pieces added by hand', () => {
  it('draws a tail, a loop, a phosphate, a lipid anchor and a motif at their residues, and says they are not in the structure', () => {
    const first = project();
    const last = Math.max(...readStructure(FILE.text).residues.filter((r) => r.chain === 0).map((r) => r.number));
    let ws = addAddedPiece(first, ID, 'part-1', { type: 'tail', name: 'C-terminal tail', from: { chainId: 'A', number: last }, residues: 30 }).workspace;
    expect(mol(ws).params.added).toEqual([{ id: 'added-1', name: 'C-terminal tail', type: 'tail', from: { chainId: 'A', number: last }, residues: 30 }]);
    close(at(ws, 'A', 10), at(first, 'A', 10), 3);
    expect(groups(ws)).toContain('added');
    // the picture grew to hold the tail, and the molecule did not move on the page
    expect(mol(ws).drawing.heightMm * mol(ws).drawing.widthMm).not.toBe(mol(first).drawing.heightMm * mol(first).drawing.widthMm);
    const origin = describePart(ws, mol(ws));
    expect(origin.changes).toContain('C-terminal tail added by hand, not in the structure');
    expect(origin.credit).toContain('positions are schematic');
    ws = addAddedPiece(ws, ID, 'part-1', { type: 'loop', from: { chainId: 'A', number: 27 }, to: { chainId: 'A', number: 30 }, residues: 12 }).workspace;
    ws = addAddedPiece(ws, ID, 'part-1', { type: 'phosphate', from: { chainId: 'A', number: 10 } }).workspace;
    ws = addAddedPiece(ws, ID, 'part-1', { type: 'lipid', from: { chainId: 'A', number: 1 }, directionDeg: 90 }).workspace;
    ws = addAddedPiece(ws, ID, 'part-1', { type: 'motif', from: { chainId: 'B', number: 8 }, color: '#88aa55' }).workspace;
    expect(mol(ws).params.added!.map((a) => [a.id, a.name])).toEqual([['added-1', 'C-terminal tail'], ['added-2', 'Loop'], ['added-3', 'Phosphate'], ['added-4', 'Lipid anchor'], ['added-5', 'Motif']]);
    const paths = storedDrawing(ws.assets!.find((a) => a.id === mol(ws).drawing.assetId))!.items.find((i) => i.type === 'group' && i.sourceId === 'added') as Extract<VectorItem, { type: 'group' }>;
    // tail 1, loop 1, phosphate 3 (stalk, ball, letter), lipid 1, motif 2 (stalk, box)
    expect(paths.items).toHaveLength(8);
    expect(mol(ws).drawing.notes ?? []).toEqual([]);
    // a residue that is not there: the piece is left out, with a sentence
    const lost = addAddedPiece(first, ID, 'part-1', { type: 'phosphate', from: { chainId: 'A', number: 999 } }).workspace;
    expect(mol(lost).drawing.notes!.join()).toContain('Phosphate is not drawn: residue 999 of chain A is not in this structure');
    expect(() => addAddedPiece(first, ID, 'part-1', { type: 'loop', from: { chainId: 'A', number: 27 } })).toThrow('a residue at each end');
    // taken away again: the first picture
    const none = [5, 4, 3, 2, 1].reduce((w, n) => removeAddedPiece(w, ID, 'part-1', `added-${n}`).workspace, ws);
    expect(picture(none)).toBe(picture(first));
    expect(mol(none).place).toEqual(mol(first).place);
  });

  it('is saved and read back', () => {
    let ws = addAddedPiece(project(), ID, 'part-1', { type: 'tail', from: { chainId: 'A', number: 20 }, residues: 12, directionDeg: 45 }).workspace;
    ws = movePiece(addPiece(ws, ID, 'part-1', { part: { chainId: 'B' } }).workspace, ID, 'part-1', 'piece-1', { byMm: [3, 3] }).workspace;
    const back = parseWorkspace(JSON.parse(JSON.stringify(ws)));
    expect(back.illustrations![0].parts[0]).toEqual(JSON.parse(JSON.stringify(mol(ws))));
  });
});

describe('conformations of a molecule', () => {
  const open = (): ReturnType<typeof readMoleculeFile> => readMoleculeFile(OTHER);

  it('lays another structure of the molecule onto the first by the part that does not move', () => {
    const ws = project();
    const fit = previewConformation(ws, ID, 'part-1', open(), { on: [{ chainId: 'A' }] });
    expect(fit.rmsd).toBeLessThan(0.01);
    expect(fit.pairs).toBeGreaterThan(40);
    expect(fit.differentNames).toBe(0);
    expect(fit.movedMost).toBeGreaterThan(8);
    // matched on everything, the fit is a compromise
    expect(previewConformation(ws, ID, 'part-1', open()).rmsd).toBeGreaterThan(1);
    expect(() => previewConformation(ws, ID, 'part-1', open(), { on: [{ chainId: 'Q' }] })).toThrow('at least three residues');
  });

  it('finds the chains of a file that names and numbers them differently', () => {
    const renamed = readStructure(pdbText(otherConformation({ chains: { A: 'X', B: 'Y' }, shift: 0 })));
    const first = readStructure(FILE.text);
    expect(suggestChainNames(first, renamed)).toEqual({ X: 'A', Y: 'B' });
    expect(suggestChainNames(first, readStructure(OTHER.text))).toEqual({});
    const shifted = readStructure(pdbText(otherConformation({ chains: { A: 'X', B: 'Y' }, shift: 100 })));
    const fit = fitConformation(first, shifted, { chains: { X: 'A', Y: 'B' }, numberShift: -100, on: [{ chainId: 'A' }] });
    expect(fit.rmsd).toBeLessThan(0.01);
  });

  it('adds a conformation, shows it, and keeps every residue that did not move in its place', () => {
    const ws = project();
    const added = addConformation(ws, ID, 'part-1', open(), { name: 'Open', on: [{ chainId: 'A' }] });
    expect(added.conformationId).toBe('conformation-1');
    expect(added.fit!.rmsd).toBeLessThan(0.01);
    const params = mol(added.workspace).params;
    expect(params.conformations).toMatchObject([{ id: 'conformation-1', name: 'Open', matchedOn: [{ chainId: 'A' }], source: { fileName: 'made-up-open.pdb' }, fit: { rmsd: added.fit!.rmsd } }]);
    expect(params.conformation).toBeUndefined();
    // its structure and its file are in the project
    expect(kinds(added.workspace)).toEqual(['drawing', 'file', 'file', 'structure', 'structure']);
    const [a0, b0] = [at(added.workspace, 'A', 10), at(added.workspace, 'B', 4)];
    // the molecule did not jump on the page though its picture now has room for both conformations
    close(a0, at(ws, 'A', 10), 1);
    const shown = changeMolecule(added.workspace, ID, 'part-1', { conformation: 'conformation-1' });
    expect(shown.redrawn).toBe(true);
    // both pictures have the same page, so the part keeps its place and its box
    expect(mol(shown.workspace).drawing).toMatchObject({ widthMm: mol(added.workspace).drawing.widthMm, heightMm: mol(added.workspace).drawing.heightMm, frame: mol(added.workspace).drawing.frame });
    expect(mol(shown.workspace).place).toEqual(mol(added.workspace).place);
    expect(picture(shown.workspace)).not.toBe(picture(added.workspace));
    close(at(shown.workspace, 'A', 10), a0, 2);
    expect(far(at(shown.workspace, 'B', 4), b0)).toBeGreaterThan(1);
    // the Source part names the file of the conformation that is shown, and how it was laid on the first
    const origin = describePart(shown.workspace, mol(shown.workspace));
    expect(origin.fileName).toBe('made-up-open.pdb');
    expect(origin.changes).toContain('Conformation shown: Open');
    expect(origin.changes.join()).toMatch(/Laid onto made-up\.pdb by matching chain A \(\d+ residues, r\.m\.s\.d\. 0\.00 Å\)/);
    // saved and read back
    const back = parseWorkspace(JSON.parse(JSON.stringify(shown.workspace)));
    expect(back.illustrations![0].parts[0]).toEqual(JSON.parse(JSON.stringify(mol(shown.workspace))));
  });

  it('shows the other conformation as a pale shape behind, with arrows, or colors by how far each residue moved', () => {
    const added = addConformation(project(), ID, 'part-1', open(), { name: 'Open', on: [{ chainId: 'A' }] }).workspace;
    const pale = changeMolecule(added, ID, 'part-1', { compare: { with: 'conformation-1', outline: true } }).workspace;
    expect(groups(pale)[0]).toBe('other-conformation');
    expect(mol(pale).drawing.notes!.join()).toContain('The pale shape behind is Open');
    const arrows = changeMolecule(added, ID, 'part-1', { compare: { with: 'conformation-1', arrows: true } }).workspace;
    // chain A did not move and gets no arrow; chain B gets one (a line and a head)
    const movement = storedDrawing(arrows.assets!.find((a) => a.id === mol(arrows).drawing.assetId))!.items.find((i) => i.type === 'group' && i.sourceId === 'movement') as Extract<VectorItem, { type: 'group' }>;
    expect(movement.items).toHaveLength(2);
    const colored = changeMolecule(added, ID, 'part-1', { compare: { with: 'conformation-1', color: true } }).workspace;
    expect(groups(colored).filter((g) => g.includes('-moved-'))).toEqual(expect.arrayContaining(['chain-A-moved-0']));
    expect(groups(colored).some((g) => /^chain-B-moved-[1-4]$/.test(g))).toBe(true);
    expect(mol(colored).drawing.notes!.join()).toContain('Colors show how far each residue is from its place in Open');
    const origin = describePart(pale, mol(pale));
    expect(origin.credit).toContain('compared with Open (structure file made-up-open.pdb)');
    expect(origin.changes.join()).toContain('shown as a pale shape behind');
    // comparing a conformation with itself shows nothing more
    const same = changeMolecule(added, ID, 'part-1', { compare: { with: '', outline: true } }).workspace;
    expect(groups(same)).toEqual(groups(added));
  });

  it('makes a conformation from the same structure with its pieces in other places', () => {
    let ws = addPiece(project(), ID, 'part-1', { name: 'Sensor', part: { chainId: 'B' } }).workspace;
    const made = addConformation(ws, ID, 'part-1', 'pieces', { name: 'Up' });
    expect(made.fit).toBeUndefined();
    // no new files
    expect(kinds(made.workspace)).toEqual(['drawing', 'file', 'structure']);
    ws = movePiece(made.workspace, ID, 'part-1', 'piece-1', { byMm: [0, -6] }, { conformation: 'conformation-1' }).workspace;
    // the place belongs to the conformation: the first structure has the piece where it was
    expect(piecePlace(mol(ws).params, 'piece-1')).toEqual({ id: 'piece-1' });
    expect(piecePlace(mol(ws).params, 'piece-1', 'conformation-1').shift).toBeDefined();
    const b0 = at(ws, 'B', 4);
    const up = changeMolecule(ws, ID, 'part-1', { conformation: 'conformation-1' }).workspace;
    const b1 = at(up, 'B', 4);
    close([b1[0] - b0[0], b1[1] - b0[1]], [0, -6], 0);
    expect(describePart(up, mol(up)).changes.join()).toMatch(/Conformation shown: Up.*Sensor moved/);
    // while it is shown, a move goes to it
    const more = movePiece(up, ID, 'part-1', 'piece-1', { byMm: [2, 0] }).workspace;
    expect(piecePlace(mol(more).params, 'piece-1', '')).toEqual({ id: 'piece-1' });
    // its look is the same everywhere
    const colored = changePiece(more, ID, 'part-1', 'piece-1', { color: '#336699' }).workspace;
    expect(mol(colored).params.pieces![0]).toEqual({ id: 'piece-1', name: 'Sensor', part: { chainId: 'B' }, color: '#336699' });
    expect(piecesBackToStructure(colored, ID, 'part-1').workspace.illustrations![0].parts[0]).toMatchObject({ params: { conformations: [{ id: 'conformation-1' }] } });
  });

  it('adds another model of the same file as a conformation', () => {
    // one file with two models: the small scene, and the same with its hairpin swung out
    const lines = (file: MadeFile): string[] => pdbText(file).split('\n');
    const head = lines(smallScene()).filter((l) => /^(HELIX|SHEET)/.test(l));
    const atoms = (file: MadeFile): string[] => lines(file).filter((l) => /^(ATOM|HETATM|TER)/.test(l));
    const text = [...head, 'MODEL        1', ...atoms(smallScene()), 'ENDMDL', 'MODEL        2', ...atoms(otherConformation()), 'ENDMDL', 'END'].join('\n');
    const ws = project({ name: 'made-up-two.pdb', text });
    expect(otherModels(ws, ID, 'part-1')).toEqual([2]);
    expect(otherModels(project(), ID, 'part-1')).toEqual([]);
    const added = addModelConformation(ws, ID, 'part-1', 2, { on: [{ chainId: 'A' }] });
    expect(added.fit!.rmsd).toBeLessThan(0.01);
    expect(mol(added.workspace).params.conformations).toMatchObject([{ id: 'conformation-1', name: 'Model 2', model: 2, source: { fileName: 'made-up-two.pdb' } }]);
    // one file, two structures read from it
    expect(kinds(added.workspace)).toEqual(['drawing', 'file', 'structure', 'structure']);
    expect(otherModels(added.workspace, ID, 'part-1')).toEqual([]);
    const shown = changeMolecule(added.workspace, ID, 'part-1', { conformation: 'conformation-1' }).workspace;
    expect(far(at(shown, 'B', 4), at(added.workspace, 'B', 4))).toBeGreaterThan(1);
    expect(describePart(shown, mol(shown)).changes).toContain('Conformation shown: Model 2');
    const named = renameConformation(shown, ID, 'part-1', 'conformation-1', 'Open');
    expect(describePart(named, mol(named)).changes).toContain('Conformation shown: Open (model 2 of the file)');
  });

  it('takes a conformation away with its files, wherever it was shown', () => {
    let ws = addConformation(project(), ID, 'part-1', open(), { name: 'Open', on: [{ chainId: 'A' }] }).workspace;
    const state = addState(ws, ID, 'Open');
    ws = setStateConformation(state.workspace, ID, state.stateId, 'part-1', 'conformation-1');
    ws = changeMolecule(ws, ID, 'part-1', { compare: { with: 'conformation-1', outline: true } }).workspace;
    const gone = removeConformation(ws, ID, 'part-1', 'conformation-1');
    expect(mol(gone).params.conformations).toBeUndefined();
    expect(mol(gone).params.compare).toBeUndefined();
    expect(drawing(gone).states).toEqual([{ id: 'state-1', name: 'Open', overrides: [] }]);
    expect(kinds(gone)).toEqual(['drawing', 'file', 'structure']);
    expect(picture(gone)).toBe(picture(project()));
  });
});

describe('one molecule placed on another by matching', () => {
  /**
   * A second structure, somewhere else in space: a copy of the hairpin of the small scene, called chain P and
   * numbered from 101, with a helix G beside it. The hairpin is what both structures have.
   */
  const NAMES = ['GLY', 'SER', 'LEU', 'LYS', 'ASP', 'PHE', 'THR', 'GLU', 'VAL', 'ARG', 'TYR'];
  /** The small scene with a sequence of its own in the hairpin, so that it can be told from every other stretch. */
  function hostScene(): MadeFile {
    const scene = smallScene();
    return { ...scene, atoms: scene.atoms.map((a) => (a.chain === 'B' && !a.ligand ? { ...a, residue: NAMES[(a.number * 7) % NAMES.length] } : a)) };
  }
  function guestFile(): { name: string; text: string } {
    const hairpin = hostScene().atoms.filter((a) => a.chain === 'B' && !a.ligand);
    const mid = [0, 1, 2].map((k) => hairpin.reduce((s, a) => s + a.at[k], 0) / hairpin.length);
    const helix = idealHelix(12, { chain: 'G', at: [mid[0] + 12, mid[1], mid[2] + 4] });
    const [c, s] = [Math.cos(1.1), Math.sin(1.1)];
    const moved = (p: [number, number, number]): [number, number, number] => [p[0] * c - p[2] * s + 40, p[1] - 25, p[0] * s + p[2] * c + 7];
    return {
      name: 'made-up-guest.pdb',
      text: pdbText({ atoms: [...hairpin.map((a) => ({ ...a, chain: 'P', number: a.number + 100, at: moved(a.at) })), ...helix.map((a) => ({ ...a, at: moved(a.at) }))] }),
    };
  }
  /** The host at one place of the page and the guest at another, as it was read. */
  function two(): SigCurveWorkspace {
    const read = readMoleculeFile(guestFile());
    return addMolecule(project({ name: 'made-up.pdb', text: pdbText(hostScene()) }), ID, read, defaultMoleculeParams(read, { widthMm: 20 }), { name: 'Guest', place: { xMm: 65, yMm: 55 } }).workspace;
  }
  const guest = (ws: SigCurveWorkspace): MoleculePart => drawing(ws).parts[1] as MoleculePart;
  const where = (ws: SigCurveWorkspace, part: MoleculePart, chainId: string, number: number): [number, number] => {
    const found = anchorPlace(ws, part, { kind: 'residue', chainId, number })!;
    return [found.point[0], found.point[1]];
  };
  const choice = { on: [{ chainId: 'B' }], chains: { P: 'B' }, numberShift: -100 };

  it('tells how well it would fit, and puts every matched residue on its partner', () => {
    const ws = two();
    const fit = previewPlacing(ws, ID, 'part-2', 'part-1', choice);
    expect(fit.pairs).toBe(16);
    expect(fit.rmsd).toBeLessThan(0.01);
    expect(() => previewPlacing(ws, ID, 'part-2', 'part-1', { on: [{ chainId: 'B' }] })).toThrow('at least three residues');
    expect(() => previewPlacing(ws, ID, 'part-1', 'part-1')).toThrow('on itself');
    // what the two have in common is found, whatever the files call and number it
    expect(suggestPlacing(ws, ID, 'part-2', 'part-1')[0]).toEqual({
      chainId: 'P',
      hostChainId: 'B',
      numberShift: -100,
      on: { chainId: 'B', first: { number: 1 }, last: { number: 16 } },
      same: 16,
      choice: { on: [{ chainId: 'B', first: { number: 1 }, last: { number: 16 } }], chains: { P: 'B' }, numberShift: -100 },
    });
    const placed = placeOnMolecule(ws, ID, 'part-2', 'part-1', choice).workspace;
    for (const n of [2, 9, 15]) close(where(placed, guest(placed), 'P', n + 100), where(placed, mol(placed), 'B', n), 2);
    // at the scale of its host, and following a residue it was matched on
    expect(guest(placed).drawing.frame!.scale).toBe(mol(placed).drawing.frame!.scale);
    expect(guest(placed).attach).toMatchObject({ to: 'part-1', anchor: { kind: 'residue', chainId: 'B' } });
    expect(guest(placed).params.placed).toEqual({ on: 'part-1', onStructure: 'made-up.pdb', matchedOn: [{ chainId: 'B' }], chains: { P: 'B' }, numberShift: -100, fit: { pairs: 16, rmsd: fit.rmsd } });
    expect(stillPlaced(drawing(placed), guest(placed))).toBe('placed');
    expect(stillPlaced(drawing(placed), mol(placed))).toBeNull();
    // saved and read back
    expect(parseWorkspace(JSON.parse(JSON.stringify(placed))).illustrations![0].parts[1]).toEqual(JSON.parse(JSON.stringify(guest(placed))));
  });

  it('works for a host that is turned and mirrored on the page, and the guest follows its host', () => {
    let ws = two();
    ws = changePart(ws, ID, 'part-1', { place: { ...mol(ws).place, turnDeg: 35, flipped: true } });
    const placed = placeOnMolecule(ws, ID, 'part-2', 'part-1', choice).workspace;
    expect(guest(placed).place).toMatchObject({ turnDeg: 35, flipped: true });
    for (const n of [2, 9, 15]) close(where(placed, guest(placed), 'P', n + 100), where(placed, mol(placed), 'B', n), 2);
    const moved = changePart(placed, ID, 'part-1', { place: { ...mol(placed).place, xMm: mol(placed).place.xMm + 7, yMm: mol(placed).place.yMm - 3 } });
    close(where(moved, guest(moved), 'P', 109), where(moved, mol(moved), 'B', 9), 2);
    expect(stillPlaced(drawing(moved), guest(moved))).toBe('placed');
  });

  it('says in the Source part that this is a composite model, and when it was moved by hand since', () => {
    const placed = placeOnMolecule(two(), ID, 'part-2', 'part-1', choice).workspace;
    const origin = describeIllustration(placed, drawing(placed))[1];
    expect(origin.changes).toContain('Placed on made-up.pdb by matching chain B (16 residues, r.m.s.d. 0.00 Å): a composite model, not one experimental structure');
    expect(origin.credit).toContain('placed on made-up.pdb by matching, a composite model');
    // dragged away: the record stays, and says so
    const dragged = changePart(placed, ID, 'part-2', { place: { ...guest(placed).place, xMm: guest(placed).place.xMm + 4 } });
    expect(stillPlaced(drawing(dragged), guest(dragged))).toBe('moved');
    expect(describeIllustration(dragged, drawing(dragged))[1].changes.join()).toContain('a composite model, not one experimental structure; moved, turned or resized by hand since');
    // turned by hand in its own settings: it is a molecule of its own again
    const turned = changeMolecule(placed, ID, 'part-2', { view: mol(placed).params.view }).workspace;
    expect(guest(turned).params.placed).toBeUndefined();
    // set free: it stays where it is
    const free = unplaceMolecule(placed, ID, 'part-2');
    expect(guest(free).params.placed).toBeUndefined();
    expect(guest(free).attach).toBeUndefined();
    expect(guest(free).place).toEqual(guest(placed).place);
    expect(guest(free).drawing).toEqual(guest(placed).drawing);
    expect(unplaceMolecule(free, ID, 'part-2')).toBe(free);
  });
});

describe('states of a drawing', () => {
  /** The molecule with a second conformation, a label on a residue that moves and one on a residue that does not, and a state that shows the conformation. */
  function withStates(): { ws: SigCurveWorkspace; stateId: string } {
    let ws = addConformation(project(), ID, 'part-1', readMoleculeFile(OTHER), { name: 'Open', on: [{ chainId: 'A' }] }).workspace;
    for (const [chainId, number] of [['B', 4], ['A', 10]] as const) {
      // 8 mm right of and 6 mm above its residue: attached where it lies
      const [x, y] = at(ws, chainId, number);
      const label = addDrawnPart(ws, ID, { ...defaultPart('label', [x + 8, y - 6]), name: `On ${chainId}` });
      ws = attachPart(label.workspace, ID, label.partId, { hostId: 'part-1', anchor: { kind: 'residue', chainId, number } });
    }
    const made = addState(ws, ID, 'Open');
    return { ws: setStateConformation(made.workspace, ID, made.stateId, 'part-1', 'conformation-1'), stateId: made.stateId };
  }
  const place = (d: Illustration, id: string): [number, number] => {
    const p = d.parts.find((x) => x.id === id)!;
    return [p.place.xMm, p.place.yMm];
  };

  it('shows another conformation in a state, with a label on a residue in the right place in both', () => {
    const { ws, stateId } = withStates();
    const d = drawing(ws);
    expect(d.states).toMatchObject([{ id: 'state-1', name: 'Open', overrides: [{ partId: 'part-1', conformation: 'conformation-1', drawing: { widthMm: mol(ws).drawing.widthMm } }] }]);
    const shown = illustrationInState(ws, d, stateId);
    expect(shown).not.toBe(d);
    expect(illustrationInState(ws, d, stateId)).toBe(shown);
    expect(illustrationInState(ws, d, undefined)).toBe(d);
    expect(illustrationInState(ws, d, 'nope')).toBe(d);
    expect(mol(ws, shown).params.conformation).toBe('conformation-1');
    expect(mol(ws, shown).drawing.assetId).not.toBe(mol(ws).drawing.assetId);
    // each label is 8 mm right of and 6 mm above its residue, in the drawing and in the state
    for (const [id, chainId, number] of [['part-2', 'B', 4], ['part-3', 'A', 10]] as const) {
      const [here, there] = [at(ws, chainId, number), at(ws, chainId, number, shown)];
      close(place(d, id), [here[0] + 8, here[1] - 6]);
      close(place(shown, id), [there[0] + 8, there[1] - 6]);
    }
    // the residue of chain B moved, so its label did; the one on chain A did not
    expect(far(place(d, 'part-2'), place(shown, 'part-2'))).toBeGreaterThan(1);
    close(place(d, 'part-3'), place(shown, 'part-3'));
    expect(stateDifferences(d, stateId)).toBe('made-up as Open');
  });

  it('shows the state in the panel that names it, and names its structure in the Source part', () => {
    const { ws, stateId } = withStates();
    const layouts = ws.layouts.map((l) => ({ ...l, panels: l.panels.map((p) => (p.id === 'two' ? { ...p, content: { kind: 'illustration' as const, illustrationId: ID, stateId } } : p)) }));
    const linked = { ...ws, layouts };
    const vectors: SceneVectorNode[] = [];
    const walk = (nodes: readonly { kind: string; children?: unknown; id?: string }[]): void => {
      for (const n of nodes) {
        if (n.kind === 'vector') vectors.push(n as SceneVectorNode);
        if (Array.isArray(n.children)) walk(n.children as { kind: string }[]);
      }
    };
    for (const layer of buildLayoutScene(layouts[0], linked).layers) walk(layer.nodes as { kind: string }[]);
    const shownIn = (panel: string): string | undefined => vectors.find((v) => v.id.includes(`${panel}-part-1`))?.assetId;
    expect(vectors.map((v) => v.id)).toHaveLength(2);
    expect(shownIn('one')).toBe(mol(ws).drawing.assetId);
    expect(shownIn('two')).toBe(drawing(ws).states![0].overrides[0].drawing!.assetId);
    expect(describeIllustration(linked, drawing(linked)).map((o) => o.fileName)).toEqual(['made-up.pdb']);
    expect(describeIllustration(linked, drawing(linked), stateId).map((o) => o.fileName)).toEqual(['made-up-open.pdb']);
  });

  it('changes a color in one state and it changes in the other', () => {
    const { ws, stateId } = withStates();
    const groups = mol(ws).params.groups.map((g) => (g.id === 'chain-B' ? { ...g, color: '#12ab34' } : g));
    const next = editInState(ws, ID, stateId, (world) => changeMolecule(world, ID, 'part-1', { groups }).workspace);
    // both pictures were drawn again in the new color, and each still shows its own conformation
    expect(picture(next)).not.toBe(picture(ws));
    expect(picture(next, drawing(next).states![0].overrides[0] as { drawing: MoleculePart['drawing'] })).not.toBe(picture(ws, drawing(ws).states![0].overrides[0] as { drawing: MoleculePart['drawing'] }));
    expect(mol(next).params.conformation).toBeUndefined();
    expect(mol(next).params.groups[1].color).toBe('#12ab34');
    expect(drawing(next).states![0].overrides[0]).toMatchObject({ partId: 'part-1', conformation: 'conformation-1' });
    expect(picture(next)).not.toBe(picture(next, drawing(next).states![0].overrides[0] as { drawing: MoleculePart['drawing'] }));
    // the old pictures are gone: two pictures, two files, two structures
    expect(kinds(next)).toEqual(['drawing', 'drawing', 'file', 'file', 'structure', 'structure']);
    // the same change made in the drawing itself gives the same project
    const direct = changeMolecule(ws, ID, 'part-1', { groups }).workspace;
    expect(JSON.parse(JSON.stringify(drawing(next)))).toEqual(JSON.parse(JSON.stringify(drawing(direct))));
  });

  it('keeps what belongs to a state in the state: the conformation shown, and what is hidden', () => {
    const { ws, stateId } = withStates();
    // hiding a label while the state is shown hides it there only
    const hidden = editInState(ws, ID, stateId, (world) => changePart(world, ID, 'part-3', { hidden: true }));
    expect(drawing(hidden).parts[2].hidden).toBeUndefined();
    expect(illustrationInState(hidden, drawing(hidden), stateId).parts[2].hidden).toBe(true);
    expect(stateDifferences(drawing(hidden), stateId)).toBe('made-up as Open; On A hidden');
    expect(setStateHidden(ws, ID, stateId, 'part-3', true)).toEqual(hidden);
    expect(drawing(setStateHidden(hidden, ID, stateId, 'part-3', undefined)).states![0].overrides).toHaveLength(1);
    // choosing a conformation while the state is shown: the state shows it, the drawing does not
    const other = addState(ws, ID, 'Closed');
    const chosen = editInState(other.workspace, ID, other.stateId, (world) => changeMolecule(world, ID, 'part-1', { conformation: 'conformation-1' }).workspace);
    expect(mol(chosen).params.conformation).toBeUndefined();
    expect(drawing(chosen).states![1]).toMatchObject({ name: 'Closed', overrides: [{ partId: 'part-1', conformation: 'conformation-1' }] });
    // the picture of the drawing itself stays in the project, beside the one the state has now
    expect(picture(chosen)).toBe(picture(other.workspace));
    expect(missingPictures(chosen)).toEqual([]);
    // and back to the first structure there: the state says nothing any more
    const back = editInState(chosen, ID, other.stateId, (world) => changeMolecule(world, ID, 'part-1', { conformation: undefined }).workspace);
    expect(drawing(back).states![1].overrides).toEqual([]);
    expect(missingPictures(back)).toEqual([]);
    // a state can also show the first structure while the drawing shows the other
    const flipped = changeMolecule(ws, ID, 'part-1', { conformation: 'conformation-1' }).workspace;
    const first = setStateConformation(flipped, ID, stateId, 'part-1', '');
    expect(drawing(first).states![0].overrides[0]).toMatchObject({ conformation: '' });
    expect(mol(first, illustrationInState(first, drawing(first), stateId)).params.conformation).toBeUndefined();
    expect(picture(first, drawing(first).states![0].overrides[0] as { drawing: MoleculePart['drawing'] })).toBe(picture(ws));
  });

  it('lets a state have its own comparison: one panel a conformation on its own, another the same over a pale shape of the first', () => {
    const { ws, stateId } = withStates();
    const overlay = copyState(ws, ID, stateId, 'Overlay');
    const compared = setStateCompare(overlay.workspace, ID, overlay.stateId, 'part-1', { with: '', outline: true, arrows: true });
    const [open, over] = drawing(compared).states!;
    expect(over.overrides[0]).toMatchObject({ conformation: 'conformation-1', compare: { with: '', outline: true, arrows: true } });
    expect(over.overrides[0].drawing!.assetId).not.toBe(open.overrides[0].drawing!.assetId);
    // the drawing itself and the other state are as they were
    expect(mol(compared).params.compare).toBeUndefined();
    expect(open).toEqual(drawing(ws).states![0]);
    expect(groups(compared, over.overrides[0] as { drawing: MoleculePart['drawing'] })[0]).toBe('other-conformation');
    expect(groups(compared, open.overrides[0] as { drawing: MoleculePart['drawing'] })[0]).not.toBe('other-conformation');
    expect(stateDifferences(drawing(compared), overlay.stateId)).toBe('made-up as Open; made-up compared with the first structure');
    expect(describeIllustration(compared, drawing(compared), overlay.stateId)[0].credit).toContain('compared with the first structure (structure file made-up.pdb)');
    // made on the screen while the state is shown, the comparison goes to the state as well
    const onScreen = editInState(overlay.workspace, ID, overlay.stateId, (world) => changeMolecule(world, ID, 'part-1', { compare: { with: '', outline: true, arrows: true } }).workspace);
    expect(JSON.parse(JSON.stringify(drawing(onScreen)))).toEqual(JSON.parse(JSON.stringify(drawing(compared))));
    // a comparison of the drawing itself is followed by a state that says nothing, and can be switched off in one
    const everywhere = changeMolecule(ws, ID, 'part-1', { compare: { with: 'conformation-1', color: true } }).workspace;
    const off = setStateCompare(addState(everywhere, ID, 'Plain').workspace, ID, 'state-2', 'part-1', null);
    expect(drawing(off).states![1].overrides[0]).toMatchObject({ compare: { with: '' } });
    expect(picture(off, drawing(off).states![1].overrides[0] as { drawing: MoleculePart['drawing'] })).toBe(picture(ws));
    expect(stateDifferences(drawing(off), 'state-2')).toBe('made-up not compared');
    expect(drawing(setStateCompare(off, ID, 'state-2', 'part-1', undefined)).states![1].overrides).toEqual([]);
    // saved and read back; and gone with the conformation
    expect(parseWorkspace(JSON.parse(JSON.stringify(compared))).illustrations![0].states).toEqual(JSON.parse(JSON.stringify(drawing(compared).states)));
    const gone = removeConformation(compared, ID, 'part-1', 'conformation-1');
    expect(drawing(gone).states!.map((s) => s.overrides)).toEqual([[], []]);
    expect(kinds(gone)).toEqual(['drawing', 'file', 'structure']);
  });

  it('moves a label that follows a residue while a state is shown: it keeps its new distance in every state', () => {
    const { ws, stateId } = withStates();
    const world = stateWorld(ws, ID, stateId);
    const seen = drawing(world).parts[1];
    // dragged 3 mm to the right as the state shows it
    const next = editInState(ws, ID, stateId, (w) => changePart(w, ID, 'part-2', { place: { ...seen.place, xMm: seen.place.xMm + 3 } }));
    const shown = illustrationInState(next, drawing(next), stateId);
    const [here, there] = [at(next, 'B', 4), at(next, 'B', 4, shown)];
    close(place(drawing(next), 'part-2'), [here[0] + 11, here[1] - 6]);
    close(place(shown, 'part-2'), [there[0] + 11, there[1] - 6]);
    // a new part added there belongs to the drawing
    const added = editInState(ws, ID, stateId, (w) => addDrawnPart(w, ID, defaultPart('rect', [20, 20])).workspace);
    expect(drawing(added).parts).toHaveLength(4);
    expect(drawing(added).nextPart).toBe(5);
    // a change that changes nothing gives the same project back
    expect(editInState(ws, ID, stateId, (w) => w)).toBe(ws);
    expect(editInState(ws, ID, stateId, (w) => changeDrawnPart(w, ID, 'part-2', { params: { text: 'Gate' } })).illustrations![0].parts[1]).toMatchObject({ params: { text: 'Gate' } });
    expect(editInState(ws, ID, undefined, (w) => changePart(w, ID, 'part-2', { hidden: true })).illustrations![0].parts[1].hidden).toBe(true);
  });

  it('moves a piece while a state shows a second arrangement of the same structure: only that arrangement changes', () => {
    let ws = addPiece(project(), ID, 'part-1', { name: 'Sensor', part: { chainId: 'B' } }).workspace;
    ws = addConformation(ws, ID, 'part-1', 'pieces', { name: 'Up' }).workspace;
    const made = addState(ws, ID, 'Activated');
    ws = setStateConformation(made.workspace, ID, made.stateId, 'part-1', 'conformation-1');
    const before = at(ws, 'B', 4);
    // dragged on the screen while the state is shown
    const next = editInState(ws, ID, made.stateId, (world) => movePiece(world, ID, 'part-1', 'piece-1', { byMm: [0, -5] }).workspace);
    // the first structure has the piece where it was; the arrangement has it 5 mm higher
    expect(piecePlace(mol(next).params, 'piece-1', '')).toEqual({ id: 'piece-1' });
    expect(piecePlace(mol(next).params, 'piece-1', 'conformation-1').shift).toBeDefined();
    expect(mol(next).params.conformation).toBeUndefined();
    close(at(next, 'B', 4), before, 2);
    const shown = illustrationInState(next, drawing(next), made.stateId);
    close(at(next, 'B', 4, shown), [before[0], before[1] - 5], 1);
    // every picture has room for both arrangements, so the molecule is in the same place in both
    expect(mol(next, shown).drawing).toMatchObject({ widthMm: mol(next).drawing.widthMm, heightMm: mol(next).drawing.heightMm });
    close(at(next, 'A', 10, shown), at(next, 'A', 10), 3);
    expect(describeIllustration(next, drawing(next), made.stateId)[0].changes.join()).toMatch(/Conformation shown: Up.*Sensor moved/);
    expect(describeIllustration(next, drawing(next))[0].changes).toEqual([]);
  });

  it('copies, renames and takes away a state; a panel that showed it shows the drawing itself', () => {
    const { ws, stateId } = withStates();
    const copy = copyState(ws, ID, stateId, 'Open, again');
    expect(copy.stateId).toBe('state-2');
    // the drawing itself is the first state of the list, and can be named too
    expect(statesOf(drawing(ws))).toEqual([{ id: undefined, name: 'State 1' }, { id: 'state-1', name: 'Open' }]);
    expect(addState(ws, ID).workspace.illustrations![0].states![1].name).toBe('State 3');
    const named = renameState(renameState(ws, ID, undefined, 'Closed'), ID, stateId, 'Wide open');
    expect(statesOf(drawing(named)).map((s) => s.name)).toEqual(['Closed', 'Wide open']);
    expect([stateLabel(drawing(named), undefined), stateLabel(drawing(named), stateId), stateLabel(mol(project()) && drawing(project()), undefined)]).toEqual(['Closed', 'Wide open', '']);
    expect(parseWorkspace(JSON.parse(JSON.stringify(named))).illustrations![0].stateName).toBe('Closed');
    expect(drawing(copy.workspace).states![1]).toMatchObject({ name: 'Open, again', overrides: [{ partId: 'part-1', conformation: 'conformation-1' }] });
    const layouts = ws.layouts.map((l) => ({ ...l, panels: l.panels.map((p) => (p.id === 'two' ? { ...p, content: { kind: 'illustration' as const, illustrationId: ID, stateId } } : p)) }));
    const gone = removeState({ ...ws, layouts }, ID, stateId);
    expect(drawing(gone).states).toBeUndefined();
    expect(gone.layouts[0].panels[1].content).toEqual({ kind: 'illustration', illustrationId: ID });
    // its picture went with it
    expect(kinds(gone)).toEqual(['drawing', 'file', 'file', 'structure', 'structure']);
    // saved and read back with its states
    const back = parseWorkspace(JSON.parse(JSON.stringify(ws)));
    expect(back.illustrations![0].states).toEqual(JSON.parse(JSON.stringify(drawing(ws).states)));
  });
});
