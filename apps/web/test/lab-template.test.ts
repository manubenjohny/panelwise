/**
 * A lab template file: a graph style and saved Excel import settings, and nothing about the data
 * of the project it was made in. A file from someone else is checked before it is used.
 */
import { describe, expect, it } from 'vitest';
import { createDefaultExcelRecipe } from '@sigcurve/stat-data';
import type { PlotSpec } from '@sigcurve/stat-core';
import {
  LAB_TEMPLATE_FORMAT,
  LAB_TEMPLATE_SUFFIX,
  buildLabTemplate,
  describeGraphStyle,
  graphStyleForTemplate,
  labTemplateFileName,
  labTemplateJson,
  mergeExcelImports,
  parseLabTemplateJson,
} from '../src/store/labTemplate';

/** A copied style as Style Copy makes it, with made-up names that must not reach a template. */
function copiedStyle(): Partial<PlotSpec> {
  return {
    representation: 'bar_points_sem',
    errorBar: 'sem',
    palette: 'okabe_ito',
    widthMm: 60,
    heightMm: 45,
    fontFamily: 'Arial',
    fontSizePt: 8,
    symbolSizePt: 4,
    barWidthPct: 70,
    customColors: ['#1B4965', '#C1121F'],
    legend: { visible: true, position: 'top_right', frame: false, fontSizePt: 7 },
    xAxis: { title: 'Tonic dose (made-up units)', scale: 'linear', showGrid: false },
    yAxis: { title: 'Glow of sample Q', scale: 'log10', showGrid: true, showMinorGrid: true },
    seriesStyles: [
      { seriesId: 'col-secret-1', label: 'Batch Zebra', color: '#1B4965', symbol: 'circle', symbolFill: 'open', lineWidthPt: 1 },
      { seriesId: 'col-secret-2', label: 'Batch Yak', color: '#C1121F', symbol: 'square' },
    ],
    brackets: [{ id: 'br-1', groupA: 'Batch Zebra', groupB: 'Batch Yak', labelMode: 'stars', tipHeightMm: 1.2 }],
    survival: { showCensorTicks: true, showConfidenceBand: false, showRiskTable: false, showMedianLines: true, showLogRankP: true, showHazardRatio: false },
  } as unknown as Partial<PlotSpec>;
}

function recipe(name: string) {
  return createDefaultExcelRecipe(name);
}

describe('what a template takes from a graph style', () => {
  it('keeps the looks', () => {
    const style = graphStyleForTemplate(copiedStyle());
    expect(style.representation).toBe('bar_points_sem');
    expect(style.errorBar).toBe('sem');
    expect(style.fontSizePt).toBe(8);
    expect(style.symbolSizePt).toBe(4);
    expect(style.barWidthPct).toBe(70);
    expect(style.customColors).toEqual(['#1B4965', '#C1121F']);
    expect(style.legend).toEqual({ visible: true, position: 'top_right', frame: false, fontSizePt: 7 });
    expect(style.yAxis).toEqual({ scale: 'log10', showGrid: true, showMinorGrid: true });
    expect(style.seriesStyles).toEqual([
      { seriesId: 'set-1', color: '#1B4965', symbol: 'circle', symbolFill: 'open', lineWidthPt: 1 },
      { seriesId: 'set-2', color: '#C1121F', symbol: 'square' },
    ]);
    expect(style.brackets).toEqual([{ labelMode: 'stars', tipHeightMm: 1.2 }]);
    expect(style.survival?.showMedianLines).toBe(true);
  });

  it('leaves out axis titles, data set names and ids, legend labels and bracket groups', () => {
    const text = labTemplateJson(buildLabTemplate({ name: 'House style', graphStyle: copiedStyle() }));
    for (const word of ['Tonic', 'Glow', 'Zebra', 'Yak', 'col-secret', 'br-1', 'groupA']) {
      expect(text, word).not.toContain(word);
    }
  });

  it('says in a few words what the style sets', () => {
    const words = describeGraphStyle(graphStyleForTemplate(copiedStyle())).join(', ');
    expect(words).toContain('text Arial 8 pt');
    expect(words).toContain('size 60 × 45 mm');
    expect(words).toContain('2 data set looks');
  });
});

