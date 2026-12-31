/** Illustrations: storing a structure, making and changing a molecule, and its picture on a figure page. */
import { createHash } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  addDrawnPart,
  addIllustration,
  addMolecule,
  addMoleculeView,
  buildLayoutScene,
  canonicalText,
  changeIllustration,
  changeMolecule,
  changePart,
  copyIllustration,
  createDefaultLayoutSpec,
  createEmptyWorkspace,
  defaultMoleculeParams,
  defaultPart,
  describePart,
  drawMolecule,
  illustrationCredit,
  isPdbId,
  keepPictureOnly,
  linkOriginalFile,
  moleculeStructure,
  otherViewParams,
  packStructure,
  parseWorkspace,
  privateStructureNote,
  projectSchemaVersion,
  readMoleculeFile,
  readStructure,
  removeIllustration,
  removeOriginalFile,
  removePart,
  safeParseWorkspace,
  sha256Hex,
  unpackStructure,
  updateMolecule,
  withoutUnshownIllustrations,
  type MoleculePart,
  type SceneVectorNode,
  type SigCurveWorkspace,
  type StructureModel,
} from '../src/index.js';
import { drawStructure } from '../src/structure/draw.js';
import { barrel, cifText, complex, duplex, helixBundle, largeComplex, modelOf, pdbText, ringLigand, smallScene } from './support/made-up-structures.js';

/** The drawing method, counted, and made to fail where nothing may be drawn. */
const method = vi.hoisted(() => ({ forbidden: false }));
vi.mock('../src/structure/draw.js', async (original) => {
  const real = await original<typeof import('../src/structure/draw.js')>();
  const watched: typeof real.drawStructure = (...given) => {
    if (method.forbidden) throw new Error('drawn where nothing may be drawn');
    return real.drawStructure(...given);
  };
  return { ...real, drawStructure: vi.fn(watched) };
});
const draws = vi.mocked(drawStructure);
beforeEach(() => {
  method.forbidden = false;
  draws.mockClear();
});

const TEXT = pdbText(smallScene());
const FILE = { name: 'made-up.pdb', text: TEXT };

/** A project with one figure, one illustration and one molecule in it. */
function project(file = FILE): { ws: SigCurveWorkspace; id: string } {
  const layout = createDefaultLayoutSpec({ id: 'L', name: 'Figure 1', journalPreset: 'nature-2col', widthMm: 174, heightMm: 80 });
  layout.panels = [{ id: 'mol', plotId: '', xMm: 10, yMm: 10, widthMm: 60, heightMm: 60, content: { kind: 'illustration', illustrationId: 'ill' } }];
  const empty = addIllustration({ ...createEmptyWorkspace({ id: 'ws', name: 'Paper' }), layouts: [layout] }, { id: 'ill', name: 'Scheme', widthMm: 60, heightMm: 50 });
  const read = readMoleculeFile(file);
  const { workspace, partId } = addMolecule(empty, 'ill', read, defaultMoleculeParams(read, { widthMm: 40 }));
  return { ws: workspace, id: partId };
}
const partOf = (ws: SigCurveWorkspace, i = 0): MoleculePart => ws.illustrations![0].parts[i];
const pictureOf = (ws: SigCurveWorkspace, i = 0): string => ws.assets!.find((a) => a.id === partOf(ws, i).drawing.assetId)!.data;
const kinds = (ws: SigCurveWorkspace): string[] => (ws.assets ?? []).map((a) => a.id.split('-')[0]).sort();
function vectors(ws: SigCurveWorkspace): SceneVectorNode[] {
  const out: SceneVectorNode[] = [];
  const walk = (nodes: readonly { kind: string; children?: unknown }[]): void => {
    for (const n of nodes) {
      if (n.kind === 'vector') out.push(n as SceneVectorNode);
      if (n.kind === 'group') walk(n.children as never);
    }
  };
  for (const l of buildLayoutScene(ws.layouts[0], ws).layers) walk(l.nodes);
  return out;
}
const textOf = (ws: SigCurveWorkspace): string => JSON.stringify(buildLayoutScene(ws.layouts[0], ws));

describe('hashes', () => {
  it('are SHA-256 for every length around a block', () => {
    for (const n of [0, 1, 3, 55, 56, 57, 63, 64, 65, 119, 120, 128, 1000, 70_001]) {
      const bytes = Uint8Array.from({ length: n }, (_, i) => (i * 131 + n) & 255);
      expect(sha256Hex(bytes)).toBe(createHash('sha256').update(bytes).digest('hex'));
    }
  });
  it('do not depend on the order of fields, on absent fields or on the sign of zero', () => {
    expect(canonicalText({ b: 1, a: [{ d: -0, c: undefined }] })).toBe(canonicalText({ a: [{ d: 0 }], b: 1 }));
  });
});

