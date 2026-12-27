/** Subscripts, superscripts and Greek letters on every type of graph, in every file it can be saved as. */
import { describe, expect, it } from 'vitest';
import { createDefaultLayoutSpec, createEmptyWorkspace, type DataTable, type PlotSpec, type SigCurveWorkspace } from '@sigcurve/stat-core/schema';
import { buildPlotScene, evaluateWorkspace, parseSvgDiagram, plainTextDeep, textRuns, type SceneDocument, type SceneNode } from '@sigcurve/stat-core';
import {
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
  readXlsxWorkbook,
  serializeTableToTidyCsv,
  writePzfx,
} from '../src/index.js';
import { graphSamples } from '../../stat-core/test/support/graph-samples.js';

const samples = graphSamples();
const latin1 = (b: Uint8Array) => Buffer.from(b).toString('latin1');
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

function textsOf(doc: SceneDocument): string[] {
  const out: string[] = [];
  const walk = (nodes: readonly SceneNode[]): void =>
    nodes.forEach((n) => {
      if (n.kind === 'text') out.push(n.text);
      if ('children' in n && Array.isArray(n.children)) walk(n.children);
    });
  walk(doc.layers.flatMap((l) => l.nodes));
  return out;
}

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
    const pdf = latin1(exportSceneToPdf(doc));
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
    const pdf = latin1(exportSceneToPdf(doc));
    expect(pdf).toContain('/BaseFont /Symbol');
    expect(pdf).toMatch(/\(D\) Tj .*\(F\/F\) Tj .*Ts \(0\) Tj .*\(b\) Tj .*\(\\243\) Tj .*\( 5 M\\374ller\) Tj/);
    const eps = exportSceneToEps(doc);
    expect(eps).toMatch(/\/Symbol findfont [\d.]+ scalefont setfont \(D\)/);
  });

  it('come back from our own SVG as the same letters', () => {
    const g = samples['XY']!;
    const doc = buildPlotScene({ ...g.plot, yAxis: { ...g.plot.yAxis, title: 'Ca_{V}1.2' } }, g.table, g.results);
    const back = JSON.stringify(parseSvgDiagram(exportSceneToSvg(doc)));
    expect(back).not.toContain('_{');
    expect(back).toContain('1.2');
  });

  it('are plain in tables, scripts, legends and lab notebooks, but small on their figures', () => {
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
      expect(text, what).not.toContain('_{');
      expect(text, what).toContain('Kdα1');
    }
    const notebook = exportObsidianBundle(ws, { includePng: false });
    expect(notebook.markdown).not.toContain('_{');
    const svg = Object.entries(notebook.attachments).find(([n]) => n.endsWith('.svg'))![1];
    expect(String(svg)).toContain('<tspan');
    expect(exportReproducibleCodeBundle(ws).summary.tableName).toBe(plainTextDeep(table).name);
    // The project itself is not changed.
    expect(JSON.stringify(ws.tables)).toContain(NAME);
  });
});
