import { describe, expect, it } from 'vitest';
import {
  createDefaultLayoutSpec,
  createDefaultPlotSpec,
  createEmptyWorkspace,
  type ColumnTable,
  type LayoutSpec,
  type SigCurveWorkspace,
} from '@sigcurve/stat-core/schema';
import { createMultiPanelShowcaseWorkspace } from '../src/fixtures/index.js';
import { checkFigure, deltaE2000, summarizeFigureIssues, type FigureIssue } from '../src/export/figure-check.js';
import { encodeRgbaToPng } from '../src/export/raster.js';
import { bytesToBase64 } from '../src/image/base64.js';

const NOW = '2026-03-01T12:00:00.000Z';

function pngBase64(width: number, height: number): string {
  const rgba = new Uint8Array(width * height * 4);
  for (let i = 0; i < rgba.length; i += 4) {
    rgba[i] = (i / 4) % 255;
    rgba[i + 1] = 80;
    rgba[i + 2] = 160;
    rgba[i + 3] = 255;
  }
  return bytesToBase64(encodeRgbaToPng(width, height, rgba, 72));
}

function columnWorkspace(): SigCurveWorkspace {
  const ws = createEmptyWorkspace({ id: 'ws-check', name: 'Check test', now: NOW });
  const table: ColumnTable = {
    id: 'tbl',
    name: 'Amplitude',
    kind: 'column',
    yTitle: 'Amplitude',
    columns: [
      { id: 'c-a', name: 'Control', values: [1, 2, 3, 4, 5] },
      { id: 'c-b', name: 'Drug', values: [3, 4, 5, 6, 7] },
    ],
    exclusions: [],
  };
  ws.tables.push(table);
  const plot = createDefaultPlotSpec({ id: 'plot', name: 'Amplitude', sourceId: table.id, kind: 'column', yTitle: 'Amplitude (pA)' });
  ws.plots.push(plot);
  return ws;
}

function figure(ws: SigCurveWorkspace, patch: Partial<LayoutSpec> = {}): LayoutSpec {
  const layout = createDefaultLayoutSpec({ id: 'fig', name: 'Figure 1', journalPreset: 'double' });
  Object.assign(layout, patch);
  ws.layouts.push(layout);
  return layout;
}

const codes = (issues: readonly FigureIssue[]) => issues.map((i) => `${i.severity}:${i.code}`);

