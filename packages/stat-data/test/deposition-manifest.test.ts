/**
 * The deposition package says, for each panel, where its numbers come from: `manifest.json` for
 * programs, a line in the README for people, and a script per graph panel. Made-up data only.
 */
import { describe, expect, it } from 'vitest';
import { strFromU8, unzipSync } from 'fflate';
import { buildDepositionPackage, type DepositionManifest } from '../src/export/deposition.js';
import { readXlsxWorkbook } from '../src/codecs/xlsx.js';
import { project } from './traced-project.js';

function unpack(options: Parameters<typeof buildDepositionPackage>[1] = {}) {
  const pkg = buildDepositionPackage(project(), { skipTiff: true, ...options });
  const zip = unzipSync(pkg.bytes);
  const text = (path: string) => strFromU8(zip[path]!);
  return { pkg, zip, text, manifest: JSON.parse(text('manifest.json')) as DepositionManifest, readme: text('README.md') };
}

describe('manifest.json of a deposition package', () => {
  const { pkg, zip, manifest, readme, text } = unpack();
  const panels = manifest.figures[0]!.panels;
  const byLetter = (letter: string) => panels.find((p) => p.letter === letter)!;
  const column = panels.find((p) => p.data === 'Viability')!;
  const fitted = panels.find((p) => p.analyses.some((a) => a.name === 'Weighted line'))!;
  const recording = panels.find((p) => p.content.toLowerCase().includes('recording') || p.data === 'cell-07')!;

  it('is in the package, listed, and the same as the result gives', () => {
    expect(pkg.files).toContain('manifest.json');
    expect(manifest.format).toBe('panelwise-deposition-manifest');
    expect(manifest.version).toBe(1);
    expect(manifest).toEqual(JSON.parse(JSON.stringify(pkg.manifest)));
    expect(manifest.projectFile).toMatch(/^project\/.+\.panelwise$/);
    expect(zip[manifest.projectFile]).toBeDefined();
    expect(manifest.figures).toHaveLength(1);
    expect(manifest.figures[0]!.files.every((f) => zip[f] !== undefined)).toBe(true);
  });

  it('lists the lettered panels in order, each once', () => {
    const letters = panels.map((p) => p.letter);
    expect(letters.length).toBeGreaterThanOrEqual(5);
    expect(new Set(letters).size).toBe(letters.length);
    expect(letters.every(Boolean)).toBe(true);
    expect(byLetter(letters[0]!)).toBe(panels[0]);
  });

  it('names the data files of a graph, and every one of them is in the package', () => {
    expect(column.graph).toBeTruthy();
    expect(column.dataFiles.length).toBeGreaterThan(0);
    for (const p of panels) for (const f of p.dataFiles) expect(zip[f], f).toBeDefined();
    expect(column.dataFiles[0]).toMatch(/^data\/tables\/.+\.csv$/);
  });

  it('points at the sheet of the source data workbook that holds the panel\u2019s numbers', () => {
    expect(column.sourceData).toBeDefined();
    const book = readXlsxWorkbook(zip[column.sourceData!.file]!);
    expect(book.sheets.map((s) => s.name)).toContain(column.sourceData!.sheet);
    expect(column.sourceData!.sheet).toBe(column.letter);
  });

  it('counts the values shown and excluded, and gives the reason of an exclusion', () => {
    expect(column.valuesExcluded).toBe(1);
    expect(column.valuesShown).toBeGreaterThan(0);
    expect(column.excluded).toHaveLength(1);
    expect(column.excluded![0]!.reason).toContain('Bubble in the well');
  });

  it('says how a fit was weighted and how it ended', () => {
    const fit = fitted.analyses.find((a) => a.name === 'Weighted line')!;
    expect(fit.weighting).toBe('1/SD² (inverse variance)');
    expect(fit.fits!.length).toBeGreaterThan(0);
    expect(fit.fits![0]!.converged).toBe(true);
    expect(fit.fits![0]!.points).toBeGreaterThan(0);
    expect(fit.result).toContain('Converged');
    // The calculation between the table and the graph is named with its steps.
    const through = panels.find((p) => p.through?.length);
    expect(through?.through?.[0]?.name).toBe('Log of viability');
  });

  it('gives a recording its own files, and says what was changed in a drawing', () => {
    expect(recording.dataFiles.some((f) => f.startsWith('data/recordings/'))).toBe(true);
    const changed = panels.filter((p) => p.changes?.length).flatMap((p) => p.changes!);
    expect(changed.join(' ')).toMatch(/cropped/i);
    expect(changed.join(' ')).toMatch(/piece|changed/i);
  });

  it('says what could not be traced', () => {
    const gone = panels.find((p) => p.problems?.length);
    expect(gone).toBeDefined();
    expect(gone!.dataFiles).toEqual([]);
    expect(gone!.scripts).toBeUndefined();
  });

  it('gives each graph panel an R and a Python script that holds its numbers', () => {
    expect(column.scripts).toHaveLength(2);
    const [r, py] = column.scripts!;
    expect(r).toMatch(/^scripts\/figure-1-panel-[a-z]\.R$/);
    expect(py).toMatch(/^scripts\/figure-1-panel-[a-z]\.py$/);
    expect(text(r!)).toContain('ggplot');
    expect(text(py!)).toContain('import');
    expect(pkg.files).toContain(r);
    // Pictures, drawings and recordings have none.
    expect(recording.scripts).toBeUndefined();
  });

  it('tells the same in the README, in words', () => {
    expect(readme).toContain('| `manifest.json` |');
    expect(readme).toContain('| `scripts/` |');
    expect(readme).toContain('Where the numbers come from:');
    const line = readme.split('\n').find((l) => l.startsWith(`- ${column.letter}: `))!;
    expect(line).toContain('1 excluded');
    expect(line).toContain(column.scripts![0]!);
    const fitLine = readme.split('\n').find((l) => l.startsWith(`- ${fitted.letter}: `))!;
    expect(fitLine).toContain('1/SD²');
  });
});

describe('a deposition package without scripts', () => {
  it('has no scripts folder and does not speak of one', () => {
    const { pkg, manifest, readme } = unpack({ skipScripts: true });
    expect(pkg.files.some((f) => f.startsWith('scripts/'))).toBe(false);
    expect(manifest.figures[0]!.panels.every((p) => p.scripts === undefined)).toBe(true);
    expect(readme).not.toContain('`scripts/`');
    expect(readme).toContain('| `manifest.json` |');
  });
});