describe('a stored structure', () => {
  const models: [string, StructureModel][] = [
    ['two chains with ions', modelOf(complex())],
    ['a chain with a gap', modelOf(smallScene())],
    ['a barrel', modelOf(barrel())],
    ['mmCIF', readStructure(cifText(complex()))],
    ['the large complex', modelOf(largeComplex())],
  ];
  it.each(models)('is read back to the last digit: %s', (_name, model) => {
    const bytes = packStructure(model);
    const back = unpackStructure(bytes);
    // a zero has no sign in the stored form
    const { atoms } = model;
    const plain = (v: Float64Array): Float64Array => v.map((n) => n + 0);
    expect(back.model).toEqual({ ...model, atoms: { ...atoms, x: plain(atoms.x), y: plain(atoms.y), z: plain(atoms.z) } });
    expect(back.reader).toEqual({ name: 'panelwise-structure-reader', version: 1 });
    expect(packStructure(back.model)).toEqual(bytes);
  });
  it('keeps numbers of any precision, sequences and assemblies', () => {
    const model = structuredClone(modelOf(complex()));
    model.atoms.x[3] = Math.PI;
    model.atoms.y[4] = 1.2345678;
    model.atoms.bFactor[5] = 87.123;
    model.atoms.occupancy[6] = 0.33;
    model.residues[0].sequenceIndex = 12;
    model.sequences.push({ chainId: 'A', labelId: 'A', names: ['ALA'], missing: [{ name: 'GLY', number: null, insertion: '', sequenceIndex: 3 }], matched: false });
    model.assemblies.push({ id: '1', details: 'two copies', parts: [{ by: 'author', chains: ['A'], moves: [{ turn: [[0, -1, 0], [1, 0, 0], [0, 0, 1]], shift: [0.1, 1 / 3, 0] }] }] });
    expect(unpackStructure(packStructure(model)).model).toEqual(model);
  });
  it('says what is wrong with damaged or newer data', () => {
    const good = JSON.parse(new TextDecoder().decode(packStructure(modelOf(complex()))));
    const read = (v: unknown) => () => unpackStructure(new TextEncoder().encode(typeof v === 'string' ? v : JSON.stringify(v)));
    expect(read('not json')).toThrow('damaged');
    expect(read({})).toThrow('damaged');
    expect(read({ ...good, version: 2 })).toThrow('newer version of Panelwise');
    for (const spoil of [
      (d: typeof good) => d.atoms.x.steps.pop(),
      (d: typeof good) => (d.atoms.count = 5),
      (d: typeof good) => (d.atoms.y.steps[3] = null),
      (d: typeof good) => (d.residues.atomSet = { same: 99 }),
      (d: typeof good) => (d.residues.fold = 'X'),
      (d: typeof good) => (d.model.chains[0].residueEnd = 9999),
      (d: typeof good) => delete d.model.chains,
      (d: typeof good) => (d.model.helices[0].last = 9999),
    ]) {
      const bad = structuredClone(good);
      spoil(bad);
      expect(read(bad)).toThrow('The structure data in this project is damaged and cannot be read');
    }
  });
});

