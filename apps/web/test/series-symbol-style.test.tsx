import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { hasOwnLook, seriesLook, type SeriesStyleOverride } from '@sigcurve/stat-core';
import { SeriesSymbolStyleControls } from '../src/components/inspector/SeriesSymbolStyleControls';

const noop = () => {};
const render = (override: SeriesStyleOverride | undefined) =>
  renderToStaticMarkup(
    <SeriesSymbolStyleControls name="Control" index={0} override={override} seriesColor="#0072b2" onChange={noop} />,
  );

describe('per-data-set symbol fill controls', () => {
  it('shows filled symbols, the data set colour as fill and a white edge by default', () => {
    const html = render(undefined);
    expect(html).toMatch(/aria-checked="true"[^>]*data-testid="series-symbol-filled-0"/);
    expect(html).toMatch(/aria-checked="false"[^>]*data-testid="series-symbol-open-0"/);
    expect(html).toMatch(/data-testid="series-symbol-fill-color-0"[^>]*value="#0072b2"/);
    expect(html).toMatch(/data-testid="series-symbol-edge-color-0"[^>]*value="#FFFFFF"/);
    expect(html).toMatch(/placeholder="auto"[^>]*data-testid="series-symbol-edge-width-0"/);
  });

  it('shows open symbols with no fill choice, edged in the data set colour, 0.75 pt', () => {
    const html = render({ seriesId: 's', symbolFill: 'open' });
    expect(html).toMatch(/aria-checked="true"[^>]*data-testid="series-symbol-open-0"/);
    expect(html).toMatch(/data-testid="series-symbol-fill-color-0" disabled=""/);
    expect(html).toMatch(/data-testid="series-symbol-edge-color-0"[^>]*value="#0072b2"/);
    expect(html).toMatch(/placeholder="0.75"/);
  });

  it('shows the chosen colours and width', () => {
    const html = render({ seriesId: 's', symbolFillColor: '#eeeeee', symbolEdgeColor: '#000000', symbolEdgeWidthPt: 1.25 });
    expect(html).toMatch(/data-testid="series-symbol-fill-color-0"[^>]*value="#eeeeee"/);
    expect(html).toMatch(/data-testid="series-symbol-edge-color-0"[^>]*value="#000000"/);
    expect(html).toMatch(/data-testid="series-symbol-edge-width-0"[^>]*value="1.25"/);
  });

  it('counts fill, edge, bar and line settings as a look of its own, and Reset clears them all', () => {
    expect(hasOwnLook(undefined)).toBe(false);
    expect(hasOwnLook({ seriesId: 's', label: 'x' })).toBe(false);
    expect(hasOwnLook({ seriesId: 's', symbolFill: 'open' })).toBe(true);
    expect(hasOwnLook({ seriesId: 's', symbolEdgeWidthPt: 0 })).toBe(true);
    expect(hasOwnLook({ seriesId: 's', symbolSizePt: 5 })).toBe(true);
    expect(hasOwnLook({ seriesId: 's', barFill: 'open' })).toBe(true);
    expect(hasOwnLook({ seriesId: 's', visible: false })).toBe(false);
    const reset = { seriesId: 's', label: 'x', symbolFill: 'open', symbolFillColor: '#111111', barEdgeWidthPt: 2, errorBarColor: '#222222', lineStyle: 'dashed', ...seriesLook(undefined) } as SeriesStyleOverride;
    expect(hasOwnLook(reset)).toBe(false);
  });
});
