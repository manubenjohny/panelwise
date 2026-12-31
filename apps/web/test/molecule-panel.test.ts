/**
 * A molecule from a structure file, as the Molecule dialog and the figure page handle it (`store/moleculePanel.ts`):
 * the Detail scale, groups, views and turning, the place of the picture, sizes, and the changes to a project.
 * Every structure here is made up.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  buildLayoutScene,
  createDefaultLayoutSpec,
  createEmptyWorkspace,
  defaultMoleculeParams,
  describePart,
  drawMolecule,
  findIllustration,
  findMembrane,
  keepPictureOnly,
  NO_TURN,
  orientView,
  readMoleculeFile,
  turnPoint,
  type MoleculePartParams,
  type MoleculePart,
  type SigCurveWorkspace,
  type Turn,
} from '@sigcurve/stat-core';
import { checkFigure, decodePng, exportSceneToPdf, exportSceneToPng, packWorkspace, readProjectBytes } from '@sigcurve/stat-data';
import { unusedPictures } from '../src/store/fluorescence';
import {
  chainRows,
  cutFacts,
  startCut,
  withCut,
  changeAllGroups,
  changeGroup,
  DETAIL_SLIDER,
  DETAIL_STOPS,
  describeNewMolecule,
  detailAt,
  detailPosition,
  detailText,
  detailWord,
  fitPanelToPicture,
  groupChainsText,
  handView,
  hiddenChains,
  hideGroup,
  illustrationPanelSize,
  pageHoldingPanel,
  ionCount,
  membraneIsWeak,
  membraneView,
  mergeGroups,
  mm3,
  moleculeNameFromFile,
  moleculeOfPanel,
  paramsForStructure,
  picturePlace,
  readerNotes,
  scale4,
  screenBox,
  sharedByGroups,
  showChain,
  shownStructure,
  sizeForScale,
  sizeForWidth,
  sizeKeeping,
  sizeKept,
  sketchPaths,
  sketchSource,
  splitGroup,
  STANDARD_VIEWS,
  standardViewOf,
  turnedByHand,
  withMoleculeEdit,
  withMoleculeName,
  withNewMolecule,
  withUpdatedDrawing,
} from '../src/store/moleculePanel';
import { outgrewPage, overPage } from '../src/store/illustrationPage';
import { BARREL_PDB, PAIR_PDB, PORE_PDB, SMALL_PDB, TWO_MODELS_PDB } from './made-up-molecules';

/** The drawing method, counted, and made to fail where nothing may be drawn. */
const method = vi.hoisted(() => ({ draws: 0, forbidden: false }));
vi.mock('../../../packages/stat-core/src/structure/draw.js', async (original) => {
  const real = await original<{ drawStructure: (...given: unknown[]) => unknown }>();
  const counted = (...given: unknown[]): unknown => {
    if (method.forbidden) throw new Error('drawn where nothing may be drawn');
    method.draws++;
    return real.drawStructure(...given);
  };
  return { ...real, drawStructure: counted };
});
beforeEach(() => {
  method.forbidden = false;
  method.draws = 0;
});

const TEXT = SMALL_PDB;
const read = (name = 'made-up.pdb', text = TEXT) => readMoleculeFile({ name, text });

/** A project with one figure and nothing in it. */
function figure(): SigCurveWorkspace {
  const layout = createDefaultLayoutSpec({ id: 'L', name: 'Figure 1', journalPreset: 'nature-2col', widthMm: 174, heightMm: 120 });
  layout.panels = [];
  return { ...createEmptyWorkspace({ id: 'ws', name: 'Paper', now: '2026-01-01T00:00:00Z' }), layouts: [layout] };
}
/** What "Add panel" of the dialog does on the figure page: the molecule and its panel in one step. */
function withPanel(ws: SigCurveWorkspace, made: Parameters<typeof withNewMolecule>[2], id = 'ill', panelId = 'mol'): SigCurveWorkspace {
  const next = withNewMolecule(ws, id, made);
  const page = findIllustration(next, id)!;
  const size = illustrationPanelSize(next.layouts[0], page);
  return { ...next, layouts: next.layouts.map((l) => ({ ...l, panels: [...l.panels, { id: panelId, plotId: '', xMm: 10, yMm: 10, ...size, content: { kind: 'illustration' as const, illustrationId: id } }] })) };
}
function project(file = read()): { ws: SigCurveWorkspace; params: MoleculePartParams } {
  const params = defaultMoleculeParams(file);
  return { ws: withPanel(figure(), { file, params, name: '' }), params };
}
const AT = { illustrationId: 'ill', partId: 'part-1' };
const partOf = (ws: SigCurveWorkspace) => ws.illustrations![0].parts[0] as MoleculePart;
const panelOf = (ws: SigCurveWorkspace) => ws.layouts[0].panels[0];
const kinds = (ws: SigCurveWorkspace): string[] => (ws.assets ?? []).map((a) => a.id.split('-')[0]).sort();
const sceneOf = (ws: SigCurveWorkspace): string => JSON.stringify(buildLayoutScene(ws.layouts[0], ws));
const turned = (params: MoleculePartParams, by: Parameters<typeof turnedByHand>[1]): MoleculePartParams => ({ ...params, view: handView(params.view, turnedByHand(NO_TURN, by)) });

