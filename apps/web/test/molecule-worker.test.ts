/**
 * The molecule worker and its client: a structure file read and a molecule drawn away from the window's
 * thread give what the same calls give directly, the newest of several drawing requests wins, and all of it
 * works in the window's own thread where no worker can start. Every structure here is made up.
 */
import { describe, expect, it } from 'vitest';
import { gzipSync, strToU8 } from 'fflate';
import {
  addConformation,
  addIllustration,
  addMolecule,
  conformationModels,
  createEmptyWorkspace,
  defaultMoleculeParams,
  drawMolecule,
  findMembrane,
  moleculeStructure,
  readMoleculeFile,
  type MoleculePart,
  type MoleculePartParams,
} from '@sigcurve/stat-core';
import { MoleculeClient } from '../src/workers/moleculeClient';
import { createMoleculeWorkerHandler, drawingSvg, type MoleculeWorkerRequest, type MoleculeWorkerResponse } from '../src/workers/moleculeWorkerHandler';
import { BARREL_PDB, OPEN_PDB, PORE_PDB, SMALL_PDB } from './made-up-molecules';

const TEXT = SMALL_PDB;
const BYTES = strToU8(TEXT);
const direct = readMoleculeFile({ name: 'made-up.pdb', text: TEXT });
const params = defaultMoleculeParams(direct);

/** One message to the worker and its answer, each copied as a browser copies them. */
function ask(handle: (r: MoleculeWorkerRequest) => void, answers: MoleculeWorkerResponse[], request: MoleculeWorkerRequest): MoleculeWorkerResponse {
  handle(structuredClone(request));
  return structuredClone(answers[answers.length - 1]);
}

describe('the molecule worker', () => {
  it('reads a file, draws it and looks for the membrane, as the same calls do directly', () => {
    const answers: MoleculeWorkerResponse[] = [];
    const handle = createMoleculeWorkerHandler((m) => answers.push(m));
    const read = ask(handle, answers, { type: 'read', jobId: 1, name: 'made-up.pdb', bytes: BYTES });
    if (read.type !== 'read') throw new Error(JSON.stringify(read));
    expect(read.file.source).toEqual(direct.source);
    expect(read.file.structure).toEqual(direct.structure);
    expect(read.file.model.atoms.x).toEqual(direct.model.atoms.x);

    const drawn = ask(handle, answers, { type: 'draw', jobId: 2, key: read.file.structure.id, params });
    if (drawn.type !== 'drawn') throw new Error(JSON.stringify(drawn));
    const own = drawMolecule(direct.model, params);
    expect(drawn.drawn.inputsHash).toBe(own.inputsHash);
    expect(JSON.stringify(drawn.drawn.drawing)).toBe(JSON.stringify(own.drawing));
    expect(drawn.drawn.facts).toEqual(own.facts);
    expect(drawn.svg).toBe(drawingSvg(own.drawing));
    expect(drawn.svg).toMatch(/^<svg [^>]*width="40mm" height="[\d.]+mm" viewBox="0 0 40 [\d.]+"/);
    expect(drawn.ms).toBeGreaterThan(0);

    const slab = ask(handle, answers, { type: 'membrane', jobId: 3, key: read.file.structure.id });
    expect(slab).toEqual({ type: 'membrane', jobId: 3, slab: findMembrane(direct.model) });
  });

  it('takes a structure that is in a project already', () => {
    const answers: MoleculeWorkerResponse[] = [];
    const handle = createMoleculeWorkerHandler((m) => answers.push(m));
    expect(ask(handle, answers, { type: 'draw', jobId: 1, key: direct.structure.id, params })).toEqual({ type: 'error', jobId: 1, message: 'The structure of this molecule is not loaded' });
    expect(ask(handle, answers, { type: 'load', jobId: 2, key: direct.structure.id, data: direct.structure.data })).toEqual({ type: 'loaded', jobId: 2 });
    const drawn = ask(handle, answers, { type: 'draw', jobId: 3, key: direct.structure.id, params });
    expect(drawn.type === 'drawn' && drawn.drawn.inputsHash).toBe(drawMolecule(direct.model, params).inputsHash);
  });

  it('draws a molecule that shows another conformation, from the structures that were loaded for it', () => {
    // a project with the molecule and a second structure of it, laid on by the chain that does not move
    const empty = addIllustration(createEmptyWorkspace({ id: 'ws', name: 'Paper' }), { id: 'ill', name: 'Drawing', widthMm: 80, heightMm: 60 });
    const one = addMolecule(empty, 'ill', direct, params).workspace;
    const ws = addConformation(one, 'ill', 'part-1', readMoleculeFile({ name: 'made-up-open.pdb', text: OPEN_PDB }), { name: 'Open', on: [{ chainId: 'A' }] }).workspace;
    const part = ws.illustrations![0].parts[0] as MoleculePart;
    const [open] = part.params.conformations!;
    const shown: MoleculePartParams = { ...part.params, conformation: open.id };
    const data = (assetId: string): string => ws.assets!.find((a) => a.id === assetId)!.data;
    const own = drawMolecule(moleculeStructure(ws, part), shown, conformationModels(ws, shown));
    expect(own.inputsHash).not.toBe(drawMolecule(moleculeStructure(ws, part), part.params, conformationModels(ws, part.params)).inputsHash);

    const answers: MoleculeWorkerResponse[] = [];
    const handle = createMoleculeWorkerHandler((m) => answers.push(m));
    const key = part.params.structureAssetId;
    ask(handle, answers, { type: 'load', jobId: 1, key, data: data(key) });
    // without the structure of the conformation there is no picture, and a sentence says which one is missing:
    // every picture of the molecule keeps room for each of its conformations
    for (const [jobId, wanted] of [[2, shown], [3, part.params]] as const) {
      expect(ask(handle, answers, { type: 'draw', jobId, key, params: wanted })).toEqual({ type: 'error', jobId, message: 'The structure of the conformation Open is not in the project. Link its file again' });
    }
    expect(ask(handle, answers, { type: 'load', jobId: 4, key: open.structureAssetId, data: data(open.structureAssetId) })).toEqual({ type: 'loaded', jobId: 4 });
    const drawn = ask(handle, answers, { type: 'draw', jobId: 5, key, params: shown });
    if (drawn.type !== 'drawn') throw new Error(JSON.stringify(drawn));
    expect(drawn.drawn.inputsHash).toBe(own.inputsHash);
    expect(JSON.stringify(drawn.drawn.drawing)).toBe(JSON.stringify(own.drawing));
    expect(drawn.svg).toBe(drawingSvg(own.drawing));
    // two more files are read in the dialog: the molecule keeps its structures, both of them
    expect(ask(handle, answers, { type: 'read', jobId: 6, name: 'made-up-barrel.pdb', bytes: strToU8(BARREL_PDB) }).type).toBe('read');
    expect(ask(handle, answers, { type: 'read', jobId: 7, name: 'made-up-pore.pdb', bytes: strToU8(PORE_PDB) }).type).toBe('read');
    const again = ask(handle, answers, { type: 'draw', jobId: 8, key, params: shown });
    expect(again.type === 'drawn' && again.drawn.inputsHash).toBe(own.inputsHash);
  });

  it('answers with a sentence when a file cannot be read or a picture cannot be drawn', () => {
    const answers: MoleculeWorkerResponse[] = [];
    const handle = createMoleculeWorkerHandler((m) => answers.push(m));
    const notes = ask(handle, answers, { type: 'read', jobId: 1, name: 'notes.pdb', bytes: strToU8('These are my notes.\n') });
    expect(notes.type).toBe('error');
    expect(notes.type === 'error' && notes.message.length).toBeGreaterThan(10);
    expect(ask(handle, answers, { type: 'read', jobId: 2, name: 'cut.pdb.gz', bytes: gzipSync(BYTES).subarray(0, 200) })).toMatchObject({ type: 'error', message: expect.stringContaining('damaged and cannot be unpacked') });
    ask(handle, answers, { type: 'read', jobId: 3, name: 'made-up.pdb', bytes: BYTES });
    const nothing: MoleculePartParams = { ...params, groups: [{ ...params.groups[0], parts: [{ chainId: 'Z' }] }] };
    expect(ask(handle, answers, { type: 'draw', jobId: 4, key: direct.structure.id, params: nothing })).toMatchObject({ type: 'error', message: expect.stringContaining('nothing to draw') });
  });
});

