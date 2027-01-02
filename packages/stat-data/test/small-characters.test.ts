/** Subscripts, superscripts and Greek letters on every type of graph, in every file it can be saved as. */
import { describe, expect, it } from 'vitest';
import { createDefaultLayoutSpec, createEmptyWorkspace, type DataTable, type PlotSpec, type SigCurveWorkspace } from '@sigcurve/stat-core/schema';
import { buildPlotScene, evaluateWorkspace, parseSvgDiagram, plainTextDeep, textRuns, type SceneDocument, type SceneNode } from '@sigcurve/stat-core';
import {
  importPdfAsVectorDrawing,
  auditPublicationSvg,
  buildFigureSourceData,
  draftFigureLegend,
  ejectToPythonScript,
  ejectToRScript,
  exportObsidianBundle,
  exportReproducibleCodeBundle,
  exportSceneToEps,
  exportSceneToPdf,
  exportSceneToPng,
  exportSceneToSvg,
  exportWorkspaceToXlsx,
  rasterizeScene,
  readXlsxWorkbook,
  serializeTableToTidyCsv,
  writePzfx,
} from '../src/index.js';
import { graphSamples } from '../../stat-core/test/support/graph-samples.js';
import { pdfPlainText } from './audit-fix-pdf-text.js';

const samples = graphSamples();
/** The PDF as text, with its drawing commands (compressed in the file) inflated. */
const pdfText = (doc: SceneDocument) => pdfPlainText(exportSceneToPdf(doc));
const NAME = 'K_{d}α';

/** Give every data set (not the numbers) of a table the name `K_{d}α` with its number. */
function renamed(table: DataTable): DataTable {
  const t = structuredClone(table) as unknown as Record<string, unknown>;
  for (const key of ['series', 'columns', 'groups', 'arms', 'variables', 'slices', 'columnGroups', 'outcomes', 'parts']) {
    if (!Array.isArray(t[key])) continue;
    (t[key] as Array<Record<string, unknown>>).forEach((c, i) => {
      for (const field of ['name', 'label']) if (typeof c?.[field] === 'string') c[field] = `${NAME}${i + 1}`;
    });
  }
  return t as unknown as DataTable;
}

function workspaceOf(plot: PlotSpec, table: DataTable): SigCurveWorkspace {
  const ws = createEmptyWorkspace({ id: 'ws', name: 'Small characters', now: '2026-01-01T00:00:00.000Z' });
  const layout = createDefaultLayoutSpec({ id: 'fig', name: 'Figure 1' });
  layout.panels = [{ id: 'panel', label: 'A', plotId: plot.id, row: 0, col: 0, rowSpan: 1, colSpan: 1 } as (typeof layout.panels)[number]];
  return { ...ws, tables: [table], plots: [plot], layouts: [layout] };
}

function nodesOf(doc: SceneDocument): SceneNode[] {
  const out: SceneNode[] = [];
  const walk = (nodes: readonly SceneNode[]): void =>
    nodes.forEach((n) => {
      out.push(n);
      if ('children' in n && Array.isArray(n.children)) walk(n.children);
    });
  walk(doc.layers.flatMap((l) => l.nodes));
  return out;
}

const textsOf = (doc: SceneDocument): string[] => nodesOf(doc).flatMap((n) => (n.kind === 'text' ? [n.text] : []));