describe('the Detail slider', () => {
  it('runs from 1 to 40 Å and can be set to every value that was tried when the drawing was approved', () => {
    expect([detailAt(0), detailAt(DETAIL_SLIDER.max), detailAt(-5), detailAt(5000)]).toEqual([1, 40, 1, 40]);
    for (const detail of [1, 2, 3.5, 6, 10, 16, 25, 40]) {
      // the place a slider with these steps can stop at
      const stop = Math.round(detailPosition(detail) / DETAIL_SLIDER.step) * DETAIL_SLIDER.step;
      expect(detailAt(stop)).toBe(detail);
    }
    const values = Array.from({ length: DETAIL_SLIDER.max / DETAIL_SLIDER.step + 1 }, (_, i) => detailAt(i * DETAIL_SLIDER.step));
    expect(values.every((v, i) => i === 0 || v >= values[i - 1])).toBe(true);
  });
  it('names its stops in plain words', () => {
    expect(DETAIL_STOPS.map((s) => `${s.label} ${s.detail}`)).toEqual(['Atoms 1', 'Residues 3.5', 'Surface 10', 'Simple shape 40']);
    expect([1, 1.5, 3.5, 4, 10, 14, 30, 40].map(detailWord)).toEqual(['atoms', 'atoms', 'residues', 'residues', 'surface', 'surface', 'simple shape', 'simple shape']);
    expect([detailText(6), detailText(3.5), detailText(40)]).toEqual(['6 Å', '3.5 Å', '40 Å']);
  });
});

describe('groups', () => {
  const file = read();
  const params = defaultMoleculeParams(file);
  it('begin as one for each chain, and take a name, a color, Detail and a fold layer each or all at once', () => {
    expect(chainRows(file.model).map((c) => `${c.id} ${c.kind}`)).toEqual(['A protein', 'B protein']);
    expect(params.groups.map((g) => groupChainsText(g))).toEqual(['Chain A', 'Chain B']);
    const one = changeGroup(params, 'chain-B', { name: ' Partner ', color: '#123456', detail: 12, foldLayer: 'none' });
    expect(one.groups[1]).toMatchObject({ name: ' Partner ', color: '#123456', detail: 12, foldLayer: 'none' });
    expect(one.groups[0]).toBe(params.groups[0]);
    expect(changeGroup(one, 'chain-B', { name: '  ' }).groups[1].name).toBeUndefined();
    expect([sharedByGroups(params, 'detail'), sharedByGroups(one, 'detail'), sharedByGroups(one, 'foldLayer')]).toEqual([6, null, null]);
    const all = changeAllGroups(one, { detail: 25, foldLayer: 'cylinders' });
    expect(all.groups.map((g) => [g.detail, g.foldLayer, g.color])).toEqual([[25, 'cylinders', params.groups[0].color], [25, 'cylinders', '#123456']]);
  });
  it('are merged into one body and split again', () => {
    const merged = mergeGroups(params, ['chain-B', 'chain-A']);
    expect(merged.groups).toHaveLength(1);
    expect(merged.groups[0]).toMatchObject({ id: 'chain-A', color: params.groups[0].color });
    expect(groupChainsText(merged.groups[0])).toBe('Chains A and B');
    expect(mergeGroups(params, ['chain-A'])).toBe(params);
    const split = splitGroup(merged, 'chain-A');
    expect(split.groups.map((g) => [g.id, groupChainsText(g)])).toEqual([['chain-A', 'Chain A'], ['chain-B', 'Chain B']]);
    expect(split.groups[1].color).not.toBe(split.groups[0].color);
    expect(drawMolecule(file.model, merged).facts.widthMm).toBe(drawMolecule(file.model, params).facts.widthMm);
  });
  it('are hidden and shown again, but the last one stays', () => {
    const hidden = hideGroup(params, 'chain-B');
    expect(hidden.groups.map((g) => g.id)).toEqual(['chain-A']);
    expect(hiddenChains(file.model, hidden).map((c) => c.id)).toEqual(['B']);
    expect(hideGroup(hidden, 'chain-A')).toBe(hidden);
    const shown = showChain(hidden, 'B');
    expect(shown.groups.map((g) => [g.id, g.detail, g.foldLayer])).toEqual([['chain-A', 6, 'auto'], ['chain-B', 6, 'auto']]);
    expect(shown.groups[1].color).not.toBe(shown.groups[0].color);
    expect(hiddenChains(file.model, shown)).toEqual([]);
  });
  it('keep their look when a biological assembly is shown, and its copies are drawn too', () => {
    const two = read('pair.pdb', PAIR_PDB);
    expect(two.model.assemblies.map((a) => a.id)).toEqual(['1']);
    const before = changeGroup(defaultMoleculeParams(two), 'chain-A', { name: 'Core', detail: 16 });
    const whole = paramsForStructure(two, before, '1');
    expect(whole.assembly).toBe('1');
    expect(chainRows(shownStructure(two.model, '1')).map((c) => c.id)).toEqual(['A', 'B', 'A-2', 'B-2']);
    expect(whole.groups.map((g) => [groupChainsText(g), g.name, g.detail])).toEqual([['Chain A', 'Core', 16], ['Chain B', undefined, 6], ['Chain A-2', undefined, 16], ['Chain B-2', undefined, 16]]);
    expect(drawMolecule(two.model, whole).facts.notes).toEqual([]);
    const back = paramsForStructure(two, whole, undefined);
    expect('assembly' in back).toBe(false);
    expect(back.groups.map((g) => g.id)).toEqual(['chain-A', 'chain-B']);
  });
});