describe('a template file', () => {
  it('comes back as it was saved', () => {
    const made = buildLabTemplate({
      name: '  House style  ',
      note: 'Graphs for the weekly meeting',
      graphStyle: copiedStyle(),
      excelImports: [recipe('Plate reader'), recipe('Counter')],
    });
    expect(made.name).toBe('House style');
    const read = parseLabTemplateJson(labTemplateJson(made));
    expect(read.ok).toBe(true);
    if (!read.ok) return;
    expect(read.warnings).toEqual([]);
    expect(read.template).toEqual(made);
    expect(read.template.format).toBe(LAB_TEMPLATE_FORMAT);
  });

  it('has a file name made from its name', () => {
    expect(labTemplateFileName({ name: 'House style / v2' })).toBe(`House-style-v2${LAB_TEMPLATE_SUFFIX}`);
    expect(labTemplateFileName({ name: '???' })).toBe(`lab-template${LAB_TEMPLATE_SUFFIX}`);
  });

  it('holds only what was asked for', () => {
    expect(buildLabTemplate({ name: 'Only imports', excelImports: [recipe('Counter')] }).graphStyle).toBeUndefined();
    expect(buildLabTemplate({ name: 'Only style', graphStyle: copiedStyle() }).excelImports).toBeUndefined();
  });

  it('is refused when it is not a template, is from a newer version, or is empty', () => {
    expect(parseLabTemplateJson('not json').ok).toBe(false);
    expect(parseLabTemplateJson('{"format":"something-else","version":1}').ok).toBe(false);
    expect(parseLabTemplateJson('[1,2,3]').ok).toBe(false);
    const newer = parseLabTemplateJson(JSON.stringify({ format: LAB_TEMPLATE_FORMAT, version: 99, graphStyle: { fontSizePt: 8 } }));
    expect(newer.ok).toBe(false);
    if (!newer.ok) expect(newer.error).toMatch(/newer version/);
    const empty = parseLabTemplateJson(JSON.stringify({ format: LAB_TEMPLATE_FORMAT, version: 1, name: 'Nothing' }));
    expect(empty.ok).toBe(false);
  });

  it('drops settings it cannot read and says so, keeping the rest', () => {
    const read = parseLabTemplateJson(
      JSON.stringify({
        format: LAB_TEMPLATE_FORMAT,
        version: 1,
        name: 'Hand-edited',
        graphStyle: {
          fontSizePt: 'huge',
          widthMm: 60,
          yAxis: { scale: 'sideways' },
          xAxis: { scale: 'linear', title: 'Typed into the file by hand' },
          seriesStyles: [{ color: '#1B4965' }, { symbol: 'hexagram-of-doom' }, { color: '#C1121F' }],
          name: 'Smuggled graph name',
          sourceId: 'tbl-other',
        },
        excelImports: [recipe('Counter'), { version: 1, name: 42 }, 'nonsense'],
      }),
    );
    expect(read.ok).toBe(true);
    if (!read.ok) return;
    const style = read.template.graphStyle!;
    expect(style.widthMm).toBe(60);
    expect(style.fontSizePt).toBeUndefined();
    expect(style.yAxis).toBeUndefined();
    expect(style.xAxis).toEqual({ scale: 'linear' });
    // The second data set keeps its place, without the look that could not be read.
    expect(style.seriesStyles).toEqual([
      { seriesId: 'set-1', color: '#1B4965' },
      { seriesId: 'set-2' },
      { seriesId: 'set-3', color: '#C1121F' },
    ]);
    expect(style).not.toHaveProperty('name');
    expect(style).not.toHaveProperty('sourceId');
    expect(read.template.excelImports?.map((r) => r.name)).toEqual(['Counter']);
    expect(read.warnings.join(' ')).toMatch(/3 settings of the graph style/);
    expect(read.warnings.join(' ')).toMatch(/2 Excel import settings/);
  });

  it('is refused when it is far too large', () => {
    expect(parseLabTemplateJson(' '.repeat(2_000_001)).ok).toBe(false);
  });
});

describe('adding a template to the saved Excel import settings', () => {
  it('adds new ones and replaces one of the same name', () => {
    const mine = [recipe('Counter'), recipe('Old reader')];
    const theirs = [{ ...recipe('Counter'), stopAtBlank: !recipe('Counter').stopAtBlank }, recipe('Plate reader')];
    const merged = mergeExcelImports(mine, theirs);
    expect(merged.added).toBe(1);
    expect(merged.replaced).toBe(1);
    expect(merged.list.map((r) => r.name)).toEqual(['Counter', 'Old reader', 'Plate reader']);
    expect(merged.list[0]!.stopAtBlank).toBe(theirs[0]!.stopAtBlank);
    // The list that was given is not changed.
    expect(mine.map((r) => r.name)).toEqual(['Counter', 'Old reader']);
  });
});
