/** A library item as a file: saved from one project, placed in another, credited in the legend, and its license checked. */
import { describe, expect, it } from 'vitest';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import {
  addArtwork,
  artworkToShapes,
  changeArtworkTerms,
  parseSvgDiagram,
  addDrawnPart,
  addIllustration,
  addMolecule,
  attachPart,
  buildLayoutScene,
  createDefaultLayoutSpec,
  createEmptyWorkspace,
  defaultMoleculeParams,
  defaultPart,
  libraryItemFromParts,
  placeLibraryItem,
  readMoleculeFile,
  type MoleculePart,
  type SigCurveWorkspace,
} from '@sigcurve/stat-core';
import {
  LIBRARY_ITEM_EXTENSION,
  LIBRARY_ITEM_MIME,
  buildFigureSourceData,
  checkFigure,
  decodePng,
  exportSceneToEps,
  exportSceneToPdf,
  exportSceneToPng,
  describePanelSource,
  draftFigureLegend,
  exportSceneToSvg,
  libraryItemPreviewSvg,
  packLibraryItem,
  packWorkspace,
  panelSourceLines,
  readLibraryItemBytes,
  readLibraryItemSummary,
  readProjectBytes,
} from '../src/index.js';
import { pdbText, smallScene } from '../../stat-core/test/support/made-up-structures.js';

const NOW = '2026-12-31T08:00:00.000Z';

/** A project whose drawing has a molecule, a membrane, and a label fixed to a residue. */
function project(): SigCurveWorkspace {
  const layout = createDefaultLayoutSpec({ id: 'L', name: 'Figure 1', journalPreset: 'nature-2col', widthMm: 174, heightMm: 80 });
  layout.panels = [{ id: 'one', plotId: '', xMm: 5, yMm: 5, widthMm: 80, heightMm: 70, content: { kind: 'illustration', illustrationId: 'ill' } }];
  const empty = addIllustration({ ...createEmptyWorkspace({ id: 'ws', name: 'Paper', now: '2026-01-01T00:00:00Z' }), layouts: [layout] }, { id: 'ill', name: 'Scheme', widthMm: 80, heightMm: 70 });
  const read = readMoleculeFile({ name: 'made-up.pdb', text: pdbText(smallScene()) });
  let ws = addMolecule(empty, 'ill', read, defaultMoleculeParams(read, { widthMm: 30 })).workspace;
  ws = addDrawnPart(ws, 'ill', defaultPart('membrane', [40, 55])).workspace;
  const label = addDrawnPart(ws, 'ill', { ...defaultPart('label', [66, 12]), params: { text: 'Gate' } });
  return attachPart(label.workspace, 'ill', label.partId, { hostId: 'part-1', anchor: { kind: 'residue', chainId: 'A', number: 10 } });
}
/** Another project with an empty drawing in one panel. */
function otherProject(): SigCurveWorkspace {
  const layout = createDefaultLayoutSpec({ id: 'L', name: 'Figure 1', journalPreset: 'nature-2col', widthMm: 174, heightMm: 120 });
  layout.panels = [{ id: 'p', plotId: '', xMm: 5, yMm: 5, widthMm: 120, heightMm: 100, content: { kind: 'illustration', illustrationId: 'other' } }];
  return addIllustration({ ...createEmptyWorkspace({ id: 'ws2', name: 'Another paper', now: '2026-01-01T00:00:00Z' }), layouts: [layout] }, { id: 'other', name: 'Model', widthMm: 120, heightMm: 100 });
}
const saved = (more: { source?: string; license?: string; credit?: string } = {}) => {
  const { item, assets } = libraryItemFromParts(project(), 'ill', undefined, { name: 'Channel in its membrane', keywords: ['pore'], now: NOW, ...more });
  return { item, assets, bytes: packLibraryItem({ item, assets }) };
};