describe('a molecule in an illustration', () => {
  it('is made from file text and settings, with a picture, the structure and the file', () => {
    const { ws, id } = project();
    expect(draws).toHaveBeenCalledTimes(1);
    expect(id).toBe('part-1');
    expect(kinds(ws)).toEqual(['drawing', 'file', 'structure']);
    const part = partOf(ws);
    expect(part.place).toEqual({ xMm: 30, yMm: 25 });
    expect(part.name).toBe('made-up');
    expect(part.drawing).toMatchObject({ method: 'structure-grid', version: 1, widthMm: 40 });
    expect(part.source).toMatchObject({ fileName: 'made-up.pdb', format: 'pdb', read: { chains: 2 } });
    for (const a of ws.assets!) expect(a.contentHash).toBe(createHash('sha256').update(Buffer.from(a.data, 'base64')).digest('hex'));
    expect(Buffer.from(ws.assets!.find((a) => a.id === part.source.fileAssetId)!.data, 'base64').toString()).toBe(TEXT);
  });

  it('is drawn again only when something the picture depends on changes', () => {
    const { ws, id } = project();
    const { params } = partOf(ws);
    draws.mockClear();
    const same = changeMolecule(ws, 'ill', id, { ...params, view: structuredClone(params.view) });
    const named = changeMolecule(ws, 'ill', id, { sites: [{ id: 's1', name: 'Site', residues: [{ chainId: 'A', number: 3 }] }], groups: params.groups.map((g) => ({ ...g, name: 'Body' })) });
    expect([same.redrawn, named.redrawn]).toEqual([false, false]);
    expect(partOf(named.workspace).params.sites).toHaveLength(1);
    expect(changePart(ws, 'ill', id, { name: 'New name', place: { xMm: 1, yMm: 2, turnDeg: 30 } }).assets).toBe(ws.assets);
    expect(draws).not.toHaveBeenCalled();

    const changed = changeMolecule(ws, 'ill', id, { groups: params.groups.map((g) => ({ ...g, color: '#336699' })) });
    expect(changed.redrawn).toBe(true);
    expect(draws).toHaveBeenCalledTimes(1);
    expect(pictureOf(changed.workspace)).not.toBe(pictureOf(ws));
    // the old picture is gone, the structure and the file are still there once, and nothing given was changed
    expect(kinds(changed.workspace)).toEqual(['drawing', 'file', 'structure']);
    expect(partOf(ws).params).toBe(params);
    const back = changeMolecule(changed.workspace, 'ill', id, { groups: params.groups });
    expect(pictureOf(back.workspace)).toBe(pictureOf(ws));
  });

  it('takes a picture that was already drawn, but only of the same settings', () => {
    const { ws, id } = project();
    const part = partOf(ws);
    const params = { ...part.params, size: { mmPerAngstrom: 0.5 } };
    const drawn = drawMolecule(moleculeStructure(ws, part), params);
    draws.mockClear();
    expect(partOf(changeMolecule(ws, 'ill', id, { size: params.size }, drawn).workspace).drawing.widthMm).toBe(drawn.facts.widthMm);
    expect(draws).not.toHaveBeenCalled();
    expect(() => changeMolecule(ws, 'ill', id, { size: { widthMm: 33 } }, drawn)).toThrow('other settings');
  });

  it('draws pieces that were moved or have their own look, and refuses what it cannot draw yet', () => {
    const { ws, id } = project();
    const piece = { id: 'p1', name: 'Domain I', part: { chainId: 'A', first: { number: 1 }, last: { number: 20 } } };
    const plain = changeMolecule(ws, 'ill', id, { pieces: [{ ...piece, shift: [0, 0, 25] as [number, number, number], detail: 16, color: '#884422' }] });
    expect(plain.redrawn).toBe(true);
    const options = draws.mock.calls.at(-1)![2];
    expect(options.groups[0]).toMatchObject({ id: 'p1', color: '#884422', detail: 16, foldLayer: 'auto' });
    expect(options.cords!.length).toBeGreaterThan(0);
    expect(describePart(plain.workspace, partOf(plain.workspace)).changes.join()).toContain('Domain I moved 25.0 Å');
    // a hidden piece takes its residues and draws nothing; a piece added by hand is handed to the drawing
    const hidden = changeMolecule(ws, 'ill', id, { pieces: [{ ...piece, hidden: true }] });
    expect(draws.mock.calls.at(-1)![2].groups[0]).toMatchObject({ id: 'p1', hidden: true });
    expect(describePart(hidden.workspace, partOf(hidden.workspace)).changes).toContain('Not shown: Domain I');
    const tail = changeMolecule(ws, 'ill', id, { added: [{ id: 'x', name: 'Tail', type: 'tail', from: { chainId: 'A', number: 1 } }] });
    expect(draws.mock.calls.at(-1)![2].added).toEqual([{ id: 'x', name: 'Tail', type: 'tail', from: { chainId: 'A', number: 1 } }]);
    const origin = describePart(tail.workspace, partOf(tail.workspace));
    expect(origin.changes).toContain('Tail added by hand, not in the structure');
    expect(origin.credit).toContain('positions are schematic');
  });

  it('stores equal files, structures and pictures once', () => {
    const { ws, id } = project();
    const file = readMoleculeFile({ ...FILE, name: 'copy.pdb' });
    const twice = addMolecule(ws, 'ill', file, { ...defaultMoleculeParams(file, { widthMm: 40 }) });
    expect(twice.partId).toBe('part-2');
    expect(twice.workspace.assets).toBe(ws.assets);
    expect(partOf(twice.workspace, 1).source.fileName).toBe('copy.pdb');
    // a shared file stays until the last part that uses it is gone, and a number is never given again
    const one = removePart(twice.workspace, 'ill', id);
    expect(one.assets).toHaveLength(3);
    const none = removePart(one, 'ill', 'part-2');
    expect(none.assets).toHaveLength(0);
    expect(addMolecule(none, 'ill', file, defaultMoleculeParams(file)).partId).toBe('part-3');
  });

  it('works without its original file, which can be linked again if it is the same', () => {
    const { ws, id } = project();
    const without = removeOriginalFile(ws, partOf(ws).source.fileAssetId!);
    expect(kinds(without)).toEqual(['drawing', 'structure']);
    expect(partOf(without).source).toMatchObject({ fileName: 'made-up.pdb', fileHash: partOf(ws).source.fileHash });
    expect(describePart(without, partOf(without)).originalFile).toBe('removed');
    expect(changeMolecule(without, 'ill', id, { ions: false }).redrawn).toBe(true);
    expect(() => changeMolecule(without, 'ill', id, { model: 2 })).toThrow('made-up.pdb is not in the project');
    expect(() => linkOriginalFile(without, 'ill', id, { name: 'x.pdb', text: TEXT.replace('20.00', '21.00') })).toThrow('not the file');
    draws.mockClear();
    expect(partOf(linkOriginalFile(without, 'ill', id, FILE))).toEqual(partOf(ws));
    // lost structure data comes back from the file too
    const lost = { ...without, assets: without.assets!.filter((a) => !a.id.startsWith('structure')) };
    expect(() => changeMolecule(lost, 'ill', id, { ions: false })).toThrow('Link its file again');
    expect(kinds(linkOriginalFile(lost, 'ill', id, FILE))).toEqual(['drawing', 'file', 'structure']);
    expect(draws).not.toHaveBeenCalled();
  });

  it('reads another model of the file', () => {
    const atoms = pdbText({ atoms: helixBundle(8) }).replace(/END\n$/, '');
    const text = `MODEL        1\n${atoms}ENDMDL\nMODEL        2\n${atoms.replace(/ {2}1\.00 20\.00/g, '  1.00 30.00')}ENDMDL\nEND\n`;
    const { ws, id } = project({ name: 'two.pdb', text });
    const { workspace } = changeMolecule(ws, 'ill', id, { model: 2 });
    expect(moleculeStructure(workspace, partOf(workspace)).modelNumber).toBe(2);
    expect(kinds(workspace)).toEqual(['drawing', 'file', 'structure']);
  });

  it('notes a picture by an older method and draws it again only when asked', () => {
    const { ws, id } = project();
    const old = structuredClone(ws);
    partOf(old).drawing.version = 0;
    expect(describePart(old, partOf(old)).olderMethod).toBe(true);
    draws.mockClear();
    expect(changeMolecule(old, 'ill', id, {}).redrawn).toBe(false);
    expect(draws).not.toHaveBeenCalled();
    const updated = updateMolecule(old, 'ill', id);
    expect(describePart(updated, partOf(updated)).olderMethod).toBe(false);
    expect(pictureOf(updated)).toBe(pictureOf(ws));
  });

  it('draws the pictures of its states again too', () => {
    const { ws, id } = project();
    const part = partOf(ws);
    const view = { turn: [[1, 0, 0], [0, 0, 1], [0, -1, 0]] as MoleculePart['params']['view']['turn'], shift: part.params.view.shift };
    const stale = structuredClone(ws);
    stale.illustrations![0].states = [{ id: 's', name: 'Open', overrides: [{ partId: id, view, drawing: part.drawing }] }];
    const { workspace } = changeMolecule(stale, 'ill', id, { ions: false });
    const [own, other] = [partOf(workspace).drawing, workspace.illustrations![0].states![0].overrides[0].drawing!];
    expect(own.assetId).not.toBe(other.assetId);
    expect(kinds(workspace)).toEqual(['drawing', 'drawing', 'file', 'structure']);
    expect(removePart(workspace, 'ill', id).assets).toHaveLength(0);
  });
});

