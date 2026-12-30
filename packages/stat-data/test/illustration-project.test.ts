/** An illustration with a molecule in a project file, in the checks and texts of a figure, and in every export. */
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import {
  addIllustration,
  addMolecule,
  buildLayoutScene,
  createDefaultLayoutSpec,
  createEmptyWorkspace,
  defaultMoleculeParams,
  drawMolecule,
  readMoleculeFile,
  removeOriginalFile,
  storedDrawing,
  type MoleculePart,
  type SigCurveWorkspace,
  type VectorItem,
  type VectorPathItem,
} from '@sigcurve/stat-core';
import {
  buildDepositionPackage,
  buildFigureSourceData,
  checkFigure,
  checkProject,
  decodePng,
  decodeTiff,
  describePanelSource,
  draftFigureLegend,
  exportSceneToEps,
  exportSceneToPdf,
  exportSceneToPng,
  exportSceneToSvg,
  exportSceneToTiff,
  packWorkspace,
  packWorkspaceAsync,
  panelSourceLines,
  projectAssetPath,
  readProjectBytes,
  safeReadProjectBytes,
  safeReadProjectBytesAsync,
  serializeWorkspace,
} from '../src/index.js';
import { cifText, complex, largeComplex, pdbText, smallScene } from '../../stat-core/test/support/made-up-structures.js';
import { pdfPageContent } from './audit-fix-pdf-text.js';

/** The drawing method, made to fail where nothing may be drawn. */
const method = vi.hoisted(() => ({ forbidden: false }));
vi.mock('../../stat-core/src/structure/draw.js', async (original) => {
  const real = await original<typeof import('../../stat-core/src/structure/draw.js')>();
  const watched: typeof real.drawStructure = (...given) => {
    if (method.forbidden) throw new Error('drawn where nothing may be drawn');
    return real.drawStructure(...given);
  };
  return { ...real, drawStructure: watched };
});
beforeEach(() => {
  method.forbidden = false;
});

const CIF = cifText(complex()).replace('data_MADE', 'data_MADE\n_entry.id pdb_99999999');

function project(files: { name: string; text: string }[] = [{ name: 'made-up.pdb', text: pdbText(smallScene()) }]): SigCurveWorkspace {
  const layout = createDefaultLayoutSpec({ id: 'L', name: 'Figure 1', journalPreset: 'nature-2col', widthMm: 174, heightMm: 80 });
  layout.panels = [{ id: 'mol', plotId: '', xMm: 10, yMm: 10, widthMm: 62, heightMm: 64, content: { kind: 'illustration', illustrationId: 'ill' } }];
  let ws = addIllustration({ ...createEmptyWorkspace({ id: 'ws', name: 'Paper', now: '2026-01-01T00:00:00Z' }), layouts: [layout] }, { id: 'ill', name: 'Scheme', widthMm: 60, heightMm: 55 });
  for (const f of files) {
    const read = readMoleculeFile(f);
    ws = addMolecule(ws, 'ill', read, defaultMoleculeParams(read, { widthMm: 40 })).workspace;
  }
  return ws;
}
const partOf = (ws: SigCurveWorkspace, i = 0): MoleculePart => ws.illustrations![0].parts[i];
const picture = (ws: SigCurveWorkspace) => ws.assets!.find((a) => a.id === partOf(ws).drawing.assetId)!;
const without = (ws: SigCurveWorkspace, kind: string): SigCurveWorkspace => ({ ...ws, assets: ws.assets!.filter((a) => !a.id.startsWith(kind)) });
const plain = (v: unknown): unknown => JSON.parse(JSON.stringify(v));