describe('views', () => {
  const isRotation = (t: Turn): boolean => {
    const dot = (a: number[], b: number[]): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
    const det = t[0][0] * (t[1][1] * t[2][2] - t[1][2] * t[2][1]) - t[0][1] * (t[1][0] * t[2][2] - t[1][2] * t[2][0]) + t[0][2] * (t[1][0] * t[2][1] - t[1][1] * t[2][0]);
    return [dot(t[0], t[0]), dot(t[1], t[1]), dot(t[2], t[2]), det].every((v) => Math.abs(v - 1) < 1e-12) && [dot(t[0], t[1]), dot(t[0], t[2]), dot(t[1], t[2])].every((v) => Math.abs(v) < 1e-12);
  };
  it('turn the way the pointer moves, and stay exact rotations after many small turns', () => {
    // the front of the molecule (toward the viewer) goes to the right, and down
    expect(turnPoint(turnedByHand(NO_TURN, { right: 0.3 }), [0, 0, 1])[0]).toBeGreaterThan(0);
    expect(turnPoint(turnedByHand(NO_TURN, { down: 0.3 }), [0, 0, 1])[1]).toBeLessThan(0);
    // counterclockwise in the page: what pointed right now points up a little
    expect(turnPoint(turnedByHand(NO_TURN, { inPage: 0.3 }), [1, 0, 0])[1]).toBeGreaterThan(0);
    let hand = NO_TURN;
    for (let i = 0; i < 2000; i++) hand = turnedByHand(hand, { right: 0.013 * Math.sin(i), down: 0.011 * Math.cos(i * 0.7), inPage: i % 50 ? 0 : 0.26 });
    expect(isRotation(hand)).toBe(true);
  });
  it('have six standard sides, counted from the view the molecule started in', () => {
    expect(STANDARD_VIEWS.map((v) => v.label)).toEqual(['Front', 'Back', 'Left', 'Right', 'Top', 'Bottom']);
    expect(STANDARD_VIEWS.every((v) => isRotation(v.turn) && standardViewOf(v.turn) === v.id)).toBe(true);
    const side = (id: string): Turn => STANDARD_VIEWS.find((v) => v.id === id)!.turn;
    // from the left, the left side faces the viewer; from above, the top does
    expect(turnPoint(side('left'), [-1, 0, 0])[2]).toBeCloseTo(1);
    expect(turnPoint(side('right'), [1, 0, 0])[2]).toBeCloseTo(1);
    expect(turnPoint(side('top'), [0, 1, 0])[2]).toBeCloseTo(1);
    expect(turnPoint(side('bottom'), [0, -1, 0])[2]).toBeCloseTo(1);
    expect(turnPoint(side('back'), [0, 0, -1])[2]).toBeCloseTo(1);
    expect(standardViewOf(turnedByHand(NO_TURN, { right: 0.2 }))).toBeNull();
  });
  it('stand a membrane protein upright in the band that was found, and keep it upright while it is turned', () => {
    const model = readMoleculeFile({ name: 'barrel.pdb', text: BARREL_PDB }).model;
    const slab = findMembrane(model);
    expect(membraneIsWeak(slab)).toBe(false);
    const start = membraneView(model, slab);
    expect(Math.abs(turnPoint(start.turn, slab.normal)[1])).toBeCloseTo(1);
    let hand = NO_TURN;
    for (let i = 0; i < 40; i++) hand = turnedByHand(hand, { right: 0.21, down: 0.4, inPage: 0.3 }, true);
    expect(Math.abs(turnPoint(handView(start, hand).turn, slab.normal)[1])).toBeCloseTo(1);
    // seen from above, it still turns about the same direction of the molecule
    const fromAbove = turnedByHand(STANDARD_VIEWS.find((v) => v.id === 'top')!.turn, { right: 0.5 }, true);
    expect(Math.abs(turnPoint(handView(start, fromAbove).turn, slab.normal)[2])).toBeCloseTo(1);
    expect(membraneIsWeak({ score: 10, rivalScore: 9.5 })).toBe(true);
    expect(membraneIsWeak({ score: 0, rivalScore: null })).toBe(true);
    expect(membraneIsWeak({ score: 10, rivalScore: null })).toBe(false);
  });
});

