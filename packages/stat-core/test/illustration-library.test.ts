/** Library items: parts of a drawing saved to be placed in other projects. */
import { describe, expect, it } from 'vitest';
import {
  LIBRARY_ITEM_MARGIN_MM,
  addDrawnPart,
  addIllustration,
  addMolecule,
  addConformation,
  addState,
  artCredit,
  artOriginText,
  artOrigins,
  licenseLimits,
  licenseWarning,
  attachPart,
  buildLayoutScene,
  checkLibraryItem,
  createDefaultLayoutSpec,
  createEmptyWorkspace,
  defaultMoleculeParams,
  defaultPart,
  describeIllustration,
  findLibraryItems,
  illustrationFromLibraryItem,
  libraryEntry,
  libraryItemFileName,
  libraryItemFromParts,
  missingItemAssets,
  parseWorkspace,
  partPageBox,
  placeLibraryItem,
  readMoleculeFile,
  setStateConformation,
  setStateHidden,
  storedDrawing,
  type Illustration,
  type LabelPart,
  type LibraryItem,
  type MoleculePart,
  type SigCurveWorkspace,
} from '../src/index.js';
import { pdbText, smallScene } from './support/made-up-structures.js';

const FILE = { name: 'made-up.pdb', text: pdbText(smallScene()) };
const ID = 'ill';
const NOW = '2026-12-31T08:00:00.000Z';

/** A project with one drawing: a molecule, a sheet of membrane, and a label fixed to a residue of the molecule. */
function project(): SigCurveWorkspace {
  const layout = createDefaultLayoutSpec({ id: 'L', name: 'Figure 1', journalPreset: 'nature-2col', widthMm: 174, heightMm: 80 });
  layout.panels = [{ id: 'one', plotId: '', xMm: 5, yMm: 5, widthMm: 80, heightMm: 70, content: { kind: 'illustration', illustrationId: ID } }];
  const empty = addIllustration({ ...createEmptyWorkspace({ id: 'ws', name: 'Paper' }), layouts: [layout] }, { id: ID, name: 'Scheme', widthMm: 80, heightMm: 70 });
  const read = readMoleculeFile(FILE);
  let ws = addMolecule(empty, ID, read, defaultMoleculeParams(read, { widthMm: 30 })).workspace;
  ws = addDrawnPart(ws, ID, defaultPart('membrane', [40, 55])).workspace;
  const label = addDrawnPart(ws, ID, { ...defaultPart('label', [66, 12]), params: { text: 'Gate' } });
  return attachPart(label.workspace, ID, label.partId, { hostId: 'part-1', anchor: { kind: 'residue', chainId: 'A', number: 10 } });
}
/** Another project, with an empty drawing of another size and a part of its own. */
function otherProject(): SigCurveWorkspace {
  const layout = createDefaultLayoutSpec({ id: 'L2', name: 'Figure 1', journalPreset: 'nature-2col', widthMm: 174, heightMm: 120 });
  layout.panels = [{ id: 'p', plotId: '', xMm: 5, yMm: 5, widthMm: 120, heightMm: 100, content: { kind: 'illustration', illustrationId: 'other' } }];
  const empty = addIllustration({ ...createEmptyWorkspace({ id: 'ws2', name: 'Another paper' }), layouts: [layout] }, { id: 'other', name: 'Model', widthMm: 120, heightMm: 100 });
  return addDrawnPart(empty, 'other', defaultPart('ion', [10, 10])).workspace;
}
const drawing = (ws: SigCurveWorkspace, id = ID): Illustration => ws.illustrations!.find((d) => d.id === id)!;
const boxOfParts = (d: Pick<Illustration, 'parts'>): { x0: number; y0: number; x1: number; y1: number } =>
  d.parts.reduce(
    (b, p) => {
      const pb = partPageBox(p);
      return { x0: Math.min(b.x0, pb.x0), y0: Math.min(b.y0, pb.y0), x1: Math.max(b.x1, pb.x1), y1: Math.max(b.y1, pb.y1) };
    },
    { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity },
  );
const save = (ws: SigCurveWorkspace, partIds?: string[], more: Partial<Parameters<typeof libraryItemFromParts>[3]> = {}) => libraryItemFromParts(ws, ID, partIds, { name: 'Channel in its membrane', now: NOW, ...more });

