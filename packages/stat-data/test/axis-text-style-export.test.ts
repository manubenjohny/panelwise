/** Axis numbers and titles that were turned or set bold, italic or underlined, in every kind of file a graph is saved as. */
import { describe, expect, it } from 'vitest';
import { buildPlotScene, type SceneDocument } from '@sigcurve/stat-core';
import { exportSceneToEps, exportSceneToPdf, exportSceneToPng, exportSceneToSvg, rasterizeScene } from '../src/index.js';
import { graphSamples } from '../../stat-core/test/support/graph-samples.js';
import { pdfPlainText } from './audit-fix-pdf-text.js';

const g = graphSamples()['XY']!;
const pdfText = (doc: SceneDocument) => pdfPlainText(exportSceneToPdf(doc));
const plainPlot = { ...g.plot, xAxis: { ...g.plot.xAxis, title: 'Dose' }, yAxis: { ...g.plot.yAxis, title: 'Peak' } };
const plain = buildPlotScene(plainPlot, g.table, g.results);
const styled = buildPlotScene(
  {
    ...plainPlot,
    xAxis: { ...plainPlot.xAxis, numbersText: { direction: 'angle', angleDeg: 45, bold: true }, titleText: { italic: true } },
    yAxis: { ...plainPlot.yAxis, numbersText: { direction: 'up' }, titleText: { direction: 'horizontal', underline: true } },
  },
  g.table,
  g.results,
);
const ink = (d: SceneDocument): number => rasterizeScene(d, { dpi: 300 }).rgba.reduce((n, v, i) => n + (i % 4 === 0 && v < 128 ? 1 : 0), 0);

describe('turned and styled axis text in exported files', () => {
  it('SVG: turned about its place, with the weight, slant and line asked for', () => {
    const svg = exportSceneToSvg(styled);
    expect(svg).toMatch(/<text [^>]*font-weight="bold"[^>]*transform="rotate\(-45 [\d. -]+\)"/);
    expect(svg).toMatch(/<text [^>]*text-anchor="middle" dominant-baseline="central" transform="rotate\(-90 /);
    expect(svg).toMatch(/<text id="axis-y-title"[^>]*text-decoration="underline"[^>]*>Peak</);
    expect(svg.match(/<text id="axis-y-title"[^>]*>/)![0]).not.toContain('transform');
    expect(svg).toMatch(/<text id="axis-x-title"[^>]*font-style="italic"[^>]*>Dose</);
    expect(exportSceneToSvg(plain)).not.toMatch(/rotate\(-45|text-decoration|font-style="italic"/);
  });

  it('PDF: the bold and the slanted font, a text matrix at 45 degrees, a stroked line under the title', () => {
    const pdf = pdfText(styled);
    expect(pdf).toContain('/BaseFont /Helvetica-Bold');
    expect(pdf).toContain('/BaseFont /Helvetica-Oblique');
    // cos 45° = sin 45° = 0.7071: text rising to the right
    expect(pdf).toMatch(/0\.707\d* 0\.707\d* -0\.707\d* 0\.707\d* [-\d.]+ [-\d.]+ Tm/);
    expect(pdf).toMatch(/\(Peak\) Tj ET q [\d. ]+ RG 0 J \[\] 0 d [\d.]+ w [\d.]+ [\d.]+ m [\d.]+ [\d.]+ l S Q/);
    const usual = pdfText(plain);
    expect(usual).not.toMatch(/0\.707\d* 0\.707\d* -0\.707/);
    expect(usual).not.toMatch(/ l S Q\s*Q/);
  });

  it('EPS: turned, in the bold font, with the line under the title', () => {
    const eps = exportSceneToEps(styled);
    expect(eps).toMatch(/\n45 rotate\n/);
    expect(eps).toMatch(/Helvetica-Bold findfont/);
    expect(eps).toMatch(/\(Peak\) stringwidth rlineto [\d.]+ setlinewidth/);
    expect(exportSceneToEps(plain)).not.toMatch(/\n45 rotate\n/);
  });

  it('pictures: drawn, and inside the picture', () => {
    expect(exportSceneToPng(styled, { dpi: 72 }).length).toBeGreaterThan(500);
    expect(ink(styled)).not.toBe(ink(plain));
    // nothing is cut off at an edge: the outermost rows and columns of the picture are blank
    const { rgba, width, height } = rasterizeScene(styled, { dpi: 150 });
    const dark = (x: number, y: number) => rgba[(y * width + x) * 4]! < 128;
    let onEdge = 0;
    for (let x = 0; x < width; x++) onEdge += Number(dark(x, 0)) + Number(dark(x, height - 1));
    for (let y = 0; y < height; y++) onEdge += Number(dark(0, y)) + Number(dark(width - 1, y));
    expect(onEdge).toBe(0);
  });
});
