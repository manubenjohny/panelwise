import { describe, expect, it } from 'vitest';
import { strFromU8, unzipSync } from 'fflate';
import { createTraceSet } from '@sigcurve/stat-core';
import { parseWorkspace, type SigCurveWorkspace } from '@sigcurve/stat-core/schema';
import { createMultiPanelShowcaseWorkspace } from '../src/fixtures/index.js';
import {
  buildDepositionPackage,
  moleculeToMolfile,
  normalizeDoi,
  normalizeOrcid,
  traceSetToCsvFiles,
} from '../src/export/deposition.js';
import { unpackWorkspace } from '../src/codecs/project-package.js';
import { readXlsxWorkbook } from '../src/codecs/xlsx.js';
import { encodeRgbaToPng } from '../src/export/raster.js';
import { bytesToBase64 } from '../src/image/base64.js';

function depositionWorkspace(): SigCurveWorkspace {
  const ws = createMultiPanelShowcaseWorkspace();
  ws.deposition = {
    title: 'Pharmacology and migration data',
    authors: [
      { name: 'Ada Lovelace', affiliation: 'Analytical Engine Lab', orcid: 'https://orcid.org/0000-0002-1825-0097' },
      { name: 'Grace Hopper' },
    ],
    description: 'Dose–response and migration data.\n\nAll raw values included.',
    keywords: ['pharmacology', ' cell migration ', ''],
    license: 'CC-BY-4.0',
    relatedDoi: 'https://doi.org/10.1234/example.5678',
  };
  // A picture, a recording and a structure, so every data folder is used.
  const rgba = new Uint8Array(4 * 4 * 4).fill(200);
  ws.assets = [{ id: 'asset-pic', name: 'cells.png', mimeType: 'image/png', widthPx: 4, heightPx: 4, data: bytesToBase64(encodeRgbaToPng(4, 4, rgba, 72)) }];
  ws.traceSets = [
    createTraceSet({
      id: 'tr-1',
      name: 'cell1.abf',
      samplingInterval: 0.5,
      timeUnit: 'ms',
      channels: [{ name: 'Im', unit: 'pA', sweeps: [[1, 2, 3], [4, 5, 6]] }],
    }),
  ];
  const layout = ws.layouts[0]!;
  layout.panels.push(
    { id: 'panel-pic', plotId: '', xMm: 150, yMm: 4, widthMm: 20, heightMm: 20, content: { kind: 'image', assetId: 'asset-pic' } },
    {
      id: 'panel-mol',
      plotId: '',
      xMm: 150,
      yMm: 30,
      widthMm: 20,
      heightMm: 20,
      content: {
        kind: 'molecule',
        input: 'CCO',
        format: 'smiles',
        caption: 'Ethanol',
        structure: {
          atoms: [
            { el: 'C', x: 0, y: 0 },
            { el: 'C', x: 0.866, y: -0.5 },
            { el: 'O', x: 1.732, y: 0, charge: -1 },
          ],
          bonds: [
            { a: 0, b: 1, order: 1 },
            { a: 1, b: 2, order: 1, stereo: 'wedge' },
          ],
        },
      },
    },
  );
  layout.legend = { text: 'Figure 1. Hand-written legend.', edited: true };
  return parseWorkspace(JSON.parse(JSON.stringify(ws)));
}