describe('a library item', () => {
  it('holds the parts of a drawing on a page of their own size, and the assets they need', () => {
    const ws = project();
    const { item, assets } = save(ws, undefined, { keywords: ['Channel', ' pore ', 'channel'], source: 'Drawn in the lab', license: 'CC BY 4.0', credit: 'Made-up Lab', note: '  For   the model figure ' });
    expect(item).toMatchObject({ format: 'panelwise-library-item', version: 1, name: 'Channel in its membrane', keywords: ['channel', 'pore'], source: 'Drawn in the lab', license: 'CC BY 4.0', credit: 'Made-up Lab', note: 'For the model figure', madeWith: '1.1.0', savedAt: NOW });
    expect(item.id).toMatch(/^item-[0-9a-f]{24}$/);
    expect(item.parts.map((p) => p.type)).toEqual(['molecule', 'membrane', 'label']);
    // the parts lie against each other as they did, with a little room around them
    const [was, now] = [boxOfParts(drawing(ws)), boxOfParts(item)];
    expect(now.x0).toBeCloseTo(LIBRARY_ITEM_MARGIN_MM, 2);
    expect(now.y0).toBeCloseTo(LIBRARY_ITEM_MARGIN_MM, 2);
    expect(item.widthMm).toBeCloseTo(was.x1 - was.x0 + 2 * LIBRARY_ITEM_MARGIN_MM, 2);
    expect(item.heightMm).toBeCloseTo(was.y1 - was.y0 + 2 * LIBRARY_ITEM_MARGIN_MM, 2);
    const [m0, l0] = [drawing(ws).parts[0]!, drawing(ws).parts[2]!];
    const [m1, l1] = [item.parts[0]!, item.parts[2]!];
    expect(l1.place.xMm - m1.place.xMm).toBeCloseTo(l0.place.xMm - m0.place.xMm, 2);
    expect(l1.place.yMm - m1.place.yMm).toBeCloseTo(l0.place.yMm - m0.place.yMm, 2);
    expect(l1.attach).toEqual(l0.attach);
    // the picture of the molecule and its structure go with it, and nothing else
    const molecule = m1 as MoleculePart;
    expect(assets.map((a) => a.id)).toContain(molecule.drawing.assetId);
    expect(assets.length).toBe(ws.assets!.length);
    expect(assets.every((a) => a.data.length > 0)).toBe(true);
    expect(missingItemAssets(item, assets)).toEqual([]);
    // the same parts saved at the same time under the same name are the same item; a second later they are another
    expect(save(ws, undefined).item.id).toBe(save(ws, undefined).item.id);
    expect(libraryItemFromParts(ws, ID, undefined, { name: 'Channel in its membrane', now: '2026-12-31T08:00:01.000Z' }).item.id).not.toBe(save(ws, undefined).item.id);
  });

  it('is placed in another project, which then needs nothing from the library', () => {
    const { item, assets } = save(project(), undefined, { credit: 'Made-up Lab' });
    // through text, as a file would carry it
    const read = checkLibraryItem(JSON.parse(JSON.stringify(item)));
    expect(read).toEqual(item);
    const before = otherProject();
    const placed = placeLibraryItem(before, 'other', read, assets, [70, 60]);
    const d = drawing(placed.workspace, 'other');
    expect(placed.partIds).toEqual(['part-2', 'part-3', 'part-4']);
    expect(d.parts.map((p) => p.id)).toEqual(['part-1', 'part-2', 'part-3', 'part-4']);
    expect(d.nextPart).toBe(5);
    // the middle of the item is where it was put, and its parts lie against each other as they did
    const box = boxOfParts({ parts: d.parts.slice(1) });
    expect((box.x0 + box.x1) / 2).toBeCloseTo(70, 2);
    expect((box.y0 + box.y1) / 2).toBeCloseTo(60, 2);
    // the label is fixed to the molecule that came with it, under its new id
    const label = d.parts[3] as LabelPart;
    expect(label.attach).toMatchObject({ to: 'part-2', anchor: { kind: 'residue', chainId: 'A', number: 10 } });
    expect(d.parts.slice(1).every((p) => p.libraryRef?.id === item.id && p.libraryRef.name === 'Channel in its membrane')).toBe(true);
    expect(d.parts[0]!.libraryRef).toBeUndefined();
    // the project holds the picture and the structure itself
    const molecule = d.parts[1] as MoleculePart;
    expect(storedDrawing(placed.workspace.assets!.find((a) => a.id === molecule.drawing.assetId))!.items.length).toBeGreaterThan(0);
    expect(describeIllustration(placed.workspace, d).length).toBe(1);
    // it is saved and read back as it is, and its panel is drawn
    const again = parseWorkspace(JSON.parse(JSON.stringify(placed.workspace)));
    expect(drawing(again, 'other')).toEqual(d);
    const scene = buildLayoutScene(again.layouts![0]!, again);
    expect(JSON.stringify(scene)).not.toContain('Picture missing');
    expect(JSON.stringify(scene)).toContain('Gate');
    // placed a second time, the parts are new ones again and the assets are not doubled
    const twice = placeLibraryItem(placed.workspace, 'other', read, assets);
    expect(twice.partIds).toEqual(['part-5', 'part-6', 'part-7']);
    expect(twice.workspace.assets!.length).toBe(placed.workspace.assets!.length);
    expect((drawing(twice.workspace, 'other').parts[6] as LabelPart).attach!.to).toBe('part-5');
    // the first project is as it was
    expect(before.illustrations![0]!.parts.length).toBe(1);
  });

  it('holds only the selected parts, and lets go of what they were fixed to when that stays behind', () => {
    const ws = project();
    const { item, assets } = save(ws, ['part-2', 'part-3']);
    expect(item.parts.map((p) => p.type)).toEqual(['membrane', 'label']);
    expect(item.parts[1]!.attach).toBeUndefined();
    expect(assets).toEqual([]);
    const placed = placeLibraryItem(otherProject(), 'other', item, []);
    expect(drawing(placed.workspace, 'other').parts.map((p) => p.type)).toEqual(['ion', 'membrane', 'label']);
    expect(() => save(ws, ['nothing'])).toThrow(/nothing to save/);
    expect(() => save(ws, undefined, { name: '   ' })).toThrow(/name/);
  });

  it('holds the parts as the shown state shows them', () => {
    // the same molecule with chain B pushed 9 Å along x, as a second conformation that a second state shows
    const scene = smallScene();
    const open = { name: 'made-up-open.pdb', text: pdbText({ ...scene, atoms: scene.atoms.map((a) => (a.chain === 'B' ? { ...a, at: [a.at[0] + 9, a.at[1], a.at[2]] as [number, number, number] } : a)) }) };
    let ws = addConformation(project(), ID, 'part-1', readMoleculeFile(open), { on: [{ chainId: 'A' }] }).workspace;
    const state = addState(ws, ID, 'Open');
    ws = setStateConformation(state.workspace, ID, state.stateId, 'part-1', 'conformation-1');
    ws = setStateHidden(ws, ID, state.stateId, 'part-3', true);
    const base = libraryItemFromParts(ws, ID, undefined, { name: 'Scheme', now: NOW });
    const shown = libraryItemFromParts(ws, ID, undefined, { name: 'Scheme', now: NOW }, state.stateId);
    const [closed, opened] = [base.item.parts[0] as MoleculePart, shown.item.parts[0] as MoleculePart];
    expect(opened.drawing.assetId).not.toBe(closed.drawing.assetId);
    expect(opened.params.conformation).toBe('conformation-1');
    expect(closed.params.conformation).toBeUndefined();
    expect(base.item.parts[2]!.hidden).toBeUndefined();
    expect(shown.item.parts[2]!.hidden).toBe(true);
    // each goes with the picture it shows; the states themselves are not carried
    expect(missingItemAssets(base.item, base.assets)).toEqual([]);
    expect(missingItemAssets(shown.item, shown.assets)).toEqual([]);
    expect(shown.assets.some((a) => a.id === closed.drawing.assetId)).toBe(false);
    expect(JSON.stringify(shown.item)).not.toContain('"states"');
    const placed = placeLibraryItem(otherProject(), 'other', shown.item, shown.assets);
    expect(drawing(placed.workspace, 'other').states).toBeUndefined();
    expect(JSON.stringify(buildLayoutScene(placed.workspace.layouts![0]!, placed.workspace))).not.toContain('Picture missing');
  });

  it('is refused in plain words when it is not an item, is from a newer version, or is not whole', () => {
    const { item, assets } = save(project());
    expect(() => checkLibraryItem(null)).toThrow('This file is not a Panelwise library item');
    expect(() => checkLibraryItem({ format: 'something-else' })).toThrow('This file is not a Panelwise library item');
    expect(() => checkLibraryItem({ ...item, version: 2 })).toThrow(/newer Panelwise/);
    expect(() => checkLibraryItem({ ...item, name: ' ' })).toThrow(/no name/);
    expect(() => checkLibraryItem({ ...item, parts: [{ type: 'label' }] })).toThrow(/cannot be read/);
    expect(() => checkLibraryItem({ ...item, parts: [] })).toThrow(/cannot be read/);
    // fields it does not know are left out, a keyword that is not text is dropped
    const odd = checkLibraryItem({ ...item, extra: 1, keywords: ['pore', 3, ''] } as unknown);
    expect(odd.keywords).toEqual(['pore']);
    expect('extra' in odd).toBe(false);
    // the picture of the molecule is not there
    const molecule = item.parts[0] as MoleculePart;
    const without = assets.filter((a) => a.id !== molecule.drawing.assetId);
    expect(missingItemAssets(item, without)).toEqual([molecule.drawing.assetId]);
    expect(missingItemAssets(item, assets.map((a) => ({ ...a, data: '' })))).toEqual([molecule.drawing.assetId]);
    expect(() => placeLibraryItem(otherProject(), 'other', item, without)).toThrow(/not whole/);
  });

  it('carries its source, license and credit into the project, and on into an item saved from there', () => {
    const { item, assets } = save(project(), undefined, { source: 'A made-up art collection', license: 'CC BY-NC 4.0', credit: 'Made-up Lab' });
    const placed = placeLibraryItem(otherProject(), 'other', item, assets);
    const d = drawing(placed.workspace, 'other');
    expect(d.parts[1]!.libraryRef).toEqual({ id: item.id, name: 'Channel in its membrane', source: 'A made-up art collection', license: 'CC BY-NC 4.0', credit: 'Made-up Lab' });
    expect(artOrigins(d)).toEqual([{ name: 'Channel in its membrane', from: 'library', source: 'A made-up art collection', license: 'CC BY-NC 4.0', credit: 'Made-up Lab', warning: licenseWarning('CC BY-NC 4.0') }]);
    expect(artOrigins(d)[0]!.warning).toMatch(/does not allow commercial use/);
    expect(artCredit(d)).toBe('Made-up Lab (CC BY-NC 4.0).');
    expect(artOriginText(artOrigins(d)[0]!)).toBe('Channel in its membrane, placed from the library. Source: A made-up art collection. License: CC BY-NC 4.0. Credit: Made-up Lab.');
    // hidden, it is not credited
    const hidden = { ...d, parts: d.parts.map((p) => ({ ...p, hidden: true })) } as Illustration;
    expect(artOrigins(hidden)).toEqual([]);
    expect(artCredit(hidden)).toBe('');
    // saved again from the second project under another name, with nothing stated: the terms stay with the parts
    const again = libraryItemFromParts(placed.workspace, 'other', undefined, { name: 'My scheme', now: NOW });
    expect(again.item.license).toBeUndefined();
    const third = placeLibraryItem(otherProject(), 'other', again.item, again.assets);
    const parts = drawing(third.workspace, 'other').parts;
    expect(parts[1]!.libraryRef).toEqual({ id: again.item.id, name: 'My scheme' });
    expect(parts[2]!.libraryRef).toMatchObject({ name: 'Channel in its membrane', license: 'CC BY-NC 4.0' });
    expect(artOrigins(drawing(third.workspace, 'other')).map((o) => [o.name, o.license])).toEqual([['My scheme', undefined], ['Channel in its membrane', 'CC BY-NC 4.0']]);
    expect(artCredit(drawing(third.workspace, 'other'))).toBe('Made-up Lab (CC BY-NC 4.0).');
    // an item with no terms is named in the Source part and not in the legend
    const plain = placeLibraryItem(otherProject(), 'other', save(project()).item, assets);
    expect(artOrigins(drawing(plain.workspace, 'other'))).toEqual([{ name: 'Channel in its membrane', from: 'library', warning: '' }]);
    expect(artCredit(drawing(plain.workspace, 'other'))).toBe('');
  });

  it('reads what a license asks for', () => {
    expect(licenseLimits('CC BY 4.0')).toEqual({ noCommercial: false, noChanges: false, allRightsReserved: false });
    expect(licenseLimits('CC0')).toEqual({ noCommercial: false, noChanges: false, allRightsReserved: false });
    expect(licenseLimits('CC BY-NC-SA 3.0')).toMatchObject({ noCommercial: true, noChanges: false });
    expect(licenseLimits('Creative Commons Attribution-NoDerivatives')).toMatchObject({ noCommercial: false, noChanges: true });
    expect(licenseLimits('cc by-nc-nd')).toMatchObject({ noCommercial: true, noChanges: true });
    expect(licenseLimits('Non-commercial use only')).toMatchObject({ noCommercial: true });
    expect(licenseLimits('© 2020 A Publisher. All rights reserved.')).toMatchObject({ allRightsReserved: true });
    // words that only hold the letters are not read as terms
    expect(licenseLimits('Standard license, second edition')).toEqual({ noCommercial: false, noChanges: false, allRightsReserved: false });
    expect(licenseWarning(undefined)).toBe('');
    expect(licenseWarning('CC BY 4.0')).toBe('');
    expect(licenseWarning('CC BY-ND 4.0')).toMatch(/changed versions/);
    expect(licenseWarning('CC BY-NC-ND 4.0')).toMatch(/commercial use.*changed versions/);
  });

  it('becomes a drawing of its own', () => {
    const { item, assets } = save(project());
    const made = illustrationFromLibraryItem(otherProject(), item, assets, 'new');
    const d = drawing(made.workspace, 'new');
    expect(d).toMatchObject({ name: 'Channel in its membrane', widthMm: item.widthMm, heightMm: item.heightMm, nextPart: 4 });
    expect(d.parts.map((p) => p.place)).toEqual(item.parts.map((p) => p.place));
    expect(made.partIds).toEqual(['part-1', 'part-2', 'part-3']);
    expect(() => illustrationFromLibraryItem(made.workspace, item, assets, 'new')).toThrow(/already/);
    parseWorkspace(JSON.parse(JSON.stringify(made.workspace)));
  });

  it('is found by its name, its keywords, its note and what it holds', () => {
    const ws = project();
    const entries = [
      libraryEntry(save(ws, undefined, { keywords: ['pore'] }).item),
      libraryEntry(libraryItemFromParts(ws, ID, ['part-2'], { name: 'bilayer 10', note: 'curved under the receptor', now: NOW }).item),
      libraryEntry(libraryItemFromParts(ws, ID, ['part-2'], { name: 'Bilayer 2', now: NOW }).item),
    ];
    expect(entries[0]).toMatchObject({ name: 'Channel in its membrane', keywords: ['pore'], holds: '1 molecule, 1 membrane, 1 label', savedAt: NOW });
    expect(entries[1]!.holds).toBe('1 membrane');
    expect(findLibraryItems(entries, '').map((e) => e.name)).toEqual(['Bilayer 2', 'bilayer 10', 'Channel in its membrane']);
    expect(findLibraryItems(entries, 'BILAYER').map((e) => e.name)).toEqual(['Bilayer 2', 'bilayer 10']);
    expect(findLibraryItems(entries, 'pore').map((e) => e.name)).toEqual(['Channel in its membrane']);
    expect(findLibraryItems(entries, 'receptor curved').map((e) => e.name)).toEqual(['bilayer 10']);
    expect(findLibraryItems(entries, 'molecule label').map((e) => e.name)).toEqual(['Channel in its membrane']);
    expect(findLibraryItems(entries, 'kinase')).toEqual([]);
    expect(libraryItemFileName('Channel: open / closed?', '.pwitem')).toBe('Channel open closed.pwitem');
    expect(libraryItemFileName('  ', '.pwitem')).toBe('item.pwitem');
    const item: LibraryItem = save(ws).item;
    expect(libraryEntry(item).license).toBeUndefined();
  });
});