describe('in a project file', () => {
  it('comes back with the same picture, without anything being drawn', async () => {
    const ws = project();
    method.forbidden = true;
    const bytes = packWorkspace(ws);
    const files = unzipSync(bytes);
    const json = JSON.parse(strFromU8(files['workspace.json']));
    expect(json.schemaVersion).toBe('1.1.0');
    expect(json.assets.every((a: { data: string }) => a.data === '')).toBe(true);
    const saved = files[projectAssetPath(picture(ws))];
    expect(Buffer.from(saved).toString('base64')).toBe(picture(ws).data);

    const before = JSON.stringify(buildLayoutScene(ws.layouts[0], ws));
    for (const back of [readProjectBytes(bytes).workspace, (await safeReadProjectBytesAsync(await packWorkspaceAsync(ws))) as never, safeReadProjectBytes(bytes) as never] as unknown[]) {
      const opened = ('data' in (back as object) ? (back as { data: SigCurveWorkspace }).data : back) as SigCurveWorkspace;
      expect(plain(opened.illustrations)).toEqual(plain(ws.illustrations));
      expect(opened.assets).toEqual(ws.assets);
      expect(JSON.stringify(buildLayoutScene(opened.layouts[0], opened))).toBe(before);
      expect(Buffer.from(packWorkspace(opened)).equals(Buffer.from(bytes))).toBe(true);
    }
  });

  it('opens without the original file', () => {
    const ws = removeOriginalFile(project(), partOf(project()).source.fileAssetId!);
    const back = safeReadProjectBytes(packWorkspace(ws));
    if (!back.success) throw back.error;
    expect([back.missingAssets, back.repairs]).toEqual([[], []]);
    expect(back.data.assets).toHaveLength(2);
    expect(picture(back.data)).toEqual(picture(ws));
  });

  it('is left alone when something else in the project is repaired', () => {
    const ws = project();
    const raw = JSON.parse(serializeWorkspace(ws));
    raw.layouts[0].gapMm = -3;
    const back = safeReadProjectBytes(strToU8(JSON.stringify(raw)));
    if (!back.success) throw back.error;
    expect(back.repairs.map((r) => r.where)).toEqual(['Figure 1 › gap mm']);
    expect(plain(back.data.illustrations)).toEqual(plain(ws.illustrations));
    expect(back.data.layouts[0].panels).toEqual(ws.layouts[0].panels);
  });

  it('loses only the setting that cannot be read, and says so', () => {
    const raw = JSON.parse(serializeWorkspace(project()));
    raw.illustrations[0].parts[0].style = { opacity: 7 };
    const back = safeReadProjectBytes(strToU8(JSON.stringify(raw)));
    if (!back.success) throw back.error;
    expect(back.repairs.map((r) => r.where)).toEqual(['Scheme › made-up › style › opacity']);
    expect(back.data.illustrations![0].parts).toHaveLength(1);
  });

  it('keeps projects without an illustration exactly as they were', () => {
    const old = { ...createEmptyWorkspace({ id: 'ws', name: 'Paper' }), assets: [{ id: 'a', name: 'a.png', mimeType: 'image/png', data: 'AAAA' }] };
    const text = serializeWorkspace(old);
    expect(text).toContain('"schemaVersion": "1.0.0"');
    expect(serializeWorkspace(readProjectBytes(strToU8(text)).workspace)).toBe(text);
    expect(text).not.toMatch(/illustrations|contentHash/);
  });

  it('is refused in plain words when a newer program wrote it', () => {
    const files = unzipSync(packWorkspace(project()));
    files['workspace.json'] = strToU8(strFromU8(files['workspace.json']).replace('"1.1.0"', '"1.2.0"'));
    const back = safeReadProjectBytes(zipSync(files));
    expect(back.success ? '' : back.error.message).toBe('This project was saved by a newer version of Panelwise. Update Panelwise to open it.');
  });
});

describe('where it came from', () => {
  it('is told for every molecule of the panel', () => {
    const ws = project([{ name: 'one.cif', text: CIF }, { name: 'two.pdb', text: pdbText(smallScene()) }]);
    const src = describePanelSource(ws, 'L', 'mol')!;
    expect(src.kind).toBe('illustration');
    expect(src.origins).toHaveLength(2);
    const text = panelSourceLines(src).map((l) => `${l.label}: ${l.text}`);
    expect(text).toContain('File: one: one.cif');
    expect(text).toContain('Structure: one: ID pdb_99999999, chains A and B');
    expect(text).toContain('Drawn by: one: structure-grid, version 1');
    expect(text.find((t) => t.startsWith('License: one:'))).toContain('CC0 1.0');
    expect(text.find((t) => t.startsWith('License: two:'))).toContain('license is not known');
    expect(draftFigureLegend(ws, 'L').panels[0].text).toBe('Illustration of one and two. Drawn from PDB ID pdb_99999999 (chains A and B). Drawn from structure file two.pdb (chains A and B).');
    const sheet = JSON.stringify(buildFigureSourceData(ws, 'L').workbook);
    for (const t of ['one.cif', 'two.pdb', 'structure-grid, version 1']) expect(sheet).toContain(t);
  });
  it('goes into a deposition with the original files only', () => {
    const pack = buildDepositionPackage(project(), {}, { skipTiff: true } as never);
    const data = pack.files.filter((f) => f.startsWith('data/'));
    expect(data).toEqual(['data/structures/made-up.pdb']);
  });
});