describe('checkFigure', () => {
  it('finds nothing wrong with a clean 2 column figure', () => {
    const ws = columnWorkspace();
    const layout = figure(ws);
    layout.panels.push({ id: 'pa', plotId: 'plot', xMm: 4, yMm: 4, widthMm: 60, heightMm: 50 });
    const issues = checkFigure(ws, 'fig');
    expect(issues).toEqual([]);
    expect(summarizeFigureIssues(issues)).toBe('No problems found');
  });

  it('flags text under 5 pt as an error and under 6 pt as a warning', () => {
    const ws = columnWorkspace();
    ws.plots[0]!.fontSizePt = 4;
    const layout = figure(ws);
    layout.panels.push({ id: 'pa', plotId: 'plot', xMm: 4, yMm: 4, widthMm: 60, heightMm: 50 });
    const issue = checkFigure(ws, 'fig').find((i) => i.code === 'text_too_small');
    expect(issue).toMatchObject({ severity: 'error', panelId: 'pa' });
    expect(issue!.message).toMatch(/^Panel a: text at 4(\.\d)? pt$/);

    ws.plots[0]!.fontSizePt = 5.5;
    const warn = checkFigure(ws, 'fig').find((i) => i.code === 'text_too_small');
    expect(warn).toMatchObject({ severity: 'warning', panelId: 'pa' });
  });

  it('flags lines thinner than 0.25 pt', () => {
    const ws = columnWorkspace();
    const layout = figure(ws);
    layout.panels.push({
      id: 'arrow',
      plotId: '',
      xMm: 10,
      yMm: 10,
      widthMm: 30,
      heightMm: 10,
      content: { kind: 'shape', shape: 'line', strokeWidthPt: 0.1 },
    });
    const issue = checkFigure(ws, 'fig').find((i) => i.code === 'line_too_thin');
    expect(issue).toMatchObject({ severity: 'warning', panelId: 'arrow' });
    expect(issue!.detail).toContain('0.1 pt');
  });

  it('flags pictures below 300 ppi (and below 150 ppi as an error) at their printed size', () => {
    const ws = columnWorkspace();
    ws.assets = [
      { id: 'tiny', name: 'blot.png', mimeType: 'image/png', widthPx: 60, heightPx: 40, data: pngBase64(60, 40) },
      { id: 'mid', name: 'cells.png', mimeType: 'image/png', widthPx: 400, heightPx: 400, data: pngBase64(400, 400) },
    ];
    const layout = figure(ws);
    layout.panels.push(
      { id: 'blot', plotId: '', xMm: 4, yMm: 4, widthMm: 40, heightMm: 40, content: { kind: 'image', assetId: 'tiny' } },
      // 400 px over about 40 mm: ~250 ppi.
      { id: 'cells', plotId: '', xMm: 50, yMm: 4, widthMm: 40, heightMm: 44, content: { kind: 'image', assetId: 'mid' } },
    );
    const issues = checkFigure(ws, 'fig').filter((i) => i.code === 'picture_resolution');
    expect(issues).toHaveLength(2);
    const blot = issues.find((i) => i.panelId === 'blot')!;
    const cells = issues.find((i) => i.panelId === 'cells')!;
    expect(blot.severity).toBe('error');
    expect(blot.message).toMatch(/Panel a: picture at \d+ ppi/);
    expect(cells.severity).toBe('warning');
    expect(cells.detail).toMatch(/at most \d+ mm wide/);
  });

  it('flags series colours that colour-blind readers cannot tell apart', () => {
    const ws = columnWorkspace();
    ws.plots[0]!.seriesStyles = [
      { seriesId: 'c-a', color: '#E41A1C' },
      { seriesId: 'c-b', color: '#2CA02C' },
    ];
    const layout = figure(ws);
    layout.panels.push({ id: 'pa', plotId: 'plot', xMm: 4, yMm: 4, widthMm: 60, heightMm: 50 });
    const issue = checkFigure(ws, 'fig').find((i) => i.code === 'colours_alike');
    expect(issue).toMatchObject({ severity: 'warning', panelId: 'pa' });
    expect(issue!.detail).toContain('Control and Drug');
    expect(issue!.detail).toMatch(/deuteranopia|protanopia/);

    // A colour-blind-safe pair passes.
    ws.plots[0]!.seriesStyles = [
      { seriesId: 'c-a', color: '#0072B2' },
      { seriesId: 'c-b', color: '#E69F00' },
    ];
    expect(checkFigure(ws, 'fig').some((i) => i.code === 'colours_alike')).toBe(false);
    expect(deltaE2000('#FFFFFF', '#FFFFFF')).toBeCloseTo(0, 6);
  });

  it('flags missing, duplicate and skipped panel letters', () => {
    const ws = columnWorkspace();
    const layout = figure(ws);
    layout.panels.push(
      { id: 'p1', plotId: 'plot', xMm: 4, yMm: 4, widthMm: 50, heightMm: 40 },
      { id: 'p2', plotId: 'plot', xMm: 60, yMm: 4, widthMm: 50, heightMm: 40 },
      { id: 'p3', plotId: 'plot', xMm: 116, yMm: 4, widthMm: 50, heightMm: 40 },
    );
    layout.panels[1]!.label = 'a';
    let issues = checkFigure(ws, 'fig');
    const dup = issues.find((i) => i.id.startsWith('panel_letters:duplicate'));
    expect(dup).toMatchObject({ severity: 'error', panelId: 'p2' });
    expect(dup!.message).toBe('2 panels are lettered a');

    layout.panels[1]!.label = 'd';
    issues = checkFigure(ws, 'fig');
    expect(issues.find((i) => i.id === 'panel_letters:skipped')?.message).toBe('Panel letter b is missing');

    layout.panels[1]!.label = undefined;
    layout.panelLabelStyle = 'none';
    issues = checkFigure(ws, 'fig');
    expect(issues.find((i) => i.code === 'panel_letters')?.message).toBe('Panel letters are turned off');
  });

  it('notes letters out of reading order, until the panels are reordered in the list', () => {
    const ws = columnWorkspace();
    const layout = figure(ws);
    layout.panels.push(
      { id: 'p1', plotId: 'plot', xMm: 116, yMm: 4, widthMm: 50, heightMm: 40 },
      { id: 'p2', plotId: 'plot', xMm: 4, yMm: 4, widthMm: 50, heightMm: 40 },
      { id: 'p3', plotId: 'plot', xMm: 60, yMm: 4, widthMm: 50, heightMm: 40 },
    );
    const issue = checkFigure(ws, 'fig').find((i) => i.id === 'panel_letters:order');
    expect(issue).toMatchObject({ severity: 'note' });
    expect(issue!.detail).toContain('b, c, a');
    expect(issue!.detail).toContain('reorder the panels in the list');
    // The order the user gives the list is the order of the letters.
    layout.letterOrder = ['p2', 'p3', 'p1'];
    expect(checkFigure(ws, 'fig').find((i) => i.id === 'panel_letters:order')).toBeUndefined();
  });

  it('notes letters out of reading order in a layout grid whose cells are filled in another order', () => {
    const ws = columnWorkspace();
    const layout = figure(ws);
    layout.panels.push(
      { id: 'p1', plotId: 'plot', xMm: 116, yMm: 4, widthMm: 50, heightMm: 40 },
      { id: 'p2', plotId: 'plot', xMm: 4, yMm: 4, widthMm: 50, heightMm: 40 },
      { id: 'p3', plotId: 'plot', xMm: 60, yMm: 4, widthMm: 50, heightMm: 40 },
    );
    // A grid keeps the letters of its cells: here the cells were listed right, left, middle.
    layout.template = {
      id: 'custom',
      cols: [1, 1, 1],
      rows: [1],
      cells: [
        { col: 2, row: 0, colSpan: 1, rowSpan: 1, panelId: 'p1' },
        { col: 0, row: 0, colSpan: 1, rowSpan: 1, panelId: 'p2' },
        { col: 1, row: 0, colSpan: 1, rowSpan: 1, panelId: 'p3' },
      ],
    };
    const issue = checkFigure(ws, 'fig').find((i) => i.id === 'panel_letters:order');
    expect(issue).toMatchObject({ severity: 'note' });
    expect(issue!.detail).toContain('b, c, a');
  });

  it('checks the figure width against 1, 1.5 and 2 columns', () => {
    const ws = createMultiPanelShowcaseWorkspace(); // 174 mm: exactly 2 columns
    expect(codes(checkFigure(ws, 'layout-fig1'))).not.toContain('error:figure_width');
    ws.layouts[0]!.widthMm = 183;
    expect(codes(checkFigure(ws, 'layout-fig1'))).toContain('error:figure_width');

    const ws2 = columnWorkspace();
    const layout = figure(ws2, { widthMm: 150 });
    layout.panels.push({ id: 'pa', plotId: 'plot', xMm: 4, yMm: 4, widthMm: 60, heightMm: 50 });
    const w = checkFigure(ws2, 'fig').find((i) => i.code === 'figure_width');
    expect(w).toMatchObject({ severity: 'warning' });
    expect(w!.detail).toContain('85 mm, 120 mm, 174 mm');
  });

  it('flags marks past the edge of the figure', () => {
    const ws = columnWorkspace();
    const layout = figure(ws, { widthMm: 85, heightMm: 60 });
    layout.panels.push({ id: 'pa', plotId: 'plot', xMm: 50, yMm: 4, widthMm: 60, heightMm: 50 });
    const issue = checkFigure(ws, 'fig').find((i) => i.code === 'outside_figure');
    expect(issue).toMatchObject({ severity: 'warning', panelId: 'pa' });
  });

  it('flags a statistic shown with no n', () => {
    const ws = columnWorkspace();
    const layout = figure(ws);
    layout.panels.push({ id: 'pa', plotId: 'plot', xMm: 4, yMm: 4, widthMm: 60, heightMm: 50 });
    const legend = {
      text: 'Figure 1.',
      heading: 'Figure 1',
      title: '',
      panels: [{ panelId: 'pa', letter: 'a', kind: 'graph' as const, text: 'Amplitude.', showsStatistics: true }],
    };
    const issue = checkFigure(ws, 'fig', { legend }).find((i) => i.code === 'statistic_without_n');
    expect(issue).toMatchObject({ severity: 'warning', panelId: 'pa' });
    // With n known there is nothing to report.
    legend.panels[0] = { ...legend.panels[0]!, nText: 'n = 5 per group' } as (typeof legend.panels)[0];
    expect(checkFigure(ws, 'fig', { legend }).some((i) => i.code === 'statistic_without_n')).toBe(false);
  });

  it('lists errors before warnings before notes', () => {
    const ws = columnWorkspace();
    ws.plots[0]!.fontSizePt = 4;
    const layout = figure(ws, { widthMm: 150 });
    layout.panels.push(
      { id: 'p1', plotId: 'plot', xMm: 90, yMm: 4, widthMm: 50, heightMm: 40 },
      { id: 'p2', plotId: 'plot', xMm: 4, yMm: 4, widthMm: 50, heightMm: 40 },
      { id: 'p3', plotId: 'plot', xMm: 4, yMm: 50, widthMm: 50, heightMm: 40 },
    );
    const sev = checkFigure(ws, 'fig').map((i) => i.severity);
    const rank = { error: 0, warning: 1, note: 2 };
    expect(sev.map((s) => rank[s])).toEqual([...sev.map((s) => rank[s])].sort((a, b) => a - b));
    expect(sev).toContain('error');
  });
});