describe('ligands and nucleic acids of a molecule', () => {
  const bound = { name: 'bound.pdb', text: pdbText({ atoms: [...helixBundle(12).map((a) => ({ ...a, at: [a.at[0] + 26, a.at[1], a.at[2] + 10] as [number, number, number] })), ...duplex(10), ...ringLigand([13, 0, 12])] }) };

  const seen = (ws: SigCurveWorkspace): string => Buffer.from(pictureOf(ws), 'base64').toString();

  it('begins with a ladder where the file has a nucleic acid, and with nothing new where it has none', () => {
    const read = readMoleculeFile(bound);
    expect(defaultMoleculeParams(read)).toMatchObject({ nucleic: 'ladder', ions: true });
    expect('ligands' in defaultMoleculeParams(read)).toBe(false);
    const plain = defaultMoleculeParams(readMoleculeFile(FILE));
    expect('nucleic' in plain || 'ligands' in plain).toBe(false);
  });

  it('draws the ligands when they are switched on, keeps that in the project, and goes back', () => {
    const { ws, id } = project(bound);
    const before = partOf(ws).drawing.inputsHash;
    expect(seen(ws)).not.toContain('#d9a514');
    expect(partOf(ws).drawing.notes).toContain('1 ligand is not drawn (LIG)');
    const { workspace: shown, redrawn } = changeMolecule(ws, 'ill', id, { ligands: { show: 'sticks' } });
    expect(redrawn).toBe(true);
    expect(seen(shown)).toContain('#d9a514');
    expect((partOf(shown).drawing.notes ?? []).some((n) => /not drawn/.test(n))).toBe(false);
    const again = parseWorkspace(JSON.parse(JSON.stringify(shown)));
    expect(partOf(again).params.ligands).toEqual({ show: 'sticks' });
    const other = changeMolecule(shown, 'ill', id, { ligands: { show: 'shape', color: '#b0409a', names: ['LIG'] } }).workspace;
    expect(seen(other)).toContain('#b0409a');
    expect(partOf(changeMolecule(other, 'ill', id, { ligands: undefined }).workspace).drawing.inputsHash).toBe(before);
    // a look that is not known is refused when a project is read
    const wrong = JSON.parse(JSON.stringify(shown));
    wrong.illustrations[0].parts[0].params.ligands.show = 'balls';
    expect(safeParseWorkspace(wrong).success).toBe(false);
  });

  it('draws a nucleic acid as a body only when the ladder is switched off', () => {
    const { ws, id } = project(bound);
    const ladder = seen(ws);
    const { workspace: plain, redrawn } = changeMolecule(ws, 'ill', id, { nucleic: undefined });
    expect(redrawn).toBe(true);
    expect(seen(plain).length).toBeLessThan(ladder.length);
    expect(partOf(changeMolecule(plain, 'ill', id, { nucleic: 'ladder' }).workspace).drawing.inputsHash).toBe(partOf(ws).drawing.inputsHash);
  });
});

