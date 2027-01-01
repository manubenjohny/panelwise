/** The font of a figure or a graph in every kind of file it is saved as. */
import { describe, expect, it } from 'vitest';
import { FIGURE_FONTS, buildPlotScene, withPlotFont, type SceneDocument } from '@sigcurve/stat-core';
import { exportSceneToEps, exportSceneToPdf, exportSceneToSvg } from '../src/index.js';
import { graphSamples } from '../../stat-core/test/support/graph-samples.js';
import { pdfPlainText } from './audit-fix-pdf-text.js';

const [ARIAL, TIMES, COURIER] = FIGURE_FONTS.map((f) => f.id) as [string, string, string];
const g = graphSamples()['XY']!;
const plot = { ...g.plot, showTitle: true, title: 'Response', xAxis: { ...g.plot.xAxis, title: 'Dose', titleText: { italic: true } }, yAxis: { ...g.plot.yAxis, title: 'Peak (µA)' } };
const inFont = (family?: string): SceneDocument => buildPlotScene(family ? withPlotFont(plot, family) : plot, g.table, g.results);
const pdf = (doc: SceneDocument) => pdfPlainText(exportSceneToPdf(doc));
const baseFonts = (text: string) => [...new Set([...text.matchAll(/\/BaseFont \/([A-Za-z-]+)/g)].map((m) => m[1]!))].sort();

describe('the font of a graph in exported files', () => {
  it('SVG: every text names the font', () => {
    const families = (doc: SceneDocument) => [...new Set([...exportSceneToSvg(doc).matchAll(/<text [^>]*font-family="([^"]*)"/g)].map((m) => m[1]!.replace(/&quot;/g, '"')))];
    expect(families(inFont())).toEqual([ARIAL]);
    expect(families(inFont(TIMES))).toEqual([TIMES]);
    expect(families(inFont(COURIER))).toEqual([COURIER]);
  });

  it('PDF: the standard fonts of the family, upright, bold and slanted, and no text in another', () => {
    // the three Helvetica fonts are named in every file (F1 to F3); a font of another family is added when used
    const helvetica = ['Helvetica', 'Helvetica-Bold', 'Helvetica-Oblique'];
    /** The fonts text is written in: the names that are selected, looked up among the fonts of the file. */
    const written = (text: string) => {
      const named = new Map([...text.matchAll(/\/(F\d+) (\d+) 0 R/g)].map((m) => [m[1]!, m[2]!]));
      const base = new Map([...text.matchAll(/(\d+) 0 obj\s*<< \/Type \/Font \/Subtype \/Type1 \/BaseFont \/([A-Za-z-]+)/g)].map((m) => [m[1]!, m[2]!]));
      return [...new Set([...text.matchAll(/\/(F\d+) [\d.]+ Tf/g)].map((m) => base.get(named.get(m[1]!) ?? '') ?? m[1]!))].sort();
    };
    expect(baseFonts(pdf(inFont()))).toEqual(helvetica);
    expect(baseFonts(pdf(inFont(ARIAL)))).toEqual(helvetica);
    expect(written(pdf(inFont()))).toEqual(helvetica);
    expect(baseFonts(pdf(inFont(TIMES)))).toEqual([...helvetica, 'Times-Bold', 'Times-Italic', 'Times-Roman']);
    expect(written(pdf(inFont(TIMES)))).toEqual(['Times-Bold', 'Times-Italic', 'Times-Roman']);
    expect(baseFonts(pdf(inFont(COURIER)))).toEqual(['Courier', 'Courier-Bold', 'Courier-Oblique', ...helvetica]);
    expect(written(pdf(inFont(COURIER)))).toEqual(['Courier', 'Courier-Bold', 'Courier-Oblique']);
    // the text itself is there whatever the font
    for (const family of [undefined, TIMES, COURIER]) {
      const text = pdf(inFont(family));
      expect(text).toContain('(Response) Tj');
      expect(text).toContain('(Dose) Tj');
    }
  });

  it('PDF: text that is centered is measured with the widths of its own font', () => {
    // the title of the graph is centered: it begins farther left the wider the font writes it
    const startOf = (doc: SceneDocument) => Number(pdf(doc).match(/([-\d.]+) [-\d.]+ T[dm]\s*\(Response\) Tj/)?.[1]);
    const [helvetica, times, courier] = [inFont(), inFont(TIMES), inFont(COURIER)].map(startOf) as [number, number, number];
    for (const x of [helvetica, times, courier]) expect(Number.isFinite(x)).toBe(true);
    // "Response" in bold: Times is narrower than Helvetica, Courier wider
    expect(times).toBeGreaterThan(helvetica);
    expect(courier).toBeLessThan(helvetica);
  });

  it('EPS: the standard fonts of the family', () => {
    const fontsOf = (doc: SceneDocument) => [...new Set([...exportSceneToEps(doc).matchAll(/\/((?:Helvetica|Times|Courier)[A-Za-z-]*)(?:-Latin1)? findfont/g)].map((m) => m[1]!))].sort();
    const usual = fontsOf(inFont());
    expect(usual.length).toBeGreaterThan(0);
    expect(usual.every((f) => f.startsWith('Helvetica'))).toBe(true);
    const times = fontsOf(inFont(TIMES));
    expect(times).toContain('Times-Roman');
    expect(times).toContain('Times-Bold');
    expect(times.every((f) => f.startsWith('Times'))).toBe(true);
    const courier = fontsOf(inFont(COURIER));
    expect(courier).toContain('Courier');
    expect(courier.every((f) => f.startsWith('Courier'))).toBe(true);
  });
});