describe('the place of the picture, worked out before it is drawn', () => {
  it('is the place the drawing method gives it, from any side, by width or by scale, with or without ions', () => {
    const cases: { name: string; text: string; assembly?: string }[] = [
      { name: 'made-up.pdb', text: TEXT },
      { name: 'pair.pdb', text: PAIR_PDB, assembly: '1' },
    ];
    for (const c of cases) {
      const file = read(c.name, c.text);
      const base = paramsForStructure(file, defaultMoleculeParams(file), c.assembly);
      const shown = shownStructure(file.model, c.assembly);
      const start = orientView(shown);
      const variants: MoleculePartParams[] = [
        { ...base, view: start },
        { ...base, view: start, size: { mmPerAngstrom: 0.3712 } },
        { ...turned({ ...base, view: start }, { right: 0.7, down: -0.4, inPage: 0.2 }), ions: false },
        { ...hideGroup(turned({ ...base, view: start }, { right: 2.1 }), base.groups[1].id), size: { widthMm: 73.4567 } },
      ];
      for (const params of variants) {
        const drawn = drawMolecule(file.model, params).facts;
        const place = picturePlace(screenBox(sketchSource(shown, params), params.view), params.size);
        expect([place.widthMm, place.heightMm]).toEqual([drawn.widthMm, drawn.heightMm]);
        expect(place.scale).toBeCloseTo(drawn.frame.scale, 12);
        expect(place.left).toBeCloseTo(drawn.frame.left, 9);
        expect(place.top).toBeCloseTo(drawn.frame.top, 9);
      }
    }
  });
  it('keeps the scale or the width when the molecule is turned, and takes a width or a scale typed by the user', () => {
    const file = read();
    const params = defaultMoleculeParams(file);
    const source = sketchSource(file.model, params);
    const box = screenBox(source, params.view);
    const place = picturePlace(box, params.size);
    expect([mm3(place.widthMm), sizeKept(params.size)]).toEqual(['40.000', 'width']);
    // the same picture, kept the other way
    const byScale = sizeKeeping('scale', place);
    expect(sizeKept(byScale)).toBe('scale');
    expect(picturePlace(box, byScale)).toMatchObject({ widthMm: place.widthMm, heightMm: place.heightMm });
    expect(sizeKeeping('width', picturePlace(box, byScale))).toEqual({ widthMm: 40 });
    // a typed width gives that width in this view, whatever is kept
    expect(picturePlace(box, sizeForWidth(byScale, 55.5, box)).widthMm).toBe(55.5);
    expect(sizeForWidth(params.size, 55.5004, box)).toEqual({ widthMm: 55.5 });
    expect(picturePlace(box, sizeForScale(params.size, 0.5, box)).scale).toBeCloseTo(0.5, 3);
    expect(sizeForScale(byScale, 0.5, box)).toEqual({ mmPerAngstrom: 0.5 });
    expect(sizeForWidth(params.size, 0.2, box)).toEqual({ widthMm: 5 });
    // turned, a kept scale changes the width and a kept width changes the scale
    const side = handView(params.view, STANDARD_VIEWS.find((v) => v.id === 'left')!.turn);
    const sideBox = screenBox(source, side);
    expect(picturePlace(sideBox, byScale).scale).toBe(place.scale);
    expect(picturePlace(sideBox, byScale).widthMm).not.toBe(place.widthMm);
    expect(picturePlace(sideBox, params.size).widthMm).toBe(40);
    expect(picturePlace(sideBox, params.size).scale).not.toBeCloseTo(place.scale, 3);
    // the farthest atom is as far from the middle from every side: the preview keeps one size
    expect(sideBox.reach).toBeCloseTo(box.reach, 9);
    expect([mm3(12.34567), scale4(0.64532)]).toEqual(['12.346', '0.6453']);
  });
  it('shows the chains as lines in their group colors while a large molecule is turned', () => {
    const file = read();
    const params = hideGroup(defaultMoleculeParams(file), 'chain-B');
    const paths = sketchPaths(sketchSource(file.model, params), params.view);
    expect(paths.map((p) => p.color)).toEqual([params.groups[0].color]);
    // chain A has a stretch missing, so its line is broken there
    expect(paths[0].d.match(/M/g)!.length).toBeGreaterThan(1);
    expect(paths[0].d.match(/[ML]/g)!.length).toBe(chainRows(file.model)[0].residues);
    expect(sketchPaths(sketchSource(file.model, defaultMoleculeParams(file)), params.view)).toHaveLength(2);
  });
});

describe('what the dialog says about a file', () => {
  it('names the molecule after its file, counts the ions, and tells what was left out', () => {
    expect(['made-up.pdb', 'made-up.cif.gz', 'Made.Up.ent', '.pdb'].map(moleculeNameFromFile)).toEqual(['made-up', 'made-up', 'Made.Up', 'Molecule']);
    const file = read('wet.pdb', `${TEXT.replace(/END\n$/, '')}HETATM 9001  O   HOH A 901      10.000  10.000  10.000  1.00 20.00           O  \nHETATM 9002  O   HOH A 902      12.000  10.000  10.000  1.00 20.00           O  \nATOM   9003  H   ALA A   1      11.000  10.000  10.000  1.00 20.00           H  \nEND\n`);
    expect(ionCount(file.model)).toBe(1);
    expect(readerNotes(file.model)[0]).toBe('Not read: 2 water atoms and 1 hydrogen.');
    expect(readerNotes(read().model).filter((n) => n.startsWith('Not read'))).toEqual([]);
  });
  it('gives the source and license of a new molecule in the words the project will use', () => {
    const file = read();
    const { ws, params } = project(file);
    const before = describeNewMolecule(file.source, params);
    const after = describePart(ws, partOf(ws));
    expect([before.credit, before.license]).toEqual([after.credit, after.license]);
    expect(before.license).toBe('The file gives no ID, so the license is not known. Check it before publishing');
  });
});