describe('a molecule from another side', () => {
  it('puts a second picture to the right at the same scale, with a turn mark between the two', () => {
    const { ws, id } = project();
    const first = partOf(ws);
    const { workspace, partId, markIds } = addMoleculeView(ws, 'ill', id, 'above');
    const parts = workspace.illustrations![0].parts;
    const second = parts.find((p) => p.id === partId) as MoleculePart;
    expect(parts[0]).toEqual(first);
    expect(second).toMatchObject({ type: 'molecule', name: 'made-up (from above)', source: first.source });
    expect(second.params.structureAssetId).toBe(first.params.structureAssetId);
    expect(second.params.size).toEqual({ mmPerAngstrom: first.drawing.frame!.scale });
    expect(second.drawing.frame!.scale).toBe(first.drawing.frame!.scale);
    expect(second.drawing.assetId).not.toBe(first.drawing.assetId);
    // what was up now points at the viewer; left and right are as they were
    const rounded = (row: readonly number[]): number[] => row.map((v) => Math.round(v * 1e6) / 1e6 + 0);
    expect(rounded(second.params.view.turn[2])).toEqual(rounded(first.params.view.turn[1]));
    expect(rounded(second.params.view.turn[0])).toEqual(rounded(first.params.view.turn[0]));
    // 10 mm between the two boxes, on one line
    expect(second.place.xMm - second.drawing.widthMm / 2 - (first.place.xMm + first.drawing.widthMm / 2)).toBeCloseTo(10, 2);
    expect(second.place.yMm).toBe(first.place.yMm);
    const marks = markIds.map((m) => parts.find((p) => p.id === m)!);
    expect(marks.map((m) => m.type)).toEqual(['arrow', 'label']);
    expect(marks[1]).toMatchObject({ params: { text: '90°' } });
    expect(marks[0].place.xMm).toBeCloseTo(first.place.xMm + first.drawing.widthMm / 2 + 5, 2);
    expect(safeParseWorkspace(JSON.parse(JSON.stringify(workspace))).success).toBe(true);
  });

  it('from behind is the mirror picture, four quarter turns come back to the start, and a cut window stays with the first view', () => {
    const { ws, id } = project();
    const first = partOf(ws);
    const back = addMoleculeView(ws, 'ill', id, 'behind', { mark: false });
    const second = back.workspace.illustrations![0].parts.find((p) => p.id === back.partId) as MoleculePart;
    expect(back.markIds).toEqual([]);
    expect(back.workspace.illustrations![0].parts.length).toBe(2);
    expect(second.drawing.widthMm).toBeCloseTo(first.drawing.widthMm, 1);
    expect(second.drawing.heightMm).toBeCloseTo(first.drawing.heightMm, 1);
    let turned = { params: first.params, drawing: first.drawing };
    for (let i = 0; i < 4; i++) turned = { params: otherViewParams(turned, 'left'), drawing: first.drawing };
    turned.params.view.turn.flat().forEach((v, i) => expect(v).toBeCloseTo(first.params.view.turn.flat()[i], 9));
    const cut = changeMolecule(ws, 'ill', id, { cut: { depth: 0.5 } }).workspace;
    expect(partOf(cut).params.cut).toEqual({ depth: 0.5 });
    expect('cut' in otherViewParams(partOf(cut), 'right')).toBe(false);
    // only a molecule has other sides
    const label = addDrawnPart(ws, 'ill', defaultPart('label', [10, 10]));
    expect(() => addMoleculeView(label.workspace, 'ill', label.partId, 'above')).toThrow('Only a molecule can be shown from another side');
  });
});