describe('buildDepositionPackage', () => {
  it('writes the expected files', () => {
    const ws = depositionWorkspace();
    expect(ws.deposition?.authors?.[0]?.orcid).toContain('0000-0002-1825-0097'); // survives the schema
    const pkg = buildDepositionPackage(ws, { tiffDpi: 72 });
    expect(pkg.filename).toBe('pharmacology-and-migration-data-deposition.zip');
    // What a script leaves out is said, not passed over.
    expect(pkg.warnings).toEqual(['Figure 1, panel b, scripts: This script does not work out the multiple comparisons of the nested test "Nested 1-Way ANOVA".']);

    const zip = unzipSync(pkg.bytes);
    const names = Object.keys(zip).sort();
    expect(names).toEqual([...pkg.files].sort());
    expect(names).toEqual(
      expect.arrayContaining([
        'README.md',
        'metadata.json',
        '.zenodo.json',
        'figures/figure-1-pharmacology-cell-migration.pdf',
        'figures/figure-1-pharmacology-cell-migration.tif',
        'source-data/figure-1-pharmacology-cell-migration-source-data.xlsx',
        'data/recordings/cell1-abf-im.csv',
        'data/pictures/cells.png',
        'data/structures/ethanol.mol',
        'project/panelwise-publication-showcase-2-panel-figure.panelwise',
      ]),
    );
    expect(names.filter((n) => n.startsWith('data/tables/') && n.endsWith('.csv'))).toHaveLength(ws.tables.length);

    // PDF and TIFF signatures.
    const pdf = zip['figures/figure-1-pharmacology-cell-migration.pdf']!;
    expect(strFromU8(pdf.subarray(0, 5))).toBe('%PDF-');
    const tif = zip['figures/figure-1-pharmacology-cell-migration.tif']!;
    expect([tif[0], tif[1]]).toEqual([0x49, 0x49]);

    // The picture is written byte for byte.
    expect(bytesToBase64(zip['data/pictures/cells.png']!)).toBe(ws.assets![0]!.data);

    // The project file opens again.
    const reopened = unpackWorkspace(zip['project/panelwise-publication-showcase-2-panel-figure.panelwise']!);
    expect(reopened.workspace.layouts[0]!.legend?.text).toBe('Figure 1. Hand-written legend.');

    // Source data carries the legend.
    const wb = readXlsxWorkbook(zip['source-data/figure-1-pharmacology-cell-migration-source-data.xlsx']!);
    expect(wb.sheets[0]!.rows.find((r) => r[0] === 'Legend')?.[1]).toBe('Figure 1. Hand-written legend.');
  });

  it('writes the README and repository metadata', () => {
    const ws = depositionWorkspace();
    const zip = unzipSync(buildDepositionPackage(ws, { skipTiff: true }).bytes);
    expect(Object.keys(zip).some((n) => n.endsWith('.tif'))).toBe(false);

    const readme = strFromU8(zip['README.md']!);
    expect(readme.startsWith('# Pharmacology and migration data\n')).toBe(true);
    expect(readme).toContain('Ada Lovelace (Analytical Engine Lab; ORCID 0000-0002-1825-0097), Grace Hopper');
    expect(readme).toContain('Licence: CC BY 4.0');
    expect(readme).toContain('Related paper: https://doi.org/10.1234/example.5678');
    expect(readme).toContain('### Figure 1. Pharmacology & Cell Migration');
    expect(readme).toContain('Legend: Figure 1. Hand-written legend.');
    expect(readme).toMatch(/\| a \| Graph .* \| `data\/tables\/.*\.csv` \|/);
    expect(readme).toMatch(/\| [a-z] \| Chemical structure Ethanol \| `data\/structures\/ethanol\.mol` \|/);
    expect(readme).toContain('## Methods');
    expect(readme).toContain('Panelwise 2.0.0');

    const meta = JSON.parse(strFromU8(zip['metadata.json']!));
    expect(meta.types.resourceTypeGeneral).toBe('Dataset');
    expect(meta.titles[0].title).toBe('Pharmacology and migration data');
    expect(meta.creators[0]).toMatchObject({
      name: 'Lovelace, Ada',
      givenName: 'Ada',
      familyName: 'Lovelace',
      affiliation: [{ name: 'Analytical Engine Lab' }],
      nameIdentifiers: [{ nameIdentifier: 'https://orcid.org/0000-0002-1825-0097', nameIdentifierScheme: 'ORCID' }],
    });
    expect(meta.subjects).toEqual([{ subject: 'pharmacology' }, { subject: 'cell migration' }]);
    expect(meta.rightsList[0]).toMatchObject({ rightsIdentifier: 'cc-by-4.0', rightsIdentifierScheme: 'SPDX' });
    expect(meta.relatedIdentifiers).toEqual([{ relatedIdentifier: '10.1234/example.5678', relatedIdentifierType: 'DOI', relationType: 'IsSupplementTo' }]);

    const zen = JSON.parse(strFromU8(zip['.zenodo.json']!));
    expect(zen).toMatchObject({
      upload_type: 'dataset',
      title: 'Pharmacology and migration data',
      license: 'cc-by-4.0',
      access_right: 'open',
      keywords: ['pharmacology', 'cell migration'],
      related_identifiers: [{ identifier: '10.1234/example.5678', relation: 'isSupplementTo', scheme: 'doi' }],
    });
    expect(zen.creators[0]).toEqual({ name: 'Lovelace, Ada', affiliation: 'Analytical Engine Lab', orcid: '0000-0002-1825-0097' });
    expect(zen.description).toBe('<p>Dose–response and migration data.</p><p>All raw values included.</p>');
  });

  it('drafts the legend when none is saved and works without deposition details', () => {
    const ws = createMultiPanelShowcaseWorkspace();
    const pkg = buildDepositionPackage(ws, { skipTiff: true });
    const zip = unzipSync(pkg.bytes);
    const readme = strFromU8(zip['README.md']!);
    expect(readme.startsWith(`# ${ws.name}\n`)).toBe(true);
    expect(readme).toContain('Legend: Figure 1. Pharmacology & Cell Migration. (a)');
    expect(JSON.parse(strFromU8(zip['metadata.json']!)).rightsList[0].rightsIdentifier).toBe('cc-by-4.0');
  });
});