describe('a molecule put on a figure page', () => {
  it('is a drawing the size of its picture, in a panel that just holds it with its letter', () => {
    const file = read();
    const params = defaultMoleculeParams(file);
    const drawn = drawMolecule(file.model, params);
    method.draws = 0;
    const ws = withPanel(figure(), { file, params, name: '  ', drawn });
    // the picture the preview drew is the one that is stored
    expect(method.draws).toBe(0);
    const page = ws.illustrations![0];
    expect(page).toMatchObject({ id: 'ill', name: 'made-up', widthMm: drawn.facts.widthMm, heightMm: drawn.facts.heightMm });
    expect(partOf(ws)).toMatchObject({ name: 'made-up', place: { xMm: page.widthMm / 2, yMm: page.heightMm / 2 } });
    expect(kinds(ws)).toEqual(['drawing', 'file', 'structure']);
    const panel = panelOf(ws);
    expect(panel.widthMm).toBe(40);
    expect(panel.heightMm).toBeGreaterThan(page.heightMm);
    expect(panel.heightMm - page.heightMm).toBeLessThan(8);
    expect(checkFigure(ws, 'L').filter((i) => i.severity !== 'note')).toEqual([]);
    expect(moleculeOfPanel(ws, panel)).toMatchObject({ illustration: { id: 'ill' }, part: { id: 'part-1' } });
    expect(moleculeOfPanel(ws, { content: undefined })).toBeNull();
    expect(sceneOf(ws)).toContain('"role":"illustration-part"');
    // a name of the user's own
    expect(withNewMolecule(figure(), 'x', { file, params, name: ' My channel ', drawn }).illustrations![0].parts[0].name).toBe('My channel');
  });
  it('can be made as a picture only: the project then never holds the structure or the file', () => {
    const file = read();
    const params = defaultMoleculeParams(file);
    const ws = withPanel(figure(), { file, params, name: '', pictureOnly: true });
    expect(kinds(ws)).toEqual(['drawing']);
    expect(partOf(ws).source).toMatchObject({ pictureOnly: true, fileName: 'made-up.pdb', fileHash: file.source.fileHash });
    expect(checkFigure(ws, 'L').map((i) => `${i.severity} ${i.code}`).filter((c) => c.includes('molecule'))).toEqual(['note molecule_picture_only']);
    expect(sceneOf(ws)).toBe(sceneOf(withPanel(figure(), { file, params, name: '' })));
  });
  it('is saved and opened again with the same picture, without anything being drawn', () => {
    const { ws } = project();
    method.forbidden = true;
    const opened = readProjectBytes(packWorkspace(ws)).workspace;
    expect(JSON.parse(JSON.stringify(opened.illustrations))).toEqual(JSON.parse(JSON.stringify(ws.illustrations)));
    expect(opened.assets).toEqual(ws.assets);
    expect(sceneOf(opened)).toBe(sceneOf(ws));
    // and it can be changed again from what was saved
    method.forbidden = false;
    expect(withMoleculeEdit(opened, AT, { params: { ...partOf(opened).params, ions: false }, name: 'made-up', pictureOnly: false }).redrawn).toBe(true);
  });
  it('is exported to PDF as line art and to PNG inside its panel, also after it was saved and opened again', () => {
    const { ws } = project();
    const opened = readProjectBytes(packWorkspace(ws)).workspace;
    method.forbidden = true;
    const scene = buildLayoutScene(opened.layouts[0], opened);
    const pdf = Buffer.from(exportSceneToPdf(scene)).toString('latin1');
    expect(pdf.startsWith('%PDF-')).toBe(true);
    expect(pdf).not.toContain('/Subtype /Image');
    expect(pdf).toBe(Buffer.from(exportSceneToPdf(buildLayoutScene(ws.layouts[0], ws))).toString('latin1'));
    // the PNG has the molecule's colors inside the panel and none outside it
    const { width, height, rgba } = decodePng(exportSceneToPng(scene, { dpi: 150 }));
    const mm = width / opened.layouts[0].widthMm;
    const panel = panelOf(opened);
    let inside = 0;
    let outside = 0;
    for (let y = 0; y < height; y++)
      for (let x = 0; x < width; x++) {
        const o = (y * width + x) * 4;
        if (Math.max(rgba[o], rgba[o + 1], rgba[o + 2]) - Math.min(rgba[o], rgba[o + 1], rgba[o + 2]) <= 30) continue;
        const within = x >= panel.xMm * mm - 1 && x <= (panel.xMm + panel.widthMm) * mm + 1 && y >= panel.yMm * mm - 1 && y <= (panel.yMm + panel.heightMm) * mm + 1;
        if (within) inside++;
        else outside++;
      }
    expect(inside / (mm * mm)).toBeGreaterThan(100);
    expect(outside).toBe(0);
  });
  it('keeps its structure, file and picture when unused pictures are removed', () => {
    const { ws } = project();
    const stray = { id: 'stray', name: 'old.png', mimeType: 'image/png', data: 'iVBORw0KGgo=', byteLength: 8 };
    const unused = unusedPictures({ ...ws, assets: [...ws.assets!, stray] });
    expect([...unused.ids]).toEqual(['stray']);
    // also the picture of a state, and a structure kept for a picture-only molecule's neighbor
    expect([...unusedPictures(keepPictureOnly(ws, 'ill', 'part-1')).ids]).toEqual([]);
  });
});