describe('where it came from', () => {
  it('claims a license only for an ID of the Protein Data Bank', () => {
    const read = (text: string) => {
      const { ws } = project({ name: 'made-up.cif', text });
      return describePart(ws, partOf(ws));
    };
    const cif = cifText(complex());
    const entry = read(cif.replace('data_MADE', 'data_MADE\n_entry.id pdb_99999999'));
    expect(entry.license).toContain('CC0 1.0');
    expect(entry.credit).toBe('Drawn from PDB ID pdb_99999999 (chains A and B)');
    expect(illustrationCredit([entry, entry])).toBe('Drawn from PDB ID pdb_99999999 (chains A and B).');
    expect(read(cif).license).toBe('The ID MADE is not one of the Protein Data Bank, so the license is not known. Check it before publishing');
    const { ws } = project();
    expect(describePart(ws, partOf(ws))).toMatchObject({ entryId: '', license: 'The file gives no ID, so the license is not known. Check it before publishing', credit: 'Drawn from structure file made-up.pdb (chains A and B)' });
    expect(['', undefined, 'MODEL', '0ABC', 'AF-X1-F1'].some(isPdbId)).toBe(false);
  });
});

describe('a structure that others may not see', () => {
  it('is named in plain words unless the file gives an ID of the Protein Data Bank', () => {
    expect(privateStructureNote({ fileName: 'made-up.pdb' })).toBe('This project holds the atomic coordinates of made-up.pdb. Anyone who gets the project can read them.');
    expect(privateStructureNote({ fileName: 'made-up.pdb', entryId: 'MODEL' }, true)).toBe('This project will hold the atomic coordinates of made-up.pdb. Anyone who gets the project can read them.');
    expect(privateStructureNote({ fileName: 'made-up.cif', entryId: 'pdb_99999999' })).toBe('');
    const { ws } = project();
    expect(describePart(ws, partOf(ws))).toMatchObject({ structure: 'ok', originalFile: 'kept', privateNote: privateStructureNote(partOf(ws).source) });
  });

  it('can be taken out with its file, which leaves the picture and its record, and draws nothing', () => {
    const { ws, id } = project();
    method.forbidden = true;
    const only = keepPictureOnly(ws, 'ill', id);
    expect(kinds(only)).toEqual(['drawing']);
    expect(pictureOf(only)).toBe(pictureOf(ws));
    expect(partOf(only).drawing).toEqual(partOf(ws).drawing);
    expect(partOf(only).params).toEqual(partOf(ws).params);
    const { fileAssetId: _gone, ...record } = partOf(ws).source;
    expect(partOf(only).source).toEqual({ ...record, pictureOnly: true });
    expect(describePart(only, partOf(only))).toMatchObject({ structure: 'removed', originalFile: 'removed', picture: 'ok', privateNote: '' });
    // the figure page shows the same picture
    expect(textOf(only)).toBe(textOf(ws));
    // done once
    expect(keepPictureOnly(only, 'ill', id)).toBe(only);
    // a saved project keeps the mark
    const back = parseWorkspace(JSON.parse(JSON.stringify(only)));
    expect(back.illustrations![0].parts[0].source.pictureOnly).toBe(true);
    expect(projectSchemaVersion(only)).toBe('1.1.0');
    expect(() => changeMolecule(only, 'ill', id, { ions: false })).toThrow('Link its file again');
  });

  it('comes back from the same file only, without drawing', () => {
    const { ws, id } = project();
    const only = keepPictureOnly(ws, 'ill', id);
    method.forbidden = true;
    expect(() => linkOriginalFile(only, 'ill', id, { name: 'x.pdb', text: TEXT.replace('20.00', '21.00') })).toThrow('This is not the file the molecule was made from (made-up.pdb), or it was changed since');
    const linked = linkOriginalFile(only, 'ill', id, { name: 'renamed.pdb', text: TEXT });
    expect(kinds(linked)).toEqual(['drawing', 'file', 'structure']);
    expect(partOf(linked)).toEqual(partOf(ws));
    expect(partOf(linked).source.pictureOnly).toBeUndefined();
    // a file that a screen has read already is taken as it is
    expect(partOf(linkOriginalFile(only, 'ill', id, FILE, readMoleculeFile(FILE)))).toEqual(partOf(ws));
    method.forbidden = false;
    expect(changeMolecule(linked, 'ill', id, { ions: false }).redrawn).toBe(true);
  });

  it('goes for every molecule made from the file, and stays for one made from another file', () => {
    const { ws, id } = project();
    const other = readMoleculeFile({ name: 'other.pdb', text: pdbText({ atoms: helixBundle(8) }) });
    const twice = addMolecule(ws, 'ill', readMoleculeFile(FILE), { ...defaultMoleculeParams(readMoleculeFile(FILE), { widthMm: 30 }), ions: false });
    const three = addMolecule(twice.workspace, 'ill', other, defaultMoleculeParams(other, { widthMm: 30 }));
    const only = keepPictureOnly(three.workspace, 'ill', id);
    expect(kinds(only)).toEqual(['drawing', 'drawing', 'drawing', 'file', 'structure']);
    expect(only.illustrations![0].parts.map((p) => p.source.pictureOnly === true)).toEqual([true, true, false]);
    expect(moleculeStructure(only, partOf(only, 2)).residues.length).toBe(other.model.residues.length);
    const linked = linkOriginalFile(only, 'ill', twice.partId, FILE);
    expect(linked.illustrations![0].parts).toEqual(three.workspace.illustrations![0].parts);
    expect(kinds(linked)).toEqual(kinds(three.workspace));
  });
});

