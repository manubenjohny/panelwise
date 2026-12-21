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