describe('the cut-away', () => {
  it('is kept to whole percent with its sides in order, and leaves out what says nothing', () => {
    const { params } = project();
    expect(withCut(params, { depth: 0.5 }).cut).toEqual({ depth: 0.5 });
    expect(withCut(params, { depth: 0.337, left: 0.8, right: 0.2, top: 0.1, bottom: 1 }).cut).toEqual({ depth: 0.34, left: 0.2, right: 0.8, top: 0.1, bottom: 1 });
    expect(withCut(params, { depth: 3, left: -1, right: 2, top: 0, bottom: 1, shape: 'box', chains: [] }).cut).toEqual({ depth: 1 });
    expect(withCut(params, { depth: 0.4, shape: 'oval', waist: 0.5, chains: ['A'] }).cut).toEqual({ depth: 0.4, shape: 'oval', chains: ['A'] });
    expect(withCut(params, { depth: 0.4, shape: 'hourglass', waist: 0.3 }).cut).toEqual({ depth: 0.4, shape: 'hourglass' });
    expect(withCut(params, { depth: 0.4, shape: 'hourglass', waist: 0.01 }).cut).toEqual({ depth: 0.4, shape: 'hourglass', waist: 0.05 });
    expect(withCut(params, { depth: 0.4, shape: 'candlestick', waist: 0.2, half: 'top' }).cut).toEqual({ depth: 0.4, shape: 'candlestick', waist: 0.2, half: 'top' });
    // half a box is a box
    expect(withCut(params, { depth: 0.4, shape: 'box', half: 'bottom' }).cut).toEqual({ depth: 0.4 });
    const without = withCut(withCut(params, { depth: 0.4 }), null);
    expect('cut' in without).toBe(false);
    expect(without).toEqual(params);
  });

  it('begins as an hourglass around the ions of a pore, as deep as they lie, and as an oval in a molecule without ions', () => {
    const pore = read('pore.pdb', PORE_PDB);
    const params = defaultMoleculeParams(pore);
    const shown = shownStructure(pore.model, params.assembly);
    const cut = startCut(shown, params);
    expect(cut.shape).toBe('hourglass');
    // one chain only: there is nothing to choose
    expect(cut.chains).toBeUndefined();
    expect(cut.depth).toBeGreaterThan(0.4);
    expect(cut.depth).toBeLessThan(0.6);
    // the ions are on the axis of the barrel: the window is around the middle
    expect((cut.left! + cut.right!) / 2).toBeCloseTo(0.5, 1);
    expect(((cut.top ?? 0) + (cut.bottom ?? 1)) / 2).toBeCloseTo(0.5, 1);
    expect(cut.right! - cut.left!).toBeGreaterThan(0.2);
    expect(cut.right! - cut.left!).toBeLessThan(0.5);
    expect(withCut(params, cut).cut).toEqual(cut);

    const two = read();
    const start = defaultMoleculeParams(two);
    const plain = startCut(shownStructure(two.model, undefined), start);
    // two chains: the window is in the larger one, which has no ion inside it here or is opened as an oval
    expect(plain.chains).toEqual(['A']);
    expect(['oval', 'hourglass']).toContain(plain.shape);
    expect(startCut(shownStructure(two.model, undefined), hideGroup(start, 'chain-A')).chains).toEqual(['B']);
    expect(startCut(shownStructure(read('barrel.pdb', BARREL_PDB).model, undefined), defaultMoleculeParams(read('barrel.pdb', BARREL_PDB)))).toMatchObject({ depth: 0.5, shape: 'oval' });
  });

  it('can be put through the middle of the ions, those inside the window first', () => {
    const file = read('pore.pdb', PORE_PDB);
    const params = defaultMoleculeParams(file);
    const shown = shownStructure(file.model, params.assembly);
    const facts = cutFacts(shown, params.view);
    // a barrel is about as deep as it is wide, and its ions are on its axis
    expect(facts.deepAngstrom).toBeGreaterThan(15);
    expect(facts.throughIons).toBeGreaterThan(0.4);
    expect(facts.throughIons).toBeLessThan(0.6);
    expect(cutFacts(shown, turned(params, { right: 0.7, down: 0.3 }).view).throughIons).toBeGreaterThan(0.3);
    // a window that holds no ion: all of them count again
    expect(cutFacts(shown, params.view, { depth: 0.2, left: 0, right: 0.05, top: 0, bottom: 0.05 }).throughIons).toBe(facts.throughIons);
    expect(cutFacts(shownStructure(read('barrel.pdb', BARREL_PDB).model, undefined), params.view).throughIons).toBeNull();
  });

  it('is drawn when it is set in the dialog, and goes again when it is taken away there', () => {
    const { ws } = project(read('pore.pdb', PORE_PDB));
    const before = partOf(ws);
    const window = { depth: 0.5, left: 0.3, right: 0.7, top: 0.2, bottom: 0.8, shape: 'hourglass' as const };
    const cut = withMoleculeEdit(ws, AT, { params: withCut(before.params, window), name: before.name, pictureOnly: false });
    expect(cut).toMatchObject({ changed: true, redrawn: true });
    expect(partOf(cut.workspace).params.cut).toEqual(window);
    expect(partOf(cut.workspace).drawing.assetId).not.toBe(before.drawing.assetId);
    // the size of the picture, and so its panel, stay as they were
    expect([partOf(cut.workspace).drawing.widthMm, partOf(cut.workspace).drawing.heightMm]).toEqual([before.drawing.widthMm, before.drawing.heightMm]);
    expect(panelOf(cut.workspace)).toEqual(panelOf(ws));
    expect(describePart(cut.workspace, partOf(cut.workspace)).changes.join(' ')).toContain('Cut open to show the inside: all chains, the front 50% of the depth of the molecule, in an hourglass-shaped window (30% to 70% of the width, 20% to 80% of the height)');
    expect(checkFigure(cut.workspace, 'L').filter((i) => i.severity !== 'note')).toEqual([]);
    const back = withMoleculeEdit(cut.workspace, AT, { params: withCut(partOf(cut.workspace).params, null), name: before.name, pictureOnly: false });
    expect(back).toMatchObject({ changed: true, redrawn: true });
    expect(partOf(back.workspace).params.cut).toBeUndefined();
    expect(partOf(back.workspace).drawing.inputsHash).toBe(before.drawing.inputsHash);
    expect(describePart(back.workspace, partOf(back.workspace)).changes.join(' ')).not.toContain('Cut open');
  });
});