describe('a drawing and its panel', () => {
  it('gets a new name or page, and stays the same object when nothing changes', () => {
    const { ws } = project();
    const next = changeIllustration(ws, 'ill', { name: 'Channel', widthMm: 41.5, heightMm: 30 });
    expect(next.illustrations![0]).toMatchObject({ name: 'Channel', widthMm: 41.5, heightMm: 30, parts: ws.illustrations![0].parts });
    expect(changeIllustration(next, 'ill', { name: 'Channel', widthMm: 41.5 })).toBe(next);
    expect(() => changeIllustration(ws, 'ill', { widthMm: 0 })).toThrow('above zero');
    expect(() => changeIllustration(ws, 'none', { name: 'x' })).toThrow();
  });

  it('is copied for a duplicated panel, sharing what is stored until one of the two changes', () => {
    const { ws, id } = project();
    const copied = copyIllustration(ws, 'ill', { id: 'ill-2' });
    expect(copied.illustrations!.map((d) => d.id)).toEqual(['ill', 'ill-2']);
    expect(copied.illustrations![1].parts).toEqual(ws.illustrations![0].parts);
    expect(copied.illustrations![1].parts[0]).not.toBe(ws.illustrations![0].parts[0]);
    expect(copied.assets).toEqual(ws.assets);
    expect(() => copyIllustration(copied, 'ill', { id: 'ill-2' })).toThrow('already an illustration');
    const changed = changeMolecule(copied, 'ill-2', id, { ions: false }).workspace;
    expect(changed.illustrations![0]).toEqual(ws.illustrations![0]);
    expect(kinds(changed)).toEqual(['drawing', 'drawing', 'file', 'structure']);
  });

  it('goes with the last panel that shows it, and its files with it', () => {
    const { ws } = project();
    expect(withoutUnshownIllustrations(ws)).toBe(ws);
    const shared = copyIllustration(ws, 'ill', { id: 'ill-2' });
    // the copy has no panel: it goes, the files stay for the first
    const swept = withoutUnshownIllustrations(shared);
    expect(swept.illustrations!.map((d) => d.id)).toEqual(['ill']);
    expect(swept.assets).toEqual(ws.assets);
    const bare = { ...ws, layouts: ws.layouts.map((l) => ({ ...l, panels: [] })) };
    const empty = withoutUnshownIllustrations(bare);
    expect(empty.illustrations ?? []).toEqual([]);
    expect(empty.assets ?? []).toEqual([]);
    expect(projectSchemaVersion(empty)).toBe('1.0.0');
  });

  it('takes a model that a screen has read already, and refuses one from another file', () => {
    const atoms = pdbText({ atoms: helixBundle(8) }).replace(/END\n$/, '');
    const text = `MODEL        1\n${atoms}ENDMDL\nMODEL        2\n${atoms.replace(/ {2}1\.00 20\.00/g, '  1.00 30.00')}ENDMDL\nEND\n`;
    const { ws, id } = project({ name: 'two.pdb', text });
    const without = removeOriginalFile(ws, partOf(ws).source.fileAssetId!);
    const second = readMoleculeFile({ name: 'two.pdb', text }, { model: 2 });
    const { workspace } = changeMolecule(without, 'ill', id, { model: 2 }, undefined, second);
    expect(moleculeStructure(workspace, partOf(workspace)).modelNumber).toBe(2);
    expect(() => changeMolecule(without, 'ill', id, { model: 2 }, undefined, readMoleculeFile({ name: 'two.pdb', text: text.replace('30.00', '31.00') }, { model: 2 }))).toThrow('not the file the molecule was made from');
    expect(() => changeMolecule(without, 'ill', id, { model: 2 }, undefined, readMoleculeFile({ name: 'two.pdb', text }, { model: 1 }))).toThrow('Model 2 was not read');
  });
});