describe('small characters and Greek letters', () => {
  it.each(Object.keys(samples))('%s: drawn small in SVG, PDF, EPS and PNG', (key) => {
    const g = samples[key]!;
    const plot: PlotSpec = {
      ...g.plot,
      xAxis: { ...g.plot.xAxis, title: 'Dose × 10⁻⁶ M' },
      yAxis: { ...g.plot.yAxis, title: '[Ca²⁺]ᵢ (μM)' },
    };
    const doc = buildPlotScene(plot, renamed(g.table), g.results);
    const small = textsOf(doc).filter((t) => textRuns(t).some((r) => r.script));
    const svg = exportSceneToSvg(doc);
    expect(auditPublicationSvg(svg).warnings).toEqual([]);
    // Names in `data-…` attributes are for the app, not drawn.
    expect(svg.replace(/ data-[\w-]+="[^"]*"/g, '')).not.toMatch(/[_^]\{/);
    const pdf = pdfText(doc);
    const eps = exportSceneToEps(doc);
    for (const file of [pdf, eps]) expect(file).not.toMatch(/[_^]\{/);
    expect(exportSceneToPng(doc, { dpi: 72 }).length).toBeGreaterThan(500);
    if (small.length === 0) return;
    expect(svg).toMatch(/<tspan font-size="[\d.]+" dy="-?[\d.]+">/);
    expect(pdf).toMatch(/ -?[\d.]+ Ts \(/);
    expect(eps).toMatch(/0 -?[\d.]+ rmoveto \(/);
  });

  it('are drawn on every type of graph', () => {
    const without = Object.entries(samples)
      // Its names come with the analysis, not from the table renamed here.
      .filter(([k]) => k !== 'correlation heatmap')
      .filter(([, g]) => {
        const doc = buildPlotScene({ ...g.plot, yAxis: { ...g.plot.yAxis, title: 'F/F₀' } }, renamed(g.table), g.results);
        return !textsOf(doc).some((t) => textRuns(t).some((r) => r.script === 'sub'));
      })
      .map(([k]) => k);
    expect(without).toEqual([]);
  });

  it('keep Greek letters real text in PDF and EPS, through the Symbol font', () => {
    const g = samples['XY']!;
    const doc = buildPlotScene({ ...g.plot, yAxis: { ...g.plot.yAxis, title: 'ΔF/F₀ β ≤ 5 Müller' } }, g.table, g.results);
    const pdf = pdfText(doc);
    expect(pdf).toContain('/BaseFont /Symbol');
    expect(pdf).toMatch(/\(D\) Tj .*\(F\/F\) Tj .*Ts \(0\) Tj .*\(b\) Tj .*\(\\243\) Tj .*\( 5 M\\374ller\) Tj/);
    const eps = exportSceneToEps(doc);
    expect(eps).toMatch(/\/Symbol findfont [\d.]+ scalefont setfont \(D\)/);
  });

  it('write minus signs in the PDF with the font of the digits, and end labels exactly at the axis', () => {
    const g = samples['column, bar_points_sd']!;
    const doc = buildPlotScene({ ...g.plot, yAxis: { ...g.plot.yAxis, scale: 'log10', min: 1e-7, max: 1e-4 } }, g.table, g.results);
    const [tick] = nodesOf(doc).flatMap((n) => (n.kind === 'text' && n.text === '10⁻⁷' ? [n] : []));
    expect(tick.textAnchor).toBe('end');
    const pdf = pdfText(doc);
    const size = tick.fontSizePt;
    const at = /BT \/F1 [\d.]+ Tf 1 0 0 1 ([\d.]+) [\d.]+ Tm \(10\) Tj \/F1 [\d.]+ Tf [\d.]+ Ts \(\\2207\) Tj ET/.exec(pdf);
    expect(at).not.toBeNull();
    expect(pdf).toContain('/Differences [144 /minus]');
    // Helvetica: digits are 0.556 em wide, the minus sign 0.584 em; small characters are 0.7 of that.
    const width = (2 * 0.556 + 0.7 * (0.584 + 0.556)) * size;
    expect(Number(at![1]) + width).toBeCloseTo((tick.x * 72) / 25.4, 1);
  });

  it('keep a subscript in the Y title clear of the axis numbers', () => {
    const g = samples['column, bar_points_sd']!;
    const doc = buildPlotScene({ ...g.plot, yAxis: { ...g.plot.yAxis, title: 'K_{a,EFF}', scale: 'log10', min: 1e-7, max: 1e-4 } }, g.table, g.results);
    const texts = nodesOf(doc).flatMap((n) => (n.kind === 'text' ? [n] : []));
    const title = texts.find((n) => n.id === 'axis-y-title')!;
    const tick = texts.find((n) => n.text === '10⁻⁷')!;
    const em = (tick.fontSizePt * 25.4) / 72;
    const numbersStart = tick.x - (2 * 0.556 + 0.7 * (0.584 + 0.556)) * em;
    // From the middle of the capitals: half a capital to the line, then the subscript and its comma below it.
    const titleEnd = title.x + (0.36 + 0.16 + 0.7 * 0.15) * em;
    expect(numbersStart - titleEnd).toBeGreaterThan(0.4);
  });

  it('set variables in italics in SVG, PDF, EPS and PNG, Greek ones too', () => {
    const g = samples['XY']!;
    const doc = buildPlotScene({ ...g.plot, xAxis: { ...g.plot.xAxis, title: 'Dose' }, yAxis: { ...g.plot.yAxis, title: '𝘒_{a,EFF} 𝛼 (M)' } }, g.table, g.results);
    expect(exportSceneToSvg(doc)).toContain('<tspan font-style="italic">K</tspan>');
    const pdf = pdfText(doc);
    // Helvetica-Oblique; slanted Symbol letters; then upright again.
    expect(pdf).toMatch(/\/F3 8 Tf [-\d. ]+ Tm \(K\) Tj \/F1 5\.6 Tf -1\.28 Ts \(a,EFF\) Tj/);
    expect(pdf).toMatch(/\/F\d+ 8 Tf 0 1 -1 0\.213 [\d. ]+ Tm \(a\) Tj \/F1 8 Tf 0 1 -1 0 [\d. ]+ Tm \( \\\(M\\\)\) Tj/);
    const eps = exportSceneToEps(doc);
    expect(eps).toContain('/SigCurveL1-Helvetica-Oblique exch definefont');
    expect(eps).toMatch(/\/SigCurveL1-Helvetica-Oblique findfont 8 scalefont setfont \(K\) show/);
    expect(eps).toMatch(/\/Symbol findfont \[8 0 1\.7\d* 8 0 0\] makefont setfont \(a\) show/);
    for (const file of [pdf, eps]) expect(file).not.toMatch(/[\ud800-\udfff]|\?\?/);
    expect(serializeTableToTidyCsv({ ...g.table, yTitle: '𝘒_{d}', series: (g.table as unknown as { series: Array<{ name: string }> }).series.map((s) => ({ ...s, name: `𝘝${s.name}` })) } as unknown as DataTable)).not.toMatch(/[\ud800-\udfff]/);
  });

  it('set bold and underlined characters in SVG, PDF, EPS and PNG', () => {
    const g = samples['XY']!;
    const bold = (t: string): string =>
      [...t].map((ch) => (/[A-Z]/.test(ch) ? String.fromCodePoint(0x1d5d4 + ch.charCodeAt(0) - 65) : /[a-z]/.test(ch) ? String.fromCodePoint(0x1d5ee + ch.charCodeAt(0) - 97) : ch)).join('');
    const under = (t: string): string => [...t].map((ch) => `${ch}\u0332`).join('');
    const title = `${bold('Peak')} ${under('nM')} α`;
    const plot = { ...g.plot, xAxis: { ...g.plot.xAxis, title: 'Dose' }, yAxis: { ...g.plot.yAxis, title } };
    const doc = buildPlotScene(plot, g.table, g.results);
    const plain = buildPlotScene({ ...plot, yAxis: { ...plot.yAxis, title: 'Peak nM α' } }, g.table, g.results);
    const svg = exportSceneToSvg(doc);
    expect(svg).toContain('<tspan font-weight="bold">Peak</tspan> <tspan text-decoration="underline">nM</tspan> α</text>');
    const pdf = pdfText(doc);
    // Helvetica-Bold for the bold word, the label's own font again after it, then the line under "nM".
    expect(pdf).toContain('/BaseFont /Helvetica-Bold');
    expect(pdf).toMatch(/\/F(\d+) 8 Tf [-\d. ]+ Tm \(Peak\) Tj \/F(?!\1 )\d+ 8 Tf \( \) Tj/);
    expect(pdf).toMatch(/ET q [\d. ]+ RG 0 J \[\] 0 d 0\.44 w [\d.]+ [\d.]+ m [\d.]+ [\d.]+ l S Q/);
    expect(pdfText(plain)).not.toMatch(/ l S Q\s*Q/);
    const eps = exportSceneToEps(doc);
    expect(eps).toContain('/SigCurveL1-Helvetica-Bold exch definefont');
    expect(eps).toMatch(/\/SigCurveL1-Helvetica-Bold findfont 8 scalefont setfont \(Peak\) show/);
    expect(eps).toMatch(/0 -0\.88 rmoveto \(nM\) stringwidth rlineto 0\.44 setlinewidth 0 setlinecap \[\] 0 setdash stroke grestore \(nM\) show/);
    for (const file of [pdf, eps]) expect(file).not.toMatch(/[\ud800-\udfff]|\u0332|\?\?/);
    // The picture has more ink with the bold word and the line than without.
    const ink = (d: SceneDocument): number => rasterizeScene(d, { dpi: 300 }).rgba.reduce((n, v, i) => n + (i % 4 === 0 && v < 128 ? 1 : 0), 0);
    expect(ink(doc)).toBeGreaterThan(ink(plain) + 40);
    expect(exportSceneToPng(doc, { dpi: 72 }).length).toBeGreaterThan(500);
    // A line under a whole text: the scene node says so.
    const whole = structuredClone(plain);
    for (const n of nodesOf(whole)) if (n.kind === 'text' && n.text === 'Dose') n.underline = true;
    expect(exportSceneToSvg(whole)).toMatch(/<text [^>]*text-decoration="underline"[^>]*>Dose<\/text>/);
    expect(pdfText(whole)).toMatch(/\(Dose\) Tj ET q [\d. ]+ RG 0 J \[\] 0 d 0\.44 w/);
    expect(exportSceneToEps(whole)).toMatch(/\(Dose\) stringwidth rlineto 0\.44 setlinewidth/);
    expect(ink(whole)).toBeGreaterThan(ink(plain) + 20);
    // Tables and scripts get the plain letters.
    expect(serializeTableToTidyCsv({ ...g.table, yTitle: title } as unknown as DataTable)).not.toMatch(/[\ud800-\udfff]|\u0332/);
  });

  it('come back from our own PDF as the same letters', () => {
    const g = samples['XY']!;
    const doc = buildPlotScene({ ...g.plot, yAxis: { ...g.plot.yAxis, title: 'ΔF/F₀ (10⁻⁶ M)' } }, g.table, g.results);
    const back = JSON.stringify(importPdfAsVectorDrawing(exportSceneToPdf(doc)));
    for (const piece of ['Δ', 'F/F', '−6', ' M)']) expect(back).toContain(piece);
  });

  it('come back from our own SVG as the same letters', () => {
    const g = samples['XY']!;
    const doc = buildPlotScene({ ...g.plot, yAxis: { ...g.plot.yAxis, title: 'Ca_{V}1.2' } }, g.table, g.results);
    const back = JSON.stringify(parseSvgDiagram(exportSceneToSvg(doc)));
    expect(back).not.toContain('_{');
    expect(back).toContain('1.2');
  });

  it('are plain in tables, legends, lab notebooks and the data of scripts, but small on their figures', () => {
    const g = samples['column, bar_points_sd']!;
    const ws = workspaceOf(g.plot, renamed(g.table));
    ws.computedSnapshot = evaluateWorkspace(ws, { now: ws.updatedAt }).snapshot;
    const table = ws.tables[0]!;
    const cells = (bytes: Uint8Array) => JSON.stringify(readXlsxWorkbook(bytes));
    const texts: Record<string, string> = {
      csv: serializeTableToTidyCsv(table),
      pzfx: writePzfx(ws),
      xlsx: cells(exportWorkspaceToXlsx(ws)),
      source: cells(buildFigureSourceData(ws, 'fig').bytes),
      legend: draftFigureLegend(ws, 'fig').text,
      r: ejectToRScript(ws),
      python: ejectToPythonScript(ws),
    };
    for (const [what, text] of Object.entries(texts)) {
      expect(text, what).not.toContain('K_{d}');
      expect(text, what).toContain('Kdα1');
    }
    // A script draws them small, as the graph does.
    expect(texts.r).toContain('"K"["d"] * "α1"');
    expect(texts.python).toContain('"name": "Kdα1", "label": "K$_{d}$α1"');
    const notebook = exportObsidianBundle(ws, { includePng: false });
    expect(notebook.markdown).not.toContain('_{');
    const svg = Object.entries(notebook.attachments).find(([n]) => n.endsWith('.svg'))![1];
    expect(String(svg)).toContain('<tspan');
    expect(exportReproducibleCodeBundle(ws).summary.tableName).toBe(plainTextDeep(table).name);
    // The project itself is not changed.
    expect(JSON.stringify(ws.tables)).toContain(NAME);
  });
});