describe('the file of a library item', () => {
  it('holds the item, a picture of it and the bytes of its assets, and reads back as it was', () => {
    const { item, assets, bytes } = saved({ credit: 'Made-up Lab', license: 'CC BY 4.0' });
    expect(LIBRARY_ITEM_EXTENSION).toBe('.pwitem');
    const files = unzipSync(bytes);
    const names = Object.keys(files);
    expect(names.slice(0, 3)).toEqual(['mimetype', 'item.json', 'preview.svg']);
    expect(strFromU8(files.mimetype!)).toBe(LIBRARY_ITEM_MIME);
    expect(names.filter((n) => n.startsWith('assets/')).length).toBe(assets.length);
    // the list of parts holds no bytes
    const json = strFromU8(files['item.json']!);
    for (const a of assets) expect(json.includes(a.data.slice(0, 200))).toBe(false);
    // the picture is the drawing as the figure draws it
    const preview = strFromU8(files['preview.svg']!);
    expect(preview.startsWith('<svg')).toBe(true);
    expect(preview).toContain('Gate');
    expect(preview).toBe(libraryItemPreviewSvg(item, assets));
    // the same item gives the same bytes
    expect(Buffer.from(packLibraryItem({ item, assets })).equals(Buffer.from(bytes))).toBe(true);
    const back = readLibraryItemBytes(bytes);
    expect(back.item).toEqual(item);
    expect(back.assets.map((a) => [a.id, a.data])).toEqual(assets.map((a) => [a.id, a.data]));
    expect(back.preview).toBe(preview);
    // a list reads its line and its picture without the assets
    const summary = readLibraryItemSummary(bytes);
    expect(summary.entry).toMatchObject({ id: item.id, name: 'Channel in its membrane', keywords: ['pore'], holds: '1 molecule, 1 membrane, 1 label', license: 'CC BY 4.0', credit: 'Made-up Lab' });
    expect(summary.preview).toBe(preview);
  });

  it('is placed in another project, and that project opens with nothing else at hand', () => {
    const { bytes } = saved();
    const read = readLibraryItemBytes(bytes);
    const placed = placeLibraryItem(otherProject(), 'other', read.item, read.assets);
    // saved as a project file and opened again: only the file is needed
    const opened = readProjectBytes(packWorkspace(placed.workspace));
    expect(opened.missingAssets).toEqual([]);
    const d = opened.workspace.illustrations![0]!;
    expect(d.parts.map((p) => p.type)).toEqual(['molecule', 'membrane', 'label']);
    expect(d.parts.every((p) => p.libraryRef?.name === 'Channel in its membrane')).toBe(true);
    const svg = exportSceneToSvg(buildLayoutScene(opened.workspace.layouts[0]!, opened.workspace));
    expect(svg).toContain('Gate');
    expect(svg).not.toContain('Picture missing');
    expect(svg.match(/<path/g)!.length).toBeGreaterThan(20);
    // the molecule can still be traced to its file
    const src = describePanelSource(opened.workspace, 'L', 'p')!;
    expect(src.origins!.map((o) => o.fileName)).toEqual(['made-up.pdb']);
    expect(src.art).toEqual([{ name: 'Channel in its membrane', from: 'library', warning: '' }]);
    expect(panelSourceLines(src).filter((l) => l.label === 'Art').map((l) => l.text)).toEqual(['Channel in its membrane, placed from the library.']);
    expect(checkFigure(opened.workspace, 'L').filter((i) => i.code === 'art_license_limits')).toEqual([]);
    const molecule = d.parts[0] as MoleculePart;
    expect(opened.workspace.assets!.some((a) => a.id === molecule.drawing.assetId && a.data.length > 0)).toBe(true);
  });

  it('puts its credit line in the legend draft and its terms in the Source part and the workbook', () => {
    const { bytes } = saved({ source: 'A made-up art collection', license: 'CC BY 4.0', credit: 'Made-up Lab' });
    const read = readLibraryItemBytes(bytes);
    const ws = placeLibraryItem(otherProject(), 'other', read.item, read.assets).workspace;
    expect(draftFigureLegend(ws, 'L').panels[0]!.text).toBe('Illustration of made-up. Drawn from structure file made-up.pdb (chains A and B). Made-up Lab (CC BY 4.0).');
    const lines = panelSourceLines(describePanelSource(ws, 'L', 'p')!).map((l) => `${l.label}: ${l.text}`);
    expect(lines).toContain('Art: Channel in its membrane, placed from the library. Source: A made-up art collection. License: CC BY 4.0. Credit: Made-up Lab.');
    expect(lines.some((l) => l.startsWith('License: This license'))).toBe(false);
    const sheet = JSON.stringify(buildFigureSourceData(ws, 'L').workbook);
    expect(sheet).toContain('Art from the library');
    expect(sheet).toContain('A made-up art collection');
    expect(sheet).not.toContain('Check the license');
    expect(checkFigure(ws, 'L').some((i) => i.code === 'art_license_limits')).toBe(false);
  });

  it('warns when the license does not allow commercial use or changed versions', () => {
    const { bytes } = saved({ license: 'CC BY-NC-ND 4.0', credit: 'Made-up Lab' });
    const read = readLibraryItemBytes(bytes);
    const ws = placeLibraryItem(otherProject(), 'other', read.item, read.assets).workspace;
    const issue = checkFigure(ws, 'L').find((i) => i.code === 'art_license_limits')!;
    expect(issue).toMatchObject({ severity: 'warning', panelId: 'p', message: 'Panel a: the license of “Channel in its membrane” sets limits' });
    expect(issue.detail).toBe(
      'License: CC BY-NC-ND 4.0. This license does not allow commercial use, and many journals publish commercially: ask the journal, or use other art. This license does not allow changed versions: recoloring it, cutting it or converting it to shapes makes one.',
    );
    const check = panelSourceLines(describePanelSource(ws, 'L', 'p')!).find((l) => l.label === 'License' && l.tone === 'check')!;
    expect(check.text).toMatch(/does not allow commercial use/);
    expect(JSON.stringify(buildFigureSourceData(ws, 'L').workbook)).toContain('Check the license');
    expect(draftFigureLegend(ws, 'L').panels[0]!.text).toContain('Made-up Lab (CC BY-NC-ND 4.0).');
  });

  it('goes with art from a file: drawn in every kind of export, credited, and checked for its license', () => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="40mm" height="20mm" viewBox="0 0 200 100">
      <rect x="10" y="10" width="120" height="80" rx="12" fill="#7fb3d5"/>
      <path fill-rule="evenodd" fill="#1b4f72" d="M140 20 H190 V80 H140 Z M155 35 H175 V65 H155 Z"/>
      <text x="100" y="95" font-size="12" text-anchor="middle">Kinase</text>
    </svg>`;
    const art = addArtwork(otherProject(), 'other', { fileName: 'kinase.svg', drawing: parseSvgDiagram(svg).drawing }, { author: 'A. Maker' });
    // nothing stated about its license: a note, and the Source part says so
    const bare = checkFigure(art.workspace, 'L').find((i) => i.code === 'art_license_unknown')!;
    expect(bare).toMatchObject({ severity: 'note', message: 'Panel a: no license is stated for “kinase”' });
    expect(panelSourceLines(describePanelSource(art.workspace, 'L', 'p')!).map((l) => `${l.label}: ${l.text}`)).toContain('Art: kinase, art from the file kinase.svg. Made by: A. Maker. License: not stated.');
    const stated = changeArtworkTerms(art.workspace, 'other', 'part-1', { license: 'CC BY-ND 4.0', source: 'A made-up art collection' });
    expect(checkFigure(stated, 'L').some((i) => i.code === 'art_license_unknown')).toBe(false);
    expect(checkFigure(stated, 'L').find((i) => i.code === 'art_license_limits')!.detail).toMatch(/does not allow changed versions/);
    expect(draftFigureLegend(stated, 'L').panels[0]!.text).toBe('Illustration. kinase by A. Maker (CC BY-ND 4.0).');
    expect(JSON.stringify(buildFigureSourceData(stated, 'L').workbook)).toContain('Art from a file');
    // without its picture: an error, and an empty box in the figure
    const lost = checkFigure({ ...stated, assets: [] }, 'L').find((i) => i.code === 'art_picture_missing')!;
    expect(lost).toMatchObject({ severity: 'error', message: 'Panel a: the picture of “kinase” is missing' });
    // as art and taken apart into shapes, the figure is written in every format
    const apart = artworkToShapes(stated, 'other', 'part-1');
    for (const ws of [stated, apart.workspace]) {
      const scene = buildLayoutScene(ws.layouts[0]!, ws);
      const out = exportSceneToSvg(scene);
      expect(out).toContain('#7fb3d5');
      expect(out).toContain('evenodd');
      expect(out).toContain('Kinase');
      expect(exportSceneToPdf(scene).length).toBeGreaterThan(500);
      expect(exportSceneToEps(scene).length).toBeGreaterThan(500);
      // the body of the art is painted in the picture formats too
      const png = decodePng(exportSceneToPng(scene, { dpi: 150 }));
      let blue = 0;
      for (let i = 0; i + 2 < png.rgba.length; i += 4) if (Math.abs(png.rgba[i]! - 0x7f) < 12 && Math.abs(png.rgba[i + 1]! - 0xb3) < 12 && Math.abs(png.rgba[i + 2]! - 0xd5) < 12) blue += 1;
      // 24 by 16 mm at 150 dpi is about 13 000 pixels
      expect(blue).toBeGreaterThan(9000);
      expect(blue).toBeLessThan(15000);
    }
    // the legend credits the pieces as it credited the art
    expect(draftFigureLegend(apart.workspace, 'L').panels[0]!.text).toBe('Illustration. kinase by A. Maker (CC BY-ND 4.0).');
    expect(readProjectBytes(packWorkspace(apart.workspace)).workspace.illustrations).toEqual(apart.workspace.illustrations);
  });

  it('is refused in plain words when the file is something else, is damaged, or is not whole', () => {
    const { item, assets, bytes } = saved();
    expect(() => readLibraryItemBytes(strToU8('hello'))).toThrow('This file is not a Panelwise library item');
    expect(() => readLibraryItemBytes(zipSync({ 'workspace.json': strToU8('{}') }))).toThrow('This file is not a Panelwise library item');
    expect(() => readLibraryItemBytes(zipSync({ 'item.json': strToU8('{ not json') }))).toThrow(/damaged/);
    expect(() => readLibraryItemBytes(bytes.slice(0, bytes.length - 60))).toThrow(/cannot be read/);
    expect(() => readLibraryItemSummary(strToU8('hello'))).toThrow('This file is not a Panelwise library item');
    // the picture of the molecule was taken out of the file
    const files = unzipSync(bytes);
    const picture = (item.parts[0] as MoleculePart).drawing.assetId;
    const cut = Object.fromEntries(Object.entries(files).filter(([name]) => !name.includes(picture)));
    expect(Object.keys(cut).length).toBe(Object.keys(files).length - 1);
    expect(() => readLibraryItemBytes(zipSync(cut))).toThrow(/not whole/);
    // and it is not saved without it
    expect(() => packLibraryItem({ item, assets: assets.filter((a) => a.id !== picture) })).toThrow(/cannot be saved/);
  });
});