describe('on a figure page', () => {
  it('is shown at its real size and place, from the stored picture, without drawing', () => {
    const { ws, id } = project();
    draws.mockClear();
    method.forbidden = true;
    const [node] = vectors(ws);
    const { widthMm, heightMm } = partOf(ws).drawing;
    expect(node).toMatchObject({ width: widthMm, height: heightMm, dataAttr: { role: 'illustration-part', partId: id } });
    expect(node.x).toBeCloseTo(30 - widthMm / 2, 6);
    expect(node.drawing).toEqual(JSON.parse(Buffer.from(pictureOf(ws), 'base64').toString()));

    const quarter = vectors(changePart(ws, 'ill', id, { place: { xMm: 30, yMm: 25, turnDeg: 90 } }))[0];
    expect(quarter.width).toBeCloseTo(heightMm, 6);
    expect(quarter.height).toBeCloseTo(widthMm, 6);
    expect(quarter.x + quarter.width / 2).toBeCloseTo(node.x + node.width / 2, 6);
    // the top left corner of the picture turns clockwise to the top right
    const at = (n: SceneVectorNode, x: number, y: number) => {
      const [a, b, c, d, e, f] = (n.drawing.items[0] as { transform: number[] }).transform;
      return [a * x + c * y + e, b * x + d * y + f];
    };
    expect(at(quarter, 0, 0)[0]).toBeCloseTo(quarter.width, 6);
    expect(at(quarter, 0, 0)[1]).toBeCloseTo(0, 6);
    const mirrored = vectors(changePart(ws, 'ill', id, { place: { xMm: 30, yMm: 25, flipped: true } }))[0];
    expect(at(mirrored, 0, 0)[0]).toBeCloseTo(widthMm, 6);
    expect(vectors(changePart(ws, 'ill', id, { hidden: true }))).toHaveLength(0);
    expect(draws).not.toHaveBeenCalled();
  });

  it('shows a plain box for anything that is missing or damaged', () => {
    const { ws } = project();
    const id = partOf(ws).drawing.assetId;
    const withPicture = (data: string): SigCurveWorkspace => ({ ...ws, assets: ws.assets!.map((a) => (a.id === id ? { ...a, data } : a)) });
    const b64 = (v: unknown): string => Buffer.from(typeof v === 'string' ? v : JSON.stringify(v)).toString('base64');
    const viewBox = { x: 0, y: 0, width: 10, height: 10 };
    const bad = [
      withPicture(''),
      withPicture(b64('nonsense')),
      withPicture(b64({ viewBox, items: [null] })),
      withPicture(b64({ viewBox, items: [{ type: 'path', commands: [{ op: 'L', x: null, y: 1 }] }] })),
      withPicture(b64({ viewBox: { x: 0, y: 0, width: 0, height: 1 }, items: [] })),
      { ...ws, assets: [] },
    ];
    for (const w of bad) {
      expect(vectors(w)).toHaveLength(0);
      expect(textOf(w)).toContain('Picture missing');
      expect(describePart(w, partOf(w)).picture).not.toBe('ok');
    }
    expect(textOf({ ...ws, illustrations: undefined })).toContain('Illustration missing');
  });
});

describe('the version of a project', () => {
  it('is 1.0.0 without an illustration and 1.1.0 with one', () => {
    const plain = createEmptyWorkspace({ id: 'ws', name: 'Paper' });
    expect(parseWorkspace(plain)).toEqual(plain);
    expect(parseWorkspace({ ...plain, illustrations: [] })).toEqual(plain);
    const { ws } = project();
    expect(ws.schemaVersion).toBe('1.1.0');
    expect(parseWorkspace(JSON.parse(JSON.stringify(ws)))).toEqual(JSON.parse(JSON.stringify(ws)));
    // written under the wrong version by hand, it is put right on opening
    expect(parseWorkspace({ ...JSON.parse(JSON.stringify(ws)), schemaVersion: '1.0.0' }).schemaVersion).toBe('1.1.0');
    expect(() => removeIllustration(ws, 'ill')).toThrow('still shown');
    const gone = removeIllustration({ ...ws, layouts: [{ ...ws.layouts[0], panels: [] }] }, 'ill');
    expect([gone.schemaVersion, 'illustrations' in gone, gone.assets]).toEqual(['1.0.0', false, []]);
    // a panel alone is enough: 1.3.1 would take it away
    expect(projectSchemaVersion({ layouts: ws.layouts })).toBe('1.1.0');
  });
  it('is refused in plain words when it is newer', () => {
    const plain = createEmptyWorkspace({ id: 'ws', name: 'Paper' });
    for (const schemaVersion of ['1.2.0', '2.0.0']) expect(() => parseWorkspace({ ...plain, schemaVersion })).toThrow('This project was saved by a newer version of Panelwise. Update Panelwise to open it.');
    expect(safeParseWorkspace({ ...plain, schemaVersion: '1.2.0' }).success).toBe(false);
  });
});