describe('Check Project', () => {
  const codes = (ws: SigCurveWorkspace): string[] => checkFigure(ws, 'L').map((i) => `${i.severity} ${i.code}`).filter((c) => /molecule|panel$|source/.test(c));
  it('has nothing to say about a complete molecule', () => expect(codes(project())).toEqual([]));
  it('names what is missing, removed or old', () => {
    const ws = project();
    expect(codes(removeOriginalFile(ws, partOf(ws).source.fileAssetId!))).toEqual(['note molecule_file_removed']);
    expect(codes(without(ws, 'file'))).toEqual(['note molecule_file_removed']);
    expect(codes(without(ws, 'structure'))).toEqual(['warning molecule_structure_missing']);
    expect(codes(without(ws, 'drawing'))).toEqual(['error molecule_picture_missing']);
    const old = structuredClone(ws);
    partOf(old).drawing.version = 0;
    expect(codes(old)).toEqual(['note molecule_older_method']);
    expect(checkFigure(old, 'L').find((i) => i.code === 'molecule_older_method')!.message).toBe('Panel a: “made-up” was drawn by an older method');
    expect(codes({ ...ws, illustrations: undefined })).toEqual(['error source_missing']);
    expect(checkProject({ ...ws, assets: [] }).figures[0].failed).toBeUndefined();
    const small = structuredClone(ws);
    small.layouts[0].panels[0].widthMm = 25;
    expect(codes(small)).toEqual(['warning outside_panel']);
  });
});

describe('exports', () => {
  const ws = project();
  const scene = buildLayoutScene(ws.layouts[0], ws);
  const paths = (items: VectorItem[]): VectorPathItem[] => items.flatMap((i) => (i.type === 'group' ? paths(i.items) : i.type === 'path' ? [i] : []));
  const drawn = paths(storedDrawing(picture(ws))!.items);
  const curves = drawn.flatMap((p) => p.commands).filter((c) => c.op === 'C').length;
  const count = (text: string, re: RegExp): number => (text.match(re) ?? []).length;

  it('have a molecule with curves to send', () => expect([drawn.length > 10, curves > 100]).toEqual([true, true]));
  it('SVG has every path', () => {
    const svg = exportSceneToSvg(scene);
    expect(count(svg, /<path/g)).toBeGreaterThanOrEqual(drawn.length);
    expect(svg).not.toContain('<image');
  });
  it('PDF has every curve, and no picture', () => {
    const pdf = exportSceneToPdf(scene);
    expect(count(pdfPageContent(pdf).text, / c\s/g)).toBeGreaterThanOrEqual(curves);
    expect(Buffer.from(pdf).toString('latin1')).not.toContain('/Subtype /Image');
  });
  it('EPS has every curve', () => expect(count(exportSceneToEps(scene), /\bcurveto\b|\bc\b/g)).toBeGreaterThanOrEqual(curves));
  it('PNG and TIFF show it inside the panel and nothing beside it', () => {
    const colored = ({ width, height, rgba }: { width: number; height: number; rgba: ArrayLike<number> }, x0: number, x1: number): number => {
      let n = 0;
      const mm = width / 174;
      for (let y = Math.round(16 * mm); y < Math.min(height, 74 * mm); y++)
        for (let x = Math.round(x0 * mm); x < x1 * mm; x++) {
          const o = (y * width + x) * 4;
          if (Math.max(rgba[o], rgba[o + 1], rgba[o + 2]) - Math.min(rgba[o], rgba[o + 1], rgba[o + 2]) > 30) n++;
        }
      return n / (mm * mm);
    };
    for (const image of [decodePng(exportSceneToPng(scene, { dpi: 150 })), decodeTiff(exportSceneToTiff(scene, { dpi: 150 }))]) {
      expect(colored(image, 10, 72)).toBeGreaterThan(200);
      expect(colored(image, 80, 170)).toBe(0);
    }
  });
});

it('the large complex has a small structure asset and picture', () => {
  const text = pdbText(largeComplex());
  const file = readMoleculeFile({ name: 'large.pdb', text });
  const drawn = drawMolecule(file.model, defaultMoleculeParams(file, { widthMm: 85 }));
  const bytes = strToU8(JSON.stringify(drawn.drawing));
  const zipped = (b: Uint8Array): number => zipSync({ a: [b, { level: 6 }] }).length;
  const structure = new Uint8Array(Buffer.from(file.structure.data, 'base64'));
  if (process.env.SHOW_SIZES) console.log({ residues: file.model.residues.length, atoms: file.model.atoms.count, file: text.length, fileZipped: zipped(strToU8(text)), structure: structure.length, structureZipped: zipped(structure), picture: bytes.length, pictureZipped: zipped(bytes), paths: drawn.facts.paths });
  expect(structure.length).toBeLessThan(600_000);
  expect(bytes.length).toBeLessThan(1_000_000);
});

// To try a saved project in an older version by hand: set OLD_VERSION_DIR to a folder.
if (process.env.OLD_VERSION_DIR)
  it('writes a project file to try elsewhere', () => {
    if (!existsSync(process.env.OLD_VERSION_DIR!)) mkdirSync(process.env.OLD_VERSION_DIR!);
    writeFileSync(`${process.env.OLD_VERSION_DIR}/with.panelwise`, packWorkspace(project()));
  });
