import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { createDefaultPlotSpec, type PlotSpec } from '@sigcurve/stat-core';
import {
  AxisDisplayControls,
  BaselineControls,
  LegendPositionReset,
  migrateLegacyAxisStyle,
  withAxisStyle,
} from '../src/components/inspector/AxisStyleControls';

const noop = () => {};
/** The opening tag of the button with this test id. */
const button = (html: string, id: string) => html.match(new RegExp(`<button[^>]*data-testid="${id}"[^>]*>`))?.[0] ?? '';

function xyPlot(patch: Partial<PlotSpec> = {}): PlotSpec {
  return { ...createDefaultPlotSpec({ id: 'p1', name: 'Graph', sourceId: 't1', kind: 'xy' }), ...patch };
}

describe('graph Inspector axis display controls', () => {
  it('offers Axis, Scale bar and Hidden for each axis, with Axis selected by default', () => {
    const html = renderToStaticMarkup(<AxisDisplayControls plot={xyPlot()} axisKey="y" onUpdate={noop} />);
    expect(html).toContain('>Axis<');
    expect(html).toContain('>Scale bar<');
    expect(html).toContain('>Hidden<');
    expect(html).toMatch(/aria-checked="true"[^>]*data-testid="y-axis-style-axis"/);
    expect(html).toContain('Offset axis');
    expect(html).toContain('Trim to tick range');
    expect(html).not.toContain('y-scale-bar-length');
  });

  it('shows the scale-bar settings when the axis is a scale bar', () => {
    const plot = xyPlot();
    plot.yAxis = { ...plot.yAxis, style: 'scale_bar', scaleBar: { unit: 'pA' } };
    const html = renderToStaticMarkup(<AxisDisplayControls plot={plot} axisKey="y" onUpdate={noop} />);
    expect(html).toContain('data-testid="y-scale-bar-length"');
    expect(html).toContain('placeholder="Auto"');
    expect(html).toContain('End of trace');
    expect(html).not.toContain('Offset axis');
  });

  it('reads the legacy graph-wide style and migrates it on edit', () => {
    const legacy = xyPlot({ axisStyle: 'scale_bars', scaleBars: { xLength: 10, xUnit: 'ms' } });
    const html = renderToStaticMarkup(<AxisDisplayControls plot={legacy} axisKey="x" onUpdate={noop} />);
    expect(html).toMatch(/aria-checked="true"[^>]*data-testid="x-axis-style-scale_bar"/);

    const migrated = migrateLegacyAxisStyle(legacy);
    expect(migrated.axisStyle).toBeUndefined();
    expect(migrated.scaleBars).toBeUndefined();
    expect(migrated.xAxis.style).toBe('scale_bar');
    expect(migrated.yAxis.style).toBe('scale_bar');
    expect(migrated.xAxis.scaleBar?.length).toBe(10);

    const edited = withAxisStyle(legacy, 'y', 'hidden');
    expect(edited.axisStyle).toBeUndefined();
    expect(edited.xAxis.style).toBe('scale_bar');
    expect(edited.yAxis.style).toBe('hidden');
  });

  it('renders the baseline and legend reset controls', () => {
    const off = renderToStaticMarkup(<BaselineControls plot={xyPlot()} onUpdate={noop} />);
    expect(off).toContain('Baseline line');
    expect(off).not.toContain('baseline-dashed');
    const on = renderToStaticMarkup(
      <BaselineControls plot={xyPlot({ baseline: { visible: true } })} onUpdate={noop} />,
    );
    expect(on).toContain('data-testid="baseline-dashed"');

    expect(renderToStaticMarkup(<LegendPositionReset plot={xyPlot()} onUpdate={noop} />)).toBe('');
    const dragged = xyPlot();
    dragged.legend = { ...dragged.legend, position: 'custom', offsetMm: { x: 3, y: 4 } };
    expect(renderToStaticMarkup(<LegendPositionReset plot={dragged} onUpdate={noop} />)).toContain(
      'Reset position',
    );
  });
});

describe('scale bar choice on axes where a bar is not to scale', () => {
  it('linear axis: the choice is on', () => {
    const html = renderToStaticMarkup(<AxisDisplayControls plot={xyPlot()} axisKey="y" onUpdate={noop} />);
    expect(button(html, 'y-axis-style-scale_bar')).not.toContain('disabled');
    expect(html).not.toContain('y-scale-bar-blocked');
  });
  it('log axis: the choice is off, with the reason', () => {
    const plot = xyPlot();
    plot.yAxis = { ...plot.yAxis, scale: 'log10' };
    const html = renderToStaticMarkup(<AxisDisplayControls plot={plot} axisKey="y" onUpdate={noop} />);
    expect(button(html, 'y-axis-style-scale_bar')).toContain('disabled');
    expect(button(html, 'y-axis-style-scale_bar')).toContain('A scale bar is not to scale on a log axis');
    // The X axis of the same graph is linear: its choice stays on.
    const x = renderToStaticMarkup(<AxisDisplayControls plot={plot} axisKey="x" onUpdate={noop} />);
    expect(button(x, 'x-axis-style-scale_bar')).not.toContain('disabled');
  });
  it('axis with a break: the choice is off, with the reason', () => {
    const plot = xyPlot();
    plot.xAxis = { ...plot.xAxis, axisBreak: { start: 2, end: 5 } };
    const html = renderToStaticMarkup(<AxisDisplayControls plot={plot} axisKey="x" onUpdate={noop} />);
    expect(button(html, 'x-axis-style-scale_bar')).toContain('disabled');
    expect(button(html, 'x-axis-style-scale_bar')).toContain('axis with a break');
  });
  it('a log axis already set to scale bar: stays selected, shows the note, hides the bar settings', () => {
    const plot = xyPlot();
    plot.yAxis = { ...plot.yAxis, scale: 'log10', style: 'scale_bar' };
    const html = renderToStaticMarkup(<AxisDisplayControls plot={plot} axisKey="y" onUpdate={noop} />);
    expect(button(html, 'y-axis-style-scale_bar')).not.toContain('disabled');
    expect(html).toMatch(/aria-checked="true"[^>]*data-testid="y-axis-style-scale_bar"/);
    expect(html).toContain('data-testid="y-scale-bar-blocked"');
    expect(html).toContain('Choose a linear scale to show the bar.');
    expect(html).not.toContain('data-testid="y-scale-bar-length"');
  });
  it('column graph: the category axis ignores a stale log setting', () => {
    const plot: PlotSpec = { ...createDefaultPlotSpec({ id: 'p1', name: 'Graph', sourceId: 't1', kind: 'column' }) };
    plot.xAxis = { ...plot.xAxis, scale: 'log10' };
    const html = renderToStaticMarkup(<AxisDisplayControls plot={plot} axisKey="x" onUpdate={noop} />);
    expect(html).not.toContain('y-scale-bar-blocked');
    expect(button(html, 'x-axis-style-scale_bar')).not.toContain('not to scale');
  });
});