describe('deposition helpers', () => {
  it('checks ORCID iDs and DOIs', () => {
    expect(normalizeOrcid('0000-0002-1825-0097')).toBe('0000-0002-1825-0097');
    expect(normalizeOrcid('https://orcid.org/0000-0001-5109-3700')).toBe('0000-0001-5109-3700');
    expect(normalizeOrcid('0000-0002-1825-0098')).toBeNull(); // wrong check digit
    expect(normalizeOrcid('not an id')).toBeNull();
    expect(normalizeDoi('doi:10.1000/xyz123')).toBe('10.1000/xyz123');
    expect(normalizeDoi('https://dx.doi.org/10.1000/xyz123')).toBe('10.1000/xyz123');
    expect(normalizeDoi('10.10/x')).toBeNull();
  });

  it('writes recordings as time plus one column per sweep', () => {
    const set = createTraceSet({
      name: 'cell1',
      samplingInterval: 0.5,
      timeUnit: 'ms',
      t0: 1,
      channels: [{ name: 'Im', unit: 'pA', sweeps: [[1, 2, 3], [4.5, 5]] }],
    });
    const [file] = traceSetToCsvFiles(set);
    expect(file!.csv).toBe('Time (ms),Sweep 1 (pA),Sweep 2 (pA)\n1,1,4.5\n1.5,2,5\n2,3,\n');
  });

  it('writes MOL files from drawn structures', () => {
    const mol = moleculeToMolfile({
      kind: 'molecule',
      input: 'C[O-]',
      format: 'smiles',
      structure: {
        atoms: [
          { el: 'C', x: 0, y: 0 },
          { el: 'O', x: 1, y: 0, charge: -1 },
        ],
        bonds: [{ a: 0, b: 1, order: 1 }],
      },
    });
    const lines = mol.split('\n');
    expect(lines[3]).toBe('  2  1  0  0  0  0  0  0  0  0999 V2000');
    expect(lines[4]).toMatch(/^\s+0\.0000\s+-?0\.0000\s+0\.0000 C /);
    expect(lines[5]).toMatch(/^\s+1\.5000\s+-?0\.0000\s+0\.0000 O /);
    expect(lines[6]).toBe('  1  2  1  0');
    expect(lines[7]).toBe('M  CHG  1   2  -1');
    expect(lines[8]).toBe('M  END');
    // A structure read from a MOL file is written back unchanged.
    const original = 'x\n  y\n\n  0  0  0  0  0  0  0  0  0  0999 V2000\nM  END\n';
    expect(moleculeToMolfile({ kind: 'molecule', input: original, format: 'molfile', structure: { atoms: [], bonds: [] } })).toBe(original);
  });
});