describe('the client of the molecule worker, where no worker can start', () => {
  it('reads a plain or a gzipped file and draws it', async () => {
    const client = new MoleculeClient();
    const file = await client.read('made-up.pdb.gz', gzipSync(BYTES));
    expect(file.source.read).toEqual(direct.source.read);
    expect(file.structure.id).toBe(direct.structure.id);
    const made = await client.draw(file.structure.id, params);
    expect(made?.drawn.inputsHash).toBe(drawMolecule(direct.model, params).inputsHash);
    expect(made?.params).toBe(params);
    expect(made?.svg.startsWith('<svg')).toBe(true);
    await expect(client.read('notes.pdb', strToU8('These are my notes.\n'))).rejects.toThrow();
    client.dispose();
  });

  it('draws only the newest of the requests that wait', async () => {
    const client = new MoleculeClient();
    await client.read('made-up.pdb', BYTES);
    const turn = (detail: number): MoleculePartParams => ({ ...params, groups: params.groups.map((g) => ({ ...g, detail })) });
    const [first, second, third, last] = await Promise.all([6, 8, 12, 20].map((d) => client.draw(direct.structure.id, turn(d))));
    // the first was begun at once; of the three that came while it was drawn, only the last is drawn
    expect([first?.params.groups[0].detail, second, third, last?.params.groups[0].detail]).toEqual([6, null, null, 20]);
    expect(last?.drawn.inputsHash).toBe(drawMolecule(direct.model, turn(20)).inputsHash);
    client.dispose();
  });

  it('draws a molecule of a project after its structure was handed over, and finds a membrane', async () => {
    const client = new MoleculeClient();
    await expect(client.draw(direct.structure.id, params)).rejects.toThrow('The structure of this molecule is not loaded');
    await client.load(direct.structure.id, direct.structure.data);
    const made = await client.draw(direct.structure.id, params);
    expect(made?.drawn.facts.widthMm).toBe(40);

    const tube = await client.read('barrel.pdb', strToU8(BARREL_PDB));
    const slab = await client.membrane(tube.structure.id);
    expect(slab).toEqual(findMembrane(tube.model));
    client.dispose();
  });

  it('stops quietly when the dialog is closed', async () => {
    const client = new MoleculeClient();
    const reading = client.read('made-up.pdb', BYTES);
    client.dispose();
    await expect(reading).rejects.toThrow('The dialog was closed');
  });
});