describe('a molecule changed in the dialog', () => {
  it('is left alone when nothing was changed, and not drawn when only its name was', () => {
    const { ws } = project();
    method.forbidden = true;
    const same = withMoleculeEdit(ws, AT, { params: partOf(ws).params, name: 'made-up', pictureOnly: false });
    expect(same).toEqual({ workspace: ws, changed: false, redrawn: false });
    expect(same.workspace).toBe(ws);
    const named = withMoleculeEdit(ws, AT, { params: changeGroup(partOf(ws).params, 'chain-A', { name: 'Pore' }), name: 'Channel', pictureOnly: false });
    expect(named).toMatchObject({ changed: true, redrawn: false });
    expect(partOf(named.workspace)).toMatchObject({ name: 'Channel', drawing: partOf(ws).drawing });
    expect(named.workspace.illustrations![0].name).toBe('Channel');
    expect(partOf(named.workspace).params.groups[0].name).toBe('Pore');
    expect(withMoleculeName(ws, AT, ' Channel ').illustrations![0]).toMatchObject({ name: 'Channel', parts: [{ name: 'Channel' }] });
    expect(withMoleculeName(ws, AT, '  ')).toBe(ws);
  });
  it('is drawn again when a setting of the picture changed, and its page and panel stay as they are', () => {
    const { ws } = project();
    const params = turned(changeAllGroups(partOf(ws).params, { detail: 16, foldLayer: 'cylinders' }), { right: 1.3, down: 0.4 });
    method.draws = 0;
    const out = withMoleculeEdit(ws, AT, { params, name: 'made-up', pictureOnly: false });
    expect(out).toMatchObject({ changed: true, redrawn: true });
    expect(method.draws).toBe(1);
    const next = out.workspace;
    // the picture has another size now; the page never changes by itself, and the panel and the figure with it
    expect(partOf(next).drawing.heightMm).not.toBe(partOf(ws).drawing.heightMm);
    const [page, was] = [next.illustrations![0], ws.illustrations![0]];
    expect([page.widthMm, page.heightMm]).toEqual([was.widthMm, was.heightMm]);
    // (a turned molecule turns about its own middle, so the middle of its picture is not where it was)
    expect(Math.hypot(partOf(next).place.xMm - partOf(ws).place.xMm, partOf(next).place.yMm - partOf(ws).place.yMm)).toBeLessThan(3);
    expect(panelOf(next)).toEqual(panelOf(ws));
    expect(next.layouts).toBe(ws.layouts);
    expect(kinds(next)).toEqual(['drawing', 'file', 'structure']);
    // the turned picture reaches a little over its page and panel now: Check Project says so, nothing else
    expect(checkFigure(next, 'L').filter((i) => i.severity !== 'note').map((i) => i.code)).toEqual(['outside_panel']);
    // the picture the preview drew is taken as it is
    method.draws = 0;
    const drawn = drawMolecule(readMoleculeFile({ name: 'made-up.pdb', text: TEXT }).model, params);
    method.draws = 0;
    expect(sceneOf(withMoleculeEdit(ws, AT, { params, name: 'made-up', drawn, pictureOnly: false }).workspace)).toBe(sceneOf(next));
    expect(method.draws).toBe(0);
  });
  it('leaves a panel as it is whatever size the picture gets: larger than it needs, or too small for it', () => {
    const { ws } = project();
    const sized = (w: number, h: number): SigCurveWorkspace => ({ ...ws, layouts: ws.layouts.map((l) => ({ ...l, panels: l.panels.map((p) => ({ ...p, widthMm: w, heightMm: h })) })) });
    const wider: MoleculePartParams = { ...partOf(ws).params, size: { widthMm: 60 } };
    const roomy = withMoleculeEdit(sized(90, 70), AT, { params: wider, name: 'made-up', pictureOnly: false }).workspace;
    expect([panelOf(roomy).widthMm, panelOf(roomy).heightMm]).toEqual([90, 70]);
    const tight = withMoleculeEdit(sized(45, 70), AT, { params: wider, name: 'made-up', pictureOnly: false }).workspace;
    expect([panelOf(tight).widthMm, panelOf(tight).heightMm]).toEqual([45, 70]);
    expect(partOf(tight).drawing.widthMm).toBeCloseTo(60, 3);
    // the page of the drawing is as it was, and the molecule where it was
    const [page, was] = [tight.illustrations![0], ws.illustrations![0]];
    expect([page.widthMm, page.heightMm]).toEqual([was.widthMm, was.heightMm]);
    expect(partOf(tight).place).toEqual(partOf(ws).place);
    // the larger picture reaches over the page, which is told once
    expect(outgrewPage(was, page)).toBe('made-up');
    expect(overPage(tight, 'ill', ['part-1'])).toBe(true);
    expect(overPage(ws, 'ill', ['part-1'])).toBe(false);
    // not again for a change that leaves it over the edge, nor when it gets smaller, nor when the user changed the page with it
    const still = withMoleculeEdit(tight, AT, { params: { ...wider, size: { widthMm: 70 } }, name: 'made-up', pictureOnly: false }).workspace;
    expect(outgrewPage(page, still.illustrations![0])).toBeNull();
    expect(outgrewPage(page, was)).toBeNull();
    expect(outgrewPage(was, { ...page, widthMm: 200, heightMm: 200 })).toBeNull();
    expect(outgrewPage(was, was)).toBeNull();
    // "Fit panel to the picture" brings it to the picture's size, on the user's word
    const fitted = fitPanelToPicture(roomy.layouts[0], 'mol', partOf(roomy).drawing);
    expect(fitted.panels[0]).toMatchObject(illustrationPanelSize(roomy.layouts[0], partOf(roomy).drawing));
  });
  it('leaves the figure as it is when the picture becomes much larger; "Fit panel to the picture" makes the figure taller', () => {
    const { ws } = project();
    const page = ws.layouts[0];
    expect(page.heightMm).toBe(120);
    // a picture much larger than the panel and the figure: neither changes by itself
    const large: MoleculePartParams = { ...partOf(ws).params, size: { widthMm: 170 } };
    const next = withMoleculeEdit(ws, AT, { params: large, name: 'made-up', pictureOnly: false }).workspace;
    expect(partOf(next).drawing.widthMm).toBeCloseTo(170, 3);
    expect(next.layouts).toBe(ws.layouts);
    // "Fit panel to the picture", on the user's word, makes the panel hold the picture and the figure hold the panel
    const held = fitPanelToPicture(next.layouts[0], 'mol', partOf(next).drawing);
    expect(held.panels[0].yMm + held.panels[0].heightMm).toBeGreaterThan(120 - page.marginMm.bottom);
    expect(held.heightMm).toBeGreaterThan(120);
    expect(held.heightMm).toBeGreaterThanOrEqual(held.panels[0].yMm + held.panels[0].heightMm + page.marginMm.bottom);
    // on a short figure too; a panel that is not on the page does nothing
    const short = { ...next.layouts[0], heightMm: 40, panels: next.layouts[0].panels.map((p) => ({ ...p, heightMm: 20 })) };
    const fitted = fitPanelToPicture(short, 'mol', partOf(next).drawing);
    expect(fitted.heightMm).toBeGreaterThanOrEqual(fitted.panels[0].yMm + fitted.panels[0].heightMm + page.marginMm.bottom);
    expect(pageHoldingPanel(short, 'not-there')).toBe(short);
    expect(pageHoldingPanel(page, 'mol')).toBe(page);
  });
  it('reads another model of its file when the dialog has read it', () => {
    const text = TWO_MODELS_PDB;
    const { ws } = project(read('two.pdb', text));
    const second = readMoleculeFile({ name: 'two.pdb', text }, { model: 2 });
    const params = paramsForStructure(second, partOf(ws).params, undefined);
    expect(params).toMatchObject({ model: 2, structureAssetId: second.structure.id });
    const next = withMoleculeEdit(ws, AT, { params, name: 'two', read: second, pictureOnly: false }).workspace;
    expect(partOf(next).params.model).toBe(2);
    expect(kinds(next)).toEqual(['drawing', 'file', 'structure']);
  });
  it('kept as a picture only, takes its file again for a change and lets it go afterward', () => {
    const { ws } = project();
    const only = keepPictureOnly(ws, 'ill', 'part-1');
    const bytes = new TextEncoder().encode(TEXT);
    const file = read();
    const params: MoleculePartParams = { ...partOf(only).params, ions: false };
    expect(() => withMoleculeEdit(only, AT, { params, name: 'made-up', pictureOnly: true })).toThrow('Link its file again');
    expect(() => withMoleculeEdit(only, AT, { params, name: 'made-up', pictureOnly: true, link: { name: 'other.pdb', bytes: new TextEncoder().encode(TEXT.replace('20.00', '21.00')) } })).toThrow('This is not the file the molecule was made from (made-up.pdb)');
    const out = withMoleculeEdit(only, AT, { params, name: 'made-up', pictureOnly: true, read: file, link: { name: 'made-up.pdb', bytes } });
    expect(out).toMatchObject({ changed: true, redrawn: true });
    expect(kinds(out.workspace)).toEqual(['drawing']);
    expect(partOf(out.workspace).source.pictureOnly).toBe(true);
    expect(partOf(out.workspace).drawing.assetId).not.toBe(partOf(only).drawing.assetId);
    // opened with its file and closed again without a change: nothing to undo
    expect(withMoleculeEdit(only, AT, { params: partOf(only).params, name: 'made-up', pictureOnly: true, read: file, link: { name: 'made-up.pdb', bytes } })).toMatchObject({ workspace: only, changed: false });
    // the box unticked: the structure and the file are in the project again
    const kept = withMoleculeEdit(only, AT, { params: partOf(only).params, name: 'made-up', pictureOnly: false, read: file, link: { name: 'made-up.pdb', bytes } });
    expect(kept).toMatchObject({ changed: true, redrawn: false });
    expect(partOf(kept.workspace)).toEqual(partOf(ws));
    expect(kinds(kept.workspace)).toEqual(['drawing', 'file', 'structure']);
  });
  it('gets a picture by the current method when asked', () => {
    const { ws } = project();
    const old = structuredClone(ws);
    partOf(old).drawing.version = 0;
    expect(describePart(old, partOf(old)).olderMethod).toBe(true);
    const updated = withUpdatedDrawing(old, AT);
    expect(describePart(updated, partOf(updated)).olderMethod).toBe(false);
    expect(sceneOf(updated)).toBe(sceneOf(ws));
    expect(withUpdatedDrawing(ws, { illustrationId: 'ill', partId: 'none' })).toBe(ws);
  });
});
